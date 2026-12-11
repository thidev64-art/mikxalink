import tls from 'node:tls';
import net from 'node:net';
import {
  AuthorizedRouterConfig,
  MtlsRelayServerOptions,
  RelayControlAction,
  RelayControlHandler,
  RelayControlResponse,
  RelayHandshakeResponse,
  RelayRegistryReloadReport,
} from './mtls-relay.types';
import {
  ftpRetrieve,
  ftpRetrieveMany,
  ftpStore,
  ftpStoreMany,
  RouterFtpError,
  validateRouterFilePath,
} from './router-ftp.client';

/** Lots de fichiers (une seule session FTP) : bornes fixées côté relais. */
const MAX_BATCH_FILES = 300;
const MAX_BATCH_TOTAL_BYTES = 64 * 1024 * 1024;

const ALLOWED_CONTROL_ACTIONS = new Set<RelayControlAction>([
  'admin.health',
  'admin.provision_router',
  'admin.rotate_ppp_secret',
  'admin.revoke_router',
  'admin.session_status',
]);

interface ActiveRelaySession {
  sessionId: string;
  routerId: string;
  clientSocket: tls.TLSSocket;
  routerSocket: net.Socket;
  clientCN: string;
  clientFingerprint: string;
  establishedAt: Date;
}

interface PendingConnection {
  routerId: string;
  clientSocket: tls.TLSSocket;
  routerSocket: net.Socket;
  clientCN: string;
  clientFingerprint: string;
  connectTimer: NodeJS.Timeout | null;
}

function normalizeFingerprint(value: string): string {
  return value.trim().toUpperCase();
}

function cloneRouterConfig(router: AuthorizedRouterConfig): AuthorizedRouterConfig {
  return {
    routerId: router.routerId,
    vpnIp: router.vpnIp,
    port: router.port,
    authorizedCertCNs: [...router.authorizedCertCNs],
    ...(router.authorizedCertFingerprints !== undefined
      ? { authorizedCertFingerprints: [...router.authorizedCertFingerprints] }
      : {}),
    isRevoked: Boolean(router.isRevoked),
  };
}

function validateRouterConfig(router: AuthorizedRouterConfig): AuthorizedRouterConfig {
  if (!router || typeof router !== 'object') {
    throw new Error('Entrée de registre routeur invalide (objet attendu)');
  }

  if (typeof router.routerId !== 'string' || router.routerId.trim().length === 0) {
    throw new Error('Champ "routerId" obligatoire et non vide dans le registre mTLS');
  }
  // Respect strict de la casse existante (ex: RTR-230a61aeaabe413b) sans aucune normalisation de casse
  const exactRouterId = router.routerId.trim();

  if (typeof router.vpnIp !== 'string' || router.vpnIp.trim().length === 0) {
    throw new Error(`Champ "vpnIp" invalide pour le routeur "${exactRouterId}"`);
  }

  if (!Number.isInteger(router.port) || router.port < 1 || router.port > 65535) {
    throw new Error(`Champ "port" invalide pour le routeur "${exactRouterId}" (1..65535 attendu)`);
  }

  if (
    !Array.isArray(router.authorizedCertCNs) ||
    !router.authorizedCertCNs.every((cn) => typeof cn === 'string' && cn.trim().length > 0)
  ) {
    throw new Error(
      `Champ "authorizedCertCNs" invalide pour le routeur "${exactRouterId}" (tableau de chaînes non vides attendu)`
    );
  }

  if (
    router.authorizedCertFingerprints !== undefined &&
    (!Array.isArray(router.authorizedCertFingerprints) ||
      !router.authorizedCertFingerprints.every((fp) => typeof fp === 'string' && fp.trim().length > 0))
  ) {
    throw new Error(
      `Champ "authorizedCertFingerprints" invalide pour le routeur "${exactRouterId}"`
    );
  }

  if (typeof router.isRevoked !== 'boolean') {
    throw new Error(`Champ "isRevoked" booléen obligatoire pour le routeur "${exactRouterId}"`);
  }

  return cloneRouterConfig({
    ...router,
    routerId: exactRouterId,
    vpnIp: router.vpnIp.trim(),
    authorizedCertCNs: router.authorizedCertCNs.map((cn) => cn.trim()),
    authorizedCertFingerprints: router.authorizedCertFingerprints?.map((fp) =>
      normalizeFingerprint(fp)
    ),
  });
}

function areRouterConfigsEqual(a: AuthorizedRouterConfig, b: AuthorizedRouterConfig): boolean {
  if (a.routerId !== b.routerId || a.vpnIp !== b.vpnIp || a.port !== b.port || a.isRevoked !== b.isRevoked) {
    return false;
  }
  if (a.authorizedCertCNs.length !== b.authorizedCertCNs.length) {
    return false;
  }
  for (let i = 0; i < a.authorizedCertCNs.length; i++) {
    if (a.authorizedCertCNs[i] !== b.authorizedCertCNs[i]) return false;
  }
  const fpA = a.authorizedCertFingerprints || [];
  const fpB = b.authorizedCertFingerprints || [];
  if (fpA.length !== fpB.length) return false;
  for (let i = 0; i < fpA.length; i++) {
    if (normalizeFingerprint(fpA[i]) !== normalizeFingerprint(fpB[i])) return false;
  }
  return true;
}

export class TikWiFiMtlsRelayServer {
  private server: tls.Server | null = null;
  private readonly routerRegistry = new Map<string, AuthorizedRouterConfig>();
  private readonly activeSessions = new Map<string, ActiveRelaySession>();
  private readonly pendingConnections = new Set<PendingConnection>();
  private readonly revokedCertificates = new Set<string>();
  private sessionCounter = 0;

  private readonly maxConcurrentConnections: number;
  private readonly maxConnectionsPerRouter: number;
  private readonly handshakeTimeoutMs: number;
  private readonly connectTimeoutMs: number;
  private readonly idleTimeoutMs: number;
  private readonly authorizedControlCertCNs: string[];
  private readonly authorizedControlCertFingerprints: string[];
  private readonly controlHandler?: RelayControlHandler;
  private readonly routerFtpPort: number;
  private readonly fileTransferTimeoutMs: number;
  private readonly maxFileSizeBytes: number;
  private readonly activeFileTransfers = new Map<string, number>();

