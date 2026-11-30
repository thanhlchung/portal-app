// Port of com.collagemaker.app.grid.TextBox (Android app: collage-maker).
//
// Kotlin `Float` is 32-bit and JS `number` is 64-bit, so every stored Float is pushed through
// Math.fround: the values this module hands out are bit-for-bit the values Android would hold.

import { normalizeRotation } from './placedPhoto.ts';

/** Float round-trip helper: `Math.fround` is the port's stand-in for Kotlin `Float`. */
const f = Math.fround;

/**
 * How the lines of a {@link TextBox} sit between its left and right edges.
 *
 * Kotlin's `enum class TextAlignment { LEFT, CENTER, RIGHT }` becomes a frozen object of string
 * literals: the members keep their original names (so `.name` semantics survive) but the JS side
 * has no ordinals, and a string union keeps the type honest without emitting runtime code.
 */
export const TextAlignment = Object.freeze({
  LEFT: 'LEFT',
  CENTER: 'CENTER',
  RIGHT: 'RIGHT',
} as const);

export type TextAlignment = (typeof TextAlignment)[keyof typeof TextAlignment];

/** Roboto: the family that reliably ships with both a bold and an italic face. */
export const FONT_SANS: string = 'sans-serif';
export const FONT_SANS_LIGHT: string = 'sans-serif-light';
export const FONT_SANS_MEDIUM: string = 'sans-serif-medium';
export const FONT_SANS_CONDENSED: string = 'sans-serif-condensed';
export const FONT_SANS_SMALL_CAPS: string = 'sans-serif-smallcaps';
export const FONT_SERIF: string = 'serif';
export const FONT_SERIF_MONO: string = 'serif-monospace';
export const FONT_MONO: string = 'monospace';
export const FONT_CASUAL: string = 'casual';
export const FONT_CURSIVE: string = 'cursive';

/**
 * The families the text picker offers, in order.
 *
 * All are families the platform ships, so no font is downloaded. Light, medium, condensed and
 * small-caps carry no italic face on most builds, in which case italic asks fall back to upright
 * glyphs.
 *
 * These are Android platform family names, ported verbatim: they are not CSS `font-family` names.
 */
export const FONT_FAMILIES: readonly string[] = Object.freeze([
  FONT_SANS,
  FONT_SANS_LIGHT,
  FONT_SANS_MEDIUM,
  FONT_SANS_CONDENSED,
  FONT_SANS_SMALL_CAPS,
  FONT_SERIF,
  FONT_SERIF_MONO,
  FONT_MONO,
  FONT_CASUAL,
  FONT_CURSIVE,
]);

/**
 * Named arguments of the Kotlin `TextBox(...)` constructor, expressed as one object because TS has
 * no named arguments and the Kotlin signature mixes defaulted and required parameters.
 */
export interface TextBoxInit {
  readonly id: number;
  readonly text: string;
  readonly centerX: number;
  readonly centerY: number;
  readonly width: number;
  readonly height: number;
  /** Clockwise rotation about the box centre, normalised to (-180, 180]. */
  readonly rotationDeg?: number;
  readonly alignment?: TextAlignment;
  readonly bold?: boolean;
  readonly italic?: boolean;
  /** ARGB of the glyphs, held as a signed 32-bit integer (Android `Int`). */
  readonly textColor: number;
  /** ARGB of the box fill; its alpha is the box's transparency. Signed 32-bit. */
  readonly backgroundColor: number;
  /** ARGB of the box outline; its alpha is the outline's transparency. Signed 32-bit. */
  readonly borderColor: number;
  /** Android typeface family name, one of {@link FONT_FAMILIES}. */
  readonly fontFamily?: string;
}

/** Arguments of {@link TextBox.withFraming} (a Kotlin named-argument call). */
export interface TextBoxFraming {
  readonly centerX: number;
  readonly centerY: number;
  readonly width: number;
  readonly height: number;
  readonly rotationDeg: number;
}

/**
 * A block of text drawn over the grid.
 *
 * Position and size are fractions of the grid area — `centerX = 0.5` is the middle of the grid,
 * `width = 1` spans the whole grid — so a box keeps its place and proportion when the grid is
 * resized or exported at another resolution. The font size is deliberately **not** stored: it is
 * recomputed from the box size on every draw, which is what makes the text fill its box.
 */
export class TextBox implements TextBoxInit {
  /** Smallest sensible box, as a fraction of the grid. */
  static readonly MIN_SIZE: number = f(0.04);

  /** A box may be up to twice the grid's size before being clipped. */
  static readonly MAX_SIZE: number = f(2);

  /** Centres may sit slightly off the grid, so a box can hang over an edge. */
  static readonly MIN_CENTER: number = f(-0.25);
  static readonly MAX_CENTER: number = f(1.25);

