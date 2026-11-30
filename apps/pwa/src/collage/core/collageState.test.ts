/**
 * Port of `CollageStateTest.kt` — photo bookkeeping and saved-state encoding of `CollageState`.
 *
 * Every Kotlin `@Test` in the original file appears below with its original name and its original
 * assertions. Three translation notes:
 *
 * - `assertEquals(state, restored)` is data-class `==`, i.e. equality of `partition`, `photos` (by
 *   key, order-insensitively) and `texts` (in order). [assertSameCollage] applies exactly that
 *   comparison through `CollageState.equals`, so no assertion was loosened.
 * - `assertEquals(2.5f, x, 0.001f)` is `Assert.assertEquals(expected, actual, delta)`; JS numbers
 *   are doubles and `PlacedPhoto`/`TextBox` fround on store, so these stay tolerant assertions
 *   (CONVENTIONS rule 3) through [assertClose].
 * - `assertNull`/`assertNotNull`/`assertTrue(failed)` map onto `assert.strictEqual(..., null)`,
 *   `assert.notStrictEqual(..., null)` and `assert.throws`. `requireNotNull(...)` is [requireNotNull].
 *
 * Beyond the JVM suite there is one extra `describe` block at the end which pins the Kotlin
 * `Float.toString` compatibility that decision (b) rests on; it is labelled as such.
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { cell, type Cell, GridPartition } from './gridPartition.ts';
import { PlacedPhoto } from './placedPhoto.ts';
import { TextAlignment, TextBox } from './textBox.ts';
import { cellKey } from './canvasGesture.ts';
import { CollageState, floatToString, sameTextBox } from './collageState.ts';

function partition(rows = 3, cols = 3): GridPartition {
  return GridPartition.identity(rows, cols);
}

function requireNotNull<T>(value: T | null | undefined, message = 'required value was null'): T {
  if (value === null || value === undefined) throw new Error(message);
  return value;
}

/**
 * Kotlin `mapOf(Cell to PlacedPhoto, ...)`, translated to the port's string-keyed map.
 *
 * The key is `cellKey(cell)` — the `"row,col"` encoding of Kotlin's `Cell` key; `CollageState.photos`
 * is a `ReadonlyMap<string, PlacedPhoto>` because JS map keys compare by identity.
 */
function photosOf(entries: ReadonlyArray<readonly [Cell, PlacedPhoto]>): Map<string, PlacedPhoto> {
  const photos = new Map<string, PlacedPhoto>();
  for (const [origin, photo] of entries) photos.set(cellKey(origin), photo);
  return photos;
}

/** Kotlin `assertEquals(expected, actual)` where both are `CollageState` data classes. */
function assertSameCollage(
  actual: CollageState | null,
  expected: CollageState,
  message?: string,
): void {
  assert.notStrictEqual(actual, null, message ?? 'collage was null');
  assert.ok(
    (actual as CollageState).equals(expected),
    message ?? 'collages differ (partition, photos or texts)',
  );
}

/** Kotlin `assertEquals(expected, actual, delta)` — the JUnit float overload. */
function assertClose(actual: number, expected: number, message?: string, delta = 1e-6): void {
  assert.ok(
    Math.abs(actual - expected) < delta,
    message ?? `expected ${actual} to be within ${delta} of ${expected}`,
  );
}

