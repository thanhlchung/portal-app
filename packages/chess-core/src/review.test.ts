import { describe, expect, it } from "vitest";
import {
  REVIEW_INTERVALS_DAYS,
  createReviewSchedule,
  isReviewDue,
  reviewAfterAttempt,
} from "./index.ts";

const NOW = new Date("2026-12-18T10:00:00.000Z");

describe("spaced review scheduling", () => {
  it("queues a new entry for the next day", () => {
    const schedule = createReviewSchedule(NOW);
    expect(schedule.intervalDays).toBe(1);
    expect(schedule.step).toBe(0);
    expect(schedule.lapses).toBe(0);
    expect(schedule.dueAt).toBe("2026-12-19T10:00:00.000Z");
  });

  it("advances through the 1, 3, 7 and 21 day intervals on success", () => {
    let schedule = createReviewSchedule(NOW);
    const intervals: number[] = [];
    for (const day of [1, 2, 3]) {
      schedule = reviewAfterAttempt(schedule, true, new Date(NOW.getTime() + day * 86_400_000));
      intervals.push(schedule.intervalDays);
    }
    expect(intervals).toEqual([3, 7, 21]);
    expect(schedule.step).toBe(3);
    expect(schedule.lapses).toBe(0);
    expect(schedule.dueAt).toBe("2027-01-11T10:00:00.000Z");
  });

  it("resets to one day and counts a lapse after a miss", () => {
    let schedule = createReviewSchedule(NOW);
    schedule = reviewAfterAttempt(schedule, true, new Date("2026-12-19T10:00:00.000Z"));
    schedule = reviewAfterAttempt(schedule, true, new Date("2026-12-22T10:00:00.000Z"));
    expect(schedule.intervalDays).toBe(7);

    const missedAt = new Date("2026-12-29T10:00:00.000Z");
    schedule = reviewAfterAttempt(schedule, false, missedAt);
    expect(schedule.intervalDays).toBe(1);
    expect(schedule.step).toBe(0);
    expect(schedule.lapses).toBe(1);
    expect(schedule.dueAt).toBe("2026-12-30T10:00:00.000Z");
    expect(schedule.lastReviewedAt).toBe(missedAt.toISOString());
  });

  it("caps the ladder at its longest interval", () => {
    let schedule = createReviewSchedule(NOW);
    for (let index = 0; index < 20; index += 1) {
      schedule = reviewAfterAttempt(schedule, true, NOW);
    }
    expect(schedule.step).toBe(REVIEW_INTERVALS_DAYS.length - 1);
    expect(schedule.intervalDays).toBe(REVIEW_INTERVALS_DAYS.at(-1));
  });

  it("recognises when an entry is due", () => {
    const schedule = createReviewSchedule(NOW);
    expect(isReviewDue(schedule, new Date("2026-12-19T09:59:59.999Z"))).toBe(false);
    expect(isReviewDue(schedule, new Date("2026-12-19T10:00:00.000Z"))).toBe(true);
    expect(isReviewDue({ dueAt: "not a date" }, NOW)).toBe(false);
  });
});
