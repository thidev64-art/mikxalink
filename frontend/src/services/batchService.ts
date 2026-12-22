import { apiClient } from './apiClient';
import type { TicketCodeCharset } from '@/types/ticketFormat';

export interface BatchDiscrepancyRecord {
  declarationId: string;
  amountXOF: number;
  reason: string;
  category?: string;
  justification?: string;
  vendorId?: string;
  pointOfSaleId?: string;
  declaredByUserId?: string;
  declaredByRole?: string;
  declaredAt: string;
  status: 'pending' | 'in_review' | 'approved' | 'rejected' | 'resolved';
  decisionNotes?: string;
  reviewNotes?: string;
  reviewedByUserId?: string;
  reviewedAt?: string;
  resolvedAt?: string;
}

export interface DiscrepancyItemDetail extends BatchDiscrepancyRecord {
  batchId: string;
  batchNumber: string;
  batchStatus: string;
  planId?: string;
  vendorName?: string;
  pointOfSaleName?: string;
  dueAmountXOF?: number;
}

export interface ImportedTicketGroup {
  key: string;
  planId: string;
  planName: string;
  unitPriceXOF: number;
  label: string | null;
  count: number;
  ticketIds: string[];
  sampleCodes: string[];
}

export interface TicketBatchItem {
  id: string;
  batchNumber: string;
  planId: string;
  planName?: string;
  planSnapshot?: {
    planId: string;
    planName: string;
    priceAmountXOF: number;
    [key: string]: any;
  };
  pointOfSaleId: string;
  pointOfSaleName?: string;
  assignedVendorId?: string | null;
  vendorName?: string;
  quantity: number;
  totalQuantity?: number;
  unitPriceXOF: number;
  totalNominalValueXOF: number;
  status: 'draft' | 'generated' | 'assigned' | 'in_circulation' | 'in_reconciliation' | 'closed' | 'settled' | 'cancelled';
  targetRouterId?: string | null;
  batchGenerationOptions?: {
    codeLength?: number;
    codeCharset?: TicketCodeCharset;
    ticketPrefix?: string | null;
    voucherMode?: 'vc' | 'up';
  };
  syncedTicketsCount?: number;
  pendingTicketsCount?: number;
  errorTicketsCount?: number;
  lastSyncedAt?: string | null;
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
  zoneId?: string;
  targetRouterId?: string;
  quantity: number;
  assignedVendorId?: string | null;
  codeLength?: number;
  codeCharset?: TicketCodeCharset;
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

export interface TicketItem {
  id: string;
  code: string;
  password?: string | null;
  planId: string;
  planName?: string;
  planSnapshot?: {
    planId: string;
    planName: string;
    priceAmountXOF: number;
    [key: string]: any;
  };
  priceAmountXOF?: number;
  durationMinutes?: number;
  status: 'available' | 'active' | 'exhausted' | 'disabled' | 'pending_disable' | 'disabled_on_router' | 'sold' | 'expired';
  syncStatus?: 'pending_create' | 'synced' | 'pending_disable' | 'disabled_on_router' | 'sync_error';
  targetRouterId?: string | null;
  provisionedRouterId?: string | null;
  lastSyncedAt?: string | null;
  syncAttempts?: number;
  lastSyncError?: string | null;
  batchId?: string;
  originPointOfSaleId?: string;
  firstLoginAt?: string | null;
  lastSeenAt?: string | null;
  expiresAt?: string | null;
  consumedUptimeSeconds?: number;
  createdAt: string;
}

export interface GenerateBatchTicketsOptions {
  codeLength?: number;
  codeCharset?: TicketCodeCharset;
  ticketPrefix?: string;
  voucherMode?: 'vc' | 'up';
  targetRouterId?: string;
  skipAutoSync?: boolean;
}

/**
 * Construit le payload d'options pour `POST /batches/:id/generate`.
 * Ne renseigne `codeLength` que si une surcharge explicite est fournie afin que le backend
 * reprenne fidèlement `batch.batchGenerationOptions.codeLength` (et le défaut 6 pour les lots historiques).
 */
export function buildGenerateTicketsOptions(params: {
  autoSync?: boolean;
  codeLength?: number;
  codeCharset?: TicketCodeCharset;
  ticketPrefix?: string;
  voucherMode?: 'vc' | 'up';
  targetRouterId?: string;
}): GenerateBatchTicketsOptions {
  const payload: GenerateBatchTicketsOptions = {
    skipAutoSync: params.autoSync === false,
  };
  if (params.codeLength !== undefined) {
    payload.codeLength = params.codeLength;
  }
  if (params.codeCharset !== undefined) {
    payload.codeCharset = params.codeCharset;
  }
  if (params.ticketPrefix !== undefined) {
    payload.ticketPrefix = params.ticketPrefix;
  }
  if (params.voucherMode !== undefined) {
    payload.voucherMode = params.voucherMode;
  }
  if (params.targetRouterId !== undefined) {
    payload.targetRouterId = params.targetRouterId;
  }
  return payload;
}

export const batchService = {
  async listBatches(params?: { pointOfSaleId?: string; vendorId?: string }): Promise<TicketBatchItem[]> {
    const query = new URLSearchParams();
    if (params?.pointOfSaleId) query.set('pointOfSaleId', params.pointOfSaleId);
    if (params?.vendorId) query.set('vendorId', params.vendorId);
    const qs = query.toString();
    return apiClient.get<TicketBatchItem[]>(`/batches${qs ? `?${qs}` : ''}`);
  },

  async getBatchById(id: string): Promise<TicketBatchItem> {
    return apiClient.get<TicketBatchItem>(`/batches/${id}`);
  },

  async createBatch(payload: CreateBatchPayload): Promise<TicketBatchItem> {
    return apiClient.post<TicketBatchItem>('/batches', payload);
  },

  async assignBatch(id: string, payload: { pointOfSaleId: string; vendorId: string; notes?: string }): Promise<{ batch: TicketBatchItem }> {
    return apiClient.post<{ batch: TicketBatchItem }>(`/batches/${id}/assign`, payload);
  },

  async generateTickets(id: string, options?: GenerateBatchTicketsOptions): Promise<{ status: string; generatedCount: number }> {
    return apiClient.post<{ status: string; generatedCount: number }>(`/batches/${id}/generate`, options || {});
  },

  async syncBatchTickets(id: string, options?: { targetRouterId?: string }): Promise<{ syncedCount: number; status: string }> {
    return apiClient.post<{ syncedCount: number; status: string }>(`/batches/${id}/sync`, options || {});
  },

  async listBatchTickets(id: string, params?: { page?: number; limit?: number; status?: string }): Promise<{ items: TicketItem[]; total: number; page: number; totalPages: number }> {
    const query = new URLSearchParams();
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    if (params?.status) query.set('status', params.status);
    const qs = query.toString();
    return apiClient.get<{ items: TicketItem[]; total: number; page: number; totalPages: number }>(`/batches/${id}/tickets${qs ? `?${qs}` : ''}`);
  },

  async recordCollection(id: string, payload: { collectedAmountXOF: number; paymentReference: string; paymentMethod?: string; notes?: string }): Promise<TicketBatchItem> {
    return apiClient.post<TicketBatchItem>(`/batches/${id}/collections`, payload);
  },

  async returnUnsoldTickets(
    id: string,
    payload: {
      ticketIds?: string[];
      ticketCodes?: string[];
      returnedCount?: number;
      reason: string;
      returnReference?: string | null;
    }
  ): Promise<{ returnedCount: number }> {
    return apiClient.post<{ returnedCount: number }>(`/batches/${id}/returns`, payload);
  },

  /** Tickets importés de Mikhmon pas encore rattachés, groupés par forfait et par note Mikhmon. */
  async listImportedTicketGroups(routerId: string): Promise<ImportedTicketGroup[]> {
    return apiClient.get<ImportedTicketGroup[]>(`/routers/${encodeURIComponent(routerId)}/imported-tickets/groups`);
  },

  /** Relit sur le routeur les notes Mikhmon des tickets déjà importés. */
  async refreshImportedTicketComments(routerId: string): Promise<{ updated: number; scanned: number }> {
    return apiClient.post<{ updated: number; scanned: number }>(
      `/routers/${encodeURIComponent(routerId)}/imported-tickets/refresh-comments`,
      {}
    );
  },

  /** Transforme des tickets importés en un lot remis à un vendeur. */
  async attachImportedTickets(payload: {
    ticketIds: string[];
    pointOfSaleId: string;
    vendorId: string;
    commissionPercent: number;
    totalNominalXOF: number;
  }): Promise<TicketBatchItem> {
    return apiClient.post<TicketBatchItem>('/batches/from-imported', {
      ticketIds: payload.ticketIds,
      pointOfSaleId: payload.pointOfSaleId,
      vendorId: payload.vendorId,
      commissionRule: {
        ruleType: 'percentage',
        ruleValue: payload.commissionPercent,
        expectedCommissionAmountXOF: Math.round((payload.totalNominalXOF * payload.commissionPercent) / 100),
        triggerEvent: 'on_settlement',
        description: `${payload.commissionPercent}% sur ventes (tickets Mikhmon)`,
      },
    });
  },

  /** Supprime un lot créé par erreur (aucun ticket utilisé, rien encaissé) : tickets effacés du routeur. */
  async cancelBatch(id: string, reason?: string): Promise<TicketBatchItem> {
    return apiClient.post<TicketBatchItem>(`/batches/${id}/cancel`, { reason: reason || null });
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
      type?: 'missing_ticket' | 'damaged_ticket' | 'cash_difference' | 'theft_loss';
      description?: string;
    }
  ): Promise<TicketBatchItem> {
    return apiClient.post<TicketBatchItem>(`/batches/${id}/discrepancies`, payload);
  },

  async listAllDiscrepancies(status?: string): Promise<DiscrepancyItemDetail[]> {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return apiClient.get<DiscrepancyItemDetail[]>(`/batches/discrepancies/all${qs}`);
  },

  async resolveDiscrepancy(
    batchId: string,
    discrepancyId: string,
    payload: {
      decision?: 'in_review' | 'approved' | 'rejected' | 'resolved';
      notes?: string;
      reviewNotes?: string;
      resolutionNotes?: string;
    }
  ): Promise<{ declaration?: BatchDiscrepancyRecord; batch?: TicketBatchItem }> {
    return apiClient.post<{ declaration?: BatchDiscrepancyRecord; batch?: TicketBatchItem }>(
      `/batches/${batchId}/discrepancies/${discrepancyId}/resolve`,
      payload
    );
  },
};
