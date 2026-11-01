import { apiClient } from './apiClient';

export interface CommissionItem {
  id: string;
  batchId: string;
  batchNumber?: string;
  vendorId: string;
  vendorName?: string;
  amountXOF: number;
  paidAmountXOF: number;
  remainingAmountXOF: number;
  status: 'pending' | 'partially_paid' | 'paid_out';
  ruleType?: string;
  ruleValue?: number;
  ruleSnapshot?: {
    ruleType: string;
    ruleValue: number;
    description: string;
  };
  payoutHistory?: Array<{
    payoutId: string;
    amountXOF: number;
    paidAt: string;
    paymentReference?: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export const commissionService = {
  async listCommissions(): Promise<CommissionItem[]> {
    return apiClient.get<CommissionItem[]>('/commissions');
  },

  async getCommissionById(id: string): Promise<CommissionItem> {
    return apiClient.get<CommissionItem>(`/commissions/${id}`);
  },

  async payoutCommission(id: string, payload: { amountXOF: number; payoutPaymentId?: string; notes?: string }): Promise<CommissionItem> {
    return apiClient.post<CommissionItem>(`/commissions/${id}/payout`, payload);
  },
};
