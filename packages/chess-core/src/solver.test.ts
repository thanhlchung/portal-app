import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import {
  SolverSession,
  buildReviewSteps,
  isLegalMove,
  legalTargets,
  parseUci,
  type Puzzle,
} from "./index.ts";

const sample: Puzzle = {
  id: "00008",
  fen: "r6k/pp2r2p/4Rp1Q/3p4/8/1N1P2R1/PqP2bPP/7K b - - 0 24",
  moves: ["f2g3", "e6e7", "b2b1", "b3c1", "b1c1", "h6c1"],
  rating: 1866,
  ratingDeviation: 76,
  popularity: 95,
  themes: ["crushing", "hangingPiece", "long", "middlegame"],
};

const promotionPuzzle: Puzzle = {
  id: "promo",
  fen: "7k/1P6/8/8/8/8/8/K7 b - - 0 1",
  moves: ["h8g8", "b7b8q"],
  rating: 1000,
  ratingDeviation: 80,
  popularity: 90,
  themes: ["quietMove"],
};

describe("UCI and legal move helpers", () => {
  it("parses promotions", () => {
    expect(parseUci("b7b8q")).toEqual({ from: "b7", to: "b8", promotion: "q" });
    expect(parseUci("e2e4")).toEqual({ from: "e2", to: "e4" });
    expect(parseUci("not-a-move")).toBeNull();
  });

  it("validates a legal move without mutating the caller's data", () => {
    expect(isLegalMove(promotionPuzzle.fen, { from: "h8", to: "g8" })).toBe(true);
    expect(isLegalMove(promotionPuzzle.fen, { from: "a1", to: "a2" })).toBe(false);
  });

  it("lists click-to-move targets", () => {
    expect(legalTargets(promotionPuzzle.fen, "h8").sort()).toEqual(["g7", "g8", "h7"].sort());
  });
});

describe("buildReviewSteps", () => {
  it("replays the stored line and records SAN", () => {
    const steps = buildReviewSteps(sample);
    expect(steps).toHaveLength(sample.moves.length + 1);
    expect(steps[1]?.move?.san).toBe("Bxg3");
    expect(steps[2]?.move?.san).toBe("Rxe7");
    expect(steps.at(-1)?.move?.san).toBe("Qxc1");
  });

  it("rejects a line with an illegal move", () => {
    expect(() =>
      buildReviewSteps({ fen: sample.fen, moves: ["f2g3", "d7d5"] }),
    ).toThrow(/illegal/);
  });
});

describe("SolverSession", () => {
  it("auto-plays the setup, expects the solution, and finishes won", () => {
    const session = new SolverSession(sample);
    expect(session.solverColor).toBe("w");
    expect(session.phase).toBe("setup");

    const setup = session.start();
    expect(setup.san).toBe("Bxg3");
    expect(session.phase).toBe("player");
    expect(session.expectedPlayerMove).toBe("e6e7");

    const first = session.playPlayerMove({ from: "e6", to: "e7" });
    expect(first.kind).toBe("expected");
    expect(first.opponentReply).toBe("b2b1");
    expect(session.phase).toBe("opponent");

    expect(session.applyOpponentReply().lineComplete).toBe(false);
    expect(session.phase).toBe("player");
    expect(session.playPlayerMove({ from: "b3", to: "c1" }).kind).toBe("expected");
    session.applyOpponentReply();

    const last = session.playPlayerMove({ from: "h6", to: "c1" });
    expect(last.kind).toBe("expected");
    expect(last.lineComplete).toBe(true);
    expect(session.solved).toBe(true);
    expect(session.movesPlayed.map((move) => move.san)).toEqual([
      "Bxg3",
      "Rxe7",
      "Qb1+",
      "Nc1",
      "Qxc1+",
      "Qxc1",
    ]);
  });

  it("does not let the player move out of turn", () => {
    const session = new SolverSession(sample);
    expect(session.playPlayerMove({ from: "e6", to: "e7" }).kind).toBe("not-player-turn");
    session.start();
    session.playPlayerMove({ from: "e6", to: "e7" });
    expect(session.playPlayerMove({ from: "b3", to: "c1" }).kind).toBe("not-player-turn");
  });

  it("rejects an illegal move without changing the position", () => {
    const session = new SolverSession(sample);
    session.start();
    const fen = session.fen;
    expect(session.playPlayerMove({ from: "d7", to: "d5" }).kind).toBe("illegal");
    expect(session.fen).toBe(fen);
    expect(session.phase).toBe("player");
  });

  it("hands a different legal move back for an engine check", () => {
    const session = new SolverSession(sample);
    session.start();
    const alt = session.playPlayerMove({ from: "h6", to: "f8" });
    expect(alt.kind).toBe("alternate");
    expect(session.phase).toBe("checking");

    session.acceptAlternate();
    expect(session.solved).toBe(true);

    const rejected = new SolverSession(sample);
    rejected.start();
    rejected.playPlayerMove({ from: "h6", to: "f8" });
    rejected.rejectAlternate();
    expect(rejected.phase).toBe("lost");
    expect(rejected.solved).toBe(false);
  });

  it("takes back a rejected alternate move for another attempt", () => {
    const session = new SolverSession(sample);
    session.start();
    const before = session.fen;
    const movesBefore = session.movesPlayed.length;

    const alternate = session.playPlayerMove({ from: "h6", to: "f8" });
    expect(alternate.kind).toBe("alternate");
    expect(session.phase).toBe("checking");

    const takenBack = session.retryRejectedAlternate();
    expect(takenBack.uci).toBe("h6f8");
    expect(session.phase).toBe("player");
    expect(session.fen).toBe(before);
    expect(session.movesPlayed).toHaveLength(movesBefore);
    expect(session.lastMove?.san).toBe("Bxg3");
    expect(session.playPlayerMove({ from: "e6", to: "e7" }).kind).toBe("expected");
  });

  it("handles promotion on the final move", () => {
    const session = new SolverSession(promotionPuzzle);
    session.start();
    const result = session.playPlayerMove({ from: "b7", to: "b8", promotion: "q" });
    expect(result.kind).toBe("expected");
    expect(result.move?.san).toBe("b8=Q+");
    expect(result.lineComplete).toBe(true);
    expect(session.solved).toBe(true);
  });

  it("can be failed for a timeout or hint level 3", () => {
    const session = new SolverSession(sample);
    session.start();
    session.fail();
    expect(session.phase).toBe("lost");
    expect(session.isFinished).toBe(true);
  });
});

describe("chess.js sanity", () => {
  it("reports checkmate", () => {
    const chess = new Chess("7k/6Q1/6K1/8/8/8/8/8 b - - 0 1");
    expect(chess.isCheckmate()).toBe(true);
  });
});
