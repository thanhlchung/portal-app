import { describe, expect, it } from "vitest";
import type { RawEngineScore } from "@chess/core";
import { MATE_SCORE_CP } from "@chess/core";
import { evalView, evalWinProbability } from "./evalBar.ts";

function score(overrides: Partial<RawEngineScore>): RawEngineScore {
  return { sideToMove: "w", type: "cp", value: 0, depth: 12, ...overrides };
}

describe("eval bar mapping", () => {
  it("centres an equal position and uses a logistic curve", () => {
    expect(evalWinProbability(0)).toBe(0.5);
    expect(evalWinProbability(100)).toBeCloseTo(0.64, 2);
    expect(evalWinProbability(300)).toBeCloseTo(0.85, 2);
    expect(evalWinProbability(-300)).toBeCloseTo(0.15, 2);
  });

  it("clamps mate to a full bar and labels it for the player", () => {
    expect(evalWinProbability(MATE_SCORE_CP)).toBe(1);
    expect(evalWinProbability(-MATE_SCORE_CP)).toBe(0);
    const whiteMate = evalView(score({ type: "mate", value: 3, sideToMove: "w" }), "w");
    expect(whiteMate.winProbability).toBe(1);
    expect(whiteMate.label).toBe("M3");
    const blackMate = evalView(score({ type: "mate", value: 2, sideToMove: "b" }), "w");
    expect(blackMate.winProbability).toBe(0);
    expect(blackMate.label).toBe("-M2");
  });

  it("reports the score from the player's side, not the side to move", () => {
    const scoreForWhite = score({ sideToMove: "w", value: 200 });
    expect(evalView(scoreForWhite, "w")).toMatchObject({ cp: 200, label: "+2.0" });
    expect(evalView(scoreForWhite, "b")).toMatchObject({ cp: -200, label: "-2.0" });
    expect(evalView(scoreForWhite, "b").winProbability).toBeLessThan(0.5);
  });
});
