/**
 * Tests for the ported gesture state machine.
 *
 * These have no Android equivalent: the original gesture tests live inside a View and need a
 * device. That is the point of the port — it turns the one component that *must* be rewritten for
 * the web into something a plain `node --test` run can hold to the same behaviour, including the
 * two behaviours that depend on time rather than on input.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { CanvasGestureMachine, Mode, cellKey } from './canvasGesture.ts';
import type {
  GestureCollageState,
  GestureListener,
  LiveTextFrame,
  PointerInput,
  PointerSample,
} from './canvasGesture.ts';
import { GridPartition, cell, type Cell } from './gridPartition.ts';
import { GridGeometry } from './gridGeometry.ts';
import { CanvasZoom } from './canvasZoom.ts';
import { TextRotationSnapTracker } from './textRotationSnap.ts';
import { normalizeRotation } from './placedPhoto.ts';

const clamp = (value: number, low: number, high: number): number =>
  Math.min(Math.max(value, low), high);

/** Records every callback the machine makes, in order. */
interface Recorder extends GestureListener {
  readonly events: string[];
}

function makeRecorder(): Recorder {
  const events: string[] = [];
  return {
    events,
    onMergeRequested(anchor, target) {
      events.push(`merge ${fmt(anchor)}-${fmt(target)}`);
    },
    onCellTapped(c) {
      events.push(`tap ${fmt(c)}`);
    },
    onPhotoMoved(from, to) {
      events.push(`move ${fmt(from)}-${fmt(to)}`);
    },
    onPhotoFramed(tile, scale, rotationDeg, offsetX, offsetY) {
      events.push(
        `frame ${fmt(tile)} s=${round(scale)} r=${round(rotationDeg)} ` +
          `x=${round(offsetX)} y=${round(offsetY)}`,
      );
    },
    onPhotoLongPressed(tile) {
      events.push(`longpress-photo ${fmt(tile)}`);
    },
    onTextBoxFramed(id, centerX, centerY, width, height, rotationDeg) {
      events.push(
        `text ${id} cx=${round(centerX)} cy=${round(centerY)} ` +
          `w=${round(width)} h=${round(height)} r=${round(rotationDeg)}`,
      );
    },
    onTextLongPressed(id) {
      events.push(`longpress-text ${id}`);
    },
  };
}

const round = (value: number): number => Math.round(value * 1000) / 1000;
const fmt = (c: Cell): string => `${c.row},${c.col}`;

/** A CollageState stand-in: real GridPartition, one photo per tile origin given. */
function makeState(
  rows: number,
  cols: number,
  photos: ReadonlyArray<readonly [Cell, { scale: number; rotationDeg: number; offsetX: number; offsetY: number }]> = [],
  texts: GestureCollageState['texts'] = [],
): GestureCollageState {
  const partition = GridPartition.identity(rows, cols);
  const photoMap = new Map<string, { scale: number; rotationDeg: number; offsetX: number; offsetY: number }>();
  for (const [origin, framing] of photos) photoMap.set(cellKey(origin), framing);
  return {
    partition,
    photos: photoMap,
    texts,
    tileOriginOf(c) {
      return partition.regionAt(c.row, c.col).origin;
    },
  };
}

interface Harness {
  readonly machine: CanvasGestureMachine;
  readonly partition: GridPartition;
  readonly recorder: Recorder;
  readonly textFrames: LiveTextFrame[];
  readonly zooms: CanvasZoom[];
  down(id: number, x: number, y: number, timeMs: number): boolean;
  move(id: number, x: number, y: number, timeMs: number): boolean;
  up(id: number, x: number, y: number, timeMs: number): boolean;
  /** pointerdown with extra pointers already held. */
  downExtra(down: readonly PointerSample[], next: PointerSample, timeMs: number): boolean;
  moveMany(down: readonly PointerSample[], timeMs: number): boolean;
  upMany(down: readonly PointerSample[], lifted: PointerSample, timeMs: number): boolean;
}

