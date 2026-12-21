import { describe, expect, it } from "vitest";
import type { EngineEvalState } from "./useEngineEval";
import { bestMoveSuggestion } from "./bestMove";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const AFTER_E4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
const PROMOTION = "4k3/P7/8/8/8/8/8/4K3 w - - 0 1";

function ready(sideToMove: "w" | "b", bestMove: string): EngineEvalState {
  return {
    status: "ready",
    score: { sideToMove, type: "cp", value: 20, depth: 10, bestMove },
    depth: 10,
  };
}

describe("bestMoveSuggestion", () => {
  it("shows Stockfish's best move in SAN for the player's turn", () => {
    expect(bestMoveSuggestion(ready("w", "e2e4"), START, "w", true)).toEqual({
      from: "e2",
      to: "e4",
      san: "e4",
    });
    expect(bestMoveSuggestion(ready("b", "e7e5"), AFTER_E4, "b", true)).toMatchObject({
      from: "e7",
      to: "e5",
      san: "e5",
    });
  });

  it("hides when it is not the player's turn or the position belongs to the opponent", () => {
    expect(bestMoveSuggestion(ready("w", "e2e4"), START, "w", false)).toBeNull();
    expect(bestMoveSuggestion(ready("b", "e7e5"), AFTER_E4, "w", true)).toBeNull();
  });

  it("hides while loading or when there is no engine move", () => {
    expect(bestMoveSuggestion({ status: "loading", score: null }, START, "w", true)).toBeNull();
    expect(
      bestMoveSuggestion({ status: "ready", score: { sideToMove: "w", type: "cp", value: 0, depth: 10 } }, START, "w", true),
    ).toBeNull();
  });

  it("handles promotions", () => {
    expect(bestMoveSuggestion(ready("w", "a7a8q"), PROMOTION, "w", true)).toMatchObject({
      from: "a7",
      to: "a8",
      san: "a8=Q+",
    });
  });
});
