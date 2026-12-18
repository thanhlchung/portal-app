import { describe, expect, it } from "vitest";
import type { ThemeId } from "@chess/core";
import { createDefaultProfile, type Attempt, type Profile } from "./profile.ts";
import {
  MASTERY_RATING,
  MASTERY_RECENT_ACCURACY,
  MASTERY_RECENT_ATTEMPTS,
  masteredThemeCount,
  themeMastery,
} from "./mastery.ts";

function attempt(theme: ThemeId, solved: boolean, index: number): Attempt {
  return {
    id: `mastery-${index}`,
    puzzleId: `mastery-puzzle-${index}`,
    solved,
    reason: solved ? "solved" : "wrong",
    timeMs: 10_000,
    hintsUsed: 0,
    movesPlayed: ["e2e4"],
    createdAt: new Date(Date.UTC(2026, 4, 1, 0, index)).toISOString(),
    mode: theme,
    themes: [theme],
    puzzleRating: 1400,
    ratingBefore: 1500,
    ratingAfter: 1500,
    ratingDelta: 0,
  };
}

function profile(
  attempts: Attempt[],
  ratings: Partial<Record<ThemeId, number>> = {},
): Profile {
  const base = createDefaultProfile(new Date("2026-05-01T00:00:00.000Z"));
  return {
    ...base,
    attempts,
    themeRatings: Object.fromEntries(
      Object.entries(ratings).map(([theme, rating]) => [
        theme,
        { rating, deviation: 80, volatility: 0.06 },
      ]),
    ),
  };
}

describe("theme mastery", () => {
  it("requires a rating and enough recent attempts, not just accuracy", () => {
    expect(themeMastery(profile([]), "fork")).toMatchObject({
      mastered: false,
      recentAttempts: 0,
      recentAccuracy: 0,
      meetsRating: false,
      meetsAccuracy: false,
    });

    const nineteen = Array.from({ length: 19 }, (_, index) => attempt("fork", true, index));
    expect(themeMastery(profile(nineteen, { fork: 1700 }), "fork")).toMatchObject({
      mastered: false,
      recentAttempts: 19,
      meetsRating: true,
      meetsAccuracy: false,
    });

    const lowAccuracy = Array.from({ length: 20 }, (_, index) => attempt("fork", index < 15, index));
    expect(themeMastery(profile(lowAccuracy, { fork: 1700 }), "fork").mastered).toBe(false);

    const lowRating = Array.from({ length: 20 }, (_, index) => attempt("fork", index < 16, index));
    expect(themeMastery(profile(lowRating, { fork: MASTERY_RATING - 1 }), "fork")).toMatchObject({
      mastered: false,
      meetsAccuracy: true,
      meetsRating: false,
    });
  });

  it("marks a theme mastered when both bars are cleared", () => {
    const attempts = Array.from({ length: 20 }, (_, index) => attempt("fork", index < 16, index));
    const result = themeMastery(profile(attempts, { fork: MASTERY_RATING }), "fork");
    expect(result).toMatchObject({
      mastered: true,
      recentAttempts: 20,
      recentSolved: 16,
      recentAccuracy: MASTERY_RECENT_ACCURACY,
      meetsRating: true,
      meetsAccuracy: true,
    });
  });

  it("uses only the last 20 attempts tagged with the theme", () => {
    const oldMisses = Array.from({ length: 5 }, (_, index) => attempt("fork", false, index));
    const recentWins = Array.from({ length: 20 }, (_, index) => attempt("fork", index < 17, index + 5));
    const recent = themeMastery(profile([...oldMisses, ...recentWins], { fork: 1650 }), "fork");
    expect(recent.mastered).toBe(true);
    expect(recent.recentAttempts).toBe(MASTERY_RECENT_ATTEMPTS);
    expect(recent.recentSolved).toBe(17);

    const otherTheme = Array.from(
      { length: 20 },
      (_, index) => attempt("pin", index < 4, index + 30),
    );
    const dropped = themeMastery(
      profile([...oldMisses, ...recentWins, ...otherTheme], { fork: 1650 }),
      "fork",
    );
    expect(dropped.recentSolved).toBe(17);
    expect(dropped.mastered).toBe(true);
  });

  it("does not let other themes supply the recent window", () => {
    const forkMisses = Array.from({ length: 20 }, (_, index) => attempt("fork", false, index));
    const pinWins = Array.from({ length: 20 }, (_, index) => attempt("pin", true, index + 20));
    expect(themeMastery(profile([...forkMisses, ...pinWins], { fork: 1700 }), "fork").mastered).toBe(
      false,
    );
  });

  it("counts mastered themes", () => {
    const forks = Array.from({ length: 20 }, (_, index) => attempt("fork", true, index));
    const pins = Array.from({ length: 20 }, (_, index) => attempt("pin", index < 16, index + 20));
    const pinsOnly = profile([...forks, ...pins], { fork: 1700, pin: 1650 });
    expect(masteredThemeCount(pinsOnly)).toBe(2);
    expect(
      masteredThemeCount(
        profile([...forks, ...pins], { fork: 1700, pin: 1650, skewer: 1700 }),
      ),
    ).toBe(2);
  });
});