function harness(options: {
  rows?: number;
  cols?: number;
  viewportWidth?: number;
  viewportHeight?: number;
  photos?: ReadonlyArray<readonly [Cell, { scale: number; rotationDeg: number; offsetX: number; offsetY: number }]>;
  texts?: GestureCollageState['texts'];
  zoom?: CanvasZoom;
} = {}): Harness {
  const rows = options.rows ?? 2;
  const cols = options.cols ?? 2;
  const viewportWidth = options.viewportWidth ?? 400;
  const viewportHeight = options.viewportHeight ?? 400;
  const state = makeState(rows, cols, options.photos ?? [], options.texts ?? []);
  const recorder = makeRecorder();
  const textFrames: LiveTextFrame[] = [];
  const zooms: CanvasZoom[] = [];
  const held = new Map<number, PointerSample>();

  const machine = new CanvasGestureMachine({
    geometry: () => new GridGeometry(viewportWidth, viewportHeight, rows, cols, 0),
    state: () => state,
    viewport: () => ({ width: viewportWidth, height: viewportHeight }),
    listener: recorder,
    zoom: options.zoom ?? CanvasZoom.identity(),
    identityZoom: () => CanvasZoom.identity(),
    snap: new TextRotationSnapTracker(),
    normalizeRotation,
    clamp,
    onZoomChange: (zoom) => zooms.push(zoom as CanvasZoom),
  });

  const pointer = (id: number, x: number, y: number): PointerSample => ({ id, x, y });

  const feed = (input: PointerInput): boolean => machine.handle(input);

  return {
    machine,
    partition: state.partition as GridPartition,
    recorder,
    textFrames,
    zooms,
    down(id, x, y, timeMs) {
      const p = pointer(id, x, y);
      held.set(id, p);
      return feed({ kind: 'down', pointer: p, pointers: [...held.values()], timeMs });
    },
    move(id, x, y, timeMs) {
      const p = pointer(id, x, y);
      if (held.has(id)) held.set(id, p);
      return feed({ kind: 'move', pointer: p, pointers: [...held.values()], timeMs });
    },
    up(id, x, y, timeMs) {
      const p = pointer(id, x, y);
      const all = [...held.values()].map((q) => (q.id === id ? p : q));
      if (!all.some((q) => q.id === id)) all.push(p);
      held.delete(id);
      // `pointers` still includes the lifting pointer, exactly as MotionEvent does.
      return feed({ kind: 'up', pointer: p, pointers: all, timeMs });
    },
    downExtra(downList, next, timeMs) {
      for (const p of downList) held.set(p.id, p);
      held.set(next.id, next);
      return feed({ kind: 'down', pointer: next, pointers: [...held.values()], timeMs });
    },
    moveMany(list, timeMs) {
      for (const p of list) held.set(p.id, p);
      const first = list[0];
      if (first === undefined) throw new Error('need at least one pointer');
      return feed({ kind: 'move', pointer: first, pointers: [...held.values()], timeMs });
    },
    upMany(list, lifted, timeMs) {
      for (const p of list) held.set(p.id, p);
      held.set(lifted.id, lifted);
      const all = [...held.values()];
      held.delete(lifted.id);
      return feed({ kind: 'up', pointer: lifted, pointers: all, timeMs });
    },
  };
}

const photo = { scale: 1, rotationDeg: 0, offsetX: 0, offsetY: 0 };

describe('taps', () => {
  test('a tap on an empty tile reports the cell and nothing else', () => {
    const h = harness();
    h.down(1, 50, 50, 0);
    h.up(1, 50, 50, 40);
    assert.deepEqual(h.recorder.events, ['tap 0,0']);
  });

  test('a tap on a photo tile reports the cell rather than a move', () => {
    const h = harness({ photos: [[cell(0, 0), photo]] });
    h.down(1, 50, 50, 0);
    h.up(1, 50, 50, 40);
    assert.deepEqual(h.recorder.events, ['tap 0,0']);
  });

  test('a touch that starts outside the grid is not consumed, so the page can still scroll', () => {
    // 400x800 viewport on a 2x2 grid: the grid is a 400x400 square centred vertically.
    const h = harness({ viewportHeight: 800 });
    assert.equal(h.down(1, 200, 50, 0), false);
  });
});

