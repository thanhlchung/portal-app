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

  it("returns and caches a grounded explanation, then records votes", async () => {
    const previousKey = process.env.EXPLANATION_LLM_API_KEY;
    delete process.env.EXPLANATION_LLM_API_KEY;
    try {
      const cookie = await signIn(`chess-explain-template-${Date.now()}@example.com`);
      const body = {
        puzzleId: "explain-template",
        kind: "idea",
        fen: "rnbqkbnr/pppppppp/8/8/8/5P2/PPPPP1PP/RNBQKBNR b KQkq - 0 1",
        solverColor: "w",
        solution: ["e7e5", "d2d4"],
        theme: "Fork",
      };
      const first = await request("/api/chess/explain", { method: "POST", cookie, body });
      assert.equal(first.status, 200);
      const firstBody = (await first.json()) as {
        key: string;
        explanation: string;
        source: string;
        cached: boolean;
        fallbackReason: string;
        votes: { helpful: number; vote: string | null };
      };
      assert.equal(firstBody.source, "template");
      assert.equal(firstBody.fallbackReason, "no_key");
      assert.equal(firstBody.cached, false);
      assert.match(firstBody.explanation, /Fork/);
      const second = await request("/api/chess/explain", { method: "POST", cookie, body });
      assert.equal(((await second.json()) as { cached: boolean }).cached, true);

      const vote = await request("/api/chess/explain/vote", {
        method: "POST",
        cookie,
        body: { key: firstBody.key, vote: "helpful" },
      });
      assert.equal(vote.status, 200);
      assert.match(vote.headers.get("content-type") ?? "", /json/);
      const votes = (await vote.json()) as { helpful: number; unhelpful: number; vote: string };
      assert.deepEqual(votes, { helpful: 1, unhelpful: 0, vote: "helpful" });

      const other = await signIn(`chess-explain-voter-${Date.now()}@example.com`);
      const otherVote = await request("/api/chess/explain/vote", {
        method: "POST",
        cookie: other,
        body: { key: firstBody.key, vote: "wrong" },
      });
      assert.deepEqual(await otherVote.json(), { helpful: 1, unhelpful: 1, vote: "wrong" });
    } finally {
      if (previousKey === undefined) delete process.env.EXPLANATION_LLM_API_KEY;
      else process.env.EXPLANATION_LLM_API_KEY = previousKey;
    }
  });

  it("uses the LLM when configured, caches the validated answer, and rejects an invented move", async () => {
    const previous = {
      key: process.env.EXPLANATION_LLM_API_KEY,
      baseUrl: process.env.EXPLANATION_LLM_BASE_URL,
      model: process.env.EXPLANATION_LLM_MODEL,
      thinking: process.env.EXPLANATION_LLM_THINKING,
      budget: process.env.EXPLANATION_MONTHLY_BUDGET_USD,
    };
    process.env.EXPLANATION_LLM_API_KEY = "test-key";
    process.env.EXPLANATION_LLM_BASE_URL = "https://llm.example.test/v1";
    process.env.EXPLANATION_LLM_MODEL = "smoke-model";
    process.env.EXPLANATION_LLM_THINKING = "disabled";
    process.env.EXPLANATION_MONTHLY_BUDGET_USD = "5";
    const originalFetch = globalThis.fetch;
    let providerCalls = 0;
    let lastRequestBody = "";
    let nextContent = "The key idea is a fork. The winning line begins with d4.";
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input);
      if (!url.startsWith("https://llm.example.test/v1/chat/completions")) {
        return new Response("unexpected url", { status: 500 });
      }
      providerCalls += 1;
      lastRequestBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: nextContent } }],
          usage: { prompt_tokens: 120, completion_tokens: 18 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;
    try {
      const cookie = await signIn(`chess-explain-llm-${Date.now()}@example.com`);
      const body = {
        puzzleId: "explain-llm",
        kind: "idea",
        fen: "rnbqkbnr/pppppppp/8/8/8/5P2/PPPPP1PP/RNBQKBNR b KQkq - 0 1",
        solverColor: "w",
        solution: ["e7e5", "d2d4"],
        theme: "Fork",
      };
      const first = await request("/api/chess/explain", { method: "POST", cookie, body });
      const firstBody = (await first.json()) as { source: string; model: string; cached: boolean };
      assert.equal(first.status, 200);
      assert.equal(firstBody.source, "llm");
      assert.equal(firstBody.model, "smoke-model");
      assert.equal(firstBody.cached, false);
      await request("/api/chess/explain", { method: "POST", cookie, body });
      assert.equal(providerCalls, 1, "the second request should hit the cache");
      assert.equal(JSON.parse(lastRequestBody).thinking.type, "disabled");

      nextContent = "The key idea is a fork. Play Qh5 now!";
      const invalid = await request("/api/chess/explain", {
        method: "POST",
        cookie,
        body: { ...body, puzzleId: "explain-llm-invalid" },
      });
      const invalidBody = (await invalid.json()) as {
        source: string;
        fallbackReason: string;
        fallbackDetail: string;
      };
      assert.equal(invalid.status, 200);
      assert.equal(invalidBody.source, "template");
      assert.equal(invalidBody.fallbackReason, "invalid_answer");
      assert.equal(invalidBody.fallbackDetail, "ungrounded_moves");
    } finally {
      globalThis.fetch = originalFetch;
      for (const [name, value] of Object.entries({
        EXPLANATION_LLM_API_KEY: previous.key,
        EXPLANATION_LLM_BASE_URL: previous.baseUrl,
        EXPLANATION_LLM_MODEL: previous.model,
        EXPLANATION_LLM_THINKING: previous.thinking,
        EXPLANATION_MONTHLY_BUDGET_USD: previous.budget,
      })) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  it("falls back to the template when the monthly explanation budget is exhausted", async () => {
    const previousKey = process.env.EXPLANATION_LLM_API_KEY;
    const previousBudget = process.env.EXPLANATION_MONTHLY_BUDGET_USD;
    process.env.EXPLANATION_LLM_API_KEY = "test-key";
    process.env.EXPLANATION_LLM_BASE_URL = "https://llm.example.test/v1";
    process.env.EXPLANATION_MONTHLY_BUDGET_USD = "0";
    const originalFetch = globalThis.fetch;
    let providerCalls = 0;
    globalThis.fetch = (async () => {
      providerCalls += 1;
      return new Response("should not be called", { status: 500 });
    }) as typeof fetch;
    try {
      const cookie = await signIn(`chess-explain-budget-${Date.now()}@example.com`);
      const response = await request("/api/chess/explain", {
        method: "POST",
        cookie,
        body: {
          puzzleId: "explain-budget",
          kind: "idea",
          fen: "rnbqkbnr/pppppppp/8/8/8/5P2/PPPPP1PP/RNBQKBNR b KQkq - 0 1",
          solverColor: "w",
          solution: ["e7e5", "d2d4"],
        },
      });
      assert.equal(response.status, 200);
      const body = (await response.json()) as { source: string; fallbackReason: string };
      assert.equal(body.source, "template");
      assert.equal(body.fallbackReason, "budget");
      assert.equal(providerCalls, 0, "an exhausted budget must not call the provider");
    } finally {
      globalThis.fetch = originalFetch;
      if (previousKey === undefined) delete process.env.EXPLANATION_LLM_API_KEY;
      else process.env.EXPLANATION_LLM_API_KEY = previousKey;
      if (previousBudget === undefined) delete process.env.EXPLANATION_MONTHLY_BUDGET_USD;
      else process.env.EXPLANATION_MONTHLY_BUDGET_USD = previousBudget;
    }
  });

  it("reports whether an explanation model is configured", async () => {
    const previous = process.env.EXPLANATION_LLM_API_KEY;
    delete process.env.EXPLANATION_LLM_API_KEY;
    try {
      const response = await request("/api/config");
      assert.equal(response.status, 200);
      const body = (await response.json()) as { explanation: { mode: string; model?: string } };
      assert.equal(body.explanation.mode, "template");
      assert.equal(body.explanation.model, undefined);
    } finally {
      if (previous === undefined) delete process.env.EXPLANATION_LLM_API_KEY;
      else process.env.EXPLANATION_LLM_API_KEY = previous;
    }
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
