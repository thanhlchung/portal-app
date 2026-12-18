import type { Color } from "./types.ts";

/** A mate is worth more than any material advantage. */
export const MATE_SCORE_CP = 100_000;
/** "Winning" starts at +1.5 pawns for the player being tested. */
export const WIN_THRESHOLD_CP = 150;
/** A different move is "equally winning" if it gives up at most one pawn. */
export const EQUAL_MARGIN_CP = 100;

export interface RawEngineScore {
  sideToMove: Color;
  type: "cp" | "mate";
  /** UCI score from the side-to-move perspective. */
  value: number;
  depth: number;
  bestMove?: string;
  /** Principal variation from the same search, when the engine reported one. */
  pv?: string[];
}

/**
 * Convert an engine score to centipawns from one colour's point of view.
 * Any forced mate is collapsed to ±MATE_SCORE_CP, because a mate in three is
 * still a win even if a mate in two existed.
 */
export function scoreForColor(score: RawEngineScore, color: Color): number {
  const sign = score.sideToMove === color ? 1 : -1;
  if (score.type === "mate") {
    return sign * Math.sign(score.value || 1) * MATE_SCORE_CP;
  }
  return sign * score.value;
}

/**
 * The published rule: a different move is accepted if it still leaves a
 * winning position and gives up no more than one pawn compared with the
 * engine's best play. Checkmate is always winning.
 */
export function isEquallyWinning(beforeCp: number, afterCp: number): boolean {
  if (afterCp >= MATE_SCORE_CP) return true;
  if (afterCp <= -MATE_SCORE_CP) return false;
  return afterCp >= WIN_THRESHOLD_CP && afterCp >= beforeCp - EQUAL_MARGIN_CP;
}

/** Display helper: "+3.2" or "-M4". */
export function formatScore(score: RawEngineScore, color: Color): string {
  const sign = score.sideToMove === color ? 1 : -1;
  if (score.type === "mate") {
    const moves = Math.abs(score.value);
    if (score.value === 0) return sign > 0 ? "M0" : "-M0";
    return `${sign * Math.sign(score.value) > 0 ? "M" : "-M"}${moves}`;
  }
  const pawns = (sign * score.value) / 100;
  return `${pawns >= 0 ? "+" : ""}${pawns.toFixed(1)}`;
}
