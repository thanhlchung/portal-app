import { describe, expect, it } from "vitest";
import type { ThemeId } from "@chess/core";
import { createDefaultProfile, type Attempt, type Profile, type ReviewEntry } from "./profile.ts";
import { DAILY_WEAK_THEME_LIMIT, buildDailyPlan, buildDailySummary, weakThemes } from "./daily.ts";

const NOW = new Date("2026-12-18T10:00:00.000Z");

function attempt(
  theme: ThemeId,
  solved: boolean,
  index: number,
  extraThemes: ThemeId[] = [],
): Attempt {
  return {
    id: `daily-${index}`,
    puzzleId: `daily-puzzle-${index}`,
    solved,
    reason: solved ? "solved" : "wrong",
    timeMs: 10_000,
    hintsUsed: 0,
    movesPlayed: ["e2e4"],
    createdAt: new Date(NOW.getTime() - (50 - index) * 86_400_000).toISOString(),
    mode: "daily",
    themes: [theme, ...extraThemes],
    puzzleRating: 1400,
    ratingBefore: 1500,
    ratingAfter: 1500,
    ratingDelta: 0,
  };
}

function review(puzzleId: string, daysAgo: number): ReviewEntry {
  return {
    puzzleId,
    addedAt: new Date(NOW.getTime() - (daysAgo + 10) * 86_400_000).toISOString(),
    dueAt: new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString(),
    intervalDays: 1,
    step: 0,
    lapses: 0,
  };
}

function profile(
  attempts: Attempt[],
  reviews: ReviewEntry[] = [],
  ratings: Partial<Record<ThemeId, number>> = {},
): Profile {
  const base = createDefaultProfile(new Date("2026-05-01T00:00:00.000Z"));
  return {
    ...base,
    rating: { rating: 1500, deviation: 90, volatility: 0.06 },
    attempts,
    reviews,
    themeRatings: Object.fromEntries(
      Object.entries(ratings).map(([theme, rating]) => [
        theme,
        { rating, deviation: 80, volatility: 0.06 },
      ]),
    ),
  };
}

describe("daily session planning", () => {
  it("ranks tried, unmastered themes by accuracy and limits the pool", () => {
    const attempts = [
      ...Array.from({ length: 3 }, (_, index) => attempt("fork", false, index)),
      ...Array.from({ length: 3 }, (_, index) => attempt("pin", index < 2, index + 3)),
      ...Array.from({ length: 3 }, (_, index) => attempt("skewer", true, index + 6)),
      ...Array.from({ length: 20 }, (_, index) =>
        attempt("deflection", true, index + 20),
      ),
      ...Array.from({ length: 4 }, (_, index) => attempt("decoy", index < 2, index + 40)),
    ];
    const result = weakThemes(
      profile(attempts, [], { deflection: 1650, decoy: 1600 }),
    );
    expect(result).toEqual(["fork", "decoy", "pin"]);
    expect(result).toHaveLength(DAILY_WEAK_THEME_LIMIT);
  });

  it("takes due reviews first and plans weak slots from what remains", () => {
    const attempts = [
      ...Array.from({ length: 3 }, (_, index) => attempt("fork", false, index)),
      ...Array.from({ length: 3 }, (_, index) => attempt("pin", index < 2, index + 3)),
    ];
    const reviews = [review("old", 3), review("newer", 1), review("newest", 2)];
    const plan = buildDailyPlan(profile(attempts, reviews, { fork: 1300, pin: 1400 }), 10, NOW);
    expect(plan.reviewQueue).toEqual(["old", "newest", "newer"]);
    expect(plan.weakTarget).toBe(Math.ceil(7 * 0.4));
    expect(plan.weakThemes).toEqual(["fork", "pin"]);
  });

  it("fills the whole session with reviews when enough are due", () => {
    const reviews = Array.from({ length: 8 }, (_, index) => review(`r${index}`, index));
    const plan = buildDailyPlan(profile([], reviews), 5, NOW);
    expect(plan.reviewQueue).toHaveLength(5);
    expect(plan.weakTarget).toBe(0);
    expect(plan.weakThemes).toEqual([]);
  });

  it("falls back to mixed when there is no weak-theme data", () => {
    const plan = buildDailyPlan(profile([]), 10, NOW);
    expect(plan.reviewQueue).toEqual([]);
    expect(plan.weakTarget).toBe(0);
    expect(plan.weakThemes).toEqual([]);
    const dueOnly = buildDailyPlan(profile([], [review("due", 0)]), 10, NOW);
    expect(dueOnly.reviewQueue).toEqual(["due"]);
    expect(dueOnly.weakTarget).toBe(0);
  });
});

describe("daily session summary", () => {
  it("summarises rating, theme counts and misses from the recorded attempts", () => {
    const attempts = [
      attempt("fork", true, 0, ["hanging-piece"]),
      attempt("fork", false, 1, ["hanging-piece"]),
      attempt("pin", true, 2),
      attempt("fork", true, 3),
    ];
    const result = profile(attempts, [], { fork: 1500, pin: 1500 });
    result.rating = { rating: 1530, deviation: 80, volatility: 0.06 };
    const summary = buildDailySummary(
      result,
      attempts.map((item) => item.id),
      1500,
      5,
    );
    expect(summary).toMatchObject({
      target: 5,
      completed: 4,
      ratingBefore: 1500,
      ratingAfter: 1530,
      ratingDelta: 30,
    });
    expect(summary.themes).toEqual([
      { themeId: "fork", count: 3 },
      { themeId: "hanging-piece", count: 2 },
      { themeId: "pin", count: 1 },
    ]);
    expect(summary.toReview.map((item) => item.id)).toEqual(["daily-1"]);
  });
});
