import * as XLSX from "xlsx";
import { auditService } from "../../shared/services/audit.service";
import { success, type PaginationMeta } from "../../shared/utils/pagination";
import { userService } from "./user.service";

type UserListResult = Awaited<ReturnType<typeof userService.listUsers>>;
type UserListItem = Omit<UserListResult["data"][number], "password" | "deletedAt">;

type UserListQuery = {
  search?: string;
  roleId?: string;
  isActive?: string;
  page?: number;
  limit?: number;
};

type UserUpsertBody = {
  name?: string;
  email?: string;
  password?: string;
  roleId?: string;
  isActive?: boolean;
};

type UserCreateBody = {
  name: string;
  email: string;
  password: string;
  roleId?: string;
};

type BulkImportBody = {
  file: File;
};

const ALLOWED_IMPORT_EXTENSIONS = [".csv", ".xls", ".xlsx"];

type BulkImportInputRow = {
  name: string;
  email: string;
  password?: string;
  roleId?: string;
};

function hasValidFileExtension(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return ALLOWED_IMPORT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function toTextCell(value: unknown): string {
  return typeof value === "string" ? value.trim() : String(value ?? "").trim();
}

// ---------------------------------------------------------------------------
// User Controller — HTTP ↔ Service adapter
// ---------------------------------------------------------------------------
export const userController = {
  async list(query: UserListQuery): Promise<{
    success: true;
    data: UserListItem[];
    meta: PaginationMeta;
  }> {
    const result = await userService.listUsers(query);
    return {
      success: true as const,
      meta: result.meta,
      data: result.data.map(({ password: _password, deletedAt: _deletedAt, ...user }) => user),
    };
  },

  async show(id: string) {
    const user = await userService.getUserById(id);
    // Strip password from response
    const { password: _, deletedAt: __, ...safe } = user;
    return success(safe, "User fetched");
  },

  async store(body: UserCreateBody, actorUserId?: string | null) {
    const user = await userService.createUser(body);
    await auditService.logAction({
      userId: actorUserId,
      action: "CREATE_USER",
      entity: "users",
      entityId: user.id,
      payload: {
        after: {
          id: user.id,
          name: user.name,
          email: user.email,
          roleId: user.roleId,
          isActive: user.isActive,
        },
      },
    });
    const { password: _, deletedAt: __, ...safe } = user;
    return success(safe, "User created");
  },

  async update(id: string, body: UserUpsertBody, actorUserId?: string | null) {
    const before = await userService.getUserById(id);
    const user = await userService.updateUser(id, body);
    if (!user) throw new Error("User not found");
    await auditService.logAction({
      userId: actorUserId,
      action: "UPDATE_USER",
      entity: "users",
      entityId: user.id,
      payload: {
        before: {
          id: before.id,
          name: before.name,
          email: before.email,
          roleId: before.roleId,
          isActive: before.isActive,
        },
        after: {
          id: user.id,
          name: user.name,
          email: user.email,
          roleId: user.roleId,
          isActive: user.isActive,
        },
      },
    });
    const { password: _, deletedAt: __, ...safe } = user;
    return success(safe, "User updated");
  },

  async destroy(id: string, actorUserId?: string | null) {
    await userService.deleteUser(id);
    await auditService.logAction({
      userId: actorUserId,
      action: "SOFT_DELETE_USER",
      entity: "users",
      entityId: id,
      payload: {
        deletedAt: new Date().toISOString(),
      },
    });
  },

  async restore(id: string, actorUserId?: string | null) {
    await userService.restoreUser(id);
    await auditService.logAction({
      userId: actorUserId,
      action: "RESTORE_USER",
      entity: "users",
      entityId: id,
      payload: {
        deletedAt: null,
      },
    });
  },

  async bulkImport(body: BulkImportBody, actorUserId?: string | null) {
    const file = body.file;

    if (!file) {
      throw new Error("File is required");
    }

    if (!hasValidFileExtension(file.name ?? "")) {
      throw new Error("Unsupported file type. Allowed: .csv, .xls, .xlsx");
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const workbook = XLSX.read(buffer, { type: "buffer" });
    const firstSheetName = workbook.SheetNames[0];

    if (!firstSheetName) {
      throw new Error("The uploaded file does not contain any sheet");
    }

    const worksheet = workbook.Sheets[firstSheetName];
    if (!worksheet) {
      throw new Error("Unable to read the first worksheet from file");
    }

    const rows = XLSX.utils.sheet_to_json<BulkImportInputRow>(worksheet, {
      defval: "",
    });

    if (rows.length === 0) {
      throw new Error("The uploaded file is empty");
    }

    const normalized: Array<{ name: string; email: string; password: string; roleId?: string }> = [];
    for (const row of rows) {
      const name = toTextCell(row.name);
      const email = toTextCell(row.email).toLowerCase();
      const defaultPassword = toTextCell(row.password) || "Password123!";
      const roleId = toTextCell(row.roleId) || undefined;

      if (!name || !email) {
        throw new Error("Each row must include non-empty name and email");
      }

      if (!email.includes("@")) {
        throw new Error(`Invalid email format detected: ${email}`);
      }

      const hashedPassword = await Bun.password.hash(defaultPassword);
      normalized.push({
        name,
        email,
        password: hashedPassword,
        roleId,
      });
    }

    const inserted = await userService.bulkCreateUsers(normalized);

    await auditService.logAction({
      userId: actorUserId,
      action: "BULK_IMPORT_USERS",
      entity: "users",
      payload: {
        totalRows: rows.length,
        insertedCount: inserted.length,
      },
    });

    return success(
      {
        totalRows: rows.length,
        insertedCount: inserted.length,
      },
      "Bulk import users successful"
    );
  },
};
