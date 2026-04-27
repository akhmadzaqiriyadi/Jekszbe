import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "../src/config/db";
import { passwordResets, users } from "../src/db/schema/index";
import {
  getJwtToken,
  jsonRequest,
  request,
  SUPERADMIN_EMAIL,
  SUPERADMIN_PASSWORD,
  sendMailMock,
} from "./setup";

test("login returns a JWT token for valid credentials", async () => {
  const response = await jsonRequest(
    "/api/v1/auth/login",
    {
      email: SUPERADMIN_EMAIL,
      password: SUPERADMIN_PASSWORD,
    },
    { method: "POST" }
  );

  expect(response.status).toBe(200);

  const payload = await response.json();
  expect(payload.success).toBe(true);
  expect(payload.data.token).toBeTypeOf("string");
  expect(payload.data.accessToken).toBeTypeOf("string");
  expect(payload.data.refreshToken).toBeTypeOf("string");
  expect(payload.data.sessionId).toBeTypeOf("string");
  expect(payload.data.user.tokenVersion).toBeTypeOf("number");
  expect(payload.data.user.email).toBe(SUPERADMIN_EMAIL);
});

test("login rejects an incorrect password", async () => {
  const response = await jsonRequest(
    "/api/v1/auth/login",
    {
      email: SUPERADMIN_EMAIL,
      password: "WrongPassword123!",
    },
    { method: "POST" }
  );

  expect(response.status).toBe(401);
});

test("login rejects an unknown email", async () => {
  const response = await jsonRequest(
    "/api/v1/auth/login",
    {
      email: "missing@example.com",
      password: "Whatever123!",
    },
    { method: "POST" }
  );

  expect(response.status).toBe(401);
});

test("login is rate-limited after repeated failed attempts from same IP", async () => {
  const fixedIp = `198.51.100.${Math.floor(Math.random() * 200) + 1}-${crypto.randomUUID()}`;

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const response = await jsonRequest(
      "/api/v1/auth/login",
      {
        email: SUPERADMIN_EMAIL,
        password: "WrongPassword123!",
      },
      {
        method: "POST",
        headers: {
          "x-forwarded-for": fixedIp,
        },
      }
    );

    expect(response.status).toBe(401);
  }

  const blockedResponse = await jsonRequest(
    "/api/v1/auth/login",
    {
      email: SUPERADMIN_EMAIL,
      password: "WrongPassword123!",
    },
    {
      method: "POST",
      headers: {
        "x-forwarded-for": fixedIp,
      },
    }
  );

  expect(blockedResponse.status).toBe(429);
});

test("forgot password sends a mocked email and stores a reset token", async () => {
  const response = await jsonRequest(
    "/api/v1/auth/forgot-password",
    {
      email: SUPERADMIN_EMAIL,
    },
    { method: "POST" }
  );

  expect(response.status).toBe(200);
  expect(sendMailMock).toHaveBeenCalled();

  const [resetToken] = await db
    .select()
    .from(passwordResets)
    .where(eq(passwordResets.email, SUPERADMIN_EMAIL))
    .limit(1);

  expect(resetToken).toBeDefined();
  expect(resetToken?.token).toBeTypeOf("string");
  expect(resetToken?.expiresAt.getTime()).toBeGreaterThan(Date.now());
});

test("reset password with a valid token allows login with the new password", async () => {
  await jsonRequest(
    "/api/v1/auth/forgot-password",
    {
      email: SUPERADMIN_EMAIL,
    },
    { method: "POST" }
  );

  const [resetToken] = await db
    .select()
    .from(passwordResets)
    .where(eq(passwordResets.email, SUPERADMIN_EMAIL))
    .limit(1);

  expect(resetToken).toBeDefined();

  const newPassword = "NewPassword123!";
  const response = await jsonRequest(
    "/api/v1/auth/reset-password",
    {
      token: resetToken!.token,
      password: newPassword,
    },
    { method: "POST" }
  );

  expect(response.status).toBe(200);

  const loginResponse = await jsonRequest(
    "/api/v1/auth/login",
    {
      email: SUPERADMIN_EMAIL,
      password: newPassword,
    },
    { method: "POST" }
  );

  expect(loginResponse.status).toBe(200);

  const refreshedUser = await db.query.users.findFirst({
    where: eq(users.email, SUPERADMIN_EMAIL),
  });

  expect(refreshedUser).toBeDefined();
  expect(refreshedUser && (await Bun.password.verify(newPassword, refreshedUser.password))).toBe(
    true
  );

  await db.update(users).set({ password: await Bun.password.hash(SUPERADMIN_PASSWORD) }).where(
    eq(users.email, SUPERADMIN_EMAIL)
  );
});

