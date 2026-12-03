/**
 * Headless tests for the Snake simulation.
 *
 * Snake's rules are simple and its failure modes are not: a snake that can
 * reverse into itself, a tail that cannot be followed into the cell it just
 * left, an apple that spawns under the body, a turn lost because two presses
 * arrived before the next step. Each of those is a specific test below.
 *
 * The simulation is driven by calling `step()` directly rather than by frame
 * timing, so a run of forty moves is deterministic and instant.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fakeCanvas, listenerCount, resetHarness, step } from "../shared/testHarness";
import { COLS, FOOD_POINTS, START_LENGTH, stepInterval } from "./constants";
import { SnakeGame } from "./engine";
import type { Direction, GameEvents, GameResult } from "./types";

interface Cell {
  c: number;
  r: number;
}

interface Internals {
  phase: string;
  body: Cell[];
  prevBody: Cell[];
  dir: Direction;
  queued: Direction[];
  food: Cell;
  score: number;
  level: number;
  eaten: number;
  interval: number;
  moveTimer: number;
  step(): void;
  update(dt: number): void;
}

function internalsOf(game: SnakeGame): Internals {
  return game as unknown as Internals;
}

/** One move, without waiting for the animation loop's clock. */
function tick(game: SnakeGame, count = 1): void {
  const internals = internalsOf(game);
  for (let index = 0; index < count; index += 1) internals.step();
}

function makeGame(events: GameEvents = {}): SnakeGame {
  resetHarness();
  return new SnakeGame(fakeCanvas(), events);
}

/** Put the apple directly in front of the head, then eat it. */
function eatAhead(game: SnakeGame): void {
  const internals = internalsOf(game);
  const head = internals.body[0]!;
  internals.food = { c: head.c + 1, r: head.r };
  tick(game);
}

function onBody(game: SnakeGame, cell: Cell): boolean {
  return internalsOf(game).body.some((part) => part.c === cell.c && part.r === cell.r);
}

let game: SnakeGame;
let reported: GameResult | null;

beforeEach(() => {
  reported = null;
  game = makeGame({ onGameOver: (finished) => { reported = finished; } });
});

afterEach(() => {
  game.destroy();
});

