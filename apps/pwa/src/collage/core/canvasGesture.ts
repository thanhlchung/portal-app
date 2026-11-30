/**
 * The canvas gesture state machine, ported from `GridCanvasView`'s touch handling.
 *
 * The Android original mixes three concerns inside `onTouchEvent`: reading `MotionEvent`, keeping
 * per-gesture state, and drawing. This port keeps only the second — it is a **pure reducer over
 * pointer samples**. It never touches a DOM node, a canvas, or a timer; time is passed in, and the
 * caller is told when to call back via [nextTimerAt]. That is exactly the shape the Kotlin
 * `TextRotationSnapTracker` already uses, and it is what makes the one part of the web port that
 * genuinely has to be rewritten testable without a browser.
 *
 * Two web-platform consequences shaped the interface:
 *
 * - **Pointer Events deliver one pointer per event**, whereas `MotionEvent` carries every pointer
 *   in one call. The port therefore takes `(the pointer that changed, every pointer currently
 *   down)` — which reproduces `ACTION_DOWN` / `ACTION_POINTER_DOWN` / `ACTION_UP` /
 *   `ACTION_POINTER_UP` from the count, and stays closer to `MotionEvent` than a raw
 *   one-pointer-at-a-time API would.
 * - **Haptics are optional.** `navigator.vibrate` exists on Android Chrome and not on iOS Safari,
 *   so every haptic in the original becomes a callback the host may implement or drop.
 */

import { type Cell } from './gridPartition.ts';

/** The framing fields of a `PlacedPhoto` this machine needs. */
export interface PhotoFraming {
  readonly scale: number;
  readonly rotationDeg: number;
  readonly offsetX: number;
  readonly offsetY: number;
}

/** The text-box fields this machine needs. */
export interface GestureTextBox {
  readonly id: number;
  readonly centerX: number;
  readonly centerY: number;
  readonly width: number;
  readonly height: number;
  readonly rotationDeg: number;
}

/** The slice of `CollageState` the gesture machine reads. */
export interface GestureCollageState {
  readonly partition: {
    regionAt(row: number, col: number): {
      readonly row: number;
      readonly col: number;
      readonly rowSpan: number;
      readonly colSpan: number;
    };
  };
  /** Photos keyed by tile origin. Key via [cellKey]. */
  readonly photos: ReadonlyMap<string, PhotoFraming>;
  readonly texts: readonly GestureTextBox[];
  tileOriginOf(cell: Cell): Cell;
}

/** How a tile or photo is addressed in a map, since JS keys compare by identity. */
export function cellKey(cell: Cell): string {
  return `${cell.row},${cell.col}`;
}

/** Where the grid sits inside the viewport: what the Android `GridGeometry` provides. */
export interface GeometryLike {
  readonly cellSize: number;
  readonly gridLeft: number;
  readonly gridTop: number;
  readonly gridWidth: number;
  readonly gridHeight: number;
  readonly isUsable: boolean;
  cellAt(x: number, y: number): Cell | null;
  cellAtClamped(x: number, y: number): Cell;
}

/** Canvas magnification. Structural copy of `CanvasZoom`'s behaviour. */
export interface ZoomLike {
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
  gridXOf(screenX: number): number;
  gridYOf(screenY: number): number;
  panBy(dx: number, dy: number, viewWidth: number, viewHeight: number): ZoomLike;
  zoomAround(
    newScale: number,
    focusX: number,
    focusY: number,
    viewWidth: number,
    viewHeight: number,
  ): ZoomLike;
  scaleAnchored(
    newScale: number,
    gridX: number,
    gridY: number,
    screenX: number,
    screenY: number,
    viewWidth: number,
    viewHeight: number,
  ): ZoomLike;
}

/** Everything the machine reports back — the Android `GridCanvasView.Listener`. */
export interface GestureListener {
  onMergeRequested(anchor: Cell, target: Cell): void;
  onCellTapped(cell: Cell): void;
  onPhotoMoved(from: Cell, to: Cell): void;
  onPhotoFramed(
    tile: Cell,
    scale: number,
    rotationDeg: number,
    offsetX: number,
    offsetY: number,
  ): void;
  onPhotoLongPressed(tile: Cell): void;
  onTextBoxFramed(
    id: number,
    centerX: number,
    centerY: number,
    width: number,
    height: number,
    rotationDeg: number,
  ): void;
  onTextLongPressed(id: number): void;
}

/** One pointer, as delivered by `PointerEvent`. */
export interface PointerSample {
  readonly id: number;
  readonly x: number;
  readonly y: number;
}

