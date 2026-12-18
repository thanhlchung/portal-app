import { THEMES, type ThemeId } from "@chess/core";
import type { Attempt, Profile } from "./profile.ts";
import { dueReviewEntries } from "./profile.ts";
import { themeStats } from "./stats.ts";
import { themeMastery } from "./mastery.ts";
import { importedThemeCounts } from "./weakness.ts";

export const DAILY_LENGTHS = [5, 10, 15, 20] as const;
export const DAILY_WEAK_SHARE = 0.4;
export const DAILY_WEAK_THEME_LIMIT = 3;

export interface DailyPlan {
  target: number;
  /** Due-review puzzle ids, oldest due first. */
  reviewQueue: string[];
  /** Number of weak-theme puzzles planned after the review block. */
  weakTarget: number;
  weakThemes: ThemeId[];
}

/**
 * Weakest not-yet-mastered themes: most missed (training misses plus imported
 * blunders), then lowest accuracy/rating. Imported theme tags are estimates.
 */
export function weakThemes(profile: Profile): ThemeId[] {
  const stats = themeStats(profile);
  const imported = importedThemeCounts(profile);
  const order = THEMES.map((theme) => theme.id);
  return THEMES.filter((theme) => {
    const stat = stats[theme.id];
    return (stat.attempts > 0 || (imported.get(theme.id) ?? 0) > 0) && !themeMastery(profile, theme.id).mastered;
  })
    .sort((a, b) => {
      const aStat = stats[a.id];
      const bStat = stats[b.id];
      const aWeight = aStat.attempts - aStat.solved + (imported.get(a.id) ?? 0);
      const bWeight = bStat.attempts - bStat.solved + (imported.get(b.id) ?? 0);
      if (aWeight !== bWeight) return bWeight - aWeight;
      if (aStat.accuracy !== bStat.accuracy) return aStat.accuracy - bStat.accuracy;
      const aRating = aStat.rating ?? profile.rating.rating;
      const bRating = bStat.rating ?? profile.rating.rating;
      if (aRating !== bRating) return aRating - bRating;
      return order.indexOf(a.id) - order.indexOf(b.id);
    })
    .slice(0, DAILY_WEAK_THEME_LIMIT)
    .map((theme) => theme.id);
}

export function buildDailyPlan(
  profile: Profile,
  target: number,
  now: Date = new Date(),
): DailyPlan {
  const safeTarget = Math.max(0, Math.floor(target));
  const reviewQueue = dueReviewEntries(profile.reviews, now)
    .slice(0, safeTarget)
    .map((entry) => entry.puzzleId);
  const remaining = safeTarget - reviewQueue.length;
  const themes = weakThemes(profile);
  const weakTarget =
    themes.length === 0 ? 0 : Math.ceil(remaining * profile.settings.weakThemeShare);
  return {
    target: safeTarget,
    reviewQueue,
    weakTarget,
    weakThemes: themes,
  };
}

export interface DailyThemeCount {
  themeId: ThemeId;
  count: number;
}

export interface DailySummary {
  target: number;
  completed: number;
  ratingBefore: number;
  ratingAfter: number;
  ratingDelta: number;
  themes: DailyThemeCount[];
  toReview: Attempt[];
}

/**
 * Summarise one finished daily session from the attempts it recorded. The
 * rating change is overall (the same number shown in the toolbar); themes are
 * counted across all curriculum tags on those attempts, and "to review" is
 * the session's misses, which are now in the spaced-review queue.
 */
export function buildDailySummary(
  profile: Profile,
  attemptIds: readonly string[],
  ratingBefore: number,
  target: number,
): DailySummary {
  const wanted = new Set(attemptIds);
  const attempts = profile.attempts.filter((attempt) => wanted.has(attempt.id));
  const counts = new Map<ThemeId, number>();
  for (const attempt of attempts) {
    for (const themeId of attempt.themes) {
      counts.set(themeId, (counts.get(themeId) ?? 0) + 1);
    }
  }
  const order = THEMES.map((theme) => theme.id);
  const themes = [...counts.entries()]
    .map(([themeId, count]) => ({ themeId, count }))
    .sort((a, b) => b.count - a.count || order.indexOf(a.themeId) - order.indexOf(b.themeId));
  const ratingAfter = profile.rating.rating;
  return {
    target,
    completed: attempts.length,
    ratingBefore,
    ratingAfter,
    ratingDelta: ratingAfter - ratingBefore,
    themes,
    toReview: attempts.filter((attempt) => !attempt.solved),
  };
}
