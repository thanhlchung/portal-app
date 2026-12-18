import { describe, expect, it } from "vitest";
import {
  THEMES,
  THEME_BY_ID,
  humanizeLichessTag,
  matchesTheme,
  primaryThemeForPuzzle,
  themesForPuzzle,
} from "./index.ts";

describe("curriculum", () => {
  it("has the 15 themes from the requirements, in order", () => {
    expect(THEMES.map((theme) => theme.id)).toEqual([
      "hanging-piece",
      "fork",
      "pin",
      "skewer",
      "discovered-attack",
      "double-check",
      "removing-defender",
      "deflection",
      "decoy",
      "overloading",
      "back-rank-mate",
      "mating-pattern",
      "zwischenzug",
      "trapped-piece",
      "quiet-move",
    ]);
  });

  it("maps Lichess tags to curriculum themes in curriculum order", () => {
    expect(themesForPuzzle(["mateIn1", "fork", "mate", "short"])).toEqual([
      "fork",
      "mating-pattern",
    ]);
    expect(themesForPuzzle(["intermezzo", "capturingDefender", "attraction"])).toEqual([
      "removing-defender",
      "decoy",
      "zwischenzug",
    ]);
  });

  it("treats Lichess's deflection tag as both deflection and overloading", () => {
    expect(themesForPuzzle(["deflection"])).toEqual(["deflection", "overloading"]);
  });

  it("primary theme follows curriculum order, not tag order", () => {
    expect(primaryThemeForPuzzle(["mate", "fork"])).toBe("fork");
    expect(primaryThemeForPuzzle(["unknownTag"])).toBeUndefined();
  });

  it("matchesTheme agrees with themesForPuzzle", () => {
    const puzzle = { themes: ["pin", "quietMove"] };
    expect(matchesTheme(puzzle, "pin")).toBe(true);
    expect(matchesTheme(puzzle, "quiet-move")).toBe(true);
    expect(matchesTheme(puzzle, "fork")).toBe(false);
  });

  it("humanizes camelCase tags", () => {
    expect(humanizeLichessTag("capturingDefender")).toBe("Capturing defender");
    expect(humanizeLichessTag("backRankMate")).toBe("Back rank mate");
  });

  it("every theme has at least one tag and a non-empty definition", () => {
    for (const theme of THEMES) {
      expect(THEME_BY_ID[theme.id]).toBe(theme);
      expect(theme.tags.length).toBeGreaterThan(0);
      expect(theme.summary.length).toBeGreaterThan(10);
    }
  });
});
