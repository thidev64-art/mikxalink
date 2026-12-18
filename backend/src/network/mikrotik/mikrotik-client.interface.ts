import { RouterConnectionMode, RouterEntity, RouterOSVersion } from '../../domain/types';

export interface MikrotikClientConnectionConfig {
  routerId: string;
  host: string;
  port: number;
  username: string;
  password: string;
  expectedRosVersion: RouterOSVersion;
  ftpPort?: number;
  useTls?: boolean;
  timeoutMs?: number;
  connectionMode?: RouterConnectionMode;
  agentId?: string | null;
  allowDirectTcp?: boolean;
}

/**
 * Construit de manière uniforme la configuration de connexion MikroTik à partir
 * d'une entité routeur et de ses identifiants déchiffrés en mémoire volatile.
 * Garantit que tous les paramètres de routage (`connectionMode`, `agentId`, `allowDirectTcp`)
 * et la casse exacte du `routerId` sont systématiquement transmis à la fabrique déléguée.
 */
export function buildMikrotikConnectionConfig(
  router: Pick<
    RouterEntity,
    'id' | 'ipAddress' | 'apiPort' | 'rosVersion' | 'connectionMode' | 'agentId' | 'allowDirectTcp'
  >,
  credentials: { username: string; password: string },
  overrides?: Partial<Pick<MikrotikClientConnectionConfig, 'timeoutMs' | 'ftpPort' | 'useTls'>>
): MikrotikClientConnectionConfig {
  return {
    routerId: router.id,
    host: router.ipAddress,
    port: router.apiPort,
    username: credentials.username,
    password: credentials.password,
    expectedRosVersion: router.rosVersion,
    ...(router.connectionMode !== undefined ? { connectionMode: router.connectionMode } : {}),
    ...(router.agentId !== undefined ? { agentId: router.agentId } : {}),
    ...(router.allowDirectTcp !== undefined ? { allowDirectTcp: router.allowDirectTcp } : {}),
    ...(overrides || {}),
  };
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
  cpuLoad?: number | null;
  freeMemoryBytes?: number | null;
  totalMemoryBytes?: number | null;
  freeHddSpaceBytes?: number | null;
  architecture?: string | null;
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
  /** Reconnexion automatique de l'appareil (MAC cookie). */
  addMacCookie?: boolean;
  macCookieTimeout?: string | null;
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
  addMacCookie?: boolean;
  macCookieTimeout?: string | null;
}

export interface UpdateMikrotikHotspotProfileInput {
  sharedUsers?: number;
  rateLimit?: string | null;
  sessionTimeout?: string | null;
  keepaliveTimeout?: string | null;
  statusAutorefresh?: string | null;
  onLoginScript?: string | null;
  onLogoutScript?: string | null;
  addMacCookie?: boolean;
  macCookieTimeout?: string | null;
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
  measuredAt: Date;
}

export interface MikrotikSystemResources {
  identity: string;
  boardName: string;
  model: string | null;
  version: string;
  rosMajorVersion: RouterOSVersion;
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
  lastSeenAt: Date;
}

export interface MikrotikLiveMonitoringOverview {
  resources: MikrotikSystemResources;
  interfaces: MikrotikNetworkInterface[];
  hotspot: {
    profilesCount: number;
    configuredUsersCount: number;
    activeSessionsCount: number;
    activeSessions: MikrotikActiveSession[];
  };
  testedAt: Date;
}

export type HotspotFileCategory =
  | 'directory'
  | 'html'
  | 'css'
  | 'javascript'
  | 'image'
  | 'json'
  | 'xml'
  | 'text'
  | 'font'
  | 'other';

export interface MikrotikHotspotDirectoryInfo {
  hotspotDirectory: string;
  serverProfileName: string;
  hotspotServerName: string | null;
  exists: boolean;
}

export interface MikrotikHotspotInspection {
  hasActiveHotspot: boolean;
  serversCount: number;
  serverName: string | null;
  interfaceName: string | null;
  serverProfileName: string | null;
  htmlDirectory: string | null;
  hotspotAddress: string | null;
  dnsName: string | null;
  loginBy: string | null;
  recommendedLoginUrl: string | null;
}

