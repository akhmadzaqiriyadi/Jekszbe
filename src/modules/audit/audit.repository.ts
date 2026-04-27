import { and, count, desc, eq, gte, lte, type SQL } from "drizzle-orm";
import { db } from "../../config/db";
import { auditLogs, users } from "../../db/schema";
import { type PaginatedResponse, paginate, parsePagination } from "../../shared/utils/pagination";

export interface AuditLogFilters {
  action?: string;
  entity?: string;
  userId?: string;
  from?: string;
  to?: string;
  page?: string | number;
  limit?: string | number;
}

export type AuditLogListItem = {
  id: string;
  userId: string | null;
  actorEmail: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  payload: Record<string, unknown> | null;
  createdAt: Date;
};

export const auditRepository = {
  async findAll(filters: AuditLogFilters): Promise<PaginatedResponse<AuditLogListItem>> {
    const { page, limit, offset } = parsePagination(filters);

    const conditions: SQL[] = [];

    if (filters.action) {
      conditions.push(eq(auditLogs.action, filters.action));
    }

    if (filters.entity) {
      conditions.push(eq(auditLogs.entity, filters.entity));
    }

    if (filters.userId) {
      conditions.push(eq(auditLogs.userId, filters.userId));
    }

    if (filters.from) {
      const fromDate = new Date(filters.from);
      if (!Number.isNaN(fromDate.getTime())) {
        conditions.push(gte(auditLogs.createdAt, fromDate));
      }
    }

    if (filters.to) {
      const toDate = new Date(filters.to);
      if (!Number.isNaN(toDate.getTime())) {
        conditions.push(lte(auditLogs.createdAt, toDate));
      }
    }

    const where = conditions.length > 0 ? and(...conditions) : undefined;

    const [rows, countRows] = await Promise.all([
      db
        .select({
          id: auditLogs.id,
          userId: auditLogs.userId,
          actorEmail: users.email,
          action: auditLogs.action,
          entity: auditLogs.entity,
          entityId: auditLogs.entityId,
          payload: auditLogs.payload,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .leftJoin(users, eq(auditLogs.userId, users.id))
        .where(where)
        .orderBy(desc(auditLogs.createdAt))
        .limit(limit)
        .offset(offset),
      db.select({ value: count() }).from(auditLogs).where(where),
    ]);

    const total = countRows[0]?.value || 0;
    return paginate(rows, Number(total), page, limit);
  },
};
