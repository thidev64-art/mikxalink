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
  MikrotikCommandRejectedError,
  MikrotikInvalidResponseError,
  MikrotikTimeoutError,
  MikrotikUnreachableError,
  MikrotikUnsupportedVersionError,
} from './mikrotik.errors';
import { RouterOSVersion } from '../../domain/types';

export interface RouterOSRawSentence {
  replyType: '!re' | '!done' | '!trap' | '!fatal';
  attributes: Record<string, string>;
}

/**
 * Transport abstrait de phrases du protocole API binaire RouterOS (ports 8728 / 8729 TLS).
 * Permet d'isoler l'adaptateur RouterOS v6/v7 de toute ouverture de socket TCP directe
 * tant que le tunnel privé WireGuard et l'environnement matériel ne sont pas activés.
 */
export interface IRouterOSBinaryTransport {
  connectAndAuthenticate(config: MikrotikClientConnectionConfig): Promise<void>;
  executeCommand(commandPath: string, params?: Record<string, string | number>): Promise<RouterOSRawSentence[]>;
  close(): Promise<void>;
}

/**
 * Utilitaires de protocole et de normalisation communs à RouterOS v6 (6.43+) et RouterOS v7.
 * Le protocole API binaire MikroTik utilise depuis RouterOS 6.43 le même mécanisme d'authentification
 * en une passe (/login avec =name= et =password=) et les mêmes arbres de commandes /ip/hotspot/*
 * sous RouterOS 6 et RouterOS 7, évitant toute dépendance exclusive à l'API REST de RouterOS 7.1+.
 */
export class RouterOSProtocolCodec {
  /**
   * Extrait et valide la branche majeure RouterOS ('v6' ou 'v7') depuis la chaîne système.
   * Exemples : "6.49.13 (stable)" -> "v6" ; "7.14.2 (stable)" -> "v7".
   */
  static parseRouterOSMajorVersion(rawVersion: string): RouterOSVersion {
    if (!rawVersion || typeof rawVersion !== 'string') {
      throw new MikrotikInvalidResponseError('Chaîne de version RouterOS vide ou absente');
    }
    const trimmed = rawVersion.trim();
    if (trimmed.startsWith('6.')) {
      return 'v6';
    }
    if (trimmed.startsWith('7.')) {
      return 'v7';
    }
    throw new MikrotikUnsupportedVersionError(
      `Version RouterOS "${trimmed}" non prise en charge par TikWiFi (versions supportées : v6 et v7)`
    );
  }

  /**
   * Convertit une durée RouterOS (ex: "1w2d3h4m5s", "02:30:00", "45m10s") en secondes entières.
   */
  static parseRouterOSUptimeToSeconds(uptimeStr: string | null | undefined): number {
    if (!uptimeStr || typeof uptimeStr !== 'string') return 0;
    const trimmed = uptimeStr.trim();
    if (!trimmed || trimmed === '0s') return 0;

    // Format HH:MM:SS
    if (/^\d{1,2}:\d{2}:\d{2}$/.test(trimmed)) {
      const [h, m, s] = trimmed.split(':').map((v) => parseInt(v, 10));
      return h * 3600 + m * 60 + s;
    }

    // Format combiné RouterOS : 1w2d3h4m5s
    const regex = /(?:(\d+)w)?(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/i;
    const match = trimmed.match(regex);
    if (!match || match[0].length === 0) return 0;

    const weeks = parseInt(match[1] || '0', 10);
    const days = parseInt(match[2] || '0', 10);
    const hours = parseInt(match[3] || '0', 10);
    const minutes = parseInt(match[4] || '0', 10);
    const seconds = parseInt(match[5] || '0', 10);

    return weeks * 604800 + days * 86400 + hours * 3600 + minutes * 60 + seconds;
  }

  /**
   * Encode la longueur d'un mot selon la spécification du protocole binaire MikroTik.
   */
  static encodeWordLength(length: number): Buffer {
    if (length < 0x80) {
      return Buffer.from([length]);
    }
    if (length < 0x4000) {
      const val = length | 0x8000;
      return Buffer.from([(val >> 8) & 0xff, val & 0xff]);
    }
    if (length < 0x200000) {
      const val = length | 0xc00000;
      return Buffer.from([(val >> 16) & 0xff, (val >> 8) & 0xff, val & 0xff]);
    }
    const val = length | 0xe0000000;
    return Buffer.from([
      (val >>> 24) & 0xff,
      (val >> 16) & 0xff,
      (val >> 8) & 0xff,
      val & 0xff,
    ]);
  }
}

/**
 * Adaptateur unifié RouterOS v6 / v7 basé sur le protocole API binaire MikroTik.
 *
 * PRÉREQUIS D'EXPLOITATION ET GARDE-FOU DE SÉCURITÉ :
 * 1. Les routeurs MikroTik ne doivent JAMAIS exposer leur port API (8728/8729) sur Internet public.
 * 2. Toute connexion en production doit transiter par un tunnel privé chiffré (WireGuard VPN).
 * 3. Conformément aux directives de la Mission 04.6-C, aucune connexion TCP/TLS réelle n'est
 *    ouverte par défaut : si aucun transport d'exécution n'est injecté, toute tentative d'appel
 *    lève immédiatement une erreur contrôlée sans effectuer d'accès réseau.
 */
export class RouterOSBinaryClientAdapter implements IMikrotikClient {
  constructor(
    private readonly config: MikrotikClientConnectionConfig,
    private readonly transport?: IRouterOSBinaryTransport
  ) {}

