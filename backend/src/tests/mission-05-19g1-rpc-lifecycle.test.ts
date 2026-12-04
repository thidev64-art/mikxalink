import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import { WebSocket } from 'ws';
import {
  InMemoryGatewayAgentRepository,
  InMemoryRouterGatewayLeaseRepository,
} from './mocks/in-memory-repositories';
import { GatewayConnectionManager } from '../services/gateway-connection-manager';
import {
  GatewayRpcMessage,
  GATEWAY_PROTOCOL_VERSION,
} from '../domain/schemas/gateway-rpc.schema';
import {
  MikrotikTimeoutError,
  MikrotikUnreachableError,
  MikrotikCommandRejectedError,
  GatewayAgentDisconnectedError,
} from '../network/mikrotik/mikrotik.errors';
import { GatewayAgentEntity } from '../domain/types';

// Mock minimal de WebSocket pour tester le GatewayConnectionManager unitairement
class MockWebSocket extends EventEmitter {
  public readyState: number = WebSocket.OPEN;
  public sentMessages: string[] = [];

  send(data: string, cb?: (err?: Error) => void): void {
    this.sentMessages.push(data);
    if (cb) cb();
  }

  close(code = 1000, reason = ''): void {
    this.readyState = WebSocket.CLOSED;
    this.emit('close', code, Buffer.from(reason));
  }
}

