import { apiClient } from './apiClient';
import type { EntityDependenciesReport } from './infrastructureService';
import type { TicketCodeCharset } from '@/types/ticketFormat';

export interface RouterOnlineTicketConfig {
  voucherMode: 'vc' | 'up';
  codeLength: number;
  codeCharset?: TicketCodeCharset;
  ticketPrefix: string;
  hotspotLoginUrl: string | null;
}

export interface RouterOnlineTicketConfigResponse {
  routerId: string;
  routerName: string;
  isDefault: boolean;
  config: RouterOnlineTicketConfig;
  router: RouterItem;
}

export type RouterOnboardingStatus =
  | 'preparing'
  | 'script_ready'
  | 'awaiting_script'
  | 'connecting'
  | 'rotating_credentials'
  | 'configuring'
  | 'operational'
  | 'failed'
  | 'expired';

export interface RouterItem {
  id: string;
  name: string;
  ipAddress: string;
  apiPort?: number;
  rosVersion: 'v6' | 'v7';
  connectionMode?: 'mtls-relay' | 'gateway' | 'direct';
  status: 'online' | 'offline' | 'unreachable' | 'maintenance' | 'archived';
  zoneIds?: string[];
  model?: string;
  serialNumber?: string;
  vpnUsername?: string | null;
  vpnIp?: string | null;
  onboardingStatus?: RouterOnboardingStatus | null;
  onboardingSessionId?: string | null;
  bootstrapRotatedAt?: string | null;
  lastSeenAt?: string | null;
  uptimeSeconds?: number | null;
  onlineTicketConfig?: RouterOnlineTicketConfig | null;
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
  ruleType?: 'web' | 'ip';
  targetKey?: string;
  currentRuleId?: string | null;
  note?: string | null;
  conflictReason?: string | null;
  status: 'allowed' | 'missing' | 'conflict' | 'divergent';
  statusLabel: string;
  isTikWiFiOwned: boolean;
  description: string;
}

export interface WalledGardenWebRuleItem {
  id: string;
  action: 'allow' | 'deny';
  dstHost: string | null;
  dstAddress?: string | null;
  dstPort: string | null;
  path: string | null;
  method?: string | null;
  server?: string | null;
  comment: string | null;
  disabled: boolean;
  dynamic?: boolean;
  invalid?: boolean;
  isTikWiFiOwned: boolean;
  targetKey: string | null;
  isAmbiguous: boolean;
}

export interface WalledGardenIpRuleItem {
  id: string;
  action: 'accept' | 'drop' | 'reject';
  dstHost: string | null;
  dstAddress: string | null;
  dstPort: string | null;
  protocol: string | null;
  server: string | null;
  comment: string | null;
  disabled: boolean;
  dynamic?: boolean;
  invalid?: boolean;
  isTikWiFiOwned: boolean;
  targetKey: string | null;
  isAmbiguous: boolean;
}

export interface WalledGardenPaymentConfig {
  provider: string;
  moneyFusionEnvActive: boolean;
  activeHosts: string[];
  availableMoneyFusionHosts: string[];
}

export interface WalledGardenSyncHistoryEntry {
  id: string;
  timestamp: string;
  actorId: string;
  actorRole: string;
  outcome: 'synced' | 'already_ready' | 'blocked' | 'failed';
  rulesCreatedCount: number;
  rulesUpdatedCount: number;
  writePerformed: boolean;
  includeMoneyFusion?: boolean;
  error?: string | null;
}

export interface WalledGardenSyncOptions {
  includeFontsCdn?: boolean;
  includeMoneyFusion?: boolean;
  includeHttpsIpRules?: boolean;
}

export interface RouterWalledGardenState {
  router: RouterItem;
  readiness: RouterPurchaseJourneyReadiness;
  rules: {
    webRules: WalledGardenWebRuleItem[];
    ipRules: WalledGardenIpRuleItem[];
    staticWebCount: number;
    dynamicWebCount: number;
    ipCount: number;
  };
  paymentConfig: WalledGardenPaymentConfig;
  appliedOptions: {
    includeFontsCdn: boolean;
    includeMoneyFusion: boolean;
    includeHttpsIpRules: boolean;
  };
  syncHistory: WalledGardenSyncHistoryEntry[];
}

export interface RouterWalledGardenSyncResult {
  routerId: string;
  routerName: string;
  status: PurchaseJourneyDisplayStatus;
  synced: boolean;
  writePerformed: boolean;
  rulesCreatedCount: number;
  rulesUpdatedCount: number;
  syncedAt: string;
  readiness: RouterPurchaseJourneyReadiness;
  rules: RouterWalledGardenState['rules'];
  paymentConfig: WalledGardenPaymentConfig;
  syncHistory: WalledGardenSyncHistoryEntry[];
}

