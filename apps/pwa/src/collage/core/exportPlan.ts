// Port of com.collagemaker.app.grid.ExportPlan (Android app: collage-maker).
//
// Fidelity notes (CONVENTIONS.md):
// - `object ExportPlan` → `export const ExportPlan = { ... }` (rule 7): constants and both
//   functions live on the object so call sites read exactly like Kotlin's
//   (`ExportPlan.requiredPhotoPixels(state, cellPx)`, `ExportPlan.MIN_PHOTO_PX`). The parts are
//   also exported by name.
// - Float arithmetic: every step Kotlin performs in `Float` is frounded here (`region.colSpan *
//   cellPx`, the two multiplies into the target, the `sqrt(...).toFloat()` factor). `Int` is a JS
//   `number`.
// - `roundToInt` is exported because the JVM test imports `kotlin.math.roundToInt` to build its
//   expected values; see its docblock for the rounding-mode discussion.
// - `Long` arithmetic (`px.toLong() * px * BYTES_PER_PIXEL`, budgets) is a JS `number`: exact for
//   every value this module produces (|px| <= 4096, so the sum is only a few hundred MB), and only
//   compared against the budget, so a budget past 2^53 loses precision without changing a decision.
// - Kotlin returns the *same* immutable Map when nothing needs shrinking; a JS Map is mutable, so
//   the port returns a copy instead (rule 6: no in-place mutation, value semantics preserved).
// - `state.photos` and `state.partition` are typed structurally here: the real `CollageState` port
//   does not exist yet. See `CollageStateLike` below, including how a Cell key is represented in a
//   JS Map.

/** `Math.fround` is the port's stand-in for Kotlin's 32-bit `Float`. */
const f = Math.fround;

/** Never decode below this, so tiny tiles still have something to draw. */
export const MIN_PHOTO_PX: number = 192;

/** Never decode above this, even for a fully merged grid at the largest export. */
export const MAX_PHOTO_PX: number = 4096;

/** A little more than the tile so a 1:1 view of the export is not resampled at all. */
export const HEADROOM: number = f(1.15);

/** ARGB_8888. */
export const BYTES_PER_PIXEL: number = 4;

/**
 * Kotlin `roundToInt()`: round to the nearest integer, ties toward positive infinity.
 *
 * The brief flags a possible divergence — Kotlin's docs describe `roundToInt` as rounding ties
 * away from zero, and `Math.round` rounds ties up — so here is the proof that it cannot matter
 * for this module. Every value passed to it is a product/sqrt of strictly positive quantities:
 *
 * - `requiredPhotoPixels`: `region.rowSpan|colSpan >= 1`, `cellPx > 0` (required above),
 *   `photo.scale >= PlacedPhoto.MIN_SCALE > 0` and `HEADROOM > 0`, so the target is > 0.
 * - `fitToBudget`: `Math.sqrt(budgetBytes / total)` is taken only after `budgetBytes > 0` and
 *   `total > budgetBytes`, so the factor is in (0, 1) and `px * factor` is > 0.
 *
 * With a non-negative argument, "ties away from zero" and "ties up" select the same integer, so
 * `Math.round` *is* Kotlin's `roundToInt` on this domain. (The stdlib's NaN and Int-overflow
 * guards are unreachable for the same reason: NaN cannot pass the `> 0` requires and an |x| of
 * 4096 * 8 * 1.15 is nowhere near Int.MAX_VALUE. A negative input would be where the two rounding
 * modes part company — it would be a bug in the caller, not a porting choice.)
 */
export function roundToInt(value: number): number {
  return Math.round(value);
}

/** Kotlin `coerceIn(minimum, maximum)`; NaN flows through unchanged, as it does in Kotlin. */
function coerceIn(value: number, minimum: number, maximum: number): number {
  if (value < minimum) return minimum;
  if (value > maximum) return maximum;
  return value;
}

/**
 * Kotlin `Cell`, as used as the *key* of `CollageState.photos`.
 *
 * How the key is represented (stated here because it is the one JS-specific decision in this
 * module): Kotlin's `Map<Cell, PlacedPhoto>` keys by `Cell`'s value equality — `data class`, so
 * `Cell(0, 0)` and a distinct-but-equal `Cell(0, 0)` are the same key. A JS `Map` keys by
 * identity, so an object key is only usable if one canonical `Cell` object per tile is kept.
 * Two forms are therefore accepted, both lossless:
 *
 * - a Cell-shaped object (`{ row, col }`), i.e. exactly the Kotlin key; and
 * - the string `"row,col"` (`cellKey(cell)` in the port's sibling `canvasGesture.ts`, which
 *   already keys the port's photo map that way because "JS keys compare by identity").
 *
 * `ExportPlan` only *iterates* `state.photos` and needs the cell's row/column, so both forms are
 * equivalent through this module; it never looks a key up by value.
 */
export interface PhotoCellKey {
  readonly row: number;
  readonly col: number;
}

/** A `photos` key: the Kotlin `Cell` shape, or the port's canonical `"row,col"` string. */
export type PhotoMapKey = PhotoCellKey | string;