describe('CollageStateTest', () => {
  test('a photo is reachable from every cell of its tile', () => {
    const merged = requireNotNull(partition().merge(cell(0, 0), cell(1, 0)));
    const state = new CollageState(merged).withPhoto(cell(1, 0), new PlacedPhoto('uri'));

    assert.strictEqual(state.photoAt(cell(0, 0))?.uri, 'uri');
    assert.strictEqual(state.photoAt(cell(1, 0))?.uri, 'uri');
    assert.strictEqual(state.photoAt(cell(0, 1)), null);
    assert.deepStrictEqual(state.tileOriginOf(cell(1, 0)), cell(0, 0));
  });

  test('photo keys must be tile origins', () => {
    const merged = requireNotNull(partition().merge(cell(0, 0), cell(1, 0)));
    // (1,0) is inside the merged tile, whose origin is (0,0).
    assert.throws(
      () => new CollageState(merged, photosOf([[cell(1, 0), new PlacedPhoto('uri')]])),
      /is not a tile origin/,
      'a photo keyed mid-tile must be rejected',
    );
  });

  test('serialization round trips photos and their framing', () => {
    const uri = 'content://media/external/images/media/42?w=1,2;3|4&ünïcode=ü';
    const state = new CollageState(
      partition(),
      photosOf([
        [
          cell(0, 0),
          new PlacedPhoto(uri, 2.5, -37.5, 0.25, -0.5),
        ],
        [cell(2, 2), new PlacedPhoto('second', 1, 0)],
      ]),
    );

    const restored = CollageState.deserialize(state.serialize());
    assertSameCollage(restored, state);
    assert.strictEqual(restored?.photoCount, 2);
    assertClose(restored?.photoAt(cell(0, 0))?.scale ?? 0, 2.5);
    assertClose(restored?.photoAt(cell(0, 0))?.offsetX ?? 0, 0.25);
    assertClose(restored?.photoAt(cell(0, 0))?.offsetY ?? 0, -0.5);
  });

  test('a collage without photos round trips', () => {
    const state = new CollageState(partition(4, 2));
    assertSameCollage(CollageState.deserialize(state.serialize()), state);
  });

  test('deserialization rejects malformed input', () => {
    assert.strictEqual(CollageState.deserialize(''), null);
    assert.strictEqual(CollageState.deserialize('garbage'), null);

    const merged = requireNotNull(partition().merge(cell(0, 0), cell(1, 0)));
    const tiling = merged.serialize();
    // Photo keyed mid-tile instead of at the tile origin.
    assert.strictEqual(CollageState.deserialize(`${tiling}|1,0,QUJD,1.0,0.0,0.0,0.0`), null);
    // Cell outside the grid.
    assert.strictEqual(CollageState.deserialize(`${tiling}|9,9,QUJD,1.0,0.0,0.0,0.0`), null);
    // Truncated entry.
    assert.strictEqual(CollageState.deserialize(`${tiling}|0,0,QUJD,1.0,0.0,0.0`), null);
    // Scale outside the legal range.
    assert.strictEqual(CollageState.deserialize(`${tiling}|0,0,QUJD,99.0,0.0,0.0,0.0`), null);
    // Offset outside the legal range.
    assert.strictEqual(CollageState.deserialize(`${tiling}|0,0,QUJD,1.0,0.0,9.0,0.0`), null);
  });

  function textBox(id = 1, content = 'Hello'): TextBox {
    return new TextBox({
      id,
      text: content,
      centerX: 0.5,
      centerY: 0.4,
      width: 0.6,
      height: 0.2,
      rotationDeg: 15,
      alignment: TextAlignment.RIGHT,
      bold: true,
      italic: false,
      textColor: 0xff112233 | 0,
      backgroundColor: 0x80ffffff | 0,
      borderColor: 0xff445566 | 0,
    });
  }

  test('text boxes round trip through saved state', () => {
    const state = new CollageState(
      partition(),
      photosOf([[cell(0, 0), new PlacedPhoto('photo')]]),
      [textBox(1, 'Multi\nline, with; separators | and ünïcode'), textBox(2, 'Second')],
    );

    const restored = CollageState.deserialize(state.serialize());
    assertSameCollage(restored, state);
    assert.strictEqual(restored?.textCount, 2);
    assert.strictEqual(restored?.textById(2)?.text, 'Second');
    assert.strictEqual(restored?.textById(2)?.alignment, TextAlignment.RIGHT);
    assert.strictEqual(restored?.textById(2)?.backgroundColor, 0x80ffffff | 0);
  });

  test('a state saved before text boxes existed still loads', () => {
    const legacy = `${GridPartition.identity(3, 3).serialize()}|`;
    const restored = CollageState.deserialize(legacy);
    assert.notStrictEqual(restored, null);
    assert.strictEqual(restored?.textCount, 0);
    assert.strictEqual(restored?.photoCount, 0);
  });

  test('malformed text sections are rejected', () => {
    const base = GridPartition.identity(2, 2).serialize();
    // Too few fields.
    assert.strictEqual(
      CollageState.deserialize(`${base}||1,0.5,0.5,0.4,0.2,0.0,CENTER,0,0`),
      null,
    );
    // Unknown alignment.
    assert.strictEqual(
      CollageState.deserialize(`${base}||1,0.5,0.5,0.4,0.2,0.0,MIDDLE,0,0,1,2,3,QUJD`),
      null,
    );
    // Box outside its legal range.
    assert.strictEqual(
      CollageState.deserialize(`${base}||1,9.0,0.5,0.4,0.2,0.0,CENTER,0,0,1,2,3,QUJD`),
      null,
    );
  });

  test('text boxes keep their font family', () => {
    // Kotlin `textBox(1).copy(fontFamily = TextBox.FONT_SERIF)`: a spread is the port's `copy`
    // (CONVENTIONS rule 6); `TextBox`'s fields are exactly the constructor's init shape.
    const serif = new TextBox({ ...textBox(1), fontFamily: TextBox.FONT_SERIF });
    const state = new CollageState(partition(), new Map(), [serif]);
    const restored = CollageState.deserialize(state.serialize());
    assert.strictEqual(restored?.textById(1)?.fontFamily, TextBox.FONT_SERIF);
  });

  test('saved text without a font family falls back to sans', () => {
    // A 13-field token, as written before font families existed.
    const base = GridPartition.identity(2, 2).serialize();
    const legacyText = '1,0.5,0.5,0.4,0.2,0.0,CENTER,0,0,-16777216,-1,-16777216,QUJD';

    const restored = CollageState.deserialize(`${base}||${legacyText}`);
    assert.strictEqual(restored?.textById(1)?.fontFamily, TextBox.FONT_SANS);
    assert.strictEqual(restored?.textById(1)?.text, 'ABC');
  });

  test('duplicate text ids are rejected', () => {
    assert.throws(
      () => new CollageState(partition(), new Map(), [textBox(1), textBox(1)]),
      /text box ids must be unique/,
    );
  });

  test('withPhoto replaces the photo of the containing tile', () => {
    const merged = requireNotNull(partition().merge(cell(0, 0), cell(1, 1)));
    const state = new CollageState(merged)
      .withPhoto(cell(0, 0), new PlacedPhoto('first'))
      .withPhoto(cell(1, 1), new PlacedPhoto('second', 3, 12));

    assert.strictEqual(state.photoCount, 1);
    assert.strictEqual(state.photoAt(cell(0, 0))?.uri, 'second');
    assertClose(state.photoAt(cell(0, 0))?.scale ?? 0, 3);
    // Kotlin `assertFalse(state.photos.isEmpty())`.
    assert.strictEqual(state.photos.size === 0, false);
  });
});

