// Port of app/src/test/java/com/collagemaker/app/grid/PhotoFitTest.kt (JUnit 4).
// Test names and assertions are the originals; `assertEquals(expected, actual, delta)` becomes the
// `assertClose` helper, and the float deltas are kept as Kotlin wrote them.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { PhotoFit } from './photoFit.ts';

/** Kotlin `assertEquals(expected, actual, delta)` on Floats. */
function assertClose(expected: number, actual: number, delta: number, message?: string): void {
  assert.ok(
    Math.abs(expected - actual) < delta,
    message ?? `expected ${expected} +/- ${delta} but was ${actual}`,
  );
}

/**
 * Placement sizing: photos are fitted, not stretched to fill, so the whole photo is visible and
 * the cell background shows wherever the photo does not cover.
 */
describe('PhotoFitTest', () => {
  test('fit shows the whole photo', () => {
    // A 4:1 photo in a square tile is width-limited: it must shrink to a quarter.
    assertClose(0.25, PhotoFit.fitScale(100, 100, 400, 100), 0.0001);
    // A 1:4 portrait in a square tile is height-limited.
    assertClose(0.25, PhotoFit.fitScale(100, 100, 100, 400), 0.0001);
    // Matching aspect ratios fill the tile exactly.
    assertClose(0.5, PhotoFit.fitScale(200, 100, 400, 200), 0.0001);
    // A photo smaller than the tile is scaled up to fit, never left tiny.
    assertClose(4, PhotoFit.fitScale(200, 100, 50, 25), 0.0001);
  });

  test('fit never crops the photo', () => {
    const tiles: ReadonlyArray<readonly [number, number]> = [
      [100, 100],
      [200, 100],
      [100, 200],
      [300, 40],
      [40, 300],
    ];
    const bitmaps: ReadonlyArray<readonly [number, number]> = [
      [400, 400],
      [800, 200],
      [200, 800],
      [300, 300],
      [64, 512],
    ];
    for (const [tileWidth, tileHeight] of tiles) {
      for (const [bitmapWidth, bitmapHeight] of bitmaps) {
        const scale = PhotoFit.fitScale(tileWidth, tileHeight, bitmapWidth, bitmapHeight);
        // Kotlin multiplies Float * Float here, so each product is stored as a Float.
        const drawnWidth = Math.fround(bitmapWidth * scale);
        const drawnHeight = Math.fround(bitmapHeight * scale);
        assert.ok(
          drawnWidth <= tileWidth + 0.001 && drawnHeight <= tileHeight + 0.001,
          `photo ${bitmapWidth} x ${bitmapHeight} escaped tile ${tileWidth} x ${tileHeight}`,
        );
        // Fit means one dimension is used exactly, unless aspect ratios match.
        const touchesAnEdge =
          Math.abs(drawnWidth - tileWidth) < 0.001 || Math.abs(drawnHeight - tileHeight) < 0.001;
        assert.ok(touchesAnEdge, 'fit left a gap on both axes');
      }
    }
  });

  // Beyond the JVM suite: CONVENTIONS rule 4 makes the Kotlin `require` blocks assertable, and the
  // origin -1 / +1 sentinels are what Kotlin's `require` uses to fail a check.
  test('a tile or photo without positive size is rejected', () => {
    assert.throws(() => PhotoFit.fitScale(0, 100, 100, 100), RangeError);
    assert.throws(() => PhotoFit.fitScale(100, -1, 100, 100), RangeError);
    assert.throws(() => PhotoFit.fitScale(100, 100, 0, 100), RangeError);
    assert.throws(() => PhotoFit.fitScale(100, 100, 100, Number.NaN), RangeError);
  });
});
