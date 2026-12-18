import { useCallback, useEffect, useState } from "react";
import type { PuzzleDataset } from "@chess/core";

let cache: PuzzleDataset | null = null;
let inFlight: Promise<PuzzleDataset> | null = null;

const BASE = import.meta.env.BASE_URL.endsWith("/") ? import.meta.env.BASE_URL : `${import.meta.env.BASE_URL}/`;

function isDataset(value: unknown): value is PuzzleDataset {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { puzzles?: unknown; meta?: unknown };
  return Array.isArray(candidate.puzzles) && typeof candidate.meta === "object" && candidate.meta !== null;
}

export async function loadPuzzleDataset(): Promise<PuzzleDataset> {
  if (cache) return cache;
  if (inFlight) return inFlight;
  inFlight = fetch(`${BASE}data/puzzles.json`)
    .then(async (response) => {
      if (!response.ok) throw new Error(`Puzzle data request failed (${response.status})`);
      const value: unknown = await response.json();
      if (!isDataset(value)) throw new Error("Puzzle data has an unexpected shape");
      cache = value;
      return value;
    })
    .catch((error: unknown) => {
      inFlight = null;
      throw error;
    });
  return inFlight;
}

export type DatasetStatus = "idle" | "loading" | "ready" | "error";

export interface DatasetState {
  status: DatasetStatus;
  data: PuzzleDataset | null;
  error: string | null;
}

/**
 * Load the puzzle working set when a screen actually needs it. A rejected load
 * is not cached, and reload() retries it.
 */
export function usePuzzleDataset(shouldLoad: boolean): DatasetState & { reload: () => void } {
  const [state, setState] = useState<DatasetState>(() =>
    cache
      ? { status: "ready", data: cache, error: null }
      : { status: "idle", data: null, error: null },
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!shouldLoad) return;
    if (cache) {
      setState((previous) =>
        previous.status === "ready" ? previous : { status: "ready", data: cache, error: null },
      );
      return;
    }
    let alive = true;
    setState({ status: "loading", data: null, error: null });
    loadPuzzleDataset()
      .then((data) => {
        if (alive) setState({ status: "ready", data, error: null });
      })
      .catch((error: unknown) => {
        if (!alive) return;
        setState({
          status: "error",
          data: null,
          error: error instanceof Error ? error.message : "Could not load puzzle data",
        });
      });
    return () => {
      alive = false;
    };
  }, [shouldLoad, attempt]);

  const reload = useCallback(() => {
    setState({ status: "loading", data: null, error: null });
    setAttempt((value) => value + 1);
  }, []);

  return { ...state, reload };
}

/** Only for tests. */
export function clearPuzzleCache(): void {
  cache = null;
  inFlight = null;
}
