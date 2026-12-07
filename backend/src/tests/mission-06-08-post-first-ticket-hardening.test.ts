import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {
  TicketService,
  isValidRouterOSDurationFormat,
} from '../services/ticket.service';
import {
  TikWiFiMtlsRelayServer,
  DelegatingMikrotikClientFactory,
  InMemoryMikrotikClientFactory,
  RouterOSProtocolCodec,
  MikrotikUnreachableError,
  IMikrotikClientFactory,
  getDefaultMikrotikClientFactory,
} from '../network/mikrotik';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import {
  InMemoryTicketRepository,
  InMemoryTicketBatchRepository,
  InMemoryPlanRepository,
  InMemoryUniqueLockRepository,
  InMemoryAuditLogRepository,
  InMemorySaleRepository,
  InMemoryTransactionRunner,
  InMemoryVendorRepository,
  InMemoryRouterRepository,
  InMemoryPointOfSaleRepository,
  InMemoryWifiZoneRepository,
} from './mocks/in-memory-repositories';
import { ExecutionContext } from '../services/interfaces/context.interface';
import { PlanSnapshot } from '../domain/types';

const certsDir = path.join(__dirname, 'fixtures', 'certs');
const caCert = fs.readFileSync(path.join(certsDir, 'ca.crt'));
const relayKey = fs.readFileSync(path.join(certsDir, 'relay.key'));
const relayCert = fs.readFileSync(path.join(certsDir, 'relay.crt'));
const clientKey = fs.readFileSync(path.join(certsDir, 'client.key'));
const clientCert = fs.readFileSync(path.join(certsDir, 'client.crt'));

const MASTER_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const ADMIN_CTX: ExecutionContext = {
  actorId: 'usr_super_admin_test',
  actorRole: 'super_admin',
  ipAddress: '127.0.0.1',
  userAgent: 'vitest',
};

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

async function waitForCondition(predicate: () => boolean, timeoutMs = 1500): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
}

interface MockHotspotUserRow {
  id: string;
  name: string;
  password: string;
  profile: string;
  limitUptime: string;
  limitBytesTotal?: string;
  comment: string;
  disabled: string;
}

/**
 * Serveur RouterOS binaire SIMULÉ en local (test d'intégration local simulé, PAS un routeur ou VPS réel).
 * Reproduit le formatage réel RouterOS v6 (ex: `1440m` retourné en `1d00:00:00` ou `24:00:00` lors de `/ip/hotspot/user/print`).
 */
