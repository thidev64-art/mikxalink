import { apiClient } from './apiClient';

export type VendorCashLevel = 'a_jour' | 'a_verser' | 'en_retard' | 'plafond_depasse';

export interface VendorCashSettings {
  debtCeilingXOF: number;
  maxDaysWithoutRemittance: number;
  blockNewBatchesOverCeiling: boolean;
  updatedAt?: string | null;
}

export interface VendorCashBatchLine {
  batchId: string;
  batchNumber: string;
  status: string;
  planName: string;
  unitPriceXOF: number;
  quantity: number;
  soldCount: number;
  unsoldCount: number;
  soldValueXOF: number;
  collectedAmountXOF: number;
  approvedDiscrepancyXOF: number;
  owedNowXOF: number;
  remainingPayableXOF: number;
  assignedAt: string | null;
}

export interface VendorCashSummary {
  vendorId: string;
  vendorName: string;
  vendorPhone: string | null;
  vendorStatus: string;
  pointOfSaleIds: string[];
  openBatchesCount: number;
  soldCount: number;
  unsoldCount: number;
  soldValueXOF: number;
  collectedAmountXOF: number;
  owedNowXOF: number;
  advanceXOF: number;
  remainingPayableXOF: number;
  lastRemittanceAt: string | null;
  daysSinceLastRemittance: number | null;
  level: VendorCashLevel;
  batches: VendorCashBatchLine[];
}

export interface VendorRemittance {
  id: string;
  vendorId: string;
  vendorName: string;
  amountXOF: number;
  reference: string;
  allocations: Array<{ batchId: string; batchNumber: string; amountXOF: number }>;
  notes: string | null;
  recordedAt: string;
}

export interface VendorCashOverview {
  settings: VendorCashSettings;
  vendors: VendorCashSummary[];
  totals: { owedNowXOF: number; collectedAmountXOF: number; soldValueXOF: number; vendorsInAlert: number };
}

export interface VendorCashDetail {
  settings: VendorCashSettings;
  summary: VendorCashSummary;
  remittances: VendorRemittance[];
}

export const vendorCashService = {
  getOverview(): Promise<VendorCashOverview> {
    return apiClient.get<VendorCashOverview>('/vendor-cash');
  },
  getVendorDetail(vendorId: string): Promise<VendorCashDetail> {
    return apiClient.get<VendorCashDetail>(`/vendor-cash/${encodeURIComponent(vendorId)}`);
  },
  getMyCash(): Promise<VendorCashDetail> {
    return apiClient.get<VendorCashDetail>('/vendor-cash/me');
  },
  recordRemittance(
    vendorId: string,
    payload: { amountXOF: number; notes?: string; idempotencyKey: string }
  ): Promise<{ remittance: VendorRemittance; summary: VendorCashSummary }> {
    return apiClient.post(`/vendor-cash/${encodeURIComponent(vendorId)}/remittances`, payload);
  },
  updateSettings(payload: Omit<VendorCashSettings, 'updatedAt'>): Promise<VendorCashSettings> {
    return apiClient.put<VendorCashSettings>('/vendor-cash/settings', payload);
  },
};

export const formatFcfa = (amount: number): string => `${Math.round(amount).toLocaleString('fr-FR')} F`;

export const LEVEL_LABELS: Record<VendorCashLevel, { label: string; variant: 'success' | 'warning' | 'error' | 'info' }> = {
  a_jour: { label: 'À jour', variant: 'success' },
  a_verser: { label: 'À verser', variant: 'info' },
  en_retard: { label: 'En retard', variant: 'warning' },
  plafond_depasse: { label: 'Plafond dépassé', variant: 'error' },
};

export const describeLastRemittance = (s: VendorCashSummary): string => {
  if (s.lastRemittanceAt) {
    const d = s.daysSinceLastRemittance ?? 0;
    return d === 0 ? "Aujourd'hui" : d === 1 ? 'Hier' : `Il y a ${d} jours`;
  }
  if (s.daysSinceLastRemittance !== null) {
    return `Jamais (lot remis il y a ${s.daysSinceLastRemittance} j)`;
  }
  return 'Jamais';
};