export interface MikrotikHotspotFileEntry {
  id: string;
  name: string;
  relativePath: string;
  parentPath: string;
  baseName: string;
  type: 'directory' | 'file';
  rawRouterOsType: string;
  category: HotspotFileCategory;
  extension: string | null;
  mimeType: string;
  sizeBytes: number;
  creationTime: string | null;
  isMainLoginFile: boolean;
  isTextPreviewable: boolean;
  isAllowedResource: boolean;
  apiRetrievable: boolean;
  apiLimitationReason: string | null;
}

export interface MikrotikHotspotFileContent {
  name: string;
  relativePath: string;
  sizeBytes: number;
  contentBuffer: Buffer;
  sha256: string;
  mimeType: string;
  category: HotspotFileCategory;
  isBinary: boolean;
  creationTime: string | null;
}

export interface MikrotikHotspotWriteResult {
  name: string;
  relativePath: string;
  sizeBytes: number;
  sha256: string;
  transportUsed: 'ftp' | 'routeros_api_v7' | 'routeros_api_v6' | 'simulator';
}

export type MikrotikWalledGardenWebAction = 'allow' | 'deny';
export type MikrotikWalledGardenIpAction = 'accept' | 'drop' | 'reject';

export interface MikrotikWalledGardenWebRule {
  id: string;
  action: MikrotikWalledGardenWebAction;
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
}

export interface CreateMikrotikWalledGardenWebRuleInput {
  action?: MikrotikWalledGardenWebAction;
  dstHost?: string | null;
  dstPort?: string | number | null;
  path?: string | null;
  method?: string | null;
  server?: string | null;
  comment?: string | null;
  disabled?: boolean;
}

export interface UpdateMikrotikWalledGardenWebRuleInput {
  action?: MikrotikWalledGardenWebAction;
  dstHost?: string | null;
  dstPort?: string | number | null;
  path?: string | null;
  method?: string | null;
  server?: string | null;
  comment?: string | null;
  disabled?: boolean;
}

export interface MikrotikWalledGardenIpRule {
  id: string;
  action: MikrotikWalledGardenIpAction;
  dstHost: string | null;
  dstAddress: string | null;
  dstPort: string | null;
  protocol: string | null;
  server: string | null;
  comment: string | null;
  disabled: boolean;
  dynamic?: boolean;
  invalid?: boolean;
}

export interface CreateMikrotikWalledGardenIpRuleInput {
  action?: MikrotikWalledGardenIpAction;
  dstHost?: string | null;
  dstAddress?: string | null;
  dstPort?: string | number | null;
  protocol?: string | null;
  server?: string | null;
  comment?: string | null;
  disabled?: boolean;
}

