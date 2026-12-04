import os from 'node:os';
import crypto from 'node:crypto';
import { AgentConfig, LocalRouterConfig } from '../types/agent.types';
import { logger } from './agent-logger';
import { RouterRegistry } from '../router/router-registry';
import { LocalRouterManager, TransportFactory } from '../router/local-router-manager';
import { RouterCommandExecutor } from '../router/router-command-executor';
import { GatewayWebSocketClient } from '../network/gateway-ws-client';
import { AgentHeartbeat } from './agent-heartbeat';
import { AgentReconnectManager } from './agent-reconnect';
import { ICredentialStore } from '../auth/credential-store.interface';
import { MemoryCredentialStore } from '../auth/memory-credential.store';
import { WindowsDpapiCredentialStore } from '../auth/windows-dpapi.store';
import {
  GatewayRpcMessage,
  GATEWAY_PROTOCOL_VERSION,
} from '../../../backend/src/domain/schemas/gateway-rpc.schema';

export class AgentRuntime {
  public readonly registry: RouterRegistry;
  public readonly routerManager: LocalRouterManager;
  public readonly commandExecutor: RouterCommandExecutor;
  public readonly reconnectManager: AgentReconnectManager;
  public readonly credentialStore: ICredentialStore;
  public readonly wsClient: GatewayWebSocketClient;
  private readonly heartbeat: AgentHeartbeat;

  private isRunning = false;
  private isStopping = false;
  private signalHandlersAttached = false;

  constructor(
    public readonly config: AgentConfig,
    options?: {
      credentialStore?: ICredentialStore;
      transportFactory?: TransportFactory;
      wsClient?: GatewayWebSocketClient;
    }
  ) {
    // 1. Initialisation du coffre de secrets
    if (options?.credentialStore) {
      this.credentialStore = options.credentialStore;
    } else if (config.credentialStoreType === 'memory' || process.env.NODE_ENV === 'test') {
      this.credentialStore = new MemoryCredentialStore();
    } else if (process.platform === 'win32' || config.credentialStoreType === 'dpapi') {
      this.credentialStore = new WindowsDpapiCredentialStore();
    } else {
      this.credentialStore = new MemoryCredentialStore();
    }

    // 2. Initialisation du registre des routeurs locaux
    this.registry = new RouterRegistry(config.routers);

    // 3. Gestionnaire des connexions MikroTik
    this.routerManager = new LocalRouterManager(this.registry, this.credentialStore, options?.transportFactory);

    // 4. Exécuteur de commandes avec files FIFO par routeur
    this.commandExecutor = new RouterCommandExecutor(this.registry, this.routerManager);

    // 5. Gestionnaire de reconnexion automatique
    this.reconnectManager = new AgentReconnectManager(config.reconnect);

    // 6. Client WebSocket sortant vers le Gateway Hub
    const secretKeyRef = `agent:${config.agentId}:secret`;
    this.wsClient =
      options?.wsClient ||
      new GatewayWebSocketClient(
        config.hubUrl,
        config.agentId,
        this.credentialStore,
        secretKeyRef,
        config.tlsRejectUnauthorized ?? true
      );

    // 7. Heartbeat périodique
    this.heartbeat = new AgentHeartbeat(
      config.agentId,
      this.wsClient,
      this.routerManager,
      this.registry,
      config.heartbeatIntervalMs ?? 20000
    );
  }

  /**
   * Démarre l'agent passerelle local.
   */
  async start(options?: { attachSignals?: boolean }): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;
    this.isStopping = false;

    logger.info(`Démarrage de l'agent TikWiFi Gateway "${this.config.agentId}" (v${this.config.version})`);

    // Enregistrement du secret fourni dans le coffre s'il a été spécifié dans la config de démarrage
    if (this.config.secretKey) {
      const secretKeyRef = `agent:${this.config.agentId}:secret`;
      await this.credentialStore.setSecret(secretKeyRef, this.config.secretKey);
    }

    // Enregistrement des mots de passe des routeurs s'ils ont été passés dans la config
    for (const router of this.config.routers) {
      if ((router as any).password) {
        await this.credentialStore.setSecret(router.credentialRef, (router as any).password);
      }
    }

    // Attachement des signaux OS pour arrêt propre
    if (options?.attachSignals && !this.signalHandlersAttached) {
      this.attachSignals();
    }

