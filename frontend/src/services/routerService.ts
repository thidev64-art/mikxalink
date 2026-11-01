import { apiClient } from './apiClient';

export interface RouterItem {
  id: string;
  name: string;
  ipAddress: string;
  apiPort?: number;
  rosVersion: 'v6' | 'v7';
  status: 'online' | 'offline' | 'unreachable' | 'maintenance';
  zoneIds?: string[];
  model?: string;
  serialNumber?: string;
  lastSeenAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export const routerService = {
  async listRouters(): Promise<RouterItem[]> {
    const res = await apiClient.get<RouterItem[] | { items: RouterItem[] }>('/routers');
    if (Array.isArray(res)) return res;
    return (res as any)?.items || [];
  },
  async getRouterById(id: string): Promise<RouterItem> {
    return apiClient.get<RouterItem>(`/routers/${id}`);
  },
  async testConnection(id: string): Promise<{ success: boolean; message: string }> {
    return apiClient.post<{ success: boolean; message: string }>(`/routers/${id}/test-connection`, {});
  },
  async createRouter(payload: {
    name: string;
    ipAddress: string;
    apiPort?: number;
    rosVersion?: 'v6' | 'v7';
    zoneIds?: string[];
    username?: string;
    password?: string;
    model?: string | null;
    notes?: string | null;
  }): Promise<RouterItem> {
    return apiClient.post<RouterItem>('/routers', payload);
  },
  async updateRouter(
    id: string,
    payload: {
      name?: string;
      ipAddress?: string;
      apiPort?: number;
      rosVersion?: 'v6' | 'v7';
      status?: 'online' | 'offline' | 'unreachable' | 'maintenance';
      zoneIds?: string[];
      username?: string;
      password?: string;
      model?: string | null;
      notes?: string | null;
    }
  ): Promise<RouterItem> {
    return apiClient.patch<RouterItem>(`/routers/${id}`, payload);
  },
};

