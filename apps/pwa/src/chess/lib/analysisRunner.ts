import { ANALYSIS_DEPTH, analyzeImportedGame } from "./gameAnalysis";
import { getEngine } from "./engine";
import { MAX_PERSONAL_PUZZLES } from "./importGames";
import type { ImportedGame, Profile } from "./profile.ts";
import { getProfile, setProfile } from "./profileStore.ts";

let running = false;
let paused = false;

export function setAnalysisPaused(value: boolean): void {
  paused = value;
}

/** Start the sequential background analyser if there is queued work. */
export function kickAnalysis(): void {
  if (running || paused) return;
  running = true;
  void loop().finally(() => {
    running = false;
  });
}

function updateGame(profile: Profile, id: string, patch: Partial<ImportedGame>): Profile {
  return {
    ...profile,
    imports: {
      ...profile.imports,
      games: profile.imports.games.map((game) => (game.id === id ? { ...game, ...patch } : game)),
    },
  };
}

async function loop(): Promise<void> {
  while (!paused) {
    const profile = getProfile();
    const game = profile.imports.games.find(
      (candidate) => candidate.status === "queued" || candidate.status === "analyzing",
    );
    if (!game) return;

    setProfile((previous) => updateGame(previous, game.id, { status: "analyzing", error: undefined }));
    try {
      const result = await analyzeImportedGame(game, getEngine(), {
        fallbackRating: profile.rating.rating,
        depth: ANALYSIS_DEPTH,
      });
      setProfile((previous) => {
        const existing = new Set(previous.imports.puzzles.map((puzzle) => puzzle.id));
        const fresh = result.puzzles.filter((puzzle) => !existing.has(puzzle.id));
        const imported = updateGame(previous, game.id, {
          status: "done",
          blunders: result.blunders,
          missedWins: result.missedWins,
          puzzlesCreated: fresh.length,
          analyzedAt: result.analyzedAt,
          pgn: "",
        });
        return {
          ...imported,
          imports: {
            ...imported.imports,
            puzzles: [...imported.imports.puzzles, ...fresh].slice(-MAX_PERSONAL_PUZZLES),
          },
        };
      });
    } catch (error) {
      setProfile((previous) =>
        updateGame(previous, game.id, {
          status: "error",
          error: error instanceof Error ? error.message : "Game analysis failed.",
        }),
      );
    }
  }
}
