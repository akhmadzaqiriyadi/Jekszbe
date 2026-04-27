import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "../src/config/db";
import { users } from "../src/db/schema/index";
import {
  fixtures,
  getJwtToken,
  jsonRequest,
  MEMBER_EMAIL,
  SUPERADMIN_EMAIL,
  SUPERADMIN_PASSWORD,
} from "./setup";

test("protected endpoints reject requests without a token", async () => {
  const response = await jsonRequest("/api/v1/users?page=1&limit=5", {}, { method: "GET" });

  expect(response.status).toBe(401);
});

test("protected endpoints reject malformed tokens", async () => {
  const response = await jsonRequest(
    "/api/v1/users?page=1&limit=5",
    {},
    {
      method: "GET",
      headers: {
        authorization: "Bearer totally-not-a-valid-jwt",
      },
    }
  );

  expect(response.status).toBe(401);
});

test("member role is forbidden from deleting users", async () => {
  const token = await getJwtToken(MEMBER_EMAIL, "Member1234!");

  const response = await jsonRequest(
    `/api/v1/users/${fixtures.users.deleteTarget}`,
    {},
    {
      method: "DELETE",
      headers: {
        authorization: `Bearer ${token}`,
      },
    }
  );

  expect(response.status).toBe(403);
});

test("superadmin can delete a user", async () => {
  const token = await getJwtToken(SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD);
  const targetId = fixtures.users.searchUsers[0];

  const response = await jsonRequest(
    `/api/v1/users/${targetId}`,
    {},
    {
      method: "DELETE",
      headers: {
        authorization: `Bearer ${token}`,
      },
    }
  );

  expect(response.status).toBe(200);

  const deleted = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
  expect(deleted).toHaveLength(1);
  expect(deleted[0].deletedAt).not.toBeNull();
});