/** A gesture input in `MotionEvent` terms. */
export interface PointerInput {
  /** `down` = ACTION_DOWN or ACTION_POINTER_DOWN, decided by `pointers.length`. */
  readonly kind: 'down' | 'move' | 'up' | 'cancel';
  /** The pointer this event is about. */
  readonly pointer: PointerSample;
  /**
   * Every pointer this event concerns, in the order they went down.
   *
   * On an `up` this still includes the pointer that is lifting, exactly as `MotionEvent`'s
   * `getPointerCount()` does for ACTION_POINTER_UP — which is what lets the count distinguish a
   * one-finger lift (ACTION_UP) from a two-finger one (ACTION_POINTER_UP).
   */
  readonly pointers: readonly PointerSample[];
  readonly timeMs: number;
}

export const Mode = {
  None: 'None',
  MergeCandidate: 'MergeCandidate',
  Merge: 'Merge',
  PhotoCandidate: 'PhotoCandidate',
  PhotoDrag: 'PhotoDrag',
  PhotoTransform: 'PhotoTransform',
  TextCandidate: 'TextCandidate',
  TextMove: 'TextMove',
  TextTransform: 'TextTransform',
  CanvasPan: 'CanvasPan',
  CanvasZoom: 'CanvasZoom',
} as const;

export type Mode = (typeof Mode)[keyof typeof Mode];

/** The live, in-flight framing that drawing must use instead of the stored one. */
export interface LiveTextFrame {
  readonly id: number;
  readonly centerX: number;
  readonly centerY: number;
  readonly width: number;
  readonly height: number;
  readonly rotationDeg: number;
}

export interface LivePhotoFrame {
  readonly tile: Cell;
  readonly scale: number;
  readonly rotationDeg: number;
  readonly offsetX: number;
  readonly offsetY: number;
}

/** The live offset of a photo being repositioned inside its own tile. */
export interface LiveOffsetFrame {
  readonly tile: Cell;
  readonly offsetX: number;
  readonly offsetY: number;
}

/** What the renderer needs beyond the committed state, rebuilt on every read. */
export interface GestureFrame {
  readonly mode: Mode;
  /**
   * The **cell** the gesture started on.
   *
   * Distinct from {@link anchorTile}: a merge preview is the rectangle between the anchor cell and
   * the cell under the finger, so the renderer needs the cell itself. Reporting only the tile
   * origin made the preview highlight the tile under the finger instead of the region the drag
   * would create.
   */
  readonly anchorCell: Cell | null;
  /** The tile the current gesture started on; the tile being carried or reframed. */
  readonly anchorTile: Cell | null;
  readonly mergeTarget: Cell | null;
  readonly photoTarget: Cell | null;
  readonly ghost: { readonly x: number; readonly y: number } | null;
  readonly livePhoto: LivePhotoFrame | null;
  readonly liveText: LiveTextFrame | null;
  /**
   * The live framing of a one-finger reposition.
   *
   * Kept **separate** from {@link livePhoto} because they are different gestures: `livePhoto` is a
   * two-finger pinch/twist on a tile, while this is a drag inside the tile the gesture started on.
   * The Android view tracks them as separate flags (`transforming` and `panning`) for the same
   * reason. Folding them together — or reporting only one — leaves the photo drawn at its stored
   * position until the finger lifts, so the drag appears to do nothing and then jump.
   */
  readonly liveOffset: LiveOffsetFrame | null;
}

/** The rotation-snap tracker, structurally (`TextRotationSnapTracker`). */
export interface SnapTracker {
  update(degrees: number, nowMs: number): number;
  pendingSnapAt(nowMs: number): number | null;
  readonly isSnapped: boolean;
  reset(): void;
}

export interface GestureDeps {
  /** Current viewport geometry; re-read every event, as the view recomputes it on resize. */
  geometry(): GeometryLike;
  /** Current collage state. */
  state(): GestureCollageState;
  /** Viewport size in CSS pixels. */
  viewport(): { readonly width: number; readonly height: number };
  listener: GestureListener;
  /** Starting zoom; the machine owns it from then on. */
  zoom: ZoomLike;
  /** Fresh, reset snap tracker. */
  snap: SnapTracker;
  /** Normalises a rotation into (-180, 180], i.e. `PlacedPhoto.normalizeRotation`. */
  normalizeRotation(degrees: number): number;
  /** Clamps a value, i.e. Kotlin's `coerceIn`. */
  clamp(value: number, low: number, high: number): number;
  /** A fresh, unzoomed, unpanned transform — `CanvasZoom.identity()`. */
  identityZoom(): ZoomLike;
  /** Fired whenever the machine changes the canvas zoom. */
  onZoomChange?(zoom: ZoomLike): void;
  haptic?(kind: 'tap' | 'tick' | 'longPress'): void;
  /** `ViewConfiguration.getScaledTouchSlop()`. */
  touchSlop?: number;
  /** `ViewConfiguration.getLongPressTimeout()`. */
  longPressMs?: number;
  doubleTapMs?: number;
  /** `PlacedPhoto.MIN_SCALE` / `MAX_SCALE` / `MAX_OFFSET`. */
  photoScaleRange?: readonly [number, number];
  maxOffset?: number;
}

