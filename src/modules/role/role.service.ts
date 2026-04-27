import { roleRepository } from "./role.repository";

// ---------------------------------------------------------------------------
// Role Service — business logic for role and permission management
// ---------------------------------------------------------------------------
export const roleService = {
  async listRoles() {
    return roleRepository.findAllRoles();
  },

  async createRole(name: string, description?: string) {
    return roleRepository.createRole({ name, description });
  },

  async listPermissions() {
    return roleRepository.findAllPermissions();
  },

  async assignPermissionsToRole(roleId: string, permissionIds: string[]) {
    const role = await roleRepository.findRoleById(roleId);
    if (!role) throw new Error("Role not found");

    await roleRepository.syncRolePermissions(roleId, permissionIds);
    // Return role with its updated permissions
    const updated = await roleRepository.getRolePermissions(roleId);
    return { role, permissions: updated };
  },
};
