import type { Puzzle, PuzzleFile } from "./types.ts";
import { themesForPuzzle } from "./themes.ts";
import { buildReviewSteps } from "./solver.ts";

export interface RawPuzzleRow {
  id: string;
  fen: string;
  moves: string[];
  rating: number;
  ratingDeviation: number;
  popularity: number;
  themes: string[];
}

export interface PuzzleFilters {
  ratingMin: number;
  ratingMax: number;
  popularityMin: number;
  ratingDeviationMax: number;
  perRatingBucket: number;
}

/**
 * Working-set choices for the Lichess puzzle database.
 *
 * The file has millions of puzzles. A professional-looking subset is kept by
 * taking a uniform reservoir sample from each 100-point rating bucket, then
 * dropping anything whose stored line is not legal, leaving a predictable
 * change in every part of the rating range.
 */
export const DEFAULT_PUZZLE_FILTERS: PuzzleFilters = {
  ratingMin: 600,
  ratingMax: 2300,
  popularityMin: 80,
  ratingDeviationMax: 110,
  perRatingBucket: 1200,
};

export const LICHESS_PUZZLE_URL = "https://database.lichess.org/lichess_db_puzzle.csv.zst";
export const LICHESS_PUZZLE_LICENCE = "CC0-1.0";

/** A minimal CSV parser that survives quoted fields and escaped quotes. */
export function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]!;
    if (quoted) {
      if (char === '"') {
        if (line[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      fields.push(field);
      field = "";
    } else {
      field += char;
    }
  }
  fields.push(field);
  return fields;
}

/**
 * Parse one row of lichess_db_puzzle.csv.
 * Columns: PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags,DailyDate
 */
export function parseLichessPuzzleLine(line: string): RawPuzzleRow | null {
  const fields = parseCsvLine(line.replace(/\r$/, ""));
  if (fields.length < 8) return null;
  const [id, fen, moves, ratingS, deviationS, popularityS, , themesS] = fields;
  if (!id || !fen || !moves || !ratingS || !deviationS || !popularityS) return null;
  const rating = Number(ratingS);
  const ratingDeviation = Number(deviationS);
  const popularity = Number(popularityS);
  if (![rating, ratingDeviation, popularity].every(Number.isFinite)) return null;
  const moveList = moves.split(/\s+/).filter(Boolean);
  if (moveList.length < 2) return null;
  return {
    id,
    fen,
    moves: moveList,
    rating,
    ratingDeviation,
    popularity,
    themes: (themesS ?? "").split(/\s+/).filter(Boolean),
  };
}

export function passesPuzzleFilters(
  row: Pick<RawPuzzleRow, "rating" | "ratingDeviation" | "popularity">,
  filters: PuzzleFilters = DEFAULT_PUZZLE_FILTERS,
): boolean {
  return (
    Number.isFinite(row.rating) &&
    row.rating >= filters.ratingMin &&
    row.rating <= filters.ratingMax &&
    row.popularity >= filters.popularityMin &&
    row.ratingDeviation <= filters.ratingDeviationMax
  );
}

export function ratingBucket(rating: number): number {
  return Math.floor(rating / 100) * 100;
}

/**
 * Validate a puzzle's legal line and turn it into the stored shape.
 * Returns null for a position whose moves cannot be replayed or which has no
 * curriculum theme (every puzzle must tie to a theme the app can teach).
 */
export function toValidPuzzle(
  row: RawPuzzleRow,
  filters: PuzzleFilters = DEFAULT_PUZZLE_FILTERS,
): Puzzle | null {
  if (!passesPuzzleFilters(row, filters)) return null;
  if (themesForPuzzle(row.themes).length === 0) return null;
  try {
    buildReviewSteps({ fen: row.fen, moves: row.moves });
  } catch {
    return null;
  }
  return {
    id: row.id,
    fen: row.fen,
    moves: row.moves,
    rating: row.rating,
    ratingDeviation: row.ratingDeviation,
    popularity: row.popularity,
    themes: row.themes,
  };
}

export function makePuzzleFile(
  puzzles: Puzzle[],
  meta: Omit<PuzzleFile["meta"], "counts">,
): PuzzleFile {
  return {
    meta: { ...meta, counts: puzzles.length },
    puzzles,
  };
}

/** Small deterministic PRNG (mulberry32), used so importing twice is stable-ish. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Uniform reservoir sample per rating bucket. Only one pass is needed, and
 * memory stays bounded by (buckets × perRatingBucket).
 */
export class BucketReservoir {
  private readonly buckets = new Map<number, { rows: RawPuzzleRow[]; seen: number; rng: () => number }>();
  readonly candidates = { count: 0 };

  constructor(
    private readonly capacity: number,
    private readonly seed: number,
  ) {}

  add(row: RawPuzzleRow): void {
    const bucket = ratingBucket(row.rating);
    let entry = this.buckets.get(bucket);
    if (!entry) {
      entry = {
        rows: [],
        seen: 0,
        // A stable per-bucket stream keeps one rating band's sample from
        // shifting when the database adds rows in another band.
        rng: mulberry32((this.seed ^ Math.imul(bucket + 1, 0x9e3779b1)) >>> 0),
      };
      this.buckets.set(bucket, entry);
    }
    this.candidates.count += 1;
    entry.seen += 1;
    if (entry.rows.length < this.capacity) {
      entry.rows.push(row);
      return;
    }
    const index = Math.floor(entry.rng() * entry.seen);
    if (index < this.capacity) entry.rows[index] = row;
  }

  sampledRows(): RawPuzzleRow[] {
    return [...this.buckets.entries()]
      .sort(([a], [b]) => a - b)
      .flatMap(([, entry]) => entry.rows);
  }

  bucketCounts(): Record<number, number> {
    return Object.fromEntries(
      [...this.buckets.entries()].sort(([a], [b]) => a - b).map(([bucket, entry]) => [bucket, entry.rows.length]),
    );
  }
}