describe("snake engine", () => {
  it("idles until a run is started", () => {
    assert.equal(game.currentPhase, "idle");
    step(2);
    assert.equal(game.currentPhase, "idle");
    // The idle board still has a snake and an apple on it: the start panel sits
    // over a board that looks like the game, not over an empty canvas.
    assert.equal(game.hud.length, START_LENGTH);
    assert.equal(onBody(game, internalsOf(game).food), false);
  });

  it("starts four cells long heading right on the centre row", () => {
    game.start();
    assert.equal(game.currentPhase, "playing");
    assert.deepEqual(game.hud, { score: 0, level: 1, length: START_LENGTH });

    const internals = internalsOf(game);
    assert.equal(internals.dir, "right");
    assert.deepEqual(internals.queued, []);
    const head = internals.body[0]!;
    assert.equal(head.c, Math.floor(COLS / 2));
    // The body trails to the left of the head, one cell per segment.
    internals.body.forEach((cell, index) => {
      assert.equal(cell.r, head.r);
      assert.equal(cell.c, head.c - index);
    });
  });

  it("moves exactly one cell a step and keeps its length", () => {
    game.start();
    const internals = internalsOf(game);
    const head = internals.body[0]!;

    tick(game);

    assert.equal(internals.body[0]!.c, head.c + 1);
    assert.equal(internals.body[0]!.r, head.r);
    assert.equal(internals.body.length, START_LENGTH);
    // The interpolator needs the previous cells, so the step must record them.
    assert.deepEqual(internals.prevBody[0], head);
  });

  it("never turns back into its own neck", () => {
    game.start();
    const internals = internalsOf(game);
    const head = internals.body[0]!;

    game.setInput("left", true);
    assert.deepEqual(internals.queued, [], "a reversal must not even be queued");
    tick(game);

    assert.equal(internals.dir, "right");
    assert.equal(internals.body[0]!.c, head.c + 1);
  });

  it("queues two turns, so a quick tap-tap really turns twice", () => {
    game.start();
    const internals = internalsOf(game);
    const head = internals.body[0]!;

    // Both presses arrive before the next step — the common phone case, where
    // the second tap lands inside a single 0.16 s step.
    game.setInput("up", true);
    game.setInput("right", true);
    assert.deepEqual(internals.queued, ["up", "right"]);

    tick(game);
    assert.equal(internals.dir, "up");
    assert.deepEqual(internals.body[0], { c: head.c, r: head.r - 1 });

    tick(game);
    assert.equal(internals.dir, "right");
    assert.deepEqual(internals.body[0], { c: head.c + 1, r: head.r - 1 });
  });

  it("drops a third turn pressed before the snake has moved", () => {
    game.start();
    const internals = internalsOf(game);
    // Three turns in one step cannot all be valid: the third is dropped rather
    // than kept, so the queue cannot be used to bank up a cheat sequence.
    game.setInput("up", true);
    game.setInput("right", true);
    game.setInput("down", true);
    assert.equal(internals.queued.length, 2);
    assert.deepEqual(internals.queued, ["right", "down"]);
  });

  it("eats an apple: grows a cell, scores, and respawns the apple off the body", () => {
    game.start();
    const internals = internalsOf(game);
    const before = internals.body.length;

    eatAhead(game);

    assert.equal(internals.body.length, before + 1);
    assert.equal(internals.score, FOOD_POINTS);
    assert.equal(game.hud.length, before + 1);
    assert.equal(onBody(game, internals.food), false, "the apple must not land on the snake");
  });

  it("raises a level every four apples and shortens the step", () => {
    game.start();
    const internals = internalsOf(game);
    const points = internals.interval;
    assert.equal(points, stepInterval(1));

    for (let apple = 0; apple < 4; apple += 1) eatAhead(game);

    assert.equal(internals.level, 2);
    assert.equal(game.hud.level, 2);
    assert.equal(internals.interval, stepInterval(2));
    assert.ok(internals.interval < points, "level 2 must be faster than level 1");
    // Four apples at level 1, ten points each; the fifth is eaten at level 2.
    assert.equal(internals.score, FOOD_POINTS * 4);

    eatAhead(game);
    assert.equal(internals.score, FOOD_POINTS * 4 + FOOD_POINTS * 2);
  });

  it("ends the run on the wall and reports the score", () => {
    game.start();

    const internals = internalsOf(game);
    // Head in the last column: one more step right is off the board.
    internals.body = [19, 18, 17, 16].map((c) => ({ c, r: 10 }));
    internals.dir = "right";

    tick(game);

    assert.equal(game.currentPhase, "over");
    assert.deepEqual(reported, { score: 0, level: 1 });
    assert.equal(internals.body.length, 4, "a dead snake keeps its shape on screen");
  });

  it("ends the run when the snake bites itself", () => {
    game.start();
    const internals = internalsOf(game);
    // A loop whose neck is one cell to the right of the head.
    internals.body = [
      { c: 5, r: 5 },
      { c: 6, r: 5 },
      { c: 6, r: 6 },
      { c: 5, r: 6 },
      { c: 4, r: 6 },
    ];
    internals.dir = "right";

    tick(game);

    assert.equal(game.currentPhase, "over");
  });

  it("lets the head follow into the cell the tail is vacating", () => {
    game.start();
    const internals = internalsOf(game);
    // A tight U: the tail is exactly where the head is about to move.
    internals.body = [
      { c: 5, r: 5 },
      { c: 5, r: 6 },
      { c: 6, r: 6 },
      { c: 6, r: 5 },
    ];
    internals.dir = "right";

    tick(game);

    assert.equal(game.currentPhase, "playing", "the vacated tail cell is legal to enter");
    assert.deepEqual(internals.body[0], { c: 6, r: 5 });
    assert.equal(internals.body.length, 4);
  });

  it("pauses without moving, and resumes where it stopped", () => {
    game.start();
    const internals = internalsOf(game);
    tick(game);
    const head = internals.body[0]!;

    game.pause();
    assert.equal(game.currentPhase, "paused");
    internals.update(1);
    assert.deepEqual(internals.body[0], head, "a paused snake must not move");

    game.resume();
    assert.equal(game.currentPhase, "playing");
    tick(game);
    assert.equal(internals.body[0]!.c, head.c + 1);
  });

  it("clears a queued turn when paused, so it does not fire on resume", () => {
    game.start();
    const internals = internalsOf(game);
    game.setInput("up", true);
    assert.equal(internals.queued.length, 1);

    game.pause();
    assert.deepEqual(internals.queued, []);

    game.resume();
    tick(game);
    assert.equal(internals.dir, "right");
  });

  it("ignores unknown controls and button releases", () => {
    game.start();
    const internals = internalsOf(game);

    game.setInput("jump", true);
    game.setInput("up", false);
    assert.deepEqual(internals.queued, []);

    // Directions pressed while the run is not playing are not banked either.
    game.setInput("up", true);
    game.pause();
    game.setInput("down", true);
    assert.deepEqual(internals.queued, []);
  });

  it("starts a fresh run from the game-over screen", () => {
    game.start();
    const internals = internalsOf(game);
    eatAhead(game);
    internals.body = [{ c: 19, r: 10 }];
    internals.dir = "right";
    tick(game);
    assert.equal(game.currentPhase, "over");

    game.primaryAction();

    assert.equal(game.currentPhase, "playing");
    assert.deepEqual(game.hud, { score: 0, level: 1, length: START_LENGTH });
    assert.equal(internals.interval, stepInterval(1));
  });

  it("advances on its own frames", () => {
    game.start();
    const internals = internalsOf(game);
    const head = internals.body[0]!;

    // Twelve 16 ms frames: the first reports no elapsed time, and the level-1
    // step is 0.16 s, so this is exactly one move.
    step(12);

    assert.equal(internals.body[0]!.c, head.c + 1);
  });

  it("removes every listener when destroyed", () => {
    const keydown = listenerCount("keydown");
    const visibility = listenerCount("visibilitychange");
    assert.ok(keydown > 0);
    assert.ok(visibility > 0);

    game.destroy();

    assert.equal(listenerCount("keydown"), keydown - 1);
    assert.equal(listenerCount("visibilitychange"), visibility - 1);
  });
});
