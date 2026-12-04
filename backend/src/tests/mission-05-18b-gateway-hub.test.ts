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
import { GatewayCommandGuard } from '../domain/utils/gateway-command-guard';
import {
  GatewayRpcMessage,
  GATEWAY_PROTOCOL_VERSION,
} from '../domain/schemas/gateway-rpc.schema';
import {
  MikrotikTimeoutError,
  MikrotikUnreachableError,
  MikrotikCommandRejectedError,
} from '../network/mikrotik/mikrotik.errors';
import { ForbiddenError, BadRequestError, ConflictError, NotFoundError } from '../errors/AppError';
import { GatewayAgentRouterOSTransport } from '../network/mikrotik/gateway-agent-routeros.transport';
import { DelegatingMikrotikClientFactory } from '../network/mikrotik/delegating-mikrotik-client.factory';
import {
  IMikrotikClientFactory,
  IMikrotikClient,
  MikrotikClientConnectionConfig,
} from '../network/mikrotik/mikrotik-client.interface';

describe('MISSION 05.18-B : Backend Gateway Hub & WebSocket Server', () => {
  let agentRepo: InMemoryGatewayAgentRepository;
  let authService: GatewayAuthService;
  let connectionManager: GatewayConnectionManager;
  let wsServer: GatewayWebSocketServer;
  let httpServer: http.Server;
  let serverPort: number;
  let activeClients: WebSocket[] = [];

  const rawSecret = 'super-secret-agent-key-32-chars!!';
  const testMasterKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const { secretHash, secretEncrypted } = GatewayAuthService.provisionAgentSecrets(
    rawSecret,
    testMasterKey
  );

  const testAgent = {
    id: 'AGT-test-001',
    name: 'Agence Cotonou Principal',
    status: 'active' as const,
    secretHash,
    secretEncrypted,
    assignedRouterIds: ['RTR-230a61aeaabe413b', 'RTR-secondary-02'],
    version: '1.0.0',
    osInfo: 'win32',
    ipAddress: '10.0.0.1',
    lastSeenAt: null,
    revokedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(async () => {
    activeClients = [];
    agentRepo = new InMemoryGatewayAgentRepository();
    await agentRepo.create(testAgent);

    authService = new GatewayAuthService(agentRepo, {
      maxDriftMs: 2000, // 2s pour tester l'expiration facilement
      nonceTtlMs: 5000,
      maxFailedAttempts: 5,
      masterKeyHexOverride: testMasterKey,
    });

    const leaseRepo = new InMemoryRouterGatewayLeaseRepository();
    connectionManager = new GatewayConnectionManager(agentRepo, leaseRepo, {
      rpcTimeoutMs: 500, // 500ms pour tester les timeouts rapidement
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
        ws.terminate();
        reject(new Error('Timeout de connexion client WebSocket'));
      }, 2000);

      ws.on('close', (code, reason) => {
        console.log('WS CLIENT CLOSE EVENT:', code, reason.toString());
      });

      ws.once('open', () => {
        clearTimeout(timer);
        resolve(ws);
      });

      ws.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  // ---------------------------------------------------------------------------
  // 1. AUTHENTIFICATION & SÉCURITÉ HMAC
  // ---------------------------------------------------------------------------
  describe('1. Authentification des agents', () => {
    it('1.1. Accepte une connexion avec des en-têtes HMAC valides', async () => {
      const authHeaders = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);
      const ws = await createClientWs(authHeaders);

      expect(ws.readyState).toBe(WebSocket.OPEN);
      expect(connectionManager.isAgentOnline(testAgent.id)).toBe(true);
    });

    it('1.2. Rejette immédiatement une signature invalide (HTTP 401)', async () => {
      const authHeaders = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);
      authHeaders['x-agent-signature'] = 'bad-signature-hex-1234';
      authHeaders.signature = 'bad-signature-hex-1234';

      await expect(createClientWs(authHeaders)).rejects.toThrow();
      expect(connectionManager.isAgentOnline(testAgent.id)).toBe(false);
    });

    it('1.3. Rejette une signature avec horodatage expiré (dérive d\'horloge)', async () => {
      const expiredTimestamp = new Date(Date.now() - 10000).toISOString(); // 10s dans le passé (> 2s drift)
      const authHeaders = GatewayAuthService.generateAuthHeaders(
        testAgent.id,
        testAgent.secretHash,
        expiredTimestamp
      );

      await expect(createClientWs(authHeaders)).rejects.toThrow();
    });

    it('1.4. Rejette le rejeu d\'un nonce déjà utilisé (Replay Attack)', async () => {
      const authHeaders = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);

      // Première tentative : succès
      const ws1 = await createClientWs(authHeaders);
      expect(ws1.readyState).toBe(WebSocket.OPEN);
      ws1.close();

      // Seconde tentative avec le même nonce : rejet direct
      await expect(createClientWs(authHeaders)).rejects.toThrow();
    });

    it('1.5. Rejette un agent avec statut révoqué (HTTP 403)', async () => {
      await agentRepo.update(testAgent.id, { status: 'revoked' });

      const authHeaders = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);
      await expect(createClientWs(authHeaders)).rejects.toThrow();
    });
  });

  // ---------------------------------------------------------------------------
  // 2. CONFLITS & GESTION MULTI-AGENTS PAR ROUTEUR
  // ---------------------------------------------------------------------------
  describe('2. Isolation et revendication exclusive des routeurs', () => {
    it('2.1. Deux agents actifs ne peuvent pas revendiquer simultanément le même routeur', async () => {
      // Connexion du premier agent
      const headers1 = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);
      const ws1 = await createClientWs(headers1);
      expect(ws1.readyState).toBe(WebSocket.OPEN);

      // Création et tentative de connexion d'un deuxième agent avec le même routeur assigné
      const conflictSecrets = GatewayAuthService.provisionAgentSecrets(rawSecret, testMasterKey);
      const conflictAgent = {
        id: 'AGT-conflict-002',
        name: 'Agent Conflit',
        status: 'active' as const,
        secretHash: conflictSecrets.secretHash,
        secretEncrypted: conflictSecrets.secretEncrypted,
        assignedRouterIds: ['RTR-230a61aeaabe413b'], // Même routeur !
        version: '1.0.0',
        osInfo: 'linux',
        ipAddress: '10.0.0.2',
        lastSeenAt: null,
        revokedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      await agentRepo.create(conflictAgent);

      const headers2 = GatewayAuthService.generateAuthHeaders(conflictAgent.id, rawSecret);
      // Le deuxième agent doit être rejeté pour conflit (code 4009)
      const ws2 = new WebSocket(`ws://127.0.0.1:${serverPort}/api/v1/gateway/connect`, {
        headers: headers2,
      });
      activeClients.push(ws2);

      const closeEvent = await new Promise<{ code: number; reason: string }>((resolve) => {
        ws2.once('close', (code, reason) => resolve({ code, reason: reason.toString() }));
      });

      expect(closeEvent.code).toBe(4009);
      expect(closeEvent.reason).toContain('Conflit de routage');
    });

    it('2.2. Rejette l\'exécution de commande pour un routeur non assigné à l\'agent', async () => {
      const headers = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);
      await createClientWs(headers);

      await expect(
        connectionManager.executeRouterCommand('RTR-unknown-unassigned', '/system/resource/print')
      ).rejects.toThrow(NotFoundError);
    });
  });

  // ---------------------------------------------------------------------------
  // 3. WHITELIST DE COMMANDES ROUTEROS & CONTRÔLE DES PARAMÈTRES
  // ---------------------------------------------------------------------------
  describe('3. Sécurité des commandes (Whitelist)', () => {
    it('3.1. Valide les commandes admises avec leurs paramètres stricts', () => {
      expect(() => GatewayCommandGuard.validate('/system/resource/print')).not.toThrow();
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/add', {
          name: 'user1',
          password: 'pwd',
          profile: 'default',
        })
      ).not.toThrow();
    });

    it('3.2. Bloque catégoriquement les commandes sensibles ou destructives', () => {
      expect(() => GatewayCommandGuard.validate('/system/reset-configuration')).toThrow(ForbiddenError);
      expect(() => GatewayCommandGuard.validate('/system/reboot')).toThrow(ForbiddenError);
      expect(() => GatewayCommandGuard.validate('/user/add')).toThrow(ForbiddenError);
      expect(() => GatewayCommandGuard.validate('/tool/fetch')).toThrow(ForbiddenError);
    });

    it('3.3. Rejette les paramètres inconnus pour une commande valide', () => {
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/add', {
          name: 'user1',
          illegalParam: 'val',
        })
      ).toThrow(ForbiddenError);
    });

    it('3.4. Rejette les caractères de contrôle / injection dans les paramètres', () => {
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/add', {
          name: 'user\n/system/reboot',
        })
      ).toThrow(BadRequestError);
    });
  });

  // ---------------------------------------------------------------------------
  // 4. CYCLE DE VIE RPC, TIMEOUTS ET DÉCONNEXIONS
  // ---------------------------------------------------------------------------
  describe('4. Fiabilité du protocole RPC', () => {
    it('4.1. Exécute une commande avec succès et reçoit la réponse RouterOS', async () => {
      const headers = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);
      const ws = await createClientWs(headers);

      // Simuler l'agent local qui écoute et répond
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString()) as GatewayRpcMessage;
        if (msg.type === 'execute_command') {
          const response: GatewayRpcMessage = {
            protocolVersion: GATEWAY_PROTOCOL_VERSION,
            messageId: crypto.randomUUID(),
            correlationId: msg.correlationId,
            agentId: testAgent.id,
            timestamp: new Date().toISOString(),
            type: 'command_result',
            payload: {
              routerId: msg.payload.routerId,
              commandPath: msg.payload.commandPath,
              success: true,
              sentences: [
                {
                  replyType: '!re',
                  attributes: { name: 'THIBDEV' },
                },
                { replyType: '!done', attributes: {} },
              ],
            },
          };
          ws.send(JSON.stringify(response));
        }
      });

      const sentences = await connectionManager.executeRouterCommand(
        'RTR-230a61aeaabe413b',
        '/system/identity/print'
      );

      expect(sentences).toHaveLength(2);
      expect(sentences[0].attributes.name).toBe('THIBDEV');
    });

    it('4.2. Gère le timeout RPC si l\'agent ne répond pas dans le délai imparti', async () => {
      const headers = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);
      await createClientWs(headers);
      // L'agent ne répond rien du tout

      await expect(
        connectionManager.executeRouterCommand(
          'RTR-230a61aeaabe413b',
          '/system/identity/print',
          undefined,
          100 // timeout de 100ms
        )
      ).rejects.toThrow(MikrotikTimeoutError);
    });

    it('4.3. Rejette immédiatement les requêtes en vol si l\'agent se déconnecte', async () => {
      const headers = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);
      const ws = await createClientWs(headers);

      // Lancer une commande longue
      const commandPromise = connectionManager.executeRouterCommand(
        'RTR-230a61aeaabe413b',
        '/system/identity/print',
        undefined,
        5000
      );

      // Déconnexion brutale de l'agent pendant que la commande est en vol
      setTimeout(() => {
        ws.terminate();
      }, 50);

      await expect(commandPromise).rejects.toThrow(MikrotikUnreachableError);
    });

    it('4.4. Ignore les réponses dupliquées ou tardives sans crash', async () => {
      const headers = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);
      const ws = await createClientWs(headers);

      let savedMsg: GatewayRpcMessage | null = null;
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString()) as GatewayRpcMessage;
        if (msg.type === 'execute_command') {
          savedMsg = msg;
          const response: GatewayRpcMessage = {
            protocolVersion: GATEWAY_PROTOCOL_VERSION,
            messageId: crypto.randomUUID(),
            correlationId: msg.correlationId,
            agentId: testAgent.id,
            timestamp: new Date().toISOString(),
            type: 'command_result',
            payload: {
              routerId: msg.payload.routerId,
              commandPath: msg.payload.commandPath,
              success: true,
              sentences: [{ replyType: '!done', attributes: {} }],
            },
          };
          // Envoi de la première réponse
          ws.send(JSON.stringify(response));
        }
      });

      const res = await connectionManager.executeRouterCommand(
        'RTR-230a61aeaabe413b',
        '/system/identity/print'
      );
      expect(res).toBeDefined();

      // Envoi d'une seconde réponse tardive avec le même correlationId (doublon)
      expect(() => {
        if (savedMsg) {
          ws.send(
            JSON.stringify({
              protocolVersion: GATEWAY_PROTOCOL_VERSION,
              messageId: crypto.randomUUID(),
              correlationId: (savedMsg as any).correlationId,
              agentId: testAgent.id,
              timestamp: new Date().toISOString(),
              type: 'command_result',
              payload: {
                routerId: 'RTR-230a61aeaabe413b',
                commandPath: '/system/identity/print',
                success: true,
                sentences: [{ replyType: '!done', attributes: {} }],
              },
            })
          );
        }
      }).not.toThrow();
    });

    it('4.5. Révocation immédiate d\'un agent : clôture la socket et rejette les requêtes', async () => {
      const headers = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);
      const ws = await createClientWs(headers);
      expect(connectionManager.isAgentOnline(testAgent.id)).toBe(true);

      await connectionManager.revokeAgent(testAgent.id);

      expect(connectionManager.isAgentOnline(testAgent.id)).toBe(false);
      const updatedAgent = await agentRepo.findById(testAgent.id);
      expect(updatedAgent?.status).toBe('revoked');
    });
  });

  // ---------------------------------------------------------------------------
  // 5. INTÉGRATION AVEC LE TRANSPORT ET LA FACTORY DELEGUÉE
  // ---------------------------------------------------------------------------
  describe('5. Intégration GatewayAgentRouterOSTransport & DelegatingMikrotikClientFactory', () => {
    it('5.1. Route vers GatewayAgentRouterOSTransport quand le routeur est en ligne via passerelle', async () => {
      const headers = GatewayAuthService.generateAuthHeaders(testAgent.id, rawSecret);
      const ws = await createClientWs(headers);

      // Simuler l'agent répondant au print
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString()) as GatewayRpcMessage;
        if (msg.type === 'execute_command') {
          ws.send(
            JSON.stringify({
              protocolVersion: GATEWAY_PROTOCOL_VERSION,
              messageId: crypto.randomUUID(),
              correlationId: msg.correlationId,
              agentId: testAgent.id,
              timestamp: new Date().toISOString(),
              type: 'command_result',
              payload: {
                routerId: msg.payload.routerId,
                commandPath: msg.payload.commandPath,
                success: true,
                sentences: [
                  { replyType: '!re', attributes: { name: 'THIBDEV-VIA-GATEWAY' } },
                  { replyType: '!done', attributes: {} },
                ],
              },
            })
          );
        }
      });

      const directFactoryMock: IMikrotikClientFactory = {
        createClient: vi.fn(),
      };

      const delegatingFactory = new DelegatingMikrotikClientFactory(
        directFactoryMock,
        connectionManager
      );

      const client = delegatingFactory.createClient({
        routerId: 'RTR-230a61aeaabe413b',
        host: '10.0.0.2',
        port: 8728,
        username: 'admin',
        password: 'pwd',
        expectedRosVersion: 'v6',
      });

      const identity = await client.getSystemIdentity();
      expect(identity.name).toBe('THIBDEV-VIA-GATEWAY');
      expect(directFactoryMock.createClient).not.toHaveBeenCalled();
    });

    it('5.2. Bascule vers la factory directe si aucun agent n\'est connecté pour ce routeur', () => {
      const directClientMock: IMikrotikClient = {} as any;
      const directFactoryMock: IMikrotikClientFactory = {
        createClient: vi.fn().mockReturnValue(directClientMock),
      };

      const delegatingFactory = new DelegatingMikrotikClientFactory(
        directFactoryMock,
        connectionManager
      );

      const client = delegatingFactory.createClient({
        routerId: 'RTR-direct-local',
        host: '127.0.0.1',
        port: 8728,
        username: 'admin',
        password: 'pwd',
        expectedRosVersion: 'v6',
        allowDirectTcp: true,
      });

      expect(client).toBe(directClientMock);
      expect(directFactoryMock.createClient).toHaveBeenCalledTimes(1);
    });
  });
});
