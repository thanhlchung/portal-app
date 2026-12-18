import { Chess, type Move, type Square } from "chess.js";
import type { Color, MoveInput, PlayedMove, Puzzle, ReviewStep } from "./types.ts";

export type SolverPhase = "setup" | "player" | "opponent" | "checking" | "won" | "lost";

export interface PlayResult {
  kind: "expected" | "alternate" | "illegal" | "not-player-turn";
  move?: PlayedMove;
  /** The player's move completed the stored solution. */
  lineComplete?: boolean;
  /** Stored opponent reply to auto-play when lineComplete is false. */
  opponentReply?: string;
  checkmate?: boolean;
}

const UCI_PATTERN = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;

export function parseUci(uci: string): MoveInput | null {
  const match = UCI_PATTERN.exec(uci);
  if (!match) return null;
  const [, from, to, promotion] = match;
  if (!from || !to) return null;
  return promotion ? { from, to, promotion } : { from, to };
}

export function uciOf(move: Pick<Move, "from" | "to" | "promotion">): string {
  return `${move.from}${move.to}${move.promotion ?? ""}`;
}

function toPlayedMove(move: Move): PlayedMove {
  return {
    from: move.from,
    to: move.to,
    ...(move.promotion ? { promotion: move.promotion } : {}),
    color: move.color,
    uci: uciOf(move),
    san: move.san,
  };
}

function safeMove(chess: Chess, input: MoveInput): Move | null {
  try {
    return chess.move({
      from: input.from,
      to: input.to,
      ...(input.promotion ? { promotion: input.promotion.toLowerCase() } : {}),
    });
  } catch {
    return null;
  }
}

/** Test whether a move is legal in a position without mutating a live game. */
export function isLegalMove(fen: string, input: MoveInput): boolean {
  const chess = new Chess(fen);
  return safeMove(chess, input) !== null;
}

/** Legal destination squares for a piece, for click-to-move highlights. */
export function legalTargets(fen: string, from: string): string[] {
  try {
    const chess = new Chess(fen);
    return chess.moves({ square: from as Square, verbose: true }).map((move) => move.to);
  } catch {
    return [];
  }
}

/**
 * Replay a puzzle's stored line, returning one board position per ply.
 * Throws if the position or any stored move is invalid.
 */
export function buildReviewSteps(puzzle: Pick<Puzzle, "fen" | "moves">): ReviewStep[] {
  const chess = new Chess(puzzle.fen);
  const steps: ReviewStep[] = [{ fen: chess.fen(), move: null }];
  for (const uci of puzzle.moves) {
    const input = parseUci(uci);
    if (!input) throw new Error(`Puzzle ${puzzle.fen} has a malformed move: ${uci}`);
    const move = safeMove(chess, input);
    if (!move) throw new Error(`Puzzle line contains an illegal move: ${uci}`);
    steps.push({ fen: chess.fen(), move: toPlayedMove(move) });
    if (chess.isGameOver()) {
      const remaining = puzzle.moves.length - steps.length + 1;
      if (remaining > 0) {
        throw new Error(`Puzzle line continues after the game ended at ${uci}`);
      }
    }
  }
  return steps;
}

/**
 * One rated puzzle attempt, kept independent of React and the clock.
 *
 * The UI owns timing, hints and the engine. This class owns legal moves,
 * alternation, the stored line and the finish state, so it can be unit-tested
 * without a DOM. Alternate moves are handed back to the caller for an engine
 * check; nothing is accepted as winning until the caller says so.
 */
export class SolverSession {
  readonly puzzle: Puzzle;
  readonly solverColor: Color;
  readonly solution: readonly string[];
  private readonly chess: Chess;
  private readonly steps: ReviewStep[];
  private phaseValue: SolverPhase = "setup";
  private expectedIndexValue = 0;
  private readonly played: PlayedMove[] = [];
  private lastMoveValue: PlayedMove | null = null;

  constructor(puzzle: Puzzle) {
    this.puzzle = puzzle;
    this.solution = [...puzzle.moves];
    if (this.solution.length < 2) {
      throw new Error("A puzzle needs an opponent setup move and at least one player move");
    }
    this.steps = buildReviewSteps(puzzle);
    this.chess = new Chess(puzzle.fen);

    // Determine the player's colour by applying the setup move to a copy;
    // the live game stays at the initial position until start().
    const probe = new Chess(puzzle.fen);
    const input = parseUci(this.solution[0]!);
    if (!input) throw new Error("Puzzle setup move is malformed");
    if (!safeMove(probe, input)) throw new Error("Puzzle setup move is illegal");
    this.solverColor = probe.turn();
  }

  get phase(): SolverPhase {
    return this.phaseValue;
  }

  get expectedIndex(): number {
    return this.expectedIndexValue;
  }

  get movesPlayed(): readonly PlayedMove[] {
    return this.played;
  }

  get lastMove(): PlayedMove | null {
    return this.lastMoveValue;
  }

  get fen(): string {
    return this.chess.fen();
  }

  get reviewSteps(): readonly ReviewStep[] {
    return this.steps;
  }

  get isFinished(): boolean {
    return this.phaseValue === "won" || this.phaseValue === "lost";
  }

  get solved(): boolean {
    return this.phaseValue === "won";
  }

