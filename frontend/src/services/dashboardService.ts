import { apiClient } from './apiClient';

export interface DashboardOverviewData {
  batches?: {
    total?: number;
    byStatus?: Record<string, number>;
  };
  tickets?: {
    totalGenerated?: number;
    available?: number;
    used?: number;
    disabled?: number;
    returned?: number;
  };
  financials?: {
    totalNominalValueXOF?: number;
    totalCollectedAmountXOF?: number;
    totalDueAmountXOF?: number;
    totalRefundDueAmountXOF?: number;
    totalRefundPaidAmountXOF?: number;
    totalRefundPendingXOF?: number;
    totalCommissionsEarnedXOF?: number;
    totalCommissionsPaidXOF?: number;
    totalCommissionsPendingXOF?: number;
  };
  alerts?: {
    pendingDiscrepanciesCount?: number;
    batchesWithAnomaliesCount?: number;
  };
  discrepancies?: {
    pendingCount?: number;
    batchesWithAnomalies?: number;
  };
  vendors?: {
    total?: number;
  };
}

export interface AuditLogItem {
  id: string;
  action: string;
  actorId: string;
  actorRole: string;
  targetEntity: string;
  targetId: string;
  changes?: {
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
  };
  ipAddress: string | null;
  userAgent: string | null;
  timestamp: string | Date;
}

export const dashboardService = {
  async getOverview(): Promise<DashboardOverviewData> {
    return apiClient.get<DashboardOverviewData>('/admin/dashboard/overview');
  },
  async getFinancials(): Promise<any> {
    return apiClient.get<any>('/admin/dashboard/financials');
  },
  async getAuditLogs(limit = 100): Promise<AuditLogItem[]> {
    return apiClient.get<AuditLogItem[]>(`/admin/dashboard/audit-logs?limit=${limit}`);
  },
};
