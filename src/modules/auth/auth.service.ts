import { randomBytes } from "node:crypto";
import {
  redisDelSafe,
  redisGetSafe,
  redisKeys,
  redisMGetSafe,
  redisScanKeysSafe,
  redisSetSafe,
} from "../../config/redis";
import { sendPasswordResetEmail } from "../../shared/services/email.service";
import { authRepository } from "./auth.repository";

type AuthUserPayload = {
  userId: string;
  roleId: string | null;
  name: string;
  email: string;
  tokenVersion: number;
};

export type AuthSessionMeta = {
  ipAddress?: string | null;
  userAgent?: string | null;
};

export type AuthSessionSummary = {
  sessionId: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  lastRotatedAt: string;
  expiresAt: string;
  isCurrent: boolean;
};

type RefreshSessionPayload = {
  sessionId: string;
  payload: AuthUserPayload;
};

type SessionRecord = {
  sessionId: string;
  userId: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  lastRotatedAt: string;
  expiresAt: string;
  refreshToken: string;
};

const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

function newRefreshToken(): string {
  return randomBytes(48).toString("hex");
}

function parseRefreshSessionPayload(raw: string | null): RefreshSessionPayload | null {
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as RefreshSessionPayload;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.sessionId !== "string" ||
      !parsed.payload ||
      typeof parsed.payload !== "object" ||
      typeof parsed.payload.userId !== "string" ||
      typeof parsed.payload.email !== "string" ||
      typeof parsed.payload.name !== "string" ||
      typeof parsed.payload.tokenVersion !== "number"
    ) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

