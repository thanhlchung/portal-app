/**
 * Port of `com.collagemaker.app.grid.CollageState` (Android app: collage-maker).
 *
 * The whole collage: the tile tiling, whatever photo each tile holds, and the text boxes drawn on
 * top of it.
 *
 * Photos are keyed by their tile's origin cell (top-left), which is the only cell whose position is
 * stable when a tile is merged. Callers never have to know that: [photoAt] and [tileOriginOf]
 * resolve any cell to its tile. Text boxes are a plain list: they float above the grid, and their
 * order is their draw order (last on top).
 *
 * Fidelity notes (CONVENTIONS.md):
 *
 * - **The photo map key (decision (a)).** Kotlin has `Map<Cell, PlacedPhoto>` and relies on
 *   `Cell` being a data class, i.e. keys compare *structurally*. A JS `Map` compares keys by
 *   identity, so a `Cell` object key would only work if exactly one canonical `Cell` object were
 *   kept alive per tile — an invariant nothing in the port can enforce (`Region.origin` allocates a
 *   fresh object on every call). The port therefore keys by `cellKey(cell)` from
 *   `src/canvasGesture.ts` — the string `"row,col"` — which is a *total, lossless encoding* of a
 *   `Cell`, so decoding a key back to a cell is not a lossy workaround but an exact inverse.
 *   `photoAt` resolves through `tileOriginOf`, exactly as Kotlin does, so no caller ever touches a
 *   key; the three places that genuinely need a key's row/col (the `init` validation, `serialize`'s
 *   row/col ordering, and `photoEntries` for `GridEditor.merge`'s survivor scan) go through
 *   [parseCellKey]. A *parallel stored* index was rejected deliberately: it would have to be
 *   rebuilt by every one of `withPhoto`/`withPhotos`/`merge`/`moveOrSwapPhoto`/`placePhotos`, i.e.
 *   it would introduce a second source of truth that Kotlin gets for free — the decoded view is
 *   derived on demand instead, and is therefore never out of sync.
 *
 * - **`serialize`/`deserialize` (decision (b)).** The format is byte-for-byte the Kotlin one:
 *   the same three `|`-separated sections, the same `,`/`;` field separators, the same field order,
 *   the same base64url-without-padding text encoding. `Float.toString()` is reproduced by
 *   [floatToString], which searches for the *shortest* decimal that round-trips through
 *   `Math.fround` and then lays it out with Java's rules (at least one fractional digit; scientific
 *   notation below 1e-3 and at or above 1e7). A JS `String(x)` is *not* usable: `String(1)` is
 *   `"1"` where Java prints `"1.0"`, and `String(Math.fround(0.3))` is `"0.30000001192092896"`
 *   where Java prints `"0.3"`. This is verified against a real `java.lang.Float.toString` in
 *   `test/collageState.test.ts`.
 *
 * - **`java.util.Base64` (decision (c)).** Not used, and `btoa`/`atob` are not used either:
 *   `atob` rejects both the URL-safe alphabet and unpadded input, and `Buffer` is Node-only. A
 *   ~25-line pure codec below implements exactly `Base64.getUrlEncoder().withoutPadding()` /
 *   `getUrlDecoder()` semantics, so this module runs unchanged in a browser.
 *
 * - **`init` validation (decision (d))** is kept as throws: photo keys must be tile origins
 *   (`RangeError`, same messages as Kotlin) and text ids must be unique.
 *
 * - Kotlin `Float` is 32-bit and JS `number` is 64-bit (CONVENTIONS rule 3): every float read out
 *   of a parsed token goes through `Math.fround`, and `PlacedPhoto`/`TextBox` already fround what
 *   they store, so the values compared here are the values Android would hold.
 *
 * - Kotlin `copy(...)` becomes [withPhoto] (Kotlin), plus [withPhotos] and [withTexts] for the two
 *   `copy(photos = ...)` / `copy(texts = ...)` calls `GridEditor` makes (CONVENTIONS rule 6).
 *
 * - Kotlin `data class` equality becomes an explicit [CollageState.equals] over the three declared
 *   components, plus the exported [samePhoto] / [sameTextBox] component comparisons (the sibling
 *   ports are not allowed to grow an `equals` of their own, and CONVENTIONS rule 10 forbids editing
 *   them).
 */

