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

