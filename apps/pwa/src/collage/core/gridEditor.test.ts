/**
 * Port of `GridEditorTest.kt` — photo placement, move/swap, framing and multi-photo drops.
 *
 * Every Kotlin `@Test` appears with its original name and its original assertions. Translation
 * notes:
 *
 * - `editor.state` reads the same way: the port exposes `state` as a getter over the editor's
 *   private field, with no setter, exactly like Kotlin's `var state ... private set`.
 * - `assertEquals(editor.state, expected)` on `CollageState` values is data-class `==`;
 *   [assertSameCollage] applies `CollageState.equals`, i.e. partition + photos + texts, so nothing
 *   was loosened to identity.
 * - `uriAt(editor, row, col)` is the original private helper, unchanged in meaning.
 * - `assertEquals(2.5f, x, 0.001f)` (the JUnit delta overload) is [assertClose];
 *   `PlacedPhoto.MAX_SCALE` / `MIN_SCALE` / `MAX_OFFSET` and `TextBox.MAX_CENTER` / `MAX_SIZE` are
 *   imported from the sibling ports.
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { cell, type Cell, GridPartition } from './gridPartition.ts';
import { MAX_OFFSET, MAX_SCALE, MIN_SCALE, PlacedPhoto } from './placedPhoto.ts';
import { TextBox } from './textBox.ts';
import { cellKey } from './canvasGesture.ts';
import { CollageState } from './collageState.ts';
import { GridEditor } from './gridEditor.ts';

function photo(uri: string, scale = 1, rotation = 0): PlacedPhoto {
  return new PlacedPhoto(uri, scale, rotation);
}

function editor3x3(): GridEditor {
  return new GridEditor(3, 3);
}

function uriAt(editor: GridEditor, row: number, col: number): string | null {
  return editor.state.photoAt(cell(row, col))?.uri ?? null;
}

function requireNotNull<T>(value: T | null | undefined, message = 'required value was null'): T {
  if (value === null || value === undefined) throw new Error(message);
  return value;
}

/** Kotlin `assertEquals(expected, actual)` between two `CollageState` data classes. */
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

/** Kotlin `mapOf(Cell to PlacedPhoto, ...)`, keyed the way the port keys a photo map. */
function photosOf(entries: ReadonlyArray<readonly [Cell, PlacedPhoto]>): Map<string, PlacedPhoto> {
  const photos = new Map<string, PlacedPhoto>();
  for (const [origin, entry] of entries) photos.set(cellKey(origin), entry);
  return photos;
}