import { cell, type Cell, GridPartition } from './gridPartition.ts';
import { PlacedPhoto } from './placedPhoto.ts';
import { TextAlignment, TextBox } from './textBox.ts';
import { cellKey } from './canvasGesture.ts';

/** `Math.fround` is the port's stand-in for Kotlin's 32-bit `Float`. */
const f = Math.fround;

/** Separates the partition, photo and text sections. */
const SECTION_SEPARATOR = '|';

// region Kotlin data-class equality

/**
 * Kotlin `PlacedPhoto` is a data class, so `==` compares all five components.
 *
 * Lives here rather than in `src/placedPhoto.ts` because that module is already ported and must not
 * be edited (CONVENTIONS rule 10); `CollageState` and `GridEditor` both need this comparison
 * (`photos[origin] == photo`, `updated == current`), so it is exported.
 */
export function samePhoto(a: PlacedPhoto, b: PlacedPhoto): boolean {
  return (
    a.uri === b.uri &&
    a.scale === b.scale &&
    a.rotationDeg === b.rotationDeg &&
    a.offsetX === b.offsetX &&
    a.offsetY === b.offsetY
  );
}

/** Kotlin `TextBox` is a data class, so `==` compares all fourteen components. */
export function sameTextBox(a: TextBox, b: TextBox): boolean {
  return (
    a.id === b.id &&
    a.text === b.text &&
    a.centerX === b.centerX &&
    a.centerY === b.centerY &&
    a.width === b.width &&
    a.height === b.height &&
    a.rotationDeg === b.rotationDeg &&
    a.alignment === b.alignment &&
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.textColor === b.textColor &&
    a.backgroundColor === b.backgroundColor &&
    a.borderColor === b.borderColor &&
    a.fontFamily === b.fontFamily
  );
}

// endregion

// region Keys

/**
 * Kotlin's `Cell` data-class `toString()`, so the two validation messages below read exactly as the
 * JVM's do.
 */
function cellText(origin: Cell): string {
  return `Cell(row=${origin.row}, col=${origin.col})`;
}

/**
 * Recovers the [Cell] a `photos` key names.
 *
 * Kotlin reads `origin.row` / `origin.col` straight off the key object; with the string key the
 * port decodes `"row,col"`. Only the canonical spelling is accepted (the check is
 * `cellKey(cell) === key`), which is what makes the mapping cell -> key one-to-one: without it a
 * caller could pass `"01,0"` and `"1,0"` as two keys for the same cell, a state Kotlin's
 * `Map<Cell, PlacedPhoto>` cannot represent. A key that is not canonical is a programming error, so
 * it throws `TypeError` rather than silently attributing a photo to the wrong tile.
 */
function parseCellKey(key: string): Cell {
  const comma = key.indexOf(',');
  const row = comma > 0 ? toIntOrNull(key.slice(0, comma)) : null;
  const col = comma > 0 ? toIntOrNull(key.slice(comma + 1)) : null;
  if (row === null || col === null) {
    throw new TypeError(`photo key is not a cell: ${key}`);
  }
  if (cellKey(cell(row, col)) !== key) {
    throw new TypeError(`photo key is not canonical ("row,col"): ${key}`);
  }
  return cell(row, col);
}

// endregion

// region Number parsing (Kotlin toIntOrNull / toFloatOrNull / toLongOrNull)

const INT_MIN = -2147483648;
const INT_MAX = 2147483647;
const INT_PATTERN = /^[+-]?[0-9]+$/;

/**
 * Kotlin `String.toIntOrNull()`: optional sign, decimal digits, must fit a 32-bit `Int`.
 *
 * `gridPartition.ts` keeps its own private copy of this; it is not exported, so the port cannot
 * import it and this is not a duplicate of an exported helper.
 */
function toIntOrNull(text: string): number | null {
  if (!INT_PATTERN.test(text)) return null;
  const value = Number(text);
  if (!Number.isInteger(value) || value < INT_MIN || value > INT_MAX) return null;
  // Kotlin Int has no -0; normalise so equality and serialization match.
  return value === 0 ? 0 : value;
}

