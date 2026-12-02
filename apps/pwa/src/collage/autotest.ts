/**
 * An in-page check, run by loading the probe with `?autotest=1`.
 *
 * There is no browser automation harness on this device, so the page verifies itself: it draws
 * synthetic photos, drives the *real* gesture machine and editor, and writes a JSON verdict into
 * the DOM where `--dump-dom` can read it. Combined with `--screenshot`, that covers behaviour and
 * pixels in one headless run.
 */

interface Probe {
  editor: {
    state: {
      photos: Map<string, unknown>;
      texts: unknown[];
      partition: {
        rows: number;
        cols: number;
        regions: readonly { origin: { row: number; col: number }; area: number }[];
        regionAt(row: number, col: number): { row: number; col: number; rowSpan: number; colSpan: number };
      };
    };
    placePhotos(start: { row: number; col: number }, photos: unknown[]): number;
    merge(anchor: { row: number; col: number }, target: { row: number; col: number }): unknown;
    nextTextId(): number;
    reset(rows: number, cols: number): void;
    setPhotoFraming(tile: { row: number; col: number }, s: number, r: number, x: number, y: number): boolean;
    addText(box: unknown): void;
    undo(): boolean;
    canUndo: boolean;
  };
  machine: {
    handle(input: {
      kind: 'down' | 'move' | 'up' | 'cancel';
      pointer: { id: number; x: number; y: number };
      pointers: readonly { id: number; x: number; y: number }[];
      timeMs: number;
    }): boolean;
    frame(): unknown;
    advance(now: number): void;
  };
  render(): void;
  exportAt(width: number, format: 'image/jpeg' | 'image/png'): Promise<void>;
  bitmaps: Map<string, ImageBitmap>;
  cell(row: number, col: number): { row: number; col: number };
  cellKey(c: { row: number; col: number }): string;
  view(): { width: number; height: number };
  geometry(): {
    cellSize: number;
    gridLeft: number;
    gridTop: number;
    gridWidth: number;
    gridHeight: number;
    leftOf(c: number): number;
    topOf(r: number): number;
  };
}

const results: Record<string, unknown> = {};

/**
 * Writes the verdict so far into the DOM.
 *
 * Called after every step rather than once at the end: a headless run ends when its virtual-time
 * budget expires, and a single `finally` block means one slow step loses every result collected
 * before it. Observations that cost a screenshot's worth of time must not be able to erase the
 * cheap ones.
 */
function flush(): void {
  let pre = document.getElementById('results') as HTMLElement | null;
  if (pre === null) {
    pre = document.createElement('pre');
    pre.id = 'results';
    pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;color:#0f0;opacity:0.01;margin:0';
    document.body.append(pre);
  }
  pre.textContent = `AUTOTEST ${JSON.stringify(results)}`;
}

function step(name: string): void {
  results.lastStep = name;
  flush();
}

/** A distinctly coloured, distinctly oriented test image, drawn without needing a file. */
async function makePhoto(hue: number, w: number, h: number): Promise<ImageBitmap> {
  const off = new OffscreenCanvas(w, h);
  const c = off.getContext('2d') as OffscreenCanvasRenderingContext2D;
  const gradient = c.createLinearGradient(0, 0, w, h);
  gradient.addColorStop(0, `hsl(${hue}, 85%, 62%)`);
  gradient.addColorStop(1, `hsl(${(hue + 40) % 360}, 70%, 34%)`);
  c.fillStyle = gradient;
  c.fillRect(0, 0, w, h);
  // An asymmetric mark, so a mirrored or mis-rotated draw is visible in the screenshot.
  c.fillStyle = 'rgba(255,255,255,0.92)';
  c.fillRect(w * 0.12, h * 0.12, w * 0.3, h * 0.14);
  c.beginPath();
  c.arc(w * 0.62, h * 0.68, Math.min(w, h) * 0.16, 0, Math.PI * 2);
  c.fill();
  return createImageBitmap(off);
}

function pixelAt(x: number, y: number): string {
  const canvas = document.getElementById('canvas') as HTMLCanvasElement;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  const ratio = canvas.width / canvas.getBoundingClientRect().width;
  const data = ctx.getImageData(Math.floor(x * ratio), Math.floor(y * ratio), 1, 1).data;
  return `${data[0]},${data[1]},${data[2]}`;
}

export async function runAutotest(cm: Probe): Promise<void> {
  const started = performance.now();
  try {
    const { cell } = cm;
    const bitmaps = cm.bitmaps;

    // Three photos, 2x2 grid: the multi-pick fills all but one tile, largest first.
    const hues = [12, 200, 96];
    for (let index = 0; index < hues.length; index += 1) {
      const uri = `auto${index + 1}`;
      bitmaps.set(uri, await makePhoto(hues[index] as number, 640, 480));
      (cm as unknown as { editor: { state: { photos: Map<string, unknown> } } }).editor.state.photos;
    }
    const { PlacedPhoto } = await import('./core/placedPhoto.ts');
    const photos = ['auto1', 'auto2', 'auto3'].map((uri) => new PlacedPhoto(uri));
    const placed = cm.editor.placePhotos(cell(0, 0), photos);
    results.placedPhotos = placed;
    flush();
    results.photoCountAfterPlace = cm.editor.state.photos.size;
    cm.render();

    const view = cm.view();
    const geometry = cm.geometry();
    results.viewport = view;
    results.cellSize = geometry.cellSize;
    flush();

    // The tile centres should now show the photo gradients, not the grey cell fill.
    const quarter = geometry.cellSize / 2;
    results.pixelTile00 = pixelAt(geometry.gridLeft + quarter, geometry.gridTop + quarter);
    results.pixelTile01 = pixelAt(geometry.gridLeft + quarter + geometry.cellSize, geometry.gridTop + quarter);

    // Merge the top row through the real gesture machine: one finger, drag between two cells.
    const startX = geometry.gridLeft + quarter;
    const startY = geometry.gridTop + quarter;
    const endX = geometry.gridLeft + quarter + geometry.cellSize;
    const endY = startY;
    // Merge needs an empty tile as the anchor, so clear the last tile first.
    cm.machine.handle({
      kind: 'down',
      pointer: { id: 1, x: startX, y: startY },
      pointers: [{ id: 1, x: startX, y: startY }],
      timeMs: 0,
    });
    // The anchor tile has a photo, so this is a photo drag rather than a merge — which is exactly
    // the documented Android rule. Assert *that*, then merge through the editor.
    results.dragFromPhotoTileMode = (cm.machine.frame() as { mode: string }).mode;
    cm.machine.handle({
      kind: 'up',
      pointer: { id: 1, x: startX, y: startY },
      pointers: [{ id: 1, x: startX, y: startY }],
      timeMs: 60,
    });

    results.mergedByEditor = cm.editor.merge(cell(0, 0), cell(0, 1));
    results.rowsAfterMerge = cm.editor.state.partition.rows;
    results.regionsAfterMerge = cm.editor.state.partition.regions.length;
    results.mergedTileSpan = cm.editor.state.partition.regionAt(0, 0).colSpan;
    flush();
    cm.render();

    // Three photos into a 2x2 grid fill tiles in reading order, so (1,0) holds one.
    results.photosKeysAfterMerge = [...cm.editor.state.photos.keys()];

    // Framing: zoom one photo to 2x and rotate it a quarter turn.
    const framedTile = cell(1, 0);
    results.framingApplied = cm.editor.setPhotoFraming(framedTile, 2, 90, 0.1, -0.1);
    const framed = cm.editor.state.photos.get(cm.cellKey(framedTile)) as { scale?: number; rotationDeg?: number } | undefined;
    results.framingStored = { scale: framed?.scale ?? null, rotation: framed?.rotationDeg ?? null };
    cm.render();

    // Undo must reverse the framing edit — the most recent change — and leave the merge alone.
    results.undoRan = cm.editor.undo();
    const restored = cm.editor.state.photos.get(cm.cellKey(framedTile)) as { scale?: number } | undefined;
    results.scaleAfterUndo = restored?.scale ?? null;
    results.regionsStillMergedAfterUndo = cm.editor.state.partition.regions.length;
    // Re-apply so the screenshot shows the framing.
    cm.editor.setPhotoFraming(framedTile, 2, 90, 0.1, -0.1);
    cm.render();

    // A text box, built from the ported `TextBox` so its ARGB colours are real Android ints.
    const { TextBox } = await import('./core/textBox.ts');
    cm.editor.addText(
      new TextBox({
        id: 1,
        centerX: 0.5,
        centerY: 0.5,
        width: 0.62,
        height: 0.2,
        rotationDeg: 0,
        text: 'Web collage',
        textColor: -1,
        backgroundColor: (0xb8 << 24) | 0x11131a,
        borderColor: (0x59 << 24) | 0xffffff,
        alignment: 'CENTER',
        bold: true,
        italic: false,
      }),
    );
    cm.render();
    results.textCount = cm.editor.state.texts.length;
    flush();

    // Export, twice: JPEG for size, PNG for fidelity.
    for (const [label, format] of [
      ['jpeg', 'image/jpeg'],
      ['png', 'image/png'],
    ] as const) {
      step(`export ${label} start`);
      await cm.exportAt(1080, format);
      const last = (globalThis as unknown as { __lastExport: Record<string, unknown> }).__lastExport;
      // Decode the encoded bytes back and sample them: a non-empty blob proves nothing about
      // whether the collage is actually in it.
      results[`export_${label}`] = { ...last, ...(await inspectExport()) };
    }

    step('4096 export start');
    // Does the export scale to 4K here, and how long does it take?
    const started4096 = performance.now();
    await cm.exportAt(4096, 'image/jpeg');
    results.export_4096 = {
      ...(globalThis as unknown as { __lastExport: Record<string, unknown> }).__lastExport,
      ...(await inspectExport()),
      ms: Math.round(performance.now() - started4096),
    };

    // Canvas limits matter for the iOS question: record what this browser allows.
    results.maxCanvasProbe = probeCanvasLimit();

    results.ok = true;
  } catch (error) {
    results.ok = false;
    results.error = error instanceof Error ? `${error.name}: ${error.message}\n${error.stack ?? ''}` : String(error);
  } finally {
    results.durationMs = Math.round(performance.now() - started);
    results.lastStep = 'finished';
    flush();
  }
}

/** Samples the just-rendered export canvas, so the encoded bytes never have to be decoded again. */
async function inspectExport(): Promise<Record<string, unknown>> {
  const canvas = (globalThis as unknown as { __lastExportCanvas?: HTMLCanvasElement }).__lastExportCanvas;
  if (canvas === undefined) return { sampled: false };
  const ctx = canvas.getContext('2d');
  if (ctx === null) return { sampled: false };
  const sample = (x: number, y: number): string => {
    const data = ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data;
    return `${data[0]},${data[1]},${data[2]}`;
  };
  const w = canvas.width;
  const h = canvas.height;
  return {
    sampled: true,
    sampledSize: `${w}x${h}`,
    // Corner is the half-border bleed, so it must be the border colour (white by default).
    cornerPixel: sample(1, 1),
    // The centre of the top-left corner tile: a photo.
    topLeftPhotoPixel: sample(w * 0.25, h * 0.25),
    // Where the merged tile's internal border used to be: a merged tile has no seam.
    seamPixel: sample(w * 0.5, h * 0.25),
    centrePixel: sample(w * 0.5, h * 0.5),
  };
}

/**
 * What is the largest square canvas this browser will actually allocate pixels for?
 *
 * Android's `ExportSize.MAX_WIDTH = 4096` is justified by a 64 MB ARGB bitmap on a phone heap. A
 * browser has different limits again, so the web version should ask rather than assume — that is
 * the whole reason this probe exists.
 */
function probeCanvasLimit(): number {
  for (const size of [8192, 6144, 4096, 3072, 2048]) {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (ctx === null) continue;
      ctx.fillStyle = '#123456';
      ctx.fillRect(size - 2, size - 2, 2, 2);
      const data = ctx.getImageData(size - 1, size - 1, 1, 1).data;
      if (data[3] !== 0) return size;
    } catch {
      continue;
    }
  }
  return 0;
}

/**
 * Drives the page through **real DOM PointerEvents** rather than calling `machine.handle`.
 *
 * This is the layer the first autotest skipped, and skipping it is how a bug survives: the gesture
 * machine can be perfectly correct while the adapter in front of it drops the event. A synthetic
 * `PointerEvent` is not an "active pointer" as far as `setPointerCapture` is concerned, so this
 * also surfaces capture failures.
 *
 * Every case asserts on the **rendered pixels** as well as the committed state. That distinction
 * is not academic: a framing change that updates `CollageState` but never reaches the canvas looks
 * exactly like "the gesture does nothing", which is the bug this test was written to catch.
 */
