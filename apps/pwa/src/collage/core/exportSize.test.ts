// Port of app/src/test/java/com/collagemaker/app/grid/ExportSizeTest.kt (JUnit 4).
// Test names, the assertions and even the assertion messages are the originals: Kotlin compares
// `ExportSize` with data-class equality, which is `equals`, and its failure message interpolates
// `toString()` — the "W × H" form the tests rely on.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { ExportSize } from './exportSize.ts';

/** Kotlin `assertEquals(expected, actual)` for a data class: structural equality, `toString` in the message. */
function assertSize(actual: ExportSize, expected: ExportSize): void {
  assert.ok(actual.equals(expected), `expected: ${expected} but was: ${actual}`);
}

/** Resolution maths for exporting: width chosen by the user, height from the grid's shape. */
describe('ExportSizeTest', () => {
  test('square grids export square', () => {
    assertSize(ExportSize.of(2160, 3, 3), new ExportSize(2160, 2160));
    assertSize(ExportSize.of(1080, 1, 1), new ExportSize(1080, 1080));
  });

  test('height follows the grid aspect ratio', () => {
    // Wide grid: 3 columns by 2 rows is 3:2.
    assertSize(ExportSize.of(3000, 2, 3), new ExportSize(3000, 2000));
    // Tall grid: 1 column by 3 rows is 1:3.
    assertSize(ExportSize.of(1000, 3, 1), new ExportSize(1000, 3000));
    // Rounding stays nearest-integer with truncation towards zero.
    assertSize(ExportSize.of(1000, 3, 5), new ExportSize(1000, 600));
  });

  test('the requested width is clamped to sane bounds', () => {
    assert.equal(ExportSize.of(1, 3, 3).widthPx, ExportSize.MIN_WIDTH);
    assert.equal(ExportSize.of(-500, 3, 3).widthPx, ExportSize.MIN_WIDTH);
    assert.equal(ExportSize.of(99999, 3, 3).widthPx, ExportSize.MAX_WIDTH);
  });

  test('tall grids are capped on their long side', () => {
    // 1 column by 16 rows at width 4096 would be 65536 px tall; both sides scale down.
    const size = ExportSize.of(4096, 16, 1);
    assert.equal(size.heightPx, ExportSize.MAX_WIDTH);
    assert.equal(size.widthPx, 256);

    // Capping forces integer-pixel rounding: 4096 / 14 = 292.57 -> 292 px wide.
    const fourteen = ExportSize.of(4096, 14, 1);
    assert.equal(fourteen.heightPx, ExportSize.MAX_WIDTH);
    assert.equal(fourteen.widthPx, 292);
  });

  test('every combination stays within the cap', () => {
    for (let rows = 1; rows <= 16; rows++) {
      for (let cols = 1; cols <= 16; cols++) {
        for (const requested of [1, 319, 320, 1080, 2160, 4096, 5000]) {
          const size = ExportSize.of(requested, rows, cols);
          assert.ok(size.widthPx >= 1, `width ${size.widthPx} too small`);
          assert.ok(size.heightPx <= ExportSize.MAX_WIDTH, `height ${size.heightPx} over cap`);
          // Aspect is preserved to within integer-pixel rounding: at most one pixel
          // plus half a percent, which is the deviation capping at an extreme aspect
          // (e.g. 1 column x 14 rows) necessarily introduces.
          const expectedHeight = (size.widthPx * rows) / cols;
          assert.ok(
            Math.abs(size.heightPx - expectedHeight) <= 1.0 + 0.005 * expectedHeight,
            `aspect drifted for ${rows}x${cols} at ${requested}: ${size} vs ${expectedHeight}`,
          );
        }
      }
    }
  });

  // Beyond the JVM suite: the "W × H" toString and the constructor's `require` are both behaviour
  // the Kotlin tests only use implicitly (via assertion messages).
  test('toString and the constructor precondition match Kotlin', () => {
    assert.equal(new ExportSize(2160, 1080).toString(), '2160 × 1080');
    assert.throws(() => new ExportSize(0, 100), RangeError);
    assert.throws(() => ExportSize.of(1000, 0, 3), RangeError);
  });
});
