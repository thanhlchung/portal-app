import { zValidator } from "@hono/zod-validator";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { getDb, schema } from "../db/index.js";
import { ChessImportError, importChessGames } from "../chess-import.js";
import type { AppEnv } from "../types.js";

/**
 * Transport-level shape of the trainer's one JSON document. The client remains
 * the owner of the rich profile schema; this rejects junk before it reaches
 * JSONB and makes the body visible to `hc<AppType>`.
 */
const ratingSchema = z.object({
  rating: z.number(),
  deviation: z.number(),
  volatility: z.number(),
});

const profileSchema = z
  .object({
    version: z.literal(1),
    createdAt: z.string(),
    rating: ratingSchema,
    themeRatings: z.record(z.string(), ratingSchema),
    attempts: z.array(z.object({ puzzleId: z.string() }).passthrough()),
    reviews: z.array(z.object({ puzzleId: z.string() }).passthrough()).optional(),
    settings: z
      .object({
        sound: z.boolean(),
        boardTheme: z.string(),
        repeatDays: z.number(),
        timeLimitSec: z.number(),
        attemptsPerPuzzle: z.number(),
        showLegalMoves: z.boolean(),
        trainingMode: z.string(),
        weakThemeShare: z.number().min(0).max(1).optional(),
      })
      .passthrough(),
    placement: z
      .object({
        status: z.enum(["pending", "active", "done", "skipped"]),
        step: z.number(),
      })
      .passthrough(),
    // Imported-game data is optional so existing profiles remain valid. The
    // browser owns the richer schema; these bounds stop unbounded JSONB.
    imports: z
      .object({
        accounts: z
          .array(
            z.object({
              platform: z.enum(["lichess", "chess.com"]),
              username: z.string().min(1).max(40),
              linkedAt: z.string(),
              lastImportedAt: z.string().optional(),
            }),
          )
          .max(20)
          .optional(),
        games: z
          .array(
            z
              .object({
                id: z.string().max(200),
                platform: z.enum(["lichess", "chess.com"]),
                username: z.string().max(40),
                pgn: z.string().max(1_000_000),
                playerColor: z.enum(["w", "b"]),
                result: z.enum(["win", "loss", "draw"]),
                status: z.enum(["queued", "analyzing", "done", "error"]),
                url: z.string().max(500).optional(),
              })
              .passthrough(),
          )
          .max(120)
          .optional(),
        puzzles: z
          .array(
            z
              .object({
                id: z.string().max(300),
                fen: z.string().max(200),
                moves: z.array(z.string().max(10)).max(40),
                rating: z.number(),
                ratingDeviation: z.number(),
                popularity: z.number(),
                themes: z.array(z.string().max(60)).max(20),
                personal: z.object({}).passthrough(),
              })
              .passthrough(),
          )
          .max(500)
          .optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export const putChessProfileBody = z.object({ profile: profileSchema });

export const importGamesBody = z.object({
  platform: z.enum(["lichess", "chess.com"]),
  username: z.string().trim().min(1).max(40),
  max: z.number().int().min(1).max(100).optional(),
});

const json = <T extends z.ZodType>(schema: T) =>
  zValidator("json", schema, (result, c) => {
    if (!result.success) {
      return c.json({ error: "invalid_body", issues: result.error.issues }, 400);
    }
  });

/**
 * The trainer's persisted resource, mounted under /api/chess. Every query is
 * scoped by the session user id; there is no profile id in the URL to guess.
 */
export const chessRoutes = new Hono<AppEnv>()
  .get("/profile", async (c) => {
    const user = c.get("user");
    const db = await getDb();
    const [row] = await db
      .select({ data: schema.chessProfile.data, updatedAt: schema.chessProfile.updatedAt })
      .from(schema.chessProfile)
      .where(eq(schema.chessProfile.userId, user.id))
      .limit(1);
    return c.json({
      profile: row?.data ?? null,
      updatedAt: row?.updatedAt.toISOString() ?? null,
    });
  })

  .put("/profile", json(putChessProfileBody), async (c) => {
    const user = c.get("user");
    const { profile } = c.req.valid("json");
    const db = await getDb();
    const now = new Date();
    const data = profile as Record<string, unknown>;
    await db
      .insert(schema.chessProfile)
      .values({ userId: user.id, data, updatedAt: now })
      .onConflictDoUpdate({
        target: schema.chessProfile.userId,
        set: { data, updatedAt: now },
      });
    return c.json({ profile: data, updatedAt: now.toISOString() });
  })

  .delete("/profile", async (c) => {
    const user = c.get("user");
    const db = await getDb();
    await db.delete(schema.chessProfile).where(eq(schema.chessProfile.userId, user.id));
    return c.body(null, 204);
  })

  .post("/import", json(importGamesBody), async (c) => {
    const { platform, username, max } = c.req.valid("json");
    try {
      const result = await importChessGames(platform, username, max ?? 100);
      return c.json(result);
    } catch (error) {
      if (error instanceof ChessImportError) {
        return c.json({ error: error.code, message: error.message }, error.status as 400 | 404 | 429 | 502);
      }
      throw error;
    }
  });
