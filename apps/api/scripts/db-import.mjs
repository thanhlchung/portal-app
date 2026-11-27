#!/usr/bin/env node
/**
 * Logical data import — the other half of scripts/db-export.mjs.
 *
 * Prerequisites, in this order:
 *   1. The target database must already have the schema. Let the API's boot
 *      migrations create it (RUN_MIGRATIONS_ON_BOOT=1), or run `pnpm db:migrate`.
 *      Importing into an empty database fails loudly, which is the intent.
 *   2. `BETTER_AUTH_SECRET` must be unchanged if you want imported sessions to
 *      stay valid — session tokens are hashed per that secret.
 *
 * Rows are inserted with `json_populate_recordset`, which casts JSON straight to
 * the table's row type. That avoids hand-writing a converter per column and gets
 * timestamps, UUIDs and booleans right by construction.
 *
 * Existing rows are deleted first (children before parents), so re-running the
 * import converges rather than duplicating.
 *
 * Usage:
 *   DATABASE_URL=postgres://... node scripts/db-import.mjs dump.json
 */
import { existsSync, readFileSync } from "node:fs";
import pg from "pg";

/**
 * TLS decision for a one-off admin script.
 *
 * Managed providers require TLS but do not always put `sslmode` in the URL they
 * hand out (Render's external URL does not). So: honour an explicit mode, and
 * otherwise assume TLS for anything that is not localhost. Certificate
 * verification is relaxed because this runs against a fresh, short-lived
 * connection whose only job is to copy rows.
 */
function sslFor(url) {
  const mode = /[?&]sslmode=([a-z-]+)/i.exec(url)?.[1]?.toLowerCase();
  if (mode === "disable") return false;
  if (mode) return { rejectUnauthorized: false };
  return /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false };
}

/**
 * Insertion order must satisfy foreign keys, so it is derived from the actual FK
 * graph rather than hand-maintained — a hand-written list goes stale the moment
 * someone adds a table with a reference.
 */
async function insertionOrder(client, tables) {
  const fks = await client.query(
    `select c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent
       from pg_constraint c
       join pg_class t on t.oid = c.conrelid
       join pg_namespace n on n.oid = t.relnamespace
      where c.contype = 'f' and n.nspname = 'public'`,
  );

  const edges = fks.rows.map((r) => ({ child: r.child.replace(/^public\.|"/g, ""), parent: r.parent.replace(/^public\.|"/g, "") }));
  const present = new Set(tables);
  const deps = new Map(tables.map((t) => [t, new Set()]));
  for (const { child, parent } of edges) {
    if (present.has(child) && present.has(parent) && child !== parent) deps.get(child).add(parent);
  }

  const order = [];
  const seen = new Set();
  const visit = (table, stack = new Set()) => {
    if (seen.has(table) || stack.has(table)) return;
    stack.add(table);
    for (const dep of deps.get(table) ?? []) visit(dep, stack);
    stack.delete(table);
    seen.add(table);
    order.push(table);
  };
  for (const table of tables) visit(table);
  return order;
}

async function applicationTables(client) {
  const result = await client.query(
    `select tablename from pg_tables where schemaname = 'public' order by tablename`,
  );
  return result.rows.map((r) => r.tablename);
}

const inPath = process.argv[2];
if (!inPath) {
  console.error("usage: DATABASE_URL=... node scripts/db-import.mjs <dump.json>");
  process.exit(1);
}

// Load .env / .env.local, searching upwards: tooling writes them at the repo
// root while these scripts run from apps/api. The real environment still wins,
// and the direct (unpooled) URL is preferred — dumps and imports are
// session-level work and must not go through PgBouncer.
{
  const { dirname, join, resolve } = await import("node:path");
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
const databaseUrl = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;

const dump = JSON.parse(readFileSync(inPath, "utf8"));
if (!dump.tables) {
  console.error("this does not look like a dump produced by db-export.mjs");
  process.exit(1);
}

const client = new pg.Client({
  connectionString: databaseUrl,
  ssl: sslFor(databaseUrl),
  connectionTimeoutMillis: 20_000,
});

await client.connect();

const TABLES = await insertionOrder(client, await applicationTables(client));
const DELETE_ORDER = [...TABLES].reverse();

// Fail before touching anything if the schema is missing.
for (const table of Object.keys(dump.tables)) {
  const exists = await client.query(
    "select to_regclass($1) is not null as present",
    [`public."${table}"`],
  );
  if (!exists.rows[0].present) {
    console.error(`target is missing table "${table}" — run migrations first`);
    await client.end();
    process.exit(1);
  }
}

await client.query("begin");
try {
  for (const table of DELETE_ORDER) {
    if (dump.tables[table] !== undefined) await client.query(`delete from "${table}"`);
  }

  for (const table of TABLES) {
    const rows = dump.tables[table];
    if (!rows) continue;
    if (rows.length === 0) {
      console.log(`  ${table.padEnd(13)} 0 rows (skipped)`);
      continue;
    }
    const inserted = await client.query(
      `insert into "${table}"
       select * from json_populate_recordset(null::"${table}", $1::json)`,
      [JSON.stringify(rows)],
    );
    console.log(`  ${table.padEnd(13)} ${inserted.rowCount} rows`);
  }

  await client.query("commit");
} catch (error) {
  await client.query("rollback");
  console.error("import failed, rolled back:", error.message);
  await client.end();
  process.exit(1);
}

// Verify by counting, rather than trusting the row counts above.
console.log("\nverification:");
let mismatch = false;
for (const table of TABLES) {
  if (dump.tables[table] === undefined) continue;
  const actual = await client.query(`select count(*)::int as c from "${table}"`);
  const expected = dump.tables[table].length;
  const ok = actual.rows[0].c === expected;
  if (!ok) mismatch = true;
  console.log(`  ${table.padEnd(13)} expected ${expected}, found ${actual.rows[0].c} ${ok ? "ok" : "MISMATCH"}`);
}

await client.end();
if (mismatch) process.exit(2);
console.log("\nimport verified");