  constructor(private readonly options: MtlsRelayServerOptions) {
    this.routerFtpPort = options.routerFtpPort ?? 21;
    this.fileTransferTimeoutMs = options.fileTransferTimeoutMs ?? 60_000;
    this.maxFileSizeBytes = options.maxFileSizeBytes ?? 20 * 1024 * 1024;
    this.maxConcurrentConnections = options.maxConcurrentConnections ?? 100;
    this.maxConnectionsPerRouter = options.maxConnectionsPerRouter ?? 3;
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? 3000;
    this.connectTimeoutMs = options.connectTimeoutMs ?? 3000;
    this.idleTimeoutMs = options.idleTimeoutMs ?? 30000;
    this.authorizedControlCertCNs = (options.authorizedControlCertCNs || [])
      .map((cn) => cn.trim())
      .filter(Boolean);
    this.authorizedControlCertFingerprints = (options.authorizedControlCertFingerprints || [])
      .map((fp) => normalizeFingerprint(fp))
      .filter(Boolean);
    this.controlHandler = options.controlHandler;

    if (options.authorizedRouters && options.authorizedRouters.length > 0) {
      for (const router of options.authorizedRouters) {
        this.registerRouter(router);
      }
    }

    if (options.revokedCertificates && options.revokedCertificates.length > 0) {
      for (const certId of options.revokedCertificates) {
        if (typeof certId === 'string' && certId.trim().length > 0) {
          this.revokedCertificates.add(certId.trim());
        }
      }
    }
  }

  public registerRouter(router: AuthorizedRouterConfig): void {
    const validated = validateRouterConfig(router);
    this.routerRegistry.set(validated.routerId, validated);

    if (validated.isRevoked) {
      this.abortPendingForRouter(
        validated.routerId,
        'ROUTER_REVOKED',
        `L'accès au routeur "${validated.routerId}" est révoqué`
      );
      this.terminateSessionsForRouter(validated.routerId, 'ROUTER_REVOKED');
    }
  }

  public removeRouter(routerId: string): boolean {
    const exactId = routerId.trim();
    const existed = this.routerRegistry.delete(exactId);

    this.abortPendingForRouter(
      exactId,
      'ROUTER_NOT_FOUND',
      `Le routeur "${exactId}" a été retiré du registre de gestion`
    );
    this.terminateSessionsForRouter(exactId, 'ROUTER_REMOVED');

    return existed;
  }

  public getRegisteredRouters(): AuthorizedRouterConfig[] {
    return Array.from(this.routerRegistry.values()).map(cloneRouterConfig);
  }

  public getRouterConfig(routerId: string): AuthorizedRouterConfig | undefined {
    const entry = this.routerRegistry.get(routerId);
    return entry ? cloneRouterConfig(entry) : undefined;
  }

  public getRevokedCertificates(): string[] {
    return Array.from(this.revokedCertificates.values());
  }

  /**
   * Recharge atomiquement le registre complet des routeurs autorisés (ex: signal SIGHUP).
   * - Valide l'ensemble avant toute mutation (fail-closed : un fichier invalide ne corrompt pas l'état actif).
   * - Supprime les routeurs retirés et ferme immédiatement leurs sessions/connexions en cours.
   * - Applique les révocations et ferme immédiatement les sessions concernées.
   * - Coupe les sessions dont le certificat ou la cible VPN n'est plus conforme après modification.
   * - Respecte strictement la casse des routerId (aucune normalisation en minuscules).
   */
  public reloadRegistry(
    routers: AuthorizedRouterConfig[],
    revokedCertificates?: string[]
  ): RelayRegistryReloadReport {
    if (!Array.isArray(routers)) {
      throw new Error('Le registre des routeurs à recharger doit être un tableau');
    }

    const validatedNextMap = new Map<string, AuthorizedRouterConfig>();
    for (const rawRouter of routers) {
      const validated = validateRouterConfig(rawRouter);
      if (validatedNextMap.has(validated.routerId)) {
        throw new Error(`Doublon détecté dans le registre mTLS pour le routeur "${validated.routerId}"`);
      }
      validatedNextMap.set(validated.routerId, validated);
    }

    let validatedRevokedCerts: Set<string> | null = null;
    if (revokedCertificates !== undefined) {
      if (
        !Array.isArray(revokedCertificates) ||
        !revokedCertificates.every((c) => typeof c === 'string' && c.trim().length > 0)
      ) {
        throw new Error('La liste revokedCertificates doit être un tableau de chaînes non vides');
      }
      validatedRevokedCerts = new Set(revokedCertificates.map((c) => c.trim()));
    }

    const added: string[] = [];
    const updated: string[] = [];
    const removed: string[] = [];
    const revoked: string[] = [];
    let terminatedSessions = 0;
    let abortedPendingConnections = 0;

    // 1. Suppression des routeurs absents du nouveau registre
    for (const existingId of Array.from(this.routerRegistry.keys())) {
      if (!validatedNextMap.has(existingId)) {
        this.routerRegistry.delete(existingId);
        removed.push(existingId);
        abortedPendingConnections += this.abortPendingForRouter(
          existingId,
          'ROUTER_NOT_FOUND',
          `Le routeur "${existingId}" a été retiré du registre`
        );
        terminatedSessions += this.terminateSessionsForRouter(existingId, 'ROUTER_REMOVED');
      }
    }

    // 2. Ajout, mise à jour et révocation des routeurs présents
    for (const [routerId, nextConfig] of validatedNextMap.entries()) {
      const prevConfig = this.routerRegistry.get(routerId);
      this.routerRegistry.set(routerId, nextConfig);

      if (!prevConfig) {
        added.push(routerId);
      } else if (!areRouterConfigsEqual(prevConfig, nextConfig)) {
        updated.push(routerId);
      }

      if (nextConfig.isRevoked) {
        if (!prevConfig || !prevConfig.isRevoked) {
          revoked.push(routerId);
        }
        abortedPendingConnections += this.abortPendingForRouter(
          routerId,
          'ROUTER_REVOKED',
          `L'accès au routeur "${routerId}" a été révoqué`
        );
        terminatedSessions += this.terminateSessionsForRouter(routerId, 'ROUTER_REVOKED');
        continue;
      }

      if (prevConfig && (prevConfig.vpnIp !== nextConfig.vpnIp || prevConfig.port !== nextConfig.port)) {
        abortedPendingConnections += this.abortPendingForRouter(
          routerId,
          'ROUTER_UNREACHABLE',
          `La cible VPN du routeur "${routerId}" a été modifiée lors du rechargement`
        );
        terminatedSessions += this.terminateSessionsForRouter(routerId, 'ROUTER_CONFIG_CHANGED');
        continue;
      }

      // Vérifier que les sessions existantes/pending restent autorisées par la nouvelle ACL certificat
      for (const pending of Array.from(this.pendingConnections)) {
        if (
          pending.routerId === routerId &&
          !this.isCertificateAuthorizedForRouter(nextConfig, {
            clientCN: pending.clientCN,
            clientFingerprint: pending.clientFingerprint,
          })
        ) {
          this.abortPendingConnection(pending, {
            status: 'error',
            code: 'CERTIFICATE_UNAUTHORIZED_FOR_ROUTER',
            message: `Certificat client "${pending.clientCN}" non autorisé pour le routeur "${routerId}" après rechargement`,
          });
          abortedPendingConnections++;
        }
      }

      for (const [sessionId, session] of Array.from(this.activeSessions.entries())) {
        if (
          session.routerId === routerId &&
          !this.isCertificateAuthorizedForRouter(nextConfig, {
            clientCN: session.clientCN,
            clientFingerprint: session.clientFingerprint,
          })
        ) {
          this.terminateSession(sessionId, 'CERTIFICATE_UNAUTHORIZED_AFTER_RELOAD');
          terminatedSessions++;
        }
      }
    }

    // 3. Synchronisation de la liste des certificats révoqués si fournie
    if (validatedRevokedCerts !== null) {
      this.revokedCertificates.clear();
      for (const certId of validatedRevokedCerts) {
        this.revokedCertificates.add(certId);
      }

      for (const pending of Array.from(this.pendingConnections)) {
        if (this.isCertificateRevoked(pending.clientCN, pending.clientFingerprint)) {
          this.abortPendingConnection(pending, {
            status: 'error',
            code: 'CERTIFICATE_UNAUTHORIZED_FOR_ROUTER',
            message: 'Certificat client révoqué',
          });
          abortedPendingConnections++;
        }
      }

      for (const [sessionId, session] of Array.from(this.activeSessions.entries())) {
        if (this.isCertificateRevoked(session.clientCN, session.clientFingerprint)) {
          this.terminateSession(sessionId, 'CERTIFICATE_REVOKED');
          terminatedSessions++;
        }
      }
    }

    return {
      totalRouters: this.routerRegistry.size,
      added,
      updated,
      removed,
      revoked,
      terminatedSessions,
      abortedPendingConnections,
    };
  }

