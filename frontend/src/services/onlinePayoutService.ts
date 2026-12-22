import { apiClient } from './apiClient';

export type OnlinePayoutMode = 't-money-togo' | 'moov-togo';
export type OnlinePayoutStatus = 'submitting' | 'pending' | 'unknown' | 'success' | 'failed';

export const PAYOUT_MODE_LABELS: Record<OnlinePayoutMode, string> = {
  't-money-togo': 'T-Money',
  'moov-togo': 'Moov Money (Flooz)',
};

export interface OnlinePayoutSummary {
  totalReceivedXOF: number;
  reservedXOF: number;
  availableXOF: number;
  feePercent: number;
  dailyLimitXOF: number;
  withdrawnTodayXOF: number;
  configured: boolean;
}

export interface OnlinePayoutBeneficiary {
  id: string;
  label: string;
  phoneNumber: string;
  withdrawMode: OnlinePayoutMode;
  active: boolean;
}

export interface OnlinePayout {
  id: string;
  payoutReference: string;
  amountXOF: number;
  estimatedFeeXOF: number;
  debitedXOF: number;
  beneficiaryLabel: string;
  phoneNumber: string;
  withdrawMode: OnlinePayoutMode;
  status: OnlinePayoutStatus;
  providerMessage: string | null;
  requestedByEmail: string | null;
  createdAt: string;
  completedAt: string | null;
}

export const onlinePayoutService = {
  getSummary: () => apiClient.get<OnlinePayoutSummary>('/admin/online-payouts/summary'),
  listPayouts: () => apiClient.get<OnlinePayout[]>('/admin/online-payouts'),
  listBeneficiaries: () => apiClient.get<OnlinePayoutBeneficiary[]>('/admin/online-payouts/beneficiaries'),
  addBeneficiary: (payload: { label: string; phoneNumber: string; withdrawMode: OnlinePayoutMode }) =>
    apiClient.post<OnlinePayoutBeneficiary>('/admin/online-payouts/beneficiaries', payload),
  disableBeneficiary: (id: string) =>
    apiClient.delete<OnlinePayoutBeneficiary>(`/admin/online-payouts/beneficiaries/${encodeURIComponent(id)}`),
  requestPayout: (payload: { beneficiaryId: string; amountXOF: number; idempotencyKey: string }) =>
    apiClient.post<OnlinePayout>('/admin/online-payouts', payload),
  refreshPayout: (id: string) => apiClient.post<OnlinePayout>(`/admin/online-payouts/${encodeURIComponent(id)}/refresh`, {}),
  resolvePayout: (id: string, outcome: 'success' | 'failed') =>
    apiClient.post<OnlinePayout>(`/admin/online-payouts/${encodeURIComponent(id)}/resolve`, { outcome }),
};

/** Mêmes frais que le serveur : arrondis au franc supérieur. */
export function estimatePayoutFee(amountXOF: number, feePercent: number): number {
  return feePercent > 0 && amountXOF > 0 ? Math.ceil((amountXOF * feePercent) / 100 - 1e-9) : 0;
}
