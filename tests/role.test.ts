import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "../src/config/db";
import { auditLogs, permissions, rolePermissions, roles } from "../src/db/schema/index";
import { fixtures, getJwtToken, jsonRequest, SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD } from "./setup";

test("create role persists a new role", async () => {
  const token = await getJwtToken(SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD);

  const response = await jsonRequest(
    "/api/v1/roles",
    {
      name: "Manager",
      description: "Manages day-to-day operations",
    },
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
      },
    }
  );

  expect(response.status).toBe(200);

  const payload = await response.json();
  expect(payload.data.name).toBe("Manager");

  const createdRole = await db.select().from(roles).where(eq(roles.name, "Manager")).limit(1);
  expect(createdRole).toHaveLength(1);

  fixtures.roles.manager = createdRole[0].id;

  const roleAudit = await db
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.action, "CREATE_ROLE"));

  expect(roleAudit.length).toBeGreaterThan(0);
});

test("assign permissions syncs the pivot table", async () => {
  const token = await getJwtToken(SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD);

  if (!fixtures.roles.manager) {
    const [managerRole] = await db
      .insert(roles)
      .values({ name: "Manager Sync", description: "Temporary role for permission sync" })
      .returning();

    if (!managerRole) {
      throw new Error("Failed to create temporary manager role");
    }

    fixtures.roles.manager = managerRole.id;
  }

  const permissionRows = await db
    .select()
    .from(permissions)
    .where(eq(permissions.action, "users:read"));

  const updatePermissionRows = await db
    .select()
    .from(permissions)
    .where(eq(permissions.action, "users:update"));

  expect(permissionRows).toHaveLength(1);
  expect(updatePermissionRows).toHaveLength(1);

  const response = await jsonRequest(
    `/api/v1/roles/${fixtures.roles.manager}/permissions`,
    {
      permissionIds: [permissionRows[0].id, updatePermissionRows[0].id],
    },
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
      },
    }
  );

  expect(response.status).toBe(200);

  const pivotRows = await db
    .select()
    .from(rolePermissions)
    .where(eq(rolePermissions.roleId, fixtures.roles.manager));

  expect(pivotRows).toHaveLength(2);

  const auditRows = await db
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.action, "UPDATE_ROLE_PERMISSIONS"));

  expect(auditRows.length).toBeGreaterThan(0);
});