  public revokeRouter(routerId: string): void {
    const existing = this.routerRegistry.get(routerId);
    if (existing) {
      existing.isRevoked = true;
      this.routerRegistry.set(routerId, existing);
    }
    // Clôture immédiate de toutes les connexions en cours d'établissement (anti race-condition)
    this.abortPendingForRouter(
      routerId,
      'ROUTER_REVOKED',
      `L'accès au routeur "${routerId}" a été révoqué pendant l'établissement de la connexion`
    );
    // Clôture immédiate de toutes les sessions actives sur ce routeur révoqué
    this.terminateSessionsForRouter(routerId, 'ROUTER_REVOKED');
  }

  public revokeCertificate(cnOrFingerprint: string): void {
    const clean = cnOrFingerprint.trim();
    if (!clean) return;
    this.revokedCertificates.add(clean);

    // Clôture immédiate des connexions en cours d'établissement pour ce certificat
    for (const pending of Array.from(this.pendingConnections)) {
      if (this.isCertificateRevoked(pending.clientCN, pending.clientFingerprint)) {
        this.abortPendingConnection(pending, {
          status: 'error',
          code: 'CERTIFICATE_UNAUTHORIZED_FOR_ROUTER',
          message: 'Certificat client révoqué',
        });
      }
    }

    // Clôture immédiate des sessions actives utilisant ce certificat
    for (const [id, session] of Array.from(this.activeSessions.entries())) {
      if (this.isCertificateRevoked(session.clientCN, session.clientFingerprint)) {
        this.terminateSession(id, 'CERTIFICATE_REVOKED');
      }
    }
  }

  public terminateSessionsForRouter(routerId: string, reason = 'MANUAL_TERMINATION'): number {
    let terminated = 0;
    for (const [id, session] of Array.from(this.activeSessions.entries())) {
      if (session.routerId === routerId) {
        this.terminateSession(id, reason);
        terminated++;
      }
    }
    return terminated;
  }

  public getActiveSessionsCount(): number {
    return this.activeSessions.size;
  }