function startSimulatedRouterOSHotspotServer(options?: {
  formatStoredLimitUptime?: (input: string) => string;
}): Promise<{
  server: net.Server;
  port: number;
  sockets: Set<net.Socket>;
  users: MockHotspotUserRow[];
  profiles: Array<{ id: string; name: string; sharedUsers: string; rateLimit: string }>;
  receivedCommands: string[];
  addUserCalls: number;
}> {
  const sockets = new Set<net.Socket>();
  const users: MockHotspotUserRow[] = [];
  const profiles: Array<{ id: string; name: string; sharedUsers: string; rateLimit: string }> = [];
  const receivedCommands: string[] = [];
  const state = { addUserCalls: 0 };

  const formatLimit =
    options?.formatStoredLimitUptime ||
    ((raw: string) => (raw === '1440m' ? '1d00:00:00' : raw));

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
          const b0 = buf[0];
          let len = 0;
          let headerSize = 1;
          if ((b0 & 0x80) === 0) {
            len = b0;
            headerSize = 1;
          } else if ((b0 & 0xc0) === 0x80) {
            if (buf.length < 2) break;
            len = ((b0 & 0x3f) << 8) | buf[1];
            headerSize = 2;
          } else {
            break;
          }

          if (buf.length < headerSize + len) break;

          if (len === 0) {
            buf = buf.subarray(headerSize);
            const sentence = [...words];
            words = [];
            if (sentence.length === 0) continue;

            const cmd = sentence[0];
            receivedCommands.push(cmd);

            const attrs: Record<string, string> = {};
            for (let i = 1; i < sentence.length; i++) {
              const w = sentence[i];
              if (w.startsWith('=')) {
                const eq2 = w.indexOf('=', 1);
                if (eq2 !== -1) {
                  attrs[w.slice(1, eq2)] = w.slice(eq2 + 1);
                }
              }
            }

            if (cmd === '/login') {
              socket.write(encodeSentence(['!done']));
            } else if (cmd === '/ip/hotspot/user/profile/print') {
              for (const p of profiles) {
                socket.write(
                  encodeSentence([
                    '!re',
                    `=.id=${p.id}`,
                    `=name=${p.name}`,
                    `=shared-users=${p.sharedUsers}`,
                    ...(p.rateLimit ? [`=rate-limit=${p.rateLimit}`] : []),
                  ])
                );
              }
              socket.write(encodeSentence(['!done']));
            } else if (cmd === '/ip/hotspot/user/profile/add') {
              const id = `*P${profiles.length + 1}`;
              profiles.push({
                id,
                name: attrs.name || 'default',
                sharedUsers: attrs['shared-users'] || '1',
                rateLimit: attrs['rate-limit'] || '',
              });
              socket.write(encodeSentence(['!done', `=ret=${id}`]));
            } else if (cmd === '/ip/hotspot/user/print') {
              for (const u of users) {
                socket.write(
                  encodeSentence([
                    '!re',
                    `=.id=${u.id}`,
                    `=name=${u.name}`,
                    `=profile=${u.profile}`,
                    `=limit-uptime=${u.limitUptime}`,
                    ...(u.limitBytesTotal ? [`=limit-bytes-total=${u.limitBytesTotal}`] : []),
                    `=comment=${u.comment}`,
                    `=disabled=${u.disabled}`,
                    '=uptime=0s',
                    '=bytes-in=0',
                    '=bytes-out=0',
                  ])
                );
              }
              socket.write(encodeSentence(['!done']));
            } else if (cmd === '/ip/hotspot/user/add') {
              state.addUserCalls++;
              const id = `*U${users.length + 1}`;
              users.push({
                id,
                name: attrs.name || '',
                password: attrs.password || '',
                profile: attrs.profile || 'default',
                limitUptime: formatLimit(attrs['limit-uptime'] || ''),
                limitBytesTotal: attrs['limit-bytes-total'],
                comment: attrs.comment || '',
                disabled: attrs.disabled === 'yes' ? 'true' : 'false',
              });
              socket.write(encodeSentence(['!done', `=ret=${id}`]));
            } else {
              socket.write(encodeSentence(['!done']));
            }
          } else {
            words.push(buf.subarray(headerSize, headerSize + len).toString('utf8'));
            buf = buf.subarray(headerSize + len);
          }
        }
      });
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({
        server,
        port,
        sockets,
        users,
        profiles,
        receivedCommands,
        get addUserCalls() {
          return state.addUserCalls;
        },
      });
    });
  });
}

function make24hPlanSnapshot(): PlanSnapshot {
  return {
    planId: 'PLN-24H-TEST',
    planName: '200 24h',
    priceAmountXOF: 201,
    timeAccountingMode: 'calendar_validity',
    durationMinutes: 1440,
    calendarExpiryAfterFirstLoginMinutes: 1440,
    rateLimit: '2M/1M',
    mikrotikProfile: 'PROF_200',
    dataLimitBytes: null,
    expirationMode: 'remove',
    lockToMacOnFirstLogin: true,
    sharedUsers: 1,
    zoneId: 'ZON-68ee12f4c0004584',
    routerId: 'RTR-230a61aeaabe413b',
  };
}

