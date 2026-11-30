// Port of app/src/test/java/com/collagemaker/app/grid/ExportPlanTest.kt (JUnit 4).
// Test names and assertions are the originals, including the expected values the JVM test builds
// with `kotlin.math.roundToInt` (imported from the module under test, as Kotlin imports it from
// the stdlib).
//
// Two JVM-only details in the originals:
// - `GridPartition.identity(3, 3).merge(Cell(0, 0), Cell(0, 2))` is built with the ported
//   `GridPartition`, so these tests also prove that the real partition/cell types satisfy
//   ExportPlan's structural `CollageStateLike`.
// - `Long.MAX_VALUE / 2` is not representable as a double; `2 ** 62` is the exact double the
//   literal rounds to, and the comparison it feeds (`total <= budget`, total ~1.4e6) is unaffected.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { ExportPlan, roundToInt } from './exportPlan.ts';
import { PlacedPhoto } from './placedPhoto.ts';
import { GridPartition, cell } from './gridPartition.ts';
import type { Cell } from './gridPartition.ts';
import type { CollageStateLike, PhotoMapKey } from './exportPlan.ts';

function photo(uri: string, scale = 1): PlacedPhoto {
  return new PlacedPhoto(uri, scale);
}

function state(
  partition: GridPartition,
  photos: ReadonlyMap<PhotoMapKey, PlacedPhoto>,
): CollageStateLike {
  return { partition, photos };
}

/** Kotlin `requireNotNull(GridPartition.identity(rows, cols).merge(a, b))`. */
function merge(rows: number, cols: number, a: Cell, b: Cell): GridPartition {
  const merged = GridPartition.identity(rows, cols).merge(a, b);
  if (merged === null) throw new Error(`merge of ${JSON.stringify(a)} and ${JSON.stringify(b)} was rejected`);
  return merged;
}

/** Photo decode sizing for exports: per-tile, zoom-aware, and bounded by a memory budget. */
describe('ExportPlanTest', () => {
  test('a photo in a single cell is sized from that cell', () => {
    const collage = state(GridPartition.identity(3, 3), new Map([[cell(0, 0), photo('a')]]));
    const sizes = ExportPlan.requiredPhotoPixels(collage, 240);
    // Kotlin `(240f * ExportPlan.HEADROOM).roundToInt()`: one Float multiply, then rounding.
    assert.equal(sizes.get('a'), roundToInt(Math.fround(240 * ExportPlan.HEADROOM)));
  });

  // Beyond the JVM suite: the port keys `CollageState.photos` by `cellKey(cell)` — "row,col" —
  // because JS Map keys compare by identity, so the same sizing must work through that convention.
  test('a photos map keyed by "row,col" sizes identically', () => {
    const collage = state(
      GridPartition.identity(3, 3),
      new Map<string, PlacedPhoto>([['0,0', photo('a')]]),
    );
    const sizes = ExportPlan.requiredPhotoPixels(collage, 240);
    assert.equal(sizes.get('a'), roundToInt(Math.fround(240 * ExportPlan.HEADROOM)));
  });

  test('a photo in a merged tile is sized from the whole tile', () => {
    const merged = merge(3, 3, cell(0, 0), cell(0, 2));
    const collage = state(merged, new Map([[cell(0, 0), photo('wide')]]));
    const sizes = ExportPlan.requiredPhotoPixels(collage, 240);

    // Three cells wide, so three times the pixels of a single cell.
    assert.equal(sizes.get('wide'), roundToInt(Math.fround(720 * ExportPlan.HEADROOM)));
  });

  test('a tall merged tile uses its longest edge', () => {
    const merged = merge(3, 3, cell(0, 0), cell(2, 0));
    const collage = state(merged, new Map([[cell(0, 0), photo('tall')]]));
    const sizes = ExportPlan.requiredPhotoPixels(collage, 200);
    assert.equal(sizes.get('tall'), roundToInt(Math.fround(600 * ExportPlan.HEADROOM)));
  });

  test('zooming a photo in asks for proportionally more pixels', () => {
    const collage = state(GridPartition.identity(3, 3), new Map([[cell(1, 1), photo('a', 2.5)]]));
    const sizes = ExportPlan.requiredPhotoPixels(collage, 240);
    assert.equal(sizes.get('a'), roundToInt(Math.fround(240 * 2.5 * ExportPlan.HEADROOM)));
  });

  test('the same photo in two tiles is decoded once at the larger size', () => {
    const collage = state(
      GridPartition.identity(3, 3),
      new Map([
        [cell(0, 0), photo('shared')],
        [cell(2, 2), photo('shared', 3)],
      ]),
    );
    const sizes = ExportPlan.requiredPhotoPixels(collage, 100);
    assert.equal(sizes.size, 1);
    // The zoomed-in copy needs the most pixels, so it sets the size for both tiles.
    assert.equal(sizes.get('shared'), roundToInt(Math.fround(100 * 3 * ExportPlan.HEADROOM)));
  });

  test('sizes are clamped into their legal range', () => {
    const tiny = state(GridPartition.identity(2, 2), new Map([[cell(0, 0), photo('a')]]));
    assert.equal(
      ExportPlan.requiredPhotoPixels(tiny, 4).get('a'),
      ExportPlan.MIN_PHOTO_PX,
    );

    const zoomed = state(GridPartition.identity(2, 2), new Map([[cell(0, 0), photo('a', 8)]]));
    assert.equal(
      ExportPlan.requiredPhotoPixels(zoomed, 2000).get('a'),
      ExportPlan.MAX_PHOTO_PX,
    );
  });

  test('a budget that everything already fits into changes nothing', () => {
    const sizes = new Map([
      ['a', 500],
      ['b', 300],
    ]);
    const unchanged = new Map([
      ['a', 500],
      ['b', 300],
    ]);
    // Kotlin `Long.MAX_VALUE / 2`: `2 ** 62` is the double it rounds to, and it exceeds any total.
    assert.deepEqual(ExportPlan.fitToBudget(sizes, 2 ** 62), unchanged);
    assert.deepEqual(ExportPlan.fitToBudget(sizes, (500 * 500 + 300 * 300) * 4), unchanged);
  });

  test('an over-budget set is scaled down proportionally', () => {
    const sizes = new Map([
      ['a', 1000],
      ['b', 1000],
    ]);
    const total = 2 * 1000 * 1000 * 4;
    const sizes2 = ExportPlan.fitToBudget(sizes, total / 2);

    // Halving the memory halves the area, so each edge shrinks by sqrt(2).
    const expected = roundToInt(1000 / Math.sqrt(2));
    assert.equal(sizes2.get('a'), expected);
    assert.equal(sizes2.get('b'), expected);
    const a = sizes2.get('a');
    assert.ok(a !== undefined && a < 1000);
  });

  test('budget scaling never goes below the minimum', () => {
    const sizes = new Map([
      ['a', 1000],
      ['b', 1000],
      ['c', 1000],
    ]);
    const scaled = ExportPlan.fitToBudget(sizes, 1);
    for (const px of scaled.values()) assert.ok(px >= ExportPlan.MIN_PHOTO_PX);
  });

  // Beyond the JVM suite: `require(cellPx > 0f)` (CONVENTIONS rule 4).
  test('a non-positive cell size is rejected', () => {
    const collage = state(GridPartition.identity(1, 1), new Map([[cell(0, 0), photo('a')]]));
    assert.throws(() => ExportPlan.requiredPhotoPixels(collage, 0), RangeError);
    assert.throws(() => ExportPlan.requiredPhotoPixels(collage, -240), RangeError);
  });
});