describe('MISSION 05.19-G1 : Gestion du Cycle de Vie RPC lors d\'une Déconnexion Agent', () => {
  let agentRepo: InMemoryGatewayAgentRepository;
  let leaseRepo: InMemoryRouterGatewayLeaseRepository;
  let connectionManager: GatewayConnectionManager;

  const testAgent: GatewayAgentEntity = {
    id: 'AGT-test-g1',
    name: 'Agent Test Cycle de Vie RPC',
    status: 'active',
    secretHash: 'dummy-hash',
    secretEncrypted: null,
    assignedRouterIds: ['RTR-TEST-1', 'RTR-TEST-2'],
    version: '1.0.0',
    osInfo: 'win32',
    ipAddress: '127.0.0.1',
    lastSeenAt: new Date(),
    revokedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(async () => {
    agentRepo = new InMemoryGatewayAgentRepository();
    await agentRepo.create(testAgent);

    leaseRepo = new InMemoryRouterGatewayLeaseRepository();
    connectionManager = new GatewayConnectionManager(agentRepo, leaseRepo, {
      rpcTimeoutMs: 1000, // 1s par défaut
    });
  });

  afterEach(() => {
    connectionManager.stop();
  });

  // --------------------------------------------------------------------------
  // TEST 1 (N6) : Déconnexion brutale pendant un RPC
  // --------------------------------------------------------------------------
  it('1. Rejette immédiatement un RPC en vol avec GatewayAgentDisconnectedError (HTTP 502) lors d\'une déconnexion agent', async () => {
    const mockWs = new MockWebSocket() as unknown as WebSocket;
    const session = await connectionManager.registerConnection(testAgent, mockWs);

    // Déclencher un RPC en attente
    const rpcPromise = connectionManager.executeRouterCommand('RTR-TEST-1', '/system/resource/print', {}, 5000);

    // Vérifier que la socket a envoyé la requête RPC
    expect((mockWs as any).sentMessages.length).toBe(1);
    const sentMsg = JSON.parse((mockWs as any).sentMessages[0]) as GatewayRpcMessage;
    expect(sentMsg.type).toBe('execute_command');
    expect(sentMsg.correlationId).toBeDefined();

    // Simuler la déconnexion brutale de l'agent
    connectionManager.handleDisconnect(testAgent.id, 'Coupure réseau inattendue', mockWs);

    // L'assertion doit valider que l'erreur est spécifiquement GatewayAgentDisconnectedError
    await expect(rpcPromise).rejects.toThrow(GatewayAgentDisconnectedError);

    try {
      await rpcPromise;
    } catch (err: any) {
      expect(err.statusCode).toBe(502);
      expect(err.errorCode).toBe('GATEWAY_AGENT_DISCONNECTED');
      expect(err.message).toContain('s\'est déconnecté pendant l\'exécution de la commande');
    }

    // Vérifier le nettoyage complet des RPC en attente
    expect((connectionManager as any).pendingRpcs.size).toBe(0);
  });

  // --------------------------------------------------------------------------
  // TEST 2 : Réponse tardive reçue après déconnexion de l'agent
  // --------------------------------------------------------------------------
  it('2. Ignore une réponse tardive arrivée après invalidation de la session sans écraser l\'erreur ni planter', async () => {
    const mockWs = new MockWebSocket() as unknown as WebSocket;
    const session = await connectionManager.registerConnection(testAgent, mockWs);

    const rpcPromise = connectionManager.executeRouterCommand('RTR-TEST-1', '/system/resource/print', {}, 5000);
    const sentMsg = JSON.parse((mockWs as any).sentMessages[0]) as GatewayRpcMessage;
    const correlationId = sentMsg.correlationId!;

    // Déconnexion de l'agent
    connectionManager.handleDisconnect(testAgent.id, 'Agent arrêté', mockWs);

    await expect(rpcPromise).rejects.toThrow(GatewayAgentDisconnectedError);

    // Maintenant, simuler l'arrivée tardive d'une trame command_result
    const lateResultMessage: GatewayRpcMessage = {
      protocolVersion: GATEWAY_PROTOCOL_VERSION,
      messageId: crypto.randomUUID(),
      correlationId,
      agentId: testAgent.id,
      timestamp: new Date().toISOString(),
      type: 'command_result',
      payload: {
        routerId: 'RTR-TEST-1',
        commandPath: '/system/resource/print',
        success: true,
        sentences: [{ replyType: '!done', attributes: {} }],
      },
    };

    // L'appel ne doit ni lever d'erreur non gérée, ni réactiver le RPC
    await expect(
      connectionManager.handleIncomingMessage(session, JSON.stringify(lateResultMessage))
    ).resolves.not.toThrow();

    expect((connectionManager as any).pendingRpcs.size).toBe(0);
  });

  // --------------------------------------------------------------------------
  // TEST 3 : Erreur TCP locale sans déconnexion WSS
  // --------------------------------------------------------------------------
  it('3. Rejette avec MikrotikUnreachableError (HTTP 503) en cas d\'erreur TCP locale et JAMAIS avec 422', async () => {
    const mockWs = new MockWebSocket() as unknown as WebSocket;
    const session = await connectionManager.registerConnection(testAgent, mockWs);

    const rpcPromise = connectionManager.executeRouterCommand('RTR-TEST-1', '/system/resource/print', {}, 5000);
    const sentMsg = JSON.parse((mockWs as any).sentMessages[0]) as GatewayRpcMessage;
    const correlationId = sentMsg.correlationId!;

    // L'agent renvoie un échec de type ROUTER_UNREACHABLE ou ROUTER_ERROR
    const localErrorMsg: GatewayRpcMessage = {
      protocolVersion: GATEWAY_PROTOCOL_VERSION,
      messageId: crypto.randomUUID(),
      correlationId,
      agentId: testAgent.id,
      timestamp: new Date().toISOString(),
      type: 'command_result',
      payload: {
        routerId: 'RTR-TEST-1',
        commandPath: '/system/resource/print',
        success: false,
        errorCode: 'ROUTER_UNREACHABLE',
        errorMessage: 'Transport TCP non connecté ou socket déjà fermée',
      },
    };

    await connectionManager.handleIncomingMessage(session, JSON.stringify(localErrorMsg));

    await expect(rpcPromise).rejects.toThrow(MikrotikUnreachableError);

    try {
      await rpcPromise;
    } catch (err: any) {
      expect(err.statusCode).toBe(503);
      expect(err.errorCode).toBe('MIKROTIK_UNREACHABLE');
      // Vérifier impérativement qu'il ne s'agit PAS de MikrotikCommandRejectedError (422)
      expect(err instanceof MikrotikCommandRejectedError).toBe(false);
    }
  });

  // --------------------------------------------------------------------------
  // TEST 4 : Véritable commande RouterOS rejetée (!trap)
  // --------------------------------------------------------------------------
  it('4. Rejette avec MikrotikCommandRejectedError (HTTP 422) UNIQUEMENT lorsqu\'une vraie commande est rejetée', async () => {
    const mockWs = new MockWebSocket() as unknown as WebSocket;
    const session = await connectionManager.registerConnection(testAgent, mockWs);

    const rpcPromise = connectionManager.executeRouterCommand('RTR-TEST-1', '/system/resource/print', {}, 5000);
    const sentMsg = JSON.parse((mockWs as any).sentMessages[0]) as GatewayRpcMessage;
    const correlationId = sentMsg.correlationId!;

    const trapErrorMsg: GatewayRpcMessage = {
      protocolVersion: GATEWAY_PROTOCOL_VERSION,
      messageId: crypto.randomUUID(),
      correlationId,
      agentId: testAgent.id,
      timestamp: new Date().toISOString(),
      type: 'command_result',
      payload: {
        routerId: 'RTR-TEST-1',
        commandPath: '/system/resource/print',
        success: false,
        errorCode: 'COMMAND_REJECTED',
        errorMessage: 'Action refusée par la politique du routeur (!trap)',
      },
    };

    await connectionManager.handleIncomingMessage(session, JSON.stringify(trapErrorMsg));

    await expect(rpcPromise).rejects.toThrow(MikrotikCommandRejectedError);

    try {
      await rpcPromise;
    } catch (err: any) {
      expect(err.statusCode).toBe(422);
      expect(err.errorCode).toBe('MIKROTIK_COMMAND_REJECTED');
    }
  });

  // --------------------------------------------------------------------------
  // TEST 5 : Timeout RPC
  // --------------------------------------------------------------------------
  it('5. Rejette avec MikrotikTimeoutError (HTTP 504) lors de l\'expiration du timer RPC', async () => {
    const mockWs = new MockWebSocket() as unknown as WebSocket;
    await connectionManager.registerConnection(testAgent, mockWs);

    // Timeout court de 100ms
    const rpcPromise = connectionManager.executeRouterCommand('RTR-TEST-1', '/system/resource/print', {}, 100);

    await expect(rpcPromise).rejects.toThrow(MikrotikTimeoutError);

    try {
      await rpcPromise;
    } catch (err: any) {
      expect(err.statusCode).toBe(504);
      expect(err.errorCode).toBe('MIKROTIK_TIMEOUT');
    }

    // Le pendingRpc doit avoir été nettoyé
    expect((connectionManager as any).pendingRpcs.size).toBe(0);
  });

  // --------------------------------------------------------------------------
  // TEST 6 : Deux RPC simultanés, puis déconnexion de l'agent
  // --------------------------------------------------------------------------
  it('6. Rejette de façon atomique tous les RPC concurrents lors d\'une déconnexion agent sans résidu de listener ou timer', async () => {
    const mockWs = new MockWebSocket() as unknown as WebSocket;
    await connectionManager.registerConnection(testAgent, mockWs);

    // Lancement de 2 RPC simultanés
    const rpc1 = connectionManager.executeRouterCommand('RTR-TEST-1', '/system/resource/print', {}, 5000);
    const rpc2 = connectionManager.executeRouterCommand('RTR-TEST-2', '/system/identity/print', {}, 5000);

    expect((connectionManager as any).pendingRpcs.size).toBe(2);

    // Déconnexion de l'agent
    connectionManager.handleDisconnect(testAgent.id, 'Socket abrupt reset', mockWs);

    // Les deux promesses doivent rejeter avec GatewayAgentDisconnectedError
    await Promise.all([
      expect(rpc1).rejects.toThrow(GatewayAgentDisconnectedError),
      expect(rpc2).rejects.toThrow(GatewayAgentDisconnectedError),
    ]);

    // Vérifier l'état interne
    expect((connectionManager as any).pendingRpcs.size).toBe(0);
    expect(connectionManager.isAgentOnline(testAgent.id)).toBe(false);
  });
});