describe('merging', () => {
  test('dragging between empty tiles requests a merge of exactly those two cells', () => {
    const h = harness();
    h.down(1, 50, 50, 0);
    h.move(1, 260, 260, 30);
    h.up(1, 260, 260, 60);
    assert.deepEqual(h.recorder.events, ['merge 0,0-1,1']);
  });

  test('the frame reports the anchor cell a merge preview is drawn from', () => {
    // The renderer needs the anchor *cell*, not just the tile origin: the preview is the rectangle
    // between the two. Reporting only the finger's cell highlighted a single tile.
    const h = harness();
    h.down(1, 50, 50, 0);
    h.move(1, 260, 260, 30);
    const frame = h.machine.frame();
    assert.deepEqual(frame.anchorCell, cell(0, 0));
    assert.deepEqual(frame.mergeTarget, cell(1, 1));
    // resolveSelection of the two is what the highlight must cover.
    const preview = h.partition.resolveSelection(frame.anchorCell as Cell, frame.mergeTarget as Cell);
    assert.notEqual(preview, null);
    assert.equal(preview?.rowSpan, 2);
    assert.equal(preview?.colSpan, 2);
  });

  test('the drag preview follows the finger and clamps at the grid edge', () => {
    const h = harness();
    h.down(1, 50, 50, 0);
    h.move(1, 260, 60, 30);
    assert.equal(h.machine.getMode(), Mode.Merge);
    assert.deepEqual(h.machine.frame().mergeTarget, cell(0, 1));
    // Sliding far past the last cell still selects the edge cell instead of losing the gesture.
    h.move(1, 5000, 5000, 60);
    assert.deepEqual(h.machine.frame().mergeTarget, cell(1, 1));
  });

  test('a drag released back on the starting cell merges nothing', () => {
    const h = harness();
    h.down(1, 50, 50, 0);
    // Past the touch slop, so this is genuinely a drag and not still a tap candidate.
    h.move(1, 120, 120, 30);
    assert.equal(h.machine.getMode(), Mode.Merge);
    h.move(1, 50, 50, 60);
    h.up(1, 50, 50, 90);
    assert.deepEqual(h.recorder.events, []);
  });

  test('a sub-slop wobble is still a tap, which is what opens the picker', () => {
    const h = harness();
    h.down(1, 50, 50, 0);
    h.move(1, 55, 55, 30);
    h.up(1, 55, 55, 60);
    assert.deepEqual(h.recorder.events, ['tap 0,0']);
  });
});

