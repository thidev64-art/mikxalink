import { apiClient } from './apiClient';
import type { RouterItem, RouterOnboardingStatus } from './routerService';

export type OnboardingStepKey =
  | 'router_created'
  | 'vpn_allocated'
  | 'vps_provisioned'
  | 'script_generated'
  | 'script_executed'
  | 'vpn_tunnel_detected'
  | 'router_identified'
  | 'certificate_validated'
  | 'mtls_relay_ready'
  | 'routeros_api_reachable'
  | 'credentials_rotated'
  | 'ros_version_detected'
  | 'hotspot_checked'
  | 'profiles_synced'
  | 'walled_garden_synced'
  | 'verification_completed';

export type OnboardingStepStatus = 'pending' | 'running' | 'completed' | 'warning' | 'failed';

export interface OnboardingStepRecord {
  key: OnboardingStepKey;
  label: string;
  phase: 'preparation' | 'installation' | 'connection' | 'configuration';
  status: OnboardingStepStatus;
  detail: string | null;
  error: string | null;
  manualActionRequired: string | null;
  updatedAt: string | null;
}

export interface OnboardingManualNotice {
  code: string;
  title: string;
  description: string;
  severity: 'info' | 'warning';
}

export interface OnboardingDetectedRouterInfo {
  identity: string | null;
  rawVersion: string | null;
  rosMajorVersion: 'v6' | 'v7' | null;
  model: string | null;
  architecture: string | null;
  latencyMs: number | null;
  hotspotActive: boolean;
  hotspotServerName: string | null;
  hotspotDirectory: string | null;
  hotspotLoginUrl: string | null;
  walledGardenStatus: 'ready' | 'incomplete' | 'blocked' | null;
  walledGardenRulesCount: number;
  profilesSyncedCount: number;
}

export interface RouterOnboardingSession {
  sessionId: string;
  routerId: string;
  routerName: string;
  zoneIds: string[];
  declaredRosVersion: 'auto' | 'v6' | 'v7';
  status: RouterOnboardingStatus;
  vpnIp: string;
  vpnUsername: string;
  apiPort: number;
  enrollmentExpiresAt: string | null;
  enrollmentFetchCount: number;
  enrollmentMaxFetches: number;
  scriptFetchedAt: string | null;
  credentialsRotatedAt: string | null;
  vpsProvisionedAt: string | null;
  lastError: string | null;
  failedStepKey: OnboardingStepKey | null;
  steps: OnboardingStepRecord[];
  manualNotices: OnboardingManualNotice[];
  detectedInfo: OnboardingDetectedRouterInfo;
  createdAt: string;
  updatedAt: string;
}

export interface RouterOnboardingScriptsBundle {
  targetRosVersion: 'auto' | 'v6' | 'v7';
  expiresAt: string;
  maxFetches: number;
  quickFetchCommand: string;
  fullScript: string;
  rollbackScript: string;
  precautions: string[];
}

export interface StartRouterOnboardingPayload {
  name: string;
  zoneIds: string[];
  rosVersion?: 'auto' | 'v6' | 'v7';
  model?: string | null;
  notes?: string | null;
}

export interface StartRouterOnboardingResponse {
  router: RouterItem;
  session: RouterOnboardingSession;
  scripts: RouterOnboardingScriptsBundle | null;
}

export interface CheckRouterOnboardingResponse {
  router: RouterItem;
  session: RouterOnboardingSession;
}

export interface RollbackScriptResponse {
  routerId: string;
  rollbackScript: string;
}

export const routerOnboardingService = {
  async startOnboarding(
    payload: StartRouterOnboardingPayload
  ): Promise<StartRouterOnboardingResponse> {
    return apiClient.post<StartRouterOnboardingResponse>('/routers/onboarding', payload);
  },

  async getOnboardingStatus(routerId: string): Promise<CheckRouterOnboardingResponse> {
    return apiClient.get<CheckRouterOnboardingResponse>(
      `/routers/${encodeURIComponent(routerId)}/onboarding`
    );
  },

  async checkOnboarding(routerId: string): Promise<CheckRouterOnboardingResponse> {
    return apiClient.post<CheckRouterOnboardingResponse>(
      `/routers/${encodeURIComponent(routerId)}/onboarding/check`,
      {}
    );
  },

  async retryOnboarding(
    routerId: string,
    options?: { rosVersion?: 'auto' | 'v6' | 'v7' }
  ): Promise<StartRouterOnboardingResponse> {
    return apiClient.post<StartRouterOnboardingResponse>(
      `/routers/${encodeURIComponent(routerId)}/onboarding/retry`,
      options?.rosVersion ? { rosVersion: options.rosVersion } : {}
    );
  },

  async getRollbackScript(routerId: string): Promise<RollbackScriptResponse> {
    return apiClient.get<RollbackScriptResponse>(
      `/routers/${encodeURIComponent(routerId)}/onboarding/rollback-script`
    );
  },
};
