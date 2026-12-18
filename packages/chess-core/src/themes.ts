import type { Theme, ThemeId } from "./types.ts";

/**
 * The v1 curriculum, ordered for 1000–1800 players.
 *
 * The tag mapping is deliberately data, not code scattered through the UI:
 * import, filtering, selection, ratings and lessons all read this one list.
 */
export const THEMES: readonly Theme[] = [
  {
    id: "hanging-piece",
    name: "Hanging pieces",
    summary: "A piece is left defending nothing and can be taken for free.",
    tags: ["hangingPiece"],
  },
  {
    id: "fork",
    name: "Forks",
    summary: "One piece attacks two or more valuable targets at the same time.",
    tags: ["fork"],
  },
  {
    id: "pin",
    name: "Pins",
    summary: "A piece cannot move because something more valuable is behind it.",
    tags: ["pin"],
  },
  {
    id: "skewer",
    name: "Skewers",
    summary: "A valuable piece is attacked and must move, exposing a piece behind it.",
    tags: ["skewer"],
  },
  {
    id: "discovered-attack",
    name: "Discovered attacks",
    summary: "Moving one piece uncovers an attack from another.",
    tags: ["discoveredAttack", "discoveredCheck"],
  },
  {
    id: "double-check",
    name: "Double check",
    summary: "Two pieces give check at once, so the king must move.",
    tags: ["doubleCheck"],
  },
  {
    id: "removing-defender",
    name: "Removing the defender",
    summary: "Capture or chase away the piece guarding a target.",
    tags: ["capturingDefender"],
  },
  {
    id: "deflection",
    name: "Deflection",
    summary: "Force a defender away from the job it is doing.",
    tags: ["deflection"],
  },
  {
    id: "decoy",
    name: "Decoy",
    summary: "Lure a piece onto a square where it becomes vulnerable.",
    tags: ["attraction"],
  },
  {
    id: "overloading",
    name: "Overloading",
    summary: "A defender has too many jobs; attack one and the other falls.",
    // Lichess has no separate "overloading" tag. Its own description of
    // deflection says it is "sometimes also called overloading", so this
    // theme reuses it. The lesson in Stage 2 will make that caveat explicit.
    tags: ["deflection"],
  },
  {
    id: "back-rank-mate",
    name: "Back-rank mate",
    summary: "The king is trapped behind its own pawns on the back rank.",
    tags: ["backRankMate"],
  },
  {
    id: "mating-pattern",
    name: "Mating patterns",
    summary: "Recognise recurring mating shapes and finish with checkmate.",
    tags: ["mate"],
  },
  {
    id: "zwischenzug",
    name: "Zwischenzug",
    summary: "Insert a forcing in-between move before completing the obvious threat.",
    tags: ["intermezzo"],
  },
  {
    id: "trapped-piece",
    name: "Trapped pieces",
    summary: "A piece has too few squares and can be caught.",
    tags: ["trappedPiece"],
  },
  {
    id: "quiet-move",
    name: "Quiet moves",
    summary: "A non-checking, non-capturing move that creates an unavoidable threat.",
    tags: ["quietMove"],
  },
];

export const THEME_BY_ID: Record<ThemeId, Theme> = Object.fromEntries(
  THEMES.map((theme) => [theme.id, theme]),
) as Record<ThemeId, Theme>;

export const THEME_IDS: readonly ThemeId[] = THEMES.map((theme) => theme.id);

export function isThemeId(value: string): value is ThemeId {
  return Object.prototype.hasOwnProperty.call(THEME_BY_ID, value);
}

export function getTheme(id: ThemeId): Theme {
  return THEME_BY_ID[id];
}

const THEME_IDS_CACHE = new WeakMap<PuzzleLike, ThemeId[]>();

interface PuzzleLike {
  themes: readonly string[];
}

/**
 * Curriculum themes present in a puzzle's Lichess tags, in curriculum order.
 * Cached per puzzle object because every selection query touches the catalog.
 */
export function themesForPuzzle(themes: readonly string[], cacheKey?: PuzzleLike): ThemeId[] {
  if (cacheKey) {
    const hit = THEME_IDS_CACHE.get(cacheKey);
    if (hit) return hit;
  }
  const tags = new Set(themes);
  const ids = THEMES.filter((theme) => theme.tags.some((tag) => tags.has(tag))).map(
    (theme) => theme.id,
  );
  if (cacheKey) THEME_IDS_CACHE.set(cacheKey, ids);
  return ids;
}

export function matchesTheme(puzzle: PuzzleLike, theme: ThemeId): boolean {
  return themesForPuzzle(puzzle.themes, puzzle).includes(theme);
}

export function primaryThemeForPuzzle(themes: readonly string[]): ThemeId | undefined {
  return themesForPuzzle(themes)[0];
}

export function themeName(theme: ThemeId | undefined): string {
  return theme ? getTheme(theme).name : "Tactics";
}

/** Turn a Lichess tag such as "capturingDefender" into "Capturing defender". */
export function humanizeLichessTag(tag: string): string {
  const spaced = tag
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/_/g, " ")
    .trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}
