import { redisDeleteByPatternSafe, redisKeys } from "../../config/redis";
import { auditService } from "../../shared/services/audit.service";
import { success } from "../../shared/utils/pagination";
import { roleService } from "./role.service";

export const roleController = {
  async listRoles() {
    const data = await roleService.listRoles();
    return success(data, "Roles fetched");
  },

  async listPermissions() {
    const data = await roleService.listPermissions();
    return success(data, "Permissions fetched");
  },

  async createRole(
    input: { name: string; description?: string },
    actorUserId?: string | null
  ) {
    const role = await roleService.createRole(input.name, input.description);

    await auditService.logAction({
      userId: actorUserId,
      action: "CREATE_ROLE",
      entity: "roles",
      entityId: role.id,
      payload: {
        after: role,
      },
    });

    return success(role, "Role created");
  },

  async assignPermissions(
    roleId: string,
    permissionIds: string[],
    actorUserId?: string | null
  ) {
    const result = await roleService.assignPermissionsToRole(roleId, permissionIds);

    await redisDeleteByPatternSafe(redisKeys.permissionPattern(roleId));

    await auditService.logAction({
      userId: actorUserId,
      action: "UPDATE_ROLE_PERMISSIONS",
      entity: "roles",
      entityId: roleId,
      payload: {
        permissionIds,
        permissionsCount: result.permissions.length,
      },
    });

    return success(result, "Permissions assigned to role");
  },
};
