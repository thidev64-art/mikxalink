import net from 'node:net';
import { RelayControlResponse } from './mtls-relay.types';

export interface UnixSocketProvisionerClientOptions {
  socketPath: string;
  timeoutMs?: number;
}

/**
 * Client léger parlant exclusivement au provisioner local sur socket Unix (/run/tikwifi/provisioner.sock).
 * Permet au relais mTLS (User=tikwifi, système de fichiers en lecture seule) de déléguer les mutations
 * atomiques (/etc/ppp/chap-secrets, /etc/tikwifi/routers.json, accel-cmd) sans jamais détenir de droits root.
 */
export class UnixSocketProvisionerClient {
  private readonly socketPath: string;
  private readonly timeoutMs: number;

  constructor(options: UnixSocketProvisionerClientOptions) {
    this.socketPath = options.socketPath;
    this.timeoutMs = options.timeoutMs ?? 12_000;
  }

  async send(payload: Record<string, unknown>): Promise<RelayControlResponse> {
    return new Promise((resolve) => {
      let settled = false;
      let buffer = Buffer.alloc(0);

      const finish = (response: RelayControlResponse) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!socket.destroyed) socket.destroy();
        resolve(response);
      };

      const socket = net.createConnection({ path: this.socketPath });

      const timer = setTimeout(() => {
        finish({
          status: 'error',
          code: 'PROVISIONING_FAILED',
          message: `Délai d'attente dépassé vers le provisioner local (${this.socketPath})`,
        });
      }, this.timeoutMs);

      socket.on('connect', () => {
        socket.write(JSON.stringify(payload) + '\n');
      });

      socket.on('data', (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk]);
        const nl = buffer.indexOf(0x0a);
        if (nl === -1) {
          if (buffer.length > 64 * 1024) {
            finish({
              status: 'error',
              code: 'INTERNAL_ERROR',
              message: 'Réponse trop volumineuse reçue du provisioner local',
            });
          }
          return;
        }
        const raw = buffer.subarray(0, nl).toString('utf8').trim();
        try {
          const parsed = JSON.parse(raw) as RelayControlResponse;
          finish(parsed);
        } catch {
          finish({
            status: 'error',
            code: 'INTERNAL_ERROR',
            message: 'Réponse JSON invalide reçue du provisioner local',
          });
        }
      });

      socket.on('error', (err) => {
        finish({
          status: 'error',
          code: 'PROVISIONING_FAILED',
          message: `Provisioner local indisponible (${err.message})`,
        });
      });

      socket.on('close', () => {
        if (!settled) {
          finish({
            status: 'error',
            code: 'PROVISIONING_FAILED',
            message: 'Connexion fermée prématurément par le provisioner local',
          });
        }
      });
    });
  }
}
