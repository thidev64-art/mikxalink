import { apiClient } from './apiClient';

export interface PlanItem {
  id: string;
  name: string;
  description?: string | null;
  priceAmountXOF: number;
  currency: string;
  timeAccountingMode: 'calendar_validity' | 'accumulated_uptime';
  durationMinutes: number;
  calendarExpiryAfterFirstLoginMinutes?: number | null;
  /** Forfait recréé depuis un profil Mikhmon : suivi des tickets seulement. */
  importSource?: 'mikhmon' | null;
  rateLimit: string;
  mikrotikProfile: string;
  dataLimitBytes?: number | null;
  expirationMode?: 'remove' | 'notice' | 'remove_and_record' | 'notice_and_record' | 'none';
  lockToMacOnFirstLogin?: boolean;
  sharedUsers?: number;
  availableOnline?: boolean;
  availablePhysical?: boolean;
  zoneId?: string | null;
  routerId?: string | null;
  profileSynced?: boolean;
  lastProfileSyncedAt?: string | null;
  lastProfileSyncError?: string | null;
  status: 'active' | 'inactive' | 'archived';
  createdAt: string;
  updatedAt: string;
}

export interface CreatePlanPayload {
  name: string;
  description?: string | null;
  priceAmountXOF: number;
  timeAccountingMode: 'calendar_validity' | 'accumulated_uptime';
  durationMinutes: number;
  calendarExpiryAfterFirstLoginMinutes?: number | null;
  rateLimit: string;
  mikrotikProfile: string;
  dataLimitBytes?: number | null;
  sharedUsers?: number;
  availableOnline?: boolean;
  availablePhysical?: boolean;
  zoneId?: string;
  routerId?: string;
}

export const planService = {
  async listPlans(filters?: { zoneId?: string; routerId?: string }): Promise<PlanItem[]> {
    const params = new URLSearchParams();
    if (filters?.zoneId) params.set('zoneId', filters.zoneId);
    if (filters?.routerId) params.set('routerId', filters.routerId);
    const qs = params.toString();
    return apiClient.get<PlanItem[]>(qs ? `/plans?${qs}` : '/plans');
  },

  async getPlanById(id: string): Promise<PlanItem> {
    return apiClient.get<PlanItem>(`/plans/${id}`);
  },

  async createPlan(payload: CreatePlanPayload): Promise<PlanItem> {
    return apiClient.post<PlanItem>('/plans', payload);
  },

  async updatePlan(id: string, payload: Partial<CreatePlanPayload & { status: 'active' | 'inactive' }>): Promise<PlanItem> {
    return apiClient.patch<PlanItem>(`/plans/${id}`, payload);
  },

  async syncPlanProfile(id: string): Promise<PlanItem> {
    return apiClient.post<PlanItem>(`/plans/${id}/sync-profile`, {});
  },
};
