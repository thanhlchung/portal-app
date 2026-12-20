import { useEffect, useRef, useState } from "react";
import type { RawEngineScore } from "@chess/core";
import { getEngine } from "./engine";
import { EVAL_BAR_DEPTH } from "./evalBar";

export type EvalStatus = "idle" | "loading" | "ready" | "error";

export interface EngineEvalState {
  status: EvalStatus;
  score: RawEngineScore | null;
  depth?: number;
  cached?: boolean;
}

export interface UseEngineEvalOptions {
  fen: string;
  enabled: boolean;
  depth?: number;
}

const cache = new Map<string, RawEngineScore>();

function cacheKey(fen: string, depth: number): string {
  return `${depth}:${fen.split(/\s+/).slice(0, 4).join(" ")}`;
}

/** Test hook for isolated browser/unit runs. */
export function clearEngineEvalCache(): void {
  cache.clear();
}

/**
 * Debounced, stale-safe evaluation for the review rail.
 *
 * The shared Stockfish worker is serial, so this is deliberately on-demand:
 * 200ms after the position settles, one depth-10 search, cached by board
 * position. A new step invalidates in-flight results; the previous value is not
 * shown against the new position.
 */
export function useEngineEval({ fen, enabled, depth = EVAL_BAR_DEPTH }: UseEngineEvalOptions): EngineEvalState {
  const [state, setState] = useState<EngineEvalState>({ status: "idle", score: null });
  const generation = useRef(0);

  useEffect(() => {
    const request = ++generation.current;
    if (!enabled || !fen) {
      setState({ status: "idle", score: null });
      return;
    }
    const key = cacheKey(fen, depth);
    const cached = cache.get(key);
    if (cached) {
      setState({ status: "ready", score: cached, depth: cached.depth, cached: true });
      return;
    }
    setState({ status: "loading", score: null });
    const timer = window.setTimeout(() => {
      void getEngine()
        .evaluate(fen, depth)
        .then((score) => {
          if (request !== generation.current) return;
          cache.set(key, score);
          setState({ status: "ready", score, depth: score.depth, cached: false });
        })
        .catch(() => {
          if (request === generation.current) setState({ status: "error", score: null });
        });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      generation.current += 1;
    };
  }, [fen, enabled, depth]);

  return state;
}
