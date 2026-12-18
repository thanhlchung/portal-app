const DAY_MS = 86_400_000;

/**
 * The spaced-review ladder. The first four intervals follow the requirements'
 * 1, 3, 7 and 21 day example; later successes stretch the gap further.
 */
export const REVIEW_INTERVALS_DAYS = [1, 3, 7, 21, 45, 90, 180] as const;

export interface ReviewSchedule {
  /** ISO timestamp at which the puzzle next becomes due. */
  dueAt: string;
  /** Length of the interval that produced `dueAt`. */
  intervalDays: number;
  /** Index into REVIEW_INTERVALS_DAYS for the current interval. */
  step: number;
  /** Number of times a review has been missed. */
  lapses: number;
  /** ISO timestamp of the most recent review attempt, if any. */
  lastReviewedAt?: string;
}

function addDays(now: Date, days: number): string {
  return new Date(now.getTime() + days * DAY_MS).toISOString();
}

/** First schedule for a freshly missed or manually queued puzzle. */
export function createReviewSchedule(now: Date = new Date()): ReviewSchedule {
  const intervalDays = REVIEW_INTERVALS_DAYS[0];
  return {
    dueAt: addDays(now, intervalDays),
    intervalDays,
    step: 0,
    lapses: 0,
  };
}

/**
 * Apply a review outcome. A success advances one rung of the ladder; a miss
 * drops all the way back to the one-day interval and is counted as a lapse.
 */
export function reviewAfterAttempt(
  schedule: ReviewSchedule,
  solved: boolean,
  now: Date = new Date(),
): ReviewSchedule {
  if (!solved) {
    return {
      ...schedule,
      dueAt: addDays(now, 1),
      intervalDays: 1,
      step: 0,
      lapses: schedule.lapses + 1,
      lastReviewedAt: now.toISOString(),
    };
  }

  const step = Math.min(schedule.step + 1, REVIEW_INTERVALS_DAYS.length - 1);
  const intervalDays = REVIEW_INTERVALS_DAYS[step] ?? 1;
  return {
    ...schedule,
    dueAt: addDays(now, intervalDays),
    intervalDays,
    step,
    lapses: schedule.lapses,
    lastReviewedAt: now.toISOString(),
  };
}

export function isReviewDue(
  schedule: Pick<ReviewSchedule, "dueAt">,
  now: Date = new Date(),
): boolean {
  const due = Date.parse(schedule.dueAt);
  return Number.isFinite(due) && due <= now.getTime();
}
