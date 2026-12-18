import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ChessImportError, importChessGames } from "./chess-import.js";

const LICHESS = JSON.stringify({
  id: "abc123",
  rated: true,
  variant: "standard",
  speed: "blitz",
  createdAt: Date.parse("2026-12-01T10:00:00Z"),
  lastMoveAt: Date.parse("2026-12-01T10:10:00Z"),
  winner: "white",
  pgn: "1. e4 e5 2. Nf3 Nc6",
  players: {
    white: { user: { name: "Alice", id: "alice" }, rating: 1500 },
    black: { user: { name: "Bob", id: "bob" }, rating: 1600 },
  },
});

function stubFetch(responses: Array<Response | ((url: string) => Response)>, seen?: string[]): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    seen?.push(url);
    const next = responses.shift();
    if (!next) return new Response("no stub", { status: 500 });
    return typeof next === "function" ? next(url) : next;
  }) as typeof fetch;
}

describe("Lichess game import", () => {
  it("normalizes a standard game from the player's side", async () => {
    const result = await importChessGames("lichess", "Alice", 100, {
      fetchImpl: stubFetch([new Response(LICHESS, { status: 200 })]),
      sleep: async () => undefined,
    });
    assert.equal(result.platform, "lichess");
    assert.equal(result.games.length, 1);
    assert.deepEqual(
      {
        id: result.games[0]!.id,
        platform: result.games[0]!.platform,
        playerColor: result.games[0]!.playerColor,
        result: result.games[0]!.result,
        opponent: result.games[0]!.opponent,
        playerRating: result.games[0]!.playerRating,
        url: result.games[0]!.url,
      },
      {
        id: "lichess:abc123",
        platform: "lichess",
        playerColor: "w",
        result: "win",
        opponent: "Bob",
        playerRating: 1500,
        url: "https://lichess.org/abc123",
      },
    );
  });

  it("skips games that are not standard, are not from the user, or are unrated", async () => {
    const nonstandard = JSON.parse(LICHESS) as Record<string, unknown>;
    nonstandard.id = "variant";
    nonstandard.variant = "chess960";
    const other = JSON.parse(LICHESS) as Record<string, unknown>;
    other.id = "other";
    other.players = { white: { user: { name: "Carol" } }, black: { user: { name: "Dave" } } };
    const text = [LICHESS, JSON.stringify(nonstandard), JSON.stringify(other)].join("\n");
    const result = await importChessGames("lichess", "Alice", 100, {
      fetchImpl: stubFetch([new Response(text, { status: 200 })]),
      sleep: async () => undefined,
    });
    assert.equal(result.games.length, 1);
  });

  it("waits on 429 and uses the Retry-After delay", async () => {
    const sleeps: number[] = [];
    const result = await importChessGames("lichess", "Alice", 100, {
      fetchImpl: stubFetch([
        new Response("slow down", { status: 429, headers: { "retry-after": "2" } }),
        new Response(LICHESS, { status: 200 }),
      ]),
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    assert.deepEqual(sleeps, [2_000]);
    assert.equal(result.games.length, 1);
  });

  it("reports a missing account and rejects invalid usernames", async () => {
    await assert.rejects(
      () =>
        importChessGames("lichess", "nobody", 100, {
          fetchImpl: stubFetch([new Response("", { status: 404 })]),
          sleep: async () => undefined,
        }),
      (error: unknown) => error instanceof ChessImportError && error.code === "not_found" && error.status === 404,
    );
    await assert.rejects(
      () => importChessGames("lichess", "../etc", 100, { sleep: async () => undefined }),
      (error: unknown) => error instanceof ChessImportError && error.code === "invalid_username",
    );
  });
});

describe("Chess.com game import", () => {
  it("walks recent archives one at a time and orders by recency", async () => {
    const seen: string[] = [];
    const archives = new Response(
      JSON.stringify({
        archives: [
          "https://api.chess.com/pub/player/alice/games/2026/10",
          "https://api.chess.com/pub/player/alice/games/2026/11",
        ],
      }),
      { status: 200 },
    );
    const oldArchive = new Response(
      JSON.stringify({
        games: [
          {
            url: "https://www.chess.com/game/old",
            pgn: "[Event \"old\"]\n\n1. e4 e5",
            uuid: "old",
            rated: true,
            rules: "chess",
            time_class: "blitz",
            end_time: Date.parse("2026-10-01T00:00:00Z") / 1000,
            white: { username: "Alice", rating: 1400, result: "win" },
            black: { username: "Bob", rating: 1450, result: "resigned" },
          },
        ],
      }),
      { status: 200 },
    );
    const newArchive = new Response(
      JSON.stringify({
        games: [
          {
            url: "https://www.chess.com/game/new",
            pgn: "[Event \"new\"]\n\n1. d4 d5",
            uuid: "new",
            rated: true,
            rules: "chess",
            time_class: "rapid",
            end_time: Date.parse("2026-11-01T00:00:00Z") / 1000,
            white: { username: "Bob", rating: 1600, result: "win" },
            black: { username: "Alice", rating: 1500, result: "checkmated" },
          },
        ],
      }),
      { status: 200 },
    );
    const result = await importChessGames("chess.com", "Alice", 100, {
      fetchImpl: stubFetch([archives, newArchive, oldArchive], seen),
      sleep: async () => undefined,
    });
    assert.deepEqual(seen, [
      "https://api.chess.com/pub/player/Alice/games/archives",
      "https://api.chess.com/pub/player/alice/games/2026/11",
      "https://api.chess.com/pub/player/alice/games/2026/10",
    ]);
    assert.deepEqual(result.games.map((game) => game.id), ["chess.com:new", "chess.com:old"]);
    assert.equal(result.games[0]!.playerColor, "b");
    assert.equal(result.games[0]!.result, "loss");
    assert.equal(result.games[0]!.timeControl, "rapid");
  });

  it("skips unrated, non-chess, and other players' games", async () => {
    const archive = new Response(
      JSON.stringify({
        games: [
          {
            pgn: "1. e4",
            uuid: "unrated",
            rated: false,
            rules: "chess",
            white: { username: "Alice" },
            black: { username: "Bob" },
          },
          {
            pgn: "1. e4",
            uuid: "variant",
            rated: true,
            rules: "chess960",
            white: { username: "Alice" },
            black: { username: "Bob" },
          },
          {
            pgn: "1. d4",
            uuid: "other",
            rated: true,
            rules: "chess",
            white: { username: "Carol" },
            black: { username: "Bob" },
          },
        ],
      }),
      { status: 200 },
    );
    const result = await importChessGames("chess.com", "Alice", 100, {
      fetchImpl: stubFetch([
        new Response(JSON.stringify({ archives: ["https://api.chess.com/pub/player/alice/games/2026/11"] }), {
          status: 200,
        }),
        archive,
      ]),
      sleep: async () => undefined,
    });
    assert.equal(result.games.length, 0);
  });
});
