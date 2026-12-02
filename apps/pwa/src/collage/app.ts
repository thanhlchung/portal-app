/**
 * Collage Maker — the portal's Utilities screen, wired against the modules ported
 * from the Android app (`./core/`).
 *
 * It began life as a feasibility probe (`~/collage-maker/WEB-PORT-FEASIBILITY.md`),
 * and that provenance is the interesting part: every visible pixel goes through
 * the same `GridEditor`/`CollageState`/`GridPartition` code the Android app's 175
 * JVM tests describe, and the gesture machine is the rewritten pure reducer, not
 * a stand-in.
 *
 * It stays a standalone document (`/collage.html`) rather than becoming a React
 * component, and the portal embeds it in an `<iframe>` at `/utilities/collage`:
 *
 * - its CSS is transcribed from the Android layout and styles `html`, `body`,
 *   `header`, `footer`, `dialog` and bare buttons, so it cannot share a document
 *   with the portal's stylesheet without rewriting every selector;
 * - it needs `touch-action: none` on `html` and `body` so the browser does not
 *   claim a two-finger pinch for page zoom — a global the portal must not have;
 * - a native `<dialog>` modal inside its own document cannot be reflowed by, or
 *   hit-tested against, the portal's chrome (see §5.5 of the feasibility doc).
 *
 * Persistence is deliberately not here yet: photos live in memory for the
 * session, as they did in the probe. §4.1 of the same doc is the plan
 * (IndexedDB for the collage JSON and the photo Blobs).
 */

import { cell, Labels, GridPartition, type Cell } from './core/gridPartition.ts';
import { PlacedPhoto, MIN_SCALE, normalizeRotation } from './core/placedPhoto.ts';
import { PhotoFit } from './core/photoFit.ts';
import { GridGeometry } from './core/gridGeometry.ts';
import { CanvasZoom } from './core/canvasZoom.ts';
import { GridLattice } from './core/gridLattice.ts';
import { TextRotationSnapTracker } from './core/textRotationSnap.ts';
import { ExportSize } from './core/exportSize.ts';
import { TextBoxGeometry } from './core/textBoxGeometry.ts';
import { TextBox } from './core/textBox.ts';
import { GridEditor } from './core/gridEditor.ts';
import type { CollageState } from './core/collageState.ts';
import type { GestureTextBox } from './core/canvasGesture.ts';
import { CanvasGestureMachine, cellKey, type GestureFrame, type GestureListener, type PointerSample, type ZoomLike } from './core/canvasGesture.ts';

// region Palette — lifted verbatim from the Android `colors.xml`

const PALETTE = {
  canvasBg: '#0E1016',
  panelBg: '#191D28',
  panelStroke: '#2B3040',
  tileFill: '#C8CCD4',
  tileStroke: '#FFFFFF',
  accent: '#7E8CFF',
  previewFill: 'rgba(126, 140, 255, 0.36)',
  textPrimary: '#E9ECF5',
  textSecondary: '#8C93A8',
  /** `preview_label_text`: the text on an accent badge over the grid preview. */
  previewLabelText: '#0B0D14',
};

// endregion

// region State

interface PhotoEntry {
  readonly uri: string;
  readonly bitmap: ImageBitmap;
  readonly name: string;
}

/**
 * The app state is the **ported** `GridEditor`/`CollageState` — not a stand-in.
 *
 * This is the point of the probe: the same class the 39 ported JVM tests exercise drives the
 * renderer, the gesture machine and the undo history in a real browser.
 */
const editor = new GridEditor(2, 2);

/** ARGB (Android `Int`, possibly negative) to a CSS colour. */
function argb(value: number): string {
  const alpha = ((value >>> 24) & 0xff) / 255;
  const r = (value >>> 16) & 0xff;
  const g = (value >>> 8) & 0xff;
  const b = value & 0xff;
  return alpha >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
}

const WHITE = -1; // 0xFFFFFFFF
const CLEAR = 0; // fully transparent

// endregion

// region Style

interface Style {
  cellColor: string;
  borderColor: string;
  borderWidthDp: number;
  showLabels: boolean;
}

const style: Style = {
  cellColor: PALETTE.tileFill,
  borderColor: PALETTE.tileStroke,
  borderWidthDp: 2,
  showLabels: false,
};

/**
 * The single palette every colour picker uses, taken from the app's `SHARED_PALETTE`:
 * white, black, graphite, charcoal, accent, coral, amber, mint — with the grey cell fill. Both the
 * cell colour and the border colour are entries in it, so the defaults show as selected swatches.
 */
const SHARED_PALETTE = ['#C8CCD4', '#FFFFFF', '#8C93A8', '#1F2330', '#7E8CFF', '#E06C75', '#F2C14E', '#4ADE80'];

const STYLE_KEY = 'collage-maker.style';

/** Restores a saved look. A failure here costs the styling, never the collage. */
function loadStyle(): void {
  try {
    const raw = localStorage.getItem(STYLE_KEY);
    if (raw === null) return;
    const parsed = JSON.parse(raw) as Partial<Style>;
    if (typeof parsed.cellColor === 'string') style.cellColor = parsed.cellColor;
    if (typeof parsed.borderColor === 'string') style.borderColor = parsed.borderColor;
    if (typeof parsed.borderWidthDp === 'number' && parsed.borderWidthDp >= 0) {
      style.borderWidthDp = parsed.borderWidthDp;
    }
  } catch {
    // Storage can be unavailable or hold junk; the defaults are always valid.
  }
}

function saveStyle(): void {
  try {
    localStorage.setItem(
      STYLE_KEY,
      JSON.stringify({
        cellColor: style.cellColor,
        borderColor: style.borderColor,
        borderWidthDp: style.borderWidthDp,
      }),
    );
  } catch {
    // Same: a failed write only costs the next launch's styling.
  }
}

loadStyle();

// endregion

// region Rendering — the ported drawing rules, on Canvas 2D

/** Pixels per CSS pixel. Screens are 2-3x, and a hairline border must not disappear. */
const DPR = Math.max(1, Math.min(3, globalThis.devicePixelRatio ?? 1));

interface Viewport {
  width: number;
  height: number;
}

let zoom = CanvasZoom.identity();

/**
 * The machine reports its zoom as the `ZoomLike` interface; the renderer and the
 * clamp need the concrete class. They are the same value at runtime — the machine
 * is handed a `CanvasZoom` and its methods return new ones — so this only rescues
 * the type, and reconstructs in the (unreachable) case of a foreign implementation.
 */
function asCanvasZoom(value: ZoomLike): CanvasZoom {
  return value instanceof CanvasZoom ? value : new CanvasZoom(value.scale, value.offsetX, value.offsetY);
}

function geometryFor(view: Viewport, rows: number, cols: number): GridGeometry {
  return new GridGeometry(view.width, view.height, rows, cols, 3);
}

function rectOf(geometry: GridGeometry, region: { row: number; col: number; rowSpan: number; colSpan: number }, inset = 0) {
  return {
    left: geometry.leftOf(region.col, inset),
    top: geometry.topOf(region.row, inset),
    right: geometry.rightOf(region.col + region.colSpan - 1, inset),
    bottom: geometry.bottomOf(region.row + region.rowSpan - 1, inset),
  };
}

/**
 * Draws the whole collage. The export path calls this same function with a different geometry and
 * context, which is what makes the output match the screen instead of approximately resembling it.
 */
function drawCollage(
  ctx: CanvasRenderingContext2D,
  state: CollageState,
  geometry: GridGeometry,
  view: Viewport,
  bitmaps: ReadonlyMap<string, ImageBitmap>,
  options: {
    frame?: GestureFrame;
    style: Style;
    pxPerDp: number;
    labels: boolean;
  },
): void {
  const currentStyle = options.style;
  const frame = options.frame;
  const scale = geometry.cellSize;

  // One rectangle for the whole grid rather than one per tile: at 32x32 that is 1024 fills saved.
  ctx.fillStyle = currentStyle.cellColor;
  ctx.fillRect(geometry.gridLeft, geometry.gridTop, geometry.gridWidth, geometry.gridHeight);

  // Photos, clipped to their tile, fitted then zoomed/rotated/nudged.
  for (const [key, photo] of state.photos) {
    const bitmap = bitmaps.get(photo.uri);
    if (bitmap === undefined) continue;
    const [rowText, colText] = key.split(',');
    const region = state.partition.regionAt(Number(rowText), Number(colText));
    const rect = rectOf(geometry, region);
    const live = frame?.livePhoto ?? null;
    const transforming =
      live !== null && live.tile.row === region.row && live.tile.col === region.col;
    // A one-finger reposition is a *different* gesture from a pinch, and the frame reports it
    // separately. Without this branch the photo is drawn at its stored offset until the finger
    // lifts, so the drag looks dead and then jumps — the bug this code exists to prevent.
    const pan = frame?.liveOffset ?? null;
    const panning = pan !== null && pan.tile.row === region.row && pan.tile.col === region.col;

    const photoScale = transforming && live !== null ? live.scale : photo.scale;
    const rotation = transforming && live !== null ? live.rotationDeg : photo.rotationDeg;
    const offsetX =
      panning && pan !== null ? pan.offsetX : transforming && live !== null ? live.offsetX : photo.offsetX;
    const offsetY =
      panning && pan !== null ? pan.offsetY : transforming && live !== null ? live.offsetY : photo.offsetY;

    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);
    ctx.clip();
    const centreX = (rect.left + rect.right) / 2 + offsetX * (rect.right - rect.left);
    const centreY = (rect.top + rect.bottom) / 2 + offsetY * (rect.bottom - rect.top);
    const fit = PhotoFit.fitScale(rect.right - rect.left, rect.bottom - rect.top, bitmap.width, bitmap.height);
    const effective = fit * Math.max(photoScale, MIN_SCALE);
    ctx.translate(centreX, centreY);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.scale(effective, effective);
    ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
    ctx.restore();
  }

  // Borders from the lattice: each boundary stroked once, merged tiles have no seam.
  const borderPx = currentStyle.borderWidthDp * options.pxPerDp;
  if (borderPx > 0) {
    const lattice = GridLattice.of(state.partition);
    ctx.strokeStyle = currentStyle.borderColor;
    ctx.lineWidth = borderPx;
    ctx.lineCap = 'butt';
    const half = borderPx / 2;
    ctx.beginPath();
    for (const run of lattice.verticalRuns) {
      const x = geometry.gridLeft + run.col * scale;
      ctx.moveTo(x, geometry.topOf(run.fromRow) - half);
      ctx.lineTo(x, geometry.bottomOf(run.toRow) + half);
    }
    for (const run of lattice.horizontalRuns) {
      const y = geometry.gridTop + run.row * scale;
      ctx.moveTo(geometry.leftOf(run.fromCol) - half, y);
      ctx.lineTo(geometry.rightOf(run.toCol) + half, y);
    }
    ctx.stroke();
  }

  if (options.labels) drawLabels(ctx, state, geometry, options.pxPerDp);

  // Text boxes float above the grid; while a gesture is running its live *geometry* wins.
  for (const box of state.texts) {
    const liveText = frame?.liveText ?? null;
    // The live frame carries only id/centre/size/rotation — no text, colours or font. Drawing it in
    // place of the box therefore left `text` undefined and threw on every frame of a move or a
    // resize, which is why the box vanished until the finger lifted. Overlay the live geometry onto
    // the real box instead.
    const shown = liveText !== null && liveText.id === box.id ? { ...box, ...liveText } : box;
    drawTextBox(ctx, shown, geometry, options.pxPerDp);
  }

  if (frame !== undefined) drawGestureOverlay(ctx, state, geometry, frame, options.pxPerDp, bitmaps);
}

