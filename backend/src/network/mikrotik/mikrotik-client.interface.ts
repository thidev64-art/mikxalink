import { RouterOSVersion } from '../../domain/types';

export interface MikrotikClientConnectionConfig {
  routerId: string;
  host: string;
  port: number;
  username: string;
  password: string;
  expectedRosVersion: RouterOSVersion;
  useTls?: boolean;
  timeoutMs?: number;
}

export interface MikrotikSystemIdentity {
  name: string;
}

export interface MikrotikVersionInfo {
  rawVersion: string;
  majorVersion: RouterOSVersion;
  boardName: string | null;
  architectureName: string | null;
  uptimeSeconds: number | null;
}

export interface MikrotikConnectionTestResult {
  connected: boolean;
  identity: string;
  rawVersion: string;
  rosMajorVersion: RouterOSVersion;
  model: string | null;
  uptimeSeconds: number | null;
  latencyMs: number;
  testedAt: Date;
}

export interface MikrotikHotspotProfile {
  id: string;
  name: string;
  sharedUsers: number;
  rateLimit: string | null;
  sessionTimeout: string | null;
  keepaliveTimeout: string | null;
  statusAutorefresh: string | null;
  onLoginScript: string | null;
  onLogoutScript: string | null;
}

export interface CreateMikrotikHotspotProfileInput {
  name: string;
  sharedUsers?: number;
  rateLimit?: string | null;
  sessionTimeout?: string | null;
  keepaliveTimeout?: string | null;
  statusAutorefresh?: string | null;
  onLoginScript?: string | null;
  onLogoutScript?: string | null;
}

export interface UpdateMikrotikHotspotProfileInput {
  sharedUsers?: number;
  rateLimit?: string | null;
  sessionTimeout?: string | null;
  keepaliveTimeout?: string | null;
  statusAutorefresh?: string | null;
  onLoginScript?: string | null;
  onLogoutScript?: string | null;
}

export interface MikrotikHotspotUser {
  id: string;
  name: string;
  profile: string;
  limitUptime: string | null;
  limitBytesTotal: number | null;
  macAddress: string | null;
  comment: string | null;
  disabled: boolean;
  uptimeSeconds: number;
  bytesIn: number;
  bytesOut: number;
}

export interface CreateMikrotikHotspotUserInput {
  name: string;
  password: string;
  profile: string;
  limitUptime?: string | null;
  limitBytesTotal?: number | null;
  macAddress?: string | null;
  comment?: string | null;
  disabled?: boolean;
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

/**
 * Abstraction unifiée et indépendante du protocole binaire RouterOS (v6 et v7).
 * Aucun service métier ne manipule de trames ou commandes bas niveau MikroTik.
 */
export interface IMikrotikClient {
  testConnection(): Promise<MikrotikConnectionTestResult>;
  getSystemIdentity(): Promise<MikrotikSystemIdentity>;
  getRouterOSVersion(): Promise<MikrotikVersionInfo>;
  listHotspotProfiles(): Promise<MikrotikHotspotProfile[]>;
  createHotspotProfile(profile: CreateMikrotikHotspotProfileInput): Promise<MikrotikHotspotProfile>;
  updateHotspotProfile(
    name: string,
    update: UpdateMikrotikHotspotProfileInput
  ): Promise<MikrotikHotspotProfile>;
  listHotspotUsers(): Promise<MikrotikHotspotUser[]>;
  createHotspotUser(user: CreateMikrotikHotspotUserInput): Promise<MikrotikHotspotUser>;
  disableHotspotUser(username: string): Promise<void>;
  removeHotspotUser(username: string): Promise<void>;
  listActiveHotspotSessions(): Promise<MikrotikActiveSession[]>;
}

export interface IMikrotikClientFactory {
  createClient(config: MikrotikClientConnectionConfig): IMikrotikClient;
}

