import { RouterRegistry } from './router-registry';
import { ICredentialStore } from '../auth/credential-store.interface';
import { LocalRouterConfig, RouterOSRawSentence, RouterStatusInfo } from '../types/agent.types';
import { logger } from '../core/agent-logger';
import { NodeNetRouterOSTransport } from '../../../backend/src/network/mikrotik/node-net-routeros.transport';
import { IRouterOSBinaryTransport } from '../../../backend/src/network/mikrotik/routeros-binary.adapter';
import { MikrotikClientConnectionConfig } from '../../../backend/src/network/mikrotik/mikrotik-client.interface';

export { IRouterOSBinaryTransport };

export type TransportFactory = (config: LocalRouterConfig, password: string) => IRouterOSBinaryTransport;

export class LocalRouterManager {
  private readonly transports = new Map<string, IRouterOSBinaryTransport>();
  private readonly routerStatuses = new Map<string, RouterStatusInfo>();

  constructor(
    private readonly registry: RouterRegistry,
    private readonly credentialStore: ICredentialStore,
    private readonly transportFactory?: TransportFactory
  ) {}

  /**
   * Obtient ou initialise le transport binaire connecté pour un routeur donné.
   */
  async getTransport(routerId: string): Promise<IRouterOSBinaryTransport> {
    const existing = this.transports.get(routerId);
    if (existing) {
      return existing;
    }

    const routerConfig = this.registry.getRouter(routerId);
    if (!routerConfig) {
      throw new Error(`Routeur local non répertorié : "${routerId}"`);
    }

    // Récupération sécurisée du mot de passe dans le coffre
    const password = (await this.credentialStore.getSecret(routerConfig.credentialRef)) || '';

    let transport: IRouterOSBinaryTransport;
    if (this.transportFactory) {
      transport = this.transportFactory(routerConfig, password);
    } else {
      transport = new NodeNetRouterOSTransport(routerConfig.timeoutMs || 5000);
    }

    try {
      const connConfig: MikrotikClientConnectionConfig = {
        routerId: routerConfig.routerId,
        host: routerConfig.host,
        port: routerConfig.port,
        username: routerConfig.user,
        password,
        expectedRosVersion: 'v6',
        timeoutMs: routerConfig.timeoutMs,
      };

      await transport.connectAndAuthenticate(connConfig);

      this.transports.set(routerId, transport);
      this.routerStatuses.set(routerId, {
        isOnline: true,
        lastCheckedAt: new Date(),
      });

      logger.info(`Connexion établie avec le routeur local "${routerId}" (${routerConfig.host}:${routerConfig.port})`);
      return transport;
    } catch (err: any) {
      this.routerStatuses.set(routerId, {
        isOnline: false,
        lastCheckedAt: new Date(),
        errorMessage: err.message,
      });
      logger.error(`Impossible de se connecter au routeur local "${routerId}"`, { error: err.message });
      throw err;
    }
  }

  /**
   * Vérifie la santé d'un routeur via la commande système /system/resource/print.
   */
  async checkRouterHealth(routerId: string): Promise<RouterStatusInfo> {
    const start = Date.now();
    try {
      const transport = await this.getTransport(routerId);
      await transport.executeCommand('/system/resource/print');
      const latencyMs = Date.now() - start;

      const info: RouterStatusInfo = {
        isOnline: true,
        latencyMs,
        lastCheckedAt: new Date(),
      };
      this.routerStatuses.set(routerId, info);
      return info;
    } catch (err: any) {
      const info: RouterStatusInfo = {
        isOnline: false,
        lastCheckedAt: new Date(),
        errorMessage: err.message,
      };
      this.routerStatuses.set(routerId, info);
      return info;
    }
  }

  /**
   * Vérifie la santé de l'ensemble des routeurs répertoriés.
   */
  async checkAllRoutersHealth(): Promise<Record<string, RouterStatusInfo>> {
    const results: Record<string, RouterStatusInfo> = {};
    for (const routerId of this.registry.getAllRouterIds()) {
      results[routerId] = await this.checkRouterHealth(routerId);
    }
    return results;
  }

  getRouterStatus(routerId: string): RouterStatusInfo | undefined {
    return this.routerStatuses.get(routerId);
  }

  /**
   * Invalide et retire un transport du cache (ex: suite à une déconnexion TCP ou socket rompue).
   */
  invalidateTransport(routerId: string): void {
    const existing = this.transports.get(routerId);
    if (existing) {
      existing.close().catch(() => {});
      this.transports.delete(routerId);
      logger.debug(`Transport réinitialisé et retiré du cache pour le routeur "${routerId}"`);
    }
  }

  /**
   * Ferme proprement toutes les connexions actives vers les routeurs locaux.
   */
  async closeAll(): Promise<void> {
    for (const [routerId, transport] of this.transports.entries()) {
      try {
        await transport.close();
        logger.debug(`Transport fermé pour le routeur "${routerId}"`);
      } catch (err: any) {
        logger.warn(`Erreur lors de la fermeture du transport "${routerId}"`, { error: err.message });
      }
    }
    this.transports.clear();
  }
}