const DEFAULT_TOUCH_SLOP = 8;
const DEFAULT_LONG_PRESS_MS = 500;
const DEFAULT_DOUBLE_TAP_MS = 300;
const DEFAULT_SCALE_RANGE: readonly [number, number] = [0.2, 8];
const DEFAULT_MAX_OFFSET = 0.5;


/** `MainActivity` launches the picker through this, so a tap has to be reported, not acted on. */
export class CanvasGestureMachine {
  private readonly deps: GestureDeps;

  private readonly touchSlop: number;
  private readonly longPressMs: number;
  private readonly doubleTapMs: number;
  private readonly minScale: number;
  private readonly maxScale: number;
  private readonly maxOffset: number;

  /** The canvas magnification. Persists after zoom mode is left, exactly as on Android. */
  private zoom: ZoomLike;

  private mode: Mode = Mode.None;
  /** True while the footer's Zoom toggle is on: the canvas pans, tiles do not react. */
  zoomMode = false;

  private activePointerId: number | null = null;
  private anchorCell: Cell | null = null;
  private anchorTile: Cell | null = null;
  private mergeTarget: Cell | null = null;
  private photoTarget: Cell | null = null;

  private downX = 0;
  private downY = 0;
  private downGridX = 0;
  private downGridY = 0;
  private ghostX = 0;
  private ghostY = 0;

  private lastScreenX = 0;
  private lastScreenY = 0;

  private panStartOffsetX = 0;
  private panStartOffsetY = 0;
  private liveOffsetX = 0;
  private liveOffsetY = 0;

  private transformTile: Cell | null = null;
  private liveScale = 1;
  private liveRotation = 0;
  private transformStartDistance = 1;
  private transformStartAngle = 0;
  private transformStartScale = 1;
  private transformStartRotation = 0;

  private pinchStartDistance = 1;
  private pinchStartScale = 1;
  private pinchGridX = 0;
  private pinchGridY = 0;

  private gestureMoved = false;
  private lastTapUpTime: number | null = null;

  private activeTextBoxId: number | null = null;
  private textStartCenterX = 0;
  private textStartCenterY = 0;
  private textStartWidth = 0;
  private textStartHeight = 0;
  private textStartRotation = 0;
  private textStartDistance = 1;
  private textStartAngle = 0;
  private liveTextRotation = 0;
  private liveTextFrame: LiveTextFrame | null = null;

  private longPressDueAt: number | null = null;

  constructor(deps: GestureDeps) {
    this.deps = deps;
    this.zoom = deps.zoom;
    this.touchSlop = deps.touchSlop ?? DEFAULT_TOUCH_SLOP;
    this.longPressMs = deps.longPressMs ?? DEFAULT_LONG_PRESS_MS;
    this.doubleTapMs = deps.doubleTapMs ?? DEFAULT_DOUBLE_TAP_MS;
    const [minScale, maxScale] = deps.photoScaleRange ?? DEFAULT_SCALE_RANGE;
    this.minScale = minScale;
    this.maxScale = maxScale;
    this.maxOffset = deps.maxOffset ?? DEFAULT_MAX_OFFSET;
  }

  /** The footer's Zoom toggle. */
  setZoomMode(enabled: boolean): void {
    this.zoomMode = enabled;
  }

  getZoom(): ZoomLike {
    return this.zoom;
  }

  setZoom(zoom: ZoomLike): void {
    this.zoom = zoom;
    this.deps.onZoomChange?.(zoom);
  }

  getMode(): Mode {
    return this.mode;
  }

  /** What the renderer should draw on top of the committed collage. */
  frame(): GestureFrame {
    const anchor = this.anchorTile;
    const target = this.photoTarget;
    // A drag *within* its own tile repositions the photo; a drag onto another tile carries it, and
    // the source tile keeps its stored framing while the ghost follows the finger.
    const repositioning =
      this.mode === Mode.PhotoDrag &&
      anchor !== null &&
      target !== null &&
      sameCell(target, anchor);
    return {
      mode: this.mode,
      anchorCell: this.anchorCell,
      anchorTile: anchor,
      mergeTarget: this.mergeTarget,
      photoTarget: target,
      ghost: this.mode === Mode.PhotoDrag ? { x: this.ghostX, y: this.ghostY } : null,
      liveOffset:
        repositioning && anchor !== null
          ? { tile: anchor, offsetX: this.liveOffsetX, offsetY: this.liveOffsetY }
          : null,
      livePhoto:
        this.mode === Mode.PhotoTransform && this.transformTile !== null
          ? {
              tile: this.transformTile,
              scale: this.liveScale,
              rotationDeg: this.liveRotation,
              offsetX: this.liveOffsetX,
              offsetY: this.liveOffsetY,
            }
          : null,
      liveText: this.liveTextFrame,
    };
  }

