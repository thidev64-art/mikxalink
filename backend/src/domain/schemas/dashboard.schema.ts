import { z } from 'zod';

export const dashboardBatchesQuerySchema = z.object({
  status: z
    .enum(['draft', 'generated', 'assigned', 'in_reconciliation', 'closed', 'settled', 'cancelled'])
    .optional(),
  vendorId: z.string().trim().optional(),
  hasAnomalies: z
    .string()
    .transform((val) => val === 'true')
    .optional(),
});

export type DashboardBatchesQueryInput = z.infer<typeof dashboardBatchesQuerySchema>;

export const dashboardDiscrepanciesQuerySchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected']).optional(),
  vendorId: z.string().trim().optional(),
  batchId: z.string().trim().optional(),
});

export type DashboardDiscrepanciesQueryInput = z.infer<typeof dashboardDiscrepanciesQuerySchema>;

// Types de retour pour les contrats d'API du Dashboard

export type DashboardPeriod = 'today' | '7d' | '30d' | 'all';

export interface DashboardAuditLogsQuery {
  limit?: number;
  action?: string;
  targetEntity?: string;
  actorRole?: string;
  search?: string;
}

export interface DashboardSystemConfigResponse {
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

export interface DashboardOverviewResponse {
  period?: DashboardPeriod;
  batches: {
    total: number;
    byStatus: {
      draft: number;
      generated: number;
      assigned: number;
      in_reconciliation: number;
      closed: number;
      settled: number;
      cancelled: number;
    };
  };
  tickets: {
    totalGenerated: number;
    available: number;
    used: number; // 0 en attente d'intégration réseau MikroTik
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
  alerts: {
    pendingDiscrepanciesCount: number;
    batchesWithAnomaliesCount: number;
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

export interface VendorDueAmount {
  vendorId: string;
  vendorName?: string;
  batchCount: number;
  totalDueAmountXOF: number;
}

export interface DashboardFinancialsResponse {
  collections: {
    totalCollectedAmountXOF: number;
    collectionsCount: number;
    fullyPaidBatchesCount: number;
    partiallyPaidBatchesCount: number;
    unpaidBatchesCount: number;
  };
  receivables: {
    totalDueAmountXOF: number;
    dueAmountByVendor: VendorDueAmount[];
  };
  refunds: {
    totalRefundDueAmountXOF: number;
    totalRefundPaidAmountXOF: number;
    totalRefundPendingXOF: number;
    refundsCount: number;
    batchesWithPendingRefundsCount: number;
  };
  commissions: {
    totalCommissionsAmountXOF: number;
    totalCommissionsPaidXOF: number;
    totalCommissionsPendingXOF: number;
    byStatus: {
      pending_closure: number;
      payable: number;
      partially_paid: number;
      paid_out: number;
      cancelled: number;
    };
    commissionsCount: number;
  };
  discrepancies: {
    approvedDiscrepancyAmountXOF: number;
  };
}

export interface BatchAnomalyDetail {
  batchId: string;
  batchNumber: string;
  vendorId: string | null;
  status: string;
  anomalyType:
    | 'negative_due_amount'
    | 'overpayment'
    | 'closed_with_pending_discrepancy'
    | 'unsettled_debt_on_closed'
    | 'pending_refund_on_settled'
    | 'stock_overflow'
    | 'refund_paid_exceeds_due';
  description: string;
}

export interface DashboardBatchesResponse {
  summary: {
    totalBatches: number;
    byStatus: {
      draft: number;
      generated: number;
      assigned: number;
      in_reconciliation: number;
      closed: number;
      settled: number;
      cancelled: number;
    };
    tickets: {
      totalQuantity: number;
      totalGenerated: number;
      totalDisabled: number;
      totalReturned: number;
    };
    anomaliesCount: number;
  };
  anomalies: BatchAnomalyDetail[];
}

export interface DiscrepancyItemDetail {
  declarationId: string;
  batchId: string;
  batchNumber: string;
  vendorId: string | null;
  amountXOF: number;
  reason: string;
  declaredByUserId: string;
  declaredByRole: string;
  declaredAt: Date;
  status: 'pending' | 'in_review' | 'approved' | 'resolved' | 'rejected';
  reviewedByUserId?: string | null;
  reviewedAt?: Date | null;
  reviewNotes?: string | null;
}

export interface DashboardDiscrepanciesResponse {
  summary: {
    totalDeclarations: number;
    pendingCount: number;
    approvedCount: number;
    rejectedCount: number;
    pendingAmountXOF: number;
    approvedAmountXOF: number;
  };
  items: DiscrepancyItemDetail[];
}