export async function runDomtest(cm: Record<string, unknown>): Promise<void> {
  const out: Record<string, unknown> = {};
  const canvas = document.getElementById('canvas') as HTMLCanvasElement;
  const probe = cm as unknown as {
    editor: {
      state: {
        photos: Map<string, { scale: number; rotationDeg: number; offsetX: number; offsetY: number }>;
      };
      placePhotos(start: { row: number; col: number }, photos: unknown[]): number;
      setPhotoFraming(t: { row: number; col: number }, s: number, r: number, x: number, y: number): boolean;
    };
    cell(row: number, col: number): { row: number; col: number };
    cellKey(c: { row: number; col: number }): string;
    bitmaps: Map<string, ImageBitmap>;
    geometry(): { cellSize: number; gridLeft: number; gridTop: number };
    machine: { getMode(): string };
    renderNow(): void;
    captureFailures?: number;
    pointerErrors?: string[];
  };

  const flushLocal = (): void => {
    let pre = document.getElementById('domresults') as HTMLElement | null;
    if (pre === null) {
      pre = document.createElement('pre');
      pre.id = 'domresults';
      pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;color:#0f0;opacity:0.01;margin:0';
      document.body.append(pre);
    }
    pre.textContent = `DOMTEST ${JSON.stringify(out)}`;
  };

  /** A cheap fingerprint of what is actually on screen, in the tile's own area. */
  const signature = (): number => {
    const geometry = probe.geometry();
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    const ratio = canvas.width / canvas.getBoundingClientRect().width;
    const size = Math.floor(geometry.cellSize * ratio);
    const x = Math.floor(geometry.gridLeft * ratio);
    const y = Math.floor(geometry.gridTop * ratio);
    const data = ctx.getImageData(x, y, size, size).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4 * 97) sum = (sum * 31 + data[i] + data[i + 1] * 3 + data[i + 2] * 7) % 1_000_003;
    return sum;
  };

  const tileState = () => probe.editor.state.photos.get(probe.cellKey(probe.cell(0, 0)));

  try {
    const { PlacedPhoto } = await import('./core/placedPhoto.ts');
    const bitmap = await makePhoto(280, 500, 400);
    probe.bitmaps.set('dom1', bitmap);
    probe.editor.placePhotos(probe.cell(0, 0), [new PlacedPhoto('dom1')]);
    out.placed = probe.editor.state.photos.size;
    flushLocal();

    const geometry = probe.geometry();
    // `sampleOf` in the app subtracts the canvas rect, so a synthetic event needs **viewport**
    // coordinates: canvas-local plus the rect origin. Passing local coordinates as `clientX/Y`
    // silently shifts every gesture by the header's height.
    const canvasRect = canvas.getBoundingClientRect();
    const centre = {
      x: canvasRect.left + geometry.gridLeft + geometry.cellSize / 2,
      y: canvasRect.top + geometry.gridTop + geometry.cellSize / 2,
    };

    const fire = (
      type: string,
      id: number,
      x: number,
      y: number,
      target: EventTarget = canvas,
    ): void => {
      target.dispatchEvent(
        new PointerEvent(type, {
          pointerId: id,
          pointerType: 'touch',
          isPrimary: id % 10 === 1,
          clientX: x,
          clientY: y,
          bubbles: true,
          cancelable: true,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any),
      );
      // Rendering is deferred to the next frame in production; a headless check has to force it or
      // it samples the previous frame and the assertion measures nothing.
      probe.renderNow();
    };

    const reset = (): void => {
      probe.editor.setPhotoFraming(probe.cell(0, 0), 1, 0, 0, 0);
    };

    // --- Case 1: one finger inside the tile repositions the photo -------------------
    // The interesting assertion is *mid-drag*: the photo must move under the finger, not jump on
    // release. Checking only after `pointerup` is what let the first version of this bug through.
    const sigBefore = signature();
    fire('pointerdown', 1, centre.x, centre.y);
    fire('pointermove', 1, centre.x + 20, centre.y + 10);
    const sigMidDrag = signature();
    out.dragRedrewWhileFingerDown = sigMidDrag !== sigBefore;
    fire('pointerup', 1, centre.x + 20, centre.y + 10);
    out.offsetAfterDrag = [tileState()?.offsetX ?? null, tileState()?.offsetY ?? null];
    out.dragChangedRender = signature() !== sigBefore;
    flushLocal();

    // --- Case 2: two fingers on the canvas magnify the photo ------------------------
    reset();
    const sigPinchBefore = signature();
    fire('pointerdown', 11, centre.x - 30, centre.y);
    fire('pointerdown', 12, centre.x + 30, centre.y);
    // 60 px apart (-30..+30) -> 120 px apart (-30..+90): a factor of two.
    fire('pointermove', 12, centre.x + 90, centre.y);
    fire('pointerup', 12, centre.x + 90, centre.y);
    fire('pointerup', 11, centre.x - 30, centre.y);
    out.scaleAfterPinch = tileState()?.scale ?? null;
    out.pinchWorked = Math.abs((tileState()?.scale ?? 1) - 2) < 0.05;
    // The whole point: the committed scale must reach the screen.
    out.pinchChangedRender = signature() !== sigPinchBefore;
    flushLocal();

    // --- Case 3: two fingers twist, which is the rotation path ----------------------
    reset();
    fire('pointerdown', 21, centre.x - 30, centre.y);
    fire('pointerdown', 22, centre.x + 30, centre.y);
    // Second finger swings from due east to due south of the first: a quarter turn.
    fire('pointermove', 22, centre.x - 30 + 1, centre.y + 60);
    fire('pointerup', 22, centre.x - 30 + 1, centre.y + 60);
    fire('pointerup', 21, centre.x - 30, centre.y);
    out.rotationAfterTwist = tileState()?.rotationDeg ?? null;
    out.twistWorked = Math.abs((tileState()?.rotationDeg ?? 0) - 90) < 8;
    flushLocal();

    // --- Case 4: the far finger lands OUTSIDE the canvas ----------------------------
    // The common real pinch on a phone: the second finger crosses into the footer. A listener
    // bound only to the canvas never sees it, so the pinch silently does nothing.
    reset();
    const sigOffBefore = signature();
    fire('pointerdown', 31, centre.x - 30, centre.y);
    fire('pointerdown', 32, centre.x + 30, centre.y, document.body);
    fire('pointermove', 32, centre.x + 90, centre.y, document.body);
    fire('pointerup', 32, centre.x + 90, centre.y, document.body);
    fire('pointerup', 31, centre.x - 30, centre.y);
    out.scaleAfterOffCanvasPinch = tileState()?.scale ?? null;
    out.offCanvasPinchWorked = Math.abs((tileState()?.scale ?? 1) - 2) < 0.05;
    out.offCanvasPinchChangedRender = signature() !== sigOffBefore;
    flushLocal();

    // --- Case 5: a touch that starts on the chrome must not move the photo ----------
    reset();
    const before = tileState();
    const chromeOffset = JSON.stringify([before?.offsetX, before?.offsetY]);
    const footer = document.querySelector('footer') as HTMLElement;
    const footerRect = footer.getBoundingClientRect();
    const chromeX = footerRect.left + 20;
    const chromeY = footerRect.top + 10;
    fire('pointerdown', 41, chromeX, chromeY, footer);
    fire('pointermove', 41, chromeX + 60, chromeY - 60, footer);
    fire('pointerup', 41, chromeX + 60, chromeY - 60, footer);
    const after = tileState();
    out.chromeTouchLeftPhotoAlone = chromeOffset === JSON.stringify([after?.offsetX, after?.offsetY]);

    out.captureFailures = probe.captureFailures ?? 0;
    out.pointerErrors = probe.pointerErrors ?? [];
    out.ok =
      out.dragRedrewWhileFingerDown === true &&
      out.pinchWorked === true &&
      out.twistWorked === true &&
      out.dragChangedRender === true &&
      out.pinchChangedRender === true &&
      out.offCanvasPinchWorked === true &&
      out.chromeTouchLeftPhotoAlone === true;
  } catch (error) {
    out.ok = false;
    out.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  } finally {
    flushLocal();
  }
}

/**
 * Leaves the page mid-carry so a screenshot shows what the finger sees: the carried photo as a
 * translucent ghost under the finger, and the target tile highlighted.
 */