  private requireTransport(): IRouterOSBinaryTransport {
    if (!this.transport) {
      throw new MikrotikUnreachableError(
        `Connexion réseau réelle désactivée pour le routeur "${this.config.routerId}" (${this.config.host}:${this.config.port}) : aucun transport WireGuard/RouterOS actif n'est attaché`
      );
    }
    return this.transport;
  }

  private async runWithSession<T>(fn: (transport: IRouterOSBinaryTransport) => Promise<T>): Promise<T> {
    const transport = this.requireTransport();
    try {
      await transport.connectAndAuthenticate(this.config);
      return await fn(transport);
    } catch (err: any) {
      if (
        err instanceof MikrotikAuthenticationError ||
        err instanceof MikrotikUnreachableError ||
        err instanceof MikrotikTimeoutError ||
        err instanceof MikrotikCommandRejectedError ||
        err instanceof MikrotikInvalidResponseError ||
        err instanceof MikrotikUnsupportedVersionError
      ) {
        throw err;
      }
      const msg = String(err?.message || '');
      if (msg.toLowerCase().includes('timeout') || err?.code === 'ETIMEDOUT') {
        throw new MikrotikTimeoutError(`Délai dépassé vers ${this.config.host}:${this.config.port}`);
      }
      if (msg.toLowerCase().includes('cannot log in') || msg.toLowerCase().includes('invalid user')) {
        throw new MikrotikAuthenticationError(`Authentification refusée sur ${this.config.host}`);
      }
      throw new MikrotikUnreachableError(
        `Impossible de joindre le routeur ${this.config.host}:${this.config.port}`
      );
    } finally {
      try {
        await transport.close();
      } catch {
        // Ignorer les erreurs de fermeture de transport
      }
    }
  }

  private extractRecords(sentences: RouterOSRawSentence[]): Record<string, string>[] {
    if (!Array.isArray(sentences) || sentences.length === 0) {
      throw new MikrotikInvalidResponseError('Aucune phrase RouterOS reçue');
    }
    const trap = sentences.find((s) => s.replyType === '!trap' || s.replyType === '!fatal');
    if (trap) {
      throw new MikrotikCommandRejectedError(
        trap.attributes.message || 'Commande rejetée par RouterOS (!trap)'
      );
    }
    return sentences.filter((s) => s.replyType === '!re').map((s) => s.attributes);
  }

