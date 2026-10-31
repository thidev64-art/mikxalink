export type EntityStatus = 'active' | 'inactive' | 'suspended';

export interface BaseDomainEntity {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export type RouterStatus = 'online' | 'offline' | 'unreachable' | 'degraded';
export type RouterOSVersion = 'v6' | 'v7';

export interface RouterEntity extends BaseDomainEntity {
  name: string;
  ipAddress: string;
  apiPort: number;
  username: string;
  credentialsEncrypted: string;
  status: RouterStatus;
  rosVersion: RouterOSVersion;
  zoneIds: string[];
  lastSeenAt: string | null;
  notes?: string;
}

export interface WifiZoneEntity extends BaseDomainEntity {
  name: string;
  description?: string;
  status: EntityStatus;
  routerIds: string[];
  pointOfSaleIds: string[];
}

export interface PointOfSaleEntity extends BaseDomainEntity {
  name: string;
  zoneId: string;
  status: EntityStatus;
  assignedVendorIds: string[];
  locationDescription?: string;
}

export interface VendorEntity extends BaseDomainEntity {
  name: string;
  email: string;
  phone: string;
  status: EntityStatus;
  commissionPercentage: number;
  pointOfSaleIds: string[];
  userId?: string;
}

export type TimeAccountingMode = 'uptime_accumulated' | 'calendar_continuous';

export interface PlanEntity extends BaseDomainEntity {
  name: string;
  code: string;
  priceAmountXOF: number;
  timeAccountingMode: TimeAccountingMode;
  durationMinutes: number;
  dataLimitBytes?: number | null;
  rateLimit?: string | null;
  mikrotikProfile: string;
  status: EntityStatus;
  availablePhysical: boolean;
  availableOnline: boolean;
}

export type BatchStatus =
  | 'draft'
  | 'assigned'
  | 'generated'
  | 'active'
  | 'reconciled'
  | 'closed'
  | 'settled'
  | 'cancelled';

export interface TicketBatchEntity extends BaseDomainEntity {
  batchNumber: string;
  pointOfSaleId: string;
  vendorId?: string | null;
  planId: string;
  quantity: number;
  ticketsGeneratedCount: number;
  totalNominalAmountXOF: number;
  collectedAmountXOF: number;
  dueAmountXOF: number;
  refundedAmountXOF: number;
  status: BatchStatus;
  voucherMode: 'vc' | 'vpc';
}

export type TicketStatus = 'available' | 'sold' | 'active' | 'used' | 'expired' | 'disabled';
export type TicketSyncStatus =
  | 'pending_create'
  | 'synced'
  | 'pending_disable'
  | 'disabled_on_router'
  | 'sync_error';

export interface TicketEntity extends BaseDomainEntity {
  code: string;
  password?: string;
  batchId?: string | null;
  planId: string;
  status: TicketStatus;
  syncStatus: TicketSyncStatus;
  syncAttempts: number;
  targetRouterId?: string | null;
  provisionedRouterId?: string | null;
  firstLoginAt?: string | null;
  expiresAt?: string | null;
}

export type CommissionStatus = 'accrued' | 'partially_paid' | 'paid_out' | 'cancelled';

export interface CommissionEntity extends BaseDomainEntity {
  batchId: string;
  vendorId: string;
  amountXOF: number;
  paidAmountXOF: number;
  status: CommissionStatus;
  lastPayoutAt?: string | null;
}
