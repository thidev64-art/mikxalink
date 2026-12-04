import { IRouterOSBinaryTransport, RouterOSRawSentence } from './routeros-binary.adapter';
import { MikrotikClientConnectionConfig } from './mikrotik-client.interface';
import { GatewayConnectionManager } from '../../services/gateway-connection-manager';
import { MikrotikUnreachableError } from './mikrotik.errors';

export class GatewayAgentRouterOSTransport implements IRouterOSBinaryTransport {
  constructor(
    private readonly routerId: string,
    private readonly connectionManager: GatewayConnectionManager,
    private readonly timeoutMs: number = 10000
  ) {}

  async connectAndAuthenticate(_config: MikrotikClientConnectionConfig): Promise<void> {
    if (!this.connectionManager.isRouterOnline(this.routerId)) {
      throw new MikrotikUnreachableError(
        `Aucun agent passerelle actif n'est connecté pour le routeur "${this.routerId}"`
      );
    }
  }

  async executeCommand(
    commandPath: string,
    params?: Record<string, string | number>
  ): Promise<RouterOSRawSentence[]> {
    return this.connectionManager.executeRouterCommand(
      this.routerId,
      commandPath,
      params,
      this.timeoutMs
    );
  }

  async close(): Promise<void> {
    // La socket WSS persistante de l'agent reste ouverte au niveau de la passerelle
  }
}

