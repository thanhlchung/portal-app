import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import {
  analyzeImportedGame,
  classifyMoment,
  estimatePersonalRating,
  estimateThemes,
  parseInitialClockSeconds,
  parsePgnClocks,
} from "./gameAnalysis";
import type { ImportedGame } from "./profile";

const PGN = '[TimeControl "60"]\n\n1. f3 e5 2. g4 Qh4# 0-1';

function game(): ImportedGame {
  return {
    id: "chess.com:test",
    platform: "chess.com",
    username: "Alice",
    pgn: PGN,
    playerColor: "w",
    result: "loss",
    status: "queued",
  };
}

describe("PGN clocks", () => {
  it("parses both clock formats and the initial time", () => {
    const pgn =
      '[TimeControl "180+2"]\n\n1. e4 {[%clk 0:03:00]} e5 {[%clk 0:03:02.5]}';
    expect(parsePgnClocks(pgn)).toEqual([180, 182.5]);
    expect(parseInitialClockSeconds(pgn)).toBe(180);
    expect(parseInitialClockSeconds(PGN)).toBe(60);
  });
});

describe("game analysis", () => {
  it("classifies two-pawn drops and lost winning positions", () => {
    expect(classifyMoment(100, -150)).toMatchObject({ kind: "blunder", dropCp: 250 });
    expect(classifyMoment(250, 50)).toMatchObject({ kind: "missed-win", dropCp: 200 });
    expect(classifyMoment(100, 0)).toBeNull();
  });

  it("flags a blunder, builds a valid puzzle from the previous position and the best line", async () => {
    const chess = new Chess();
    chess.loadPgn(PGN);
    const moves = chess.history({ verbose: true });
    const g4 = moves[2]!;
    const engine = {
      evaluate: async (fen: string) => {
        if (fen === g4.before) {
          return { sideToMove: "w" as const, type: "cp" as const, value: 0, depth: 10, bestMove: "d2d4", pv: ["d2d4"] };
        }
        if (fen === g4.after) {
          return { sideToMove: "b" as const, type: "mate" as const, value: 1, depth: 10, bestMove: "d8h4", pv: ["d8h4"] };
        }
        throw new Error(`unexpected position ${fen}`);
      },
    };
    const result = await analyzeImportedGame(game(), engine, { fallbackRating: 1500 });
    expect(result.blunders).toBe(1);
    expect(result.missedWins).toBe(0);
    expect(result.puzzles).toHaveLength(1);
    const puzzle = result.puzzles[0]!;
    expect(puzzle.fen).toBe(moves[1]!.before);
    expect(puzzle.moves).toEqual([moves[1]!.lan, "d2d4"]);
    expect(puzzle.themes).toEqual(["quietMove"]);
    expect(puzzle.personal).toMatchObject({
      gameId: "chess.com:test",
      playedMove: g4.lan,
      bestMove: "d2d4",
      kind: "blunder",
      phase: "opening",
      moveSan: "g4",
      themeEstimate: true,
    });
  });

  it("labels the heuristic themes as estimates", () => {
    const start = new Chess().fen();
    expect(estimateThemes(start, "e2e4")).toContain("quietMove");
    expect(estimateThemes("7k/5Q2/6K1/8/8/8/8/8 w - - 0 1", "f7f8")).toEqual(
      expect.arrayContaining(["mate"]),
    );
  });

  it("estimates a rating inside the supported ladder", () => {
    expect(
      estimatePersonalRating({ playerRating: 1600, fallbackRating: 1500, phase: "middlegame", kind: "blunder", dropCp: 250 }),
    ).toBeGreaterThanOrEqual(1600);
    expect(
      estimatePersonalRating({ fallbackRating: 500, phase: "opening", kind: "blunder", dropCp: 1000 }),
    ).toBe(800);
  });
});
