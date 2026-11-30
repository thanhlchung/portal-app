// Port of com.collagemaker.app.grid.CanvasZoomTest (Android app: collage-maker), JUnit ->
// node:test. Same test names, same assertions, same tolerances.
//
// The Kotlin test does its own arithmetic in `Float`; the helpers below fround the same values so
// the test measures the port the way the JVM test measured the original.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { CanvasZoom } from './canvasZoom.ts';

/** Float round-trip helper: `Math.fround` is the port's stand-in for Kotlin `Float`. */
const f = Math.fround;

/** JUnit `assertEquals(expectedFloat, actualFloat, delta)`: |expected - actual| <= delta. */
function near(actual: number, expected: number, delta = 1e-6): void {
  assert.ok(
    Math.abs(expected - actual) <= delta,
    `expected ${expected} +/- ${delta}, got ${actual}`,
  );
}

/** Canvas zoom/pan maths: anchoring, clamping and the grid/screen coordinate mapping. */
describe('CanvasZoomTest', () => {
  const width = f(1000);
  const height = f(800);

  test('identity maps grid and screen one to one', () => {
    const zoom = CanvasZoom.identity();
    near(zoom.scale, 1, 0.0001);
    near(zoom.offsetX, 0, 0.0001);
    near(zoom.offsetY, 0, 0.0001);
    near(zoom.gridXOf(123), 123, 0.0001);
    near(zoom.gridYOf(456), 456, 0.0001);
  });

  test('grid to screen mapping round trips', () => {
    const zoom = CanvasZoom.identity().zoomAround(2.5, 300, 200, width, height);
    for (const gridX of [0, 120, 640, 999]) {
      const screenX = f(zoom.offsetX + f(gridX * zoom.scale));
      near(zoom.gridXOf(screenX), gridX, 0.01);
    }
  });

  test('panning is refused when unzoomed', () => {
    const zoom = CanvasZoom.identity().panBy(120, -80, width, height);
    near(zoom.offsetX, 0, 0.0001);
    near(zoom.offsetY, 0, 0.0001);
  });

  test('panning moves within the content bounds', () => {
    const zoomed = CanvasZoom.identity().zoomAround(2, 0, 0, width, height);
    // Pulling right/down past the start clamps to zero.
    const clamped = zoomed.panBy(500, 500, width, height);
    near(clamped.offsetX, 0, 0.0001);
    near(clamped.offsetY, 0, 0.0001);

    // Pulling the rest of the way shows the far edge of the content.
    const far = zoomed.panBy(-5000, -5000, width, height);
    near(far.offsetX, -1000, 0.0001);
    near(far.offsetY, -800, 0.0001);

    const middle = zoomed.panBy(-200, -100, width, height);
    near(middle.offsetX, -200, 0.0001);
    near(middle.offsetY, -100, 0.0001);
  });

  test('zooming keeps the grid point under the focus', () => {
    const focusX = f(420);
    const focusY = f(260);
    const before = CanvasZoom.identity();
    const gridX = before.gridXOf(focusX);
    const gridY = before.gridYOf(focusY);

    const after = before.zoomAround(3, focusX, focusY, width, height);
    near(after.scale, 3, 0.0001);
    near(after.gridXOf(focusX), gridX, 0.01);
    near(after.gridYOf(focusY), gridY, 0.01);
  });

  test('zoom is clamped to the allowed range', () => {
    near(CanvasZoom.identity().zoomAround(99, 0, 0, width, height).scale, CanvasZoom.MAX_SCALE, 0.0001);
    near(CanvasZoom.identity().zoomAround(0.1, 0, 0, width, height).scale, CanvasZoom.MIN_SCALE, 0.0001);
  });

  test('scaleAnchored pins a grid point to a moving screen point', () => {
    const start = CanvasZoom.identity();
    const gridX = start.gridXOf(200);
    const gridY = start.gridYOf(150);

    // Second pinch frame: focus has drifted and the scale doubled.
    const moved = start.scaleAnchored(2, gridX, gridY, 260, 190, width, height);
    near(moved.scale, 2, 0.0001);
    near(moved.gridXOf(260), gridX, 0.01);
    near(moved.gridYOf(190), gridY, 0.01);
  });

  test('zooming in and back out returns to the identity', () => {
    const zoomed = CanvasZoom.identity()
      .zoomAround(4, 250, 400, width, height)
      .zoomAround(1, 250, 400, width, height);
    near(zoomed.scale, 1, 0.0001);
    assert.ok(Math.abs(zoomed.offsetX) < 0.01);
    assert.ok(Math.abs(zoomed.offsetY) < 0.01);
  });

  test('a view width of zero cannot produce a bad offset', () => {
    const zoom = CanvasZoom.identity().zoomAround(2, 10, 10, 0, 0);
    assert.ok(zoom.offsetX <= 0);
    assert.ok(zoom.offsetY <= 0);
  });
});
