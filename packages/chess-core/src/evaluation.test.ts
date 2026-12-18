import { describe, expect, it } from "vitest";
import {
  EQUAL_MARGIN_CP,
  MATE_SCORE_CP,
  isEquallyWinning,
  scoreForColor,
  type RawEngineScore,
} from "./index.ts";

function score(overrides: Partial<RawEngineScore>): RawEngineScore {
  return { sideToMove: "w", type: "cp", value: 0, depth: 12, ...overrides };
}

describe("scoreForColor", () => {
  it("keeps a score for the side to move and negates it for the other colour", () => {
    expect(scoreForColor(score({ sideToMove: "w", value: 120 }), "w")).toBe(120);
    expect(scoreForColor(score({ sideToMove: "w", value: 120 }), "b")).toBe(-120);
  });

  it("turns a mate for the opponent into a mate against us", () => {
    expect(scoreForColor(score({ sideToMove: "b", type: "mate", value: 2 }), "w")).toBe(
      -MATE_SCORE_CP,
    );
  });

  it("treats a mate against the side to move as a mate for us", () => {
    expect(scoreForColor(score({ sideToMove: "b", type: "mate", value: -3 }), "w")).toBe(
      MATE_SCORE_CP,
    );
  });
});

describe("isEquallyWinning", () => {
  it("accepts a move that keeps a winning position within one pawn of before", () => {
    expect(isEquallyWinning(300, 200)).toBe(true);
    expect(isEquallyWinning(300, 300)).toBe(true);
  });

  it("rejects a move that throws away more than one pawn", () => {
    expect(isEquallyWinning(300, 300 - EQUAL_MARGIN_CP - 1)).toBe(false);
  });

  it("rejects a move that is equal or only slightly better", () => {
    expect(isEquallyWinning(250, 100)).toBe(false);
    expect(isEquallyWinning(50, 50)).toBe(false);
  });

  it("always accepts checkmate from the player's point of view", () => {
    expect(isEquallyWinning(100000, MATE_SCORE_CP)).toBe(true);
    expect(isEquallyWinning(0, MATE_SCORE_CP)).toBe(true);
  });

  it("rejects being checkmated", () => {
    expect(isEquallyWinning(300, -MATE_SCORE_CP)).toBe(false);
  });
});
