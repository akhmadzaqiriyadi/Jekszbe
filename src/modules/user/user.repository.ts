import { and, count, eq, ilike, isNull, type SQL } from "drizzle-orm";
import { db } from "../../config/db";
import type { NewUser, User } from "../../db/schema/index";
import { roles, users } from "../../db/schema/index";
import { type PaginatedResponse, paginate, parsePagination } from "../../shared/utils/pagination";

export interface UserFilters {
  search?: string;
  roleId?: string;
  isActive?: boolean | string;
  page?: string | number;
  limit?: string | number;
}

// Shape returned to API consumers (with joined role name)
export type UserWithRole = User & { roleName: string | null };

export const userRepository = {
  async findAll(filters: UserFilters): Promise<PaginatedResponse<UserWithRole>> {
    const { page, limit, offset } = parsePagination(filters);

    const conditions: SQL[] = [isNull(users.deletedAt)];

    if (filters.search) {
      conditions.push(ilike(users.name, `%${filters.search}%`));
    }
    if (filters.roleId) {
      conditions.push(eq(users.roleId, filters.roleId));
    }
    if (filters.isActive !== undefined && filters.isActive !== "") {
      const active =
        typeof filters.isActive === "string" ? filters.isActive === "true" : filters.isActive;
      conditions.push(eq(users.isActive, active));
    }

    const where = conditions.length > 0 ? and(...conditions) : undefined;

    const [rows, countResult] = await Promise.all([
      db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          password: users.password,
          roleId: users.roleId,
          isActive: users.isActive,
          tokenVersion: users.tokenVersion,
          deletedAt: users.deletedAt,
          createdAt: users.createdAt,
          updatedAt: users.updatedAt,
          roleName: roles.name,
        })
        .from(users)
        .leftJoin(roles, eq(users.roleId, roles.id))
        .where(where)
        .limit(limit)
        .offset(offset)
        .orderBy(users.createdAt),
      db.select({ value: count() }).from(users).where(where),
    ]);

    const total = countResult[0]?.value || 0;
    return paginate(rows, Number(total), page, limit);
  },

  async findById(id: string): Promise<UserWithRole | undefined> {
    const [row] = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        password: users.password,
        roleId: users.roleId,
        isActive: users.isActive,
        tokenVersion: users.tokenVersion,
        deletedAt: users.deletedAt,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
        roleName: roles.name,
      })
      .from(users)
      .leftJoin(roles, eq(users.roleId, roles.id))
      .where(and(eq(users.id, id), isNull(users.deletedAt)))
      .limit(1);
    return row;
  },

  async findByEmail(email: string): Promise<User | undefined> {
    const [user] = await db
      .select()
      .from(users)
      .where(and(eq(users.email, email), isNull(users.deletedAt)))
      .limit(1);
    return user;
  },

  async create(data: {
    name: string;
    email: string;
    password: string;
    roleId?: string;
  }): Promise<User> {
    const [user] = await db.insert(users).values(data).returning();
    if (!user) {
      throw new Error("Failed to create user");
    }
    return user;
  },

  async update(
    id: string,
    data: Partial<{
      name: string;
      email: string;
      password: string;
      roleId: string;
      isActive: boolean;
    }>
  ): Promise<User | undefined> {
    const [user] = await db
      .update(users)
      .set({ ...data, updatedAt: new Date() })
      .where(and(eq(users.id, id), isNull(users.deletedAt)))
      .returning();
    return user;
  },

  async softDelete(id: string): Promise<boolean> {
    const result = await db
      .update(users)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(users.id, id), isNull(users.deletedAt)))
      .returning({ id: users.id });
    return result.length > 0;
  },

  async restore(id: string): Promise<boolean> {
    const result = await db
      .update(users)
      .set({ deletedAt: null, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning({ id: users.id });
    return result.length > 0;
  },

  async bulkCreateUsers(data: Array<Pick<NewUser, "name" | "email" | "password" | "roleId">>): Promise<User[]> {
    return db.transaction(async (tx) => {
      const inserted = await tx.insert(users).values(data).returning();
      return inserted;
    });
  },
};
