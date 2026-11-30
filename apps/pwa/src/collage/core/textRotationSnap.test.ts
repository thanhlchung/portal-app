// Port of com.collagemaker.app.grid.TextRotationSnapTest (Android app: collage-maker), JUnit ->
// node:test. Same test names, same assertions.
//
// Every assertion in the Kotlin test compares exact values (JUnit compares the boxed Floats /
// Ints by equals), so the port compares exactly too: `assert.strictEqual`, never a tolerance.
// The clock stays a fake one — Long millisecond timestamps handed in by the test — so nothing here
// depends on wall-clock time.
//
// Magnetising a twisted text box onto 0/90/180/270.
//
// A box rotated by hand is never exactly square, and a box a degree off looks like a mistake. The
// rules under test: a rotation within 5 degrees of a cardinal snaps to it, but only after the angle
// has been held for a second, so twisting *through* vertical on the way elsewhere does not catch it.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { TextRotationSnap, TextRotationSnapTracker } from './textRotationSnap.ts';

describe('TextRotationSnapTest', () => {
  // region Nearest cardinal

  test('a rotation on a cardinal snaps to it', () => {
    assert.strictEqual(TextRotationSnap.candidate(0), 0);
    assert.strictEqual(TextRotationSnap.candidate(90), 90);
    assert.strictEqual(TextRotationSnap.candidate(180), 180);
    assert.strictEqual(TextRotationSnap.candidate(-90), -90);
  });

  test('a rotation inside the tolerance snaps to the nearest cardinal', () => {
    assert.strictEqual(TextRotationSnap.candidate(4.9), 0);
    assert.strictEqual(TextRotationSnap.candidate(-4.9), 0);
    assert.strictEqual(TextRotationSnap.candidate(87.5), 90);
    assert.strictEqual(TextRotationSnap.candidate(-177), 180);
    assert.strictEqual(TextRotationSnap.candidate(-86), -90);
  });

  test('exactly five degrees is still within tolerance', () => {
    assert.strictEqual(TextRotationSnap.candidate(5), 0);
    assert.strictEqual(TextRotationSnap.candidate(-5), 0);
    assert.strictEqual(TextRotationSnap.candidate(85), 90);
    assert.strictEqual(TextRotationSnap.candidate(95), 90);
  });

  test('beyond five degrees there is no snap', () => {
    assert.strictEqual(TextRotationSnap.candidate(5.5), null);
    assert.strictEqual(TextRotationSnap.candidate(-5.5), null);
    assert.strictEqual(TextRotationSnap.candidate(84), null);
    assert.strictEqual(TextRotationSnap.candidate(45), null);
    assert.strictEqual(TextRotationSnap.candidate(135), null);
  });

  test('270 degrees is minus ninety in the stored range', () => {
    // Text boxes store (-180, 180], so a box turned to 270 reads as -90.
    assert.strictEqual(TextRotationSnap.candidate(270), -90);
    assert.strictEqual(TextRotationSnap.candidate(360), 0);
    assert.strictEqual(TextRotationSnap.candidate(-180), 180);
  });

  test('a rotation a whole turn away still snaps', () => {
    assert.strictEqual(TextRotationSnap.candidate(452), 90);
    assert.strictEqual(TextRotationSnap.candidate(-447), -90);
  });

  test('nonsense angles are refused rather than rounded', () => {
    assert.strictEqual(TextRotationSnap.candidate(Number.NaN), null);
    assert.strictEqual(TextRotationSnap.candidate(Number.POSITIVE_INFINITY), null);
  });

  // endregion

  // region Holding before snapping

  test('a held cardinal snaps after one second', () => {
    const tracker = new TextRotationSnapTracker();
    const start = 10_000;

    // Right on the edge of the window: shown as the finger left it.
    assert.strictEqual(tracker.update(94, start), 94);
    assert.strictEqual(tracker.isSnapped, false);
    // Still held, but not for a second yet: the box follows the fingers exactly.
    assert.strictEqual(tracker.update(94.5, start + 999), 94.5);
    assert.strictEqual(tracker.isSnapped, false);
    // The second is up.
    assert.strictEqual(tracker.update(94.5, start + 1_000), 90);
    assert.strictEqual(tracker.isSnapped, true);
  });

  test('wobbling inside the window still counts as holding', () => {
    const tracker = new TextRotationSnapTracker();
    const start = 0;

    assert.strictEqual(tracker.update(1, start), 1);
    assert.strictEqual(tracker.update(-3, start + 400), -3);
    assert.strictEqual(tracker.update(4, start + 800), 4);
    assert.strictEqual(tracker.update(2, start + 1_000), 0);
  });

  test('twisting straight through a cardinal does not snap', () => {
    const tracker = new TextRotationSnapTracker();
    const start = 0;

    // Passing 90 on the way to 100: inside the window for 200 ms only.
    assert.strictEqual(tracker.update(88, start), 88);
    assert.strictEqual(tracker.update(92, start + 200), 92);
    assert.strictEqual(tracker.update(100, start + 400), 100, 'the fingers moved on');
    assert.strictEqual(tracker.pendingSnapAt(start + 400), null, 'nothing is pending once the window closes');
    assert.strictEqual(tracker.isSnapped, false);
  });

  test('a second cardinal restarts the clock', () => {
    const tracker = new TextRotationSnapTracker();
    const start = 0;

    assert.strictEqual(tracker.update(-89, start), -89);
    // 700 ms later the fingers are near 0 instead; the first window is abandoned.
    assert.strictEqual(tracker.update(2, start + 700), 2);
    assert.strictEqual(tracker.update(2, start + 1_400), 2);
    assert.strictEqual(tracker.isSnapped, false, 'the hold restarted at the new cardinal');
    assert.strictEqual(tracker.update(2, start + 1_700), 0);
    assert.strictEqual(tracker.isSnapped, true);
  });

  test('the snap holds while the fingers stay near the cardinal', () => {
    const tracker = new TextRotationSnapTracker();
    const start = 0;

    tracker.update(3, start);
    assert.strictEqual(tracker.update(3, start + 1_000), 0);
    // Rotating a little further inside the window keeps the box square.
    assert.strictEqual(tracker.update(4.8, start + 1_200), 0);
    assert.strictEqual(tracker.update(-4, start + 1_400), 0);
  });

  test('twisting out of the window releases the snap', () => {
    const tracker = new TextRotationSnapTracker();
    const start = 0;

    tracker.update(3, start);
    assert.strictEqual(tracker.update(3, start + 1_000), 0);

    assert.strictEqual(tracker.update(6, start + 1_100), 6);
    assert.strictEqual(tracker.isSnapped, false);
    // And it can be caught again by holding the next cardinal.
    assert.strictEqual(tracker.update(-88, start + 2_000), -88);
    assert.strictEqual(tracker.update(-88, start + 3_000), -90);
  });

  test('the pending wake-up is when the hold completes, then nothing', () => {
    const tracker = new TextRotationSnapTracker();
    const start = 5_000;

    assert.strictEqual(tracker.pendingSnapAt(start), null, 'nothing to snap to yet');
    tracker.update(1, start);
    assert.strictEqual(tracker.pendingSnapAt(start + 250), start + 1_000);
    // Once the hold is done no further wake-up is needed.
    tracker.update(1, start + 1_000);
    assert.strictEqual(tracker.pendingSnapAt(start + 1_001), null);
  });

  test('a timer that fires late still snaps immediately', () => {
    const tracker = new TextRotationSnapTracker();
    const start = 0;

    tracker.update(2, start);
    // The view was busy for two seconds; the hold is long over by the time it asks.
    assert.strictEqual(tracker.update(2, start + 2_000), 0);
    assert.strictEqual(tracker.isSnapped, true);
  });

  test('resetting forgets the window', () => {
    const tracker = new TextRotationSnapTracker();
    const start = 0;

    tracker.update(2, start);
    tracker.reset();
    assert.strictEqual(tracker.isSnapped, false);
    assert.strictEqual(tracker.pendingSnapAt(start + 500), null);
    // A fresh hold starts the full second again.
    assert.strictEqual(tracker.update(2, start + 900), 2);
    assert.strictEqual(tracker.update(2, start + 1_900), 0);
  });

  // endregion
});
