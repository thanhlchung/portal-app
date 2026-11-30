// Port of com.collagemaker.app.grid.CanvasZoom (Android app: collage-maker).
//
// The canvas viewport: how far the grid is magnified and how far it is panned. Pure arithmetic,
// so zooming, panning, clamping and pinching can be tested without a device. Grid coordinates are
// what the view's geometry speaks; screen coordinates are touch positions.
//
// Fidelity notes (see CONVENTIONS.md):
// - Kotlin `data class` -> a class with readonly fields, because the `init` block enforces the
//   scale range and must throw on construction (`RangeError`, not `IllegalArgumentException`).
// - `copy(...)` becomes `withOffsets(...)`: a new instance, never a mutation.
// - Kotlin `coerceIn` is *not* `Math.min`/`Math.max`: it throws on an empty range and passes NaN
//   through untouched. `coerceIn` below reproduces it exactly.
// - All Float arithmetic goes through Math.fround, so offsets match Android bit-for-bit where
//   they are stored and compared.
// - The `companion object` (MIN_SCALE / MAX_SCALE / identity) becomes static members, so call
//   sites read identically (`CanvasZoom.MAX_SCALE`, `CanvasZoom.identity()`).

/** Float round-trip helper: `Math.fround` is the port's stand-in for Kotlin `Float`. */
const f = Math.fround;

/** Lowest magnification: no zooming out below "grid fits the view". */
export const MIN_SCALE = 1;

/** Highest magnification. */
export const MAX_SCALE = 8;

/** Kotlin `Float.coerceIn(minimumValue, maximumValue)`. */
function coerceIn(value: number, minimumValue: number, maximumValue: number): number {
  if (minimumValue > maximumValue) {
    throw new RangeError(
      `Cannot coerce value to an empty range: maximum ${maximumValue} is less than minimum ${minimumValue}.`,
    );
  }
  if (value < minimumValue) return minimumValue;
  if (value > maximumValue) return maximumValue;
  return value;
}

export class CanvasZoom {
  static readonly MIN_SCALE: number = MIN_SCALE;
  static readonly MAX_SCALE: number = MAX_SCALE;

  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;

  constructor(scale = 1, offsetX = 0, offsetY = 0) {
    // `scale in MIN_SCALE..MAX_SCALE` is false for NaN too, so NaN throws here like it does in
    // Kotlin's init block.
    if (!(scale >= MIN_SCALE && scale <= MAX_SCALE)) {
      throw new RangeError(`zoom scale out of range: ${scale}`);
    }
    this.scale = f(scale);
    this.offsetX = f(offsetX);
    this.offsetY = f(offsetY);
  }

  /** Unzoomed, unpanned. */
  static identity(): CanvasZoom {
    return new CanvasZoom();
  }

  /** Grid-space x for a screen position. */
  gridXOf(screenX: number): number {
    return f(f(f(screenX) - this.offsetX) / this.scale);
  }

  /** Grid-space y for a screen position. */
  gridYOf(screenY: number): number {
    return f(f(f(screenY) - this.offsetY) / this.scale);
  }

  /** `copy(...)` for the two offsets: a new instance, never a mutation. */
  withOffsets(offsetX: number, offsetY: number): CanvasZoom {
    return new CanvasZoom(this.scale, offsetX, offsetY);
  }

  /** Drags the viewport by (dx, dy) screen pixels. */
  panBy(dx: number, dy: number, viewWidth: number, viewHeight: number): CanvasZoom {
    return new CanvasZoom(this.scale, f(this.offsetX + f(dx)), f(this.offsetY + f(dy))).clamped(
      viewWidth,
      viewHeight,
    );
  }

  /**
   * Zooms to `newScale` around a screen point, so the grid under that point stays put.
   *
   * Used by pinch gestures and by the zoom controls.
   */
  zoomAround(newScale: number, focusX: number, focusY: number, viewWidth: number, viewHeight: number): CanvasZoom {
    const target = coerceIn(f(newScale), MIN_SCALE, MAX_SCALE);
    const gridX = this.gridXOf(focusX);
    const gridY = this.gridYOf(focusY);
    const fx = f(focusX);
    const fy = f(focusY);
    return new CanvasZoom(target, f(fx - f(gridX * target)), f(fy - f(gridY * target))).clamped(
      viewWidth,
      viewHeight,
    );
  }

  /**
   * Pins a known grid point to a (possibly moving) screen point while scaling.
   *
   * A pinch both scales and moves its focus, so `scaleAnchored` is what keeps the content under
   * the fingers from sliding away as it grows.
   */
  scaleAnchored(
    newScale: number,
    gridX: number,
    gridY: number,
    screenX: number,
    screenY: number,
    viewWidth: number,
    viewHeight: number,
  ): CanvasZoom {
    const target = coerceIn(f(newScale), MIN_SCALE, MAX_SCALE);
    const gx = f(gridX);
    const gy = f(gridY);
    const sx = f(screenX);
    const sy = f(screenY);
    return new CanvasZoom(target, f(sx - f(gx * target)), f(sy - f(gy * target))).clamped(viewWidth, viewHeight);
  }

  /**
   * Keeps the grid covering the view: at any scale the content is never panned away from the
   * edges, so the canvas can never be lost off-screen.
   */
  clamped(viewWidth: number, viewHeight: number): CanvasZoom {
    const vw = f(viewWidth);
    const vh = f(viewHeight);
    const minX = f(Math.min(0, f(vw - f(vw * this.scale))));
    const minY = f(Math.min(0, f(vh - f(vh * this.scale))));
    return this.withOffsets(coerceIn(this.offsetX, minX, 0), coerceIn(this.offsetY, minY, 0));
  }
}
