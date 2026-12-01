import { sql } from "drizzle-orm";
import { getDb, schema } from "./db/index.js";

/**
 * Usage accounting: how often each account uses the portal, and when last.
 *
 * A "use" is a **visit** — the first authenticated request after at least
 * `VISIT_WINDOW_MS` of quiet — not every request. Counting requests would make
 * the number meaningless (the app polls several endpoints per screen), and
 * counting `session` rows would under-report, because Better Auth deletes a
 * session on sign-out.
 *
 * The window is enforced from memory first and Postgres second: the common case
 * is "this user made another request two seconds after the last one", and
 * answering that from a `Map` costs no query on a free instance.
 */

/** How long a run of requests counts as one visit. */
export const VISIT_WINDOW_MS = 30 * 60 * 1000;

/** userId -> ms timestamp of the request we last counted. Process-local on purpose. */
const lastCounted = new Map<string, number>();

/** Visible for tests: forget a user's window, or all of them. */
export function resetUsageWindow(userId?: string): void {
  if (userId === undefined) lastCounted.clear();
  else lastCounted.delete(userId);
}

/**
 * Record that `userId` used the portal, unless it is still the same visit.
 *
 * Deliberately cheap and fire-and-forget: a statistics write must never fail a
 * request, so the caller awaits it inside a `try` and logs a failure instead of
 * propagating it. A process restart only loses the window, which at worst
 * counts one extra visit.
 */
export async function recordUse(userId: string, now = Date.now()): Promise<boolean> {
  const previous = lastCounted.get(userId);
  if (previous !== undefined && now - previous < VISIT_WINDOW_MS) return false;
  lastCounted.set(userId, now);

  const at = new Date(now);
  const db = await getDb();
  await db
    .insert(schema.userUsage)
    .values({ userId, useCount: 1, firstUsedAt: at, lastUsedAt: at })
    .onConflictDoUpdate({
      target: schema.userUsage.userId,
      set: {
        useCount: sql`${schema.userUsage.useCount} + 1`,
        lastUsedAt: at,
      },
    });
  return true;
}
