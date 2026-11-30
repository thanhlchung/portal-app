/**
 * Port of `com.collagemaker.app.grid.GridEditor` (Android app: collage-maker).
 *
 * Holds the current [CollageState] plus the undo history.
 *
 * One history covers everything the user can do — merging, placing, moving and reframing photos —
 * so Undo always reverses the last visible change regardless of what it was. The editor is free of
 * Android types, so all of this behaviour is covered by plain JVM tests.
 *
 * Fidelity notes (CONVENTIONS.md):
 *
 * - **Stateful by design (decision (e)).** The Kotlin class keeps mutable private state — the
 *   `history` ArrayDeque, `pickedOrder`, and `var state` with a private setter. The port keeps the
 *   same shape: a class with `private` fields (`history: CollageState[]`, `pickedOrder: string[]`,
 *   `currentState`) and the same public surface, exposed through getters so call sites read
 *   identically (`editor.state`, `editor.canUndo`, `editor.undoDepth`). It is deliberately *not*
 *   modelled as a reducer returning `[state, effects]`: the JVM suite drives the class
 *   imperatively and any other shape would change the tests it is meant to preserve.
 *
 * - **Two constructors.** Kotlin has `GridEditor(rows, cols, historyLimit = DEFAULT_HISTORY_LIMIT)`
 *   and `GridEditor(initial: CollageState)`. TS has no overloaded runtime constructors, so the port
 *   declares both signatures and discriminates on `typeof first === 'number'` (a `CollageState` is
 *   never a number). Note the second form always uses the default history limit, as in Kotlin.
 *
 * - **`ArrayDeque` -> `Array`.** `addLast`/`removeLastOrNull`/`removeFirst`/`clear` become
 *   `push`/`pop`/`shift`/`length = 0`, i.e. the same FIFO/LIFO discipline and the same
 *   history-limit trimming (`while (history.length > limit) history.shift()`).
 *
 * - **Photo map keys.** Keyed by `cellKey(cell)` (`"row,col"`); the two places that need a key's
 *   origin cell back (`merge`'s survivor scan and `photoUrisInPickOrder`'s reading-order fallback)
 *   iterate `CollageState.photoEntries()` / `partition.regions`, so no key is ever parsed here.
 *   `merge`'s survivor selection keeps Kotlin's `row * PHOTO_ORDER_STRIDE + col` ordering.
 *
 * - Kotlin `data class` `==` on `PlacedPhoto` / `TextBox` becomes [samePhoto] / [sameTextBox]
 *   (CONVENTIONS rule 3 note: these compare the already-frounded 32-bit values field by field, so
 *   no tolerance is needed or wanted for *equality* — tolerance is only for derived arithmetic).
 */

import { type Cell, type Region, GridPartition } from './gridPartition.ts';
import { CollageState, samePhoto, sameTextBox } from './collageState.ts';
import { type PlacedPhoto } from './placedPhoto.ts';
import { type TextBox } from './textBox.ts';
import { cellKey } from './canvasGesture.ts';

/** Stride used to order cells in reading order without allocating a comparator. */
const PHOTO_ORDER_STRIDE = 10_000;

export class GridEditor {
  /** Kotlin `GridEditor.DEFAULT_HISTORY_LIMIT`. */
  static readonly DEFAULT_HISTORY_LIMIT: number = 200;

  private readonly historyLimit: number;

  /** States older than the current one, oldest first. Kotlin's `ArrayDeque<CollageState>`. */
  private readonly history: CollageState[] = [];

  /**
   * Photo URIs in the order they were picked.
   *
   * Kept beside the state rather than inside it: it purely answers "which photo did the user add
   * first", which is what an export's location should come from. Merging tiles or moving photos
   * cannot disturb it, and it is rebuilt from reading order after a restore.
   */
  private readonly pickedOrder: string[] = [];

  private currentState: CollageState;

