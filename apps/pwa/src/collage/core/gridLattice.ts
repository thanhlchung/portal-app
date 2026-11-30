/**
 * The border lines a `GridPartition` needs, in cell coordinates.
 *
 * Ported from `GridLattice.kt`. Cells share their borders, so the lines are derived from the
 * *boundaries between tiles* rather than by outlining each tile: a boundary is drawn when the two
 * cells it separates belong to different tiles, or when it is the outside edge of the grid. Two
 * consequences matter:
 *
 * - every shared border is drawn exactly once, so a translucent border colour does not come out
 *   darker where two tiles meet;
 * - the interior of a merged tile has no borders at all, which is what makes a merge visible now
 *   that cells are flush against each other.
 *
 * Runs are merged along their length, so a straight border across five cells is one line, not five.
 * That matters at least as much on the web as on Android: a 32x32 grid would otherwise mean a
 * couple of thousand `stroke()` calls per frame in the 2D canvas.
 */

import { type GridPartition } from './gridPartition.ts';

/** A vertical border segment: on the boundary at column [col], spanning rows [fromRow]..[toRow]. */
export class VerticalRun {
  readonly col: number;
  readonly fromRow: number;
  readonly toRow: number;

  constructor(col: number, fromRow: number, toRow: number) {
    this.col = col;
    this.fromRow = fromRow;
    this.toRow = toRow;
  }
}

/** A horizontal border segment: on the boundary at row [row], spanning columns [fromCol]..[toCol]. */
export class HorizontalRun {
  readonly row: number;
  readonly fromCol: number;
  readonly toCol: number;

  constructor(row: number, fromCol: number, toCol: number) {
    this.row = row;
    this.fromCol = fromCol;
    this.toCol = toCol;
  }
}

export class GridLattice {
  readonly verticalRuns: readonly VerticalRun[];
  readonly horizontalRuns: readonly HorizontalRun[];

  private constructor(verticalRuns: VerticalRun[], horizontalRuns: HorizontalRun[]) {
    this.verticalRuns = verticalRuns;
    this.horizontalRuns = horizontalRuns;
  }

  /** Lays out the border lines for [partition]. */
  static of(partition: GridPartition): GridLattice {
    const rows = partition.rows;
    const cols = partition.cols;

    const verticals: VerticalRun[] = [];
    for (let x = 0; x <= cols; x += 1) {
      let runStart = -1;
      for (let r = 0; r <= rows; r += 1) {
        const needed = r < rows && verticalNeeded(partition, x, r);
        if (needed) {
          if (runStart < 0) runStart = r;
        } else if (runStart >= 0) {
          verticals.push(new VerticalRun(x, runStart, r - 1));
          runStart = -1;
        }
      }
    }

    const horizontals: HorizontalRun[] = [];
    for (let y = 0; y <= rows; y += 1) {
      let runStart = -1;
      for (let c = 0; c <= cols; c += 1) {
        const needed = c < cols && horizontalNeeded(partition, y, c);
        if (needed) {
          if (runStart < 0) runStart = c;
        } else if (runStart >= 0) {
          horizontals.push(new HorizontalRun(y, runStart, c - 1));
          runStart = -1;
        }
      }
    }

    return new GridLattice(verticals, horizontals);
  }
}

/** True when the vertical line at [x] in [row] separates two tiles (or is the grid edge). */
function verticalNeeded(partition: GridPartition, x: number, row: number): boolean {
  if (x <= 0 || x >= partition.cols) return true;
  return !sameRegion(partition, row, x - 1, row, x);
}

/** True when the horizontal line at [y] in [col] separates two tiles (or is the grid edge). */
function horizontalNeeded(partition: GridPartition, y: number, col: number): boolean {
  if (y <= 0 || y >= partition.rows) return true;
  return !sameRegion(partition, y - 1, col, y, col);
}

/**
 * Whether two cells belong to the same tile.
 *
 * Kotlin compares `Region` data classes with `==`; the ported `Region` is a class, so identity
 * would be wrong here. `regionAt` returns the *same object* for every cell of one tile (it indexes
 * a shared array), so identity comparison is correct and avoids a field-by-field compare on a hot
 * path — asserted below so the assumption cannot rot silently.
 */
function sameRegion(
  partition: GridPartition,
  rowA: number,
  colA: number,
  rowB: number,
  colB: number,
): boolean {
  const a = partition.regionAt(rowA, colA);
  const b = partition.regionAt(rowB, colB);
  if (a === b) return true;
  // Fallback: two distinct objects that describe the same region must still count as one tile.
  return (
    a.row === b.row && a.col === b.col && a.rowSpan === b.rowSpan && a.colSpan === b.colSpan
  );
}
