import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import {
  TikWiFiMtlsRelayServer,
} from '../network/mikrotik/mtls-relay.server';
import {
  MtlsRelayRouterOSTransport,
} from '../network/mikrotik/mtls-relay-routeros.transport';
import {
  RouterOSProtocolCodec,
  RouterOSBinaryClientAdapter,
} from '../network/mikrotik/routeros-binary.adapter';
import {
  MikrotikUnreachableError,
} from '../network/mikrotik/mikrotik.errors';

const certsDir = path.join(__dirname, 'fixtures', 'certs');

const caCert = fs.readFileSync(path.join(certsDir, 'ca.crt'));
const relayKey = fs.readFileSync(path.join(certsDir, 'relay.key'));
const relayCert = fs.readFileSync(path.join(certsDir, 'relay.crt'));

const clientKey = fs.readFileSync(path.join(certsDir, 'client.key'));
const clientCert = fs.readFileSync(path.join(certsDir, 'client.crt'));

const otherClientKey = fs.readFileSync(path.join(certsDir, 'other-client.key'));
const otherClientCert = fs.readFileSync(path.join(certsDir, 'other-client.crt'));

const rogueClientKey = fs.readFileSync(path.join(certsDir, 'rogue-client.key'));
const rogueClientCert = fs.readFileSync(path.join(certsDir, 'rogue-client.crt'));

function encodeSentence(words: string[]): Buffer {
  const parts: Buffer[] = [];
  for (const word of words) {
    const wordBuf = Buffer.from(word, 'utf8');
    const lenBuf = RouterOSProtocolCodec.encodeWordLength(wordBuf.length);
    parts.push(lenBuf, wordBuf);
  }
  parts.push(Buffer.from([0x00]));
  return Buffer.concat(parts);
}

