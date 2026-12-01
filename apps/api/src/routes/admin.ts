import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { isAdminEmail } from "../admin.js";
import { getDb, schema } from "../db/index.js";
import type { AppEnv } from "../types.js";

/**
 * The portal's management API. Admin only, and it says so once, at the door.
 *
 * Non-admins get **`404`, not `403`**: the route must not confirm that a
 * management surface exists to someone who cannot use it, which is the same
 * reasoning the share routes use for another account's id. The client's menu
 * item is separate — it hangs off `/api/me`'s `isAdmin` — so hiding the UI and
 * refusing the data can never disagree.
 */

/** One row of the usage list. Ordered newest-first by the server; the client re-sorts. */
export interface AdminUserRow {
  email: string;
  name: string;
  useCount: number;
  firstUsedAt: string;
  lastUsedAt: string;
  isAdmin: boolean;
}

export const adminRoutes = new Hono<AppEnv>()
  /** Everyone who has used the portal, with their visit count and last visit. */
  .get("/users", async (c) => {
    const user = c.get("user");
    if (!isAdminEmail(user.email)) return c.json({ error: "not_found" }, 404);

    const db = await getDb();
    // An inner join: a row exists only for accounts that have actually used the
    // portal, which is exactly the list being asked for.
    const rows = await db
      .select({
        email: schema.user.email,
        name: schema.user.name,
        useCount: schema.userUsage.useCount,
        firstUsedAt: schema.userUsage.firstUsedAt,
        lastUsedAt: schema.userUsage.lastUsedAt,
      })
      .from(schema.userUsage)
      .innerJoin(schema.user, eq(schema.user.id, schema.userUsage.userId))
      .orderBy(desc(schema.userUsage.lastUsedAt));

    const users: AdminUserRow[] = rows.map((row) => ({
      email: row.email,
      name: row.name,
      useCount: row.useCount,
      firstUsedAt: row.firstUsedAt.toISOString(),
      lastUsedAt: row.lastUsedAt.toISOString(),
      isAdmin: isAdminEmail(row.email),
    }));
    return c.json({ users });
  });
