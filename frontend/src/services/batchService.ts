import { apiClient } from './apiClient';

export interface BatchDiscrepancyRecord {
  declarationId: string;
  amountXOF: number;
  reason: string;
  declaredByUserId?: string;
  declaredByRole?: string;
  declaredAt: string;
  status: 'pending' | 'approved' | 'rejected';
  decisionNotes?: string;
  resolvedAt?: string;
}

export interface TicketBatchItem {
  id: string;
  batchNumber: string;
  planId: string;
  planName?: string;
  pointOfSaleId: string;
  pointOfSaleName?: string;
  assignedVendorId?: string | null;
  vendorName?: string;
  quantity: number;
  totalQuantity?: number;
  unitPriceXOF: number;
  totalNominalValueXOF: number;
  status: 'draft' | 'generated' | 'assigned' | 'in_circulation' | 'in_reconciliation' | 'closed' | 'settled' | 'cancelled';
  ticketsGeneratedCount?: number;
  ticketsSoldKnownCount?: number;
  ticketsActiveCount?: number;
  ticketsExhaustedCount?: number;
  ticketsDisabledCount?: number;
  collectedAmountXOF?: number;
  dueAmountXOF?: number;
  commissionRate?: number;
  commissionAmountXOF?: number;
  commissionRule?: {
    ruleType: 'fixed_per_batch' | 'percentage' | 'fixed_per_ticket';
    ruleValue: number;
    expectedCommissionAmountXOF: number;
    triggerEvent: 'on_settlement' | 'per_ticket_consumed' | 'hybrid';
    description: string;
  };
  discrepancyDeclarations?: BatchDiscrepancyRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateBatchPayload {
  planId: string;
  pointOfSaleId: string;
  quantity: number;
  assignedVendorId?: string | null;
  codeLength?: number;
  ticketPrefix?: string | null;
  voucherMode?: 'vc' | 'up';
  commissionRule: {
    ruleType: 'fixed_per_batch' | 'percentage' | 'fixed_per_ticket';
    ruleValue: number;
    expectedCommissionAmountXOF: number;
    triggerEvent: 'on_settlement' | 'per_ticket_consumed' | 'hybrid';
    description: string;
  };
}

export type TicketStatus =
  | 'available'
  | 'assigned'
  | 'sold'
  | 'active'
  | 'exhausted'
  | 'expired'
  | 'disabled';

export interface TicketItem {
  id: string;
  batchId: string;
  planId: string;
  planName?: string;
  pointOfSaleId: string;
  pointOfSaleName?: string;
  code: string;
  password?: string | null;
  status: TicketStatus;
  priceAmountXOF?: number;
  durationMinutes?: number;
  consumedUptimeSeconds?: number;
  firstLoginAt?: string | null;
  expiresAt?: string | null;
  remainingTimeSeconds?: number | null;
  remainingBytes?: number | null;
  createdAt: string;
}

export const batchService = {
  async listBatches(): Promise<TicketBatchItem[]> {
    return apiClient.get<TicketBatchItem[]>('/batches');
  },

  async getBatchById(id: string): Promise<TicketBatchItem> {
    return apiClient.get<TicketBatchItem>(`/batches/${id}`);
  },

  async createBatch(payload: CreateBatchPayload): Promise<TicketBatchItem> {
    return apiClient.post<TicketBatchItem>('/batches', payload);
  },

  async generateTickets(id: string, payload?: { codeLength?: number; skipAutoSync?: boolean }): Promise<{ batch: TicketBatchItem; generatedCount: number }> {
    return apiClient.post<{ batch: TicketBatchItem; generatedCount: number }>(`/batches/${id}/generate`, payload);
  },

  async assignBatch(id: string, payload: { vendorId: string; pointOfSaleId: string; notes?: string }): Promise<TicketBatchItem> {
    return apiClient.post<TicketBatchItem>(`/batches/${id}/assign`, payload);
  },

  async getBatchTickets(id: string, params?: { page?: number; limit?: number; status?: string }): Promise<{ items: TicketItem[]; total: number; page: number; totalPages: number }> {
    const query = new URLSearchParams();
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    if (params?.status) query.set('status', params.status);
    const qs = query.toString();
    return apiClient.get<{ items: TicketItem[]; total: number; page: number; totalPages: number }>(`/batches/${id}/tickets${qs ? `?${qs}` : ''}`);
  },

  async listBatchTickets(id: string, params?: { page?: number; limit?: number; status?: string }): Promise<{ items: TicketItem[]; total: number; page: number; totalPages: number }> {
    return this.getBatchTickets(id, params);
  },

  async recordCollection(id: string, payload: { collectedAmountXOF: number; paymentReference: string; paymentMethod?: string; notes?: string }): Promise<TicketBatchItem> {
    return apiClient.post<TicketBatchItem>(`/batches/${id}/collections`, payload);
  },

  async returnUnsoldTickets(id: string, payload: { ticketIds?: string[]; returnAllUnsold?: boolean; returnReason: string }): Promise<{ returnedCount: number }> {
    return apiClient.post<{ returnedCount: number }>(`/batches/${id}/returns`, payload);
  },

  async reconcileAndClose(id: string, payload?: { approvedDiscrepancyAmountXOF?: number; discrepancyReason?: string; notes?: string }): Promise<TicketBatchItem> {
    return apiClient.post<TicketBatchItem>(`/batches/${id}/reconcile`, payload || {});
  },

  async declareDiscrepancy(
    id: string,
    payload: {
      amountXOF: number;
      reason: string;
      justification?: string;
      notes?: string;
    }
  ): Promise<TicketBatchItem> {
    return apiClient.post<TicketBatchItem>(`/batches/${id}/discrepancies`, payload);
  },

  async resolveDiscrepancy(
    batchId: string,
    discrepancyId: string,
    payload: { decision: 'approved' | 'rejected'; notes?: string }
  ): Promise<TicketBatchItem> {
    return apiClient.post<TicketBatchItem>(`/batches/${batchId}/discrepancies/${discrepancyId}/resolve`, payload);
  },
};