describe('POST-PREMIER TICKET RÉEL — 1. Tests unitaires : validation et parsing des durées RouterOS', () => {
  it('accepte 10:00:00, 24:00:00, 1d00:00:00 et les formats composés jours/heures/minutes/secondes en cohérence exacte avec parseRouterOSUptimeToSeconds()', () => {
    const validCases: Array<{ raw: string; expectedSeconds: number }> = [
      { raw: '10:00:00', expectedSeconds: 36000 },
      { raw: '24:00:00', expectedSeconds: 86400 },
      { raw: '1d00:00:00', expectedSeconds: 86400 },
      { raw: '1d 00:00:00', expectedSeconds: 86400 },
      { raw: '1d04:22:15', expectedSeconds: 86400 + 4 * 3600 + 22 * 60 + 15 },
      { raw: '1d 04:22:15', expectedSeconds: 86400 + 4 * 3600 + 22 * 60 + 15 },
      { raw: '2d12:30:45', expectedSeconds: 2 * 86400 + 12 * 3600 + 30 * 60 + 45 },
      { raw: '1w2d03:04:05', expectedSeconds: 604800 + 2 * 86400 + 3 * 3600 + 4 * 60 + 5 },
      { raw: '1w2d3h4m5s', expectedSeconds: 604800 + 2 * 86400 + 3 * 3600 + 4 * 60 + 5 },
      { raw: '2d12h30m15s', expectedSeconds: 2 * 86400 + 12 * 3600 + 30 * 60 + 15 },
      { raw: '1d', expectedSeconds: 86400 },
      { raw: '1440m', expectedSeconds: 86400 },
      { raw: '600m', expectedSeconds: 36000 },
      { raw: '10h', expectedSeconds: 36000 },
      { raw: '45m10s', expectedSeconds: 2710 },
      { raw: '0s', expectedSeconds: 0 },
    ];

    for (const tc of validCases) {
      expect(isValidRouterOSDurationFormat(tc.raw), `Format valide attendu : "${tc.raw}"`).toBe(true);
      expect(
        RouterOSProtocolCodec.parseRouterOSUptimeToSeconds(tc.raw),
        `Secondes attendues pour "${tc.raw}"`
      ).toBe(tc.expectedSeconds);
    }
  });

  it('rejette strictement les formats de durée invalides et parseRouterOSUptimeToSeconds() renvoie 0', () => {
    const invalidCases = [
      '',
      '   ',
      'abc',
      '100',
      '-10h',
      '-1d00:00:00',
      '10:60:00',
      '10:00:60',
      '10:00',
      '1d00:00',
      '1d25:00:00',
      '1d24:00:00',
      '10h5x',
      'd00:00:00',
      '1d:00:00',
      '10h 30m',
    ];

    for (const raw of invalidCases) {
      expect(isValidRouterOSDurationFormat(raw), `Format invalide attendu : "${raw}"`).toBe(false);
      expect(
        RouterOSProtocolCodec.parseRouterOSUptimeToSeconds(raw),
        `parseRouterOSUptimeToSeconds("${raw}") doit retourner 0`
      ).toBe(0);
    }
  });
});

