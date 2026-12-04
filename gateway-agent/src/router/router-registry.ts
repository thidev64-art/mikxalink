import { LocalRouterConfig } from '../types/agent.types';
import { logger } from '../core/agent-logger';

export class RouterRegistry {
  private readonly routers = new Map<string, LocalRouterConfig>();

  constructor(initialRouters?: LocalRouterConfig[]) {
    if (initialRouters) {
      for (const router of initialRouters) {
        this.registerRouter(router);
      }
    }
  }

  registerRouter(config: LocalRouterConfig): void {
    if (!config.routerId || !config.host) {
      throw new Error('routerId et host sont obligatoires pour enregistrer un routeur local');
    }

    const normalizedConfig: LocalRouterConfig = {
      ...config,
      port: config.port || 8728,
      user: config.user || 'admin',
      timeoutMs: config.timeoutMs || 5000,
    };

    this.routers.set(config.routerId, normalizedConfig);
    logger.info(`Routeur local enregistré : "${config.routerId}" (${normalizedConfig.host}:${normalizedConfig.port})`);
  }

  getRouter(routerId: string): LocalRouterConfig | undefined {
    return this.routers.get(routerId);
  }

  hasRouter(routerId: string): boolean {
    return this.routers.has(routerId);
  }

  getAllRouterIds(): string[] {
    return Array.from(this.routers.keys());
  }

  getAllRouters(): LocalRouterConfig[] {
    return Array.from(this.routers.values());
  }

  clear(): void {
    this.routers.clear();
  }
}