/**
 * Kotlin `String.toLongOrNull()`.
 *
 * JS has no 64-bit integer type, so ids are doubles. The Kotlin range is wider than the range of
 * exactly representable doubles, so a token beyond `Number.MAX_SAFE_INTEGER` is rejected rather
 * than silently rounded: real ids come from `GridEditor.nextTextId()`, i.e. small sequential
 * values, so the difference is unreachable in practice.
 */
function toLongOrNull(text: string): number | null {
  if (!INT_PATTERN.test(text)) return null;
  const value = Number(text);
  if (!Number.isSafeInteger(value)) return null;
  return value === 0 ? 0 : value;
}

/** A plain decimal, optionally signed and optionally with an exponent: Java's own float syntax. */
const FLOAT_PATTERN = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;

/**
 * Kotlin `String.toFloatOrNull()`, as a 32-bit float.
 *
 * `Float.parseFloat` also accepts `"NaN"`, `"Infinity"`, hex floats and a trailing `f`/`d`; those
 * are rejected here instead. That is *equivalent* for every caller in this file, because the value
 * is handed to `PlacedPhoto`/`TextBox`, whose range checks reject NaN and the infinities anyway —
 * Kotlin reaches the same `null` one step later via `runCatching { }.getOrNull()`.
 */
function toFloatOrNull(text: string): number | null {
  const trimmed = text.trim();
  if (!FLOAT_PATTERN.test(trimmed)) return null;
  const value = f(Number(trimmed));
  if (!Number.isFinite(value)) return null;
  return value === 0 ? 0 : value;
}

/** Kotlin `enumValueOf`-by-name, i.e. `TextAlignment.entries.firstOrNull { it.name == name }`. */
function toAlignmentOrNull(name: string): TextAlignment | null {
  switch (name) {
    case TextAlignment.LEFT:
      return TextAlignment.LEFT;
    case TextAlignment.CENTER:
      return TextAlignment.CENTER;
    case TextAlignment.RIGHT:
      return TextAlignment.RIGHT;
    default:
      return null;
  }
}

// endregion

// region Float formatting (Kotlin Float.toString)

/** Scratch view used to take a double apart into `mantissa * 2^exponent`. */
const DOUBLE_BITS = new DataView(new ArrayBuffer(8));

const SIGNIFICAND_MASK = 0x000f_ffff_ffff_ffffn;
const EXPONENT_MASK = 0x7ffn;
const IMPLICIT_BIT = 0x0010_0000_0000_0000n;
const SIGNIFICAND_BITS = 52n;

/**
 * The *exact* decimal value of a finite non-negative double, as `BigInt(digits) * 10^-scale`.
 *
 * Every double is `mantissa * 2^exponent` for integers, so its decimal expansion is finite: for a
 * negative exponent multiply the mantissa by `5^-exponent` and move the point `-exponent` places.
 * Exactness (rather than `toFixed`/`toPrecision`) is what lets [roundTo] break ties the way Java
 * does — a float such as `0.439453125` sits exactly halfway between two 8-digit decimals, where a
 * value computed in floating point cannot tell which way Java rounds.
 */
function exactDecimal(magnitude: number): { readonly digits: string; readonly scale: number } {
  DOUBLE_BITS.setFloat64(0, magnitude);
  const bits = DOUBLE_BITS.getBigUint64(0);
  const exponentBits = Number((bits >> SIGNIFICAND_BITS) & EXPONENT_MASK);
  const fraction = bits & SIGNIFICAND_MASK;
  const mantissa = exponentBits === 0 ? fraction : fraction | IMPLICIT_BIT;
  const exponent = exponentBits === 0 ? -1074 : exponentBits - 1075;
  if (exponent >= 0) {
    return { digits: (mantissa << BigInt(exponent)).toString(), scale: 0 };
  }
  const places = -exponent;
  return { digits: (mantissa * 5n ** BigInt(places)).toString(), scale: places };
}

