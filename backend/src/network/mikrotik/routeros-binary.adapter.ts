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
  MikrotikCommandRejectedError,
  MikrotikInvalidResponseError,
  MikrotikTimeoutError,
  MikrotikUnreachableError,
  MikrotikUnsupportedVersionError,
} from './mikrotik.errors';
import { RouterOSVersion } from '../../domain/types';
import { NodeNetRouterOSTransport } from './node-net-routeros.transport';
import { MikrotikFtpTransport } from './mikrotik-ftp.transport';
import {
  ROUTEROS_V6_API_CONTENT_LIMIT_BYTES,
  DEFAULT_MAX_HOTSPOT_FILE_SIZE_BYTES,
  normalizeHotspotDirectoryName,
  validateAndResolveHotspotPath,
  isEntryInsideHotspotDirectory,
  classifyHotspotFile,
  getMaxAllowedSizeForHotspotFile,
} from './hotspot-file.utils';
import { AppError, BadRequestError, ForbiddenError, NotFoundError } from '../../errors/AppError';

export interface RouterOSRawSentence {
  replyType: '!re' | '!done' | '!trap' | '!fatal';
  attributes: Record<string, string>;
  rawAttributes?: Record<string, Buffer>;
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
  /** Lecture de fichier déléguée au relais mTLS (FTP dans le tunnel SSTP), si le transport le permet. */
  readFileViaRelay?(
    routerId: string,
    filePath: string,
    credentials: { username: string; password: string },
    maxSizeBytes: number
  ): Promise<Buffer>;
  /** Écriture de fichier déléguée au relais mTLS (FTP dans le tunnel SSTP), si le transport le permet. */
  writeFileViaRelay?(
    routerId: string,
    filePath: string,
    credentials: { username: string; password: string },
    content: Buffer
  ): Promise<void>;
  /** Lecture groupée (une session FTP du relais pour plusieurs fichiers). */
  readFilesViaRelay?(
    routerId: string,
    filePaths: string[],
    credentials: { username: string; password: string },
    maxSizeBytes: number,
    onFile?: (path: string) => void
  ): Promise<Map<string, Buffer | null>>;
  /** Écriture groupée (une session FTP du relais pour plusieurs fichiers). */
  writeFilesViaRelay?(
    routerId: string,
    files: Array<{ path: string; content: Buffer }>,
    credentials: { username: string; password: string },
    onFile?: (path: string) => void
  ): Promise<void>;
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
   * Convertit une durée RouterOS (ex: "1w2d3h4m5s", "10:00:00", "24:00:00", "1d00:00:00", "1d 04:22:15", "45m10s")
   * en secondes entières.
   */
  static parseRouterOSUptimeToSeconds(uptimeStr: string | null | undefined): number {
    if (!uptimeStr || typeof uptimeStr !== 'string') return 0;
    const trimmed = uptimeStr.trim();
    if (!trimmed || trimmed === '0s') return 0;

    // Format HH:MM:SS ou [Xw][Xd]HH:MM:SS (ex: "10:00:00", "24:00:00", "1d00:00:00", "1d 04:22:15", "1w2d03:04:05")
    const colonMatch = trimmed.match(
      /^(?:(\d+)w\s*)?(?:(\d+)d\s*)?(\d{1,2}):([0-5]\d):([0-5]\d)$/i
    );
    if (colonMatch) {
      const weeks = parseInt(colonMatch[1] || '0', 10);
      const days = parseInt(colonMatch[2] || '0', 10);
      const h = parseInt(colonMatch[3], 10);
      const m = parseInt(colonMatch[4], 10);
      const s = parseInt(colonMatch[5], 10);
      if ((colonMatch[1] !== undefined || colonMatch[2] !== undefined) && h >= 24) {
        return 0;
      }
      return weeks * 604800 + days * 86400 + h * 3600 + m * 60 + s;
    }

    // Format combiné RouterOS strict : 1w2d3h4m5s (ancré de bout en bout)
    const unitMatch = trimmed.match(/^(?:(\d+)w)?(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i);
    if (!unitMatch || unitMatch[0].length === 0) return 0;

    const weeks = parseInt(unitMatch[1] || '0', 10);
    const days = parseInt(unitMatch[2] || '0', 10);
    const hours = parseInt(unitMatch[3] || '0', 10);
    const minutes = parseInt(unitMatch[4] || '0', 10);
    const seconds = parseInt(unitMatch[5] || '0', 10);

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

  /**
   * Contenus lus d'avance en une seule session FTP (prefetchHotspotFiles), par chemin complet routeur.
   * readHotspotFile s'en sert si la taille listée par le routeur correspond exactement ; sinon lecture normale.
   */
  private readonly prefetched = new Map<string, Buffer>();

  /** Le relais déployé ne connaît pas les lots : ne plus réessayer pendant la vie de ce client. */
  private relayBatchUnsupported = false;

  private canBatchViaRelay(): boolean {
    return (
      !this.relayBatchUnsupported &&
      !this.isDirectFtpAllowed() &&
      typeof this.transport?.readFilesViaRelay === 'function' &&
      typeof this.transport?.writeFilesViaRelay === 'function'
    );
  }

  /**
   * Lit d'avance, en une seule session FTP du relais, les fichiers que l'API RouterOS v6 ne peut pas
   * renvoyer (plus de 4 095 octets). Sans effet si le relais ne gère pas les lots : chaque fichier
   * sera alors lu individuellement, comme avant.
   */
  async prefetchHotspotFiles(
    entries: Array<{ relativePath: string; sizeBytes: number }>,
    options: { hotspotDirectory: string; maxSizeBytes?: number; onFile?: (relativePath: string) => void }
  ): Promise<number> {
    if (!this.canBatchViaRelay()) return 0;
    const dir = normalizeHotspotDirectoryName(options.hotspotDirectory);
    const wanted = entries
      .filter((e) => e.sizeBytes > ROUTEROS_V6_API_CONTENT_LIMIT_BYTES)
      .map((e) => ({ rel: e.relativePath, full: validateAndResolveHotspotPath(dir, e.relativePath).fullRouterPath }));
    if (!wanted.length) return 0;
    const relByFull = new Map(wanted.map((w) => [w.full, w.rel]));
    try {
      const result = await this.transport!.readFilesViaRelay!(
        this.config.routerId,
        wanted.map((w) => w.full),
        { username: this.config.username, password: this.config.password },
        options.maxSizeBytes ?? DEFAULT_MAX_HOTSPOT_FILE_SIZE_BYTES,
        (full) => options.onFile?.(relByFull.get(full) ?? full)
      );
      let count = 0;
      for (const [full, content] of result) {
        if (content) {
          this.prefetched.set(full, content);
          count++;
        }
      }
      return count;
    } catch (err) {
      if ((err as Error)?.name === 'RelayBatchUnsupportedError') this.relayBatchUnsupported = true;
      // Repli silencieux : lecture fichier par fichier
      return 0;
    }
  }

  /**
   * Écrit plusieurs fichiers en une seule session FTP du relais. onFile est appelé pour chaque fichier
   * confirmé par le routeur. Si le relais ne gère pas les lots, écrit fichier par fichier (comportement d'origine).
   */
  async writeHotspotFiles(
    files: Array<{ relativePath: string; contentBuffer: Buffer; maxSizeBytes?: number }>,
    options: { hotspotDirectory: string; onFile?: (result: MikrotikHotspotWriteResult) => void }
  ): Promise<MikrotikHotspotWriteResult[]> {
    const dir = normalizeHotspotDirectoryName(options.hotspotDirectory);
    const prepared = files.map((f) => {
      const resolved = validateAndResolveHotspotPath(dir, f.relativePath);
      const classified = classifyHotspotFile(resolved.baseName, 'file');
      if (!classified.isAllowedResource) {
        throw new ForbiddenError(
          `Accès refusé : le fichier "${resolved.relativePath}" n'est pas une ressource de portail captif autorisée`
        );
      }
      const max = f.maxSizeBytes ?? getMaxAllowedSizeForHotspotFile(classified);
      if (f.contentBuffer.length > max) {
        throw new BadRequestError(
          `Le fichier "${resolved.relativePath}" (${f.contentBuffer.length} octets) dépasse la taille maximale autorisée (${max} octets)`
        );
      }
      const result: MikrotikHotspotWriteResult = {
        name: resolved.fullRouterPath,
        relativePath: resolved.relativePath,
        sizeBytes: f.contentBuffer.length,
        sha256: crypto.createHash('sha256').update(f.contentBuffer).digest('hex'),
        transportUsed: 'ftp',
      };
      return { result, content: f.contentBuffer, maxSizeBytes: f.maxSizeBytes };
    });

    const confirmed = new Set<string>();
    if (this.canBatchViaRelay() && prepared.length > 1) {
      const byFull = new Map(prepared.map((p) => [p.result.name, p.result]));
      try {
        await this.transport!.writeFilesViaRelay!(
          this.config.routerId,
          prepared.map((p) => ({ path: p.result.name, content: p.content })),
          { username: this.config.username, password: this.config.password },
          (full) => {
            this.prefetched.delete(full);
            confirmed.add(full);
            const r = byFull.get(full);
            if (r) options.onFile?.(r);
          }
        );
        return prepared.map((p) => p.result);
      } catch (err) {
        if ((err as Error)?.name === 'RelayBatchUnsupportedError') this.relayBatchUnsupported = true;
        // Sinon (FTP refusé, liaison coupée…) : les fichiers non confirmés repassent par l'envoi fichier
        // par fichier, qui garde ses replis (API RouterOS pour les petits textes) et ses messages clairs.
      }
    }

    const results: MikrotikHotspotWriteResult[] = prepared.filter((p) => confirmed.has(p.result.name)).map((p) => p.result);
    for (const p of prepared) {
      if (confirmed.has(p.result.name)) continue;
      const r = await this.writeHotspotFile(p.result.relativePath, p.content, {
        hotspotDirectory: dir,
        maxSizeBytes: p.maxSizeBytes,
      });
      options.onFile?.(r);
      results.push(r);
    }
    return results;
  }

  /** Vrai pendant withSharedSession : les appels réutilisent la même session au lieu d'en rouvrir une. */
  private sharedSessionActive = false;

  /**
   * Exécute plusieurs opérations dans UNE seule session RouterOS (une connexion, une authentification).
   * Indispensable à travers le tunnel : chaque session coûte plusieurs allers-retours (≈ 400 ms chacun
   * via Starlink), soit 8 min 30 pour récupérer 77 fichiers avec une session par fichier.
   * Si la liaison tombe en cours de route, l'appel suivant rouvre automatiquement la session.
   */
  async withSharedSession<T>(fn: () => Promise<T>): Promise<T> {
    if (this.sharedSessionActive) {
      return fn();
    }
    this.sharedSessionActive = true;
    try {
      return await fn();
    } finally {
      this.sharedSessionActive = false;
      try {
        await this.transport?.close();
      } catch {
        // Ignorer les erreurs de fermeture de transport
      }
    }
  }

  private async runWithSession<T>(fn: (transport: IRouterOSBinaryTransport) => Promise<T>): Promise<T> {
    const transport = this.requireTransport();
    try {
      await transport.connectAndAuthenticate(this.config);
      return await fn(transport);
    } catch (err: any) {
      // Session partagée : après une coupure ou un délai dépassé, repartir d'une session neuve à l'appel suivant
      if (
        this.sharedSessionActive &&
        (err instanceof MikrotikUnreachableError ||
          err instanceof MikrotikTimeoutError ||
          err instanceof MikrotikInvalidResponseError)
      ) {
        try {
          await transport.close();
        } catch {
          // ignorer
        }
      }
      if (
        err instanceof MikrotikAuthenticationError ||
        err instanceof MikrotikUnreachableError ||
        err instanceof MikrotikTimeoutError ||
        err instanceof MikrotikCommandRejectedError ||
        err instanceof MikrotikInvalidResponseError ||
        err instanceof MikrotikUnsupportedVersionError ||
        // Erreurs métier déjà explicites (fichier introuvable, consigne à l'utilisateur…) : ne pas les
        // déguiser en « Impossible de joindre le routeur », le routeur a bien répondu.
        err instanceof AppError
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
        `Impossible de joindre le routeur ${this.config.host}:${this.config.port} : ${err?.message || String(err)}`
      );
    } finally {
      if (!this.sharedSessionActive) {
        try {
          await transport.close();
        } catch {
          // Ignorer les erreurs de fermeture de transport
        }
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

      const cpuLoad = res['cpu-load'] !== undefined ? parseInt(res['cpu-load'], 10) : null;
      const freeMemoryBytes = res['free-memory'] !== undefined ? parseInt(res['free-memory'], 10) : null;
      const totalMemoryBytes = res['total-memory'] !== undefined ? parseInt(res['total-memory'], 10) : null;
      const freeHddSpaceBytes = res['free-hdd-space'] !== undefined ? parseInt(res['free-hdd-space'], 10) : null;
      const architecture = res['architecture-name'] || null;

      return {
        connected: true,
        identity,
        rawVersion: res.version,
        rosMajorVersion,
        model: res['board-name'] || res.platform || null,
        uptimeSeconds,
        latencyMs,
        testedAt: new Date(),
        cpuLoad: Number.isNaN(cpuLoad) ? null : cpuLoad,
        freeMemoryBytes: Number.isNaN(freeMemoryBytes) ? null : freeMemoryBytes,
        totalMemoryBytes: Number.isNaN(totalMemoryBytes) ? null : totalMemoryBytes,
        freeHddSpaceBytes: Number.isNaN(freeHddSpaceBytes) ? null : freeHddSpaceBytes,
        architecture,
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
        addMacCookie: r['add-mac-cookie'] === 'true' || r['add-mac-cookie'] === 'yes',
        macCookieTimeout: r['mac-cookie-timeout'] || null,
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
      if (profile.addMacCookie !== undefined) params['add-mac-cookie'] = profile.addMacCookie ? 'yes' : 'no';
      if (profile.macCookieTimeout) params['mac-cookie-timeout'] = profile.macCookieTimeout;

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
      // Compatibilité RouterOS v6 et v7 : résolution préalable éventuelle du .id interne via ?name
      let targetIdentifier = name;
      try {
        const lookupSentences = await transport.executeCommand('/ip/hotspot/user/profile/print', {
          '?name': name,
        });
        const lookupRows = this.extractRecords(lookupSentences);
        if (lookupRows[0]?.['.id']) {
          targetIdentifier = lookupRows[0]['.id'];
        }
      } catch {
        // Fallback sur le nom du profil si le transport simulé/personnalisé attend numbers: name
        targetIdentifier = name;
      }

      const params: Record<string, string | number> = { numbers: targetIdentifier };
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
      if (update.addMacCookie !== undefined) params['add-mac-cookie'] = update.addMacCookie ? 'yes' : 'no';
      if (update.macCookieTimeout) params['mac-cookie-timeout'] = update.macCookieTimeout;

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
        addMacCookie: r['add-mac-cookie'] === 'true' || r['add-mac-cookie'] === 'yes',
        macCookieTimeout: r['mac-cookie-timeout'] || null,
      };
    });
  }

  async ensureHotspotLoginByIncludes(method: 'mac-cookie'): Promise<{ changed: boolean; profiles: string[] }> {
    return this.runWithSession(async (transport) => {
      const servers = this.extractRecords(await transport.executeCommand('/ip/hotspot/print'));
      const usedProfiles = new Set(
        servers.filter((s) => s.disabled !== 'true').map((s) => s.profile).filter(Boolean) as string[]
      );
      const profiles = this.extractRecords(await transport.executeCommand('/ip/hotspot/profile/print'));
      const changedProfiles: string[] = [];
      for (const p of profiles) {
        if (!p.name || !usedProfiles.has(p.name) || !p['.id']) continue;
        const current = (p['login-by'] || '').split(',').map((x) => x.trim()).filter(Boolean);
        if (current.includes(method)) continue;
        const next = [...current, method].join(',');
        this.extractRecords(
          await transport.executeCommand('/ip/hotspot/profile/set', { numbers: p['.id'], 'login-by': next })
        );
        changedProfiles.push(p.name);
      }
      return { changed: changedProfiles.length > 0, profiles: changedProfiles };
    });
  }

  async listHotspotUsersWithPasswords(): Promise<Array<MikrotikHotspotUser & { password: string }>> {
    return this.runWithSession(async (transport) => {
      const rows = this.extractRecords(await transport.executeCommand('/ip/hotspot/user/print'));
      return rows.map((r) => ({
        id: r['.id'] || '',
        name: r.name || '',
        password: r.password || '',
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

  async getRouterClock(): Promise<{ date: string; time: string }> {
    return this.runWithSession(async (transport) => {
      const rows = this.extractRecords(await transport.executeCommand('/system/clock/print'));
      return { date: rows[0]?.date || '', time: rows[0]?.time || '' };
    });
  }

  async findHotspotHostByMac(
    macAddress: string
  ): Promise<{ macAddress: string; address: string; authorized: boolean } | null> {
    return this.runWithSession(async (transport) => {
      const rows = this.extractRecords(
        await transport.executeCommand('/ip/hotspot/host/print', { '?mac-address': macAddress })
      );
      const r = rows.find((x) => (x['mac-address'] || '').toUpperCase() === macAddress.toUpperCase());
      if (!r) return null;
      return {
        macAddress: (r['mac-address'] || '').toUpperCase(),
        address: r.address || '',
        authorized: r.authorized === 'true' || r.authorized === 'yes',
      };
    });
  }

  async loginHotspotDevice(input: {
    username: string;
    password: string;
    macAddress: string;
    ipAddress: string;
  }): Promise<void> {
    return this.runWithSession(async (transport) => {
      this.extractRecords(
        await transport.executeCommand('/ip/hotspot/active/login', {
          user: input.username,
          password: input.password,
          'mac-address': input.macAddress,
          ip: input.ipAddress,
        })
      );
    });
  }

  async findHotspotUserByName(name: string): Promise<MikrotikHotspotUser | null> {
    return this.runWithSession(async (transport) => {
      // Requête filtrée côté routeur : instantanée même avec des milliers de tickets (Mikhmon).
      const rows = this.extractRecords(
        await transport.executeCommand('/ip/hotspot/user/print', { '?name': name })
      );
      const r = rows.find((x) => x.name === name);
      return r ? this.mapHotspotUserRow(r) : null;
    });
  }

  private mapHotspotUserRow(r: Record<string, string>): MikrotikHotspotUser {
    return {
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
    };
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

  async enableHotspotUser(username: string): Promise<void> {
    return this.runWithSession(async (transport) => {
      const sentences = await transport.executeCommand('/ip/hotspot/user/set', {
        numbers: username,
        disabled: 'no',
      });
      this.extractRecords(sentences);
    });
  }

  async disconnectHotspotSession(sessionId: string): Promise<void> {
    const cleanId = sessionId.trim();
    if (!cleanId) {
      throw new Error('Identifiant de session Hotspot requis');
    }
    return this.runWithSession(async (transport) => {
      const sentences = await transport.executeCommand('/ip/hotspot/active/remove', {
        '.id': cleanId,
      });
      this.extractRecords(sentences);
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

  async listNetworkInterfaces(): Promise<MikrotikNetworkInterface[]> {
    return this.runWithSession(async (transport) => {
      const sentences = await transport.executeCommand('/interface/print');
      const rows = this.extractRecords(sentences);
      return rows.map((r) => ({
        id: r['.id'] || '',
        name: r.name || '',
        type: r.type || 'unknown',
        macAddress: r['mac-address'] || null,
        mtu: parseInt(r.mtu || '1500', 10) || 1500,
        running: r.running === 'true' || r.running === 'yes',
        disabled: r.disabled === 'true' || r.disabled === 'yes',
        comment: r.comment || null,
        rxBytes: parseInt(r['rx-byte'] || '0', 10) || 0,
        txBytes: parseInt(r['tx-byte'] || '0', 10) || 0,
        rxPackets: parseInt(r['rx-packet'] || '0', 10) || 0,
        txPackets: parseInt(r['tx-packet'] || '0', 10) || 0,
      }));
    });
  }

  async getInterfaceTraffic(interfaceName: string): Promise<MikrotikInterfaceTraffic> {
    return this.runWithSession(async (transport) => {
      const sentences = await transport.executeCommand('/interface/monitor-traffic', {
        interface: interfaceName,
        once: '',
      });
      const rows = this.extractRecords(sentences);
      const r = rows[0] || {};
      return {
        interfaceName,
        rxBitsPerSecond: parseInt(r['rx-bits-per-second'] || '0', 10) || 0,
        txBitsPerSecond: parseInt(r['tx-bits-per-second'] || '0', 10) || 0,
        rxPacketsPerSecond: parseInt(r['rx-packets-per-second'] || '0', 10) || 0,
        txPacketsPerSecond: parseInt(r['tx-packets-per-second'] || '0', 10) || 0,
        measuredAt: new Date(),
      };
    });
  }

  async getSystemResources(): Promise<MikrotikSystemResources> {
    return this.runWithSession(async (transport) => {
      const idSentences = await transport.executeCommand('/system/identity/print');
      const idRows = this.extractRecords(idSentences);
      const identity = idRows[0]?.name || this.config.routerId;

      const resSentences = await transport.executeCommand('/system/resource/print');
      const resRows = this.extractRecords(resSentences);
      const res = resRows[0] || {};

      const version = res.version || 'unknown';
      const rosMajorVersion = RouterOSProtocolCodec.parseRouterOSMajorVersion(version);
      const boardName = res['board-name'] || res.platform || 'MikroTik RouterBOARD';
      const architecture = res['architecture-name'] || 'unknown';

      const cpuLoad = parseInt(res['cpu-load'] || '0', 10) || 0;
      const cpuCount = parseInt(res['cpu-count'] || '1', 10) || 1;
      const cpuFrequencyMHz = parseInt(res['cpu-frequency'] || '0', 10) || 0;

      const totalMemoryBytes = parseInt(res['total-memory'] || '0', 10) || 0;
      const freeMemoryBytes = parseInt(res['free-memory'] || '0', 10) || 0;
      const usedMemoryBytes = Math.max(0, totalMemoryBytes - freeMemoryBytes);
      const memoryUsagePercent =
        totalMemoryBytes > 0 ? Math.round((usedMemoryBytes / totalMemoryBytes) * 100) : 0;

      const totalHddBytes = res['total-hdd-space'] ? parseInt(res['total-hdd-space'], 10) : null;
      const freeHddBytes = res['free-hdd-space'] ? parseInt(res['free-hdd-space'], 10) : null;
      const usedHddBytes =
        totalHddBytes !== null && freeHddBytes !== null
          ? Math.max(0, totalHddBytes - freeHddBytes)
          : null;
      const hddUsagePercent =
        totalHddBytes && totalHddBytes > 0 && usedHddBytes !== null
          ? Math.round((usedHddBytes / totalHddBytes) * 100)
          : null;

      const uptimeSeconds = RouterOSProtocolCodec.parseRouterOSUptimeToSeconds(res.uptime);

      return {
        identity,
        boardName,
        model: boardName,
        version,
        rosMajorVersion,
        architecture,
        cpuLoad,
        cpuCount,
        cpuFrequencyMHz,
        totalMemoryBytes,
        freeMemoryBytes,
        usedMemoryBytes,
        memoryUsagePercent,
        totalHddBytes,
        freeHddBytes,
        usedHddBytes,
        hddUsagePercent,
        uptimeSeconds,
        uptimeFormatted: res.uptime || '0s',
        lastSeenAt: new Date(),
      };
    });
  }

  async getLiveMonitoringOverview(): Promise<MikrotikLiveMonitoringOverview> {
    return this.runWithSession(async (transport) => {
      // 1. Identité système
      const idSentences = await transport.executeCommand('/system/identity/print');
      const identity = this.extractRecords(idSentences)[0]?.name || this.config.routerId;

      // 2. Ressources matérielles
      const resSentences = await transport.executeCommand('/system/resource/print');
      const res = this.extractRecords(resSentences)[0] || {};
      const version = res.version || 'unknown';
      const rosMajorVersion = RouterOSProtocolCodec.parseRouterOSMajorVersion(version);
      const boardName = res['board-name'] || res.platform || 'MikroTik RouterBOARD';
      const architecture = res['architecture-name'] || 'unknown';

      const cpuLoad = parseInt(res['cpu-load'] || '0', 10) || 0;
      const cpuCount = parseInt(res['cpu-count'] || '1', 10) || 1;
      const cpuFrequencyMHz = parseInt(res['cpu-frequency'] || '0', 10) || 0;

      const totalMemoryBytes = parseInt(res['total-memory'] || '0', 10) || 0;
      const freeMemoryBytes = parseInt(res['free-memory'] || '0', 10) || 0;
      const usedMemoryBytes = Math.max(0, totalMemoryBytes - freeMemoryBytes);
      const memoryUsagePercent =
        totalMemoryBytes > 0 ? Math.round((usedMemoryBytes / totalMemoryBytes) * 100) : 0;

      const totalHddBytes = res['total-hdd-space'] ? parseInt(res['total-hdd-space'], 10) : null;
      const freeHddBytes = res['free-hdd-space'] ? parseInt(res['free-hdd-space'], 10) : null;
      const usedHddBytes =
        totalHddBytes !== null && freeHddBytes !== null
          ? Math.max(0, totalHddBytes - freeHddBytes)
          : null;
      const hddUsagePercent =
        totalHddBytes && totalHddBytes > 0 && usedHddBytes !== null
          ? Math.round((usedHddBytes / totalHddBytes) * 100)
          : null;

      const uptimeSeconds = RouterOSProtocolCodec.parseRouterOSUptimeToSeconds(res.uptime);

      // 3. Interfaces réseau
      const ifSentences = await transport.executeCommand('/interface/print');
      const interfaces = this.extractRecords(ifSentences).map((r) => ({
        id: r['.id'] || '',
        name: r.name || '',
        type: r.type || 'unknown',
        macAddress: r['mac-address'] || null,
        mtu: parseInt(r.mtu || '1500', 10) || 1500,
        running: r.running === 'true' || r.running === 'yes',
        disabled: r.disabled === 'true' || r.disabled === 'yes',
        comment: r.comment || null,
        rxBytes: parseInt(r['rx-byte'] || '0', 10) || 0,
        txBytes: parseInt(r['tx-byte'] || '0', 10) || 0,
        rxPackets: parseInt(r['rx-packet'] || '0', 10) || 0,
        txPackets: parseInt(r['tx-packet'] || '0', 10) || 0,
      }));

      // 4. Sessions actives Hotspot
      const activeSentences = await transport.executeCommand('/ip/hotspot/active/print');
      const activeSessions = this.extractRecords(activeSentences).map((r) => ({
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

      // 5. Nombre d'utilisateurs Hotspot configurés
      let configuredUsersCount = 0;
      try {
        const userSentences = await transport.executeCommand('/ip/hotspot/user/print');
        configuredUsersCount = this.extractRecords(userSentences).length;
      } catch {
        configuredUsersCount = 0;
      }

      // 6. Nombre de profils Hotspot
      let profilesCount = 0;
      try {
        const profSentences = await transport.executeCommand('/ip/hotspot/user/profile/print');
        profilesCount = this.extractRecords(profSentences).length;
      } catch {
        profilesCount = 0;
      }

      return {
        resources: {
          identity,
          boardName,
          model: boardName,
          version,
          rosMajorVersion,
          architecture,
          cpuLoad,
          cpuCount,
          cpuFrequencyMHz,
          totalMemoryBytes,
          freeMemoryBytes,
          usedMemoryBytes,
          memoryUsagePercent,
          totalHddBytes,
          freeHddBytes,
          usedHddBytes,
          hddUsagePercent,
          uptimeSeconds,
          uptimeFormatted: res.uptime || '0s',
          lastSeenAt: new Date(),
        },
        interfaces,
        hotspot: {
          profilesCount,
          configuredUsersCount,
          activeSessionsCount: activeSessions.length,
          activeSessions,
        },
        testedAt: new Date(),
      };
    });
  }

  /**
   * Résout en lecture seule le répertoire Hotspot actif configuré dans le profil serveur Hotspot du routeur.
   */
  private async resolveHotspotDirectoryInternal(
    transport: IRouterOSBinaryTransport
  ): Promise<MikrotikHotspotDirectoryInfo> {
    let hotspotServerName: string | null = null;
    let activeServerProfileName: string | null = null;

    try {
      const serverSentences = await transport.executeCommand('/ip/hotspot/print');
      const serverRows = this.extractRecords(serverSentences);
      const activeServer =
        serverRows.find((r) => r.disabled !== 'true' && r.disabled !== 'yes') || serverRows[0];
      if (activeServer) {
        hotspotServerName = activeServer.name || null;
        activeServerProfileName = activeServer.profile || null;
      }
    } catch {
      // Certains routeurs peuvent restreindre /ip/hotspot/print, on poursuit avec /ip/hotspot/profile/print
    }

    const profileSentences = await transport.executeCommand('/ip/hotspot/profile/print');
    const profileRows = this.extractRecords(profileSentences);

    const matchedProfile =
      (activeServerProfileName
        ? profileRows.find((p) => p.name === activeServerProfileName)
        : undefined) ||
      profileRows.find((p) => p.name && p.name !== 'default' && p['html-directory']) ||
      profileRows.find((p) => p.name === 'default') ||
      profileRows[0];

    const serverProfileName = matchedProfile?.name || activeServerProfileName || 'default';
    const rawHtmlDir =
      matchedProfile?.['html-directory-override'] ||
      matchedProfile?.['html-directory'] ||
      'hotspot';
    const hotspotDirectory = normalizeHotspotDirectoryName(rawHtmlDir);

    const fileSentences = await transport.executeCommand('/file/print');
    const fileRows = this.extractRecords(fileSentences);
    const exists = fileRows.some(
      (f) =>
        f.name === hotspotDirectory || isEntryInsideHotspotDirectory(hotspotDirectory, f.name || '')
    );

    return {
      hotspotDirectory,
      serverProfileName,
      hotspotServerName,
      exists,
    };
  }

  async getHotspotDirectoryInfo(): Promise<MikrotikHotspotDirectoryInfo> {
    return this.runWithSession(async (transport) => {
      return this.resolveHotspotDirectoryInternal(transport);
    });
  }

  async listHotspotFiles(hotspotDirectory?: string): Promise<MikrotikHotspotFileEntry[]> {
    return this.runWithSession(async (transport) => {
      let targetDir: string;
      if (hotspotDirectory) {
        targetDir = normalizeHotspotDirectoryName(hotspotDirectory);
      } else {
        const dirInfo = await this.resolveHotspotDirectoryInternal(transport);
        if (!dirInfo.exists) {
          throw new NotFoundError(
            `Le répertoire Hotspot configuré ("${dirInfo.hotspotDirectory}") est introuvable sur le routeur MikroTik`
          );
        }
        targetDir = dirInfo.hotspotDirectory;
      }

      const fileSentences = await transport.executeCommand('/file/print');
      const fileRows = this.extractRecords(fileSentences);

      const dirExists = fileRows.some(
        (f) => f.name === targetDir || isEntryInsideHotspotDirectory(targetDir, f.name || '')
      );
      if (!dirExists) {
        throw new NotFoundError(
          `Le répertoire Hotspot "${targetDir}" est introuvable sur le routeur MikroTik`
        );
      }

      const entriesMap = new Map<string, MikrotikHotspotFileEntry>();

      for (const row of fileRows) {
        const rawName = row.name || '';
        if (!isEntryInsideHotspotDirectory(targetDir, rawName)) {
          continue;
        }

        const resolved = validateAndResolveHotspotPath(targetDir, rawName);
        const classified = classifyHotspotFile(resolved.baseName, row.type);
        const sizeBytes =
          classified.type === 'directory' ? 0 : parseInt(row.size || '0', 10) || 0;

        // S'assurer que les dossiers parents intermédiaires existent dans l'arborescence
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
                creationTime: row['creation-time'] || null,
                isMainLoginFile: false,
                isTextPreviewable: false,
                isAllowedResource: true,
                apiRetrievable: true,
                apiLimitationReason: null,
              });
            }
          }
        }

        const isV6Oversized =
          classified.type === 'file' &&
          this.config.expectedRosVersion === 'v6' &&
          sizeBytes > ROUTEROS_V6_API_CONTENT_LIMIT_BYTES &&
          this.config.ftpPort === -1;
        const isOverGlobalMax =
          classified.type === 'file' && sizeBytes > DEFAULT_MAX_HOTSPOT_FILE_SIZE_BYTES;

        let apiRetrievable = classified.isAllowedResource && !isV6Oversized && !isOverGlobalMax;
        let apiLimitationReason: string | null = null;
        if (!classified.isAllowedResource) {
          apiLimitationReason = 'Type de fichier non autorisé dans le portail captif';
        } else if (isOverGlobalMax) {
          apiLimitationReason = `Fichier trop volumineux (${sizeBytes} octets > limite ${DEFAULT_MAX_HOTSPOT_FILE_SIZE_BYTES} octets)`;
        } else if (isV6Oversized) {
          apiLimitationReason = `Limitation API RouterOS v6 : lecture directe via /file/print limitée à ${ROUTEROS_V6_API_CONTENT_LIMIT_BYTES} octets (taille: ${sizeBytes} octets) et FTP désactivé`;
        }

        entriesMap.set(resolved.relativePath, {
          id: row['.id'] || resolved.relativePath,
          name: resolved.fullRouterPath,
          relativePath: resolved.relativePath,
          parentPath: resolved.parentPath,
          baseName: resolved.baseName,
          type: classified.type,
          rawRouterOsType: row.type || (classified.type === 'directory' ? 'directory' : 'file'),
          category: classified.category,
          extension: classified.extension,
          mimeType: classified.mimeType,
          sizeBytes,
          creationTime: row['creation-time'] || null,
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
    });
  }

  /**
   * Message destiné à l'administrateur (non technique) quand le relais ne peut pas transférer un fichier.
   * - Routeur qui refuse le transfert (FTP désactivé/filtré ou droit manquant) : consigne Winbox prête à coller.
   *   Un routeur déjà installé ne peut pas réémettre son script d'installation, d'où les commandes directes.
   * - Autre cause (liaison lente ou coupée) : simple invitation à réessayer.
   */
  private buildRelayFileTransferUserError(
    relativePath: string,
    relayError: string,
    direction: 'read' | 'write'
  ): BadRequestError {
    const action = direction === 'read' ? 'récupérer' : 'envoyer';
    const isPermissionIssue =
      /FILE_AUTH_FAILED|Authentification FTP|Service FTP désactivé ou filtré|Transfert de fichier refusé/i.test(
        relayError
      );
    if (!isPermissionIssue) {
      return new BadRequestError(
        `Impossible de ${action} le fichier « ${relativePath} » : la liaison avec le routeur est lente ou a été interrompue. Réessayez dans quelques instants.`
      );
    }
    const routerTag = (this.config.routerId || '').replace(/[^A-Za-z0-9_-]/g, '');
    const commands = [
      '/user group set miksalink-service policy=api,read,write,password,ftp',
      '/ip service set ftp disabled=no address=10.200.0.1/32',
      `/ip firewall filter add chain=input in-interface=miksalink-sstp src-address=10.200.0.1 protocol=tcp action=accept place-before=[:pick [/ip firewall filter find] 0] comment="miksalink:managed:${routerTag}:api-ftp-allow"`,
    ];
    return new BadRequestError(
      `Ce routeur n'autorise pas encore Mikxalink à ${action} les fichiers du portail (« ${relativePath} »). ` +
        `Pour l'activer une fois pour toutes : ouvrez Winbox sur ce routeur, cliquez sur « New Terminal », collez les 3 lignes ci-dessous puis réessayez.\n` +
        commands.join('\n')
    );
  }

  private isDirectFtpAllowed(): boolean {
    if (this.config.ftpPort === -1) return false;
    // En mode mTLS-relay ou gateway, toute ouverture TCP directe vers l'IP privée du routeur (port 21 / PASV) est strictement interdite
    if (this.config.connectionMode === 'mtls-relay' || this.config.connectionMode === 'gateway') {
      return false;
    }
    return true;
  }

  async readHotspotFile(
    filePath: string,
    options?: { hotspotDirectory?: string; maxSizeBytes?: number }
  ): Promise<MikrotikHotspotFileContent> {
    return this.runWithSession(async (transport) => {
      const targetDir = options?.hotspotDirectory
        ? normalizeHotspotDirectoryName(options.hotspotDirectory)
        : (await this.resolveHotspotDirectoryInternal(transport)).hotspotDirectory;

      const resolved = validateAndResolveHotspotPath(targetDir, filePath);
      const maxSizeBytes = options?.maxSizeBytes ?? DEFAULT_MAX_HOTSPOT_FILE_SIZE_BYTES;

      const sentences = await transport.executeCommand('/file/print', {
        '?name': resolved.fullRouterPath,
      });
      this.extractRecords(sentences);

      const reSentence = sentences.find(
        (s) => s.replyType === '!re' && s.attributes.name === resolved.fullRouterPath
      );
      if (!reSentence) {
        throw new NotFoundError(
          `Fichier Hotspot introuvable sur le routeur MikroTik : "${resolved.relativePath}"`
        );
      }

      const row = reSentence.attributes;
      const classified = classifyHotspotFile(resolved.baseName, row.type);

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

      const expectedSizeBytes = parseInt(row.size || '0', 10) || 0;
      if (expectedSizeBytes > maxSizeBytes) {
        throw new BadRequestError(
          `Le fichier "${resolved.relativePath}" (${expectedSizeBytes} octets) dépasse la taille maximale autorisée (${maxSizeBytes} octets)`
        );
      }

      let contentBuffer: Buffer | null = null;
      let relayFileError: string | null = null;
      const prefetched = this.prefetched.get(resolved.fullRouterPath);
      if (prefetched) this.prefetched.delete(resolved.fullRouterPath);
      if (expectedSizeBytes === 0) {
        contentBuffer = Buffer.alloc(0);
      } else if (prefetched && prefetched.length === expectedSizeBytes) {
        // Déjà lu dans la session FTP groupée
        contentBuffer = prefetched;
      } else {
        // 1. Tenter la lecture via le service FTP natif RouterOS (port 21) uniquement si autorisé (jamais en TCP direct sur mode mtls-relay/gateway)
        if (this.isDirectFtpAllowed()) {
          try {
            contentBuffer = await MikrotikFtpTransport.downloadFile(
              {
                host: this.config.host,
                port: this.config.ftpPort ?? 21,
                username: this.config.username,
                password: this.config.password,
                timeoutMs: 8000,
              },
              resolved.fullRouterPath,
              maxSizeBytes
            );
          } catch (_ftpErr) {
            // Service FTP inaccessible ou désactivé sur le MikroTik, repli sur l'API binaire RouterOS
            contentBuffer = null;
          }
        } else if (
          typeof transport.readFileViaRelay === 'function' &&
          expectedSizeBytes > ROUTEROS_V6_API_CONTENT_LIMIT_BYTES
        ) {
          // Mode relais mTLS : le relais lit le fichier par FTP à l'intérieur du tunnel SSTP
          try {
            contentBuffer = await transport.readFileViaRelay(
              this.config.routerId,
              resolved.fullRouterPath,
              { username: this.config.username, password: this.config.password },
              maxSizeBytes
            );
          } catch (relayErr: unknown) {
            relayFileError = relayErr instanceof Error ? relayErr.message : String(relayErr);
            contentBuffer = null;
          }
        }

        // 2. Repli API binaire RouterOS (/file/print)
        if (!contentBuffer) {
          if (reSentence.rawAttributes && reSentence.rawAttributes.contents !== undefined) {
            contentBuffer = reSentence.rawAttributes.contents;
          } else if (row.contents !== undefined) {
            contentBuffer = Buffer.from(row.contents, 'utf8');
          }
        }
      }

      if (
        (!contentBuffer || contentBuffer.length < expectedSizeBytes) &&
        expectedSizeBytes > ROUTEROS_V6_API_CONTENT_LIMIT_BYTES
      ) {
        if (relayFileError) {
          throw this.buildRelayFileTransferUserError(resolved.relativePath, relayFileError, 'read');
        }
        const transportLimitationDetail = this.config.connectionMode === 'mtls-relay'
            ? 'le transfert FTP (port 21 / PASV) n\'est pas encore relayé à travers le tunnel SSTP/mTLS et aucun accès TCP direct n\'est autorisé'
            : this.config.connectionMode === 'gateway'
              ? 'le transfert FTP (port 21 / PASV) n\'est pas supporté via l\'agent passerelle et aucun accès TCP direct n\'est autorisé'
              : 'le service FTP MikroTik (port 21) n\'a pas pu répondre';
        throw new BadRequestError(
          `Limitation de récupération MikroTik : le fichier "${resolved.relativePath}" (${expectedSizeBytes} octets) dépasse la limite directe de l'API RouterOS v6 (${ROUTEROS_V6_API_CONTENT_LIMIT_BYTES} octets) et ${transportLimitationDetail}.`
        );
      }

      if (!contentBuffer || contentBuffer.length !== expectedSizeBytes) {
        throw new MikrotikInvalidResponseError(
          `Échec d'intégrité lors du transfert du fichier "${resolved.relativePath}" : ${
            contentBuffer ? contentBuffer.length : 0
          } octets reçus sur ${expectedSizeBytes} octets attendus (téléchargement partiel rejeté)`
        );
      }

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
        creationTime: row['creation-time'] || null,
      };
    });
  }

  async writeHotspotFile(
    filePath: string,
    contentBuffer: Buffer,
    options?: { hotspotDirectory?: string; maxSizeBytes?: number }
  ): Promise<MikrotikHotspotWriteResult> {
    return this.runWithSession(async (transport) => {
      const targetDir = options?.hotspotDirectory
        ? normalizeHotspotDirectoryName(options.hotspotDirectory)
        : (await this.resolveHotspotDirectoryInternal(transport)).hotspotDirectory;

      const resolved = validateAndResolveHotspotPath(targetDir, filePath);
      const classified = classifyHotspotFile(resolved.baseName, 'file');
      this.prefetched.delete(resolved.fullRouterPath);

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

      const sha256 = crypto.createHash('sha256').update(contentBuffer).digest('hex');

      // 1. Voie privilégiée compatible RouterOS v6 et v7 (texte + binaire + > 4095 octets) : FTP natif RouterOS (uniquement hors mode mtls-relay / gateway)
      if (this.isDirectFtpAllowed()) {
        try {
          await MikrotikFtpTransport.uploadFile(
            {
              host: this.config.host,
              port: this.config.ftpPort ?? 21,
              username: this.config.username,
              password: this.config.password,
              timeoutMs: 12000,
            },
            resolved.fullRouterPath,
            contentBuffer,
            maxSizeBytes
          );

          return {
            name: resolved.fullRouterPath,
            relativePath: resolved.relativePath,
            sizeBytes: contentBuffer.length,
            sha256,
            transportUsed: 'ftp',
          };
        } catch (ftpErr: any) {
          // Ne jamais masquer une erreur d'authentification FTP ou une interruption réseau survenue en cours de transfert
          if (ftpErr instanceof MikrotikAuthenticationError || ftpErr instanceof BadRequestError) {
            throw ftpErr;
          }
          const msg = String(ftpErr?.message || '');
          const isServiceDisabled =
            msg.includes('désactivé') || msg.includes('ECONNREFUSED');
          if (!isServiceDisabled) {
            throw ftpErr;
          }
          // Service FTP désactivé sur le MikroTik : tenter un repli explicite via API binaire si compatible
        }
      }

      // 1bis. Mode relais mTLS : le relais dépose le fichier par FTP à l'intérieur du tunnel SSTP
      let relayWriteError: string | null = null;
      if (!this.isDirectFtpAllowed() && typeof transport.writeFileViaRelay === 'function') {
        try {
          await transport.writeFileViaRelay(
            this.config.routerId,
            resolved.fullRouterPath,
            { username: this.config.username, password: this.config.password },
            contentBuffer
          );
          return {
            name: resolved.fullRouterPath,
            relativePath: resolved.relativePath,
            sizeBytes: contentBuffer.length,
            sha256,
            transportUsed: 'ftp',
          };
        } catch (relayErr: unknown) {
          relayWriteError = relayErr instanceof Error ? relayErr.message : String(relayErr);
        }
      }

      // 2. Repli contrôlé via API binaire RouterOS (/file/set ou /file/add sur v7)
      // Si le relais a échoué et que l'API seule ne peut pas prendre le relais (binaire ou > 4095 octets en v6),
      // l'utilisateur reçoit une consigne claire plutôt qu'un détail technique.
      if (
        relayWriteError &&
        (classified.isBinary ||
          (this.config.expectedRosVersion === 'v6' &&
            contentBuffer.length > ROUTEROS_V6_API_CONTENT_LIMIT_BYTES))
      ) {
        throw this.buildRelayFileTransferUserError(resolved.relativePath, relayWriteError, 'write');
      }
      const ftpUnavailableReason = this.config.connectionMode === 'mtls-relay'
          ? 'le transfert FTP (port 21 / PASV) n\'est pas encore pris en charge par le relais mTLS (port 8728 uniquement) et le TCP direct est interdit'
          : this.config.connectionMode === 'gateway'
            ? 'le transfert FTP (port 21 / PASV) n\'est pas pris en charge par l\'agent passerelle et le TCP direct est interdit'
            : 'le service FTP MikroTik (port 21) est requis';

      if (classified.isBinary) {
        throw new BadRequestError(
          `Le fichier binaire "${resolved.relativePath}" ne peut pas être transféré par API RouterOS seule : ${ftpUnavailableReason}.`
        );
      }

      const existingSentences = await transport.executeCommand('/file/print', {
        '?name': resolved.fullRouterPath,
      });
      this.extractRecords(existingSentences);
      const existingRow = existingSentences.find(
        (s) => s.replyType === '!re' && s.attributes.name === resolved.fullRouterPath
      )?.attributes;

      const rosVersion = this.config.expectedRosVersion;
      const textContent = contentBuffer.toString('utf8');

      if (existingRow && existingRow['.id']) {
        if (rosVersion === 'v6' && contentBuffer.length > ROUTEROS_V6_API_CONTENT_LIMIT_BYTES) {
          throw new BadRequestError(
            `Limitation RouterOS v6 : le fichier "${resolved.relativePath}" (${contentBuffer.length} octets) dépasse ${ROUTEROS_V6_API_CONTENT_LIMIT_BYTES} octets ; ${ftpUnavailableReason}.`
          );
        }

        const setSentences = await transport.executeCommand('/file/set', {
          '.id': existingRow['.id'],
          contents: textContent,
        });
        this.extractRecords(setSentences);

        return {
          name: resolved.fullRouterPath,
          relativePath: resolved.relativePath,
          sizeBytes: contentBuffer.length,
          sha256,
          transportUsed: rosVersion === 'v7' ? 'routeros_api_v7' : 'routeros_api_v6',
        };
      }

      if (rosVersion === 'v7') {
        const addSentences = await transport.executeCommand('/file/add', {
          name: resolved.fullRouterPath,
          contents: textContent,
        });
        this.extractRecords(addSentences);

        return {
          name: resolved.fullRouterPath,
          relativePath: resolved.relativePath,
          sizeBytes: contentBuffer.length,
          sha256,
          transportUsed: 'routeros_api_v7',
        };
      }

      throw new BadRequestError(
        `RouterOS v6 ne permet pas la création du nouveau fichier "${resolved.relativePath}" par API binaire seule ; ${ftpUnavailableReason}.`
      );
    });
  }

  async removeHotspotFile(
    filePath: string,
    options?: { hotspotDirectory?: string }
  ): Promise<void> {
    return this.runWithSession(async (transport) => {
      const targetDir = options?.hotspotDirectory
        ? normalizeHotspotDirectoryName(options.hotspotDirectory)
        : (await this.resolveHotspotDirectoryInternal(transport)).hotspotDirectory;

      const resolved = validateAndResolveHotspotPath(targetDir, filePath);
      const classified = classifyHotspotFile(resolved.baseName, 'file');

      if (!classified.isAllowedResource) {
        throw new ForbiddenError(
          `Suppression refusée : "${resolved.relativePath}" n'est pas une ressource de portail captif autorisée`
        );
      }

      const sentences = await transport.executeCommand('/file/print', {
        '?name': resolved.fullRouterPath,
      });
      this.extractRecords(sentences);

      const reSentence = sentences.find(
        (s) => s.replyType === '!re' && s.attributes.name === resolved.fullRouterPath
      );
      if (!reSentence || !reSentence.attributes['.id']) {
        return; // Déjà absent
      }

      if (reSentence.attributes.type === 'directory' || reSentence.attributes.type === 'dir') {
        throw new ForbiddenError(
          `Suppression directe de dossier interdite : "${resolved.relativePath}"`
        );
      }

      const removeSentences = await transport.executeCommand('/file/remove', {
        '.id': reSentence.attributes['.id'],
      });
      this.extractRecords(removeSentences);
    });
  }

  // ---------------------------------------------------------------------------
  // WALLED GARDEN (WEB & IP)
  // WALLED GARDEN (WEB & IP) - SÉCURISATION STRICTE (FAIL-CLOSED)
  // ---------------------------------------------------------------------------

  /**
   * Validation exhaustive et stricte de l'action Walled Garden Web (fail-closed).
   * Aucune conversion permissive ou valeur par défaut n'est tolérée.
   */
  static validateWebAction(action: unknown): 'allow' | 'deny' {
    if (!action || typeof action !== 'string') {
      throw new BadRequestError('Action Walled Garden Web obligatoire ("allow" ou "deny")');
    }
    const normalized = action.trim().toLowerCase();
    if (normalized === 'allow') return 'allow';
    if (normalized === 'deny') return 'deny';
    throw new BadRequestError(
      `Action Walled Garden Web non autorisée : "${action}". Valeurs acceptées : "allow", "deny"`
    );
  }

  /**
   * Analyse exhaustive et stricte de l'action Walled Garden Web reçue du routeur (fail-closed).
   */
  static parseWebActionFromRouter(action: unknown): 'allow' | 'deny' {
    if (typeof action === 'string') {
      const normalized = action.trim().toLowerCase();
      if (normalized === 'allow') return 'allow';
      if (normalized === 'deny') return 'deny';
    }
    throw new MikrotikInvalidResponseError(
      `Action Walled Garden Web inattendue reçue du routeur : "${action}"`
    );
  }

  /**
   * Validation exhaustive et stricte de l'action Walled Garden IP (fail-closed).
   * Aucune conversion permissive ou valeur par défaut n'est tolérée.
   */
  static validateIpAction(action: unknown): 'accept' | 'drop' | 'reject' {
    if (!action || typeof action !== 'string') {
      throw new BadRequestError('Action Walled Garden IP obligatoire ("accept", "drop", "reject")');
    }
    const normalized = action.trim().toLowerCase();
    if (normalized === 'accept') return 'accept';
    if (normalized === 'drop') return 'drop';
    if (normalized === 'reject') return 'reject';
    throw new BadRequestError(
      `Action Walled Garden IP non autorisée : "${action}". Valeurs acceptées : "accept", "drop", "reject"`
    );
  }

  /**
   * Analyse exhaustive et stricte de l'action Walled Garden IP reçue du routeur (fail-closed).
   */
  static parseIpActionFromRouter(action: unknown): 'accept' | 'drop' | 'reject' {
    if (typeof action === 'string') {
      const normalized = action.trim().toLowerCase();
      if (normalized === 'accept') return 'accept';
      if (normalized === 'drop') return 'drop';
      if (normalized === 'reject') return 'reject';
    }
    throw new MikrotikInvalidResponseError(
      `Action Walled Garden IP inattendue reçue du routeur : "${action}"`
    );
  }

  async listWalledGardenWebRules(): Promise<MikrotikWalledGardenWebRule[]> {
    return this.runWithSession(async (transport) => {
      const sentences = await transport.executeCommand('/ip/hotspot/walled-garden/print');
      const rows = this.extractRecords(sentences);
      return rows.map((r) => ({
        id: r['.id'] || '',
        action: RouterOSBinaryClientAdapter.parseWebActionFromRouter(r.action),
        dstHost: r['dst-host'] || null,
        dstAddress: r['dst-address'] || null,
        dstPort: r['dst-port'] || null,
        path: r.path || null,
        method: r.method || null,
        server: r.server || null,
        comment: r.comment || null,
        disabled: r.disabled === 'true' || r.disabled === 'yes',
        dynamic: r.dynamic === 'true' || r.dynamic === 'yes',
        invalid: r.invalid === 'true' || r.invalid === 'yes',
      }));
    });
  }

  async createWalledGardenWebRule(
    input: CreateMikrotikWalledGardenWebRuleInput
  ): Promise<MikrotikWalledGardenWebRule> {
    const validatedAction = RouterOSBinaryClientAdapter.validateWebAction(input.action);

    return this.runWithSession(async (transport) => {
      const params: Record<string, string | number> = {
        action: validatedAction,
      };
      if (input.dstHost) params['dst-host'] = input.dstHost;
      if (input.dstPort !== undefined && input.dstPort !== null) params['dst-port'] = input.dstPort;
      if (input.path) params.path = input.path;
      if (input.method) params.method = input.method;
      if (input.server) params.server = input.server;
      if (input.comment) params.comment = input.comment;
      if (input.disabled !== undefined) params.disabled = input.disabled ? 'yes' : 'no';

      const sentences = await transport.executeCommand('/ip/hotspot/walled-garden/add', params);
      this.extractRecords(sentences);
      const doneSentence = sentences.find((s) => s.replyType === '!done');
      const id = doneSentence?.attributes?.ret || '*1';

      return {
        id,
        action: validatedAction,
        dstHost: input.dstHost || null,
        dstPort: input.dstPort !== undefined && input.dstPort !== null ? String(input.dstPort) : null,
        path: input.path || null,
        method: input.method || null,
        server: input.server || null,
        comment: input.comment || null,
        disabled: Boolean(input.disabled),
      };
    });
  }

  async updateWalledGardenWebRule(
    id: string,
    update: UpdateMikrotikWalledGardenWebRuleInput
  ): Promise<MikrotikWalledGardenWebRule> {
    const validatedAction = RouterOSBinaryClientAdapter.validateWebAction(update.action);

    return this.runWithSession(async (transport) => {
      const params: Record<string, string | number> = {
        numbers: id,
        action: validatedAction,
      };
      if (update.dstHost) params['dst-host'] = update.dstHost;
      if (update.dstPort !== undefined && update.dstPort !== null) params['dst-port'] = update.dstPort;
      if (update.path) params.path = update.path;
      if (update.method) params.method = update.method;
      if (update.server) params.server = update.server;
      if (update.comment) params.comment = update.comment;
      if (update.disabled !== undefined) params.disabled = update.disabled ? 'yes' : 'no';

      const sentences = await transport.executeCommand('/ip/hotspot/walled-garden/set', params);
      this.extractRecords(sentences);

      return {
        id,
        action: validatedAction,
        dstHost: update.dstHost || null,
        dstPort: update.dstPort !== undefined && update.dstPort !== null ? String(update.dstPort) : null,
        path: update.path || null,
        method: update.method || null,
        server: update.server || null,
        comment: update.comment || null,
        disabled: Boolean(update.disabled),
      };
    });
  }

  async removeWalledGardenWebRule(id: string): Promise<void> {
    return this.runWithSession(async (transport) => {
      const sentences = await transport.executeCommand('/ip/hotspot/walled-garden/remove', {
        numbers: id,
      });
      this.extractRecords(sentences);
    });
  }

  async listWalledGardenIpRules(): Promise<MikrotikWalledGardenIpRule[]> {
    return this.runWithSession(async (transport) => {
      const sentences = await transport.executeCommand('/ip/hotspot/walled-garden/ip/print');
      const rows = this.extractRecords(sentences);
      return rows.map((r) => ({
        id: r['.id'] || '',
        action: RouterOSBinaryClientAdapter.parseIpActionFromRouter(r.action),
        dstHost: r['dst-host'] || null,
        dstAddress: r['dst-address'] || null,
        dstPort: r['dst-port'] || null,
        protocol: r.protocol || null,
        server: r.server || null,
        comment: r.comment || null,
        disabled: r.disabled === 'true' || r.disabled === 'yes',
        dynamic: r.dynamic === 'true' || r.dynamic === 'yes',
        invalid: r.invalid === 'true' || r.invalid === 'yes',
      }));
    });
  }

  async createWalledGardenIpRule(
    input: CreateMikrotikWalledGardenIpRuleInput
  ): Promise<MikrotikWalledGardenIpRule> {
    const validatedAction = RouterOSBinaryClientAdapter.validateIpAction(input.action);

    return this.runWithSession(async (transport) => {
      const params: Record<string, string | number> = {
        action: validatedAction,
      };
      if (input.dstHost) params['dst-host'] = input.dstHost;
      if (input.dstAddress) params['dst-address'] = input.dstAddress;
      if (input.dstPort !== undefined && input.dstPort !== null) params['dst-port'] = input.dstPort;
      if (input.protocol) params.protocol = input.protocol;
      if (input.server) params.server = input.server;
      if (input.comment) params.comment = input.comment;
      if (input.disabled !== undefined) params.disabled = input.disabled ? 'yes' : 'no';

      const sentences = await transport.executeCommand('/ip/hotspot/walled-garden/ip/add', params);
      this.extractRecords(sentences);
      const doneSentence = sentences.find((s) => s.replyType === '!done');
      const id = doneSentence?.attributes?.ret || '*1';

      return {
        id,
        action: validatedAction,
        dstHost: input.dstHost || null,
        dstAddress: input.dstAddress || null,
        dstPort: input.dstPort !== undefined && input.dstPort !== null ? String(input.dstPort) : null,
        protocol: input.protocol || null,
        server: input.server || null,
        comment: input.comment || null,
        disabled: Boolean(input.disabled),
      };
    });
  }

  async updateWalledGardenIpRule(
    id: string,
    update: UpdateMikrotikWalledGardenIpRuleInput
  ): Promise<MikrotikWalledGardenIpRule> {
    const validatedAction = RouterOSBinaryClientAdapter.validateIpAction(update.action);

    return this.runWithSession(async (transport) => {
      const params: Record<string, string | number> = {
        numbers: id,
        action: validatedAction,
      };
      if (update.dstHost) params['dst-host'] = update.dstHost;
      if (update.dstAddress) params['dst-address'] = update.dstAddress;
      if (update.dstPort !== undefined && update.dstPort !== null) params['dst-port'] = update.dstPort;
      if (update.protocol) params.protocol = update.protocol;
      if (update.server) params.server = update.server;
      if (update.comment) params.comment = update.comment;
      if (update.disabled !== undefined) params.disabled = update.disabled ? 'yes' : 'no';

      const sentences = await transport.executeCommand('/ip/hotspot/walled-garden/ip/set', params);
      this.extractRecords(sentences);

      return {
        id,
        action: validatedAction,
        dstHost: update.dstHost || null,
        dstAddress: update.dstAddress || null,
        dstPort: update.dstPort !== undefined && update.dstPort !== null ? String(update.dstPort) : null,
        protocol: update.protocol || null,
        server: update.server || null,
        comment: update.comment || null,
        disabled: Boolean(update.disabled),
      };
    });
  }

  async removeWalledGardenIpRule(id: string): Promise<void> {
    return this.runWithSession(async (transport) => {
      const sentences = await transport.executeCommand('/ip/hotspot/walled-garden/ip/remove', {
        numbers: id,
      });
      this.extractRecords(sentences);
    });
  }

  /**
   * Remplace le mot de passe d'un utilisateur API RouterOS (ex: miksalink-ops) lors de la rotation post-enrôlement.
   */
  async updateApiUserPassword(username: string, newPassword: string): Promise<void> {
    const cleanUser = username.trim();
    if (!cleanUser || !newPassword) {
      throw new BadRequestError('Nom d’utilisateur et nouveau mot de passe API requis');
    }

    return this.runWithSession(async (transport) => {
      // Rotation de son propre mot de passe : `/password` n'exige que le droit « password ».
      // `/user/set` exigerait le droit « policy » (gestion complète des comptes, équivalent admin)
      // et RouterOS le refuse au compte restreint : « not enough permissions (9) ».
      if (cleanUser === (this.config.username || '').trim()) {
        const pwdSentences = await transport.executeCommand('/password', {
          'old-password': this.config.password,
          'new-password': newPassword,
          'confirm-new-password': newPassword,
        });
        this.extractRecords(pwdSentences);
        return;
      }

      const listSentences = await transport.executeCommand('/user/print');
      const users = this.extractRecords(listSentences);
      const target = users.find((u) => (u.name || '').trim() === cleanUser);
      if (!target || !target['.id']) {
        throw new NotFoundError(
          `Compte API RouterOS "${cleanUser}" introuvable sur le MikroTik lors de la rotation`
        );
      }

      const setSentences = await transport.executeCommand('/user/set', {
        numbers: target['.id'],
        password: newPassword,
      });
      this.extractRecords(setSentences);
    });
  }

  /**
   * Met à jour le mot de passe PPP de l'interface SSTP cliente (ex: miksalink-sstp) lors de la rotation.
   */
  async updateSstpClientPassword(interfaceName: string, newPassword: string): Promise<void> {
    const cleanName = interfaceName.trim();
    if (!cleanName || !newPassword) {
      throw new BadRequestError('Nom d’interface SSTP et nouveau secret PPP requis');
    }

    return this.runWithSession(async (transport) => {
      const listSentences = await transport.executeCommand('/interface/sstp-client/print');
      const ifaces = this.extractRecords(listSentences);
      const target =
        ifaces.find((i) => (i.name || '').trim() === cleanName) ||
        ifaces.find((i) => (i.comment || '').includes('miksalink:managed'));
      if (!target || !target['.id']) {
        throw new NotFoundError(
          `Interface SSTP "${cleanName}" introuvable sur le MikroTik lors de la rotation`
        );
      }

      const setSentences = await transport.executeCommand('/interface/sstp-client/set', {
        numbers: target['.id'],
        password: newPassword,
      });
      this.extractRecords(setSentences);
    });
  }

  /**
   * Audit strictement en lecture seule du serveur Hotspot et de son profil serveur.
   * Ne modifie jamais les bridges, interfaces LAN, pools DHCP ou paramètres réseau existants.
   */
  async inspectHotspotConfig(): Promise<MikrotikHotspotInspection> {
    return this.runWithSession(async (transport) => {
      const serversSentences = await transport.executeCommand('/ip/hotspot/print');
      const servers = this.extractRecords(serversSentences);
      const activeServers = servers.filter((s) => s.disabled !== 'true' && s.invalid !== 'true');
      const primaryServer = activeServers[0] || servers[0] || null;

      const profilesSentences = await transport.executeCommand('/ip/hotspot/profile/print');
      const profiles = this.extractRecords(profilesSentences);

      const serverProfileName = primaryServer?.profile || null;
      const matchedProfile =
        (serverProfileName ? profiles.find((p) => p.name === serverProfileName) : null) ||
        profiles.find((p) => p.name !== 'default') ||
        profiles[0] ||
        null;

      const htmlDirectory = matchedProfile?.['html-directory'] || null;
      const hotspotAddress = matchedProfile?.['hotspot-address'] || null;
      const dnsName = matchedProfile?.['dns-name'] || null;
      const loginBy = matchedProfile?.['login-by'] || null;

      const hostForLogin =
        (dnsName && dnsName.trim()) ||
        (hotspotAddress && hotspotAddress !== '0.0.0.0' ? hotspotAddress.trim() : null);
      const recommendedLoginUrl = hostForLogin ? `http://${hostForLogin}/login` : null;

      return {
        hasActiveHotspot: activeServers.length > 0,
        serversCount: servers.length,
        serverName: primaryServer?.name || null,
        interfaceName: primaryServer?.interface || null,
        serverProfileName: matchedProfile?.name || serverProfileName,
        htmlDirectory,
        hotspotAddress: hotspotAddress && hotspotAddress !== '0.0.0.0' ? hotspotAddress : null,
        dnsName: dnsName || null,
        loginBy,
        recommendedLoginUrl,
      };
    });
  }
}

/**
 * Fabrique de clients MikroTik RouterOS v6/v7 pour l'environnement de production.
 * Instancie à la demande les adaptateurs réels raccordés au transport réseau TCP natif (`node:net`).
 * Aucun identifiant déchiffré n'est conservé en mémoire au repos.
 */
export class RouterOSBinaryClientFactory implements IMikrotikClientFactory {
  constructor(private readonly transportFactory?: () => IRouterOSBinaryTransport) {}

  createClient(config: MikrotikClientConnectionConfig): IMikrotikClient {
    const transport = this.transportFactory
      ? this.transportFactory()
      : new NodeNetRouterOSTransport(config.timeoutMs);
    return new RouterOSBinaryClientAdapter(config, transport);
  }
}

