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
  rateLimit: string;
  mikrotikProfile: string;
  dataLimitBytes?: number | null;
  expirationMode?: 'remove' | 'notice' | 'remove_and_record' | 'notice_and_record' | 'none';
  lockToMacOnFirstLogin?: boolean;
  sharedUsers?: number;
  availableOnline?: boolean;
  availablePhysical?: boolean;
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
  availableOnline?: boolean;
  availablePhysical?: boolean;
}

export const planService = {
  async listPlans(): Promise<PlanItem[]> {
    return apiClient.get<PlanItem[]>('/plans');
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
};
