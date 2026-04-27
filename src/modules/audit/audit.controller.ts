import { auditService } from "./audit.service";

type AuditListQuery = {
  action?: string;
  entity?: string;
  userId?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
};

export const auditController = {
  async list(query: AuditListQuery) {
    const result = await auditService.listAuditLogs(query);
    return {
      success: true as const,
      data: result.data,
      meta: result.meta,
    };
  },
};
