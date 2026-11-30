/**
 * Ported from `GridLatticeTest.kt`. Pins the two properties the border renderer relies on: a
 * shared border is drawn exactly once, and a merged tile has no lines inside it.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { GridLattice } from './gridLattice.ts';
import { GridPartition, cell, type Region } from './gridPartition.ts';

const latticeOf = (partition: GridPartition): GridLattice => GridLattice.of(partition);

const sameRegion = (a: Region, b: Region): boolean =>
  a.row === b.row && a.col === b.col && a.rowSpan === b.rowSpan && a.colSpan === b.colSpan;

/** Asserts each boundary is covered by exactly one run, in both directions. */
function assertNoDuplicateLines(partition: GridPartition): void {
  const lattice = latticeOf(partition);
  const verticalCells = new Set<string>();
  for (const run of lattice.verticalRuns) {
    for (let row = run.fromRow; row <= run.toRow; row += 1) {
      assert.ok(
        !verticalCells.has(`${run.col},${row}`),
        `vertical line drawn twice at col ${run.col}, row ${row}`,
      );
      verticalCells.add(`${run.col},${row}`);
    }
  }
  const horizontalCells = new Set<string>();
  for (const run of lattice.horizontalRuns) {
    for (let col = run.fromCol; col <= run.toCol; col += 1) {
      assert.ok(
        !horizontalCells.has(`${run.row},${col}`),
        `horizontal line drawn twice at row ${run.row}, col ${col}`,
      );
      horizontalCells.add(`${run.row},${col}`);
    }
  }
}

/** `runs.contains(VerticalRun(...))` against a class without structural equality. */
const hasVertical = (lattice: GridLattice, col: number, fromRow: number, toRow: number): boolean =>
  lattice.verticalRuns.some((r) => r.col === col && r.fromRow === fromRow && r.toRow === toRow);

const hasHorizontal = (lattice: GridLattice, row: number, fromCol: number, toCol: number): boolean =>
  lattice.horizontalRuns.some((r) => r.row === row && r.fromCol === fromCol && r.toCol === toCol);