describe('POST-PREMIER TICKET RÉEL — 2. Tests unitaires backend : préservation de codeLength lors de generateTicketsForBatch()', () => {
  async function createBatchSetup(batchGenerationOptions?: {
    codeLength: number;
    ticketPrefix: string | null;
    voucherMode: 'vc' | 'up';
  }) {
    const ticketRepo = new InMemoryTicketRepository();
    const batchRepo = new InMemoryTicketBatchRepository();
    const planRepo = new InMemoryPlanRepository();
    const lockRepo = new InMemoryUniqueLockRepository();
    const auditRepo = new InMemoryAuditLogRepository();

    const batch = await batchRepo.create(
      {
        batchNumber: 'LOT-2026-9901',
        planId: 'PLN-24H-TEST',
        planSnapshot: make24hPlanSnapshot(),
        pointOfSaleId: 'POS-TEST-1',
        zoneId: 'ZON-68ee12f4c0004584',
        targetRouterId: 'RTR-230a61aeaabe413b',
        quantity: 2,
        ...(batchGenerationOptions ? { batchGenerationOptions } : {}),
        totalNominalValueXOF: 402,
        commissionRuleSnapshot: {
          ruleType: 'percentage',
          ruleValue: 0,
          expectedCommissionAmountXOF: 0,
          triggerEvent: 'on_settlement',
          description: '0% test',
        },
        collectedAmountXOF: 0,
        dueAmountXOF: 402,
        refundDueAmountXOF: 0,
        refundPaidAmountXOF: 0,
        commissionEarnedXOF: 0,
        commissionPaidXOF: 0,
        discrepancyAmountXOF: 0,
        ticketsGeneratedCount: 0,
        ticketsSoldKnownCount: 0,
        ticketsActiveCount: 0,
        ticketsExhaustedCount: 0,
        ticketsDisabledCount: 0,
        status: 'draft',
        generatedByUserId: ADMIN_CTX.actorId,
        assignedVendorId: null,
        assignedAt: null,
        reconciledByUserId: null,
        reconciledAt: null,
        closedByUserId: null,
        closedAt: null,
        settledByUserId: null,
        settledAt: null,
        collectionHistory: [],
        returnHistory: [],
        refundHistory: [],
        discrepancyDeclarations: [],
      } as any,
      'LOT-CODELEN-TEST'
    );

    const service = new TicketService(ticketRepo, batchRepo, planRepo, lockRepo, auditRepo);
    return { service, batch };
  }

  it('reprend batch.batchGenerationOptions.codeLength (ex: 9) lorsque options.codeLength est omis', async () => {
    const { service, batch } = await createBatchSetup({
      codeLength: 9,
      ticketPrefix: null,
      voucherMode: 'vc',
    });

    const tickets = await service.generateTicketsForBatch(batch.id, ADMIN_CTX, {
      skipAutoSync: true,
    });

    expect(tickets).toHaveLength(2);
    for (const t of tickets) {
      expect(t.code).toHaveLength(9);
    }
  });

  it('applique la surcharge explicite options.codeLength (ex: 11) si elle est transmise', async () => {
    const { service, batch } = await createBatchSetup({
      codeLength: 9,
      ticketPrefix: null,
      voucherMode: 'vc',
    });

    const tickets = await service.generateTicketsForBatch(batch.id, ADMIN_CTX, {
      codeLength: 11,
      skipAutoSync: true,
    });

    expect(tickets).toHaveLength(2);
    for (const t of tickets) {
      expect(t.code).toHaveLength(11);
    }
  });

  it('préserve la compatibilité avec les lots existants sans batchGenerationOptions (défaut 6)', async () => {
    const { service, batch } = await createBatchSetup(undefined);

    const tickets = await service.generateTicketsForBatch(batch.id, ADMIN_CTX, {
      skipAutoSync: true,
    });

    expect(tickets).toHaveLength(2);
    for (const t of tickets) {
      expect(t.code).toHaveLength(6);
    }
  });
});

