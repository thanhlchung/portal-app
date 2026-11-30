// Port of com.collagemaker.app.grid.TextBoxGeometry (Android app: collage-maker).
//
// Kotlin computes this arithmetic in 32-bit `Float`, so every intermediate result here goes
// through Math.fround: the boundary comparisons must land on the same side of an edge as they do
// on Android.

import { TextBox } from './textBox.ts';

/** Float round-trip helper: `Math.fround` is the port's stand-in for Kotlin `Float`. */
const f = Math.fround;

/** An axis-aligned rectangle in grid space. */
export class BoxRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;

  constructor(left: number, top: number, right: number, bottom: number) {
    this.left = f(left);
    this.top = f(top);
    this.right = f(right);
    this.bottom = f(bottom);
  }

  get width(): number {
    return f(this.right - this.left);
  }

  get height(): number {
    return f(this.bottom - this.top);
  }

  get centerX(): number {
    return f(f(this.left + this.right) / 2);
  }

  get centerY(): number {
    return f(f(this.top + this.bottom) / 2);
  }
}

/** The box's un-rotated rectangle, in grid space. */
function rect(
  box: TextBox,
  gridLeft: number,
  gridTop: number,
  gridWidth: number,
  gridHeight: number,
): BoxRect {
  // The Kotlin parameters are `Float`, so they are already float values at entry.
  const gl = f(gridLeft);
  const gt = f(gridTop);
  const gw = f(gridWidth);
  const gh = f(gridHeight);

  const boxWidth = f(box.width * gw);
  const boxHeight = f(box.height * gh);
  const centerX = f(gl + f(box.centerX * gw));
  const centerY = f(gt + f(box.centerY * gh));
  return new BoxRect(
    f(centerX - f(boxWidth / 2)),
    f(centerY - f(boxHeight / 2)),
    f(centerX + f(boxWidth / 2)),
    f(centerY + f(boxHeight / 2)),
  );
}

/** True when the grid-space point (`x`, `y`) falls inside `box`, rotation included. */
function contains(
  box: TextBox,
  gridLeft: number,
  gridTop: number,
  gridWidth: number,
  gridHeight: number,
  x: number,
  y: number,
): boolean {
  const r = rect(box, gridLeft, gridTop, gridWidth, gridHeight);
  const px = f(x);
  const py = f(y);
  const dx = f(px - r.centerX);
  const dy = f(py - r.centerY);
  // Mirrors java.lang.Math.toRadians(deg) == deg / 180.0 * PI, and the `Float` atan-free path below.
  const radians = (f(box.rotationDeg) / 180) * Math.PI;
  const cos = f(Math.cos(radians));
  const sin = f(Math.sin(radians));
  // Undo the canvas rotation: local = R(-angle) * (point - centre).
  const localX = f(f(dx * cos) + f(dy * sin));
  const localY = f(f(-dx * sin) + f(dy * cos));
  return (
    Math.abs(localX) <= f(r.width / 2) && Math.abs(localY) <= f(r.height / 2)
  );
}

/**
 * The topmost box containing the point, or null.
 *
 * Text is drawn in list order, so the last box in the list is the one on top and wins the hit.
 */
function hitTest(
  texts: readonly TextBox[],
  gridLeft: number,
  gridTop: number,
  gridWidth: number,
  gridHeight: number,
  x: number,
  y: number,
): TextBox | null {
  // Kotlin `lastOrNull { ... }`: scan from the end so the topmost match wins immediately.
  for (let i = texts.length - 1; i >= 0; i--) {
    const text = texts[i]!;
    if (contains(text, gridLeft, gridTop, gridWidth, gridHeight, x, y)) {
      return text;
    }
  }
  return null;
}

export const TextBoxGeometry = { rect, contains, hitTest } as const;
