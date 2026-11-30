// Port of com.collagemaker.app.grid.ExportSize (Android app: collage-maker).
//
// Fidelity notes (CONVENTIONS.md):
// - Kotlin `Int` is modelled as a JS `number`. That is only observable for inputs Kotlin could
//   not represent (non-integers); every value this module *produces* comes from a truncating
//   integer operation, exactly like the Kotlin.
// - `(width.toLong() * rows / cols).toInt()` is Long *integer* division (truncation toward zero),
//   ported as `Math.trunc((width * rows) / cols)` — never float division. The product stays far
//   below 2^53 (width <= 4096, rows/cols are Int), so the double multiply is exact where Kotlin
//   would allocate a Long.
// - The long-side shrink step divides in `Double` (`MAX_WIDTH.toDouble() / height`) and then
//   truncates toward zero: `Math.trunc(width * scale)`, which is Kotlin's `(width * scale).toInt()`.
// - `data class` equality is structural, so `equals` is spelled out; `toString` is exactly
//   "W × H" (U+00D7), which the Kotlin tests embed in their assertion messages.
// - The `init { require(...) }` becomes the same check throwing RangeError.

/** Kotlin `coerceIn(minimum, maximum)`; NaN flows through unchanged, as it does in Kotlin. */
function coerceIn(value: number, minimum: number, maximum: number): number {
  if (value < minimum) return minimum;
  if (value > maximum) return maximum;
  return value;
}

/**
 * Pixel dimensions of an exported collage.
 *
 * The user chooses a width; the height follows from the grid's shape so the exported cells stay
 * square, exactly as they appear on screen. Extremes are clamped so an export can neither be
 * unusably small nor exhaust memory.
 */
export class ExportSize {
  /** Kotlin `ExportSize.MIN_WIDTH`. */
  static readonly MIN_WIDTH: number = 320;

  /** Longest side in pixels. A 4096 x 4096 ARGB bitmap is 64 MB, which is the safe ceiling. */
  static readonly MAX_WIDTH: number = 4096;

  readonly widthPx: number;
  readonly heightPx: number;

  constructor(widthPx: number, heightPx: number) {
    this.widthPx = widthPx;
    this.heightPx = heightPx;
    if (!(widthPx > 0 && heightPx > 0)) {
      throw new RangeError(`export size must be positive: ${widthPx}x${heightPx}`);
    }
  }

  toString(): string {
    return `${this.widthPx} × ${this.heightPx}`;
  }

  /** Kotlin `data class` equality (`assertEquals(ExportSize(...), ...)` in the JVM test). */
  equals(other: unknown): boolean {
    return (
      other instanceof ExportSize &&
      this.widthPx === other.widthPx &&
      this.heightPx === other.heightPx
    );
  }

  /**
   * Builds the export size for a user-chosen [requestedWidthPx] on a [rows] x [cols] grid.
   *
   * The width is clamped to [MIN_WIDTH]..[MAX_WIDTH]; if the resulting height would exceed
   * [MAX_WIDTH] (tall grids) both sides shrink until the long side fits, which keeps the grid's
   * aspect ratio intact.
   */
  static of(requestedWidthPx: number, rows: number, cols: number): ExportSize {
    if (!(rows >= 1 && cols >= 1)) {
      throw new RangeError(`grid must be at least 1x1, got ${rows}x${cols}`);
    }

    let width = coerceIn(requestedWidthPx, ExportSize.MIN_WIDTH, ExportSize.MAX_WIDTH);
    // `(width.toLong() * rows / cols).toInt().coerceAtLeast(1)`: integer division, then the floor
    // of 1 px so a 1 x N grid never collapses to nothing.
    let height = Math.max(1, Math.trunc((width * rows) / cols));
    if (height > ExportSize.MAX_WIDTH) {
      const scale = ExportSize.MAX_WIDTH / height;
      height = ExportSize.MAX_WIDTH;
      width = Math.max(1, Math.trunc(width * scale));
    }
    return new ExportSize(width, height);
  }
}
