import {
  IMikrotikClient,
  IMikrotikClientFactory,
  MikrotikClientConnectionConfig,
} from './mikrotik-client.interface';
import { RouterOSBinaryClientAdapter } from './routeros-binary.adapter';
import { GatewayAgentRouterOSTransport } from './gateway-agent-routeros.transport';
import {
  MtlsRelayRouterOSTransport,
  MtlsRelayClientOptions,
} from './mtls-relay-routeros.transport';
import { GatewayConnectionManager } from '../../services/gateway-connection-manager';
import { MikrotikUnreachableError } from './mikrotik.errors';
import { ForbiddenError } from '../../errors/AppError';

export type GatewayManagerProvider = () => GatewayConnectionManager | undefined;
export type MtlsRelayOptionsResolver = () => MtlsRelayClientOptions | undefined;

export interface DelegatingMikrotikClientFactoryOptions {
  allowDirectTcpGlobal?: boolean;
  mtlsRelayOptions?: MtlsRelayClientOptions;
  mtlsRelayOptionsResolver?: MtlsRelayOptionsResolver;
}

/**
 * Fabrique déléguée unifiée de clients MikroTik.
 *
 * Modes de connexion supportés et priorités strictes (fail-closed) :
 * 1. `connectionMode === 'mtls-relay'` :
 *    - Route EXCLUSIVEMENT vers le relais TCP mTLS (Fly.io -> VPS mTLS -> Tunnel SSTP -> MikroTik).
 *    - Aucun repli vers une connexion TCP directe n'est toléré, même si `allowDirectTcp` ou `allowDirectTcpGlobal` est actif.
 *    - Si le relais mTLS n'est pas configuré sur le backend, lève explicitement `MikrotikUnreachableError`.
 *
 * 2. `connectionMode === 'gateway'` ou `agentId` renseigné (hors mode `mtls-relay`) :
 *    - Route EXCLUSIVEMENT via l'agent passerelle WebSocket connecté au Gateway Hub.
 *    - Si le Gateway Hub n'est pas initialisé ou l'agent est hors ligne, lève `MikrotikUnreachableError` sans repli TCP direct.
 *
 * 3. Détection dynamique Gateway (mode non fixé et agent actif en ligne pour ce routeur) :
 *    - Privilégie la passerelle active tant que `connectionMode !== 'direct'`.
 *
 * 4. `connectionMode === 'direct'` ou `allowDirectTcp === true` (ou `allowDirectTcpGlobal === true`) :
 *    - Délègue à `directFactory` UNIQUEMENT si explicitement autorisé (refuse si `connectionMode === 'direct'` avec `allowDirectTcp === false`).
 *    - Sinon refuse systématiquement avec `ForbiddenError`.
 */
export class DelegatingMikrotikClientFactory implements IMikrotikClientFactory {
  constructor(
    private readonly directFactory: IMikrotikClientFactory,
    private readonly gatewayConnectionManagerOrProvider?:
      | GatewayConnectionManager
      | GatewayManagerProvider,
    private readonly options?: DelegatingMikrotikClientFactoryOptions
  ) {}

  private resolveGatewayConnectionManager(): GatewayConnectionManager | undefined {
    if (typeof this.gatewayConnectionManagerOrProvider === 'function') {
      return this.gatewayConnectionManagerOrProvider();
    }
    return this.gatewayConnectionManagerOrProvider;
  }

  private resolveMtlsRelayOptions(): MtlsRelayClientOptions | undefined {
    if (this.options?.mtlsRelayOptions) {
      return this.options.mtlsRelayOptions;
    }
    if (this.options?.mtlsRelayOptionsResolver) {
      return this.options.mtlsRelayOptionsResolver();
    }
    return undefined;
  }

  createClient(config: MikrotikClientConnectionConfig): IMikrotikClient {
    // 0. MODE MTLS-RELAY (Architecture cible SSTP + Relais mTLS) — aucun fallback TCP direct autorisé
    if (config.connectionMode === 'mtls-relay') {
      const mtlsOptions = this.resolveMtlsRelayOptions();
      if (!mtlsOptions) {
        throw new MikrotikUnreachableError(
          `Le routeur "${config.routerId}" est configuré en mode "mtls-relay", mais le relais mTLS n'est pas configuré ou activé sur le backend (vérifiez MTLS_RELAY_ENABLED et les certificats mTLS). Aucun repli TCP direct autorisé.`
        );
      }

      const mtlsTransport = new MtlsRelayRouterOSTransport(mtlsOptions);
      return new RouterOSBinaryClientAdapter(config, mtlsTransport);
    }

    const gatewayManager = this.resolveGatewayConnectionManager();
    const isConfiguredForGateway =
      config.connectionMode === 'gateway' || Boolean(config.agentId);

    // 1. RÈGLE 1 : Un routeur configuré pour utiliser une passerelle DOIT passer exclusivement par cette passerelle
    if (isConfiguredForGateway) {
      if (!gatewayManager) {
        throw new MikrotikUnreachableError(
          `Le routeur "${config.routerId}" est configuré en mode passerelle, mais le service Gateway Hub n'est pas initialisé`
        );
      }

      // RÈGLE 2 : L'absence d'agent ne doit JAMAIS provoquer une tentative TCP directe vers une adresse LAN
      if (!gatewayManager.isRouterOnline(config.routerId)) {
        throw new MikrotikUnreachableError(
          `Le routeur "${config.routerId}" est configuré pour utiliser une passerelle (${
            config.agentId ? `agent: ${config.agentId}` : 'mode gateway'
          }), mais aucun agent n'est actuellement connecté. La connexion TCP directe depuis le Cloud est strictement interdite.`
        );
      }

      const gatewayTransport = new GatewayAgentRouterOSTransport(
        config.routerId,
        gatewayManager,
        config.timeoutMs
      );
      return new RouterOSBinaryClientAdapter(config, gatewayTransport);
    }

    // 2. Détection dynamique : si un agent est actif pour ce routeur et que direct n'est pas imposé
    if (gatewayManager?.isRouterOnline(config.routerId) && config.connectionMode !== 'direct') {
      const gatewayTransport = new GatewayAgentRouterOSTransport(
        config.routerId,
        gatewayManager,
        config.timeoutMs
      );
      return new RouterOSBinaryClientAdapter(config, gatewayTransport);
    }

    // 3. RÈGLE 3 : Le transport TCP direct doit être utilisé uniquement lorsqu'il est explicitement autorisé
    if (config.connectionMode === 'direct' && config.allowDirectTcp === false) {
      throw new ForbiddenError(
        `Connexion directe TCP vers le routeur "${config.routerId}" refusée : allowDirectTcp est explicitement défini à false.`
      );
    }

    const isDirectAllowed =
      config.allowDirectTcp === true ||
      config.connectionMode === 'direct' ||
      this.options?.allowDirectTcpGlobal === true;

    if (!isDirectAllowed) {
      throw new ForbiddenError(
        `Connexion directe TCP vers le routeur "${config.routerId}" (${config.host}:${config.port}) refusée : le mode TCP direct doit être explicitement autorisé par la configuration.`
      );
    }

    // 4. Délégation vers la fabrique TCP directe
    return this.directFactory.createClient(config);
  }
}
