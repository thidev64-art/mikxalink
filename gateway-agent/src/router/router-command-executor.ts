import { RouterRegistry } from './router-registry';
import { LocalRouterManager } from './local-router-manager';
import { RouterOSRawSentence } from '../types/agent.types';
import { logger } from '../core/agent-logger';
import { GatewayCommandGuard } from '../../../backend/src/domain/utils/gateway-command-guard';
import { serializeRouterOSSentence } from '../../../backend/src/domain/schemas/gateway-rpc.schema';

export interface ExecuteCommandRequest {
  routerId: string;
  commandPath: string;
  params?: Record<string, string | number>;
}

export interface SerializedRouterOSSentence {
  replyType: '!re' | '!done' | '!trap' | '!fatal';
  attributes: Record<string, string>;
  rawAttributesBase64?: Record<string, string>;
}

export interface CommandResultPayload {
  routerId: string;
  commandPath: string;
  success: boolean;
  sentences?: SerializedRouterOSSentence[];
  errorCode?: string;
  errorMessage?: string;
}

class RouterFifoQueue {
  private queue: (() => Promise<void>)[] = [];
  private isProcessing = false;

  enqueue<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push(async () => {
        try {
          const res = await task();
          resolve(res);
        } catch (err: any) {
          reject(err);
        }
      });
      this.processNext();
    });
  }

  private async processNext(): Promise<void> {
    if (this.isProcessing || this.queue.length === 0) return;
    this.isProcessing = true;
    const nextTask = this.queue.shift();
    if (nextTask) {
      try {
        await nextTask();
      } catch {
        // Ne bloque jamais la file en cas d'échec de la commande
      } finally {
        this.isProcessing = false;
        this.processNext();
      }
    } else {
      this.isProcessing = false;
    }
  }

  clear(): void {
    this.queue = [];
    this.isProcessing = false;
  }

  get length(): number {
    return this.queue.length;
  }
}

export class RouterCommandExecutor {
  private readonly queues = new Map<string, RouterFifoQueue>();

  constructor(
    private readonly registry: RouterRegistry,
    private readonly routerManager: LocalRouterManager
  ) {}

  private getQueue(routerId: string): RouterFifoQueue {
    let q = this.queues.get(routerId);
    if (!q) {
      q = new RouterFifoQueue();
      this.queues.set(routerId, q);
    }
    return q;
  }

  /**
   * Exécute une commande RPC reçue du Gateway Hub.
   */
  async execute(request: ExecuteCommandRequest): Promise<CommandResultPayload> {
    const { routerId, commandPath, params } = request;

    // 1. Validation de l'autorisation du routeur sur cet agent
    if (!this.registry.hasRouter(routerId)) {
      logger.warn(`Tentative d'exécution sur un routeur non assigné : "${routerId}"`);
      return {
        routerId,
        commandPath,
        success: false,
        errorCode: 'ROUTER_NOT_AUTHORIZED',
        errorMessage: `Le routeur "${routerId}" est non autorisé sur cet agent local`,
      };
    }

    // 2. Validation de la commande et de ses paramètres (Whitelist stricte)
    try {
      GatewayCommandGuard.validate(commandPath, params);
    } catch (guardErr: any) {
      logger.warn(`Commande rejetée par la politique de sécurité : "${commandPath}"`, { error: guardErr.message });
      return {
        routerId,
        commandPath,
        success: false,
        errorCode: 'COMMAND_REJECTED',
        errorMessage: guardErr.message || `Commande interdite : "${commandPath}"`,
      };
    }

    // 3. Soumission à la file FIFO dédiée au routeur
    const queue = this.getQueue(routerId);
    return queue.enqueue(async () => {
      try {
        logger.debug(`Exécution RouterOS sur "${routerId}" : ${commandPath}`);
        const transport = await this.routerManager.getTransport(routerId);
        const rawSentences: RouterOSRawSentence[] = await transport.executeCommand(commandPath, params);

        // 4. Sérialisation fidèle préservant les attributs binaires (Base64)
        const serializedSentences: SerializedRouterOSSentence[] = (rawSentences || []).map((s) =>
          serializeRouterOSSentence(s)
        );

        // 5. Détection explicite d'un rejet de commande RouterOS (!trap)
        const trapSentence = (rawSentences || []).find((s) => s.replyType === '!trap');
        if (trapSentence) {
          logger.warn(`Commande rejetée par RouterOS (!trap) sur "${routerId}" : ${trapSentence.attributes?.message || 'Rejet inconnu'}`);
          return {
            routerId,
            commandPath,
            success: false,
            errorCode: 'COMMAND_REJECTED',
            errorMessage: trapSentence.attributes?.message || 'Commande refusée par RouterOS (!trap)',
            sentences: serializedSentences,
          };
        }

        return {
          routerId,
          commandPath,
          success: true,
          sentences: serializedSentences.length > 0 ? serializedSentences : [{ replyType: '!done', attributes: {} }],
        };
      } catch (execErr: any) {
        logger.error(`Erreur d'exécution RouterOS sur "${routerId}"`, { command: commandPath, error: execErr.message });

        // Nettoyage immédiat du transport local rompu pour permettre une reconnexion propre au prochain appel
        this.routerManager.invalidateTransport(routerId);

        let errorCode = 'ROUTER_UNREACHABLE';
        if (
          execErr.name === 'MikrotikTimeoutError' ||
          execErr.errorCode === 'MIKROTIK_TIMEOUT' ||
          execErr.message?.includes('Délai d\'attente') ||
          execErr.message?.includes('timed out')
        ) {
          errorCode = 'ROUTER_TIMEOUT';
        } else if (
          execErr.name === 'MikrotikCommandRejectedError' ||
          execErr.errorCode === 'MIKROTIK_COMMAND_REJECTED' ||
          execErr.message?.includes('!trap')
        ) {
          errorCode = 'COMMAND_REJECTED';
        } else if (
          execErr.name === 'ForbiddenError' ||
          execErr.errorCode === 'FORBIDDEN'
        ) {
          errorCode = 'COMMAND_REJECTED';
        } else {
          // Toute erreur de transport réseau/TCP locale (ex: socket fermée, ECONNREFUSED, ECONNRESET, hôte injoignable)
          errorCode = 'ROUTER_UNREACHABLE';
        }

        return {
          routerId,
          commandPath,
          success: false,
          errorCode,
          errorMessage: execErr.message || 'Erreur lors de l\'exécution de la commande RouterOS',
        };
      }
    });
  }

  /**
   * Vide toutes les files d'attente (par exemple lors d'une déconnexion).
   */
  clearAllQueues(): void {
    for (const q of this.queues.values()) {
      q.clear();
    }
  }
}
