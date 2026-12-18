import { THEMES, themesForPuzzle, type ThemeId } from "@chess/core";
import type { Profile } from "./profile.ts";
import { themeStats } from "./stats";
import { themeMastery } from "./mastery";

export interface ThemeWeakness {
  theme: ThemeId;
  name: string;
  attempted: number;
  solved: number;
  missed: number;
  accuracy: number;
  importedBlunders: number;
}

export interface WeaknessProfile {
  themes: ThemeWeakness[];
  phases: { opening: number; middlegame: number; endgame: number };
  timePressure: number;
  importedBlunders: number;
  importedMissedWins: number;
  personalPuzzles: number;
}

/** Personal puzzle blunders by curriculum theme. Tags are heuristic estimates. */
export function importedThemeCounts(profile: Profile): Map<ThemeId, number> {
  const counts = new Map<ThemeId, number>();
  for (const puzzle of profile.imports.puzzles) {
    for (const themeId of themesForPuzzle(puzzle.themes, puzzle)) {
      counts.set(themeId, (counts.get(themeId) ?? 0) + 1);
    }
  }
  return counts;
}

export function buildWeaknessProfile(profile: Profile): WeaknessProfile {
  const stats = themeStats(profile);
  const imported = importedThemeCounts(profile);
  const themes = THEMES.map((theme) => {
    const stat = stats[theme.id];
    return {
      theme: theme.id,
      name: theme.name,
      attempted: stat.attempts,
      solved: stat.solved,
      missed: stat.attempts - stat.solved,
      accuracy: stat.accuracy,
      importedBlunders: imported.get(theme.id) ?? 0,
    };
  })
    .filter((row) => row.attempted > 0 || row.importedBlunders > 0)
    .sort((a, b) => {
      const aWeight = a.missed + a.importedBlunders;
      const bWeight = b.missed + b.importedBlunders;
      if (aWeight !== bWeight) return bWeight - aWeight;
      if (a.attempted > 0 && b.attempted > 0 && a.accuracy !== b.accuracy) {
        return a.accuracy - b.accuracy;
      }
      const aRating = stats[a.theme].rating ?? profile.rating.rating;
      const bRating = stats[b.theme].rating ?? profile.rating.rating;
      if (aRating !== bRating) return aRating - bRating;
      return THEMES.indexOf(THEMES.find((theme) => theme.id === a.theme)!) -
        THEMES.indexOf(THEMES.find((theme) => theme.id === b.theme)!);
    });

  const phases = { opening: 0, middlegame: 0, endgame: 0 };
  let timePressure = 0;
  let importedBlunders = 0;
  let importedMissedWins = 0;
  for (const puzzle of profile.imports.puzzles) {
    phases[puzzle.personal.phase] += 1;
    if (puzzle.personal.timePressure) timePressure += 1;
    if (puzzle.personal.kind === "missed-win") importedMissedWins += 1;
    else importedBlunders += 1;
  }

  return {
    themes,
    phases,
    timePressure,
    importedBlunders,
    importedMissedWins,
    personalPuzzles: profile.imports.puzzles.length,
  };
}

/** Weakest themes for selection, including imported blunder themes. */
export function weakThemeIds(profile: Profile): ThemeId[] {
  return buildWeaknessProfile(profile).themes
    .filter((row) => !themeMastery(profile, row.theme).mastered)
    .map((row) => row.theme);
}
