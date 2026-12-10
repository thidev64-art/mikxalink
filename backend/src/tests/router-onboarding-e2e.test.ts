import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import express from 'express';
import request from 'supertest';
import * as clerkConfig from '../config/clerk';
import {
  buildRouterBootstrapScripts,
  buildRouterRollbackScript,
  MIKSALINK_API_USERNAME,
  MIKSALINK_SSTP_INTERFACE_NAME,
} from '../services/router-bootstrap-script.builder';
import { RouterVpnIpAllocatorService } from '../services/router-vpn-ip-allocator.service';
import { RouterOnboardingService } from '../services/router-onboarding.service';
import { MikrotikWalledGardenService } from '../services/mikrotik-walled-garden.service';
import {
  TikWiFiMtlsRelayServer,
  MtlsRelayRouterOSTransport,
  MtlsRelayControlClient,
  RouterOSBinaryClientAdapter,
  RouterOSProtocolCodec,
  IMikrotikClientFactory,
  MikrotikConnectionConfig,
  IVpsProvisioningClient,
  RelayControlAction,
} from '../network/mikrotik';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import {
  InMemoryAuditLogRepository,
  InMemoryPlanRepository,
  InMemoryRouterOnboardingSessionRepository,
  InMemoryRouterRepository,
  InMemoryUniqueLockRepository,
  InMemoryWifiZoneRepository,
} from './mocks/in-memory-repositories';
import { createRouterRouter } from '../routes/router.routes';
import { createPublicRouter } from '../routes/public.routes';
import { errorHandler } from '../middlewares/errorHandler';
import {
  VpsProvisionerCore,
  parseAccelCmdSessionOutput,
} from '../../../deploy/vps/provisioner/src/provisioner.core';

vi.mock('@clerk/express', () => {
  return {
    clerkMiddleware: vi.fn(() => (_req: any, _res: any, next: any) => next()),
    getAuth: vi.fn((req: any) => {
      const authHeader = req.headers['authorization'];
      if (authHeader === 'Bearer super_admin_token') {
        return {
          userId: 'usr_clerk_admin',
          sessionId: 'sess_admin_onb',
          sessionClaims: { role: 'super_admin' },
        };
      }
      return { userId: null, sessionId: null, sessionClaims: null };
    }),
  };
});

const TEST_MASTER_KEY = 'a'.repeat(64);
const ADMIN_AUTH = 'Bearer super_admin_token';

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
    parts.push(RouterOSProtocolCodec.encodeWordLength(wordBuf.length), wordBuf);
  }
  parts.push(Buffer.from([0x00]));
  return Buffer.concat(parts);
}

function extractSentence(buf: Buffer): { sentence: string[]; remaining: Buffer } | null {
  let offset = 0;
  const words: string[] = [];
  while (offset < buf.length) {
    const b0 = buf[offset];
    if (b0 === 0x00) {
      return { sentence: words, remaining: buf.subarray(offset + 1) };
    }
    let len = 0;
    let headerBytes = 0;
    if ((b0 & 0x80) === 0x00) {
      len = b0;
      headerBytes = 1;
    } else if ((b0 & 0xc0) === 0x80) {
      if (offset + 2 > buf.length) return null;
      len = ((b0 & 0x3f) << 8) | buf[offset + 1];
      headerBytes = 2;
    } else if ((b0 & 0xe0) === 0xc0) {
      if (offset + 3 > buf.length) return null;
      len = ((b0 & 0x1f) << 16) | (buf[offset + 1] << 8) | buf[offset + 2];
      headerBytes = 3;
    } else {
      if (offset + 4 > buf.length) return null;
      len =
        ((b0 & 0x0f) << 24) | (buf[offset + 1] << 16) | (buf[offset + 2] << 8) | buf[offset + 3];
      headerBytes = 4;
    }
    if (offset + headerBytes + len > buf.length) return null;
    words.push(buf.subarray(offset + headerBytes, offset + headerBytes + len).toString('utf8'));
    offset += headerBytes + len;
  }
  return null;
}

interface MockRouterOSState {
  identity: string;
  version: string;
  boardName: string;
  apiUsers: Array<{ id: string; name: string; password: string }>;
  sstpClients: Array<{ id: string; name: string; password: string }>;
  hotspotActive: boolean;
  hotspotProfiles: Array<{
    id: string;
    name: string;
    rateLimit?: string;
    sharedUsers?: number;
  }>;
  wgWebRules: Array<Record<string, string>>;
  wgIpRules: Array<Record<string, string>>;
  nextId: number;
  /** Connexions refusées après la rotation du secret PPP (tunnel SSTP en cours de reconnexion). */
  downConnectionsRemaining?: number;
}

