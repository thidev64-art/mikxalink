import crypto from 'node:crypto';
import {
  IMikrotikClient,
  IMikrotikClientFactory,
  MikrotikClientConnectionConfig,
  MikrotikConnectionTestResult,
  MikrotikSystemIdentity,
  MikrotikVersionInfo,
  MikrotikHotspotProfile,
  CreateMikrotikHotspotProfileInput,
  UpdateMikrotikHotspotProfileInput,
  MikrotikHotspotUser,
  CreateMikrotikHotspotUserInput,
  MikrotikActiveSession,
  MikrotikNetworkInterface,
  MikrotikInterfaceTraffic,
  MikrotikSystemResources,
  MikrotikLiveMonitoringOverview,
  MikrotikHotspotDirectoryInfo,
  MikrotikHotspotInspection,
  MikrotikHotspotFileEntry,
  MikrotikHotspotFileContent,
  MikrotikHotspotWriteResult,
  MikrotikWalledGardenWebRule,
  CreateMikrotikWalledGardenWebRuleInput,
  UpdateMikrotikWalledGardenWebRuleInput,
  MikrotikWalledGardenIpRule,
  CreateMikrotikWalledGardenIpRuleInput,
  UpdateMikrotikWalledGardenIpRuleInput,
} from './mikrotik-client.interface';
import {
  MikrotikAuthenticationError,
  MikrotikUnreachableError,
  MikrotikTimeoutError,
  MikrotikCommandRejectedError,
  MikrotikInvalidResponseError,
  MikrotikUnsupportedVersionError,
} from './mikrotik.errors';
import { RouterOSVersion } from '../../domain/types';
import {
  ROUTEROS_V6_API_CONTENT_LIMIT_BYTES,
  DEFAULT_MAX_HOTSPOT_FILE_SIZE_BYTES,
  normalizeHotspotDirectoryName,
  validateAndResolveHotspotPath,
  isEntryInsideHotspotDirectory,
  classifyHotspotFile,
  getMaxAllowedSizeForHotspotFile,
} from './hotspot-file.utils';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../errors/AppError';

export type SimulatedMikrotikFailureMode =
  | 'none'
  | 'unreachable'
  | 'timeout'
  | 'auth_error'
  | 'command_rejected'
  | 'invalid_response'
  | 'unsupported_version';

export interface InMemoryMikrotikRouterState {
  routerId: string;
  identity: string;
  rawVersion: string;
  rosVersion: RouterOSVersion;
  boardName: string;
  architectureName: string;
  uptimeSeconds: number;
  expectedUsername?: string;
  expectedPassword?: string;
  failureMode: SimulatedMikrotikFailureMode;
  simulatedLatencyMs: number;
  profiles: Map<string, MikrotikHotspotProfile>;
  users: Map<string, MikrotikHotspotUser & { password: string }>;
  activeSessions: Map<string, MikrotikActiveSession>;
  walledGardenWebRules: Map<string, MikrotikWalledGardenWebRule>;
  walledGardenIpRules: Map<string, MikrotikWalledGardenIpRule>;
}

/**
 * Simulateur MikroTik strictement en mémoire implémentant IMikrotikClient.
 * Permet de tester exhaustivement la couche domaine et les contrôleurs (RouterOS v6 et v7,
 * profils Hotspot, utilisateurs, sessions actives et pannes réseau/authentification)
 * sans JAMAIS ouvrir de socket réseau ni contacter d'équipement physique.
 *
 * AVERTISSEMENT : Ce simulateur est un outil de test unitaire et d'intégration en mémoire.
 * Il ne remplace en aucun cas la validation sur un équipement MikroTik réel.
 */
export class InMemoryMikrotikSimulator implements IMikrotikClient {
  private state: InMemoryMikrotikRouterState;
  private connectionConfig?: MikrotikClientConnectionConfig;
  private nextIdCounter = 1;
  private failAfterUserCreations: number | null = null;
  private failAfterUserCreationsMode: SimulatedMikrotikFailureMode = 'unreachable';
  private userCreationsCountSinceThresholdSet = 0;
  private onBeforeCreateUserHook?: (input: CreateMikrotikHotspotUserInput) => Promise<void> | void;
  private onAfterCreateUserHook?: (user: MikrotikHotspotUser) => Promise<void> | void;
  private onBeforeDisableUserHook?: (username: string) => Promise<void> | void;
  private onAfterDisableUserHook?: (username: string) => Promise<void> | void;
  private hotspotDirectory = 'hotspot';
  private hotspotServerProfileName = 'hsprof1';
  private hotspotServerName: string | null = 'hotspot1';
  private hotspotDirectoryExists = true;
  private files = new Map<
    string,
    {
      name: string;
      type: 'directory' | 'file';
      content: Buffer;
      declaredSizeBytes?: number;
      creationTime: string;
    }
  >();
  private failAfterFileReads: number | null = null;
  private failAfterFileReadsMode: SimulatedMikrotikFailureMode = 'unreachable';
  private fileReadsCountSinceThresholdSet = 0;
  private failAfterFileWrites: number | null = null;
  private failAfterFileWritesMode: SimulatedMikrotikFailureMode = 'unreachable';
  private fileWritesCountSinceThresholdSet = 0;
  private corruptFileTransferPaths = new Set<string>();
  private corruptWriteFilePaths = new Map<string, { oneShot: boolean }>();
  private onBeforeWriteHotspotFileHook?: (fullRouterPath: string) => Promise<void> | void;
  public ftpEnabled = false;
  private operationHistory: Array<{
    operation: string;
    target?: string;
    timestamp: Date;
  }> = [];

  constructor(
    initial?: Partial<Omit<InMemoryMikrotikRouterState, 'profiles' | 'users' | 'activeSessions'>>,
    connectionConfig?: MikrotikClientConnectionConfig
  ) {
    const rosVersion: RouterOSVersion = initial?.rosVersion || connectionConfig?.expectedRosVersion || 'v7';
    const defaultRawVersion =
      rosVersion === 'v6' ? '6.49.13 (long-term)' : '7.14.2 (stable)';

    this.state = {
      routerId: initial?.routerId || connectionConfig?.routerId || 'SIM-RTR-01',
      identity: initial?.identity || 'TikWiFi-Sim-Router',
      rawVersion: initial?.rawVersion || defaultRawVersion,
      rosVersion,
      boardName: initial?.boardName || 'RB750Gr3',
      architectureName: initial?.architectureName || 'mmips',
      uptimeSeconds: initial?.uptimeSeconds ?? 86400,
      expectedUsername: initial?.expectedUsername,
      expectedPassword: initial?.expectedPassword,
      failureMode: initial?.failureMode || 'none',
      simulatedLatencyMs: initial?.simulatedLatencyMs ?? 12,
      profiles: new Map(),
      users: new Map(),
      activeSessions: new Map(),
      walledGardenWebRules: new Map(),
      walledGardenIpRules: new Map(),
    };
    this.connectionConfig = connectionConfig;

    // Profil 'default' présent nativement sur RouterOS
    this.state.profiles.set('default', {
      id: '*0',
      name: 'default',
      sharedUsers: 1,
      rateLimit: null,
      sessionTimeout: null,
      keepaliveTimeout: '00:02:00',
      statusAutorefresh: '00:01:00',
      onLoginScript: null,
      onLogoutScript: null,
    });

    this.seedDefaultHotspotPortalFiles('hotspot');
  }

