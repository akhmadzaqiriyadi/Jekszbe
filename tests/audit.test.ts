import { expect, test } from "bun:test";
import { fixtures, getJwtToken, jsonRequest, MEMBER_EMAIL, request, SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD } from "./setup";

test("superadmin can list audit logs with filters", async () => {
  const token = await getJwtToken(SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD);
  const email = `audit-target-${Date.now()}@example.com`;

  const createResponse = await jsonRequest(
    "/api/v1/users",
    {
      name: "Audit Target",
      email,
      password: "AuditTarget123!",
      roleId: fixtures.roles.member,
    },
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
      },
    }
  );

  expect(createResponse.status).toBe(201);

  const logsResponse = await request("/api/v1/audit-logs?action=CREATE_USER&entity=users&page=1&limit=10", {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`,
    },
  });

  expect(logsResponse.status).toBe(200);
  const payload = await logsResponse.json();

  expect(payload.success).toBe(true);
  expect(Array.isArray(payload.data)).toBe(true);
  expect(payload.meta.total).toBeGreaterThan(0);
  expect(payload.data.some((row: { action: string; entity: string }) => row.action === "CREATE_USER" && row.entity === "users")).toBe(true);
});

test("member cannot read audit logs", async () => {
  const token = await getJwtToken(MEMBER_EMAIL, "Member1234!");

  const response = await request("/api/v1/audit-logs?page=1&limit=10", {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`,
    },
  });

  expect(response.status).toBe(403);
});