function startMockBinaryRouterOSServer(
  state: MockRouterOSState
): Promise<{ server: net.Server; port: number; sockets: Set<net.Socket> }> {
  return new Promise((resolve) => {
    const sockets = new Set<net.Socket>();
    const server = net.createServer((socket) => {
      // Tunnel SSTP en cours de reconnexion : la connexion n'aboutit pas
      if ((state.downConnectionsRemaining ?? 0) > 0) {
        state.downConnectionsRemaining = (state.downConnectionsRemaining ?? 0) - 1;
        socket.destroy();
        return;
      }
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));

      let buffer = Buffer.alloc(0);
      let authenticated = false;

      socket.on('data', (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        while (buffer.length > 0) {
          const parsed = extractSentence(buffer);
          if (!parsed) break;
          buffer = parsed.remaining;
          const words = parsed.sentence;
          if (words.length === 0) continue;

          const command = words[0];
          const attrs: Record<string, string> = {};
          const queries: Record<string, string> = {};
          for (let i = 1; i < words.length; i++) {
            const w = words[i];
            if (w.startsWith('=')) {
              const eqIdx = w.indexOf('=', 1);
              if (eqIdx > 1) {
                attrs[w.slice(1, eqIdx)] = w.slice(eqIdx + 1);
              }
            } else if (w.startsWith('?')) {
              const eqIdx = w.indexOf('=', 1);
              if (eqIdx > 1) {
                queries[w.slice(1, eqIdx)] = w.slice(eqIdx + 1);
              }
            }
          }

          if (command === '/login') {
            const user = state.apiUsers.find(
              (u) => u.name === attrs.name && u.password === attrs.password
            );
            if (user) {
              authenticated = true;
              socket.write(encodeSentence(['!done']));
            } else {
              socket.write(encodeSentence(['!trap', '=message=invalid user name or password (6)']));
              socket.write(encodeSentence(['!done']));
            }
            continue;
          }

          if (!authenticated) {
            socket.write(encodeSentence(['!trap', '=message=not logged in']));
            socket.write(encodeSentence(['!done']));
            continue;
          }

          if (command === '/system/identity/print') {
            socket.write(encodeSentence(['!re', `=name=${state.identity}`]));
            socket.write(encodeSentence(['!done']));
          } else if (command === '/system/resource/print') {
            socket.write(
              encodeSentence([
                '!re',
                `=version=${state.version}`,
                `=board-name=${state.boardName}`,
                '=architecture-name=mmips',
                '=uptime=3d4h12m',
                '=cpu-load=8',
                '=cpu-count=4',
                '=cpu-frequency=880',
                '=total-memory=268435456',
                '=free-memory=201326592',
              ])
            );
            socket.write(encodeSentence(['!done']));
          } else if (command === '/user/print') {
            const matching = queries.name
              ? state.apiUsers.filter((u) => u.name === queries.name)
              : state.apiUsers;
            for (const u of matching) {
              socket.write(encodeSentence(['!re', `=.id=${u.id}`, `=name=${u.name}`]));
            }
            socket.write(encodeSentence(['!done']));
          } else if (command === '/user/set') {
            // Comportement réel observé sur THIBDEV (6.49.6) : le compte restreint (api,read,write,password)
            // n'a pas le droit « policy » requis pour modifier un compte via /user/set.
            socket.write(encodeSentence(['!trap', '=message=not enough permissions (9)']));
            socket.write(encodeSentence(['!done']));
          } else if (command === '/password') {
            // Changement de son propre mot de passe (droit « password » suffisant)
            const target = state.apiUsers.find((u) => u.password === attrs['old-password']);
            if (!target) {
              socket.write(encodeSentence(['!trap', '=message=old password is not correct']));
            } else if (
              !attrs['new-password'] ||
              attrs['new-password'] !== attrs['confirm-new-password']
            ) {
              socket.write(encodeSentence(['!trap', '=message=passwords do not match']));
            } else {
              target.password = attrs['new-password'];
            }
            socket.write(encodeSentence(['!done']));
          } else if (command === '/interface/sstp-client/print') {
            const matching = queries.name
              ? state.sstpClients.filter((s) => s.name === queries.name)
              : state.sstpClients;
            for (const s of matching) {
              socket.write(encodeSentence(['!re', `=.id=${s.id}`, `=name=${s.name}`]));
            }
            socket.write(encodeSentence(['!done']));
          } else if (command === '/interface/sstp-client/set') {
            const targetId = attrs.numbers || attrs['.id'];
            const target = state.sstpClients.find((s) => s.id === targetId || s.name === targetId);
            if (!target) {
              socket.write(encodeSentence(['!trap', '=message=no such item']));
            } else if (attrs.password) {
              target.password = attrs.password;
              // Comportement réel (THIBDEV via Starlink) : l'interface SSTP redémarre, la session API
              // meurt avant l'acquittement et le tunnel met plusieurs tentatives à revenir.
              state.downConnectionsRemaining = 2;
              socket.destroy();
              return;
            }
            socket.write(encodeSentence(['!done']));
          } else if (command === '/ip/hotspot/print') {
            if (state.hotspotActive) {
              socket.write(
                encodeSentence([
                  '!re',
                  '=.id=*1',
                  '=name=hotspot1',
                  '=interface=bridge-lan',
                  '=profile=hsprof1',
                  '=disabled=false',
                ])
              );
            }
            socket.write(encodeSentence(['!done']));
          } else if (command === '/ip/hotspot/profile/print') {
            if (state.hotspotActive) {
              socket.write(
                encodeSentence([
                  '!re',
                  '=.id=*1',
                  '=name=hsprof1',
                  '=html-directory=hotspot',
                  '=dns-name=wifi.thibdev.local',
                  '=hotspot-address=10.5.50.1',
                ])
              );
            }
            socket.write(encodeSentence(['!done']));
          } else if (command === '/ip/hotspot/user/profile/print') {
            for (const p of state.hotspotProfiles) {
              const wordsOut = ['!re', `=.id=${p.id}`, `=name=${p.name}`];
              if (p.rateLimit) wordsOut.push(`=rate-limit=${p.rateLimit}`);
              if (p.sharedUsers) wordsOut.push(`=shared-users=${p.sharedUsers}`);
              socket.write(encodeSentence(wordsOut));
            }
            socket.write(encodeSentence(['!done']));
          } else if (command === '/ip/hotspot/user/profile/add') {
            const id = `*${(state.nextId++).toString(16)}`;
            state.hotspotProfiles.push({
              id,
              name: attrs.name,
              rateLimit: attrs['rate-limit'],
              sharedUsers: attrs['shared-users'] ? Number(attrs['shared-users']) : 1,
            });
            socket.write(encodeSentence(['!done', `=ret=${id}`]));
          } else if (command === '/ip/hotspot/user/profile/set') {
            const targetId = attrs.numbers || attrs['.id'];
            const target = state.hotspotProfiles.find(
              (p) => p.id === targetId || p.name === targetId
            );
            if (target) {
              if (attrs['rate-limit']) target.rateLimit = attrs['rate-limit'];
              if (attrs['shared-users']) target.sharedUsers = Number(attrs['shared-users']);
            }
            socket.write(encodeSentence(['!done']));
          } else if (command === '/ip/hotspot/walled-garden/print') {
            for (const r of state.wgWebRules) {
              socket.write(
                encodeSentence(['!re', ...Object.entries(r).map(([k, v]) => `=${k}=${v}`)])
              );
            }
            socket.write(encodeSentence(['!done']));
          } else if (command === '/ip/hotspot/walled-garden/add') {
            const id = `*${(state.nextId++).toString(16)}`;
            state.wgWebRules.push({
              '.id': id,
              action: attrs.action || 'allow',
              'dst-host': attrs['dst-host'] || '',
              ...(attrs['dst-port'] ? { 'dst-port': attrs['dst-port'] } : {}),
              ...(attrs.path ? { path: attrs.path } : {}),
              ...(attrs.comment ? { comment: attrs.comment } : {}),
              disabled: attrs.disabled || 'false',
            });
            socket.write(encodeSentence(['!done', `=ret=${id}`]));
          } else if (command === '/ip/hotspot/walled-garden/ip/print') {
            for (const r of state.wgIpRules) {
              socket.write(
                encodeSentence(['!re', ...Object.entries(r).map(([k, v]) => `=${k}=${v}`)])
              );
            }
            socket.write(encodeSentence(['!done']));
          } else if (command === '/ip/hotspot/walled-garden/ip/add') {
            const id = `*${(state.nextId++).toString(16)}`;
            state.wgIpRules.push({
              '.id': id,
              action: attrs.action || 'accept',
              ...(attrs['dst-host'] ? { 'dst-host': attrs['dst-host'] } : {}),
              ...(attrs['dst-address'] ? { 'dst-address': attrs['dst-address'] } : {}),
              ...(attrs['dst-port'] ? { 'dst-port': attrs['dst-port'] } : {}),
              ...(attrs.comment ? { comment: attrs.comment } : {}),
              disabled: attrs.disabled || 'false',
            });
            socket.write(encodeSentence(['!done', `=ret=${id}`]));
          } else {
            socket.write(encodeSentence(['!done']));
          }
        }
      });
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, port, sockets });
    });
  });
}

