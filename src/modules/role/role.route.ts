import { jwt } from "@elysiajs/jwt";
import Elysia, { t } from "elysia";
import { env } from "../../config/env";
import { authorizePermission } from "../../plugins/auth-guard";
import { success } from "../../shared/utils/pagination";
import { createSuccessSchema, StandardErrors } from "../../shared/utils/swagger";
import { roleController } from "./role.controller";

const beforePermission =
  (requiredAction: string) =>
  async ({ jwt, request }: { jwt: { verify: (token: string) => Promise<unknown> }; request: Request }) =>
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

const RoleSchema = t.Object({
  id: t.String({ format: "uuid" }),
  name: t.String(),
  description: t.Union([t.String(), t.Null()]),
  createdAt: t.Any(),
  updatedAt: t.Any(),
});

const PermissionSchema = t.Object({
  id: t.String({ format: "uuid" }),
  action: t.String(),
  description: t.Union([t.String(), t.Null()]),
  createdAt: t.Any(),
});

// ---------------------------------------------------------------------------
// Role routes — mounted at /api/v1/roles
// ---------------------------------------------------------------------------
export const roleRoutes = new Elysia({ tags: ["Roles & Permissions"] })
  .use(
    jwt({
      name: "jwt",
      secret: env.JWT_SECRET,
      exp: "7d",
    })
  )

  // ── Roles ──────────────────────────────────────────────────────────────────

  // GET /roles
  .group("/roles", (app) =>
    app
      .get(
        "/",
        async () => roleController.listRoles(),
        {
          beforeHandle: beforePermission("roles:read"),
          response: {
            200: createSuccessSchema(t.Array(RoleSchema), "Roles fetched"),
            401: StandardErrors[401],
            403: StandardErrors[403],
            500: StandardErrors[500],
          },
          detail: {
            summary: "List all roles",
          },
        }
      )

      // POST /roles
      .post(
        "/",
        async ({ body, jwt, request }) => {
          const { name, description } = body as { name: string; description?: string };
          const actorUserId = await extractActorUserId(jwt.verify, request);
          return roleController.createRole({ name, description }, actorUserId);
        },
        {
          beforeHandle: beforePermission("roles:create"),
          body: t.Object({
            name: t.String({ minLength: 2, maxLength: 100 }),
            description: t.Optional(t.String()),
          }),
          response: {
            200: createSuccessSchema(RoleSchema, "Role created"),
            400: StandardErrors[400],
            401: StandardErrors[401],
            403: StandardErrors[403],
            500: StandardErrors[500],
          },
          detail: {
            summary: "Create a new role",
          },
        }
      )

      // POST /roles/:id/permissions — assign permissions to a role
      .post(
        "/:id/permissions",
        async ({ params, body, jwt, request }) => {
          const { permissionIds } = body as { permissionIds: string[] };
          const actorUserId = await extractActorUserId(jwt.verify, request);
          return roleController.assignPermissions(params.id, permissionIds, actorUserId);
        },
        {
          beforeHandle: beforePermission("roles:assign-permissions"),
          params: t.Object({ id: t.String({ format: "uuid" }) }),
          body: t.Object({
            permissionIds: t.Array(t.String({ format: "uuid" }), { minItems: 0 }),
          }),
          response: {
            200: createSuccessSchema(
              t.Object({
                role: RoleSchema,
                permissions: t.Array(PermissionSchema),
              }),
              "Permissions assigned to role"
            ),
            400: StandardErrors[400],
            401: StandardErrors[401],
            403: StandardErrors[403],
            404: StandardErrors[404],
            500: StandardErrors[500],
          },
          detail: {
            summary: "Sync permissions for a role (replaces existing)",
          },
        }
      )
  )

  // ── Permissions ────────────────────────────────────────────────────────────

  // GET /permissions
  .group("/permissions", (app) =>
    app.get(
      "/",
      async () => roleController.listPermissions(),
      {
        beforeHandle: beforePermission("permissions:read"),
        response: {
          200: createSuccessSchema(t.Array(PermissionSchema), "Permissions fetched"),
          401: StandardErrors[401],
          403: StandardErrors[403],
          500: StandardErrors[500],
        },
        detail: {
          summary: "List all available permissions",
        },
      }
    )
  );
