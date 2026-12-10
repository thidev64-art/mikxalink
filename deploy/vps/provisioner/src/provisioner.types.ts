/**
 * Protocole strict JSON-ligne sur socket Unix locale entre le relais mTLS (User=tikwifi, lecture seule)
 * et le micro-service local de provisionnement VPS (miksalink-vps-provisioner).
 *
 * Aucune commande shell arbitraire n'est acceptée : seules ces 5 opérations typées sont autorisées.
 */

export type ProvisionerAction =
  | 'health'
  | 'provision_router'
  | 'rotate_ppp_secret'
  | 'revoke_router'
  | 'session_status';

export interface ProvisionRouterRequest {
  action: 'provision_router';
  routerId: string;
  vpnUsername: string;
  pppSecret: string;
  vpnIp: string;
  apiPort?: number;
  authorizedCertCNs: string[];
  authorizedCertFingerprints?: string[];
}

export interface RotatePppSecretRequest {
  action: 'rotate_ppp_secret';
  routerId: string;
  vpnUsername: string;
  newPppSecret: string;
  vpnIp: string;
  terminateExistingSession?: boolean;
}

export interface RevokeRouterRequest {
  action: 'revoke_router';
  routerId: string;
  vpnUsername: string;
  removeFromRegistry?: boolean;
}

export interface SessionStatusRequest {
  action: 'session_status';
  routerId: string;
  vpnUsername: string;
}

export interface ProvisionerHealthRequest {
  action: 'health';
}

export type ProvisionerRequest =
  | ProvisionRouterRequest
  | RotatePppSecretRequest
  | RevokeRouterRequest
  | SessionStatusRequest
  | ProvisionerHealthRequest;

export interface SstpSessionInfo {
  connected: boolean;
  routerId: string;
  vpnUsername: string;
  interfaceName: string | null;
  vpnIp: string | null;
  callingStationId: string | null;
  state: string | null;
  uptime: string | null;
  checkedAt: string;
}

export interface ProvisionRouterResult {
  routerId: string;
  vpnUsername: string;
  vpnIp: string;
  apiPort: number;
  chapSecretsVerified: boolean;
  registryVerified: boolean;
  relayReloaded: boolean;
  provisionedAt: string;
}

export interface RotatePppSecretResult {
  routerId: string;
  vpnUsername: string;
  vpnIp: string;
  chapSecretsVerified: boolean;
  sessionTerminated: boolean;
  rotatedAt: string;
}

export interface RevokeRouterResult {
  routerId: string;
  vpnUsername: string;
  sessionTerminated: boolean;
  chapSecretRemoved: boolean;
  registryUpdated: boolean;
  relayReloaded: boolean;
  revokedAt: string;
}

export interface ProvisionerHealthResult {
  status: 'ok' | 'degraded';
  chapSecretsPath: string;
  routersRegistryPath: string;
  chapSecretsWritable: boolean;
  routersRegistryWritable: boolean;
  accelCmdReachable: boolean;
  registeredRoutersCount: number;
  checkedAt: string;
}

export interface ProvisionerResponse<T = unknown> {
  status: 'ok' | 'error';
  code?:
    | 'INVALID_REQUEST'
    | 'VALIDATION_ERROR'
    | 'VPN_IP_CONFLICT'
    | 'PROVISIONING_FAILED'
    | 'VERIFICATION_FAILED'
    | 'RELOAD_FAILED'
    | 'INTERNAL_ERROR';
  message?: string;
  data?: T;
}
