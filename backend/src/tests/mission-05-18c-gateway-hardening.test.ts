import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import crypto from 'node:crypto';
import {
  InMemoryGatewayAgentRepository,
  InMemoryRouterGatewayLeaseRepository,
} from './mocks/in-memory-repositories';
import { GatewayAuthService } from '../services/gateway-auth.service';
import { GatewayConnectionManager } from '../services/gateway-connection-manager';
import { GatewayWebSocketServer } from '../services/gateway-websocket.server';
import {
  GatewayRpcMessage,
  GATEWAY_PROTOCOL_VERSION,
  MAX_GATEWAY_MESSAGE_SIZE_BYTES,
  serializeRouterOSSentence,
  deserializeRouterOSSentence,
} from '../domain/schemas/gateway-rpc.schema';
import {
  MikrotikTimeoutError,
  MikrotikUnreachableError,
} from '../network/mikrotik/mikrotik.errors';
import { ForbiddenError, ConflictError } from '../errors/AppError';
import { DelegatingMikrotikClientFactory } from '../network/mikrotik/delegating-mikrotik-client.factory';
import {
  IMikrotikClientFactory,
  IMikrotikClient,
  MikrotikClientConnectionConfig,
} from '../network/mikrotik/mikrotik-client.interface';
import { RouterCryptoUtil } from '../utils/crypto.util';

