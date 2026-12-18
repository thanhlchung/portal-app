import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/pglite/migrator";

const dataDir = mkdtempSync(path.join(tmpdir(), "portal-chess-test-"));
process.env.PGLITE_DIR = dataDir;
// A .env.local (Neon) must not make the tests write to a real database.
process.env.DATABASE_URL = "";
process.env.DATABASE_URL_UNPOOLED = "";
process.env.BETTER_AUTH_URL = "http://localhost:8787";
process.env.TRUSTED_ORIGINS = "http://localhost:5173";

const migrationsFolder = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../drizzle",
);

const { app } = await import("./app.js");
const { getDb, closeDb } = await import("./db/index.js");
const { observeOtpSends } = await import("./mail.js");
const sentCodes = new Map<string, string>();
observeOtpSends((email, code) => sentCodes.set(email, code));

const PROFILE = {
  version: 1,
  createdAt: "2026-12-18T00:00:00.000Z",
  rating: { rating: 1300, deviation: 200, volatility: 0.06 },
  themeRatings: {},
  attempts: [],
  reviews: [],
  settings: {
    sound: false,
    boardTheme: "green",
    repeatDays: 30,
    timeLimitSec: 0,
    attemptsPerPuzzle: 3,
    showLegalMoves: true,
    trainingMode: "mixed",
  },
  placement: { status: "skipped", step: 0 },
};

async function request(
  path_: string,
  init: { method?: string; body?: unknown; cookie?: string } = {},
): Promise<Response> {
  return app.request(path_, {
    method: init.method ?? "GET",
    headers: {
      ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
      ...(init.cookie ? { cookie: init.cookie } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}

async function signIn(email: string): Promise<string> {
  const sent = await request("/api/auth/email-otp/send-verification-otp", {
    method: "POST",
    body: { email, type: "sign-in" },
  });
  assert.equal(sent.status, 200);
  const code = sentCodes.get(email);
  assert.ok(code, `no code was sent to ${email}`);
  const response = await request("/api/auth/sign-in/email-otp", {
    method: "POST",
    body: { email, otp: code, name: "Chess Test" },
  });
  assert.equal(response.status, 200);
  const raw = response.headers.get("set-cookie");
  assert.ok(raw, "expected a session cookie");
  return raw
    .split(",")
    .map((part) => part.split(";")[0]!.trim())
    .filter((part) => part.includes("="))
    .join("; ");
}

before(async () => {
  await migrate((await getDb()) as never, { migrationsFolder });
});

after(async () => {
  await closeDb();
  rmSync(dataDir, { recursive: true, force: true });
});

describe("chess profile", () => {
  it("requires a session", async () => {
    assert.equal((await request("/api/chess/profile")).status, 401);
  });

  it("saves, loads and replaces the single document", async () => {
    const cookie = await signIn(`chess-${Date.now()}@example.com`);
    const empty = await request("/api/chess/profile", { cookie });
    assert.equal(empty.status, 200);
    assert.deepEqual(await empty.json(), { profile: null, updatedAt: null });

    const save = await request("/api/chess/profile", {
      method: "PUT",
      cookie,
      body: { profile: PROFILE },
    });
    assert.equal(save.status, 200);
    assert.equal(
      ((await save.json()) as { profile: { rating: { rating: number } } }).profile.rating.rating,
      1300,
    );

    const loaded = await request("/api/chess/profile", { cookie });
    const body = (await loaded.json()) as { profile: typeof PROFILE; updatedAt: string };
    assert.deepEqual(body.profile, PROFILE);
    assert.ok(body.updatedAt);
  });

  it("keeps profiles isolated and deletes only the current account's chess data", async () => {
    const one = await signIn(`chess-one-${Date.now()}@example.com`);
    const two = await signIn(`chess-two-${Date.now()}@example.com`);
    await request("/api/chess/profile", { method: "PUT", cookie: one, body: { profile: PROFILE } });
    const other = await request("/api/chess/profile", { cookie: two });
    assert.deepEqual(await other.json(), { profile: null, updatedAt: null });

    const deleted = await request("/api/chess/profile", { method: "DELETE", cookie: one });
    assert.equal(deleted.status, 204);
    assert.deepEqual(await (await request("/api/chess/profile", { cookie: one })).json(), {
      profile: null,
      updatedAt: null,
    });
  });

  it("rejects a malformed document", async () => {
    const cookie = await signIn(`chess-invalid-${Date.now()}@example.com`);
    const response = await request("/api/chess/profile", {
      method: "PUT",
      cookie,
      body: { profile: { nope: true } },
    });
    assert.equal(response.status, 400);
  });

  it("stores imported games, personal puzzles and the weak-theme share", async () => {
    const cookie = await signIn(`chess-imports-profile-${Date.now()}@example.com`);
    const imported = {
      ...PROFILE,
      settings: { ...PROFILE.settings, weakThemeShare: 0.6, trainingMode: "personal" },
      imports: {
        accounts: [{ platform: "lichess", username: "Alice", linkedAt: new Date().toISOString() }],
        games: [
          {
            id: "lichess:g",
            platform: "lichess",
            username: "Alice",
            pgn: "1. e4 e5",
            playerColor: "w",
            result: "win",
            status: "done",
          },
        ],
        puzzles: [
          {
            id: "personal:lichess:g:2",
            fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
            moves: ["e2e4", "e7e5"],
            rating: 1500,
            ratingDeviation: 200,
            popularity: 0,
            themes: ["fork"],
            personal: {
              gameId: "lichess:g",
              platform: "lichess",
              username: "Alice",
              moveNumber: 1,
              moveSan: "e4",
              playedMove: "e2e4",
              bestMove: "d2d4",
              evalBeforeCp: 0,
              evalAfterCp: -300,
              phase: "opening",
              timePressure: false,
              kind: "blunder",
              themeEstimate: true,
            },
          },
        ],
      },
    };
    const saved = await request("/api/chess/profile", {
      method: "PUT",
      cookie,
      body: { profile: imported },
    });
    assert.equal(saved.status, 200);
    assert.deepEqual(await (await request("/api/chess/profile", { cookie })).json(), {
      profile: imported,
      updatedAt: ((await saved.json()) as { updatedAt: string }).updatedAt,
    });
  });

  it("imports normalized public games through the authenticated endpoint", async () => {
    const cookie = await signIn(`chess-import-${Date.now()}@example.com`);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
      const url = String(input);
      if (url.startsWith("https://lichess.org/api/games/user/")) {
        return new Response(
          JSON.stringify({
            id: "imported",
            rated: true,
            variant: "standard",
            speed: "blitz",
            winner: "white",
            pgn: "1. e4 e5",
            players: {
              white: { user: { name: "Alice", id: "alice" }, rating: 1500 },
              black: { user: { name: "Bob", id: "bob" }, rating: 1500 },
            },
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
    try {
      const response = await request("/api/chess/import", {
        method: "POST",
        cookie,
        body: { platform: "lichess", username: "Alice", max: 5 },
      });
      assert.equal(response.status, 200);
      const body = (await response.json()) as {
        games: Array<{ id: string; playerColor: string }>;
      };
      assert.equal(body.games.length, 1);
      assert.equal(body.games[0]!.id, "lichess:imported");
      assert.equal(body.games[0]!.playerColor, "w");
    } finally {
      globalThis.fetch = originalFetch;
    }
    assert.equal((await request("/api/chess/import", { method: "POST", body: { platform: "lichess", username: "Alice" } })).status, 401);
  });
});
