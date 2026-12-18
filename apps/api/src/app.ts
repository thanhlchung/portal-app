import { Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { isAdminEmail } from "./admin.js";
import { getAuth } from "./auth.js";
import { lastDeliveryOutcome, mailDeliveryMode } from "./mail.js";
import { llmConfigFromEnv, llmConfigured } from "./chess-explain.js";
import { adminRoutes } from "./routes/admin.js";
import { chessRoutes } from "./routes/chess.js";
import { notesRoutes } from "./routes/notes.js";
import { gamesRoutes, legacyScoresRoutes } from "./routes/scores.js";
import { peopleRoutes, sharesRoutes } from "./routes/shares.js";
import type { AppEnv } from "./types.js";
import { recordUse } from "./usage.js";

const allowedOrigins = (
  process.env.TRUSTED_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173"
)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

/**
 * Single authentication gate for every /api route except the auth endpoints
 * themselves and the health probe.
 *
 * Keeping it in one place means a new route cannot accidentally ship
 * unauthenticated: it is behind the same mount by default.
 */
const requireSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (
    c.req.path.startsWith("/api/auth") ||
    c.req.path === "/api/health" ||
    c.req.path === "/api/config"
  ) {
    return next();
  }

  const auth = await getAuth();
  const result = await auth.api.getSession({ headers: c.req.raw.headers });

  if (!result) {
    return c.json({ error: "unauthorized" }, 401);
  }

  c.set("user", result.user);
  c.set("session", result.session);

  // Usage accounting rides on the gate every authenticated route already passes
  // through, so it cannot be forgotten by a new route. `recordUse` de-duplicates
  // a run of requests into one visit and never throws into the request path.
  try {
    await recordUse(result.user.id);
  } catch (error) {
    console.error("usage: could not record a visit", error);
  }

  await next();
};

export const app = new Hono<AppEnv>()
  .use("*", logger())
  .use(
    "/api/*",
    cors({
      origin: (origin) => (origin && allowedOrigins.includes(origin) ? origin : allowedOrigins[0]),
      credentials: true,
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowHeaders: ["content-type"],
    }),
  )
  .use("/api/*", requireSession)
  .use(
    "/api/chess",
    bodyLimit({
      maxSize: 4 * 1024 * 1024,
      onError: (c) => c.json({ error: "chess_profile_too_large" }, 413),
    }),
  )

  .get("/api/health", (c) => c.json({ ok: true, uptime: Math.round(process.uptime()) }))

  // Deployment capabilities the client must know about to describe itself
  // honestly. No secrets — just whether email is wired.
  .get("/api/config", (c) => {
    const explanationConfig = llmConfigFromEnv();
    const explanationLlm = llmConfigured(explanationConfig);
    return c.json({
      mailDelivery: mailDeliveryMode(),
      // Better Auth swallows send failures, so the client reads this to learn
      // whether the last code actually left the building.
      lastDelivery: lastDeliveryOutcome(),
      explanation: {
        mode: explanationLlm ? "llm" : "template",
        ...(explanationLlm ? { model: explanationConfig.model } : {}),
      },
    });
  })

  // Better Auth owns the whole /api/auth subtree: send-code, sign-in, session,
  // sign-out, all of it.
  .on(["GET", "POST"], "/api/auth/*", async (c) => {
    const auth = await getAuth();
    return auth.handler(c.req.raw);
  })

  .get("/api/me", (c) => {
    const user = c.get("user");
    return c.json({
      user: { id: user.id, email: user.email, name: user.name, emailVerified: user.emailVerified },
      // The client hangs the Admin menu off this rather than keeping its own copy
      // of the admin rule; the routes below still enforce it themselves.
      isAdmin: isAdminEmail(user.email),
    });
  })

  .route("/api/notes", notesRoutes)
  // Chess trainer progress: one JSONB document per account.
  .route("/api/chess", chessRoutes)
  // Per-game boards: /api/games, /api/games/<slug>/scores.
  .route("/api/games", gamesRoutes)
  // Pre-multi-game alias for the default game's board. Kept because a user on
  // a service-worker-cached older shell still calls it.
  .route("/api/scores", legacyScoresRoutes)
  // Live Share: time-boxed, consent-first location sharing sessions.
  .route("/api/shares", sharesRoutes)
  // People from past shares, for the one-tap repeat flow.
  .route("/api/people", peopleRoutes)
  // Portal management: admin only, and a 404 to everyone else.
  .route("/api/admin", adminRoutes);

/**
 * The contract the PWA compiles against. `hc<AppType>()` turns this into a
 * typed client, so a breaking change to a route is a type error in the app
 * rather than a runtime surprise.
 */
export type AppType = typeof app;
