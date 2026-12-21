import { Chess } from "chess.js";
import { parseUci, type Color } from "@chess/core";
import type { EngineEvalState } from "./useEngineEval";

export interface BestMoveSuggestion {
  from: string;
  to: string;
  san: string;
}

/**
 * Stockfish's best move for the player's turn, converted to SAN for the Play
 * hint. Only the live evaluation is used; while Stockfish is thinking or the
 * player's move is waiting for Confirm the position belongs to the opponent and
 * no suggestion is returned.
 */
export function bestMoveSuggestion(
  evaluation: EngineEvalState,
  fen: string,
  playerColor: Color,
  playerTurn: boolean,
): BestMoveSuggestion | null {
  if (!playerTurn || evaluation.status !== "ready" || !evaluation.score?.bestMove) return null;
  if (evaluation.score.sideToMove !== playerColor) return null;
  const input = parseUci(evaluation.score.bestMove);
  if (!input) return null;
  try {
    const board = new Chess(fen);
    const move = board.move(input);
    return move ? { from: move.from, to: move.to, san: move.san } : null;
  } catch {
    return null;
  }
}
