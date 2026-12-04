import {
  IRouterOSBinaryTransport,
  RouterOSRawSentence,
} from '../../../backend/src/network/mikrotik/routeros-binary.adapter';
import { MikrotikClientConnectionConfig } from '../../../backend/src/network/mikrotik/mikrotik-client.interface';
import { MikrotikTimeoutError } from '../../../backend/src/network/mikrotik/mikrotik.errors';

export class MockRouterOSTransport implements IRouterOSBinaryTransport {
  public isConnected = false;
  public connectionConfig: MikrotikClientConnectionConfig | null = null;
  public executedCommands: { commandPath: string; params?: Record<string, string | number> }[] = [];
  public customResponses = new Map<string, RouterOSRawSentence[] | Error>();
  public simulatedDelayMs = 0;
  public commandExecutionOrder: { routerId: string; commandPath: string; time: number }[] = [];

  constructor(public readonly routerId = 'RTR-MOCK-01') {}

  async connectAndAuthenticate(config: MikrotikClientConnectionConfig): Promise<void> {
    this.connectionConfig = config;
    this.isConnected = true;
  }

  setResponse(commandPath: string, response: RouterOSRawSentence[] | Error): void {
    this.customResponses.set(commandPath, response);
  }

  async executeCommand(
    commandPath: string,
    params?: Record<string, string | number>
  ): Promise<RouterOSRawSentence[]> {
    this.commandExecutionOrder.push({
      routerId: this.routerId,
      commandPath,
      time: Date.now(),
    });

    this.executedCommands.push({ commandPath, params });

    if (this.simulatedDelayMs > 0) {
      await new Promise((r) => setTimeout(r, this.simulatedDelayMs));
    }

    const response = this.customResponses.get(commandPath);
    if (response instanceof Error) {
      throw response;
    }
    if (response) {
      return response;
    }

    // Réponse par défaut selon la commande
    if (commandPath === '/system/resource/print') {
      return [
        {
          replyType: '!re',
          attributes: {
            uptime: '3d2h',
            version: '6.49.6',
            'free-memory': '125829120',
            'total-memory': '268435456',
            'cpu-load': '5',
          },
        },
        { replyType: '!done', attributes: {} },
      ];
    }

    if (commandPath === '/ip/hotspot/user/add') {
      return [
        { replyType: '!done', attributes: { ret: '*1A' } },
      ];
    }

    return [{ replyType: '!done', attributes: {} }];
  }

  async close(): Promise<void> {
    this.isConnected = false;
  }
}

