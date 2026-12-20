import type { Color } from "@chess/core";

/**
 * Strength presets for the "Play Stockfish" mode.
 *
 * Skill Level is Stockfish's 0–20 UCI option and depth is the fixed `go depth`
 * target. The ratings are deliberately approximate: they describe the intended
 * level, not a measured Elo for every position.
 */
export type PlayDifficultyId = "beginner" | "casual" | "club" | "strong" | "expert";

export interface PlayDifficulty {
  id: PlayDifficultyId;
  label: string;
  rating: string;
  skill: number;
  depth: number;
}

export const DEFAULT_PLAY_DIFFICULTY: PlayDifficultyId = "club";

export const PLAY_DIFFICULTIES: readonly PlayDifficulty[] = [
  { id: "beginner", label: "Beginner", rating: "around 800", skill: 0, depth: 1 },
  { id: "casual", label: "Casual", rating: "around 1100", skill: 4, depth: 2 },
  { id: "club", label: "Club", rating: "around 1400", skill: 8, depth: 4 },
  { id: "strong", label: "Strong", rating: "around 1700", skill: 14, depth: 8 },
  { id: "expert", label: "Expert", rating: "2000+", skill: 20, depth: 12 },
];

export function isPlayDifficulty(value: unknown): value is PlayDifficultyId {
  return (
    typeof value === "string" &&
    PLAY_DIFFICULTIES.some((difficulty) => difficulty.id === value)
  );
}

export function getPlayDifficulty(id: PlayDifficultyId): PlayDifficulty {
  return (
    PLAY_DIFFICULTIES.find((difficulty) => difficulty.id === id) ??
    PLAY_DIFFICULTIES.find((difficulty) => difficulty.id === DEFAULT_PLAY_DIFFICULTY) ??
    PLAY_DIFFICULTIES[0]!
  );
}

export interface UciMove {
  from: string;
  to: string;
  promotion?: "q" | "r" | "b" | "n";
}

/** Parse a Stockfish `bestmove` such as e2e4 or e7e8q; `(none)` is not a move. */
export function parseUciMove(uci: string): UciMove | null {
  const match = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(uci.trim().toLowerCase());
  if (!match) return null;
  const [, from, to, promotion] = match;
  if (!from || !to) return null;
  return {
    from,
    to,
    ...(promotion ? { promotion: promotion as NonNullable<UciMove["promotion"]> } : {}),
  };
}

/** A pawn reaching the last rank needs the promotion picker before the move. */
export function isPromotionMove(piece: { type: string; color: Color }, to: string): boolean {
  if (piece.type !== "p") return false;
  return (piece.color === "w" && to[1] === "8") || (piece.color === "b" && to[1] === "1");
}

/**
 * A takeback is meaningful only after a complete player → computer pair, so
 * the computer's reply and the player's own move can be removed together. If
 * the last move is the player's, the pending-confirm Undo handles it instead.
 */
export function canTakeBack(
  history: readonly { color: Color }[],
  playerColor: Color,
): boolean {
  const last = history.at(-1);
  const previous = history.at(-2);
  return (
    last !== undefined &&
    previous !== undefined &&
    last.color !== playerColor &&
    previous.color === playerColor
  );
}
