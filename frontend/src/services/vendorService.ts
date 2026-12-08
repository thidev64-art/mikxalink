import { apiClient } from './apiClient';

export interface VendorActivityItem {
  id: string;
  type: string;
  title: string;
  description: string;
  amountXOF?: number;
  timestamp: string;
}

export interface VendorDashboardData {
  commissionsAvailableXOF: number;
  commissionsPendingXOF: number;
  commissionsPaidXOF: number;
  totalEarnedXOF: number;
  ticketsAvailableCount: number;
  ticketsActiveCount: number;
  ticketsSoldKnownCount: number;
  ticketsExpiredCount: number;
  todayEarningsXOF: number;
  vendor: {
    id: string;
    fullName: string;
    phone: string;
    status: string;
    pointOfSaleIds: string[];
  };
  recentActivities: VendorActivityItem[];
}

export interface VendorPointOfSaleBatch {
  id: string;
  batchNumber: string;
  planName: string;
  quantity: number;
  status: string;
  unitPriceXOF: number;
  totalNominalValueXOF: number;
}

export interface VendorPointOfSaleData {
  id: string;
  name: string;
  location: {
    address: string;
    city: string;
    neighborhood?: string | null;
    notes?: string | null;
  };
  contactPhone: string;
  status: string;
  zoneId: string;
  batchesCount: number;
  ticketsAvailableCount: number;
  ticketsSoldCount: number;
  batches: VendorPointOfSaleBatch[];
}

export interface VendorTicketItem {
  id: string;
  code: string;
  password?: string;
  planId: string;
  planName: string;
  priceAmountXOF: number;
  durationMinutes: number;
  status: string;
  batchId: string;
  firstLoginAt?: string | null;
  expiresAt?: string | null;
  createdAt: string;
}

export interface TicketSalePreview {
  id: string;
  code: string;
  password?: string;
  priceAmountXOF: number;
  planName: string;
  durationMinutes: number;
  status: string;
  batchNumber: string;
  instructions: string;
}

export interface WithdrawalItem {
  id: string;
  vendorId: string;
  vendorName?: string;
  amountXOF: number;
  currency: string;
  operator: 'mtn_momo' | 'moov_money' | 'celtiis_cash' | 'wave' | 'other';
  beneficiaryPhone: string;
  beneficiaryName: string;
  status: 'pending' | 'approved' | 'rejected' | 'paid';
  reference?: string;
  transactionReference?: string;
  rejectionReason?: string;
  notes?: string;
  paidAt?: string;
  createdAt: string;
  statusHistory?: Array<{
    fromStatus: string | null;
    toStatus: string;
    changedAt: string;
    actorId: string;
    notes?: string;
  }>;
}

export interface VendorBalanceData {
  totalEarnedXOF: number;
  totalPaidXOF: number;
  remainingCommissionXOF: number;
  activeWithdrawalsXOF: number;
  availableToWithdrawXOF: number;
}

export interface VendorWalletMovement {
  id: string;
  type: 'commission_credit' | 'commission_payout' | 'withdrawal_paid' | 'withdrawal_pending' | 'withdrawal_rejected';
  direction: 'credit' | 'debit' | 'pending';
  amountXOF: number;
  reference: string;
  label: string;
  status: string;
  date: string;
}

export interface VendorWalletDetail {
  vendorId: string;
  vendorName: string;
  balance: VendorBalanceData;
  movements: VendorWalletMovement[];
  commissionsCount: number;
  withdrawalsCount: number;
}

export interface RequestWithdrawalPayload {
  amountXOF: number;
  operator: 'mtn_momo' | 'moov_money' | 'celtiis_cash' | 'wave' | 'other';
  beneficiaryPhone: string;
  beneficiaryName: string;
  notes?: string;
}

export const vendorService = {
  // Page 1 — Accueil
  async getDashboard(): Promise<VendorDashboardData> {
    return apiClient.get<VendorDashboardData>('/vendors/me/dashboard');
  },

  // Page 2 — Mon Point de Vente
  async getPointsOfSale(): Promise<VendorPointOfSaleData[]> {
    return apiClient.get<VendorPointOfSaleData[]>('/vendors/me/point-of-sale');
  },

  // Page 3 — Mes Tickets
  async getTickets(params?: {
    page?: number;
    limit?: number;
    status?: string;
    search?: string;
    batchId?: string;
  }): Promise<{ items: VendorTicketItem[]; total: number; page: number; totalPages: number }> {
    const query = new URLSearchParams();
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    if (params?.status) query.set('status', params.status);
    if (params?.search) query.set('search', params.search);
    if (params?.batchId) query.set('batchId', params.batchId);
    const qs = query.toString();
    return apiClient.get<{ items: VendorTicketItem[]; total: number; page: number; totalPages: number }>(
      `/vendors/me/tickets${qs ? `?${qs}` : ''}`
    );
  },

  // Page 3 Action — Détail sécurisé pour vente
  async getTicketForSale(ticketIdOrCode: string): Promise<TicketSalePreview> {
    return apiClient.get<TicketSalePreview>(`/vendors/me/tickets/${ticketIdOrCode}`);
  },

  // Page 4 — Retraits Vendeur
  async requestWithdrawal(payload: RequestWithdrawalPayload): Promise<WithdrawalItem> {
    return apiClient.post<WithdrawalItem>('/vendors/me/withdrawals', payload);
  },

  async listMyWithdrawals(): Promise<WithdrawalItem[]> {
    return apiClient.get<WithdrawalItem[]>('/vendors/me/withdrawals');
  },

  async getMyBalance(): Promise<VendorBalanceData> {
    return apiClient.get<VendorBalanceData>('/vendors/me/balance');
  },

  // Administration des retraits (Super Admin & Admin)
  async listAdminWithdrawals(params?: {
    status?: string;
    vendorId?: string;
  }): Promise<WithdrawalItem[]> {
    const query = new URLSearchParams();
    if (params?.status && params.status !== 'all') query.set('status', params.status);
    if (params?.vendorId) query.set('vendorId', params.vendorId);
    const qs = query.toString();
    return apiClient.get<WithdrawalItem[]>(`/admin/withdrawals${qs ? `?${qs}` : ''}`);
  },

  async approveWithdrawal(id: string, notes?: string): Promise<WithdrawalItem> {
    return apiClient.patch<WithdrawalItem>(`/admin/withdrawals/${id}/approve`, { notes });
  },

  async rejectWithdrawal(id: string, reason: string, notes?: string): Promise<WithdrawalItem> {
    return apiClient.patch<WithdrawalItem>(`/admin/withdrawals/${id}/reject`, { reason, notes });
  },

  async confirmWithdrawalPayout(
    id: string,
    payload: {
      transactionReference: string;
      operatorTransactionId?: string;
      paymentMethod?: string;
      notes?: string;
    }
  ): Promise<WithdrawalItem> {
    return apiClient.post<WithdrawalItem>(`/admin/withdrawals/${id}/payout`, payload);
  },

  async getVendorWallet(vendorId: string): Promise<VendorWalletDetail> {
    return apiClient.get<VendorWalletDetail>(`/vendors/${vendorId}/wallet`);
  },
};

