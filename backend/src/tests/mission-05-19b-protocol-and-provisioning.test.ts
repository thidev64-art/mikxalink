import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import express, { Request, Response } from 'express';
import request from 'supertest';
import { WebSocket } from 'ws';
import crypto from 'node:crypto';
import {
  InMemoryGatewayAgentRepository,
  InMemoryRouterGatewayLeaseRepository,
  InMemoryRouterRepository,
} from './mocks/in-memory-repositories';
import { GatewayAuthService } from '../services/gateway-auth.service';
import { GatewayConnectionManager } from '../services/gateway-connection-manager';
import { GatewayWebSocketServer } from '../services/gateway-websocket.server';
import { GatewayProvisioningService } from '../services/gateway-provisioning.service';
import { createAdminGatewayRouter } from '../routes/admin-gateway.routes';
import { errorHandler } from '../middlewares/errorHandler';
import { AuthenticatedUser, requireRole } from '../middlewares/auth';
import {
  GatewayRpcMessage,
  GATEWAY_PROTOCOL_VERSION,
  gatewayRpcMessageSchema,
  serializeRouterOSSentence,
  deserializeRouterOSSentence,
} from '../domain/schemas/gateway-rpc.schema';
import { AgentRuntime } from '../../../gateway-agent/src/core/agent-runtime';
import { AgentConfig, LocalRouterConfig } from '../../../gateway-agent/src/types/agent.types';
import { MockRouterOSTransport } from '../../../gateway-agent/tests/mocks/mock-router-transport';