describe('photos', () => {
  test('dragging inside a photo tile repositions it by a fraction of the tile', () => {
    const h = harness({ photos: [[cell(0, 0), photo]] });
    h.down(1, 50, 50, 0);
    h.move(1, 100, 100, 30);
    h.up(1, 100, 100, 60);
    // 50 px of a 200 px tile is a quarter of the tile in each axis.
    assert.deepEqual(h.recorder.events, ['frame 0,0 s=1 r=0 x=0.25 y=0.25']);
  });

  test('a reposition reports its live offset while the finger is still down', () => {
    // The regression this test exists for: the frame reported the pinch framing only, so a
    // one-finger reposition had no live offset to draw and the photo sat still until release.
    const h = harness({ photos: [[cell(0, 0), photo]] });
    h.down(1, 50, 50, 0);
    h.move(1, 100, 100, 30);
    const frame = h.machine.frame();
    assert.equal(frame.mode, Mode.PhotoDrag);
    assert.notEqual(frame.liveOffset, null, 'a reposition must expose a live offset to draw');
    assert.deepEqual(frame.liveOffset?.tile, cell(0, 0));
    assert.equal(round(frame.liveOffset?.offsetX ?? 0), 0.25);
    // It is a reposition, not a pinch: livePhoto must stay null so the renderer cannot apply both.
    assert.equal(frame.livePhoto, null);
  });

  test('a drag that leaves the tile carries the photo instead of repositioning it', () => {
    const h = harness({ photos: [[cell(0, 0), photo]] });
    h.down(1, 50, 50, 0);
    h.move(1, 250, 250, 30);
    const frame = h.machine.frame();
    assert.equal(frame.mode, Mode.PhotoDrag);
    assert.deepEqual(frame.photoTarget, cell(1, 1));
    // On another tile the source keeps its stored framing and a ghost follows the finger.
    assert.equal(frame.liveOffset, null);
    assert.deepEqual(frame.anchorTile, cell(0, 0));
    assert.notEqual(frame.ghost, null);
  });

  test('the live offset disappears once the gesture ends', () => {
    const h = harness({ photos: [[cell(0, 0), photo]] });
    h.down(1, 50, 50, 0);
    h.move(1, 100, 100, 30);
    h.up(1, 100, 100, 60);
    assert.equal(h.machine.frame().liveOffset, null);
  });

  test('the reposition is clamped so a photo can never be dragged out of its tile', () => {
    const h = harness({ photos: [[cell(0, 0), photo]] });
    h.down(1, 50, 50, 0);
    h.move(1, 195, 195, 30);
    h.up(1, 195, 195, 60);
    assert.deepEqual(h.recorder.events, ['frame 0,0 s=1 r=0 x=0.5 y=0.5']);
  });

  test('dragging a photo onto another tile moves it there', () => {
    const h = harness({ photos: [[cell(0, 0), photo]] });
    h.down(1, 50, 50, 0);
    h.move(1, 250, 250, 30);
    h.up(1, 250, 250, 60);
    assert.deepEqual(h.recorder.events, ['move 0,0-1,1']);
  });

  test('a two-finger pinch reports the scale the zoom reached', () => {
    const h = harness({ photos: [[cell(0, 0), photo]] });
    h.down(1, 50, 50, 0);
    // Fingers 100 px apart, then 200 px apart: a factor of two.
    h.downExtra([{ id: 1, x: 50, y: 50 }], { id: 2, x: 150, y: 50 }, 10);
    assert.equal(h.machine.getMode(), Mode.PhotoTransform);
    h.moveMany([{ id: 1, x: 50, y: 50 }, { id: 2, x: 250, y: 50 }], 30);
    assert.equal(h.machine.frame().livePhoto?.scale, 2);
    h.upMany([{ id: 1, x: 50, y: 50 }, { id: 2, x: 250, y: 50 }], { id: 2, x: 250, y: 50 }, 60);
    assert.deepEqual(h.recorder.events, ['frame 0,0 s=2 r=0 x=0 y=0']);
  });

  test('twisting two fingers rotates the photo', () => {
    const h = harness({ photos: [[cell(0, 0), photo]] });
    h.down(1, 50, 50, 0);
    h.downExtra([{ id: 1, x: 50, y: 50 }], { id: 2, x: 150, y: 50 }, 10);
    // Quarter turn: the second finger moves from due east to due south of the first.
    h.moveMany([{ id: 1, x: 50, y: 50 }, { id: 2, x: 50, y: 150 }], 30);
    h.upMany([{ id: 1, x: 50, y: 50 }, { id: 2, x: 50, y: 150 }], { id: 2, x: 50, y: 150 }, 60);
    assert.deepEqual(h.recorder.events, ['frame 0,0 s=1 r=90 x=0 y=0']);
  });

  test('a resting finger deletes the photo only once the hold actually elapses', () => {
    const h = harness({ photos: [[cell(0, 0), photo]] });
    h.down(1, 50, 50, 1000);
    assert.equal(h.machine.nextTimerAt(1000), 1500);
    // A still finger sends no events, so time has to be advanced explicitly.
    h.machine.advance(1499);
    assert.deepEqual(h.recorder.events, []);
    h.machine.advance(1500);
    assert.deepEqual(h.recorder.events, ['longpress-photo 0,0']);
  });

  test('moving before the hold completes cancels the long press', () => {
    const h = harness({ photos: [[cell(0, 0), photo]] });
    h.down(1, 50, 50, 1000);
    h.move(1, 60, 60, 1200);
    h.machine.advance(5000);
    assert.equal(h.recorder.events.includes('longpress-photo 0,0'), false);
  });
});

describe('canvas zoom', () => {
  test('at 100% a pan cannot move the grid off screen', () => {
    const h = harness();
    h.machine.setZoomMode(true);
    h.down(1, 200, 200, 0);
    h.move(1, 100, 100, 30);
    assert.equal(h.machine.getZoom().offsetX, 0);
  });

  test('when magnified, one finger pans the canvas', () => {
    const h = harness({ zoom: new CanvasZoom(2, 0, 0).clamped(400, 400) });
    h.machine.setZoomMode(true);
    h.down(1, 200, 200, 0);
    h.move(1, 150, 150, 30);
    assert.equal(h.machine.getZoom().offsetX, -50);
    assert.equal(h.machine.getZoom().offsetY, -50);
  });

  test('two fingers pinch the canvas and the focus point stays anchored', () => {
    const h = harness();
    h.machine.setZoomMode(true);
    h.down(1, 150, 200, 0);
    h.downExtra([{ id: 1, x: 150, y: 200 }], { id: 2, x: 250, y: 200 }, 10);
    h.moveMany([{ id: 1, x: 100, y: 200 }, { id: 2, x: 300, y: 200 }], 30);
    // 100 px apart to 200 px apart: double. The grid point under the focus stays under it.
    assert.equal(h.machine.getZoom().scale, 2);
    assert.equal(h.machine.getZoom().gridXOf(200), 200);
  });

  test('a double tap snaps the canvas back to 100%', () => {
    const h = harness({ zoom: new CanvasZoom(2, -100, -100).clamped(400, 400) });
    h.machine.setZoomMode(true);
    h.down(1, 200, 200, 0);
    h.up(1, 200, 200, 10);
    assert.equal(h.machine.getZoom().scale, 2);
    h.down(1, 200, 200, 200);
    h.up(1, 200, 200, 210);
    assert.equal(h.machine.getZoom().scale, 1);
  });
});

