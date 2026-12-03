/**
 * The field, the tuning, and the palette.
 *
 * Snake needs no sprites: a 20×20 grid of square cells, one apple, and a snake
 * that is just a list of cells. The field is fixed in logical pixels and
 * letterboxed into the canvas like Tetris and Space Invaders, so every player
 * sees an identical board whatever the screen size — and the strip along the top
 * stays empty because that is where the shell's DOM HUD sits.
 */

export const COLS = 20;
export const ROWS = 20;
/** Cell size in playfield pixels; the field is square at every screen size. */
export const CELL = 22;

/** Board origin inside the logical field, below the HUD strip. */
export const BOARD_X = 8;
export const BOARD_Y = 64;
export const BOARD_W = COLS * CELL;
export const BOARD_H = ROWS * CELL;

export const GAME_W = BOARD_X * 2 + BOARD_W;
export const GAME_H = BOARD_Y + BOARD_H + 8;

/**
 * How much of the bottom of the playfield the shell's d-pad covers.
 *
 * `.play-controls` in `styles.css` is an absolutely positioned overlay 130px
 * tall, so a field letterboxed into the *whole* canvas would hide its bottom
 * rows behind the buttons — which for Snake is where the next apple could be.
 * The engine therefore fits the field into the area above it. Kept as a named
 * constant so the number has one explanation instead of living inside `resize`.
 */
export const CONTROLS_RESERVE = 130;

/** The snake starts four cells long, heading right along the centre row. */
export const START_LENGTH = 4;

/** One apple grows the snake a cell; each four apples raise the level. */
export const FOOD_PER_LEVEL = 4;
export const MAX_LEVEL = 12;

/**
 * Seconds per step: the whole snake moves one cell per step.
 *
 * Level 1 is 0.16 s a cell (6 a second), level 12 is 0.055 s (18 a second) —
 * the classic ramp, and the reason a long snake is a problem to steer.
 */
export const BASE_INTERVAL = 0.16;
export const INTERVAL_STEP = 0.012;
export const MIN_INTERVAL = 0.055;

export function stepInterval(level: number): number {
  return Math.max(MIN_INTERVAL, BASE_INTERVAL - (Math.max(1, level) - 1) * INTERVAL_STEP);
}

/** Points for one apple, times the level it was eaten at. */
export const FOOD_POINTS = 10;

/**
 * Colours, chosen against the arcade shell's own palette: the snake is the
 * portal's mint accent, the apple is the one warm thing on the board.
 */
export const COLORS = {
  background: "#05070c",
  board: "#08111a",
  grid: "rgba(124,245,193,.055)",
  border: "rgba(124,245,193,.32)",
  borderGlow: "rgba(124,245,193,.35)",
  head: "#b6ffd9",
  bodyStart: "#7cf5c1",
  bodyEnd: "#1f6b52",
  food: "#ff4d5e",
  foodGlow: "rgba(255,77,94,.5)",
  stem: "#8a5a3b",
  leaf: "#5ce087",
  eye: "#04120c",
} as const;
