/** Shared, dependency-light types for the chess trainer. */

export type Color = "w" | "b";

export type ThemeId =
  | "hanging-piece"
  | "fork"
  | "pin"
  | "skewer"
  | "discovered-attack"
  | "double-check"
  | "removing-defender"
  | "deflection"
  | "decoy"
  | "overloading"
  | "back-rank-mate"
  | "mating-pattern"
  | "zwischenzug"
  | "trapped-piece"
  | "quiet-move";

export interface Theme {
  id: ThemeId;
  name: string;
  summary: string;
  /**
   * Lichess puzzle-database tags that make a puzzle part of this theme.
   * Lichess has no separate "overloading" tag; its documentation describes
   * deflection as sometimes being called overloading, so it reuses that tag.
   */
  tags: readonly string[];
}

/**
 * A puzzle as stored in the compact Lichess working set.
 *
 * `moves[0]` is the opponent's setup move. The player's first move is
 * `moves[1]`; odd indexes are always the player, even indexes the opponent.
 */
export interface Puzzle {
  id: string;
  fen: string;
  moves: string[];
  rating: number;
  ratingDeviation: number;
  popularity: number;
  themes: string[];
}

export interface PuzzleFile {
  meta: {
    source: string;
    sourceUrl: string;
    licence: string;
    generatedAt: string;
    filters: {
      ratingMin: number;
      ratingMax: number;
      popularityMin: number;
      ratingDeviationMax: number;
      perRatingBucket: number;
    };
    rawCandidates: number;
    sampled: number;
    counts: number;
  };
  puzzles: Puzzle[];
}

export interface PuzzleDataset {
  meta: PuzzleFile["meta"];
  puzzles: Puzzle[];
}

/**
 * A Glicko-2 rating state. Ratings here are always on the familiar
 * 1500-centred scale, not Glicko-2's internal (mu, phi) scale.
 */
export interface RatingState {
  rating: number;
  deviation: number;
  volatility: number;
}

export type BoardThemeId = "green" | "blue" | "walnut" | "slate";

export type TrainingMode = "mixed" | "personal" | ThemeId;

export type AttemptReason = "solved" | "alternate" | "wrong" | "hint3" | "timeout";

export interface MoveInput {
  from: string;
  to: string;
  promotion?: string;
}

export interface PlayedMove extends MoveInput {
  color: Color;
  uci: string;
  san: string;
}

export interface ReviewStep {
  fen: string;
  /** Move that led to this position; null for the initial position. */
  move: PlayedMove | null;
}