  /** Kotlin `GridEditor(rows, cols, historyLimit = DEFAULT_HISTORY_LIMIT)`. */
  constructor(rows: number, cols: number, historyLimit?: number);
  /** Kotlin `GridEditor(initial: CollageState)`: resumes from an existing collage. */
  constructor(initial: CollageState);
  constructor(
    initialOrRows: CollageState | number,
    cols = 0,
    historyLimit: number = GridEditor.DEFAULT_HISTORY_LIMIT,
  ) {
    if (typeof initialOrRows === 'number') {
      // Kotlin: `this(CollageState(GridPartition.identity(rows, cols)), historyLimit)`.
      this.currentState = new CollageState(GridPartition.identity(initialOrRows, cols));
      this.historyLimit = historyLimit;
    } else {
      this.currentState = initialOrRows;
      this.historyLimit = GridEditor.DEFAULT_HISTORY_LIMIT;
    }
  }

  /** The current collage. Kotlin `var state: CollageState` with a private setter. */
  get state(): CollageState {
    return this.currentState;
  }

  get canUndo(): boolean {
    return this.history.length > 0;
  }

  /** Number of undos currently available. */
  get undoDepth(): number {
    return this.history.length;
  }

  // region Tiling

  /**
   * Merges the tiles selected by [anchor] and [target] into one tile.
   *
   * A merged tile keeps the anchor tile's photo. If the anchor tile is empty the top-left-most
   * photo among the absorbed tiles is kept instead, so a merge never silently drops the only photo
   * in the selection.
   *
   * @return the newly formed region, or null when the selection changes nothing.
   */
  merge(anchor: Cell, target: Cell): Region | null {
    const partition = this.currentState.partition;
    // Kotlin reads the anchor's region before merging, which is what makes an out-of-grid anchor
    // throw rather than silently produce a null; the order is kept.
    const anchorRegion = partition.regionAt(anchor.row, anchor.col);
    const mergedPartition = partition.merge(anchor, target);
    if (mergedPartition === null) return null;
    const mergedRegion = mergedPartition.regionAt(anchor.row, anchor.col);

    const anchorPhoto = this.currentState.photos.get(cellKey(anchorRegion.origin)) ?? null;
    let survivor: PlacedPhoto | null = anchorPhoto;
    if (survivor === null) {
      // Kotlin `state.photos.entries.filter { mergedRegion.containsCell(it.key...) }
      //   .minByOrNull { it.key.row * STRIDE + it.key.col }?.value`.
      let bestOrder = Number.POSITIVE_INFINITY;
      for (const entry of this.currentState.photoEntries()) {
        if (!mergedRegion.containsCell(entry.origin.row, entry.origin.col)) continue;
        const order = entry.origin.row * PHOTO_ORDER_STRIDE + entry.origin.col;
        if (order < bestOrder) {
          bestOrder = order;
          survivor = entry.photo;
        }
      }
    }
    const photos = new Map<string, PlacedPhoto>();
    for (const entry of this.currentState.photoEntries()) {
      if (!mergedRegion.containsCell(entry.origin.row, entry.origin.col)) {
        photos.set(cellKey(entry.origin), entry.photo);
      }
    }
    if (survivor !== null) photos.set(cellKey(mergedRegion.origin), survivor);

    this.pushHistory();
    this.currentState = new CollageState(mergedPartition, photos, this.currentState.texts);
    return mergedRegion;
  }

  /** Starts a fresh, unmerged, empty grid and clears the undo history. */
  reset(rows: number, cols: number): void {
    this.history.length = 0;
    this.pickedOrder.length = 0;
    this.currentState = new CollageState(GridPartition.identity(rows, cols));
  }