  /**
   * Initialise un jeu de fichiers Hotspot par défaut réaliste sur le routeur simulé.
   */
  seedDefaultHotspotPortalFiles(directoryName = 'hotspot'): void {
    const dir = normalizeHotspotDirectoryName(directoryName);
    this.hotspotDirectory = dir;
    this.hotspotDirectoryExists = true;
    this.files.clear();

    const nowStr = 'nov/06/2026 08:00:00';
    this.files.set(dir, {
      name: dir,
      type: 'directory',
      content: Buffer.alloc(0),
      creationTime: nowStr,
    });
    this.files.set(`${dir}/css`, {
      name: `${dir}/css`,
      type: 'directory',
      content: Buffer.alloc(0),
      creationTime: nowStr,
    });
    this.files.set(`${dir}/js`, {
      name: `${dir}/js`,
      type: 'directory',
      content: Buffer.alloc(0),
      creationTime: nowStr,
    });
    this.files.set(`${dir}/img`, {
      name: `${dir}/img`,
      type: 'directory',
      content: Buffer.alloc(0),
      creationTime: nowStr,
    });

    this.seedFile(
      `${dir}/login.html`,
      Buffer.from(
        '<!DOCTYPE html><html><head><title>TikWiFi Hotspot Login</title><link rel="stylesheet" href="css/style.css"></head><body><form name="login" action="$(link-login-only)" method="post"><input type="text" name="username" /><input type="password" name="password" /></form></body></html>',
        'utf8'
      )
    );
    this.seedFile(
      `${dir}/status.html`,
      Buffer.from('<!DOCTYPE html><html><body><h1>Connected $(username)</h1></body></html>', 'utf8')
    );
    this.seedFile(
      `${dir}/css/style.css`,
      Buffer.from('body { font-family: sans-serif; background: #0f172a; color: #f8fafc; }', 'utf8')
    );
    this.seedFile(
      `${dir}/js/md5.js`,
      Buffer.from('function hexMD5(str) { return str; }', 'utf8')
    );
    // Petit fichier PNG binaire valide (signature PNG 8 octets + IHDR minimal)
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
      0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
      0x15, 0xc4, 0x89,
    ]);
    this.seedFile(`${dir}/img/logo.png`, pngBytes);
  }

  setHotspotDirectoryConfig(options: {
    hotspotDirectory: string;
    serverProfileName?: string;
    hotspotServerName?: string | null;
    exists?: boolean;
  }): void {
    this.hotspotDirectory = normalizeHotspotDirectoryName(options.hotspotDirectory);
    if (options.serverProfileName !== undefined) {
      this.hotspotServerProfileName = options.serverProfileName;
    }
    if (options.hotspotServerName !== undefined) {
      this.hotspotServerName = options.hotspotServerName;
    }
    if (options.exists !== undefined) {
      this.hotspotDirectoryExists = options.exists;
    }
  }

  seedFile(
    fullRouterPath: string,
    content: Buffer | string,
    options?: { type?: 'directory' | 'file'; declaredSizeBytes?: number; creationTime?: string }
  ): void {
    const buf = typeof content === 'string' ? Buffer.from(content, 'utf8') : Buffer.from(content);
    this.files.set(fullRouterPath, {
      name: fullRouterPath,
      type: options?.type || 'file',
      content: buf,
      declaredSizeBytes: options?.declaredSizeBytes,
      creationTime: options?.creationTime || 'nov/06/2026 08:30:00',
    });
  }

  inspectSimulatedFile(
    fullRouterPath: string
  ): { name: string; type: 'directory' | 'file'; content: Buffer; sha256: string } | undefined {
    const f = this.files.get(fullRouterPath);
    if (!f) return undefined;
    return {
      name: f.name,
      type: f.type,
      content: Buffer.from(f.content),
      sha256: crypto.createHash('sha256').update(f.content).digest('hex'),
    };
  }

  setFailAfterFileReads(
    count: number | null,
    failureMode: SimulatedMikrotikFailureMode = 'unreachable'
  ): void {
    this.failAfterFileReads = count;
    this.failAfterFileReadsMode = failureMode;
    this.fileReadsCountSinceThresholdSet = 0;
  }

  setCorruptTransferForFile(fullRouterPath: string, corrupt = true): void {
    if (corrupt) {
      this.corruptFileTransferPaths.add(fullRouterPath);
    } else {
      this.corruptFileTransferPaths.delete(fullRouterPath);
    }
  }

  setFailAfterFileWrites(
    count: number | null,
    failureMode: SimulatedMikrotikFailureMode = 'unreachable'
  ): void {
    this.failAfterFileWrites = count;
    this.failAfterFileWritesMode = failureMode;
    this.fileWritesCountSinceThresholdSet = 0;
  }

  setCorruptWriteForFile(fullRouterPath: string, corrupt = true, oneShot = false): void {
    if (corrupt) {
      this.corruptWriteFilePaths.set(fullRouterPath, { oneShot });
    } else {
      this.corruptWriteFilePaths.delete(fullRouterPath);
    }
  }

  removeSimulatedFile(fullRouterPath: string): void {
    this.files.delete(fullRouterPath);
  }

  setOnBeforeWriteHotspotFileHook(
    hook?: (fullRouterPath: string) => Promise<void> | void
  ): void {
    this.onBeforeWriteHotspotFileHook = hook;
  }

  listAllSimulatedFiles(): Array<{ name: string; type: 'directory' | 'file'; sizeBytes: number }> {
    return Array.from(this.files.values()).map((f) => ({
      name: f.name,
      type: f.type,
      sizeBytes: f.declaredSizeBytes ?? f.content.length,
    }));
  }

  private nextMikrotikId(): string {
    const hex = (this.nextIdCounter++).toString(16).toUpperCase();
    return `*${hex}`;
  }

  setFailureMode(mode: SimulatedMikrotikFailureMode): void {
    this.state.failureMode = mode;
    if (mode === 'none') {
      this.failAfterUserCreations = null;
      this.userCreationsCountSinceThresholdSet = 0;
      this.failAfterFileReads = null;
      this.fileReadsCountSinceThresholdSet = 0;
      this.failAfterFileWrites = null;
      this.fileWritesCountSinceThresholdSet = 0;
    }
  }

  /**
   * Simule une coupure réseau ou une erreur après N créations d'utilisateurs réussies
   * (ex: coupure au 30e ticket sur un lot de 100).
   */
  setFailAfterUserCreations(
    count: number | null,
    failureMode: SimulatedMikrotikFailureMode = 'unreachable'
  ): void {
    this.failAfterUserCreations = count;
    this.failAfterUserCreationsMode = failureMode;
    this.userCreationsCountSinceThresholdSet = 0;
  }

  setOnBeforeCreateUserHook(
    hook?: (input: CreateMikrotikHotspotUserInput) => Promise<void> | void
  ): void {
    this.onBeforeCreateUserHook = hook;
  }

  setOnAfterCreateUserHook(
    hook?: (user: MikrotikHotspotUser) => Promise<void> | void
  ): void {
    this.onAfterCreateUserHook = hook;
  }

  setOnBeforeDisableUserHook(
    hook?: (username: string) => Promise<void> | void
  ): void {
    this.onBeforeDisableUserHook = hook;
  }

  setOnAfterDisableUserHook(
    hook?: (username: string) => Promise<void> | void
  ): void {
    this.onAfterDisableUserHook = hook;
  }

  /**
   * Utilitaire d'inspection de test (hors interface IMikrotikClient) permettant aux tests
   * de vérifier les attributs internes d'un utilisateur simulé (dont mode vc / up).
   */
  /** Utilitaire de test : consommation observée d'un utilisateur Hotspot simulé. */
  setSimulatedUserUsage(
    username: string,
    usage: { uptimeSeconds?: number; bytesIn?: number; bytesOut?: number; macAddress?: string | null }
  ): void {
    const u = this.state.users.get(username);
    if (u) Object.assign(u, usage);
  }

  inspectSimulatedUser(username: string): (MikrotikHotspotUser & { password: string }) | undefined {
    const u = this.state.users.get(username);
    return u ? { ...u } : undefined;
  }

  getOperationHistory(): Array<{ operation: string; target?: string; timestamp: Date }> {
    return [...this.operationHistory];
  }

  clearOperationHistory(): void {
    this.operationHistory = [];
  }

  setExpectedCredentials(username: string, password: string): void {
    this.state.expectedUsername = username;
    this.state.expectedPassword = password;
  }

  setRouterVersion(rosVersion: RouterOSVersion, rawVersion?: string): void {
    this.state.rosVersion = rosVersion;
    this.state.rawVersion =
      rawVersion || (rosVersion === 'v6' ? '6.49.13 (long-term)' : '7.14.2 (stable)');
  }

  seedActiveSession(session: Omit<MikrotikActiveSession, 'id'> & { id?: string }): MikrotikActiveSession {
    const id = session.id || this.nextMikrotikId();
    const record: MikrotikActiveSession = {
      ...session,
      id,
    };
    this.state.activeSessions.set(id, record);
    return { ...record };
  }

  /** Horloge simulée du routeur (format RouterOS 6). */
  public simulatedClock = { date: 'dec/11/2026', time: '12:00:00' };

  async listHotspotUsersWithPasswords(): Promise<Array<MikrotikHotspotUser & { password: string }>> {
    this.guardOperation('listHotspotUsersWithPasswords');
    return Array.from(this.state.users.values()).map((u) => ({ ...u }));
  }

  async getRouterClock(): Promise<{ date: string; time: string }> {
    this.guardOperation('getRouterClock');
    return { ...this.simulatedClock };
  }

  /** Appareils simulés de la table /ip hotspot host (MAC → IP). */
  public simulatedHosts = new Map<string, string>();

  async findHotspotHostByMac(
    macAddress: string
  ): Promise<{ macAddress: string; address: string; authorized: boolean } | null> {
    this.guardOperation('findHotspotHostByMac');
    const mac = macAddress.toUpperCase();
    const address = this.simulatedHosts.get(mac);
    if (!address) return null;
    const authorized = Array.from(this.state.activeSessions.values()).some((s) => s.macAddress.toUpperCase() === mac);
    return { macAddress: mac, address, authorized };
  }

  async loginHotspotDevice(input: {
    username: string;
    password: string;
    macAddress: string;
    ipAddress: string;
  }): Promise<void> {
    this.guardOperation('loginHotspotDevice');
    const u = this.state.users.get(input.username);
    if (!u || u.password !== input.password) throw new MikrotikCommandRejectedError('invalid username or password');
    if (u.disabled) throw new MikrotikCommandRejectedError('user is disabled');
    this.seedActiveSession({
      user: input.username,
      address: input.ipAddress,
      macAddress: input.macAddress.toUpperCase(),
      uptimeSeconds: 0,
      sessionTimeLeftSeconds: null,
      bytesIn: 0,
      bytesOut: 0,
      loginBy: 'api',
    });
  }

  clearActiveSessions(): void {
    this.state.activeSessions.clear();
  }

  private guardOperation(operationName: string): void {
    switch (this.state.failureMode) {
      case 'unreachable':
        throw new MikrotikUnreachableError(
          `[Simulateur] Routeur "${this.state.routerId}" inaccessible lors de l'opération "${operationName}"`
        );
      case 'timeout':
        throw new MikrotikTimeoutError(
          `[Simulateur] Délai d'attente dépassé sur le routeur "${this.state.routerId}" lors de "${operationName}"`
        );
      case 'auth_error':
        throw new MikrotikAuthenticationError(
          `[Simulateur] Authentification refusée par le routeur "${this.state.routerId}"`
        );
      case 'command_rejected':
        throw new MikrotikCommandRejectedError(
          `[Simulateur] Commande "${operationName}" refusée par RouterOS (!trap)`
        );
      case 'invalid_response':
        throw new MikrotikInvalidResponseError(
          `[Simulateur] Réponse RouterOS malformée reçue pour "${operationName}"`
        );
      case 'unsupported_version':
        throw new MikrotikUnsupportedVersionError(
          `[Simulateur] Version RouterOS non supportée détectée sur "${this.state.routerId}"`
        );
      case 'none':
      default:
        break;
    }

    if (this.connectionConfig && this.state.expectedUsername && this.state.expectedPassword) {
      if (
        this.connectionConfig.username !== this.state.expectedUsername ||
        this.connectionConfig.password !== this.state.expectedPassword
      ) {
        throw new MikrotikAuthenticationError(
          `Identifiants RouterOS invalides pour le routeur "${this.state.routerId}"`
        );
      }
    }

    if (!this.state.rawVersion.startsWith('6.') && !this.state.rawVersion.startsWith('7.')) {
      throw new MikrotikUnsupportedVersionError(
        `Version RouterOS "${this.state.rawVersion}" non prise en charge (attendu v6 ou v7)`
      );
    }
  }

  async testConnection(): Promise<MikrotikConnectionTestResult> {
    this.guardOperation('testConnection');

    return {
      connected: true,
      identity: this.state.identity,
      rawVersion: this.state.rawVersion,
      rosMajorVersion: this.state.rosVersion,
      model: this.state.boardName,
      uptimeSeconds: this.state.uptimeSeconds,
      latencyMs: this.state.simulatedLatencyMs,
      testedAt: new Date(),
    };
  }

  async getSystemIdentity(): Promise<MikrotikSystemIdentity> {
    this.guardOperation('getSystemIdentity');
    return { name: this.state.identity };
  }

  async getRouterOSVersion(): Promise<MikrotikVersionInfo> {
    this.guardOperation('getRouterOSVersion');
    return {
      rawVersion: this.state.rawVersion,
      majorVersion: this.state.rosVersion,
      boardName: this.state.boardName,
      architectureName: this.state.architectureName,
      uptimeSeconds: this.state.uptimeSeconds,
    };
  }

  async listHotspotProfiles(): Promise<MikrotikHotspotProfile[]> {
    this.guardOperation('listHotspotProfiles');
    return Array.from(this.state.profiles.values()).map((p) => ({ ...p }));
  }

  async createHotspotProfile(
    input: CreateMikrotikHotspotProfileInput
  ): Promise<MikrotikHotspotProfile> {
    this.guardOperation('createHotspotProfile');
    const name = input.name.trim();
    if (!name) {
      throw new MikrotikCommandRejectedError('Le nom du profil Hotspot est obligatoire');
    }
    if (this.state.profiles.has(name)) {
      throw new MikrotikCommandRejectedError(
        `failure: profile with the same name already exists (${name})`
      );
    }

    const created: MikrotikHotspotProfile = {
      id: this.nextMikrotikId(),
      name,
      sharedUsers: input.sharedUsers ?? 1,
      rateLimit: input.rateLimit ?? null,
      sessionTimeout: input.sessionTimeout ?? null,
      keepaliveTimeout: input.keepaliveTimeout ?? '00:02:00',
      statusAutorefresh: input.statusAutorefresh ?? '00:01:00',
      onLoginScript: input.onLoginScript ?? null,
      onLogoutScript: input.onLogoutScript ?? null,
      addMacCookie: input.addMacCookie ?? false,
      macCookieTimeout: input.macCookieTimeout ?? '3d00:00:00',
    };

    this.state.profiles.set(name, created);
    return { ...created };
  }

  async updateHotspotProfile(
    name: string,
    update: UpdateMikrotikHotspotProfileInput
  ): Promise<MikrotikHotspotProfile> {
    this.guardOperation('updateHotspotProfile');
    const existing = this.state.profiles.get(name);
    if (!existing) {
      throw new MikrotikCommandRejectedError(`no such item (${name})`);
    }

    const updated: MikrotikHotspotProfile = {
      ...existing,
      sharedUsers: update.sharedUsers ?? existing.sharedUsers,
      rateLimit: update.rateLimit !== undefined ? update.rateLimit : existing.rateLimit,
      sessionTimeout:
        update.sessionTimeout !== undefined ? update.sessionTimeout : existing.sessionTimeout,
      keepaliveTimeout:
        update.keepaliveTimeout !== undefined ? update.keepaliveTimeout : existing.keepaliveTimeout,
      statusAutorefresh:
        update.statusAutorefresh !== undefined
          ? update.statusAutorefresh
          : existing.statusAutorefresh,
      onLoginScript:
        update.onLoginScript !== undefined ? update.onLoginScript : existing.onLoginScript,
      onLogoutScript:
        update.onLogoutScript !== undefined ? update.onLogoutScript : existing.onLogoutScript,
      addMacCookie: update.addMacCookie !== undefined ? update.addMacCookie : existing.addMacCookie,
      macCookieTimeout: update.macCookieTimeout ?? existing.macCookieTimeout,
    };

    this.state.profiles.set(name, updated);
    return { ...updated };
  }

  async listHotspotUsers(): Promise<MikrotikHotspotUser[]> {
    this.guardOperation('listHotspotUsers');
    return Array.from(this.state.users.values()).map((u) => {
      // Ne jamais retourner le mot de passe dans listHotspotUsers
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { password, ...publicUser } = u;
      return { ...publicUser };
    });
  }

  async findHotspotUserByName(name: string): Promise<MikrotikHotspotUser | null> {
    this.guardOperation('listHotspotUsers');
    const user = Array.from(this.state.users.values()).find((u) => u.name === name);
    if (!user) return null;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { password, ...publicUser } = user;
    return { ...publicUser };
  }

  async createHotspotUser(input: CreateMikrotikHotspotUserInput): Promise<MikrotikHotspotUser> {
    if (this.onBeforeCreateUserHook) {
      await this.onBeforeCreateUserHook(input);
    }
    if (
      this.failAfterUserCreations !== null &&
      this.userCreationsCountSinceThresholdSet >= this.failAfterUserCreations
    ) {
      this.state.failureMode = this.failAfterUserCreationsMode;
    }
    this.guardOperation('createHotspotUser');
    const name = input.name.trim();
    if (!name || !input.password) {
      throw new MikrotikCommandRejectedError(
        'Le nom d\'utilisateur et le mot de passe Hotspot sont obligatoires'
      );
    }
    if (this.state.users.has(name)) {
      throw new MikrotikCommandRejectedError(
        `failure: already have user with this name for this server (${name})`
      );
    }
    if (!this.state.profiles.has(input.profile)) {
      throw new MikrotikCommandRejectedError(
        `input does not match any value of profile (${input.profile})`
      );
    }

    const record = {
      id: this.nextMikrotikId(),
      name,
      password: input.password,
      profile: input.profile,
      limitUptime: input.limitUptime ?? null,
      limitBytesTotal: input.limitBytesTotal ?? null,
      macAddress: input.macAddress ?? null,
      comment: input.comment ?? null,
      disabled: Boolean(input.disabled),
      uptimeSeconds: 0,
      bytesIn: 0,
      bytesOut: 0,
    };

    this.state.users.set(name, record);
    this.userCreationsCountSinceThresholdSet += 1;
    this.operationHistory.push({
      operation: 'createHotspotUser',
      target: name,
      timestamp: new Date(),
    });
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { password, ...publicUser } = record;
    if (this.onAfterCreateUserHook) {
      await this.onAfterCreateUserHook({ ...publicUser });
    }
    return { ...publicUser };
  }

  async disableHotspotUser(username: string): Promise<void> {
    if (this.onBeforeDisableUserHook) {
      await this.onBeforeDisableUserHook(username);
    }
    this.guardOperation('disableHotspotUser');
    const existing = this.state.users.get(username);
    if (!existing) {
      throw new MikrotikCommandRejectedError(`no such item (${username})`);
    }
    existing.disabled = true;
    this.operationHistory.push({
      operation: 'disableHotspotUser',
      target: username,
      timestamp: new Date(),
    });
    // Déconnecter toute session active associée à cet utilisateur
    for (const [sessId, sess] of this.state.activeSessions.entries()) {
      if (sess.user === username) {
        this.state.activeSessions.delete(sessId);
      }
    }
    if (this.onAfterDisableUserHook) {
      await this.onAfterDisableUserHook(username);
    }
  }

  async enableHotspotUser(username: string): Promise<void> {
    this.guardOperation('enableHotspotUser');
    const existing = this.state.users.get(username);
    if (!existing) {
      throw new MikrotikCommandRejectedError(`no such item (${username})`);
    }
    existing.disabled = false;
    this.operationHistory.push({
      operation: 'enableHotspotUser',
      target: username,
      timestamp: new Date(),
    });
  }

  async disconnectHotspotSession(sessionId: string): Promise<void> {
    this.guardOperation('disconnectHotspotSession');
    if (!this.state.activeSessions.has(sessionId)) {
      throw new MikrotikCommandRejectedError(`no such active session (${sessionId})`);
    }
    this.state.activeSessions.delete(sessionId);
    this.operationHistory.push({
      operation: 'disconnectHotspotSession',
      target: sessionId,
      timestamp: new Date(),
    });
  }

  async removeHotspotUser(username: string): Promise<void> {
    this.guardOperation('removeHotspotUser');
    if (!this.state.users.has(username)) {
      throw new MikrotikCommandRejectedError(`no such item (${username})`);
    }
    this.state.users.delete(username);
    for (const [sessId, sess] of this.state.activeSessions.entries()) {
      if (sess.user === username) {
        this.state.activeSessions.delete(sessId);
      }
    }
  }

  async listActiveHotspotSessions(): Promise<MikrotikActiveSession[]> {
    this.guardOperation('listActiveHotspotSessions');
    return Array.from(this.state.activeSessions.values()).map((s) => ({ ...s }));
  }

  async listNetworkInterfaces(): Promise<MikrotikNetworkInterface[]> {
    this.guardOperation('listNetworkInterfaces');
    return [
      {
        id: '*1',
        name: 'ether1',
        type: 'ether',
        macAddress: '64:D1:54:11:22:33',
        mtu: 1500,
        running: true,
        disabled: false,
        comment: 'WAN Gateway',
        rxBytes: 15420980,
        txBytes: 4210540,
        rxPackets: 12450,
        txPackets: 8900,
      },
      {
        id: '*2',
        name: 'ether2',
        type: 'ether',
        macAddress: '64:D1:54:11:22:34',
        mtu: 1500,
        running: true,
        disabled: false,
        comment: 'LAN Local Test',
        rxBytes: 8940320,
        txBytes: 11200450,
        rxPackets: 7800,
        txPackets: 9200,
      },
      {
        id: '*3',
        name: 'wlan1',
        type: 'wlan',
        macAddress: '64:D1:54:11:22:35',
        mtu: 1500,
        running: true,
        disabled: false,
        comment: 'TikWiFi-Hotspot-SSID',
        rxBytes: 25410980,
        txBytes: 31200450,
        rxPackets: 19400,
        txPackets: 24500,
      },
      {
        id: '*4',
        name: 'bridge',
        type: 'bridge',
        macAddress: '64:D1:54:11:22:36',
        mtu: 1500,
        running: true,
        disabled: false,
        comment: 'Local Bridge',
        rxBytes: 34351300,
        txBytes: 42400900,
        rxPackets: 27200,
        txPackets: 33700,
      },
    ];
  }

  async getInterfaceTraffic(interfaceName: string): Promise<MikrotikInterfaceTraffic> {
    this.guardOperation('getInterfaceTraffic');
    return {
      interfaceName,
      rxBitsPerSecond: 128500,
      txBitsPerSecond: 45200,
      rxPacketsPerSecond: 18,
      txPacketsPerSecond: 7,
      measuredAt: new Date(),
    };
  }

  async getSystemResources(): Promise<MikrotikSystemResources> {
    this.guardOperation('getSystemResources');
    const totalMemoryBytes = 67108864; // 64 MB
    const freeMemoryBytes = 49283072; // ~47 MB
    const usedMemoryBytes = totalMemoryBytes - freeMemoryBytes;
    const memoryUsagePercent = Math.round((usedMemoryBytes / totalMemoryBytes) * 100);

    const totalHddBytes = 134217728; // 128 MB
    const freeHddBytes = 115732480; // ~110 MB
    const usedHddBytes = totalHddBytes - freeHddBytes;
    const hddUsagePercent = Math.round((usedHddBytes / totalHddBytes) * 100);

    return {
      identity: this.state.identity,
      boardName: this.state.boardName,
      model: this.state.boardName,
      version: this.state.rawVersion,
      rosMajorVersion: this.state.rosVersion,
      architecture: this.state.architectureName,
      cpuLoad: 3,
      cpuCount: 1,
      cpuFrequencyMHz: 600,
      totalMemoryBytes,
      freeMemoryBytes,
      usedMemoryBytes,
      memoryUsagePercent,
      totalHddBytes,
      freeHddBytes,
      usedHddBytes,
      hddUsagePercent,
      uptimeSeconds: this.state.uptimeSeconds,
      uptimeFormatted: '1d 04:22:15',
      lastSeenAt: new Date(),
    };
  }

  async getLiveMonitoringOverview(): Promise<MikrotikLiveMonitoringOverview> {
    const resources = await this.getSystemResources();
    const interfaces = await this.listNetworkInterfaces();
    const activeSessions = await this.listActiveHotspotSessions();
    const profiles = await this.listHotspotProfiles();
    const users = await this.listHotspotUsers();

    return {
      resources,
      interfaces,
      hotspot: {
        profilesCount: profiles.length,
        configuredUsersCount: users.length,
        activeSessionsCount: activeSessions.length,
        activeSessions,
      },
      testedAt: new Date(),
    };
  }

  async getHotspotDirectoryInfo(): Promise<MikrotikHotspotDirectoryInfo> {
    this.guardOperation('getHotspotDirectoryInfo');
    this.operationHistory.push({
      operation: 'getHotspotDirectoryInfo',
      target: this.hotspotDirectory,
      timestamp: new Date(),
    });

    const hasEntries =
      this.hotspotDirectoryExists &&
      Array.from(this.files.keys()).some(
        (k) =>
          k === this.hotspotDirectory || isEntryInsideHotspotDirectory(this.hotspotDirectory, k)
      );

    return {
      hotspotDirectory: this.hotspotDirectory,
      serverProfileName: this.hotspotServerProfileName,
      hotspotServerName: this.hotspotServerName,
      exists: hasEntries,
    };
  }

  async listHotspotFiles(hotspotDirectory?: string): Promise<MikrotikHotspotFileEntry[]> {
    this.guardOperation('listHotspotFiles');
    const targetDir = hotspotDirectory
      ? normalizeHotspotDirectoryName(hotspotDirectory)
      : this.hotspotDirectory;

    this.operationHistory.push({
      operation: 'listHotspotFiles',
      target: targetDir,
      timestamp: new Date(),
    });

    const hasEntries =
      this.hotspotDirectoryExists &&
      Array.from(this.files.keys()).some(
        (k) => k === targetDir || isEntryInsideHotspotDirectory(targetDir, k)
      );

    if (!hasEntries) {
      throw new NotFoundError(
        `Le répertoire Hotspot configuré ("${targetDir}") est introuvable sur le routeur MikroTik`
      );
    }

    const entriesMap = new Map<string, MikrotikHotspotFileEntry>();

    for (const fileObj of this.files.values()) {
      if (!isEntryInsideHotspotDirectory(targetDir, fileObj.name)) {
        continue;
      }

      const resolved = validateAndResolveHotspotPath(targetDir, fileObj.name);
      const classified = classifyHotspotFile(
        resolved.baseName,
        fileObj.type === 'directory' ? 'directory' : 'file'
      );

      if (resolved.parentPath) {
        const parts = resolved.parentPath.split('/');
        let currentRel = '';
        for (const part of parts) {
          const parentRel = currentRel;
          currentRel = currentRel ? `${currentRel}/${part}` : part;
          if (!entriesMap.has(currentRel)) {
            entriesMap.set(currentRel, {
              id: `dir:${currentRel}`,
              name: `${targetDir}/${currentRel}`,
              relativePath: currentRel,
              parentPath: parentRel,
              baseName: part,
              type: 'directory',
              rawRouterOsType: 'directory',
              category: 'directory',
              extension: null,
              mimeType: 'inode/directory',
              sizeBytes: 0,
              creationTime: fileObj.creationTime,
              isMainLoginFile: false,
              isTextPreviewable: false,
              isAllowedResource: true,
              apiRetrievable: true,
              apiLimitationReason: null,
            });
          }
        }
      }

      const sizeBytes =
        classified.type === 'directory'
          ? 0
          : (fileObj.declaredSizeBytes ?? fileObj.content.length);

      const isV6Oversized =
        classified.type === 'file' &&
        this.state.rosVersion === 'v6' &&
        sizeBytes > ROUTEROS_V6_API_CONTENT_LIMIT_BYTES &&
        !this.ftpEnabled;
      const isOverGlobalMax =
        classified.type === 'file' && sizeBytes > DEFAULT_MAX_HOTSPOT_FILE_SIZE_BYTES;

      const apiRetrievable = classified.isAllowedResource && !isV6Oversized && !isOverGlobalMax;
      let apiLimitationReason: string | null = null;
      if (!classified.isAllowedResource) {
        apiLimitationReason = 'Type de fichier non autorisé dans le portail captif';
      } else if (isOverGlobalMax) {
        apiLimitationReason = `Fichier trop volumineux (${sizeBytes} octets > limite ${DEFAULT_MAX_HOTSPOT_FILE_SIZE_BYTES} octets)`;
      } else if (isV6Oversized) {
        apiLimitationReason = `Limitation API RouterOS v6 : lecture directe via /file/print limitée à ${ROUTEROS_V6_API_CONTENT_LIMIT_BYTES} octets (taille: ${sizeBytes} octets)`;
      }

      entriesMap.set(resolved.relativePath, {
        id: resolved.relativePath,
        name: resolved.fullRouterPath,
        relativePath: resolved.relativePath,
        parentPath: resolved.parentPath,
        baseName: resolved.baseName,
        type: classified.type,
        rawRouterOsType: classified.type === 'directory' ? 'directory' : 'file',
        category: classified.category,
        extension: classified.extension,
        mimeType: classified.mimeType,
        sizeBytes,
        creationTime: fileObj.creationTime,
        isMainLoginFile: resolved.relativePath.toLowerCase() === 'login.html',
        isTextPreviewable: classified.isTextPreviewable,
        isAllowedResource: classified.isAllowedResource,
        apiRetrievable,
        apiLimitationReason,
      });
    }

    return Array.from(entriesMap.values()).sort((a, b) => {
      if (a.type !== b.type) {
        return a.type === 'directory' ? -1 : 1;
      }
      return a.relativePath.localeCompare(b.relativePath, 'fr');
    });
  }

  async readHotspotFile(
    filePath: string,
    options?: { hotspotDirectory?: string; maxSizeBytes?: number }
  ): Promise<MikrotikHotspotFileContent> {
    if (
      this.failAfterFileReads !== null &&
      this.fileReadsCountSinceThresholdSet >= this.failAfterFileReads
    ) {
      this.state.failureMode = this.failAfterFileReadsMode;
    }
    this.guardOperation('readHotspotFile');

    const targetDir = options?.hotspotDirectory
      ? normalizeHotspotDirectoryName(options.hotspotDirectory)
      : this.hotspotDirectory;

    const resolved = validateAndResolveHotspotPath(targetDir, filePath);
    const maxSizeBytes = options?.maxSizeBytes ?? DEFAULT_MAX_HOTSPOT_FILE_SIZE_BYTES;

    this.operationHistory.push({
      operation: 'readHotspotFile',
      target: resolved.fullRouterPath,
      timestamp: new Date(),
    });

    const fileObj = this.files.get(resolved.fullRouterPath);
    if (!fileObj) {
      throw new NotFoundError(
        `Fichier Hotspot introuvable sur le routeur MikroTik : "${resolved.relativePath}"`
      );
    }

    const classified = classifyHotspotFile(
      resolved.baseName,
      fileObj.type === 'directory' ? 'directory' : 'file'
    );

    if (classified.type === 'directory') {
      throw new BadRequestError(
        `Impossible de lire le contenu de "${resolved.relativePath}" : il s'agit d'un dossier`
      );
    }

    if (!classified.isAllowedResource) {
      throw new ForbiddenError(
        `Accès refusé : le fichier "${resolved.relativePath}" n'est pas une ressource de portail captif autorisée`
      );
    }

    const expectedSizeBytes = fileObj.declaredSizeBytes ?? fileObj.content.length;
    if (expectedSizeBytes > maxSizeBytes) {
      throw new BadRequestError(
        `Le fichier "${resolved.relativePath}" (${expectedSizeBytes} octets) dépasse la taille maximale autorisée (${maxSizeBytes} octets)`
      );
    }

    if (
      this.state.rosVersion === 'v6' &&
      expectedSizeBytes > ROUTEROS_V6_API_CONTENT_LIMIT_BYTES &&
      !this.ftpEnabled
    ) {
      throw new BadRequestError(
        `Limitation de l'API RouterOS : le fichier "${resolved.relativePath}" (${expectedSizeBytes} octets) dépasse la limite de récupération directe par API RouterOS v6 (${ROUTEROS_V6_API_CONTENT_LIMIT_BYTES} octets)`
      );
    }

    if (this.corruptFileTransferPaths.has(resolved.fullRouterPath)) {
      throw new MikrotikInvalidResponseError(
        `Échec d'intégrité lors du transfert du fichier "${resolved.relativePath}" : téléchargement partiel ou corrompu détecté`
      );
    }

    const contentBuffer = Buffer.from(fileObj.content);
    if (contentBuffer.length !== expectedSizeBytes) {
      throw new MikrotikInvalidResponseError(
        `Échec d'intégrité lors du transfert du fichier "${resolved.relativePath}" : ${contentBuffer.length} octets reçus sur ${expectedSizeBytes} octets attendus (téléchargement partiel rejeté)`
      );
    }

    this.fileReadsCountSinceThresholdSet++;
    const sha256 = crypto.createHash('sha256').update(contentBuffer).digest('hex');

    return {
      name: resolved.fullRouterPath,
      relativePath: resolved.relativePath,
      sizeBytes: expectedSizeBytes,
      contentBuffer,
      sha256,
      mimeType: classified.mimeType,
      category: classified.category,
      isBinary: classified.isBinary,
      creationTime: fileObj.creationTime,
    };
  }

  async writeHotspotFile(
    filePath: string,
    contentBuffer: Buffer,
    options?: { hotspotDirectory?: string; maxSizeBytes?: number }
  ): Promise<MikrotikHotspotWriteResult> {
    if (
      this.failAfterFileWrites !== null &&
      this.fileWritesCountSinceThresholdSet >= this.failAfterFileWrites
    ) {
      this.state.failureMode = this.failAfterFileWritesMode;
    }
    this.guardOperation('writeHotspotFile');

    const targetDir = options?.hotspotDirectory
      ? normalizeHotspotDirectoryName(options.hotspotDirectory)
      : this.hotspotDirectory;

    const resolved = validateAndResolveHotspotPath(targetDir, filePath);
    const classified = classifyHotspotFile(resolved.baseName, 'file');

    if (!classified.isAllowedResource) {
      throw new ForbiddenError(
        `Accès refusé : le fichier "${resolved.relativePath}" n'est pas une ressource de portail captif autorisée`
      );
    }

    const maxSizeBytes = options?.maxSizeBytes ?? getMaxAllowedSizeForHotspotFile(classified);
    if (contentBuffer.length > maxSizeBytes) {
      throw new BadRequestError(
        `Le fichier "${resolved.relativePath}" (${contentBuffer.length} octets) dépasse la taille maximale autorisée (${maxSizeBytes} octets)`
      );
    }

    if (this.onBeforeWriteHotspotFileHook) {
      await this.onBeforeWriteHotspotFileHook(resolved.fullRouterPath);
    }

    const existing = this.files.get(resolved.fullRouterPath);
    let transportUsed: MikrotikHotspotWriteResult['transportUsed'] = 'ftp';

    if (!this.ftpEnabled) {
      if (classified.isBinary) {
        throw new BadRequestError(
          `Le fichier binaire "${resolved.relativePath}" ne peut pas être transféré sans le service FTP MikroTik (port 21).`
        );
      }
      if (this.state.rosVersion === 'v6') {
        if (!existing) {
          throw new BadRequestError(
            `RouterOS v6 ne permet pas la création du nouveau fichier "${resolved.relativePath}" par API binaire seule ; le service FTP MikroTik (port 21) est requis.`
          );
        }
        if (contentBuffer.length > ROUTEROS_V6_API_CONTENT_LIMIT_BYTES) {
          throw new BadRequestError(
            `Limitation RouterOS v6 : le fichier "${resolved.relativePath}" (${contentBuffer.length} octets) dépasse ${ROUTEROS_V6_API_CONTENT_LIMIT_BYTES} octets et requiert FTP (port 21).`
          );
        }
        transportUsed = 'routeros_api_v6';
      } else {
        transportUsed = 'routeros_api_v7';
      }
    }

    this.operationHistory.push({
      operation: 'writeHotspotFile',
      target: resolved.fullRouterPath,
      timestamp: new Date(),
    });

    // S'assurer que le dossier racine Hotspot et les sous-dossiers parents existent
    this.hotspotDirectoryExists = true;
    if (!this.files.has(targetDir)) {
      this.files.set(targetDir, {
        name: targetDir,
        type: 'directory',
        content: Buffer.alloc(0),
        creationTime: 'nov/11/2026 21:00:00',
      });
    }
    if (resolved.parentPath) {
      let current = targetDir;
      for (const seg of resolved.parentPath.split('/')) {
        current = `${current}/${seg}`;
        if (!this.files.has(current)) {
          this.files.set(current, {
            name: current,
            type: 'directory',
            content: Buffer.alloc(0),
            creationTime: 'nov/11/2026 21:00:00',
          });
        }
      }
    }

    const corruptSpec = this.corruptWriteFilePaths.get(resolved.fullRouterPath);
    if (corruptSpec?.oneShot) {
      this.corruptWriteFilePaths.delete(resolved.fullRouterPath);
    }
    const storedBuffer = corruptSpec
      ? Buffer.from(contentBuffer.subarray(0, Math.max(0, contentBuffer.length - 4)))
      : Buffer.from(contentBuffer);

    this.files.set(resolved.fullRouterPath, {
      name: resolved.fullRouterPath,
      type: 'file',
      content: storedBuffer,
      creationTime: existing?.creationTime || 'nov/11/2026 21:00:00',
    });

    this.fileWritesCountSinceThresholdSet++;
    const sha256 = crypto.createHash('sha256').update(contentBuffer).digest('hex');

    return {
      name: resolved.fullRouterPath,
      relativePath: resolved.relativePath,
      sizeBytes: contentBuffer.length,
      sha256,
      transportUsed,
    };
  }

  async removeHotspotFile(
    filePath: string,
    options?: { hotspotDirectory?: string }
  ): Promise<void> {
    this.guardOperation('removeHotspotFile');

    const targetDir = options?.hotspotDirectory
      ? normalizeHotspotDirectoryName(options.hotspotDirectory)
      : this.hotspotDirectory;

    const resolved = validateAndResolveHotspotPath(targetDir, filePath);
    const classified = classifyHotspotFile(resolved.baseName, 'file');

    if (!classified.isAllowedResource) {
      throw new ForbiddenError(
        `Suppression refusée : "${resolved.relativePath}" n'est pas une ressource de portail captif autorisée`
      );
    }

    this.operationHistory.push({
      operation: 'removeHotspotFile',
      target: resolved.fullRouterPath,
      timestamp: new Date(),
    });

    const existing = this.files.get(resolved.fullRouterPath);
    if (!existing) return;
    if (existing.type === 'directory') {
      throw new ForbiddenError(
        `Suppression directe de dossier interdite : "${resolved.relativePath}"`
      );
    }

    this.files.delete(resolved.fullRouterPath);
  }

  // ---------------------------------------------------------------------------
  // WALLED GARDEN (WEB & IP) SIMULATEUR
  // ---------------------------------------------------------------------------

  async listWalledGardenWebRules(): Promise<MikrotikWalledGardenWebRule[]> {
    this.guardOperation('listWalledGardenWebRules');
    return Array.from(this.state.walledGardenWebRules.values()).map((r) => ({ ...r }));
  }

  async createWalledGardenWebRule(
    input: CreateMikrotikWalledGardenWebRuleInput
  ): Promise<MikrotikWalledGardenWebRule> {
    this.guardOperation('createWalledGardenWebRule');

    // Validation des paramètres non autorisés sur Web
    if ((input as any).dstAddress !== undefined || (input as any).protocol !== undefined) {
      throw new MikrotikCommandRejectedError(
        'failure: unknown parameter: dst-address and protocol are only valid on walled-garden ip'
      );
    }

    // Validation stricte et obligatoire des actions autorisées sur Web (allow, deny - pas de fail-open)
    if (!input.action) {
      throw new MikrotikCommandRejectedError("failure: value of 'action' is required (must be 'allow' or 'deny')");
    }
    if (input.action !== 'allow' && input.action !== 'deny') {
      throw new MikrotikCommandRejectedError(
        `failure: value of 'action' must be 'allow' or 'deny' (received "${input.action}")`
      );
    }

    const id = this.nextMikrotikId();
    const created: MikrotikWalledGardenWebRule = {
      id,
      action: input.action,
      dstHost: input.dstHost || null,
      dstPort: input.dstPort !== undefined && input.dstPort !== null ? String(input.dstPort) : null,
      path: input.path || null,
      method: input.method || null,
      server: input.server || null,
      comment: input.comment || null,
      disabled: Boolean(input.disabled),
    };
    this.state.walledGardenWebRules.set(id, created);
    return { ...created };
  }

  async updateWalledGardenWebRule(
    id: string,
    update: UpdateMikrotikWalledGardenWebRuleInput
  ): Promise<MikrotikWalledGardenWebRule> {
    this.guardOperation('updateWalledGardenWebRule');
    const existing = this.state.walledGardenWebRules.get(id);
    if (!existing) {
      throw new MikrotikCommandRejectedError(`failure: no such item (${id})`);
    }

    // Validation des paramètres non autorisés sur Web
    if ((update as any).dstAddress !== undefined || (update as any).protocol !== undefined) {
      throw new MikrotikCommandRejectedError(
        'failure: unknown parameter: dst-address and protocol are only valid on walled-garden ip'
      );
    }

    // Validation stricte et obligatoire des actions autorisées sur Web (allow, deny - pas de fail-open)
    if (!update.action) {
      throw new MikrotikCommandRejectedError("failure: value of 'action' is required (must be 'allow' or 'deny')");
    }
    if (update.action !== 'allow' && update.action !== 'deny') {
      throw new MikrotikCommandRejectedError(
        `failure: value of 'action' must be 'allow' or 'deny' (received "${update.action}")`
      );
    }

    const updated: MikrotikWalledGardenWebRule = {
      ...existing,
      action: update.action,
      dstHost: update.dstHost !== undefined ? update.dstHost : existing.dstHost,
      dstPort:
        update.dstPort !== undefined && update.dstPort !== null
          ? String(update.dstPort)
          : update.dstPort === null
          ? null
          : existing.dstPort,
      path: update.path !== undefined ? update.path : existing.path,
      method: update.method !== undefined ? update.method : existing.method,
      server: update.server !== undefined ? update.server : existing.server,
      comment: update.comment !== undefined ? update.comment : existing.comment,
      disabled: update.disabled !== undefined ? Boolean(update.disabled) : existing.disabled,
    };
    this.state.walledGardenWebRules.set(id, updated);
    return { ...updated };
  }

  async removeWalledGardenWebRule(id: string): Promise<void> {
    this.guardOperation('removeWalledGardenWebRule');
    if (!this.state.walledGardenWebRules.has(id)) {
      throw new MikrotikCommandRejectedError(`failure: no such item (${id})`);
    }
    this.state.walledGardenWebRules.delete(id);
  }

  async listWalledGardenIpRules(): Promise<MikrotikWalledGardenIpRule[]> {
    this.guardOperation('listWalledGardenIpRules');
    return Array.from(this.state.walledGardenIpRules.values()).map((r) => ({ ...r }));
  }

  async createWalledGardenIpRule(
    input: CreateMikrotikWalledGardenIpRuleInput
  ): Promise<MikrotikWalledGardenIpRule> {
    this.guardOperation('createWalledGardenIpRule');

    // Validation des paramètres non autorisés sur IP
    if ((input as any).path !== undefined || (input as any).method !== undefined) {
      throw new MikrotikCommandRejectedError(
        'failure: unknown parameter: path and method are only valid on walled-garden web'
      );
    }

    // Validation stricte et obligatoire des actions autorisées sur IP (accept, drop, reject - pas de fail-open)
    if (!input.action) {
      throw new MikrotikCommandRejectedError(
        "failure: value of 'action' is required (must be 'accept', 'drop' or 'reject')"
      );
    }
    if (input.action !== 'accept' && input.action !== 'drop' && input.action !== 'reject') {
      throw new MikrotikCommandRejectedError(
        `failure: value of 'action' must be 'accept', 'drop' or 'reject' (received "${input.action}")`
      );
    }

    const id = this.nextMikrotikId();
    const created: MikrotikWalledGardenIpRule = {
      id,
      action: input.action,
      dstHost: input.dstHost || null,
      dstAddress: input.dstAddress || null,
      dstPort: input.dstPort !== undefined && input.dstPort !== null ? String(input.dstPort) : null,
      protocol: input.protocol || null,
      server: input.server || null,
      comment: input.comment || null,
      disabled: Boolean(input.disabled),
    };
    this.state.walledGardenIpRules.set(id, created);
    return { ...created };
  }

  async updateWalledGardenIpRule(
    id: string,
    update: UpdateMikrotikWalledGardenIpRuleInput
  ): Promise<MikrotikWalledGardenIpRule> {
    this.guardOperation('updateWalledGardenIpRule');
    const existing = this.state.walledGardenIpRules.get(id);
    if (!existing) {
      throw new MikrotikCommandRejectedError(`failure: no such item (${id})`);
    }

    // Validation des paramètres non autorisés sur IP
    if ((update as any).path !== undefined || (update as any).method !== undefined) {
      throw new MikrotikCommandRejectedError(
        'failure: unknown parameter: path and method are only valid on walled-garden web'
      );
    }

    // Validation stricte et obligatoire des actions autorisées sur IP (accept, drop, reject - pas de fail-open)
    if (!update.action) {
      throw new MikrotikCommandRejectedError(
        "failure: value of 'action' is required (must be 'accept', 'drop' or 'reject')"
      );
    }
    if (update.action !== 'accept' && update.action !== 'drop' && update.action !== 'reject') {
      throw new MikrotikCommandRejectedError(
        `failure: value of 'action' must be 'accept', 'drop' or 'reject' (received "${update.action}")`
      );
    }

    const updated: MikrotikWalledGardenIpRule = {
      ...existing,
      action: update.action,
      dstHost: update.dstHost !== undefined ? update.dstHost : existing.dstHost,
      dstAddress: update.dstAddress !== undefined ? update.dstAddress : existing.dstAddress,
      dstPort:
        update.dstPort !== undefined && update.dstPort !== null
          ? String(update.dstPort)
          : update.dstPort === null
          ? null
          : existing.dstPort,
      protocol: update.protocol !== undefined ? update.protocol : existing.protocol,
      server: update.server !== undefined ? update.server : existing.server,
      comment: update.comment !== undefined ? update.comment : existing.comment,
      disabled: update.disabled !== undefined ? Boolean(update.disabled) : existing.disabled,
    };
    this.state.walledGardenIpRules.set(id, updated);
    return { ...updated };
  }

  async removeWalledGardenIpRule(id: string): Promise<void> {
    this.guardOperation('removeWalledGardenIpRule');
    if (!this.state.walledGardenIpRules.has(id)) {
      throw new MikrotikCommandRejectedError(`failure: no such item (${id})`);
    }
    this.state.walledGardenIpRules.delete(id);
  }

  private simulatedSstpPassword: string | null = null;
  private simulatedHotspotActive = true;
  /** Méthodes de connexion du profil serveur Hotspot simulé. */
  public simulatedLoginBy = 'http-chap,http-pap,cookie';

  async ensureHotspotLoginByIncludes(method: 'mac-cookie'): Promise<{ changed: boolean; profiles: string[] }> {
    this.guardOperation('ensureHotspotLoginByIncludes');
    const current = this.simulatedLoginBy.split(',').filter(Boolean);
    if (current.includes(method)) return { changed: false, profiles: [] };
    this.simulatedLoginBy = [...current, method].join(',');
    return { changed: true, profiles: ['hsprof1'] };
  }
  private simulatedHotspotAddress = '10.5.50.1';
  private simulatedHotspotDnsName: string | null = null;

  setHotspotActive(active: boolean, hotspotAddress = '10.5.50.1', dnsName: string | null = null): void {
    this.simulatedHotspotActive = active;
    this.simulatedHotspotAddress = hotspotAddress;
    this.simulatedHotspotDnsName = dnsName;
  }

  getSimulatedSstpPassword(): string | null {
    return this.simulatedSstpPassword;
  }

  async updateApiUserPassword(username: string, newPassword: string): Promise<void> {
    this.guardOperation('updateApiUserPassword');
    this.state.expectedUsername = username;
    this.state.expectedPassword = newPassword;
  }

  async updateSstpClientPassword(_interfaceName: string, newPassword: string): Promise<void> {
    this.guardOperation('updateSstpClientPassword');
    this.simulatedSstpPassword = newPassword;
  }

  async inspectHotspotConfig(): Promise<MikrotikHotspotInspection> {
    this.guardOperation('inspectHotspotConfig');
    const host = this.simulatedHotspotDnsName || this.simulatedHotspotAddress;
    return {
      hasActiveHotspot: this.simulatedHotspotActive,
      serversCount: this.simulatedHotspotActive ? 1 : 0,
      serverName: this.simulatedHotspotActive ? this.hotspotServerName : null,
      interfaceName: this.simulatedHotspotActive ? 'bridge-hotspot' : null,
      serverProfileName: this.simulatedHotspotActive ? this.hotspotServerProfileName : null,
      htmlDirectory: this.simulatedHotspotActive ? this.hotspotDirectory : null,
      hotspotAddress: this.simulatedHotspotActive ? this.simulatedHotspotAddress : null,
      dnsName: this.simulatedHotspotActive ? this.simulatedHotspotDnsName : null,
      loginBy: this.simulatedHotspotActive ? this.simulatedLoginBy : null,
      recommendedLoginUrl: this.simulatedHotspotActive && host ? `http://${host}/login` : null,
    };
  }
}