describe('MIKSALINK — Suite complète d’onboarding automatique MikroTik', () => {
  // =========================================================================
  // 1. GÉNÉRATEUR DE SCRIPTS ROUTEROS v6 (6.49.6), v7, AUTO & ROLLBACK
  // =========================================================================
  describe('1. Génération de scripts RouterOS v6/v7/auto, idempotence, certificats & rollback', () => {
    const baseParams = {
      routerId: 'RTR-thibdev001',
      routerName: 'THIBDEV',
      vpnUsername: 'rtr-thibdev001',
      provisionalPppSecret: 'TempPppSecret_1234567890abcd',
      provisionalApiPassword: 'TempApiPass_1234567890abcd',
      apiUsername: MIKSALINK_API_USERNAME,
      apiPort: 8728,
      sstpServerHost: '139.99.42.51',
      sstpServerPort: 443,
      verifyServerCertificate: true,
      sstpPublicCaCertPem: caCert.toString('utf8'),
      quickFetchUrl:
        'https://tikwifi-backend-staging-v2.fly.dev/api/v1/public/routers/bootstrap/tok_123',
      expiresAtIso: new Date(Date.now() + 20 * 60_000).toISOString(),
      maxFetches: 5,
    };

    it('génère un script RouterOS v6 (6.49.6) idempotent, non destructif avec CA publique et ciphers v6', () => {
      const bundle = buildRouterBootstrapScripts({
        ...baseParams,
        targetRosVersion: 'v6',
      });

      expect(bundle.targetRosVersion).toBe('v6');
      expect(bundle.fullScript).toContain(
        '/system ntp client set enabled=yes primary-ntp='
      );
      // RouterOS 6.49.6 n'a pas de paramètre ciphers : syntaxe alignée sur la config THIBDEV validée
      expect(bundle.fullScript).not.toContain('ciphers=');
      expect(bundle.fullScript).toContain('authentication=mschap2');
      expect(bundle.fullScript).toContain('add-default-route=no');
      expect(bundle.fullScript).toContain('verify-server-certificate=yes');
      expect(bundle.fullScript).toContain('miksalink:managed:RTR-thibdev001');
      // Restriction API stricte à la passerelle VPN 10.200.0.1/32
      expect(bundle.fullScript).toContain('address=10.200.0.1/32');
      expect(bundle.fullScript).toContain('BEGIN CERTIFICATE');
      // Idempotence vérifiée
      expect(bundle.fullScript).toContain(':if ([:len [/user find where name=');
      expect(bundle.fullScript).toContain(
        `/interface sstp-client remove [find name=${MIKSALINK_SSTP_INTERFACE_NAME}]`
      );
      // Ne supprime jamais de bridges, interfaces LAN, DHCP ou comptes admin tiers
      expect(bundle.fullScript).not.toContain('/interface bridge remove');
      expect(bundle.fullScript).not.toContain('/ip dhcp-server remove');
      expect(bundle.fullScript).not.toContain('/user remove [find]');
      // Commande rapide sans aucun mot de passe
      expect(bundle.quickFetchCommand).toContain('/tool fetch url=');
      expect(bundle.quickFetchCommand).not.toContain(baseParams.provisionalPppSecret);
      expect(bundle.quickFetchCommand).not.toContain(baseParams.provisionalApiPassword);
    });

    it('génère un script RouterOS v7 avec syntaxe NTP v7 et ciphers TLS renforcés', () => {
      const bundle = buildRouterBootstrapScripts({
        ...baseParams,
        targetRosVersion: 'v7',
      });

      expect(bundle.fullScript).toContain('/system ntp client servers add address=');
      expect(bundle.fullScript).toContain('ciphers=aes256-gcm-sha384,aes256-sha');
      expect(bundle.fullScript).toContain('add-default-route=no');
      expect(bundle.fullScript).toContain('miksalink:managed:RTR-thibdev001');
    });

    it('génère un script auto-détectant RouterOS v6 et v7 au runtime', () => {
      const bundle = buildRouterBootstrapScripts({
        ...baseParams,
        targetRosVersion: 'auto',
      });

      expect(bundle.fullScript).toContain('[:pick [/system resource get version] 0 1]');
      expect(bundle.fullScript).toContain(':if ($rosMajor = "6")');
      expect(bundle.fullScript).toContain('authentication=mschap2 keepalive-timeout');
      expect(bundle.fullScript).toContain('ciphers=aes256-gcm-sha384,aes256-sha');
    });

    it('évite les syntaxes rejetées par RouterOS 6.49.6 lors du test réel THIBDEV du 10/12/2026', () => {
      for (const v of ['v6', 'v7', 'auto'] as const) {
        const script = buildRouterBootstrapScripts({ ...baseParams, targetRosVersion: v }).fullScript;
        // « expected end of command » : keepalive-timeout=20s (unité refusée) et mode=unicast (paramètre absent)
        expect(script).not.toMatch(/keepalive-timeout=\d+s/);
        expect(script).toContain('keepalive-timeout=20 ');
        expect(script).not.toContain('mode=unicast');
        // La création SSTP est toujours vérifiée réellement après coup
        expect(script).toContain(':error "interface SSTP absente"');
      }
    });

    it('en mode auto, n analyse les commandes propres à v6/v7 qu à l exécution (sinon échec de syntaxe RouterOS)', () => {
      const bundle = buildRouterBootstrapScripts({ ...baseParams, targetRosVersion: 'auto' });
      const lines = bundle.fullScript.split('\n');
      // Aucune commande v7-only ni v6-only ne doit apparaître hors d'un [:parse "..."]
      const bareVersionSpecific = lines.filter(
        (l) =>
          !l.includes(':parse') &&
          (l.includes('/system ntp client servers') ||
            l.includes('primary-ntp=') ||
            l.includes('/interface sstp-client add'))
      );
      expect(bareVersionSpecific).toEqual([]);
      expect(bundle.fullScript).toContain(':local miksaCmd [:parse "');
      expect(bundle.fullScript).toContain('$miksaCmd');
      // Les guillemets internes sont échappés pour la chaîne :parse
      expect(bundle.fullScript).toContain('user=\\"rtr-');
    });

    it('insère les règles pare-feu par identifiant, jamais par numéro de ligne', () => {
      for (const v of ['v6', 'v7', 'auto'] as const) {
        const bundle = buildRouterBootstrapScripts({ ...baseParams, targetRosVersion: v });
        expect(bundle.fullScript).not.toMatch(/place-before=\d/);
        expect(bundle.fullScript).toContain('place-before=$miksaFirstRule');
        // L'interface SSTP doit être créée avant toute règle qui la référence
        expect(bundle.fullScript.indexOf('/interface sstp-client add')).toBeLessThan(
          bundle.fullScript.indexOf(`in-interface=${MIKSALINK_SSTP_INTERFACE_NAME}`)
        );
      }
    });

    it('importe la CA par empreinte SHA-256 et retrouve le fichier .txt créé par /file print', () => {
      const bundle = buildRouterBootstrapScripts({ ...baseParams, targetRosVersion: 'v6' });
      const expectedFp = new crypto.X509Certificate(caCert.toString('utf8')).fingerprint256
        .replace(/:/g, '')
        .toLowerCase();
      expect(bundle.fullScript).toContain(`/certificate find where fingerprint="${expectedFp}"`);
      expect(bundle.fullScript).toContain('/file set [/file find where name~"miksalink-sstp-ca"]');
      expect(bundle.fullScript).not.toContain('common-name~"TikWiFi|Mikxalink|ISRG"');
    });

    it('rejette formellement toute clé privée dans le paramètre certificat CA public', () => {
      expect(() =>
        buildRouterBootstrapScripts({
          ...baseParams,
          targetRosVersion: 'auto',
          sstpPublicCaCertPem: clientKey.toString('utf8'),
        })
      ).toThrow(/clé privée/i);
    });

    it('génère un script de retour arrière strictement limité aux ressources Mikxalink', () => {
      const rollback = buildRouterRollbackScript('RTR-thibdev001');
      expect(rollback).toContain(`name=${MIKSALINK_SSTP_INTERFACE_NAME}`);
      expect(rollback).toContain(`name=${MIKSALINK_API_USERNAME}`);
      expect(rollback).toContain('comment~"miksalink:managed"');
      expect(rollback).not.toContain('/interface bridge');
      expect(rollback).not.toContain('/ip dhcp-server');
    });
  });

  // =========================================================================
  // 2. ALLOCATEUR ATOMIQUE D'ADRESSES IP VPN
  // =========================================================================
  describe('2. Attribution unique et atomique des adresses IP VPN (10.200.1.x - 99.x)', () => {
    it('alloue séquentiellement en évitant les IP existantes et reste unique sous concurrence', async () => {
      const routerRepo = new InMemoryRouterRepository();
      const lockRepo = new InMemoryUniqueLockRepository();
      const allocator = new RouterVpnIpAllocatorService(routerRepo, lockRepo);

      await routerRepo.create(
        {
          name: 'EXISTING-01',
          ipAddress: '10.200.1.1',
          vpnIp: '10.200.1.1',
          apiPort: 8728,
          rosVersion: 'v6',
          status: 'online',
          lastSeenAt: null,
          zoneIds: [],
          credentialsEncrypted: 'v1:00:00:00',
          macAddress: null,
          model: null,
          uptimeSeconds: null,
          notes: null,
        },
        'RTR-existing01'
      );

      const results = await Promise.all([
        allocator.allocateForRouter('RTR-new001'),
        allocator.allocateForRouter('RTR-new002'),
        allocator.allocateForRouter('RTR-new003'),
        allocator.allocateForRouter('RTR-new004'),
        allocator.allocateForRouter('RTR-new005'),
      ]);

      const ips = results.map((r) => r.vpnIp);
      expect(new Set(ips).size).toBe(5);
      expect(ips).not.toContain('10.200.1.1');
      expect(ips).not.toContain('10.200.0.1');
      for (const ip of ips) {
        expect(ip).toMatch(/^10\.200\.1\.\d+$/);
      }

      await allocator.releaseVpnIp(ips[0], 'RTR-new001');
      const reused = await allocator.allocateForRouter('RTR-reused01');
      expect(reused.vpnIp).toBe(ips[0]);
    });
  });

  // =========================================================================
  // 3. PROVISIONER VPS ATOMIQUE & ACCEL-PPP PARSER (SANDBOX FICHIERS)
  // =========================================================================
  describe('3. Provisioner VPS (chap-secrets, routers.json, collisions, rotation, révocation)', () => {
    let tmpDir: string;
    let chapPath: string;
    let registryPath: string;
    let executedCommands: Array<{ cmd: string; args: string[] }>;
    let fakeAccelOutput: string;
    let provisioner: VpsProvisionerCore;

    beforeEach(() => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'miksalink-prov-test-'));
      chapPath = path.join(tmpDir, 'chap-secrets');
      registryPath = path.join(tmpDir, 'routers.json');
      executedCommands = [];
      fakeAccelOutput = [
        ' ifname |    username    |    calling-sid    |      ip      | rate-limit | type | comp | state  |  uptime  ',
        '--------+----------------+-------------------+--------------+------------+------+------+--------+----------',
        ' sstp0  | rtr-thibdev    | 197.234.219.10    | 10.200.1.1   |            | sstp |      | active | 00:05:12 ',
      ].join('\n');

      fs.writeFileSync(
        chapPath,
        '# existing\n"rtr-legacy" * "LegacySecret123456" 10.200.1.99\n',
        'utf8'
      );
      fs.writeFileSync(
        registryPath,
        JSON.stringify(
          [
            {
              routerId: 'RTR-legacy',
              vpnIp: '10.200.1.99',
              port: 8728,
              authorizedCertCNs: ['tikwifi-fly-backend'],
              isRevoked: false,
            },
          ],
          null,
          2
        ),
        'utf8'
      );

      provisioner = new VpsProvisionerCore({
        chapSecretsPath: chapPath,
        routersRegistryPath: registryPath,
        commandRunner: async (cmd, args) => {
          executedCommands.push({ cmd, args });
          if (args.includes('show') && args.includes('sessions')) {
            return { stdout: fakeAccelOutput, stderr: '', exitCode: 0 };
          }
          return { stdout: '', stderr: '', exitCode: 0 };
        },
      });
    });

    afterEach(() => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it('provisionne atomiquement chap-secrets + routers.json sans toucher aux autres routeurs et recharge le relais', async () => {
      const res = await provisioner.provisionRouter({
        action: 'provision_router',
        routerId: 'RTR-thibdev',
        vpnUsername: 'rtr-thibdev',
        pppSecret: 'SecretTemp_1234567890',
        vpnIp: '10.200.1.1',
        apiPort: 8728,
        authorizedCertCNs: ['tikwifi-fly-backend'],
      });

      expect(res.chapSecretsVerified).toBe(true);
      expect(res.registryVerified).toBe(true);
      expect(res.relayReloaded).toBe(true);

      const chapContent = fs.readFileSync(chapPath, 'utf8');
      expect(chapContent).toContain('"rtr-legacy" * "LegacySecret123456" 10.200.1.99');
      expect(chapContent).toMatch(/rtr-thibdev\s+\*\s+SecretTemp_1234567890\s+10\.200\.1\.1/);

      const regEntries = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
      expect(regEntries).toHaveLength(2);
      expect(regEntries.find((e: any) => e.routerId === 'RTR-thibdev')?.vpnIp).toBe('10.200.1.1');
      expect(executedCommands.some((c) => c.args.includes('reload'))).toBe(true);
    });

    it('rejette les collisions d’IP VPN et les caractères dangereux / injections', async () => {
      await expect(
        provisioner.provisionRouter({
          action: 'provision_router',
          routerId: 'RTR-collision',
          vpnUsername: 'rtr-collision',
          pppSecret: 'ValidSecret_1234567890',
          vpnIp: '10.200.1.99',
          apiPort: 8728,
          authorizedCertCNs: ['tikwifi-fly-backend'],
        })
      ).rejects.toThrow(/déjà attribuée/i);

      await expect(
        provisioner.provisionRouter({
          action: 'provision_router',
          routerId: 'RTR-bad;rm -rf /',
          vpnUsername: 'rtr-bad',
          pppSecret: 'ValidSecret_1234567890',
          vpnIp: '10.200.1.2',
          apiPort: 8728,
          authorizedCertCNs: ['tikwifi-fly-backend'],
        })
      ).rejects.toThrow(/invalide/i);

      await expect(
        provisioner.provisionRouter({
          action: 'provision_router',
          routerId: 'RTR-outofrange',
          vpnUsername: 'rtr-outofrange',
          pppSecret: 'ValidSecret_1234567890',
          vpnIp: '10.200.0.1',
          apiPort: 8728,
          authorizedCertCNs: ['tikwifi-fly-backend'],
        })
      ).rejects.toThrow(/plage 10\.200\.1\.1/i);
    });

    it('effectue la rotation du secret PPP, la révocation et le parsing accel-cmd show sessions', async () => {
      await provisioner.provisionRouter({
        action: 'provision_router',
        routerId: 'RTR-thibdev',
        vpnUsername: 'rtr-thibdev',
        pppSecret: 'OldSecret_1234567890',
        vpnIp: '10.200.1.1',
        apiPort: 8728,
        authorizedCertCNs: ['tikwifi-fly-backend'],
      });

      const rot = await provisioner.rotatePppSecret({
        action: 'rotate_ppp_secret',
        routerId: 'RTR-thibdev',
        vpnUsername: 'rtr-thibdev',
        newPppSecret: 'NewPermanentSecret_9876543210',
        vpnIp: '10.200.1.1',
        terminateExistingSession: false,
      });
      expect(rot.chapSecretsVerified).toBe(true);
      expect(fs.readFileSync(chapPath, 'utf8')).toContain('NewPermanentSecret_9876543210');
      expect(fs.readFileSync(chapPath, 'utf8')).not.toContain('OldSecret_1234567890');

      const session = await provisioner.getSessionStatus({
        action: 'session_status',
        routerId: 'RTR-thibdev',
        vpnUsername: 'rtr-thibdev',
      });
      expect(session.connected).toBe(true);
      expect(session.interfaceName).toBe('sstp0');
      expect(session.vpnIp).toBe('10.200.1.1');
      expect(session.uptime).toBe('00:05:12');

      const missing = parseAccelCmdSessionOutput(fakeAccelOutput, 'RTR-unknown', 'rtr-unknown');
      expect(missing.connected).toBe(false);

      const rev = await provisioner.revokeRouter({
        action: 'revoke_router',
        routerId: 'RTR-thibdev',
        vpnUsername: 'rtr-thibdev',
      });
      expect(rev.chapSecretRemoved).toBe(true);
      expect(rev.registryUpdated).toBe(true);
      expect(fs.readFileSync(chapPath, 'utf8')).not.toContain('rtr-thibdev');
      const reg = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
      expect(reg.find((e: any) => e.routerId === 'RTR-thibdev')?.isRevoked).toBe(true);
    });
  });

  // =========================================================================
  // 4. RELAIS mTLS + PLAN DE CONTRÔLE AUTHENTIFIÉ (TLS LOOPBACK RÉEL)
  // =========================================================================
  describe('4. Plan de contrôle mTLS : validation certificats, CN autorisé et rejet non-autorisé', () => {
    let relayServer: TikWiFiMtlsRelayServer | null = null;
    const relayPort = 19443;

    afterEach(async () => {
      if (relayServer) {
        await relayServer.stop();
        relayServer = null;
      }
    });

    it('rejette un certificat forgé (rogue CA) et un CN valide mais non autorisé pour le plan de contrôle', async () => {
      relayServer = new TikWiFiMtlsRelayServer({
        host: '127.0.0.1',
        port: relayPort,
        ca: caCert,
        cert: relayCert,
        key: relayKey,
        authorizedControlCertCNs: ['tikwifi-fly-backend'],
        controlHandler: async (action: RelayControlAction) => ({
          status: 'ok',
          action,
          data: { status: 'ok' },
        }),
      });
      await relayServer.start();

      const rogueClient = new MtlsRelayControlClient(() => ({
        relayHost: 'localhost',
        relayPort,
        ca: caCert,
        cert: rogueClientCert,
        key: rogueClientKey,
        defaultTimeoutMs: 3000,
      }));
      await expect(rogueClient.checkHealth()).rejects.toThrow();

      const unauthorizedClient = new MtlsRelayControlClient(() => ({
        relayHost: 'localhost',
        relayPort,
        ca: caCert,
        cert: otherClientCert,
        key: otherClientKey,
        defaultTimeoutMs: 3000,
      }));
      await expect(unauthorizedClient.checkHealth()).rejects.toThrow(
        /non autorisé|UNAUTHORIZED|refusée/i
      );

      const authorizedClient = new MtlsRelayControlClient(() => ({
        relayHost: 'localhost',
        relayPort,
        ca: caCert,
        cert: clientCert,
        key: clientKey,
        defaultTimeoutMs: 3000,
      }));
      const health = await authorizedClient.checkHealth();
      expect(health.status).toBe('ok');
    });

    it('rejette toute requête admin.* si le plan de contrôle est désactivé (fail-closed)', async () => {
      relayServer = new TikWiFiMtlsRelayServer({
        host: '127.0.0.1',
        port: relayPort,
        ca: caCert,
        cert: relayCert,
        key: relayKey,
      });
      await relayServer.start();

      const client = new MtlsRelayControlClient(() => ({
        relayHost: 'localhost',
        relayPort,
        ca: caCert,
        cert: clientCert,
        key: clientKey,
        defaultTimeoutMs: 3000,
      }));
      await expect(client.checkHealth()).rejects.toThrow(/CONTROL_PLANE_DISABLED|désactivé/i);
    });
  });

  // =========================================================================
  // 5 & 6. PARCOURS E2E COMPLET VIA EXPRESS + RELAIS mTLS + SERVEUR BINAIRE ROUTEROS
  // =========================================================================
  describe('5 & 6. E2E complet : Enrôlement -> Fetch -> Tunnel -> mTLS -> API -> Rotation -> Hotspot & Walled Garden', () => {
    let relayServer: TikWiFiMtlsRelayServer | null = null;
    let mockRouter: { server: net.Server; port: number; sockets: Set<net.Socket> } | null = null;
    let mockRouterState: MockRouterOSState;
    let tmpDir: string;
    let tunnelConnected: boolean;
    let vpsUnavailable: boolean;
    const relayPort = 19444;

    const routerRepo = new InMemoryRouterRepository();
    const sessionRepo = new InMemoryRouterOnboardingSessionRepository();
    const auditLogRepo = new InMemoryAuditLogRepository();
    const lockRepo = new InMemoryUniqueLockRepository();
    const zoneRepo = new InMemoryWifiZoneRepository();
    const planRepo = new InMemoryPlanRepository();

    let app: express.Express;
    let onboardingService: RouterOnboardingService;

    const prevEnv: Record<string, string | undefined> = {};

    beforeEach(async () => {
      vi.restoreAllMocks();
      vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(true);

      routerRepo.clear();
      sessionRepo.clear();
      auditLogRepo.clear();
      lockRepo.clear();
      zoneRepo.clear();
      planRepo.clear();

      prevEnv.PUBLIC_APP_URL = process.env.PUBLIC_APP_URL;
      prevEnv.PAYMENT_WEBHOOK_BASE_URL = process.env.PAYMENT_WEBHOOK_BASE_URL;
      prevEnv.PAYMENT_PROVIDER = process.env.PAYMENT_PROVIDER;
      prevEnv.MONEYFUSION_API_URL = process.env.MONEYFUSION_API_URL;
      process.env.PUBLIC_APP_URL = 'https://miksalink.vercel.app';
      process.env.PAYMENT_WEBHOOK_BASE_URL = 'https://miksalink-backend.fly.dev';
      process.env.PAYMENT_PROVIDER = 'moneyfusion';
      process.env.MONEYFUSION_API_URL = 'https://pay.moneyfusion.net/miksalink/demo/pay/';

      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'miksalink-e2e-'));
      const chapPath = path.join(tmpDir, 'chap-secrets');
      const registryPath = path.join(tmpDir, 'routers.json');
      fs.writeFileSync(chapPath, '# chap-secrets\n', 'utf8');
      fs.writeFileSync(registryPath, '[]', 'utf8');

      tunnelConnected = false;
      vpsUnavailable = false;

      mockRouterState = {
        identity: 'THIBDEV',
        version: '6.49.6 (stable)',
        boardName: 'RB750Gr3',
        apiUsers: [],
        sstpClients: [],
        hotspotActive: true,
        hotspotProfiles: [{ id: '*0', name: 'default' }],
        wgWebRules: [],
        wgIpRules: [],
        nextId: 10,
      };

      mockRouter = await startMockBinaryRouterOSServer(mockRouterState);

      const provisioner = new VpsProvisionerCore({
        chapSecretsPath: chapPath,
        routersRegistryPath: registryPath,
        commandRunner: async (_cmd, args) => {
          if (args.includes('show') && args.includes('sessions')) {
            if (!tunnelConnected) {
              return {
                stdout: ' ifname | username | calling-sid | ip | state | uptime \n',
                stderr: '',
                exitCode: 0,
              };
            }
            const chap = fs.readFileSync(chapPath, 'utf8');
            const m = chap.match(/^"?([^"\s#]+)"?\s+\*\s+"?[^"\s]+"?\s+(\d+\.\d+\.\d+\.\d+)/m);
            const u = m ? m[1] : 'unknown';
            const ip = m ? m[2] : '10.200.1.1';
            return {
              stdout: ` ifname | username | calling-sid | ip | rate-limit | type | comp | state | uptime \n sstp0 | ${u} | 197.234.1.1 | ${ip} | | sstp | | active | 00:00:42 \n`,
              stderr: '',
              exitCode: 0,
            };
          }
          return { stdout: '', stderr: '', exitCode: 0 };
        },
      });

      relayServer = new TikWiFiMtlsRelayServer({
        host: '127.0.0.1',
        port: relayPort,
        ca: caCert,
        cert: relayCert,
        key: relayKey,
        authorizedControlCertCNs: ['tikwifi-fly-backend'],
        controlHandler: async (action, payload) => {
          if (vpsUnavailable) {
            return {
              status: 'error',
              action,
              code: 'PROVISIONER_UNAVAILABLE',
              message: 'Service provisioner temporairement indisponible',
            };
          }
          if (action === 'admin.health') {
            return { status: 'ok', action, data: await provisioner.health() };
          }
          if (action === 'admin.provision_router') {
            const res = await provisioner.provisionRouter({
              action: 'provision_router',
              ...(payload as any),
            });
            relayServer!.registerRouter({
              routerId: res.routerId,
              vpnIp: '127.0.0.1',
              port: mockRouter!.port,
              authorizedCertCNs: ['tikwifi-fly-backend'],
              isRevoked: false,
            });
            return {
              status: 'ok',
              action,
              data: { ...res, relayReloaded: true },
            };
          }
          if (action === 'admin.rotate_ppp_secret') {
            const res = await provisioner.rotatePppSecret({
              action: 'rotate_ppp_secret',
              ...(payload as any),
            });
            return { status: 'ok', action, data: res };
          }
          if (action === 'admin.session_status') {
            const res = await provisioner.getSessionStatus({
              action: 'session_status',
              routerId: String(payload?.routerId || ''),
              vpnUsername: String(payload?.vpnUsername || ''),
            });
            return { status: 'ok', action, data: res };
          }
          return { status: 'error', action, code: 'UNKNOWN', message: 'Action inconnue' };
        },
      });
      await relayServer.start();

      const controlClient: IVpsProvisioningClient = new MtlsRelayControlClient(() => ({
        relayHost: 'localhost',
        relayPort,
        ca: caCert,
        cert: clientCert,
        key: clientKey,
        defaultTimeoutMs: 4000,
      }));

      const realMtlsFactory: IMikrotikClientFactory = {
        createClient: (cfg: MikrotikConnectionConfig) =>
          new RouterOSBinaryClientAdapter(
            cfg,
            new MtlsRelayRouterOSTransport({
              relayHost: 'localhost',
              relayPort,
              ca: caCert,
              cert: clientCert,
              key: clientKey,
              defaultTimeoutMs: 4000,
            })
          ),
      };

      const walledGardenService = new MikrotikWalledGardenService({
        routerRepo,
        clientFactory: realMtlsFactory,
        masterKeyHexOverride: TEST_MASTER_KEY,
      });

      onboardingService = new RouterOnboardingService(
        routerRepo,
        sessionRepo,
        auditLogRepo,
        controlClient,
        realMtlsFactory,
        lockRepo,
        zoneRepo,
        planRepo,
        walledGardenService,
        {
          masterKeyHexOverride: TEST_MASTER_KEY,
          sstpServerHost: '139.99.42.51',
          sstpServerPort: 443,
          verifyServerCertificate: true,
          sstpPublicCaCertPem: caCert.toString('utf8'),
          authorizedCertCNs: ['tikwifi-fly-backend'],
          publicApiBaseUrl: 'https://miksalink-backend.fly.dev',
          enrollmentTtlMinutes: 20,
          maxEnrollmentFetches: 5,
          pppRotationReconnectDelayMs: 0,
          pppRotationRetryIntervalMs: 0,
          pppRotationReconnectTimeoutMs: 5000,
        }
      );

      await zoneRepo.create(
        {
          name: 'Zone Centre THIBDEV',
          description: 'Site test',
          location: 'Cotonou',
          status: 'active',
          routerIds: [],
          pointOfSaleIds: [],
        },
        'ZON-thibdev'
      );
      await planRepo.create(
        {
          name: 'Pass 24H',
          durationMinutes: 1440,
          priceAmountXOF: 200,
          mikrotikProfile: 'prof-24h',
          rateLimit: '5M/5M',
          sharedUsers: 1,
          zoneId: 'ZON-thibdev',
          routerId: null,
          status: 'active',
        },
        'PLN-24h'
      );

      app = express();
      app.use(express.json());
      app.use(
        '/api/v1/routers',
        createRouterRouter(undefined, realMtlsFactory, walledGardenService, onboardingService)
      );
      app.use(
        '/api/v1/public',
        createPublicRouter(
          undefined,
          planRepo,
          routerRepo,
          zoneRepo,
          undefined,
          undefined,
          undefined,
          auditLogRepo,
          undefined,
          undefined,
          undefined,
          lockRepo,
          undefined,
          undefined,
          undefined,
          realMtlsFactory,
          undefined,
          onboardingService
        )
      );
      app.use(errorHandler);
    });

    afterEach(async () => {
      process.env.PUBLIC_APP_URL = prevEnv.PUBLIC_APP_URL;
      process.env.PAYMENT_WEBHOOK_BASE_URL = prevEnv.PAYMENT_WEBHOOK_BASE_URL;
      process.env.PAYMENT_PROVIDER = prevEnv.PAYMENT_PROVIDER;
      process.env.MONEYFUSION_API_URL = prevEnv.MONEYFUSION_API_URL;

      if (mockRouter) {
        for (const s of mockRouter.sockets) s.destroy();
        await new Promise<void>((r) => mockRouter!.server.close(() => r()));
        mockRouter = null;
      }
      if (relayServer) {
        await relayServer.stop();
        relayServer = null;
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it('exécute tout le cycle réel : onboarding -> fetch tolérant -> détection tunnel -> mTLS -> rotation -> Hotspot + Profils + Walled Garden MoneyFusion', async () => {
      const startRes = await request(app)
        .post('/api/v1/routers/onboarding')
        .set('Authorization', ADMIN_AUTH)
        .send({
          name: 'THIBDEV',
          zoneIds: ['ZON-thibdev'],
          rosVersion: 'v6',
          model: 'RB750Gr3',
        })
        .expect(201);

      expect(startRes.body.success).toBe(true);
      const { router, session, scripts } = startRes.body.data;
      expect(router.name).toBe('THIBDEV');
      expect(router.connectionMode).toBe('mtls-relay');
      expect(router.credentialsEncrypted).toBeUndefined();
      expect(session.status).toBe('script_ready');
      expect(session.vpnIp).toBe('10.200.1.20');
      expect(scripts).toBeTruthy();
      expect(scripts.fullScript).not.toContain('ciphers=');

      const tokenMatch = scripts.quickFetchCommand.match(
        /\/public\/routers\/bootstrap\/([A-Za-z0-9_-]+)/
      );
      expect(tokenMatch).toBeTruthy();
      const enrollmentToken = tokenMatch![1];

      // Téléchargement tolérant aux micro-coupures
      const fetch1 = await request(app)
        .get(`/api/v1/public/routers/bootstrap/${enrollmentToken}`)
        .expect(200);
      expect(fetch1.headers['cache-control']).toContain('no-store');
      expect(fetch1.text).toContain('miksalink:managed:');

      await request(app).get(`/api/v1/public/routers/bootstrap/${enrollmentToken}`).expect(200);

      // Avant que le tunnel ne monte, pas de fausse réussite!
      const checkBefore = await request(app)
        .post(`/api/v1/routers/${router.id}/onboarding/check`)
        .set('Authorization', ADMIN_AUTH)
        .expect(200);
      expect(checkBefore.body.data.session.status).toBe('awaiting_script');
      expect(
        checkBefore.body.data.session.steps.find((s: any) => s.key === 'vpn_tunnel_detected').status
      ).toBe('running');

      // Extraire les secrets provisoires depuis le vrai script RouterOS généré
      const apiPassMatch = fetch1.text.match(/\/user add [^\n]*password="([^"]+)"/);
      const pppSecMatch = fetch1.text.match(/\/interface sstp-client add [^\n]*?password=\\?"([^"\\]+)\\?"/);
      expect(apiPassMatch).toBeTruthy();
      expect(pppSecMatch).toBeTruthy();
      const provisionalApiPassword = apiPassMatch![1];
      const provisionalPppSecret = pppSecMatch![1];

      mockRouterState.apiUsers.push({
        id: '*1',
        name: MIKSALINK_API_USERNAME,
        password: provisionalApiPassword,
      });
      mockRouterState.sstpClients.push({
        id: '*2',
        name: MIKSALINK_SSTP_INTERFACE_NAME,
        password: provisionalPppSecret,
      });
      tunnelConnected = true;

      // Vérification réelle complète via mTLS + API RouterOS binaire
      const checkAfter = await request(app)
        .post(`/api/v1/routers/${router.id}/onboarding/check`)
        .set('Authorization', ADMIN_AUTH)
        .expect(200);

      const doneSession = checkAfter.body.data.session;
      const doneRouter = checkAfter.body.data.router;

      expect(
        doneSession.status,
        `failedStepKey=${doneSession.failedStepKey}, lastError=${doneSession.lastError}`
      ).toBe('operational');
      expect(doneRouter.status).toBe('online');
      expect(doneRouter.onboardingStatus).toBe('operational');
      expect(doneSession.detectedInfo.identity).toBe('THIBDEV');
      expect(doneSession.detectedInfo.rawVersion).toBe('6.49.6 (stable)');
      expect(doneSession.detectedInfo.rosMajorVersion).toBe('v6');
      expect(doneSession.detectedInfo.hotspotActive).toBe(true);
      expect(doneSession.detectedInfo.profilesSyncedCount).toBe(1);
      expect(doneSession.detectedInfo.walledGardenStatus).toBe('ready');
      expect(doneSession.credentialsRotatedAt).toBeTruthy();

      // Rotation réelle vérifiée sur le routeur + base chiffrée AES-256-GCM
      expect(mockRouterState.apiUsers[0].password).not.toBe(provisionalApiPassword);
      expect(mockRouterState.sstpClients[0].password).not.toBe(provisionalPppSecret);

      const storedRouter = await routerRepo.findById(router.id);
      const decryptedCreds = RouterCryptoUtil.decryptCredentials(
        storedRouter!.credentialsEncrypted,
        TEST_MASTER_KEY
      );
      expect(decryptedCreds.password).toBe(mockRouterState.apiUsers[0].password);
      expect(decryptedCreds.password).not.toBe(provisionalApiPassword);

      // Purge complète des secrets provisoires et du jeton d'enrôlement
      const storedSession = await sessionRepo.findByRouterId(router.id);
      expect(storedSession!.provisionalApiPasswordEncrypted).toBeNull();
      expect(storedSession!.provisionalPppSecretEncrypted).toBeNull();
      expect(storedSession!.enrollmentTokenHash).toBeNull();

      await request(app).get(`/api/v1/public/routers/bootstrap/${enrollmentToken}`).expect(404);

      // Profil forfait + Walled Garden Mikxalink & MoneyFusion vérifiés
      expect(mockRouterState.hotspotProfiles.some((p) => p.name === 'prof-24h')).toBe(true);
      const wgHosts = mockRouterState.wgWebRules.map((r) => r['dst-host']);
      expect(wgHosts).toContain('miksalink.vercel.app');
      expect(wgHosts).toContain('miksalink-backend.fly.dev');
      expect(wgHosts).toContain('pay.moneyfusion.net');
      expect(wgHosts).toContain('payin.moneyfusion.net');

      const rbRes = await request(app)
        .get(`/api/v1/routers/${router.id}/onboarding/rollback-script`)
        .set('Authorization', ADMIN_AUTH)
        .expect(200);
      expect(rbRes.body.data.rollbackScript).toContain('miksalink:managed');
    });

    it('signale clairement une action manuelle sans casser la configuration lorsque le serveur Hotspot est absent', async () => {
      mockRouterState.hotspotActive = false;

      const startRes = await request(app)
        .post('/api/v1/routers/onboarding')
        .set('Authorization', ADMIN_AUTH)
        .send({ name: 'RTR-NO-HS', zoneIds: ['ZON-thibdev'], rosVersion: 'auto' })
        .expect(201);
      const { router, scripts } = startRes.body.data;
      const apiPass = scripts.fullScript.match(/\/user add [^\n]*password="([^"]+)"/)![1];
      // En mode auto, la commande SSTP est encapsulée dans [:parse "..."] : guillemets échappés (\")
      const pppSec = scripts.fullScript.match(
        /\/interface sstp-client add [^\n]*?password=\\?"([^"\\]+)\\?"/
      )![1];

      mockRouterState.apiUsers.push({ id: '*1', name: MIKSALINK_API_USERNAME, password: apiPass });
      mockRouterState.sstpClients.push({
        id: '*2',
        name: MIKSALINK_SSTP_INTERFACE_NAME,
        password: pppSec,
      });
      tunnelConnected = true;

      const checkRes = await request(app)
        .post(`/api/v1/routers/${router.id}/onboarding/check`)
        .set('Authorization', ADMIN_AUTH)
        .expect(200);

      expect(
        checkRes.body.data.session.status,
        `failedStepKey=${checkRes.body.data.session.failedStepKey}, lastError=${checkRes.body.data.session.lastError}`
      ).toBe('operational');
      expect(checkRes.body.data.session.detectedInfo.hotspotActive).toBe(false);
      expect(
        checkRes.body.data.session.steps.find((s: any) => s.key === 'hotspot_checked').status
      ).toBe('warning');
      expect(
        checkRes.body.data.session.manualNotices.some((n: any) => n.code === 'HOTSPOT_SERVER_MISSING')
      ).toBe(true);
    });

    it('gère les échecs de provisionnement VPS, les erreurs d’authentification, l’expiration et les nouvelles tentatives', async () => {
      // 1. VPS indisponible -> échec honnête
      vpsUnavailable = true;
      const failedStart = await request(app)
        .post('/api/v1/routers/onboarding')
        .set('Authorization', ADMIN_AUTH)
        .send({ name: 'RTR-RETRY', zoneIds: [], rosVersion: 'v7' })
        .expect(201);
      expect(failedStart.body.data.session.status).toBe('failed');
      expect(failedStart.body.data.session.failedStepKey).toBe('vps_provisioned');
      expect(failedStart.body.data.scripts).toBeNull();

      // 2. VPS rétabli -> retry sur le même routeur et la même IP VPN
      vpsUnavailable = false;
      const retryRes = await request(app)
        .post(`/api/v1/routers/${failedStart.body.data.router.id}/onboarding/retry`)
        .set('Authorization', ADMIN_AUTH)
        .send({ rosVersion: 'v6' })
        .expect(200);
      expect(retryRes.body.data.session.status).toBe('script_ready');
      expect(retryRes.body.data.session.vpnIp).toBe(failedStart.body.data.session.vpnIp);
      expect(retryRes.body.data.scripts.fullScript).not.toContain('ciphers=');

      // 3. Limite max de téléchargements (5 OK, 6e -> 409)
      const token = retryRes.body.data.scripts.quickFetchCommand.match(
        /\/public\/routers\/bootstrap\/([A-Za-z0-9_-]+)/
      )![1];
      for (let i = 0; i < 5; i++) {
        await request(app).get(`/api/v1/public/routers/bootstrap/${token}`).expect(200);
      }
      await request(app).get(`/api/v1/public/routers/bootstrap/${token}`).expect(409);

      // 4. Mauvais identifiants API sur le MikroTik -> échec précis sur routeros_api_reachable
      mockRouterState.apiUsers.push({
        id: '*1',
        name: MIKSALINK_API_USERNAME,
        password: 'wrong-password-on-router',
      });
      tunnelConnected = true;
      const badAuthCheck = await request(app)
        .post(`/api/v1/routers/${failedStart.body.data.router.id}/onboarding/check`)
        .set('Authorization', ADMIN_AUTH)
        .expect(200);
      expect(badAuthCheck.body.data.session.status).toBe('failed');
      expect(badAuthCheck.body.data.session.failedStepKey).toBe('routeros_api_reachable');

      // 5. Expiration du jeton -> 400 sur fetch et session marquée 'expired'
      const rawSession = await sessionRepo.findByRouterId(failedStart.body.data.router.id);
      await sessionRepo.update(rawSession!.id, {
        enrollmentFetchCount: 0,
        enrollmentTokenExpiresAt: new Date(Date.now() - 60_000),
      });
      await request(app).get(`/api/v1/public/routers/bootstrap/${token}`).expect(400);
      const expiredSession = await sessionRepo.findByRouterId(failedStart.body.data.router.id);
      expect(expiredSession!.status).toBe('expired');
    });
  });
});