describe('text boxes', () => {
  const box = {
    id: 7,
    centerX: 0.5,
    centerY: 0.5,
    width: 0.4,
    height: 0.2,
    rotationDeg: 0,
  };

  test('text above the grid wins the touch from the tiles beneath it', () => {
    const h = harness({ texts: [box] });
    h.down(1, 200, 200, 0);
    assert.equal(h.machine.getMode(), Mode.TextCandidate);
    h.up(1, 200, 200, 40);
    // A plain tap on a box does nothing; its long press opens the menu.
    assert.deepEqual(h.recorder.events, []);
  });

  test('one finger moves a box, and the move is committed as one undoable change', () => {
    const h = harness({ texts: [box] });
    h.down(1, 200, 200, 0);
    h.move(1, 240, 220, 30);
    h.up(1, 240, 220, 60);
    // 40 px of a 400 px grid is a tenth; the size is untouched.
    assert.deepEqual(h.recorder.events, ['text 7 cx=0.6 cy=0.55 w=0.4 h=0.2 r=0']);
  });

  test('two fingers scale and twist the box', () => {
    const h = harness({ texts: [box] });
    h.down(1, 200, 200, 0);
    h.downExtra([{ id: 1, x: 200, y: 200 }], { id: 2, x: 300, y: 200 }, 10);
    h.moveMany([{ id: 1, x: 200, y: 200 }, { id: 2, x: 200, y: 300 }], 30);
    h.upMany([{ id: 1, x: 200, y: 200 }, { id: 2, x: 200, y: 300 }], { id: 2, x: 200, y: 300 }, 60);
    assert.deepEqual(h.recorder.events, ['text 7 cx=0.5 cy=0.5 w=0.4 h=0.2 r=90']);
  });

  /**
   * The behaviour that justifies the whole timer contract: a rotation held near a cardinal clicks
   * onto it after one second, and a finger held still produces no events at all, so only an
   * explicit `advance` can make it happen.
   */
  test('a rotation held near square snaps onto it after a second, and not before', () => {
    const h = harness({ texts: [box] });
    h.down(1, 200, 200, 0);
    h.downExtra([{ id: 1, x: 200, y: 200 }], { id: 2, x: 300, y: 200 }, 10);

    // A twist of about 2.9 degrees: within the 5-degree window, so it is a snap candidate.
    const endpoint = { id: 2, x: 299.6, y: 205 };
    h.moveMany([{ id: 1, x: 200, y: 200 }, endpoint], 100);
    const raw = h.machine.frame().liveText?.rotationDeg ?? 0;
    assert.ok(Math.abs(raw) > 2 && Math.abs(raw) < 5, `expected a small live rotation, got ${raw}`);
    assert.notEqual(raw, 0, 'the box must not snap the instant it enters the window');

    h.machine.advance(600);
    assert.notEqual(h.machine.frame().liveText?.rotationDeg, 0, 'half a second is not enough');

    h.machine.advance(1100);
    assert.equal(h.machine.frame().liveText?.rotationDeg, 0, 'the hold should have completed');

    h.upMany([{ id: 1, x: 200, y: 200 }, endpoint], endpoint, 1200);
    const committed = h.recorder.events.at(-1) ?? '';
    assert.match(committed, /r=0$/);
  });

  test('a long press on a box opens its menu without moving it', () => {
    const h = harness({ texts: [box] });
    h.down(1, 200, 200, 0);
    h.machine.advance(500);
    assert.deepEqual(h.recorder.events, ['longpress-text 7']);
  });
});