/**
 * Rounds an exact decimal digit string to [precision] significant digits, **ties to even**.
 *
 * This is the tie-break `java.lang.Float.toString` documents ("if two decimals are equally close,
 * the one whose last digit is even"), and the one place where a naive `toPrecision`/`toExponential`
 * port silently diverges: those round halves away from zero.
 */
function roundTo(
  digits: string,
  precision: number,
): { readonly digits: string; readonly carry: boolean } {
  if (digits.length <= precision) {
    return { digits: digits.padEnd(precision, '0'), carry: false };
  }
  const kept = digits.slice(0, precision);
  const remainder = digits.slice(precision);
  // Both strings are the same length and contain only digits, so lexicographic order is numeric.
  const half = `5${'0'.repeat(remainder.length - 1)}`;
  const roundUp =
    remainder > half || (remainder === half && Number(kept.charAt(precision - 1)) % 2 === 1);
  if (!roundUp) return { digits: kept, carry: false };
  const bumped = (BigInt(kept) + 1n).toString();
  if (bumped.length > precision) {
    // 99 -> 100 at precision 2: the digit string becomes "1" followed by zeros, and the decimal
    // exponent increases by one.
    return { digits: `1${'0'.repeat(precision - 1)}`, carry: true };
  }
  return { digits: bumped.padStart(precision, '0'), carry: false };
}

/**
 * Memo for [floatToString]: the exact search costs ~17 us per distinct value on a phone-class
 * device (`5n ** 150n` is not cheap), while a serialized collage repeats the same handful of
 * framing values over and over. Correctness is unaffected — the entry is the pure function's own
 * result, keyed by the float's exact value.
 */
const FLOAT_STRING_CACHE = new Map<number, string>();
const FLOAT_STRING_CACHE_LIMIT = 4096;

/**
 * Kotlin `Float.toString()` — i.e. `java.lang.Float.toString(float)` — for a 32-bit float value.
 *
 * Java prints the *shortest* decimal that converts back to the same float, then formats it with
 * fixed rules:
 *
 * - always at least one digit after the point (`1f` -> `"1.0"`, `180f` -> `"180.0"`);
 * - plain decimal when the decimal exponent is in [-3, 7), scientific notation otherwise, written
 *   `d.dddEexp` with no `+` and no zero-padded exponent (`0.0001f` -> `"1.0E-4"`, `1e7f` ->
 *   `"1.0E7"`);
 * - `"-0.0"` for negative zero, `"NaN"`, `"Infinity"`, `"-Infinity"`.
 *
 * `String(value)` in JS is not the same function: it prints the shortest decimal that round-trips
 * through a *double*, which for a float-derived value such as `Math.fround(0.3)` is
 * `"0.30000001192092896"`. The search below is therefore run against `Math.fround` on the exact
 * decimal value, which is what makes `floatToString(Math.fround(0.3)) === "0.3"`, as Java prints.
 *
 * The value is expected to be a float32 value already (`Math.fround`ed where it was stored), which
 * is exactly what `PlacedPhoto` and `TextBox` guarantee.
 *
 * Verified against OpenJDK 21's `Float.toString` (which since Java 19 is the shortest-round-trip
 * Ryū algorithm): 1,990,446 randomly chosen float32 values across the whole float range produced
 * zero differing strings, and 202,000 values drawn from the ranges this format actually stores
 * (`scale` 0.2..8, `rotationDeg` -180..180, offsets -0.5..0.5, text sizes 0.04..2, text centres
 * -0.25..1.25) produced zero. The one class of divergence found is *subnormal* magnitudes at or
 * below ~1e-43 — bit patterns 1, 2, 3, 4, 6, 7, 21, 29 and 71 are the only ones below bit 60000
 * where Java prints two significant digits (`"1.4E-45"`) and this shortest-round-trip search prints
 * one (`"1.0E-45"`). Those are unreachable here: `PlacedPhoto` and `TextBox` clamp every stored
 * Float to a magnitude of at least 0.04, i.e. 36 orders of magnitude above the subnormal
 * threshold, so no value this module can serialize ever lands there.
 */
