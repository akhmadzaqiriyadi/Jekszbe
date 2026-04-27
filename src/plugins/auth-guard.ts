import { jwt } from "@elysiajs/jwt";
import { and, eq, isNull } from "drizzle-orm";
import Elysia, { status } from "elysia";
import { db } from "../config/db";
import { env } from "../config/env";
import { redisGetSafe, redisKeys, redisSetSafe } from "../config/redis";
import { permissions, rolePermissions, users } from "../db/schema/index";

// ---------------------------------------------------------------------------
// JWT decode helper — shared across all guarded routes
// ---------------------------------------------------------------------------
const jwtPlugin = new Elysia({ name: "jwt-decode" }).use(
  jwt({ name: "jwt", secret: env.JWT_SECRET })
);

// ---------------------------------------------------------------------------
// requirePermission — Elysia macro / plugin factory
//
// Usage:
//   app.use(requirePermission("users:read"))
//      .get("/users", handler)
//
// Flow:
//   1. Extract Bearer token from Authorization header
//   2. Verify & decode JWT → { sub: userId, roleId }
//   3. Query DB: does this roleId have the required permission action?
//   4. If yes → attach `user` to context and continue
//   5. If no  → 401 / 403
// ---------------------------------------------------------------------------
export async function authorizePermission(
  verifyJwt: (token: string) => Promise<unknown>,
  request: Request,
  requiredAction: string
) {
  const authHeader = request.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;

  if (!token) {
    return status(401, {
      success: false,
      code: "UNAUTHORIZED",
      message: "Unauthorized: missing token",
    });
  }

  const isBlacklisted = await redisGetSafe(redisKeys.tokenBlacklist(token));
  if (isBlacklisted === "1") {
    return status(401, {
      success: false,
      code: "UNAUTHORIZED",
      message: "Unauthorized: token has been invalidated",
    });
  }

  let payload: unknown;

  try {
    payload = await verifyJwt(token);
  } catch {
    return status(401, {
      success: false,
      code: "UNAUTHORIZED",
      message: "Unauthorized: invalid token",
    });
  }

  if (!payload || typeof payload !== "object" || !("sub" in payload)) {
    return status(401, {
      success: false,
      code: "UNAUTHORIZED",
      message: "Unauthorized: invalid token",
    });
  }

  const subValue = (payload as { sub?: unknown }).sub;
  const userId = typeof subValue === "string" ? subValue : null;
  if (!userId) {
    return status(401, {
      success: false,
      code: "UNAUTHORIZED",
      message: "Unauthorized: invalid token",
    });
  }

  const claimTokenVersion = (payload as { tv?: unknown }).tv;
  if (typeof claimTokenVersion !== "number") {
    return status(401, {
      success: false,
      code: "UNAUTHORIZED",
      message: "Unauthorized: invalid token",
    });
  }

  const [securityState] = await db
    .select({ tokenVersion: users.tokenVersion, isActive: users.isActive })
    .from(users)
    .where(and(eq(users.id, userId), isNull(users.deletedAt)))
    .limit(1);

  if (!securityState) {
    return status(401, {
      success: false,
      code: "UNAUTHORIZED",
      message: "Unauthorized: invalid token",
    });
  }

  if (!securityState.isActive) {
    return status(403, {
      success: false,
      code: "FORBIDDEN",
      message: "Forbidden: account is disabled",
    });
  }

  if (securityState.tokenVersion !== claimTokenVersion) {
    return status(401, {
      success: false,
      code: "UNAUTHORIZED",
      message: "Unauthorized: token has expired",
    });
  }

  if (!("roleId" in payload)) {
    return status(403, {
      success: false,
      code: "FORBIDDEN",
      message: "Forbidden: user has no role assigned",
    });
  }

  const roleIdValue = (payload as { roleId?: unknown }).roleId;
  const roleId = typeof roleIdValue === "string" ? roleIdValue : null;

  if (!roleId) {
    return status(403, {
      success: false,
      code: "FORBIDDEN",
      message: "Forbidden: user has no role assigned",
    });
  }

  const permissionCacheKey = redisKeys.permission(roleId, requiredAction);
  const cachedPermission = await redisGetSafe(permissionCacheKey);
  if (cachedPermission === "1") {
    return;
  }

  const [allowed] = await db
    .select({ action: permissions.action })
    .from(rolePermissions)
    .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
    .where(and(eq(rolePermissions.roleId, roleId), eq(permissions.action, requiredAction)))
    .limit(1);

  if (!allowed) {
    await redisSetSafe(permissionCacheKey, "0", 60);
    return status(403, {
      success: false,
      code: "FORBIDDEN",
      message: `Forbidden: missing permission '${requiredAction}'`,
    });
  }

  await redisSetSafe(permissionCacheKey, "1", 300);

  return;
}

export function requirePermission(requiredAction: string) {
  return new Elysia({ name: `guard:${requiredAction}` })
    .use(jwtPlugin)
    .onBeforeHandle(async ({ jwt, request }) => authorizePermission(jwt.verify, request, requiredAction));
}
