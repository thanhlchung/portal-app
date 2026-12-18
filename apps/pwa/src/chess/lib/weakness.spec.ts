import { describe, expect, it } from "vitest";
import type { ThemeId } from "@chess/core";
import { createDefaultProfile, type Attempt, type PersonalPuzzle, type Profile } from "./profile";
import { buildDailyPlan, weakThemes } from "./daily";
import { buildWeaknessProfile, weakThemeIds } from "./weakness";

function profile(attempts: Attempt[], puzzles: PersonalPuzzle[] = []): Profile {
  const base = createDefaultProfile(new Date("2026-05-01T00:00:00.000Z"));
  return {
    ...base,
    rating: { rating: 1500, deviation: 80, volatility: 0.06 },
    attempts,
    imports: { accounts: [], games: [], puzzles },
  };
}

function attempt(themeId: ThemeId, solved: boolean, index: number): Attempt {
  return {
    id: `w-${index}`,
    puzzleId: `w-p-${index}`,
    solved,
    reason: solved ? "solved" : "wrong",
    timeMs: 1000,
    hintsUsed: 0,
    movesPlayed: [],
    createdAt: "2026-12-01T00:00:00.000Z",
    mode: "fork",
    themes: [themeId],
    puzzleRating: 1400,
    ratingBefore: 1500,
    ratingAfter: 1500,
    ratingDelta: 0,
  };
}

function personal(theme: string, phase: "opening" | "middlegame" | "endgame", timePressure: boolean, kind: "blunder" | "missed-win"): PersonalPuzzle {
  return {
    id: `personal-${theme}-${phase}`,
    fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    moves: ["e2e4", "e7e5"],
    rating: 1500,
    ratingDeviation: 200,
    popularity: 0,
    themes: [theme],
    personal: {
      gameId: "g",
      platform: "lichess",
      username: "Alice",
      moveNumber: 1,
      moveSan: "e4",
      playedMove: "e2e4",
      bestMove: "d2d4",
      evalBeforeCp: 0,
      evalAfterCp: -300,
      phase,
      timePressure,
      kind,
      themeEstimate: true,
    },
  };
}

describe("weakness profile", () => {
  it("combines training misses with imported blunders, phases and time pressure", () => {
    const puzzles = [
      personal("fork", "opening", false, "blunder"),
      personal("pin", "endgame", true, "missed-win"),
    ];
    const result = buildWeaknessProfile(profile([attempt("fork", false, 0), attempt("pin", true, 1)], puzzles));
    expect(result.importedBlunders).toBe(1);
    expect(result.importedMissedWins).toBe(1);
    expect(result.timePressure).toBe(1);
    expect(result.phases).toEqual({ opening: 1, middlegame: 0, endgame: 1 });
    expect(result.themes[0]).toMatchObject({ theme: "fork", missed: 1, importedBlunders: 1 });
  });

  it("uses imported-only themes in weak-theme selection", () => {
    const p = profile([], [personal("fork", "middlegame", false, "blunder")]);
    expect(weakThemes(p)).toEqual(["fork"]);
    expect(weakThemeIds(p)).toContain("fork");
  });

  it("respects the configured weak-theme share in a daily plan", () => {
    const p = profile([attempt("fork", false, 0)]);
    const plan = buildDailyPlan({ ...p, settings: { ...p.settings, weakThemeShare: 0.2 } }, 10);
    expect(plan.weakTarget).toBe(Math.ceil(10 * 0.2));
    const none = buildDailyPlan({ ...p, settings: { ...p.settings, weakThemeShare: 0 } }, 10);
    expect(none.weakTarget).toBe(0);
  });
});