/**
 * Recovers the cell a `photos` key names.
 *
 * Kotlin reads `origin.row` / `origin.col` off the key directly; with the string form this module
 * decodes `"row,col"` instead. A key that is neither is a programming error, so it throws rather
 * than silently sizing a photo from a bogus tile.
 */
function cellOfKey(key: PhotoMapKey): PhotoCellKey {
  if (typeof key !== 'string') return key;
  const comma = key.indexOf(',');
  const row = comma > 0 ? Number(key.slice(0, comma)) : Number.NaN;
  const col = comma > 0 ? Number(key.slice(comma + 1)) : Number.NaN;
  if (!Number.isInteger(row) || !Number.isInteger(col)) {
    throw new TypeError(`photo key is not a cell: ${key}`);
  }
  return { row, col };
}

/** The only part of `PlacedPhoto` this plan reads. */
export interface PlacedPhotoSizeSource {
  readonly uri: string;
  readonly scale: number;
}

/** The only part of `Region` this plan reads. */
export interface RegionSpanSource {
  readonly rowSpan: number;
  readonly colSpan: number;
}

/** The only part of `GridPartition` this plan reads. */
export interface RegionLookup {
  regionAt(row: number, col: number): RegionSpanSource;
}

/**
 * The minimal structural shape of `CollageState` that [requiredPhotoPixels] reads: the tile
 * tiling (`partition.regionAt`) and the photos keyed by their tile's origin cell.
 *
 * Nothing here is a stub for a future module — it is deliberately narrower than `CollageState`, so
 * the real port (`partition: GridPartition`, `photos: Map<Cell, PlacedPhoto>`) satisfies it
 * structurally with no adapter, exactly as a JVM caller passes a whole `CollageState` to a function
 * that only touches those two members. Its `photos` key may be either a Cell-shaped object or the
 * `"row,col"` string the port already uses elsewhere; see [PhotoCellKey].
 */
export interface CollageStateLike {
  readonly partition: RegionLookup;
  readonly photos: ReadonlyMap<PhotoMapKey, PlacedPhotoSizeSource>;
}

/**
 * Pixels each photo needs, keyed by URI (the largest requirement wins when a photo is used in more
 * than one tile).
 *
 * @param cellPx side of one cell in the exported image.
 */
export function requiredPhotoPixels(
  state: CollageStateLike,
  cellPx: number,
): Map<string, number> {
  if (!(cellPx > 0)) throw new RangeError(`cell size must be positive: ${cellPx}`);
  const cellSide = f(cellPx);
  const needed = new Map<string, number>();
  for (const [key, photo] of state.photos) {
    const origin = cellOfKey(key);
    const region = state.partition.regionAt(origin.row, origin.col);
    // Kotlin `max(region.colSpan * cellPx, region.rowSpan * cellPx)`: Int * Float, in Float.
    const tileLongestEdge = Math.max(f(region.colSpan * cellSide), f(region.rowSpan * cellSide));
    const target = coerceIn(
      roundToInt(f(f(tileLongestEdge * f(photo.scale)) * HEADROOM)),
      MIN_PHOTO_PX,
      MAX_PHOTO_PX,
    );
    needed.set(photo.uri, Math.max(needed.get(photo.uri) ?? 0, target));
  }
  return needed;
}

/**
 * Shrinks every photo's target proportionally so the decoded bitmaps fit in [budgetBytes].
 *
 * Exporting a dense collage at 4096 px would otherwise try to hold hundreds of megabytes of photo
 * pixels at once; this trades a little sharpness for actually finishing.
 */
export function fitToBudget(
  sizes: ReadonlyMap<string, number>,
  budgetBytes: number,
): Map<string, number> {
  if (sizes.size === 0 || budgetBytes <= 0) return new Map(sizes);
  let total = 0;
  for (const px of sizes.values()) {
    total += px * px * BYTES_PER_PIXEL;
  }
  if (total <= budgetBytes) return new Map(sizes);

  // Kotlin `sqrt(budgetBytes.toDouble() / total).toFloat()`: one Double sqrt, then one Float store.
  const factor = f(Math.sqrt(budgetBytes / total));
  const shrunk = new Map<string, number>();
  for (const [uri, px] of sizes) {
    shrunk.set(uri, coerceIn(roundToInt(f(px * factor)), MIN_PHOTO_PX, MAX_PHOTO_PX));
  }
  return shrunk;
}

/**
 * Decides how many pixels each photo must be decoded at for an export.
 *
 * The subtlety that caused blurry exports: a photo is drawn to cover its **tile**, and a tile can
 * span several cells. Sizing the decode off one cell meant a photo in a three-cell-wide tile was
 * decoded at a third of the pixels it was drawn at, so the canvas upscaled it. This plan sizes each
 * photo from its own tile, including the zoom the user applied, then fits the whole set into a
 * memory budget.
 */
export const ExportPlan = {
  MIN_PHOTO_PX,
  MAX_PHOTO_PX,
  HEADROOM,
  BYTES_PER_PIXEL,
  requiredPhotoPixels,
  fitToBudget,
} as const;
