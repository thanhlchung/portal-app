/**
 * Port of `GridPartitionTest.kt` — behavioural tests for the partition maths, written around the
 * hand-drawn sketch that defines the product: a 3x3 grid where A1+B1 merges into one tall tile
 * and B2+C3 merges into a 2x2 tile.
 *
 * Kotlin `assertEquals(regionA, regionB)` is data-class equality, i.e. all four components
 * (row, col, rowSpan, colSpan). Every region assertion below therefore compares those four
 * fields structurally via `coords(...)` — no assertion was loosened to a bare label check.
 * Whole-partition equality (`assertEquals(gridA, gridB)`) is compared via `partitionCoords(...)`
 * (rows, cols, every region's four fields, in order), which is exactly the data-class `==`.
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { cell, GridPartition, Labels, Region } from './gridPartition.ts';

type RegionCoords = readonly [row: number, col: number, rowSpan: number, colSpan: number];
type PartitionCoords = readonly [rows: number, cols: number, regions: readonly RegionCoords[]];

/** The four components Kotlin's `Region` data-class `==` compares. */
function coords(region: Region): RegionCoords {
  return [region.row, region.col, region.rowSpan, region.colSpan];
}

/** The components Kotlin's `GridPartition` data-class `==` compares. */
function partitionCoords(partition: GridPartition): PartitionCoords {
  return [partition.rows, partition.cols, partition.regions.map(coords)];
}

function assertTiling(rows: number, cols: number, partition: GridPartition): void {
  assert.strictEqual(
    partition.regions.reduce((total, region) => total + region.area, 0),
    rows * cols,
  );
  const seen = new Set<string>();
  for (const region of partition.regions) {
    for (let r = region.row; r <= region.endRow; r += 1) {
      for (let c = region.col; c <= region.endCol; c += 1) {
        const key = `${r},${c}`;
        assert.ok(!seen.has(key), `cell ${r},${c} covered twice`);
        seen.add(key);
      }
    }
  }
  assert.strictEqual(seen.size, rows * cols);
}

