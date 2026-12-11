import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import {
  TikWiFiMtlsRelayServer,
  MtlsRelayRouterOSTransport,
  DelegatingMikrotikClientFactory,
  RouterOSProtocolCodec,
  RouterOSBinaryClientAdapter,
  MikrotikUnreachableError,
  IMikrotikClientFactory,
  getDefaultMikrotikClientFactory,
  resolveMtlsRelayClientOptionsFromEnv,
  buildMikrotikConnectionConfig,
} from '../network/mikrotik';
import { RouterService } from '../services/router.service';
import { PlanService } from '../services/plan.service';
import { MikrotikWalledGardenService } from '../services/mikrotik-walled-garden.service';
import { CaptivePortalFileService } from '../services/captive-portal-file.service';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import {
  createRouterInputSchema,
  updateRouterInputSchema,
} from '../domain/schemas/infrastructure.schema';
import { ForbiddenError } from '../errors/AppError';
import {
  InMemoryRouterRepository,
  InMemoryWifiZoneRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryPlanRepository,
} from './mocks/in-memory-repositories';
import { RouterEntity } from '../domain/types';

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

const clientCertFingerprint256 = new crypto.X509Certificate(clientCert).fingerprint256;
const otherClientCertFingerprint256 = new crypto.X509Certificate(otherClientCert).fingerprint256;

const MASTER_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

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

/**
 * Mini serveur RouterOS binaire de test : répond à /login, /system/identity/print,
 * /system/resource/print, /ip/hotspot/user/profile/print, /ip/hotspot/walled-garden/* et /file/print.
 */