export async function runDragShot(cm: Record<string, unknown>): Promise<void> {
  const report: Record<string, unknown> = {};
  const pre = document.createElement('pre');
  pre.id = 'dragshot';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;opacity:0.01;margin:0';
  const flush = (): void => {
    pre.textContent = `DRAGSHOT ${JSON.stringify(report)}`;
  };

  const probe = cm as unknown as {
    editor: {
      state: { photos: Map<string, unknown>; partition: { cols: number; rows: number } };
      placePhotos(start: { row: number; col: number }, photos: unknown[]): number;
      removePhoto(c: { row: number; col: number }): boolean;
    };
    cell(row: number, col: number): { row: number; col: number };
    cellKey(c: { row: number; col: number }): string;
    bitmaps: Map<string, ImageBitmap>;
    geometry(): { cellSize: number; gridLeft: number; gridTop: number };
    machine: { getMode(): string };
  };
  const canvas = document.getElementById('canvas') as HTMLCanvasElement;

  try {
    const { PlacedPhoto } = await import('./core/placedPhoto.ts');
    // A 2x2 grid: photos in the top-left and bottom-left tiles, and the top-right merged in.
    const cells = [probe.cell(0, 0), probe.cell(1, 0)];
    const hues = [12, 200];
    for (const [index, hue] of hues.entries()) {
      const uri = `shot${index}`;
      probe.bitmaps.set(uri, await makePhoto(hue, 640, 480));
      probe.editor.placePhotos(cells[index] as { row: number; col: number }, [new PlacedPhoto(uri)]);
    }
    report.placed = probe.editor.state.photos.size;
    report.grid = `${probe.editor.state.partition.rows}x${probe.editor.state.partition.cols}`;
    flush();

    const geometry = probe.geometry();
    // Carry the bottom-left photo towards the bottom-right (empty) tile and stop mid-gesture.
    // Viewport coordinates, because the app subtracts the canvas rect from a pointer event.
    const shotRect = canvas.getBoundingClientRect();
    const from = {
      x: shotRect.left + geometry.gridLeft + geometry.cellSize * 0.5,
      y: shotRect.top + geometry.gridTop + geometry.cellSize * 1.5,
    };
    const to = {
      x: shotRect.left + geometry.gridLeft + geometry.cellSize * 1.55,
      y: shotRect.top + geometry.gridTop + geometry.cellSize * 1.5,
    };
    const fire = (type: string, x: number, y: number): void => {
      canvas.dispatchEvent(
        new PointerEvent(type, {
          pointerId: 77,
          pointerType: 'touch',
          isPrimary: true,
          clientX: x,
          clientY: y,
          bubbles: true,
          cancelable: true,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any),
      );
    };
    fire('pointerdown', from.x, from.y);
    fire('pointermove', from.x + 30, from.y);
    fire('pointermove', to.x, to.y);
    report.mode = probe.machine.getMode();
    report.ok = probe.machine.getMode() === 'PhotoDrag';
  } catch (error) {
    report.ok = false;
    report.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  } finally {
    flush();
    document.body.append(pre);
  }
}

/**
 * Exercises export through the **button**, the way a finger does.
 *
 * Every earlier verification called `exportAt()` directly, which skips the click handler, the
 * pointer adapter in front of it, and the download element — precisely the layers a user touches.
 */
export async function runClicktest(cm: Record<string, unknown>): Promise<void> {
  const out: Record<string, unknown> = {};
  const probe = cm as unknown as {
    editor: { state: { photos: Map<string, unknown> } };
    cell(row: number, col: number): { row: number; col: number };
    bitmaps: Map<string, ImageBitmap>;
    geometry(): { cellSize: number; gridLeft: number; gridTop: number };
    captureFailures?: number;
  };
  const canvas = document.getElementById('canvas') as HTMLCanvasElement;
  const pre = document.createElement('pre');
  pre.id = 'clickresults';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;color:#0f0;opacity:0.01;margin:0';
  const flush = (): void => {
    pre.textContent = `CLICKTEST ${JSON.stringify(out)}`;
  };

  const captureErrors: string[] = [];
  globalThis.addEventListener('error', (event) => captureErrors.push(String(event.message)));
  globalThis.addEventListener('unhandledrejection', (event) =>
    captureErrors.push(`rejection: ${String(event.reason)}`),
  );

  try {
    const { PlacedPhoto } = await import('./core/placedPhoto.ts');
    for (const [index, hue] of [12, 200].entries()) {
      probe.bitmaps.set(`click${index}`, await makePhoto(hue, 640, 480));
      probe.editor.placePhotos(
        index === 0 ? probe.cell(0, 0) : probe.cell(1, 1),
        [new PlacedPhoto(`click${index}`)],
      );
    }

    // --- Is a pointerdown on the Export button left alone, or swallowed? -------------
    // If a gesture leaves `gestureActive` stuck true, the document-level adapter calls
    // preventDefault on *every* later pointerdown — including on the footer buttons — which
    // suppresses the click and makes export look dead.
    const exportButton = document.getElementById('exportOpen') as HTMLButtonElement;
    const pointerProbe = new PointerEvent('pointerdown', {
      pointerId: 91,
      pointerType: 'touch',
      isPrimary: true,
      clientX: exportButton.getBoundingClientRect().left + 10,
      clientY: exportButton.getBoundingClientRect().top + 10,
      bubbles: true,
      cancelable: true,
    });
    exportButton.dispatchEvent(pointerProbe);
    out.exportPointerdownPrevented = pointerProbe.defaultPrevented;
    exportButton.dispatchEvent(
      new PointerEvent('pointerup', { pointerId: 91, pointerType: 'touch', bubbles: true, cancelable: true }),
    );
    flush();

    // --- And *after* a canvas gesture, which is when a stuck flag would show ---------
    const geometry = probe.geometry();
    const cx = geometry.gridLeft + geometry.cellSize / 2;
    const cy = geometry.gridTop + geometry.cellSize / 2;
    for (const type of ['pointerdown', 'pointerup']) {
      document.body.dispatchEvent(
        new PointerEvent(type, {
          pointerId: 92,
          pointerType: 'touch',
          isPrimary: true,
          clientX: cx,
          clientY: cy,
          bubbles: true,
          cancelable: true,
        }),
      );
    }
    const afterGesture = new PointerEvent('pointerdown', {
      pointerId: 93,
      pointerType: 'touch',
      isPrimary: true,
      clientX: exportButton.getBoundingClientRect().left + 10,
      clientY: exportButton.getBoundingClientRect().top + 10,
      bubbles: true,
      cancelable: true,
    });
    exportButton.dispatchEvent(afterGesture);
    out.exportPointerdownPreventedAfterGesture = afterGesture.defaultPrevented;
    exportButton.dispatchEvent(
      new PointerEvent('pointerup', { pointerId: 93, pointerType: 'touch', bubbles: true, cancelable: true }),
    );
    flush();

    // --- The complaint this guards: a message must not move the controls ------------
    const footerRects = (): string[] =>
      [...document.querySelectorAll('footer button')].map((element) => {
        const rect = element.getBoundingClientRect();
        return `${Math.round(rect.left)},${Math.round(rect.top)},${Math.round(rect.width)}x${Math.round(rect.height)}`;
      });
    const footerBefore = footerRects();
    const toastClassBefore = (document.getElementById('status') as HTMLElement).className;

    // --- Now actually press it: open the dialog, then confirm ------------------------
    const statusBefore = document.getElementById('status')?.textContent ?? '';
    exportButton.click();
    const dialog = document.getElementById('exportDialog') as HTMLDialogElement;
    out.dialogOpened = dialog.open;
    out.dialogDefaultWidth = (document.getElementById('exportWidthInput') as HTMLInputElement).value;
    out.dialogDefaultSummary = document.getElementById('exportSummary')?.textContent ?? '';
    (document.getElementById('exportConfirm') as HTMLButtonElement).click();
    out.dialogClosedOnExport = !dialog.open;

    // `toBlob` is asynchronous browser work whose timing is not deterministic under a virtual
    // clock, so a fixed sleep races it — that made this check flaky. Poll for each state instead.
    const statusEl = document.getElementById('status') as HTMLElement;
    const waitFor = async (predicate: () => boolean, tries = 400): Promise<boolean> => {
      for (let attempt = 0; attempt < tries; attempt += 1) {
        if (predicate()) return true;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      return predicate();
    };
    out.toastShownShortlyAfterExport = await waitFor(() => statusEl.classList.contains('show'));
    // The toast is deliberately transient (2.4 s), so the second half asserts it goes away again.
    out.toastHiddenAfterTimeout = await waitFor(() => !statusEl.classList.contains('show'));

    const link = document.getElementById('download') as HTMLAnchorElement;
    out.statusBefore = statusBefore;
    out.statusAfter = document.getElementById('status')?.textContent ?? '';
    out.linkHidden = link.hidden;
    out.linkHasBlobUrl = typeof link.href === 'string' && link.href.startsWith('blob:');
    out.downloadElementHidden = link.hidden || getComputedStyle(link).display === 'none';
    out.linkDownloadName = link.download;
    out.lastExport = (globalThis as unknown as { __lastExport?: unknown }).__lastExport ?? null;
    out.consoleErrors = captureErrors;
    const footerAfter = footerRects();
    out.footerButtonsBefore = footerBefore;
    out.footerButtonsAfter = footerAfter;
    out.footerUnchangedByMessage = JSON.stringify(footerBefore) === JSON.stringify(footerAfter);
    out.toastClassBefore = toastClassBefore;
    out.toastText = document.getElementById('status')?.textContent ?? '';
    // Viewport-independent: the footer must not overflow horizontally, however wide the screen.
    const footerEl = document.querySelector('footer') as HTMLElement;
    out.footerNoHorizontalOverflow = footerEl.scrollWidth <= footerEl.clientWidth + 1;
    out.footerButtonsInsideFooter = [...document.querySelectorAll('footer button')]
      .filter((element) => !(element as HTMLButtonElement).hidden)
      .every((element) => {
        const rect = element.getBoundingClientRect();
        const box = footerEl.getBoundingClientRect();
        return rect.left >= box.left - 0.5 && rect.right <= box.right + 0.5;
      });
    // Every button must still be fully inside the viewport, not clipped by the screen edge.
    out.allButtonsFullyVisible = [...document.querySelectorAll('footer button')]
      .filter((element) => !(element as HTMLButtonElement).hidden)
      .every((element) => {
        const rect = element.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= window.innerWidth + 0.5 && rect.width > 20;
      });
    // The export must now happen on the single press: no second tap on a chip.
    out.downloadTriggeredAutomatically =
      (out.lastExport as { downloadTriggered?: boolean } | null)?.downloadTriggered === true;
    out.fileNameOk = typeof out.linkDownloadName === 'string' && !out.linkDownloadName.includes('..');
    out.ok =
      out.exportPointerdownPrevented === false &&
      out.exportPointerdownPreventedAfterGesture === false &&
      out.linkHasBlobUrl === true &&
      out.downloadElementHidden === true &&
      out.lastExport !== null &&
      out.downloadTriggeredAutomatically === true &&
      out.fileNameOk === true &&
      out.dialogOpened === true &&
      out.dialogClosedOnExport === true &&
      out.dialogDefaultWidth === '2160' &&
      out.footerUnchangedByMessage === true &&
      out.allButtonsFullyVisible === true &&
      out.footerNoHorizontalOverflow === true &&
      out.footerButtonsInsideFooter === true &&
      out.toastShownShortlyAfterExport === true &&
      out.toastHiddenAfterTimeout === true;
  } catch (error) {
    out.ok = false;
    out.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  } finally {
    flush();
    document.body.append(pre);
  }
}

/**
 * Presses Export and holds the status overlay on screen so a screenshot can show the finished
 * layout: message floating over the canvas, footer untouched underneath it.
 */
export async function runExportShot(cm: Record<string, unknown>): Promise<void> {
  void cm;
  const pre = document.createElement('pre');
  pre.id = 'exportshot';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;opacity:0.01;margin:0';
  const report: Record<string, unknown> = {};
  try {
    (document.getElementById('exportOpen') as HTMLButtonElement).click();
    (document.getElementById('exportConfirm') as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 700));
    // Hold the toast open past its normal timeout, purely so the screenshot can include it.
    const status = document.getElementById('status') as HTMLElement;
    status.classList.add('show');
    report.message = status.textContent;
    report.ok = status.textContent !== '';
  } catch (error) {
    report.ok = false;
    report.error = String(error);
  } finally {
    pre.textContent = `EXPORTSHOT ${JSON.stringify(report)}`;
    document.body.append(pre);
  }
}

/**
 * Verifies the merge preview highlights the region the drag would create, not just the tile under
 * the finger.
 *
 * The check is on pixels, because that is where the bug lived: the frame was correct enough to look
 * plausible, but the renderer resolved the selection from the finger's cell alone, so only one tile
 * lit up. A grey cell that ought to be tinted is the failure.
 */
export async function runMergeTest(cm: Record<string, unknown>): Promise<void> {
  (cm as unknown as { resetStyleForTests?: () => void }).resetStyleForTests?.();
  const out: Record<string, unknown> = {};
  const probe = cm as unknown as {
    editor: { reset(rows: number, cols: number): void };
    cell(row: number, col: number): { row: number; col: number };
    geometry(): { cellSize: number; gridLeft: number; gridTop: number };
    machine: { getMode(): string };
    relayout(): void;
    renderNow(): void;
  };
  const canvas = document.getElementById('canvas') as HTMLCanvasElement;
  const pre = document.createElement('pre');
  pre.id = 'mergetest';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;color:#0f0;opacity:0.01;margin:0';
  const flush = (): void => {
    pre.textContent = `MERGETEST ${JSON.stringify(out)}`;
  };

  try {
    // 3x3, so the preview covers part of the grid and a plain cell remains as a control.
    probe.editor.reset(3, 3);
    probe.relayout();

    const geometry = probe.geometry();
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    const ratio = canvas.width / canvas.getBoundingClientRect().width;
    const sample = (row: number, col: number): string => {
      const x = (geometry.gridLeft + (col + 0.5) * geometry.cellSize) * ratio;
      const y = (geometry.gridTop + (row + 0.5) * geometry.cellSize) * ratio;
      const data = ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data;
      return `${data[0]},${data[1]},${data[2]}`;
    };
    // Viewport coordinates: the app subtracts the canvas rect when it reads an event.
    const canvasRect = canvas.getBoundingClientRect();
    const centre = (row: number, col: number) => ({
      x: canvasRect.left + geometry.gridLeft + (col + 0.5) * geometry.cellSize,
      y: canvasRect.top + geometry.gridTop + (row + 0.5) * geometry.cellSize,
    });
    const fire = (type: string, point: { x: number; y: number }): void => {
      canvas.dispatchEvent(
        new PointerEvent(type, {
          pointerId: 55,
          pointerType: 'touch',
          isPrimary: true,
          clientX: point.x,
          clientY: point.y,
          bubbles: true,
          cancelable: true,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any),
      );
      // The adapter paints on the next animation frame; force it so the sample is this frame.
      probe.renderNow();
    };

    out.plainCell = sample(2, 2);
    const from = centre(0, 0);
    const to = centre(1, 1);
    fire('pointerdown', from);
    fire('pointermove', { x: from.x + 20, y: from.y + 20 });
    fire('pointermove', to);
    out.mode = probe.machine.getMode();
    out.fingerCell = sample(1, 1);
    out.anchorCellTinted = sample(0, 0);
    // The decisive one: a cell in the preview but NOT under the finger.
    out.betweenCellTinted = sample(0, 1);
    out.controlCellUntouched = sample(2, 2);

    const differs = (a: string, b: string): boolean => a !== b;
    out.previewCoversRegion =
      differs(out.betweenCellTinted as string, out.controlCellUntouched as string) &&
      differs(out.anchorCellTinted as string, out.controlCellUntouched as string) &&
      differs(out.fingerCell as string, out.controlCellUntouched as string);
    out.ok = out.mode === 'Merge' && out.previewCoversRegion === true;
  } catch (error) {
    out.ok = false;
    out.error = String(error);
  } finally {
    flush();
    document.body.append(pre);
  }
}

/**
 * Checks the export dialog's behaviour against `MainActivity.showExportDialog`:
 * five presets that write into the width field, a typed width that clears the preset selection, a
 * live summary of the resulting size and format, and only the format remembered between openings.
 */
/**
 * The merge-size badge: a highlight bigger than 4 cells in either direction shows its
 * dimensions in the middle, and the label is gone the moment the merge is committed.
 *
 * Checked on pixels, not on state: the badge is drawn by the gesture overlay, and an
 * assertion about the frame would pass even if nothing reached the canvas — the mistake
 * this port has already made three times.
 */
export async function runMergeSizeTest(cm: Record<string, unknown>): Promise<void> {
  (cm as unknown as { resetStyleForTests?: () => void }).resetStyleForTests?.();
  const out: Record<string, unknown> = {};
  const pre = document.createElement('pre');
  pre.id = 'mergesize';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;color:#0f0;opacity:0.01;margin:0';
  const flush = (): void => {
    pre.textContent = `MERGESIZE ${JSON.stringify(out)}`;
  };

  const probe = cm as unknown as {
    editor: { reset(rows: number, cols: number): void; state: { partition: { rows: number; cols: number } } };
    relayout(): void;
    renderNow(): void;
    geometry(): { gridLeft: number; gridTop: number; cellSize: number };
    machine: { getMode(): string };
  };
  const canvas = document.getElementById('canvas') as HTMLCanvasElement;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;

  /** Accent-coloured pixels — the badge — in a window at the centre of a cell rectangle. */
  const accentPixelsAt = (left: number, top: number, width: number, height: number): number => {
    const ratio = canvas.width / canvas.getBoundingClientRect().width;
    const centreX = Math.floor((left + width / 2) * ratio);
    const centreY = Math.floor((top + height / 2) * ratio);
    const halfWidth = Math.floor(Math.min(width * 0.4, 60) * ratio);
    const halfHeight = Math.floor(Math.min(height * 0.4, 16) * ratio);
    const data = ctx.getImageData(
      centreX - halfWidth,
      centreY - halfHeight,
      halfWidth * 2,
      halfHeight * 2,
    ).data;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      // The accent is #7E8CFF; the translucent preview fill over the tile is far paler.
      if (Math.abs(data[i]! - 0x7e) < 18 && Math.abs(data[i + 1]! - 0x8c) < 18 && Math.abs(data[i + 2]! - 0xff) < 18) {
        count += 1;
      }
    }
    return count;
  };

  /**
   * Drag from one cell to another with one finger and leave it down.
   *
   * Viewport coordinates, because the adapter subtracts the canvas rect from each
   * event; and an intermediate move, because a single jump lands before the machine
   * has left its tap slop.
   */
  const drag = (fromColumn: number, toColumn: number): { left: number; top: number; width: number; height: number } => {
    const geometry = probe.geometry();
    const rect = canvas.getBoundingClientRect();
    const at = (column: number, row: number): { x: number; y: number } => ({
      x: rect.left + geometry.gridLeft + (column + 0.5) * geometry.cellSize,
      y: rect.top + geometry.gridTop + (row + 0.5) * geometry.cellSize,
    });
    const start = at(fromColumn, 0);
    const end = at(toColumn, 0);
    const fire = (type: string, point: { x: number; y: number }): void => {
      canvas.dispatchEvent(
        new PointerEvent(type, {
          pointerId: 501,
          pointerType: 'touch',
          isPrimary: true,
          clientX: point.x,
          clientY: point.y,
          bubbles: true,
          cancelable: true,
        }),
      );
      probe.renderNow();
    };
    fire('pointerdown', start);
    fire('pointermove', { x: start.x + 20, y: start.y + 20 });
    fire('pointermove', end);
    return {
      left: geometry.gridLeft + Math.min(fromColumn, toColumn) * geometry.cellSize,
      top: geometry.gridTop,
      width: Math.abs(toColumn - fromColumn) * geometry.cellSize + geometry.cellSize,
      height: geometry.cellSize,
    };
  };

  const release = (column: number, row = 0): void => {
    const geometry = probe.geometry();
    const rect = canvas.getBoundingClientRect();
    canvas.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerId: 501,
        pointerType: 'touch',
        isPrimary: true,
        clientX: rect.left + geometry.gridLeft + (column + 0.5) * geometry.cellSize,
        clientY: rect.top + geometry.gridTop + (row + 0.5) * geometry.cellSize,
        bubbles: true,
        cancelable: true,
      }),
    );
    probe.renderNow();
  };

  try {
    // A grid wide enough to drag more than four cells across.
    probe.editor.reset(2, 6);
    probe.relayout();
    out.grid = `${probe.editor.state.partition.rows}x${probe.editor.state.partition.cols}`;
    flush();

    // ---- a five-column drag: the badge is expected
    const wide = drag(0, 4);
    out.wideMode = probe.machine.getMode();
    out.badgePixelsWhileDragging = accentPixelsAt(wide.left, wide.top, wide.width, wide.height);
    flush();
    // Releasing commits the merge; the highlight and its badge must both go.
    release(4);
    out.colSpanAfterMerge = probe.editor.state.partition.rows;
    out.badgePixelsAfterRelease = accentPixelsAt(wide.left, wide.top, wide.width, wide.height);
    out.mergedSpan = (() => {
      const region = probe.editor.state.partition as unknown as {
        regionAt(row: number, col: number): { rowSpan: number; colSpan: number };
      };
      return region.regionAt(0, 0).colSpan;
    })();
    flush();

    // ---- a two-column drag: no badge, so the threshold is doing something
    probe.editor.reset(2, 6);
    probe.relayout();
    const narrow = drag(0, 1);
    out.narrowBadgePixels = accentPixelsAt(narrow.left, narrow.top, narrow.width, narrow.height);
    release(1);
    flush();

    out.ok =
      out.badgePixelsWhileDragging !== undefined &&
      (out.badgePixelsWhileDragging as number) > 200 &&
      (out.badgePixelsAfterRelease as number) < 20 &&
      (out.narrowBadgePixels as number) < 20 &&
      out.mergedSpan === 5;
  } catch (error) {
    out.ok = false;
    out.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  } finally {
    flush();
    document.body.append(pre);
  }
}

