import { jwt } from "@elysiajs/jwt";
import Elysia, { t } from "elysia";
import { env } from "../../config/env";
import { authorizePermission } from "../../plugins/auth-guard";
import { createPaginatedSchema, StandardErrors } from "../../shared/utils/swagger";
import { auditController } from "./audit.controller";

const beforePermission =
  (requiredAction: string) =>
  async ({ jwt, request }: { jwt: { verify: (token: string) => Promise<unknown> }; request: Request }) =>
    authorizePermission(jwt.verify, request, requiredAction);

const AuditLogResponseSchema = t.Object({
  id: t.String({ format: "uuid" }),
  userId: t.Union([t.String({ format: "uuid" }), t.Null()]),
  actorEmail: t.Union([t.String({ format: "email" }), t.Null()]),
  action: t.String(),
  entity: t.String(),
  entityId: t.Union([t.String({ format: "uuid" }), t.Null()]),
  payload: t.Union([t.Record(t.String(), t.Any()), t.Null()]),
  createdAt: t.Any(),
});

export const auditRoutes = new Elysia({ prefix: "/audit-logs", tags: ["Audit"] })
  .use(
    jwt({
      name: "jwt",
      secret: env.JWT_SECRET,
      exp: "7d",
    })
  )
  .get(
    "/",
    async ({ query }) => auditController.list(query),
    {
      beforeHandle: beforePermission("audit-logs:read"),
      query: t.Object({
        action: t.Optional(t.String()),
        entity: t.Optional(t.String()),
        userId: t.Optional(t.String({ format: "uuid" })),
        from: t.Optional(t.String()),
        to: t.Optional(t.String()),
        page: t.Optional(t.Numeric({ minimum: 1 })),
        limit: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
      }),
      response: {
        200: createPaginatedSchema(AuditLogResponseSchema),
        400: StandardErrors[400],
        401: StandardErrors[401],
        403: StandardErrors[403],
        500: StandardErrors[500],
      },
      detail: {
        summary: "List audit logs (filterable)",
      },
    }
  );
