/**
 * The cold-start watcher's transitions.
 *
 * The feature exists to tell the truth about a slow first request, so its own
 * edge cases matter: a fast request must never raise the banner (every warm
 * request would flash it), a request that *settles* before the threshold must be
 * forgotten, and two requests in flight must produce one banner, not two.
 *
 * A fake scheduler and clock stand in for time, so none of this waits for real
 * seconds.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createWakeWatcher } from "./api-wake";

/** A watcher wired to a hand-cranked clock and scheduler. */
function harness(thresholdMs = 1500) {
  let clock = 1_000_000;
  const scheduled: (() => void)[] = [];
  const watcher = createWakeWatcher({
    thresholdMs,
    now: () => clock,
    schedule: (fn) => {
      scheduled.push(fn);
    },
  });
  return {
    watcher,
    advance(ms: number) {
      clock += ms;
      const due = scheduled.splice(0);
      for (const fn of due) fn();
    },
    get clock() {
      return clock;
    },
  };
}

describe("cold-start watcher", () => {
  it("stays quiet while a request is fast", () => {
    const { watcher, advance } = harness();
    const token = watcher.begin();
    advance(200);
    watcher.end(token);
    advance(2000);
    assert.deepEqual(watcher.getSnapshot(), { waking: false, since: null });
    assert.equal(watcher.pending(), 0);
  });

  it("raises the banner once the threshold passes, and reports when it started", () => {
    const { watcher, advance, clock } = harness();
    const startedAt = clock;
    watcher.begin();
    assert.equal(watcher.getSnapshot().waking, false, "too early to tell");

    advance(1510);
    assert.deepEqual(watcher.getSnapshot(), { waking: true, since: startedAt });
  });

  it("does not mark a request slow merely because time moved after it finished", () => {
    const { watcher, advance } = harness();
    const fast = watcher.begin();
    advance(100);
    watcher.end(fast);

    // A second, genuinely slow request, while the timer is armed again.
    watcher.begin();
    advance(1510);
    assert.equal(watcher.getSnapshot().waking, true);
    // ...and the finished one never reappears.
    watcher.end(1 + 1);
    assert.equal(watcher.getSnapshot().waking, false);
  });

  it("keeps one banner for several requests in flight, timed by the oldest", () => {
    const { watcher, advance, clock } = harness();
    const first = watcher.begin();
    const firstStartedAt = clock;
    advance(1000);
    watcher.begin();
    advance(600);
    assert.equal(watcher.getSnapshot().waking, true);
    assert.equal(watcher.getSnapshot().since, firstStartedAt);

    // Retiring the oldest leaves a request that has not yet crossed the threshold,
    // so the banner correctly goes away...
    watcher.end(first);
    assert.equal(watcher.getSnapshot().waking, false);

    // ...and returns if that one is still pending once it has.
    advance(1510);
    assert.equal(watcher.getSnapshot().waking, true);
  });

  it("hides again when the request settles, and notifies once per change", () => {
    const { watcher, advance } = harness();
    let notifications = 0;
    watcher.subscribe(() => {
      notifications += 1;
    });

    const token = watcher.begin();
    advance(1510);
    assert.equal(notifications, 1);
    advance(1510);
    assert.equal(notifications, 1, "no repeat notification while it is unchanged");

    watcher.end(token);
    assert.equal(notifications, 2);
    assert.deepEqual(watcher.getSnapshot(), { waking: false, since: null });
  });

  it("treats a failure like any other settle", () => {
    // `installApiWakeTracking` retires the token in `finally`, so a rejected or
    // aborted request ends the wait. This is the watcher side of that contract.
    const { watcher, advance } = harness();
    const token = watcher.begin();
    advance(1510);
    assert.equal(watcher.getSnapshot().waking, true);
    watcher.end(token);
    assert.equal(watcher.getSnapshot().waking, false);
  });
});