  async testConnection(): Promise<MikrotikConnectionTestResult> {
    const start = Date.now();
    return this.runWithSession(async (transport) => {
      const identitySentences = await transport.executeCommand('/system/identity/print');
      const identityRows = this.extractRecords(identitySentences);
      const identity = identityRows[0]?.name || this.config.routerId;

      const resourceSentences = await transport.executeCommand('/system/resource/print');
      const resourceRows = this.extractRecords(resourceSentences);
      const res = resourceRows[0];
      if (!res || !res.version) {
        throw new MikrotikInvalidResponseError(
          'Réponse /system/resource/print invalide : champ "version" manquant'
        );
      }

      const rosMajorVersion = RouterOSProtocolCodec.parseRouterOSMajorVersion(res.version);
      const uptimeSeconds = RouterOSProtocolCodec.parseRouterOSUptimeToSeconds(res.uptime);
      const latencyMs = Math.max(1, Date.now() - start);

      return {
        connected: true,
        identity,
        rawVersion: res.version,
        rosMajorVersion,
        model: res['board-name'] || res.platform || null,
        uptimeSeconds,
        latencyMs,
        testedAt: new Date(),
      };
    });
  }

  async getSystemIdentity(): Promise<MikrotikSystemIdentity> {
    return this.runWithSession(async (transport) => {
      const sentences = await transport.executeCommand('/system/identity/print');
      const rows = this.extractRecords(sentences);
      if (!rows[0]?.name) {
        throw new MikrotikInvalidResponseError('Identité système RouterOS absente');
      }
      return { name: rows[0].name };
    });
  }

  async getRouterOSVersion(): Promise<MikrotikVersionInfo> {
    return this.runWithSession(async (transport) => {
      const sentences = await transport.executeCommand('/system/resource/print');
      const rows = this.extractRecords(sentences);
      const res = rows[0];
      if (!res || !res.version) {
        throw new MikrotikInvalidResponseError('Version RouterOS absente dans /system/resource/print');
      }
      const majorVersion = RouterOSProtocolCodec.parseRouterOSMajorVersion(res.version);
      return {
        rawVersion: res.version,
        majorVersion,
        boardName: res['board-name'] || null,
        architectureName: res['architecture-name'] || null,
        uptimeSeconds: RouterOSProtocolCodec.parseRouterOSUptimeToSeconds(res.uptime),
      };
    });
  }

  async listHotspotProfiles(): Promise<MikrotikHotspotProfile[]> {
    return this.runWithSession(async (transport) => {
      const sentences = await transport.executeCommand('/ip/hotspot/user/profile/print');
      const rows = this.extractRecords(sentences);
      return rows.map((r) => ({
        id: r['.id'] || '',
        name: r.name || '',
        sharedUsers: parseInt(r['shared-users'] || '1', 10) || 1,
        rateLimit: r['rate-limit'] || null,
        sessionTimeout: r['session-timeout'] || null,
        keepaliveTimeout: r['keepalive-timeout'] || null,
        statusAutorefresh: r['status-autorefresh'] || null,
        onLoginScript: r['on-login'] || null,
        onLogoutScript: r['on-logout'] || null,
      }));
    });
  }

  async createHotspotProfile(
    profile: CreateMikrotikHotspotProfileInput
  ): Promise<MikrotikHotspotProfile> {
    return this.runWithSession(async (transport) => {
      const params: Record<string, string | number> = {
        name: profile.name,
        'shared-users': profile.sharedUsers ?? 1,
      };
      if (profile.rateLimit) params['rate-limit'] = profile.rateLimit;
      if (profile.sessionTimeout) params['session-timeout'] = profile.sessionTimeout;
      if (profile.keepaliveTimeout) params['keepalive-timeout'] = profile.keepaliveTimeout;
      if (profile.statusAutorefresh) params['status-autorefresh'] = profile.statusAutorefresh;
      if (profile.onLoginScript) params['on-login'] = profile.onLoginScript;
      if (profile.onLogoutScript) params['on-logout'] = profile.onLogoutScript;

      const sentences = await transport.executeCommand('/ip/hotspot/user/profile/add', params);
      this.extractRecords(sentences);
      const doneSentence = sentences.find((s) => s.replyType === '!done');
      const id = doneSentence?.attributes?.ret || '*1';

      return {
        id,
        name: profile.name,
        sharedUsers: profile.sharedUsers ?? 1,
        rateLimit: profile.rateLimit ?? null,
        sessionTimeout: profile.sessionTimeout ?? null,
        keepaliveTimeout: profile.keepaliveTimeout ?? null,
        statusAutorefresh: profile.statusAutorefresh ?? null,
        onLoginScript: profile.onLoginScript ?? null,
        onLogoutScript: profile.onLogoutScript ?? null,
      };
    });
  }

