import {
  MATE_SCORE_CP,
  formatScore,
  scoreForColor,
  type Color,
  type RawEngineScore,
} from "@chess/core";

/** Depth used by the review eval rail; the move-acceptance check stays at 12. */
export const EVAL_BAR_DEPTH = 10;

export interface EvalView {
  /** Centipawns from the player's perspective. */
  cp: number;
  /** 0..1 share for the player; a logistic curve, not a linear bar. */
  winProbability: number;
  /** "+1.2", "M4" or "-M4" from the player's perspective. */
  label: string;
}

export function evalWinProbability(cp: number): number {
  if (cp >= MATE_SCORE_CP) return 1;
  if (cp <= -MATE_SCORE_CP) return 0;
  return 1 / (1 + 10 ** (-cp / 400));
}

export function evalView(score: RawEngineScore, playerColor: Color): EvalView {
  const cp = scoreForColor(score, playerColor);
  return {
    cp,
    winProbability: evalWinProbability(cp),
    label: formatScore(score, playerColor),
  };
}
