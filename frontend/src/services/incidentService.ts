import { apiClient } from './apiClient';

export type IncidentCategory =
  | 'discrepancy'
  | 'network'
  | 'mikrotik'
  | 'vpn'
  | 'security'
  | 'sync';

export type IncidentSeverity = 'low' | 'medium' | 'high' | 'critical';

export type IncidentStatus = 'open' | 'investigating' | 'resolved' | 'closed';

export interface IncidentItem {
  id: string;
  title: string;
  description: string;
  category: IncidentCategory;
  severity: IncidentSeverity;
  status: IncidentStatus;
  source: string;
  assignedTo: string | null;
  assignedAt: string | null;
  resolutionNotes: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const incidentService = {
  async listIncidents(params: {
    status?: IncidentStatus;
    category?: IncidentCategory;
    severity?: IncidentSeverity;
    limit?: number;
  } = {}): Promise<IncidentItem[]> {
    const query = new URLSearchParams();
    if (params.status) query.append('status', params.status);
    if (params.category) query.append('category', params.category);
    if (params.severity) query.append('severity', params.severity);
    if (params.limit) query.append('limit', String(params.limit));

    const qs = query.toString();
    return apiClient.get<IncidentItem[]>(`/admin/incidents${qs ? `?${qs}` : ''}`);
  },

  async getIncidentById(id: string): Promise<IncidentItem> {
    return apiClient.get<IncidentItem>(`/admin/incidents/${id}`);
  },

  async createIncident(payload: {
    title: string;
    description: string;
    category: IncidentCategory;
    severity?: IncidentSeverity;
    source?: string;
  }): Promise<IncidentItem> {
    return apiClient.post<IncidentItem>('/admin/incidents', payload);
  },

  async assignIncident(id: string, assignedTo: string): Promise<IncidentItem> {
    return apiClient.post<IncidentItem>(`/admin/incidents/${id}/assign`, { assignedTo });
  },

  async updateStatus(
    id: string,
    payload: { status: IncidentStatus; resolutionNotes?: string }
  ): Promise<IncidentItem> {
    return apiClient.patch<IncidentItem>(`/admin/incidents/${id}/status`, payload);
  },

  async closeIncident(id: string, resolutionNotes: string): Promise<IncidentItem> {
    return apiClient.post<IncidentItem>(`/admin/incidents/${id}/close`, { resolutionNotes });
  },
};