/**
 * Fabrique de clients MikroTik simulés en mémoire indexés par routerId.
 */
export class InMemoryMikrotikClientFactory implements IMikrotikClientFactory {
  private simulators = new Map<string, InMemoryMikrotikSimulator>();
  private lastConfigByRouterId = new Map<string, MikrotikClientConnectionConfig>();

  registerSimulator(routerId: string, simulator: InMemoryMikrotikSimulator): void {
    this.simulators.set(routerId, simulator);
  }

  getOrCreateSimulator(
    routerId: string,
    rosVersion: RouterOSVersion = 'v7'
  ): InMemoryMikrotikSimulator {
    let sim = this.simulators.get(routerId);
    if (!sim) {
      sim = new InMemoryMikrotikSimulator({ routerId, rosVersion });
      this.simulators.set(routerId, sim);
    }
    return sim;
  }

  getLastConnectionConfig(routerId: string): MikrotikClientConnectionConfig | undefined {
    return this.lastConfigByRouterId.get(routerId);
  }

  createClient(config: MikrotikClientConnectionConfig): IMikrotikClient {
    this.lastConfigByRouterId.set(config.routerId, {
      ...config,
    });

    const existing = this.simulators.get(config.routerId);
    if (existing) {
      // Rattacher la configuration courante pour la vérification des identifiants déchiffrés
      (existing as any).connectionConfig = config;
      return existing;
    }

    const created = new InMemoryMikrotikSimulator(
      {
        routerId: config.routerId,
        rosVersion: config.expectedRosVersion,
      },
      config
    );
    this.simulators.set(config.routerId, created);
    return created;
  }
}