/**
 * Construit un payload strictement contrôlé pour la synchronisation Walled Garden.
 * N'autorise jamais d'hôte ou d'IP arbitraire côté client.
 */
export function buildWalledGardenSyncPayload(
  options?: WalledGardenSyncOptions
): WalledGardenSyncOptions {
  const payload: WalledGardenSyncOptions = {};
  if (typeof options?.includeFontsCdn === 'boolean') {
    payload.includeFontsCdn = options.includeFontsCdn;
  }
  if (typeof options?.includeMoneyFusion === 'boolean') {
    payload.includeMoneyFusion = options.includeMoneyFusion;
  }
  if (typeof options?.includeHttpsIpRules === 'boolean') {
    payload.includeHttpsIpRules = options.includeHttpsIpRules;
  }
  return payload;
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
  async disconnectHotspotSession(
    id: string,
    sessionId: string,
    reason?: string
  ): Promise<{
    routerId: string;
    routerName: string;
    sessionId: string;
    disconnectedAt: string;
  }> {
    return apiClient.post(
      `/routers/${id}/monitor/hotspot/sessions/${encodeURIComponent(sessionId)}/disconnect`,
      reason ? { reason } : {}
    );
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
  async getWalledGardenState(
    id: string,
    options?: WalledGardenSyncOptions
  ): Promise<RouterWalledGardenState> {
    const query = new URLSearchParams();
    if (typeof options?.includeFontsCdn === 'boolean') {
      query.set('includeFontsCdn', String(options.includeFontsCdn));
    }
    if (typeof options?.includeMoneyFusion === 'boolean') {
      query.set('includeMoneyFusion', String(options.includeMoneyFusion));
    }
    if (typeof options?.includeHttpsIpRules === 'boolean') {
      query.set('includeHttpsIpRules', String(options.includeHttpsIpRules));
    }
    const qs = query.toString();
    return apiClient.get<RouterWalledGardenState>(
      `/routers/${id}/walled-garden${qs ? `?${qs}` : ''}`
    );
  },
  async syncWalledGarden(
    id: string,
    options?: WalledGardenSyncOptions
  ): Promise<RouterWalledGardenSyncResult> {
    return apiClient.post<RouterWalledGardenSyncResult>(
      `/routers/${id}/walled-garden/sync`,
      buildWalledGardenSyncPayload(options)
    );
  },
  async analyzeMikhmonImport(id: string): Promise<MikhmonAnalysisDto> {
    return apiClient.get<MikhmonAnalysisDto>(`/routers/${id}/mikhmon-import`);
  },
  async runMikhmonImport(id: string, payload: MikhmonImportPayload): Promise<MikhmonImportResultDto> {
    return apiClient.post<MikhmonImportResultDto>(`/routers/${id}/mikhmon-import`, payload);
  },
  async getOnlineTicketConfig(id: string): Promise<RouterOnlineTicketConfigResponse> {
    return apiClient.get<RouterOnlineTicketConfigResponse>(`/routers/${id}/online-ticket-config`);
  },
  async updateOnlineTicketConfig(
    id: string,
    payload: {
      voucherMode: 'vc' | 'up';
      codeLength?: number;
      codeCharset?: TicketCodeCharset;
      ticketPrefix?: string;
      hotspotLoginUrl?: string | null;
    }
  ): Promise<RouterOnlineTicketConfigResponse> {
    return apiClient.put<RouterOnlineTicketConfigResponse>(
      `/routers/${id}/online-ticket-config`,
      payload
    );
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


// ---------------------------------------------------------------------------
// Import Mikhmon
// ---------------------------------------------------------------------------
export type MikhmonTicketState = 'unused' | 'active' | 'finished' | 'disabled';

export interface MikhmonProfileAnalysisDto {
  name: string;
  mikhmon: {
    expirationMode: string;
    priceXOF: number | null;
    sellingPriceXOF: number | null;
    validityMinutes: number | null;
    lockToMac: boolean;
  } | null;
  rateLimit: string | null;
  sharedUsers: number;
  usedByPlan: { id: string; name: string; imported: boolean } | null;
  counts: Record<MikhmonTicketState, number> & { total: number; alreadyTracked: number };
  suggested: { planName: string; priceXOF: number; validityMinutes: number | null; durationMinutes: number | null };
}

export interface MikhmonAnalysisDto {
  routerId: string;
  routerName: string;
  routerOffsetMinutes: number;
  profiles: MikhmonProfileAnalysisDto[];
  totalUsers: number;
}

export interface MikhmonImportPayload {
  profiles: Array<{ profileName: string; planName?: string; priceXOF?: number }>;
  include: { unused: boolean; active: boolean; finished: boolean };
}

export interface MikhmonImportResultDto {
  plansCreated: number;
  plansReused: number;
  ticketsImported: Record<MikhmonTicketState, number>;
  skippedAlreadyTracked: number;
  skippedByChoice: number;
  errors: string[];
}
