// Port of com.collagemaker.app.grid.GridGeometry (Android app: collage-maker).
//
// Where a rows x cols grid of square cells sits inside a view of `width` x `height`.
// Pure arithmetic, no Android types.
//
// Fidelity notes (see CONVENTIONS.md):
// - Kotlin `Float` is 32-bit, JS `number` is 64-bit. GridGeometry is all Float arithmetic, so
//   every intermediate result is pushed through Math.fround: the floor() boundaries and the
//   "raw >= 1f" test must land on the same side of an edge as they do on Android.
// - `require(...)` preconditions throw `RangeError` at exactly the same points and in the same
//   order as Kotlin's two `init` blocks (validation first, then the derived values).
// - `val x get() = ...` becomes a getter, so call sites read identically (`g.isUsable`).
// - Kotlin `Float.toInt()` truncates toward zero, maps NaN to 0 and saturates at the Int range;
//   `toInt` below reproduces that instead of using a bare `Math.floor`.
// - `Cell` is not this module's type: it is imported from gridPartition.ts (plain value bag plus
//   `cell(row, col)` factory), so hit-test results compare structurally, like the Kotlin data
//   class.

import { cell } from './gridPartition.ts';
import type { Cell } from './gridPartition.ts';

/** Float round-trip helper: `Math.fround` is the port's stand-in for Kotlin `Float`. */
const f = Math.fround;

const INT_MAX = 2147483647;
const INT_MIN = -2147483648;

/** Kotlin `Float.toInt()`: truncate toward zero, NaN -> 0, saturate at the Int range. */
function toInt(value: number): number {
  if (Number.isNaN(value)) return 0;
  if (value >= INT_MAX) return INT_MAX;
  if (value <= INT_MIN) return INT_MIN;
  return Math.trunc(value);
}

export class GridGeometry {
  readonly rows: number;
  readonly cols: number;

  /** Side of one square cell, in pixels. Zero when the view is too small to draw anything. */
  readonly cellSize: number;

  /** Left edge of column 0. */
  readonly gridLeft: number;

  /** Top edge of row 0. */
  readonly gridTop: number;

  constructor(width: number, height: number, rows: number, cols: number, padding: number) {
    // First init block: Kotlin validates before it derives anything.
    if (!(rows >= 1 && cols >= 1)) {
      throw new RangeError(`grid must be at least 1x1, got ${rows}x${cols}`);
    }
    if (!(padding >= 0)) {
      throw new RangeError(`padding must be non-negative: ${padding}`);
    }

    this.rows = rows;
    this.cols = cols;

    // Second init block: the derived geometry.
    const w = f(width);
    const h = f(height);
    const p = f(padding);
    // coerceAtLeast(1f): Math.max matches Kotlin for NaN too (both return NaN).
    const availableWidth = f(Math.max(f(w - f(2 * p)), 1));
    const availableHeight = f(Math.max(f(h - f(2 * p)), 1));
    const raw = f(Math.min(f(availableWidth / cols), f(availableHeight / rows)));
    // Whole pixels keep cell edges crisp; a sub-pixel grid is treated as "nothing to draw".
    const cellSize = raw >= 1 ? f(Math.floor(raw)) : 0;
    if (cellSize > 0) {
      this.cellSize = cellSize;
      this.gridLeft = f(Math.floor(f(f(w - f(cellSize * cols)) / 2)));
      this.gridTop = f(Math.floor(f(f(h - f(cellSize * rows)) / 2)));
    } else {
      this.cellSize = 0;
      this.gridLeft = 0;
      this.gridTop = 0;
    }
  }

  /** False when the view has no room for cells; callers should draw nothing and ignore touches. */
  get isUsable(): boolean {
    return this.cellSize > 0;
  }

  /** Total width of the drawn grid, including gutters. */
  get gridWidth(): number {
    return f(this.cellSize * this.cols);
  }

  /** Total height of the drawn grid, including gutters. */
  get gridHeight(): number {
    return f(this.cellSize * this.rows);
  }

  /** The cell containing point (x, y), or null when the point is outside the grid. */
  cellAt(x: number, y: number): Cell | null {
    if (!this.isUsable) return null;
    const px = f(x);
    const py = f(y);
    if (px < this.gridLeft || py < this.gridTop) return null;
    const row = toInt(f(Math.floor(f(f(py - this.gridTop) / this.cellSize))));
    const col = toInt(f(Math.floor(f(f(px - this.gridLeft) / this.cellSize))));
    if (row < 0 || row >= this.rows || col < 0 || col >= this.cols) return null;
    return cell(row, col);
  }

  /**
   * Nearest cell to point (x, y), clamped to the grid edges.
   *
   * Dragging clamps instead of cancelling so that sliding a finger past the last cell still
   * selects that cell rather than losing the gesture.
   */
  cellAtClamped(x: number, y: number): Cell {
    if (!this.isUsable) return cell(0, 0);
    const row = Math.min(Math.max(toInt(f(Math.floor(f(f(f(y) - this.gridTop) / this.cellSize)))), 0), this.rows - 1);
    const col = Math.min(Math.max(toInt(f(Math.floor(f(f(f(x) - this.gridLeft) / this.cellSize)))), 0), this.cols - 1);
    return cell(row, col);
  }

  /** Left edge of cell column `col`, moved inwards by `inset`. */
  leftOf(col: number, inset = 0): number {
    return f(f(this.gridLeft + f(col * this.cellSize)) + f(inset));
  }

  /** Top edge of cell row `row`, moved inwards by `inset`. */
  topOf(row: number, inset = 0): number {
    return f(f(this.gridTop + f(row * this.cellSize)) + f(inset));
  }

  /** Right edge of cell column `col`, moved inwards by `inset`. */
  rightOf(col: number, inset = 0): number {
    return f(f(this.gridLeft + f((col + 1) * this.cellSize)) - f(inset));
  }

  /** Bottom edge of cell row `row`, moved inwards by `inset`. */
  bottomOf(row: number, inset = 0): number {
    return f(f(this.gridTop + f((row + 1) * this.cellSize)) - f(inset));
  }
}
