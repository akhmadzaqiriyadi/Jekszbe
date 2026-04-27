import { jwt } from "@elysiajs/jwt";
import Elysia, { t } from "elysia";
import { redisGetSafe, redisKeys, redisSetSafe } from "../../config/redis";
import { env } from "../../config/env";
import { rateLimiter } from "../../plugins/rate-limiter";
import { createSuccessSchema, StandardErrors } from "../../shared/utils/swagger";
import { authController } from "./auth.controller";

const isTestRuntime =
  process.env.NODE_ENV === "test" ||
  process.env.BUN_TEST === "1" ||
  (typeof Bun !== "undefined" && Array.isArray(Bun.argv) && Bun.argv.includes("test"));

function jsonErrorResponse(statusCode: number, code: string, message: string) {
  return new Response(JSON.stringify({ success: false, code, message }), {
    status: statusCode,
    headers: { "content-type": "application/json" },
  });
}

function jsonSuccessResponse(payload: unknown, statusCode = 200) {
  return new Response(JSON.stringify(payload), {
    status: statusCode,
    headers: { "content-type": "application/json" },
  });
}

// ---------------------------------------------------------------------------
// Auth routes — mounted at /api/v1/auth in index.ts
// ---------------------------------------------------------------------------
const AuthTokenPairSchema = t.Object({
  token: t.String({ description: "JWT Access Token (backward-compatible alias)" }),
  accessToken: t.String({ description: "JWT Access Token" }),
  refreshToken: t.String({ description: "Refresh token" }),
  sessionId: t.String({ description: "Current session ID" }),
  user: t.Object({
    userId: t.String({ format: "uuid" }),
    roleId: t.Union([t.String({ format: "uuid" }), t.Null()]),
    name: t.String(),
    email: t.String({ format: "email" }),
    tokenVersion: t.Number(),
  }),
});

const SessionSchema = t.Object({
  user: t.Object({
    userId: t.String({ format: "uuid" }),
    roleId: t.Union([t.String({ format: "uuid" }), t.Null()]),
    name: t.String(),
    email: t.String({ format: "email" }),
  }),
  token: t.Object({
    issuedAt: t.Union([t.Number(), t.Null()]),
    expiresAt: t.Union([t.Number(), t.Null()]),
    sessionId: t.Union([t.String(), t.Null()]),
  }),
});

const SessionItemSchema = t.Object({
  sessionId: t.String(),
  ipAddress: t.Union([t.String(), t.Null()]),
  userAgent: t.Union([t.String(), t.Null()]),
  createdAt: t.String(),
  lastRotatedAt: t.String(),
  expiresAt: t.String(),
  isCurrent: t.Boolean(),
});

function mapAuthError(error: unknown): Response {
  const message = error instanceof Error ? error.message : String(error);

  if (message.includes("Invalid email or password")) {
    return jsonErrorResponse(401, "UNAUTHORIZED", message);
  }

  if (message.includes("Invalid or expired refresh token")) {
    return jsonErrorResponse(401, "UNAUTHORIZED", message);
  }

  if (message.includes("Unauthorized")) {
    return jsonErrorResponse(401, "UNAUTHORIZED", message);
  }

  if (message.includes("token has expired")) {
    return jsonErrorResponse(401, "UNAUTHORIZED", message);
  }

  if (message.includes("Account is disabled")) {
    return jsonErrorResponse(403, "FORBIDDEN", message);
  }

  if (message.includes("Invalid or expired reset token")) {
    return jsonErrorResponse(400, "VALIDATION_ERROR", message);
  }

  if (message.includes("User not found")) {
    return jsonErrorResponse(404, "NOT_FOUND", message);
  }

  if (message.includes("Session not found")) {
    return jsonErrorResponse(404, "NOT_FOUND", message);
  }

  return jsonErrorResponse(500, "INTERNAL_SERVER_ERROR", "An unexpected error occurred");
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) {
    return fallback;
  }

  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function getClientMeta(request: Request): { ipAddress: string | null; userAgent: string | null } {
  const ipAddress =
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    null;
  const userAgent = request.headers.get("user-agent") || null;
  return { ipAddress, userAgent };
}