test("reset password rejects an invalid token", async () => {
  const response = await jsonRequest(
    "/api/v1/auth/reset-password",
    {
      token: "invalid-token-value",
      password: "AnotherPassword123!",
    },
    { method: "POST" }
  );

  expect(response.status).toBe(400);
});

test("login helper returns a reusable JWT token", async () => {
  const token = await getJwtToken(SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD);

  expect(token).toBeTypeOf("string");
  expect(token.length).toBeGreaterThan(10);
});

test("session endpoint returns current authenticated user", async () => {
  const token = await getJwtToken(SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD);

  const response = await request("/api/v1/auth/session", {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`,
    },
  });

  expect(response.status).toBe(200);
  const payload = await response.json();

  expect(payload.success).toBe(true);
  expect(payload.data.user.email).toBe(SUPERADMIN_EMAIL);
  expect(payload.data.token.issuedAt).toBeTypeOf("number");
  expect(payload.data.token.expiresAt).toBeTypeOf("number");
  expect(payload.data.token.sessionId).toBeTypeOf("string");
  expect(payload.data.user.tokenVersion).toBeTypeOf("number");
});

test("sessions endpoint lists current session", async () => {
  const loginResponse = await jsonRequest(
    "/api/v1/auth/login",
    {
      email: SUPERADMIN_EMAIL,
      password: SUPERADMIN_PASSWORD,
    },
    { method: "POST" }
  );

  expect(loginResponse.status).toBe(200);
  const loginPayload = await loginResponse.json();

  const token = loginPayload.data.token as string;
  const sessionId = loginPayload.data.sessionId as string;

  const sessionsResponse = await request("/api/v1/auth/sessions", {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`,
    },
  });

  expect(sessionsResponse.status).toBe(200);
  const sessionsPayload = await sessionsResponse.json();

  expect(Array.isArray(sessionsPayload.data)).toBe(true);
  expect(
    sessionsPayload.data.some(
      (session: { sessionId: string; isCurrent: boolean }) =>
        session.sessionId === sessionId && session.isCurrent === true
    )
  ).toBe(true);
});

test("revoke session invalidates its refresh token", async () => {
  const loginResponse = await jsonRequest(
    "/api/v1/auth/login",
    {
      email: SUPERADMIN_EMAIL,
      password: SUPERADMIN_PASSWORD,
    },
    { method: "POST" }
  );

  expect(loginResponse.status).toBe(200);
  const loginPayload = await loginResponse.json();

  const token = loginPayload.data.token as string;
  const refreshToken = loginPayload.data.refreshToken as string;
  const sessionId = loginPayload.data.sessionId as string;

  const revokeResponse = await request(`/api/v1/auth/sessions/${sessionId}`, {
    method: "DELETE",
    headers: {
      authorization: `Bearer ${token}`,
    },
  });

  expect(revokeResponse.status).toBe(200);

  const refreshResponse = await jsonRequest(
    "/api/v1/auth/refresh-token",
    {
      refreshToken,
    },
    { method: "POST" }
  );

  expect(refreshResponse.status).toBe(401);
});

