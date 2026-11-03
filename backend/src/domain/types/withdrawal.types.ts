import { BaseDomainEntity } from './common';

export type WithdrawalStatus = 'pending' | 'approved' | 'rejected' | 'paid';

export type MobileMoneyOperator = 'mtn_momo' | 'moov_money' | 'celtiis_cash' | 'wave' | 'other';

export interface WithdrawalStatusChange {
  fromStatus: WithdrawalStatus | null;
  toStatus: WithdrawalStatus;
  changedAt: string;
  actorId: string;
  actorRole: string;
  notes?: string | null;
}

export interface WithdrawalEntity extends BaseDomainEntity {
  vendorId: string;
  vendorName: string;
  amountXOF: number;
  currency: 'XOF';
  operator: MobileMoneyOperator;
  beneficiaryPhone: string;
  beneficiaryName: string;
  status: WithdrawalStatus;
  reference: string;
  statusHistory: WithdrawalStatusChange[];
  rejectionReason?: string | null;
  transactionReference?: string | null;
  payoutPaymentId?: string | null;
  paidAt?: string | null;
}