function drawLabels(ctx: CanvasRenderingContext2D, state: CollageState, geometry: GridGeometry, pxPerDp: number): void {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const light = luminance(style.cellColor) > 0.5;
  for (const region of state.partition.regions) {
    const rect = rectOf(geometry, region);
    const shortest = Math.min(rect.right - rect.left, rect.bottom - rect.top);
    if (shortest < 26 * pxPerDp) continue;
    ctx.font = `${region.isMerged ? 15 : 12}px sans-serif`;
    ctx.fillStyle = light ? '#101218' : '#EDEFF6';
    ctx.fillText(region.label(), (rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
  }
}

function luminance(hex: string): number {
  const value = hex.replace('#', '');
  const r = parseInt(value.slice(0, 2), 16) / 255;
  const g = parseInt(value.slice(2, 4), 16) / 255;
  const b = parseInt(value.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function boxRectOf(box: GestureTextBox, geometry: GridGeometry) {
  return TextBoxGeometry.rect(
    box as never,
    geometry.gridLeft,
    geometry.gridTop,
    geometry.gridWidth,
    geometry.gridHeight,
  );
}

function drawTextBox(
  ctx: CanvasRenderingContext2D,
  box: GestureTextBox,
  geometry: GridGeometry,
  pxPerDp: number,
): void {
  const rect = boxRectOf(box, geometry);
  const width = rect.right - rect.left;
  const height = rect.bottom - rect.top;
  if (width < 1 || height < 1) return;
  const centreX = (rect.left + rect.right) / 2;
  const centreY = (rect.top + rect.bottom) / 2;

  ctx.save();
  ctx.translate(centreX, centreY);
  ctx.rotate(((box.rotationDeg ?? 0) * Math.PI) / 180);
  ctx.translate(-centreX, -centreY);

  const styled = box as unknown as {
    backgroundColor: number;
    borderColor: number;
    text: string;
    textColor: number;
    alignment?: string;
    bold?: boolean;
    italic?: boolean;
    fontFamily?: string;
  };
  // Alpha 0 is the app's "None" choice for background or border, so it is drawn as absent.
  if (((styled.backgroundColor >>> 24) & 0xff) > 0) {
    ctx.fillStyle = argb(styled.backgroundColor);
    roundRect(ctx, rect.left, rect.top, width, height, 4 * pxPerDp);
    ctx.fill();
  }
  if (((styled.borderColor >>> 24) & 0xff) > 0) {
    ctx.strokeStyle = argb(styled.borderColor);
    ctx.lineWidth = 2 * pxPerDp;
    roundRect(ctx, rect.left, rect.top, width, height, 4 * pxPerDp);
    ctx.stroke();
  }

  const text = styled.text;
  // Matches the app's `if (box.text.isBlank()) return`; also stops a malformed box from taking the
  // whole frame down.
  if (typeof text !== 'string' || text.trim() === '') {
    ctx.restore();
    return;
  }
  const padding = 8 * pxPerDp;
  const innerWidth = width - 2 * padding;
  const innerHeight = height - 2 * padding;
  if (innerWidth > 2 && innerHeight > 2) {
    // The chosen family is honoured here too, not just in the dialog's preview.
    const fontFamily = styled.fontFamily ?? 'sans-serif';
    const bold = styled.bold === true;
    const italic = styled.italic === true;
    const fontFor = (sizePx: number): string => canvasFont(fontFamily, bold, italic, sizePx);
    const size = fittedTextSize(ctx, text, innerWidth, innerHeight, fontFor);
    ctx.font = fontFor(size);
    ctx.fillStyle = argb(styled.textColor);
    ctx.textAlign = styled.alignment === 'LEFT' ? 'left' : styled.alignment === 'RIGHT' ? 'right' : 'center';
    ctx.textBaseline = 'middle';
    const lines = wrapLines(ctx, text, innerWidth);
    const lineHeight = size * 1.2;
    const total = lines.length * lineHeight;
    let y = rect.top + padding + (innerHeight - total) / 2 + lineHeight / 2;
    const x =
      ctx.textAlign === 'left' ? rect.left + padding : ctx.textAlign === 'right' ? rect.right - padding : centreX;
    for (const line of lines) {
      ctx.fillText(line, x, y);
      y += lineHeight;
    }
  }
  ctx.restore();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split('\n')) {
    const words = paragraph.split(' ');
    let line = '';
    for (const word of words) {
      const candidate = line === '' ? word : `${line} ${word}`;
      if (line === '' || ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
      } else {
        out.push(line);
        line = word;
      }
    }
    out.push(line);
  }
  return out;
}

/** Largest font size whose wrapped text still fits — the Android `fittedTextSize` bisection. */
function fittedTextSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxHeight: number,
  fontFor: (sizePx: number) => string,
): number {
  let low = 1;
  let high = Math.max(2, maxHeight);
  for (let i = 0; i < 12; i += 1) {
    const mid = (low + high) / 2;
    ctx.font = fontFor(mid);
    const lines = wrapLines(ctx, text, maxWidth);
    const fits = lines.length * mid * 1.2 <= maxHeight && lines.every((l) => ctx.measureText(l).width <= maxWidth);
    if (fits) low = mid;
    else high = mid;
  }
  return Math.max(1, low);
}

function drawGestureOverlay(
  ctx: CanvasRenderingContext2D,
  state: CollageState,
  geometry: GridGeometry,
  frame: GestureFrame,
  pxPerDp: number,
  bitmaps: ReadonlyMap<string, ImageBitmap>,
): void {
  const accent = PALETTE.accent;
  const sameSpot = (a: Cell | null, b: Cell | null): boolean =>
    a !== null && b !== null && a.row === b.row && a.col === b.col;

  // --- Merge ---------------------------------------------------------------------
  // The highlight is the rectangle between the anchor cell and the cell under the finger, grown by
  // the partition's own resolveSelection so it matches what releasing would actually produce.
  if (frame.mode === 'MergeCandidate' || frame.mode === 'Merge') {
    const anchor = frame.anchorCell;
    const target = frame.mergeTarget;
    if (sameSpot(anchor, target) && anchor !== null) {
      // Finger resting on one cell: show that tile as selected, not as a merge.
      const rect = rectOf(geometry, state.partition.regionAt(anchor.row, anchor.col));
      ctx.fillStyle = 'rgba(126, 140, 255, 0.22)';
      ctx.fillRect(rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);
      strokeRect(ctx, rect, accent, 1 * pxPerDp);
    } else if (anchor !== null && target !== null) {
      const preview = state.partition.resolveSelection(anchor, target);
      if (preview !== null) {
        const rect = rectOf(geometry, preview);
        ctx.fillStyle = PALETTE.previewFill;
        ctx.fillRect(rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);
        strokeDashedRect(ctx, rect, accent, 1.5 * pxPerDp);
        // A big merge is hard to judge by eye, so it says how big it is — in the middle
        // of the highlight, and only while the gesture is live: the frame is not passed
        // to the export path, and it disappears the moment the merge is committed.
        if (preview.rowSpan > MERGE_SIZE_LABEL_THRESHOLD || preview.colSpan > MERGE_SIZE_LABEL_THRESHOLD) {
          drawMergeSizeBadge(ctx, rect, preview.rowSpan, preview.colSpan);
        }
      }
    }
  }

  // --- Photo drag -----------------------------------------------------------------
  if (frame.mode === 'PhotoCandidate' || frame.mode === 'PhotoDrag') {
    const source = frame.anchorTile;
    if (source !== null) {
      // The tile being worked on is always outlined, whether repositioning or carrying.
      strokeRect(ctx, rectOf(geometry, state.partition.regionAt(source.row, source.col)), accent, 1 * pxPerDp);
    }
    const target = frame.photoTarget;
    if (frame.mode === 'PhotoDrag' && target !== null && !sameSpot(target, source)) {
      const rect = rectOf(geometry, state.partition.regionAt(target.row, target.col));
      ctx.fillStyle = PALETTE.previewFill;
      ctx.fillRect(rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);
      strokeRect(ctx, rect, accent, 1 * pxPerDp);
    }
  }

  if (frame.ghost !== null) {
    // A translucent copy of the photo under the finger, so the user can see what they are carrying.
    // Drawn only when the drag has left its own tile; inside the tile the photo itself moves.
    const anchor = frame.anchorTile;
    const target = frame.photoTarget;
    const carrying =
      anchor !== null &&
      target !== null &&
      (target.row !== anchor.row || target.col !== anchor.col);
    if (carrying) {
      const photo = state.photos.get(cellKey(anchor));
      const bitmap = photo === undefined ? undefined : bitmaps.get(photo.uri);
      if (photo !== undefined && bitmap !== undefined) {
        const size = 88 * pxPerDp;
        const ghostScale = Math.max(size / bitmap.width, size / bitmap.height) * 1.1;
        ctx.save();
        ctx.globalAlpha = 0.85;
        ctx.translate(frame.ghost.x, frame.ghost.y);
        ctx.rotate((photo.rotationDeg * Math.PI) / 180);
        ctx.scale(ghostScale, ghostScale);
        ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
        ctx.restore();
      }
    }
  }
  if (frame.livePhoto !== null) {
    const region = state.partition.regionAt(frame.livePhoto.tile.row, frame.livePhoto.tile.col);
    strokeRect(ctx, rectOf(geometry, region), accent, 1 * pxPerDp);
  }
  if (frame.liveText !== null) {
    // The outline has to rotate with the box, exactly as the app does
    // (`canvas.rotate(current.rotationDeg, …)` before drawing it). Without this the box turns but
    // its selection rectangle stays axis-aligned, so the two visibly disagree during a twist.
    const outline = boxRectOf(frame.liveText, geometry);
    const outlineCentreX = (outline.left + outline.right) / 2;
    const outlineCentreY = (outline.top + outline.bottom) / 2;
    ctx.save();
    ctx.translate(outlineCentreX, outlineCentreY);
    ctx.rotate(((frame.liveText.rotationDeg ?? 0) * Math.PI) / 180);
    ctx.translate(-outlineCentreX, -outlineCentreY);
    strokeRect(ctx, outline, accent, 1 * pxPerDp);
    ctx.restore();
  }
}

/**
 * Beyond this many cells in either direction, a merge says its size while it is being
 * dragged. Four is the point where counting cells on a phone stops being reliable.
 */
const MERGE_SIZE_LABEL_THRESHOLD = 4;

/**
 * The dimensions of the highlighted merge, centred on it: `5 × 2` (rows × columns, the
 * order every other size in this app uses).
 *
 * Accent pill with dark bold text, as the app draws its preview label — over a photo
 * the translucent preview fill alone gives nothing to read against.
 */
function drawMergeSizeBadge(
  ctx: CanvasRenderingContext2D,
  rect: { left: number; top: number; right: number; bottom: number },
  rowSpan: number,
  colSpan: number,
): void {
  const width = rect.right - rect.left;
  const height = rect.bottom - rect.top;
  if (width < 24 || height < 24) return;

  const label = `${rowSpan} \u00d7 ${colSpan}`;
  // Sized from the region, so it fits the highlight at any zoom or export scale,
  // and capped so a very large merge does not shout.
  const fontSize = Math.max(11, Math.min(22, Math.min(width, height) * 0.16));

  ctx.save();
  ctx.font = `700 ${fontSize}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const padH = fontSize * 0.7;
  const padV = fontSize * 0.34;
  const pillWidth = ctx.measureText(label).width + padH * 2;
  const pillHeight = fontSize + padV * 2;
  // Too small to hold the badge: better to draw nothing than to spill over the edge
  // of the highlight it describes.
  if (pillWidth <= width - 8 && pillHeight <= height - 8) {
    const centreX = (rect.left + rect.right) / 2;
    const centreY = (rect.top + rect.bottom) / 2;
    ctx.fillStyle = PALETTE.accent;
    roundRect(ctx, centreX - pillWidth / 2, centreY - pillHeight / 2, pillWidth, pillHeight, pillHeight / 2);
    ctx.fill();
    ctx.fillStyle = PALETTE.previewLabelText;
    ctx.fillText(label, centreX, centreY);
  }
  ctx.restore();
}

function strokeDashedRect(
  ctx: CanvasRenderingContext2D,
  rect: { left: number; top: number; right: number; bottom: number },
  color: string,
  width: number,
): void {
  ctx.save();
  ctx.setLineDash([6, 4]);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.strokeRect(rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);
  ctx.restore();
}

function strokeRect(
  ctx: CanvasRenderingContext2D,
  rect: { left: number; top: number; right: number; bottom: number },
  color: string,
  width: number,
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.strokeRect(rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);
}

// endregion

// region App

const bitmaps = new Map<string, ImageBitmap>();
const photoNames = new Map<string, string>();
let photoCounter = 0;

const canvas = document.getElementById('canvas') as HTMLCanvasElement;
const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
const statusEl = document.getElementById('status') as HTMLElement;
const fileInput = document.getElementById('files') as HTMLInputElement;

let view: Viewport = { width: 0, height: 0 };
let geometry = geometryFor({ width: 1, height: 1 }, 2, 2);
let pendingCell: Cell | null = null;

let statusTimer: ReturnType<typeof globalThis.setTimeout> | undefined;

/**
 * Shows a transient message over the canvas.
 *
 * It is an overlay rather than a layout participant, and it is deliberately quiet: the app's own
 * rule is that anything visible on the canvas does not announce itself, and the only messages worth
 * showing are an outcome that carries an action or a long-running job. [ms] is longer for failures,
 * which the user actually needs to read.
 */
function setStatus(text: string, ms = 2400): void {
  globalThis.clearTimeout(statusTimer);
  statusEl.textContent = text;
  statusEl.classList.add('show');
  statusTimer = globalThis.setTimeout(() => statusEl.classList.remove('show'), ms);
}

function resize(): void {
  const host = canvas.parentElement as HTMLElement;
  const rect = host.getBoundingClientRect();
  view = { width: Math.max(1, Math.floor(rect.width)), height: Math.max(1, Math.floor(rect.height)) };
  canvas.width = Math.floor(view.width * DPR);
  canvas.height = Math.floor(view.height * DPR);
  canvas.style.width = `${view.width}px`;
  canvas.style.height = `${view.height}px`;
  recomputeGeometry();
  render();
}

function recomputeGeometry(): void {
  const partition = editor.state.partition;
  geometry = geometryFor(view, partition.rows, partition.cols);
  zoom = zoom.clamped(view.width, view.height);
}

function render(): void {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.fillStyle = PALETTE.canvasBg;
  ctx.fillRect(0, 0, view.width, view.height);
  ctx.save();
  ctx.translate(zoom.offsetX, zoom.offsetY);
  ctx.scale(zoom.scale, zoom.scale);
  drawCollage(ctx, editor.state, geometry, view, bitmaps, {
    frame: machine.frame(),
    style,
    pxPerDp: 1,
    labels: style.showLabels,
  });
  ctx.restore();
  updateChrome();
}

function updateChrome(): void {
  const partition = editor.state.partition;
  (document.getElementById('gridSize') as HTMLElement).textContent = `${partition.rows} × ${partition.cols} grid`;
  (document.getElementById('undo') as HTMLButtonElement).disabled = !editor.canUndo;
}

const listener: GestureListener = {
  onMergeRequested(anchor, target) {
    editor.merge(anchor, target);
    render();
  },
  onCellTapped(c) {
    pendingCell = c;
    fileInput.click();
  },
  onPhotoMoved(from, to) {
    editor.moveOrSwapPhoto(from, to);
    render();
  },
  onPhotoFramed(tile, scale, rotationDeg, offsetX, offsetY) {
    editor.setPhotoFraming(tile, scale, rotationDeg, offsetX, offsetY);
    render();
  },
  onPhotoLongPressed(tile) {
    editor.removePhoto(tile);
    render();
    setStatus('Photo removed — Undo to restore');
  },
  onTextBoxFramed(id, centerX, centerY, width, height, rotationDeg) {
    editor.setTextFraming(id, centerX, centerY, width, height, rotationDeg);
    render();
  },
  onTextLongPressed(id) {
    // The app opens an Edit/Delete menu here; the web version goes straight to the same dialog the
    // Add button uses, with Delete offered inside it.
    const box = editor.state.texts.find((text) => text.id === id) ?? null;
    if (box !== null) openTextDialog(box);
  },
};

const machine = new CanvasGestureMachine({
  geometry: () => geometry,
  state: () => ({
    partition: editor.state.partition,
    photos: editor.state.photos as never,
    texts: editor.state.texts,
    tileOriginOf: (c: Cell) => editor.state.tileOriginOf(c),
  }),
  viewport: () => view,
  listener,
  zoom,
  identityZoom: () => CanvasZoom.identity(),
  snap: new TextRotationSnapTracker(),
  normalizeRotation: (degrees: number) => normalizeRotation(degrees),
  clamp: (value: number, low: number, high: number) => Math.min(Math.max(value, low), high),
  onZoomChange: (next) => {
    zoom = asCanvasZoom(next);
    render();
  },
  haptic: (kind) => {
    if (kind !== 'tap') navigator.vibrate?.(kind === 'longPress' ? 24 : 8);
  },
  touchSlop: 8,
  longPressMs: 500,
});

// region Pointer plumbing: many Pointer Events into the machine's MotionEvent-shaped input

const held = new Map<number, PointerSample>();
let frameHandle = 0;
let timerHandle: ReturnType<typeof globalThis.setTimeout> | undefined;

function scheduleTimers(): void {
  globalThis.clearTimeout(timerHandle);
  const now = performance.now();
  const due = machine.nextTimerAt(now);
  if (due === null) return;
  timerHandle = globalThis.setTimeout(() => {
    machine.advance(performance.now());
    render();
    scheduleTimers();
  }, Math.max(1, due - now));
}

function scheduleFrame(): void {
  if (frameHandle !== 0) return;
  frameHandle = globalThis.requestAnimationFrame(() => {
    frameHandle = 0;
    render();
  });
}

function sampleOf(event: PointerEvent): PointerSample {
  const rect = canvas.getBoundingClientRect();
  return { id: event.pointerId, x: event.clientX - rect.left, y: event.clientY - rect.top };
}

const pointerErrors: string[] = [];
let captureFailures = 0;


/**
 * True between the first finger going down and the last one lifting.
 *
 * Needed because the *second* finger of a pinch may land outside the canvas: near the edge of a
 * phone screen the far finger easily crosses into the header or the footer, and a listener bound
 * only to the canvas would never see it — so the pinch would silently do nothing. A native app has
 * no such boundary, and neither should this.
 */
let gestureActive = false;

/**
 * Forgets every pointer the machine is holding.
 *
 * Call it whenever the touch sequence cannot be trusted to end normally — the window losing focus,
 * the document being hidden, or a dialog opening from a tap. Without it, one lost `pointerup` is
 * permanent: `gestureActive` stays true, every later touch is captured and has its click
 * suppressed, and the UI looks frozen while still painting.
 */
function resetPointerState(): void {
  held.clear();
  gestureActive = false;
}

globalThis.addEventListener('blur', resetPointerState);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') resetPointerState();
});

function noteError(what: string, error: unknown): void {
  if (pointerErrors.length < 20) pointerErrors.push(`${what}: ${String(error)}`);
}

document.addEventListener('pointerdown', (event) => {
  // The **target** decides, not the coordinates. A modal `<dialog>` renders in the top layer above
  // the canvas, so a geometric hit test calls a tap on a dialog radio "inside the canvas" — the
  // gesture machine then treats it as a tap on a grid cell and opens the photo picker from inside
  // the export dialog. Only the canvas element itself (or a descendant) may begin a gesture.
  const startedOnCanvas = event.target === canvas || canvas.contains(event.target as Node | null);
  // The first finger must start on the grid; a later finger may land anywhere, because the far
  // finger of a pinch easily crosses the header or footer and a native app has no such boundary.
  if (!gestureActive && !startedOnCanvas) return;

  event.preventDefault();
  try {
    canvas.setPointerCapture(event.pointerId);
  } catch (error) {
    // A synthetic or already-released pointer has no capture to take. Letting this throw would
    // abort the handler *before* the gesture machine sees the event — silent and fatal, which is
    // exactly how the pinch was broken.
    captureFailures += 1;
    noteError(`capture#${event.pointerId}`, error);
  }

  const sample = sampleOf(event);
  held.set(sample.id, sample);
  gestureActive = true;
  try {
    const consumed = machine.handle({
      kind: 'down',
      pointer: sample,
      pointers: [...held.values()],
      timeMs: event.timeStamp,
    });
    if (!consumed) held.delete(sample.id);
  } catch (error) {
    noteError(`down#${event.pointerId}`, error);
  }
  if (held.size === 0) gestureActive = false;
  scheduleTimers();
  render();
});