  /**
   * Photo URIs in the order they were picked, falling back to reading order after a restore (where
   * the pick order is not known).
   */
  photoUrisInPickOrder(): string[] {
    if (this.pickedOrder.length > 0) return [...this.pickedOrder];
    return this.currentState.partition.regions
      .toSorted((a, b) => (a.row !== b.row ? a.row - b.row : a.col - b.col))
      .map((region) => this.currentState.photos.get(cellKey(region.origin))?.uri)
      .filter((uri): uri is string => uri !== undefined);
  }

  private rememberPicked(uri: string): void {
    if (!this.pickedOrder.includes(uri)) this.pickedOrder.push(uri);
  }

  // endregion

  // region Photos

  /**
   * Places [photo] in the tile containing [cell], replacing any photo already there.
   *
   * @return true when something changed.
   */
  placePhoto(cell: Cell, photo: PlacedPhoto): boolean {
    const origin = this.currentState.tileOriginOf(cell);
    const current = this.currentState.photos.get(cellKey(origin)) ?? null;
    if (current !== null && samePhoto(current, photo)) return false;
    this.pushHistory();
    this.currentState = this.currentState.withPhoto(origin, photo);
    this.rememberPicked(photo.uri);
    return true;
  }

  /**
   * Removes the photo from the tile containing [cell], leaving the tile empty.
   *
   * @return false when the tile had no photo.
   */
  removePhoto(cell: Cell): boolean {
    const origin = this.currentState.tileOriginOf(cell);
    const key = cellKey(origin);
    if (!this.currentState.photos.has(key)) return false;
    this.pushHistory();
    const photos = new Map(this.currentState.photos);
    photos.delete(key);
    this.currentState = this.currentState.withPhotos(photos);
    return true;
  }

  /**
   * Drag-and-drop: moves the photo in [from] to [to], swapping with whatever is already there.
   *
   * @return false when [from] holds no photo or both cells already belong to the same tile.
   */
  moveOrSwapPhoto(from: Cell, to: Cell): boolean {
    const partition = this.currentState.partition;
    const fromRegion = partition.regionAt(from.row, from.col);
    const toRegion = partition.regionAt(to.row, to.col);
    // Kotlin `fromRegion == toRegion`, i.e. Region data-class equality.
    if (fromRegion.equals(toRegion)) return false;
    const fromKey = cellKey(fromRegion.origin);
    const toKey = cellKey(toRegion.origin);
    const moving = this.currentState.photos.get(fromKey) ?? null;
    if (moving === null) return false;
    const displaced = this.currentState.photos.get(toKey) ?? null;

    const photos = new Map(this.currentState.photos);
    photos.delete(fromKey);
    photos.delete(toKey);
    photos.set(toKey, moving);
    if (displaced !== null) photos.set(fromKey, displaced);

    this.pushHistory();
    this.currentState = this.currentState.withPhotos(photos);
    return true;
  }

  /**
   * Places the photos just picked by the user.
   *
   * A single photo replaces whatever is in [startCell]'s tile (the "replace this photo" case).
   * Several photos fill *empty* tiles, in reading order, starting at [startCell] and wrapping
   * around, so a multi-selection drops into the free cells near where the user tapped. Photos that
   * do not fit in the remaining empty tiles are dropped rather than overwriting existing work.
   *
   * @return how many photos were placed.
   */
  placePhotos(startCell: Cell, photos: readonly PlacedPhoto[]): number {
    if (photos.length === 0) return 0;
    const first = photos[0];
    if (photos.length === 1) {
      return first !== undefined && this.placePhoto(startCell, first) ? 1 : 0;
    }

    // A big tile carries a photo better than a small one, so empty tiles are filled largest first;
    // equal areas fall back to reading order so the result is predictable.
    const targets = this.currentState.partition.regions
      .filter((region) => !this.currentState.photos.has(cellKey(region.origin)))
      .toSorted((a, b) => (b.area !== a.area ? b.area - a.area : a.row !== b.row ? a.row - b.row : a.col - b.col))
      .map((region) => region.origin)
      .slice(0, photos.length);
    if (targets.length === 0) return 0;

    this.pushHistory();
    const placed = new Map(this.currentState.photos);
    targets.forEach((origin, index) => {
      const photo = photos[index];
      if (photo !== undefined) placed.set(cellKey(origin), photo);
    });
    this.currentState = this.currentState.withPhotos(placed);
    // Kotlin remembers every picked URI here, including photos that did not fit.
    for (const photo of photos) this.rememberPicked(photo.uri);
    return targets.length;
  }