  async updateHotspotProfile(
    name: string,
    update: UpdateMikrotikHotspotProfileInput
  ): Promise<MikrotikHotspotProfile> {
    return this.runWithSession(async (transport) => {
      const params: Record<string, string | number> = { numbers: name };
      if (update.sharedUsers !== undefined) params['shared-users'] = update.sharedUsers;
      if (update.rateLimit !== undefined && update.rateLimit !== null) {
        params['rate-limit'] = update.rateLimit;
      }
      if (update.sessionTimeout !== undefined && update.sessionTimeout !== null) {
        params['session-timeout'] = update.sessionTimeout;
      }
      if (update.onLoginScript !== undefined && update.onLoginScript !== null) {
        params['on-login'] = update.onLoginScript;
      }
      if (update.onLogoutScript !== undefined && update.onLogoutScript !== null) {
        params['on-logout'] = update.onLogoutScript;
      }

      const sentences = await transport.executeCommand('/ip/hotspot/user/profile/set', params);
      this.extractRecords(sentences);

      const listSentences = await transport.executeCommand('/ip/hotspot/user/profile/print', {
        '?name': name,
      });
      const rows = this.extractRecords(listSentences);
      const r = rows[0];
      if (!r) {
        throw new MikrotikCommandRejectedError(`Profil Hotspot introuvable après mise à jour (${name})`);
      }

      return {
        id: r['.id'] || '*1',
        name: r.name || name,
        sharedUsers: parseInt(r['shared-users'] || '1', 10) || 1,
        rateLimit: r['rate-limit'] || null,
        sessionTimeout: r['session-timeout'] || null,
        keepaliveTimeout: r['keepalive-timeout'] || null,
        statusAutorefresh: r['status-autorefresh'] || null,
        onLoginScript: r['on-login'] || null,
        onLogoutScript: r['on-logout'] || null,
      };
    });
  }

  async listHotspotUsers(): Promise<MikrotikHotspotUser[]> {
    return this.runWithSession(async (transport) => {
      const sentences = await transport.executeCommand('/ip/hotspot/user/print');
      const rows = this.extractRecords(sentences);
      return rows.map((r) => ({
        id: r['.id'] || '',
        name: r.name || '',
        profile: r.profile || 'default',
        limitUptime: r['limit-uptime'] || null,
        limitBytesTotal: r['limit-bytes-total'] ? parseInt(r['limit-bytes-total'], 10) : null,
        macAddress: r['mac-address'] || null,
        comment: r.comment || null,
        disabled: r.disabled === 'true' || r.disabled === 'yes',
        uptimeSeconds: RouterOSProtocolCodec.parseRouterOSUptimeToSeconds(r.uptime),
        bytesIn: parseInt(r['bytes-in'] || '0', 10) || 0,
        bytesOut: parseInt(r['bytes-out'] || '0', 10) || 0,
      }));
    });
  }

