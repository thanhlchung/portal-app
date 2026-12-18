import { describe, expect, it } from "vitest";
import type { Attempt, Profile } from "./profile.ts";
import { createDefaultProfile } from "./profile.ts";
import {
  computeStreak,
  overallStats,
  ratingTrend,
  ratingTrendWithStart,
  themeStats,
} from "./stats.ts";

function attempt(overrides: Partial<Attempt> & { createdAt: string }): Attempt {
  const { createdAt, ...rest } = overrides;
  return {
    id: Math.random().toString(36),
    puzzleId: "p",
    solved: true,
    reason: "solved",
    timeMs: 1000,
    hintsUsed: 0,
    movesPlayed: [],
    createdAt,
    mode: "mixed",
    themes: [],
    puzzleRating: 1300,
    ratingBefore: 1300,
    ratingAfter: 1310,
    ratingDelta: 10,
    ...rest,
  };
}

function localIso(day: number, hour = 12): string {
  return new Date(2026, 4, day, hour, 0, 0, 0).toISOString();
}

describe("computeStreak", () => {
  const now = new Date(2026, 4, 20, 12, 0, 0, 0);

  it("counts consecutive days ending today", () => {
    expect(
      computeStreak(
        [
          attempt({ createdAt: localIso(20) }),
          attempt({ createdAt: localIso(19) }),
          attempt({ createdAt: localIso(18) }),
        ],
        now,
      ),
    ).toBe(3);
  });

  it("still counts yesterday when today has no attempt", () => {
    expect(
      computeStreak(
        [attempt({ createdAt: localIso(19) }), attempt({ createdAt: localIso(18) })],
        now,
      ),
    ).toBe(2);
  });

  it("breaks on a missed day and returns zero after a longer gap", () => {
    expect(
      computeStreak([attempt({ createdAt: localIso(20) }), attempt({ createdAt: localIso(18) })], now),
    ).toBe(1);
    expect(computeStreak([attempt({ createdAt: localIso(15) })], now)).toBe(0);
  });

  it("counts a miss as a training day", () => {
    expect(
      computeStreak(
        [attempt({ createdAt: localIso(20), solved: false, reason: "wrong" })],
        now,
      ),
    ).toBe(1);
  });
});

describe("overallStats and themeStats", () => {
  const profile: Profile = {
    ...createDefaultProfile(new Date("2026-05-01T00:00:00.000Z")),
    attempts: [
      attempt({ createdAt: localIso(19), solved: true, themes: ["fork"], ratingAfter: 1320 }),
      attempt({
        createdAt: localIso(20),
        solved: false,
        reason: "wrong",
        themes: ["fork", "pin"],
        ratingAfter: 1300,
      }),
      attempt({ createdAt: localIso(20), solved: true, themes: ["pin"], ratingAfter: 1310 }),
    ],
  };

  it("computes solved, accuracy and streak", () => {
    const stats = overallStats(profile, new Date(2026, 4, 20, 12));
    expect(stats).toMatchObject({ attempts: 3, solved: 2, streak: 2 });
    expect(stats.accuracy).toBeCloseTo(2 / 3, 6);
  });

  it("counts attempts per theme and accuracy from solved attempts", () => {
    const stats = themeStats(profile);
    expect(stats.fork.attempts).toBe(2);
    expect(stats.fork.solved).toBe(1);
    expect(stats.pin.attempts).toBe(2);
    expect(stats.pin.solved).toBe(1);
    expect(stats.skewer.attempts).toBe(0);
    expect(stats.skewer.accuracy).toBe(0);
  });

  it("returns the last N rating values in order", () => {
    expect(ratingTrend(profile, 2)).toEqual([1300, 1310]);
    expect(ratingTrendWithStart(profile, 2)).toEqual([1300, 1300, 1310]);
    expect(ratingTrendWithStart({ ...profile, attempts: [] }, 2)).toEqual([]);
  });
});
