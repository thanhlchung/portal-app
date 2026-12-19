import { zValidator } from "@hono/zod-validator";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { getDb, schema } from "../db/index.js";
import { ChessImportError, importChessGames } from "../chess-import.js";
import {
  ChessExplanationError,
  EXPLANATION_PROMPT_VERSION,
  buildExplanationContext,
  buildExplanationMessages,
  buildTemplateExplanation,
  callExplanationLlm,
  checkExplanation,
  estimateInputTokens,
  explanationCacheKey,
  explanationCostMicros,
  llmConfigFromEnv,
  llmConfigured,
  maxExplanationCostMicros,
  type ExplanationFallbackReason,
  type ExplanationSource,
} from "../chess-explain.js";
import {
  explanationVotes,
  findExplanation,
  reserveExplanationBudget,
  saveExplanation,
  settleExplanationBudget,
  usageMonth,
  voteExplanation,
} from "../chess-explanations.js";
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

export const explainBody = z.object({
  puzzleId: z.string().min(1).max(300),
  kind: z.enum(["idea", "wrong"]),
  fen: z.string().min(1).max(240),
  solverColor: z.enum(["w", "b"]),
  solution: z.array(z.string().max(10)).min(2).max(40),
  wrongMove: z.string().max(20).optional(),
  wrongFen: z.string().max(240).optional(),
  bestLine: z.array(z.string().max(10)).max(64).optional(),
  refutation: z.array(z.string().max(10)).max(64).optional(),
  bestEvalCp: z.number().finite().optional(),
  wrongEvalCp: z.number().finite().optional(),
  theme: z.string().max(80).optional(),
});

export const explanationVoteBody = z.object({
  key: z.string().min(1).max(100),
  vote: z.enum(["helpful", "wrong"]),
});

const explanationRateWindows = new Map<string, number[]>();
function allowExplanation(userId: string, limit: number): boolean {
  const now = Date.now();
  const recent = (explanationRateWindows.get(userId) ?? []).filter((at) => now - at < 60_000);
  if (recent.length >= limit) {
    explanationRateWindows.set(userId, recent);
    return false;
  }
  recent.push(now);
  explanationRateWindows.set(userId, recent);
  return true;
}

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

  .post("/explain", json(explainBody), async (c) => {
    const user = c.get("user");
    const config = llmConfigFromEnv();
    if (!allowExplanation(user.id, config.rateLimitPerMinute)) {
      return c.json({ error: "rate_limited", message: "Too many explanation requests. Try again shortly." }, 429);
    }
    let context;
    try {
      context = buildExplanationContext(c.req.valid("json"));
    } catch (error) {
      if (error instanceof ChessExplanationError) {
        return c.json({ error: error.code, message: error.message }, error.status as 400);
      }
      throw error;
    }

    const llm = llmConfigured(config);
    const model = llm ? config.model : "template";
    const key = explanationCacheKey(context, model);
    const cached = await findExplanation(key);
    if (cached) {
      return c.json({
        key,
        explanation: cached.explanation,
        source: cached.source,
        model: cached.model,
        cached: true,
        ...(cached.source === "template" ? { fallbackReason: "no_key" as const } : {}),
        votes: await explanationVotes(key, user.id),
      });
    }

    let explanation = buildTemplateExplanation(context);
    let source: ExplanationSource = "template";
    let responseModel: string | null = null;
    let inputTokens = 0;
    let outputTokens = 0;
    let shouldCache = true;
    let fallbackReason: ExplanationFallbackReason | null = null;
    let fallbackDetail: string | null = null;

    if (llm) {
      const messages = buildExplanationMessages(context);
      const promptTokens = estimateInputTokens(messages.system + messages.user);
      const reservedMicros = maxExplanationCostMicros(promptTokens, config);
      const budgetMicros = Math.round(config.budgetUsd * 1_000_000);
      const month = usageMonth();
      const reserved = await reserveExplanationBudget(month, reservedMicros, budgetMicros);
      if (!reserved) {
        fallbackReason = "budget";
        shouldCache = false;
      } else {
        try {
          const result = await callExplanationLlm(context, config);
          inputTokens = result.inputTokens;
          outputTokens = result.outputTokens;
          const actualMicros = explanationCostMicros(inputTokens, outputTokens, config);
          await settleExplanationBudget(
            month,
            reservedMicros,
            actualMicros,
            inputTokens,
            outputTokens,
            true,
          );
          const check = checkExplanation(result.explanation, context);
          if (check.ok) {
            explanation = result.explanation;
            source = "llm";
            responseModel = config.model;
          } else {
            // Keep the deterministic template. Do not poison the cache with an
            // ungrounded model answer; the next request may retry.
            fallbackReason = "invalid_answer";
            fallbackDetail = check.reason ?? "ungrounded_moves";
            console.warn("explanation answer rejected", {
              reason: check.reason,
              length: check.length,
              sentences: check.sentences,
              invalidMoves: check.invalidMoves,
              preview: check.preview,
            });
            shouldCache = false;
          }
        } catch (error) {
          fallbackReason = "provider_error";
          console.error("explanation provider failed", error);
          await settleExplanationBudget(month, reservedMicros, 0, 0, 0, false);
          shouldCache = false;
        }
      }
    } else {
      fallbackReason = "no_key";
    }

    if (shouldCache) {
      await saveExplanation({
        key,
        puzzleId: context.puzzleId,
        kind: context.kind,
        ...(context.wrongMoveSan ? { wrongMove: context.wrongMoveSan } : {}),
        promptVersion: EXPLANATION_PROMPT_VERSION,
        explanation,
        source,
        model: source === "llm" ? responseModel : null,
        inputTokens,
        outputTokens,
      });
    }

    return c.json({
      key,
      explanation,
      source,
      model: responseModel,
      cached: false,
      ...(fallbackReason ? { fallbackReason } : {}),
      ...(fallbackDetail ? { fallbackDetail } : {}),
      votes: await explanationVotes(key, user.id),
    });
  })

  .post("/explain/vote", json(explanationVoteBody), async (c) => {
    const user = c.get("user");
    const { key, vote } = c.req.valid("json");
    try {
      const votes = await voteExplanation(key, user.id, vote);
      return c.json(votes);
    } catch (error) {
      if (error instanceof Error && error.message === "explanation_not_found") {
        return c.json({ error: "not_found" }, 404);
      }
      throw error;
    }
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
