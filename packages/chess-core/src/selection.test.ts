import { describe, expect, it } from "vitest";
import {
  exclusionSet,
  selectPuzzle,
  type Puzzle,
} from "./index.ts";

function makePuzzle(id: string, rating: number, themes: string[] = ["fork"]): Puzzle {
  return {
    id,
    fen: "7k/1P6/8/8/8/8/8/K7 b - - 0 1",
    moves: ["h8g8", "b7b8q"],
    rating,
    ratingDeviation: 80,
    popularity: 95,
    themes,
  };
}

const puzzles: Puzzle[] = [
  makePuzzle("a", 1000),
  makePuzzle("b", 1200),
  makePuzzle("c", 1300, ["pin"]),
  makePuzzle("d", 1450),
  makePuzzle("e", 1800, ["fork", "pin"]),
];

const noExclusions = new Set<string>();

describe("selectPuzzle", () => {
  it("stays inside the default ±150 window when candidates exist", () => {
    const result = selectPuzzle(puzzles, {
      targetRating: 1200,
      excludeIds: noExclusions,
      rng: () => 0,
    });
    expect(result?.id).toBe("b");
  });

  it("widens the window when the narrow band is empty", () => {
    const result = selectPuzzle(puzzles, {
      targetRating: 1700,
      excludeIds: new Set(["e"]),
      rng: () => 0,
      theme: "fork",
    });
    // d (1450) is 250 away: outside ±150 and only reachable after widening.
    expect(result?.id).toBe("d");
  });

  it("never uses an excluded puzzle even if that leaves the window empty", () => {
    const result = selectPuzzle(puzzles, {
      targetRating: 1300,
      excludeIds: new Set(["a", "b", "c", "d", "e"]),
      rng: () => 0,
    });
    expect(result).toBeNull();
  });

  it("filters by curriculum theme", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 20; i += 1) {
      const result = selectPuzzle(puzzles, {
        targetRating: 1550,
        theme: "pin",
        excludeIds: noExclusions,
        rng: () => i / 20,
      });
      if (result) seen.add(result.id);
    }
    expect([...seen].sort()).toEqual(["c", "e"]);
  });

  it("returns null for a theme with no candidates", () => {
    const result = selectPuzzle(puzzles, {
      targetRating: 1300,
      theme: "skewer",
      excludeIds: noExclusions,
      rng: () => 0,
    });
    expect(result).toBeNull();
  });
});

describe("exclusionSet", () => {
  const now = new Date("2026-05-20T12:00:00.000Z");

  it("protects solved puzzles for the repeat period", () => {
    const excluded = exclusionSet(
      [
        { puzzleId: "recent-win", solved: true, createdAt: "2026-05-19T12:00:00.000Z" },
        { puzzleId: "old-win", solved: true, createdAt: "2026-04-01T12:00:00.000Z" },
      ],
      { now, repeatSolvedDays: 30, recentMinutes: 20 },
    );
    expect(excluded.has("recent-win")).toBe(true);
    expect(excluded.has("old-win")).toBe(false);
  });

  it("protects any attempt during the short recent window", () => {
    const excluded = exclusionSet(
      [
        { puzzleId: "just-missed", solved: false, createdAt: "2026-05-20T11:50:00.000Z" },
        { puzzleId: "old-miss", solved: false, createdAt: "2026-05-20T10:00:00.000Z" },
      ],
      { now, repeatSolvedDays: 30, recentMinutes: 20 },
    );
    expect(excluded.has("just-missed")).toBe(true);
    expect(excluded.has("old-miss")).toBe(false);
  });

  it("is driven by the configured repeat period", () => {
    const attempts = [
      { puzzleId: "win", solved: true, createdAt: "2026-05-15T12:00:00.000Z" },
    ];
    expect(exclusionSet(attempts, { now, repeatSolvedDays: 3 }).has("win")).toBe(false);
    expect(exclusionSet(attempts, { now, repeatSolvedDays: 10 }).has("win")).toBe(true);
  });

  it("keeps review-queue puzzles out of normal selection", () => {
    const excluded = exclusionSet([], {
      now,
      repeatSolvedDays: 30,
      recentMinutes: 20,
      reviewIds: new Set(["review-me"]),
    });
    expect(excluded.has("review-me")).toBe(true);
    expect(excluded.has("new-puzzle")).toBe(false);
  });
});
