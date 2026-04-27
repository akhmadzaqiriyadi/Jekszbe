import { db } from "../../config/db";
import { auditLogs } from "../../db/schema";

type LogActionInput = {
  userId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  payload?: Record<string, unknown> | null;
};

export const auditService = {
  async logAction(input: LogActionInput): Promise<void> {
    await db.insert(auditLogs).values({
      userId: input.userId ?? null,
      action: input.action,
      entity: input.entity,
      entityId: input.entityId ?? null,
      payload: input.payload ?? null,
    });
  },
};