  // region Input

  /**
   * Feeds one pointer event. Returns true when the gesture consumed it — the Android
   * `onTouchEvent` return value that decides whether the browser may scroll the page.
   */
  handle(input: PointerInput): boolean {
    switch (input.kind) {
      case 'down':
        return input.pointers.length <= 1
          ? this.handleDown(input)
          : this.handlePointerDown(input);
      case 'move':
        return this.handleMove(input);
      case 'up':
        return input.pointers.length <= 1 ? this.handleUp(input) : this.handlePointerUp(input);
      case 'cancel':
        this.clearGesture();
        return true;
      default:
        return false;
    }
  }

  private handleDown(input: PointerInput): boolean {
    const geometry = this.deps.geometry();
    if (!geometry.isUsable) return false;

    this.lastScreenX = input.pointer.x;
    this.lastScreenY = input.pointer.y;
    this.gestureMoved = false;

    if (this.zoomMode) {
      // In zoom mode the canvas is what moves; tile and text gestures are paused.
      this.activePointerId = input.pointer.id;
      this.mode = Mode.CanvasPan;
      this.downX = input.pointer.x;
      this.downY = input.pointer.y;
      this.anchorCell = null;
      this.anchorTile = null;
      return true;
    }

    const gridPointX = this.zoom.gridXOf(input.pointer.x);
    const gridPointY = this.zoom.gridYOf(input.pointer.y);

    // Text sits above the grid, so it gets first refusal on the touch.
    const textBox = this.hitTextBox(gridPointX, gridPointY);
    if (textBox !== null) {
      this.activePointerId = input.pointer.id;
      this.activeTextBoxId = textBox.id;
      this.textStartCenterX = textBox.centerX;
      this.textStartCenterY = textBox.centerY;
      this.textStartWidth = textBox.width;
      this.textStartHeight = textBox.height;
      this.textStartRotation = textBox.rotationDeg;
      this.liveTextFrame = {
        id: textBox.id,
        centerX: textBox.centerX,
        centerY: textBox.centerY,
        width: textBox.width,
        height: textBox.height,
        rotationDeg: textBox.rotationDeg,
      };
      this.mode = Mode.TextCandidate;
      this.downX = input.pointer.x;
      this.downY = input.pointer.y;
      this.downGridX = gridPointX;
      this.downGridY = gridPointY;
      this.scheduleLongPress(input.timeMs);
      this.deps.haptic?.('tap');
      return true;
    }

    const cell = geometry.cellAt(gridPointX, gridPointY);
    if (cell === null) return false;

    const state = this.deps.state();
    this.activePointerId = input.pointer.id;
    this.anchorCell = cell;
    this.anchorTile = state.tileOriginOf(cell);
    this.mergeTarget = cell;
    this.photoTarget = this.anchorTile;
    this.downX = input.pointer.x;
    this.downY = input.pointer.y;
    this.downGridX = gridPointX;
    this.downGridY = gridPointY;
    this.ghostX = gridPointX;
    this.ghostY = gridPointY;

    const tile = this.anchorTile;
    const photo = tile === null ? undefined : state.photos.get(cellKey(tile));
    this.mode = photo !== undefined ? Mode.PhotoCandidate : Mode.MergeCandidate;
    this.panStartOffsetX = photo?.offsetX ?? 0;
    this.panStartOffsetY = photo?.offsetY ?? 0;
    this.liveOffsetX = this.panStartOffsetX;
    this.liveOffsetY = this.panStartOffsetY;
    if (photo !== undefined) this.scheduleLongPress(input.timeMs);

    this.deps.haptic?.('tap');
    return true;
  }

