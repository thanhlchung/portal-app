// Port of com.collagemaker.app.grid.TextBoxGeometryTest (JUnit -> node:test).
//
// Test names, intent and assertions are the Kotlin originals. JUnit's
// `assertEquals(expected, actual, delta)` becomes a tolerant `Math.abs(expected - actual) <= delta`
// check, because the Kotlin values are 32-bit Floats and these are 64-bit doubles.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { TextBox } from './textBox.ts';
import { TextBoxGeometry } from './textBoxGeometry.ts';

/** JUnit `assertEquals(expected, actual, delta)` — inclusive tolerance, as JUnit's is. */
function assertEquals(expected: number, actual: number, delta: number): void {
  assert.ok(
    Math.abs(expected - actual) <= delta,
    `expected ${expected} +/- ${delta} but was ${actual}`,
  );
}

interface BoxArgs {
  readonly centerX?: number;
  readonly centerY?: number;
  readonly width?: number;
  readonly height?: number;
  readonly rotation?: number;
  readonly id?: number;
}

/** The test's `box(...)` helper: the same defaults, the same ARGB colours. */
function box(
  { centerX = 0.5, centerY = 0.5, width = 0.5, height = 0.25, rotation = 0, id = 1 }: BoxArgs = {},
): TextBox {
  return new TextBox({
    id,
    text: 'text',
    centerX,
    centerY,
    width,
    height,
    rotationDeg: rotation,
    // 0xFF000000.toInt() and 0xFFFFFFFF.toInt(): signed int32, as Android stores them.
    textColor: 0xff000000 | 0,
    backgroundColor: 0xffffffff | 0,
    borderColor: 0xff000000 | 0,
  });
}

// Grid area: 1000 x 800 at origin.
const gridLeft = 0;
const gridTop = 0;
const gridWidth = 1000;
const gridHeight = 800;

describe('TextBoxGeometryTest', () => {
  test('a box is placed from its fractions', () => {
    const rect = TextBoxGeometry.rect(box(), gridLeft, gridTop, gridWidth, gridHeight);
    assertEquals(500, rect.centerX, 0.01);
    assertEquals(400, rect.centerY, 0.01);
    assertEquals(500, rect.width, 0.01);
    assertEquals(200, rect.height, 0.01);
    assertEquals(250, rect.left, 0.01);
    assertEquals(750, rect.right, 0.01);
  });

  test('the grid origin offsets the box', () => {
    const rect = TextBoxGeometry.rect(box({ centerX: 0, centerY: 0 }), 100, 50, 1000, 800);
    assertEquals(100, rect.centerX, 0.01);
    assertEquals(50, rect.centerY, 0.01);
  });

  test('hit testing respects the box bounds', () => {
    const b = box();
    assert.ok(TextBoxGeometry.contains(b, gridLeft, gridTop, gridWidth, gridHeight, 500, 400));
    // Inside horizontally, near the top edge.
    assert.ok(TextBoxGeometry.contains(b, gridLeft, gridTop, gridWidth, gridHeight, 500, 305));
    // Just outside the left and top edges.
    assert.ok(!TextBoxGeometry.contains(b, gridLeft, gridTop, gridWidth, gridHeight, 240, 400));
    assert.ok(!TextBoxGeometry.contains(b, gridLeft, gridTop, gridWidth, gridHeight, 500, 290));
  });

  test('rotation is taken into account', () => {
    const b = box({ width: 0.4, height: 0.1, rotation: 90 });
    // A long thin box rotated 90 degrees is tall, not wide.
    const widePoint = { first: 500 + 150, second: 400 };
    const tallPoint = { first: 500, second: 400 + 150 };
    assert.ok(
      !TextBoxGeometry.contains(
        b, gridLeft, gridTop, gridWidth, gridHeight, widePoint.first, widePoint.second,
      ),
    );
    assert.ok(
      TextBoxGeometry.contains(
        b, gridLeft, gridTop, gridWidth, gridHeight, tallPoint.first, tallPoint.second,
      ),
    );
  });

  test('a box rotated by 180 degrees still contains its centre', () => {
    const b = box({ rotation: 180 });
    assert.ok(TextBoxGeometry.contains(b, gridLeft, gridTop, gridWidth, gridHeight, 500, 400));
  });

  test('the topmost box wins the hit', () => {
    const lower = box({ id: 1 });
    const upper = box({ id: 2 });
    const hit = TextBoxGeometry.hitTest(
      [lower, upper], gridLeft, gridTop, gridWidth, gridHeight, 500, 400,
    );
    assert.strictEqual(hit?.id, 2);

    // Disjoint boxes: only the one under the point is returned.
    const left = box({ centerX: 0.2, id: 3 });
    const right = box({ centerX: 0.8, id: 4 });
    const leftHit = TextBoxGeometry.hitTest(
      [left, right], gridLeft, gridTop, gridWidth, gridHeight, 200, 400,
    );
    assert.strictEqual(leftHit?.id, 3);
    assert.strictEqual(
      TextBoxGeometry.hitTest(
        [left, right], gridLeft, gridTop, gridWidth, gridHeight, 500, 50,
      ),
      null,
    );
  });

  test('framing is clamped into its legal range', () => {
    const b = box();
    const clamped = b.withFraming({
      centerX: 5,
      centerY: -5,
      width: 99,
      height: 0,
      rotationDeg: 400,
    });
    assertEquals(TextBox.MAX_CENTER, clamped.centerX, 0.0001);
    assertEquals(TextBox.MIN_CENTER, clamped.centerY, 0.0001);
    assertEquals(TextBox.MAX_SIZE, clamped.width, 0.0001);
    assertEquals(TextBox.MIN_SIZE, clamped.height, 0.0001);
    assertEquals(40, clamped.rotationDeg, 0.0001);
  });
});
