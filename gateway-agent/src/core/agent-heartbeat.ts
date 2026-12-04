import crypto from 'node:crypto';
import { GatewayWebSocketClient } from '../network/gateway-ws-client';
import { LocalRouterManager } from '../router/local-router-manager';
import { RouterRegistry } from '../router/router-registry';
import { logger } from './agent-logger';
import {
  GatewayRpcMessage,
  GATEWAY_PROTOCOL_VERSION,
} from '../../../backend/src/domain/schemas/gateway-rpc.schema';

export class AgentHeartbeat {
  private timer: NodeJS.Timeout | null = null;
  private startTime = Date.now();
  private isRunning = false;

  constructor(
    private readonly agentId: string,
    private readonly wsClient: GatewayWebSocketClient,
    private readonly routerManager: LocalRouterManager,
    private readonly registry: RouterRegistry,
    private readonly intervalMs = 20000
  ) {}

  start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.startTime = Date.now();

    // Premier heartbeat envoyé peu après la connexion
    this.timer = setInterval(async () => {
      await this.sendHeartbeat();
    }, this.intervalMs);

    logger.debug(`Heartbeat périodique démarré (intervalle: ${this.intervalMs}ms)`);
  }

  stop(): void {
    this.isRunning = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    logger.debug('Heartbeat périodique arrêté');
  }

  async sendHeartbeat(): Promise<void> {
    if (!this.wsClient.isConnected()) {
      return;
    }

    try {
      const uptimeSeconds = Math.floor((Date.now() - this.startTime) / 1000);
      const memoryUsageMb = Math.round(process.memoryUsage().rss / 1024 / 1024);

      // Collecte du statut de chaque routeur local
      const routersStatus: Record<string, { isOnline: boolean; latencyMs?: number }> = {};
      for (const routerId of this.registry.getAllRouterIds()) {
        const status = this.routerManager.getRouterStatus(routerId);
        routersStatus[routerId] = {
          isOnline: Boolean(status?.isOnline),
          latencyMs: status?.latencyMs,
        };
      }

      const heartbeatMessage: GatewayRpcMessage = {
        protocolVersion: GATEWAY_PROTOCOL_VERSION,
        messageId: crypto.randomUUID(),
        agentId: this.agentId,
        timestamp: new Date().toISOString(),
        type: 'agent_heartbeat',
        payload: {
          uptimeSeconds,
          memoryUsageMb,
          routersStatus,
        },
      };

      await this.wsClient.sendMessage(heartbeatMessage);
      logger.debug(`Heartbeat transmis au Hub (uptime: ${uptimeSeconds}s, mémoire: ${memoryUsageMb}Mo)`);
    } catch (err: any) {
      logger.warn('Échec d\'envoi du heartbeat applicatif', { error: err.message });
    }
  }
}

