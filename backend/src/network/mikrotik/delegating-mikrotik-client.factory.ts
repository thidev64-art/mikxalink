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

export interface DelegatingMikrotikClientFactoryOptions {
  allowDirectTcpGlobal?: boolean;
  mtlsRelayOptions?: MtlsRelayClientOptions;
}

export class DelegatingMikrotikClientFactory implements IMikrotikClientFactory {
  constructor(
    private readonly directFactory: IMikrotikClientFactory,
    private readonly gatewayConnectionManager?: GatewayConnectionManager,
    private readonly options?: DelegatingMikrotikClientFactoryOptions
  ) {}

  createClient(config: MikrotikClientConnectionConfig): IMikrotikClient {
    // 0. MODE MTLS-RELAY (VPN Central SSTP)
    if (config.connectionMode === 'mtls-relay') {
      if (!this.options?.mtlsRelayOptions) {
        throw new MikrotikUnreachableError(
          `Le routeur "${config.routerId}" est configuré en mode "mtls-relay", mais les options du relais mTLS ne sont pas configurées sur le backend.`
        );
      }

      const mtlsTransport = new MtlsRelayRouterOSTransport(this.options.mtlsRelayOptions);
      return new RouterOSBinaryClientAdapter(config, mtlsTransport);
    }

    const isConfiguredForGateway =
      config.connectionMode === 'gateway' || Boolean(config.agentId);

    // 1. RÈGLE 1 : Un routeur configuré pour utiliser une passerelle DOIT passer exclusivement par cette passerelle
    if (isConfiguredForGateway) {
      if (!this.gatewayConnectionManager) {
        throw new MikrotikUnreachableError(
          `Le routeur "${config.routerId}" est configuré en mode passerelle, mais le service Gateway Hub n'est pas initialisé`
        );
      }

      // RÈGLE 2 : L'absence d'agent ne doit JAMAIS provoquer une tentative TCP directe vers une adresse LAN
      if (!this.gatewayConnectionManager.isRouterOnline(config.routerId)) {
        throw new MikrotikUnreachableError(
          `Le routeur "${config.routerId}" est configuré pour utiliser une passerelle (${
            config.agentId ? `agent: ${config.agentId}` : 'mode gateway'
          }), mais aucun agent n'est actuellement connecté. La connexion TCP directe depuis le Cloud est strictement interdite.`
        );
      }

      const gatewayTransport = new GatewayAgentRouterOSTransport(
        config.routerId,
        this.gatewayConnectionManager,
        config.timeoutMs
      );
      return new RouterOSBinaryClientAdapter(config, gatewayTransport);
    }

    // 2. Détection dynamique : si un agent est actif pour ce routeur et que direct n'est pas imposé
    if (
      this.gatewayConnectionManager?.isRouterOnline(config.routerId) &&
      config.connectionMode !== 'direct'
    ) {
      const gatewayTransport = new GatewayAgentRouterOSTransport(
        config.routerId,
        this.gatewayConnectionManager,
        config.timeoutMs
      );
      return new RouterOSBinaryClientAdapter(config, gatewayTransport);
    }

    // 3. RÈGLE 3 : Le transport TCP direct doit être utilisé uniquement lorsqu'il est explicitement autorisé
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
