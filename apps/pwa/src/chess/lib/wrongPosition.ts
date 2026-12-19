import { Chess } from "chess.js";

/**
 * Recover the FEN immediately before an already-recorded wrong move.
 *
 * New attempts store wrongFen directly. Older attempts only have movesPlayed
 * (which normally ends with the rejected move) and the wrong SAN. Try both
 * prefixes, accepting the one where the wrong move is legal. This keeps coach
 * explanations working for attempts recorded before wrongFen existed.
 */
export function deriveWrongFen(
  puzzleFen: string,
  movesPlayed: readonly string[],
  wrongMove: string,
): string | null {
  const candidates = [movesPlayed.slice(0, -1), movesPlayed];
  for (const prefix of candidates) {
    let chess: Chess;
    try {
      chess = new Chess(puzzleFen);
      for (const uci of prefix) {
        if (!chess.move(uci)) throw new Error("illegal prefix");
      }
    } catch {
      continue;
    }
    const before = chess.fen();
    const check = new Chess(before);
    try {
      check.move(wrongMove);
      return before;
    } catch {
      // try the other candidate
    }
  }
  return null;
}
