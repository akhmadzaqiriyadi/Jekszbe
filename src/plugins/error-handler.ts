import Elysia, { status } from "elysia";
import { env } from "../config/env";

// ---------------------------------------------------------------------------
// Standardised error response shape
// ---------------------------------------------------------------------------
interface ErrorResponse {
  success: false;
  code: string;
  message: string;
  details?: unknown;
}

function buildErrorResponse(code: string, message: string, details?: unknown): ErrorResponse {
  const isProd = env.NODE_ENV === "production";
  return {
    success: false,
    code,
    message,
    // Never leak internals in production
    ...(isProd ? {} : { details }),
  };
}

// ---------------------------------------------------------------------------
// Global error handler plugin
// ---------------------------------------------------------------------------
export const errorHandlerPlugin = new Elysia({ name: "error-handler" }).onError(
  ({ code, error }) => {
    const message = error instanceof Error ? error.message : String(error);

    const mappedStatus = (() => {
      if (code === "VALIDATION") return 422;
      if (code === "NOT_FOUND") return 404;
      if (code === "PARSE") return 400;

      const lowerMessage = message.toLowerCase();

      if (
        lowerMessage.startsWith("unauthorized") ||
        lowerMessage.includes("invalid email or password")
      ) {
        return 401;
      }

      if (
        lowerMessage.startsWith("forbidden") ||
        lowerMessage.includes("account is disabled")
      ) {
        return 403;
      }

      if (lowerMessage.includes("email already in use")) return 409;
      if (lowerMessage.includes("user not found")) return 404;
      if (lowerMessage.includes("role not found")) return 404;
      if (lowerMessage.includes("invalid or expired reset token")) return 400;

      return 500;
    })();

    switch (code) {
      case "VALIDATION":
        return status(
          mappedStatus,
          buildErrorResponse("VALIDATION_ERROR", "Request validation failed", message)
        );

      case "NOT_FOUND":
        return status(
          mappedStatus,
          buildErrorResponse("NOT_FOUND", "The requested resource was not found")
        );

      case "PARSE":
        return status(mappedStatus, buildErrorResponse("PARSE_ERROR", "Failed to parse request body"));

      default:
        console.error("[INTERNAL_ERROR]", error);
        return status(
          mappedStatus,
          buildErrorResponse(
            "INTERNAL_SERVER_ERROR",
            mappedStatus === 500 ? "An unexpected error occurred" : message,
            message
          )
        );
    }
  }
);
