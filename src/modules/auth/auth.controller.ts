import { success } from "../../shared/utils/pagination";
import { authService } from "./auth.service";

type AllowClaimValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | AllowClaimValue[]
  | { [key: string]: AllowClaimValue };

type LoginBody = {
  email: string;
  password: string;
};

type PasswordEmailBody = {
  email: string;
};

type ResetPasswordBody = {
  token: string;
  password: string;
};

type RefreshTokenBody = {
  refreshToken: string;
};

type LogoutBody = {
  refreshToken?: string;
};

type SessionClaims = {
  iat?: number;
  exp?: number;
  tv?: number;
  sid?: string;
};

type SessionMeta = {
  ipAddress?: string | null;
  userAgent?: string | null;
};

type JwtSignValue = Record<string, AllowClaimValue>;
type JwtSigner = (signValue: JwtSignValue) => Promise<string>;

// ---------------------------------------------------------------------------
// Auth Controller
// ---------------------------------------------------------------------------
export const authController = {
  /**
   * POST /auth/login
   * Returns a signed JWT on successful credential verification.
   */
  async login(body: LoginBody, sign: JwtSigner, sessionMeta?: SessionMeta) {
    const { email, password } = body;
    const payload = await authService.login(email, password);

    const { refreshToken, sessionId } = await authService.createRefreshTokenSession(payload, sessionMeta);

    const accessToken = await sign({
      sub: payload.userId,
      roleId: payload.roleId,
      name: payload.name,
      tv: payload.tokenVersion,
      sid: sessionId,
      jti: crypto.randomUUID(),
    });

    return success(
      {
        // Backward compatibility for existing clients/tests
        token: accessToken,
        accessToken,
        refreshToken,
        sessionId,
        user: payload,
      },
      "Login successful"
    );
  },

  /**
   * POST /auth/refresh-token
   */
  async refreshToken(body: RefreshTokenBody, sign: JwtSigner) {
    const { payload, refreshToken, sessionId } = await authService.rotateRefreshTokenSession(
      body.refreshToken
    );

    const accessToken = await sign({
      sub: payload.userId,
      roleId: payload.roleId,
      name: payload.name,
      tv: payload.tokenVersion,
      sid: sessionId,
      jti: crypto.randomUUID(),
    });

    return success(
      {
        token: accessToken,
        accessToken,
        refreshToken,
        sessionId,
        user: payload,
      },
      "Token refreshed"
    );
  },

  /**
   * POST /auth/forgot-password
   * Always returns 200 to avoid email enumeration attacks.
   */
  async forgotPassword(body: PasswordEmailBody) {
    const { email } = body;
    await authService.forgotPassword(email);
    return success(null, "If the email exists, a reset link has been sent");
  },

  /**
   * POST /auth/reset-password
   */
  async resetPassword(body: ResetPasswordBody) {
    const { token, password } = body;
    await authService.resetPassword(token, password);
    return success(null, "Password has been reset successfully");
  },

  /**
   * POST /auth/logout
   */
  async logout(body?: LogoutBody) {
    if (body?.refreshToken) {
      await authService.revokeRefreshTokenSession(body.refreshToken);
    }
    return success(null, "Logout successful");
  },

  /**
   * GET /auth/session
   */
  async session(userId: string, claims?: SessionClaims) {
    await authService.validateTokenVersion(userId, claims?.tv);
    const user = await authService.getSessionUser(userId);

    return success(
      {
        user,
        token: {
          issuedAt: claims?.iat ?? null,
          expiresAt: claims?.exp ?? null,
          sessionId: claims?.sid ?? null,
        },
      },
      "Session fetched"
    );
  },

  async listSessions(userId: string, currentSessionId?: string, tokenVersion?: number) {
    await authService.validateTokenVersion(userId, tokenVersion);
    const sessions = await authService.listUserSessions(userId, currentSessionId);
    return success(sessions, "Sessions fetched");
  },

  async revokeSession(userId: string, sessionId: string, tokenVersion?: number) {
    await authService.validateTokenVersion(userId, tokenVersion);
    await authService.revokeSession(userId, sessionId);
    return success(null, "Session revoked");
  },

  async logoutAll(userId: string, tokenVersion?: number) {
    await authService.validateTokenVersion(userId, tokenVersion);
    await authService.bumpTokenVersion(userId);
    await authService.revokeAllSessions(userId);

    return success(null, "Logged out from all devices");
  },
};
