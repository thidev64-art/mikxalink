import { getFirebaseHealth, FirebaseHealthStatus } from '../config/firebase';
import { getClerkHealth, ClerkHealthStatus } from '../config/clerk';
import { env } from '../config/env';

export interface MtlsRelayHealthStatus {
  status: 'configured' | 'disabled' | 'incomplete';
  enabled: boolean;
  host: string;
  port: number;
  certsConfigured: boolean;
}

export interface HealthCheckResponse {
  status: 'ok' | 'degraded';
  version: string;
  timestamp: string;
  uptimeSeconds: number;
  environment: string;
  system: {
    nodeVersion: string;
    memoryUsageMB: number;
    platform: string;
  };
  services: {
    database: FirebaseHealthStatus;
    auth: ClerkHealthStatus;
    mtlsRelay: MtlsRelayHealthStatus;
  };
}

export class HealthService {
  public static getMtlsRelayHealth(): MtlsRelayHealthStatus {
    const rawEnabled = process.env.MTLS_RELAY_ENABLED;
    const enabled =
      rawEnabled !== undefined
        ? rawEnabled.trim().toLowerCase() === 'true'
        : Boolean(env.MTLS_RELAY_ENABLED);
    const host = (process.env.MTLS_RELAY_HOST || env.MTLS_RELAY_HOST || 'vpn.tikwifi.com').trim();
    const parsedPort = Number(process.env.MTLS_RELAY_PORT || env.MTLS_RELAY_PORT || 8443);
    const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 8443;
    const certsConfigured = Boolean(
      (process.env.MTLS_RELAY_CA_CERT || env.MTLS_RELAY_CA_CERT || '').trim() &&
        (process.env.MTLS_RELAY_CLIENT_CERT || env.MTLS_RELAY_CLIENT_CERT || '').trim() &&
        (process.env.MTLS_RELAY_CLIENT_KEY || env.MTLS_RELAY_CLIENT_KEY || '').trim()
    );

    const status: MtlsRelayHealthStatus['status'] = !enabled
      ? 'disabled'
      : certsConfigured
        ? 'configured'
        : 'incomplete';

    return {
      status,
      enabled,
      host,
      port,
      certsConfigured,
    };
  }

  public static getHealth(): HealthCheckResponse {
    const memory = process.memoryUsage();
    const dbHealth = getFirebaseHealth();
    const authHealth = getClerkHealth();
    const mtlsRelay = HealthService.getMtlsRelayHealth();

    // Le statut global est 'ok' si le serveur tourne, mais 'degraded' si un des services externes n'est pas configuré
    const isDegraded = dbHealth.status !== 'connected' || authHealth.status !== 'ready';
    const effectiveEnvironment = process.env.APP_ENV || env.APP_ENV || process.env.NODE_ENV || env.NODE_ENV;

    return {
      status: isDegraded ? 'degraded' : 'ok',
      version: '1.0.0',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      environment: effectiveEnvironment,
      system: {
        nodeVersion: process.version,
        memoryUsageMB: Math.round((memory.heapUsed / 1024 / 1024) * 100) / 100,
        platform: process.platform,
      },
      services: {
        database: dbHealth,
        auth: authHealth,
        mtlsRelay,
      },
    };
  }
}