document.addEventListener('pointermove', (event) => {
  // Ignore anything we are not tracking: mouse moves over the chrome must not drive the canvas.
  if (!held.has(event.pointerId)) return;
  const sample = sampleOf(event);
  held.set(sample.id, sample);
  let consumed = false;
  try {
    consumed = machine.handle({
      kind: 'move',
      pointer: sample,
      pointers: [...held.values()],
      timeMs: event.timeStamp,
    });
  } catch (error) {
    noteError(`move#${event.pointerId}`, error);
  }
  if (consumed) {
    event.preventDefault();
    scheduleFrame();
    scheduleTimers();
  }
});

function endPointer(event: PointerEvent, kind: 'up' | 'cancel'): void {
  if (!held.has(event.pointerId)) return;
  const sample = sampleOf(event);
  // `pointers` still includes the lifting pointer, exactly as MotionEvent's getPointerCount does,
  // so the machine can tell a one-finger lift from a two-finger one.
  const all = [...held.values()].map((p) => (p.id === sample.id ? sample : p));
  if (!all.some((p) => p.id === sample.id)) all.push(sample);
  try {
    machine.handle({ kind, pointer: sample, pointers: all, timeMs: event.timeStamp });
  } catch (error) {
    noteError(`${kind}#${event.pointerId}`, error);
  }
  held.delete(sample.id);
  if (held.size === 0) gestureActive = false;
  scheduleTimers();
  render();
}

document.addEventListener('pointerup', (event) => endPointer(event, 'up'));
document.addEventListener('pointercancel', (event) => endPointer(event, 'cancel'));
// A capture can be revoked by the browser (an incoming call, a system gesture); without this the
// machine would wait for a lift that is never delivered.
document.addEventListener('lostpointercapture', (event) => {
  if (held.has(event.pointerId)) endPointer(event, 'cancel');
});

// endregion

// region Photos

fileInput.addEventListener('change', () => {
  const files = [...(fileInput.files ?? [])];
  fileInput.value = '';
  if (files.length === 0) return;
  void placeFiles(files);
});

async function placeFiles(files: File[]): Promise<void> {
  const start = pendingCell ?? cell(0, 0);
  pendingCell = null;
  const placed: PlacedPhoto[] = [];
  for (const file of files.slice(0, 32)) {
    try {
      // `createImageBitmap` applies EXIF orientation by default (`imageOrientation: "from-image"`),
      // which is the web's equivalent of Android's `ImageDecoder`.
      const bitmap = await createImageBitmap(file);
      photoCounter += 1;
      const uri = `p${photoCounter}`;
      bitmaps.set(uri, bitmap);
      photoNames.set(uri, file.name);
      placed.push(new PlacedPhoto(uri));
    } catch (error) {
      setStatus(`Could not decode ${file.name}: ${String(error)}`, 6000);
    }
  }
  const count = editor.placePhotos(start, placed);
  render();
  setStatus(`${count} photo${count === 1 ? '' : 's'} placed`);
}

// endregion

// region Export

let lastObjectUrl: string | null = null;

/** `Collage-20261130-101209.jpg` — no stray separators. */
function exportFileName(format: 'image/jpeg' | 'image/png', now = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `Collage-${stamp}.${format === 'image/png' ? 'png' : 'jpg'}`;
}

/** Hands a finished blob to the browser as a file, with no second tap needed. */
function triggerDownload(blob: Blob, fileName: string): void {
  if (lastObjectUrl !== null) URL.revokeObjectURL(lastObjectUrl);
  const url = URL.createObjectURL(blob);
  lastObjectUrl = url;
  const link = document.getElementById('download') as HTMLAnchorElement;
  link.href = url;
  link.download = fileName;
  // A programmatic click on a same-origin blob URL needs no user activation, so the export is one
  // tap. The element is never shown: the status overlay reports the outcome instead.
  link.click();
}

/** Renders the collage at [widthPx] and hands it to the browser. */
async function exportAt(widthPx: number, format: 'image/jpeg' | 'image/png'): Promise<void> {
  try {
    const partition = editor.state.partition;
    const size = ExportSize.of(widthPx, partition.rows, partition.cols);
    const target = document.createElement('canvas');
    target.width = size.widthPx;
    target.height = size.heightPx;
    const targetCtx = target.getContext('2d');
    if (targetCtx === null) {
      setStatus('Export failed: this browser refused a 2D canvas', 6000);
      return;
    }

    // The border keeps its visual weight at any resolution, so pxPerDp scales with the export.
    const exportPxPerDp = size.widthPx / Math.max(1, view.width);
    // Half a border of bleed so the outermost stroke is complete, not clipped.
    const bleed = Math.max(1, Math.round((style.borderWidthDp * exportPxPerDp) / 2));
    targetCtx.fillStyle = style.borderWidthDp > 0 ? style.borderColor : style.cellColor;
    targetCtx.fillRect(0, 0, size.widthPx, size.heightPx);
    targetCtx.translate(bleed, bleed);
    const exportGeometry = new GridGeometry(
      size.widthPx - bleed * 2,
      size.heightPx - bleed * 2,
      partition.rows,
      partition.cols,
      0,
    );
    drawCollage(targetCtx, editor.state, exportGeometry, view, bitmaps, {
      style,
      pxPerDp: exportPxPerDp,
      labels: false,
    });

    // Kept for the automated check: sampling the rendered canvas directly avoids re-decoding the
    // encoded bytes, which is both slower and (under a headless virtual clock) unreliable.
    (globalThis as unknown as { __lastExportCanvas?: HTMLCanvasElement }).__lastExportCanvas = target;

    const blob = await new Promise<Blob | null>((resolve) => {
      target.toBlob((result) => resolve(result), format, 0.95);
    });
    if (blob === null) {
      // The one failure a browser reports silently: an oversized or tainted canvas yields null.
      setStatus(`Export failed: the browser could not encode a ${size.toString()} image`, 6000);
      return;
    }

    const fileName = exportFileName(format);
    triggerDownload(blob, fileName);
    setStatus(`Saved ${fileName} (${Math.round(blob.size / 1024)} kB)`);
    (globalThis as unknown as { __lastExport: unknown }).__lastExport = {
      width: size.widthPx,
      height: size.heightPx,
      type: blob.type,
      bytes: blob.size,
      fileName,
      downloadTriggered: true,
    };
  } catch (error) {
    // Without this the failure is an unhandled rejection: the button appears to do nothing at all,
    // which is indistinguishable from a dead handler.
    setStatus(`Export failed: ${error instanceof Error ? error.message : String(error)}`, 6000);
    noteError('export', error);
  }
}

