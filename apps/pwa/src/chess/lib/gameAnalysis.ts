import { Chess, type Move } from "chess.js";
import {
  WIN_THRESHOLD_CP,
  buildReviewSteps,
  parseUci,
  scoreForColor,
  type Color,
  type RawEngineScore,
} from "@chess/core";
import type { ImportedGame, PersonalPuzzle } from "./profile.ts";

export const ANALYSIS_DEPTH = 10;
export const BLUNDER_CP = 200;

export interface GameEvaluator {
  evaluate(fen: string, depth?: number): Promise<RawEngineScore>;
}

export interface GameAnalysisResult {
  blunders: number;
  missedWins: number;
  puzzles: PersonalPuzzle[];
  analyzedAt: string;
}

export interface GameAnalysisOptions {
  fallbackRating?: number;
  depth?: number;
}

/** Remaining clock after each ply, in seconds, from PGN clock comments. */
export function parsePgnClocks(pgn: string): number[] {
  const clocks: number[] = [];
  const clockPattern = /\[%clk\s+([0-9:.]+)\]/g;
  for (const match of pgn.matchAll(clockPattern)) {
    const value = match[1];
    if (!value) continue;
    const parsed = parseClock(value);
    if (parsed !== null) clocks.push(parsed);
  }
  return clocks;
}

function parseClock(value: string): number | null {
  const parts = value.split(":").map((part) => Number(part));
  if (parts.some((part) => !Number.isFinite(part))) return null;
  if (parts.length === 3) return parts[0]! * 3_600 + parts[1]! * 60 + parts[2]!;
  if (parts.length === 2) return parts[0]! * 60 + parts[1]!;
  if (parts.length === 1) return parts[0]!;
  return null;
}

