import { describe, expect, it } from "vitest";
import {
  formatClock,
  formatDuration,
  formatEvalCp,
  formatPercent,
  formatRatingDelta,
} from "./format.ts";
import { MATE_SCORE_CP } from "@chess/core";

describe("format helpers", () => {
  it("formats clocks and durations", () => {
    expect(formatClock(65)).toBe("1:05");
    expect(formatClock(-3)).toBe("0:00");
    expect(formatDuration(900)).toBe("<1s");
    expect(formatDuration(4200)).toBe("4.2s");
    expect(formatDuration(12_400)).toBe("12s");
    expect(formatDuration(125_000)).toBe("2:05");
  });

  it("formats percentages and rating deltas", () => {
    expect(formatPercent(0.666)).toBe("67%");
    expect(formatPercent(Number.NaN)).toBe("—");
    expect(formatRatingDelta(12.4)).toBe("+12");
    expect(formatRatingDelta(-9.8)).toBe("−10");
    expect(formatRatingDelta(0.2)).toBe("±0");
  });

  it("formats engine scores as pawns or mates", () => {
    expect(formatEvalCp(250)).toBe("+2.5");
    expect(formatEvalCp(-40)).toBe("−0.4");
    expect(formatEvalCp(MATE_SCORE_CP)).toBe("forced mate");
    expect(formatEvalCp(-MATE_SCORE_CP)).toBe("getting mated");
  });
});