  private handlePointerDown(input: PointerInput): boolean {
    this.cancelLongPress();

    if (this.zoomMode) {
      const metrics = twoPointerMetrics(input.pointers);
      if (metrics === null) return true;
      this.mode = Mode.CanvasZoom;
      this.pinchStartDistance = Math.max(metrics.distance, 1);
      this.pinchStartScale = this.zoom.scale;
      this.pinchGridX = this.zoom.gridXOf(centreX(input.pointers));
      this.pinchGridY = this.zoom.gridYOf(centreY(input.pointers));
      this.lastScreenX = centreX(input.pointers);
      this.lastScreenY = centreY(input.pointers);
      return true;
    }

    // A second finger on a text box resizes and rotates that box.
    if (
      this.mode === Mode.TextCandidate ||
      this.mode === Mode.TextMove ||
      this.mode === Mode.TextTransform
    ) {
      const metrics = twoPointerMetrics(input.pointers);
      const frame = this.liveTextFrame;
      if (metrics === null || frame === null) return true;
      this.mode = Mode.TextTransform;
      this.gestureMoved = true;
      this.textStartDistance = Math.max(metrics.distance, 1);
      this.textStartAngle = metrics.angle;
      this.textStartCenterX = frame.centerX;
      this.textStartCenterY = frame.centerY;
      this.textStartWidth = frame.width;
      this.textStartHeight = frame.height;
      this.textStartRotation = frame.rotationDeg;
      this.liveTextRotation = frame.rotationDeg;
      this.deps.snap.reset();
      return true;
    }

    if (this.mode === Mode.PhotoTransform) return true;

    // A second finger turns the gesture into a pinch/twist, but only on a tile with a photo.
    const tile = this.anchorTile;
    if (tile === null) return true;
    const photo = this.deps.state().photos.get(cellKey(tile));
    if (photo === undefined) return true;
    const metrics = twoPointerMetrics(input.pointers);
    if (metrics === null) return true;

    this.mode = Mode.PhotoTransform;
    this.transformTile = tile;
    this.transformStartScale = photo.scale;
    this.transformStartRotation = photo.rotationDeg;
    this.liveScale = photo.scale;
    this.liveRotation = photo.rotationDeg;
    this.liveOffsetX = photo.offsetX;
    this.liveOffsetY = photo.offsetY;
    this.transformStartDistance = Math.max(metrics.distance, 1);
    this.transformStartAngle = metrics.angle;
    this.deps.haptic?.('tap');
    return true;
  }

