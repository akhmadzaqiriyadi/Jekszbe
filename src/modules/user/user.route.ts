import Elysia, { status, t } from "elysia";
import { jwt } from "@elysiajs/jwt";
import { redisGetSafe, redisKeys, redisSetSafe } from "../../config/redis";
import { env } from "../../config/env";
import { authorizePermission } from "../../plugins/auth-guard";
import {
  createPaginatedSchema,
  createSuccessSchema,
  StandardErrors,
} from "../../shared/utils/swagger";
import { success } from "../../shared/utils/pagination";
import { userController } from "./user.controller";

const UserResponseSchema = t.Object({
  id: t.String({ format: "uuid" }),
  name: t.String(),
  email: t.String({ format: "email" }),
  roleId: t.Union([t.String({ format: "uuid" }), t.Null()]),
  isActive: t.Boolean(),
  createdAt: t.Any(),
  updatedAt: t.Any(),
  roleName: t.Optional(t.Union([t.String(), t.Null()])),
});

// ---------------------------------------------------------------------------
// User CRUD routes — all protected by RBAC guard
// ---------------------------------------------------------------------------
const beforePermission = (requiredAction: string) => async ({ jwt, request }: { jwt: { verify: (token: string) => Promise<unknown> }; request: Request }) =>
  authorizePermission(jwt.verify, request, requiredAction);

async function extractActorUserId(
  verifyJwt: (token: string) => Promise<unknown>,
  request: Request
): Promise<string | null> {
  const authHeader = request.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) return null;

  try {
    const payload = await verifyJwt(token);
    if (!payload || typeof payload !== "object" || !("sub" in payload)) {
      return null;
    }

    const sub = (payload as { sub?: unknown }).sub;
    return typeof sub === "string" ? sub : null;
  } catch {
    return null;
  }
}

type IdempotencyCachePayload = {
  status: number;
  body: unknown;
};

function getIdempotencyKey(request: Request): string | null {
  const value = request.headers.get("idempotency-key")?.trim();
  return value && value.length > 0 ? value : null;
}

async function getIdempotencyReplay(scope: string, key: string): Promise<Response | null> {
  const raw = await redisGetSafe(redisKeys.idempotency(scope, key));
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as IdempotencyCachePayload;
    if (typeof parsed.status !== "number") {
      return null;
    }

    return new Response(JSON.stringify(parsed.body), {
      status: parsed.status,
      headers: { "content-type": "application/json", "x-idempotent-replay": "true" },
    });
  } catch {
    return null;
  }
}

async function cacheIdempotencyResponse(
  scope: string,
  key: string,
  statusCode: number,
  body: unknown
): Promise<void> {
  await redisSetSafe(
    redisKeys.idempotency(scope, key),
    JSON.stringify({ status: statusCode, body } satisfies IdempotencyCachePayload),
    10 * 60
  );
}

