import { apiClient } from './apiClient';

export interface DashboardOverviewData {
  batches: {
    total: number;
    byStatus: Record<string, number>;
  };
  tickets: {
    totalGenerated: number;
    available: number;
    used: number;
    disabled: number;
    returned: number;
  };
  financials: {
    totalNominalValueXOF: number;
    totalCollectedAmountXOF: number;
    totalDueAmountXOF: number;
    totalRefundDueAmountXOF: number;
    totalRefundPaidAmountXOF: number;
    totalRefundPendingXOF: number;
    totalCommissionsEarnedXOF: number;
    totalCommissionsPaidXOF: number;
    totalCommissionsPendingXOF: number;
  };
  vendors: {
    total: number;
  };
  discrepancies: {
    pendingCount: number;
    batchesWithAnomalies: number;
  };
}

export const dashboardService = {
  async getOverview(): Promise<DashboardOverviewData> {
    return apiClient.get<DashboardOverviewData>('/admin/dashboard/overview');
  },
  async getFinancials(): Promise<any> {
    return apiClient.get<any>('/admin/dashboard/financials');
  },
};
