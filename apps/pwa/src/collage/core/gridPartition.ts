/**
 * TypeScript port of the Android app's Android-free grid module
 * (`com.collagemaker.app.grid`, GridPartition.kt): Cell, Region, Labels, GridPartition.
 *
 * Fidelity notes (see CONVENTIONS.md):
 * - Every Kotlin `Int` stays a JS `number`. The module has no `Float`, so no Math.fround
 *   round-trips are needed; 32-bit limits are only modelled where Kotlin's behaviour is
 *   observable (parsing, `Labels.rowLabel`'s truncating integer division).
 * - `require(...)` preconditions throw `RangeError` at exactly the same points, in the same
 *   order, with the same messages as the Kotlin version.
 * - Kotlin `data class` equality is structural; `Region` and `GridPartition` therefore
 *   implement an explicit `equals(other)` over all their components.
 * - Kotlin `val x get() = ...` becomes a getter, so call sites read identically (`r.endRow`).
 * - Kotlin `copy(...)` becomes `withRegions(...)` (returns a new instance, never mutates).
 */

/** A cell coordinate inside the grid: [row] 0 is the top row, [col] 0 the left column. */
export interface Cell {
  readonly row: number;
  readonly col: number;
}

/**
 * Kotlin `Cell(row, col)`: the data class has no `init` block, so it is modelled as a plain
 * value bag (CONVENTIONS rule 5) with a factory instead of a constructor.
 */
export function cell(row: number, col: number): Cell {
  return { row, col };
}

const CHAR_A = 'A'.charCodeAt(0);

/** 0 -> A, 25 -> Z, 26 -> AA (bijective base 26). */
function rowLabel(row: number): string {
  if (!(row >= 0)) throw new RangeError(`row must be non-negative: ${row}`);
  // Kotlin `n / 26` on an Int truncates toward zero; row >= 0 so that is the same as floor.
  let n = row;
  const out: string[] = [];
  for (;;) {
    out.push(String.fromCharCode(CHAR_A + (n % 26)));
    n = Math.trunc(n / 26) - 1;
    if (n < 0) return out.reverse().join('');
  }
}

/** 0 -> "1", 9 -> "10". */
function colLabel(col: number): string {
  if (!(col >= 0)) throw new RangeError(`col must be non-negative: ${col}`);
  return String(col + 1);
}

function cellLabel(row: number, col: number): string {
  return rowLabel(row) + colLabel(col);
}

/** Spreadsheet-style coordinate labels used to identify cells in the UI. */
export const Labels = {
  rowLabel,
  colLabel,
  cellLabel,
} as const;

/**
 * An axis-aligned rectangle of cells that is drawn and behaves as one collage tile.
 *
 * A region with 1x1 spans is a plain, unmerged cell. A larger region is a merged tile
 * covering every cell in `row..endRow` x `col..endCol`.
 */
export class Region {
  readonly row: number;
  readonly col: number;
  readonly rowSpan: number;
  readonly colSpan: number;

  constructor(row: number, col: number, rowSpan = 1, colSpan = 1) {
    if (!(row >= 0 && col >= 0)) {
      throw new RangeError(`region origin must be non-negative: ${row},${col}`);
    }
    if (!(rowSpan >= 1 && colSpan >= 1)) {
      throw new RangeError(`region spans must be >= 1: ${rowSpan}x${colSpan}`);
    }
    this.row = row;
    this.col = col;
    this.rowSpan = rowSpan;
    this.colSpan = colSpan;
  }

  get endRow(): number {
    return this.row + this.rowSpan - 1;
  }

  get endCol(): number {
    return this.col + this.colSpan - 1;
  }

  /** The tile's top-left cell; used as the tile's identity when storing its photo. */
  get origin(): Cell {
    return cell(this.row, this.col);
  }

  /** Number of unit cells covered by this region. */
  get area(): number {
    return this.rowSpan * this.colSpan;
  }

