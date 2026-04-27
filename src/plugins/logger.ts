import Elysia from "elysia";
import pino from "pino";
import { env } from "../config/env";

// ---------------------------------------------------------------------------
// Pino logger — pretty in dev, JSON in production
// ---------------------------------------------------------------------------
export const logger = pino(
  env.NODE_ENV === "production"
    ? { level: "info" }
    : {
        level: "debug",
        transport: {
          target: "pino-pretty",
          options: { colorize: true, translateTime: "SYS:standard", ignore: "pid,hostname" },
        },
      }
);

// ---------------------------------------------------------------------------
// Elysia plugin — Request ID / Correlation ID + request logging
//
// Flow:
//   1. Read `X-Request-ID` from the incoming request header.
//      If absent, generate a fresh UUID (crypto.randomUUID).
//   2. Expose `requestId` on the Elysia context so any route/controller
//      can read it via `{ requestId }` destructuring.
//   3. Echo the ID back as `X-Request-ID` response header so clients /
//      API gateways can correlate their own logs.
//   4. Include `requestId` in every log entry — grep by ID to trace the
//      full lifecycle of a single request across all log lines.
// ---------------------------------------------------------------------------
export const loggerPlugin = new Elysia({ name: "logger" })
  .derive(({ request }) => {
    const requestId =
      request.headers.get("x-request-id") ?? crypto.randomUUID();
    const startTime = Date.now();
    return { requestId, startTime };
  })
  .onBeforeHandle(({ request, requestId }) => {
    logger.debug(
      { requestId, method: request.method, url: request.url },
      `→ ${request.method} ${new URL(request.url).pathname}`
    );
  })
  .onAfterResponse(({ request, set, startTime, requestId }) => {
    // Echo the correlation ID back to the caller
    set.headers["x-request-id"] = requestId;

    const duration = Date.now() - startTime;
    logger.info(
      {
        requestId,
        method: request.method,
        url: request.url,
        status: set.status ?? 200,
        durationMs: duration,
      },
      `← ${request.method} ${new URL(request.url).pathname} ${set.status ?? 200} — ${duration}ms`
    );
  })
  .onError(({ request, error, requestId }) => {
    logger.error(
      { requestId, method: request.method, url: request.url, err: error },
      `✖ ${request.method} ${new URL(request.url).pathname} — ${error instanceof Error ? error.message : String(error)}`
    );
  });