export const userRoutes = new Elysia({ prefix: "/users", tags: ["Users"] })
  .use(
    jwt({
      name: "jwt",
      secret: env.JWT_SECRET,
      exp: "7d",
    })
  )

  // GET /users — list with search/filter/pagination
  .get("/", async ({ query }) => userController.list(query), {
    beforeHandle: beforePermission("users:read"),
    query: t.Object({
      search: t.Optional(t.String()),
      roleId: t.Optional(t.String()),
      isActive: t.Optional(t.String()),
      page: t.Optional(t.Numeric({ minimum: 1 })),
      limit: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
    }),
    response: {
      200: createPaginatedSchema(UserResponseSchema),
      400: StandardErrors[400],
      401: StandardErrors[401],
      403: StandardErrors[403],
      500: StandardErrors[500],
    },
    detail: {
      summary: "List users (search, filter, paginate)",
    },
  })

  // GET /users/:id
  .get(
    "/:id",
    async ({ params }) => {
      try {
        return await userController.show(params.id);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        if (message.includes("User not found")) {
          return status(404, {
            success: false,
            code: "NOT_FOUND",
            message,
          });
        }

        return status(500, {
          success: false,
          code: "INTERNAL_SERVER_ERROR",
          message: "An unexpected error occurred",
        });
      }
    },
    {
      beforeHandle: beforePermission("users:read"),
    params: t.Object({ id: t.String({ format: "uuid" }) }),
    response: {
      200: createSuccessSchema(UserResponseSchema, "User fetched"),
      400: StandardErrors[400],
      401: StandardErrors[401],
      403: StandardErrors[403],
      404: StandardErrors[404],
      500: StandardErrors[500],
    },
    detail: {
      summary: "Get user by ID",
    },
    }
  )

  // POST /users
  .post(
    "/",
    async ({ body, jwt, request }) => {
      try {
        const idempotencyKey = getIdempotencyKey(request);
        if (idempotencyKey) {
          const replay = await getIdempotencyReplay("users:create", idempotencyKey);
          if (replay) return replay;
        }

        const actorUserId = await extractActorUserId(jwt.verify, request);
        const result = await userController.store(body, actorUserId);

        if (idempotencyKey) {
          await cacheIdempotencyResponse("users:create", idempotencyKey, 201, result);
        }

        return new Response(JSON.stringify(result), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        if (message.includes("Email already in use")) {
          return status(409, {
            success: false,
            code: "CONFLICT",
            message,
          });
        }

        if (message.includes("User not found")) {
          return status(404, {
            success: false,
            code: "NOT_FOUND",
            message,
          });
        }

        return status(500, {
          success: false,
          code: "INTERNAL_SERVER_ERROR",
          message: "An unexpected error occurred",
        });
      }
    },
    {
      beforeHandle: beforePermission("users:create"),
    body: t.Object({
      name: t.String({ minLength: 2, maxLength: 255 }),
      email: t.String({ format: "email" }),
      password: t.String({ minLength: 8 }),
      roleId: t.Optional(t.String({ format: "uuid" })),
    }),
    response: {
      201: createSuccessSchema(UserResponseSchema, "User created"),
      400: StandardErrors[400],
      401: StandardErrors[401],
      403: StandardErrors[403],
      409: t.Object({
        success: t.Literal(false),
        code: t.String(),
        message: t.String(),
      }),
      500: StandardErrors[500],
    },
    detail: {
      summary: "Create a new user",
    },
    }
  )

  // PUT /users/:id
  .put(
    "/:id",
    async ({ params, body, jwt, request }) => {
      try {
        const actorUserId = await extractActorUserId(jwt.verify, request);
        return await userController.update(params.id, body, actorUserId);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        if (message.includes("User not found")) {
          return status(404, {
            success: false,
            code: "NOT_FOUND",
            message,
          });
        }

        return status(500, {
          success: false,
          code: "INTERNAL_SERVER_ERROR",
          message: "An unexpected error occurred",
        });
      }
    },
    {
      beforeHandle: beforePermission("users:update"),
    params: t.Object({ id: t.String({ format: "uuid" }) }),
    body: t.Object({
      name: t.Optional(t.String({ minLength: 2, maxLength: 255 })),
      email: t.Optional(t.String({ format: "email" })),
      password: t.Optional(t.String({ minLength: 8 })),
      roleId: t.Optional(t.String({ format: "uuid" })),
      isActive: t.Optional(t.Boolean()),
    }),
    response: {
      200: createSuccessSchema(UserResponseSchema, "User updated"),
      400: StandardErrors[400],
      401: StandardErrors[401],
      403: StandardErrors[403],
      404: StandardErrors[404],
      500: StandardErrors[500],
    },
    detail: {
      summary: "Update a user",
    },
    }
  )

  // DELETE /users/:id
  .delete(
    "/:id",
    async ({ params, jwt, request }) => {
      try {
        const actorUserId = await extractActorUserId(jwt.verify, request);
        await userController.destroy(params.id, actorUserId);
        return success(null, "User deleted successfully");
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        if (message.includes("User not found")) {
          return status(404, {
            success: false,
            code: "NOT_FOUND",
            message,
          });
        }

        return status(500, {
          success: false,
          code: "INTERNAL_SERVER_ERROR",
          message: "An unexpected error occurred",
        });
      }
    },
    {
      beforeHandle: beforePermission("users:delete"),
    params: t.Object({ id: t.String({ format: "uuid" }) }),
    response: {
      200: createSuccessSchema(t.Null(), "User deleted successfully"),
      400: StandardErrors[400],
      401: StandardErrors[401],
      403: StandardErrors[403],
      404: StandardErrors[404],
      500: StandardErrors[500],
    },
    detail: {
      summary: "Delete a user",
    },
    }
  )

  // PUT /users/:id/restore
  .put(
    "/:id/restore",
    async ({ params, jwt, request }) => {
      try {
        const actorUserId = await extractActorUserId(jwt.verify, request);
        await userController.restore(params.id, actorUserId);
        return success(null, "User restored successfully");
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        if (message.includes("User not found")) {
          return status(404, {
            success: false,
            code: "NOT_FOUND",
            message,
          });
        }

        return status(500, {
          success: false,
          code: "INTERNAL_SERVER_ERROR",
          message: "An unexpected error occurred",
        });
      }
    },
    {
      beforeHandle: beforePermission("users:update"),
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      response: {
        200: createSuccessSchema(t.Null(), "User restored successfully"),
        400: StandardErrors[400],
        401: StandardErrors[401],
        403: StandardErrors[403],
        404: StandardErrors[404],
        500: StandardErrors[500],
      },
      detail: {
        summary: "Restore archived user",
      },
    }
  )

  // POST /users/bulk-import
  .post(
    "/bulk-import",
    async ({ body, jwt, request }) => {
      try {
        const idempotencyKey = getIdempotencyKey(request);
        if (idempotencyKey) {
          const replay = await getIdempotencyReplay("users:bulk-import", idempotencyKey);
          if (replay) return replay;
        }

        const actorUserId = await extractActorUserId(jwt.verify, request);
        const result = await userController.bulkImport(body, actorUserId);

        if (idempotencyKey) {
          await cacheIdempotencyResponse("users:bulk-import", idempotencyKey, 200, result);
        }

        return new Response(JSON.stringify(result), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        if (
          message.includes("File is required") ||
          message.includes("Unsupported file type") ||
          message.includes("uploaded file") ||
          message.includes("Each row") ||
          message.includes("Invalid email")
        ) {
          return new Response(JSON.stringify({
            success: false,
            code: "VALIDATION_ERROR",
            message,
          }), {
            status: 400,
            headers: { "content-type": "application/json" },
          });
        }

        if (message.includes("duplicate") || message.includes("unique")) {
          return new Response(JSON.stringify({
            success: false,
            code: "CONFLICT",
            message,
          }), {
            status: 409,
            headers: { "content-type": "application/json" },
          });
        }

        return new Response(JSON.stringify({
          success: false,
          code: "INTERNAL_SERVER_ERROR",
          message: "An unexpected error occurred",
        }), {
          status: 500,
          headers: { "content-type": "application/json" },
        });
      }
    },
    {
      beforeHandle: beforePermission("users:create"),
      body: t.Object({
        file: t.File(),
      }),
      response: {
        200: createSuccessSchema(
          t.Object({
            totalRows: t.Number(),
            insertedCount: t.Number(),
          }),
          "Bulk import users successful"
        ),
        400: StandardErrors[400],
        401: StandardErrors[401],
        403: StandardErrors[403],
        409: t.Object({
          success: t.Literal(false),
          code: t.String(),
          message: t.String(),
        }),
        500: StandardErrors[500],
      },
      detail: {
        summary: "Bulk import users from CSV/XLSX",
      },
    }
  );
