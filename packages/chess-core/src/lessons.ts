import { Chess } from "chess.js";
import type { Color, ThemeId } from "./types.ts";

/**
 * A single annotated teaching position.
 *
 * The board shows the position *before* the move. `move` is the key move in
 * SAN, so the lesson UI can highlight its source and destination without
 * storing duplicate from/to squares. The move is validated by the content
 * tests and resolved with `resolveLessonExample`.
 */
export interface LessonExample {
  title: string;
  fen: string;
  /** The key move from `fen`, in standard algebraic notation. */
  move: string;
  /** A plain-language explanation of the pattern in this position. */
  annotation: string;
}

/** Static lesson content for one curriculum theme. */
export interface ThemeLesson {
  /** Plain-language definition of the pattern. */
  definition: string;
  /** How to spot the pattern in a real game. */
  signs: readonly string[];
  /** Two to four annotated example positions. */
  examples: readonly LessonExample[];
  /** Optional caveat about the theme's puzzle tags or scope. */
  note?: string;
}

export interface ResolvedLessonExample {
  from: string;
  to: string;
  color: Color;
}

/**
 * Lessons are static content kept in the repository, not the database.
 *
 * Every curriculum theme must have an entry here; TypeScript enforces that
 * with the Record type.
 */
export const LESSONS: Record<ThemeId, ThemeLesson> = {
  "hanging-piece": {
    definition:
      "A hanging piece is attacked but not defended enough. The simplest case is a piece with no defender at all—just take it.",
    signs: [
      "A piece is attacked more times than it is defended.",
      "A capture wins material and the opponent has no recapture.",
      "After every move, scan the board for loose pieces.",
    ],
    examples: [
      {
        title: "Take the loose knight",
        fen: "7k/8/8/3n4/8/8/8/3Q2K1 w - - 0 1",
        move: "Qxd5",
        annotation:
          "Black's knight on d5 is not defended by any piece. White simply captures it with Qxd5 and keeps the extra piece.",
      },
      {
        title: "A bishop with no defender",
        fen: "7k/8/8/8/7b/6Q1/8/6K1 w - - 0 1",
        move: "Qxh4+",
        annotation:
          "The bishop on h4 is loose. White captures it with Qxh4; Black has no piece left to recapture.",
      },
    ],
  },
  fork: {
    definition:
      "A fork is one move that attacks two or more targets at once. The opponent can usually save only one, so you win material.",
    signs: [
      "One piece attacks two targets at the same time.",
      "The targets are worth more than the forking piece.",
      "Knights are especially good at forks because their attacks are hard to block.",
    ],
    examples: [
      {
        title: "Royal fork on d5",
        fen: "8/2q5/5k2/8/5N2/8/8/6K1 w - - 0 1",
        move: "Nd5+",
        annotation:
          "The knight jumps to d5 with check. It attacks the king on f6 and the queen on c7 at the same time; Black can move only one of them.",
      },
      {
        title: "Pawn fork",
        fen: "4k3/8/3n1n2/8/4P3/8/8/4K3 w - - 0 1",
        move: "e5",
        annotation:
          "The pawn advances to e5 and forks both knights on d6 and f6. Neither knight can capture the pawn, so one of them is lost.",
      },
    ],
  },
  pin: {
    definition:
      "A pin is an attack on a piece that cannot leave its square without exposing something more valuable behind it.",
    signs: [
      "A piece stands between an attacker and a more valuable piece.",
      "The pinned piece cannot move without exposing the piece behind it.",
      "Attack the pinned piece again to win it.",
    ],
    examples: [
      {
        title: "Win the pinned knight",
        fen: "4k3/4n3/8/5N2/8/8/8/4R1K1 w - - 0 1",
        move: "Nxe7",
        annotation:
          "The knight on e7 is pinned to the king by the rook. White attacks it again with Nxe7; the king cannot recapture because the rook guards the white knight.",
      },
      {
        title: "Pinned to the queen",
        fen: "4q1k1/4n3/3P4/8/8/8/8/4R1K1 w - - 0 1",
        move: "dxe7",
        annotation:
          "The knight on e7 is pinned to the queen, not the king. White takes it with dxe7; the queen cannot recapture because the rook would take her.",
      },
    ],
  },
  skewer: {
    definition:
      "A skewer is the reverse of a pin: a valuable piece is attacked in front and another valuable piece stands behind it. The front piece must move, leaving the back piece exposed.",
    signs: [
      "A valuable piece is attacked in front of another valuable piece.",
      "The attacked piece is forced to move, exposing the piece behind it.",
      "Rooks and bishops make natural skewering pieces.",
    ],
    examples: [
      {
        title: "Skewer on the e-file",
        fen: "4q3/4k3/8/8/8/8/8/3R2K1 w - - 0 1",
        move: "Re1+",
        annotation:
          "Re1+ hits the king first, then the queen. The king must leave the e-file, and the rook on e1 then attacks the queen on e8.",
      },
      {
        title: "Skewer on the h-file",
        fen: "R7/8/7k/7q/8/8/8/6K1 w - - 0 1",
        move: "Rh8+",
        annotation:
          "Rh8+ checks the king on h6, with the queen lined up behind it on h5. When the king moves, the rook takes the queen.",
      },
    ],
  },
  "discovered-attack": {
    definition:
      "A discovered attack happens when moving one piece opens a line for another piece. The moving piece can also make its own threat.",
    signs: [
      "A piece is blocking your bishop, rook or queen.",
      "Moving that piece would open an attack on something valuable.",
      "The moving piece may also attack or check on its own.",
    ],
    examples: [
      {
        title: "Discovering a check",
        fen: "8/6k1/8/8/3N4/8/1B6/6K1 w - - 0 1",
        move: "Nc2+",
        annotation:
          "The knight moves off d4 with Nc2+, uncovering the bishop's attack on the king on g7. The knight itself is not involved in the check.",
      },
      {
        title: "Discovering an attack on the queen",
        fen: "q5k1/8/8/8/N7/8/1B6/R5K1 w - - 0 1",
        move: "Nc3",
        annotation:
          "The knight clears the a-file with Nc3. The rook on a1 now attacks the queen on a8, and the bishop on b2 defends the rook so the queen cannot simply take it.",
      },
    ],
  },
  "double-check": {
    definition:
      "Double check means two pieces give check after a single move. The king is in check from both, so it must move.",
    signs: [
      "One move leaves the king attacked by two pieces at once.",
      "The moving piece gives check too, often while uncovering a bishop or rook.",
      "With two checks, the king usually has to run.",
    ],
    examples: [
      {
        title: "Knight and bishop",
        fen: "8/6k1/8/8/3N4/8/1B6/6K1 w - - 0 1",
        move: "Nf5+",
        annotation:
          "Knight and bishop check together after Nf5+. The bishop's line to g7 is open, and the knight on f5 also attacks g7. The king must move.",
      },
      {
        title: "Knight and rook",
        fen: "7k/8/8/8/7N/8/8/6KR w - - 0 1",
        move: "Ng6+",
        annotation:
          "Ng6+ delivers double check: the knight attacks h8, and the rook on h1 now has an open file to the king. No single capture or block can stop both.",
      },
    ],
  },
  "removing-defender": {
    definition:
      "Removing the defender means taking away the piece that guards your target, so the target becomes free.",
    signs: [
      "A valuable piece is defended by only one or two pieces.",
      "A defender can be captured, chased away or pinned.",
      "The defender may itself be undefended or overloaded.",
    ],
    examples: [
      {
        title: "Remove the knight guarding the rook",
        fen: "4r2k/8/3n1N2/2P5/8/8/8/6K1 w - - 0 1",
        move: "cxd6",
        annotation:
          "The knight on d6 is the only defender of the rook on e8. cxd6 removes it; the knight on f6 now attacks the undefended rook.",
      },
      {
        title: "Remove the knight guarding the bishop",
        fen: "6k1/3n4/4Pb2/8/6N1/8/8/6K1 w - - 0 1",
        move: "exd7",
        annotation:
          "The knight on d7 is the only defender of the bishop on f6. exd7 removes the defender and wins the knight; the bishop is left attacked by the knight on g4.",
      },
    ],
  },
  deflection: {
    definition:
      "Deflection is forcing a defender away from the piece or square it is guarding. The defender is distracted by a check or sacrifice and cannot stay on its post.",
    signs: [
      "A defender guards a key piece or square.",
      "A sacrifice or check can force it off that duty.",
      "The defender cannot stay on the line and stop the threat.",
    ],
    examples: [
      {
        title: "Drag the rook off the d-file",
        fen: "3r2k1/8/3q4/5N2/8/8/8/4R1K1 w - - 0 1",
        move: "Re8+",
        annotation:
          "The queen on d6 is defended only by the rook on d8. Re8+ hits the back rank; if Rxe8, the rook has been dragged off the d-file and Nxd6 wins the queen.",
      },
      {
        title: "Lure the knight away from the queen",
        fen: "7k/R7/5nP1/8/6q1/1B6/8/K5R1 w - - 0 1",
        move: "Rh7+",
        annotation:
          "The knight on f6 is the only defender of the queen on g4. Rh7+ forces Nxh7, pulling the knight away; Rxg4 wins the queen.",
      },
    ],
  },
  decoy: {
    definition:
      "A decoy lures a piece onto a square where it becomes vulnerable—usually to a fork, mate or capture. The bait is often a sacrifice or a check.",
    signs: [
      "A defender can be lured onto a square that is easy to attack.",
      "The lure is usually a sacrifice or a check.",
      "The goal is the destination square, not just removing the defender.",
    ],
    examples: [
      {
        title: "Lure the queen onto e8",
        fen: "3q2k1/8/8/7N/8/8/8/4R1K1 w - - 0 1",
        move: "Re8+",
        annotation:
          "Re8+ lures the queen to e8. After Qxe8, Nf6+ forks the king on g8 and the queen on e8, winning her.",
      },
      {
        title: "Lure the king to h7",
        fen: "6rk/5ppp/4q3/8/4N3/8/8/6KR w - - 0 1",
        move: "Rxh7+",
        annotation:
          "Rxh7+! Kxh7 lures the king to h7. Ng5+ then forks the king and the queen on e6; the knight takes the queen next.",
      },
    ],
  },
  overloading: {
    definition:
      "Overloading means a defender has more than one job. Attack one duty and the defender cannot cover the other.",
    signs: [
      "One piece defends two or more things.",
      "Attacking one duty leaves the other undefended.",
      "Look for a defender that must also stop a check, mate or rook lift.",
    ],
    note:
      "The puzzle database has no separate overloading tag, so Overloading drills use its shared deflection pool. The tactic in a given puzzle may fit either label.",
    examples: [
      {
        title: "A queen with two jobs",
        fen: "4q1k1/4nppp/8/5N2/8/8/8/4R1K1 w - - 0 1",
        move: "Nxe7+",
        annotation:
          "The queen on e8 must defend the knight on e7 and hold the e-file against the rook. Nxe7+ attacks both duties: Qxe7 loses the queen to Rxe7, while moving the king leaves the black knight on e7 lost.",
      },
      {
        title: "A rook with two jobs",
        fen: "4r1k1/4nppp/8/5N2/8/8/8/4R1K1 w - - 0 1",
        move: "Nxe7+",
        annotation:
          "The rook on e8 has the same two jobs. Nxe7+ overloads it: Rxe7 loses the rook to Rxe7, and after a king move the knight escapes while uncovering an attack on the rook.",
      },
    ],
  },
  "back-rank-mate": {
    definition:
      "Back-rank mate happens when the king is trapped on its home rank by its own pawns. A rook or queen reaches the back rank and gives mate.",
    signs: [
      "The king sits on its back rank behind unmoved pawns.",
      "The king has no escape square and no piece can block.",
      "A rook or queen reaches the back rank with check.",
    ],
    examples: [
      {
        title: "Rook to the back rank",
        fen: "6k1/5ppp/8/8/8/8/8/3R2K1 w - - 0 1",
        move: "Rd8#",
        annotation:
          "The rook reaches d8 with check. The pawns on f7, g7 and h7 block the king's escape, while the rook covers f8 and h8.",
      },
      {
        title: "Queen to the back rank",
        fen: "6k1/5ppp/8/8/8/8/8/4Q1K1 w - - 0 1",
        move: "Qe8#",
        annotation:
          "The queen lands on e8 with check. The king is boxed in by its own pawns, and the queen covers both f8 and h8.",
      },
    ],
  },
  "mating-pattern": {
    definition:
      "Mating patterns are recurring shapes of checkmate. Learn to recognise the final picture: the king's escape squares are covered and a protected piece gives check.",
    signs: [
      "The king's escape squares are covered by its own pieces or yours.",
      "The mating piece is protected by another piece.",
      "The final move is check and the king has no legal reply.",
    ],
    examples: [
      {
        title: "Smothered mate",
        fen: "6rk/6pp/8/4N3/8/8/8/6K1 w - - 0 1",
        move: "Nf7#",
        annotation:
          "Smothered mate: Nf7# checks the king on h8, while his own rook on g8 and pawns on g7 and h7 block every escape. The knight cannot be captured.",
      },
      {
        title: "Supported queen mate",
        fen: "6k1/5ppp/4N3/8/3Q4/8/8/6K1 w - - 0 1",
        move: "Qxg7#",
        annotation:
          "Qxg7# is mate. The queen is protected by the knight on e6; it covers f8 and h8, and the king's own pawns block f7 and h7.",
      },
    ],
  },
  zwischenzug: {
    definition:
      "Zwischenzug means an in-between move. Instead of answering an immediate threat or recapturing at once, you insert a forcing move—usually a check—and gain a tempo.",
    signs: [
      "The opponent has just attacked something you value.",
      "You have a forcing check available before you answer.",
      "Use the check to gain a tempo, then take the reward.",
    ],
    examples: [
      {
        title: "Check before taking the queen",
        fen: "r1bqk2r/1p3ppp/p4b2/3Q4/8/2N1P3/PP3PPP/R3KB1R b KQkq - 0 12",
        move: "Bxc3+",
        annotation:
          "Black's queen on d8 is attacked by the white queen, but Black checks first with Bxc3+. After bxc3, Qxd5 wins the white queen.",
      },
      {
        title: "Check before saving the queen",
        fen: "3q3k/8/8/3Q4/8/6n1/8/6K1 b - - 0 1",
        move: "Ne2+",
        annotation:
          "Black's queen is attacked on d8, but Ne2+ forces the white king to move first. After the king moves, Qxd5 wins the white queen.",
      },
    ],
  },
  "trapped-piece": {
    definition:
      "A trapped piece has too few safe squares. If every escape is covered or occupied, it can be won.",
    signs: [
      "A piece has only one or two squares.",
      "Those squares are occupied, controlled or defended by your pieces.",
      "A quiet pawn or bishop move can remove the last escape.",
    ],
    examples: [
      {
        title: "A pawn closes the net",
        fen: "1n5k/8/P3P3/1P6/8/8/8/6K1 w - - 0 1",
        move: "a7",
        annotation:
          "The pawn steps to a7 and attacks the knight on b8. The knight's exits are covered: a6 and c6 by the b5-pawn, d7 by the e6-pawn.",
      },
      {
        title: "A bishop closes the net",
        fen: "6kn/8/6P1/2B4P/8/8/8/6K1 w - - 0 1",
        move: "Bd4",
        annotation:
          "Bd4 attacks the knight on h8. It cannot escape: f7 is covered by the g6-pawn, and g6 is occupied by that pawn and defended by h5. White wins the knight.",
      },
    ],
  },
  "quiet-move": {
    definition:
      "A quiet move is a move that neither checks nor captures. It works by creating a threat that cannot be answered.",
    signs: [
      "The move is not a check and does not capture.",
      "It creates a threat that cannot be met.",
      "The opponent's pieces have no good way to stop the threat.",
    ],
    examples: [
      {
        title: "A quiet move that pins and threatens mate",
        fen: "6k1/6p1/4N3/8/8/3Q4/8/6K1 w - - 0 1",
        move: "Qg6",
        annotation:
          "Qg6 is a quiet move. It pins the g7-pawn to the king and threatens Qxg7#, supported by the knight on e6. The pawn cannot move or capture.",
      },
      {
        title: "A quiet diagonal pin",
        fen: "7k/6pp/4N3/8/8/8/3Q4/6K1 w - - 0 1",
        move: "Qb2",
        annotation:
          "Qb2 is also quiet. The queen pins the g7-pawn diagonally to the king on h8 and threatens Qxg7#, again supported by the knight on e6.",
      },
    ],
  },
};

export function getLesson(themeId: ThemeId): ThemeLesson {
  return LESSONS[themeId];
}

/** Validate an example's SAN move and return the squares it highlights. */
export function resolveLessonExample(example: LessonExample): ResolvedLessonExample {
  const chess = new Chess(example.fen);
  const move = chess.move(example.move);
  return { from: move.from, to: move.to, color: move.color };
}