describe('POST-PREMIER TICKET RÉEL — 3. Tests d intégration locaux SIMULÉS : TicketService via DelegatingMikrotikClientFactory + MtlsRelayRouterOSTransport (24h, zéro fallback)', () => {
  const activeRelays: TikWiFiMtlsRelayServer[] = [];
  const activeRouters: Array<{ server: net.Server; sockets: Set<net.Socket> }> = [];

  afterEach(async () => {
    while (activeRelays.length > 0) {
      await activeRelays.pop()!.stop();
    }
    while (activeRouters.length > 0) {
      const r = activeRouters.pop()!;
      for (const s of r.sockets) {
        if (!s.destroyed) s.destroy();
      }
      await new Promise<void>((resolve) => r.server.close(() => resolve()));
    }
  });

  async function buildSimulatedMtlsEnvironment(options?: {
    relayPort: number;
    formatStoredLimitUptime?: (input: string) => string;
    mtlsEnabled?: boolean;
  }) {
    const mockRouter = await startSimulatedRouterOSHotspotServer({
      formatStoredLimitUptime: options?.formatStoredLimitUptime,
    });
    activeRouters.push(mockRouter);

    const relay = new TikWiFiMtlsRelayServer({
      host: '127.0.0.1',
      port: options?.relayPort ?? 19643,
      ca: caCert,
      cert: relayCert,
      key: relayKey,
      authorizedRouters: [
        {
          routerId: 'RTR-230a61aeaabe413b',
          vpnIp: '127.0.0.1',
          port: mockRouter.port,
          authorizedCertCNs: ['tikwifi-fly-backend'],
          isRevoked: false,
        },
      ],
    });
    activeRelays.push(relay);
    await relay.start();

    let directFactoryCalls = 0;
    const forbiddenDirectFactory: IMikrotikClientFactory = {
      createClient: () => {
        directFactoryCalls++;
        throw new Error('INTERDIT : tentative de fallback TCP direct');
      },
    };

    const delegatingFactory = new DelegatingMikrotikClientFactory(
      forbiddenDirectFactory,
      undefined,
      {
        allowDirectTcpGlobal: true, // Même si globalement actif, mtls-relay ne doit JAMAIS basculer en TCP direct
        mtlsRelayOptions:
          options?.mtlsEnabled === false
            ? undefined
            : {
                relayHost: 'localhost',
                relayPort: options?.relayPort ?? 19643,
                ca: caCert,
                cert: clientCert,
                key: clientKey,
                defaultTimeoutMs: 3000,
              },
      }
    );

    const ticketRepo = new InMemoryTicketRepository();
    const batchRepo = new InMemoryTicketBatchRepository();
    const planRepo = new InMemoryPlanRepository();
    const lockRepo = new InMemoryUniqueLockRepository();
    const auditRepo = new InMemoryAuditLogRepository();
    const saleRepo = new InMemorySaleRepository();
    const txRunner = new InMemoryTransactionRunner();
    const vendorRepo = new InMemoryVendorRepository();
    const routerRepo = new InMemoryRouterRepository();
    const posRepo = new InMemoryPointOfSaleRepository();
    const zoneRepo = new InMemoryWifiZoneRepository();

    await zoneRepo.create(
      {
        name: 'baguida',
        description: 'Zone test locale',
        routerIds: ['RTR-230a61aeaabe413b'],
        status: 'active',
      },
      'ZON-68ee12f4c0004584'
    );

    await posRepo.create(
      {
        name: 'hhh',
        zoneId: 'ZON-68ee12f4c0004584',
        status: 'active',
        location: { city: 'Lomé', district: 'Baguida', address: 'Test' },
        assignedVendorId: null,
      } as any,
      'POS-fe65e7427c764b8d'
    );

    const encCreds = RouterCryptoUtil.encryptCredentials(
      { username: 'tikwifi-ops', password: 'secret-test-password' },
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
        zoneIds: ['ZON-68ee12f4c0004584'],
        credentialsEncrypted: encCreds,
        connectionMode: 'mtls-relay',
        agentId: null,
        allowDirectTcp: false,
        macAddress: null,
        model: 'RB951Ui-2HnD',
        uptimeSeconds: null,
        notes: null,
      },
      'RTR-230a61aeaabe413b'
    );

    const ticketService = new TicketService(
      ticketRepo,
      batchRepo,
      planRepo,
      lockRepo,
      auditRepo,
      saleRepo,
      txRunner,
      vendorRepo,
      routerRepo,
      posRepo,
      zoneRepo,
      delegatingFactory,
      MASTER_KEY_HEX
    );

    return {
      mockRouter,
      relay,
      ticketRepo,
      batchRepo,
      routerRepo,
      ticketService,
      get directFactoryCalls() {
        return directFactoryCalls;
      },
    };
  }

  it('synchronizeBatchTickets() crée puis réconcilie de façon idempotente un ticket 24h (1440m -> 1d00:00:00) via MtlsRelayRouterOSTransport sans aucun fallback TCP direct', async () => {
    const env = await buildSimulatedMtlsEnvironment({
      relayPort: 19643,
      formatStoredLimitUptime: (raw) => (raw === '1440m' ? '1d00:00:00' : raw),
    });

    // Vérifie que la fabrique par défaut hors simulateur n'est jamais InMemoryMikrotikClientFactory
    const prevSim = process.env.USE_MIKROTIK_SIMULATOR;
    try {
      delete process.env.USE_MIKROTIK_SIMULATOR;
      const defFactory = getDefaultMikrotikClientFactory();
      expect(defFactory).toBeInstanceOf(DelegatingMikrotikClientFactory);
      expect(defFactory).not.toBeInstanceOf(InMemoryMikrotikClientFactory);
    } finally {
      if (prevSim !== undefined) process.env.USE_MIKROTIK_SIMULATOR = prevSim;
    }

    const batch = await env.batchRepo.create(
      {
        batchNumber: 'LOT-2026-24H1',
        planId: 'PLN-24H-TEST',
        planSnapshot: make24hPlanSnapshot(),
        pointOfSaleId: 'POS-fe65e7427c764b8d',
        zoneId: 'ZON-68ee12f4c0004584',
        targetRouterId: 'RTR-230a61aeaabe413b',
        quantity: 1,
        batchGenerationOptions: { codeLength: 8, ticketPrefix: null, voucherMode: 'vc' },
        totalNominalValueXOF: 201,
        commissionRuleSnapshot: {
          ruleType: 'percentage',
          ruleValue: 0,
          expectedCommissionAmountXOF: 0,
          triggerEvent: 'on_settlement',
          description: '0% test',
        },
        collectedAmountXOF: 0,
        dueAmountXOF: 201,
        refundDueAmountXOF: 0,
        refundPaidAmountXOF: 0,
        commissionEarnedXOF: 0,
        commissionPaidXOF: 0,
        discrepancyAmountXOF: 0,
        ticketsGeneratedCount: 1,
        ticketsSoldKnownCount: 0,
        ticketsActiveCount: 0,
        ticketsExhaustedCount: 0,
        ticketsDisabledCount: 0,
        status: 'generated',
        generatedByUserId: ADMIN_CTX.actorId,
        assignedVendorId: null,
        assignedAt: null,
        reconciledByUserId: null,
        reconciledAt: null,
        closedByUserId: null,
        closedAt: null,
        settledByUserId: null,
        settledAt: null,
        collectionHistory: [],
        returnHistory: [],
        refundHistory: [],
        discrepancyDeclarations: [],
      } as any,
      'LOT-24H-MTLS-1'
    );

    const ticket = await env.ticketRepo.create(
      {
        code: 'T24H8899',
        password: 'T24H8899',
        planId: 'PLN-24H-TEST',
        planSnapshot: make24hPlanSnapshot(),
        originType: 'physical_batch',
        batchId: batch.id,
        originPointOfSaleId: 'POS-fe65e7427c764b8d',
        status: 'available',
        syncStatus: 'pending_create',
        targetRouterId: 'RTR-230a61aeaabe413b',
        provisionedRouterId: null,
        lastSyncedAt: null,
        syncAttempts: 0,
        lastSyncError: null,
        syncHistory: [],
        firstLoginAt: null,
        firstLoginRouterId: null,
        lastSeenAt: null,
        expiresAt: null,
        consumedUptimeSeconds: 0,
        macAddress: null,
      },
      'TCK-24H-BATCH-1'
    );

    // 1re passe : création du profil PROF_200 et de l'utilisateur T24H8899 via le relais mTLS local
    const firstReport = await env.ticketService.synchronizeBatchTickets(batch.id, ADMIN_CTX);
    expect(firstReport.routerId).toBe('RTR-230a61aeaabe413b');
    expect(firstReport.profileSynced).toBe(true);
    expect(firstReport.syncedCount).toBe(1);
    expect(firstReport.syncErrorCount).toBe(0);
    expect(env.directFactoryCalls).toBe(0);
    expect(env.mockRouter.addUserCalls).toBe(1);
    expect(env.mockRouter.users[0].name).toBe('T24H8899');
    expect(env.mockRouter.users[0].profile).toBe('PROF_200');
    expect(env.mockRouter.users[0].limitUptime).toBe('1d00:00:00');

    // 2e passe (reprise idempotente alors que RouterOS retourne 1d00:00:00 pour 1440m) : 0 doublon !
    await env.ticketRepo.update(ticket.id, { syncStatus: 'pending_create' });
    const replayReport = await env.ticketService.synchronizeBatchTickets(batch.id, ADMIN_CTX);
    expect(replayReport.syncedCount).toBe(1);
    expect(replayReport.syncErrorCount).toBe(0);
    expect(env.mockRouter.addUserCalls).toBe(1); // Aucune recréation
    expect(env.directFactoryCalls).toBe(0);

    await waitForCondition(() => env.relay.getActiveSessionsCount() === 0);
    expect(env.relay.getActiveSessionsCount()).toBe(0);
  });

  it('synchronizeOnlineTicket() valide la relecture post-création 24h (1d00:00:00 et 24:00:00) via MtlsRelayRouterOSTransport sans aucun fallback TCP direct', async () => {
    for (const [idx, routerOsFormat] of (['1d00:00:00', '24:00:00'] as const).entries()) {
      const env = await buildSimulatedMtlsEnvironment({
        relayPort: 19644 + idx,
        formatStoredLimitUptime: () => routerOsFormat,
      });

      const onlineTicket = await env.ticketRepo.create(
        {
          code: `ONL-24H00${idx}A`,
          password: `ONL-24H00${idx}A`,
          planId: 'PLN-24H-TEST',
          planSnapshot: make24hPlanSnapshot(),
          originType: 'online_direct',
          batchId: null,
          originPointOfSaleId: null,
          orderId: `ORD-TEST-24H-${idx}`,
          isTest: true,
          status: 'available',
          syncStatus: 'pending_create',
          targetRouterId: 'RTR-230a61aeaabe413b',
          provisionedRouterId: null,
          lastSyncedAt: null,
          syncAttempts: 0,
          lastSyncError: null,
          syncHistory: [],
          firstLoginAt: null,
          firstLoginRouterId: null,
          lastSeenAt: null,
          expiresAt: null,
          consumedUptimeSeconds: 0,
          macAddress: null,
        },
        `TCK-ONLINE-24H-${idx}`
      );

      const syncRes = await env.ticketService.synchronizeOnlineTicket(
        onlineTicket.id,
        { actorId: 'system_order_fulfillment', actorRole: 'system', ipAddress: null, userAgent: 'vitest' },
        {
          targetRouterId: 'RTR-230a61aeaabe413b',
          zoneId: 'ZON-68ee12f4c0004584',
          orderId: `ORD-TEST-24H-${idx}`,
        }
      );

      expect(syncRes.synced, `Échec pour format RouterOS "${routerOsFormat}" : ${syncRes.errorMessage}`).toBe(true);
      expect(syncRes.routerId).toBe('RTR-230a61aeaabe413b');
      expect(syncRes.ticket.syncStatus).toBe('synced');
      expect(syncRes.ticket.provisionedRouterId).toBe('RTR-230a61aeaabe413b');
      expect(env.directFactoryCalls).toBe(0);
      expect(env.mockRouter.addUserCalls).toBe(1);
      expect(env.mockRouter.receivedCommands).toContain('/ip/hotspot/user/profile/print');
      expect(env.mockRouter.receivedCommands).toContain('/ip/hotspot/user/add');
      expect(env.mockRouter.receivedCommands.filter((c) => c === '/ip/hotspot/user/print').length).toBeGreaterThanOrEqual(2);

      await waitForCondition(() => env.relay.getActiveSessionsCount() === 0);
      expect(env.relay.getActiveSessionsCount()).toBe(0);
    }
  });

  it('refuse en fail-closed sans aucun fallback TCP direct lorsque le relais mTLS n est pas configuré sur le backend', async () => {
    const env = await buildSimulatedMtlsEnvironment({
      relayPort: 19649,
      mtlsEnabled: false,
    });

    const onlineTicket = await env.ticketRepo.create(
      {
        code: 'ONL-NOFALL1',
        password: 'ONL-NOFALL1',
        planId: 'PLN-24H-TEST',
        planSnapshot: make24hPlanSnapshot(),
        originType: 'online_direct',
        batchId: null,
        originPointOfSaleId: null,
        orderId: 'ORD-NOFALL-1',
        isTest: true,
        status: 'available',
        syncStatus: 'pending_create',
        targetRouterId: 'RTR-230a61aeaabe413b',
        provisionedRouterId: null,
        lastSyncedAt: null,
        syncAttempts: 0,
        lastSyncError: null,
        syncHistory: [],
        firstLoginAt: null,
        firstLoginRouterId: null,
        lastSeenAt: null,
        expiresAt: null,
        consumedUptimeSeconds: 0,
        macAddress: null,
      },
      'TCK-ONLINE-NOFALL'
    );

    await expect(
      env.ticketService.synchronizeOnlineTicket(
        onlineTicket.id,
        { actorId: 'system_order_fulfillment', actorRole: 'system', ipAddress: null, userAgent: 'vitest' },
        { targetRouterId: 'RTR-230a61aeaabe413b', zoneId: 'ZON-68ee12f4c0004584', orderId: 'ORD-NOFALL-1' }
      )
    ).rejects.toThrow(MikrotikUnreachableError);

    expect(env.directFactoryCalls).toBe(0);
    expect(env.mockRouter.addUserCalls).toBe(0);
  });
});
