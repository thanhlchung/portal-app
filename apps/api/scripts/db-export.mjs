#!/usr/bin/env node
/**
 * Logical data export — a portable JSON dump of the application tables.
 *
 * Why this exists: a managed platform's own backup feature may be unavailable on
 * a free plan (Render's export endpoint answers `database is a free tier
 * database`), and the database may be reachable only over a private network.
 * A logical dump through a normal client connection works in both cases, and for
 * a portal-sized dataset it is small enough to read.
 *
 * Schema is deliberately NOT dumped: it is reproducible from the committed
 * Drizzle migrations, which are the source of truth. Only rows travel.
 *
 * Note the connection URL likely requires its client IP to be allowlisted on the
 * database (Render's `ipAllowList: []` means internal-only). Add it, export,
 * revert — do not leave the database open.
 *
 * Usage:
 *   DATABASE_URL=postgres://... node scripts/db-export.mjs out.json
 */
import { writeFileSync } from "node:fs";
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

/** Parents before children, so an import in this order satisfies foreign keys. */
const TABLES = ["user", "session", "account", "verification", "note"];

const outPath = process.argv[2];
if (!outPath) {
  console.error("usage: DATABASE_URL=... node scripts/db-export.mjs <out.json>");
  process.exit(1);
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const client = new pg.Client({
  connectionString: url,
  ssl: sslFor(url),
  connectionTimeoutMillis: 20_000,
});

await client.connect();

const serverVersion = (await client.query("show server_version")).rows[0].server_version;
const databaseName = (await client.query("select current_database() as d")).rows[0].d;

const tables = {};
const counts = {};

for (const table of TABLES) {
  const exists = await client.query(
    "select to_regclass($1) is not null as present",
    [`public."${table}"`],
  );
  if (!exists.rows[0].present) {
    counts[table] = "absent";
    continue;
  }
  const result = await client.query(`select * from "${table}"`);
  tables[table] = result.rows;
  counts[table] = result.rows.length;
}

await client.end();

const dump = {
  exportedAt: new Date().toISOString(),
  source: { databaseName, serverVersion },
  counts,
  tables,
};

writeFileSync(outPath, JSON.stringify(dump, null, 2), { mode: 0o600 });

console.log(`wrote ${outPath}`);
console.log(`source: ${databaseName} (Postgres ${serverVersion})`);
for (const [table, count] of Object.entries(counts)) {
  console.log(`  ${table.padEnd(13)} ${count}`);
}
console.log(
  "\nThis file contains personal data (email addresses) and live session tokens.\n" +
    "Keep it out of version control and delete it once the import is verified.",
);