describe('GridEditorTest', () => {
  // region Placement

  test('placing a photo fills the whole tile', () => {
    const editor = editor3x3();
    assert.ok(editor.placePhoto(cell(0, 0), photo('a')));
    assert.strictEqual(editor.state.photoCount, 1);
    assert.strictEqual(uriAt(editor, 0, 0), 'a');
    // Neighbouring tiles are unaffected.
    assert.strictEqual(uriAt(editor, 1, 1), null);

    // After merging A1+A2, the photo is reachable from either cell of the taller tile.
    editor.merge(cell(0, 0), cell(1, 0));
    assert.strictEqual(uriAt(editor, 1, 0), 'a');
  });

  test('placing the same photo twice is not a change', () => {
    const editor = editor3x3();
    assert.ok(editor.placePhoto(cell(0, 0), photo('a')));
    const depth = editor.undoDepth;
    assert.ok(!editor.placePhoto(cell(0, 0), photo('a')));
    assert.strictEqual(editor.undoDepth, depth);

    assert.ok(editor.placePhoto(cell(0, 0), photo('b')));
    assert.strictEqual(uriAt(editor, 0, 0), 'b');
    assert.ok(editor.undo());
    assert.strictEqual(uriAt(editor, 0, 0), 'a');
  });

  test('a single photo replaces the tapped tile', () => {
    const editor = editor3x3();
    editor.placePhoto(cell(0, 0), photo('a'));
    assert.strictEqual(editor.placePhotos(cell(0, 0), [photo('b')]), 1);
    assert.strictEqual(uriAt(editor, 0, 0), 'b');
    assert.strictEqual(editor.state.photoCount, 1);
  });

  test('a multi selection fills the largest empty tiles first', () => {
    const editor = editor3x3();
    // Merge A1+A2 into a double-wide tile, which should be filled before any single cell.
    editor.merge(cell(0, 0), cell(0, 1));

    const placed = editor.placePhotos(cell(2, 2), [photo('big'), photo('small')]);

    assert.strictEqual(placed, 2);
    assert.strictEqual(uriAt(editor, 0, 0), 'big');
    // The remaining tiles are all one cell, so reading order decides between them.
    assert.strictEqual(uriAt(editor, 0, 2), 'small');
  });

  test('a multi selection keeps reading order between tiles of equal size', () => {
    const editor = editor3x3();
    const placed = editor.placePhotos(cell(1, 1), [photo('a'), photo('b'), photo('c')]);

    assert.strictEqual(placed, 3);
    assert.strictEqual(uriAt(editor, 0, 0), 'a');
    assert.strictEqual(uriAt(editor, 0, 1), 'b');
    assert.strictEqual(uriAt(editor, 0, 2), 'c');
  });

  test('a multi selection skips occupied tiles', () => {
    const editor = editor3x3();
    editor.placePhoto(cell(0, 1), photo('taken'));

    editor.placePhotos(cell(0, 0), [photo('a'), photo('b'), photo('c')]);

    assert.strictEqual(uriAt(editor, 0, 0), 'a');
    assert.strictEqual(uriAt(editor, 0, 1), 'taken');
    assert.strictEqual(uriAt(editor, 0, 2), 'b');
    assert.strictEqual(uriAt(editor, 1, 0), 'c');
  });

  test('the tapped tile does not jump the queue for a multi selection', () => {
    const editor = new GridEditor(2, 2);
    // C1's tile is the only one made larger, so it wins even though the tap was in D2.
    editor.merge(cell(1, 0), cell(1, 1));

    editor.placePhotos(cell(0, 1), [photo('first'), photo('second')]);

    assert.strictEqual(uriAt(editor, 1, 0), 'first');
    assert.strictEqual(uriAt(editor, 0, 0), 'second');
  });

  test('a multi selection drops photos that do not fit', () => {
    const editor = new GridEditor(2, 2);
    editor.placePhoto(cell(0, 0), photo('a'));
    editor.placePhoto(cell(0, 1), photo('b'));
    editor.placePhoto(cell(1, 0), photo('c'));

    const placed = editor.placePhotos(cell(1, 1), [photo('x'), photo('y')]);

    // Only C1's tile is free, so exactly one photo lands and the second is dropped.
    assert.strictEqual(placed, 1);
    assert.strictEqual(uriAt(editor, 1, 1), 'x');
    assert.strictEqual(editor.state.photoCount, 4);
  });

  test('a multi selection with no room changes nothing', () => {
    const editor = new GridEditor(1, 1);
    editor.placePhoto(cell(0, 0), photo('a'));
    assert.strictEqual(editor.placePhotos(cell(0, 0), [photo('b'), photo('c')]), 0);
    assert.strictEqual(editor.state.photoCount, 1);
  });

  test('one undo removes a whole multi selection', () => {
    const editor = editor3x3();
    const depth = editor.undoDepth;
    editor.placePhotos(cell(0, 0), [photo('a'), photo('b'), photo('c')]);
    assert.strictEqual(editor.state.photoCount, 3);
    assert.strictEqual(editor.undoDepth, depth + 1);

    assert.ok(editor.undo());
    assert.strictEqual(editor.state.photoCount, 0);
  });

  // endregion

  // region Move, swap and framing

  test('removing a photo empties the tile and is undoable', () => {
    const editor = editor3x3();
    editor.placePhoto(cell(0, 0), photo('a'));
    editor.placePhoto(cell(0, 1), photo('b'));

    assert.ok(editor.removePhoto(cell(0, 0)));
    assert.strictEqual(uriAt(editor, 0, 0), null);
    assert.strictEqual(editor.state.photoCount, 1);
    // The neighbouring photo is untouched.
    assert.strictEqual(uriAt(editor, 0, 1), 'b');

    assert.ok(editor.undo());
    assert.strictEqual(uriAt(editor, 0, 0), 'a');
  });

  test('removing from an empty tile changes nothing', () => {
    const editor = editor3x3();
    assert.ok(!editor.removePhoto(cell(1, 1)));
    assert.ok(!editor.canUndo);
  });

  test('removing from a merged tile clears the whole tile', () => {
    const editor = editor3x3();
    editor.placePhoto(cell(0, 0), photo('a'));
    editor.merge(cell(0, 0), cell(1, 0));

    assert.ok(editor.removePhoto(cell(1, 0)));
    assert.strictEqual(editor.state.photoCount, 0);
    assert.strictEqual(uriAt(editor, 0, 0), null);
  });

  test('dragging a photo onto another tile swaps them', () => {
    const editor = editor3x3();
    editor.placePhoto(cell(0, 0), photo('a'));
    editor.placePhoto(cell(0, 1), photo('b', 2));

    assert.ok(editor.moveOrSwapPhoto(cell(0, 0), cell(0, 1)));
    assert.strictEqual(uriAt(editor, 0, 0), 'b');
    assert.strictEqual(uriAt(editor, 0, 1), 'a');
    assertClose(editor.state.photoAt(cell(0, 0))?.scale ?? 0, 2);

    assert.ok(editor.undo());
    assert.strictEqual(uriAt(editor, 0, 0), 'a');
    assert.strictEqual(uriAt(editor, 0, 1), 'b');
  });

  test('dragging a photo onto an empty tile moves it', () => {
    const editor = editor3x3();
    editor.placePhoto(cell(0, 0), photo('a'));

    assert.ok(editor.moveOrSwapPhoto(cell(0, 0), cell(2, 2)));
    assert.strictEqual(uriAt(editor, 0, 0), null);
    assert.strictEqual(uriAt(editor, 2, 2), 'a');
    assert.strictEqual(editor.state.photoCount, 1);
  });

  test('dragging from an empty tile or within one tile changes nothing', () => {
    const editor = editor3x3();
    editor.placePhoto(cell(0, 0), photo('a'));
    assert.ok(!editor.moveOrSwapPhoto(cell(0, 0), cell(0, 0)));
    assert.ok(!editor.moveOrSwapPhoto(cell(1, 1), cell(2, 2)));
    assert.strictEqual(editor.state.photoCount, 1);
  });

  test('a pinch is one undoable change', () => {
    const editor = editor3x3();
    editor.placePhoto(cell(0, 0), photo('a'));
    const depth = editor.undoDepth;

    assert.ok(editor.setPhotoFraming(cell(0, 0), 2.5, 30, 0, 0));
    assert.strictEqual(editor.undoDepth, depth + 1);
    const framed = requireNotNull(editor.state.photoAt(cell(0, 0)));
    assertClose(framed.scale, 2.5);
    assertClose(framed.rotationDeg, 30);

    assert.ok(editor.undo());
    assertClose(editor.state.photoAt(cell(0, 0))?.scale ?? 0, 1);
  });

  test('repositioning a photo is undoable', () => {
    const editor = editor3x3();
    editor.placePhoto(cell(0, 0), photo('a'));

    // Kotlin: `setPhotoFraming(Cell(0, 0), 1f, 0f, offsetX = 0.3f, offsetY = -0.2f)`.
    assert.ok(editor.setPhotoFraming(cell(0, 0), 1, 0, 0.3, -0.2));
    const moved = requireNotNull(editor.state.photoAt(cell(0, 0)));
    assertClose(moved.offsetX, 0.3);
    assertClose(moved.offsetY, -0.2);

    assert.ok(editor.undo());
    assertClose(editor.state.photoAt(cell(0, 0))?.offsetX ?? 1, 0);
  });

  test('framing values are clamped into their legal range', () => {
    const editor = editor3x3();
    editor.placePhoto(cell(0, 0), photo('a'));

    assert.ok(editor.setPhotoFraming(cell(0, 0), 99, 400, 5, -5));
    const framed = requireNotNull(editor.state.photoAt(cell(0, 0)));
    assertClose(framed.scale, MAX_SCALE);
    assertClose(framed.rotationDeg, 40);
    assertClose(framed.offsetX, MAX_OFFSET);
    assertClose(framed.offsetY, -MAX_OFFSET);

    // Zooming out past the fit is allowed: the cell background shows around the photo.
    assert.ok(editor.setPhotoFraming(cell(0, 0), 0.01, -190, 0, 0));
    const zoomedOut = requireNotNull(editor.state.photoAt(cell(0, 0)));
    assertClose(zoomedOut.scale, MIN_SCALE);
    assertClose(zoomedOut.rotationDeg, 170);
    assert.ok(MIN_SCALE < 1);
  });

  test('framing a tile without a photo changes nothing', () => {
    const editor = editor3x3();
    assert.ok(!editor.setPhotoFraming(cell(0, 0), 2, 10, 0, 0));
    assert.ok(!editor.canUndo);
  });

  // endregion

  // region Text boxes

  function textBox(id = 1, content = 'Text'): TextBox {
    return new TextBox({
      id,
      text: content,
      centerX: 0.5,
      centerY: 0.5,
      width: 0.5,
      height: 0.2,
      textColor: 0xff000000 | 0,
      backgroundColor: 0xffffffff | 0,
      borderColor: 0xff000000 | 0,
    });
  }

  test('adding a text box is undoable', () => {
    const editor = editor3x3();
    assert.ok(editor.addText(textBox()));
    assert.strictEqual(editor.state.textCount, 1);
    assert.ok(editor.undo());
    assert.strictEqual(editor.state.textCount, 0);
  });

  test('text box ids stay unique', () => {
    const editor = editor3x3();
    assert.ok(editor.addText(textBox(1)));
    assert.ok(!editor.addText(textBox(1)));
    assert.strictEqual(editor.state.textCount, 1);
    assert.strictEqual(editor.nextTextId(), 2);
  });

  test('updating a text box keeps its place in the stack', () => {
    const editor = editor3x3();
    editor.addText(textBox(1, 'first'));
    editor.addText(textBox(2, 'second'));

    // Kotlin: `requireNotNull(editor.state.textById(2)).copy(text = "edited")`.
    const updated = new TextBox({ ...requireNotNull(editor.state.textById(2)), text: 'edited' });
    assert.ok(editor.updateText(updated));

    assert.deepStrictEqual(
      editor.state.texts.map((box) => box.id),
      [1, 2],
    );
    assert.strictEqual(editor.state.textById(2)?.text, 'edited');
    assert.strictEqual(editor.state.textById(1)?.text, 'first');
  });

  test('updating a missing text box changes nothing', () => {
    const editor = editor3x3();
    assert.ok(!editor.updateText(textBox(9)));
    assert.ok(!editor.canUndo);
  });

  test('removing a text box is undoable', () => {
    const editor = editor3x3();
    editor.addText(textBox(1));
    assert.ok(editor.removeText(1));
    assert.strictEqual(editor.state.textCount, 0);
    assert.ok(editor.undo());
    assert.strictEqual(editor.state.textCount, 1);
    assert.ok(!editor.removeText(5));
  });

  test('text framing is clamped and undoable', () => {
    const editor = editor3x3();
    editor.addText(textBox(1));

    // Kotlin: `setTextFraming(1, centerX = 5f, centerY = 0.2f, width = 9f, height = 0.3f,
    // rotationDeg = 400f)`.
    assert.ok(editor.setTextFraming(1, 5, 0.2, 9, 0.3, 400));
    const box = requireNotNull(editor.state.textById(1));
    assertClose(box.centerX, TextBox.MAX_CENTER);
    assertClose(box.centerY, 0.2);
    assertClose(box.width, TextBox.MAX_SIZE);
    assertClose(box.rotationDeg, 40);

    assert.ok(editor.undo());
    assertClose(requireNotNull(editor.state.textById(1)).centerX, 0.5);
  });

  test('text boxes are unaffected by tiling changes', () => {
    const editor = editor3x3();
    editor.addText(textBox(1));
    editor.merge(cell(0, 0), cell(1, 1));
    assert.strictEqual(editor.state.textCount, 1);
    assert.ok(editor.undo());
    assert.strictEqual(editor.state.textCount, 1);
  });

  // endregion

  // region Pick order

  test('photos are remembered in the order they were picked', () => {
    const editor = editor3x3();
    editor.placePhoto(cell(2, 2), photo('first'));
    editor.placePhotos(cell(0, 0), [photo('second'), photo('third')]);

    assert.deepStrictEqual(editor.photoUrisInPickOrder(), ['first', 'second', 'third']);
  });

  test('the same photo placed twice is remembered once', () => {
    const editor = editor3x3();
    editor.placePhoto(cell(0, 0), photo('a'));
    editor.placePhoto(cell(0, 1), photo('a'));
    editor.placePhoto(cell(0, 2), photo('b'));

    assert.deepStrictEqual(editor.photoUrisInPickOrder(), ['a', 'b']);
  });

  test('merging and moving photos does not disturb the pick order', () => {
    const editor = editor3x3();
    editor.placePhoto(cell(0, 0), photo('first'));
    editor.placePhoto(cell(1, 1), photo('second'));

    editor.merge(cell(0, 0), cell(0, 1));
    editor.moveOrSwapPhoto(cell(1, 1), cell(2, 2));

    assert.deepStrictEqual(editor.photoUrisInPickOrder(), ['first', 'second']);
  });

  test('a restored collage falls back to reading order', () => {
    const restored = new CollageState(
      GridPartition.identity(2, 2),
      photosOf([
        [cell(1, 1), photo('bottom-right')],
        [cell(0, 1), photo('top-right')],
      ]),
    );
    const editor = new GridEditor(restored);

    assert.deepStrictEqual(editor.photoUrisInPickOrder(), ['top-right', 'bottom-right']);
  });

  test('resetting the grid forgets the pick order', () => {
    const editor = editor3x3();
    editor.placePhoto(cell(0, 0), photo('a'));
    editor.reset(2, 2);

    assert.deepStrictEqual(editor.photoUrisInPickOrder(), []);
  });

  // endregion

  // region Merging with photos

  test('merge then undo restores the previous grid', () => {
    const editor = editor3x3();
    const original = editor.state;
    const merged = editor.merge(cell(0, 0), cell(1, 0));
    assert.notStrictEqual(merged, null);
    assert.strictEqual(merged?.label(), 'A1–B1');
    assert.ok(editor.canUndo);
    assert.strictEqual(editor.state.partition.regions.length, 8);
    assert.ok(editor.undo());
    assertSameCollage(editor.state, original);
    assert.ok(!editor.canUndo);
  });

  test("merging keeps the anchor tile's photo", () => {
    const editor = editor3x3();
    editor.placePhoto(cell(0, 0), photo('anchor'));
    editor.placePhoto(cell(1, 0), photo('absorbed'));

    editor.merge(cell(0, 0), cell(1, 0));

    assert.strictEqual(editor.state.photoCount, 1);
    assert.strictEqual(uriAt(editor, 0, 0), 'anchor');
    assert.strictEqual(uriAt(editor, 1, 0), 'anchor');
  });

  test('merging from an empty anchor keeps the top-left absorbed photo', () => {
    const editor = editor3x3();
    editor.placePhoto(cell(1, 1), photo('b2'));
    editor.placePhoto(cell(2, 2), photo('c3'));

    editor.merge(cell(1, 0), cell(2, 2));

    assert.strictEqual(editor.state.photoCount, 1);
    assert.strictEqual(uriAt(editor, 1, 0), 'b2');
    assert.strictEqual(uriAt(editor, 2, 2), 'b2');
  });

  test('undo restores the photos a merge dropped', () => {
    const editor = editor3x3();
    editor.placePhoto(cell(1, 1), photo('b2'));
    editor.placePhoto(cell(2, 2), photo('c3'));
    editor.merge(cell(1, 0), cell(2, 2));
    assert.strictEqual(editor.state.photoCount, 1);

    assert.ok(editor.undo());
    assert.strictEqual(editor.state.photoCount, 2);
    assert.strictEqual(uriAt(editor, 1, 1), 'b2');
    assert.strictEqual(uriAt(editor, 2, 2), 'c3');
  });

  test('reset starts a fresh grid and clears history and photos', () => {
    const editor = editor3x3();
    editor.merge(cell(0, 0), cell(2, 2));
    editor.placePhoto(cell(0, 0), photo('a'));
    editor.reset(4, 2);

    assert.strictEqual(editor.state.partition.rows, 4);
    assert.strictEqual(editor.state.partition.cols, 2);
    assert.strictEqual(editor.state.partition.regions.length, 8);
    assert.strictEqual(editor.state.photoCount, 0);
    assert.ok(!editor.canUndo);
  });

  test('history is capped at the configured limit', () => {
    const editor = new GridEditor(3, 3, 2);
    editor.merge(cell(0, 0), cell(1, 0));
    const afterFirst = editor.state;
    editor.merge(cell(1, 1), cell(2, 2));
    const afterSecond = editor.state;
    editor.merge(cell(2, 0), cell(2, 1));
    assert.strictEqual(editor.undoDepth, 2);

    assert.ok(editor.undo());
    assertSameCollage(editor.state, afterSecond);
    assert.ok(editor.undo());
    assertSameCollage(editor.state, afterFirst);
    assert.ok(!editor.canUndo, 'oldest state was dropped');
  });

  test('restore replaces the collage without leaving history behind', () => {
    const saved = new CollageState(
      requireNotNull(GridPartition.identity(3, 3).merge(cell(0, 0), cell(2, 2))),
      photosOf([[cell(0, 0), photo('a')]]),
    );

    const editor = editor3x3();
    editor.merge(cell(0, 0), cell(1, 0));
    editor.restore(saved);

    assertSameCollage(editor.state, saved);
    assert.ok(!editor.canUndo);
  });

  // endregion
});