export async function runDialogTest(cm: Record<string, unknown>): Promise<void> {
  const out: Record<string, unknown> = {};
  const pre = document.createElement('pre');
  pre.id = 'dialogtest';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;color:#0f0;opacity:0.01;margin:0';
  const flush = (): void => {
    pre.textContent = `DIALOGTEST ${JSON.stringify(out)}`;
  };
  void cm;

  const dialog = document.getElementById('exportDialog') as HTMLDialogElement;
  const input = document.getElementById('exportWidthInput') as HTMLInputElement;
  const summary = () => document.getElementById('exportSummary')?.textContent ?? '';
  const presets = [...document.querySelectorAll<HTMLInputElement>('input[name="exportPreset"]')];
  const formats = [...document.querySelectorAll<HTMLInputElement>('input[name="exportFormat"]')];
  const checkedPreset = () => presets.find((radio) => radio.checked)?.value ?? null;
  const clickPreset = (value: string): void => {
    const radio = presets.find((element) => element.value === value);
    if (radio !== undefined) {
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };
  const clickFormat = (value: string): void => {
    const radio = formats.find((element) => element.value === value);
    if (radio !== undefined) {
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };
  const typeWidth = (value: string): void => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };

  try {
    const opener = document.getElementById('exportOpen') as HTMLButtonElement;
    opener.click();
    out.opensAsDialog = dialog.open;
    // The app opens on 2160 px with JPEG selected.
    out.defaultWidth = input.value;
    out.defaultPreset = checkedPreset();
    out.defaultFormat = formats.find((radio) => radio.checked)?.value ?? null;
    out.defaultSummary = summary();
    flush();

    // A preset writes its width into the field.
    clickPreset('1080');
    out.afterPresetWidth = input.value;
    out.afterPresetSummary = summary();
    clickPreset('4096');
    out.maximumPresetSummary = summary();
    flush();

    // The format drives the summary, and is remembered.
    clickFormat('image/png');
    out.pngSummary = summary();

    // Typing a width no preset offers clears the preset selection.
    typeWidth('3000');
    out.typedPresetCleared = checkedPreset() === null;
    out.typedSummary = summary();
    // Out of range is clamped in the summary, so the user is told what they will actually get.
    typeWidth('5000');
    out.clampedSummary = summary();
    typeWidth('');
    out.emptyWidthSummary = summary();
    flush();

    // --- Taps inside the dialog must never reach the canvas ------------------------
    // The bug this guards: the modal renders in the top layer *over* the canvas rectangle, so a
    // geometric hit test called a tap on a dialog radio a tap on a grid cell, and the cell-tap
    // handler opened the photo picker from inside the export dialog.
    const fileInput = document.getElementById('files') as HTMLInputElement;
    let pickerOpened = 0;
    const realClick = fileInput.click.bind(fileInput);
    fileInput.click = (): void => {
      pickerOpened += 1;
    };
    const machine = (cm as unknown as { machine: { getMode(): string } }).machine;
    const modeBefore = machine.getMode();

    const tapElement = (element: Element): void => {
      const rect = element.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      for (const type of ['pointerdown', 'pointerup']) {
        element.dispatchEvent(
          new PointerEvent(type, {
            pointerId: 71,
            pointerType: 'touch',
            isPrimary: true,
            clientX: x,
            clientY: y,
            bubbles: true,
            cancelable: true,
          }),
        );
      }
    };

    // Every kind of control in the dialog, tapped the way a finger would.
    const targets = [
      ...document.querySelectorAll('input[name="exportPreset"]'),
      ...document.querySelectorAll('input[name="exportFormat"]'),
      document.getElementById('exportWidthInput') as HTMLElement,
    ];
    for (const target of targets) tapElement(target);

    out.pickerOpenedFromDialog = pickerOpened;
    out.machineStillIdleAfterDialogTaps = machine.getMode() === modeBefore && machine.getMode() === 'None';
    out.dialogStillOpenAfterTaps = dialog.open;

    // And the canvas must still open the picker when tapped normally.
    const canvasEl = document.getElementById('canvas') as HTMLCanvasElement;
    const canvasRect = canvasEl.getBoundingClientRect();
    const cx = canvasRect.left + canvasRect.width / 2;
    const cy = canvasRect.top + canvasRect.height / 2;
    for (const type of ['pointerdown', 'pointerup']) {
      canvasEl.dispatchEvent(
        new PointerEvent(type, {
          pointerId: 72,
          pointerType: 'touch',
          isPrimary: true,
          clientX: cx,
          clientY: cy,
          bubbles: true,
          cancelable: true,
        }),
      );
    }
    out.pickerOpenedFromCanvasTap = pickerOpened;
    fileInput.click = realClick;

    document.getElementById('exportCancel')?.click();
    out.closedOnCancel = !dialog.open;

    // Reopening resets the width to the default but keeps the chosen format.
    opener.click();
    out.reopenedWidth = input.value;
    out.reopenedFormat = formats.find((radio) => radio.checked)?.value ?? null;
    out.reopenedSummary = summary();
    document.getElementById('exportCancel')?.click();

    out.ok =
      out.opensAsDialog === true &&
      out.defaultWidth === '2160' &&
      out.defaultPreset === '2160' &&
      out.defaultFormat === 'image/jpeg' &&
      out.defaultSummary === 'Exports as 2160 × 2160 px JPEG' &&
      out.afterPresetWidth === '1080' &&
      out.afterPresetSummary === 'Exports as 1080 × 1080 px JPEG' &&
      out.maximumPresetSummary === 'Exports as 4096 × 4096 px JPEG' &&
      out.pngSummary === 'Exports as 4096 × 4096 px PNG' &&
      out.typedPresetCleared === true &&
      out.typedSummary === 'Exports as 3000 × 3000 px PNG' &&
      out.clampedSummary === 'Exports as 4096 × 4096 px PNG' &&
      out.pickerOpenedFromDialog === 0 &&
      out.machineStillIdleAfterDialogTaps === true &&
      out.dialogStillOpenAfterTaps === true &&
      out.pickerOpenedFromCanvasTap === 1 &&
      out.closedOnCancel === true &&
      out.reopenedWidth === '2160' &&
      out.reopenedFormat === 'image/png';
  } catch (error) {
    out.ok = false;
    out.error = String(error);
  } finally {
    flush();
    document.body.append(pre);
  }
}

/** Leaves the export dialog open so a screenshot can show it. */
export async function runDialogShot(cm: Record<string, unknown>): Promise<void> {
  void cm;
  const pre = document.createElement('pre');
  pre.id = 'dialogshot';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;opacity:0.01;margin:0';
  const report: Record<string, unknown> = {};
  try {
    (document.getElementById('exportOpen') as HTMLButtonElement).click();
    const dialog = document.getElementById('exportDialog') as HTMLDialogElement;
    report.open = dialog.open;
    report.summary = document.getElementById('exportSummary')?.textContent ?? '';
  } catch (error) {
    report.error = String(error);
  } finally {
    pre.textContent = `DIALOGSHOT ${JSON.stringify(report)}`;
    document.body.append(pre);
  }
}

/** Reports the header's real geometry, so layout questions are answered with numbers. */
export async function runLayoutProbe(cm: Record<string, unknown>): Promise<void> {
  void cm;
  const out: Record<string, unknown> = {};
  const rect = (element: Element | null): unknown => {
    if (element === null) return null;
    const r = element.getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
  };
  const h1 = document.querySelector('.title-block h1');
  out.viewportWidth = window.innerWidth;
  out.header = rect(document.querySelector('header'));
  out.titleBlock = rect(document.querySelector('.title-block'));
  out.title = rect(h1);
  out.titleText = h1?.textContent ?? '';
  const range = document.createRange();
  if (h1 !== null) {
    range.selectNodeContents(h1);
    out.titleSingleLineWidth = Math.round(range.getBoundingClientRect().width);
  }
  out.addTextButton = rect(document.getElementById('addText'));
  out.appearanceButton = rect(document.getElementById('appearance'));
  out.newGridButton = rect(document.getElementById('newGrid'));
  out.footer = rect(document.querySelector('footer'));
  out.undo = rect(document.getElementById('undo'));
  out.exportButton = rect(document.getElementById('exportOpen'));
  out.hint = rect(document.getElementById('gestureHint'));
  out.canvas = rect(document.getElementById('canvas'));
  const pre = document.createElement('pre');
  pre.id = 'layout';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;opacity:0.01;margin:0';
  pre.textContent = `LAYOUT ${JSON.stringify(out)}`;
  document.body.append(pre);
}

/** Leaves the Add-text dialog open so a screenshot can show it. */
export async function runTextShot(cm: Record<string, unknown>): Promise<void> {
  void cm;
  const pre = document.createElement('pre');
  pre.id = 'textshot';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;opacity:0.01;margin:0';
  const report: Record<string, unknown> = {};
  try {
    (document.getElementById('addText') as HTMLButtonElement).click();
    const dialog = document.getElementById('textDialog') as HTMLDialogElement;
    report.open = dialog.open;
    report.title = document.getElementById('textTitle')?.textContent ?? '';
    report.fontOptions = (document.getElementById('textFont') as HTMLSelectElement).options.length;
  } catch (error) {
    report.error = String(error);
  } finally {
    pre.textContent = `TEXTSHOT ${JSON.stringify(report)}`;
    document.body.append(pre);
  }
}

/**
 * Checks the text dialog against `MainActivity.showTextDialog` and `dialog_text.xml`: defaults, the
 * "None" ↔ opacity interaction, the percentage maths, and what OK actually stores.
 */
export async function runTextTest(cm: Record<string, unknown>): Promise<void> {
  const out: Record<string, unknown> = {};
  const pre = document.createElement('pre');
  pre.id = 'texttest';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;color:#0f0;opacity:0.01;margin:0';
  const flush = (): void => {
    pre.textContent = `TEXTTEST ${JSON.stringify(out)}`;
  };

  const probe = cm as unknown as {
    editor: {
      state: { texts: readonly { id: number; text: string; bold: boolean; italic: boolean; alignment: string; textColor: number; backgroundColor: number; borderColor: number; fontFamily: string; centerX: number }[] };
      removeText(id: number): boolean;
    };
    renderNow(): void;
  };

  const dialog = document.getElementById('textDialog') as HTMLDialogElement;
  const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
  const backgroundRow = () => $('backgroundOpacityRow');
  const backgroundSlider = () => $<HTMLInputElement>('backgroundOpacity');
  const setSlider = (slider: HTMLInputElement, value: number): void => {
    slider.value = String(value);
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const clickSwatch = (containerId: string, index: number): void => {
    const buttons = document.querySelectorAll<HTMLButtonElement>(`#${containerId} button`);
    buttons[index]?.click();
  };
  /**
   * The shape of one colour row: the palette, then the rainbow "any colour" swatch, then "none"
   * where that applies — one line, in that order.
   *
   * This is a product decision rather than a transcription (the app puts the wheel on its own line
   * above the palette), so it is asserted rather than left to the stylesheet: a re-flow that drops
   * the wheel onto a second line is exactly the kind of thing nobody notices until a screenshot.
   */
  const rowShape = (containerId: string): { palettes: number; after: string[]; singleLine: boolean } | null => {
    const row = document.getElementById(containerId)?.closest('.swatch-line');
    if (!row) return null;
    const items = [...row.querySelectorAll('.swatch-row button, .custom-swatch, .none-swatch')];
    const kindOf = (el: Element): string =>
      el.classList.contains('custom-swatch') ? 'wheel' : el.classList.contains('none-swatch') ? 'none' : 'palette';
    const tops = new Set(items.map((el) => Math.round(el.getBoundingClientRect().top)));
    return {
      palettes: items.filter((el) => kindOf(el) === 'palette').length,
      after: items.filter((el) => kindOf(el) !== 'palette').map(kindOf),
      singleLine: tops.size === 1,
    };
  };

  try {
    $<HTMLButtonElement>('addText').click();
    out.opensAsDialog = dialog.open;
    out.title = $('textTitle').textContent;
    out.rowTextColour = rowShape('textColourSwatches');
    out.rowBackground = rowShape('textBackgroundSwatches');
    out.rowBorder = rowShape('textBorderSwatches');
    out.deleteHiddenForNew = $<HTMLButtonElement>('textDelete').hidden;
    out.defaultText = $<HTMLTextAreaElement>('textContent').value;
    out.defaultBold = $<HTMLInputElement>('textBold').checked;
    out.defaultItalic = $<HTMLInputElement>('textItalic').checked;
    out.defaultAlign = document.querySelector<HTMLInputElement>('input[name="textAlign"]:checked')?.value ?? null;
    out.defaultFont = $<HTMLSelectElement>('textFont').value;
    out.defaultFontOptions = $<HTMLSelectElement>('textFont').options.length;
    out.defaultBackgroundOpacity = $('backgroundOpacityValue').textContent;
    out.defaultBackgroundDisabled = backgroundSlider().disabled;
    flush();

    // A colour after "None" makes the section visible again and enables its slider.
    clickSwatch('textBackgroundSwatches', 1);
    out.afterColourOpacity = $('backgroundOpacityValue').textContent;
    out.afterColourEnabled = !backgroundSlider().disabled;
    flush();

    // "None" drives opacity to 0 and disables the slider.
    document.querySelector<HTMLButtonElement>('.none-swatch[data-none="background"]')?.click();
    out.afterNoneOpacity = $('backgroundOpacityValue').textContent;
    out.afterNoneDisabled = backgroundSlider().disabled;
    out.afterNoneDimmed = backgroundRow().classList.contains('disabled');
    flush();

    // 50% -> alpha = trunc(50*255/100) = 127 -> percentOf = 50.
    clickSwatch('textBackgroundSwatches', 1);
    setSlider(backgroundSlider(), 50);
    out.fiftyPercentLabel = $('backgroundOpacityValue').textContent;

    // OK stores what the dialog showed.
    $<HTMLButtonElement>('textOk').click();
    out.dialogClosedOnOk = !dialog.open;
    const created = probe.editor.state.texts.at(-1);
    out.createdText = created?.text ?? null;
    out.createdColourOpaque = ((created?.textColor ?? 0) >>> 24) === 255;
    out.createdBackgroundAlpha = ((created?.backgroundColor ?? 0) >>> 24) & 0xff;
    out.createdBackgroundRgb = ((created?.backgroundColor ?? 0) & 0xffffff).toString(16);
    out.createdBorderAlpha = ((created?.borderColor ?? 0) >>> 24) & 0xff;
    probe.renderNow();
    flush();

    // Re-opening in edit mode: title changes, Delete appears, geometry survives.
    $<HTMLButtonElement>('addText').click();
    out.secondOpenedAsNew = $('textTitle').textContent === 'Add text';
    $<HTMLButtonElement>('textCancel').click();

    out.ok =
      out.opensAsDialog === true &&
      out.title === 'Add text' &&
      out.deleteHiddenForNew === true &&
      out.defaultText === 'Text' &&
      out.defaultBold === true &&
      out.defaultItalic === false &&
      out.defaultAlign === 'CENTER' &&
      out.defaultFont === 'sans-serif' &&
      out.defaultFontOptions === 10 &&
      out.defaultBackgroundOpacity === '0%' &&
      out.defaultBackgroundDisabled === true &&
      out.afterColourOpacity === '100%' &&
      out.afterColourEnabled === true &&
      out.afterNoneOpacity === '0%' &&
      out.afterNoneDisabled === true &&
      out.afterNoneDimmed === true &&
      out.fiftyPercentLabel === '50%' &&
      // One line each: eight palette swatches, then the wheel, then "none" for background/border.
      (out.rowTextColour as { palettes: number; after: string[]; singleLine: boolean } | null)?.palettes === 8 &&
      (out.rowTextColour as { after: string[] } | null)?.after.join() === 'wheel' &&
      (out.rowTextColour as { singleLine: boolean } | null)?.singleLine === true &&
      (out.rowBackground as { after: string[] } | null)?.after.join() === 'wheel,none' &&
      (out.rowBackground as { singleLine: boolean } | null)?.singleLine === true &&
      (out.rowBorder as { after: string[] } | null)?.after.join() === 'wheel,none' &&
      (out.rowBorder as { singleLine: boolean } | null)?.singleLine === true &&
      out.dialogClosedOnOk === true &&
      out.createdText === 'Text' &&
      out.createdColourOpaque === true &&
      out.createdBackgroundAlpha === 127 &&
      out.createdBorderAlpha === 0;
  } catch (error) {
    out.ok = false;
    out.error = String(error);
  } finally {
    flush();
    document.body.append(pre);
  }
}

/**
 * Checks that a text box stays visible *while* it is being moved.
 *
 * The bug this guards: the renderer drew the gesture's live frame in place of the box, and that
 * frame has only geometry — so `text` was undefined and the draw threw on every frame of the
 * gesture. The box vanished until the finger lifted. A state assertion cannot see this; the check
 * has to count the box's own pixels mid-gesture.
 */
export async function runTextDragTest(cm: Record<string, unknown>): Promise<void> {
  (cm as unknown as { resetStyleForTests?: () => void }).resetStyleForTests?.();
  const out: Record<string, unknown> = {};
  const pre = document.createElement('pre');
  pre.id = 'textdrag';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;color:#0f0;opacity:0.01;margin:0';
  const flush = (): void => {
    pre.textContent = `TEXTDRAG ${JSON.stringify(out)}`;
  };

  const errors: string[] = [];
  const onError = (event: ErrorEvent): void => errors.push(String(event.message));
  globalThis.addEventListener('error', onError);

  const probe = cm as unknown as {
    editor: { state: { texts: readonly { id: number; centerX: number; centerY: number; width: number; height: number }[] } };
    geometry(): { gridLeft: number; gridTop: number; gridWidth: number; gridHeight: number };
    renderNow(): void;
  };
  const canvas = document.getElementById('canvas') as HTMLCanvasElement;
  const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

  try {
    // A box with an opaque coral background, so its pixels are unmistakable.
    $<HTMLButtonElement>('addText').click();
    document.querySelectorAll<HTMLButtonElement>('#textBackgroundSwatches button')[5]?.click();
    out.backgroundChosen = $('backgroundOpacityValue').textContent;
    $<HTMLButtonElement>('textOk').click();
    probe.renderNow();

    const box = probe.editor.state.texts.at(-1);
    out.boxAdded = box !== undefined;
    if (box === undefined) throw new Error('no text box was added');

    const geometry = probe.geometry();
    const canvasRect = canvas.getBoundingClientRect();
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    const ratio = canvas.width / canvasRect.width;

    /** Local canvas rect of a box, optionally displaced. */
    const boxRect = (dx = 0, dy = 0) => {
      const width = box.width * geometry.gridWidth;
      const height = box.height * geometry.gridHeight;
      const centreX = geometry.gridLeft + box.centerX * geometry.gridWidth + dx;
      const centreY = geometry.gridTop + box.centerY * geometry.gridHeight + dy;
      return { left: centreX - width / 2, top: centreY - height / 2, width, height };
    };

    const CORAL = { r: 224, g: 108, b: 117 };
    /** How many of a rect's pixels are the coral background (the glyphs are not). */
    const countCoral = (rect: { left: number; top: number; width: number; height: number }): number => {
      const x = Math.max(0, Math.floor(rect.left * ratio));
      const y = Math.max(0, Math.floor(rect.top * ratio));
      const w = Math.max(1, Math.floor(rect.width * ratio));
      const h = Math.max(1, Math.floor(rect.height * ratio));
      const data = ctx.getImageData(x, y, w, h).data;
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (
          Math.abs((data[i] as number) - CORAL.r) <= 10 &&
          Math.abs((data[i + 1] as number) - CORAL.g) <= 10 &&
          Math.abs((data[i + 2] as number) - CORAL.b) <= 10
        ) {
          count += 1;
        }
      }
      return count;
    };

    out.coralBeforeDrag = countCoral(boxRect());
    flush();

    const startRect = boxRect();
    const start = {
      x: canvasRect.left + startRect.left + startRect.width / 2,
      y: canvasRect.top + startRect.top + startRect.height / 2,
    };
    const DX = 70;
    const DY = 50;
    const fire = (type: string, x: number, y: number): void => {
      canvas.dispatchEvent(
        new PointerEvent(type, {
          pointerId: 81,
          pointerType: 'touch',
          isPrimary: true,
          clientX: x,
          clientY: y,
          bubbles: true,
          cancelable: true,
        }),
      );
      probe.renderNow();
    };

    fire('pointerdown', start.x, start.y);
    fire('pointermove', start.x + DX, start.y + DY);
    // Mid-gesture, at the displaced position: the box must still be drawn, and in coral.
    out.coralMidDrag = countCoral(boxRect(DX, DY));
    out.errorsMidDrag = errors.slice();
    flush();

    fire('pointerup', start.x + DX, start.y + DY);
    out.coralAfterDrop = countCoral(boxRect(DX, DY));

    // --- Phase 2: a two-finger pinch *resizes* the box, and it must stay visible there too ----
    // Both gestures reach the renderer through the same live frame, so this guards the shared path.
    const movedRect = boxRect(DX, DY);
    const pinchCentre = {
      x: canvasRect.left + movedRect.left + movedRect.width / 2,
      y: canvasRect.top + movedRect.top + movedRect.height / 2,
    };
    const fireId = (type: string, id: number, x: number, y: number): void => {
      canvas.dispatchEvent(
        new PointerEvent(type, {
          pointerId: id,
          pointerType: 'touch',
          isPrimary: id === 82,
          clientX: x,
          clientY: y,
          bubbles: true,
          cancelable: true,
        }),
      );
      probe.renderNow();
    };
    fireId('pointerdown', 82, pinchCentre.x - 30, pinchCentre.y);
    fireId('pointerdown', 83, pinchCentre.x + 30, pinchCentre.y);
    fireId('pointermove', 83, pinchCentre.x + 140, pinchCentre.y);
    // Counted across the whole grid area: the box has grown, so its exact rect is not the point —
    // that it is still drawn at all is.
    out.coralMidPinch = countCoral({
      left: 0,
      top: 0,
      width: canvasRect.width,
      height: canvasRect.height,
    });
    out.errorsMidPinch = errors.slice();
    fireId('pointerup', 83, pinchCentre.x + 140, pinchCentre.y);
    fireId('pointerup', 82, pinchCentre.x - 30, pinchCentre.y);
    out.coralAfterPinch = countCoral({
      left: 0,
      top: 0,
      width: canvasRect.width,
      height: canvasRect.height,
    });

    out.errorsTotal = errors.slice();
    out.boxVisibleThroughout =
      (out.coralMidDrag as number) > 50 &&
      (out.coralAfterDrop as number) > 50 &&
      (out.coralMidPinch as number) > 50 &&
      (out.coralAfterPinch as number) > 50;
    out.ok = out.boxVisibleThroughout === true && errors.length === 0;
  } catch (error) {
    out.ok = false;
    out.error = String(error);
  } finally {
    globalThis.removeEventListener('error', onError);
    flush();
    document.body.append(pre);
  }
}

/** Adds a rotated text box (and optionally holds a twist mid-gesture) for a layout screenshot. */
export async function runTextRotateShot(cm: Record<string, unknown>, midGesture = false): Promise<void> {
  const pre = document.createElement('pre');
  pre.id = 'rotateshot';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;opacity:0.01;margin:0';
  const report: Record<string, unknown> = {};
  const probe = cm as unknown as {
    editor: {
      state: { texts: readonly { id: number; centerX: number; centerY: number; width: number; height: number; rotationDeg: number }[] };
      setTextFraming(id: number, cx: number, cy: number, w: number, h: number, r: number): boolean;
    };
    geometry(): { gridLeft: number; gridTop: number; gridWidth: number; gridHeight: number };
    renderNow(): void;
  };
  const canvas = document.getElementById('canvas') as HTMLCanvasElement;
  const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

  try {
    $<HTMLButtonElement>('addText').click();
    document.querySelectorAll<HTMLButtonElement>('#textBackgroundSwatches button')[5]?.click();
    document.querySelector<HTMLButtonElement>('.none-swatch[data-none="border"]')?.click();
    $<HTMLButtonElement>('textOk').click();

    const box = probe.editor.state.texts.at(-1);
    if (box === undefined) throw new Error('no box');
    probe.editor.setTextFraming(box.id, 0.5, 0.5, 0.5, 0.24, 35);
    probe.renderNow();
    report.rotation = probe.editor.state.texts.at(-1)?.rotationDeg;
    report.midGesture = midGesture;

    if (midGesture) {
      // Hold a real twist so the gesture overlay is on screen.
      const geometry = probe.geometry();
      const rect = canvas.getBoundingClientRect();
      const cx = rect.left + geometry.gridLeft + 0.5 * geometry.gridWidth;
      const cy = rect.top + geometry.gridTop + 0.5 * geometry.gridHeight;
      const fire = (type: string, id: number, x: number, y: number): void => {
        canvas.dispatchEvent(
          new PointerEvent(type, {
            pointerId: id,
            pointerType: 'touch',
            isPrimary: id === 91,
            clientX: x,
            clientY: y,
            bubbles: true,
            cancelable: true,
          }),
        );
        probe.renderNow();
      };
      fire('pointerdown', 91, cx - 40, cy);
      fire('pointerdown', 92, cx + 40, cy);
      fire('pointermove', 92, cx, cy + 80);
      report.mode = (cm as unknown as { machine: { getMode(): string } }).machine.getMode();
    }
    report.ok = true;
  } catch (error) {
    report.ok = false;
    report.error = String(error);
  } finally {
    pre.textContent = `ROTATESHOT ${JSON.stringify(report)}`;
    document.body.append(pre);
  }
}

/**
 * Checks that the live text outline rotates with the box.
 *
 * The bug: the outline was drawn axis-aligned while the box and its text turned, so the two visibly
 * disagreed during a twist. The discriminator is the midpoint of the *axis-aligned* bounding box's
 * left edge — for a rotated box that point lies outside the box, so it must be background. With the
 * unrotated outline it sat exactly on the stroke.
 */
export async function runTextOutlineTest(cm: Record<string, unknown>): Promise<void> {
  (cm as unknown as { resetStyleForTests?: () => void }).resetStyleForTests?.();
  const out: Record<string, unknown> = {};
  const pre = document.createElement('pre');
  pre.id = 'outlinetest';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;color:#0f0;opacity:0.01;margin:0';
  const flush = (): void => {
    pre.textContent = `OUTLINETEST ${JSON.stringify(out)}`;
  };

  const probe = cm as unknown as {
    editor: {
      state: { texts: readonly { id: number }[] };
      setTextFraming(id: number, cx: number, cy: number, w: number, h: number, r: number): boolean;
    };
    geometry(): { gridLeft: number; gridTop: number; gridWidth: number; gridHeight: number };
    renderNow(): void;
  };
  const canvas = document.getElementById('canvas') as HTMLCanvasElement;
  const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

  try {
    $<HTMLButtonElement>('addText').click();
    document.querySelectorAll<HTMLButtonElement>('#textBackgroundSwatches button')[5]?.click();
    $<HTMLButtonElement>('textOk').click();
    const box = probe.editor.state.texts.at(-1);
    if (box === undefined) throw new Error('no box');
    // A wide box at 35° has a bounding box whose edge midpoints sit clear of the rotated rectangle.
    probe.editor.setTextFraming(box.id, 0.5, 0.5, 0.5, 0.24, 35);
    probe.renderNow();

    const geometry = probe.geometry();
    const rect = canvas.getBoundingClientRect();
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    const ratio = canvas.width / rect.width;
    const sample = (localX: number, localY: number): [number, number, number] => {
      const data = ctx.getImageData(
        Math.floor(localX * ratio),
        Math.floor(localY * ratio),
        1,
        1,
      ).data;
      return [data[0] as number, data[1] as number, data[2] as number];
    };

    // Mid-twist, so the live outline is on screen.
    const cx = rect.left + geometry.gridLeft + 0.5 * geometry.gridWidth;
    const cy = rect.top + geometry.gridTop + 0.5 * geometry.gridHeight;
    const fire = (type: string, id: number, x: number, y: number): void => {
      canvas.dispatchEvent(
        new PointerEvent(type, {
          pointerId: id,
          pointerType: 'touch',
          isPrimary: id === 101,
          clientX: x,
          clientY: y,
          bubbles: true,
          cancelable: true,
        }),
      );
      probe.renderNow();
    };
    fire('pointerdown', 101, cx - 40, cy);
    fire('pointerdown', 102, cx + 40, cy);
    fire('pointermove', 102, cx + 10, cy + 78);

    const width = 0.5 * geometry.gridWidth;
    const height = 0.24 * geometry.gridHeight;
    const left = geometry.gridLeft + 0.5 * geometry.gridWidth - width / 2;
    const top = geometry.gridTop + 0.5 * geometry.gridHeight - height / 2;
    // Several points along the axis-aligned bounding box's left edge. A single midpoint can land
    // on a white grid border, so the assertion is over the set: none may be accent-coloured, and at
    // least one must be plain cell grey (proving we are looking at empty grid, not a grid line).
    const edgePoints: Array<[number, number, number]> = [0.25, 0.5, 0.75].map((fraction) =>
      sample(left + 2, top + height * fraction),
    );
    out.axisAlignedEdgePixels = edgePoints.map((p) => p.join(','));

    const isCellGrey = (p: [number, number, number]): boolean =>
      Math.abs(p[0] - 200) <= 12 && Math.abs(p[1] - 204) <= 12 && Math.abs(p[2] - 212) <= 12;
    const isAccent = (p: [number, number, number]): boolean =>
      Math.abs(p[0] - 126) <= 40 && Math.abs(p[1] - 140) <= 40 && Math.abs(p[2] - 255) <= 40;
    out.noAccentOnAxisAlignedEdge = edgePoints.every((p) => !isAccent(p));
    out.edgeIncludesPlainGrid = edgePoints.some(isCellGrey);
    out.midGestureMode = (cm as unknown as { machine: { getMode(): string } }).machine.getMode();

    fire('pointerup', 102, cx + 10, cy + 78);
    fire('pointerup', 101, cx - 40, cy);
    probe.renderNow();
    // After the gesture the box is at its new rotation; the old axis-aligned edge stays background.
    out.axisAlignedEdgeAfterDrop = edgePoints
      .map((_, index) => sample(left + 2, top + height * [0.25, 0.5, 0.75][index]!).join(','))
      .join(' | ');

    out.ok =
      out.noAccentOnAxisAlignedEdge === true &&
      out.edgeIncludesPlainGrid === true &&
      out.midGestureMode === 'TextTransform';
  } catch (error) {
    out.ok = false;
    out.error = String(error);
  } finally {
    flush();
    document.body.append(pre);
  }
}

/** Leaves the colour picker open so a screenshot can show it. */
export async function runColourShot(cm: Record<string, unknown>): Promise<void> {
  void cm;
  const pre = document.createElement('pre');
  pre.id = 'colourshot';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;opacity:0.01;margin:0';
  const report: Record<string, unknown> = {};
  try {
    (document.getElementById('addText') as HTMLButtonElement).click();
    document.querySelector<HTMLButtonElement>('.custom-swatch[data-custom="background"]')?.click();
    const dialog = document.getElementById('colourDialog') as HTMLDialogElement;
    report.open = dialog.open;
    report.value = document.getElementById('colourValue')?.textContent ?? '';
    // Give the sampler a collage with a photo in it, then sample a point from it.
    report.wheelSize = {
      width: (document.getElementById('colourWheel') as HTMLCanvasElement).width,
      height: (document.getElementById('colourWheel') as HTMLCanvasElement).height,
    };
  } catch (error) {
    report.error = String(error);
  } finally {
    pre.textContent = `COLOURSHOT ${JSON.stringify(report)}`;
    document.body.append(pre);
  }
}

/**
 * Checks the colour picker against `ColourWheelView`/`ColourWheelMath`: the hue ring, the
 * saturation/value square, sampling from the collage snapshot, and the value handed back on OK.
 */
export async function runColourTest(cm: Record<string, unknown>): Promise<void> {
  (cm as unknown as { resetStyleForTests?: () => void }).resetStyleForTests?.();
  const out: Record<string, unknown> = {};
  const pre = document.createElement('pre');
  pre.id = 'colourtest';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;color:#0f0;opacity:0.01;margin:0';
  const flush = (): void => {
    pre.textContent = `COLOURTEST ${JSON.stringify(out)}`;
  };
  void cm;

  const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
  const dialog = $('colourDialog') as HTMLDialogElement;
  const wheel = $('colourWheel') as HTMLCanvasElement;
  const sampleCanvas = $('colourSample') as HTMLCanvasElement;
  const value = (): string => $('colourValue').textContent ?? '';
  const errors: string[] = [];
  const onError = (event: ErrorEvent): void => errors.push(String(event.message));
  globalThis.addEventListener('error', onError);

  /**
   * Is this element actually on screen?
   *
   * `dialog.open` is the *state*, not the rendering, and the two came apart for real: a stylesheet
   * rule with `display: flex` on `dialog#colourDialog` outranked the UA's `dialog:not([open])
   * { display: none }`, so the picker was on screen from page load with `open === false`. Assertions
   * on `open` agreed that everything was closed while the user was looking at a dialog they could
   * not dismiss. Measure the box instead.
   */
  const visible = (element: Element): boolean => {
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  };

  const pointer = (target: Element, type: string, id: number, clientX: number, clientY: number): void => {
    target.dispatchEvent(
      new PointerEvent(type, {
        pointerId: id,
        pointerType: 'touch',
        isPrimary: true,
        clientX,
        clientY,
        bubbles: true,
        cancelable: true,
      }),
    );
  };
  /** A press-and-release at a point, in viewport coordinates. */
  const tap = (target: Element, id: number, clientX: number, clientY: number): void => {
    pointer(target, 'pointerdown', id, clientX, clientY);
    pointer(target, 'pointermove', id, clientX, clientY);
    pointer(target, 'pointerup', id, clientX, clientY);
  };

  try {
    // Nothing may be on screen before it is opened. This is the check this test was missing.
    out.hiddenBeforeOpen = !visible(dialog);
    flush();

    // Opened from a text box's "any colour" background swatch, as a user would.
    $<HTMLButtonElement>('addText').click();
    document.querySelector<HTMLButtonElement>('.custom-swatch[data-custom="background"]')?.click();
    out.opensAsDialog = dialog.open;
    out.initialValue = value();
    flush();

    const wheelRect = wheel.getBoundingClientRect();
    const centreX = wheelRect.left + wheelRect.width / 2;
    const centreY = wheelRect.top + wheelRect.height / 2;
    const ringRadius = Math.min(wheelRect.width, wheelRect.height) / 2 - 4;
    const ringWidth = ringRadius * 0.22;
    const side = (ringRadius - ringWidth) * 1.2;

    // Top-right of the saturation/value square: saturation 1, brightness 1 -> the pure hue.
    const squareLeft = centreX - side / 2;
    const squareTop = centreY - side / 2;
    tap(wheel, 111, squareLeft + side, squareTop);
    out.afterSquareFull = value();

    // 120 degrees around the ring: green.
    const radians = (120 * Math.PI) / 180;
    const ringPoint = ringRadius - ringWidth / 2;
    tap(wheel, 112, centreX + ringPoint * Math.cos(radians), centreY + ringPoint * Math.sin(radians));
    out.afterHue120 = value();
    flush();

    // Sampling the collage: the grid is empty, so an off-centre tap lands on the grey cell fill.
    const sampleRect = sampleCanvas.getBoundingClientRect();
    tap(
      sampleCanvas,
      113,
      sampleRect.left + sampleRect.width / 2 - 12,
      sampleRect.top + sampleRect.height / 2 - 12,
    );
    out.afterCollageSample = value();
    out.errors = errors.slice();
    out.sampleRect = {
      width: Math.round(sampleRect.width),
      height: Math.round(sampleRect.height),
    };
    flush();

    // The preview must be the collage and nothing else: its shape matches the snapshot's, so there
    // are no bands of canvas padding above, below or beside the collage.
    const viewState = (cm as unknown as {
      sampleViewState(): { snapshotWidth: number; snapshotHeight: number; viewWidth: number; viewHeight: number };
    }).sampleViewState();
    // The sample panel is the *allocated estate* (`match_parent` x 190dp in
    // dialog_colour_picker.xml), not a shrink-wrapped copy of the collage's shape: the collage is
    // fitted inside it and can be zoomed to fill it. Three things therefore have to hold.
    const panelElement = sampleCanvas.parentElement as HTMLElement;
    const contentWidth = wheelRect.width > 0 ? wheelRect.width : panelElement.clientWidth;
    out.panelWidth = Math.round(viewState.viewWidth);
    out.contentWidth = Math.round(contentWidth);
    //  1. it spans the dialog's content width, so the estate is fully available;
    out.panelFillsContentWidth = Math.abs(viewState.viewWidth - contentWidth) <= 1;
    //  2. at rest it is *fitted* (contain), so the whole collage is visible — bands and all;
    const fitScale = Math.min(
      viewState.viewWidth / viewState.snapshotWidth,
      viewState.viewHeight / viewState.snapshotHeight,
    );
    out.fittedOnOpen = Math.abs(viewState.scale - fitScale) / fitScale < 0.01;
    //  3. at maximum magnification it covers the panel on both axes, which is what "zoom can fill
    //     the allocated estate" means — the app's reach, `minScale * MAX_MAGNIFICATION`.
    const maxScale = fitScale * 24;
    out.zoomFillsPanel =
      viewState.snapshotWidth * maxScale >= viewState.viewWidth - 1 &&
      viewState.snapshotHeight * maxScale >= viewState.viewHeight - 1;

    $<HTMLButtonElement>('colourOk').click();
    out.dialogClosedOnOk = !dialog.open;
    // Closed *and* gone: `open === false` alone is what let a permanently-visible picker ship.
    out.hiddenAfterOk = !visible(dialog);
    out.textDialogStillOpen = ($('textDialog') as HTMLDialogElement).open;
    out.backgroundOpacity = $('backgroundOpacityValue').textContent;
    out.backgroundSliderEnabled = !($<HTMLInputElement>('backgroundOpacity').disabled);
    // The sampled colour is itself a palette entry, so the *palette* swatch becomes selected and
    // the "any colour" swatch stays unselected — exactly the app's rule
    // (`isChosen = alpha > 0 && !isPaletteColour(rgb)`).
    const pressedPalette = [
      ...document.querySelectorAll<HTMLButtonElement>('#textBackgroundSwatches button'),
    ].findIndex((button) => button.getAttribute('aria-pressed') === 'true');
    out.selectedPaletteIndex = pressedPalette;
    out.customSwatchUnselected =
      document
        .querySelector<HTMLButtonElement>('.custom-swatch[data-custom="background"]')
        ?.getAttribute('aria-pressed') === 'false';

    out.ok =
      out.opensAsDialog === true &&
      out.initialValue === '#FFFFFF' &&
      out.afterSquareFull === '#FF0000' &&
      out.afterHue120 === '#00FF00' &&
      out.afterCollageSample === '#C8CCD4' &&
      out.panelFillsContentWidth === true &&
      out.fittedOnOpen === true &&
      out.zoomFillsPanel === true &&
      out.hiddenBeforeOpen === true &&
      out.dialogClosedOnOk === true &&
      out.hiddenAfterOk === true &&
      out.textDialogStillOpen === true &&
      out.backgroundOpacity === '100%' &&
      out.backgroundSliderEnabled === true &&
      out.selectedPaletteIndex === 0 &&
      out.customSwatchUnselected === true &&
      (out.errors as string[]).length === 0;
  } catch (error) {
    out.ok = false;
    out.error = String(error);
  } finally {
    flush();
    document.body.append(pre);
  }
}

/**
 * Checks the collage sampler's gesture rules: no sampling while resizing/repositioning, sampling
 * again only after every finger has lifted, and a pinch that stays anchored to the point under the
 * fingers instead of creeping.
 */
export async function runSampleGestureTest(cm: Record<string, unknown>): Promise<void> {
  const out: Record<string, unknown> = {};
  const pre = document.createElement('pre');
  pre.id = 'samplegesture';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;color:#0f0;opacity:0.01;margin:0';
  const flush = (): void => {
    pre.textContent = `SAMPLEGESTURE ${JSON.stringify(out)}`;
  };

  const probe = cm as unknown as {
    sampleViewState(): { scale: number; offsetX: number; offsetY: number; suspended: boolean; pointers: number };
  };
  const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
  const sampleCanvas = $('colourSample') as HTMLCanvasElement;
  const value = (): string => $('colourValue').textContent ?? '';

  const pointer = (type: string, id: number, x: number, y: number): void => {
    sampleCanvas.dispatchEvent(
      new PointerEvent(type, {
        pointerId: id,
        pointerType: 'touch',
        isPrimary: id === 121,
        clientX: x,
        clientY: y,
        bubbles: true,
        cancelable: true,
      }),
    );
  };

  try {
    $<HTMLButtonElement>('addText').click();
    document.querySelector<HTMLButtonElement>('.custom-swatch[data-custom="background"]')?.click();
    flush();

    const rect = sampleCanvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    // Begin with a known colour so a change is unambiguous.
    out.startValue = value();

    // --- a two-finger pinch: sample must not change during it --------------------
    pointer('pointerdown', 121, cx - 30, cy);
    pointer('pointerdown', 122, cx + 30, cy);
    out.suspendedAfterSecondFinger = probe.sampleViewState().suspended;
    const valueAtPinchStart = value();
    const stateAtPinchStart = probe.sampleViewState();
    const originX = cx - rect.left;
    const originY = cy - rect.top;

    // The anchor is "the source pixel under the focus does not move". The focus itself travels with
    // the fingers, so the check follows it rather than staying at a fixed on-screen point — which
    // is what a creeping transform would otherwise hide behind.
    // Every frame's transform must stay legal: an axis that overflows is clamped to the edges, an
    // axis that fits stays centred. The bug was a centred offset being forced to 0 on the first
    // move, which jumped the image by more than a hundred pixels.
    type State = ReturnType<typeof probe.sampleViewState>;
    const legal = (state: State): boolean => {
      const drawnWidth = state.snapshotWidth * state.scale;
      const drawnHeight = state.snapshotHeight * state.scale;
      const okX =
        drawnWidth <= state.viewWidth + 0.5
          ? Math.abs(state.offsetX - (state.viewWidth - drawnWidth) / 2) <= 0.5
          : state.offsetX <= 0.5 && state.offsetX >= state.viewWidth - drawnWidth - 0.5;
      const okY =
        drawnHeight <= state.viewHeight + 0.5
          ? Math.abs(state.offsetY - (state.viewHeight - drawnHeight) / 2) <= 0.5
          : state.offsetY <= 0.5 && state.offsetY >= state.viewHeight - drawnHeight - 0.5;
      return okX && okY;
    };
    out.startTransformLegal = legal(stateAtPinchStart);

    // The anchor is only meaningful on an axis the image overflows: a fitted axis is centred by
    // design (Android's clampOffsets does the same), so it cannot hold a point.
    let worstAnchorDrift = 0;
    let allLegal = true;
    const anchors: Array<{ x: number; y: number; state: State }> = [
      {
        x: (originX - stateAtPinchStart.offsetX) / stateAtPinchStart.scale,
        y: (originY - stateAtPinchStart.offsetY) / stateAtPinchStart.scale,
        state: stateAtPinchStart,
      },
    ];
    for (const [distance, drift] of [[80, 0], [140, 6], [200, 12], [260, 18]] as const) {
      pointer('pointermove', 122, cx + distance / 2 + drift, cy + drift);
      pointer('pointermove', 121, cx - distance / 2 + drift, cy + drift);
      const state = probe.sampleViewState();
      if (!legal(state)) allLegal = false;
      anchors.push({
        x: (originX + drift - state.offsetX) / state.scale,
        y: (originY + drift - state.offsetY) / state.scale,
        state,
      });
    }
    out.valueDuringPinch = value();
    out.sampleUnchangedDuringPinch = value() === valueAtPinchStart;
    flush();

    // Only frames where the axis is clamped in *both* states are comparable. The frame in which the
    // image grows from fitting to overflowing re-centres that axis by design (`clampOffsets` centres
    // whatever fits), so its source mapping legitimately moves once.
    const overflows = (state: State, axis: 'x' | 'y'): boolean =>
      axis === 'x'
        ? state.snapshotWidth * state.scale > state.viewWidth + 0.5
        : state.snapshotHeight * state.scale > state.viewHeight + 0.5;
    // The vertical axis is the one that is clamped throughout, so it carries the anchor assertion.
    // The horizontal axis fits inside the panel for the first half of the pinch, and a fitted axis is
    // centred by `clampOffsets` — so its source mapping moves by design until the image overflows.
    for (let index = 1; index < anchors.length; index += 1) {
      const previous = anchors[index - 1] as { x: number; y: number; state: State };
      const current = anchors[index] as { x: number; y: number; state: State };
      if (overflows(previous.state, 'y') && overflows(current.state, 'y')) {
        worstAnchorDrift = Math.max(worstAnchorDrift, Math.abs(current.y - previous.y));
      }
    }
    out.transformsAllLegal = allLegal;
    out.anchors = anchors.map((a) => ({
      x: Math.round(a.x),
      y: Math.round(a.y),
      scale: Number(a.state.scale.toFixed(4)),
      ox: Math.round(a.state.offsetX),
      oy: Math.round(a.state.offsetY),
      swing: a.state.snapshotWidth * a.state.scale > a.state.viewWidth + 0.5,
      shigh: a.state.snapshotHeight * a.state.scale > a.state.viewHeight + 0.5,
    }));
    out.anchorDriftPx = Math.round(worstAnchorDrift);
    out.zoomGrew = probe.sampleViewState().scale > stateAtPinchStart.scale * 1.5;
    // On an overflow axis the point under the fingers must stay put to under a pixel.
    out.anchorHeld = worstAnchorDrift <= 1.5;

    // --- one finger left down is still mid-gesture ------------------------------
    pointer('pointerup', 122, cx + 130, cy);
    out.suspendedWithOneFingerLeft = probe.sampleViewState().suspended;
    pointer('pointermove', 121, cx - 10, cy - 10);
    out.valueWithOneFingerLeft = value();
    out.noSamplingWithOneFingerLeft = value() === valueAtPinchStart;
    flush();

    // --- every finger lifted: the next fresh touch samples again ----------------
    pointer('pointerup', 121, cx - 10, cy - 10);
    out.suspendedAfterAllLifted = probe.sampleViewState().suspended;
    pointer('pointerdown', 123, cx - 12, cy - 12);
    pointer('pointerup', 123, cx - 12, cy - 12);
    out.valueAfterFreshTap = value();
    out.samplingResumed = value() !== valueAtPinchStart;

    out.ok =
      out.suspendedAfterSecondFinger === true &&
      out.sampleUnchangedDuringPinch === true &&
      out.zoomGrew === true &&
      out.startTransformLegal === true &&
      out.transformsAllLegal === true &&
      out.anchorHeld === true &&
      out.suspendedWithOneFingerLeft === true &&
      out.noSamplingWithOneFingerLeft === true &&
      out.suspendedAfterAllLifted === false &&
      out.samplingResumed === true;
  } catch (error) {
    out.ok = false;
    out.error = String(error);
  } finally {
    flush();
    document.body.append(pre);
  }
}

/** Leaves the appearance dialog open so a screenshot can show it. */
export async function runAppearanceShot(cm: Record<string, unknown>): Promise<void> {
  void cm;
  const pre = document.createElement('pre');
  pre.id = 'appearanceshot';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;opacity:0.01;margin:0';
  const report: Record<string, unknown> = {};
  try {
    (document.getElementById('appearance') as HTMLButtonElement).click();
    report.open = (document.getElementById('appearanceDialog') as HTMLDialogElement).open;
    report.width = document.getElementById('borderWidthValue')?.textContent ?? '';
    report.hasRainbowSwatches = document.querySelectorAll('.custom-swatch').length;
  } catch (error) {
    report.error = String(error);
  } finally {
    pre.textContent = `APPEARANCESHOT ${JSON.stringify(report)}`;
    document.body.append(pre);
  }
}

/**
 * Checks the appearance dialog against `showAppearanceDialog`: the half-dp slider and its "2.0 dp"
 * label, that edits are transactional (Cancel discards, Apply commits), and that a custom colour
 * reaches the canvas only on Apply.
 */
export async function runAppearanceTest(cm: Record<string, unknown>): Promise<void> {
  (cm as unknown as { resetStyleForTests?: () => void }).resetStyleForTests?.();
  const out: Record<string, unknown> = {};
  const pre = document.createElement('pre');
  pre.id = 'appearancetest';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;color:#0f0;opacity:0.01;margin:0';
  const flush = (): void => {
    pre.textContent = `APPEARANCETEST ${JSON.stringify(out)}`;
  };

  const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
  const dialog = $('appearanceDialog') as HTMLDialogElement;
  const slider = $<HTMLInputElement>('borderWidth');
  const canvas = $('canvas') as HTMLCanvasElement;

  /**
   * A point well inside the first cell. Derived from the grid geometry rather than guessed: a
   * hard-coded point landed on the canvas background above the grid and made this check compare
   * two identical wrong pixels.
   */
  const cornerPixel = (): string => {
    const probe = cm as unknown as {
      geometry(): { cellSize: number; gridLeft: number; gridTop: number };
    };
    const geometry = probe.geometry();
    const localX = geometry.gridLeft + geometry.cellSize * 0.3;
    const localY = geometry.gridTop + geometry.cellSize * 0.3;
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    const ratio = canvas.width / canvas.getBoundingClientRect().width;
    const data = ctx.getImageData(Math.floor(localX * ratio), Math.floor(localY * ratio), 1, 1).data;
    return `${data[0]},${data[1]},${data[2]}`;
  };

  try {
    out.initialPixel = cornerPixel();
    $<HTMLButtonElement>('appearance').click();
    out.opensAsDialog = dialog.open;
    // Same one-line rule as the text dialog: palette, then the rainbow swatch, nothing else.
    const appearanceRow = (containerId: string): { palettes: number; after: string[]; singleLine: boolean } | null => {
      const row = document.getElementById(containerId)?.closest('.swatch-line');
      if (!row) return null;
      const items = [...row.querySelectorAll('.swatch-row button, .custom-swatch, .none-swatch')];
      const kindOf = (el: Element): string =>
        el.classList.contains('custom-swatch') ? 'wheel' : el.classList.contains('none-swatch') ? 'none' : 'palette';
      const tops = new Set(items.map((el) => Math.round(el.getBoundingClientRect().top)));
      return {
        palettes: items.filter((el) => kindOf(el) === 'palette').length,
        after: items.filter((el) => kindOf(el) !== 'palette').map(kindOf),
        singleLine: tops.size === 1,
      };
    };
    out.rowCell = appearanceRow('cellSwatches');
    out.rowBorder = appearanceRow('borderSwatches');
    out.initialWidthLabel = $('borderWidthValue').textContent;
    out.initialSliderValue = slider.value;
    // Scoped to this dialog: `.custom-swatch` also appears three times in the text dialog.
    out.rainbowSwatchCount = document.querySelectorAll('#appearanceDialog .custom-swatch').length;
    flush();

    // The slider is in half-dp steps: step 3 is 1.5 dp, step 8 is the 4.0 dp maximum.
    slider.value = '3';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    out.labelAtStep3 = $('borderWidthValue').textContent;
    slider.value = '8';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    out.labelAtStep8 = $('borderWidthValue').textContent;
    slider.value = '4';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    out.labelAtStep4 = $('borderWidthValue').textContent;
    flush();

    // The stored style persists between runs, so the check must not assume a starting colour.
    // Sequence: apply white -> apply coral, with a Cancel in between that must change nothing.
    const WHITE = '255,255,255';
    const CORAL = '224,108,117';

    // 1. Choosing a colour must not reach the canvas until Apply.
    document.querySelectorAll<HTMLButtonElement>('#cellSwatches button')[1]?.click();
    out.unchangedBeforeApply = cornerPixel() === out.initialPixel;
    $<HTMLButtonElement>('appearanceApply').click();
    out.closedOnApply = !dialog.open;
    out.pixelAfterFirstApply = cornerPixel();
    out.firstApplyCommitted = cornerPixel() === WHITE;
    flush();

    // 2. Cancel discards.
    $<HTMLButtonElement>('appearance').click();
    document.querySelectorAll<HTMLButtonElement>('#cellSwatches button')[5]?.click();
    out.pixelBeforeCancel = cornerPixel();
    $<HTMLButtonElement>('appearanceCancel').click();
    out.closedOnCancel = !dialog.open;
    out.pixelAfterCancel = cornerPixel();
    out.cancelDiscarded = cornerPixel() === WHITE;

    // 3. A second Apply commits.
    $<HTMLButtonElement>('appearance').click();
    document.querySelectorAll<HTMLButtonElement>('#cellSwatches button')[5]?.click();
    $<HTMLButtonElement>('appearanceApply').click();
    out.pixelAfterSecondApply = cornerPixel();
    out.secondApplyCommitted = cornerPixel() === CORAL;

    // The saved style survives a re-open.
    $<HTMLButtonElement>('appearance').click();
    out.reopenedLabel = $('borderWidthValue').textContent;
    $<HTMLButtonElement>('appearanceCancel').click();

    out.ok =
      out.opensAsDialog === true &&
      out.initialWidthLabel === '2.0 dp' &&
      out.initialSliderValue === '4' &&
      out.rainbowSwatchCount === 2 &&
      (out.rowCell as { palettes: number; after: string[]; singleLine: boolean } | null)?.palettes === 8 &&
      (out.rowCell as { after: string[] } | null)?.after.join() === 'wheel' &&
      (out.rowCell as { singleLine: boolean } | null)?.singleLine === true &&
      (out.rowBorder as { after: string[] } | null)?.after.join() === 'wheel' &&
      (out.rowBorder as { singleLine: boolean } | null)?.singleLine === true &&
      out.labelAtStep3 === '1.5 dp' &&
      out.labelAtStep8 === '4.0 dp' &&
      out.labelAtStep4 === '2.0 dp' &&
      out.unchangedBeforeApply === true &&
      out.closedOnApply === true &&
      out.firstApplyCommitted === true &&
      out.closedOnCancel === true &&
      out.cancelDiscarded === true &&
      out.secondApplyCommitted === true &&
      out.reopenedLabel === '2.0 dp';
  } catch (error) {
    out.ok = false;
    out.error = String(error);
  } finally {
    flush();
    document.body.append(pre);
  }
}

/** Leaves the new-grid dialog open so a screenshot can show it. */
export async function runGridSizeShot(cm: Record<string, unknown>): Promise<void> {
  // A style persisted by an earlier check would tint the grid behind the dialog.
  (cm as unknown as { resetStyleForTests?: () => void }).resetStyleForTests?.();
  const pre = document.createElement('pre');
  pre.id = 'gridsizeshot';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;opacity:0.01;margin:0';
  const report: Record<string, unknown> = {};
  try {
    (document.getElementById('newGrid') as HTMLButtonElement).click();
    report.open = (document.getElementById('gridSizeDialog') as HTMLDialogElement).open;
    report.summary = document.getElementById('gridSizeSummary')?.textContent ?? '';
  } catch (error) {
    report.error = String(error);
  } finally {
    pre.textContent = `GRIDSIZESHOT ${JSON.stringify(report)}`;
    document.body.append(pre);
  }
}

/**
 * Checks the new-grid dialog against `showGridSizeDialog`: sliders that run 1..32 and open on the
 * current shape, the live "rows × cols grid · n cells" summary, Cancel discarding and Create
 * resetting the grid.
 */
export async function runGridSizeTest(cm: Record<string, unknown>): Promise<void> {
  const out: Record<string, unknown> = {};
  const pre = document.createElement('pre');
  pre.id = 'gridsizetest';
  pre.style.cssText = 'position:fixed;left:0;bottom:0;font-size:8px;color:#0f0;opacity:0.01;margin:0';
  const flush = (): void => {
    pre.textContent = `GRIDSIZETEST ${JSON.stringify(out)}`;
  };

  const probe = cm as unknown as {
    editor: { state: { partition: { rows: number; cols: number } } };
    resetStyleForTests?: () => void;
  };
  probe.resetStyleForTests?.();
  const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
  const dialog = $('gridSizeDialog') as HTMLDialogElement;
  const rows = $<HTMLInputElement>('rowsSlider');
  const cols = $<HTMLInputElement>('colsSlider');
  const setSlider = (slider: HTMLInputElement, value: number): void => {
    slider.value = String(value);
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const dims = (): string =>
    `${probe.editor.state.partition.rows}x${probe.editor.state.partition.cols}`;

  try {
    out.sliderMax = rows.max;
    $<HTMLButtonElement>('newGrid').click();
    out.opensAsDialog = dialog.open;
    out.title = $('gridSizeTitle').textContent;
    // The sliders open on the grid in front of the user.
    out.initialRows = rows.value;
    out.initialCols = cols.value;
    out.initialSummary = $('gridSizeSummary').textContent;
    out.gridBefore = dims();
    flush();

    // Sliders are stored as dimension - 1, so progress 4 is 5 rows.
    setSlider(rows, 4);
    out.labelAtProgress4 = $('rowsValue').textContent;
    out.summaryAtProgress4 = $('gridSizeSummary').textContent;
    setSlider(cols, 3);
    out.summaryAt5x4 = $('gridSizeSummary').textContent;
    setSlider(rows, 31);
    out.summaryAtMaximum = $('gridSizeSummary').textContent;
    setSlider(rows, 4);
    flush();

    // Cancel changes nothing.
    $<HTMLButtonElement>('gridSizeCancel').click();
    out.closedOnCancel = !dialog.open;
    out.gridAfterCancel = dims();

    // Create resets the grid, and the header follows.
    $<HTMLButtonElement>('newGrid').click();
    out.reopenedRows = rows.value;
    setSlider(rows, 4);
    setSlider(cols, 3);
    $<HTMLButtonElement>('gridSizeCreate').click();
    out.closedOnCreate = !dialog.open;
    out.gridAfterCreate = dims();
    out.headerAfterCreate = $('gridSize').textContent;

    out.ok =
      out.sliderMax === '31' &&
      out.opensAsDialog === true &&
      out.title === 'New grid' &&
      out.initialRows === '1' &&
      out.initialCols === '1' &&
      out.initialSummary === '2 × 2 grid · 4 cells' &&
      out.gridBefore === '2x2' &&
      out.labelAtProgress4 === '5' &&
      out.summaryAtProgress4 === '5 × 2 grid · 10 cells' &&
      out.summaryAt5x4 === '5 × 4 grid · 20 cells' &&
      out.summaryAtMaximum === '32 × 4 grid · 128 cells' &&
      out.closedOnCancel === true &&
      out.gridAfterCancel === '2x2' &&
      out.reopenedRows === '1' &&
      out.closedOnCreate === true &&
      out.gridAfterCreate === '5x4' &&
      out.headerAfterCreate === '5 × 4 grid';
  } catch (error) {
    out.ok = false;
    out.error = String(error);
  } finally {
    flush();
    document.body.append(pre);
  }
}