describe('MISSION 05.20-H — Validation Exécutable du Relais mTLS et du Transport RouterOS', () => {
  let relayServer: TikWiFiMtlsRelayServer | null = null;
  let mockRouterServer: net.Server | null = null;
  let mockRouterServer2: net.Server | null = null;

  const relayPort = 18443;
  const mockRouterPort = 18728;
  const mockRouterPort2 = 18729;

  const activeSockets = new Set<net.Socket>();

  const createMockRouterServer = (port: number, handler: (socket: net.Socket) => void): Promise<net.Server> => {
    return new Promise((resolve) => {
      const s = net.createServer((socket) => {
        activeSockets.add(socket);
        socket.on('close', () => activeSockets.delete(socket));
        handler(socket);
      });
      s.listen(port, '127.0.0.1', () => resolve(s));
    });
  };

  beforeEach(async () => {
    // Initialisation du relais mTLS de test
    relayServer = new TikWiFiMtlsRelayServer({
      host: '127.0.0.1',
      port: relayPort,
      ca: caCert,
      cert: relayCert,
      key: relayKey,
      handshakeTimeoutMs: 1500,
      connectTimeoutMs: 1500,
      idleTimeoutMs: 2000,
      maxConcurrentConnections: 10,
      maxConnectionsPerRouter: 3,
    });

    // Enregistrement d'un routeur THIBDEV autorisé pour tikwifi-fly-backend
    relayServer.registerRouter({
      routerId: 'RTR-230a61aeaabe413b',
      vpnIp: '127.0.0.1',
      port: mockRouterPort,
      authorizedCertCNs: ['tikwifi-fly-backend'],
      isRevoked: false,
    });

    // Enregistrement d'un second routeur pour tests multi-routeurs
    relayServer.registerRouter({
      routerId: 'RTR-SITE-02',
      vpnIp: '127.0.0.1',
      port: mockRouterPort2,
      authorizedCertCNs: ['tikwifi-fly-backend'],
      isRevoked: false,
    });

    await relayServer.start();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const sock of activeSockets) {
      sock.destroy();
    }
    activeSockets.clear();

    if (mockRouterServer) {
      await new Promise<void>((r) => mockRouterServer!.close(() => r()));
      mockRouterServer = null;
    }
    if (mockRouterServer2) {
      await new Promise<void>((r) => mockRouterServer2!.close(() => r()));
      mockRouterServer2 = null;
    }
    if (relayServer) {
      await relayServer.stop();
      relayServer = null;
    }
  });

  // ---------------------------------------------------------------------------
  // 1. Validation des Certificats Clients (Valide vs Invalide/Rogue)
  // ---------------------------------------------------------------------------
  it('1. Rejette immédiatement un certificat client non signé par la CA TikWiFi (échec TLS)', async () => {
    const transport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort,
      ca: caCert,
      cert: rogueClientCert, // Certificat forgé par une autre autorité
      key: rogueClientKey,
      defaultTimeoutMs: 2000,
    });

    await expect(
      transport.connectAndAuthenticate({
        routerId: 'RTR-230a61aeaabe413b',
        host: 'localhost',
        port: 8728,
        username: 'tikwifi-ops',
        password: 'password',
      })
    ).rejects.toThrow();
  });

  // ---------------------------------------------------------------------------
  // 2. Certificat Autorisé mais routerId Inconnu
  // ---------------------------------------------------------------------------
  it('2. Rejette la connexion si le routerId est inconnu dans le registre interne (ROUTER_NOT_FOUND)', async () => {
    const transport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2000,
    });

    await expect(
      transport.connectAndAuthenticate({
        routerId: 'RTR-INCONNU-999',
        host: 'localhost',
        port: 8728,
        username: 'tikwifi-ops',
        password: 'password',
      })
    ).rejects.toThrow(/ROUTER_NOT_FOUND/);
  });

  // ---------------------------------------------------------------------------
  // 3. Certificat Valide mais Non Autorisé pour ce Routeur Spécifique
  // ---------------------------------------------------------------------------
  it('3. Rejette la connexion si le certificat client n\'est pas spécifiquement habilité pour le routeur demandé (CERTIFICATE_UNAUTHORIZED_FOR_ROUTER)', async () => {
    const transport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort,
      ca: caCert,
      cert: otherClientCert, // CN = other-unauthorized-client (signé par la CA mais non habilité pour RTR-230a)
      key: otherClientKey,
      defaultTimeoutMs: 2000,
    });

    await expect(
      transport.connectAndAuthenticate({
        routerId: 'RTR-230a61aeaabe413b',
        host: 'localhost',
        port: 8728,
        username: 'tikwifi-ops',
        password: 'password',
      })
    ).rejects.toThrow(/CERTIFICATE_UNAUTHORIZED_FOR_ROUTER/);
  });

  // ---------------------------------------------------------------------------
  // 4. Tentative de Fournir une Adresse ou un Port Arbitraire (Fail-Closed)
  // ---------------------------------------------------------------------------
  it('4. Rejette immédiatement toute requête tentant d\'injecter une adresse IP ou un port arbitraire (FORBIDDEN_ARBITRARY_TARGET)', async () => {
    // Connexion TLS manuelle pour tester la protection du protocole relais
    const tlsSocket = tls.connect({
      host: 'localhost',
      port: relayPort,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      rejectUnauthorized: true,
    });

    const responsePromise = new Promise<string>((resolve) => {
      tlsSocket.on('data', (d) => resolve(d.toString('utf8')));
    });

    tlsSocket.write(
      JSON.stringify({
        action: 'connect',
        routerId: 'RTR-230a61aeaabe413b',
        ip: '192.168.1.1', // Champ interdit
        port: 22,          // Champ interdit
      }) + '\n'
    );

    const response = await responsePromise;
    expect(response).toContain('FORBIDDEN_ARBITRARY_TARGET');
    tlsSocket.destroy();
  });

  // ---------------------------------------------------------------------------
  // 5. Routeur VPN Inaccessible (Port fermé ou hors ligne)
  // ---------------------------------------------------------------------------
  it('5. Rapporte fidèlement ROUTER_UNREACHABLE si l\'adresse VPN du routeur ne répond pas', async () => {
    // Aucun mockRouterServer démarré sur mockRouterPort
    const transport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2000,
    });

    await expect(
      transport.connectAndAuthenticate({
        routerId: 'RTR-230a61aeaabe413b',
        host: 'localhost',
        port: 8728,
        username: 'tikwifi-ops',
        password: 'password',
      })
    ).rejects.toThrow(/ROUTER_UNREACHABLE/);
  });

  // ---------------------------------------------------------------------------
  // 6. Réponse JSON et Données Binaires Reçues Ensemble (Zéro Perte d'Octets)
  // ---------------------------------------------------------------------------
  it('6. Préserve rigoureusement les octets binaires RouterOS reçus dans le même paquet que la réponse JSON de négociation', async () => {
    mockRouterServer = await createMockRouterServer(mockRouterPort, (socket) => {
      socket.on('data', (d) => {
        if (d.toString('utf8').includes('/login')) {
          socket.write(encodeSentence(['!done']));
        }
      });
    });

    const transport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2000,
    });

    await transport.connectAndAuthenticate({
      routerId: 'RTR-230a61aeaabe413b',
      host: 'localhost',
      port: 8728,
      username: 'tikwifi-ops',
      password: 'valid-password',
    });

    await transport.close();
  });

  // ---------------------------------------------------------------------------
  // 7. Transmission Binaire Complète et Fragmentation Réseau
  // ---------------------------------------------------------------------------
  it('7. Reconstitue fidèlement les phrases binaires RouterOS fragmentées sur plusieurs paquets TCP à travers le relais', async () => {
    mockRouterServer = await createMockRouterServer(mockRouterPort, (socket) => {
      let step = 0;
      socket.on('data', () => {
        if (step === 0) {
          step++;
          socket.write(encodeSentence(['!done'])); // auth OK
        } else if (step === 1) {
          step++;
          // Envoi d'une phrase fragmentée en morceaux d'octets distincts
          const part1 = encodeSentence(['!re', '=name=THIBDEV']);
          const done = encodeSentence(['!done']);

          socket.write(part1.subarray(0, 4));
          setTimeout(() => socket.write(part1.subarray(4)), 20);
          setTimeout(() => socket.write(done), 40);
        }
      });
    });

    const transport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 3000,
    });

    const adapter = new RouterOSBinaryClientAdapter(
      {
        routerId: 'RTR-230a61aeaabe413b',
        host: 'localhost',
        port: 8728,
        username: 'tikwifi-ops',
        password: 'valid-password',
      },
      transport
    );

    const result = await adapter.getSystemIdentity();
    expect(result.name).toBe('THIBDEV');
  });

  // ---------------------------------------------------------------------------
  // 8. Déconnexion Réseau Pendant l'Exécution d'une Commande
  // ---------------------------------------------------------------------------
  it('8. Détecte et remonte proprement une coupure de socket du routeur pendant une commande en cours', async () => {
    let routerSocketRef: net.Socket;
    mockRouterServer = await createMockRouterServer(mockRouterPort, (socket) => {
      routerSocketRef = socket;
      socket.once('data', () => {
        socket.write(encodeSentence(['!done']));
      });
    });

    const transport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 1500,
    });

    await transport.connectAndAuthenticate({
      routerId: 'RTR-230a61aeaabe413b',
      host: 'localhost',
      port: 8728,
      username: 'tikwifi-ops',
      password: 'valid-password',
    });

    // Simuler un crash/coupure du routeur pendant la seconde commande
    setTimeout(() => {
      if (routerSocketRef) {
        routerSocketRef.destroy();
      }
    }, 50);

    await expect(transport.executeCommand('/ip/hotspot/user/print')).rejects.toThrow(
      MikrotikUnreachableError
    );

    await transport.close();
  });

  // ---------------------------------------------------------------------------
  // 9. Révocation Unitaire Pendant une Session Active
  // ---------------------------------------------------------------------------
  it('9. Clôture immédiatement la session active lorsque le routeur est révoqué dans le registre', async () => {
    mockRouterServer = await createMockRouterServer(mockRouterPort, (socket) => {
      socket.on('data', () => {
        socket.write(encodeSentence(['!done']));
      });
    });

    const transport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2000,
    });

    await transport.connectAndAuthenticate({
      routerId: 'RTR-230a61aeaabe413b',
      host: 'localhost',
      port: 8728,
      username: 'tikwifi-ops',
      password: 'valid-password',
    });

    expect(relayServer!.getActiveSessionsCount()).toBe(1);

    // Révocation dynamique du routeur
    relayServer!.revokeRouter('RTR-230a61aeaabe413b');

    expect(relayServer!.getActiveSessionsCount()).toBe(0);

    // Toute commande ultérieure doit échouer immédiatement
    await expect(transport.executeCommand('/system/identity/print')).rejects.toThrow();

    await transport.close();
  });

  // ---------------------------------------------------------------------------
  // 10. Fermeture Symétrique et Propre des Deux Côtés
  // ---------------------------------------------------------------------------
  it('10. Assure la libération symétrique des sockets lorsque le client TikWiFi se déconnecte', async () => {
    let routerClosed = false;
    mockRouterServer = await createMockRouterServer(mockRouterPort, (socket) => {
      socket.on('data', () => {
        socket.write(encodeSentence(['!done']));
      });
      socket.on('close', () => {
        routerClosed = true;
      });
    });

    const transport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2000,
    });

    await transport.connectAndAuthenticate({
      routerId: 'RTR-230a61aeaabe413b',
      host: 'localhost',
      port: 8728,
      username: 'tikwifi-ops',
      password: 'valid-password',
    });

    expect(relayServer!.getActiveSessionsCount()).toBe(1);

    // Clôture explicite par le client TikWiFi
    await transport.close();

    // Attente brève de propagation de la fermeture TCP
    await new Promise((r) => setTimeout(r, 60));

    expect(relayServer!.getActiveSessionsCount()).toBe(0);
    expect(routerClosed).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // 11. Connexion Inactive et Expiration (Idle Timeout)
  // ---------------------------------------------------------------------------
  it('11. Détruit automatiquement la session inactive après dépassement du délai de garde (idleTimeout)', async () => {
    mockRouterServer = await createMockRouterServer(mockRouterPort, (socket) => {
      socket.on('data', () => {
        socket.write(encodeSentence(['!done']));
      });
    });

    // Relais avec idleTimeout très court (300ms pour le test)
    const shortIdleRelay = new TikWiFiMtlsRelayServer({
      host: '127.0.0.1',
      port: 18444,
      ca: caCert,
      cert: relayCert,
      key: relayKey,
      handshakeTimeoutMs: 1500,
      connectTimeoutMs: 1500,
      idleTimeoutMs: 300,
    });

    shortIdleRelay.registerRouter({
      routerId: 'RTR-230a61aeaabe413b',
      vpnIp: '127.0.0.1',
      port: mockRouterPort,
      authorizedCertCNs: ['tikwifi-fly-backend'],
      isRevoked: false,
    });

    await shortIdleRelay.start();

    const transport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort: 18444,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2000,
    });

    await transport.connectAndAuthenticate({
      routerId: 'RTR-230a61aeaabe413b',
      host: 'localhost',
      port: 8728,
      username: 'tikwifi-ops',
      password: 'valid-password',
    });

    expect(shortIdleRelay.getActiveSessionsCount()).toBe(1);

    // Attendre l'expiration du idleTimeout (300ms + marge)
    await new Promise((r) => setTimeout(r, 450));

    expect(shortIdleRelay.getActiveSessionsCount()).toBe(0);

    await transport.close();
    await shortIdleRelay.stop();
  });

  // ---------------------------------------------------------------------------
  // 12. Plusieurs Routeurs Simultanés sans Mélange de Flux
  // ---------------------------------------------------------------------------
  it('12. Gère plusieurs routeurs simultanément sans interférence ni mélange de flux de données', async () => {
    // Routeur 1 : THIBDEV
    mockRouterServer = await createMockRouterServer(mockRouterPort, (socket) => {
      let step = 0;
      socket.on('data', () => {
        if (step === 0) {
          step++;
          socket.write(encodeSentence(['!done']));
        } else {
          socket.write(encodeSentence(['!re', '=name=THIBDEV']));
          socket.write(encodeSentence(['!done']));
        }
      });
    });

    // Routeur 2 : SITE-02
    mockRouterServer2 = await createMockRouterServer(mockRouterPort2, (socket) => {
      let step = 0;
      socket.on('data', () => {
        if (step === 0) {
          step++;
          socket.write(encodeSentence(['!done']));
        } else {
          socket.write(encodeSentence(['!re', '=name=SITE-02-BORDEAUX']));
          socket.write(encodeSentence(['!done']));
        }
      });
    });

    const transport1 = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
    });

    const transport2 = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
    });

    const adapter1 = new RouterOSBinaryClientAdapter(
      {
        routerId: 'RTR-230a61aeaabe413b',
        host: 'localhost',
        port: 8728,
        username: 'tikwifi-ops',
        password: 'valid-password',
      },
      transport1
    );

    const adapter2 = new RouterOSBinaryClientAdapter(
      {
        routerId: 'RTR-SITE-02',
        host: 'localhost',
        port: 8728,
        username: 'tikwifi-ops',
        password: 'valid-password',
      },
      transport2
    );

    // Requêtes concurrentes
    const [res1, res2] = await Promise.all([
      adapter1.getSystemIdentity(),
      adapter2.getSystemIdentity(),
    ]);

    expect(res1.name).toBe('THIBDEV');
    expect(res2.name).toBe('SITE-02-BORDEAUX');

    // Attente brève de propagation de la fermeture TCP asynchrone
    await new Promise((r) => setTimeout(r, 60));

    expect(relayServer!.getActiveSessionsCount()).toBe(0);
  });
});
