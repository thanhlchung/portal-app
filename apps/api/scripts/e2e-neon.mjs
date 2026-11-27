#!/usr/bin/env node
/**
 * End-to-end proof that the API works against the configured database.
 *
 * Runs the real compiled server as a child process, then drives the real HTTP
 * surface: request a code, read it from the server's own log (the console
 * fallback used when no mail provider is configured locally), sign in, and
 * exercise the authenticated routes. Finally it inspects the database directly,
 * so "it worked" is not just an assumption about which backend was used.
 *
 * Usage: node scripts/e2e-neon.mjs
 * Requires: a built dist/ and DATABASE_URL (pooled) in .env/.env.local or env.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import pg from "pg";

// The parent process also needs the env files: the final check connects to the
// database directly, and Neon's tooling writes .env.local at the repo root.
{
  const existing = new Map(Object.entries(process.env));
  const dirs = [];
  let dir = resolve(process.cwd());
  for (let depth = 0; depth < 4; depth++) {
    dirs.unshift(dir);
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const d of dirs) {
    for (const name of [".env", ".env.local"]) {
      try {
        if (existsSync(join(d, name))) process.loadEnvFile(join(d, name));
      } catch {}
    }
  }
  for (const [k, v] of existing) if (v !== undefined) process.env[k] = v;
}

const here = dirname(fileURLToPath(import.meta.url));
const apiDir = join(here, "..");
const PORT = Number(process.env.E2E_PORT ?? 8899);
const BASE = `http://127.0.0.1:${PORT}`;

// No mail provider in this run: the code is printed to the server's stdout, which
// this script parses. That is the dev fallback, unchanged from local development.
const child = spawn(process.execPath, ["dist/server.js"], {
  cwd: apiDir,
  env: {
    ...process.env,
    PORT: String(PORT),
    NODE_ENV: "development",
    RESEND_API_KEY: "",
    MAIL_FROM: "",
    BETTER_AUTH_URL: BASE,
    // Better Auth rejects state-changing requests whose Origin is missing or not
    // trusted (MISSING_OR_NULL_ORIGIN). A browser always sends Origin; this test
    // client must imitate one, and the origin must be trusted by the server.
    TRUSTED_ORIGINS: BASE,
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? "e2e-only-secret-0123456789abcdef0123456789",
    RUN_MIGRATIONS_ON_BOOT: "0",
  },
  stdio: ["ignore", "pipe", "pipe"],
});

let stdout = "";
let stderr = "";
child.stdout.on("data", (chunk) => {
  stdout += chunk.toString();
});
child.stderr.on("data", (chunk) => {
  stderr += chunk.toString();
});

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  return ok;
}

async function waitForHealth(timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BASE}/api/health`);
      if (response.ok) return response;
    } catch {
      // not up yet
    }
    await sleep(250);
  }
  throw new Error(`server did not become healthy\n--- stdout ---\n${stdout}\n--- stderr ---\n${stderr}`);
}

async function waitForCode(email, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // The dev OTP block prints the address and the code on separate lines.
    const blockRe = new RegExp(`to:\\s+${email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s\\S]{0,200}?code:\\s+(\\d{6})`);
    const match = blockRe.exec(stdout);
    if (match) return match[1];
    await sleep(200);
  }
  throw new Error(`no code observed in server output for ${email}\n${stdout}`);
}

function cookieHeader(response) {
  const raw = response.headers.getSetCookie?.() ?? [];
  return raw.map((c) => c.split(";")[0]).join("; ");
}

const email = `e2e-${Date.now()}@example.com`;
let exitCode = 0;

try {
  const health = await waitForHealth();
  check("GET /api/health responds", health.ok, `status ${health.status}`);
  const config = await (await fetch(`${BASE}/api/config`)).json();
  check("GET /api/config reports mail mode", typeof config.mailDelivery === "string", JSON.stringify(config));

  const guarded = await fetch(`${BASE}/api/notes`);
  check("GET /api/notes without a session is rejected", guarded.status === 401, `status ${guarded.status}`);

  const sent = await fetch(`${BASE}/api/auth/email-otp/send-verification-otp`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify({ email, type: "sign-in" }),
  });
  const sendBody = await sent.text();
  check(
    "POST send-verification-otp accepted",
    sent.status === 200,
    `status ${sent.status}${sent.status === 200 ? "" : ` body=${sendBody.slice(0, 300)}`}`,
  );

  const code = await waitForCode(email);
  check("code was generated and delivered to the log", /^\d{6}$/.test(code), `${code.length} digits`);

  const signIn = await fetch(`${BASE}/api/auth/sign-in/email-otp`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify({ email, otp: code, name: "E2E" }),
  });
  const cookie = cookieHeader(signIn);
  check("POST sign-in/email-otp issues a session", signIn.ok && cookie.length > 0, `status ${signIn.status}`);

  const bad = await fetch(`${BASE}/api/auth/sign-in/email-otp`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify({ email, otp: "000000" }),
  });
  check("a wrong code is rejected", bad.status === 400, `status ${bad.status}`);

  const me = await (await fetch(`${BASE}/api/me`, { headers: { cookie } })).json();
  check("GET /api/me returns the signed-in user", me?.user?.email === email, me?.user?.email ?? "none");

  const created = await fetch(`${BASE}/api/notes`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE, cookie },
    body: JSON.stringify({ title: "E2E note against Neon" }),
  });
  const createdBody = await created.json();
  check("POST /api/notes creates a row", created.status === 201 && Boolean(createdBody?.note?.id), `status ${created.status}`);

  const listed = await (await fetch(`${BASE}/api/notes`, { headers: { cookie } })).json();
  check("GET /api/notes returns it", listed?.notes?.length === 1, `${listed?.notes?.length ?? 0} note(s)`);

  const patched = await fetch(`${BASE}/api/notes/${createdBody.note.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", origin: BASE, cookie },
    body: JSON.stringify({ title: "E2E note, edited" }),
  });
  check("PATCH /api/notes/:id updates it", patched.status === 200, `status ${patched.status}`);

  const blank = await fetch(`${BASE}/api/notes`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE, cookie },
    body: JSON.stringify({ title: "   " }),
  });
  check("blank titles are rejected", blank.status === 400, `status ${blank.status}`);

  // Prove it landed in the configured database, not somewhere incidental.
  const dbUrl = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (dbUrl) {
    const client = new pg.Client({
      connectionString: dbUrl,
      ssl: /localhost|127\.0\.0\.1/.test(dbUrl) ? false : { rejectUnauthorized: false },
      connectionTimeoutMillis: 15_000,
    });
    await client.connect();
    const host = (await client.query("select current_database() as db, inet_server_addr() as addr")).rows[0];
    const counts = await client.query(
      `select
         (select count(*)::int from "user" where email = $1) as users,
         (select count(*)::int from "note" n join "user" u on u.id = n."userId" where u.email = $1) as notes,
         (select count(*)::int from "session" s join "user" u on u.id = s."userId" where u.email = $1) as sessions`,
      [email],
    );
    const row = counts.rows[0];
    check(
      "database contains the sign-in, session and note",
      row.users === 1 && row.notes === 1 && row.sessions >= 1,
      `${host.db}: users=${row.users} sessions=${row.sessions} notes=${row.notes}`,
    );

    // Clean up so repeated runs do not accumulate test accounts.
    await client.query(`delete from "user" where email = $1`, [email]);
    const after = await client.query(`select count(*)::int as c from "user" where email = $1`, [email]);
    check("test account cleaned up", after.rows[0].c === 0);
    await client.end();
  } else {
    check("database URL available for direct verification", false, "DATABASE_URL not set");
  }
} catch (error) {
  console.log(`FAIL  ${error.message}`);
  exitCode = 1;
} finally {
  child.kill("SIGTERM");
  await sleep(500);
  child.kill("SIGKILL");
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed > 0 ? 1 : exitCode);