  // The Kotlin companion object is reachable as `TextBox.FONT_*`; mirror that.
  static readonly FONT_SANS: string = FONT_SANS;
  static readonly FONT_SANS_LIGHT: string = FONT_SANS_LIGHT;
  static readonly FONT_SANS_MEDIUM: string = FONT_SANS_MEDIUM;
  static readonly FONT_SANS_CONDENSED: string = FONT_SANS_CONDENSED;
  static readonly FONT_SANS_SMALL_CAPS: string = FONT_SANS_SMALL_CAPS;
  static readonly FONT_SERIF: string = FONT_SERIF;
  static readonly FONT_SERIF_MONO: string = FONT_SERIF_MONO;
  static readonly FONT_MONO: string = FONT_MONO;
  static readonly FONT_CASUAL: string = FONT_CASUAL;
  static readonly FONT_CURSIVE: string = FONT_CURSIVE;
  static readonly FONT_FAMILIES: readonly string[] = FONT_FAMILIES;

  /** Kotlin `Long`; JS has no 64-bit integer type, so this is a double-backed safe integer. */
  readonly id: number;
  readonly text: string;
  readonly centerX: number;
  readonly centerY: number;
  readonly width: number;
  readonly height: number;
  readonly rotationDeg: number;
  readonly alignment: TextAlignment;
  readonly bold: boolean;
  readonly italic: boolean;
  /** Signed int32, identical to Android's `Int` (so `0xFFFFFFFF` is -1). */
  readonly textColor: number;
  readonly backgroundColor: number;
  readonly borderColor: number;
  readonly fontFamily: string;

  constructor(init: TextBoxInit) {
    // The Kotlin `Float` parameters are already float values on entry; fround reproduces that.
    this.id = init.id;
    this.text = init.text;
    this.centerX = f(init.centerX);
    this.centerY = f(init.centerY);
    this.width = f(init.width);
    this.height = f(init.height);
    this.rotationDeg = f(init.rotationDeg ?? 0);
    this.alignment = init.alignment ?? TextAlignment.CENTER;
    this.bold = init.bold ?? false;
    this.italic = init.italic ?? false;
    // `| 0` pins ARGB to a signed 32-bit integer, which is what Android's `Int` holds.
    this.textColor = init.textColor | 0;
    this.backgroundColor = init.backgroundColor | 0;
    this.borderColor = init.borderColor | 0;
    this.fontFamily = init.fontFamily ?? FONT_SANS;

    // Kotlin `init { require(...) }` — same checks, same order, as RangeError.
    if (!(this.centerX >= TextBox.MIN_CENTER && this.centerX <= TextBox.MAX_CENTER)) {
      throw new RangeError(`text box centerX out of range: ${this.centerX}`);
    }
    if (!(this.centerY >= TextBox.MIN_CENTER && this.centerY <= TextBox.MAX_CENTER)) {
      throw new RangeError(`text box centerY out of range: ${this.centerY}`);
    }
    if (!(this.width >= TextBox.MIN_SIZE && this.width <= TextBox.MAX_SIZE)) {
      throw new RangeError(`text box width out of range: ${this.width}`);
    }
    if (!(this.height >= TextBox.MIN_SIZE && this.height <= TextBox.MAX_SIZE)) {
      throw new RangeError(`text box height out of range: ${this.height}`);
    }
    if (!(this.rotationDeg >= -180 && this.rotationDeg <= 180)) {
      throw new RangeError(`rotation must be normalised: ${this.rotationDeg}`);
    }
  }

  /** A copy with the box moved, resized and rotated, every value clamped to its legal range. */
  withFraming(framing: TextBoxFraming): TextBox {
    return new TextBox({
      id: this.id,
      text: this.text,
      centerX: coerceIn(f(framing.centerX), TextBox.MIN_CENTER, TextBox.MAX_CENTER),
      centerY: coerceIn(f(framing.centerY), TextBox.MIN_CENTER, TextBox.MAX_CENTER),
      width: coerceIn(f(framing.width), TextBox.MIN_SIZE, TextBox.MAX_SIZE),
      height: coerceIn(f(framing.height), TextBox.MIN_SIZE, TextBox.MAX_SIZE),
      rotationDeg: normalizeRotation(f(framing.rotationDeg)),
      alignment: this.alignment,
      bold: this.bold,
      italic: this.italic,
      textColor: this.textColor,
      backgroundColor: this.backgroundColor,
      borderColor: this.borderColor,
      fontFamily: this.fontFamily,
    });
  }
}

/** Kotlin `Float.coerceIn(min, max)`: NaN passes through, as it does on the JVM. */
function coerceIn(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}