  private handleMove(input: PointerInput): boolean {
    const geometry = this.deps.geometry();
    const toDegrees = 180 / Math.PI;

    switch (this.mode) {
      case Mode.MergeCandidate:
      case Mode.Merge: {
        const active = this.pointerOf(input);
        if (active === null) return false;
        if (
          this.mode === Mode.MergeCandidate &&
          Math.hypot(active.x - this.downX, active.y - this.downY) > this.touchSlop
        ) {
          this.cancelLongPress();
          this.mode = Mode.Merge;
        }
        if (this.mode === Mode.Merge) {
          this.gestureMoved = true;
          const cell = geometry.cellAtClamped(
            this.zoom.gridXOf(active.x),
            this.zoom.gridYOf(active.y),
          );
          if (!sameCell(cell, this.mergeTarget)) {
            this.mergeTarget = cell;
            this.deps.haptic?.('tick');
          }
        }
        return true;
      }

      case Mode.PhotoCandidate:
      case Mode.PhotoDrag: {
        const active = this.pointerOf(input);
        if (active === null) return false;
        if (
          this.mode === Mode.PhotoCandidate &&
          Math.hypot(active.x - this.downX, active.y - this.downY) > this.touchSlop
        ) {
          this.cancelLongPress();
          this.mode = Mode.PhotoDrag;
        }
        if (this.mode === Mode.PhotoDrag) {
          this.gestureMoved = true;
          const gridPointX = this.zoom.gridXOf(active.x);
          const gridPointY = this.zoom.gridYOf(active.y);
          this.ghostX = gridPointX;
          this.ghostY = gridPointY;
          const state = this.deps.state();
          const hit = geometry.cellAt(gridPointX, gridPointY);
          const target = hit === null ? null : state.tileOriginOf(hit);
          if (!sameCell(target, this.photoTarget)) {
            this.photoTarget = target;
            this.deps.haptic?.('tick');
          }
          const tile = this.anchorTile;
          if (tile !== null && target !== null && sameCell(target, tile)) {
            // Dragging within the tile repositions the photo instead of carrying it.
            const region = state.partition.regionAt(tile.row, tile.col);
            const rectWidth = region.colSpan * geometry.cellSize;
            const rectHeight = region.rowSpan * geometry.cellSize;
            this.liveOffsetX = this.deps.clamp(
              this.panStartOffsetX + (gridPointX - this.downGridX) / rectWidth,
              -this.maxOffset,
              this.maxOffset,
            );
            this.liveOffsetY = this.deps.clamp(
              this.panStartOffsetY + (gridPointY - this.downGridY) / rectHeight,
              -this.maxOffset,
              this.maxOffset,
            );
          }
        }
        return true;
      }

      case Mode.PhotoTransform: {
        const metrics = twoPointerMetrics(input.pointers);
        if (metrics !== null) {
          this.gestureMoved = true;
          this.liveScale = this.deps.clamp(
            this.transformStartScale * (metrics.distance / this.transformStartDistance),
            this.minScale,
            this.maxScale,
          );
          const angleDelta = this.deps.normalizeRotation(
            (metrics.angle - this.transformStartAngle) * toDegrees,
          );
          this.liveRotation = this.deps.normalizeRotation(this.transformStartRotation + angleDelta);
        }
        return true;
      }

      case Mode.TextCandidate:
      case Mode.TextMove: {
        const active = this.pointerOf(input);
        if (active === null) return false;
        if (
          this.mode === Mode.TextCandidate &&
          Math.hypot(active.x - this.downX, active.y - this.downY) > this.touchSlop
        ) {
          this.cancelLongPress();
          this.mode = Mode.TextMove;
        }
        const frame = this.liveTextFrame;
        if (this.mode === Mode.TextMove && geometry.isUsable && frame !== null) {
          this.gestureMoved = true;
          const dx = (this.zoom.gridXOf(active.x) - this.downGridX) / geometry.gridWidth;
          const dy = (this.zoom.gridYOf(active.y) - this.downGridY) / geometry.gridHeight;
          this.liveTextFrame = {
            ...frame,
            centerX: this.deps.clamp(this.textStartCenterX + dx, MIN_CENTER, MAX_CENTER),
            centerY: this.deps.clamp(this.textStartCenterY + dy, MIN_CENTER, MAX_CENTER),
          };
        }
        return true;
      }

      case Mode.TextTransform: {
        const metrics = twoPointerMetrics(input.pointers);
        const frame = this.liveTextFrame;
        if (metrics !== null && frame !== null) {
          this.gestureMoved = true;
          const factor = metrics.distance / this.textStartDistance;
          const angleDelta = this.deps.normalizeRotation(
            (metrics.angle - this.textStartAngle) * toDegrees,
          );
          this.liveTextRotation = this.deps.normalizeRotation(
            this.textStartRotation + angleDelta,
          );
          // A finger held still sends no move events at all; `advance()` is what completes the
          // hold, which is precisely why the snap needs its own timer.
          const shown = this.deps.snap.update(this.liveTextRotation, input.timeMs);
          this.liveTextFrame = {
            ...frame,
            width: this.deps.clamp(this.textStartWidth * factor, MIN_SIZE, MAX_SIZE),
            height: this.deps.clamp(this.textStartHeight * factor, MIN_SIZE, MAX_SIZE),
            rotationDeg: shown,
          };
        }
        return true;
      }

      case Mode.CanvasPan: {
        const { width, height } = this.deps.viewport();
        if (Math.hypot(input.pointer.x - this.downX, input.pointer.y - this.downY) > this.touchSlop) {
          this.gestureMoved = true;
        }
        this.setZoom(
          this.zoom.panBy(
            input.pointer.x - this.lastScreenX,
            input.pointer.y - this.lastScreenY,
            width,
            height,
          ),
        );
        this.lastScreenX = input.pointer.x;
        this.lastScreenY = input.pointer.y;
        return true;
      }

      case Mode.CanvasZoom: {
        const metrics = twoPointerMetrics(input.pointers);
        if (metrics === null) return true;
        this.gestureMoved = true;
        const { width, height } = this.deps.viewport();
        const focusX = centreX(input.pointers);
        const focusY = centreY(input.pointers);
        this.setZoom(
          this.zoom.scaleAnchored(
            this.pinchStartScale * (metrics.distance / this.pinchStartDistance),
            this.pinchGridX,
            this.pinchGridY,
            focusX,
            focusY,
            width,
            height,
          ),
        );
        this.lastScreenX = focusX;
        this.lastScreenY = focusY;
        return true;
      }

      // A move after the gesture has been settled still belongs to this view's touch stream, so it
      // is consumed rather than handed back to the browser.
      case Mode.None:
        return true;

      default:
        return false;
    }
  }

  private handlePointerUp(input: PointerInput): boolean {
    // Lifting one of the two transform fingers ends the pinch; whatever is left of the gesture must
    // not be reinterpreted as a tap or a drag.
    if (this.mode === Mode.PhotoTransform) {
      this.finishTransform();
      return true;
    }
    if (this.mode === Mode.TextTransform) {
      this.commitTextFraming();
      return true;
    }
    if (this.mode === Mode.CanvasZoom) {
      // Keep panning with the finger that is still down.
      this.mode = Mode.CanvasPan;
      const remaining = input.pointers.find((pointer) => pointer.id !== input.pointer.id);
      if (remaining !== undefined) {
        this.lastScreenX = remaining.x;
        this.lastScreenY = remaining.y;
        this.downX = remaining.x;
        this.downY = remaining.y;
      }
      return true;
    }
    return true;
  }

