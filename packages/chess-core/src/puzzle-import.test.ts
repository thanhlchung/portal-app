import { describe, expect, it } from "vitest";
import {
  DEFAULT_PUZZLE_FILTERS,
  parseCsvLine,
  parseLichessPuzzleLine,
  passesPuzzleFilters,
  toValidPuzzle,
  type RawPuzzleRow,
} from "./index.ts";

const SAMPLE_LINE =
  "00008,r6k/pp2r2p/4Rp1Q/3p4/8/1N1P2R1/PqP2bPP/7K b - - 0 24,f2g3 e6e7 b2b1 b3c1 b1c1 h6c1,1866,76,95,10675,crushing hangingPiece long middlegame,https://lichess.org/game/787zsVup/black#48,,";

describe("Lichess puzzle import", () => {
  it("parses one CSV row", () => {
    const row = parseLichessPuzzleLine(SAMPLE_LINE);
    expect(row).toMatchObject({
      id: "00008",
      rating: 1866,
      ratingDeviation: 76,
      popularity: 95,
    });
    expect(row?.moves).toEqual(["f2g3", "e6e7", "b2b1", "b3c1", "b1c1", "h6c1"]);
    expect(row?.themes).toContain("hangingPiece");
  });

  it("survives quoted CSV fields", () => {
    expect(parseCsvLine('a,"b,c","say ""hi""",d')).toEqual(["a", "b,c", 'say "hi"', "d"]);
  });

  it("applies the rating, popularity and deviation filters", () => {
    const row = parseLichessPuzzleLine(SAMPLE_LINE)!;
    expect(passesPuzzleFilters(row)).toBe(true);
    expect(passesPuzzleFilters({ ...row, rating: 500 })).toBe(false);
    expect(passesPuzzleFilters({ ...row, rating: 2400 })).toBe(false);
    expect(passesPuzzleFilters({ ...row, popularity: 10 })).toBe(false);
    expect(passesPuzzleFilters({ ...row, ratingDeviation: 300 })).toBe(false);
  });

  it("validates a real line and maps its themes", () => {
    const row = parseLichessPuzzleLine(SAMPLE_LINE)!;
    const puzzle = toValidPuzzle(row);
    expect(puzzle).not.toBeNull();
    expect(puzzle?.id).toBe("00008");
    expect(puzzle?.moves).toHaveLength(6);
  });

  it("drops a row whose line is not legal", () => {
    const row = parseLichessPuzzleLine(SAMPLE_LINE)!;
    expect(toValidPuzzle({ ...row, moves: ["f2g3", "d7d5"] })).toBeNull();
  });

  it("drops a row with no curriculum theme", () => {
    const row = parseLichessPuzzleLine(SAMPLE_LINE)!;
    const noTheme: RawPuzzleRow = { ...row, themes: ["opening", "advantage", "short"] };
    expect(toValidPuzzle(noTheme)).toBeNull();
  });

  it("uses a configurable filter set", () => {
    const row = parseLichessPuzzleLine(SAMPLE_LINE)!;
    expect(
      toValidPuzzle(row, { ...DEFAULT_PUZZLE_FILTERS, ratingMax: 1000 }),
    ).toBeNull();
  });
});
