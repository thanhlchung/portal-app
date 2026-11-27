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
import { readFileSync } from "node:fs";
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

/** Parents before children. */
const TABLES = ["user", "session", "account", "verification", "note"];
/** Deletion order is the reverse. */
const DELETE_ORDER = [...TABLES].reverse();

const inPath = process.argv[2];
if (!inPath) {
  console.error("usage: DATABASE_URL=... node scripts/db-import.mjs <dump.json>");
  process.exit(1);
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const dump = JSON.parse(readFileSync(inPath, "utf8"));
if (!dump.tables) {
  console.error("this does not look like a dump produced by db-export.mjs");
  process.exit(1);
}

const client = new pg.Client({
  connectionString: url,
  ssl: sslFor(url),
  connectionTimeoutMillis: 20_000,
});

await client.connect();

// Fail before touching anything if the schema is missing.
for (const table of TABLES) {
  if (dump.tables[table] === undefined) continue;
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
