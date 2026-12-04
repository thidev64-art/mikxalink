import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import crypto from 'node:crypto';
import { AgentRuntime } from '../src/core/agent-runtime';
import { AgentConfig, LocalRouterConfig } from '../src/types/agent.types';
import { MockGatewayWebSocketServer } from './mocks/mock-ws-server';
import { MockRouterOSTransport } from './mocks/mock-router-transport';
import { MemoryCredentialStore } from '../src/auth/memory-credential.store';
import { AgentReconnectManager } from '../src/core/agent-reconnect';
import { logger } from '../src/core/agent-logger';
import {
  GatewayRpcMessage,
  GATEWAY_PROTOCOL_VERSION,
} from '../../backend/src/domain/schemas/gateway-rpc.schema';
import { MikrotikTimeoutError } from '../../backend/src/network/mikrotik/mikrotik.errors';

describe('MISSION 05.19-A : TikWiFi Local Gateway Agent (Windows)', () => {
  let mockServer: MockGatewayWebSocketServer;
  let serverPort: number;
  let activeRuntimes: AgentRuntime[] = [];
  let mockTransports: Map<string, MockRouterOSTransport>;

  const testAgentId = 'AGT-WIN-TEST-01';
  const testSecretKey = 'test-secret-key-for-gateway-agent-32!';

  const router1Config: LocalRouterConfig = {
    routerId: 'RTR-BEN-01',
    name: 'MikroTik Agence Cotonou',
    host: '10.0.0.2',
    port: 8728,
    user: 'admin',
    credentialRef: 'router:RTR-BEN-01:password',
    timeoutMs: 1000,
  };

  const router2Config: LocalRouterConfig = {
    routerId: 'RTR-BEN-02',
    name: 'MikroTik Agence Porto-Novo',
    host: '10.0.0.3',
    port: 8728,
    user: 'admin',
    credentialRef: 'router:RTR-BEN-02:password',
    timeoutMs: 1000,
  };

  function createTestConfig(port: number, overrides?: Partial<AgentConfig>): AgentConfig {
    return {
      agentId: testAgentId,
      agentName: 'Test Windows Agent',
      version: '1.0.0',
      hubUrl: `ws://127.0.0.1:${port}/api/v1/gateway/connect`,
      secretKey: testSecretKey,
      credentialStoreType: 'memory',
      heartbeatIntervalMs: 50, // Rapide pour les tests
      tlsRejectUnauthorized: false,
      routers: [router1Config, router2Config],
      reconnect: {
        initialDelayMs: 50,
        maxDelayMs: 200,
        backoffFactor: 2,
        jitterMs: 10,
      },
      ...overrides,
    };
  }

  beforeEach(async () => {
    logger.clearLogs();
    activeRuntimes = [];
    mockTransports = new Map();

    mockTransports.set('RTR-BEN-01', new MockRouterOSTransport('RTR-BEN-01'));
    mockTransports.set('RTR-BEN-02', new MockRouterOSTransport('RTR-BEN-02'));

    mockServer = new MockGatewayWebSocketServer({
      expectedAgentId: testAgentId,
      expectedSecret: testSecretKey,
    });
    serverPort = await mockServer.start();
  });

  afterEach(async () => {
    for (const runtime of activeRuntimes) {
      try {
        await runtime.stop();
      } catch {}
    }
    activeRuntimes = [];
    await mockServer.stop();
  });

  function transportFactory(config: LocalRouterConfig): MockRouterOSTransport {
    let transport = mockTransports.get(config.routerId);
    if (!transport) {
      transport = new MockRouterOSTransport(config.routerId);
      mockTransports.set(config.routerId, transport);
    }
    return transport;
  }

  // ===========================================================================
  // TEST 1 : Démarrage de l'agent
  // ===========================================================================
  it('1. Démarrage de l\'agent : initialise les sous-systèmes et se connecte au Hub', async () => {
    const config = createTestConfig(serverPort);
    const runtime = new AgentRuntime(config, {
      transportFactory,
    });
    activeRuntimes.push(runtime);

    await runtime.start();

    expect(runtime.wsClient.isConnected()).toBe(true);
    expect(mockServer.connectedSockets.length).toBe(1);
  });

  // ===========================================================================
  // TEST 2 : Authentification WSS valide
  // ===========================================================================
  it('2. Authentification WSS valide : transmet les 4 en-têtes HMAC corrects', async () => {
    const config = createTestConfig(serverPort);
    const runtime = new AgentRuntime(config, { transportFactory });
    activeRuntimes.push(runtime);

    await runtime.start();

    expect(mockServer.capturedHeaders.length).toBeGreaterThan(0);
    const headers = mockServer.capturedHeaders[0];

    expect(headers['x-agent-id']).toBe(testAgentId);
    expect(headers['x-agent-timestamp']).toBeDefined();
    expect(headers['x-agent-nonce']).toBeDefined();
    expect(headers['x-agent-signature']).toBeDefined();
    expect(headers['x-agent-signature']).toHaveLength(64); // SHA-256 hex
  });

  // ===========================================================================
  // TEST 3 : Rejet d'une authentification invalide
  // ===========================================================================
  it('3. Rejet d\'une authentification invalide : le serveur renvoie HTTP 401 si le secret est incorrect', async () => {
    // Configurer l'agent avec une mauvaise clé secrète
    const wrongConfig = createTestConfig(serverPort, {
      secretKey: 'wrong-secret-key-which-should-be-rejected!',
    });
    const runtime = new AgentRuntime(wrongConfig, { transportFactory });
    activeRuntimes.push(runtime);

    // La tentative de connexion doit lever une erreur HTTP 401
    await expect(runtime.start()).rejects.toThrow();
    expect(runtime.wsClient.isConnected()).toBe(false);
  });

  // ===========================================================================
  // TEST 4 : Envoi de agent_hello
  // ===========================================================================
  it('4. Envoi de agent_hello : message transmis immédiatement après connexion', async () => {
    const config = createTestConfig(serverPort);
    const runtime = new AgentRuntime(config, { transportFactory });
    activeRuntimes.push(runtime);

    await runtime.start();

    // Attendre la réception du message agent_hello
    await new Promise((r) => setTimeout(r, 60));

    const helloMsg = mockServer.receivedMessages.find((m) => m.type === 'agent_hello');
    expect(helloMsg).toBeDefined();
    expect(helloMsg!.agentId).toBe(testAgentId);
    expect(helloMsg!.protocolVersion).toBe(GATEWAY_PROTOCOL_VERSION);

    const payload = (helloMsg as any).payload;
    expect(payload.version).toBe('1.0.0');
    expect(payload.claimedRouterIds).toEqual(['RTR-BEN-01', 'RTR-BEN-02']);
    expect(payload.os).toBe(process.platform);
  });

  // ===========================================================================
  // TEST 5 : Heartbeat
  // ===========================================================================
  it('5. Heartbeat : envoi régulier des métriques et statuts routeurs au Hub', async () => {
    const config = createTestConfig(serverPort, { heartbeatIntervalMs: 30 });
    const runtime = new AgentRuntime(config, { transportFactory });
    activeRuntimes.push(runtime);

    await runtime.start();

    // Attendre au moins 2 cycles de heartbeat
    await new Promise((r) => setTimeout(r, 90));

    const heartbeats = mockServer.receivedMessages.filter((m) => m.type === 'agent_heartbeat');
    expect(heartbeats.length).toBeGreaterThanOrEqual(1);

    const firstHb = heartbeats[0] as any;
    expect(firstHb.payload.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(firstHb.payload.memoryUsageMb).toBeGreaterThan(0);
    expect(firstHb.payload.routersStatus).toBeDefined();
  });

  // ===========================================================================
  // TEST 6 : Reconnexion après déconnexion
  // ===========================================================================
  it('6. Reconnexion après déconnexion : rétablit automatiquement la liaison WebSocket', async () => {
    const config = createTestConfig(serverPort);
    const runtime = new AgentRuntime(config, { transportFactory });
    activeRuntimes.push(runtime);

    await runtime.start();
    expect(mockServer.connectionCount).toBe(1);

    // Déconnexion brutale provoquée par le serveur
    mockServer.dropAllConnections();
    await new Promise((r) => setTimeout(r, 20));
    expect(runtime.wsClient.isConnected()).toBe(false);

    // Attendre que l'AgentReconnectManager déclenche la reconnexion
    await new Promise((r) => setTimeout(r, 150));

    // Doit s'être reconnecté avec succès
    expect(runtime.wsClient.isConnected()).toBe(true);
    expect(mockServer.connectionCount).toBe(2);
  });

  // ===========================================================================
  // TEST 7 : Reconnexion avec backoff
  // ===========================================================================
  it('7. Reconnexion avec backoff exponentiel et jitter : calcul précis des délais', () => {
    const reconnect = new AgentReconnectManager({
      initialDelayMs: 1000,
      maxDelayMs: 8000,
      backoffFactor: 2,
      jitterMs: 100,
    });

    expect(reconnect.getAttempt()).toBe(0);
    // Tentative 0 : 1000 * 2^0 = 1000 (+ jitter 0-100)
    const delay0 = reconnect.getNextDelayMs();
    expect(delay0).toBeGreaterThanOrEqual(1000);
    expect(delay0).toBeLessThanOrEqual(1100);

    reconnect.recordFailure();
    expect(reconnect.getAttempt()).toBe(1);
    // Tentative 1 : 1000 * 2^1 = 2000 (+ jitter 0-100)
    const delay1 = reconnect.getNextDelayMs();
    expect(delay1).toBeGreaterThanOrEqual(2000);
    expect(delay1).toBeLessThanOrEqual(2100);

    reconnect.recordFailure();
    // Tentative 2 : 1000 * 2^2 = 4000
    const delay2 = reconnect.getNextDelayMs();
    expect(delay2).toBeGreaterThanOrEqual(4000);
    expect(delay2).toBeLessThanOrEqual(4100);

    reconnect.recordFailure();
    // Tentative 3 : 1000 * 2^3 = 8000 (clamped à maxDelay)
    const delay3 = reconnect.getNextDelayMs();
    expect(delay3).toBeGreaterThanOrEqual(8000);
    expect(delay3).toBeLessThanOrEqual(8100);

    // Réinitialisation après succès
    reconnect.recordSuccess();
    expect(reconnect.getAttempt()).toBe(0);
  });

  // ===========================================================================
  // TEST 8 : Exécution RPC simulée
  // ===========================================================================
  it('8. Exécution RPC simulée : exécute la commande sur le routeur et renvoie command_result', async () => {
    const config = createTestConfig(serverPort);
    const runtime = new AgentRuntime(config, { transportFactory });
    activeRuntimes.push(runtime);

    await runtime.start();

    const correlationId = crypto.randomUUID();
    const rpcRequest: GatewayRpcMessage = {
      protocolVersion: GATEWAY_PROTOCOL_VERSION,
      messageId: crypto.randomUUID(),
      correlationId,
      agentId: testAgentId,
      timestamp: new Date().toISOString(),
      type: 'execute_command',
      payload: {
        routerId: 'RTR-BEN-01',
        commandPath: '/system/resource/print',
      },
    };

    await mockServer.sendToClient(rpcRequest);

    // Attendre le retour
    await new Promise((r) => setTimeout(r, 60));

    const resultMsg = mockServer.receivedMessages.find(
      (m) => m.type === 'command_result' && m.correlationId === correlationId
    ) as any;

    expect(resultMsg).toBeDefined();
    expect(resultMsg.payload.success).toBe(true);
    expect(resultMsg.payload.routerId).toBe('RTR-BEN-01');
    expect(resultMsg.payload.commandPath).toBe('/system/resource/print');
    expect(resultMsg.payload.sentences.length).toBeGreaterThan(0);
    expect(resultMsg.payload.sentences[0].replyType).toBe('!re');
  });

  // ===========================================================================
  // TEST 9 : Rejet d'un routerId non autorisé
  // ===========================================================================
  it('9. Rejet d\'un routerId non autorisé : renvoie ROUTER_NOT_AUTHORIZED', async () => {
    const config = createTestConfig(serverPort);
    const runtime = new AgentRuntime(config, { transportFactory });
    activeRuntimes.push(runtime);

    await runtime.start();

    const correlationId = crypto.randomUUID();
    const rpcRequest: GatewayRpcMessage = {
      protocolVersion: GATEWAY_PROTOCOL_VERSION,
      messageId: crypto.randomUUID(),
      correlationId,
      agentId: testAgentId,
      timestamp: new Date().toISOString(),
      type: 'execute_command',
      payload: {
        routerId: 'RTR-UNAUTHORIZED-PIRATE',
        commandPath: '/system/resource/print',
      },
    };

    await mockServer.sendToClient(rpcRequest);
    await new Promise((r) => setTimeout(r, 60));

    const resultMsg = mockServer.receivedMessages.find(
      (m) => m.type === 'command_result' && m.correlationId === correlationId
    ) as any;

    expect(resultMsg).toBeDefined();
    expect(resultMsg.payload.success).toBe(false);
    expect(resultMsg.payload.errorCode).toBe('ROUTER_NOT_AUTHORIZED');
    expect(resultMsg.payload.errorMessage).toContain('non autorisé');
  });

  // ===========================================================================
  // TEST 10 : Rejet d'une commande interdite
  // ===========================================================================
  it('10. Rejet d\'une commande interdite : whitelist stricte bloque toute commande dangereuse', async () => {
    const config = createTestConfig(serverPort);
    const runtime = new AgentRuntime(config, { transportFactory });
    activeRuntimes.push(runtime);

    await runtime.start();

    const correlationId = crypto.randomUUID();
    const dangerousRpc: GatewayRpcMessage = {
      protocolVersion: GATEWAY_PROTOCOL_VERSION,
      messageId: crypto.randomUUID(),
      correlationId,
      agentId: testAgentId,
      timestamp: new Date().toISOString(),
      type: 'execute_command',
      payload: {
        routerId: 'RTR-BEN-01',
        commandPath: '/system/reset-configuration',
      },
    };

    await mockServer.sendToClient(dangerousRpc);
    await new Promise((r) => setTimeout(r, 60));

    const resultMsg = mockServer.receivedMessages.find(
      (m) => m.type === 'command_result' && m.correlationId === correlationId
    ) as any;

    expect(resultMsg).toBeDefined();
    expect(resultMsg.payload.success).toBe(false);
    expect(resultMsg.payload.errorCode).toBe('COMMAND_REJECTED');
  });

  // ===========================================================================
  // TEST 11 : Préservation des données binaires RouterOS
  // ===========================================================================
  it('11. Préservation des données binaires RouterOS : convertit rawAttributes en Base64 sans perte', async () => {
    const config = createTestConfig(serverPort);
    const runtime = new AgentRuntime(config, { transportFactory });
    activeRuntimes.push(runtime);

    await runtime.start();

    const transport = mockTransports.get('RTR-BEN-01')!;
    const binaryBytes = Buffer.from([0x00, 0x11, 0x22, 0xfe, 0xff, 0xca, 0xfe]);
    transport.setResponse('/ip/hotspot/user/print', [
      {
        replyType: '!re',
        attributes: { name: 'ticket-01' },
        rawAttributes: { rawPacket: binaryBytes },
      },
      { replyType: '!done', attributes: {} },
    ]);

    const correlationId = crypto.randomUUID();
    const rpcRequest: GatewayRpcMessage = {
      protocolVersion: GATEWAY_PROTOCOL_VERSION,
      messageId: crypto.randomUUID(),
      correlationId,
      agentId: testAgentId,
      timestamp: new Date().toISOString(),
      type: 'execute_command',
      payload: {
        routerId: 'RTR-BEN-01',
        commandPath: '/ip/hotspot/user/print',
      },
    };

    await mockServer.sendToClient(rpcRequest);
    await new Promise((r) => setTimeout(r, 60));

    const resultMsg = mockServer.receivedMessages.find(
      (m) => m.type === 'command_result' && m.correlationId === correlationId
    ) as any;

    expect(resultMsg).toBeDefined();
    expect(resultMsg.payload.success).toBe(true);
    expect(resultMsg.payload.sentences[0].rawAttributesBase64).toBeDefined();
    expect(resultMsg.payload.sentences[0].rawAttributesBase64.rawPacket).toBe(
      binaryBytes.toString('base64')
    );
  });

  // ===========================================================================
  // TEST 12 : Isolation des files FIFO entre deux routeurs
  // ===========================================================================
  it('12. Isolation des files FIFO entre deux routeurs : Router 2 n\'attend pas Router 1', async () => {
    const config = createTestConfig(serverPort);
    const runtime = new AgentRuntime(config, { transportFactory });
    activeRuntimes.push(runtime);

    await runtime.start();

    // Récupération des transports
    await runtime.routerManager.getTransport('RTR-BEN-01');
    await runtime.routerManager.getTransport('RTR-BEN-02');

    const transport1 = mockTransports.get('RTR-BEN-01')!;
    const transport2 = mockTransports.get('RTR-BEN-02')!;

    // Router 1 est très lent (délai de 120ms)
    transport1.simulatedDelayMs = 120;
    // Router 2 est instantané (délai de 0ms)
    transport2.simulatedDelayMs = 0;

    const corrId1 = crypto.randomUUID();
    const corrId2 = crypto.randomUUID();

    const req1: GatewayRpcMessage = {
      protocolVersion: GATEWAY_PROTOCOL_VERSION,
      messageId: crypto.randomUUID(),
      correlationId: corrId1,
      agentId: testAgentId,
      timestamp: new Date().toISOString(),
      type: 'execute_command',
      payload: { routerId: 'RTR-BEN-01', commandPath: '/system/resource/print' },
    };

    const req2: GatewayRpcMessage = {
      protocolVersion: GATEWAY_PROTOCOL_VERSION,
      messageId: crypto.randomUUID(),
      correlationId: corrId2,
      agentId: testAgentId,
      timestamp: new Date().toISOString(),
      type: 'execute_command',
      payload: { routerId: 'RTR-BEN-02', commandPath: '/system/resource/print' },
    };

    // Envoyer d'abord la commande lente sur Router 1, puis immédiatement la commande rapide sur Router 2
    await mockServer.sendToClient(req1);
    await mockServer.sendToClient(req2);

    // Attendre 50ms : Router 2 doit avoir terminé, alors que Router 1 est encore en cours
    await new Promise((r) => setTimeout(r, 60));

    const result2 = mockServer.receivedMessages.find(
      (m) => m.type === 'command_result' && m.correlationId === corrId2
    );
    const result1At50ms = mockServer.receivedMessages.find(
      (m) => m.type === 'command_result' && m.correlationId === corrId1
    );

    expect(result2).toBeDefined(); // Router 2 a fini sans attendre Router 1 !
    expect(result1At50ms).toBeUndefined(); // Router 1 est toujours en cours d'exécution

    // Attendre la fin de Router 1
    await new Promise((r) => setTimeout(r, 100));
    const result1Final = mockServer.receivedMessages.find(
      (m) => m.type === 'command_result' && m.correlationId === corrId1
    );
    expect(result1Final).toBeDefined();
  });

  // ===========================================================================
  // TEST 13 : Gestion d'un timeout
  // ===========================================================================
  it('13. Gestion d\'un timeout : retourne ROUTER_TIMEOUT sans bloquer les commandes suivantes', async () => {
    const config = createTestConfig(serverPort);
    const runtime = new AgentRuntime(config, { transportFactory });
    activeRuntimes.push(runtime);

    await runtime.start();

    const transport = mockTransports.get('RTR-BEN-01')!;
    // Simuler un timeout sur la première commande
    transport.setResponse(
      '/ip/hotspot/user/print',
      new MikrotikTimeoutError('Délai d\'attente dépassé (1000ms)')
    );

    const corrIdTimeout = crypto.randomUUID();
    await mockServer.sendToClient({
      protocolVersion: GATEWAY_PROTOCOL_VERSION,
      messageId: crypto.randomUUID(),
      correlationId: corrIdTimeout,
      agentId: testAgentId,
      timestamp: new Date().toISOString(),
      type: 'execute_command',
      payload: { routerId: 'RTR-BEN-01', commandPath: '/ip/hotspot/user/print' },
    });

    await new Promise((r) => setTimeout(r, 60));

    const resultTimeout = mockServer.receivedMessages.find(
      (m) => m.type === 'command_result' && m.correlationId === corrIdTimeout
    ) as any;

    expect(resultTimeout).toBeDefined();
    expect(resultTimeout.payload.success).toBe(false);
    expect(resultTimeout.payload.errorCode).toBe('ROUTER_TIMEOUT');

    // Vérifier que la file d'attente du routeur N'EST PAS bloquée pour la commande suivante
    const corrIdSuccess = crypto.randomUUID();
    await mockServer.sendToClient({
      protocolVersion: GATEWAY_PROTOCOL_VERSION,
      messageId: crypto.randomUUID(),
      correlationId: corrIdSuccess,
      agentId: testAgentId,
      timestamp: new Date().toISOString(),
      type: 'execute_command',
      payload: { routerId: 'RTR-BEN-01', commandPath: '/system/resource/print' },
    });

    await new Promise((r) => setTimeout(r, 60));

    const resultSuccess = mockServer.receivedMessages.find(
      (m) => m.type === 'command_result' && m.correlationId === corrIdSuccess
    ) as any;

    expect(resultSuccess).toBeDefined();
    expect(resultSuccess.payload.success).toBe(true);
  });

  // ===========================================================================
  // TEST 14 : Arrêt propre de l'agent
  // ===========================================================================
  it('14. Arrêt propre de l\'agent : libère les sockets, annule les timers et ferme les transports', async () => {
    const config = createTestConfig(serverPort);
    const runtime = new AgentRuntime(config, { transportFactory });
    activeRuntimes.push(runtime);

    await runtime.start();
    expect(runtime.wsClient.isConnected()).toBe(true);

    // Initialiser une connexion RouterOS
    await runtime.routerManager.getTransport('RTR-BEN-01');
    const transport = mockTransports.get('RTR-BEN-01')!;
    expect(transport.isConnected).toBe(true);

    // Arrêt propre
    await runtime.stop();

    expect(runtime.wsClient.isConnected()).toBe(false);
    expect(transport.isConnected).toBe(false);
  });

  // ===========================================================================
  // TEST 15 : Absence de secrets dans les logs
  // ===========================================================================
  it('15. Absence de secrets dans les logs : aucun mot de passe, clé secrète ou HMAC en clair', async () => {
    const sensitivePassword = 'SuperSecretMikrotikPassword2026!';
    const sensitiveKey = testSecretKey;

    const config = createTestConfig(serverPort, {
      secretKey: sensitiveKey,
    });
    // Injecter un mot de passe de routeur dans la configuration
    (config.routers[0] as any).password = sensitivePassword;

    const runtime = new AgentRuntime(config, { transportFactory });
    activeRuntimes.push(runtime);

    await runtime.start();

    // Tester des logs avec données sensibles
    logger.info('Connexion avec password=' + sensitivePassword);
    logger.debug('Tentative auth avec signature: ' + '9f83c12c4e9b');

    // Vérifier que ni le mot de passe ni la clé secrète n'apparaissent en clair dans les logs
    expect(logger.hasPatternInLogs(sensitivePassword)).toBe(false);
    expect(logger.hasPatternInLogs(sensitiveKey)).toBe(false);
  });
});