function parseSessionRecord(raw: string | null): SessionRecord | null {
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as SessionRecord;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.sessionId !== "string" ||
      typeof parsed.userId !== "string" ||
      typeof parsed.createdAt !== "string" ||
      typeof parsed.lastRotatedAt !== "string" ||
      typeof parsed.expiresAt !== "string" ||
      typeof parsed.refreshToken !== "string"
    ) {
      return null;
    }

    return {
      ...parsed,
      ipAddress: typeof parsed.ipAddress === "string" ? parsed.ipAddress : null,
      userAgent: typeof parsed.userAgent === "string" ? parsed.userAgent : null,
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Auth Service — business logic for login, forgot & reset password
// ---------------------------------------------------------------------------
export const authService = {
  /**
   * Login: verify credentials, return user payload for JWT signing.
   * Does NOT create the JWT here — that's done in the controller via @elysiajs/jwt.
   */
  async login(email: string, password: string): Promise<AuthUserPayload> {
    const user = await authRepository.findUserByEmail(email);
    if (!user) throw new Error("Invalid email or password");
    if (!user.isActive) throw new Error("Account is disabled");

    const valid = await Bun.password.verify(password, user.password);
    if (!valid) throw new Error("Invalid email or password");

    return {
      userId: user.id,
      roleId: user.roleId,
      name: user.name,
      email: user.email,
      tokenVersion: user.tokenVersion,
    };
  },

  async createRefreshTokenSession(
    payload: AuthUserPayload,
    meta?: AuthSessionMeta
  ): Promise<{ refreshToken: string; sessionId: string }> {
    const refreshToken = newRefreshToken();
    const sessionId = crypto.randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1_000);

    const sessionRecord: SessionRecord = {
      sessionId,
      userId: payload.userId,
      ipAddress: meta?.ipAddress ?? null,
      userAgent: meta?.userAgent ?? null,
      createdAt: now.toISOString(),
      lastRotatedAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      refreshToken,
    };

    const refreshValue: RefreshSessionPayload = { sessionId, payload };

    await redisSetSafe(
      redisKeys.refreshToken(refreshToken),
      JSON.stringify(refreshValue),
      REFRESH_TOKEN_TTL_SECONDS
    );

    await redisSetSafe(
      redisKeys.authSession(payload.userId, sessionId),
      JSON.stringify(sessionRecord),
      REFRESH_TOKEN_TTL_SECONDS
    );

    return { refreshToken, sessionId };
  },

  async rotateRefreshTokenSession(oldRefreshToken: string): Promise<{
    payload: AuthUserPayload;
    refreshToken: string;
    sessionId: string;
  }> {
    const parsed = parseRefreshSessionPayload(
      await redisGetSafe(redisKeys.refreshToken(oldRefreshToken))
    );
    if (!parsed) {
      throw new Error("Invalid or expired refresh token");
    }

    const { payload, sessionId } = parsed;
    const sessionKey = redisKeys.authSession(payload.userId, sessionId);
    const existingSession = parseSessionRecord(await redisGetSafe(sessionKey));
    const now = new Date();
    const nextRefreshToken = newRefreshToken();
    const nextExpiry = new Date(now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1_000);

    const sessionRecord: SessionRecord = {
      sessionId,
      userId: payload.userId,
      ipAddress: existingSession?.ipAddress ?? null,
      userAgent: existingSession?.userAgent ?? null,
      createdAt: existingSession?.createdAt ?? now.toISOString(),
      lastRotatedAt: now.toISOString(),
      expiresAt: nextExpiry.toISOString(),
      refreshToken: nextRefreshToken,
    };

    await redisSetSafe(
      redisKeys.refreshToken(nextRefreshToken),
      JSON.stringify({ sessionId, payload } satisfies RefreshSessionPayload),
      REFRESH_TOKEN_TTL_SECONDS
    );

    await redisSetSafe(sessionKey, JSON.stringify(sessionRecord), REFRESH_TOKEN_TTL_SECONDS);

    await redisDelSafe(redisKeys.refreshToken(oldRefreshToken));

    return { payload, refreshToken: nextRefreshToken, sessionId };
  },

  async revokeRefreshTokenSession(refreshToken: string): Promise<void> {
    const parsed = parseRefreshSessionPayload(await redisGetSafe(redisKeys.refreshToken(refreshToken)));

    if (parsed) {
      await redisDelSafe(redisKeys.authSession(parsed.payload.userId, parsed.sessionId));
    }

    await redisDelSafe(redisKeys.refreshToken(refreshToken));
  },

  async listUserSessions(userId: string, currentSessionId?: string): Promise<AuthSessionSummary[]> {
    const keys = await redisScanKeysSafe(redisKeys.authSessionPattern(userId));
    const values = await redisMGetSafe(keys);

    const sessions = values
      .map((raw) => parseSessionRecord(raw))
      .filter((item): item is SessionRecord => item !== null)
      .sort((a, b) => Date.parse(b.lastRotatedAt) - Date.parse(a.lastRotatedAt));

    return sessions.map((item) => ({
      sessionId: item.sessionId,
      ipAddress: item.ipAddress,
      userAgent: item.userAgent,
      createdAt: item.createdAt,
      lastRotatedAt: item.lastRotatedAt,
      expiresAt: item.expiresAt,
      isCurrent: currentSessionId === item.sessionId,
    }));
  },

  async revokeSession(userId: string, sessionId: string): Promise<void> {
    const sessionKey = redisKeys.authSession(userId, sessionId);
    const session = parseSessionRecord(await redisGetSafe(sessionKey));

    if (!session) {
      throw new Error("Session not found");
    }

    await redisDelSafe(sessionKey, redisKeys.refreshToken(session.refreshToken));
  },

  async revokeAllSessions(userId: string): Promise<void> {
    const keys = await redisScanKeysSafe(redisKeys.authSessionPattern(userId));
    const values = await redisMGetSafe(keys);

    const refreshKeys = values
      .map((raw) => parseSessionRecord(raw))
      .filter((item): item is SessionRecord => item !== null)
      .map((session) => redisKeys.refreshToken(session.refreshToken));

    await redisDelSafe(...keys, ...refreshKeys);
  },

  async bumpTokenVersion(userId: string): Promise<number> {
    return authRepository.incrementUserTokenVersion(userId);
  },

  async validateTokenVersion(userId: string, tokenVersion: number | undefined): Promise<void> {
    if (typeof tokenVersion !== "number") {
      throw new Error("Unauthorized: invalid token");
    }

    const current = await authRepository.findUserTokenVersion(userId);
    if (current === null) {
      throw new Error("User not found");
    }

    if (current !== tokenVersion) {
      throw new Error("Unauthorized: token has expired");
    }
  },

  async getSessionUser(userId: string): Promise<AuthUserPayload> {
    const user = await authRepository.findUserById(userId);
    if (!user) throw new Error("User not found");
    if (!user.isActive) throw new Error("Account is disabled");

    return {
      userId: user.id,
      roleId: user.roleId,
      name: user.name,
      email: user.email,
      tokenVersion: user.tokenVersion,
    };
  },

  /**
   * Forgot password: generate a secure random token, persist it (1 hour TTL),
   * and send a reset link via email.
   */
  async forgotPassword(email: string): Promise<void> {
    const user = await authRepository.findUserByEmail(email);
    // Always respond OK — don't leak whether the email exists
    if (!user) return;

    const token = randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 60 * 60 * 1_000); // +1 hour

    await redisSetSafe(redisKeys.passwordReset(token), email, 60 * 60);
    await authRepository.upsertPasswordReset(email, token, expiresAt);
    await sendPasswordResetEmail(email, token);
  },

  /**
   * Reset password: validate token, hash new password, update user, delete token.
   */
  async resetPassword(token: string, newPassword: string): Promise<void> {
    const redisEmail = await redisGetSafe(redisKeys.passwordReset(token));

    let emailFromToken = redisEmail;
    if (!emailFromToken) {
      const record = await authRepository.findValidResetToken(token);
      if (!record) throw new Error("Invalid or expired reset token");
      emailFromToken = record.email;
    }

    const user = await authRepository.findUserByEmail(emailFromToken);
    if (!user) throw new Error("User not found");

    const hashed = await Bun.password.hash(newPassword);
    await authRepository.updateUserPassword(user.id, hashed);
    await redisDelSafe(redisKeys.passwordReset(token));
    await authRepository.deleteResetToken(token);
  },
};
