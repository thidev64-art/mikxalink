import { apiClient } from './apiClient';

export type DashboardPeriod = 'today' | '7d' | '30d' | 'all';

export interface DashboardSystemConfig {
  environment: string;
  nodeVersion: string;
  apiPrefix: string;
  publicAppUrl: string | null;
  webhookBaseUrl: string | null;
  payment: {
    provider: 'moneyfusion' | 'simulator' | 'none';
    configuredProviderSetting: string;
    moneyFusionConfigured: boolean;
    paymentTestModeEnabled: boolean;
  };
  mtlsRelay: {
    status: 'configured' | 'disabled' | 'incomplete';
    enabled: boolean;
    host: string;
    port: number;
    certsConfigured: boolean;
  };
  security: {
    routerMasterKeyConfigured: boolean;
    clerkConfigured: boolean;
    firebaseConfigured: boolean;
    firebaseProjectId: string | null;
  };
  generatedAt: string;
}

export interface DashboardOverviewData {
  period?: DashboardPeriod;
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
  onlineCommerce?: {
    totalOrders: number;
    paidOrders: number;
    pendingOrders: number;
    failedOrders: number;
    onlineSalesCount: number;
    onlineRevenueXOF: number;
    confirmedPaymentsCount: number;
    pendingPaymentsCount: number;
    failedPaymentsCount: number;
    averageBasketXOF: number;
  };
  withdrawals?: {
    pendingCount: number;
    pendingAmountXOF: number;
    approvedCount: number;
    approvedAmountXOF: number;
    paidCount: number;
    paidAmountXOF: number;
  };
  network?: {
    totalRouters: number;
    onlineRouters: number;
    offlineOrUnreachableRouters: number;
    maintenanceRouters: number;
    openIncidentsCount: number;
  };
  recentActivity?: {
    recentSales: Array<{
      id: string;
      saleNumber: string;
      saleType: string;
      grossAmountXOF: number;
      createdAt: string;
    }>;
    recentPayments: Array<{
      id: string;
      paymentReference: string;
      provider: string;
      amountXOF: number;
      status: string;
      createdAt: string;
    }>;
    recentTickets: Array<{
      id: string;
      code: string;
      originType: string;
      status: string;
      priceAmountXOF: number;
      createdAt: string;
    }>;
    recentAuditLogs: Array<{
      id: string;
      action: string;
      actorRole: string;
      targetEntity: string;
      targetId: string;
      createdAt: string;
    }>;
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

export interface AuditLogsQueryParams {
  limit?: number;
  action?: string;
  targetEntity?: string;
  actorRole?: string;
  search?: string;
}

export type StatsPeriod = 'today' | '7d' | '30d' | '90d';
export interface StatsBucket {
  key: string;
  label: string;
  count: number;
  revenueXOF: number;
  share: number;
  previousRevenueXOF: number;
}
export interface AdvancedStatsData {
  period: StatsPeriod;
  from: string;
  to: string;
  totals: {
    revenueXOF: number;
    count: number;
    averageBasketXOF: number;
    onlineRevenueXOF: number;
    physicalRevenueXOF: number;
    previousRevenueXOF: number;
    previousCount: number;
    revenueChangePct: number | null;
  };
  byPlan: StatsBucket[];
  byVendor: StatsBucket[];
  byRouter: StatsBucket[];
  byZone: StatsBucket[];
  byHour: Array<{ hour: number; count: number; revenueXOF: number }>;
  byWeekday: Array<{ weekday: number; label: string; count: number; revenueXOF: number }>;
  peakHours: Array<{ hour: number; count: number; revenueXOF: number }>;
  daily: Array<{ date: string; count: number; revenueXOF: number }>;
  zones: Array<{ id: string; name: string }>;
  dataLoadedAt: string;
}

export const dashboardService = {
  async getAdvancedStats(period: StatsPeriod, zoneId?: string | null): Promise<AdvancedStatsData> {
    // Décalage horaire de l'appareil (minutes à l'est de UTC) : heures de pointe en heure locale
    const tz = -new Date().getTimezoneOffset();
    const qs = new URLSearchParams({ period, tz: String(tz) });
    if (zoneId) qs.set('zoneId', zoneId);
    return apiClient.get<AdvancedStatsData>(`/admin/dashboard/advanced-stats?${qs.toString()}`);
  },
  async getOverview(period?: DashboardPeriod): Promise<DashboardOverviewData> {
    const qs = period && period !== 'all' ? `?period=${encodeURIComponent(period)}` : '';
    return apiClient.get<DashboardOverviewData>(`/admin/dashboard/overview${qs}`);
  },
  async getFinancials(): Promise<any> {
    return apiClient.get<any>('/admin/dashboard/financials');
  },
  async getAuditLogs(limitOrParams: number | AuditLogsQueryParams = 100): Promise<AuditLogItem[]> {
    const params: AuditLogsQueryParams =
      typeof limitOrParams === 'number' ? { limit: limitOrParams } : limitOrParams || {};
    const query = new URLSearchParams();
    query.set('limit', String(params.limit || 100));
    if (params.action) query.set('action', params.action);
    if (params.targetEntity) query.set('targetEntity', params.targetEntity);
    if (params.actorRole) query.set('actorRole', params.actorRole);
    if (params.search) query.set('search', params.search);
    return apiClient.get<AuditLogItem[]>(`/admin/dashboard/audit-logs?${query.toString()}`);
  },
  async getSystemConfig(): Promise<DashboardSystemConfig> {
    return apiClient.get<DashboardSystemConfig>('/admin/dashboard/system-config');
  },
};
