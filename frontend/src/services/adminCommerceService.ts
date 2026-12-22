import { apiClient } from './apiClient';

export interface TransactionAnomalyItem {
  code:
    | 'paid_without_ticket'
    | 'payment_confirmed_order_unpaid'
    | 'ticket_sync_error'
    | 'amount_mismatch'
    | 'duplicate_tickets_for_order';
  severity: 'warning' | 'critical';
  message: string;
}

export interface AdminSaleItem {
  id: string;
  saleNumber: string;
  saleType: 'online_direct' | 'vendor_batch_cash' | 'mikhmon_unassigned';
  originChannel: 'portail_captif' | 'vente_en_ligne' | 'point_de_vente' | 'mikhmon';
  /** Note Mikhmon du ticket (ventes Mikhmon sans vendeur). */
  routerComment?: string | null;
  grossAmountXOF: number;
  commissionAmountXOF: number;
  netAmountXOF: number;
  /** Frais Mobile Money payés en plus par le client. */
  customerFeeXOF?: number;
  /** Frais prélevés par MoneyFusion. */
  providerFeeXOF?: number;
  /** Frais MoneyFusion estimés (non communiqués par MoneyFusion). */
  providerFeeEstimated?: boolean;
  currency: 'XOF';
  buyerPhone: string | null;
  paymentId: string | null;
  paymentReference: string | null;
  paymentProvider: string | null;
  paymentStatus: string | null;
  providerTransactionId: string | null;
  orderReference: string | null;
  ticketId: string | null;
  ticketCode: string | null;
  ticketStatus: string | null;
  planId: string | null;
  planName: string | null;
  routerId: string | null;
  routerName: string | null;
  zoneId: string | null;
  zoneName: string | null;
  pointOfSaleId: string | null;
  pointOfSaleName: string | null;
  vendorId: string | null;
  vendorName: string | null;
  batchId: string | null;
  batchNumber: string | null;
  createdAt: string;
}

export interface AdminSalesResponse {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  summary: {
    totalCount: number;
    grossAmountXOF: number;
    commissionAmountXOF: number;
    netAmountXOF: number;
    customerFeesXOF?: number;
    providerFeesXOF?: number;
    onlineCount: number;
    onlineRevenueXOF: number;
    physicalCount: number;
    physicalRevenueXOF: number;
    /** Tickets Mikhmon utilisés, rattachés à aucun vendeur. */
    mikhmonCount?: number;
    mikhmonRevenueXOF?: number;
    averageBasketXOF: number;
  };
  items: AdminSaleItem[];
}

export interface AdminTransactionItem {
  id: string;
  sourceType: 'payment' | 'order_only';
  paymentReference: string | null;
  orderReference: string | null;
  orderId: string | null;
  provider: string;
  providerTransactionId: string | null;
  amountXOF: number;
  currency: 'XOF';
  paymentStatus: string;
  orderStatus: string | null;
  payerPhone: string | null;
  planName: string | null;
  routerId: string | null;
  routerName: string | null;
  zoneId: string | null;
  zoneName: string | null;
  saleId: string | null;
  saleNumber: string | null;
  ticketId: string | null;
  ticketCode: string | null;
  ticketSyncStatus: string | null;
  failureReason: string | null;
  anomalies: TransactionAnomalyItem[];
  hasAnomaly: boolean;
  createdAt: string;
  confirmedAt: string | null;
}

export interface AdminTransactionsResponse {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  summary: {
    totalCount: number;
    confirmedCount: number;
    confirmedAmountXOF: number;
    pendingCount: number;
    failedOrCancelledCount: number;
    anomaliesCount: number;
  };
  items: AdminTransactionItem[];
}

export interface AdminCustomerItem {
  phoneNumber: string;
  normalizedKey: string;
  ordersCount: number;
  paidOrdersCount: number;
  pendingOrdersCount: number;
  failedOrAbandonedCount: number;
  salesCount: number;
  ticketsCount: number;
  totalSpentXOF: number;
  lastActivityAt: string;
  firstActivityAt: string;
  zonesUsed: string[];
  plansUsed: string[];
  /** Solde du client (reste des paiements relevés au minimum de 200 F). */
  walletBalanceXOF?: number;
}

export interface AdminCustomersResponse {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  summary: {
    totalCustomers: number;
    payingCustomers: number;
    totalRevenueXOF: number;
  };
  items: AdminCustomerItem[];
}

export interface AdminGlobalTicketItem {
  id: string;
  code: string;
  voucherMode: 'vc' | 'up';
  originType: 'physical_batch' | 'online_direct' | 'imported';
  status: string;
  syncStatus: string;
  planId: string;
  planName: string;
  priceAmountXOF: number;
  durationMinutes: number;
  routerId: string | null;
  routerName: string | null;
  zoneId: string | null;
  zoneName: string | null;
  batchId: string | null;
  batchNumber: string | null;
  pointOfSaleId: string | null;
  pointOfSaleName: string | null;
  vendorId: string | null;
  vendorName: string | null;
  orderId: string | null;
  orderReference: string | null;
  buyerPhone: string | null;
  macAddress: string | null;
  consumedUptimeSeconds: number;
  firstLoginAt: string | null;
  lastSeenAt: string | null;
  expiresAt: string | null;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  isTest: boolean;
  createdAt: string;
}

