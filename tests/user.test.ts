import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "../src/config/db";
import { auditLogs, users } from "../src/db/schema/index";
import {
  fixtures,
  getJwtToken,
  jsonRequest,
  request,
  SUPERADMIN_EMAIL,
  SUPERADMIN_PASSWORD,
} from "./setup";

test("users endpoint returns paginated filtered results", async () => {
  const token = await getJwtToken(SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD);

  const response = await jsonRequest(
    "/api/v1/users?page=1&limit=5&search=test",
    {},
    {
      method: "GET",
      headers: {
        authorization: `Bearer ${token}`,
      },
    }
  );

  expect(response.status).toBe(200);

  const payload = await response.json();
  expect(Array.isArray(payload.data)).toBe(true);
  expect(payload.data).toHaveLength(5);
  expect(payload.meta).toMatchObject({
    total: 6,
    page: 1,
    limit: 5,
  });
});

test("create user hashes the password and rejects duplicate emails", async () => {
  const token = await getJwtToken(SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD);
  const email = "fresh-user@example.com";
  const rawPassword = "FreshUser123!";

  const response = await jsonRequest(
    "/api/v1/users",
    {
      name: "Fresh User",
      email,
      password: rawPassword,
      roleId: fixtures.roles.member,
    },
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
      },
    }
  );

  expect(response.status).toBe(201);

  const created = await db.select().from(users).where(eq(users.email, email)).limit(1);
  expect(created).toHaveLength(1);
  expect(created[0].password).not.toBe(rawPassword);
  expect(await Bun.password.verify(rawPassword, created[0].password)).toBe(true);

  const duplicateResponse = await jsonRequest(
    "/api/v1/users",
    {
      name: "Fresh User 2",
      email,
      password: "AnotherFresh123!",
      roleId: fixtures.roles.member,
    },
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
      },
    }
  );

  expect(duplicateResponse.status).toBe(409);
});

test("create user is idempotent when idempotency-key is reused", async () => {
  const token = await getJwtToken(SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD);
  const email = `idem-${Date.now()}@example.com`;
  const idempotencyKey = `user-create-${crypto.randomUUID()}`;

  const firstResponse = await jsonRequest(
    "/api/v1/users",
    {
      name: "Idempotent User",
      email,
      password: "Idempotent123!",
      roleId: fixtures.roles.member,
    },
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "idempotency-key": idempotencyKey,
      },
    }
  );

  expect(firstResponse.status).toBe(201);
  const firstPayload = await firstResponse.json();

  const secondResponse = await jsonRequest(
    "/api/v1/users",
    {
      name: "Idempotent User",
      email,
      password: "Idempotent123!",
      roleId: fixtures.roles.member,
    },
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "idempotency-key": idempotencyKey,
      },
    }
  );

  expect(secondResponse.status).toBe(201);
  const secondPayload = await secondResponse.json();

  expect(secondPayload.data.id).toBe(firstPayload.data.id);

  const rows = await db.select().from(users).where(eq(users.email, email));
  expect(rows).toHaveLength(1);
});

test("update and delete return 404 for unknown ids", async () => {
  const token = await getJwtToken(SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD);
  const missingId = "123e4567-e89b-12d3-a456-426614174999";

  const updateResponse = await jsonRequest(
    `/api/v1/users/${missingId}`,
    {
      name: "Missing User",
    },
    {
      method: "PUT",
      headers: {
        authorization: `Bearer ${token}`,
      },
    }
  );

  expect(updateResponse.status).toBe(404);

  const deleteResponse = await jsonRequest(
    `/api/v1/users/${missingId}`,
    {},
    {
      method: "DELETE",
      headers: {
        authorization: `Bearer ${token}`,
      },
    }
  );

  expect(deleteResponse.status).toBe(404);
});

test("soft delete hides user from API and restore brings it back", async () => {
  const token = await getJwtToken(SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD);
  const email = "soft-delete-target@example.com";

  const createResponse = await jsonRequest(
    "/api/v1/users",
    {
      name: "Soft Delete Target",
      email,
      password: "SoftDelete123!",
      roleId: fixtures.roles.member,
    },
    {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    }
  );

  expect(createResponse.status).toBe(201);
  const createdPayload = await createResponse.json();
  const createdUserId = createdPayload.data.id as string;

  const deleteResponse = await jsonRequest(
    `/api/v1/users/${createdUserId}`,
    {},
    {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}` },
    }
  );

  expect(deleteResponse.status).toBe(200);

  const hiddenResponse = await jsonRequest(
    `/api/v1/users/${createdUserId}`,
    {},
    {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
    }
  );

  expect(hiddenResponse.status).toBe(404);

  const deletedRow = await db.select().from(users).where(eq(users.id, createdUserId)).limit(1);
  expect(deletedRow).toHaveLength(1);
  expect(deletedRow[0].deletedAt).not.toBeNull();

  const restoreResponse = await jsonRequest(
    `/api/v1/users/${createdUserId}/restore`,
    {},
    {
      method: "PUT",
      headers: { authorization: `Bearer ${token}` },
    }
  );

  expect(restoreResponse.status).toBe(200);

  const restoredResponse = await jsonRequest(
    `/api/v1/users/${createdUserId}`,
    {},
    {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
    }
  );

  expect(restoredResponse.status).toBe(200);

  const auditRows = await db
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.entityId, createdUserId))
    .orderBy(auditLogs.createdAt);

  expect(auditRows.some((row) => row.action === "SOFT_DELETE_USER")).toBe(true);
  expect(auditRows.some((row) => row.action === "RESTORE_USER")).toBe(true);
});

test("bulk import users accepts CSV and writes audit logs", async () => {
  const token = await getJwtToken(SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD);
  const csv = [
    "name,email,password,roleId",
    `Imported One,imported-one-${Date.now()}@example.com,Import123!,${fixtures.roles.member}`,
    `Imported Two,imported-two-${Date.now()}@example.com,,${fixtures.roles.member}`,
  ].join("\n");

  const formData = new FormData();
  formData.set("file", new File([csv], "users.csv", { type: "text/csv" }));

  const response = await request("/api/v1/users/bulk-import", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
    },
    body: formData,
  });

  expect(response.status).toBe(200);

  const payload = await response.json();
  expect(payload.data.insertedCount).toBe(2);

  const importedRows = await db
    .select()
    .from(users)
    .where(
      eq(users.roleId, fixtures.roles.member)
    )
    .orderBy(users.createdAt);

  expect(importedRows.length).toBeGreaterThanOrEqual(2);

  const bulkLogs = await db
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.action, "BULK_IMPORT_USERS"));

  expect(bulkLogs.length).toBeGreaterThan(0);
});