import Redis from "ioredis";
import { env } from "./env";

// ---------------------------------------------------------------------------
// Singleton Redis client
// ---------------------------------------------------------------------------
export const redis = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: 3,
  lazyConnect: true,
  enableReadyCheck: true,
});

redis.on("connect", () => console.info("✅ Redis connected"));
redis.on("error", (err) => console.error("❌ Redis error:", err.message));

const KEY_PREFIX = "app:v1";

export const redisKeys = {
  tokenBlacklist: (token: string) => `${KEY_PREFIX}:auth:blacklist:${token}`,
  refreshToken: (token: string) => `${KEY_PREFIX}:auth:refresh:${token}`,
  authSession: (userId: string, sessionId: string) => `${KEY_PREFIX}:auth:session:${userId}:${sessionId}`,
  authSessionPattern: (userId: string) => `${KEY_PREFIX}:auth:session:${userId}:*`,
  permission: (roleId: string, action: string) => `${KEY_PREFIX}:auth:perm:${roleId}:${action}`,
  permissionPattern: (roleId: string) => `${KEY_PREFIX}:auth:perm:${roleId}:*`,
  passwordReset: (token: string) => `${KEY_PREFIX}:auth:pwd-reset:${token}`,
  rateLimit: (prefix: string, key: string) => `${KEY_PREFIX}:rl:${prefix}:${key}`,
  idempotency: (scope: string, idempotencyKey: string) =>
    `${KEY_PREFIX}:idem:${scope}:${idempotencyKey}`,
};

export async function redisGetSafe(key: string): Promise<string | null> {
  try {
    return await redis.get(key);
  } catch (err) {
    console.warn("⚠️ Redis GET fallback:", (err as Error).message);
    return null;
  }
}

export async function redisSetSafe(
  key: string,
  value: string,
  ttlSeconds?: number
): Promise<boolean> {
  try {
    if (ttlSeconds && ttlSeconds > 0) {
      await redis.set(key, value, "EX", ttlSeconds);
    } else {
      await redis.set(key, value);
    }
    return true;
  } catch (err) {
    console.warn("⚠️ Redis SET fallback:", (err as Error).message);
    return false;
  }
}

export async function redisDelSafe(...keys: string[]): Promise<number> {
  if (keys.length === 0) return 0;

  try {
    return await redis.del(...keys);
  } catch (err) {
    console.warn("⚠️ Redis DEL fallback:", (err as Error).message);
    return 0;
  }
}

export async function redisDeleteByPatternSafe(pattern: string): Promise<number> {
  let deleted = 0;
  let cursor = "0";

  try {
    do {
      const [nextCursor, keys] = await redis.scan(cursor, "MATCH", pattern, "COUNT", 100);
      cursor = nextCursor;

      if (keys.length > 0) {
        deleted += await redis.del(...keys);
      }
    } while (cursor !== "0");

    return deleted;
  } catch (err) {
    console.warn("⚠️ Redis SCAN/DEL fallback:", (err as Error).message);
    return deleted;
  }
}

export async function redisMGetSafe(keys: string[]): Promise<Array<string | null>> {
  if (keys.length === 0) {
    return [];
  }

  try {
    return await redis.mget(...keys);
  } catch (err) {
    console.warn("⚠️ Redis MGET fallback:", (err as Error).message);
    return keys.map(() => null);
  }
}

export async function redisScanKeysSafe(pattern: string, count = 100): Promise<string[]> {
  const keys: string[] = [];
  let cursor = "0";

  try {
    do {
      const [nextCursor, matched] = await redis.scan(cursor, "MATCH", pattern, "COUNT", count);
      cursor = nextCursor;
      if (matched.length > 0) {
        keys.push(...matched);
      }
    } while (cursor !== "0");
  } catch (err) {
    console.warn("⚠️ Redis SCAN fallback:", (err as Error).message);
  }

  return keys;
}

// ---------------------------------------------------------------------------
// Graceful close — call this during SIGTERM / SIGINT
// ---------------------------------------------------------------------------
export async function closeRedis(): Promise<void> {
  await redis.quit();
}
