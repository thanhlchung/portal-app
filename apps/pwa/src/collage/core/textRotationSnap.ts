// Port of com.collagemaker.app.grid.TextRotationSnap (Android app: collage-maker) — both the
// `TextRotationSnap` singleton and `TextRotationSnapTracker`.
//
// Snapping a text box's rotation to the cardinals while it is twisted with two fingers: a rotation
// that comes within TOLERANCE_DEG of a cardinal is magnetised to it, but only after the user has
// held that angle for HOLD_MS, so a box being twisted *through* vertical does not stick as it
// passes. Angles are compared after PlacedPhoto.normalizeRotation, which folds into (-180, 180].
//
// Fidelity notes (see CONVENTIONS.md):
// - `object TextRotationSnap { ... }` -> `export const TextRotationSnap = Object.freeze({...})`
//   with the same function name and the same constants.
// - Kotlin `Float` arithmetic (the normalize / quarter-turn division / difference) goes through
//   Math.fround.
// - Kotlin `roundToInt()` is **not** `Math.round` on paper but is in practice: it belongs to
//   java.lang.Math.round, i.e. `floor(x + 0.5)`, so ties go towards +Infinity — the same rule as
//   JS `Math.round`, *not* "half away from zero" (Math.round(-0.5) is -0 in JS and 0 in Kotlin).
//   `roundToInt` below keeps Kotlin's NaN throw and Int saturation, and turns the -0 that JS can
//   return back into 0, because Kotlin's Int has no negative zero and the tests compare with
//   exact equality.
// - Kotlin `Long` timestamps stay JS `number`s: millisecond clocks are far inside 2^53.
// - `private var` fields of the tracker become TS `private` fields; behaviour is identical.

import { normalizeRotation } from './placedPhoto.ts';

/** Float round-trip helper: `Math.fround` is the port's stand-in for Kotlin `Float`. */
const f = Math.fround;

const INT_MAX = 2147483647;
const INT_MIN = -2147483648;

/** How close to a cardinal a rotation has to be. */
const TOLERANCE_DEG = 5;

/** How long the angle has to be held before it clicks into place. */
const HOLD_MS = 1000;

const QUARTER_TURN_DEG = 90;

/**
 * Kotlin `Float.roundToInt()`: nearest integer, ties towards +Infinity, NaN throws, out-of-range
 * saturates at the Int bounds, and there is no negative zero.
 */
function roundToInt(value: number): number {
  if (Number.isNaN(value)) throw new RangeError('Cannot round NaN value.');
  if (value > INT_MAX) return INT_MAX;
  if (value < INT_MIN) return INT_MIN;
  const rounded = Math.round(value);
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * The exact rotation `degrees` snaps to, or null when it is not near a cardinal.
 *
 * -180 and 180 are the same angle, so both report 180.
 */
function candidate(degrees: number, toleranceDeg: number = TOLERANCE_DEG): number | null {
  const deg = f(degrees);
  if (!Number.isFinite(deg)) return null;
  const normalized = normalizeRotation(deg);
  // roundToInt gives an Int and QUARTER_TURN_DEG is an Int, so `nearest` is an exact integer, as
  // it is in Kotlin (`Int * Int`).
  const nearest = roundToInt(f(normalized / QUARTER_TURN_DEG)) * QUARTER_TURN_DEG;
  if (f(Math.abs(f(normalized - nearest))) > f(toleranceDeg)) return null;
  if (nearest === 0) return 0;
  if (nearest === QUARTER_TURN_DEG) return 90;
  if (nearest === -QUARTER_TURN_DEG) return -90;
  return 180;
}

export const TextRotationSnap = Object.freeze({
  TOLERANCE_DEG,
  HOLD_MS,
  candidate,
});

/**
 * Tracks whether the current rotation has been held long enough to snap.
 *
 * Kept apart from the view so the timing can be tested with a fake clock instead of a real one:
 * `update` is fed every frame of the gesture, and `pendingSnapAt` tells the view when to wake up
 * and call `update` again — a finger held perfectly still sends no motion events, and that is
 * precisely the case this feature exists for.
 *
 * The clock is whatever the caller passes in (`nowMs`): no Date.now(), no timers.
 */
export class TextRotationSnapTracker {
  private readonly holdMs: number;
  private readonly toleranceDeg: number;

  /** Cardinal the fingers are currently inside the tolerance window of, if any. */
  private zone: number | null = null;

  /** When the fingers entered `zone`. */
  private zoneSinceMs = 0;

  /** True once the hold completed and the rotation is being reported snapped. */
  private snapped = false;

  constructor(holdMs: number = HOLD_MS, toleranceDeg: number = TOLERANCE_DEG) {
    this.holdMs = holdMs;
    this.toleranceDeg = toleranceDeg;
  }

  /**
   * Feeds the live rotation at `nowMs` and returns the rotation to draw.
   *
   * The raw angle comes back until the hold completes, the cardinal while it is held, and the raw
   * angle again as soon as the fingers leave the window.
   */
  update(degrees: number, nowMs: number): number {
    const deg = f(degrees);
    const snap = candidate(deg, this.toleranceDeg);
    if (snap === null) {
      this.reset();
      return deg;
    }
    if (snap !== this.zone) {
      // A different cardinal (or the first one) restarts the clock.
      this.zone = snap;
      this.zoneSinceMs = nowMs;
      this.snapped = false;
      return deg;
    }
    if (!this.snapped && nowMs - this.zoneSinceMs >= this.holdMs) this.snapped = true;
    return this.snapped ? snap : deg;
  }

  /** When `update` next needs to be called for the hold to complete, or null when it is done. */
  pendingSnapAt(nowMs: number): number | null {
    if (this.zone === null || this.snapped) return null;
    const due = this.zoneSinceMs + this.holdMs;
    return due > nowMs ? due : nowMs;
  }

  /** True while the rotation shown is a snapped cardinal. */
  get isSnapped(): boolean {
    return this.snapped;
  }

  reset(): void {
    this.zone = null;
    this.zoneSinceMs = 0;
    this.snapped = false;
  }
}