  /** True when this region covers more than a single cell. */
  get isMerged(): boolean {
    return this.rowSpan > 1 || this.colSpan > 1;
  }

  containsCell(cellRow: number, cellCol: number): boolean {
    return cellRow >= this.row && cellRow <= this.endRow && cellCol >= this.col && cellCol <= this.endCol;
  }

  /** True when [other] lies entirely inside this region. */
  contains(other: Region): boolean {
    return (
      other.row >= this.row &&
      other.col >= this.col &&
      other.endRow <= this.endRow &&
      other.endCol <= this.endCol
    );
  }

  intersects(other: Region): boolean {
    return (
      this.row <= other.endRow &&
      other.row <= this.endRow &&
      this.col <= other.endCol &&
      other.col <= this.endCol
    );
  }

  /** Smallest region covering both this region and [other]. */
  union(other: Region): Region {
    const top = Math.min(this.row, other.row);
    const left = Math.min(this.col, other.col);
    return new Region(
      top,
      left,
      Math.max(this.endRow, other.endRow) - top + 1,
      Math.max(this.endCol, other.endCol) - left + 1,
    );
  }

  /**
   * Kotlin `Region` is a data class, so `==` compares every component. `equals` reproduces
   * that: two regions are equal when all four fields match.
   */
  equals(other: Region): boolean {
    return (
      this.row === other.row &&
      this.col === other.col &&
      this.rowSpan === other.rowSpan &&
      this.colSpan === other.colSpan
    );
  }

  /** Spreadsheet-style label: `B2` for a single cell, `B2–C3` for a merged tile. */
  label(): string {
    if (this.isMerged) {
      return `${cellLabel(this.row, this.col)}–${cellLabel(this.endRow, this.endCol)}`;
    }
    return cellLabel(this.row, this.col);
  }
}

/**
 * Kotlin's `row`/`col`/`rows`/`cols` are `Int`s, so a fractional value is not expressible there.
 * JS `number` admits one, and a fractional cell would otherwise index the owner array with a
 * non-index (`regionAt` -> `undefined`) or leak into a `Region` span, so the cell-level entry
 * points reject it explicitly. This is the only check the Kotlin source does not need.
 */
function isIntegerCell(value: number): boolean {
  return Number.isInteger(value);
}

const INT_MIN = -2147483648;
const INT_MAX = 2147483647;
const INT_PATTERN = /^[+-]?[0-9]+$/;

/** Kotlin `String.toIntOrNull()`: optional sign, decimal digits, must fit a 32-bit Int. */
function toIntOrNull(text: string): number | null {
  if (!INT_PATTERN.test(text)) return null;
  const value = Number(text);
  if (!Number.isInteger(value) || value < INT_MIN || value > INT_MAX) return null;
  // Kotlin Int has no -0; normalise so equality and serialization match.
  return value === 0 ? 0 : value;
}

/** Kotlin `runCatching { Region(...) }.getOrNull()`. */
function tryRegion(row: number, col: number, rowSpan: number, colSpan: number): Region | null {
  try {
    return new Region(row, col, rowSpan, colSpan);
  } catch {
    return null;
  }
}

/** Reading order: top row first, then left to right. Also makes partitions comparable. */
const READING_ORDER = (a: Region, b: Region): number => (a.row !== b.row ? a.row - b.row : a.col - b.col);

/**
 * An immutable partition of an `rows` x `cols` grid into non-overlapping rectangular regions.
 *
 * Every cell belongs to exactly one region, and the regions' areas sum to the grid area, so a
 * partition is always a complete tiling: merging can never leave a hole or an overlap behind.
 */
export class GridPartition {
  readonly rows: number;
  readonly cols: number;
  readonly regions: readonly Region[];

  /**
   * For each cell, row-major, the index of the region that owns it.
   *
   * Built once at construction so [regionAt] is a lookup rather than a scan: at 32x32 the border
   * lattice makes thousands of lookups per merge, which a linear search per call would not
   * survive.
   */
  private readonly cellOwner: Int32Array;