  public async start(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server = tls.createServer(
        {
          key: this.options.key,
          cert: this.options.cert,
          ca: this.options.ca,
          requestCert: true,
          rejectUnauthorized: true,
        },
        (clientSocket) => this.handleClientConnection(clientSocket)
      );

      this.server.on('error', (err) => {
        reject(err);
      });

      this.server.listen(this.options.port, this.options.host || '127.0.0.1', () => {
        resolve();
      });
    });
  }

  public async stop(): Promise<void> {
    for (const pending of Array.from(this.pendingConnections)) {
      if (pending.connectTimer) {
        clearTimeout(pending.connectTimer);
        pending.connectTimer = null;
      }
      pending.clientSocket.destroy();
      pending.routerSocket.destroy();
    }
    this.pendingConnections.clear();

    for (const session of Array.from(this.activeSessions.values())) {
      session.clientSocket.destroy();
      session.routerSocket.destroy();
    }
    this.activeSessions.clear();

    if (this.server) {
      const serverToClose = this.server;
      this.server = null;
      await new Promise<void>((resolve) => {
        serverToClose.close(() => resolve());
      });
    }
  }

  private isCertificateRevoked(clientCN: string, clientFingerprint: string): boolean {
    if (this.revokedCertificates.has(clientCN)) {
      return true;
    }
    if (!clientFingerprint) {
      return false;
    }
    const normalizedFp = normalizeFingerprint(clientFingerprint);
    for (const revokedEntry of this.revokedCertificates) {
      if (normalizeFingerprint(revokedEntry) === normalizedFp) {
        return true;
      }
    }
    return false;
  }

  private isCertificateAuthorizedForRouter(
    router: AuthorizedRouterConfig,
    certInfo: { clientCN: string; clientFingerprint: string }
  ): boolean {
    if (this.isCertificateRevoked(certInfo.clientCN, certInfo.clientFingerprint)) {
      return false;
    }

    const hasCNs = Array.isArray(router.authorizedCertCNs) && router.authorizedCertCNs.length > 0;
    const hasFingerprints =
      Array.isArray(router.authorizedCertFingerprints) &&
      router.authorizedCertFingerprints.length > 0;

    if (!hasCNs && !hasFingerprints) {
      return false;
    }

    const isCnAuthorized = hasCNs && router.authorizedCertCNs.includes(certInfo.clientCN);
    const normalizedClientFp = normalizeFingerprint(certInfo.clientFingerprint || '');
    const isFingerprintAuthorized =
      hasFingerprints &&
      normalizedClientFp.length > 0 &&
      router.authorizedCertFingerprints!.some((fp) => normalizeFingerprint(fp) === normalizedClientFp);

    if (hasCNs && hasFingerprints) {
      return isCnAuthorized && isFingerprintAuthorized;
    }

    return isCnAuthorized || isFingerprintAuthorized;
  }

  private abortPendingConnection(pending: PendingConnection, error: RelayHandshakeResponse): void {
    if (pending.connectTimer) {
      clearTimeout(pending.connectTimer);
      pending.connectTimer = null;
    }
    this.pendingConnections.delete(pending);
    pending.routerSocket.destroy();
    this.sendErrorAndClose(pending.clientSocket, error);
  }

  private abortPendingForRouter(
    routerId: string,
    code: NonNullable<RelayHandshakeResponse['code']>,
    message: string
  ): number {
    let aborted = 0;
    for (const pending of Array.from(this.pendingConnections)) {
      if (pending.routerId === routerId) {
        this.abortPendingConnection(pending, {
          status: 'error',
          code,
          message,
        });
        aborted++;
      }
    }
    return aborted;
  }

  private handleClientConnection(clientSocket: tls.TLSSocket): void {
    const peerCert = clientSocket.getPeerCertificate();
    if (!peerCert || !peerCert.subject) {
      clientSocket.destroy(new Error('Certificat client manquant'));
      return;
    }

    const rawCN = peerCert.subject.CN;
    const clientCN: string = Array.isArray(rawCN) ? rawCN[0] || 'UNKNOWN' : rawCN || 'UNKNOWN';
    const clientFingerprint = peerCert.fingerprint256 || peerCert.fingerprint || '';

    // Vérification de révocation préalable du certificat
    if (this.isCertificateRevoked(clientCN, clientFingerprint)) {
      this.sendErrorAndClose(clientSocket, {
        status: 'error',
        code: 'CERTIFICATE_UNAUTHORIZED_FOR_ROUTER',
        message: 'Certificat client révoqué',
      });
      return;
    }

    // Vérification de limite globale de concurrence
    if (this.activeSessions.size + this.pendingConnections.size >= this.maxConcurrentConnections) {
      this.sendErrorAndClose(clientSocket, {
        status: 'error',
        code: 'CONCURRENCY_LIMIT_EXCEEDED',
        message: 'Nombre maximum de connexions simultanées atteint sur le relais',
      });
      return;
    }

    let buffer = Buffer.alloc(0);
    let isHandshakeComplete = false;

    // Timeout de handshake initial
    const handshakeTimer = setTimeout(() => {
      if (!isHandshakeComplete) {
        isHandshakeComplete = true;
        clientSocket.removeListener('data', onData);
        this.sendErrorAndClose(clientSocket, {
          status: 'error',
          code: 'INVALID_HANDSHAKE',
          message: 'Délai dépassé pour la négociation initiale du relais',
        });
      }
    }, this.handshakeTimeoutMs);

    const onData = (chunk: Buffer) => {
      if (isHandshakeComplete) {
        return;
      }

      buffer = Buffer.concat([buffer, chunk]);
      const newlineIdx = buffer.indexOf(0x0a); // '\n'

      if (newlineIdx === -1) {
        if (buffer.length > 4096) {
          clearTimeout(handshakeTimer);
          isHandshakeComplete = true;
          clientSocket.removeListener('data', onData);
          this.sendErrorAndClose(clientSocket, {
            status: 'error',
            code: 'INVALID_HANDSHAKE',
            message: 'Trame de négociation trop volumineuse',
          });
        }
        return;
      }

      clearTimeout(handshakeTimer);
      clientSocket.removeListener('data', onData);
      isHandshakeComplete = true;

      const lineBuf = buffer.subarray(0, newlineIdx);
      const remainingBytes = buffer.subarray(newlineIdx + 1);

      this.processHandshake(clientSocket, lineBuf.toString('utf8'), remainingBytes, {
        clientCN,
        clientFingerprint,
      });
    };

    clientSocket.on('data', onData);
    clientSocket.on('error', () => {
      clearTimeout(handshakeTimer);
    });
    clientSocket.on('close', () => {
      clearTimeout(handshakeTimer);
    });
  }

  private isCertificateAuthorizedForControl(certInfo: {
    clientCN: string;
    clientFingerprint: string;
  }): boolean {
    if (this.isCertificateRevoked(certInfo.clientCN, certInfo.clientFingerprint)) {
      return false;
    }
    const hasCNs = this.authorizedControlCertCNs.length > 0;
    const hasFps = this.authorizedControlCertFingerprints.length > 0;
    if (!hasCNs && !hasFps) {
      return false;
    }
    const cnMatch = hasCNs && this.authorizedControlCertCNs.includes(certInfo.clientCN);
    const normFp = normalizeFingerprint(certInfo.clientFingerprint || '');
    const fpMatch =
      hasFps && normFp.length > 0 && this.authorizedControlCertFingerprints.includes(normFp);
    if (hasCNs && hasFps) {
      return cnMatch && fpMatch;
    }
    return cnMatch || fpMatch;
  }

  private sendControlResponseAndClose(
    clientSocket: tls.TLSSocket,
    payload: RelayControlResponse
  ): void {
    if (clientSocket.destroyed) return;
    try {
      clientSocket.write(JSON.stringify(payload) + '\n', () => {
        if (!clientSocket.destroyed) {
          clientSocket.end();
        }
      });
    } catch {
      if (!clientSocket.destroyed) {
        clientSocket.destroy();
      }
    }
  }

  private processControlRequest(
    clientSocket: tls.TLSSocket,
    request: Record<string, unknown>,
    certInfo: { clientCN: string; clientFingerprint: string }
  ): void {
    if (!this.controlHandler) {
      this.sendControlResponseAndClose(clientSocket, {
        status: 'error',
        code: 'CONTROL_PLANE_DISABLED',
        message: 'Le plan de contrôle automatique VPS n’est pas activé sur ce relais mTLS',
      });
      return;
    }

    if (!this.isCertificateAuthorizedForControl(certInfo)) {
      this.sendControlResponseAndClose(clientSocket, {
        status: 'error',
        code: 'CERTIFICATE_UNAUTHORIZED_FOR_CONTROL',
        message: `Certificat client "${certInfo.clientCN}" non autorisé pour le plan de contrôle`,
      });
      return;
    }

    const action = request.action as RelayControlAction;
    if (!ALLOWED_CONTROL_ACTIONS.has(action)) {
      this.sendControlResponseAndClose(clientSocket, {
        status: 'error',
        code: 'INVALID_HANDSHAKE',
        message: `Action de contrôle non autorisée : "${String(request.action || '')}"`,
      });
      return;
    }

    void this.controlHandler(action, request, certInfo)
      .then((res) => {
        this.sendControlResponseAndClose(clientSocket, res);
      })
      .catch((err) => {
        this.sendControlResponseAndClose(clientSocket, {
          status: 'error',
          code: 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : 'Erreur interne du plan de contrôle',
        });
      });
  }

  private processHandshake(
    clientSocket: tls.TLSSocket,
    line: string,
    remainingBytes: Buffer,
    certInfo: { clientCN: string; clientFingerprint: string }
  ): void {
    let request: Record<string, unknown>;
    try {
      const parsed = JSON.parse(line.trim());
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Objet JSON attendu');
      }
      request = parsed as Record<string, unknown>;
    } catch {
      this.sendErrorAndClose(clientSocket, {
        status: 'error',
        code: 'INVALID_HANDSHAKE',
        message: 'JSON de négociation malformé',
      });
      return;
    }

    // 0. Plan de contrôle authentifié (admin.*) sur le même canal mTLS (zéro nouveau port)
    if (typeof request.action === 'string' && request.action.startsWith('admin.')) {
      this.processControlRequest(clientSocket, request, certInfo);
      return;
    }

    // 1. RÈGLE STRICTE : Interdiction absolue de ciblage arbitraire
    if (
      request.host !== undefined ||
      request.ip !== undefined ||
      request.port !== undefined ||
      request.dstPort !== undefined ||
      request.dstIp !== undefined
    ) {
      this.sendErrorAndClose(clientSocket, {
        status: 'error',
        code: 'FORBIDDEN_ARBITRARY_TARGET',
        message: "Spécification directe d'une adresse IP ou d'un port formellement interdite",
      });
      return;
    }

    // 1bis. Transfert de fichier via FTP dans le tunnel (lecture / écriture uniquement)
    if (
      request.action === 'file.read' ||
      request.action === 'file.write' ||
      request.action === 'file.read_batch' ||
      request.action === 'file.write_batch'
    ) {
      this.processFileRequest(clientSocket, request, remainingBytes, certInfo);
      return;
    }

    if (
      request.action !== 'connect' ||
      typeof request.routerId !== 'string' ||
      request.routerId.trim().length === 0
    ) {
      this.sendErrorAndClose(clientSocket, {
        status: 'error',
        code: 'INVALID_HANDSHAKE',
        message: 'Paramètre action="connect" et routerId obligatoires',
      });
      return;
    }

    // Respect strict de la casse (ex: RTR-230a61aeaabe413b)
    const routerId = request.routerId.trim();
    const router = this.routerRegistry.get(routerId);

    // 2. Vérification dans le registre interne
    if (!router) {
      this.sendErrorAndClose(clientSocket, {
        status: 'error',
        code: 'ROUTER_NOT_FOUND',
        message: `Routeur "${routerId}" non répertorié dans le registre de gestion`,
      });
      return;
    }

    if (router.isRevoked) {
      this.sendErrorAndClose(clientSocket, {
        status: 'error',
        code: 'ROUTER_REVOKED',
        message: `L'accès au routeur "${routerId}" a été révoqué`,
      });
      return;
    }

    // 3. Vérification de l'autorisation du certificat client pour ce routeur spécifique
    if (!this.isCertificateAuthorizedForRouter(router, certInfo)) {
      this.sendErrorAndClose(clientSocket, {
        status: 'error',
        code: 'CERTIFICATE_UNAUTHORIZED_FOR_ROUTER',
        message: `Certificat client "${certInfo.clientCN}" non autorisé pour le routeur "${routerId}"`,
      });
      return;
    }

    // 4. Limite de concurrence par routeur
    let routerActiveCount = 0;
    for (const session of this.activeSessions.values()) {
      if (session.routerId === routerId) {
        routerActiveCount++;
      }
    }
    for (const pending of this.pendingConnections) {
      if (pending.routerId === routerId) {
        routerActiveCount++;
      }
    }

    if (routerActiveCount >= this.maxConnectionsPerRouter) {
      this.sendErrorAndClose(clientSocket, {
        status: 'error',
        code: 'CONCURRENCY_LIMIT_EXCEEDED',
        message: `Limite de connexions simultanées atteinte pour le routeur "${routerId}"`,
      });
      return;
    }

    // 5. Connexion TCP vers l'adresse VPN fixe du routeur
    const routerSocket = new net.Socket();
    let isConnectedToRouter = false;

    const pendingItem: PendingConnection = {
      routerId,
      clientSocket,
      routerSocket,
      clientCN: certInfo.clientCN,
      clientFingerprint: certInfo.clientFingerprint,
      connectTimer: null,
    };
    this.pendingConnections.add(pendingItem);

    const onClientAbortBeforeConnect = () => {
      if (!isConnectedToRouter && this.pendingConnections.has(pendingItem)) {
        if (pendingItem.connectTimer) {
          clearTimeout(pendingItem.connectTimer);
          pendingItem.connectTimer = null;
        }
        this.pendingConnections.delete(pendingItem);
        routerSocket.destroy();
      }
    };
    clientSocket.once('close', onClientAbortBeforeConnect);

    pendingItem.connectTimer = setTimeout(() => {
      pendingItem.connectTimer = null;
      this.pendingConnections.delete(pendingItem);
      clientSocket.removeListener('close', onClientAbortBeforeConnect);
      if (!isConnectedToRouter) {
        routerSocket.destroy();
        this.sendErrorAndClose(clientSocket, {
          status: 'error',
          code: 'ROUTER_UNREACHABLE',
          message: `Délai d'attente dépassé vers l'adresse VPN du routeur ${router.vpnIp}:${router.port}`,
        });
      }
    }, this.connectTimeoutMs);

    routerSocket.connect(
      {
        host: router.vpnIp,
        port: router.port,
      },
      () => {
        if (pendingItem.connectTimer) {
          clearTimeout(pendingItem.connectTimer);
          pendingItem.connectTimer = null;
        }
        this.pendingConnections.delete(pendingItem);
        clientSocket.removeListener('close', onClientAbortBeforeConnect);
        isConnectedToRouter = true;

        if (clientSocket.destroyed) {
          routerSocket.destroy();
          return;
        }

        // VÉRIFICATION CRITIQUE DE SÉCURITÉ POST-CONNECT :
        // Le routeur ou le certificat ont-ils été supprimés/révoqués pendant l'établissement TCP ?
        const liveRouter = this.routerRegistry.get(routerId);
        if (!liveRouter) {
          routerSocket.destroy();
          this.sendErrorAndClose(clientSocket, {
            status: 'error',
            code: 'ROUTER_NOT_FOUND',
            message: `Le routeur "${routerId}" a été retiré du registre pendant l'établissement de la connexion`,
          });
          return;
        }

        if (liveRouter.isRevoked) {
          routerSocket.destroy();
          this.sendErrorAndClose(clientSocket, {
            status: 'error',
            code: 'ROUTER_REVOKED',
            message: `L'accès au routeur "${routerId}" a été révoqué pendant l'établissement de la connexion`,
          });
          return;
        }

        if (!this.isCertificateAuthorizedForRouter(liveRouter, certInfo)) {
          routerSocket.destroy();
          this.sendErrorAndClose(clientSocket, {
            status: 'error',
            code: 'CERTIFICATE_UNAUTHORIZED_FOR_ROUTER',
            message: "Certificat client révoqué ou non autorisé pendant l'établissement de la connexion",
          });
          return;
        }

        // Envoi de la confirmation JSON avec saut de ligne
        const responsePayload: RelayHandshakeResponse = {
          status: 'connected',
          routerId: liveRouter.routerId,
        };
        clientSocket.write(JSON.stringify(responsePayload) + '\n');

        // Conservation stricte des octets reçus après le séparateur JSON
        if (remainingBytes.length > 0) {
          routerSocket.write(remainingBytes);
        }

        // Enregistrement de la session active
        const sessionId = `relay-sess-${++this.sessionCounter}`;
        const session: ActiveRelaySession = {
          sessionId,
          routerId: liveRouter.routerId,
          clientSocket,
          routerSocket,
          clientCN: certInfo.clientCN,
          clientFingerprint: certInfo.clientFingerprint,
          establishedAt: new Date(),
        };
        this.activeSessions.set(sessionId, session);

        // Configuration des timeouts d'inactivité
        clientSocket.setTimeout(this.idleTimeoutMs);
        routerSocket.setTimeout(this.idleTimeoutMs);

        const onTimeout = () => {
          this.terminateSession(sessionId, 'IDLE_TIMEOUT');
        };
        clientSocket.on('timeout', onTimeout);
        routerSocket.on('timeout', onTimeout);

        // Établissement du pipe binaire transparent bidirectionnel
        clientSocket.pipe(routerSocket);
        routerSocket.pipe(clientSocket);

        // Fermeture symétrique et idempotente en cas d'erreur ou de fermeture
        let cleaned = false;
        const cleanup = () => {
          if (cleaned) return;
          cleaned = true;
          this.activeSessions.delete(sessionId);
          clientSocket.unpipe(routerSocket);
          routerSocket.unpipe(clientSocket);
          if (!clientSocket.destroyed) {
            clientSocket.destroy();
          }
          if (!routerSocket.destroyed) {
            routerSocket.destroy();
          }
        };

        clientSocket.on('close', cleanup);
        clientSocket.on('error', cleanup);
        routerSocket.on('close', cleanup);
        routerSocket.on('error', cleanup);
      }
    );

    routerSocket.on('error', (err) => {
      if (pendingItem.connectTimer) {
        clearTimeout(pendingItem.connectTimer);
        pendingItem.connectTimer = null;
      }
      this.pendingConnections.delete(pendingItem);
      clientSocket.removeListener('close', onClientAbortBeforeConnect);
      if (!isConnectedToRouter) {
        this.sendErrorAndClose(clientSocket, {
          status: 'error',
          code: 'ROUTER_UNREACHABLE',
          message: `Impossible d'établir la connexion TCP vers ${router.vpnIp}:${router.port} (${err.message})`,
        });
      }
    });
  }

  /**
   * Lecture / écriture d'un fichier du routeur par FTP, exécutée par le relais dans le tunnel.
   * Mêmes contrôles que « connect » (registre, révocation, certificat autorisé pour ce routeur),
   * hôte = adresse VPN du registre, port FTP fixé côté serveur.
   */
  private processFileRequest(
    clientSocket: tls.TLSSocket,
    request: Record<string, unknown>,
    remainingBytes: Buffer,
    certInfo: { clientCN: string; clientFingerprint: string }
  ): void {
    const fail = (code: RelayHandshakeResponse['code'], message: string) =>
      this.sendErrorAndClose(clientSocket, { status: 'error', code, message });

    const isCredential = (v: unknown): v is string =>
      typeof v === 'string' && v.length > 0 && v.length <= 256 && !/[\r\n\0]/.test(v);

    if (typeof request.routerId !== 'string' || request.routerId.trim().length === 0) {
      fail('INVALID_HANDSHAKE', 'Paramètre routerId obligatoire');
      return;
    }
    if (!isCredential(request.username) || !isCredential(request.password)) {
      fail('INVALID_HANDSHAKE', 'Identifiants du routeur manquants ou invalides');
      return;
    }
    const isBatch = request.action === 'file.read_batch' || request.action === 'file.write_batch';
    let remotePath = '';
    let batchPaths: string[] = [];
    let batchSizes: number[] = [];
    try {
      if (request.action === 'file.read_batch') {
        if (!Array.isArray(request.paths) || request.paths.length === 0 || request.paths.length > MAX_BATCH_FILES) {
          throw new Error(`Liste de fichiers invalide (1 à ${MAX_BATCH_FILES})`);
        }
        batchPaths = request.paths.map((x) => validateRouterFilePath(x));
      } else if (request.action === 'file.write_batch') {
        if (!Array.isArray(request.files) || request.files.length === 0 || request.files.length > MAX_BATCH_FILES) {
          throw new Error(`Liste de fichiers invalide (1 à ${MAX_BATCH_FILES})`);
        }
        for (const f of request.files as Array<Record<string, unknown>>) {
          const size = f?.size;
          if (typeof size !== 'number' || !Number.isInteger(size) || size < 0 || size > this.maxFileSizeBytes) {
            throw new Error(`Taille de fichier invalide (maximum ${this.maxFileSizeBytes} octets)`);
          }
          batchPaths.push(validateRouterFilePath(f.path));
          batchSizes.push(size);
        }
        if (batchSizes.reduce((a, b) => a + b, 0) > MAX_BATCH_TOTAL_BYTES) {
          throw new Error(`Lot trop volumineux (maximum ${MAX_BATCH_TOTAL_BYTES} octets)`);
        }
      } else {
        remotePath = validateRouterFilePath(request.path);
      }
    } catch (err) {
      fail('INVALID_HANDSHAKE', err instanceof Error ? err.message : 'Chemin invalide');
      return;
    }

    const routerId = request.routerId.trim();
    const router = this.routerRegistry.get(routerId);
    if (!router) {
      fail('ROUTER_NOT_FOUND', `Routeur "${routerId}" non répertorié dans le registre de gestion`);
      return;
    }
    if (router.isRevoked) {
      fail('ROUTER_REVOKED', `L'accès au routeur "${routerId}" a été révoqué`);
      return;
    }
    if (!this.isCertificateAuthorizedForRouter(router, certInfo)) {
      fail(
        'CERTIFICATE_UNAUTHORIZED_FOR_ROUTER',
        `Certificat client "${certInfo.clientCN}" non autorisé pour le routeur "${routerId}"`
      );
      return;
    }
    const running = this.activeFileTransfers.get(routerId) ?? 0;
    if (running >= 2) {
      fail('CONCURRENCY_LIMIT_EXCEEDED', `Transferts de fichiers simultanés trop nombreux pour "${routerId}"`);
      return;
    }

    const target = {
      host: router.vpnIp,
      port: this.routerFtpPort,
      username: request.username,
      password: request.password,
      timeoutMs: this.fileTransferTimeoutMs,
    };

    const mapError = (err: unknown): RelayHandshakeResponse => {
      const message = err instanceof Error ? err.message : 'Échec du transfert de fichier';
      const code =
        err instanceof RouterFtpError
          ? err.code === 'FTP_NOT_FOUND'
            ? 'FILE_NOT_FOUND'
            : err.code === 'FTP_AUTH_FAILED'
              ? 'FILE_AUTH_FAILED'
              : err.code === 'FTP_TOO_LARGE'
                ? 'FILE_TOO_LARGE'
                : 'FILE_TRANSFER_FAILED'
          : 'FILE_TRANSFER_FAILED';
      return { status: 'error', code, message };
    };

    const track = async (op: () => Promise<void>) => {
      this.activeFileTransfers.set(routerId, (this.activeFileTransfers.get(routerId) ?? 0) + 1);
      try {
        await op();
      } catch (err) {
        this.sendErrorAndClose(clientSocket, mapError(err));
      } finally {
        const left = (this.activeFileTransfers.get(routerId) ?? 1) - 1;
        if (left <= 0) this.activeFileTransfers.delete(routerId);
        else this.activeFileTransfers.set(routerId, left);
      }
    };

    if (isBatch && request.action === 'file.read_batch') {
      const requestedMax =
        typeof request.maxSizeBytes === 'number' && request.maxSizeBytes > 0
          ? Math.min(request.maxSizeBytes, this.maxFileSizeBytes)
          : this.maxFileSizeBytes;
      void track(async () => {
        let count = 0;
        await ftpRetrieveMany(target, batchPaths, requestedMax, async (path, content) => {
          if (clientSocket.destroyed) throw new RouterFtpError('Client déconnecté', 'FTP_UNREACHABLE');
          count++;
          const frame = content
            ? { status: 'file', path, size: content.length }
            : { status: 'file', path, missing: true };
          clientSocket.write(JSON.stringify(frame) + '\n');
          if (content && content.length > 0) {
            // Respecter la contre-pression du socket client entre deux fichiers
            if (!clientSocket.write(content)) {
              await new Promise<void>((resolve) => clientSocket.once('drain', () => resolve()));
            }
          }
        });
        if (clientSocket.destroyed) return;
        const done: RelayHandshakeResponse = { status: 'connected', routerId, size: count };
        clientSocket.end(JSON.stringify(done) + '\n');
      });
      return;
    }

    if (isBatch) {
      // file.write_batch : lire exactement la somme des tailles annoncées, puis écrire dans une seule session FTP
      const total = batchSizes.reduce((a, b) => a + b, 0);
      let receivedBatch = remainingBytes;
      let startedBatch = false;
      const batchTimer = setTimeout(() => {
        if (!startedBatch) {
          clientSocket.removeListener('data', onBatchData);
          fail('FILE_TRANSFER_FAILED', 'Délai dépassé pendant la réception des fichiers à transférer');
        }
      }, this.fileTransferTimeoutMs);
      const startBatch = () => {
        if (startedBatch) return;
        startedBatch = true;
        clearTimeout(batchTimer);
        clientSocket.removeListener('data', onBatchData);
        let offset = 0;
        const files = batchPaths.map((path, i) => {
          const content = receivedBatch.subarray(offset, offset + batchSizes[i]);
          offset += batchSizes[i];
          return { path, content };
        });
        void track(async () => {
          await ftpStoreMany(target, files, (path, index) => {
            if (clientSocket.destroyed) throw new RouterFtpError('Client déconnecté', 'FTP_UNREACHABLE');
            clientSocket.write(JSON.stringify({ status: 'progress', index, path }) + '\n');
          });
          if (clientSocket.destroyed) return;
          const ok: RelayHandshakeResponse = { status: 'connected', routerId, size: files.length };
          clientSocket.end(JSON.stringify(ok) + '\n');
        });
      };
      const onBatchData = (chunk: Buffer) => {
        receivedBatch = Buffer.concat([receivedBatch, chunk]);
        if (receivedBatch.length > total) {
          clearTimeout(batchTimer);
          clientSocket.removeListener('data', onBatchData);
          startedBatch = true;
          fail('INVALID_HANDSHAKE', 'Plus d’octets reçus que la taille annoncée');
          return;
        }
        if (receivedBatch.length === total) startBatch();
      };
      if (receivedBatch.length > total) {
        clearTimeout(batchTimer);
        fail('INVALID_HANDSHAKE', 'Plus d’octets reçus que la taille annoncée');
        return;
      }
      if (receivedBatch.length === total) {
        startBatch();
      } else {
        clientSocket.on('data', onBatchData);
        clientSocket.once('close', () => clearTimeout(batchTimer));
      }
      return;
    }

    if (request.action === 'file.read') {
      const requestedMax =
        typeof request.maxSizeBytes === 'number' && request.maxSizeBytes > 0
          ? Math.min(request.maxSizeBytes, this.maxFileSizeBytes)
          : this.maxFileSizeBytes;
      void track(async () => {
        const content = await ftpRetrieve(target, remotePath, requestedMax);
        if (clientSocket.destroyed) return;
        const header: RelayHandshakeResponse = { status: 'connected', routerId, size: content.length };
        clientSocket.write(JSON.stringify(header) + '\n');
        clientSocket.end(content);
      });
      return;
    }

    // file.write : lire exactement `size` octets après la trame JSON
    const size = request.size;
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 0 || size > this.maxFileSizeBytes) {
      fail('FILE_TOO_LARGE', `Taille de fichier invalide (maximum ${this.maxFileSizeBytes} octets)`);
      return;
    }

    let received = remainingBytes;
    let started = false;
    const uploadTimer = setTimeout(() => {
      if (!started) {
        clientSocket.removeListener('data', onUploadData);
        fail('FILE_TRANSFER_FAILED', 'Délai dépassé pendant la réception du fichier à transférer');
      }
    }, this.fileTransferTimeoutMs);

    const startStore = () => {
      if (started) return;
      started = true;
      clearTimeout(uploadTimer);
      clientSocket.removeListener('data', onUploadData);
      const content = received.subarray(0, size);
      void track(async () => {
        await ftpStore(target, remotePath, content);
        if (clientSocket.destroyed) return;
        const ok: RelayHandshakeResponse = { status: 'connected', routerId, size: content.length };
        clientSocket.end(JSON.stringify(ok) + '\n');
      });
    };

    const onUploadData = (chunk: Buffer) => {
      received = Buffer.concat([received, chunk]);
      if (received.length > size) {
        clearTimeout(uploadTimer);
        clientSocket.removeListener('data', onUploadData);
        started = true;
        fail('INVALID_HANDSHAKE', 'Plus d’octets reçus que la taille annoncée');
        return;
      }
      if (received.length === size) startStore();
    };

    if (received.length > size) {
      clearTimeout(uploadTimer);
      fail('INVALID_HANDSHAKE', 'Plus d’octets reçus que la taille annoncée');
      return;
    }
    if (received.length === size) {
      startStore();
    } else {
      clientSocket.on('data', onUploadData);
      clientSocket.once('close', () => clearTimeout(uploadTimer));
    }
  }

  private terminateSession(sessionId: string, reason: string): void {
    const session = this.activeSessions.get(sessionId);
    if (session) {
      this.activeSessions.delete(sessionId);
      session.clientSocket.unpipe(session.routerSocket);
      session.routerSocket.unpipe(session.clientSocket);
      if (!session.clientSocket.destroyed) {
        session.clientSocket.destroy(new Error(`Fermeture session : ${reason}`));
      }
      if (!session.routerSocket.destroyed) {
        session.routerSocket.destroy(new Error(`Fermeture session : ${reason}`));
      }
    }
  }

  private sendErrorAndClose(clientSocket: tls.TLSSocket, error: RelayHandshakeResponse): void {
    if (clientSocket.destroyed) {
      return;
    }
    try {
      clientSocket.write(JSON.stringify(error) + '\n', () => {
        if (!clientSocket.destroyed) {
          clientSocket.destroy();
        }
      });
    } catch {
      if (!clientSocket.destroyed) {
        clientSocket.destroy();
      }
    }
  }
}