describe('MISSION 05.19-B : Validation du protocole Cloud et provisioning sécurisé des agents', () => {
  let agentRepo: InMemoryGatewayAgentRepository;
  let leaseRepo: InMemoryRouterGatewayLeaseRepository;
  let routerRepo: InMemoryRouterRepository;
  let authService: GatewayAuthService;
  let connectionManager: GatewayConnectionManager;
  let provisioningService: GatewayProvisioningService;
  let wsServer: GatewayWebSocketServer;
  let httpServer: http.Server;
  let serverPort: number;
  let activeRuntimes: AgentRuntime[] = [];
  let activeSockets: WebSocket[] = [];

  const testMasterKey = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
  const rawSecret = 'initial-agent-secret-key-32-chars!';

  const { secretHash, secretEncrypted } = GatewayAuthService.provisionAgentSecrets(
    rawSecret,
    testMasterKey
  );

  const testAgent = {
    id: 'AGT-019b-test',
    name: 'Agence Calavi',
    status: 'active' as const,
    secretHash,
    secretEncrypted,
    assignedRouterIds: ['RTR-CAL-01', 'RTR-CAL-02'],
    version: '1.0.0',
    osInfo: 'win32',
    ipAddress: '192.168.1.50',
    lastSeenAt: null,
    revokedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(async () => {
    activeRuntimes = [];
    activeSockets = [];
    agentRepo = new InMemoryGatewayAgentRepository();
    leaseRepo = new InMemoryRouterGatewayLeaseRepository();
    routerRepo = new InMemoryRouterRepository();

    await agentRepo.create(testAgent);

    authService = new GatewayAuthService(agentRepo, {
      maxDriftMs: 2000,
      nonceTtlMs: 5000,
      masterKeyHexOverride: testMasterKey,
    });

    connectionManager = new GatewayConnectionManager(agentRepo, leaseRepo, {
      rpcTimeoutMs: 1000,
      leaseTtlMs: 60000,
      instanceId: 'fly-vm-test-1',
    });

    provisioningService = new GatewayProvisioningService(
      agentRepo,
      routerRepo,
      connectionManager,
      testMasterKey
    );

    wsServer = new GatewayWebSocketServer(authService, connectionManager);

    httpServer = http.createServer((_req, res) => {
      res.writeHead(200);
      res.end('OK');
    });

    wsServer.attach(httpServer);

    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => {
        serverPort = (httpServer.address() as AddressInfo).port;
        resolve();
      });
    });
  });

  afterEach(async () => {
    for (const runtime of activeRuntimes) {
      try {
        await runtime.stop();
      } catch {}
    }
    activeRuntimes = [];

    for (const ws of activeSockets) {
      try {
        ws.terminate();
      } catch {}
    }
    activeSockets = [];

    wsServer.close();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  });

  function createClientWs(headers: Record<string, string>): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
      const url = `ws://127.0.0.1:${serverPort}/api/v1/gateway/connect`;
      const ws = new WebSocket(url, { headers });
      activeSockets.push(ws);

      const timer = setTimeout(() => {
        reject(new Error('WS connection timeout'));
      }, 2000);

      ws.on('open', () => {
        clearTimeout(timer);
        resolve(ws);
      });

      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  // ===========================================================================
  // TEST 1 : Compatibilité exacte agent/backend
  // ===========================================================================
  it('1. Compatibilité exacte agent/backend : connexion réelle du Gateway Agent au Gateway Hub et exécution RPC', async () => {
    const mockTransport = new MockRouterOSTransport('RTR-CAL-01');
    mockTransport.setResponse('/system/resource/print', [
      {
        replyType: '!re',
        attributes: { uptime: '10d', version: '6.49.6' },
      },
      { replyType: '!done', attributes: {} },
    ]);

    const agentConfig: AgentConfig = {
      agentId: testAgent.id,
      agentName: testAgent.name,
      version: '1.0.0',
      hubUrl: `ws://127.0.0.1:${serverPort}/api/v1/gateway/connect`,
      secretKey: rawSecret,
      credentialStoreType: 'memory',
      heartbeatIntervalMs: 50,
      tlsRejectUnauthorized: false,
      routers: [
        {
          routerId: 'RTR-CAL-01',
          host: '10.0.0.2',
          port: 8728,
          user: 'admin',
          credentialRef: 'router:RTR-CAL-01:pwd',
        },
      ],
    };

    const runtime = new AgentRuntime(agentConfig, {
      transportFactory: () => mockTransport,
    });
    activeRuntimes.push(runtime);

    await runtime.start();

    // Attendre la stabilisation de la session et la réception d'agent_hello
    await new Promise((r) => setTimeout(r, 60));

    // Vérifier que le backend a bien enregistré l'agent et le routeur en ligne
    expect(connectionManager.isAgentOnline(testAgent.id)).toBe(true);
    expect(connectionManager.isRouterOnline('RTR-CAL-01')).toBe(true);

    // Exécuter une commande RPC depuis le backend vers le routeur à travers l'agent
    const sentences = await connectionManager.executeRouterCommand(
      'RTR-CAL-01',
      '/system/resource/print'
    );

    expect(sentences).toHaveLength(2);
    expect(sentences[0].replyType).toBe('!re');
    expect(sentences[0].attributes.uptime).toBe('10d');
  });

  // ===========================================================================
  // TEST 2 : Noms de messages identiques
  // ===========================================================================
  it('2. Noms de messages identiques : validation stricte des discriminants du protocole unifié', () => {
    const validTypes = [
      'agent_hello',
      'agent_heartbeat',
      'execute_command',
      'command_result',
      'agent_status',
      'agent_error',
    ];

    const baseEnvelope = {
      protocolVersion: 'v1',
      messageId: crypto.randomUUID(),
      agentId: testAgent.id,
      timestamp: new Date().toISOString(),
    };

    // Test de validité sur chaque type officiel
    const hello = gatewayRpcMessageSchema.safeParse({
      ...baseEnvelope,
      type: 'agent_hello',
      payload: { version: '1.0.0', os: 'win32', claimedRouterIds: ['RTR-CAL-01'] },
    });
    expect(hello.success).toBe(true);

    const heartbeat = gatewayRpcMessageSchema.safeParse({
      ...baseEnvelope,
      type: 'agent_heartbeat',
      payload: { uptimeSeconds: 120 },
    });
    expect(heartbeat.success).toBe(true);

    // Rejet d'un nom de message erroné (ex: "heartbeat" au lieu de "agent_heartbeat")
    const invalidType = gatewayRpcMessageSchema.safeParse({
      ...baseEnvelope,
      type: 'heartbeat',
      payload: { uptimeSeconds: 120 },
    });
    expect(invalidType.success).toBe(false);

    // Rejet d'un message non répertorié
    const unknownType = gatewayRpcMessageSchema.safeParse({
      ...baseEnvelope,
      type: 'custom_command_action',
      payload: {},
    });
    expect(unknownType.success).toBe(false);
  });

  // ===========================================================================
  // TEST 3 : Rejet d'une version de protocole incompatible
  // ===========================================================================
  it('3. Rejet d\'une version de protocole incompatible : rejette "v2" si le serveur attend "v1"', async () => {
    const headers = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);
    const ws = await createClientWs(headers);

    let receivedError: any = null;
    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'agent_error') {
          receivedError = msg;
        }
      } catch {}
    });

    // Envoi d'un message avec une version incompatible
    const invalidVersionMsg = {
      protocolVersion: 'v2', // Incompatible !
      messageId: crypto.randomUUID(),
      agentId: testAgent.id,
      timestamp: new Date().toISOString(),
      type: 'agent_heartbeat',
      payload: { uptimeSeconds: 10 },
    };

    ws.send(JSON.stringify(invalidVersionMsg));

    await new Promise((r) => setTimeout(r, 60));
    expect(receivedError).toBeDefined();
    expect(receivedError.payload.code).toBe('SCHEMA_VALIDATION_ERROR');
  });

  // ===========================================================================
  // TEST 4 : Rejet d'un routeur non assigné (Autorité serveur)
  // ===========================================================================
  it('4. Rejet d\'un routeur non assigné : l\'autorité serveur prévaut et rejette les revendications non autorisées', async () => {
    const headers = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);
    const ws = await createClientWs(headers);

    let receivedError: any = null;
    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'agent_error') {
          receivedError = msg;
        }
      } catch {}
    });

    const closePromise = new Promise<{ code: number; reason: string }>((resolve) => {
      ws.once('close', (code, reason) => resolve({ code, reason: reason.toString() }));
    });

    // L'agent tente de revendiquer un routeur qui ne lui est PAS assigné
    const rogueHello: GatewayRpcMessage = {
      protocolVersion: GATEWAY_PROTOCOL_VERSION,
      messageId: crypto.randomUUID(),
      agentId: testAgent.id,
      timestamp: new Date().toISOString(),
      type: 'agent_hello',
      payload: {
        version: '1.0.0',
        os: 'win32',
        claimedRouterIds: ['RTR-CAL-01', 'RTR-ROGUE-99'], // RTR-ROGUE-99 n'est pas assigné !
      },
    };

    ws.send(JSON.stringify(rogueHello));

    const closeEvt = await closePromise;
    expect(receivedError).toBeDefined();
    expect(receivedError.payload.code).toBe('UNAUTHORIZED_ROUTER_CLAIM');
    expect(closeEvt.code).toBe(4003);

    // Vérifier que le routeur non assigné n'est pas actif
    expect(connectionManager.isRouterOnline('RTR-ROGUE-99')).toBe(false);
  });

  // ===========================================================================
  // TEST 5 : Création d'un agent
  // ===========================================================================
  it('5. Création d\'un agent : provisioning administratif complet et génération d\'identifiant', async () => {
    await routerRepo.create(
      {
        name: 'Routeur Porto-Novo',
        ipAddress: '10.0.0.10',
        apiPort: 8728,
        status: 'online',
        siteName: 'Porto-Novo',
        rosVersion: 'v6',
      } as any,
      'RTR-PN-01'
    );

    const result = await provisioningService.createAgent(
      {
        name: 'Agence Porto-Novo',
        assignedRouterIds: ['RTR-PN-01'],
        notes: 'Site principal Porto-Novo',
      },
      'super_admin_thierry'
    );

    expect(result.agent.id).toMatch(/^AGT-[0-9a-f]{12}$/);
    expect(result.agent.name).toBe('Agence Porto-Novo');
    expect(result.agent.status).toBe('active');
    expect(result.agent.assignedRouterIds).toEqual(['RTR-PN-01']);
    expect(result.rawSecretKey).toBeDefined();
    expect(result.rawSecretKey).toHaveLength(64);
  });

  // ===========================================================================
  // TEST 6 : Génération d'un secret robuste
  // ===========================================================================
  it('6. Génération d\'un secret robuste : 256 bits d\'entropie cryptographique et unicité', async () => {
    const res1 = await provisioningService.createAgent({ name: 'Agent A' }, 'admin');
    const res2 = await provisioningService.createAgent({ name: 'Agent B' }, 'admin');

    // 64 caractères hex = 32 octets = 256 bits
    expect(res1.rawSecretKey).toHaveLength(64);
    expect(res2.rawSecretKey).toHaveLength(64);
    expect(res1.rawSecretKey).not.toBe(res2.rawSecretKey);
    expect(res1.agent.id).not.toBe(res2.agent.id);
  });

  // ===========================================================================
  // TEST 7 : Absence de secret en clair dans Firestore
  // ===========================================================================
  it('7. Absence de secret en clair dans Firestore : seul le secret chiffré AES-256-GCM et le hash SHA-256 sont stockés', async () => {
    const result = await provisioningService.createAgent({ name: 'Agence Ouidah' }, 'admin');

    const storedEntity = await agentRepo.findById(result.agent.id);
    expect(storedEntity).toBeDefined();

    // Vérification stricte : aucun champ rawSecret ou secretKey
    expect((storedEntity as any).rawSecretKey).toBeUndefined();
    expect((storedEntity as any).secretKey).toBeUndefined();

    // Vérification du chiffrement AES-256-GCM NIST SP 800-38D
    expect(storedEntity!.secretEncrypted).toMatch(/^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
    expect(storedEntity!.secretHash).toHaveLength(64);
  });

  // ===========================================================================
  // TEST 8 : Affichage unique du secret lors du provisioning
  // ===========================================================================
  it('8. Affichage unique du secret lors du provisioning : getAgent et listAgents ne révèlent jamais le secret', async () => {
    const created = await provisioningService.createAgent({ name: 'Agence Parakou' }, 'admin');
    expect(created.rawSecretKey).toBeDefined();

    // 1. Consultation individuelle
    const fetched = await provisioningService.getAgent(created.agent.id);
    expect((fetched as any).rawSecretKey).toBeUndefined();
    expect((fetched as any).secretEncrypted).toBeUndefined();
    expect((fetched as any).secondarySecretEncrypted).toBeUndefined();

    // 2. Consultation en liste
    const list = await provisioningService.listAgents();
    const found = list.find((a) => a.id === created.agent.id);
    expect(found).toBeDefined();
    expect((found as any).rawSecretKey).toBeUndefined();
    expect((found as any).secretEncrypted).toBeUndefined();
  });

  // ===========================================================================
  // TEST 9 : Révocation d'un agent
  // ===========================================================================
  it('9. Révocation d\'un agent : clôture immédiate de session et interdiction d\'authentification', async () => {
    const created = await provisioningService.createAgent({ name: 'Agence Lokossa' }, 'admin');

    // Connexion active de l'agent
    const headers = GatewayAuthService.generateAuthHeaders(created.agent.id, created.rawSecretKey);
    const ws = await createClientWs(headers);
    expect(connectionManager.isAgentOnline(created.agent.id)).toBe(true);

    const closePromise = new Promise<{ code: number }>((resolve) => {
      ws.once('close', (code) => resolve({ code }));
    });

    // Révocation administrative de l'agent
    await provisioningService.revokeAgent(created.agent.id, 'admin', 'Suspicion de fuite de clé');

    const closeResult = await closePromise;
    expect(closeResult.code).toBe(4003);
    expect(connectionManager.isAgentOnline(created.agent.id)).toBe(false);

    // Toute nouvelle tentative de connexion doit être immédiatement rejetée
    const headers2 = GatewayAuthService.generateAuthHeaders(created.agent.id, created.rawSecretKey);
    await expect(createClientWs(headers2)).rejects.toThrow();
  });

  // ===========================================================================
  // TEST 10 : Rotation d'un secret
  // ===========================================================================
  it('10. Rotation d\'un secret : transition fluide sans coupure avec ancienne clé secondaire', async () => {
    const created = await provisioningService.createAgent({ name: 'Agence Bohicon' }, 'admin');

    // 1. Rotation du secret
    const rotated = await provisioningService.rotateSecret(created.agent.id, 'admin');
    expect(rotated.newRawSecretKey).toBeDefined();
    expect(rotated.newRawSecretKey).not.toBe(created.rawSecretKey);

    // 2. Connexion avec la nouvelle clé primaire
    const headersPrimary = GatewayAuthService.generateAuthHeaders(
      created.agent.id,
      rotated.newRawSecretKey
    );
    const wsPrimary = await createClientWs(headersPrimary);
    expect(wsPrimary.readyState).toBe(WebSocket.OPEN);
    wsPrimary.close();

    // 3. Connexion avec l'ancienne clé (secondaire temporaire pour assurer la transition)
    const headersSecondary = GatewayAuthService.generateAuthHeaders(
      created.agent.id,
      created.rawSecretKey
    );
    const wsSecondary = await createClientWs(headersSecondary);
    expect(wsSecondary.readyState).toBe(WebSocket.OPEN);
    wsSecondary.close();
  });

  // ===========================================================================
  // TEST 11 : Protection des routes administratives
  // ===========================================================================
  it('11. Protection des routes administratives : Super Admin requis, rejet des rôles inférieurs (HTTP 401/403)', async () => {
    const app = express();
    app.use(express.json());

    // Injection de contexte utilisateur simulé pour tester le middleware RBAC
    let currentUser: AuthenticatedUser | undefined;
    app.use((req, _res, next) => {
      req.authenticatedUser = currentUser;
      next();
    });

    const adminRouter = express.Router();
    // Application stricte de requireRole(['super_admin'])
    adminRouter.use(requireRole(['super_admin']));

    adminRouter.post('/agents', async (req, res, next) => {
      try {
        const result = await provisioningService.createAgent(req.body, req.authenticatedUser!.userId);
        res.status(201).json({ success: true, data: result });
      } catch (err) {
        next(err);
      }
    });

    adminRouter.get('/agents', async (_req, res, next) => {
      try {
        const list = await provisioningService.listAgents();
        res.status(200).json({ success: true, data: list });
      } catch (err) {
        next(err);
      }
    });

    app.use('/api/v1/admin/gateway', adminRouter);
    app.use(errorHandler);

    // 1. Sans authentification -> HTTP 401
    currentUser = undefined;
    const resUnauth = await request(app).get('/api/v1/admin/gateway/agents');
    expect(resUnauth.status).toBe(401);

    // 2. Avec rôle client -> HTTP 403
    currentUser = {
      userId: 'usr-client',
      sessionId: 'sess-1',
      role: 'client',
      claims: {},
    };
    const resClient = await request(app).get('/api/v1/admin/gateway/agents');
    expect(resClient.status).toBe(403);

    // 3. Avec rôle vendor -> HTTP 403
    currentUser = {
      userId: 'usr-vendor',
      sessionId: 'sess-2',
      role: 'vendor',
      claims: {},
    };
    const resVendor = await request(app).get('/api/v1/admin/gateway/agents');
    expect(resVendor.status).toBe(403);

    // 4. Avec rôle admin standard (non super admin) -> HTTP 403
    currentUser = {
      userId: 'usr-admin',
      sessionId: 'sess-3',
      role: 'admin',
      claims: {},
    };
    const resAdmin = await request(app).post('/api/v1/admin/gateway/agents').send({
      name: 'Agent Test RBAC',
    });
    expect(resAdmin.status).toBe(403);

    // 5. Avec rôle super_admin -> Succès HTTP 201
    currentUser = {
      userId: 'usr-super-admin',
      sessionId: 'sess-4',
      role: 'super_admin',
      claims: {},
    };
    const resSuperAdmin = await request(app).post('/api/v1/admin/gateway/agents').send({
      name: 'Agent Validé Super Admin',
    });
    expect(resSuperAdmin.status).toBe(201);
    expect(resSuperAdmin.body.data.rawSecretKey).toBeDefined();
  });

  // ===========================================================================
  // TEST 12 : Compatibilité des schémas partagés et sérialisation binaire
  // ===========================================================================
  it('12. Compatibilité des schémas partagés : conversion bidirectionnelle exacte des attributs binaires Buffer <-> Base64', () => {
    const originalBytes = Buffer.from([0x00, 0xde, 0xad, 0xbe, 0xef, 0x01, 0xfe, 0xff]);
    const inputDto = {
      replyType: '!re' as const,
      attributes: { '.id': '*25', name: 'voucher-1000' },
      rawAttributes: {
        rawChallenge: originalBytes,
      },
    };

    // Sérialisation
    const serialized = serializeRouterOSSentence(inputDto);
    expect(serialized.replyType).toBe('!re');
    expect(serialized.attributes.name).toBe('voucher-1000');
    expect(serialized.rawAttributesBase64).toBeDefined();
    expect(serialized.rawAttributesBase64!.rawChallenge).toBe(originalBytes.toString('base64'));

    // Désérialisation
    const deserialized = deserializeRouterOSSentence(serialized);
    expect(deserialized.replyType).toBe('!re');
    expect(deserialized.rawAttributes).toBeDefined();
    expect(Buffer.isBuffer(deserialized.rawAttributes!.rawChallenge)).toBe(true);
    expect(deserialized.rawAttributes!.rawChallenge.equals(originalBytes)).toBe(true);
  });
});
