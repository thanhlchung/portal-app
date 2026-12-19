import {
  isEquallyWinning,
  scoreForColor,
  type Color,
  type RawEngineScore,
} from "@chess/core";

export interface MoveEvaluator {
  evaluate(fen: string): Promise<RawEngineScore>;
}

export interface AlternativeCheck {
  accepted: boolean;
  checkmate: boolean;
  beforeCp?: number;
  afterCp?: number;
  /** Engine best line from the position before the rejected move, in UCI. */
  bestLine?: string[];
  /** Engine PV from the position after a rejected move, in UCI. */
  refutation?: string[];
  error?: string;
}

/**
 * Decide whether a different legal move deserves to solve the puzzle.
 *
 * A checkmate needs no engine. Everything else is compared at the same search
 * depth, from the player's point of view, before and after the move, using the
 * rule in core's isEquallyWinning. Engine failures fail closed: the stored
 * solution remains the only accepted line rather than risking a false "solved".
 */
export async function checkAlternative(params: {
  beforeFen: string;
  afterFen: string;
  solverColor: Color;
  checkmate: boolean;
  evaluator: MoveEvaluator;
}): Promise<AlternativeCheck> {
  if (params.checkmate) return { accepted: true, checkmate: true };
  try {
    const before = await params.evaluator.evaluate(params.beforeFen);
    const after = await params.evaluator.evaluate(params.afterFen);
    const beforeCp = scoreForColor(before, params.solverColor);
    const afterCp = scoreForColor(after, params.solverColor);
    return {
      accepted: isEquallyWinning(beforeCp, afterCp),
      checkmate: false,
      beforeCp,
      afterCp,
      ...(before.pv && before.pv.length > 0 ? { bestLine: before.pv } : {}),
      ...(after.pv && after.pv.length > 0 ? { refutation: after.pv } : {}),
    };
  } catch (error) {
    return {
      accepted: false,
      checkmate: false,
      error: error instanceof Error ? error.message : "Stockfish could not evaluate the move",
    };
  }
}
