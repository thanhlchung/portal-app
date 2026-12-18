import { describe, expect, it } from "vitest";
import type { ChessImportResult } from "@portal/api";
import { createDefaultProfile } from "./profile";
import { importProgress, mergeImportedGames } from "./importGames";

const result: ChessImportResult = {
  platform: "lichess",
  username: "Alice",
  fetchedAt: "2026-12-18T00:00:00.000Z",
  games: [
    {
      id: "lichess:a",
      platform: "lichess",
      username: "Alice",
      pgn: "1. e4 e5",
      playerColor: "w",
      result: "win",
      url: "https://lichess.org/a",
      playedAt: "2026-12-02T00:00:00.000Z",
      playerRating: 1500,
      opponent: "Bob",
    },
    {
      id: "lichess:b",
      platform: "lichess",
      username: "Alice",
      pgn: "1. d4 d5",
      playerColor: "b",
      result: "loss",
      playedAt: "2026-12-01T00:00:00.000Z",
    },
  ],
};

describe("mergeImportedGames", () => {
  it("links the account, queues games newest first and deduplicates", () => {
    const now = new Date("2026-12-18T00:00:00.000Z");
    const once = mergeImportedGames(createDefaultProfile(), result, now);
    expect(once.imports.accounts).toHaveLength(1);
    expect(once.imports.accounts[0]).toMatchObject({
      platform: "lichess",
      username: "Alice",
      lastImportedAt: "2026-12-18T00:00:00.000Z",
    });
    expect(once.imports.games.map((game) => game.id)).toEqual(["lichess:a", "lichess:b"]);
    expect(once.imports.games[0]!.status).toBe("queued");
    expect(once.imports.games[0]!.playerRating).toBe(1500);

    const twice = mergeImportedGames(once, result, now);
    expect(twice.imports.games).toHaveLength(2);
    expect(twice.imports.accounts).toHaveLength(1);
    expect(importProgress(twice.imports)).toEqual({ queued: 2, complete: 0, failed: 0, total: 2 });
  });

  it("updates an existing linked account instead of adding a second row", () => {
    const now = new Date("2026-12-18T00:00:00.000Z");
    const once = mergeImportedGames(createDefaultProfile(), result, now);
    const renamed = mergeImportedGames(once, { ...result, username: "alice" }, new Date("2026-12-18T00:00:00.000Z"));
    expect(renamed.imports.accounts).toHaveLength(1);
    expect(renamed.imports.accounts[0]!.username).toBe("alice");
  });
});
