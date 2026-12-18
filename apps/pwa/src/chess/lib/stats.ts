import { THEMES, type ThemeId } from "@chess/core";
import type { Attempt, Profile } from "./profile.ts";

export function localDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function previousLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1);
}

/**
 * Consecutive local calendar days with at least one completed puzzle.
 * A day counts equally whether the puzzle was solved or missed.
 */
export function computeStreak(attempts: readonly Pick<Attempt, "createdAt">[], now: Date): number {
  const days = new Set<string>();
  for (const attempt of attempts) {
    const date = new Date(attempt.createdAt);
    if (!Number.isNaN(date.getTime())) days.add(localDateKey(date));
  }
  if (days.size === 0) return 0;

  let cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (!days.has(localDateKey(cursor))) {
    cursor = previousLocalDay(cursor);
    if (!days.has(localDateKey(cursor))) return 0;
  }

  let count = 0;
  while (days.has(localDateKey(cursor))) {
    count += 1;
    cursor = previousLocalDay(cursor);
  }
  return count;
}

export interface OverallStats {
  attempts: number;
  solved: number;
  accuracy: number;
  streak: number;
}

export function overallStats(profile: Profile, now: Date = new Date()): OverallStats {
  const attempts = profile.attempts.length;
  const solved = profile.attempts.filter((attempt) => attempt.solved).length;
  return {
    attempts,
    solved,
    accuracy: attempts === 0 ? 0 : solved / attempts,
    streak: computeStreak(profile.attempts, now),
  };
}

export interface ThemeStat {
  attempts: number;
  solved: number;
  accuracy: number;
  rating?: number;
  deviation?: number;
}

export type ThemeStats = Record<ThemeId, ThemeStat>;

export function themeStats(profile: Profile): ThemeStats {
  const empty = Object.fromEntries(
    THEMES.map((theme) => [theme.id, { attempts: 0, solved: 0, accuracy: 0 }]),
  ) as ThemeStats;
  for (const attempt of profile.attempts) {
    for (const themeId of attempt.themes) {
      const entry = empty[themeId];
      if (!entry) continue;
      entry.attempts += 1;
      if (attempt.solved) entry.solved += 1;
    }
  }
  for (const theme of THEMES) {
    const entry = empty[theme.id];
    entry.accuracy = entry.attempts === 0 ? 0 : entry.solved / entry.attempts;
    const rating = profile.themeRatings[theme.id];
    if (rating) {
      entry.rating = rating.rating;
      entry.deviation = rating.deviation;
    }
  }
  return empty;
}

export function recentAttempts(profile: Profile, count: number): Attempt[] {
  return profile.attempts.slice(-count).reverse();
}

/** Ratings after each of the last N attempts, for a sparkline. */
export function ratingTrend(profile: Profile, count: number): number[] {
  return profile.attempts.slice(-count).map((attempt) => attempt.ratingAfter);
}

/**
 * A rating line for the last N attempts, seeded with the rating before the
 * earliest plotted attempt so even a first attempt has a visible start point.
 */
export function ratingTrendWithStart(profile: Profile, count: number): number[] {
  if (profile.attempts.length === 0) return [];
  const startIndex = Math.max(0, profile.attempts.length - count);
  const start = profile.attempts[startIndex]?.ratingBefore;
  if (start === undefined) return [];
  return [start, ...profile.attempts.slice(startIndex).map((attempt) => attempt.ratingAfter)];
}
