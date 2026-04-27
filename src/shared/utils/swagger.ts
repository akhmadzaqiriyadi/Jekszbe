import { t } from "elysia";
import type { TSchema } from "@sinclair/typebox";

export const StandardErrors = {
  400: t.Object(
    {
      success: t.Literal(false),
      code: t.String({
        default: "VALIDATION_ERROR",
        examples: ["VALIDATION_ERROR", "PARSE_ERROR"],
      }),
      message: t.String({ default: "Request validation failed" }),
    },
    { description: "Bad Request - Validation or Parsing Error" }
  ),
  401: t.Object(
    {
      success: t.Literal(false),
      code: t.String({ default: "UNAUTHORIZED" }),
      message: t.String({ default: "Unauthorized: missing or invalid token" }),
    },
    { description: "Unauthorized - Authentication required" }
  ),
  403: t.Object(
    {
      success: t.Literal(false),
      code: t.String({ default: "FORBIDDEN" }),
      message: t.String({ default: "Forbidden: missing permission" }),
    },
    { description: "Forbidden - RBAC access denied" }
  ),
  404: t.Object(
    {
      success: t.Literal(false),
      code: t.String({ default: "NOT_FOUND" }),
      message: t.String({ default: "The requested resource was not found" }),
    },
    { description: "Not Found" }
  ),
  429: t.Object(
    {
      success: t.Literal(false),
      code: t.String({ default: "TOO_MANY_REQUESTS" }),
      message: t.String({ default: "Too many requests" }),
    },
    { description: "Too Many Requests - Rate limit exceeded" }
  ),
  500: t.Object(
    {
      success: t.Literal(false),
      code: t.String({ default: "INTERNAL_SERVER_ERROR" }),
      message: t.String({ default: "An unexpected error occurred" }),
    },
    { description: "Internal Server Error" }
  ),
};

export const createSuccessSchema = <T extends TSchema>(dataSchema: T, defaultMessage = "OK") =>
  t.Object(
    {
      success: t.Literal(true),
      message: t.String({ default: defaultMessage }),
      data: dataSchema,
    },
    { description: "Successful operation" }
  );

export const createPaginatedSchema = <T extends TSchema>(dataSchema: T) =>
  t.Object(
    {
      success: t.Literal(true),
      data: t.Array(dataSchema),
      meta: t.Object({
        total: t.Number({ default: 100 }),
        page: t.Number({ default: 1 }),
        limit: t.Number({ default: 20 }),
        totalPages: t.Number({ default: 5 }),
      }),
    },
    { description: "Paginated list response" }
  );
