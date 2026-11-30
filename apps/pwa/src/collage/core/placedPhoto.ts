// Port of com.collagemaker.app.grid.PlacedPhoto (Android app: collage-maker).
//
// Fidelity notes (CONVENTIONS.md):
// - Kotlin `Float` is 32-bit and JS `number` is 64-bit, so every framing value is pushed through
//   Math.fround on the way *in* (where Kotlin's constructor stores a Float field) and wherever a
//   Float round-trip is observable (normalizeRotation, withFraming). The values this module hands
//   out are bit-for-bit the values Android would hold.
// - The `init { require(...) }` block becomes the same four checks, in the same order, throwing
//   RangeError (Kotlin IAE) with the same messages. `require(scale in MIN_SCALE..MAX_SCALE)` is
//   written `!(scale >= MIN && scale <= MAX)` so that NaN is rejected, exactly as Kotlin's
//   inclusive range check rejects it.
// - `data class` with invariants → class with readonly fields (CONVENTIONS rule 5).
// - The companion object's constants and `normalizeRotation` become module-level exports
//   (CONVENTIONS rule 7), which is how the sibling ports already consume them
//   (`import { normalizeRotation } from './placedPhoto.ts'`). Kotlin call sites
//   `PlacedPhoto.MIN_SCALE` / `PlacedPhoto.normalizeRotation(...)` become `MIN_SCALE` /
//   `normalizeRotation(...)` imports.
// - `copy(...)` becomes `withFraming`, which returns a new instance and never mutates (rule 6).

/** `Math.fround` is the port's stand-in for Kotlin's 32-bit `Float`. */
const f = Math.fround;

/**
 * 1 is "whole photo visible". Zooming out below that is allowed: the photo no longer fills the
 * tile and the cell background shows through.
 *
 * Kotlin `PlacedPhoto.MIN_SCALE: Float = 0.2f`.
 */
export const MIN_SCALE: number = f(0.2);

/** Kotlin `PlacedPhoto.MAX_SCALE: Float = 8f`. */
export const MAX_SCALE: number = f(8);

/**
 * Offsets are fractions of the tile size. Half a tile keeps the photo's centre inside its tile,
 * which guarantees it is never dragged completely out of view.
 *
 * Kotlin `PlacedPhoto.MAX_OFFSET: Float = 0.5f`.
 */
export const MAX_OFFSET: number = f(0.5);

/**
 * Folds [degrees] into (-180, 180] so stored rotations never drift.
 *
 * Kotlin `PlacedPhoto.Companion.normalizeRotation`: `degrees % 360f` is Float remainder (JS `%`
 * on the frounded value has the same truncated-remainder semantics), and both corrections are
 * stored back into a Float, so each step is frounded.
 */
export function normalizeRotation(degrees: number): number {
  let value = f(f(degrees) % 360);
  if (value > 180) value = f(value - 360);
  if (value <= -180) value = f(value + 360);
  return value;
}

/** Kotlin `coerceIn(minimum, maximum)`: NaN flows through unchanged, as it does in Kotlin. */
function coerceIn(value: number, minimum: number, maximum: number): number {
  if (value < minimum) return minimum;
  if (value > maximum) return maximum;
  return value;
}

/**
 * A photo placed in a tile, plus the framing the user chose for it.
 *
 * [scale] is relative to "fit": 1 shows the whole photo inside the tile, larger zooms in, and
 * smaller zooms out — in which case the cell background shows around the photo. [rotationDeg] is
 * free rotation about the photo's centre, normalised to (-180, 180]. [offsetX]/[offsetY] shift the
 * photo by a fraction of the tile's width/height, so a framing survives the tile being resized.
 */
export class PlacedPhoto {
  readonly uri: string;
  readonly scale: number;
  readonly rotationDeg: number;
  readonly offsetX: number;
  readonly offsetY: number;

  /** Kotlin `PlacedPhoto(uri, scale = 1f, rotationDeg = 0f, offsetX = 0f, offsetY = 0f)`. */
  constructor(uri: string, scale = 1, rotationDeg = 0, offsetX = 0, offsetY = 0) {
    this.uri = uri;
    // Kotlin stores each of these into a Float field, so the constructor's view of them is the
    // 32-bit rounding of whatever the caller passed.
    this.scale = f(scale);
    this.rotationDeg = f(rotationDeg);
    this.offsetX = f(offsetX);
    this.offsetY = f(offsetY);

    if (!(this.scale >= MIN_SCALE && this.scale <= MAX_SCALE)) {
      throw new RangeError(`photo scale out of range: ${this.scale}`);
    }
    if (!(this.rotationDeg >= -180 && this.rotationDeg <= 180)) {
      throw new RangeError(`rotation must be normalised: ${this.rotationDeg}`);
    }
    if (!(this.offsetX >= -MAX_OFFSET && this.offsetX <= MAX_OFFSET)) {
      throw new RangeError(`photo offsetX out of range: ${this.offsetX}`);
    }
    if (!(this.offsetY >= -MAX_OFFSET && this.offsetY <= MAX_OFFSET)) {
      throw new RangeError(`photo offsetY out of range: ${this.offsetY}`);
    }
  }

  /** A copy with every framing value clamped/normalised into its legal range. */
  withFraming(scale: number, rotationDeg: number, offsetX: number, offsetY: number): PlacedPhoto {
    return new PlacedPhoto(
      this.uri,
      coerceIn(f(scale), MIN_SCALE, MAX_SCALE),
      normalizeRotation(rotationDeg),
      coerceIn(f(offsetX), -MAX_OFFSET, MAX_OFFSET),
      coerceIn(f(offsetY), -MAX_OFFSET, MAX_OFFSET),
    );
  }
}
