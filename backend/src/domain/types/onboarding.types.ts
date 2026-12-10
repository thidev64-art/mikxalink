import { BaseDomainEntity } from './common';
import { RouterOSVersion } from './entities';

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

export type OnboardingStepStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'warning'
  | 'failed';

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
  rosMajorVersion: RouterOSVersion | null;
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

export interface RouterOnboardingSessionEntity extends BaseDomainEntity {
  routerId: string;
  routerName: string;
  zoneIds: string[];
  declaredRosVersion: RouterOSVersion | 'auto';
  vpnIp: string;
  vpnUsername: string;
  apiUsername: string;
  apiPort: number;
  /** Secrets provisoires chiffrés AES-256-GCM (purgés à null immédiatement après rotation réussie) */
  provisionalPppSecretEncrypted: string | null;
  provisionalApiPasswordEncrypted: string | null;
  /** Empreinte SHA-256 du jeton temporaire d'enrôlement (jamais stocké en clair) */
  enrollmentTokenHash: string | null;
  enrollmentTokenExpiresAt: Date | null;
  enrollmentFetchCount: number;
  enrollmentMaxFetches: number;
  scriptFetchedAt: Date | null;
  credentialsRotatedAt: Date | null;
  vpsProvisionedAt: Date | null;
  status: RouterOnboardingStatus;
  lastError: string | null;
  failedStepKey: OnboardingStepKey | null;
  steps: OnboardingStepRecord[];
  manualNotices: OnboardingManualNotice[];
  detectedInfo: OnboardingDetectedRouterInfo;
  createdBy: string;
}

export interface RouterOnboardingPublicDto {
  sessionId: string;
  routerId: string;
  routerName: string;
  zoneIds: string[];
  declaredRosVersion: RouterOSVersion | 'auto';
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

export interface RouterOnboardingScriptsBundleDto {
  targetRosVersion: RouterOSVersion | 'auto';
  expiresAt: string;
  maxFetches: number;
  /** Commande courte /tool fetch avec jeton temporaire (0 mot de passe visible) */
  quickFetchCommand: string;
  /** Script complet autonome (recommandé pour ROS 6.49 sans CA HTTPS préinstallée) — identifiants provisoires uniquement */
  fullScript: string;
  /** Script chirurgical de désinstallation / retour arrière */
  rollbackScript: string;
  /** Rappel des précautions à afficher avant exécution dans Winbox */
  precautions: string[];
}
