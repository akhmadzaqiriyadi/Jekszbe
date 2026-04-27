import { redis, redisKeys } from "../config/redis";

interface RateLimitOptions {
  /** Max requests allowed within `window` seconds */
  max: number;
  /** Window duration in seconds */
  window: number;
  /** Key prefix in Redis */
  prefix?: string;
}

/**
 * Elysia-compatible rate limiter backed by Redis.
 * Uses a sliding-window counter (INCR + EXPIRE pattern).
 *
 * @returns `null` if within limit, or an error Response object if throttled.
 */
export async function rateLimiter(
  ctx: { request: Request },
  { max, window, prefix = "rl" }: RateLimitOptions
): Promise<null | { error: string; retryAfter: number }> {
  // Prefer CF-Connecting-IP header in production (behind a proxy)
  const ip =
    ctx.request.headers.get("cf-connecting-ip") ||
    ctx.request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown";

  const key = redisKeys.rateLimit(prefix, ip);

  try {
    const pipeline = redis.pipeline();
    pipeline.incr(key);
    pipeline.ttl(key);

    const [[, count], [, ttl]] = (await pipeline.exec()) as [[null, number], [null, number]];

    // On first request — set the expiry window
    if (count === 1) {
      await redis.expire(key, window);
    }

    if (count > max) {
      const retryAfter = ttl > 0 ? ttl : window;
      return { error: "Too Many Requests", retryAfter };
    }
  } catch (err) {
    console.warn("⚠️ Redis rate limiter fallback:", (err as Error).message);
    return null;
  }

  return null;
}