export const authRoutes = new Elysia({ prefix: "/auth", tags: ["Auth"] })
  .use(
    jwt({
      name: "jwt",
      secret: env.JWT_SECRET,
      exp: "15m",
    })
  )

  // GET /auth/session
  .get(
    "/session",
    async ({ request, jwt }) => {
      try {
        const authHeader = request.headers.get("authorization") ?? "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";

        if (!token) {
          return jsonErrorResponse(401, "UNAUTHORIZED", "Unauthorized: missing token");
        }

        const blacklisted = await redisGetSafe(redisKeys.tokenBlacklist(token));
        if (blacklisted === "1") {
          return jsonErrorResponse(401, "UNAUTHORIZED", "Unauthorized: token has been invalidated");
        }

        const payload = await jwt.verify(token);
        if (!payload || typeof payload !== "object") {
          return jsonErrorResponse(401, "UNAUTHORIZED", "Unauthorized: invalid token");
        }

        const sub = (payload as { sub?: unknown }).sub;
        if (typeof sub !== "string") {
          return jsonErrorResponse(401, "UNAUTHORIZED", "Unauthorized: invalid token");
        }

        const iat = (payload as { iat?: unknown }).iat;
        const exp = (payload as { exp?: unknown }).exp;
        const tv = (payload as { tv?: unknown }).tv;
        const sid = (payload as { sid?: unknown }).sid;

        const result = await authController.session(sub, {
          iat: typeof iat === "number" ? iat : undefined,
          exp: typeof exp === "number" ? exp : undefined,
          tv: typeof tv === "number" ? tv : undefined,
          sid: typeof sid === "string" ? sid : undefined,
        });

        return jsonSuccessResponse(result);
      } catch (error) {
        return mapAuthError(error);
      }
    },
    {
      response: {
        200: createSuccessSchema(SessionSchema, "Session fetched"),
        401: StandardErrors[401],
        403: StandardErrors[403],
        404: StandardErrors[404],
        500: StandardErrors[500],
      },
      detail: {
        summary: "Get current authenticated session",
      },
    }
  )

  // GET /auth/sessions
  .get(
    "/sessions",
    async ({ request, jwt }) => {
      try {
        const authHeader = request.headers.get("authorization") ?? "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";

        if (!token) {
          return jsonErrorResponse(401, "UNAUTHORIZED", "Unauthorized: missing token");
        }

        const blacklisted = await redisGetSafe(redisKeys.tokenBlacklist(token));
        if (blacklisted === "1") {
          return jsonErrorResponse(401, "UNAUTHORIZED", "Unauthorized: token has been invalidated");
        }

        const payload = await jwt.verify(token);
        if (!payload || typeof payload !== "object") {
          return jsonErrorResponse(401, "UNAUTHORIZED", "Unauthorized: invalid token");
        }

        const sub = (payload as { sub?: unknown }).sub;
        const sid = (payload as { sid?: unknown }).sid;
        const tv = (payload as { tv?: unknown }).tv;
        if (typeof sub !== "string") {
          return jsonErrorResponse(401, "UNAUTHORIZED", "Unauthorized: invalid token");
        }

        const result = await authController.listSessions(
          sub,
          typeof sid === "string" ? sid : undefined,
          typeof tv === "number" ? tv : undefined
        );

        return jsonSuccessResponse(result);
      } catch (error) {
        return mapAuthError(error);
      }
    },
    {
      response: {
        200: createSuccessSchema(t.Array(SessionItemSchema), "Sessions fetched"),
        401: StandardErrors[401],
        404: StandardErrors[404],
        500: StandardErrors[500],
      },
      detail: {
        summary: "List active sessions for current user",
      },
    }
  )

  // DELETE /auth/sessions/:sessionId
  .delete(
    "/sessions/:sessionId",
    async ({ request, jwt, params }) => {
      try {
        const authHeader = request.headers.get("authorization") ?? "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";

        if (!token) {
          return jsonErrorResponse(401, "UNAUTHORIZED", "Unauthorized: missing token");
        }

        const blacklisted = await redisGetSafe(redisKeys.tokenBlacklist(token));
        if (blacklisted === "1") {
          return jsonErrorResponse(401, "UNAUTHORIZED", "Unauthorized: token has been invalidated");
        }

        const payload = await jwt.verify(token);
        if (!payload || typeof payload !== "object") {
          return jsonErrorResponse(401, "UNAUTHORIZED", "Unauthorized: invalid token");
        }

        const sub = (payload as { sub?: unknown }).sub;
        const tv = (payload as { tv?: unknown }).tv;
        if (typeof sub !== "string") {
          return jsonErrorResponse(401, "UNAUTHORIZED", "Unauthorized: invalid token");
        }

        const result = await authController.revokeSession(
          sub,
          params.sessionId,
          typeof tv === "number" ? tv : undefined
        );
        return jsonSuccessResponse(result);
      } catch (error) {
        return mapAuthError(error);
      }
    },
    {
      params: t.Object({
        sessionId: t.String(),
      }),
      response: {
        200: createSuccessSchema(t.Null(), "Session revoked"),
        401: StandardErrors[401],
        404: StandardErrors[404],
        500: StandardErrors[500],
      },
      detail: {
        summary: "Revoke a specific session for current user",
      },
    }
  )

  // POST /auth/logout-all
  .post(
    "/logout-all",
    async ({ request, jwt }) => {
      try {
        const authHeader = request.headers.get("authorization") ?? "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";

        if (!token) {
          return jsonErrorResponse(401, "UNAUTHORIZED", "Unauthorized: missing token");
        }

        const payload = await jwt.verify(token);
        if (!payload || typeof payload !== "object") {
          return jsonErrorResponse(401, "UNAUTHORIZED", "Unauthorized: invalid token");
        }

        const sub = (payload as { sub?: unknown }).sub;
        const tv = (payload as { tv?: unknown }).tv;
        if (typeof sub !== "string") {
          return jsonErrorResponse(401, "UNAUTHORIZED", "Unauthorized: invalid token");
        }

        const exp = (payload as { exp?: unknown }).exp;
        const nowSeconds = Math.floor(Date.now() / 1000);
        const ttlSeconds =
          typeof exp === "number" ? Math.max(1, exp - nowSeconds) : 7 * 24 * 60 * 60;
        await redisSetSafe(redisKeys.tokenBlacklist(token), "1", ttlSeconds);

        const result = await authController.logoutAll(sub, typeof tv === "number" ? tv : undefined);
        return jsonSuccessResponse(result);
      } catch (error) {
        return mapAuthError(error);
      }
    },
    {
      response: {
        200: createSuccessSchema(t.Null(), "Logged out from all devices"),
        401: StandardErrors[401],
        404: StandardErrors[404],
        500: StandardErrors[500],
      },
      detail: {
        summary: "Invalidate all sessions and rotate token version",
      },
    }
  )

  // POST /auth/login
  .post(
    "/login",
    async (ctx) => {
      try {
        const loginRateLimitMax = parsePositiveInt(
          process.env.AUTH_LOGIN_RATE_LIMIT_MAX,
          isTestRuntime ? 10_000 : 5
        );
        const limit = await rateLimiter(ctx, {
          prefix: "auth:login",
          max: loginRateLimitMax,
          window: 60,
        });

        if (limit) {
          return jsonErrorResponse(
            429,
            "TOO_MANY_REQUESTS",
            `Too many login attempts. Retry in ${limit.retryAfter}s`
          );
        }

        const { body, jwt, request } = ctx;
        const result = await authController.login(body, jwt.sign, getClientMeta(request));
        return jsonSuccessResponse(result);
      } catch (error) {
        return mapAuthError(error);
      }
    },
    {
    body: t.Object({
      email: t.String({ format: "email" }),
      password: t.String({ minLength: 1 }),
    }),
    response: {
      200: createSuccessSchema(AuthTokenPairSchema, "Login successful"),
      400: StandardErrors[400],
      401: StandardErrors[401],
      403: StandardErrors[403],
      429: StandardErrors[429],
      500: StandardErrors[500],
    },
    detail: {
      summary: "Login — returns JWT token",
    },
    }
  )

  // POST /auth/refresh-token
  .post(
    "/refresh-token",
    async ({ body, jwt }) => {
      try {
        const result = await authController.refreshToken(body, jwt.sign);
        return jsonSuccessResponse(result);
      } catch (error) {
        return mapAuthError(error);
      }
    },
    {
      body: t.Object({
        refreshToken: t.String({ minLength: 1 }),
      }),
      response: {
        200: createSuccessSchema(AuthTokenPairSchema, "Token refreshed"),
        400: StandardErrors[400],
        401: StandardErrors[401],
        500: StandardErrors[500],
      },
      detail: {
        summary: "Rotate refresh token and issue a new access token",
      },
    }
  )

  // POST /auth/forgot-password
  .post(
    "/forgot-password",
    async (ctx) => {
      try {
        const limit = await rateLimiter(ctx, {
          prefix: "auth:forgot-password",
          max: isTestRuntime ? 10_000 : 3,
          window: 5 * 60,
        });

        if (limit) {
          return jsonErrorResponse(
            429,
            "TOO_MANY_REQUESTS",
            `Too many reset requests. Retry in ${limit.retryAfter}s`
          );
        }

        const { body } = ctx;
        const result = await authController.forgotPassword(body);
        return jsonSuccessResponse(result);
      } catch (error) {
        return mapAuthError(error);
      }
    },
    {
      body: t.Object({
        email: t.String({ format: "email" }),
      }),
      response: {
        200: createSuccessSchema(t.Null(), "If the email exists, a reset link has been sent"),
        400: StandardErrors[400],
        429: StandardErrors[429],
        500: StandardErrors[500],
      },
      detail: {
        summary: "Request a password reset email",
      },
    }
  )

  // POST /auth/reset-password
  .post(
    "/reset-password",
    async ({ body }) => {
      try {
        const result = await authController.resetPassword(body);
        return jsonSuccessResponse(result);
      } catch (error) {
        return mapAuthError(error);
      }
    },
    {
      body: t.Object({
        token: t.String({ minLength: 1 }),
        password: t.String({ minLength: 8 }),
      }),
      response: {
        200: createSuccessSchema(t.Null(), "Password has been reset successfully"),
        400: StandardErrors[400],
        404: StandardErrors[404],
        500: StandardErrors[500],
      },
      detail: {
        summary: "Reset password using a valid token",
      },
    }
  )

  // POST /auth/logout
  .post(
    "/logout",
    async ({ request, jwt }) => {
      try {
        const authHeader = request.headers.get("authorization") ?? "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";

        if (!token) {
          return jsonErrorResponse(401, "UNAUTHORIZED", "Unauthorized: missing token");
        }

        const payload = await jwt.verify(token);
        if (!payload || typeof payload !== "object") {
          return jsonErrorResponse(401, "UNAUTHORIZED", "Unauthorized: invalid token");
        }

        const exp = (payload as { exp?: unknown }).exp;
        const nowSeconds = Math.floor(Date.now() / 1000);
        const ttlSeconds = typeof exp === "number" ? Math.max(1, exp - nowSeconds) : 7 * 24 * 60 * 60;

        await redisSetSafe(redisKeys.tokenBlacklist(token), "1", ttlSeconds);

        const maybeBody = await request
          .clone()
          .json()
          .catch(() => null) as { refreshToken?: unknown } | null;

        const refreshToken =
          maybeBody && typeof maybeBody.refreshToken === "string"
            ? maybeBody.refreshToken
            : undefined;

        const result = await authController.logout({ refreshToken });
        return jsonSuccessResponse(result);
      } catch (error) {
        return mapAuthError(error);
      }
    },
    {
      response: {
        200: createSuccessSchema(t.Null(), "Logout successful"),
        401: StandardErrors[401],
      },
      detail: {
        summary: "Logout and invalidate current JWT token",
      },
    }
  );
