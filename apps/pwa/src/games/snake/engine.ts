/**
 * Snake — canvas simulation.
 *
 * The rules are the arcade's: a snake of cells moves one cell per step, eating
 * an apple grows it by a cell, four apples raise the level and shorten the step,
 * and both the walls and the snake's own body end the run.
 *
 * The simulation is a grid tick, but nothing is drawn as corners: between two
 * steps every segment is interpolated from the cell it occupied to the cell it
 * occupies now, so the snake crawls at 60 fps instead of teleporting. That is
 * the one piece of machinery the port needed over a plain grid loop — it is also
 * why `prevBody` exists next to `body`.
 *
 * Like every engine here, this knows nothing about React: the score/level HUD,
 * the menus, the score-saving panel and the buttons are the shell's. Inputs are
 * direction *requests* — a press says where to turn next, and the release is
 * ignored — with a two-slot queue so a quick up-then-right really turns twice
 * instead of losing the first press.
 */

import { isActivationTarget, isTypingTarget } from "../shared/keys";
import { ToneSynth } from "../shared/toneSynth";
import {
  BOARD_H,
  BOARD_W,
  BOARD_X,
  BOARD_Y,
  CELL,
  COLORS,
  CONTROLS_RESERVE,
  COLS,
  FOOD_PER_LEVEL,
  FOOD_POINTS,
  GAME_H,
  GAME_W,
  MAX_LEVEL,
  ROWS,
  START_LENGTH,
  stepInterval,
} from "./constants";
import type { ControlName, Direction, GameEvents, GamePhase, HudState } from "./types";

interface Cell {
  c: number;
  r: number;
}

const DIRECTIONS: Record<Direction, Cell> = {
  up: { c: 0, r: -1 },
  left: { c: -1, r: 0 },
  down: { c: 0, r: 1 },
  right: { c: 1, r: 0 },
};

const OPPOSITE: Record<Direction, Direction> = {
  up: "down",
  down: "up",
  left: "right",
  right: "left",
};

const CONTROL_NAMES: readonly ControlName[] = ["up", "left", "down", "right"];

/** Precomputed shades, head-green to tail-green, so drawing allocates nothing. */
const BODY_SHADES: readonly string[] = Array.from({ length: 16 }, (_, index) =>
  mixHex(COLORS.bodyStart, COLORS.bodyEnd, index / 15),
);

function mixHex(from: string, to: string, amount: number): string {
  const parse = (hex: string) => Number.parseInt(hex.slice(1), 16);
  const a = parse(from);
  const b = parse(to);
  const channel = (shift: number) => {
    const start = (a >> shift) & 255;
    const end = (b >> shift) & 255;
    return Math.round(start + (end - start) * amount);
  };
  return `rgb(${channel(16)},${channel(8)},${channel(0)})`;
}

function directionForKey(key: string): Direction | null {
  switch (key) {
    case "ArrowUp":
    case "w":
    case "W":
      return "up";
    case "ArrowLeft":
    case "a":
    case "A":
      return "left";
    case "ArrowDown":
    case "s":
    case "S":
      return "down";
    case "ArrowRight":
    case "d":
    case "D":
      return "right";
    default:
      return null;
  }
}

export class SnakeGame {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly events: GameEvents;
  private readonly audio = new ToneSynth();

  private width = 0;
  private height = 0;
  private dpr = 1;
  private scale = 1;
  private offsetX = 0;
  private offsetY = 0;

  private phase: GamePhase = "idle";

  /** Head first. Each cell is where a segment is *now*. */
  private body: Cell[] = [];
  /** Where each segment was before the last step: the other half of the lerp. */
  private prevBody: Cell[] = [];
  private dir: Direction = "right";
  /** Pending turns, oldest first. Never more than two: press, press, turn. */
  private queued: Direction[] = [];

  private food: Cell = { c: 0, r: 0 };
  private score = 0;
  private level = 1;
  private eaten = 0;

