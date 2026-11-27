/**
 * Local environment bootstrap.
 *
 * Node has read `.env`-style files natively since 21.7 (`process.loadEnvFile`),
 * so this needs no dependency. Three rules matter here:
 *
 * 1. **The real environment always wins.** Values already present in
 *    `process.env` are restored after loading, so a stray local file can never
 *    override what the platform injected. On Render these files do not exist and
 *    this is a no-op.
 * 2. **Search upwards.** Tooling writes these files at the repository root (Neon's
 *    `neon deploy` puts them there), while this process runs from `apps/api`.
 *    Looking only at the CWD silently misses them and the app falls back to
 *    embedded Postgres — which looks like a successful run against the wrong
 *    database.
 * 3. **Nearer files win.** Files are loaded root-most first, so `.env.local`
 *    beside the package beats `.env` at the root.
 */
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const FILE_NAMES = [".env", ".env.local"];
const MAX_DEPTH = 4;

/** Directories from the filesystem root down to the CWD, nearest last. */
function searchPath(): string[] {
  const dirs: string[] = [];
  let current = resolve(process.cwd());
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    dirs.unshift(current);
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return dirs;
}

function loadLocalEnv(): void {
  const existing = new Map(Object.entries(process.env));

  for (const dir of searchPath()) {
    for (const name of FILE_NAMES) {
      const file = join(dir, name);
      if (!existsSync(file)) continue;
      try {
        process.loadEnvFile(file);
      } catch {
        // A malformed file should not stop the process booting with the
        // environment the platform supplied.
      }
    }
  }

  for (const [key, value] of existing) {
    if (value !== undefined) process.env[key] = value;
  }
}

loadLocalEnv();

/**
 * Connection URL for schema work.
 *
 * Neon issues two URLs for one database: the pooled one (`-pooler`, PgBouncer in
 * transaction mode) for application traffic, and the direct one for anything
 * that needs session state. Migrations, dumps and restores belong on the direct
 * URL — through the pooler they fail in ways that never mention pooling, such as
 * a `SET` that does not outlive its transaction.
 */
export function directDatabaseUrl(): string | undefined {
  return process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
}

/** Connection URL for the API's request path: pooled when available. */
export function pooledDatabaseUrl(): string | undefined {
  return process.env.DATABASE_URL;
}

/** Where the loaded configuration came from, for boot logs. */
export function databaseSummary(): string {
  const url = process.env.DATABASE_URL;
  if (!url) return "embedded PGlite (no DATABASE_URL)";
  const host = /@([^/:]+)/.exec(url)?.[1] ?? "unknown-host";
  const pooled = /-pooler/.test(host);
  return host + (pooled ? " (pooled)" : " (direct)");
}