  private handleUp(input: PointerInput): boolean {
    const cell = this.anchorCell;
    const tile = this.anchorTile;
    this.cancelLongPress();

    switch (this.mode) {
      case Mode.Merge: {
        const target = this.mergeTarget;
        this.clearGesture();
        if (cell !== null && target !== null && !sameCell(target, cell)) {
          this.deps.listener.onMergeRequested(cell, target);
        }
        return true;
      }

      case Mode.MergeCandidate: {
        this.clearGesture();
        if (cell !== null) this.deps.listener.onCellTapped(cell);
        return true;
      }

      case Mode.PhotoDrag: {
        const target = this.photoTarget;
        const photo = tile === null ? undefined : this.deps.state().photos.get(cellKey(tile));
        const liveX = this.liveOffsetX;
        const liveY = this.liveOffsetY;
        this.clearGesture();
        if (tile === null || photo === undefined) return true;
        if (sameCell(target, tile)) {
          // Released inside its own tile: commit the reposition.
          this.deps.listener.onPhotoFramed(tile, photo.scale, photo.rotationDeg, liveX, liveY);
        } else if (target !== null) {
          this.deps.listener.onPhotoMoved(tile, target);
        }
        return true;
      }

      case Mode.PhotoCandidate: {
        this.clearGesture();
        if (cell !== null) this.deps.listener.onCellTapped(cell);
        return true;
      }

      case Mode.PhotoTransform: {
        this.finishTransform();
        return true;
      }

      case Mode.TextMove:
      case Mode.TextTransform: {
        this.commitTextFraming();
        return true;
      }

      case Mode.TextCandidate: {
        // A plain tap on a text box does nothing; its long-press opens the menu.
        this.clearGesture();
        return true;
      }

      case Mode.CanvasPan: {
        const wasTap = !this.gestureMoved;
        this.clearGesture();
        if (wasTap) this.handleZoomTap(input.timeMs);
        return true;
      }

      case Mode.CanvasZoom: {
        this.clearGesture();
        return true;
      }

      case Mode.None:
        return true;

      default:
        return true;
    }
  }

  // endregion

  // region Timers

  /**
   * Runs anything that was waiting on time rather than on input, and reports what is still pending.
   *
   * Two things need this, and both would silently never happen without it, because a finger held
   * still produces no events: the long press that deletes a photo, and the one-second hold that
   * snaps a text box onto a cardinal.
   */
  advance(nowMs: number): void {
    if (this.longPressDueAt !== null && nowMs >= this.longPressDueAt) {
      this.fireLongPress();
    }
    if (this.mode === Mode.TextTransform) {
      const frame = this.liveTextFrame;
      if (frame !== null) {
        const due = this.deps.snap.pendingSnapAt(nowMs);
        if (due !== null && nowMs >= due) {
          const shown = this.deps.snap.update(this.liveTextRotation, nowMs);
          if (shown !== frame.rotationDeg) {
            this.liveTextFrame = { ...frame, rotationDeg: shown };
            this.deps.haptic?.('tick');
          }
        }
      }
    }
  }

  /** When [advance] next needs to be called, or null when nothing is pending. */
  nextTimerAt(nowMs: number): number | null {
    const candidates: number[] = [];
    if (this.longPressDueAt !== null) candidates.push(Math.max(this.longPressDueAt, nowMs));
    if (this.mode === Mode.TextTransform) {
      const due = this.deps.snap.pendingSnapAt(nowMs);
      if (due !== null) candidates.push(Math.max(due, nowMs));
    }
    if (candidates.length === 0) return null;
    return Math.min(...candidates);
  }

  private scheduleLongPress(nowMs: number): void {
    this.longPressDueAt = nowMs + this.longPressMs;
  }

  private cancelLongPress(): void {
    this.longPressDueAt = null;
  }

  private fireLongPress(): void {
    this.longPressDueAt = null;
    if (this.mode === Mode.PhotoCandidate) {
      const tile = this.anchorTile;
      if (tile === null) return;
      if (this.deps.state().photos.get(cellKey(tile)) === undefined) return;
      this.clearGesture();
      this.deps.haptic?.('longPress');
      this.deps.listener.onPhotoLongPressed(tile);
      return;
    }
    if (this.mode === Mode.TextCandidate) {
      const id = this.activeTextBoxId;
      if (id === null) return;
      this.clearGesture();
      this.deps.haptic?.('longPress');
      this.deps.listener.onTextLongPressed(id);
    }
  }