    // Établissement de la connexion initiale
    await this.connectWithRetry();
  }

  /**
   * Tente une connexion au Hub et configure la boucle de reconnexion en cas d'échec.
   */
  private async connectWithRetry(): Promise<void> {
    try {
      await this.wsClient.connect({
        onOpen: async () => {
          logger.info(`Connecté au Gateway Hub : ${this.config.hubUrl}`);
          this.reconnectManager.recordSuccess();

          // 1. Envoi du message agent_hello
          await this.sendHello();

          // 2. Démarrage du heartbeat applicatif
          this.heartbeat.start();

          // 3. Vérification de connectivité des routeurs répertoriés
          this.routerManager.checkAllRoutersHealth().catch((err) => {
            logger.warn('Avertissement lors de la vérification initiale des routeurs', { error: err.message });
          });
        },
        onMessage: async (message: GatewayRpcMessage) => {
          await this.handleIncomingMessage(message);
        },
        onClose: (code: number, reason: string) => {
          this.handleDisconnect(code, reason);
        },
        onError: (err: Error) => {
          logger.warn('Erreur sur le canal WebSocket Hub', { error: err.message });
        },
      });
    } catch (err: any) {
      logger.error('Échec de connexion au Gateway Hub', { error: err.message });
      this.handleDisconnect();
      throw err;
    }
  }

  /**
   * Traite les messages entrants provenant du Gateway Hub.
   */
  private async handleIncomingMessage(message: GatewayRpcMessage): Promise<void> {
    if (message.type === 'execute_command') {
      const { correlationId, payload } = message;
      logger.info(`Réception de la commande [${payload.commandPath}] pour le routeur "${payload.routerId}"`);

      // Exécution de la commande via la file FIFO dédiée
      const result = await this.commandExecutor.execute(payload);

      // Si l'agent est en cours d'arrêt ou si la connexion est fermée, ne pas transmettre de résultat erroné
      if (this.isStopping || !this.wsClient.isConnected()) {
        logger.warn(`Agent en cours d'arrêt ou déconnecté : résultat de commande ignoré (correlationId: ${correlationId})`);
        return;
      }

      // Renvoi du résultat au Hub
      const responseMessage: GatewayRpcMessage = {
        protocolVersion: GATEWAY_PROTOCOL_VERSION,
        messageId: crypto.randomUUID(),
        correlationId,
        agentId: this.config.agentId,
        timestamp: new Date().toISOString(),
        type: 'command_result',
        payload: result,
      };

      try {
        await this.wsClient.sendMessage(responseMessage);
        logger.debug(`Résultat de la commande renvoyé au Hub (correlationId: ${correlationId})`);
      } catch (sendErr: any) {
        logger.error('Échec de transmission du résultat de commande au Hub', { error: sendErr.message });
      }
    }
  }

  /**
   * Envoie le message d'initialisation agent_hello au Gateway Hub.
   */
  public async sendHello(): Promise<void> {
    const helloMessage: GatewayRpcMessage = {
      protocolVersion: GATEWAY_PROTOCOL_VERSION,
      messageId: crypto.randomUUID(),
      agentId: this.config.agentId,
      timestamp: new Date().toISOString(),
      type: 'agent_hello',
      payload: {
        version: this.config.version,
        os: process.platform,
        hostname: os.hostname(),
        localIps: this.getLocalIps(),
        claimedRouterIds: this.registry.getAllRouterIds(),
      },
    };

    await this.wsClient.sendMessage(helloMessage);
    logger.info(`Message agent_hello transmis au Hub avec ${this.registry.getAllRouterIds().length} routeur(s) revendiqué(s)`);
  }

  /**
   * Gère la perte de connexion WebSocket et déclenche la reconnexion avec backoff.
   */
  private handleDisconnect(code?: number, reason?: string): void {
    this.heartbeat.stop();
    this.commandExecutor.clearAllQueues();

    if (this.isStopping) {
      return;
    }

    if (code === 4001 || code === 4003) {
      logger.error(
        `Session fermée définitivement par le Hub (code: ${code}, motif: "${reason || 'non spécifié'}"). Arrêt des tentatives de reconnexion.`
      );
      this.reconnectManager.cancel();
      return;
    }

    this.reconnectManager.recordFailure();
    this.reconnectManager.scheduleReconnect(async () => {
      logger.info('Tentative de reconnexion au Gateway Hub...');
      try {
        await this.connectWithRetry();
      } catch {
        // La méthode connectWithRetry() appellera handleDisconnect() en cas d'échec
      }
    });
  }

  /**
   * Récupère la liste des adresses IP locales de la machine.
   */
  private getLocalIps(): string[] {
    const ips: string[] = [];
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
      for (const iface of interfaces[name] || []) {
        if (!iface.internal && iface.family === 'IPv4') {
          ips.push(iface.address);
        }
      }
    }
    return ips;
  }

  /**
   * Arrêt propre de l'agent passerelle.
   */
  async stop(): Promise<void> {
    if (this.isStopping) return;
    this.isStopping = true;
    this.isRunning = false;

    logger.info('Arrêt propre de l\'agent passerelle TikWiFi...');

    // 1. Annulation des reconnexions programmées
    this.reconnectManager.cancel();

    // 2. Arrêt du heartbeat
    this.heartbeat.stop();

    // 3. Vidage des files d'attente
    this.commandExecutor.clearAllQueues();

    // 4. Fermeture de la socket WebSocket
    this.wsClient.close(1000, 'Arrêt administratif de l\'agent local');

    // 5. Fermeture propre de tous les transports RouterOS locaux
    await this.routerManager.closeAll();

    logger.info('Agent passerelle arrêté proprement avec succès');
  }

  private attachSignals(): void {
    this.signalHandlersAttached = true;
    const shutdown = async () => {
      await this.stop();
      process.exit(0);
    };

    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  }
}

