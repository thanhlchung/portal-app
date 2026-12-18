import { THEMES, type ThemeId } from "@chess/core";
import type { Profile } from "./profile.ts";

/** A theme must clear both bars, not just one. */
export const MASTERY_RATING = 1600;
export const MASTERY_RECENT_ATTEMPTS = 20;
export const MASTERY_RECENT_ACCURACY = 0.8;

export interface ThemeMastery {
  mastered: boolean;
  rating?: number;
  recentAttempts: number;
  recentSolved: number;
  recentAccuracy: number;
  meetsRating: boolean;
  meetsAccuracy: boolean;
}

/**
 * Mastery is derived from the current theme rating and the last 20 rated
 * attempts tagged with the theme. A theme can lose the mark if its recent form
 * drops, which keeps "mastered" a statement about present performance.
 */
export function themeMastery(profile: Profile, themeId: ThemeId): ThemeMastery {
  const rating = profile.themeRatings[themeId]?.rating;
  const recent = profile.attempts
    .filter((attempt) => attempt.themes.includes(themeId))
    .slice(-MASTERY_RECENT_ATTEMPTS);
  const recentSolved = recent.filter((attempt) => attempt.solved).length;
  const recentAccuracy = recent.length === 0 ? 0 : recentSolved / recent.length;
  const meetsRating = rating !== undefined && rating >= MASTERY_RATING;
  const meetsAccuracy =
    recent.length >= MASTERY_RECENT_ATTEMPTS && recentAccuracy >= MASTERY_RECENT_ACCURACY;
  return {
    mastered: meetsRating && meetsAccuracy,
    ...(rating !== undefined ? { rating } : {}),
    recentAttempts: recent.length,
    recentSolved,
    recentAccuracy,
    meetsRating,
    meetsAccuracy,
  };
}

export function masteredThemeCount(profile: Profile): number {
  return THEMES.filter((theme) => themeMastery(profile, theme.id).mastered).length;
}
