/**
 * TikWiFi - Types communs du domaine métier
 */

export type Currency = 'XOF';

export type UserRole = 'super_admin' | 'admin' | 'vendor' | 'client' | 'system';

export interface BaseDomainEntity {
  id: string;
  createdAt: Date;
  updatedAt: Date;
}

export type TimeAccountingMode = 'calendar_validity' | 'accumulated_uptime';

export type TicketOriginType = 'physical_batch' | 'online_direct';

export type CommissionRuleType = 'fixed_per_batch' | 'percentage' | 'fixed_per_ticket';

export type CommissionTriggerEvent = 'on_settlement' | 'per_ticket_consumed' | 'hybrid';

export type PlanExpirationMode =
  | 'remove'
  | 'notice'
  | 'remove_and_record'
  | 'notice_and_record'
  | 'none';

export type VoucherMode = 'vc' | 'up';

/**
 * Combinaisons de caractères configurables par l'administrateur pour la génération des codes tickets
 * (lots physiques et tickets achetés en ligne).
 */
export type TicketCodeCharset =
  | 'digits'
  | 'lowercase'
  | 'uppercase'
  | 'letters_mixed'
  | 'alphanumeric_lower'
  | 'alphanumeric_upper'
  | 'alphanumeric_mixed';

export interface PlanSnapshot {
  planId: string;
  planName: string;
  priceAmountXOF: number;
  timeAccountingMode: TimeAccountingMode;
  durationMinutes: number;
  calendarExpiryAfterFirstLoginMinutes?: number | null;
  rateLimit: string;
  mikrotikProfile: string;
  dataLimitBytes?: number | null;
  expirationMode?: PlanExpirationMode;
  lockToMacOnFirstLogin?: boolean;
  sharedUsers?: number;
  zoneId?: string | null;
  routerId?: string | null;
}

export interface CommissionRuleSnapshot {
  ruleType: CommissionRuleType;
  ruleValue: number;
  expectedCommissionAmountXOF: number;
  triggerEvent: CommissionTriggerEvent;
  description: string;
}
