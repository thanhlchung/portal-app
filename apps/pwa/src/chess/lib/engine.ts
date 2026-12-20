import type { RawEngineScore } from "@chess/core";

const BASE = import.meta.env.BASE_URL.endsWith("/")
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL}/`;

export const ENGINE_WORKER_URL = `${BASE}engine/stockfish.wasm.js`;
const ENGINE_ERROR = "__chess_engine_error__";

class EngineTimeoutError extends Error {}

/**
 * A tiny promise queue in front of Stockfish.
 *
 * UCI allows one search at a time, so callers queue; each search is a single
 * `go depth N`. The worker is loaded lazily (2.2 MB) and only when a move needs
 * checking, never on the critical path of the next puzzle or a normal move.
 */
export class StockfishEngine {
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private listeners = new Set<(line: string) => void>();
  private skill = 20;

  private emit(line: string): void {
    for (const listener of [...this.listeners]) listener(line);
  }

  private handleMessage(event: MessageEvent): void {
    const data: unknown = event.data;
    let line = "";
    if (typeof data === "string") line = data;
    else if (
      typeof data === "object" &&
      data !== null &&
      "uci" in data &&
      typeof (data as { uci?: unknown }).uci === "string"
    ) {
      line = (data as { uci: string }).uci;
    }
    if (line) this.emit(line);
  }

  private onLine(listener: (line: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private send(command: string): void {
    this.worker?.postMessage(command);
  }

  private waitFor(predicate: (line: string) => boolean, timeoutMs: number, onTimeout?: () => void): Promise<void> {
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      let off: () => void = () => undefined;
      const cleanup = (): void => {
        if (timer) clearTimeout(timer);
        off();
      };
      off = this.onLine((line) => {
        if (line === ENGINE_ERROR) {
          cleanup();
          reject(new Error("Stockfish worker failed"));
          return;
        }
        if (predicate(line)) {
          cleanup();
          resolve();
        }
      });
      timer = setTimeout(() => {
        cleanup();
        onTimeout?.();
        reject(new EngineTimeoutError("Stockfish timed out"));
      }, timeoutMs);
    });
  }

  private async spawn(): Promise<void> {
    if (typeof Worker === "undefined") throw new Error("Web Workers are not available");
    const worker = new Worker(ENGINE_WORKER_URL);
    this.worker = worker;
    worker.onmessage = (event) => this.handleMessage(event);
    worker.onerror = () => {
      this.emit(ENGINE_ERROR);
      this.ready = null;
      this.skill = 20;
      worker.terminate();
      if (this.worker === worker) this.worker = null;
    };

    const uciOk = this.waitFor((line) => line.includes("uciok"), 10_000);
    worker.postMessage("uci");
    await uciOk;

    // Hash keeps repeated position searches fast. The build is single-threaded,
    // so there is no Threads option to set.
    worker.postMessage("setoption name Hash value 16");
    const readyOk = this.waitFor((line) => line.includes("readyok"), 10_000);
    worker.postMessage("isready");
    await readyOk;
    this.skill = 20;
  }

  /**
   * Apply a Stockfish Skill Level and wait for the worker to acknowledge it.
   * The option is stateful, so every search path must restore full strength
   * before another caller's evaluation runs.
   */
  private async setSkill(skill: number): Promise<void> {
    const next = Math.max(0, Math.min(20, Math.round(skill)));
    if (this.skill === next) return;
    const ready = this.waitFor((line) => line.includes("readyok"), 5_000);
    this.send(`setoption name Skill Level value ${next}`);
    this.send("isready");
    await ready;
    this.skill = next;
  }

  private async ensureReady(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = this.spawn().catch((error: unknown) => {
      this.ready = null;
      this.worker?.terminate();
      this.worker = null;
      throw error;
    });
    return this.ready;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  /** Optionally warm the worker and handshake before a move needs evaluation. */
  prewarm(): Promise<void> {
    return this.enqueue(() => this.ensureReady());
  }

  evaluate(fen: string, depth = 12): Promise<RawEngineScore> {
    return this.enqueue(async () => {
      await this.ensureReady();
      // A previous Play mode move may have lowered the Skill Level; analysis
      // checks and the review eval bar always need full-strength Stockfish.
      await this.setSkill(20);
      return this.evaluateNow(fen, depth);
    });
  }

  /**
   * Choose the engine's move for Play mode at a particular Skill Level.
   *
   * The search reuses the same depth-based evaluator, then always restores
   * Skill Level 20 so the next analysis/check is unaffected. Returns a UCI move
   * (including a promotion suffix when needed) or null if the engine has none.
   */
  chooseMove(fen: string, skill: number, depth = 4): Promise<string | null> {
    return this.enqueue(async () => {
      await this.ensureReady();
      await this.setSkill(skill);
      try {
        const result = await this.evaluateNow(fen, depth);
        return result.bestMove ?? null;
      } finally {
        try {
          await this.setSkill(20);
        } catch {
          // The worker failed during the search; the next ensureReady restarts it.
        }
      }
    });
  }

  private async evaluateNow(fen: string, depth: number): Promise<RawEngineScore> {
    await this.ensureReady();
    const sideToMove = fen.split(/\s+/)[1];
    if (sideToMove !== "w" && sideToMove !== "b") throw new Error("Invalid FEN for evaluation");

    const collected: string[] = [];
    const offCollect = this.onLine((line) => collected.push(line));
    let timedOut = false;
    try {
      const bestmove = this.waitFor((line) => line.startsWith("bestmove"), 8_000, () => this.send("stop"));
      this.send(`position fen ${fen}`);
      this.send(`go depth ${depth}`);
      await bestmove;
    } catch (error) {
      if (error instanceof EngineTimeoutError) {
        timedOut = true;
        try {
          const stopped = this.waitFor((line) => line.startsWith("bestmove"), 1_500);
          this.send("stop");
          await stopped;
        } catch {
          // Fall through with whatever score lines arrived before the timeout.
        }
      } else {
        throw error;
      }
    } finally {
      offCollect();
    }

    let best: { type: "cp" | "mate"; value: number; depth: number; pv?: string[] } | null = null;
    let bestMove: string | undefined;
    for (const line of collected) {
      if (line.startsWith("bestmove ")) {
        const [, move] = line.split(/\s+/);
        if (move && move !== "(none)") bestMove = move;
        continue;
      }
      if (!line.startsWith("info ")) continue;
      const score = /\bscore (cp|mate) (-?\d+)\b/.exec(line);
      if (!score) continue;
      const depthMatch = /\bdepth (\d+)\b/.exec(line);
      const pvMatch = /\bpv ([^]+)$/.exec(line);
      best = {
        type: score[1] === "mate" ? "mate" : "cp",
        value: Number(score[2]),
        depth: depthMatch ? Number(depthMatch[1]) : 0,
        ...(pvMatch?.[1] ? { pv: pvMatch[1].trim().split(/\s+/) } : {}),
      };
    }
    if (!best) {
      throw new Error(timedOut ? "Stockfish returned no evaluation" : "Stockfish returned no score");
    }
    return {
      sideToMove,
      type: best.type,
      value: best.value,
      depth: best.depth,
      ...(bestMove ? { bestMove } : {}),
      ...(best.pv ? { pv: best.pv } : {}),
    };
  }
}

let sharedEngine: StockfishEngine | null = null;

export function getEngine(): StockfishEngine {
  if (!sharedEngine) sharedEngine = new StockfishEngine();
  return sharedEngine;
}
