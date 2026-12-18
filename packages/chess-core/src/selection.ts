import type { Puzzle, ThemeId } from "./types.ts";
import { matchesTheme } from "./themes.ts";

export interface AttemptHistoryItem {
  puzzleId: string;
  solved: boolean;
  createdAt: string;
}

export interface ExclusionOptions {
  now?: Date;
  /** Solved puzzles are not selected again for this many days. */
  repeatSolvedDays: number;
  /** Every attempted puzzle is held back for this long to avoid rapid repeats. */
  recentMinutes?: number;
  /** Puzzles waiting in the spaced-review queue are not normal candidates. */
  reviewIds?: ReadonlySet<string>;
}

export const DEFAULT_REPEAT_DAYS = 30;
export const DEFAULT_RECENT_MINUTES = 20;

/** Ratings windows are widened in this order until a candidate is found. */
export const RATING_WINDOWS: readonly number[] = [150, 250, 400, 600, 900, Infinity];

function parseTime(value: string): number | null {
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Puzzle ids that must not be selected right now.
 *
 * A solved puzzle is protected for the whole repeat period. Failed puzzles are
 * held back only by the short recent window here; callers also pass the review
 * queue's ids so misses come back through the spaced-review scheduler rather
 * than through normal new-material selection.
 */
export function exclusionSet(
  attempts: readonly AttemptHistoryItem[],
  options: ExclusionOptions,
): Set<string> {
  const now = (options.now ?? new Date()).getTime();
  const repeatCutoff = now - options.repeatSolvedDays * 86_400_000;
  const recentCutoff = now - (options.recentMinutes ?? DEFAULT_RECENT_MINUTES) * 60_000;
  const excluded = new Set<string>();

  for (const attempt of attempts) {
    const at = parseTime(attempt.createdAt);
    if (at === null || at > now) continue;
    if (at >= recentCutoff) excluded.add(attempt.puzzleId);
    if (attempt.solved && at >= repeatCutoff) excluded.add(attempt.puzzleId);
  }
  if (options.reviewIds) {
    for (const puzzleId of options.reviewIds) excluded.add(puzzleId);
  }
  return excluded;
}

export interface SelectPuzzleOptions {
  /** Rating the player is currently working at (overall or a theme rating). */
  targetRating: number;
  /** Restrict to a curriculum theme. */
  theme?: ThemeId;
  excludeIds?: ReadonlySet<string>;
  rng?: () => number;
  /** First window to try; the ladder in RATING_WINDOWS is appended to it. */
  baseWindow?: number;
}

function randomIndex(length: number, rng: () => number): number {
  const value = rng();
  const safe = Number.isFinite(value) ? Math.min(Math.max(value, 0), 0.999999999999) : 0;
  return Math.floor(safe * length);
}

function windowsFor(baseWindow?: number): number[] {
  if (baseWindow === undefined) return [...RATING_WINDOWS];
  return [baseWindow, ...RATING_WINDOWS.filter((value) => value > baseWindow)];
}

/**
 * Pick a puzzle within a widening window around the target rating.
 *
 * Steps:
 * 1. Remove excluded puzzles and, when set, puzzles outside the theme.
 * 2. Try ±150 rating, then wider windows.
 * 3. Choose uniformly inside the first window that has a candidate.
 *
 * A solved puzzle protected by the repeat period is never brought back just
 * to fill a window; if nothing remains the caller should show an empty state.
 */
export function selectPuzzle(
  puzzles: readonly Puzzle[],
  options: SelectPuzzleOptions,
): Puzzle | null {
  const rng = options.rng ?? Math.random;
  const excluded = options.excludeIds;
  const pool: Puzzle[] = [];

  for (const puzzle of puzzles) {
    if (excluded?.has(puzzle.id)) continue;
    if (options.theme && !matchesTheme(puzzle, options.theme)) continue;
    pool.push(puzzle);
  }
  if (pool.length === 0) return null;

  for (const window of windowsFor(options.baseWindow)) {
    const candidates = pool.filter((puzzle) =>
      window === Infinity ? true : Math.abs(puzzle.rating - options.targetRating) <= window,
    );
    if (candidates.length > 0) {
      return candidates[randomIndex(candidates.length, rng)] ?? null;
    }
  }
  return null;
}

/** Number of puzzles currently selectable for a mode, ignoring the rating window. */
export function availablePuzzleCount(
  puzzles: readonly Puzzle[],
  options: Pick<SelectPuzzleOptions, "theme" | "excludeIds">,
): number {
  let count = 0;
  for (const puzzle of puzzles) {
    if (options.excludeIds?.has(puzzle.id)) continue;
    if (options.theme && !matchesTheme(puzzle, options.theme)) continue;
    count += 1;
  }
  return count;
}