  // region Text boxes

  /** The id a new text box should use. */
  nextTextId(): number {
    // Kotlin `(state.texts.maxOfOrNull { it.id } ?: 0L) + 1`: the empty-list default is 0, and a
    // list of negative ids keeps its (negative) maximum rather than being floored at zero.
    let max: number | null = null;
    for (const box of this.currentState.texts) {
      max = max === null ? box.id : Math.max(max, box.id);
    }
    return (max ?? 0) + 1;
  }

  /** Adds [text] on top of the other boxes. */
  addText(text: TextBox): boolean {
    if (this.currentState.texts.some((box) => box.id === text.id)) return false;
    this.pushHistory();
    this.currentState = this.currentState.withTexts([...this.currentState.texts, text]);
    return true;
  }

  /** Replaces the box with the same id, for example after the text dialog was confirmed. */
  updateText(text: TextBox): boolean {
    const index = this.currentState.texts.findIndex((box) => box.id === text.id);
    if (index < 0) return false;
    const current = this.currentState.texts[index];
    if (current !== undefined && sameTextBox(current, text)) return false;
    this.pushHistory();
    const updated = [...this.currentState.texts];
    updated[index] = text;
    this.currentState = this.currentState.withTexts(updated);
    return true;
  }

  /** Removes the text box [id]. */
  removeText(id: number): boolean {
    if (!this.currentState.texts.some((box) => box.id === id)) return false;
    this.pushHistory();
    this.currentState = this.currentState.withTexts(
      this.currentState.texts.filter((box) => box.id !== id),
    );
    return true;
  }

  /** Applies a completed move, resize or rotation to a text box. */
  setTextFraming(
    id: number,
    centerX: number,
    centerY: number,
    width: number,
    height: number,
    rotationDeg: number,
  ): boolean {
    const current = this.currentState.textById(id);
    if (current === null) return false;
    return this.updateText(
      current.withFraming({ centerX, centerY, width, height, rotationDeg }),
    );
  }

  // endregion

  /** Applies a completed pinch, twist or pan to the tile containing [tile]. */
  setPhotoFraming(
    tile: Cell,
    scale: number,
    rotationDeg: number,
    offsetX: number,
    offsetY: number,
  ): boolean {
    const origin = this.currentState.tileOriginOf(tile);
    const current = this.currentState.photos.get(cellKey(origin)) ?? null;
    if (current === null) return false;
    const updated = current.withFraming(scale, rotationDeg, offsetX, offsetY);
    if (samePhoto(updated, current)) return false;
    this.pushHistory();
    this.currentState = this.currentState.withPhoto(origin, updated);
    return true;
  }

  // endregion

  /** Reverts the last change. Returns false when there is nothing to undo. */
  undo(): boolean {
    const previous = this.history.pop();
    if (previous === undefined) return false;
    this.currentState = previous;
    return true;
  }

  /** Restores a previously saved collage, discarding history. */
  restore(collage: CollageState): void {
    this.history.length = 0;
    this.currentState = collage;
  }

  private pushHistory(): void {
    this.history.push(this.currentState);
    // Kotlin `historyLimit.coerceAtLeast(1)`; a JS caller could pass a fraction or NaN, which
    // Kotlin's Int cannot express, so the limit is floored and defaulted instead of trusted.
    const limit = Number.isFinite(this.historyLimit) ? Math.max(Math.trunc(this.historyLimit), 1) : 1;
    while (this.history.length > limit) this.history.shift();
  }
}