  // endregion

  private finishTransform(): void {
    const tile = this.transformTile;
    const photo = tile === null ? undefined : this.deps.state().photos.get(cellKey(tile));
    const scale = this.liveScale;
    const rotation = this.liveRotation;
    this.clearGesture();
    if (tile !== null && photo !== undefined) {
      this.deps.listener.onPhotoFramed(tile, scale, rotation, photo.offsetX, photo.offsetY);
    }
  }

  /** Commits the live text-box framing as one undoable change. */
  private commitTextFraming(): void {
    const frame = this.liveTextFrame;
    this.clearGesture();
    if (frame !== null) {
      this.deps.listener.onTextBoxFramed(
        frame.id,
        frame.centerX,
        frame.centerY,
        frame.width,
        frame.height,
        frame.rotationDeg,
      );
    }
  }

  /** Double-tapping the canvas in zoom mode returns it to 100%. */
  private handleZoomTap(nowMs: number): void {
    if (this.lastTapUpTime !== null && nowMs - this.lastTapUpTime <= this.doubleTapMs) {
      this.setZoom(this.deps.identityZoom());
      this.lastTapUpTime = null;
    } else {
      this.lastTapUpTime = nowMs;
    }
  }

  private clearGesture(): void {
    this.cancelLongPress();
    this.deps.snap.reset();
    this.mode = Mode.None;
    this.anchorCell = null;
    this.anchorTile = null;
    this.mergeTarget = null;
    this.photoTarget = null;
    this.transformTile = null;
    this.activeTextBoxId = null;
    this.liveTextFrame = null;
    this.activePointerId = null;
  }

  private pointerOf(input: PointerInput): PointerSample | null {
    if (this.activePointerId === null) return null;
    const active = input.pointers.find((pointer) => pointer.id === this.activePointerId);
    if (active !== undefined) return active;
    // The tracked pointer is this event's own pointer but is no longer in the list (a lift).
    return input.pointer.id === this.activePointerId ? input.pointer : null;
  }

  private hitTextBox(x: number, y: number): GestureTextBox | null {
    const geometry = this.deps.geometry();
    const state = this.deps.state();
    // Last in the list is drawn on top, so it wins the hit.
    for (let index = state.texts.length - 1; index >= 0; index -= 1) {
      const box = state.texts[index];
      if (box === undefined) continue;
      if (containsPoint(box, geometry, x, y)) return box;
    }
    return null;
  }
}

// `TextBox.MIN_SIZE` / `MAX_SIZE` / `MIN_CENTER` / `MAX_CENTER`, mirrored so this module does not
// have to import a module that is being ported alongside it.
const MIN_SIZE = 0.04;
const MAX_SIZE = 2;
const MIN_CENTER = -0.25;
const MAX_CENTER = 1.25;

interface TwoPointerMetrics {
  readonly distance: number;
  readonly angle: number;
}

function twoPointerMetrics(pointers: readonly PointerSample[]): TwoPointerMetrics | null {
  const first = pointers[0];
  const second = pointers[1];
  if (pointers.length < 2 || first === undefined || second === undefined) return null;
  const dx = second.x - first.x;
  const dy = second.y - first.y;
  return { distance: Math.hypot(dx, dy), angle: Math.atan2(dy, dx) };
}

function centreX(pointers: readonly PointerSample[]): number {
  const first = pointers[0];
  const second = pointers[1];
  if (first === undefined || second === undefined) return 0;
  return (first.x + second.x) / 2;
}

function centreY(pointers: readonly PointerSample[]): number {
  const first = pointers[0];
  const second = pointers[1];
  if (first === undefined || second === undefined) return 0;
  return (first.y + second.y) / 2;
}

function sameCell(a: Cell | null, b: Cell | null): boolean {
  if (a === null || b === null) return a === b;
  return a.row === b.row && a.col === b.col;
}

/** `TextBoxGeometry.contains`, with the box rotation undone around its centre. */
function containsPoint(
  box: GestureTextBox,
  geometry: GeometryLike,
  x: number,
  y: number,
): boolean {
  const boxWidth = box.width * geometry.gridWidth;
  const boxHeight = box.height * geometry.gridHeight;
  const centerX = geometry.gridLeft + box.centerX * geometry.gridWidth;
  const centerY = geometry.gridTop + box.centerY * geometry.gridHeight;
  const dx = x - centerX;
  const dy = y - centerY;
  const radians = (box.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  // Undo the canvas rotation: local = R(-angle) * (point - centre).
  const localX = dx * cos + dy * sin;
  const localY = -dx * sin + dy * cos;
  return Math.abs(localX) <= boxWidth / 2 && Math.abs(localY) <= boxHeight / 2;
}
