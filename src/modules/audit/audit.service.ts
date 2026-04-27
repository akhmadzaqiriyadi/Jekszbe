import { type AuditLogFilters, auditRepository } from "./audit.repository";

export const auditService = {
  async listAuditLogs(filters: AuditLogFilters) {
    return auditRepository.findAll(filters);
  },
};
