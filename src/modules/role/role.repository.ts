import { eq } from "drizzle-orm";
import { db } from "../../config/db";
import type { Permission, Role } from "../../db/schema/index";
import { permissions, rolePermissions, roles } from "../../db/schema/index";

export const roleRepository = {
  // ── Roles ──────────────────────────────────────────────────────────────────
  async findAllRoles(): Promise<Role[]> {
    return db.select().from(roles).orderBy(roles.name);
  },

  async findRoleById(id: string): Promise<Role | undefined> {
    const [role] = await db.select().from(roles).where(eq(roles.id, id)).limit(1);
    return role;
  },

  async createRole(data: { name: string; description?: string }): Promise<Role> {
    const [role] = await db.insert(roles).values(data).returning();
    if (!role) {
      throw new Error("Failed to create role");
    }
    return role;
  },

  // ── Permissions ────────────────────────────────────────────────────────────
  async findAllPermissions(): Promise<Permission[]> {
    return db.select().from(permissions).orderBy(permissions.action);
  },

  // ── Role ↔ Permission assignment ──────────────────────────────────────────
  /**
   * Replace all permissions for a role with the given set of permission IDs.
   * This is an idempotent "sync" approach — remove all, then insert fresh.
   */
  async syncRolePermissions(roleId: string, permissionIds: string[]): Promise<void> {
    await db.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
    if (permissionIds.length > 0) {
      await db
        .insert(rolePermissions)
        .values(permissionIds.map((permissionId) => ({ roleId, permissionId })));
    }
  },

  async getRolePermissions(roleId: string): Promise<Permission[]> {
    const rows = await db
      .select({ permission: permissions })
      .from(rolePermissions)
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .where(eq(rolePermissions.roleId, roleId));
    return rows.map((r) => r.permission);
  },
};