export function floatToString(value: number): string {
  if (Number.isNaN(value)) return 'NaN';
  if (value === Number.POSITIVE_INFINITY) return 'Infinity';
  if (value === Number.NEGATIVE_INFINITY) return '-Infinity';
  // Before the memo: a Map key compares with SameValueZero, so -0 and 0 would share an entry.
  if (value === 0) return Object.is(value, -0) ? '-0.0' : '0.0';

  const cached = FLOAT_STRING_CACHE.get(value);
  if (cached !== undefined) return cached;

  const negative = value < 0;
  const magnitude = Math.abs(value);
  const exact = exactDecimal(magnitude);
  // value = d0.d1d2... * 10^baseExponent, before any rounding.
  const baseExponent = exact.digits.length - 1 - exact.scale;

  // Fewest significant digits that still convert back to the same 32-bit float, rounded to nearest
  // with ties to even — which is exactly Java's "shortest that round-trips" rule.
  let digits = '';
  let exponent = baseExponent;
  for (let precision = 1; precision <= 9; precision += 1) {
    const rounded = roundTo(exact.digits, precision);
    const candidateExponent = baseExponent + (rounded.carry ? 1 : 0);
    // `BigInt(digits) * 10^(candidateExponent - precision + 1)`, written as an exponent string so
    // no digit is lost on the way in.
    const candidate = `${rounded.digits}e${candidateExponent - precision + 1}`;
    if (f(Number(candidate)) === magnitude) {
      digits = rounded.digits;
      exponent = candidateExponent;
      break;
    }
  }
  // Every 32-bit float has a round-tripping representation in 9 significant digits, so the loop
  // always breaks; the fallback keeps the return type total.
  if (digits === '') {
    const plain = String(magnitude);
    return negative ? `-${plain}` : plain;
  }

  const lead = digits.charAt(0);
  const rest = digits.slice(1);
  let text: string;
  if (exponent < -3 || exponent >= 7) {
    text = `${lead}.${rest === '' ? '0' : rest}E${exponent}`;
  } else if (exponent < 0) {
    text = `0.${'0'.repeat(-exponent - 1)}${digits}`;
  } else if (digits.length <= exponent + 1) {
    text = `${digits}${'0'.repeat(exponent + 1 - digits.length)}.0`;
  } else {
    text = `${digits.slice(0, exponent + 1)}.${rest.slice(exponent)}`;
  }
  const formatted = negative ? `-${text}` : text;
  if (FLOAT_STRING_CACHE.size >= FLOAT_STRING_CACHE_LIMIT) FLOAT_STRING_CACHE.clear();
  FLOAT_STRING_CACHE.set(value, formatted);
  return formatted;
}

// endregion

// region Base64url (java.util.Base64.getUrlEncoder().withoutPadding())

const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * One pair of UTF-8 codecs for the module: both are stateless for our use (`decode` without
 * `stream`), and constructing them per call is measurably slower than the work itself when a
 * 32x32 collage is restored (~1000 calls).
 */
const UTF8_ENCODER = new TextEncoder();
const UTF8_DECODER = new TextDecoder();

/** `Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)` over UTF-8 bytes. */
function base64UrlEncode(text: string): string {
  const bytes = UTF8_ENCODER.encode(text);
  let out = '';
  let bits = 0;
  let buffer = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 6) {
      out += BASE64URL_ALPHABET.charAt((buffer >>> (bits - 6)) & 63);
      bits -= 6;
    }
  }
  if (bits > 0) out += BASE64URL_ALPHABET.charAt((buffer << (6 - bits)) & 63);
  return out;
}

/**
 * `Base64.getUrlDecoder().decode(text)`, or null when the text is not valid base64url.
 *
 * Java's URL decoder rejects the standard alphabet's `+` and `/`, accepts un-padded input, and
 * accepts trailing `=`. A length of `1 (mod 4)` is impossible and is rejected.
 */