describe('GridPartitionTest', () => {
  test('fresh grid is a tiling of single cells', () => {
    const grid = GridPartition.identity(3, 3);
    assert.strictEqual(grid.regions.length, 9);
    assert.strictEqual(grid.mergedTileCount, 0);
    assert.ok(grid.isIdentity);
    assert.deepStrictEqual(coords(grid.regionAt(0, 0)), [0, 0, 1, 1]);
    assert.deepStrictEqual(coords(grid.regionAt(2, 2)), [2, 2, 1, 1]);
    assertTiling(3, 3, grid);
  });

  test('sketch step one merges A1 and B1 into one tall tile', () => {
    const merged = GridPartition.identity(3, 3).merge(cell(0, 0), cell(1, 0));
    assert.ok(merged !== null); // assertNotNull(merged) + requireNotNull(merged)
    assert.deepStrictEqual(coords(merged.regionAt(0, 0)), [0, 0, 2, 1]);
    assert.strictEqual(merged.regionAt(1, 0).label(), 'A1–B1');
    assert.strictEqual(merged.regions.length, 8);
    assert.strictEqual(merged.mergedTileCount, 1);
    assertTiling(3, 3, merged);
  });

  test('sketch step two merges B2 and C3 into a 2x2 tile', () => {
    const merged = GridPartition.identity(3, 3).merge(cell(1, 1), cell(2, 2));
    assert.ok(merged !== null);
    const tile = merged.regionAt(1, 1);
    assert.deepStrictEqual(coords(tile), [1, 1, 2, 2]);
    assert.strictEqual(tile.label(), 'B2–C3');
    assert.deepStrictEqual(coords(merged.regionAt(2, 2)), coords(tile));
    // Four cells became one tile, so the other five cells stay single.
    assert.strictEqual(merged.regions.length, 6);
    assertTiling(3, 3, merged);
  });

  test('both sketch steps together leave five tiles', () => {
    const firstStep = GridPartition.identity(3, 3).merge(cell(0, 0), cell(1, 0));
    assert.ok(firstStep !== null); // Kotlin: .let { requireNotNull(it) }
    const grid = firstStep.merge(cell(1, 1), cell(2, 2));
    assert.ok(grid !== null); // Kotlin: .let { requireNotNull(it) }

    // {A1,B1} + {B2,B3,C2,C3} + the three cells the merges did not touch.
    assert.strictEqual(grid.regions.length, 5);
    assert.strictEqual(grid.mergedTileCount, 2);
    assert.deepStrictEqual(coords(grid.regionAt(0, 0)), [0, 0, 2, 1]);
    assert.deepStrictEqual(coords(grid.regionAt(2, 2)), [1, 1, 2, 2]);
    // Untouched cells survive as single cells.
    assert.deepStrictEqual(coords(grid.regionAt(0, 1)), [0, 1, 1, 1]);
    assert.deepStrictEqual(coords(grid.regionAt(0, 2)), [0, 2, 1, 1]);
    assert.deepStrictEqual(coords(grid.regionAt(2, 0)), [2, 0, 1, 1]);
    assertTiling(3, 3, grid);
  });

  test('selection is direction independent', () => {
    const forward = GridPartition.identity(3, 3).merge(cell(1, 1), cell(2, 2));
    const backward = GridPartition.identity(3, 3).merge(cell(2, 2), cell(1, 1));
    assert.ok(forward !== null && backward !== null);
    // Kotlin assertEquals(forward, backward): GridPartition data-class equality.
    assert.deepStrictEqual(partitionCoords(forward), partitionCoords(backward));
    assert.ok(forward.equals(backward));
  });

  test('a merge absorbs whole tiles it only partly covers', () => {
    // A1+B1 is already one tile. Selecting B1..C3 would otherwise slice it in half, so the
    // merge grows to cover everything it touches - here the entire grid.
    const firstStep = GridPartition.identity(3, 3).merge(cell(0, 0), cell(1, 0));
    assert.ok(firstStep !== null);
    const grid = firstStep.merge(cell(1, 0), cell(2, 2));
    assert.ok(grid !== null);

    assert.strictEqual(grid.regions.length, 1);
    assert.deepStrictEqual(coords(grid.regionAt(0, 0)), [0, 0, 3, 3]);
    assert.strictEqual(grid.regionAt(1, 1).label(), 'A1–C3');
    assertTiling(3, 3, grid);
  });

  test('resolveSelection previews the expanded rectangle without changing the grid', () => {
    const merged = GridPartition.identity(3, 3).merge(cell(0, 0), cell(1, 0));
    assert.ok(merged !== null); // Kotlin: .let { requireNotNull(it.merge(...)) }
    const preview = merged.resolveSelection(cell(1, 0), cell(2, 2));
    assert.ok(preview !== null); // requireNotNull(preview)
    assert.deepStrictEqual(coords(preview), [0, 0, 3, 3]);
    // Nothing was mutated by resolving.
    assert.strictEqual(merged.regions.length, 8);
  });

  test('re-merging an existing tile changes nothing', () => {
    const grid = GridPartition.identity(3, 3).merge(cell(1, 1), cell(2, 2));
    assert.ok(grid !== null); // Kotlin: .let { requireNotNull(it.merge(...)) }
    assert.strictEqual(grid.merge(cell(1, 1), cell(2, 2)), null);
    assert.strictEqual(grid.merge(cell(2, 2), cell(1, 1)), null);
    // A cell inside a tile merged with itself is also a no-op.
    assert.strictEqual(grid.merge(cell(1, 1), cell(1, 1)), null);
    assert.strictEqual(GridPartition.identity(3, 3).merge(cell(1, 1), cell(1, 1)), null);
  });

  test('out of bounds selections are rejected', () => {
    const grid = GridPartition.identity(3, 3);
    assert.strictEqual(grid.merge(cell(0, 0), cell(3, 0)), null);
    assert.strictEqual(grid.merge(cell(0, 0), cell(0, 3)), null);
    assert.strictEqual(grid.merge(cell(-1, 0), cell(0, 0)), null);
    assert.strictEqual(grid.resolveSelection(cell(0, 0), cell(0, 5)), null);
  });

  test('single row grids merge along the row', () => {
    const grid = GridPartition.identity(1, 3).merge(cell(0, 0), cell(0, 2));
    assert.ok(grid !== null);
    assert.deepStrictEqual(coords(grid.regionAt(0, 1)), [0, 0, 1, 3]);
    // Rows are letters and columns are numbers, so one row spanning three columns is A1–A3.
    assert.strictEqual(grid.regionAt(0, 0).label(), 'A1–A3');
    assert.strictEqual(grid.regions.length, 1);
  });

  test('adjacent horizontal cells merge into a wide tile', () => {
    const grid = GridPartition.identity(2, 2).merge(cell(0, 0), cell(0, 1));
    assert.ok(grid !== null);
    assert.deepStrictEqual(coords(grid.regionAt(0, 1)), [0, 0, 1, 2]);
    assert.strictEqual(grid.regionAt(0, 0).label(), 'A1–A2');
  });

  test('large grids merge corner to corner', () => {
    const grid = GridPartition.identity(10, 10).merge(cell(0, 0), cell(9, 9));
    assert.ok(grid !== null);
    assert.strictEqual(grid.regions.length, 1);
    assert.deepStrictEqual(coords(grid.regionAt(5, 5)), [0, 0, 10, 10]);
    assert.strictEqual(grid.regionAt(0, 0).label(), 'A1–J10');
  });

  test('grids up to sixteen cells per side are supported', () => {
    const identity = GridPartition.identity(16, 16);
    assert.strictEqual(identity.regions.length, 256);
    assert.strictEqual(identity.mergedTileCount, 0);
    assert.strictEqual(Labels.cellLabel(15, 15), 'P16');
    assert.deepStrictEqual(coords(identity.regionAt(15, 15)), [15, 15, 1, 1]);

    const merged = identity.merge(cell(0, 0), cell(15, 15));
    assert.ok(merged !== null);
    assert.strictEqual(merged.regions.length, 1);
    assert.deepStrictEqual(coords(merged.regionAt(8, 8)), [0, 0, 16, 16]);
    assert.strictEqual(merged.regionAt(0, 0).label(), 'A1–P16');
    assertTiling(16, 16, merged);
  });

  test('grids up to thirty two cells per side are supported', () => {
    const identity = GridPartition.identity(32, 32);
    assert.strictEqual(identity.regions.length, 1024);
    assert.strictEqual(identity.mergedTileCount, 0);
    assert.strictEqual(Labels.cellLabel(31, 31), 'AF32');
    assert.deepStrictEqual(coords(identity.regionAt(31, 31)), [31, 31, 1, 1]);
    assertTiling(32, 32, identity);

    const merged = identity.merge(cell(0, 0), cell(31, 31));
    assert.ok(merged !== null);
    assert.strictEqual(merged.regions.length, 1);
    assert.strictEqual(merged.regionAt(0, 0).label(), 'A1–AF32');
    assertTiling(32, 32, merged);
  });

  test('every cell of a large grid resolves to its own tile', () => {
    const grid = GridPartition.identity(32, 32);
    for (let row = 0; row < 32; row += 1) {
      for (let col = 0; col < 32; col += 1) {
        assert.deepStrictEqual(coords(grid.regionAt(row, col)), [row, col, 1, 1]);
      }
    }
  });

  test('merging a fifteen by sixteen grid keeps the tiling valid', () => {
    // Non-square grids at the size limit are the easiest place for an off-by-one to hide.
    const grid = GridPartition.identity(15, 16);
    assert.strictEqual(grid.regions.length, 240);
    assert.strictEqual(Labels.cellLabel(14, 15), 'O16');
    const merged = grid.merge(cell(0, 0), cell(14, 15));
    assert.ok(merged !== null);
    assert.strictEqual(merged.regions.length, 1);
    assertTiling(15, 16, merged);
  });

  test('labels follow spreadsheet convention', () => {
    assert.strictEqual(Labels.rowLabel(0), 'A');
    assert.strictEqual(Labels.rowLabel(1), 'B');
    assert.strictEqual(Labels.rowLabel(25), 'Z');
    assert.strictEqual(Labels.rowLabel(26), 'AA');
    assert.strictEqual(Labels.rowLabel(27), 'AB');
    assert.strictEqual(Labels.rowLabel(51), 'AZ');
    assert.strictEqual(Labels.rowLabel(52), 'BA');
    assert.strictEqual(Labels.colLabel(0), '1');
    assert.strictEqual(Labels.colLabel(9), '10');
    assert.strictEqual(Labels.cellLabel(2, 2), 'C3');
  });

  test('serialization round trips merged grids', () => {
    const firstStep = GridPartition.identity(3, 3).merge(cell(0, 0), cell(1, 0));
    assert.ok(firstStep !== null);
    const grid = firstStep.merge(cell(1, 1), cell(2, 2));
    assert.ok(grid !== null);

    const restored = GridPartition.deserialize(grid.serialize());
    assert.ok(restored !== null);
    // Kotlin assertEquals(grid, restored): full data-class equality.
    assert.deepStrictEqual(partitionCoords(restored), partitionCoords(grid));
    assert.strictEqual(restored.mergedTileCount, grid.mergedTileCount);
  });

  test('deserialization rejects malformed input', () => {
    assert.strictEqual(GridPartition.deserialize(''), null);
    assert.strictEqual(GridPartition.deserialize('garbage'), null);
    assert.strictEqual(GridPartition.deserialize('3x3;0,0,1,1'), null); // incomplete tiling
    assert.strictEqual(GridPartition.deserialize('3x3;0,0,9,9'), null); // outside the grid
    assert.strictEqual(GridPartition.deserialize('0x0'), null);
    assert.strictEqual(GridPartition.deserialize('3x3;0,0,1'), null);
  });

  test('partition rejects overlapping regions', () => {
    assert.throws(() => new GridPartition(2, 2, [new Region(0, 0, 2, 2), new Region(1, 1)]), RangeError);
    assert.notStrictEqual(GridPartition.identity(2, 2).regions.length, 0);
  });
});
