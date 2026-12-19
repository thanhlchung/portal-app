import { describe, expect, it, vi } from "vitest";
import type { RawEngineScore } from "@chess/core";
import { checkAlternative } from "./alternatives.ts";

const beforeFen = "7k/1P6/8/8/8/8/8/K7 w - - 0 1";
const afterFen = "7k/1Q6/8/8/8/8/8/K7 b - - 0 2";

function score(overrides: Partial<RawEngineScore>): RawEngineScore {
  return { sideToMove: "w", type: "cp", value: 0, depth: 12, ...overrides };
}

describe("checkAlternative", () => {
  it("accepts checkmate without asking the engine", async () => {
    const evaluate = vi.fn();
    const result = await checkAlternative({
      beforeFen,
      afterFen,
      solverColor: "b",
      checkmate: true,
      evaluator: { evaluate },
    });
    expect(result).toMatchObject({ accepted: true, checkmate: true });
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("accepts a different move that still leaves a winning position", async () => {
    const evaluate = vi
      .fn()
      .mockResolvedValueOnce(score({ sideToMove: "w", value: 300 }))
      .mockResolvedValueOnce(score({ sideToMove: "b", value: -250 }));
    const result = await checkAlternative({
      beforeFen,
      afterFen,
      solverColor: "w",
      checkmate: false,
      evaluator: { evaluate },
    });
    expect(result).toMatchObject({ accepted: true, beforeCp: 300, afterCp: 250 });
  });

  it("rejects a move that throws the advantage away", async () => {
    const evaluate = vi
      .fn()
      .mockResolvedValueOnce(score({ sideToMove: "w", value: 300 }))
      .mockResolvedValueOnce(score({ sideToMove: "b", value: 20 }));
    const result = await checkAlternative({
      beforeFen,
      afterFen,
      solverColor: "w",
      checkmate: false,
      evaluator: { evaluate },
    });
    expect(result.accepted).toBe(false);
    expect(result.afterCp).toBe(-20);
  });

  it("converts the scores for a player with the black pieces", async () => {
    const evaluate = vi
      .fn()
      .mockResolvedValueOnce(score({ sideToMove: "b", value: 200 }))
      .mockResolvedValueOnce(score({ sideToMove: "w", value: -150 }));
    const result = await checkAlternative({
      beforeFen,
      afterFen,
      solverColor: "b",
      checkmate: false,
      evaluator: { evaluate },
    });
    expect(result).toMatchObject({ accepted: true, beforeCp: 200, afterCp: 150 });
  });

  it("returns the engine best line before and refutation after a rejected move", async () => {
    const evaluate = vi
      .fn()
      .mockResolvedValueOnce(score({ sideToMove: "w", value: 300, pv: ["d2d4", "e5"] }))
      .mockResolvedValueOnce(
        score({ sideToMove: "b", value: 800, bestMove: "d8h4", pv: ["d8h4", "e1f2"] }),
      );
    const result = await checkAlternative({
      beforeFen,
      afterFen,
      solverColor: "w",
      checkmate: false,
      evaluator: { evaluate },
    });
    expect(result.bestLine).toEqual(["d2d4", "e5"]);
    expect(result.refutation).toEqual(["d8h4", "e1f2"]);
  });

  it("fails closed when the engine cannot evaluate", async () => {
    const result = await checkAlternative({
      beforeFen,
      afterFen,
      solverColor: "w",
      checkmate: false,
      evaluator: { evaluate: vi.fn().mockRejectedValue(new Error("engine unavailable")) },
    });
    expect(result).toMatchObject({
      accepted: false,
      error: "engine unavailable",
    });
  });
});
