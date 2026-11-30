// Port of com.collagemaker.app.grid.PhotoFit (Android app: collage-maker).
//
// Fidelity notes (CONVENTIONS.md):
// - `object PhotoFit` (a singleton of stateless functions) → `export const PhotoFit = { ... }`
//   (rule 7), so call sites read identically (`PhotoFit.fitScale(...)`); the function is also
//   exported by name for direct import.
// - Both `require(...)` messages are thrown as RangeError at exactly the Kotlin points, in the
//   same order, and `!(x > 0)` keeps NaN rejected the way Kotlin's `> 0f` does.
// - Kotlin divides in Float, so each quotient is frounded before `min` picks one; the result is a
//   Float, so it is already 32-bit exact when returned.

/** `Math.fround` is the port's stand-in for Kotlin's 32-bit `Float`. */
const f = Math.fround;

/**
 * Scale at which a [bitmapWidth] x [bitmapHeight] photo exactly fits inside a
 * [tileWidth] x [tileHeight] tile, preserving its aspect ratio.
 *
 * The user's `PlacedPhoto.scale` multiplies this, so 1 is "whole photo visible" and the cell
 * background is only revealed when they zoom out, rotate or reposition.
 */
export function fitScale(
  tileWidth: number,
  tileHeight: number,
  bitmapWidth: number,
  bitmapHeight: number,
): number {
  if (!(tileWidth > 0 && tileHeight > 0)) {
    throw new RangeError(`tile must have positive size: ${tileWidth}x${tileHeight}`);
  }
  if (!(bitmapWidth > 0 && bitmapHeight > 0)) {
    throw new RangeError(`photo must have positive size: ${bitmapWidth}x${bitmapHeight}`);
  }
  return Math.min(f(tileWidth / bitmapWidth), f(tileHeight / bitmapHeight));
}

/**
 * Sizing maths for a photo inside a tile.
 *
 * Placement is "fit": the whole photo is shown, and any area the photo does not cover — because it
 * was zoomed out, rotated or nudged aside — simply shows the cell background.
 */
export const PhotoFit = {
  fitScale,
} as const;
