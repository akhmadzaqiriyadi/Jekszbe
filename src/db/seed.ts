/**
 * Seed script — run with: bun run db:seed
 *
 * Creates:
 *   - Default permissions (users:*, roles:*, permissions:*)
 *   - "super-admin" role with all permissions
 *   - "staff" role with read-only permissions
 *   - A default admin user (email: admin@example.com / password: Admin1234!)
 */

import { eq } from "drizzle-orm";
import { db } from "../config/db";
import { permissions, rolePermissions, roles, users } from "../db/schema/index";

const DEFAULT_PERMISSIONS = [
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

async function seed() {
  console.log("🌱 Starting seed…");

  // ── 1. Upsert permissions ─────────────────────────────────────────────────
  const insertedPermissions = await db
    .insert(permissions)
    .values(DEFAULT_PERMISSIONS)
    .onConflictDoUpdate({
      target: permissions.action,
      set: { description: permissions.description },
    })
    .returning();
  console.log(`✅ ${insertedPermissions.length} permissions upserted`);

  // ── 2. Create roles ───────────────────────────────────────────────────────
  const [superAdmin] = await db
    .insert(roles)
    .values({ name: "super-admin", description: "Full access to everything" })
    .onConflictDoUpdate({ target: roles.name, set: { description: roles.description } })
    .returning();

  const [staff] = await db
    .insert(roles)
    .values({ name: "staff", description: "Read-only access" })
    .onConflictDoUpdate({ target: roles.name, set: { description: roles.description } })
    .returning();

  if (!superAdmin || !staff) {
    throw new Error("Failed to create seed roles");
  }

  console.log(`✅ Roles upserted: super-admin, staff`);

  // ── 3. Assign permissions to super-admin (all) ───────────────────────────
  await db.delete(rolePermissions).where(eq(rolePermissions.roleId, superAdmin.id));
  await db
    .insert(rolePermissions)
    .values(insertedPermissions.map((p) => ({ roleId: superAdmin.id, permissionId: p.id })));

  // ── 4. Assign read-only permissions to staff ─────────────────────────────
  const readPerms = insertedPermissions.filter((p) => p.action.endsWith(":read"));
  await db.delete(rolePermissions).where(eq(rolePermissions.roleId, staff.id));
  await db
    .insert(rolePermissions)
    .values(readPerms.map((p) => ({ roleId: staff.id, permissionId: p.id })));

  console.log(`✅ Permissions assigned to roles`);

  // ── 5. Create default admin user ─────────────────────────────────────────
  const adminEmail = "admin@example.com";
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, adminEmail))
    .limit(1);

  if (existing.length === 0) {
    const hashed = await Bun.password.hash("Admin1234!");
    await db.insert(users).values({
      name: "Super Admin",
      email: adminEmail,
      password: hashed,
      roleId: superAdmin.id,
      isActive: true,
    });
    console.log(`✅ Admin user created: ${adminEmail} / Admin1234!`);
  } else {
    console.log(`ℹ️  Admin user already exists — skipped`);
  }

  console.log("🎉 Seed complete!");
  process.exit(0);
}

seed().catch((err) => {
  console.error("❌ Seed failed:", err);
  process.exit(1);
});