/** The share sheet, when the browser has one: on a phone this is the "save to Photos" path. */
async function shareCollage(): Promise<void> {
  try {
    const partition = editor.state.partition;
    const size = ExportSize.of(2160, partition.rows, partition.cols);
    const target = document.createElement('canvas');
    target.width = size.widthPx;
    target.height = size.heightPx;
    const ctx2 = target.getContext('2d');
    if (ctx2 === null) return;
    const exportPxPerDp = size.widthPx / Math.max(1, view.width);
    ctx2.fillStyle = style.borderColor;
    ctx2.fillRect(0, 0, size.widthPx, size.heightPx);
    drawCollage(ctx2, editor.state, new GridGeometry(size.widthPx, size.heightPx, partition.rows, partition.cols, 0), view, bitmaps, {
      style,
      pxPerDp: exportPxPerDp,
      labels: false,
    });
    const blob = await new Promise<Blob | null>((resolve) =>
      target.toBlob((result) => resolve(result), 'image/jpeg', 0.95),
    );
    if (blob === null) {
      setStatus('Share failed: the browser could not encode the image');
      return;
    }
    const file = new File([blob], exportFileName('image/jpeg'), { type: 'image/jpeg' });
    await navigator.share({ files: [file], title: 'Collage' });
    setStatus('Shared');
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      setStatus('Share cancelled');
      return;
    }
    setStatus(`Share failed: ${error instanceof Error ? error.message : String(error)}`, 6000);
  }
}

// endregion

// region Chrome wiring

document.getElementById('undo')?.addEventListener('click', () => {
  if (editor.undo()) {
    recomputeGeometry();
    render();
  }
});

document.getElementById('zoomToggle')?.addEventListener('click', () => {
  const active = machine.getZoom().scale !== 1 || !machine['zoomMode' as never];
  void active;
  const enabled = (document.getElementById('zoomToggle') as HTMLElement).classList.toggle('on');
  machine.setZoomMode(enabled);
  if (enabled) setStatus('Zoom mode: drag to pan, pinch to magnify');
});

// region Colour picker — a port of ColourWheelView, ColourSampleView and dialog_colour_picker.xml

/** `Color.HSVToColor`, opaque. Hue in degrees, saturation/value in 0..1. */
function hsvToRgb(hueDeg: number, saturationIn: number, valueIn: number): number {
  const h = (((hueDeg % 360) + 360) % 360);
  const sat = Math.min(1, Math.max(0, saturationIn));
  const val = Math.min(1, Math.max(0, valueIn));
  const c = val * sat;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = val - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return (
    ((Math.round((r + m) * 255) << 16) |
      (Math.round((g + m) * 255) << 8) |
      Math.round((b + m) * 255)) >>>
    0
  );
}

/** `Color.colorToHSV`. */
function rgbToHsv(rgb: number): { hue: number; saturation: number; value: number } {
  const r = ((rgb >> 16) & 0xff) / 255;
  const g = ((rgb >> 8) & 0xff) / 255;
  const b = (rgb & 0xff) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let hue = 0;
  if (delta > 0) {
    if (max === r) hue = 60 * (((g - b) / delta) % 6);
    else if (max === g) hue = 60 * ((b - r) / delta + 2);
    else hue = 60 * ((r - g) / delta + 4);
  }
  if (hue < 0) hue += 360;
  return { hue, saturation: max === 0 ? 0 : delta / max, value: max };
}