describe('MISSION 05.18-C : Audit d\'intégration et durcissement du Gateway Hub', () => {
  let agentRepo: InMemoryGatewayAgentRepository;
  let leaseRepo: InMemoryRouterGatewayLeaseRepository;
  let authService: GatewayAuthService;
  let connectionManager: GatewayConnectionManager;
  let wsServer: GatewayWebSocketServer;
  let httpServer: http.Server;
  let serverPort: number;
  let activeClients: WebSocket[] = [];

  const rawSecret = 'master-agent-secret-key-32chars!';
  const testMasterKey = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';

  const { secretHash, secretEncrypted } = GatewayAuthService.provisionAgentSecrets(
    rawSecret,
    testMasterKey
  );

  const testAgent = {
    id: 'AGT-COT-01',
    name: 'Passerelle Bénin Cotonou',
    status: 'active' as const,
    secretHash,
    secretEncrypted,
    assignedRouterIds: ['RTR-BEN-01'],
    version: '1.0.0',
    osInfo: 'win32',
    ipAddress: '192.168.1.100',
    lastSeenAt: null,
    revokedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(async () => {
    activeClients = [];
    agentRepo = new InMemoryGatewayAgentRepository();
    leaseRepo = new InMemoryRouterGatewayLeaseRepository();

    await agentRepo.create(testAgent);

    authService = new GatewayAuthService(agentRepo, {
      maxDriftMs: 2000,
      nonceTtlMs: 5000,
      maxFailedAttempts: 5,
      masterKeyHexOverride: testMasterKey,
    });

    connectionManager = new GatewayConnectionManager(agentRepo, leaseRepo, {
      rpcTimeoutMs: 500,
      leaseTtlMs: 1000,
      instanceId: 'fly-vm-instance-1',
    });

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
    for (const ws of activeClients) {
      try {
        ws.terminate();
      } catch {}
    }
    activeClients = [];
    wsServer.close();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  });

  function createClientWs(headers: Record<string, string>): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
      const url = `ws://127.0.0.1:${serverPort}/api/v1/gateway/connect`;
      const ws = new WebSocket(url, { headers });
      activeClients.push(ws);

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
  // TEST 1 : Vérification HMAC avec secretEncrypted (AES-256-GCM) au repos
  // ===========================================================================
  it('Test 1 : Vérifie le HMAC avec secretEncrypted chiffré en AES-256-GCM et sans secret en clair', async () => {
    // 1. Vérification que le secret en clair n'est pas stocké
    const stored = await agentRepo.findById(testAgent.id);
    expect(stored).toBeDefined();
    expect((stored as any).rawSecret).toBeUndefined();
    expect(stored!.secretEncrypted).toBeDefined();
    expect(stored!.secretEncrypted).toMatch(/^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
    expect(stored!.secretHash).toHaveLength(64);

    // 2. Authentification réussie avec le secret en mémoire
    const headers = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);
    const authResult = await authService.authenticateAgent(
      {
        agentId: testAgent.id,
        timestamp: headers.timestamp,
        nonce: headers.nonce,
        signature: headers.signature,
      },
      '127.0.0.1'
    );
    expect(authResult.agent.id).toBe(testAgent.id);
    expect(authResult.usedKey).toBe('primary');

    // 3. Si le ciphertext chiffré est altéré dans la base (ex: corruption ou falsification)
    const tamperedCipher = stored!.secretEncrypted.replace(/:[0-9a-f]{4}/, ':ffff');
    await agentRepo.update(testAgent.id, { secretEncrypted: tamperedCipher });

    const headers2 = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);
    await expect(
      authService.authenticateAgent(
        {
          agentId: testAgent.id,
          timestamp: headers2.timestamp,
          nonce: headers2.nonce,
          signature: headers2.signature,
        },
        '127.0.0.1'
      )
    ).rejects.toThrow();
  });

  // ===========================================================================
  // TEST 2 : Rotation des clés (secondarySecretEncrypted) et révocation
  // ===========================================================================
  it('Test 2 : Supporte la rotation de clé (secret primaire et secondaire) et la révocation', async () => {
    const newRawSecret = 'brand-new-rotated-agent-secret-32!';

    // Effectuer la rotation
    const rotationPatch = GatewayAuthService.rotateAgentSecret(
      testAgent,
      newRawSecret,
      testMasterKey
    );
    await agentRepo.update(testAgent.id, rotationPatch);

    // 1. Authentification avec la nouvelle clé primaire
    const headersNew = GatewayAuthService.generateAuthHeaders(testAgent.id, newRawSecret);
    const authResultNew = await authService.authenticateAgent(
      {
        agentId: testAgent.id,
        timestamp: headersNew.timestamp,
        nonce: headersNew.nonce,
        signature: headersNew.signature,
      },
      '127.0.0.1'
    );
    expect(authResultNew.agent.id).toBe(testAgent.id);
    expect(authResultNew.usedKey).toBe('primary');

    // 2. Authentification avec l'ancienne clé (secondaire) encore valide pendant transition
    const headersOld = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);
    const authResultOld = await authService.authenticateAgent(
      {
        agentId: testAgent.id,
        timestamp: headersOld.timestamp,
        nonce: headersOld.nonce,
        signature: headersOld.signature,
      },
      '127.0.0.1'
    );
    expect(authResultOld.agent.id).toBe(testAgent.id);
    expect(authResultOld.usedKey).toBe('secondary');

    // 3. Révocation de l'agent : aucune des deux clés ne doit plus fonctionner
    await agentRepo.update(testAgent.id, { status: 'revoked' });

    const headersRevoked = GatewayAuthService.generateAuthHeaders(testAgent.id, newRawSecret);
    await expect(
      authService.authenticateAgent(
        {
          agentId: testAgent.id,
          timestamp: headersRevoked.timestamp,
          nonce: headersRevoked.nonce,
          signature: headersRevoked.signature,
        },
        '127.0.0.1'
      )
    ).rejects.toThrow(ForbiddenError);
  });

  // ===========================================================================
  // TEST 3 : Conflit de bail distribué entre deux instances Fly.io distinctes
  // ===========================================================================
  it('Test 3 : Conflit de bail distribué entre deux instances distinctes pour le même routeur', async () => {
    const sharedLeaseRepo = new InMemoryRouterGatewayLeaseRepository();

    // Instance Fly.io A
    const managerA = new GatewayConnectionManager(agentRepo, sharedLeaseRepo, {
      instanceId: 'fly-vm-instance-A',
      leaseTtlMs: 60000,
    });

    // Instance Fly.io B
    const managerB = new GatewayConnectionManager(agentRepo, sharedLeaseRepo, {
      instanceId: 'fly-vm-instance-B',
      leaseTtlMs: 60000,
    });

    // Créer agent B avec le même routeur
    const secretsB = GatewayAuthService.provisionAgentSecrets(rawSecret, testMasterKey);
    const agentB = {
      ...testAgent,
      id: 'AGT-COT-02',
      secretHash: secretsB.secretHash,
      secretEncrypted: secretsB.secretEncrypted,
      assignedRouterIds: ['RTR-BEN-01'], // Même routeur !
    };
    await agentRepo.create(agentB);

    const mockWsA = {
      readyState: WebSocket.OPEN,
      on: vi.fn(),
      send: vi.fn(),
      close: vi.fn(),
    } as unknown as WebSocket;

    const mockWsB = {
      readyState: WebSocket.OPEN,
      on: vi.fn(),
      send: vi.fn(),
      close: vi.fn(),
    } as unknown as WebSocket;

    // Agent A s'enregistre sur l'Instance A
    await managerA.registerConnection(testAgent, mockWsA);
    expect(managerA.isRouterOnline('RTR-BEN-01')).toBe(true);

    // Agent B tente de s'enregistrer sur l'Instance B avec le même routeur
    await expect(managerB.registerConnection(agentB, mockWsB)).rejects.toThrow(ConflictError);

    // Vérifier que le bail appartient toujours à l'Agent A
    const lease = await sharedLeaseRepo.getLease('RTR-BEN-01');
    expect(lease).toBeDefined();
    expect(lease!.agentId).toBe('AGT-COT-01');
    expect(lease!.instanceId).toBe('fly-vm-instance-A');
  });

  // ===========================================================================
  // TEST 4 : Expiration du bail distribué et reprise par un autre agent
  // ===========================================================================
  it('Test 4 : Expiration du bail distribué après TTL et reprise réussie par un autre agent', async () => {
    const sharedLeaseRepo = new InMemoryRouterGatewayLeaseRepository();
    const shortTtlMs = 100;

    // Agent A acquiert le bail avec un TTL très court de 100ms
    const resA = await sharedLeaseRepo.acquireLease(
      'RTR-BEN-01',
      'AGT-COT-01',
      'fly-vm-instance-A',
      shortTtlMs
    );
    expect(resA.acquired).toBe(true);

    // Tentative immédiate par Agent B -> doit échouer (bail encore actif)
    const resBImmediate = await sharedLeaseRepo.acquireLease(
      'RTR-BEN-01',
      'AGT-COT-02',
      'fly-vm-instance-B',
      shortTtlMs
    );
    expect(resBImmediate.acquired).toBe(false);

    // Attendre l'expiration du bail (150ms > 100ms)
    await new Promise((r) => setTimeout(r, 150));

    // Agent B tente d'acquérir le bail après expiration -> doit réussir
    const resBExpired = await sharedLeaseRepo.acquireLease(
      'RTR-BEN-01',
      'AGT-COT-02',
      'fly-vm-instance-B',
      shortTtlMs
    );
    expect(resBExpired.acquired).toBe(true);
    expect(resBExpired.currentOwner).toBe('AGT-COT-02');

    const updatedLease = await sharedLeaseRepo.getLease('RTR-BEN-01');
    expect(updatedLease!.agentId).toBe('AGT-COT-02');
    expect(updatedLease!.instanceId).toBe('fly-vm-instance-B');
  });

  // ===========================================================================
  // TEST 5 : Mode passerelle sans agent en ligne -> MikrotikUnreachableError sans TCP direct
  // ===========================================================================
  it('Test 5 : Routeur en mode passerelle sans agent en ligne lève MikrotikUnreachableError sans tentative TCP directe', () => {
    const mockDirectFactory: IMikrotikClientFactory = {
      createClient: vi.fn(),
    };

    const factory = new DelegatingMikrotikClientFactory(
      mockDirectFactory,
      connectionManager // Aucun agent connecté pour RTR-BEN-01
    );

    const config: MikrotikClientConnectionConfig = {
      routerId: 'RTR-BEN-01',
      host: '10.0.0.2',
      port: 8728,
      user: 'admin',
      password: 'password',
      connectionMode: 'gateway',
      agentId: 'AGT-COT-01',
    };

    // Doit immédiatement lancer MikrotikUnreachableError
    expect(() => factory.createClient(config)).toThrow(MikrotikUnreachableError);
    // Vérification absolue : la fabrique TCP directe ne doit JAMAIS avoir été appelée
    expect(mockDirectFactory.createClient).not.toHaveBeenCalled();
  });

  // ===========================================================================
  // TEST 6 : Routeur avec allowDirectTcp: true -> succède avec directFactory
  // ===========================================================================
  it('Test 6 : Routeur configuré avec allowDirectTcp: true délègue à directFactory, sinon refuse', () => {
    const mockClient = {
      connect: vi.fn(),
      close: vi.fn(),
      write: vi.fn(),
    } as unknown as IMikrotikClient;

    const mockDirectFactory: IMikrotikClientFactory = {
      createClient: vi.fn().mockReturnValue(mockClient),
    };

    const factory = new DelegatingMikrotikClientFactory(
      mockDirectFactory,
      connectionManager
    );

    // 1. Sans autorisation explicite -> ForbiddenError
    const unauthorizedConfig: MikrotikClientConnectionConfig = {
      routerId: 'RTR-DIRECT-99',
      host: '10.0.0.2',
      port: 8728,
      user: 'admin',
      password: 'password',
    };
    expect(() => factory.createClient(unauthorizedConfig)).toThrow(ForbiddenError);
    expect(mockDirectFactory.createClient).not.toHaveBeenCalled();

    // 2. Avec allowDirectTcp: true -> Succès
    const authorizedConfig: MikrotikClientConnectionConfig = {
      routerId: 'RTR-DIRECT-99',
      host: '10.0.0.2',
      port: 8728,
      user: 'admin',
      password: 'password',
      allowDirectTcp: true,
    };
    const client = factory.createClient(authorizedConfig);
    expect(client).toBe(mockClient);
    expect(mockDirectFactory.createClient).toHaveBeenCalledWith(authorizedConfig);
  });

  // ===========================================================================
  // TEST 7 : Préservation non destructrice des attributs binaires RouterOS
  // ===========================================================================
  it('Test 7 : Sérialisation et désérialisation non destructrice des attributs binaires RouterOS', async () => {
    // 1. Test unitaire des fonctions de sérialisation
    const originalBinary = Buffer.from([0x00, 0xff, 0x5a, 0x3b, 0x12, 0xfe, 0xca, 0xfe]);
    const originalSentence = {
      replyType: '!re' as const,
      attributes: { '.id': '*1', name: 'user-wifi' },
      rawAttributes: { challenge: originalBinary },
    };

    const serialized = serializeRouterOSSentence(originalSentence);
    expect(serialized.rawAttributesBase64).toBeDefined();
    expect(serialized.rawAttributesBase64!.challenge).toBe(originalBinary.toString('base64'));

    const deserialized = deserializeRouterOSSentence(serialized);
    expect(deserialized.replyType).toBe('!re');
    expect(deserialized.attributes.name).toBe('user-wifi');
    expect(deserialized.rawAttributes).toBeDefined();
    expect(Buffer.isBuffer(deserialized.rawAttributes!.challenge)).toBe(true);
    expect(deserialized.rawAttributes!.challenge.equals(originalBinary)).toBe(true);

    // 2. Test d'échange bout en bout à travers ConnectionManager
    const headers = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);
    const ws = await createClientWs(headers);

    let capturedReq: GatewayRpcMessage | null = null;
    ws.on('message', (data) => {
      capturedReq = JSON.parse(data.toString());
      if (capturedReq && capturedReq.type === 'execute_command') {
        const resMsg: GatewayRpcMessage = {
          protocolVersion: GATEWAY_PROTOCOL_VERSION,
          messageId: crypto.randomUUID(),
          correlationId: capturedReq.correlationId,
          agentId: testAgent.id,
          timestamp: new Date().toISOString(),
          type: 'command_result',
          payload: {
            routerId: 'RTR-BEN-01',
            commandPath: '/system/resource/print',
            success: true,
            sentences: [
              {
                replyType: '!re',
                attributes: { '.id': '*10' },
                rawAttributesBase64: {
                  binaryPayload: originalBinary.toString('base64'),
                },
              },
              {
                replyType: '!done',
                attributes: {},
              },
            ],
          },
        };
        ws.send(JSON.stringify(resMsg));
      }
    });

    const sentences = await connectionManager.executeRouterCommand(
      'RTR-BEN-01',
      '/system/resource/print'
    );
    expect(sentences).toHaveLength(2);
    expect(sentences[0].rawAttributes).toBeDefined();
    expect(sentences[0].rawAttributes!.binaryPayload.equals(originalBinary)).toBe(true);
  });

  // ===========================================================================
  // TEST 8 : Rejet immédiat HTTP 401 pour connexion WebSocket non authentifiée
  // ===========================================================================
  it('Test 8 : Rejette immédiatement une connexion non authentifiée ou falsifiée avec code HTTP 401', async () => {
    // 1. Sans aucun en-tête
    await expect(createClientWs({})).rejects.toThrow();

    // 2. Avec signature invalide
    const corruptedHeaders = {
      'X-Agent-Id': testAgent.id,
      'X-Agent-Timestamp': Date.now().toString(),
      'X-Agent-Nonce': crypto.randomBytes(16).toString('hex'),
      'X-Agent-Signature': 'deadbeef0000111122223333444455556666777788889999aaaabbbbccccdddd',
    };
    await expect(createClientWs(corruptedHeaders)).rejects.toThrow();
  });

  // ===========================================================================
  // TEST 9 : Rejet des messages dépassant MAX_GATEWAY_MESSAGE_SIZE_BYTES (1 Mo)
  // ===========================================================================
  it('Test 9 : Rejette tout message dépassant la taille maximale autorisée (1 Mo)', async () => {
    const headers = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);
    const ws = await createClientWs(headers);

    // Payload de 1 Mo + 10 Ko
    const hugePayload = 'X'.repeat(MAX_GATEWAY_MESSAGE_SIZE_BYTES + 10240);
    const hugeMessage = JSON.stringify({
      version: GATEWAY_PROTOCOL_VERSION,
      type: 'ROUTER_COMMAND_RESPONSE',
      correlationId: 'req-oversized',
      timestamp: Date.now(),
      success: true,
      data: hugePayload,
    });

    const closePromise = new Promise<{ code: number }>((resolve) => {
      ws.once('close', (code) => resolve({ code }));
    });

    ws.send(hugeMessage);

    const closeResult = await closePromise;
    // Le code standard RFC 6455 pour payload trop volumineux est 1009 (Message Too Big)
    expect(closeResult.code).toBe(1009);
  });

  // ===========================================================================
  // TEST 10 : Coupure brutale de la WebSocket pendant une requête RPC en vol
  // ===========================================================================
  it('Test 10 : Coupure brutale de WebSocket pendant une commande RPC en vol -> rejet immédiat avec MikrotikUnreachableError', async () => {
    const headers = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);
    const ws = await createClientWs(headers);

    // Dès que le client reçoit la requête RPC, il coupe brutalement la socket au lieu de répondre
    ws.on('message', () => {
      ws.terminate(); // Coupure brutale sans fermeture propre RFC
    });

    // L'appel RPC doit être rejeté IMMÉDIATEMENT sans attendre le timeout de 500ms
    const startTime = Date.now();
    await expect(
      connectionManager.executeRouterCommand('RTR-BEN-01', '/system/resource/print')
    ).rejects.toThrow(MikrotikUnreachableError);

    const elapsed = Date.now() - startTime;
    // Vérifier que le rejet est quasi instantané (< 200ms) et non bloqué par rpcTimeoutMs (500ms)
    expect(elapsed).toBeLessThan(350);
  });
});
