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

export interface DashboardOverviewResponse {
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