/** `ColourWheelMath.hueAt`: degrees, matching a sweep gradient that starts at 3 o'clock. */
function hueAtPoint(x: number, y: number, centreX: number, centreY: number): number {
  const degrees = (Math.atan2(y - centreY, x - centreX) * 180) / Math.PI;
  const wrapped = degrees % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

/** `ColourWheelMath.saturationValue`: sat left→right, value bottom→top. */
function saturationValueAt(
  x: number,
  y: number,
  left: number,
  top: number,
  side: number,
): { saturation: number; value: number } {
  if (side <= 0) return { saturation: 0, value: 1 };
  return {
    saturation: Math.min(1, Math.max(0, (x - left) / side)),
    value: Math.min(1, Math.max(0, 1 - (y - top) / side)),
  };
}

/**
 * Capture is best-effort.
 *
 * `setPointerCapture` throws `NotFoundError` when the pointer is no longer active, and an unguarded
 * call aborts the whole handler *before* the gesture logic runs — silently, because a listener's
 * exception never reaches the caller. That exact mistake broke the photo gestures once; repeating it
 * in these two canvases broke the colour wheel's sampling the same way.
 */
function tryPointerCapture(element: Element, pointerId: number): void {
  const target = element as Element & { setPointerCapture?: (id: number) => void };
  try {
    target.setPointerCapture?.(pointerId);
  } catch (error) {
    noteError('capture', error);
  }
}

const colourDialog = document.getElementById('colourDialog') as HTMLDialogElement;
const colourWheelCanvas = document.getElementById('colourWheel') as HTMLCanvasElement;
const colourSampleCanvas = document.getElementById('colourSample') as HTMLCanvasElement;
/** The panel and its caption belong together: both go when there is no collage to sample. */
const colourSamplePanel = colourSampleCanvas.parentElement as HTMLElement;
const colourHintEl = document.querySelector<HTMLElement>('.colour-hint') as HTMLElement;
const colourPreviewEl = document.getElementById('colourPreview') as HTMLElement;
const colourValueEl = document.getElementById('colourValue') as HTMLElement;

let wheelHue = 0;
let wheelSaturation = 1;
let wheelValue = 1;
let colourPickerTarget: ((rgb: number) => void) | null = null;

// The wheel's geometry, recomputed on resize — the app derives it from `min(width, height)`.
const wheelGeometry = { centreX: 0, centreY: 0, ringRadius: 0, ringWidth: 0, side: 0, left: 0, top: 0 };

function layoutWheel(): void {
  const rect = colourWheelCanvas.getBoundingClientRect();
  const dpr = Math.max(1, Math.min(3, globalThis.devicePixelRatio ?? 1));
  colourWheelCanvas.width = Math.max(1, Math.round(rect.width * dpr));
  colourWheelCanvas.height = Math.max(1, Math.round(rect.height * dpr));
  const size = Math.min(rect.width, rect.height);
  const g = wheelGeometry;
  // 4dp inset, a ring 22% of the radius, and a square 1.2x the ring's inner radius — all as the app
  // computes them.
  g.centreX = rect.width / 2;
  g.centreY = rect.height / 2;
  g.ringRadius = size / 2 - 4;
  g.ringWidth = g.ringRadius * 0.22;
  g.side = (g.ringRadius - g.ringWidth) * 1.2;
  g.left = g.centreX - g.side / 2;
  g.top = g.centreY - g.side / 2;
  colourWheelCanvas.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawWheel(): void {
  const ctx = colourWheelCanvas.getContext('2d');
  if (ctx === null || wheelGeometry.ringRadius <= 0) return;
  const g = wheelGeometry;
  const dpr = Math.max(1, Math.min(3, globalThis.devicePixelRatio ?? 1));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, colourWheelCanvas.width, colourWheelCanvas.height);

  // Hue ring: a sweep gradient starting at 3 o'clock, the same six stops as the app.
  const ring = ctx.createConicGradient(0, g.centreX, g.centreY);
  const stops = ['#FF0000', '#FFFF00', '#00FF00', '#00FFFF', '#0000FF', '#FF00FF', '#FF0000'];
  stops.forEach((colour, index) => ring.addColorStop(index / (stops.length - 1), colour));
  ctx.strokeStyle = ring;
  ctx.lineWidth = g.ringWidth;
  ctx.beginPath();
  ctx.arc(g.centreX, g.centreY, g.ringRadius - g.ringWidth / 2, 0, Math.PI * 2);
  ctx.stroke();

  // Saturation left→right (white to the pure hue), then brightness bottom→top (transparent→black).
  const tint = ctx.createLinearGradient(g.left, 0, g.left + g.side, 0);
  tint.addColorStop(0, '#FFFFFF');
  tint.addColorStop(1, `#${hsvToRgb(wheelHue, 1, 1).toString(16).padStart(6, '0')}`);
  ctx.fillStyle = tint;
  ctx.fillRect(g.left, g.top, g.side, g.side);

  const shade = ctx.createLinearGradient(0, g.top, 0, g.top + g.side);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(1, '#000000');
  ctx.fillStyle = shade;
  ctx.fillRect(g.left, g.top, g.side, g.side);

  // Markers: the hue knob on the ring, the saturation/value knob in the square.
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2;
  const radians = (wheelHue * Math.PI) / 180;
  const markerRadius = g.ringRadius - g.ringWidth / 2;
  ctx.beginPath();
  ctx.arc(
    g.centreX + markerRadius * Math.cos(radians),
    g.centreY + markerRadius * Math.sin(radians),
    g.ringWidth * 0.42,
    0,
    Math.PI * 2,
  );
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(
    g.left + wheelSaturation * g.side,
    g.top + (1 - wheelValue) * g.side,
    6,
    0,
    Math.PI * 2,
  );
  ctx.stroke();
}

function currentPickerRgb(): number {
  return hsvToRgb(wheelHue, wheelSaturation, wheelValue);
}

function refreshColourPreview(): void {
  const rgb = currentPickerRgb();
  colourPreviewEl.style.background = rgbToHex(rgb);
  colourValueEl.textContent = `#${(rgb & 0xffffff).toString(16).toUpperCase().padStart(6, '0')}`;
}

function setWheelRgb(rgb: number): void {
  const hsv = rgbToHsv(rgb);
  wheelHue = hsv.hue;
  wheelSaturation = hsv.saturation;
  wheelValue = hsv.value;
}

// --- the wheel's touch handling, mirroring ColourWheelView.onTouchEvent -----------
let wheelPointer: number | null = null;

function handleWheelPoint(clientX: number, clientY: number): boolean {
  const rect = colourWheelCanvas.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  const g = wheelGeometry;
  const inSquare =
    x >= g.left && x <= g.left + g.side && y >= g.top && y <= g.top + g.side;
  if (inSquare) {
    const sv = saturationValueAt(x, y, g.left, g.top, g.side);
    wheelSaturation = sv.saturation;
    wheelValue = sv.value;
  } else if (Math.hypot(x - g.centreX, y - g.centreY) >= g.ringRadius - g.ringWidth) {
    wheelHue = hueAtPoint(x, y, g.centreX, g.centreY);
  } else {
    return false;
  }
  drawWheel();
  refreshColourPreview();
  return true;
}

colourWheelCanvas.addEventListener('pointerdown', (event) => {
  event.preventDefault();
  wheelPointer = event.pointerId;
  tryPointerCapture(colourWheelCanvas, event.pointerId);
  handleWheelPoint(event.clientX, event.clientY);
});
colourWheelCanvas.addEventListener('pointermove', (event) => {
  if (wheelPointer !== event.pointerId) return;
  event.preventDefault();
  handleWheelPoint(event.clientX, event.clientY);
});
colourWheelCanvas.addEventListener('pointerup', () => {
  wheelPointer = null;
});
colourWheelCanvas.addEventListener('pointercancel', () => {
  wheelPointer = null;
});

// --- the collage sampler, mirroring ColourSampleView ------------------------------
const sampleView = {
  /** Zoom, as drawn-size per source-pixel. */
  scale: 1,
  minScale: 1,
  maxScale: 1,
  offsetX: 0,
  offsetY: 0,
  markerX: 0,
  markerY: 0,
  hasMarker: false,
  snapshot: null as HTMLCanvasElement | null,
  pointers: new Map<number, { x: number; y: number }>(),
  /**
   * True from the moment a second finger lands until **every** finger has been lifted.
   *
   * While it is true the collage may only be zoomed and panned: no colour is sampled, because the
   * image is moving under the finger and sampling it would report colours from wherever it happened
   * to be that frame. Resampling is deliberately deferred to the *next* fresh touch rather than
   * resuming when one finger of the pinch lifts.
   */
  suspended: false,
  pinchDistance: 1,
  pinchScale: 1,
  /** The transform as it was when the pinch started — an anchor must come from a fixed reference. */
  pinchOffsetX: 0,
  pinchOffsetY: 0,
  pinchFocus: { x: 0, y: 0 },
};

const MAX_MAGNIFICATION = 24;

/** `dialog_colour_picker.xml`: the sample panel is `match_parent` x 190dp. */
const SAMPLE_PANEL_HEIGHT = 190;

function sampleViewSize(): { width: number; height: number } {
  const rect = colourSampleCanvas.getBoundingClientRect();
  return { width: rect.width, height: rect.height };
}

/**
 * Keeps the image legally placed, exactly as `ColourSampleView.clampOffsets` does.
 *
 * An axis where the image is **smaller** than the view stays centred; only an axis where it
 * overflows is clamped to the view edges. Clamping unconditionally forces a centred offset to 0,
 * which teleports a fitted image into the top-left corner the first time anything calls this — that
 * was the collage "jumping around" while it was being resized.
 */
function clampSampleOffsets(): void {
  const { width, height } = sampleViewSize();
  const snapshot = sampleView.snapshot;
  if (snapshot === null) return;
  const drawnWidth = snapshot.width * sampleView.scale;
  const drawnHeight = snapshot.height * sampleView.scale;
  sampleView.offsetX =
    drawnWidth <= width
      ? (width - drawnWidth) / 2
      : Math.min(0, Math.max(width - drawnWidth, sampleView.offsetX));
  sampleView.offsetY =
    drawnHeight <= height
      ? (height - drawnHeight) / 2
      : Math.min(0, Math.max(height - drawnHeight, sampleView.offsetY));
}

/**
 * How much vertical space the dialog can give the sample panel.
 *
 * The panel is the only row of the colour picker that may shrink (see `dialog#colourDialog` in
 * collage.html), so the budget is the dialog's own cap minus every *other* row — measured, not
 * hardcoded, so the title, the hint and the action row can change without this drifting.
 */
function sampleHeightBudget(): number {
  const panel = colourSampleCanvas.parentElement;
  const style = getComputedStyle(colourDialog);
  // Padding *and* border: 1px top and bottom is all it takes to make the dialog one pixel taller
  // than the frame, which turns a fitting dialog into a scrolling one.
  let used =
    Number.parseFloat(style.paddingTop) +
    Number.parseFloat(style.paddingBottom) +
    Number.parseFloat(style.borderTopWidth) +
    Number.parseFloat(style.borderBottomWidth);
  for (const child of Array.from(colourDialog.children)) {
    if (child === panel) continue;
    const childStyle = getComputedStyle(child);
    used +=
      child.getBoundingClientRect().height +
      Number.parseFloat(childStyle.marginTop) +
      Number.parseFloat(childStyle.marginBottom);
  }
  // The same cap the stylesheet applies; floored so a tiny window still gets a usable picker.
  // Two pixels of slack under the CSS cap (`100vh - 24px`), for sub-pixel rounding.
  const frame = Math.max(360, globalThis.innerHeight - 26);
  // `getComputedStyle().margin*` is "auto" or "" in some states; a NaN here would propagate into
  // `panel.style.width = "NaNpx"`, which the browser ignores silently.
  const budget = frame - used;
  return Number.isFinite(budget) ? Math.floor(budget) : 300;
}

function layoutSampleView(): void {
  const panel = colourSampleCanvas.parentElement;
  if (panel !== null) {
    // The panel is the **allocated estate**, exactly as `dialog_colour_picker.xml` declares it:
    // `match_parent` wide by 190dp tall. The collage is fitted *inside* that box and can be zoomed
    // up to fill it (24x the fit, as `ColourSampleView.MAX_MAGNIFICATION` sets), so a tall collage
    // shows bands at 1x and covers the panel once pinched — the app's behaviour.
    //
    // An earlier version shrink-wrapped the panel to the collage's own aspect ratio, which looked
    // tidy and was wrong: it capped the preview at the collage's size, so zooming had less estate
    // to fill than the dialog could offer. The only thing the height still gives way to is the
    // frame, on a short viewport.
    panel.style.width = '100%';
    panel.style.height = `${Math.max(88, Math.min(SAMPLE_PANEL_HEIGHT, sampleHeightBudget()))}px`;
  }
  const { width, height } = sampleViewSize();
  const dpr = Math.max(1, Math.min(3, globalThis.devicePixelRatio ?? 1));
  colourSampleCanvas.width = Math.max(1, Math.round(width * dpr));
  colourSampleCanvas.height = Math.max(1, Math.round(height * dpr));
  const snapshot = sampleView.snapshot;
  if (snapshot !== null && width > 0 && height > 0) {
    // Fit: the whole collage visible at 1x, magnifiable to 24x so a detail can be sampled.
    sampleView.minScale = Math.min(width / snapshot.width, height / snapshot.height);
    sampleView.maxScale = sampleView.minScale * MAX_MAGNIFICATION;
    sampleView.scale = sampleView.minScale;
    sampleView.offsetX = (width - snapshot.width * sampleView.scale) / 2;
    sampleView.offsetY = (height - snapshot.height * sampleView.scale) / 2;
  }
  drawSampleView();
}

function drawSampleView(): void {
  const ctx = colourSampleCanvas.getContext('2d');
  if (ctx === null) return;
  const dpr = Math.max(1, Math.min(3, globalThis.devicePixelRatio ?? 1));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const { width, height } = sampleViewSize();
  ctx.clearRect(0, 0, width, height);
  const snapshot = sampleView.snapshot;
  if (snapshot === null) return;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(
    snapshot,
    sampleView.offsetX,
    sampleView.offsetY,
    snapshot.width * sampleView.scale,
    snapshot.height * sampleView.scale,
  );
  if (sampleView.hasMarker) {
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(sampleView.markerX, sampleView.markerY, 9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(sampleView.markerX, sampleView.markerY, 9, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** Reads the colour under a point of the *rendered* sample, before the marker is drawn over it. */
function sampleColourAt(x: number, y: number): void {
  const snapshot = sampleView.snapshot;
  const ctx = colourSampleCanvas.getContext('2d');
  if (snapshot === null || ctx === null) return;
  // Sample from the snapshot itself, so neither the marker nor earlier marks can be picked up.
  const sourceX = Math.floor((x - sampleView.offsetX) / sampleView.scale);
  const sourceY = Math.floor((y - sampleView.offsetY) / sampleView.scale);
  if (sourceX < 0 || sourceY < 0 || sourceX >= snapshot.width || sourceY >= snapshot.height) return;
  const sourceCtx = snapshot.getContext('2d');
  if (sourceCtx === null) return;
  const data = sourceCtx.getImageData(sourceX, sourceY, 1, 1).data;
  const rgb = ((data[0] as number) << 16) | ((data[1] as number) << 8) | (data[2] as number);
  sampleView.markerX = x;
  sampleView.markerY = y;
  sampleView.hasMarker = true;
  setWheelRgb(rgb);
  drawWheel();
  refreshColourPreview();
  drawSampleView();
}

function sampleLocal(event: PointerEvent): { x: number; y: number } {
  const rect = colourSampleCanvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

colourSampleCanvas.addEventListener('pointerdown', (event) => {
  event.preventDefault();
  tryPointerCapture(colourSampleCanvas, event.pointerId);
  const point = sampleLocal(event);
  sampleView.pointers.set(event.pointerId, point);
  if (sampleView.pointers.size === 1) {
    // A fresh single touch samples; a touch added *during* a gesture does not.
    if (!sampleView.suspended) sampleColourAt(point.x, point.y);
  } else if (sampleView.pointers.size === 2) {
    const [a, b] = [...sampleView.pointers.values()];
    if (a !== undefined && b !== undefined) {
      // From here until every finger lifts, this is a resize/reposition gesture, not a sample.
      sampleView.suspended = true;
      sampleView.pinchDistance = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
      sampleView.pinchScale = sampleView.scale;
      sampleView.pinchOffsetX = sampleView.offsetX;
      sampleView.pinchOffsetY = sampleView.offsetY;
      sampleView.pinchFocus = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
  }
});

colourSampleCanvas.addEventListener('pointermove', (event) => {
  if (!sampleView.pointers.has(event.pointerId)) return;
  event.preventDefault();
  const point = sampleLocal(event);
  sampleView.pointers.set(event.pointerId, point);

  if (sampleView.pointers.size >= 2) {
    const [a, b] = [...sampleView.pointers.values()];
    if (a === undefined || b === undefined) return;
    const distance = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
    const focus = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const target = Math.min(
      sampleView.maxScale,
      Math.max(sampleView.minScale, (sampleView.pinchScale * distance) / sampleView.pinchDistance),
    );
    // Keep the point under the pinch focus fixed while scaling, then follow the focus drift.
    // The anchor must come from the transform captured at pinch start: deriving it from the
    // *current* offsets re-anchors every frame against an already-moved image, which is what made
    // the collage creep and jump while being resized.
    const sourceFocusX = (sampleView.pinchFocus.x - sampleView.pinchOffsetX) / sampleView.pinchScale;
    const sourceFocusY = (sampleView.pinchFocus.y - sampleView.pinchOffsetY) / sampleView.pinchScale;
    sampleView.scale = target;
    sampleView.offsetX = focus.x - sourceFocusX * target;
    sampleView.offsetY = focus.y - sourceFocusY * target;
    clampSampleOffsets();
    drawSampleView();
    return;
  }

  // Still suspended: a leftover finger from a finished pinch must not start sampling.
  if (!sampleView.suspended) sampleColourAt(point.x, point.y);
});

function endSamplePointer(event: PointerEvent): void {
  sampleView.pointers.delete(event.pointerId);
  // Only a completely lifted hand ends the gesture; one finger left down is still mid-gesture.
  if (sampleView.pointers.size === 0) sampleView.suspended = false;
}

colourSampleCanvas.addEventListener('pointerup', endSamplePointer);
colourSampleCanvas.addEventListener('pointercancel', endSamplePointer);

/**
 * The area the collage itself occupies on screen.
 *
 * Gripping the whole canvas would frame the grid with the canvas's own dark padding — the grid is
 * square and the canvas is tall, so the snapshot arrived with black bands above and below and the
 * collage was reduced to a small square in the middle of the picker's preview. Text boxes may hang
 * outside the grid, so their rotated bounding boxes are included too.
 */
function collageContentBounds(): { left: number; top: number; width: number; height: number } | null {
  if (!geometry.isUsable) return null;
  // Half of the outermost border sits outside the grid rectangle; keep it whole.
  const border = style.borderWidthDp > 0 ? Math.max(1, style.borderWidthDp / 2) : 0;
  let left = geometry.gridLeft - border;
  let top = geometry.gridTop - border;
  let right = geometry.gridLeft + geometry.gridWidth + border;
  let bottom = geometry.gridTop + geometry.gridHeight + border;

  for (const box of editor.state.texts) {
    const rect = TextBoxGeometry.rect(
      box as never,
      geometry.gridLeft,
      geometry.gridTop,
      geometry.gridWidth,
      geometry.gridHeight,
    );
    const boxWidth = rect.right - rect.left;
    const boxHeight = rect.bottom - rect.top;
    if (boxWidth <= 0 || boxHeight <= 0) continue;
    const radians = ((box.rotationDeg ?? 0) * Math.PI) / 180;
    const cos = Math.abs(Math.cos(radians));
    const sin = Math.abs(Math.sin(radians));
    // Axis-aligned bounds of the rotated rectangle.
    const halfWidth = (boxWidth * cos + boxHeight * sin) / 2;
    const halfHeight = (boxWidth * sin + boxHeight * cos) / 2;
    const centreX = (rect.left + rect.right) / 2;
    const centreY = (rect.top + rect.bottom) / 2;
    left = Math.min(left, centreX - halfWidth);
    top = Math.min(top, centreY - halfHeight);
    right = Math.max(right, centreX + halfWidth);
    bottom = Math.max(bottom, centreY + halfHeight);
  }

  const width = right - left;
  const height = bottom - top;
  if (width < 1 || height < 1) return null;
  return { left, top, width, height };
}

/**
 * The collage alone, at twice its on-screen size and capped, so the picker can magnify it without
 * showing the blur of an upscaled screen grab.
 */
function makeCollageSnapshot(): HTMLCanvasElement | null {
  if (view.width <= 0 || view.height <= 0) return null;
  const bounds = collageContentBounds();
  if (bounds === null) return null;
  const factor = Math.min(2, Math.max(1, 2400 / Math.max(bounds.width, bounds.height)));
  const snapshot = document.createElement('canvas');
  snapshot.width = Math.round(bounds.width * factor);
  snapshot.height = Math.round(bounds.height * factor);
  const ctx = snapshot.getContext('2d', { willReadFrequently: true });
  if (ctx === null) return null;
  ctx.scale(factor, factor);
  // Fill the whole surface, including anything a hanging text box exposes outside the grid.
  ctx.fillStyle = PALETTE.canvasBg;
  ctx.fillRect(0, 0, bounds.width, bounds.height);
  ctx.translate(-bounds.left, -bounds.top);
  drawCollage(ctx, editor.state, geometry, view, bitmaps, {
    style,
    pxPerDp: 1,
    labels: false,
  });
  return snapshot;
}

/**
 * The one colour picker, used by every colour in the app — the grid's cell and border, and each of
 * a text box's three colours.
 */
function openColourPicker(initialRgb: number, onPicked: (rgb: number) => void): void {
  colourPickerTarget = onPicked;
  setWheelRgb(initialRgb);
  sampleView.snapshot = makeCollageSnapshot();
  sampleView.hasMarker = false;
  // An empty collage has nothing to sample, so the whole section goes rather than showing an empty
  // box that looks like a rendering failure — and the picker is a good deal shorter without it,
  // which on a phone is the difference between the buttons being on screen or not.
  const samplable = sampleView.snapshot !== null;
  colourSamplePanel.hidden = !samplable;
  colourHintEl.hidden = !samplable;
  if (!samplable) {
    colourSamplePanel.style.removeProperty('width');
    colourSamplePanel.style.removeProperty('height');
  }
  // A finger that never reported its lift (a file dialog, a system gesture, a phone call) leaves a
  // pointer in the machine, and while one is held *every* touch is treated as a gesture and has its
  // click suppressed — including the taps on this dialog's own buttons. Start from a clean slate so
  // the dialog can always be dismissed.
  resetPointerState();
  colourDialog.showModal();
  // Focus the dialog itself, so opening it does not draw a focus ring around Cancel — the app
  // shows no focused control here. Tab still reaches every button.
  colourDialog.focus();
  layoutRetries = 0;
  paintColourPicker();
  refreshColourPreview();
}

function closeColourPicker(): void {
  colourPickerTarget = null;
  colourDialog.close();
}

document.getElementById('colourCancel')?.addEventListener('click', closeColourPicker);

// Two more ways out, because a dialog that cannot be dismissed traps the whole screen: a tap on the
// backdrop (the click target is the dialog element itself, not its content) and the platform's own
// cancel gesture — Escape, and the Back button on Android.
colourDialog.addEventListener('click', (event) => {
  if (event.target === colourDialog) closeColourPicker();
});
colourDialog.addEventListener('cancel', () => {
  colourPickerTarget = null;
});

document.getElementById('colourOk')?.addEventListener('click', () => {
  const picked = currentPickerRgb();
  const target = colourPickerTarget;
  colourPickerTarget = null;
  colourDialog.close();
  target?.(picked);
});

/**
 * Paints both canvases, but only once their boxes have a size.
 *
 * The picker is opened from inside another modal dialog, in an iframe, sometimes with the page
 * zoomed, and a canvas measured before layout gives a zero box — which silently draws nothing
 * (`ringRadius` goes negative and `drawWheel` returns). Rather than trust the first synchronous
 * measurement, retry on the next frames until there is something to paint, for a bounded time.
 * A blank colour wheel with no message is the worst possible outcome here: it looks like a freeze.
 */
function paintColourPicker(): void {
  if (!colourDialog.open) return;
  const rect = colourWheelCanvas.getBoundingClientRect();
  if (rect.width < 8 || rect.height < 8) {
    if (++layoutRetries <= 30) {
      globalThis.requestAnimationFrame(paintColourPicker);
      return;
    }
    layoutRetries = 0;
    setStatus('Colour picker could not measure its canvas — close and reopen it', 8000);
    return;
  }
  layoutRetries = 0;
  // Each step is isolated: one failing must not leave the other blank, and on a phone there is no
  // console to notice it did.
  try {
    layoutWheel();
    drawWheel();
  } catch (error) {
    noteError('wheel', error);
    setStatus(`Colour wheel failed: ${error instanceof Error ? error.message : String(error)}`, 8000);
  }
  try {
    layoutSampleView();
  } catch (error) {
    noteError('sample', error);
  }
}

let layoutRetries = 0;

globalThis.addEventListener('resize', () => {
  if (!colourDialog.open) return;
  layoutRetries = 0;
  paintColourPicker();
});

// region Uncaught failures are shown, not swallowed
//
// On a phone there is no console. The port's own history is a list of failures that looked like
// "the feature does nothing", and this dialog's predecessor is the reason this exists: a throw
// inside an event listener leaves a half-painted modal on screen with no way to tell whether the
// app is frozen or merely broken. The status toast is the app's existing channel for an outcome
// the user has to read, so an uncaught error goes there — and into the diagnostics array, where a
// `?autotest` run can find it.
globalThis.addEventListener('error', (event) => {
  noteError('uncaught', event.message);
  setStatus(`Something went wrong: ${event.message}`, 8000);
});
globalThis.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason instanceof Error ? event.reason.message : String(event.reason);
  noteError('unhandledrejection', reason);
  setStatus(`Something went wrong: ${reason}`, 8000);
});

// endregion

// endregion

// region Text dialog — a port of `dialog_text.xml` and `MainActivity.showTextDialog`

/**
 * Android font family -> a stack a browser can actually draw.
 *
 * The app names ten platform families explicitly. Six have no web equivalent at all, so each is
 * approximated by the nearest thing CSS offers — weight for light/medium, narrow faces for
 * condensed, and so on. This is the least faithful part of the port and it is a product decision,
 * not a bug: see §5.1 of WEB-PORT-FEASIBILITY.md.
 */
type FontStack = { family: string; weight?: string; smallCaps?: boolean };

const FONT_STACKS: Record<string, FontStack> = {
  'sans-serif': { family: 'system-ui, Roboto, Arial, sans-serif' },
  'sans-serif-light': { family: 'system-ui, Roboto, Arial, sans-serif', weight: '300' },
  'sans-serif-medium': { family: 'system-ui, Roboto, Arial, sans-serif', weight: '500' },
  'sans-serif-condensed': { family: '"Roboto Condensed", "Arial Narrow", sans-serif' },
  'sans-serif-smallcaps': { family: 'system-ui, Roboto, Arial, sans-serif', smallCaps: true },
  serif: { family: 'Georgia, "Times New Roman", serif' },
  'serif-monospace': { family: '"Courier New", Courier, monospace' },
  monospace: { family: 'ui-monospace, "Courier New", monospace' },
  casual: { family: '"Comic Sans MS", "Segoe Print", cursive' },
  cursive: { family: 'cursive' },
};

/** What an unknown family falls back to — the same entry `sans-serif` uses. */
const DEFAULT_FONT_STACK: FontStack = { family: 'system-ui, Roboto, Arial, sans-serif' };

/** The picker labels, word for word from `strings.xml`. */
const FONT_DISPLAY: ReadonlyArray<readonly [string, string]> = [
  ['sans-serif', 'Sans serif'],
  ['sans-serif-light', 'Light'],
  ['sans-serif-medium', 'Medium'],
  ['sans-serif-condensed', 'Condensed'],
  ['sans-serif-smallcaps', 'Small caps'],
  ['serif', 'Serif'],
  ['serif-monospace', 'Serif mono'],
  ['monospace', 'Monospace'],
  ['casual', 'Casual'],
  ['cursive', 'Script'],
];

/** The `font` shorthand Canvas 2D accepts, for a box's family and style. */
function canvasFont(family: string, bold: boolean, italic: boolean, sizePx: number): string {
  const mapped = FONT_STACKS[family] ?? DEFAULT_FONT_STACK;
  const style = italic ? 'italic ' : '';
  const weight = bold ? '700' : (mapped.weight ?? '400');
  return `${style}${weight} ${sizePx}px ${mapped.family}`;
}

/** The same mapping as a CSS declaration, for the dialog's own preview. */
function cssFont(family: string, bold: boolean, italic: boolean): string {
  const mapped = FONT_STACKS[family] ?? DEFAULT_FONT_STACK;
  return `${italic ? 'italic ' : ''}${bold ? '700' : (mapped.weight ?? '400')} 15px ${mapped.family}`;
}

/** `#abc` -> `#aabbcc`, so a palette entry and an arbitrary colour can be compared. */
function normaliseHex(value: string): string {
  const trimmed = value.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
  }
  return /^#[0-9a-f]{6}$/.test(trimmed) ? trimmed : '#000000';
}

const hexToRgb = (hex: string): number => Number.parseInt(normaliseHex(hex).slice(1), 16);
const rgbToHex = (rgb: number): string => `#${(rgb & 0xffffff).toString(16).padStart(6, '0')}`;
const rgbOf = (argb: number): number => argb & 0xffffff;
const alphaOfArgb = (argb: number): number => (argb >>> 24) & 0xff;
const withAlpha = (rgb: number, alpha: number): number =>
  ((rgb & 0xffffff) | (Math.min(255, Math.max(0, Math.round(alpha))) << 24)) | 0;
/** Kotlin `percentOf`: 0-255 alpha as a rounded percentage. */
const percentOfAlpha = (alpha: number): number => Math.round((alpha * 100) / 255);
/** Kotlin `alphaOf`: a percentage back to 0-255, truncating like Int division. */
const alphaOfPercent = (percent: number): number =>
  Math.trunc((Math.min(100, Math.max(0, percent)) * 255) / 100);

const PALETTE_RGB: readonly number[] = SHARED_PALETTE.map(hexToRgb);
const isPaletteRgb = (rgb: number): boolean => PALETTE_RGB.includes(rgb);
/** The app's defaults: grey text, fully transparent background and border. */
const OPAQUE = 255;

interface TextDraft {
  readonly id: number;
  readonly isNew: boolean;
  readonly original: TextBox | null;
  textRgb: number;
  backgroundRgb: number;
  backgroundAlpha: number;
  borderRgb: number;
  borderAlpha: number;
}

let textDraft: TextDraft | null = null;

const textDialog = document.getElementById('textDialog') as HTMLDialogElement;
const textTitle = document.getElementById('textTitle') as HTMLElement;
const textContent = document.getElementById('textContent') as HTMLTextAreaElement;
const textFont = document.getElementById('textFont') as HTMLSelectElement;
const textBold = document.getElementById('textBold') as HTMLInputElement;
const textItalic = document.getElementById('textItalic') as HTMLInputElement;
const textColourSwatches = document.getElementById('textColourSwatches') as HTMLElement;
const textBackgroundSwatches = document.getElementById('textBackgroundSwatches') as HTMLElement;
const textBorderSwatches = document.getElementById('textBorderSwatches') as HTMLElement;
const backgroundOpacity = document.getElementById('backgroundOpacity') as HTMLInputElement;
const borderOpacity = document.getElementById('borderOpacity') as HTMLInputElement;
const backgroundOpacityValue = document.getElementById('backgroundOpacityValue') as HTMLElement;
const borderOpacityValue = document.getElementById('borderOpacityValue') as HTMLElement;
const backgroundOpacityRow = document.getElementById('backgroundOpacityRow') as HTMLElement;
const borderOpacityRow = document.getElementById('borderOpacityRow') as HTMLElement;
const textDeleteButton = document.getElementById('textDelete') as HTMLButtonElement;

/** Lays out one palette row; the selected entry gets the accent ring. */
function buildPaletteRow(
  container: HTMLElement,
  currentRgb: number,
  onPick: (rgb: number) => void,
): void {
  container.replaceChildren();
  for (const [index, hex] of SHARED_PALETTE.entries()) {
    const rgb = PALETTE_RGB[index] as number;
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.style.background = hex;
    swatch.title = hex;
    swatch.setAttribute('aria-label', hex);
    swatch.setAttribute('aria-pressed', String(rgb === (currentRgb & 0xffffff)));
    swatch.addEventListener('click', () => onPick(rgb));
    container.append(swatch);
  }
}

function refreshTextSwatches(): void {
  const draft = textDraft;
  if (draft === null) return;

  buildPaletteRow(textColourSwatches, draft.textRgb, (rgb) => {
    draft.textRgb = rgb;
    refreshTextSwatches();
    refreshTextPreview();
  });
  buildPaletteRow(textBackgroundSwatches, draft.backgroundRgb, (rgb) => {
    draft.backgroundRgb = rgb;
    // Picking a colour after "None" makes it visible again, as on Android.
    if (draft.backgroundAlpha === 0) draft.backgroundAlpha = OPAQUE;
    refreshTextSwatches();
    refreshOpacities();
  });
  buildPaletteRow(textBorderSwatches, draft.borderRgb, (rgb) => {
    draft.borderRgb = rgb;
    if (draft.borderAlpha === 0) draft.borderAlpha = OPAQUE;
    refreshTextSwatches();
    refreshOpacities();
  });

  // "None" and "any colour" sit beside their section labels.
  for (const button of document.querySelectorAll<HTMLButtonElement>('.none-swatch')) {
    const which = button.dataset.none;
    button.setAttribute(
      'aria-pressed',
      String(which === 'background' ? draft.backgroundAlpha === 0 : draft.borderAlpha === 0),
    );
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('.custom-swatch')) {
    const which = button.dataset.custom;
    if (which === 'text') {
      button.style.setProperty('--custom-colour', rgbToHex(draft.textRgb));
      button.setAttribute('aria-pressed', String(!isPaletteRgb(draft.textRgb)));
    } else if (which === 'background') {
      button.style.setProperty('--custom-colour', rgbToHex(draft.backgroundRgb));
      button.setAttribute(
        'aria-pressed',
        String(draft.backgroundAlpha > 0 && !isPaletteRgb(draft.backgroundRgb)),
      );
    } else {
      button.style.setProperty('--custom-colour', rgbToHex(draft.borderRgb));
      button.setAttribute(
        'aria-pressed',
        String(draft.borderAlpha > 0 && !isPaletteRgb(draft.borderRgb)),
      );
    }
  }
}

/**
 * Drives the two opacity sliders.
 *
 * With no colour chosen there is nothing to make transparent, so the slider is disabled and its
 * label dimmed — until a colour is picked again, which restores full opacity.
 */
function refreshOpacities(): void {
  const draft = textDraft;
  if (draft === null) return;

  const backgroundPercent = percentOfAlpha(draft.backgroundAlpha);
  const borderPercent = percentOfAlpha(draft.borderAlpha);
  backgroundOpacity.value = String(backgroundPercent);
  borderOpacity.value = String(borderPercent);
  backgroundOpacityValue.textContent = `${backgroundPercent}%`;
  borderOpacityValue.textContent = `${borderPercent}%`;

  const backgroundOn = draft.backgroundAlpha > 0;
  backgroundOpacity.disabled = !backgroundOn;
  backgroundOpacityRow.classList.toggle('disabled', !backgroundOn);

  const borderOn = draft.borderAlpha > 0;
  borderOpacity.disabled = !borderOn;
  borderOpacityRow.classList.toggle('disabled', !borderOn);
}

/** The field previews the chosen style, font and colour as they change. */
function refreshTextPreview(): void {
  const draft = textDraft;
  if (draft === null) return;
  const family = textFont.value;
  textContent.style.font = cssFont(family, textBold.checked, textItalic.checked);
  textContent.style.color = rgbToHex(draft.textRgb);
  // The dropdown shows the current font in that font, too.
  textFont.style.font = cssFont(family, false, false);
  const mapped = FONT_STACKS[family];
  textFont.style.fontVariantCaps = mapped?.smallCaps === true ? 'small-caps' : 'normal';
}

function openTextDialog(existing: TextBox | null): void {
  if (textFont.options.length === 0) {
    for (const [value, label] of FONT_DISPLAY) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      option.style.fontFamily = (FONT_STACKS[value] ?? { family: 'sans-serif' }).family;
      textFont.append(option);
    }
  }

  // `newTextBox()` defaults: grey text, transparent background and border, bold, centred.
  const box =
    existing ??
    new TextBox({
      id: editor.nextTextId(),
      text: 'Text',
      centerX: 0.5,
      centerY: 0.5,
      width: 0.62,
      height: 0.16,
      rotationDeg: 0,
      alignment: 'CENTER',
      bold: true,
      italic: false,
      textColor: withAlpha(hexToRgb('#C8CCD4'), OPAQUE),
      backgroundColor: withAlpha(hexToRgb('#FFFFFF'), 0),
      borderColor: withAlpha(hexToRgb('#FFFFFF'), 0),
      fontFamily: 'sans-serif',
    });

  textDraft = {
    id: box.id,
    isNew: existing === null,
    original: existing,
    textRgb: rgbOf(box.textColor),
    backgroundRgb: rgbOf(box.backgroundColor),
    backgroundAlpha: alphaOfArgb(box.backgroundColor),
    borderRgb: rgbOf(box.borderColor),
    borderAlpha: alphaOfArgb(box.borderColor),
  };

  textTitle.textContent = existing === null ? 'Add text' : 'Edit text';
  textDeleteButton.hidden = existing === null;
  textContent.value = box.text;
  textBold.checked = box.bold;
  textItalic.checked = box.italic;
  textFont.value = box.fontFamily;
  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="textAlign"]')) {
    radio.checked = radio.value === box.alignment;
  }

  refreshTextSwatches();
  refreshOpacities();
  refreshTextPreview();
  textDialog.showModal();
}

textBold.addEventListener('change', refreshTextPreview);
textItalic.addEventListener('change', refreshTextPreview);
textFont.addEventListener('change', refreshTextPreview);

for (const slider of [backgroundOpacity, borderOpacity]) {
  slider.addEventListener('input', () => {
    const draft = textDraft;
    if (draft === null) return;
    const percent = Number(slider.value);
    if (slider === backgroundOpacity) draft.backgroundAlpha = alphaOfPercent(percent);
    else draft.borderAlpha = alphaOfPercent(percent);
    refreshOpacities();
  });
}

for (const button of document.querySelectorAll<HTMLButtonElement>('.none-swatch')) {
  button.addEventListener('click', () => {
    const draft = textDraft;
    if (draft === null) return;
    if (button.dataset.none === 'background') draft.backgroundAlpha = 0;
    else draft.borderAlpha = 0;
    refreshTextSwatches();
    refreshOpacities();
  });
}

// Every "any colour" swatch opens the shared wheel picker, exactly as the app does.
for (const button of document.querySelectorAll<HTMLButtonElement>('.custom-swatch')) {
  button.addEventListener('click', () => {
    const draft = textDraft;
    if (draft === null) return;
    const which = (button.dataset.custom ?? '') as 'text' | 'background' | 'border';
    const initial =
      which === 'text'
        ? draft.textRgb
        : which === 'background'
          ? draft.backgroundRgb
          : draft.borderRgb;
    openColourPicker(initial, (picked) => {
      if (which === 'text') {
        draft.textRgb = picked;
        refreshTextSwatches();
        refreshTextPreview();
      } else if (which === 'background') {
        draft.backgroundRgb = picked;
        if (draft.backgroundAlpha === 0) draft.backgroundAlpha = OPAQUE;
        refreshTextSwatches();
        refreshOpacities();
      } else {
        draft.borderRgb = picked;
        if (draft.borderAlpha === 0) draft.borderAlpha = OPAQUE;
        refreshTextSwatches();
        refreshOpacities();
      }
    });
  });
}

document.getElementById('textCancel')?.addEventListener('click', () => {
  textDialog.close();
  textDraft = null;
});

document.getElementById('textOk')?.addEventListener('click', () => {
  const draft = textDraft;
  if (draft === null) return;
  const alignment =
    (document.querySelector<HTMLInputElement>('input[name="textAlign"]:checked')?.value ??
      'CENTER') as 'LEFT' | 'CENTER' | 'RIGHT';
  const original = draft.original;
  const updated = new TextBox({
    id: draft.id,
    text: textContent.value,
    // Geometry is untouched by this dialog; only the content and style change.
    centerX: original?.centerX ?? 0.5,
    centerY: original?.centerY ?? 0.5,
    width: original?.width ?? 0.62,
    height: original?.height ?? 0.16,
    rotationDeg: original?.rotationDeg ?? 0,
    alignment,
    bold: textBold.checked,
    italic: textItalic.checked,
    // Text is always opaque; only the background and border carry transparency.
    textColor: withAlpha(draft.textRgb, OPAQUE),
    backgroundColor: withAlpha(draft.backgroundRgb, draft.backgroundAlpha),
    borderColor: withAlpha(draft.borderRgb, draft.borderAlpha),
    fontFamily: textFont.value,
  });
  const changed = draft.isNew ? editor.addText(updated) : editor.updateText(updated);
  textDialog.close();
  textDraft = null;
  if (changed) {
    recomputeGeometry();
    render();
  }
});

textDeleteButton.addEventListener('click', () => {
  const draft = textDraft;
  if (draft === null) return;
  editor.removeText(draft.id);
  textDialog.close();
  textDraft = null;
  render();
  setStatus('Text removed — Undo to restore');
});

document.getElementById('addText')?.addEventListener('click', () => {
  openTextDialog(null);
});

// endregion

// region Export dialog — a port of `dialog_export.xml` and `MainActivity.showExportDialog`

/** The five radio presets, in the app's order. */
const EXPORT_PRESETS = [1080, 1440, 2160, 2880, 4096] as const;
/** The dialog opens on this width every time; only the format is remembered. */
const DEFAULT_EXPORT_WIDTH = 2160;

type ExportMime = 'image/jpeg' | 'image/png';
let exportFormat: ExportMime = 'image/jpeg';

const exportDialog = document.getElementById('exportDialog') as HTMLDialogElement;
const exportWidthInput = document.getElementById('exportWidthInput') as HTMLInputElement;
const exportSummary = document.getElementById('exportSummary') as HTMLElement;
const exportConfirm = document.getElementById('exportConfirm') as HTMLButtonElement;
const presetRadios = [...document.querySelectorAll<HTMLInputElement>('input[name="exportPreset"]')];
const formatRadios = [...document.querySelectorAll<HTMLInputElement>('input[name="exportFormat"]')];

const formatLabel = (value: ExportMime): string => (value === 'image/png' ? 'PNG' : 'JPEG');

/** The width of the checked preset, or null when none is checked. */
function selectedPresetWidth(): number | null {
  const checked = presetRadios.find((radio) => radio.checked);
  return checked === undefined ? null : Number(checked.value);
}

/** Writes [width] into the field and selects the preset that matches it, if any. */
function applyWidth(width: number): void {
  exportWidthInput.value = String(width);
  for (const radio of presetRadios) radio.checked = Number(radio.value) === width;
}

/** What the user asked for: the typed number, else the preset, else the default. */
function requestedWidth(): number {
  const typed = Number.parseInt(exportWidthInput.value, 10);
  if (Number.isFinite(typed) && typed > 0) return typed;
  return selectedPresetWidth() ?? DEFAULT_EXPORT_WIDTH;
}

/** The size the export will actually be, clamped exactly as the app clamps it. */
function pendingExportSize(): ExportSize {
  const partition = editor.state.partition;
  return ExportSize.of(requestedWidth(), partition.rows, partition.cols);
}

/** "Exports as 2160 × 2160 px JPEG" — recomputed as anything changes. */
function summarise(): void {
  const size = pendingExportSize();
  exportSummary.textContent = `Exports as ${size.widthPx} × ${size.heightPx} px ${formatLabel(exportFormat)}`;
  const typed = Number.parseInt(exportWidthInput.value, 10);
  exportConfirm.disabled = !(Number.isFinite(typed) ? typed > 0 : true);
}

function openExportDialog(): void {
  for (const radio of formatRadios) radio.checked = radio.value === exportFormat;
  // The app opens on the default width every time, and only remembers the format.
  applyWidth(DEFAULT_EXPORT_WIDTH);
  summarise();
  exportDialog.showModal();
}

for (const radio of presetRadios) {
  radio.addEventListener('change', () => {
    if (!radio.checked) return;
    applyWidth(Number(radio.value));
    summarise();
  });
}

for (const radio of formatRadios) {
  radio.addEventListener('change', () => {
    if (!radio.checked) return;
    exportFormat = radio.value as ExportMime;
    summarise();
  });
}

exportWidthInput.addEventListener('input', () => {
  // Typing a width that no preset offers clears the preset selection, as on Android.
  const typed = Number.parseInt(exportWidthInput.value, 10);
  if (Number.isFinite(typed) && typed !== selectedPresetWidth()) {
    for (const radio of presetRadios) radio.checked = false;
  }
  summarise();
});

document.getElementById('exportCancel')?.addEventListener('click', () => {
  exportDialog.close();
});
document.getElementById('exportOpen')?.addEventListener('click', openExportDialog);

/**
 * True while a render is in flight.
 *
 * The guard is not decoration: this handler was registered **twice** (a duplicated block carried
 * over from the probe), so a single press rendered and downloaded the collage twice, and the
 * second export revoked the first export's object URL before the browser had finished with it.
 * Registering once fixes the cause; the flag means a genuine double-tap cannot reintroduce the
 * symptom, because an export is ~1 s of work and the button is behind a dialog for none of it.
 */
let exporting = false;

exportConfirm.addEventListener('click', () => {
  if (exporting) return;
  const size = pendingExportSize();
  const format = exportFormat;
  exporting = true;
  // Dismissed the moment the render starts, exactly as the app dismisses the dialog and reports
  // through a message instead.
  exportDialog.close();
  exportConfirm.disabled = true;
  void exportAt(size.widthPx, format).finally(() => {
    exporting = false;
    exportConfirm.disabled = false;
  });
});

// endregion

// region Appearance dialog — a port of `dialog_grid_style.xml` and `showAppearanceDialog`

const appearanceDialog = document.getElementById('appearanceDialog') as HTMLDialogElement;
const cellSwatches = document.getElementById('cellSwatches') as HTMLElement;
const borderSwatches = document.getElementById('borderSwatches') as HTMLElement;
const borderWidthInput = document.getElementById('borderWidth') as HTMLInputElement;
const borderWidthValue = document.getElementById('borderWidthValue') as HTMLElement;

/** The app's slider is in steps of half a dp, 0 to 4 dp. */
const BORDER_WIDTH_STEPS = 8;
const BORDER_WIDTH_STEP_DP = 0.5;

/** Edits live here until Apply; Cancel discards them, exactly as the app does. */
let draftStyle: { cellColor: number; borderColor: number; borderWidthDp: number } | null = null;

const styleLabel = (dp: number): string => `${dp.toFixed(1)} dp`;

function buildStyleSwatches(
  container: HTMLElement,
  currentRgb: number,
  onPick: (rgb: number) => void,
): void {
  container.replaceChildren();
  for (const [index, hex] of SHARED_PALETTE.entries()) {
    const rgb = PALETTE_RGB[index] as number;
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.style.background = hex;
    swatch.title = hex;
    swatch.setAttribute('aria-label', hex);
    swatch.setAttribute('aria-pressed', String(rgb === currentRgb));
    swatch.addEventListener('click', () => onPick(rgb));
    container.append(swatch);
  }
}

function refreshAppearance(): void {
  const draft = draftStyle;
  if (draft === null) return;
  const cellRgb = rgbOf(draft.cellColor);
  const borderRgb = rgbOf(draft.borderColor);

  buildStyleSwatches(cellSwatches, cellRgb, (rgb) => {
    draft.cellColor = withAlpha(rgb, OPAQUE);
    refreshAppearance();
  });
  buildStyleSwatches(borderSwatches, borderRgb, (rgb) => {
    draft.borderColor = withAlpha(rgb, OPAQUE);
    refreshAppearance();
  });

  // Each "any colour" swatch shows the custom colour once one is chosen.
  for (const button of document.querySelectorAll<HTMLButtonElement>('.custom-swatch')) {
    const which = button.dataset.custom;
    const rgb = which === 'cell' ? cellRgb : borderRgb;
    button.style.setProperty('--custom-colour', rgbToHex(rgb));
    button.setAttribute('aria-pressed', String(!isPaletteRgb(rgb)));
  }

  borderWidthInput.value = String(Math.round(draft.borderWidthDp / BORDER_WIDTH_STEP_DP));
  borderWidthValue.textContent = styleLabel(draft.borderWidthDp);
}

for (const button of document.querySelectorAll<HTMLButtonElement>('.custom-swatch')) {
  button.addEventListener('click', () => {
    const draft = draftStyle;
    if (draft === null) return;
    const which = button.dataset.custom;
    const initial = which === 'cell' ? rgbOf(draft.cellColor) : rgbOf(draft.borderColor);
    openColourPicker(initial, (picked) => {
      if (which === 'cell') draft.cellColor = withAlpha(picked, OPAQUE);
      else draft.borderColor = withAlpha(picked, OPAQUE);
      refreshAppearance();
    });
  });
}

borderWidthInput.addEventListener('input', () => {
  const draft = draftStyle;
  if (draft === null) return;
  const step = Math.min(BORDER_WIDTH_STEPS, Math.max(0, Number(borderWidthInput.value)));
  draft.borderWidthDp = step * BORDER_WIDTH_STEP_DP;
  borderWidthValue.textContent = styleLabel(draft.borderWidthDp);
});

document.getElementById('appearance')?.addEventListener('click', () => {
  // Start from what is on screen; nothing is committed until Apply.
  draftStyle = {
    cellColor: hexToRgb(style.cellColor),
    borderColor: hexToRgb(style.borderColor),
    borderWidthDp: style.borderWidthDp,
  };
  refreshAppearance();
  appearanceDialog.showModal();
  appearanceDialog.focus();
});

document.getElementById('appearanceCancel')?.addEventListener('click', () => {
  draftStyle = null;
  appearanceDialog.close();
});

document.getElementById('appearanceApply')?.addEventListener('click', () => {
  const draft = draftStyle;
  draftStyle = null;
  appearanceDialog.close();
  if (draft === null) return;
  style.cellColor = rgbToHex(rgbOf(draft.cellColor));
  style.borderColor = rgbToHex(rgbOf(draft.borderColor));
  style.borderWidthDp = draft.borderWidthDp;
  saveStyle();
  render();
});

// endregion

// region New-grid dialog — a port of `dialog_grid_size.xml` and `showGridSizeDialog`

const gridSizeDialog = document.getElementById('gridSizeDialog') as HTMLDialogElement;
const rowsSlider = document.getElementById('rowsSlider') as HTMLInputElement;
const colsSlider = document.getElementById('colsSlider') as HTMLInputElement;
const rowsValue = document.getElementById('rowsValue') as HTMLElement;
const colsValue = document.getElementById('colsValue') as HTMLElement;
const gridSizeSummary = document.getElementById('gridSizeSummary') as HTMLElement;

/** `MAX_DIMENSION`; both sliders run from 1 to this, stored as `progress = dimension - 1`. */
const MAX_DIMENSION = 32;

function refreshGridSize(): void {
  const rows = Number(rowsSlider.value) + 1;
  const cols = Number(colsSlider.value) + 1;
  rowsValue.textContent = String(rows);
  colsValue.textContent = String(cols);
  gridSizeSummary.textContent = `${rows} \u00d7 ${cols} grid \u00b7 ${rows * cols} cells`;
}

for (const slider of [rowsSlider, colsSlider]) {
  slider.addEventListener('input', refreshGridSize);
}

document.getElementById('newGrid')?.addEventListener('click', () => {
  // The sliders open on the current grid's shape, exactly as the app's do.
  const partition = editor.state.partition;
  rowsSlider.value = String(partition.rows - 1);
  colsSlider.value = String(partition.cols - 1);
  refreshGridSize();
  gridSizeDialog.showModal();
  gridSizeDialog.focus();
});

document.getElementById('gridSizeCancel')?.addEventListener('click', () => {
  gridSizeDialog.close();
});

document.getElementById('gridSizeCreate')?.addEventListener('click', () => {
  const rows = Number(rowsSlider.value) + 1;
  const cols = Number(colsSlider.value) + 1;
  gridSizeDialog.close();
  // `applyGridSize` resets the editor and repaints; the canvas zoom is left alone.
  editor.reset(rows, cols);
  recomputeGeometry();
  render();
});

// endregion

globalThis.addEventListener('resize', resize);

resize();
statusEl.classList.remove('show');

// Expose the probe surface for an automated (headless) check.
(globalThis as unknown as { CM: unknown }).CM = {
  editor,
  machine,
  render,
  placeFiles,
  exportAt,
  geometry: () => geometry,
  view: () => view,
  bitmaps,
  cell,
  cellKey,
  Labels,
  get zoom() {
    return zoom;
  },
  get captureFailures() {
    return captureFailures;
  },
  get pointerErrors() {
    return pointerErrors;
  },
  /**
   * Restores the default look and forgets the saved one.
   *
   * The style persists in `localStorage`, so one check that applies a coral cell colour leaves the
   * next check comparing pixels against a palette that is no longer the default.
   */
  resetStyleForTests(): void {
    try {
      localStorage.removeItem(STYLE_KEY);
    } catch {
      // Storage may be unavailable; the in-memory reset below still applies.
    }
    style.cellColor = PALETTE.tileFill;
    style.borderColor = PALETTE.tileStroke;
    style.borderWidthDp = 2;
    render();
  },
  /** The collage sampler's transform, for the checks. */
  sampleViewState(): {
    scale: number;
    offsetX: number;
    offsetY: number;
    suspended: boolean;
    pointers: number;
    snapshotWidth: number;
    snapshotHeight: number;
    viewWidth: number;
    viewHeight: number;
  } {
    const size = sampleViewSize();
    return {
      scale: sampleView.scale,
      offsetX: sampleView.offsetX,
      offsetY: sampleView.offsetY,
      suspended: sampleView.suspended,
      pointers: sampleView.pointers.size,
      snapshotWidth: sampleView.snapshot?.width ?? 0,
      snapshotHeight: sampleView.snapshot?.height ?? 0,
      viewWidth: size.width,
      viewHeight: size.height,
    };
  },
  /** Re-derives the grid geometry after a programmatic change (used by the checks). */
  relayout(): void {
    recomputeGeometry();
    render();
  },
  /**
   * Draws immediately, without waiting for the next animation frame.
   *
   * Production defers to `requestAnimationFrame` to coalesce a burst of moves into one paint. A
   * headless check has no frames to wait for, so sampling pixels straight after dispatching an
   * event reads the *previous* frame — which makes a render-effect assertion silently measure the
   * wrong thing. The checks call this between an event and a sample.
   */
  renderNow(): void {
    render();
  },
};

// region In-page verification harness
//
// The checks that proved this port works — logic, canvas pixels, real
// `PointerEvent` gestures, every dialog — stay runnable on the deployed page
// (`/collage.html?autotest=1` and friends). Three constraints shape how:
//
// 1. They live behind a query parameter, so an ordinary visit never downloads them.
// 2. They are loaded through `import.meta.glob` rather than a typed `import()`:
//    the harness is deliberately loosely typed (it pokes at the app through a
//    `globalThis.CM` probe), and a static import edge would drag that looseness
//    into `tsc`. It is excluded from the typecheck and shipped as its own chunk.
// 3. Nothing here may throw into module initialisation: a check that fails must
//    leave the app usable, which is exactly the lesson from §5.4 of
//    WEB-PORT-FEASIBILITY.md.
interface CollageChecks {
  runAutotest(cm: unknown): Promise<void>;
  runDomtest(cm: Record<string, unknown>): Promise<void>;
  runDragShot(cm: Record<string, unknown>): Promise<void>;
  runClicktest(cm: Record<string, unknown>): Promise<void>;
  runExportShot(cm: Record<string, unknown>): Promise<void>;
  runMergeTest(cm: Record<string, unknown>): Promise<void>;
  runMergeSizeTest(cm: Record<string, unknown>): Promise<void>;
  runDialogTest(cm: Record<string, unknown>): Promise<void>;
  runDialogShot(cm: Record<string, unknown>): Promise<void>;
  runLayoutProbe(cm: Record<string, unknown>): Promise<void>;
  runTextShot(cm: Record<string, unknown>): Promise<void>;
  runTextTest(cm: Record<string, unknown>): Promise<void>;
  runTextDragTest(cm: Record<string, unknown>): Promise<void>;
  runTextRotateShot(cm: Record<string, unknown>, midGesture?: boolean): Promise<void>;
  runTextOutlineTest(cm: Record<string, unknown>): Promise<void>;
  runColourShot(cm: Record<string, unknown>): Promise<void>;
  runColourTest(cm: Record<string, unknown>): Promise<void>;
  runSampleGestureTest(cm: Record<string, unknown>): Promise<void>;
  runAppearanceShot(cm: Record<string, unknown>): Promise<void>;
  runAppearanceTest(cm: Record<string, unknown>): Promise<void>;
  runGridSizeShot(cm: Record<string, unknown>): Promise<void>;
  runGridSizeTest(cm: Record<string, unknown>): Promise<void>;
}

const CHECK_NAMES = [
  'autotest', 'domtest', 'clicktest', 'gridsizetest', 'gridsizeshot',
  'appearancetest', 'appearanceshot', 'samplegesturetest', 'colourtest', 'colourshot',
  'textoutlinetest', 'textrotateshot', 'texttwistshot', 'textdragtest', 'texttest', 'textshot',
  'layout', 'dialogshot', 'dialogtest', 'mergetest', 'mergesizetest', 'exportshot', 'dragshot',
] as const;

const checkParams = new URLSearchParams(location.search);
const requestedChecks = CHECK_NAMES.filter((name) => checkParams.get(name) === '1');
const loadChecks = Object.values(import.meta.glob<CollageChecks>('./autotest.ts'))[0];

if (requestedChecks.length > 0 && loadChecks) {
  const probe = (globalThis as unknown as { CM: Record<string, unknown> }).CM;
  void loadChecks().then(async (checks) => {
    for (const name of requestedChecks) {
      switch (name) {
        case 'autotest': await checks.runAutotest(probe); break;
        case 'domtest': await checks.runDomtest(probe); break;
        case 'clicktest': await checks.runClicktest(probe); break;
        case 'gridsizetest': await checks.runGridSizeTest(probe); break;
        case 'gridsizeshot': await checks.runGridSizeShot(probe); break;
        case 'appearancetest': await checks.runAppearanceTest(probe); break;
        case 'appearanceshot': await checks.runAppearanceShot(probe); break;
        case 'samplegesturetest': await checks.runSampleGestureTest(probe); break;
        case 'colourtest': await checks.runColourTest(probe); break;
        case 'colourshot': await checks.runColourShot(probe); break;
        case 'textoutlinetest': await checks.runTextOutlineTest(probe); break;
        case 'textrotateshot': await checks.runTextRotateShot(probe, false); break;
        case 'texttwistshot': await checks.runTextRotateShot(probe, true); break;
        case 'textdragtest': await checks.runTextDragTest(probe); break;
        case 'texttest': await checks.runTextTest(probe); break;
        case 'textshot': await checks.runTextShot(probe); break;
        case 'layout': await checks.runLayoutProbe(probe); break;
        case 'dialogshot': await checks.runDialogShot(probe); break;
        case 'dialogtest': await checks.runDialogTest(probe); break;
        case 'mergetest': await checks.runMergeTest(probe); break;
        case 'mergesizetest': await checks.runMergeSizeTest(probe); break;
        case 'exportshot': await checks.runExportShot(probe); break;
        case 'dragshot': await checks.runDragShot(probe); break;
      }
    }
  });
}

// endregion
