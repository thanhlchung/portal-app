import type { ChessImportResult } from "@portal/api";
import type { ImportedGame, ImportState, Profile } from "./profile.ts";

export const MAX_LINKED_ACCOUNTS = 20;
export const MAX_IMPORTED_GAMES = 120;
export const MAX_PERSONAL_PUZZLES = 500;

/**
 * Merge one fetch into the profile. Linking is just remembering the public
 * username; every fetched game is queued and deduplicated by its stable
 * provider id.
 */
export function mergeImportedGames(
  profile: Profile,
  result: ChessImportResult,
  now: Date = new Date(),
): Profile {
  const importedAt = now.toISOString();
  const usernameKey = result.username.toLowerCase();
  const accounts = [...profile.imports.accounts];
  const existing = accounts.findIndex(
    (account) =>
      account.platform === result.platform &&
      account.username.toLowerCase() === usernameKey,
  );
  const linked = {
    platform: result.platform,
    username: result.username,
    linkedAt: existing >= 0 ? accounts[existing]!.linkedAt : importedAt,
    lastImportedAt: importedAt,
  };
  if (existing >= 0) accounts[existing] = linked;
  else accounts.push(linked);

  const known = new Set(profile.imports.games.map((game) => game.id));
  const incoming: ImportedGame[] = [];
  for (const game of result.games) {
    if (known.has(game.id)) continue;
    known.add(game.id);
    incoming.push({
      id: game.id,
      platform: game.platform,
      username: game.username,
      pgn: game.pgn,
      playerColor: game.playerColor,
      result: game.result,
      status: "queued",
      ...(game.url ? { url: game.url } : {}),
      ...(game.playedAt ? { playedAt: game.playedAt } : {}),
      ...(game.timeControl ? { timeControl: game.timeControl } : {}),
      ...(game.playerRating !== undefined ? { playerRating: game.playerRating } : {}),
      ...(game.opponent ? { opponent: game.opponent } : {}),
    });
  }
  const games = [...profile.imports.games, ...incoming]
    .sort((a, b) => (b.playedAt ?? "").localeCompare(a.playedAt ?? ""))
    .slice(0, MAX_IMPORTED_GAMES);

  const imports: ImportState = {
    accounts: accounts.slice(-MAX_LINKED_ACCOUNTS),
    games,
    puzzles: profile.imports.puzzles.slice(-MAX_PERSONAL_PUZZLES),
  };
  return { ...profile, imports };
}

export function importProgress(imports: ImportState): {
  queued: number;
  complete: number;
  failed: number;
  total: number;
} {
  const queued = imports.games.filter((game) => game.status === "queued" || game.status === "analyzing").length;
  const complete = imports.games.filter((game) => game.status === "done").length;
  const failed = imports.games.filter((game) => game.status === "error").length;
  return { queued, complete, failed, total: imports.games.length };
}