  constructor(rows: number, cols: number, regions: readonly Region[]) {
    if (!(rows >= 1 && cols >= 1)) {
      throw new RangeError(`grid must be at least 1x1, got ${rows}x${cols}`);
    }
    const expectedCells = rows * cols;
    const coveredCells = regions.reduce((total, region) => total + region.area, 0);
    if (coveredCells !== expectedCells) {
      throw new RangeError(`regions cover ${coveredCells} cells, expected ${expectedCells}`);
    }
    const covered = new Uint8Array(expectedCells);
    const cellOwner = new Int32Array(expectedCells);
    for (let regionIndex = 0; regionIndex < regions.length; regionIndex += 1) {
      const region = regions[regionIndex];
      if (region === undefined) continue; // unreachable: index is inside the array
      if (!(region.endRow < rows && region.endCol < cols)) {
        throw new RangeError(`region ${region.label()} falls outside the ${rows}x${cols} grid`);
      }
      for (let r = region.row; r <= region.endRow; r += 1) {
        for (let c = region.col; c <= region.endCol; c += 1) {
          const index = r * cols + c;
          if (covered[index] !== 0) {
            throw new RangeError(`regions overlap at ${cellLabel(r, c)}`);
          }
          covered[index] = 1;
          cellOwner[index] = regionIndex;
        }
      }
    }
    this.rows = rows;
    this.cols = cols;
    this.regions = regions;
    this.cellOwner = cellOwner;
  }

  /** The region owning cell ([row], [col]). Every in-bounds cell is guaranteed a region. */
  regionAt(row: number, col: number): Region {
    if (
      !(
        isIntegerCell(row) &&
        isIntegerCell(col) &&
        row >= 0 &&
        row < this.rows &&
        col >= 0 &&
        col < this.cols
      )
    ) {
      throw new RangeError(`cell ${row},${col} is outside the ${this.rows}x${this.cols} grid`);
    }
    // Both indices are guaranteed by the bounds check above; `noUncheckedIndexedAccess`
    // cannot see that.
    return this.regions[this.cellOwner[row * this.cols + col]!]!;
  }

  isInsideGrid(cellToTest: Cell): boolean {
    return (
      isIntegerCell(cellToTest.row) &&
      isIntegerCell(cellToTest.col) &&
      cellToTest.row >= 0 &&
      cellToTest.row < this.rows &&
      cellToTest.col >= 0 &&
      cellToTest.col < this.cols
    );
  }

  /** Number of tiles that cover more than one cell. */
  get mergedTileCount(): number {
    return this.regions.filter((region) => region.isMerged).length;
  }

  /**
   * The tile that selecting [a] and [b] would produce, without changing anything.
   *
   * The result is the bounding rectangle of the two cells, then grown until it fully covers
   * every region it touches. Growing is what keeps the tiling valid: a merge can never slice
   * an existing tile in half, so dragging onto the corner of a large tile absorbs all of it.
   *
   * Returns null when either cell is outside the grid.
   */
  resolveSelection(a: Cell, b: Cell): Region | null {
    if (!this.isInsideGrid(a) || !this.isInsideGrid(b)) return null;
    let rect = new Region(
      Math.min(a.row, b.row),
      Math.min(a.col, b.col),
      Math.abs(a.row - b.row) + 1,
      Math.abs(a.col - b.col) + 1,
    );
    // Each pass strictly enlarges the rectangle whenever it finds a tile it only partly
    // covers, so this terminates (the rectangle is bounded by the grid itself).
    for (;;) {
      let grew = false;
      for (const region of this.regions) {
        if (region.intersects(rect) && !rect.contains(region)) {
          rect = rect.union(region);
          grew = true;
        }
      }
      if (!grew) return rect;
    }
  }