  async createHotspotUser(user: CreateMikrotikHotspotUserInput): Promise<MikrotikHotspotUser> {
    return this.runWithSession(async (transport) => {
      const params: Record<string, string | number> = {
        name: user.name,
        password: user.password,
        profile: user.profile,
        disabled: user.disabled ? 'yes' : 'no',
      };
      if (user.limitUptime) params['limit-uptime'] = user.limitUptime;
      if (user.limitBytesTotal) params['limit-bytes-total'] = user.limitBytesTotal;
      if (user.macAddress) params['mac-address'] = user.macAddress;
      if (user.comment) params.comment = user.comment;

      const sentences = await transport.executeCommand('/ip/hotspot/user/add', params);
      this.extractRecords(sentences);
      const doneSentence = sentences.find((s) => s.replyType === '!done');
      const id = doneSentence?.attributes?.ret || '*1';

      return {
        id,
        name: user.name,
        profile: user.profile,
        limitUptime: user.limitUptime ?? null,
        limitBytesTotal: user.limitBytesTotal ?? null,
        macAddress: user.macAddress ?? null,
        comment: user.comment ?? null,
        disabled: Boolean(user.disabled),
        uptimeSeconds: 0,
        bytesIn: 0,
        bytesOut: 0,
      };
    });
  }

  private async disconnectUserActiveSessions(
    transport: IRouterOSBinaryTransport,
    username: string
  ): Promise<void> {
    const activeSentences = await transport.executeCommand('/ip/hotspot/active/print');
    const activeRows = this.extractRecords(activeSentences);
    const userSessions = activeRows.filter((r) => r.user === username);

    for (const session of userSessions) {
      const sessionId = session['.id'];
      if (sessionId) {
        try {
          const removeSentences = await transport.executeCommand('/ip/hotspot/active/remove', {
            numbers: sessionId,
          });
          this.extractRecords(removeSentences);
        } catch (removeErr: any) {
          // Si la session est déjà terminée entre-temps (no such item), ignorer proprement
          if (
            removeErr instanceof MikrotikCommandRejectedError &&
            typeof removeErr.message === 'string' &&
            removeErr.message.includes('no such item')
          ) {
            // Session déjà terminée
          } else {
            throw removeErr;
          }
        }
      }
    }
  }

  async disableHotspotUser(username: string): Promise<void> {
    return this.runWithSession(async (transport) => {
      // 1. Désactiver l'utilisateur Hotspot
      const sentences = await transport.executeCommand('/ip/hotspot/user/set', {
        numbers: username,
        disabled: 'yes',
      });
      this.extractRecords(sentences);

      // 2. Déconnecter immédiatement toute session active correspondante dans /ip/hotspot/active
      await this.disconnectUserActiveSessions(transport, username);
    });
  }

  async removeHotspotUser(username: string): Promise<void> {
    return this.runWithSession(async (transport) => {
      // 1. Déconnecter d'abord toute session active correspondante
      await this.disconnectUserActiveSessions(transport, username);

      // 2. Supprimer l'utilisateur Hotspot
      const sentences = await transport.executeCommand('/ip/hotspot/user/remove', {
        numbers: username,
      });
      this.extractRecords(sentences);
    });
  }

  async listActiveHotspotSessions(): Promise<MikrotikActiveSession[]> {
    return this.runWithSession(async (transport) => {
      const sentences = await transport.executeCommand('/ip/hotspot/active/print');
      const rows = this.extractRecords(sentences);
      return rows.map((r) => ({
        id: r['.id'] || '',
        user: r.user || '',
        address: r.address || '',
        macAddress: r['mac-address'] || '',
        uptimeSeconds: RouterOSProtocolCodec.parseRouterOSUptimeToSeconds(r.uptime),
        sessionTimeLeftSeconds: r['session-time-left']
          ? RouterOSProtocolCodec.parseRouterOSUptimeToSeconds(r['session-time-left'])
          : null,
        bytesIn: parseInt(r['bytes-in'] || '0', 10) || 0,
        bytesOut: parseInt(r['bytes-out'] || '0', 10) || 0,
        loginBy: r['login-by'] || null,
      }));
    });
  }
}

/**
 * Fabrique de clients MikroTik RouterOS v6/v7 pour l'environnement de production.
 * Instancie à la demande les adaptateurs réels sans stocker d'identifiants déchiffrés en mémoire.
 */
export class RouterOSBinaryClientFactory implements IMikrotikClientFactory {
  createClient(config: MikrotikClientConnectionConfig): IMikrotikClient {
    return new RouterOSBinaryClientAdapter(config);
  }
}

