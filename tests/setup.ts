import { beforeAll, mock } from "bun:test";
import { sql } from "drizzle-orm";

process.env.NODE_ENV = "test";
process.env.AUTH_LOGIN_RATE_LIMIT_MAX = process.env.AUTH_LOGIN_RATE_LIMIT_MAX ?? "5";

export const SUPERADMIN_EMAIL = "admin@example.com";
export const SUPERADMIN_PASSWORD = "Admin1234!";
export const MEMBER_EMAIL = "member@example.com";
export const MEMBER_PASSWORD = "Member1234!";
export const BASE_URL = "http://localhost";

export const sendMailMock = mock(async () => ({ messageId: "mock-reset-email" }));
const verifyMock = mock(async () => undefined);
const createTransportMock = mock(() => ({
  sendMail: sendMailMock,
  verify: verifyMock,
}));

mock.module("nodemailer", () => ({
  default: {
    createTransport: createTransportMock,
  },
}));

export const fixtures = {
  permissions: {} as Record<string, string>,
  roles: {
    superadmin: "",
    member: "",
    manager: "",
  },
  users: {
    superadmin: "",
    member: "",
    deleteTarget: "",
    searchUsers: [] as string[],
  },
};

export async function request(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (!headers.has("x-forwarded-for")) {
    headers.set("x-forwarded-for", `test-ip-${crypto.randomUUID()}`);
  }

  const { app } = await import("../src/index");
  return app.handle(
    new Request(new URL(path, BASE_URL), {
      ...init,
      headers,
    })
  );
}

export async function jsonRequest(path: string, body: unknown, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (!headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  return request(path, {
    ...init,
    headers,
    body: JSON.stringify(body),
  });
}

export async function getJwtToken(
  email: string = SUPERADMIN_EMAIL,
  password: string = SUPERADMIN_PASSWORD
) {
  const response = await jsonRequest(
    "/api/v1/auth/login",
    { email, password },
    { method: "POST" }
  );
  const payload = await response.json();

  if (!response.ok) {
    throw new Error(`Login failed for ${email}: ${response.status} ${JSON.stringify(payload)}`);
  }

  return payload.data.token as string;
}

beforeAll(async () => {
  const { db } = await import("../src/config/db");
  const { permissions, rolePermissions, roles, users, passwordResets } = await import(
    "../src/db/schema/index"
  );

  await db.execute(sql`CREATE EXTENSION IF NOT EXISTS pgcrypto`);
  await db.execute(sql`
    ALTER TABLE IF EXISTS users
    ADD COLUMN IF NOT EXISTS deleted_at timestamp with time zone
  `);
  await db.execute(sql`
    ALTER TABLE IF EXISTS users
    ADD COLUMN IF NOT EXISTS token_version integer NOT NULL DEFAULT 0
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      user_id uuid,
      action varchar(100) NOT NULL,
      entity varchar(100) NOT NULL,
      entity_id uuid,
      payload jsonb,
      created_at timestamp with time zone DEFAULT now() NOT NULL,
      CONSTRAINT audit_logs_user_id_users_id_fk
        FOREIGN KEY (user_id) REFERENCES users(id)
        ON DELETE SET NULL
    )
  `);

  await db.execute(
    sql`TRUNCATE TABLE password_resets, audit_logs, role_permissions, users, roles, permissions RESTART IDENTITY CASCADE`
  );

  const permissionSeeds = [
    { action: "users:read", description: "View users list and details" },
    { action: "users:create", description: "Create new users" },
    { action: "users:update", description: "Update existing users" },
    { action: "users:delete", description: "Delete users" },
    { action: "roles:read", description: "View roles" },
    { action: "roles:create", description: "Create new roles" },
    { action: "roles:assign-permissions", description: "Assign permissions to roles" },
    { action: "permissions:read", description: "View all permissions" },
    { action: "audit-logs:read", description: "View audit logs" },
  ];

  const insertedPermissions = await db.insert(permissions).values(permissionSeeds).returning();
  for (const permission of insertedPermissions) {
    fixtures.permissions[permission.action] = permission.id;
  }

  const [superadminRole] = await db
    .insert(roles)
    .values({ name: "superadmin", description: "Full access to everything" })
    .returning();
  const [memberRole] = await db
    .insert(roles)
    .values({ name: "member", description: "Read-only access" })
    .returning();

  if (!superadminRole || !memberRole) {
    throw new Error("Failed to seed roles");
  }

  fixtures.roles.superadmin = superadminRole.id;
  fixtures.roles.member = memberRole.id;

  await db.insert(rolePermissions).values(
    insertedPermissions.map((permission) => ({
      roleId: superadminRole.id,
      permissionId: permission.id,
    }))
  );

  const readPermission = insertedPermissions.find((permission) => permission.action === "users:read");
  if (!readPermission) {
    throw new Error("Missing users:read permission seed");
  }

  await db.insert(rolePermissions).values([
    {
      roleId: memberRole.id,
      permissionId: readPermission.id,
    },
  ]);

  const hashedSuperadminPassword = await Bun.password.hash(SUPERADMIN_PASSWORD);
  const [superadminUser] = await db
    .insert(users)
    .values({
      name: "Super Admin",
      email: SUPERADMIN_EMAIL,
      password: hashedSuperadminPassword,
      roleId: superadminRole.id,
      isActive: true,
    })
    .returning();

  const hashedMemberPassword = await Bun.password.hash(MEMBER_PASSWORD);
  const [memberUser] = await db
    .insert(users)
    .values({
      name: "Member User",
      email: MEMBER_EMAIL,
      password: hashedMemberPassword,
      roleId: memberRole.id,
      isActive: true,
    })
    .returning();

  if (!superadminUser || !memberUser) {
    throw new Error("Failed to seed users");
  }

  fixtures.users.superadmin = superadminUser.id;
  fixtures.users.member = memberUser.id;

  const hashedTargetPassword = await Bun.password.hash("DeleteMe123!");
  const [deleteTarget] = await db
    .insert(users)
    .values({
      name: "Delete Target",
      email: "delete-target@example.com",
      password: hashedTargetPassword,
      roleId: memberRole.id,
      isActive: true,
    })
    .returning();

  if (!deleteTarget) {
    throw new Error("Failed to seed delete target user");
  }

  fixtures.users.deleteTarget = deleteTarget.id;

  const seededSearchUsers: string[] = [];
  for (let index = 1; index <= 6; index += 1) {
    const [row] = await db
      .insert(users)
      .values({
        name: `Test User ${index}`,
        email: `test-user-${index}@example.com`,
        password: await Bun.password.hash(`TestUser${index}!`),
        roleId: memberRole.id,
        isActive: true,
      })
      .returning();

    if (!row) {
      throw new Error(`Failed to seed search user ${index}`);
    }

    seededSearchUsers.push(row.id);
  }

  fixtures.users.searchUsers = seededSearchUsers;

  await db.delete(passwordResets);
});
