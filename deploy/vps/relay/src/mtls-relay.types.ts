/**
 * Types et interfaces pour le Relais TCP mTLS TikWiFi
 */

export interface AuthorizedRouterConfig {
  routerId: string;
  vpnIp: string;
  port: number;
  authorizedCertCNs: string[];
  authorizedCertFingerprints?: string[];
  isRevoked: boolean;
}

export interface RelayRegistryStructuredFile {
  routers: AuthorizedRouterConfig[];
  revokedCertificates?: string[];
}

export type RelayRegistryFilePayload = AuthorizedRouterConfig[] | RelayRegistryStructuredFile;

export interface RelayRegistryReloadReport {
  totalRouters: number;
  added: string[];
  updated: string[];
  removed: string[];
  revoked: string[];
  terminatedSessions: number;
  abortedPendingConnections: number;
}

export interface RelayHandshakeRequest {
  action: 'connect';
  routerId: string;
  protocolVersion?: string;
  // Les champs suivants sont STRICTEMENT INTERDITS (fail-closed)
  host?: never;
  ip?: never;
  port?: never;
}

/**
 * Transfert de fichier routeur réalisé par le relais via FTP à l'intérieur du tunnel SSTP
 * (contourne la limite de 4095 octets de l'API RouterOS v6). Jamais d'hôte ni de port fournis par le client.
 */
export interface RelayFileRequest {
  action: 'file.read' | 'file.write' | 'file.read_batch' | 'file.write_batch';
  routerId: string;
  path: string;
  username: string;
  password: string;
  /** file.write : taille exacte des octets qui suivent la trame JSON. */
  size?: number;
  /** file.read : taille maximale acceptée. */
  maxSizeBytes?: number;
}

export type RelayControlAction =
  | 'admin.health'
  | 'admin.provision_router'
  | 'admin.rotate_ppp_secret'
  | 'admin.revoke_router'
  | 'admin.session_status';

export interface RelayControlResponse<T = unknown> {
  status: 'ok' | 'error';
  code?:
    | 'CONTROL_PLANE_DISABLED'
    | 'CERTIFICATE_UNAUTHORIZED_FOR_CONTROL'
    | 'INVALID_HANDSHAKE'
    | 'VALIDATION_ERROR'
    | 'VPN_IP_CONFLICT'
    | 'PROVISIONING_FAILED'
    | 'VERIFICATION_FAILED'
    | 'RELOAD_FAILED'
    | 'INTERNAL_ERROR';
  message?: string;
  data?: T;
}

export type RelayControlHandler = (
  action: RelayControlAction,
  payload: Record<string, unknown>,
  certInfo: { clientCN: string; clientFingerprint: string }
) => Promise<RelayControlResponse>;

export interface RelayHandshakeResponse {
  status: 'connected' | 'error';
  routerId?: string;
  code?:
    | 'ROUTER_NOT_FOUND'
    | 'ROUTER_REVOKED'
    | 'ROUTER_UNREACHABLE'
    | 'CERTIFICATE_UNAUTHORIZED_FOR_ROUTER'
    | 'CERTIFICATE_UNAUTHORIZED_FOR_CONTROL'
    | 'CONTROL_PLANE_DISABLED'
    | 'INVALID_HANDSHAKE'
    | 'FORBIDDEN_ARBITRARY_TARGET'
    | 'CONCURRENCY_LIMIT_EXCEEDED'
    | 'FILE_TRANSFER_FAILED'
    | 'FILE_NOT_FOUND'
    | 'FILE_AUTH_FAILED'
    | 'FILE_TOO_LARGE'
    | 'INTERNAL_ERROR';
  message?: string;
  /** Réponse à file.read / file.write : nombre d'octets transférés. */
  size?: number;
}

export interface MtlsRelayServerOptions {
  host?: string;
  port: number;
  ca: Buffer | string;
  cert: Buffer | string;
  key: Buffer | string;
  authorizedRouters?: AuthorizedRouterConfig[];
  revokedCertificates?: string[];
  authorizedControlCertCNs?: string[];
  authorizedControlCertFingerprints?: string[];
  controlHandler?: RelayControlHandler;
  maxConcurrentConnections?: number;
  maxConnectionsPerRouter?: number;
  handshakeTimeoutMs?: number;
  connectTimeoutMs?: number;
  idleTimeoutMs?: number;
  /** Port FTP des routeurs dans le tunnel (défaut 21). Fixé côté serveur, jamais par le client. */
  routerFtpPort?: number;
  /** Délai maximal d'un transfert de fichier (défaut 60 s). */
  fileTransferTimeoutMs?: number;
  /** Taille maximale d'un fichier transféré (défaut 20 Mo). */
  maxFileSizeBytes?: number;
}