export interface UpdateMikrotikWalledGardenIpRuleInput {
  action?: MikrotikWalledGardenIpAction;
  dstHost?: string | null;
  dstAddress?: string | null;
  dstPort?: string | number | null;
  protocol?: string | null;
  server?: string | null;
  comment?: string | null;
  disabled?: boolean;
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
  /**
   * Ajoute une méthode de connexion (ex. mac-cookie) aux profils des serveurs Hotspot actifs,
   * sans retirer celles déjà configurées. Optionnel.
   */
  ensureHotspotLoginByIncludes?(method: 'mac-cookie'): Promise<{ changed: boolean; profiles: string[] }>;
  /** Utilisateurs Hotspot AVEC mot de passe : réservé à l'import de tickets existants. Optionnel. */
  listHotspotUsersWithPasswords?(): Promise<Array<MikrotikHotspotUser & { password: string }>>;
  /** Horloge du routeur (date et heure locales telles qu'affichées par RouterOS). Optionnel. */
  getRouterClock?(): Promise<{ date: string; time: string }>;
  /** Appareil vu par le Hotspot (table /ip hotspot host), recherché par son adresse MAC. Optionnel. */
  findHotspotHostByMac?(macAddress: string): Promise<{ macAddress: string; address: string; authorized: boolean } | null>;
  /** Connecte un appareil au Hotspot avec un ticket existant (/ip hotspot active login). Optionnel. */
  loginHotspotDevice?(input: { username: string; password: string; macAddress: string; ipAddress: string }): Promise<void>;
  listHotspotUsers(): Promise<MikrotikHotspotUser[]>;
  /**
   * Un seul compte Hotspot, recherché par son nom côté routeur (sans relire toute la liste). Optionnel.
   * Retourne null s'il n'existe pas.
   */
  findHotspotUserByName?(name: string): Promise<MikrotikHotspotUser | null>;
  createHotspotUser(user: CreateMikrotikHotspotUserInput): Promise<MikrotikHotspotUser>;
  disableHotspotUser(username: string): Promise<void>;
  enableHotspotUser?(username: string): Promise<void>;
  removeHotspotUser(username: string): Promise<void>;
  listActiveHotspotSessions(): Promise<MikrotikActiveSession[]>;
  disconnectHotspotSession?(sessionId: string): Promise<void>;
  listNetworkInterfaces(): Promise<MikrotikNetworkInterface[]>;
  getInterfaceTraffic(interfaceName: string): Promise<MikrotikInterfaceTraffic>;
  getSystemResources(): Promise<MikrotikSystemResources>;
  getLiveMonitoringOverview(): Promise<MikrotikLiveMonitoringOverview>;
  getHotspotDirectoryInfo(): Promise<MikrotikHotspotDirectoryInfo>;
  listHotspotFiles(hotspotDirectory?: string): Promise<MikrotikHotspotFileEntry[]>;
  /** Exécute plusieurs opérations dans une seule session routeur (optionnel). */
  withSharedSession?<T>(fn: () => Promise<T>): Promise<T>;
  readHotspotFile(
    filePath: string,
    options?: { hotspotDirectory?: string; maxSizeBytes?: number }
  ): Promise<MikrotikHotspotFileContent>;
  /** Lecture anticipée groupée (une session FTP) des fichiers que readHotspotFile lira ensuite (optionnel). */
  prefetchHotspotFiles?(
    entries: Array<{ relativePath: string; sizeBytes: number }>,
    options: { hotspotDirectory: string; maxSizeBytes?: number; onFile?: (relativePath: string) => void }
  ): Promise<number>;
  /** Écriture groupée (une session FTP) ; onFile après chaque fichier confirmé (optionnel). */
  writeHotspotFiles?(
    files: Array<{ relativePath: string; contentBuffer: Buffer; maxSizeBytes?: number }>,
    options: { hotspotDirectory: string; onFile?: (result: MikrotikHotspotWriteResult) => void }
  ): Promise<MikrotikHotspotWriteResult[]>;
  writeHotspotFile(
    filePath: string,
    contentBuffer: Buffer,
    options?: { hotspotDirectory?: string; maxSizeBytes?: number }
  ): Promise<MikrotikHotspotWriteResult>;
  removeHotspotFile(
    filePath: string,
    options?: { hotspotDirectory?: string }
  ): Promise<void>;
  listWalledGardenWebRules(): Promise<MikrotikWalledGardenWebRule[]>;
  createWalledGardenWebRule(input: CreateMikrotikWalledGardenWebRuleInput): Promise<MikrotikWalledGardenWebRule>;
  updateWalledGardenWebRule(id: string, update: UpdateMikrotikWalledGardenWebRuleInput): Promise<MikrotikWalledGardenWebRule>;
  removeWalledGardenWebRule(id: string): Promise<void>;
  listWalledGardenIpRules(): Promise<MikrotikWalledGardenIpRule[]>;
  createWalledGardenIpRule(input: CreateMikrotikWalledGardenIpRuleInput): Promise<MikrotikWalledGardenIpRule>;
  updateWalledGardenIpRule(id: string, update: UpdateMikrotikWalledGardenIpRuleInput): Promise<MikrotikWalledGardenIpRule>;
  removeWalledGardenIpRule(id: string): Promise<void>;
  updateApiUserPassword?(username: string, newPassword: string): Promise<void>;
  updateSstpClientPassword?(interfaceName: string, newPassword: string): Promise<void>;
  inspectHotspotConfig?(): Promise<MikrotikHotspotInspection>;
}

export interface IMikrotikClientFactory {
  createClient(config: MikrotikClientConnectionConfig): IMikrotikClient;
}

