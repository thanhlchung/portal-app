import type { Color } from "@chess/core";

/**
 * Explore claims "move either side". chess.js only generates/carries moves for
 * the side to move, so when the player selects the other colour, flip the FEN's
 * active colour for that move. En passant is cleared because the switching
 * invalidates the previous double-push history.
 */
export function exploreFenForSide(fen: string, color: Color): string {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4) return fen;
  if (parts[1] === color) return fen;
  parts[1] = color;
  parts[3] = "-";
  return parts.join(" ");
}
