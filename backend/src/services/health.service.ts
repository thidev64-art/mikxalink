import { getFirebaseHealth, FirebaseHealthStatus } from '../config/firebase';
import { getClerkHealth, ClerkHealthStatus } from '../config/clerk';
import { env } from '../config/env';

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
  };
}

export class HealthService {
  public static getHealth(): HealthCheckResponse {
    const memory = process.memoryUsage();
    const dbHealth = getFirebaseHealth();
    const authHealth = getClerkHealth();

    // Le statut global est 'ok' si le serveur tourne, mais 'degraded' si un des services externes n'est pas configuré
    const isDegraded = dbHealth.status !== 'connected' || authHealth.status !== 'ready';
    const effectiveEnvironment = env.APP_ENV || env.NODE_ENV;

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
      },
    };
  }
}