/**
 * Beyond the JVM suite. First, the comparison that stands in for Kotlin `data class` `==` on a type
 * whose module is already ported and must not be edited (CONVENTIONS rule 10). Then the
 * `Float.toString` compatibility that decision (b) rests on: Kotlin stores these as 32-bit floats and
 * writes them with `Float.toString()`, whereas JS `String(x)` prints the shortest decimal for a
 * *double*, so the port needs its own formatter. The expected strings are exactly what
 * `java.lang.Float.toString` prints (verified against OpenJDK 21 over ~2.2M floats, 0 differences in
 * the ranges this format can store; see `floatToString`'s doc comment).
 */
describe('saved state matches Kotlin data-class equality and Float.toString', () => {
  const f = Math.fround;

  test('sameTextBox compares every component', () => {
    const box = new TextBox({
      id: 1,
      text: 'Text',
      centerX: 0.5,
      centerY: 0.5,
      width: 0.5,
      height: 0.2,
      textColor: 0xff000000 | 0,
      backgroundColor: 0xffffffff | 0,
      borderColor: 0xff000000 | 0,
    });
    const moved = box.withFraming({ centerX: 0.2, centerY: 0.5, width: 0.5, height: 0.2, rotationDeg: 0 });
    assert.ok(sameTextBox(box, new TextBox({ ...box })));
    assert.ok(!sameTextBox(box, moved));
  });

  test('always keeps one fractional digit', () => {
    assert.strictEqual(floatToString(f(1)), '1.0');
    assert.strictEqual(floatToString(f(8)), '8.0');
    assert.strictEqual(floatToString(f(180)), '180.0');
    assert.strictEqual(floatToString(f(12)), '12.0');
    assert.strictEqual(floatToString(f(0)), '0.0');
  });

  test('prints the shortest decimal that round-trips through a float', () => {
    assert.strictEqual(floatToString(f(0.1)), '0.1');
    assert.strictEqual(floatToString(f(0.3)), '0.3');
    assert.strictEqual(floatToString(f(2.5)), '2.5');
    assert.strictEqual(floatToString(f(-37.5)), '-37.5');
    assert.strictEqual(floatToString(f(0.25)), '0.25');
    assert.strictEqual(floatToString(f(-0.5)), '-0.5');
    // The trap from the brief: `String(0.1 + 0.2)` is "0.30000000000000004" and
    // `String(Math.fround(0.3))` is "0.30000001192092896"; Kotlin prints "0.3".
    assert.strictEqual(String(0.1 + 0.2), '0.30000000000000004');
    assert.strictEqual(floatToString(f(0.1 + 0.2)), '0.3');
  });

  test('breaks exact decimal ties to even, as Java 19+ does', () => {
    // Exact float values that sit precisely between two n-digit decimals.
    assert.strictEqual(floatToString(f(0.439453125)), '0.43945312');
    assert.strictEqual(floatToString(f(-342.328125)), '-342.32812');
    assert.strictEqual(floatToString(f(20.3515625)), '20.351562');
  });

  test('uses scientific notation outside 1e-3 .. 1e7, with no + and no padded exponent', () => {
    assert.strictEqual(floatToString(f(0.0001)), '1.0E-4');
    assert.strictEqual(floatToString(f(0.001)), '0.001');
    assert.strictEqual(floatToString(f(1e7)), '1.0E7');
    assert.strictEqual(floatToString(f(9999999)), '9999999.0');
  });

  test('prints negative zero the way Kotlin does', () => {
    assert.strictEqual(floatToString(-0), '-0.0');
  });

  test('a serialized state writes Kotlin-shaped float tokens', () => {
    const state = new CollageState(
      partition(1, 1),
      photosOf([[cell(0, 0), new PlacedPhoto('u', 2.5, -37.5, 0.25, -0.5)]]),
    );
    // partition | photos | texts, with the URI base64url-encoded and no padding.
    assert.strictEqual(state.serialize(), '1x1;0,0,1,1|0,0,dQ,2.5,-37.5,0.25,-0.5|');
  });
});
