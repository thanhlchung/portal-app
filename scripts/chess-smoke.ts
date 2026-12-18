/**
 * Browser smoke for the chess trainer inside the portal.
 *
 * It starts its own API (embedded PGlite, real Better Auth routes) and a PWA dev
 * server, signs in through the real portal UI, opens /utilities/chess in its
 * frame, skips placement, changes a setting, verifies the portal stored it, and
 * signs out to prove the chess cache is cleared. The OTP is captured through the
 * mail observer, not written to a file.
 *
 * Requires a system Chromium (or CHROMIUM_PATH), like the other portal checks.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";

if (process.platform === "android") {
  Object.defineProperty(process, "platform", { value: "linux" });
}

const { chromium } = await import("playwright-core");
const { serve } = await import("@hono/node-server");

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pwaPort = Number(process.env.CHESS_SMOKE_PWA_PORT ?? 5190);
const apiPort = Number(process.env.CHESS_SMOKE_API_PORT ?? 8799);
const pwaUrl = `http://127.0.0.1:${pwaPort}`;
const apiUrl = `http://127.0.0.1:${apiPort}`;
const dataDir = mkdtempSync(path.join(tmpdir(), "portal-chess-smoke-"));

// Must be set before importing the API: env.ts preserves existing values and
// must not pick up a .env.local pointing at a real Neon database.
process.env.PGLITE_DIR = dataDir;
process.env.DATABASE_URL = "";
process.env.DATABASE_URL_UNPOOLED = "";
process.env.BETTER_AUTH_URL = apiUrl;
process.env.TRUSTED_ORIGINS = pwaUrl;
process.env.BETTER_AUTH_SECRET = "portal-chess-smoke-secret-0123456789";

const { app } = await import("../apps/api/src/app.js");
const { getDb, closeDb } = await import("../apps/api/src/db/index.js");
const { runMigrations } = await import("../apps/api/src/db/migrate.js");
const { observeOtpSends } = await import("../apps/api/src/mail.js");

const sentCodes = new Map<string, string>();
observeOtpSends((email, code) => sentCodes.set(email, code));
await runMigrations();
const server = serve({ fetch: app.fetch, port: apiPort, hostname: "127.0.0.1" });

const pwa: ChildProcess = spawn(
  "pnpm",
  ["--filter", "@portal/pwa", "exec", "vite", "--port", String(pwaPort), "--host", "127.0.0.1"],
  {
    cwd: repoRoot,
    env: { ...process.env, API_ORIGIN: apiUrl },
    stdio: "ignore",
    detached: true,
  },
);

async function waitForHttp(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // The dev server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const chromiumPath = [
  process.env.CHROMIUM_PATH,
  "/data/data/com.termux/files/usr/bin/chromium-browser",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
].find((candidate) => candidate && existsSync(candidate));
if (!chromiumPath) throw new Error("No Chromium found. Set CHROMIUM_PATH.");

let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  await waitForHttp(`${apiUrl}/api/health`, 30_000);
  await waitForHttp(pwaUrl, 60_000);
  browser = await chromium.launch({
    executablePath: chromiumPath,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  const email = `chess-smoke-${Date.now()}@example.com`;
  await page.goto(pwaUrl, { waitUntil: "networkidle" });
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await page.getByLabel("Six digit sign-in code").waitFor({ timeout: 20_000 });
  const code = sentCodes.get(email);
  assert.ok(code, "the mail observer did not see an OTP");
  await page.getByLabel("Six digit sign-in code").fill(code);
  await page.getByRole("button", { name: "Log out" }).waitFor({ timeout: 30_000 });

  await page.goto(`${pwaUrl}/utilities/chess`, { waitUntil: "networkidle" });
  const frame = page.frameLocator("iframe.chess-frame");
  await frame.getByRole("heading", { name: /See the pattern/ }).waitFor({ timeout: 30_000 });
  await frame.getByRole("button", { name: /Skip/ }).click();
  await frame.getByRole("heading", { name: "Your move" }).waitFor({ timeout: 30_000 });

  await frame.getByRole("link", { name: "Settings" }).click();
  await frame.getByRole("heading", { name: "Settings" }).waitFor();
  await frame.getByRole("switch", { name: "Sound" }).click();
  await frame.getByRole("tab", { name: "Data" }).click();
  await frame.getByRole("button", { name: "Sync now" }).click();
  let saved = false;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const result = (await page.evaluate(async () => {
      const response = await fetch("/api/chess/profile", { cache: "no-store" });
      return { status: response.status, body: await response.json() };
    })) as { status: number; body: { profile?: { settings?: { sound?: boolean } } } };
    if (result.status === 200 && result.body.profile?.settings?.sound === false) {
      saved = true;
      break;
    }
    await page.waitForTimeout(100);
  }
  assert.equal(saved, true, "the changed setting did not sync to the portal");

  // Import is normally fetched by the portal API; this smoke fixes the provider
  // response so it exercises the real UI, Stockfish worker and profile sync.
  const pgn = '[TimeControl "60"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
  await page.route("**/api/chess/import", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        platform: "lichess",
        username: "Alice",
        fetchedAt: new Date().toISOString(),
        games: [
          {
            id: "lichess:smoke",
            platform: "lichess",
            username: "Alice",
            pgn,
            playerColor: "w",
            result: "loss",
            url: "https://lichess.org/smoke",
            playedAt: new Date().toISOString(),
            timeControl: "blitz",
            playerRating: 1500,
            opponent: "Bob",
          },
        ],
      }),
    }),
  );
  await frame.getByRole("tab", { name: "Games" }).click();
  await frame.getByLabel("Public username").first().fill("Alice");
  await frame.getByRole("button", { name: "Import Lichess games" }).click();
  await frame.getByText(/Queued 1 recent game/).waitFor({ timeout: 20_000 });
  await frame.getByText(/1 of 1 games analyzed/).waitFor({ timeout: 120_000 });
  await frame.getByText(/1 personal puzzle/).waitFor({ timeout: 10_000 });
  await frame.getByRole("link", { name: "Train" }).click();
  await frame.getByRole("button", { name: /Training mode:/ }).click();
  const personal = frame.getByRole("button", { name: /Personal puzzles:/ });
  await personal.waitFor({ timeout: 10_000 });
  assert.equal(await personal.isDisabled(), false);
  await personal.click();
  await frame.getByRole("heading", { name: "Your move" }).waitFor({ timeout: 30_000 });

  await page.getByRole("button", { name: "Log out" }).click();
  await page.getByLabel("Email address").waitFor({ timeout: 20_000 });
  const keys = await page.evaluate(() =>
    Object.keys(localStorage).filter((key) => key.startsWith("chess-tactics:")),
  );
  assert.deepEqual(keys, [], "chess local data survived portal sign-out");
  assert.deepEqual(errors, [], "the browser reported an uncaught error");
  console.log("portal chess smoke passed: sign-in, embedded trainer, sync, import/analysis, personal mode and sign-out cleanup");
} finally {
  await browser?.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (pwa.pid) {
    try {
      process.kill(-pwa.pid, "SIGTERM");
    } catch {
      pwa.kill("SIGTERM");
    }
  }
  await closeDb();
  rmSync(dataDir, { recursive: true, force: true });
}