  /**
   * Merges the cells selected by [a] and [b] into a single tile.
   *
   * Returns the new partition, or null when the selection would change nothing (for instance
   * both cells already live inside the same tile).
   */
  merge(a: Cell, b: Cell): GridPartition | null {
    const rect = this.resolveSelection(a, b);
    if (rect === null) return null;
    const absorbed = this.regions.filter((region) => rect.contains(region));
    const onlyAbsorbed = absorbed[0];
    if (absorbed.length === 1 && onlyAbsorbed !== undefined && onlyAbsorbed.equals(rect)) return null;
    const survivors = this.regions.filter((region) => !rect.contains(region));
    return this.withRegions([...survivors, rect].toSorted(READING_ORDER));
  }

  /** Kotlin `copy(regions = ...)`: a new instance with the same dimensions. */
  withRegions(regions: readonly Region[]): GridPartition {
    return new GridPartition(this.rows, this.cols, regions);
  }

  /** Kotlin `data class` equality: same dimensions and the same regions, in the same order. */
  equals(other: GridPartition): boolean {
    if (this.rows !== other.rows || this.cols !== other.cols) return false;
    if (this.regions.length !== other.regions.length) return false;
    for (let index = 0; index < this.regions.length; index += 1) {
      const mine = this.regions[index];
      const theirs = other.regions[index];
      if (mine === undefined || theirs === undefined) return false; // unreachable
      if (!mine.equals(theirs)) return false;
    }
    return true;
  }

  /** True when every cell still stands alone. */
  get isIdentity(): boolean {
    return this.regions.every((region) => !region.isMerged);
  }

  /** Compact round-trip encoding for saved instance state. */
  serialize(): string {
    let text = `${this.rows}x${this.cols}`;
    for (const region of this.regions) {
      text += `;${region.row},${region.col},${region.rowSpan},${region.colSpan}`;
    }
    return text;
  }

  /** A partition where every cell stands alone. */
  static identity(rows: number, cols: number): GridPartition {
    const regions: Region[] = [];
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) regions.push(new Region(r, c));
    }
    return new GridPartition(rows, cols, regions);
  }

  /** Rebuilds a partition from [serialize] output; null when the text is not a valid one. */
  static deserialize(text: string): GridPartition | null {
    const parts = text.split(';');
    const dimsToken = parts[0];
    if (dimsToken === undefined) return null; // Kotlin: `parts.firstOrNull()?.split('x') ?: return null`
    const dims = dimsToken.split('x');
    if (dims.length !== 2) return null;
    const rowsToken = dims[0];
    const colsToken = dims[1];
    if (rowsToken === undefined || colsToken === undefined) return null; // unreachable after the length check
    const rows = toIntOrNull(rowsToken);
    if (rows === null) return null;
    const cols = toIntOrNull(colsToken);
    if (cols === null) return null;
    if (rows < 1 || cols < 1) return null;
    const regions: Region[] = [];
    for (const token of parts.slice(1)) {
      const fields = token.split(',');
      if (fields.length !== 4) return null;
      const rowToken = fields[0];
      const colToken = fields[1];
      const rowSpanToken = fields[2];
      const colSpanToken = fields[3];
      if (
        rowToken === undefined ||
        colToken === undefined ||
        rowSpanToken === undefined ||
        colSpanToken === undefined
      ) {
        return null; // unreachable after the length check
      }
      const row = toIntOrNull(rowToken);
      if (row === null) return null;
      const col = toIntOrNull(colToken);
      if (col === null) return null;
      const rowSpan = toIntOrNull(rowSpanToken);
      if (rowSpan === null) return null;
      const colSpan = toIntOrNull(colSpanToken);
      if (colSpan === null) return null;
      const region = tryRegion(row, col, rowSpan, colSpan);
      if (region === null) return null;
      regions.push(region);
    }
    try {
      return new GridPartition(rows, cols, regions.toSorted(READING_ORDER));
    } catch {
      return null;
    }
  }
}
