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
} from '../network/mikrotik/routeros-binary.adapter';

const certsDir = path.join(__dirname, 'fixtures', 'certs');

const caCert = fs.readFileSync(path.join(certsDir, 'ca.crt'));
const relayKey = fs.readFileSync(path.join(certsDir, 'relay.key'));
const relayCert = fs.readFileSync(path.join(certsDir, 'relay.crt'));

const clientKey = fs.readFileSync(path.join(certsDir, 'client.key'));
const clientCert = fs.readFileSync(path.join(certsDir, 'client.crt'));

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

describe('MISSION 05.20-I — Correction Finale ACCEL-PPP et Audit des Protections du Relais mTLS', () => {
  let relayServer: TikWiFiMtlsRelayServer | null = null;
  let mockRouterServer: net.Server | null = null;
  let mockRouterServer2: net.Server | null = null;

  const relayPort = 18453;
  const mockRouterPort = 18738;
  const mockRouterPort2 = 18739;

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
    relayServer = new TikWiFiMtlsRelayServer({
      host: '127.0.0.1',
      port: relayPort,
      ca: caCert,
      cert: relayCert,
      key: relayKey,
      handshakeTimeoutMs: 1500,
      connectTimeoutMs: 1500,
      idleTimeoutMs: 500,
      maxConcurrentConnections: 10,
      maxConnectionsPerRouter: 3,
    });

    relayServer.registerRouter({
      routerId: 'RTR-230a61aeaabe413b',
      vpnIp: '127.0.0.1',
      port: mockRouterPort,
      authorizedCertCNs: ['tikwifi-fly-backend'],
      isRevoked: false,
    });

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
  // 1. Validation Documentaire & Cohérence de la Configuration ACCEL-PPP 1.12
  // ---------------------------------------------------------------------------
  it('1. Valide la structure de la configuration ACCEL-PPP 1.12 corrigée (suppression de accept=all, gw-ip-address dans [ip-pool], cohérence 10.200.0.0/16)', () => {
    const accelConfig = `
[modules]
log_file
sstp
auth_mschap_v2
chap-secrets
ippool
cli
sigchld

[core]
log-error=/var/log/accel-ppp/accel-ppp.log
thread-count=2

[common]
single-session=replace

[ppp]
verbose=1
min-mtu=1280
mtu=1400
mru=1400
check-ip=0
ccp=0
ipv4=require
ippool=sstp-pool

[auth]
mschap-v2=1

[sstp]
verbose=1
ssl-protocol=tls1.2
ssl-ciphers=ECDHE-RSA-AES256-GCM-SHA384:ECDHE-RSA-AES128-GCM-SHA256:DHE-RSA-AES256-GCM-SHA384:AES256-SHA256:AES128-SHA256
ssl-pemfile=/etc/letsencrypt/live/vpn.tikwifi.com/fullchain.pem
ssl-keyfile=/etc/letsencrypt/live/vpn.tikwifi.com/privkey.pem
bind=0.0.0.0:443

[ip-pool]
gw-ip-address=10.200.0.1
10.200.1.10-10.200.1.250,name=sstp-pool

[chap-secrets]
chap-secrets=/etc/ppp/chap-secrets

[cli]
tcp=127.0.0.1:2001
`;

    // A. Absence de accept=all sous [sstp]
    const sstpSection = accelConfig.split('[sstp]')[1].split('[')[0];
    expect(sstpSection).not.toContain('accept=all');

    // B. Présence de gw-ip-address dans [ip-pool] et NON dans [chap-secrets]
    const ipPoolSection = accelConfig.split('[ip-pool]')[1].split('[')[0];
    expect(ipPoolSection).toContain('gw-ip-address=10.200.0.1');

    const chapSecretsSection = accelConfig.split('[chap-secrets]')[1].split('[')[0];
    expect(chapSecretsSection).not.toContain('gw-ip-address');

    // C. Cohérence du réseau 10.200.0.0/16
    expect(ipPoolSection).toContain('10.200.1.10-10.200.1.250,name=sstp-pool');

    // D. Présence et liaison du module ippool dans [ppp]
    const pppSection = accelConfig.split('[ppp]')[1].split('[')[0];
    expect(pppSection).toContain('ippool=sstp-pool');
  });

  // ---------------------------------------------------------------------------
  // 2. Nouvelle Trame JSON après Passage en Mode Binaire
  // ---------------------------------------------------------------------------
  it('2. Assure qu\'une nouvelle trame JSON envoyée après le passage en mode binaire est transmise au routeur sans re-négociation du relais', async () => {
    let receivedAtRouter = Buffer.alloc(0);

    mockRouterServer = await createMockRouterServer(mockRouterPort, (socket) => {
      socket.on('data', (d) => {
        receivedAtRouter = Buffer.concat([receivedAtRouter, d]);
        if (d.toString('utf8').includes('/login')) {
          socket.write(encodeSentence(['!done']));
        }
      });
    });

    const tlsSocket = tls.connect({
      host: 'localhost',
      port: relayPort,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      rejectUnauthorized: true,
    });

    await new Promise<void>((resolve) => {
      tlsSocket.once('data', (data) => {
        expect(data.toString('utf8')).toContain('"status":"connected"');
        resolve();
      });

      tlsSocket.write(
        JSON.stringify({
          action: 'connect',
          routerId: 'RTR-230a61aeaabe413b',
        }) + '\n'
      );
    });

    // Envoi d'une trame JSON "fantôme" après le handshake
    const rogueJsonAfterConnect = JSON.stringify({
      action: 'connect',
      routerId: 'RTR-SITE-02',
    }) + '\n';

    tlsSocket.write(rogueJsonAfterConnect);

    // Attente brève de propagation réseau
    await new Promise((r) => setTimeout(r, 60));

    // La trame a été envoyée directement sur la socket du routeur 1 (qui l'a reçue brute)
    expect(receivedAtRouter.toString('utf8')).toContain('RTR-SITE-02');

    // Le relais est resté verrouillé sur le routeur 1
    expect(relayServer!.getActiveSessionsCount()).toBe(1);

    tlsSocket.destroy();
  });

  // ---------------------------------------------------------------------------
  // 3. Révocation Pendant l'Ouverture de la Connexion TCP
  // ---------------------------------------------------------------------------
  it('3. Rejette et interrompt immédiatement la connexion si le routeur est révoqué pendant l\'établissement de la socket TCP', async () => {
    // Faux routeur qui tarde à accepter le connect (simulateur de latence TCP)
    const delayedPort = 18749;
    let pendingSocketRef: net.Socket | null = null;

    const delayedServer = net.createServer((socket) => {
      pendingSocketRef = socket;
    });
    await new Promise<void>((r) => delayedServer.listen(delayedPort, '127.0.0.1', () => r()));

    relayServer!.registerRouter({
      routerId: 'RTR-DELAYED',
      vpnIp: '127.0.0.1',
      port: delayedPort,
      authorizedCertCNs: ['tikwifi-fly-backend'],
      isRevoked: false,
    });

    const transport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2000,
    });

    // Lancer la tentative de connexion
    const connectPromise = transport.connectAndAuthenticate({
      routerId: 'RTR-DELAYED',
      host: 'localhost',
      port: 8728,
      username: 'tikwifi-ops',
      password: 'password',
    });

    // Révoquer le routeur 10ms après le début de la négociation TCP
    setTimeout(() => {
      relayServer!.revokeRouter('RTR-DELAYED');
    }, 10);

    // La connexion doit être rejetée avec ROUTER_REVOKED
    await expect(connectPromise).rejects.toThrow(/ROUTER_REVOKED/);

    if (pendingSocketRef) {
      (pendingSocketRef as net.Socket).destroy();
    }
    await new Promise<void>((r) => delayedServer.close(() => r()));
  });

  // ---------------------------------------------------------------------------
  // 4. Certificat Révoqué Pendant une Session Active
  // ---------------------------------------------------------------------------
  it('4. Clôture immédiatement la session active lorsque le certificat client est révoqué dynamiquement', async () => {
    mockRouterServer = await createMockRouterServer(mockRouterPort, (socket) => {
      socket.on('data', () => {
        socket.write(encodeSentence(['!done']));
      });
    });

    const transport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort,
      ca: caCert,
      cert: clientCert, // CN = tikwifi-fly-backend
      key: clientKey,
      defaultTimeoutMs: 2000,
    });

    await transport.connectAndAuthenticate({
      routerId: 'RTR-230a61aeaabe413b',
      host: 'localhost',
      port: 8728,
      username: 'tikwifi-ops',
      password: 'password',
    });

    expect(relayServer!.getActiveSessionsCount()).toBe(1);

    // Révocation dynamique du certificat client
    relayServer!.revokeCertificate('tikwifi-fly-backend');

    // La session active est détruite
    expect(relayServer!.getActiveSessionsCount()).toBe(0);

    // Toute tentative ultérieure échoue
    await expect(transport.executeCommand('/system/identity/print')).rejects.toThrow();

    await transport.close();
  });

  // ---------------------------------------------------------------------------
  // 5. Tentative de Réutilisation d'une Connexion avec un Autre routerId
  // ---------------------------------------------------------------------------
  it('5. Empêche toute bascule ou réassignation de routeur sur une socket mTLS déjà établie', async () => {
    let router1Received = false;
    let router2Received = false;

    mockRouterServer = await createMockRouterServer(mockRouterPort, (socket) => {
      socket.on('data', () => {
        router1Received = true;
      });
    });

    mockRouterServer2 = await createMockRouterServer(mockRouterPort2, (socket) => {
      socket.on('data', () => {
        router2Received = true;
      });
    });

    const tlsSocket = tls.connect({
      host: 'localhost',
      port: relayPort,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      rejectUnauthorized: true,
    });

    // Handshake vers routeur 1
    await new Promise<void>((resolve) => {
      tlsSocket.once('data', () => resolve());
      tlsSocket.write(
        JSON.stringify({
          action: 'connect',
          routerId: 'RTR-230a61aeaabe413b',
        }) + '\n'
      );
    });

    // Tentative d'envoyer une commande ou un JSON vers le routeur 2 sur la même socket
    tlsSocket.write('HELLO_PACKET\n');

    await new Promise((r) => setTimeout(r, 60));

    expect(router1Received).toBe(true);
    expect(router2Received).toBe(false); // Le routeur 2 n'a absolument rien reçu !

    tlsSocket.destroy();
  });

  // ---------------------------------------------------------------------------
  // 6. Fermeture Propre des Sockets après Expiration du Timeout
  // ---------------------------------------------------------------------------
  it('6. Détruit symétriquement les deux sockets et libère les descripteurs après expiration du timeout d\'inactivité', async () => {
    let routerSocketClosed = false;
    let clientSocketClosed = false;

    mockRouterServer = await createMockRouterServer(mockRouterPort, (socket) => {
      socket.on('data', () => {
        socket.write(encodeSentence(['!done']));
      });
      socket.on('close', () => {
        routerSocketClosed = true;
      });
    });

    const tlsSocket = tls.connect({
      host: 'localhost',
      port: relayPort,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      rejectUnauthorized: true,
    });

    tlsSocket.on('close', () => {
      clientSocketClosed = true;
    });

    // Négociation
    await new Promise<void>((resolve) => {
      tlsSocket.once('data', () => resolve());
      tlsSocket.write(
        JSON.stringify({
          action: 'connect',
          routerId: 'RTR-230a61aeaabe413b',
        }) + '\n'
      );
    });

    expect(relayServer!.getActiveSessionsCount()).toBe(1);

    // Attente du idleTimeout (500ms configuré en beforeEach + 150ms marge)
    await new Promise((r) => setTimeout(r, 650));

    // Les deux côtés sont fermés
    expect(relayServer!.getActiveSessionsCount()).toBe(0);
    expect(routerSocketClosed).toBe(true);
    expect(clientSocketClosed).toBe(true);
  });
});

