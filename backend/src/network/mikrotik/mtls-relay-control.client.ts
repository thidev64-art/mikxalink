import tls from 'node:tls';
import { MtlsRelayClientOptions } from './mtls-relay-routeros.transport';
import { RelayControlAction, RelayControlResponse } from './mtls-relay.types';
import { MikrotikTimeoutError, MikrotikUnreachableError } from './mikrotik.errors';
import { redactSensitiveText } from '../../domain/utils/security.utils';

export interface VpsProvisionRouterInput {
  routerId: string;
  vpnUsername: string;
  pppSecret: string;
  vpnIp: string;
  apiPort?: number;
  authorizedCertCNs: string[];
  authorizedCertFingerprints?: string[];
}

export interface VpsProvisionRouterResult {
  routerId: string;
  vpnUsername: string;
  vpnIp: string;
  apiPort: number;
  chapSecretsVerified: boolean;
  registryVerified: boolean;
  relayReloaded: boolean;
  provisionedAt: string;
}

export interface VpsRotatePppSecretInput {
  routerId: string;
  vpnUsername: string;
  newPppSecret: string;
  vpnIp: string;
  terminateExistingSession?: boolean;
}

export interface VpsRotatePppSecretResult {
  routerId: string;
  vpnUsername: string;
  vpnIp: string;
  chapSecretsVerified: boolean;
  sessionTerminated: boolean;
  rotatedAt: string;
}

export interface VpsRevokeRouterInput {
  routerId: string;
  vpnUsername: string;
  removeFromRegistry?: boolean;
}

export interface VpsRevokeRouterResult {
  routerId: string;
  vpnUsername: string;
  sessionTerminated: boolean;
  chapSecretRemoved: boolean;
  registryUpdated: boolean;
  relayReloaded: boolean;
  revokedAt: string;
}

export interface VpsSstpSessionStatus {
  connected: boolean;
  routerId: string;
  vpnUsername: string;
  interfaceName: string | null;
  vpnIp: string | null;
  callingStationId: string | null;
  state: string | null;
  uptime: string | null;
  checkedAt: string;
}

export interface VpsProvisionerHealthDto {
  status: 'ok' | 'degraded';
  chapSecretsPath: string;
  routersRegistryPath: string;
  chapSecretsWritable: boolean;
  routersRegistryWritable: boolean;
  accelCmdReachable: boolean;
  registeredRoutersCount: number;
  checkedAt: string;
}

export interface IVpsProvisioningClient {
  isConfigured(): boolean;
  checkHealth(): Promise<VpsProvisionerHealthDto>;
  provisionRouter(input: VpsProvisionRouterInput): Promise<VpsProvisionRouterResult>;
  rotatePppSecret(input: VpsRotatePppSecretInput): Promise<VpsRotatePppSecretResult>;
  revokeRouter(input: VpsRevokeRouterInput): Promise<VpsRevokeRouterResult>;
  getSessionStatus(routerId: string, vpnUsername: string): Promise<VpsSstpSessionStatus>;
}

/**
 * Client TLS mutuel (mTLS) communiquant avec le plan de contrôle du relais VPS existant (port 8443).
 * Réutilise strictement les mêmes certificats CA / client Fly.io que le transport RouterOS.
 * Fail-closed : aucune simulation ni fallback si le relais n'est pas configuré ou injoignable.
 */
export class MtlsRelayControlClient implements IVpsProvisioningClient {
  constructor(
    private readonly optionsResolver: () => MtlsRelayClientOptions | undefined
  ) {}

  isConfigured(): boolean {
    return Boolean(this.optionsResolver());
  }

  async checkHealth(): Promise<VpsProvisionerHealthDto> {
    return this.sendControlCommand<VpsProvisionerHealthDto>('admin.health', {});
  }

  async provisionRouter(input: VpsProvisionRouterInput): Promise<VpsProvisionRouterResult> {
    return this.sendControlCommand<VpsProvisionRouterResult>('admin.provision_router', {
      routerId: input.routerId,
      vpnUsername: input.vpnUsername,
      pppSecret: input.pppSecret,
      vpnIp: input.vpnIp,
      apiPort: input.apiPort ?? 8728,
      authorizedCertCNs: input.authorizedCertCNs,
      ...(input.authorizedCertFingerprints && input.authorizedCertFingerprints.length > 0
        ? { authorizedCertFingerprints: input.authorizedCertFingerprints }
        : {}),
    });
  }