  get playerToMove(): boolean {
    return this.phaseValue === "player";
  }

  get expectedPlayerMove(): string | undefined {
    if (this.phaseValue !== "player") return undefined;
    return this.solution[this.expectedIndexValue];
  }

  get expectedPlayerMoveSan(): string | undefined {
    if (this.phaseValue !== "player") return undefined;
    return this.steps[this.expectedIndexValue + 1]?.move?.san;
  }

  get inCheck(): boolean {
    return this.chess.isCheck();
  }

  get isCheckmate(): boolean {
    return this.chess.isCheckmate();
  }

  get opponentReplyUci(): string | undefined {
    if (this.phaseValue !== "opponent") return undefined;
    return this.solution[this.expectedIndexValue];
  }

  /**
   * Apply the opponent's stored setup move. The UI calls this once, after a
   * short delay that lets the move be seen. Returns the move played.
   */
  start(): PlayedMove {
    if (this.phaseValue !== "setup") {
      throw new Error(`Cannot start a puzzle in phase ${this.phaseValue}`);
    }
    const uci = this.solution[0];
    if (!uci) throw new Error("Puzzle has no setup move");
    const input = parseUci(uci);
    if (!input) throw new Error("Puzzle setup move is malformed");
    const move = safeMove(this.chess, input);
    if (!move) throw new Error("Puzzle setup move is illegal");
    const played = toPlayedMove(move);
    this.played.push(played);
    this.lastMoveValue = played;
    this.expectedIndexValue = 1;
    this.phaseValue = "player";
    return played;
  }

  /**
   * Play a move for the player. If it is the stored move, the next stored
   * opponent move is returned for the UI to auto-play. Any other legal move is
   * "alternate" and must be accepted or rejected after an engine check.
   */
  playPlayerMove(input: MoveInput): PlayResult {
    if (this.phaseValue !== "player") return { kind: "not-player-turn" };
    const move = safeMove(this.chess, input);
    if (!move) return { kind: "illegal" };

    const played = toPlayedMove(move);
    this.played.push(played);
    this.lastMoveValue = played;
    const expected = this.solution[this.expectedIndexValue];

    if (played.uci === expected) {
      this.expectedIndexValue += 1;
      if (this.expectedIndexValue >= this.solution.length) {
        this.phaseValue = "won";
        return {
          kind: "expected",
          move: played,
          lineComplete: true,
          checkmate: this.chess.isCheckmate(),
        };
      }
      this.phaseValue = "opponent";
      return {
        kind: "expected",
        move: played,
        lineComplete: false,
        opponentReply: this.solution[this.expectedIndexValue],
        checkmate: this.chess.isCheckmate(),
      };
    }

    this.phaseValue = "checking";
    return {
      kind: "alternate",
      move: played,
      checkmate: this.chess.isCheckmate(),
    };
  }

  /**
   * Apply the stored opponent reply. Returns the move and whether that ended
   * the stored line.
   */
  applyOpponentReply(): { move: PlayedMove; lineComplete: boolean } {
    if (this.phaseValue !== "opponent") {
      throw new Error(`Cannot play an opponent reply in phase ${this.phaseValue}`);
    }
    const uci = this.solution[this.expectedIndexValue];
    if (!uci) throw new Error("Stored line has no opponent reply");
    const input = parseUci(uci);
    if (!input) throw new Error("Stored opponent reply is malformed");
    const move = safeMove(this.chess, input);
    if (!move) throw new Error("Stored opponent reply is illegal");
    const played = toPlayedMove(move);
    this.played.push(played);
    this.lastMoveValue = played;
    this.expectedIndexValue += 1;
    if (this.expectedIndexValue >= this.solution.length) {
      this.phaseValue = "won";
      return { move: played, lineComplete: true };
    }
    this.phaseValue = "player";
    return { move: played, lineComplete: false };
  }

  /** Called after the engine accepts a different move as equally winning. */
  acceptAlternate(): void {
    if (this.phaseValue !== "checking") {
      throw new Error(`Cannot accept an alternate move in phase ${this.phaseValue}`);
    }
    this.phaseValue = "won";
  }

  /** Called after the engine rejects a different move. */
  rejectAlternate(): void {
    if (this.phaseValue !== "checking") {
      throw new Error(`Cannot reject an alternate move in phase ${this.phaseValue}`);
    }
    this.phaseValue = "lost";
  }

  /**
   * Take back a rejected alternate move and hand the turn back to the player.
   * Used when a retry setting allows another attempt instead of ending the
   * puzzle immediately.
   */
  retryRejectedAlternate(): PlayedMove {
    if (this.phaseValue !== "checking") {
      throw new Error(`Cannot retry an alternate move in phase ${this.phaseValue}`);
    }
    const last = this.played.at(-1);
    if (!last || last.color !== this.solverColor) {
      throw new Error("The last move was not played by the solver");
    }
    if (!this.chess.undo()) {
      throw new Error("The rejected move could not be taken back");
    }
    this.played.pop();
    this.lastMoveValue = this.played.at(-1) ?? null;
    this.phaseValue = "player";
    return last;
  }

  /** End the attempt without another move: used by hint 3 and the clock. */
  fail(): void {
    if (this.isFinished) return;
    this.phaseValue = "lost";
  }
}