test("logout-all invalidates current access token and refresh token", async () => {
  const loginResponse = await jsonRequest(
    "/api/v1/auth/login",
    {
      email: SUPERADMIN_EMAIL,
      password: SUPERADMIN_PASSWORD,
    },
    { method: "POST" }
  );

  expect(loginResponse.status).toBe(200);
  const loginPayload = await loginResponse.json();

  const token = loginPayload.data.token as string;
  const refreshToken = loginPayload.data.refreshToken as string;

  const logoutAllResponse = await request("/api/v1/auth/logout-all", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
    },
  });

  expect(logoutAllResponse.status).toBe(200);

  const protectedResponse = await jsonRequest(
    "/api/v1/users?page=1&limit=5",
    {},
    {
      method: "GET",
      headers: {
        authorization: `Bearer ${token}`,
      },
    }
  );

  expect(protectedResponse.status).toBe(401);

  const refreshResponse = await jsonRequest(
    "/api/v1/auth/refresh-token",
    {
      refreshToken,
    },
    { method: "POST" }
  );

  expect(refreshResponse.status).toBe(401);
});

test("session endpoint rejects request without token", async () => {
  const response = await request("/api/v1/auth/session", {
    method: "GET",
  });

  expect(response.status).toBe(401);
});

test("session endpoint rejects malformed token", async () => {
  const response = await request("/api/v1/auth/session", {
    method: "GET",
    headers: {
      authorization: "Bearer malformed.jwt.token",
    },
  });

  expect(response.status).toBe(401);
});

test("session endpoint rejects blacklisted token", async () => {
  const loginResponse = await jsonRequest(
    "/api/v1/auth/login",
    {
      email: SUPERADMIN_EMAIL,
      password: SUPERADMIN_PASSWORD,
    },
    { method: "POST" }
  );

  expect(loginResponse.status).toBe(200);
  const loginPayload = await loginResponse.json();

  const token = loginPayload.data.token as string;
  const refreshToken = loginPayload.data.refreshToken as string;

  const logoutResponse = await request("/api/v1/auth/logout", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ refreshToken }),
  });

  expect(logoutResponse.status).toBe(200);

  const sessionResponse = await request("/api/v1/auth/session", {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`,
    },
  });

  expect(sessionResponse.status).toBe(401);
});

test("refresh token rotates and old refresh token becomes invalid", async () => {
  const loginResponse = await jsonRequest(
    "/api/v1/auth/login",
    {
      email: SUPERADMIN_EMAIL,
      password: SUPERADMIN_PASSWORD,
    },
    { method: "POST" }
  );

  expect(loginResponse.status).toBe(200);
  const loginPayload = await loginResponse.json();

  const firstRefreshToken = loginPayload.data.refreshToken as string;
  expect(firstRefreshToken).toBeTypeOf("string");

  const refreshResponse = await jsonRequest(
    "/api/v1/auth/refresh-token",
    {
      refreshToken: firstRefreshToken,
    },
    { method: "POST" }
  );

  expect(refreshResponse.status).toBe(200);
  const refreshPayload = await refreshResponse.json();

  const secondRefreshToken = refreshPayload.data.refreshToken as string;
  expect(secondRefreshToken).toBeTypeOf("string");
  expect(secondRefreshToken).not.toBe(firstRefreshToken);

  const reuseOldRefreshResponse = await jsonRequest(
    "/api/v1/auth/refresh-token",
    {
      refreshToken: firstRefreshToken,
    },
    { method: "POST" }
  );

  expect(reuseOldRefreshResponse.status).toBe(401);
});

test("logout blacklists token so it cannot access protected routes", async () => {
  const loginResponse = await jsonRequest(
    "/api/v1/auth/login",
    {
      email: SUPERADMIN_EMAIL,
      password: SUPERADMIN_PASSWORD,
    },
    { method: "POST" }
  );

  expect(loginResponse.status).toBe(200);
  const loginPayload = await loginResponse.json();

  const token = loginPayload.data.token as string;
  const refreshToken = loginPayload.data.refreshToken as string;

  const logoutResponse = await request("/api/v1/auth/logout", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ refreshToken }),
  });

  expect(logoutResponse.status).toBe(200);

  const afterLogoutResponse = await jsonRequest(
    "/api/v1/users?page=1&limit=5",
    {},
    {
      method: "GET",
      headers: {
        authorization: `Bearer ${token}`,
      },
    }
  );

  expect(afterLogoutResponse.status).toBe(401);

  const refreshAfterLogoutResponse = await jsonRequest(
    "/api/v1/auth/refresh-token",
    { refreshToken },
    { method: "POST" }
  );

  expect(refreshAfterLogoutResponse.status).toBe(401);
});