  async rotatePppSecret(input: VpsRotatePppSecretInput): Promise<VpsRotatePppSecretResult> {
    return this.sendControlCommand<VpsRotatePppSecretResult>('admin.rotate_ppp_secret', {
      routerId: input.routerId,
      vpnUsername: input.vpnUsername,
      newPppSecret: input.newPppSecret,
      vpnIp: input.vpnIp,
      terminateExistingSession: Boolean(input.terminateExistingSession),
    });
  }

  async revokeRouter(input: VpsRevokeRouterInput): Promise<VpsRevokeRouterResult> {
    return this.sendControlCommand<VpsRevokeRouterResult>('admin.revoke_router', {
      routerId: input.routerId,
      vpnUsername: input.vpnUsername,
      removeFromRegistry: Boolean(input.removeFromRegistry),
    });
  }

  async getSessionStatus(routerId: string, vpnUsername: string): Promise<VpsSstpSessionStatus> {
    return this.sendControlCommand<VpsSstpSessionStatus>('admin.session_status', {
      routerId,
      vpnUsername,
    });
  }

  private sendControlCommand<T>(
    action: RelayControlAction,
    payload: Record<string, unknown>
  ): Promise<T> {
    const relayOptions = this.optionsResolver();
    if (!relayOptions) {
      return Promise.reject(
        new MikrotikUnreachableError(
          "Le relais mTLS VPS n'est pas configuré ou activé sur le backend (vérifiez MTLS_RELAY_ENABLED, MTLS_RELAY_HOST et les certificats mTLS)."
        )
      );
    }

    const timeoutMs = relayOptions.defaultTimeoutMs || 10_000;

    return new Promise<T>((resolve, reject) => {
      let settled = false;
      let buffer = Buffer.alloc(0);

      const finish = (err: Error | null, data?: T) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!socket.destroyed) {
          socket.destroy();
        }
        if (err) {
          reject(err);
        } else {
          resolve(data as T);
        }
      };

      const socket = tls.connect(
        {
          host: relayOptions.relayHost,
          port: relayOptions.relayPort,
          ca: relayOptions.ca,
          cert: relayOptions.cert,
          key: relayOptions.key,
          minVersion: 'TLSv1.2',
          rejectUnauthorized: true,
        },
        () => {
          const msg = JSON.stringify({ ...payload, action, protocolVersion: '1.0' }) + '\n';
          socket.write(msg);
        }
      );

      const timer = setTimeout(() => {
        finish(
          new MikrotikTimeoutError(
            `Délai dépassé lors de l'appel de contrôle VPS "${action}" (${relayOptions.relayHost}:${relayOptions.relayPort})`
          )
        );
      }, timeoutMs);

      socket.on('data', (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk]);
        const nl = buffer.indexOf(0x0a);
        if (nl === -1) {
          if (buffer.length > 64 * 1024) {
            finish(
              new MikrotikUnreachableError(
                'Réponse de contrôle VPS trop volumineuse reçue du relais mTLS'
              )
            );
          }
          return;
        }

        const line = buffer.subarray(0, nl).toString('utf8').trim();
        let parsed: RelayControlResponse<T>;
        try {
          parsed = JSON.parse(line) as RelayControlResponse<T>;
        } catch {
          finish(new MikrotikUnreachableError('Réponse JSON invalide reçue du relais mTLS'));
          return;
        }

        if (parsed.status !== 'ok') {
          const safeMsg = redactSensitiveText(
            parsed.message || `Échec de l'opération VPS "${action}"`
          );
          finish(
            new MikrotikUnreachableError(
              `Provisionnement VPS refusé (${parsed.code || 'UNKNOWN'}) : ${safeMsg}`
            )
          );
          return;
        }

        finish(null, parsed.data);
      });

      socket.on('error', (err) => {
        const safeErr = redactSensitiveText(err.message || 'Erreur TLS vers le relais VPS');
        finish(
          new MikrotikUnreachableError(
            `Impossible de joindre le relais mTLS (${relayOptions.relayHost}:${relayOptions.relayPort}) : ${safeErr}`
          )
        );
      });

      socket.on('close', () => {
        if (!settled) {
          finish(
            new MikrotikUnreachableError(
              `Connexion fermée par le relais mTLS avant la réponse à "${action}"`
            )
          );
        }
      });
    });
  }
}