/** Initial clock in seconds from the PGN TimeControl header, when present. */
export function parseInitialClockSeconds(pgn: string): number | null {
  const match = /\[TimeControl "(\d+)(?:\+\d+)?"\]/.exec(pgn);
  if (!match?.[1]) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function phaseForFen(fen: string): "opening" | "middlegame" | "endgame" {
  const [board = "", , , , , fullmoveRaw = "1"] = fen.split(" ");
  const pieces = (board.match(/[a-zA-Z]/g) ?? []).length;
  const fullmove = Number(fullmoveRaw) || 1;
  if (pieceCount(board) <= 12 || fullmove >= 35) return "endgame";
  if (fullmove <= 10 || pieces >= 26) return "opening";
  return "middlegame";
}

function pieceCount(board: string): number {
  return (board.match(/[a-zA-Z]/g) ?? []).length;
}

export function classifyMoment(
  beforeCp: number,
  afterCp: number,
): { kind: "blunder" | "missed-win"; dropCp: number } | null {
  const dropCp = beforeCp - afterCp;
  if (beforeCp >= WIN_THRESHOLD_CP && afterCp < WIN_THRESHOLD_CP) {
    return { kind: "missed-win", dropCp };
  }
  if (dropCp >= BLUNDER_CP) return { kind: "blunder", dropCp };
  return null;
}

export function estimatePersonalRating(options: {
  playerRating?: number;
  fallbackRating: number;
  phase: "opening" | "middlegame" | "endgame";
  kind: "blunder" | "missed-win";
  dropCp: number;
}): number {
  const base = options.playerRating ?? options.fallbackRating;
  const phaseAdjustment = options.phase === "opening" ? -50 : options.phase === "endgame" ? -100 : 0;
  const kindAdjustment = options.kind === "missed-win" ? 50 : 0;
  const dropAdjustment = Math.min(200, Math.max(0, options.dropCp - BLUNDER_CP) * 0.25);
  return Math.round(Math.min(2400, Math.max(800, base + phaseAdjustment + kindAdjustment + dropAdjustment)));
}

function squareOf(piece: { square: string }): string {
  return piece.square;
}

/** Heuristic theme tags for a personal puzzle. They are explicitly estimates. */
export function estimateThemes(fen: string, bestMove: string): string[] {
  const input = parseUci(bestMove);
  const tags = new Set<string>();
  if (!input) return [];
  let chess: Chess;
  let move: Move | null;
  try {
    chess = new Chess(fen);
    move = chess.move({ from: input.from, to: input.to, promotion: input.promotion?.toLowerCase() });
  } catch {
    return [];
  }
  if (!move) return [];
  if (chess.isCheckmate()) tags.add("mate");
  else if (chess.inCheck()) tags.add("fork");

  const enemy: Color = move.color === "w" ? "b" : "w";
  const attacked = chess
    .board()
    .flat()
    .filter((piece): piece is NonNullable<typeof piece> => Boolean(piece) && piece!.color === enemy)
    .filter((piece) => chess.attackers(squareOf(piece) as never, move.color).includes(move!.to));
  if (attacked.length >= 2) tags.add("fork");

  if (move.captured) {
    const before = new Chess(fen);
    const defenders = before.attackers(move.to, enemy).length;
    if (defenders === 0) tags.add("hangingPiece");
    else tags.add("capturingDefender");
  } else if (!tags.size) {
    tags.add("quietMove");
  }
  return [...tags];
}

function validLine(fen: string, moves: string[]): boolean {
  try {
    if (moves.length < 2) return false;
    buildReviewSteps({ fen, moves });
    return true;
  } catch {
    return false;
  }
}

/**
 * Analyse the player's moves in one imported game and turn every >= 2-pawn
 * blunder / missed win into a personal puzzle. The puzzle starts one ply
 * before the mistake (with the opponent's last move as the auto-played setup)
 * so it fits the existing SolverSession format, and its solution is the
 * engine's principal variation.
 */
export async function analyzeImportedGame(
  game: ImportedGame,
  engine: GameEvaluator,
  options: GameAnalysisOptions = {},
): Promise<GameAnalysisResult> {
  const depth = options.depth ?? ANALYSIS_DEPTH;
  const chess = new Chess();
  chess.loadPgn(game.pgn);
  const moves = chess.history({ verbose: true });
  const clocks = parsePgnClocks(game.pgn);
  const initialClock = parseInitialClockSeconds(game.pgn);
  const cache = new Map<string, Promise<RawEngineScore>>();
  const evaluate = (fen: string): Promise<RawEngineScore> => {
    const cached = cache.get(fen);
    if (cached) return cached;
    const pending = engine.evaluate(fen, depth);
    cache.set(fen, pending);
    return pending;
  };

  const puzzles: PersonalPuzzle[] = [];
  let blunders = 0;
  let missedWins = 0;

  for (let index = 1; index < moves.length; index += 1) {
    const move = moves[index];
    const previous = moves[index - 1];
    if (!move || !previous || move.color !== game.playerColor) continue;
    const before = await evaluate(move.before);
    const after = await evaluate(move.after);
    const beforeCp = scoreForColor(before, game.playerColor);
    const afterCp = scoreForColor(after, game.playerColor);
    const moment = classifyMoment(beforeCp, afterCp);
    if (!moment) continue;

    const bestMove = before.bestMove ?? before.pv?.[0];
    if (!bestMove) continue;
    const pv = before.pv && before.pv.length > 0 ? before.pv.slice(0, 5) : [bestMove];
    const setup = previous.lan;
    const puzzleFen = previous.before;
    let line = [setup, ...pv];
    if (!validLine(puzzleFen, line)) {
      line = [setup, bestMove];
      if (!validLine(puzzleFen, line)) continue;
    }

    const remaining = clocks[index];
    const timePressure =
      remaining !== undefined && remaining <= Math.max(10, (initialClock ?? 60) * 0.1);
    const phase = phaseForFen(move.before);
    const moveNumber = Number(move.before.split(" ")[5]) || 1;
    const rating = estimatePersonalRating({
      ...(game.playerRating !== undefined ? { playerRating: game.playerRating } : {}),
      fallbackRating: options.fallbackRating ?? 1500,
      phase,
      kind: moment.kind,
      dropCp: moment.dropCp,
    });
    if (moment.kind === "missed-win") missedWins += 1;
    else blunders += 1;

    puzzles.push({
      id: `personal:${game.id}:${index}`,
      fen: puzzleFen,
      moves: line,
      rating,
      ratingDeviation: 200,
      popularity: 0,
      themes: estimateThemes(move.before, bestMove),
      personal: {
        gameId: game.id,
        platform: game.platform,
        username: game.username,
        moveNumber,
        moveSan: move.san,
        playedMove: move.lan,
        bestMove,
        evalBeforeCp: beforeCp,
        evalAfterCp: afterCp,
        phase,
        timePressure,
        kind: moment.kind,
        themeEstimate: true,
        ...(game.url ? { url: game.url } : {}),
        ...(game.playedAt ? { playedAt: game.playedAt } : {}),
      },
    });
  }

  return { blunders, missedWins, puzzles, analyzedAt: new Date().toISOString() };
}