describe('GridLatticeTest', () => {
  test('an unmerged grid draws every cell border once', () => {
    const lattice = latticeOf(GridPartition.identity(3, 3));
    // Four vertical and four horizontal lines, each spanning the whole grid.
    assert.equal(lattice.verticalRuns.length, 4);
    assert.equal(lattice.horizontalRuns.length, 4);
    for (const run of lattice.verticalRuns) {
      assert.equal(run.fromRow, 0);
      assert.equal(run.toRow, 2);
    }
    for (const run of lattice.horizontalRuns) {
      assert.equal(run.fromCol, 0);
      assert.equal(run.toCol, 2);
    }
    assertNoDuplicateLines(GridPartition.identity(3, 3));
  });

  test('runs are merged along their length', () => {
    const lattice = latticeOf(GridPartition.identity(5, 5));
    // Six lines per direction, each one single run rather than five segment-sized runs.
    assert.equal(lattice.verticalRuns.length, 6);
    assert.equal(lattice.horizontalRuns.length, 6);
  });

  test('a grid at the size limit draws one unbroken line per boundary', () => {
    const lattice = latticeOf(GridPartition.identity(16, 16));
    assert.equal(lattice.verticalRuns.length, 17);
    assert.equal(lattice.horizontalRuns.length, 17);
    for (const run of lattice.verticalRuns) {
      assert.equal(run.fromRow, 0);
      assert.equal(run.toRow, 15);
    }
    for (const run of lattice.horizontalRuns) {
      assert.equal(run.fromCol, 0);
      assert.equal(run.toCol, 15);
    }
    assertNoDuplicateLines(GridPartition.identity(16, 16));
  });

  test('a vertical merge removes the horizontal line inside the tile', () => {
    const grid = GridPartition.identity(3, 3).merge(cell(0, 0), cell(1, 0));
    assert.ok(grid !== null);
    const lattice = latticeOf(grid);

    // A1+B1 is one tile, so the border between them (row boundary 1, column 0) is gone...
    assert.equal(hasHorizontal(lattice, 1, 0, 0), false);
    // ...while the rest of that boundary still separates A2 from B2 and A3 from B3.
    assert.equal(hasHorizontal(lattice, 1, 1, 2), true);
    // The vertical line between the merged tile and A2/B2 survives.
    assert.equal(hasVertical(lattice, 1, 0, 2), true);
    assertNoDuplicateLines(grid);
  });

  test('a 2x2 merge removes both internal lines', () => {
    const grid = GridPartition.identity(3, 3).merge(cell(1, 1), cell(2, 2));
    assert.ok(grid !== null);
    const lattice = latticeOf(grid);

    // The line at column 2 is only needed above the merged tile (row 0).
    assert.equal(hasVertical(lattice, 2, 0, 0), true);
    assert.equal(hasVertical(lattice, 2, 1, 2), false);
    // The line at row 2 is only needed left of the merged tile (column 0).
    assert.equal(hasHorizontal(lattice, 2, 0, 0), true);
    assert.equal(hasHorizontal(lattice, 2, 1, 2), false);
    // Outer edges are all still present.
    assert.equal(hasVertical(lattice, 0, 0, 2), true);
    assert.equal(hasVertical(lattice, 3, 0, 2), true);
    assert.equal(hasHorizontal(lattice, 0, 0, 2), true);
    assert.equal(hasHorizontal(lattice, 3, 0, 2), true);
    assertNoDuplicateLines(grid);
  });

  test('a fully merged grid keeps only its outline', () => {
    const grid = GridPartition.identity(3, 3).merge(cell(0, 0), cell(2, 2));
    assert.ok(grid !== null);
    const lattice = latticeOf(grid);

    assert.equal(lattice.verticalRuns.length, 2);
    assert.equal(lattice.horizontalRuns.length, 2);
    assert.equal(hasVertical(lattice, 0, 0, 2), true);
    assert.equal(hasVertical(lattice, 3, 0, 2), true);
    assert.equal(hasHorizontal(lattice, 0, 0, 2), true);
    assert.equal(hasHorizontal(lattice, 3, 0, 2), true);
    assertNoDuplicateLines(grid);
  });

  test('single row grids draw one vertical border per column boundary', () => {
    const lattice = latticeOf(GridPartition.identity(1, 3));
    assert.equal(lattice.verticalRuns.length, 4);
    for (const run of lattice.verticalRuns) {
      assert.equal(run.fromRow, 0);
      assert.equal(run.toRow, 0);
    }
    assert.equal(lattice.horizontalRuns.length, 2);
    assert.equal(hasHorizontal(lattice, 0, 0, 2), true);
    assert.equal(hasHorizontal(lattice, 1, 0, 2), true);
  });

  test('shared borders are never doubled in a dense merged grid', () => {
    let grid = GridPartition.identity(6, 6);
    const first = grid.merge(cell(0, 0), cell(1, 1));
    assert.ok(first !== null);
    const second = first.merge(cell(2, 2), cell(4, 4));
    assert.ok(second !== null);
    const third = second.merge(cell(0, 4), cell(5, 5));
    assert.ok(third !== null);
    assertNoDuplicateLines(third);
    // Absorbing merges leave two tiles: the 2x2 corner block and the tall block that grew
    // over the second one.
    assert.equal(third.mergedTileCount, 2);
  });

  test('the identity comparison the renderer relies on is sound', () => {
    // `regionAt` returns one shared object per tile; the port also accepts distinct-but-equal
    // regions, so a future change of caching strategy cannot silently re-draw internal seams.
    const grid = GridPartition.identity(4, 4).merge(cell(1, 1), cell(2, 2));
    assert.ok(grid !== null);
    const a = grid.regionAt(1, 1);
    const b = grid.regionAt(2, 2);
    assert.equal(a, b, 'one tile must resolve to one Region object');
    assert.ok(sameRegion(a, b));
  });
});