  /** Seconds per cell at the current level, and the progress towards the next step. */
  private interval = stepInterval(1);
  private moveTimer = 0;
  /** Free-running clock for the apple's pulse. */
  private elapsed = 0;

  private raf = 0;
  private lastFrame = 0;
  private destroyed = false;
  private readonly observer: ResizeObserver | null;

  constructor(canvas: HTMLCanvasElement, events: GameEvents = {}) {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("2d canvas context unavailable");

    this.canvas = canvas;
    this.ctx = context;
    this.events = events;

    window.addEventListener("keydown", this.handleKeyDown);
    window.addEventListener("blur", this.handleBlur);
    window.addEventListener("resize", this.handleResize);
    window.addEventListener("orientationchange", this.handleOrientationChange);
    document.addEventListener("visibilitychange", this.handleVisibility);

    this.observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(() => this.resize()) : null;
    this.observer?.observe(canvas);

    // A board behind the start panel: the idle field must look like the game,
    // not like an empty canvas.
    this.resetRun();
    this.resize();
    this.raf = requestAnimationFrame(this.frame);
  }

  /* ------------------------------------------------------------------ API */

  get currentPhase(): GamePhase {
    return this.phase;
  }

  get muted(): boolean {
    return this.audio.isMuted;
  }

  get hud(): HudState {
    return { score: this.score, level: this.level, length: this.body.length };
  }

  start(): void {
    this.audio.unlock();
    this.resetRun();
    this.setPhase("playing");
    this.emitHud();
  }

  pause(): void {
    if (this.phase !== "playing") return;
    // A queued turn must not fire in the first step after the resume: the
    // button that queued it is gone while paused.
    this.queued = [];
    this.setPhase("paused");
  }

  resume(): void {
    if (this.phase !== "paused") return;
    this.audio.unlock();
    this.setPhase("playing");
  }

  togglePause(): void {
    if (this.phase === "playing") this.pause();
    else if (this.phase === "paused") this.resume();
  }

  primaryAction(): void {
    if (this.phase === "idle" || this.phase === "over") this.start();
    else if (this.phase === "paused") this.resume();
  }

  setInput(name: string, down: boolean): void {
    // Directions are presses: the release carries no information.
    if (!down) return;
    if (!(CONTROL_NAMES as readonly string[]).includes(name)) return;
    this.audio.unlock();
    this.requestDirection(name as Direction);
  }

  setMuted(muted: boolean): void {
    this.audio.setMuted(muted);
    this.events.onMutedChange?.(this.audio.isMuted);
  }

  toggleMute(): void {
    this.audio.unlock();
    this.setMuted(!this.audio.isMuted);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("blur", this.handleBlur);
    window.removeEventListener("resize", this.handleResize);
    window.removeEventListener("orientationchange", this.handleOrientationChange);
    document.removeEventListener("visibilitychange", this.handleVisibility);
    this.observer?.disconnect();
    this.audio.destroy();
  }

  /* --------------------------------------------------------------- events */

  private setPhase(next: GamePhase): void {
    if (this.phase === next) return;
    this.phase = next;
    this.events.onPhaseChange?.(next);
  }

  private emitHud(): void {
    this.events.onHud?.(this.hud);
  }

  private toast(message: string): void {
    this.events.onToast?.(message);
  }

  /* ----------------------------------------------------------------- input */

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (isTypingTarget(event.target)) return;
    this.audio.unlock();

    const direction = directionForKey(event.key);
    if (direction) {
      event.preventDefault();
      // A held key must not fill the turn queue: the OS repeat rate would turn
      // a lean on the arrow key into a spin.
      if (!event.repeat) this.requestDirection(direction);
      return;
    }

    if (event.repeat) return;

