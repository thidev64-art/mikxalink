import { apiClient } from './apiClient';
import type { EntityDependenciesReport } from './infrastructureService';

export interface RouterItem {
  id: string;
  name: string;
  ipAddress: string;
  apiPort?: number;
  rosVersion: 'v6' | 'v7';
  status: 'online' | 'offline' | 'unreachable' | 'maintenance' | 'archived';
  zoneIds?: string[];
  model?: string;
  serialNumber?: string;
  lastSeenAt?: string | null;
  uptimeSeconds?: number | null;
  archivedAt?: string | null;
  archivedBy?: string | null;
  archiveReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MikrotikNetworkInterface {
  id: string;
  name: string;
  type: string;
  macAddress: string | null;
  mtu: number;
  running: boolean;
  disabled: boolean;
  comment: string | null;
  rxBytes: number;
  txBytes: number;
  rxPackets: number;
  txPackets: number;
}

export interface MikrotikInterfaceTraffic {
  interfaceName: string;
  rxBitsPerSecond: number;
  txBitsPerSecond: number;
  rxPacketsPerSecond: number;
  txPacketsPerSecond: number;
  measuredAt: string;
}

export interface MikrotikSystemResources {
  identity: string;
  boardName: string;
  model: string | null;
  version: string;
  rosMajorVersion: 'v6' | 'v7';
  architecture: string;
  cpuLoad: number;
  cpuCount: number;
  cpuFrequencyMHz: number;
  totalMemoryBytes: number;
  freeMemoryBytes: number;
  usedMemoryBytes: number;
  memoryUsagePercent: number;
  totalHddBytes: number | null;
  freeHddBytes: number | null;
  usedHddBytes: number | null;
  hddUsagePercent: number | null;
  uptimeSeconds: number;
  uptimeFormatted: string;
  lastSeenAt: string;
}

export interface MikrotikActiveSession {
  id: string;
  user: string;
  address: string;
  macAddress: string;
  uptimeSeconds: number;
  sessionTimeLeftSeconds: number | null;
  bytesIn: number;
  bytesOut: number;
  loginBy: string | null;
}

export interface RouterMonitoringOverview {
  router: RouterItem;
  resources: MikrotikSystemResources;
  interfaces: MikrotikNetworkInterface[];
  hotspot: {
    profilesCount: number;
    configuredUsersCount: number;
    activeSessionsCount: number;
    activeSessions: MikrotikActiveSession[];
  };
  testedAt: string;
}

export interface RouterHotspotMonitoring {
  profilesCount: number;
  configuredUsersCount: number;
  activeSessionsCount: number;
  activeSessions: MikrotikActiveSession[];
}

export type PurchaseJourneyDisplayStatus = 'ready' | 'incomplete' | 'blocked';

export interface PurchaseJourneyDomainDetail {
  category: 'frontend' | 'backend' | 'cdn_assets' | 'payment_gateway';
  categoryLabel: string;
  host: string;
  status: 'allowed' | 'missing' | 'conflict' | 'divergent';
  statusLabel: string;
  isTikWiFiOwned: boolean;
  description: string;
}

export interface RouterPurchaseJourneyReadiness {
  routerId: string;
  routerName: string;
  status: PurchaseJourneyDisplayStatus;
  statusLabel: string;
  statusVariant: 'success' | 'warning' | 'error';
  humanExplanation: string;
  canSync: boolean;
  checkedAt: string;
  isReachable: boolean;
  summary: {
    totalRequired: number;
    presentCount: number;
    missingCount: number;
    needsUpdateCount: number;
    conflictCount: number;
  };
  domains: {
    allowed: string[];
    missing: string[];
    conflicting: string[];
  };
  details: PurchaseJourneyDomainDetail[];
  detectedIssues: Array<{
    severity: 'info' | 'warning' | 'error';
    message: string;
    actionableAdvice: string;
  }>;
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
  async getMonitoringOverview(id: string): Promise<RouterMonitoringOverview> {
    return apiClient.get<RouterMonitoringOverview>(`/routers/${id}/monitor/overview`);
  },
  async getMonitoringInterfaces(id: string): Promise<MikrotikNetworkInterface[]> {
    return apiClient.get<MikrotikNetworkInterface[]>(`/routers/${id}/monitor/interfaces`);
  },
  async getMonitoringTraffic(id: string, interfaceName: string): Promise<MikrotikInterfaceTraffic> {
    const query = new URLSearchParams({ interface: interfaceName }).toString();
    return apiClient.get<MikrotikInterfaceTraffic>(`/routers/${id}/monitor/traffic?${query}`);
  },
  async getMonitoringHotspot(id: string): Promise<RouterHotspotMonitoring> {
    return apiClient.get<RouterHotspotMonitoring>(`/routers/${id}/monitor/hotspot`);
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
  async getPurchaseJourneyReadiness(id: string): Promise<RouterPurchaseJourneyReadiness> {
    return apiClient.get<RouterPurchaseJourneyReadiness>(`/routers/${id}/purchase-journey/readiness`);
  },
  async checkPurchaseJourneyReadiness(id: string): Promise<RouterPurchaseJourneyReadiness> {
    return apiClient.post<RouterPurchaseJourneyReadiness>(`/routers/${id}/purchase-journey/check`, {});
  },
  async getRouterDependencies(id: string): Promise<EntityDependenciesReport> {
    return apiClient.get<EntityDependenciesReport>(`/routers/${id}/dependencies`);
  },
  async archiveRouter(id: string, reason?: string): Promise<RouterItem> {
    return apiClient.post<RouterItem>(`/routers/${id}/archive`, reason ? { reason } : {});
  },
  async deleteRouter(id: string): Promise<{ deleted: boolean; id: string }> {
    return apiClient.delete<{ deleted: boolean; id: string }>(`/routers/${id}`);
  },
};