export interface AdminGlobalTicketsResponse {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  summary: {
    totalCount: number;
    onlineCount: number;
    physicalCount: number;
    availableCount: number;
    activeCount: number;
    disabledCount: number;
    syncedCount: number;
    syncErrorCount: number;
  };
  items: AdminGlobalTicketItem[];
}

export interface AdminTicketLiveMikrotikState {
  routerId: string;
  routerName: string;
  checkedAt: string;
  reachable: boolean;
  existsOnRouter: boolean;
  disabledOnRouter: boolean | null;
  profileOnRouter: string | null;
  uptimeSeconds: number | null;
  bytesIn: number | null;
  bytesOut: number | null;
  macAddress: string | null;
  activeSession: {
    id: string;
    user: string;
    address: string;
    macAddress: string;
    uptimeSeconds: number;
    sessionTimeLeftSeconds: number | null;
    bytesIn: number;
    bytesOut: number;
  } | null;
  error: string | null;
}

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '' && v !== 'all') {
      qs.set(k, String(v));
    }
  }
  const str = qs.toString();
  return str ? `?${str}` : '';
}

export function escapeCsvCell(val: string | number | null | undefined): string {
  const raw = val === null || val === undefined ? '' : String(val);
  // Prévention CSV formula injection (=, +, -, @)
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r;]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCsvContent(
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
): string {
  const lines = [
    headers.map(escapeCsvCell).join(';'),
    ...rows.map((r) => r.map(escapeCsvCell).join(';')),
  ];
  return '\uFEFF' + lines.join('\r\n');
}

export function exportRowsToCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
): void {
  const blob = new Blob([buildCsvContent(headers, rows)], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export const adminCommerceService = {
  async listSales(params: {
    search?: string;
    saleType?: string;
    planId?: string;
    routerId?: string;
    zoneId?: string;
    vendorId?: string;
    pointOfSaleId?: string;
    provider?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    limit?: number;
  } = {}): Promise<AdminSalesResponse> {
    return apiClient.get<AdminSalesResponse>(`/admin/commerce/sales${buildQuery(params)}`);
  },

  async getSaleDetail(id: string): Promise<any> {
    return apiClient.get<any>(`/admin/commerce/sales/${encodeURIComponent(id)}`);
  },

  async listTransactions(params: {
    search?: string;
    provider?: string;
    status?: string;
    anomalyOnly?: boolean;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    limit?: number;
  } = {}): Promise<AdminTransactionsResponse> {
    return apiClient.get<AdminTransactionsResponse>(
      `/admin/commerce/transactions${buildQuery(params)}`
    );
  },

  async getTransactionDetail(id: string): Promise<any> {
    return apiClient.get<any>(`/admin/commerce/transactions/${encodeURIComponent(id)}`);
  },

  async listCustomers(params: {
    search?: string;
    page?: number;
    limit?: number;
  } = {}): Promise<AdminCustomersResponse> {
    return apiClient.get<AdminCustomersResponse>(`/admin/commerce/customers${buildQuery(params)}`);
  },

  async getCustomerHistory(phone: string): Promise<any> {
    return apiClient.get<any>(`/admin/commerce/customers/${encodeURIComponent(phone)}`);
  },

  async listAllTickets(params: {
    search?: string;
    originType?: string;
    status?: string;
    syncStatus?: string;
    routerId?: string;
    planId?: string;
    vendorId?: string;
    batchId?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    limit?: number;
  } = {}): Promise<AdminGlobalTicketsResponse> {
    return apiClient.get<AdminGlobalTicketsResponse>(`/admin/commerce/tickets${buildQuery(params)}`);
  },

  async getTicketDetail(
    id: string,
    options?: { liveMikrotik?: boolean }
  ): Promise<{ ticket: any; liveMikrotik: AdminTicketLiveMikrotikState | null; auditTrail: any[] }> {
    const qs = options?.liveMikrotik ? '?liveMikrotik=true' : '';
    return apiClient.get(`/admin/commerce/tickets/${encodeURIComponent(id)}${qs}`);
  },

  async disableTicket(
    id: string,
    reason?: string
  ): Promise<{ ticket: any; disabledOnRouter: boolean; routerMessage: string }> {
    return apiClient.post(`/admin/commerce/tickets/${encodeURIComponent(id)}/disable`, {
      reason: reason || 'Désactivation administrative',
    });
  },

  async reactivateTicket(
    id: string,
    reason?: string
  ): Promise<{ ticket: any; reactivatedOnRouter: boolean; routerMessage: string }> {
    return apiClient.post(`/admin/commerce/tickets/${encodeURIComponent(id)}/reactivate`, {
      reason: reason || 'Réactivation administrative',
    });
  },
};