    if (event.key === "p" || event.key === "P" || event.key === "Escape") {
      this.togglePause();
      return;
    }
    if (event.key === "m" || event.key === "M") {
      this.toggleMute();
      return;
    }
    if (event.key === "Enter") {
      // A focused button already activates on Enter; starting a run at the same
      // time would fight the button the user just pressed.
      if (isActivationTarget(event.target)) return;
      this.primaryAction();
    }
  };

  /** Queue a turn — unless it is no turn at all, or a reversal into the neck. */
  private requestDirection(direction: Direction): void {
    if (this.phase !== "playing") return;
    const pending = this.queued[this.queued.length - 1] ?? this.dir;
    if (direction === pending || direction === OPPOSITE[pending]) return;
    this.queued.push(direction);
    if (this.queued.length > 2) this.queued.shift();
  }

  private handleBlur = (): void => {
    if (this.phase === "playing") this.pause();
  };

  private handleVisibility = (): void => {
    if (document.visibilityState === "hidden" && this.phase === "playing") this.pause();
  };

  private handleResize = (): void => {
    this.resize();
  };

  private handleOrientationChange = (): void => {
    window.setTimeout(() => this.resize(), 140);
  };

  /* --------------------------------------------------------------- sizing */

  private resize(): void {
    if (this.destroyed) return;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;

    const devicePixelRatio = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
    this.dpr = Math.min(devicePixelRatio, 2.5);
    this.width = rect.width;
    this.height = rect.height;

    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);

    // Fit the field into the area the shell's d-pad does not cover, then centre
    // it there. Fitting into the full canvas would put the bottom rows of the
    // board behind the buttons on a phone.
    const reserved = Math.min(CONTROLS_RESERVE, this.height * 0.4);
    const available = Math.max(1, this.height - reserved);

    this.scale = Math.min(this.width / GAME_W, available / GAME_H);
    this.offsetX = (this.width - GAME_W * this.scale) / 2;
    this.offsetY = (available - GAME_H * this.scale) / 2;
  }

  /* ------------------------------------------------------------ game state */

  private resetRun(): void {
    const row = Math.floor(ROWS / 2);
    const headCol = Math.floor(COLS / 2);
    this.body = Array.from({ length: START_LENGTH }, (_, index) => ({
      c: headCol - index,
      r: row,
    }));
    this.prevBody = this.body.map((cell) => ({ ...cell }));
    this.dir = "right";
    this.queued = [];
    this.score = 0;
    this.level = 1;
    this.eaten = 0;
    this.interval = stepInterval(1);
    this.moveTimer = 0;
    this.elapsed = 0;
    this.spawnFood();
  }

  /**
   * One move: consume a queued turn, then advance the head a cell and drop the
   * tail unless the head landed on the apple.
   */
  private step(): void {
    if (this.phase !== "playing") return;

    const next = this.queued.shift();
    if (next) this.dir = next;

    const head = this.body[0];
    if (!head) return;
    const delta = DIRECTIONS[this.dir];
    const nextHead: Cell = { c: head.c + delta.c, r: head.r + delta.r };

    this.prevBody = this.body.map((cell) => ({ ...cell }));

    if (nextHead.c < 0 || nextHead.c >= COLS || nextHead.r < 0 || nextHead.r >= ROWS) {
      this.die();
      return;
    }

    const grows = nextHead.c === this.food.c && nextHead.r === this.food.r;
    const nextBody: Cell[] = [nextHead, ...this.body.map((cell) => ({ ...cell }))];
    // The tail cell is vacated in this same step, so it is popped *before* the
    // self-collision test: entering the cell the tail is leaving is legal, and
    // that is exactly what a tight loop needs to feel fair.
    if (!grows) nextBody.pop();

    const bitten = nextBody
      .slice(1)
      .some((cell) => cell.c === nextHead.c && cell.r === nextHead.r);
    if (bitten) {
      this.die();
      return;
    }

    this.body = nextBody;
    if (grows) this.eat();
  }

  private eat(): void {
    this.eaten += 1;
    this.score += FOOD_POINTS * this.level;

    this.audio.tone(480 + this.level * 42, 0.055, "square", 0.07);

    const level = Math.min(MAX_LEVEL, 1 + Math.floor(this.eaten / FOOD_PER_LEVEL));
    if (level > this.level) {
      this.level = level;
      this.audio.tone(523, 0.08, "triangle", 0.08, 0.03);
      this.audio.tone(784, 0.08, "triangle", 0.08, 0.11);
      this.toast(`Level ${this.level}`);
    }

    this.interval = stepInterval(this.level);
    this.spawnFood();
    this.emitHud();
  }

  /** A random empty cell. If there is none the snake owns the board. */
  private spawnFood(): void {
    const occupied = new Set(this.body.map((cell) => cell.r * COLS + cell.c));
    const free: Cell[] = [];
    for (let r = 0; r < ROWS; r += 1) {
      for (let c = 0; c < COLS; c += 1) {
        if (!occupied.has(r * COLS + c)) free.push({ c, r });
      }
    }
    if (free.length === 0) {
      this.die();
      return;
    }
    this.food = free[Math.floor(Math.random() * free.length)] ?? free[0]!;
  }

  private die(): void {
    if (this.phase === "over") return;
    this.queued = [];
    this.audio.tone(330, 0.14, "sawtooth", 0.09);
    this.audio.tone(262, 0.14, "sawtooth", 0.09, 0.12);
    this.audio.tone(196, 0.22, "sawtooth", 0.09, 0.24);
    this.setPhase("over");
    this.events.onGameOver?.({ score: this.score, level: this.level });
  }

  /* --------------------------------------------------------------- update */

  private frame = (now: number): void => {
    if (this.destroyed) return;
    const previous = this.lastFrame || now;
    let dt = (now - previous) / 1000;
    this.lastFrame = now;
    // A backgrounded tab resumes with a huge delta; clamping keeps the snake
    // from teleporting across the board when the app comes back.
    if (dt > 0.25) dt = 0.25;
    if (dt < 0) dt = 0;

    if (this.phase === "playing") this.update(dt);
    this.draw();
    this.raf = requestAnimationFrame(this.frame);
  };

  private update(dt: number): void {
    this.elapsed += dt;
    this.moveTimer += dt;

    // At high levels the interval is shorter than a frame on a slow phone, so a
    // single frame may owe several steps; the guard bounds a long stall.
    let guard = 0;
    while (this.moveTimer >= this.interval && guard < 4) {
      this.moveTimer -= this.interval;
      guard += 1;
      this.step();
      if (this.phase !== "playing") break;
    }
  }

  /* ----------------------------------------------------------------- draw */

  /** How far through the current step we are, for the crawl between cells. */
  private progress(): number {
    if (this.phase !== "playing") return 1;
    return Math.min(1, this.moveTimer / this.interval);
  }

  private draw(): void {
    const { ctx } = this;

    // Letterbox in device space, so the bars are true black.
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, 0, this.width, this.height);

    ctx.setTransform(
      this.dpr * this.scale,
      0,
      0,
      this.dpr * this.scale,
      this.dpr * this.offsetX,
      this.dpr * this.offsetY,
    );

    this.drawField();
    this.drawFood();
    this.drawSnake();
  }

  private drawField(): void {
    const { ctx } = this;

    ctx.fillStyle = COLORS.board;
    ctx.fillRect(BOARD_X, BOARD_Y, BOARD_W, BOARD_H);

    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    for (let col = 1; col < COLS; col += 1) {
      ctx.beginPath();
      ctx.moveTo(BOARD_X + col * CELL + 0.5, BOARD_Y);
      ctx.lineTo(BOARD_X + col * CELL + 0.5, BOARD_Y + BOARD_H);
      ctx.stroke();
    }
    for (let row = 1; row < ROWS; row += 1) {
      ctx.beginPath();
      ctx.moveTo(BOARD_X, BOARD_Y + row * CELL + 0.5);
      ctx.lineTo(BOARD_X + BOARD_W, BOARD_Y + row * CELL + 0.5);
      ctx.stroke();
    }

    ctx.save();
    ctx.shadowColor = COLORS.borderGlow;
    ctx.shadowBlur = 18;
    ctx.strokeStyle = COLORS.border;
    ctx.lineWidth = 2;
    ctx.strokeRect(BOARD_X + 1, BOARD_Y + 1, BOARD_W - 2, BOARD_H - 2);
    ctx.restore();
  }

  private drawFood(): void {
    const { ctx } = this;
    const cx = BOARD_X + this.food.c * CELL + CELL / 2;
    const cy = BOARD_Y + this.food.r * CELL + CELL / 2;
    // A slow pulse, so the apple reads as the live thing on the board. It is
    // driven by the clock, not the step, so it moves even between steps.
    const radius = CELL * 0.3 * (1 + Math.sin(this.elapsed * 4) * 0.06);

    ctx.save();
    ctx.shadowColor = COLORS.foodGlow;
    ctx.shadowBlur = 14;
    ctx.fillStyle = COLORS.food;
    ctx.beginPath();
    ctx.arc(cx, cy + radius * 0.1, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Glint, stem and leaf: three shapes that make a red circle an apple.
    ctx.fillStyle = "rgba(255,255,255,.6)";
    ctx.beginPath();
    ctx.arc(cx - radius * 0.34, cy - radius * 0.3, radius * 0.26, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = COLORS.stem;
    ctx.fillRect(cx - radius * 0.05, cy - radius * 1.45, radius * 0.2, radius * 0.55);

    ctx.fillStyle = COLORS.leaf;
    ctx.fillRect(cx + radius * 0.15, cy - radius * 1.4, radius * 0.85, radius * 0.38);
  }

  private drawSnake(): void {
    const { ctx } = this;
    const progress = this.progress();
    const count = this.body.length;

    // Tail first, so the head is drawn on top of the neck it is entering.
    for (let index = count - 1; index >= 0; index -= 1) {
      const target = this.body[index];
      if (!target) continue;
      const from = this.prevBody[index] ?? target;
      const col = from.c + (target.c - from.c) * progress;
      const row = from.r + (target.r - from.r) * progress;

      const inset = index === 0 ? 1.5 : 2.5;
      const size = CELL - inset * 2;
      const x = BOARD_X + col * CELL + inset;
      const y = BOARD_Y + row * CELL + inset;

      if (index === 0) {
        ctx.save();
        ctx.shadowColor = "rgba(182,255,217,.55)";
        ctx.shadowBlur = 14;
        ctx.fillStyle = COLORS.head;
        this.roundRect(x, y, size, size, 8);
        ctx.fill();
        ctx.restore();
      } else {
        const shade =
          BODY_SHADES[Math.round((index / Math.max(1, count - 1)) * (BODY_SHADES.length - 1))];
        ctx.fillStyle = shade ?? COLORS.bodyEnd;
        this.roundRect(x, y, size, size, 6);
        ctx.fill();
      }
    }

    this.drawEyes(progress);
  }

  private drawEyes(progress: number): void {
    const { ctx } = this;
    const head = this.body[0];
    if (!head) return;
    const from = this.prevBody[0] ?? head;
    const cx = BOARD_X + (from.c + (head.c - from.c) * progress) * CELL + CELL / 2;
    const cy = BOARD_Y + (from.r + (head.r - from.r) * progress) * CELL + CELL / 2;

    const delta = DIRECTIONS[this.dir];
    const forward = CELL * 0.19;
    const sideways = CELL * 0.2;
    const radius = CELL * 0.085;

    ctx.fillStyle = COLORS.eye;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(
        cx + delta.c * forward - delta.r * sideways * side,
        cy + delta.r * forward + delta.c * sideways * side,
        radius,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  }

  private roundRect(x: number, y: number, w: number, h: number, radius: number): void {
    const { ctx } = this;
    const r = Math.min(radius, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}
