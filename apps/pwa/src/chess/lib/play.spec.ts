import { describe, expect, it } from "vitest";
import {
  DEFAULT_PLAY_DIFFICULTY,
  PLAY_DIFFICULTIES,
  getPlayDifficulty,
  isPlayDifficulty,
  isPromotionMove,
  parseUciMove,
} from "./play";

describe("play difficulty presets", () => {
  it("lists unique levels with valid Stockfish skill and depth", () => {
    const ids = PLAY_DIFFICULTIES.map((difficulty) => difficulty.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const difficulty of PLAY_DIFFICULTIES) {
      expect(difficulty.skill).toBeGreaterThanOrEqual(0);
      expect(difficulty.skill).toBeLessThanOrEqual(20);
      expect(Number.isInteger(difficulty.depth)).toBe(true);
      expect(difficulty.depth).toBeGreaterThan(0);
    }
  });

  it("falls back to Club for unknown difficulty ids", () => {
    expect(getPlayDifficulty(DEFAULT_PLAY_DIFFICULTY).label).toBe("Club");
    expect(getPlayDifficulty("nonsense" as never).id).toBe(DEFAULT_PLAY_DIFFICULTY);
    expect(isPlayDifficulty("expert")).toBe(true);
    expect(isPlayDifficulty("nonsense")).toBe(false);
    expect(isPlayDifficulty(3)).toBe(false);
  });
});

describe("Stockfish move parsing", () => {
  it("parses normal and promotion moves", () => {
    expect(parseUciMove("e2e4")).toEqual({ from: "e2", to: "e4" });
    expect(parseUciMove("e7e8q")).toEqual({ from: "e7", to: "e8", promotion: "q" });
    expect(parseUciMove("a1h8n")).toEqual({ from: "a1", to: "h8", promotion: "n" });
  });

  it("rejects non-move and malformed UCI strings", () => {
    expect(parseUciMove("(none)")).toBeNull();
    expect(parseUciMove("")).toBeNull();
    expect(parseUciMove("e2e9")).toBeNull();
    expect(parseUciMove("e2e4k")).toBeNull();
    expect(parseUciMove("move e2e4")).toBeNull();
  });

  it("identifies a pawn reaching its promotion rank", () => {
    expect(isPromotionMove({ type: "p", color: "w" }, "e8")).toBe(true);
    expect(isPromotionMove({ type: "p", color: "b" }, "e1")).toBe(true);
    expect(isPromotionMove({ type: "p", color: "w" }, "e7")).toBe(false);
    expect(isPromotionMove({ type: "q", color: "w" }, "e8")).toBe(false);
  });
});