function startMockRouterOSServer(
  port: number,
  options?: {
    identity?: string;
    version?: string;
    onCommand?: (words: string[], socket: net.Socket) => boolean | void;
  }
): Promise<{ server: net.Server; sockets: Set<net.Socket>; receivedCommands: string[] }> {
  const sockets = new Set<net.Socket>();
  const receivedCommands: string[] = [];
  const createdProfiles: Array<{ id: string; name: string; onLogin?: string }> = [];

  return new Promise((resolve) => {
    const server = net.createServer((socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      socket.on('error', () => {});

      let buf = Buffer.alloc(0);
      let words: string[] = [];

      socket.on('data', (chunk: Buffer) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length > 0) {
          // Longueur de mot RouterOS sur 1 ou 2 octets (le script de validité dépasse 127 octets)
          let len = buf[0];
          let hdr = 1;
          if ((len & 0xc0) === 0x80) {
            if (buf.length < 2) break;
            len = ((len & 0x3f) << 8) | buf[1];
            hdr = 2;
          } else if ((len & 0x80) !== 0) break;
          if (buf.length < hdr + len) break;
          if (len === 0) {
            buf = buf.subarray(1);
            const sentence = [...words];
            words = [];
            if (sentence.length === 0) continue;
            const cmd = sentence[0];
            receivedCommands.push(cmd);

            if (options?.onCommand && options.onCommand(sentence, socket) === true) {
              continue;
            }

            if (cmd === '/login') {
              socket.write(encodeSentence(['!done']));
            } else if (cmd === '/system/identity/print') {
              socket.write(encodeSentence(['!re', `=name=${options?.identity || 'THIBDEV'}`]));
              socket.write(encodeSentence(['!done']));
            } else if (cmd === '/system/resource/print') {
              socket.write(
                encodeSentence([
                  '!re',
                  `=version=${options?.version || '6.49.6 (long-term)'}`,
                  '=board-name=RB951Ui-2HnD',
                  '=architecture-name=mipsbe',
                  '=uptime=1d02:15:30',
                  '=cpu-load=12',
                  '=free-memory=45000000',
                  '=total-memory=67108864',
                ])
              );
              socket.write(encodeSentence(['!done']));
            } else if (cmd === '/ip/hotspot/user/profile/print') {
              for (const prof of createdProfiles) {
                socket.write(
                  encodeSentence([
                    '!re',
                    `=.id=${prof.id}`,
                    `=name=${prof.name}`,
                    '=shared-users=1',
                    ...(prof.onLogin ? [`=on-login=${prof.onLogin}`] : []),
                  ])
                );
              }
              socket.write(encodeSentence(['!done']));
            } else if (cmd === '/ip/hotspot/user/profile/add') {
              const nameWord = sentence.find((w) => w.startsWith('=name='));
              const profName = nameWord ? nameWord.slice('=name='.length) : 'default';
              const id = `*${10 + createdProfiles.length}`;
              const onLoginWord = sentence.find((w) => w.startsWith('=on-login='));
              createdProfiles.push({ id, name: profName, onLogin: onLoginWord?.slice('=on-login='.length) });
              socket.write(encodeSentence(['!done', `=ret=${id}`]));
            } else if (
              cmd === '/ip/hotspot/walled-garden/print' ||
              cmd === '/ip/hotspot/walled-garden/ip/print'
            ) {
              socket.write(encodeSentence(['!done']));
            } else if (cmd === '/ip/hotspot/profile/print') {
              socket.write(
                encodeSentence(['!re', '=name=hsprof1', '=html-directory=hotspot'])
              );
              socket.write(encodeSentence(['!done']));
            } else if (cmd === '/ip/hotspot/print') {
              socket.write(encodeSentence(['!re', '=name=hotspot1', '=profile=hsprof1']));
              socket.write(encodeSentence(['!done']));
            } else if (cmd === '/file/print') {
              socket.write(
                encodeSentence([
                  '!re',
                  '=.id=*1',
                  '=name=hotspot/login.html',
                  '=type=.html file',
                  '=size=8192',
                  '=creation-time=dec/01/2026 10:00:00',
                ])
              );
              socket.write(encodeSentence(['!done']));
            } else {
              socket.write(encodeSentence(['!done']));
            }
          } else {
            words.push(buf.subarray(hdr, hdr + len).toString('utf8'));
            buf = buf.subarray(hdr + len);
          }
        }
      });
    });

    server.listen(port, '127.0.0.1', () => resolve({ server, sockets, receivedCommands }));
  });
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 1500): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe('MISSION 06.06 — Préparation technique SSTP + Relais mTLS + Raccordement Routes Métier', () => {
  const repoRoot = path.resolve(__dirname, '../../..');
  const relayDir = path.join(repoRoot, 'deploy', 'vps', 'relay');

  let relayServer: TikWiFiMtlsRelayServer | null = null;
  const openServers: Array<{ server: net.Server; sockets: Set<net.Socket> }> = [];
  const openTlsSockets: tls.TLSSocket[] = [];

  const RELAY_PORT = 19443;
  const ROUTER_1_PORT = 19728;
  const ROUTER_2_PORT = 19729;
  const ROUTER_3_PORT = 19730;
  const OFFLINE_PORT = 19799;

  beforeEach(() => {
    relayServer = null;
  });

  afterEach(async () => {
    for (const sock of openTlsSockets) {
      if (!sock.destroyed) sock.destroy();
    }
    openTlsSockets.length = 0;

    if (relayServer) {
      await relayServer.stop();
      relayServer = null;
    }

    for (const item of openServers) {
      for (const s of item.sockets) {
        if (!s.destroyed) s.destroy();
      }
      await new Promise<void>((resolve) => item.server.close(() => resolve()));
    }
    openServers.length = 0;
  });

  // =========================================================================
  // 1. COMPILATION COMPLÈTE DU DAEMON RELAIS & SYNCHRONISATION DES SOURCES
  // =========================================================================
  it(
    '1. Compile réellement le daemon mTLS (deploy/vps/relay) sans erreur TypeScript et garde les sources synchronisées',
    () => {
      // Vérifie la synchronisation stricte entre backend et deploy/vps/relay
      const backendTypes = fs.readFileSync(
        path.join(repoRoot, 'backend/src/network/mikrotik/mtls-relay.types.ts'),
        'utf8'
      );
      const relayTypes = fs.readFileSync(
        path.join(relayDir, 'src/mtls-relay.types.ts'),
        'utf8'
      );
      const backendServer = fs.readFileSync(
        path.join(repoRoot, 'backend/src/network/mikrotik/mtls-relay.server.ts'),
        'utf8'
      );
      const relayServerSrc = fs.readFileSync(
        path.join(relayDir, 'src/mtls-relay.server.ts'),
        'utf8'
      );

      const normalizeEol = (s: string) => s.replace(/\r\n/g, '\n');
      expect(normalizeEol(relayTypes)).toBe(normalizeEol(backendTypes));
      expect(normalizeEol(relayServerSrc)).toBe(normalizeEol(backendServer));

      // Exécute la compilation TypeScript réelle du démon relais via le binaire tsc du relais
      const tscBin = path.join(
        relayDir,
        'node_modules',
        '.bin',
        process.platform === 'win32' ? 'tsc.cmd' : 'tsc'
      );
      execSync(`"${tscBin}" -p tsconfig.json`, { cwd: relayDir, stdio: 'pipe' });

      expect(fs.existsSync(path.join(relayDir, 'dist/daemon.js'))).toBe(true);
      expect(fs.existsSync(path.join(relayDir, 'dist/mtls-relay.server.js'))).toBe(true);
      expect(fs.existsSync(path.join(relayDir, 'dist/registry.js'))).toBe(true);

      // Vérifie que routers.json.template utilise la casse exacte Firestore RTR-230a61aeaabe413b
      const templateRaw = fs.readFileSync(
        path.join(repoRoot, 'deploy/vps/config/routers.json.template'),
        'utf8'
      );
      const parsedTemplate = JSON.parse(templateRaw);
      expect(parsedTemplate[0].routerId).toBe('RTR-230a61aeaabe413b');

      // Vérifie que 04-setup-mtls-relay.sh ne masque plus les erreurs avec || true
      const setupScript = fs.readFileSync(
        path.join(repoRoot, 'deploy/vps/scripts/04-setup-mtls-relay.sh'),
        'utf8'
      );
      expect(setupScript).not.toContain('npm run build || true');
      expect(setupScript).not.toContain('npm install --omit=dev || true');
    },
    45000
  );

  // =========================================================================
  // 2. CONNEXION D'UN ROUTEUR AUTORISÉ (INITIALISÉ VIA authorizedRouters)
  // =========================================================================
  it('2. Autorise la connexion mTLS d\'un routeur déclaré via options.authorizedRouters en respectant strictement la casse RTR-230a61aeaabe413b', async () => {
    const mock = await startMockRouterOSServer(ROUTER_1_PORT, { identity: 'THIBDEV' });
    openServers.push(mock);

    relayServer = new TikWiFiMtlsRelayServer({
      host: '127.0.0.1',
      port: RELAY_PORT,
      ca: caCert,
      cert: relayCert,
      key: relayKey,
      authorizedRouters: [
        {
          routerId: 'RTR-230a61aeaabe413b',
          vpnIp: '127.0.0.1',
          port: ROUTER_1_PORT,
          authorizedCertCNs: ['tikwifi-fly-backend'],
          authorizedCertFingerprints: [clientCertFingerprint256],
          isRevoked: false,
        },
      ],
    });
    await relayServer.start();

    const transport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort: RELAY_PORT,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2500,
    });

    await transport.connectAndAuthenticate({
      routerId: 'RTR-230a61aeaabe413b',
      host: '10.200.1.10',
      port: 8728,
      username: 'tikwifi-ops',
      password: 'secret',
      expectedRosVersion: 'v6',
      connectionMode: 'mtls-relay',
    });

    const res = await transport.executeCommand('/system/identity/print');
    expect(res.find((s) => s.replyType === '!re')?.attributes.name).toBe('THIBDEV');
    await transport.close();

    // Respect strict de la casse : la variante minuscule doit être rejetée
    const wrongCaseTransport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort: RELAY_PORT,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2500,
    });

    await expect(
      wrongCaseTransport.connectAndAuthenticate({
        routerId: 'rtr-230a61aeaabe413b',
        host: '10.200.1.10',
        port: 8728,
        username: 'tikwifi-ops',
        password: 'secret',
        expectedRosVersion: 'v6',
        connectionMode: 'mtls-relay',
      })
    ).rejects.toThrow(/ROUTER_NOT_FOUND/);
  });

  // =========================================================================
  // 3 & 6. REJET CERTIFICAT NON AUTORISÉ & CORRESPONDANCE ROUTEUR <-> CERTIFICAT
  // =========================================================================
  it('3 & 6. Rejette un certificat non autorisé, un certificat CA inconnu, et vérifie la correspondance stricte routeur <-> certificat (CN + fingerprint)', async () => {
    const mock1 = await startMockRouterOSServer(ROUTER_1_PORT, { identity: 'THIBDEV' });
    const mock2 = await startMockRouterOSServer(ROUTER_2_PORT, { identity: 'SITE-02' });
    openServers.push(mock1, mock2);

    relayServer = new TikWiFiMtlsRelayServer({
      host: '127.0.0.1',
      port: RELAY_PORT,
      ca: caCert,
      cert: relayCert,
      key: relayKey,
      authorizedRouters: [
        {
          routerId: 'RTR-230a61aeaabe413b',
          vpnIp: '127.0.0.1',
          port: ROUTER_1_PORT,
          authorizedCertCNs: ['tikwifi-fly-backend'],
          authorizedCertFingerprints: [clientCertFingerprint256],
          isRevoked: false,
        },
        {
          routerId: 'RTR-SITE-02',
          vpnIp: '127.0.0.1',
          port: ROUTER_2_PORT,
          authorizedCertCNs: ['other-service'],
          authorizedCertFingerprints: [otherClientCertFingerprint256],
          isRevoked: false,
        },
      ],
    });
    await relayServer.start();

    // A. Certificat signé par une autre CA (rogue) -> rejet TLS immédiat
    const rogueTransport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort: RELAY_PORT,
      ca: caCert,
      cert: rogueClientCert,
      key: rogueClientKey,
      defaultTimeoutMs: 2000,
    });
    await expect(
      rogueTransport.connectAndAuthenticate({
        routerId: 'RTR-230a61aeaabe413b',
        host: '10.200.1.10',
        port: 8728,
        username: 'tikwifi-ops',
        password: 'secret',
        expectedRosVersion: 'v6',
      })
    ).rejects.toThrow();

    // B. Certificat valide "other-service" tentant d'accéder à RTR-230a61aeaabe413b -> rejeté
    const wrongRouterTransport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort: RELAY_PORT,
      ca: caCert,
      cert: otherClientCert,
      key: otherClientKey,
      defaultTimeoutMs: 2000,
    });
    await expect(
      wrongRouterTransport.connectAndAuthenticate({
        routerId: 'RTR-230a61aeaabe413b',
        host: '10.200.1.10',
        port: 8728,
        username: 'tikwifi-ops',
        password: 'secret',
        expectedRosVersion: 'v6',
      })
    ).rejects.toThrow(/CERTIFICATE_UNAUTHORIZED_FOR_ROUTER/);

    // C. Certificat valide "tikwifi-fly-backend" tentant d'accéder à RTR-SITE-02 -> rejeté
    const crossRouterTransport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort: RELAY_PORT,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2000,
    });
    await expect(
      crossRouterTransport.connectAndAuthenticate({
        routerId: 'RTR-SITE-02',
        host: '10.200.1.11',
        port: 8728,
        username: 'tikwifi-ops',
        password: 'secret',
        expectedRosVersion: 'v6',
      })
    ).rejects.toThrow(/CERTIFICATE_UNAUTHORIZED_FOR_ROUTER/);

    // D. Pinning CN + mauvais fingerprint -> rejeté même si le CN correspond
    relayServer.registerRouter({
      routerId: 'RTR-PINNED-MISMATCH',
      vpnIp: '127.0.0.1',
      port: ROUTER_1_PORT,
      authorizedCertCNs: ['tikwifi-fly-backend'],
      authorizedCertFingerprints: ['00:11:22:33:44:55:66:77:88:99'],
      isRevoked: false,
    });
    const badPinTransport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort: RELAY_PORT,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2000,
    });
    await expect(
      badPinTransport.connectAndAuthenticate({
        routerId: 'RTR-PINNED-MISMATCH',
        host: '10.200.1.10',
        port: 8728,
        username: 'tikwifi-ops',
        password: 'secret',
        expectedRosVersion: 'v6',
      })
    ).rejects.toThrow(/CERTIFICATE_UNAUTHORIZED_FOR_ROUTER/);
  });

  // =========================================================================
  // 4 & 5. RÉVOCATION + RECHARGEMENT REGISTRE (AJOUT, MODIF, SUPPRESSION)
  // =========================================================================
  it('4 & 5. Gère les révocations et le rechargement atomique reloadRegistry (ajout, modification, suppression et coupure des sessions actives)', async () => {
    const mock1 = await startMockRouterOSServer(ROUTER_1_PORT, { identity: 'THIBDEV' });
    const mock2 = await startMockRouterOSServer(ROUTER_2_PORT, { identity: 'SITE-02' });
    const mock3 = await startMockRouterOSServer(ROUTER_3_PORT, { identity: 'SITE-03' });
    openServers.push(mock1, mock2, mock3);

    relayServer = new TikWiFiMtlsRelayServer({
      host: '127.0.0.1',
      port: RELAY_PORT,
      ca: caCert,
      cert: relayCert,
      key: relayKey,
      authorizedRouters: [
        {
          routerId: 'RTR-230a61aeaabe413b',
          vpnIp: '127.0.0.1',
          port: ROUTER_1_PORT,
          authorizedCertCNs: ['tikwifi-fly-backend'],
          isRevoked: false,
        },
        {
          routerId: 'RTR-TO-REMOVE',
          vpnIp: '127.0.0.1',
          port: ROUTER_2_PORT,
          authorizedCertCNs: ['tikwifi-fly-backend'],
          isRevoked: false,
        },
        {
          routerId: 'RTR-ALREADY-REVOKED',
          vpnIp: '127.0.0.1',
          port: ROUTER_2_PORT,
          authorizedCertCNs: ['tikwifi-fly-backend'],
          isRevoked: true,
        },
      ],
    });
    await relayServer.start();

    // Routeur initialement révoqué -> rejeté immédiatement
    const revokedInitTransport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort: RELAY_PORT,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2000,
    });
    await expect(
      revokedInitTransport.connectAndAuthenticate({
        routerId: 'RTR-ALREADY-REVOKED',
        host: '10.200.1.99',
        port: 8728,
        username: 'tikwifi-ops',
        password: 'secret',
        expectedRosVersion: 'v6',
      })
    ).rejects.toThrow(/ROUTER_REVOKED/);

    // Ouvrir deux sessions actives : une sur RTR-230a61aeaabe413b, une sur RTR-TO-REMOVE
    const openSession = async (routerId: string): Promise<tls.TLSSocket> => {
      const sock = tls.connect({
        host: 'localhost',
        port: RELAY_PORT,
        ca: caCert,
        cert: clientCert,
        key: clientKey,
        rejectUnauthorized: true,
      });
      openTlsSockets.push(sock);
      await new Promise<void>((resolve, reject) => {
        sock.once('error', reject);
        sock.once('data', (d) => {
          if (d.toString('utf8').includes('"status":"connected"')) resolve();
          else reject(new Error(d.toString('utf8')));
        });
        sock.write(JSON.stringify({ action: 'connect', routerId }) + '\n');
      });
      return sock;
    };

    const sessThibdev = await openSession('RTR-230a61aeaabe413b');
    const sessToRemove = await openSession('RTR-TO-REMOVE');
    expect(relayServer.getActiveSessionsCount()).toBe(2);

    // Rechargement invalide -> échoue sans corrompre les 3 routeurs ni fermer les 2 sessions
    expect(() =>
      relayServer!.reloadRegistry([
        {
          routerId: '',
          vpnIp: '127.0.0.1',
          port: 8728,
          authorizedCertCNs: ['tikwifi-fly-backend'],
          isRevoked: false,
        },
      ])
    ).toThrow();
    expect(relayServer.getRegisteredRouters().length).toBe(3);
    expect(relayServer.getActiveSessionsCount()).toBe(2);

    // Rechargement valide (type SIGHUP) :
    // - RTR-230a61aeaabe413b révoqué (isRevoked: true) -> doit fermer sessThibdev
    // - RTR-TO-REMOVE supprimé du tableau -> doit fermer sessToRemove et disparaître du registre
    // - RTR-NEW-SITE-03 ajouté -> doit devenir immédiatement connectable
    const report = relayServer.reloadRegistry([
      {
        routerId: 'RTR-230a61aeaabe413b',
        vpnIp: '127.0.0.1',
        port: ROUTER_1_PORT,
        authorizedCertCNs: ['tikwifi-fly-backend'],
        isRevoked: true,
      },
      {
        routerId: 'RTR-NEW-SITE-03',
        vpnIp: '127.0.0.1',
        port: ROUTER_3_PORT,
        authorizedCertCNs: ['tikwifi-fly-backend'],
        isRevoked: false,
      },
    ]);

    expect(report.added).toEqual(['RTR-NEW-SITE-03']);
    expect(report.removed.sort()).toEqual(['RTR-ALREADY-REVOKED', 'RTR-TO-REMOVE']);
    expect(report.revoked).toEqual(['RTR-230a61aeaabe413b']);
    expect(report.terminatedSessions).toBe(2);
    expect(relayServer.getActiveSessionsCount()).toBe(0);

    await waitForCondition(() => sessThibdev.destroyed && sessToRemove.destroyed);

    // Le routeur supprimé est désormais rejeté en ROUTER_NOT_FOUND
    const removedTransport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort: RELAY_PORT,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2000,
    });
    await expect(
      removedTransport.connectAndAuthenticate({
        routerId: 'RTR-TO-REMOVE',
        host: '10.200.1.11',
        port: 8728,
        username: 'tikwifi-ops',
        password: 'secret',
        expectedRosVersion: 'v6',
      })
    ).rejects.toThrow(/ROUTER_NOT_FOUND/);

    // Le routeur révoqué est rejeté en ROUTER_REVOKED
    const revokedTransport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort: RELAY_PORT,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2000,
    });
    await expect(
      revokedTransport.connectAndAuthenticate({
        routerId: 'RTR-230a61aeaabe413b',
        host: '10.200.1.10',
        port: 8728,
        username: 'tikwifi-ops',
        password: 'secret',
        expectedRosVersion: 'v6',
      })
    ).rejects.toThrow(/ROUTER_REVOKED/);

    // Le nouveau routeur ajouté fonctionne immédiatement
    const newTransport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort: RELAY_PORT,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2000,
    });
    await newTransport.connectAndAuthenticate({
      routerId: 'RTR-NEW-SITE-03',
      host: '10.200.1.12',
      port: 8728,
      username: 'tikwifi-ops',
      password: 'secret',
      expectedRosVersion: 'v6',
    });
    const idResp = await newTransport.executeCommand('/system/identity/print');
    expect(idResp.find((s) => s.replyType === '!re')?.attributes.name).toBe('SITE-03');

    // Modification d'ACL sur RTR-NEW-SITE-03 (retrait du CN autorisé) -> coupe la session active
    const aclReport = relayServer.reloadRegistry([
      {
        routerId: 'RTR-NEW-SITE-03',
        vpnIp: '127.0.0.1',
        port: ROUTER_3_PORT,
        authorizedCertCNs: ['other-service'],
        isRevoked: false,
      },
    ]);
    expect(aclReport.updated).toEqual(['RTR-NEW-SITE-03']);
    expect(aclReport.terminatedSessions).toBe(1);
    expect(relayServer.getActiveSessionsCount()).toBe(0);
    await newTransport.close();
  });

  // =========================================================================
  // 7. ROUTAGE DES OPÉRATIONS MÉTIER VERS LE TRANSPORT mTLS & CÂBLAGE ROUTES
  // =========================================================================
  it('7. Route les opérations métier (RouterService, PlanService, WalledGardenService, CaptivePortalFileService) vers le relais mTLS et vérifie le câblage des 5 routes', async () => {
    const mock = await startMockRouterOSServer(ROUTER_1_PORT, {
      identity: 'THIBDEV',
      version: '6.49.6 (long-term)',
    });
    openServers.push(mock);

    relayServer = new TikWiFiMtlsRelayServer({
      host: '127.0.0.1',
      port: RELAY_PORT,
      ca: caCert,
      cert: relayCert,
      key: relayKey,
      authorizedRouters: [
        {
          routerId: 'RTR-230a61aeaabe413b',
          vpnIp: '127.0.0.1',
          port: ROUTER_1_PORT,
          authorizedCertCNs: ['tikwifi-fly-backend'],
          isRevoked: false,
        },
      ],
    });
    await relayServer.start();

    let directFactoryInvoked = false;
    const forbiddenDirectFactory: IMikrotikClientFactory = {
      createClient: () => {
        directFactoryInvoked = true;
        throw new Error('DIRECT TCP INTERDIT');
      },
    };

    const delegatingFactory = new DelegatingMikrotikClientFactory(
      forbiddenDirectFactory,
      undefined,
      {
        allowDirectTcpGlobal: false,
        mtlsRelayOptions: {
          relayHost: 'localhost',
          relayPort: RELAY_PORT,
          ca: caCert,
          cert: clientCert,
          key: clientKey,
          defaultTimeoutMs: 3000,
        },
      }
    );

    const routerRepo = new InMemoryRouterRepository();
    const zoneRepo = new InMemoryWifiZoneRepository();
    const auditLogRepo = new InMemoryAuditLogRepository();
    const lockRepo = new InMemoryUniqueLockRepository();
    const planRepo = new InMemoryPlanRepository();

    const zone = await zoneRepo.create({
      name: 'Zone Pilote Baguida',
      description: null,
      routerIds: ['RTR-230a61aeaabe413b'],
      status: 'active',
    });

    const encCreds = RouterCryptoUtil.encryptCredentials(
      { username: 'tikwifi-ops', password: 'secret-password' },
      MASTER_KEY_HEX
    );

    const thibdev: RouterEntity = await routerRepo.create(
      {
        name: 'THIBDEV',
        ipAddress: '10.200.1.10',
        apiPort: 8728,
        rosVersion: 'v6',
        status: 'offline',
        lastSeenAt: null,
        zoneIds: [zone.id],
        credentialsEncrypted: encCreds,
        connectionMode: 'mtls-relay',
        agentId: null,
        allowDirectTcp: false,
        macAddress: null,
        model: 'RB951Ui-2HnD',
        uptimeSeconds: null,
        notes: 'Routeur pilote SSTP/mTLS',
      },
      'RTR-230a61aeaabe413b'
    );

    // A. RouterService.testRouterConnection -> passe par le relais mTLS
    const routerService = new RouterService(
      routerRepo,
      auditLogRepo,
      lockRepo,
      zoneRepo,
      delegatingFactory,
      MASTER_KEY_HEX
    );
    const connTest = await routerService.testRouterConnection(thibdev.id, {
      actorId: 'admin-1',
      actorRole: 'super_admin',
    });
    expect(connTest.connection.connected).toBe(true);
    expect(connTest.connection.identity).toBe('THIBDEV');
    expect(connTest.connection.rosMajorVersion).toBe('v6');
    expect(connTest.router.connectionMode).toBe('mtls-relay');
    expect(directFactoryInvoked).toBe(false);

    // B. PlanService.syncPlanProfile -> passe par le relais mTLS
    const planService = new PlanService(
      planRepo,
      auditLogRepo,
      lockRepo,
      routerRepo,
      zoneRepo,
      delegatingFactory,
      MASTER_KEY_HEX
    );
    const plan = await planRepo.create({
      name: 'Pass 10h Pilote',
      description: null,
      zoneId: zone.id,
      routerId: thibdev.id,
      priceAmountXOF: 100,
      currency: 'XOF',
      durationMinutes: 600,
      timeAccountingMode: 'calendar_validity',
      expirationMode: 'first_login_relative',
      calendarExpiryAfterFirstLoginMinutes: 600,
      dataLimitBytes: null,
      rateLimit: '2M/2M',
      mikrotikProfile: 'prof-10h-pilote',
      sharedUsers: 1,
      lockToMacOnFirstLogin: true,
      isActive: true,
      isPublic: true,
      sortOrder: 1,
    } as any);
    const syncedPlan = await planService.syncPlanProfileOnRouter(plan.id, {
      actorId: 'admin-1',
      actorRole: 'super_admin',
    });
    expect(syncedPlan.mikrotikProfile).toBe('prof-10h-pilote');
    expect(mock.receivedCommands).toContain('/ip/hotspot/user/profile/add');
    expect(directFactoryInvoked).toBe(false);

    // C. MikrotikWalledGardenService.listRules -> passe par le relais mTLS
    const wgService = new MikrotikWalledGardenService({
      routerRepo,
      clientFactory: delegatingFactory,
      masterKeyHexOverride: MASTER_KEY_HEX,
    });
    const wgResult = await wgService.listRules(thibdev.id);
    expect(wgResult.routerId).toBe('RTR-230a61aeaabe413b');
    expect(mock.receivedCommands).toContain('/ip/hotspot/walled-garden/print');
    expect(directFactoryInvoked).toBe(false);

    // D. CaptivePortalFileService : lecture fichier > 4095 octets en mode mtls-relay
    //    ne tente JAMAIS une connexion FTP TCP directe et lève une erreur explicite
    const dummyBackupRepo: any = {
      findById: async () => null,
      findByRouterId: async () => [],
      create: async (d: any) => d,
    };
    const portalFileService = new CaptivePortalFileService(
      routerRepo,
      zoneRepo,
      dummyBackupRepo,
      auditLogRepo,
      delegatingFactory,
      MASTER_KEY_HEX
    );
    const explored = await portalFileService.exploreRouterHotspotFiles(thibdev.id, {
      actorId: 'admin-1',
      actorRole: 'super_admin',
    });
    expect(explored.entries.some((f) => f.relativePath === 'login.html')).toBe(true);
    await expect(
      portalFileService.previewRouterHotspotFile(thibdev.id, 'login.html', {
        actorId: 'admin-1',
        actorRole: 'super_admin',
      })
      // Le relais tente le FTP dans le tunnel ; le routeur de test n'a pas de FTP -> consigne claire
    ).rejects.toThrow(/n'autorise pas encore Mikxalink à récupérer les fichiers du portail/);
    expect(directFactoryInvoked).toBe(false);

    // E. Vérifie statiquement que les 5 routes métier n'instancient plus RouterOSBinaryClientFactory directement
    for (const relRoute of [
      'backend/src/routes/router.routes.ts',
      'backend/src/routes/captive-portal.routes.ts',
      'backend/src/routes/batch.routes.ts',
      'backend/src/routes/plan.routes.ts',
      'backend/src/routes/public.routes.ts',
    ]) {
      const content = fs.readFileSync(path.join(repoRoot, relRoute), 'utf8');
      expect(content).not.toContain('new RouterOSBinaryClientFactory(');
    }

    // F. Vérifie que getDefaultMikrotikClientFactory() retourne bien DelegatingMikrotikClientFactory
    const prevSim = process.env.USE_MIKROTIK_SIMULATOR;
    try {
      delete process.env.USE_MIKROTIK_SIMULATOR;
      expect(getDefaultMikrotikClientFactory()).toBeInstanceOf(DelegatingMikrotikClientFactory);
    } finally {
      if (prevSim !== undefined) process.env.USE_MIKROTIK_SIMULATOR = prevSim;
    }
  });

  // =========================================================================
  // 8. ABSENCE DE FALLBACK TCP DIRECT NON AUTORISÉ & SCHÉMAS DE CONNEXION
  // =========================================================================
  it('8. Interdit tout repli TCP direct non autorisé (mTLS non configuré, gateway hors ligne, mode absent, schémas Zod)', () => {
    let directCalls = 0;
    const spyDirectFactory: IMikrotikClientFactory = {
      createClient: () => {
        directCalls++;
        return {} as any;
      },
    };

    // A. Mode mtls-relay sans options mTLS configurées -> erreur explicite même si allowDirectTcpGlobal=true
    const factoryWithoutMtls = new DelegatingMikrotikClientFactory(spyDirectFactory, undefined, {
      allowDirectTcpGlobal: true,
    });
    expect(() =>
      factoryWithoutMtls.createClient({
        routerId: 'RTR-230a61aeaabe413b',
        host: '10.200.1.10',
        port: 8728,
        username: 'tikwifi-ops',
        password: 'secret',
        expectedRosVersion: 'v6',
        connectionMode: 'mtls-relay',
        allowDirectTcp: true,
      })
    ).toThrow(MikrotikUnreachableError);
    expect(directCalls).toBe(0);

    // B. Mode non défini et allowDirectTcp non autorisé -> ForbiddenError
    const strictFactory = new DelegatingMikrotikClientFactory(spyDirectFactory, undefined, {
      allowDirectTcpGlobal: false,
    });
    expect(() =>
      strictFactory.createClient({
        routerId: 'RTR-LEGACY-1',
        host: '192.168.88.1',
        port: 8728,
        username: 'admin',
        password: 'secret',
        expectedRosVersion: 'v6',
      })
    ).toThrow(ForbiddenError);
    expect(directCalls).toBe(0);

    // C. Mode direct explicitement autorisé -> délègue à directFactory
    strictFactory.createClient({
      routerId: 'RTR-LAB-DIRECT',
      host: '192.168.88.1',
      port: 8728,
      username: 'admin',
      password: 'secret',
      expectedRosVersion: 'v6',
      connectionMode: 'direct',
      allowDirectTcp: true,
    });
    expect(directCalls).toBe(1);

    // D. Validation Zod : mtls-relay + allowDirectTcp=true refusé
    const invalidCreate = createRouterInputSchema.safeParse({
      name: 'THIBDEV',
      ipAddress: '10.200.1.10',
      apiPort: 8728,
      rosVersion: 'v6',
      username: 'tikwifi-ops',
      password: 'secret',
      connectionMode: 'mtls-relay',
      allowDirectTcp: true,
    });
    expect(invalidCreate.success).toBe(false);

    const invalidUpdate = updateRouterInputSchema.safeParse({
      connectionMode: 'mtls-relay',
      allowDirectTcp: true,
    });
    expect(invalidUpdate.success).toBe(false);

    // E. buildMikrotikConnectionConfig transmet fidèlement connectionMode, agentId et allowDirectTcp
    const built = buildMikrotikConnectionConfig(
      {
        id: 'RTR-230a61aeaabe413b',
        ipAddress: '10.200.1.10',
        apiPort: 8728,
        rosVersion: 'v6',
        connectionMode: 'mtls-relay',
        agentId: null,
        allowDirectTcp: false,
      },
      { username: 'tikwifi-ops', password: 'secret' }
    );
    expect(built.routerId).toBe('RTR-230a61aeaabe413b');
    expect(built.connectionMode).toBe('mtls-relay');
    expect(built.agentId).toBeNull();
    expect(built.allowDirectTcp).toBe(false);

    // F. resolveMtlsRelayClientOptionsFromEnv est fail-closed
    expect(resolveMtlsRelayClientOptionsFromEnv({ MTLS_RELAY_ENABLED: 'false' })).toBeUndefined();
    expect(resolveMtlsRelayClientOptionsFromEnv({ MTLS_RELAY_ENABLED: 'true' })).toBeUndefined();
    const resolvedFromEnv = resolveMtlsRelayClientOptionsFromEnv({
      MTLS_RELAY_ENABLED: 'true',
      MTLS_RELAY_HOST: 'vpn.tikwifi.com',
      MTLS_RELAY_PORT: '8443',
      MTLS_RELAY_CA_CERT: caCert.toString('utf8').replace(/\n/g, '\\n'),
      MTLS_RELAY_CLIENT_CERT: clientCert.toString('utf8'),
      MTLS_RELAY_CLIENT_KEY: clientKey.toString('base64'),
    });
    expect(resolvedFromEnv?.relayHost).toBe('vpn.tikwifi.com');
    expect(resolvedFromEnv?.relayPort).toBe(8443);
  });

  // =========================================================================
  // 9. GESTION D'UN ROUTEUR HORS LIGNE
  // =========================================================================
  it('9. Produit une erreur exploitable et marque le routeur unreachable lorsqu\'un routeur autorisé est hors ligne', async () => {
    relayServer = new TikWiFiMtlsRelayServer({
      host: '127.0.0.1',
      port: RELAY_PORT,
      ca: caCert,
      cert: relayCert,
      key: relayKey,
      connectTimeoutMs: 1000,
      authorizedRouters: [
        {
          routerId: 'RTR-230a61aeaabe413b',
          vpnIp: '127.0.0.1',
          port: OFFLINE_PORT, // aucun service en écoute
          authorizedCertCNs: ['tikwifi-fly-backend'],
          isRevoked: false,
        },
      ],
    });
    await relayServer.start();

    const delegatingFactory = new DelegatingMikrotikClientFactory(
      {
        createClient: () => {
          throw new Error('Ne doit jamais tenter de TCP direct');
        },
      },
      undefined,
      {
        mtlsRelayOptions: {
          relayHost: 'localhost',
          relayPort: RELAY_PORT,
          ca: caCert,
          cert: clientCert,
          key: clientKey,
          defaultTimeoutMs: 2500,
        },
      }
    );

    const routerRepo = new InMemoryRouterRepository();
    const auditLogRepo = new InMemoryAuditLogRepository();
    const encCreds = RouterCryptoUtil.encryptCredentials(
      { username: 'tikwifi-ops', password: 'secret' },
      MASTER_KEY_HEX
    );
    await routerRepo.create(
      {
        name: 'THIBDEV',
        ipAddress: '10.200.1.10',
        apiPort: 8728,
        rosVersion: 'v6',
        status: 'online',
        lastSeenAt: null,
        zoneIds: [],
        credentialsEncrypted: encCreds,
        connectionMode: 'mtls-relay',
        allowDirectTcp: false,
        macAddress: null,
        model: 'RB951Ui-2HnD',
        uptimeSeconds: null,
        notes: null,
      },
      'RTR-230a61aeaabe413b'
    );

    const routerService = new RouterService(
      routerRepo,
      auditLogRepo,
      undefined,
      undefined,
      delegatingFactory,
      MASTER_KEY_HEX
    );

    await expect(
      routerService.testRouterConnection('RTR-230a61aeaabe413b', {
        actorId: 'admin-1',
        actorRole: 'super_admin',
      })
    ).rejects.toThrow(/ROUTER_UNREACHABLE/);

    const updated = await routerRepo.findById('RTR-230a61aeaabe413b');
    expect(updated?.status).toBe('unreachable');
    expect(relayServer.getActiveSessionsCount()).toBe(0);
  });

  // =========================================================================
  // 10. FERMETURE PROPRE DES CONNEXIONS ET RECONNEXION
  // =========================================================================
  it('10. Assure la fermeture propre des sessions et permet une reconnexion complète après fermeture ou coupure', async () => {
    const mock = await startMockRouterOSServer(ROUTER_1_PORT, { identity: 'THIBDEV' });
    openServers.push(mock);

    relayServer = new TikWiFiMtlsRelayServer({
      host: '127.0.0.1',
      port: RELAY_PORT,
      ca: caCert,
      cert: relayCert,
      key: relayKey,
      authorizedRouters: [
        {
          routerId: 'RTR-230a61aeaabe413b',
          vpnIp: '127.0.0.1',
          port: ROUTER_1_PORT,
          authorizedCertCNs: ['tikwifi-fly-backend'],
          isRevoked: false,
        },
      ],
    });
    await relayServer.start();

    const transport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort: RELAY_PORT,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2500,
    });

    const adapter = new RouterOSBinaryClientAdapter(
      {
        routerId: 'RTR-230a61aeaabe413b',
        host: '10.200.1.10',
        port: 8728,
        username: 'tikwifi-ops',
        password: 'secret',
        expectedRosVersion: 'v6',
        connectionMode: 'mtls-relay',
      },
      transport
    );

    // 1re connexion + commande + fermeture automatique par runWithSession()
    const id1 = await adapter.getSystemIdentity();
    expect(id1.name).toBe('THIBDEV');
    await waitForCondition(() => relayServer!.getActiveSessionsCount() === 0);
    expect(relayServer.getActiveSessionsCount()).toBe(0);

    // 2e connexion sur le MÊME transport (reconnexion propre)
    const id2 = await adapter.getSystemIdentity();
    expect(id2.name).toBe('THIBDEV');
    await waitForCondition(() => relayServer!.getActiveSessionsCount() === 0);
    expect(relayServer.getActiveSessionsCount()).toBe(0);

    // 3e test : coupure brutale d'une session active puis reconnexion
    await transport.connectAndAuthenticate({
      routerId: 'RTR-230a61aeaabe413b',
      host: '10.200.1.10',
      port: 8728,
      username: 'tikwifi-ops',
      password: 'secret',
      expectedRosVersion: 'v6',
      connectionMode: 'mtls-relay',
    });
    expect(relayServer.getActiveSessionsCount()).toBe(1);

    // Coupure brutale côté serveur routeur
    for (const s of mock.sockets) {
      s.destroy();
    }
    await waitForCondition(() => relayServer!.getActiveSessionsCount() === 0);
    expect(relayServer.getActiveSessionsCount()).toBe(0);

    // Reconnexion immédiate réussie après coupure
    const id3 = await adapter.getSystemIdentity();
    expect(id3.name).toBe('THIBDEV');
    await waitForCondition(() => relayServer!.getActiveSessionsCount() === 0);
    expect(relayServer.getActiveSessionsCount()).toBe(0);
  });
});
