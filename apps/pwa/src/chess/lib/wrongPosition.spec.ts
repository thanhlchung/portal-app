import { describe, expect, it } from "vitest";
import { deriveWrongFen } from "./wrongPosition.ts";

const FEN = "r6k/pp2r2p/4Rp1Q/3p4/8/1N1P2R1/PqP2bPP/7K b - - 0 24";
// setup Bxg3, Rxe7, Qb1+, then white's rejected move from that position
const MOVES = ["f2g3", "e6e7", "b2b1", "h6c1"];

describe("deriveWrongFen", () => {
  it("replays the accepted prefix and verifies the rejected move there", () => {
    const fen = deriveWrongFen(FEN, MOVES, "Qc1");
    expect(fen).not.toBeNull();
    expect(fen).toMatch(/ w - - /);
  });

  it("returns null when the rejected move cannot be replayed", () => {
    expect(deriveWrongFen(FEN, MOVES, "Qh5")).toBeNull();
    expect(deriveWrongFen("not-a-fen", MOVES, "Qc1")).toBeNull();
  });
});
