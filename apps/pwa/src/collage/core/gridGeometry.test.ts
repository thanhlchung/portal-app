// Port of com.collagemaker.app.grid.GridGeometryTest (Android app: collage-maker), JUnit ->
// node:test. Same test names, same assertions, same tolerances. Nothing is weakened: the float
// comparisons keep JUnit's 1e-3 / 1e-6 style deltas and the Cell comparisons stay structural
// (JUnit compares data-class equals; here that is assert.deepStrictEqual on `Cell` value objects).

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { GridGeometry } from './gridGeometry.ts';
import { cell } from './gridPartition.ts';

/** JUnit `assertEquals(expectedFloat, actualFloat, delta)`: |expected - actual| <= delta. */
function near(actual: number, expected: number, delta = 1e-6): void {
  assert.ok(
    Math.abs(expected - actual) <= delta,
    `expected ${expected} +/- ${delta}, got ${actual}`,
  );
}

/** JUnit `assertEquals(expected: Cell, actual: Cell)`: structural equality, not identity. */
function sameCell(actual: unknown, expected: unknown): void {
  assert.deepStrictEqual(actual, expected);
}

function geometry(width = 1000, height = 1000, rows = 3, cols = 3, padding = 10): GridGeometry {
  return new GridGeometry(width, height, rows, cols, padding);
}

/**
 * Geometry and hit-testing for the canvas.
 *
 * Numbers are worked out from the same rules the view uses: square cells, centred in the view,
 * with the grid origin floored so cell edges land on whole pixels.
 */
describe('GridGeometryTest', () => {
  test('cells are square and the grid is centred', () => {
    const g = geometry();
    // available = 980 per side, 980 / 3 = 326.67 -> 326
    near(g.cellSize, 326, 0.001);
    near(g.gridLeft, 11, 0.001);
    near(g.gridTop, 11, 0.001);
    near(g.gridWidth, 978, 0.001);
    near(g.gridHeight, 978, 0.001);
    assert.ok(g.isUsable);
  });

  test('width constrained view stays square and centres horizontally', () => {
    const g = geometry(500, 1000);
    near(g.cellSize, 160, 0.001);
    near(g.gridLeft, 10, 0.001);
    near(g.gridTop, 260, 0.001);
  });

  test('height constrained view stays square and centres vertically', () => {
    const g = geometry(1000, 300, 2, 4);
    near(g.cellSize, 140, 0.001);
    near(g.gridLeft, 220, 0.001);
    near(g.gridTop, 10, 0.001);
    near(g.gridWidth, 560, 0.001);
    near(g.gridHeight, 280, 0.001);
  });

  test('hit testing maps points to cells and rejects points outside the grid', () => {
    const g = geometry();
    // Centre of cell A1.
    sameCell(g.cellAt(g.gridLeft + 163, g.gridTop + 163), cell(0, 0));
    // Centre of cell C3.
    sameCell(g.cellAt(g.gridLeft + 163 + 652, g.gridTop + 163 + 652), cell(2, 2));
    // A cell's top-left corner belongs to that cell...
    sameCell(g.cellAt(g.leftOf(1), g.topOf(1)), cell(1, 1));
    // ...and its bottom-right corner belongs to the next one.
    sameCell(g.cellAt(g.rightOf(1), g.topOf(1)), cell(1, 2));
    sameCell(g.cellAt(g.leftOf(1), g.bottomOf(1)), cell(2, 1));
    // Outside the drawn grid.
    assert.strictEqual(g.cellAt(g.gridLeft - 1, g.gridTop + 10), null);
    assert.strictEqual(g.cellAt(g.gridLeft + 10, g.gridTop - 1), null);
    assert.strictEqual(g.cellAt(g.gridLeft + g.gridWidth, g.gridTop + 10), null);
    assert.strictEqual(g.cellAt(g.gridLeft + 10, g.gridTop + g.gridHeight), null);
  });

  test('clamped hit testing pins the finger to the nearest cell', () => {
    const g = geometry();
    sameCell(g.cellAtClamped(0, 0), cell(0, 0));
    sameCell(g.cellAtClamped(-500, -500), cell(0, 0));
    sameCell(g.cellAtClamped(5000, 5000), cell(2, 2));
    sameCell(g.cellAtClamped(5000, g.gridTop + 5), cell(0, 2));
    sameCell(g.cellAtClamped(g.gridLeft + 5, 5000), cell(2, 0));
  });

  test('edge helpers tile without gaps', () => {
    const g = geometry();
    for (let col = 0; col < 2; col++) {
      near(g.leftOf(col + 1), g.rightOf(col), 0.001);
    }
    for (let row = 0; row < 2; row++) {
      near(g.topOf(row + 1), g.bottomOf(row), 0.001);
    }
    near(g.leftOf(0), g.gridLeft, 0.001);
    near(g.rightOf(2), g.gridLeft + g.gridWidth, 0.001);
  });

  test('inset shrinks a tile inwards', () => {
    const g = geometry();
    near(g.leftOf(0, 2), g.leftOf(0) + 2, 0.001);
    near(g.rightOf(0, 2), g.rightOf(0) - 2, 0.001);
  });

  test('a view too small to draw reports itself unusable', () => {
    const g = new GridGeometry(10, 10, 3, 3, 10);
    assert.ok(!g.isUsable);
    near(g.cellSize, 0, 0.001);
    assert.strictEqual(g.cellAt(5, 5), null);
    // Clamping still returns an in-bounds cell so a stray drag cannot crash the view.
    sameCell(g.cellAtClamped(5, 5), cell(0, 0));
  });

  test('dense grids still fit inside the view', () => {
    const g = new GridGeometry(1080, 1080, 10, 10, 4);
    near(g.cellSize, 107, 0.001);
    assert.ok(g.gridWidth <= 1080);
    assert.ok(g.gridHeight <= 1080);
    assert.ok(g.gridLeft >= 4);
    sameCell(g.cellAt(g.gridLeft + g.gridWidth - 1, g.gridTop + g.gridHeight - 1), cell(9, 9));
  });

  test('single cell grids fill the short side', () => {
    const g = new GridGeometry(400, 800, 1, 1, 0);
    near(g.cellSize, 400, 0.001);
    near(g.gridLeft, 0, 0.001);
    near(g.gridTop, 200, 0.001);
    sameCell(g.cellAt(200, 400), cell(0, 0));
  });
});
