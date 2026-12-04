import tls from 'node:tls';
import net from 'node:net';
import {
  AuthorizedRouterConfig,
  MtlsRelayServerOptions,
  RelayHandshakeResponse,
} from './mtls-relay.types';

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

  constructor(private readonly options: MtlsRelayServerOptions) {
    this.maxConcurrentConnections = options.maxConcurrentConnections ?? 100;
    this.maxConnectionsPerRouter = options.maxConnectionsPerRouter ?? 3;
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? 3000;
    this.connectTimeoutMs = options.connectTimeoutMs ?? 3000;
    this.idleTimeoutMs = options.idleTimeoutMs ?? 30000;
  }

  public registerRouter(router: AuthorizedRouterConfig): void {
    this.routerRegistry.set(router.routerId, { ...router });
  }

  public revokeRouter(routerId: string): void {
    const existing = this.routerRegistry.get(routerId);
    if (existing) {
      existing.isRevoked = true;
      this.routerRegistry.set(routerId, existing);
    }
    // Clôture immédiate de toutes les connexions en cours d'établissement (anti race-condition)
    for (const pending of this.pendingConnections) {
      if (pending.routerId === routerId) {
        pending.routerSocket.destroy();
        this.sendErrorAndClose(pending.clientSocket, {
          status: 'error',
          code: 'ROUTER_REVOKED',
          message: `L'accès au routeur "${routerId}" a été révoqué pendant l'établissement de la connexion`,
        });
        this.pendingConnections.delete(pending);
      }
    }
    // Clôture immédiate de toutes les sessions actives sur ce routeur révoqué
    this.terminateSessionsForRouter(routerId, 'ROUTER_REVOKED');
  }

  public revokeCertificate(cnOrFingerprint: string): void {
    this.revokedCertificates.add(cnOrFingerprint);

    // Clôture immédiate des connexions en cours d'établissement pour ce certificat
    for (const pending of this.pendingConnections) {
      if (pending.clientCN === cnOrFingerprint || pending.clientFingerprint === cnOrFingerprint) {
        pending.routerSocket.destroy();
        this.sendErrorAndClose(pending.clientSocket, {
          status: 'error',
          code: 'CERTIFICATE_UNAUTHORIZED_FOR_ROUTER',
          message: 'Certificat client révoqué',
        });
        this.pendingConnections.delete(pending);
      }
    }

    // Clôture immédiate des sessions actives utilisant ce certificat
    for (const [id, session] of this.activeSessions.entries()) {
      if (session.clientCN === cnOrFingerprint || session.clientFingerprint === cnOrFingerprint) {
        session.clientSocket.destroy(new Error('Certificat client révoqué en cours de session'));
        session.routerSocket.destroy(new Error('Certificat client révoqué en cours de session'));
        this.activeSessions.delete(id);
      }
    }
  }

  public terminateSessionsForRouter(routerId: string, reason = 'MANUAL_TERMINATION'): void {
    for (const [id, session] of this.activeSessions.entries()) {
      if (session.routerId === routerId) {
        session.clientSocket.destroy(new Error(`Session fermée : ${reason}`));
        session.routerSocket.destroy(new Error(`Session fermée : ${reason}`));
        this.activeSessions.delete(id);
      }
    }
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
    for (const pending of this.pendingConnections) {
      pending.clientSocket.destroy();
      pending.routerSocket.destroy();
    }
    this.pendingConnections.clear();

    for (const session of this.activeSessions.values()) {
      session.clientSocket.destroy();
      session.routerSocket.destroy();
    }
    this.activeSessions.clear();

    if (this.server) {
      return new Promise((resolve) => {
        this.server!.close(() => resolve());
      });
    }
  }

  private handleClientConnection(clientSocket: tls.TLSSocket): void {
    const peerCert = clientSocket.getPeerCertificate();
    if (!peerCert || !peerCert.subject) {
      clientSocket.destroy(new Error('Certificat client manquant'));
      return;
    }

    const rawCN = peerCert.subject.CN;
    const clientCN: string = Array.isArray(rawCN) ? rawCN[0] || 'UNKNOWN' : (rawCN || 'UNKNOWN');
    const clientFingerprint = peerCert.fingerprint256 || peerCert.fingerprint || '';

    // Vérification de révocation préalable du certificat
    if (this.revokedCertificates.has(clientCN) || this.revokedCertificates.has(clientFingerprint)) {
      this.sendErrorAndClose(clientSocket, {
        status: 'error',
        code: 'CERTIFICATE_UNAUTHORIZED_FOR_ROUTER',
        message: 'Certificat client révoqué',
      });
      return;
    }

    // Vérification de limite globale de concurrence
    if (this.activeSessions.size >= this.maxConcurrentConnections) {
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
  }

  private processHandshake(
    clientSocket: tls.TLSSocket,
    line: string,
    remainingBytes: Buffer,
    certInfo: { clientCN: string; clientFingerprint: string }
  ): void {
    let request: any;
    try {
      request = JSON.parse(line.trim());
    } catch {
      this.sendErrorAndClose(clientSocket, {
        status: 'error',
        code: 'INVALID_HANDSHAKE',
        message: 'JSON de négociation malformé',
      });
      return;
    }

    // 1. RÈGLE STRICTE : Interdiction absolue de ciblage arbitraire
    if (request.host || request.ip || request.port || request.dstPort || request.dstIp) {
      this.sendErrorAndClose(clientSocket, {
        status: 'error',
        code: 'FORBIDDEN_ARBITRARY_TARGET',
        message: 'Spécification directe d\'une adresse IP ou d\'un port formellement interdite',
      });
      return;
    }

    if (request.action !== 'connect' || !request.routerId || typeof request.routerId !== 'string') {
      this.sendErrorAndClose(clientSocket, {
        status: 'error',
        code: 'INVALID_HANDSHAKE',
        message: 'Paramètre action="connect" et routerId obligatoires',
      });
      return;
    }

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
    const isCnAuthorized = router.authorizedCertCNs.includes(certInfo.clientCN);
    const isFingerprintAuthorized =
      router.authorizedCertFingerprints &&
      router.authorizedCertFingerprints.includes(certInfo.clientFingerprint);

    if (!isCnAuthorized && !isFingerprintAuthorized) {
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
    };
    this.pendingConnections.add(pendingItem);

    const routerConnectTimer = setTimeout(() => {
      this.pendingConnections.delete(pendingItem);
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
        clearTimeout(routerConnectTimer);
        this.pendingConnections.delete(pendingItem);
        isConnectedToRouter = true;

        // VÉRIFICATION CRITIQUE DE SÉCURITÉ POST-CONNECT :
        // Le routeur ou le certificat ont-ils été révoqués pendant l'établissement de la socket TCP ?
        const liveRouter = this.routerRegistry.get(routerId);
        if (!liveRouter || liveRouter.isRevoked) {
          routerSocket.destroy();
          this.sendErrorAndClose(clientSocket, {
            status: 'error',
            code: 'ROUTER_REVOKED',
            message: `L'accès au routeur "${routerId}" a été révoqué pendant l'établissement de la connexion`,
          });
          return;
        }

        if (
          this.revokedCertificates.has(certInfo.clientCN) ||
          this.revokedCertificates.has(certInfo.clientFingerprint)
        ) {
          routerSocket.destroy();
          this.sendErrorAndClose(clientSocket, {
            status: 'error',
            code: 'CERTIFICATE_UNAUTHORIZED_FOR_ROUTER',
            message: 'Certificat client révoqué pendant l\'établissement de la connexion',
          });
          return;
        }

        // Envoi de la confirmation JSON avec saut de ligne
        const responsePayload: RelayHandshakeResponse = {
          status: 'connected',
          routerId: router.routerId,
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
          routerId: router.routerId,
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
        // Une fois le pipe établi, toute nouvelle donnée envoyée par le client (même du texte JSON)
        // est acheminée directement à la socket du routeur et ne peut en aucun cas réassigner
        // la session à un autre routerId.
        clientSocket.pipe(routerSocket);
        routerSocket.pipe(clientSocket);

        // Fermeture symétrique et propre en cas d'erreur ou de fermeture
        const cleanup = () => {
          this.activeSessions.delete(sessionId);
          clientSocket.destroy();
          routerSocket.destroy();
        };

        clientSocket.on('close', cleanup);
        clientSocket.on('error', cleanup);
        routerSocket.on('close', cleanup);
        routerSocket.on('error', cleanup);
      }
    );

    routerSocket.on('error', (err) => {
      clearTimeout(routerConnectTimer);
      this.pendingConnections.delete(pendingItem);
      if (!isConnectedToRouter) {
        this.sendErrorAndClose(clientSocket, {
          status: 'error',
          code: 'ROUTER_UNREACHABLE',
          message: `Impossible d'établir la connexion TCP vers ${router.vpnIp}:${router.port} (${err.message})`,
        });
      }
    });
  }

  private terminateSession(sessionId: string, reason: string): void {
    const session = this.activeSessions.get(sessionId);
    if (session) {
      session.clientSocket.destroy(new Error(`Fermeture session : ${reason}`));
      session.routerSocket.destroy(new Error(`Fermeture session : ${reason}`));
      this.activeSessions.delete(sessionId);
    }
  }

  private sendErrorAndClose(clientSocket: tls.TLSSocket, error: RelayHandshakeResponse): void {
    try {
      clientSocket.write(JSON.stringify(error) + '\n', () => {
        clientSocket.destroy();
      });
    } catch {
      clientSocket.destroy();
    }
  }
}
