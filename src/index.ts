import { cors } from "@elysiajs/cors";
import { swagger } from "@elysiajs/swagger";
import { sql } from "drizzle-orm";
import { Elysia } from "elysia";
import { closeDb, db } from "./config/db";
import { env } from "./config/env";
import { closeRedis, redis } from "./config/redis";
// Modules
import { auditRoutes } from "./modules/audit/audit.route";
import { authRoutes } from "./modules/auth/auth.route";
import { roleRoutes } from "./modules/role/role.route";
import { userRoutes } from "./modules/user/user.route";
import { errorHandlerPlugin } from "./plugins/error-handler";
import { logger, loggerPlugin } from "./plugins/logger";

// ---------------------------------------------------------------------------
// Application bootstrap
// ---------------------------------------------------------------------------
export const app = new Elysia()
  // ── Observability ──────────────────────────────────────────────────────────
  .use(loggerPlugin)
  .use(errorHandlerPlugin)

  // ── Security ───────────────────────────────────────────────────────────────
  .use(
    cors({
      origin: env.NODE_ENV === "production" ? ["https://yourdomain.com"] : true,
      credentials: true,
    })
  )

  // ── API Docs ───────────────────────────────────────────────────────────────
  .use(
    swagger({
      documentation: {
        info: {
          title: "API Documentation",
          version: "1.0.0",
          description: "Bun + ElysiaJS — Auth, RBAC, User & Role Management",
        },
        tags: [
          { name: "Health", description: "Health & liveness checks" },
          { name: "Auth", description: "Authentication endpoints" },
          { name: "Users", description: "User CRUD (RBAC-protected)" },
          { name: "Roles & Permissions", description: "Dynamic RBAC management" },
          { name: "Audit", description: "Audit trail browsing" },
        ],
        components: {
          securitySchemes: {
            bearerAuth: {
              type: "http",
              scheme: "bearer",
              bearerFormat: "JWT",
            },
          },
        },
        security: [{ bearerAuth: [] }],
      },
      path: "/docs",
    })
  )

  // ── Root Endpoint ──────────────────────────────────────────────────────────
  .get(
    "/",
    () => ({
      success: true,
      message: "Welcome to Jekszbe API",
      version: "1.0.0",
    }),
    { detail: { tags: ["General"], summary: "API Root endpoint" } }
  )

  // ── Health check ───────────────────────────────────────────────────────────
  .get(
    "/health",
    async () => {
      const checks = await Promise.allSettled([
        db.execute(sql`SELECT 1`).then(() => "ok"),
        redis.ping().then(() => "ok"),
      ]);

      const dbStatus = checks[0].status === "fulfilled" ? "ok" : "error";
      const redisStatus = checks[1].status === "fulfilled" ? "ok" : "error";
      const isHealthy = dbStatus === "ok" && redisStatus === "ok";

      return {
        status: isHealthy ? "healthy" : "degraded",
        timestamp: new Date().toISOString(),
        services: { database: dbStatus, redis: redisStatus },
        uptime: process.uptime(),
      };
    },
    { detail: { tags: ["Health"], summary: "Application health check" } }
  )

  // ── Versioned API routes ───────────────────────────────────────────────────
  .group(
    "/api/v1",
    (app) =>
      app
        .use(authRoutes) // /api/v1/auth/*
        .use(userRoutes) // /api/v1/users/*
        .use(roleRoutes) // /api/v1/roles/* + /api/v1/permissions/*
          .use(auditRoutes) // /api/v1/audit-logs/*
  );

// ---------------------------------------------------------------------------
// Start server only when running this module directly
// ---------------------------------------------------------------------------
if (import.meta.main) {
  app.listen(Number(env.PORT), () => {
    logger.info(`🚀 Server running at http://localhost:${env.PORT}`);
    logger.info(`📄 Swagger UI at http://localhost:${env.PORT}/docs`);
  });
}

// ---------------------------------------------------------------------------
// Graceful shutdown
// ---------------------------------------------------------------------------
async function shutdown(signal: string) {
  logger.info(`⏳ Received ${signal}, shutting down gracefully…`);
  try {
    await app.stop();
    await closeDb();
    await closeRedis();
    logger.info("✅ Shutdown complete");
    process.exit(0);
  } catch (err) {
    logger.error({ err }, "Error during shutdown");
    process.exit(1);
  }
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

export type App = typeof app;