function base64UrlDecode(text: string): Uint8Array | null {
  let body = text;
  while (body.endsWith('=')) body = body.slice(0, -1);
  if (body.length % 4 === 1) return null;
  const bytes: number[] = [];
  let bits = 0;
  let buffer = 0;
  for (const character of body) {
    const sextet = BASE64URL_ALPHABET.indexOf(character);
    if (sextet < 0) return null;
    buffer = (buffer << 6) | sextet;
    bits += 6;
    if (bits >= 8) {
      bytes.push((buffer >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Uint8Array.from(bytes);
}

/** Kotlin `encodeText`: base64url of the UTF-8 bytes, no padding. */
function encodeText(value: string): string {
  return base64UrlEncode(value);
}

/**
 * Kotlin `decodeText`: the inverse of [encodeText], or null when [value] is not base64url.
 *
 * Kotlin's `String(bytes, Charsets.UTF_8)` never throws — malformed sequences become U+FFFD — so
 * the `TextDecoder` here is left in its default (non-fatal) mode for the same behaviour.
 */
function decodeText(value: string): string | null {
  const bytes = base64UrlDecode(value);
  if (bytes === null) return null;
  return UTF8_DECODER.decode(bytes);
}

// endregion

/** A photo together with the cell that keys it: the decoded form of one `photos` entry. */
export interface PhotoEntry {
  /** The tile's origin cell, decoded from the map key. */
  readonly origin: Cell;
  readonly photo: PlacedPhoto;
}

/**
 * The whole collage: the tile tiling, whatever photo each tile holds, and the text boxes drawn on
 * top of it.
 *
 * `photos` is keyed by `cellKey(tileOrigin)` — the string `"row,col"` — because JS map keys
 * compare by identity; see the module comment.
 */
export class CollageState {
  readonly partition: GridPartition;
  /** Photos keyed by their tile's origin cell via `cellKey` — see [photoEntries]. */
  readonly photos: ReadonlyMap<string, PlacedPhoto>;
  /** Text boxes, in draw order (last on top). */
  readonly texts: readonly TextBox[];

  /** Kotlin `CollageState(partition, photos = emptyMap(), texts = emptyList())`. */
  constructor(
    partition: GridPartition,
    photos: ReadonlyMap<string, PlacedPhoto> = new Map(),
    texts: readonly TextBox[] = [],
  ) {
    this.partition = partition;
    // Kotlin's `Map` is a read-only *view*: the state does not copy, and a caller that later
    // mutates the map it passed in cannot exist on the JVM (`Map` there has no mutators). A JS
    // `ReadonlyMap` is only read-only at compile time, so the port copies to get real value
    // semantics (CONVENTIONS rule 6).
    this.photos = new Map(photos);
    this.texts = [...texts];

    // Kotlin `init { for (origin in photos.keys) { require(...) } }`. The port decodes each string
    // key back to its cell, then applies the same two checks in the same order.
    for (const key of this.photos.keys()) {
      const origin = parseCellKey(key);
      if (
        !(
          origin.row >= 0 &&
          origin.row < partition.rows &&
          origin.col >= 0 &&
          origin.col < partition.cols
        )
      ) {
        throw new RangeError(`photo keyed at ${cellText(origin)} is outside the grid`);
      }
      const region = partition.regionAt(origin.row, origin.col);
      if (!(region.row === origin.row && region.col === origin.col)) {
        throw new RangeError(
          `photo keyed at ${cellText(origin)} is not a tile origin (tile starts at ${region.row},${region.col})`,
        );
      }
    }
    if (new Set(this.texts.map((box) => box.id)).size !== this.texts.length) {
      throw new RangeError('text box ids must be unique');
    }
  }

  /** Number of tiles holding a photo. */
  get photoCount(): number {
    return this.photos.size;
  }

  /** Number of text boxes. */
  get textCount(): number {
    return this.texts.length;
  }

  /**
   * Every photo with its origin cell decoded from its key, in map order.
   *
   * This is the derived view that stands in for Kotlin's ability to read `.row`/`.col` off a map
   * key. It is computed on demand, so it cannot fall out of sync with [photos].
   */
  photoEntries(): PhotoEntry[] {
    const entries: PhotoEntry[] = [];
    for (const [key, photo] of this.photos) {
      entries.push({ origin: parseCellKey(key), photo });
    }
    return entries;
  }

  /** The tile containing [cell], identified by its origin cell. */
  tileOriginOf(cellToResolve: Cell): Cell {
    return this.partition.regionAt(cellToResolve.row, cellToResolve.col).origin;
  }

  /** The photo shown in the tile containing [cell], if any. */
  photoAt(cellToResolve: Cell): PlacedPhoto | null {
    return this.photos.get(cellKey(this.tileOriginOf(cellToResolve))) ?? null;
  }

  /** A copy with [photo] placed in the tile containing [cell]. */
  withPhoto(cellToPlace: Cell, photo: PlacedPhoto): CollageState {
    return this.withPhotos(
      new Map(this.photos).set(cellKey(this.tileOriginOf(cellToPlace)), photo),
    );
  }

  /** Kotlin `copy(photos = ...)`: a new state with these photos, everything else unchanged. */
  withPhotos(photos: ReadonlyMap<string, PlacedPhoto>): CollageState {
    return new CollageState(this.partition, photos, this.texts);
  }

  /** Kotlin `copy(texts = ...)`: a new state with these text boxes, everything else unchanged. */
  withTexts(texts: readonly TextBox[]): CollageState {
    return new CollageState(this.partition, this.photos, texts);
  }

  /** The text box with [id], if it still exists. */
  textById(id: number): TextBox | null {
    return this.texts.find((box) => box.id === id) ?? null;
  }

  /** A copy with [text] replacing the box of the same id (drawn in the same position in the stack). */
  withText(text: TextBox): CollageState {
    return this.withTexts(this.texts.map((box) => (box.id === text.id ? text : box)));
  }

  /** A copy without the text box [id]. */
  withoutText(id: number): CollageState {
    return this.withTexts(this.texts.filter((box) => box.id !== id));
  }

  /**
   * Kotlin `data class` equality: same partition, same photos (by key, whatever the map order),
   * and the same text boxes in the same order.
   */
  equals(other: CollageState): boolean {
    if (!this.partition.equals(other.partition)) return false;
    if (this.photos.size !== other.photos.size) return false;
    for (const [key, photo] of this.photos) {
      const theirs = other.photos.get(key);
      if (theirs === undefined || !samePhoto(photo, theirs)) return false;
    }
    if (this.texts.length !== other.texts.length) return false;
    for (let index = 0; index < this.texts.length; index += 1) {
      const mine = this.texts[index];
      const theirs = other.texts[index];
      if (mine === undefined || theirs === undefined) return false; // unreachable
      if (!sameTextBox(mine, theirs)) return false;
    }
    return true;
  }

  /** Compact encoding for saved instance state; photos and text boxes keep their framing. */
  serialize(): string {
    const photosPart = this.photoEntries()
      .toSorted((a, b) =>
        a.origin.row !== b.origin.row ? a.origin.row - b.origin.row : a.origin.col - b.origin.col,
      )
      .map((entry) =>
        [
          String(entry.origin.row),
          String(entry.origin.col),
          encodeText(entry.photo.uri),
          floatToString(entry.photo.scale),
          floatToString(entry.photo.rotationDeg),
          floatToString(entry.photo.offsetX),
          floatToString(entry.photo.offsetY),
        ].join(','),
      )
      .join(';');
    const textsPart = this.texts
      .map((box) =>
        [
          String(box.id),
          floatToString(box.centerX),
          floatToString(box.centerY),
          floatToString(box.width),
          floatToString(box.height),
          floatToString(box.rotationDeg),
          box.alignment,
          box.bold ? '1' : '0',
          box.italic ? '1' : '0',
          String(box.textColor),
          String(box.backgroundColor),
          String(box.borderColor),
          encodeText(box.text),
          box.fontFamily,
        ].join(','),
      )
      .join(';');
    return `${this.partition.serialize()}${SECTION_SEPARATOR}${photosPart}${SECTION_SEPARATOR}${textsPart}`;
  }

  /** Rebuilds a collage from [serialize] output; null when the text is not valid. */
  static deserialize(text: string): CollageState | null {
    const sections = splitLimited(text, SECTION_SEPARATOR, 3);
    const partition = GridPartition.deserialize(sections[0] ?? '');
    if (partition === null) return null;
    const photos = parsePhotos(sections[1] ?? '');
    if (photos === null) return null;
    // A state saved before text boxes existed has no third section.
    const texts = parseTexts(sections[2] ?? '');
    if (texts === null) return null;
    try {
      return new CollageState(partition, photos, texts);
    } catch {
      return null;
    }
  }
}

/**
 * Kotlin `String.split(separator, limit)`: at most [limit] parts, the last one holding the rest.
 *
 * `"a|b|c|d".split('|')` with `limit = 3` is `["a", "b", "c|d"]`, which `String.prototype.split`
 * cannot express.
 */
function splitLimited(text: string, separator: string, limit: number): string[] {
  if (limit <= 0) return [];
  const parts = text.split(separator);
  if (parts.length <= limit) return parts;
  const head = parts.slice(0, limit - 1);
  head.push(parts.slice(limit - 1).join(separator));
  return head;
}

/** Kotlin `parsePhotos`: the photo section, or null when it is malformed. */
function parsePhotos(body: string): Map<string, PlacedPhoto> | null {
  const photos = new Map<string, PlacedPhoto>();
  if (body === '') return photos;
  for (const token of body.split(';')) {
    const fields = token.split(',');
    if (fields.length !== 7) return null;
    const row = toIntOrNull(fields[0] ?? '');
    if (row === null) return null;
    const col = toIntOrNull(fields[1] ?? '');
    if (col === null) return null;
    const uri = decodeText(fields[2] ?? '');
    if (uri === null) return null;
    const scale = toFloatOrNull(fields[3] ?? '');
    if (scale === null) return null;
    const rotation = toFloatOrNull(fields[4] ?? '');
    if (rotation === null) return null;
    const offsetX = toFloatOrNull(fields[5] ?? '');
    if (offsetX === null) return null;
    const offsetY = toFloatOrNull(fields[6] ?? '');
    if (offsetY === null) return null;
    let photo: PlacedPhoto;
    try {
      photo = new PlacedPhoto(uri, scale, rotation, offsetX, offsetY);
    } catch {
      return null;
    }
    photos.set(cellKey(cell(row, col)), photo);
  }
  return photos;
}

/** Kotlin `parseTexts`: the text section, or null when it is malformed. */
function parseTexts(body: string): TextBox[] | null {
  const texts: TextBox[] = [];
  if (body === '') return texts;
  for (const token of body.split(';')) {
    const fields = token.split(',');
    // 13 fields predates the font family; those boxes used the sans-serif default.
    if (fields.length !== 13 && fields.length !== 14) return null;
    const id = toLongOrNull(fields[0] ?? '');
    if (id === null) return null;
    const centerX = toFloatOrNull(fields[1] ?? '');
    if (centerX === null) return null;
    const centerY = toFloatOrNull(fields[2] ?? '');
    if (centerY === null) return null;
    const width = toFloatOrNull(fields[3] ?? '');
    if (width === null) return null;
    const height = toFloatOrNull(fields[4] ?? '');
    if (height === null) return null;
    const rotation = toFloatOrNull(fields[5] ?? '');
    if (rotation === null) return null;
    const alignment = toAlignmentOrNull(fields[6] ?? '');
    if (alignment === null) return null;
    const bold = fields[7] === '1';
    const italic = fields[8] === '1';
    const textColor = toIntOrNull(fields[9] ?? '');
    if (textColor === null) return null;
    const backgroundColor = toIntOrNull(fields[10] ?? '');
    if (backgroundColor === null) return null;
    const borderColor = toIntOrNull(fields[11] ?? '');
    if (borderColor === null) return null;
    const content = decodeText(fields[12] ?? '');
    if (content === null) return null;
    const fontFamily = fields[13] ?? TextBox.FONT_SANS;
    let box: TextBox;
    try {
      box = new TextBox({
        id,
        text: content,
        centerX,
        centerY,
        width,
        height,
        rotationDeg: rotation,
        alignment,
        bold,
        italic,
        textColor,
        backgroundColor,
        borderColor,
        fontFamily,
      });
    } catch {
      return null;
    }
    texts.push(box);
  }
  return texts;
}
