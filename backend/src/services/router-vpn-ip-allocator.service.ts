import {
  IRouterRepository,
  IUniqueLockRepository,
} from '../repositories/interfaces/repository.interfaces';
import { ConflictError } from '../errors/AppError';

export interface VpnIpAllocationResult {
  vpnIp: string;
  vpnUsername: string;
}

export interface RouterVpnIpAllocatorOptions {
  /** Premier troisième octet autorisé dans 10.200.X.Y (défaut : 1 -> 10.200.1.x) */
  startThirdOctet?: number;
  /** Dernier troisième octet autorisé (défaut : 99 -> évite 10.200.100.x réservé au pool dynamique accel-ppp) */
  endThirdOctet?: number;
  /** Premier quatrième octet dans 10.200.1.Y (défaut : 20, préserve .1-.19 pour passerelle et tunnels historiques) */
  startFourthOctet?: number;
}

/**
 * Allocateur atomique d'adresses IP VPN statiques uniques dans 10.200.1.20 .. 10.200.99.254.
 * Protège contre toute collision concurrente via `uniqueLockRepo` (`router_vpn_ip`) et exclut
 * systématiquement la passerelle 10.200.0.1 et la plage dynamique 10.200.100.x d'ACCEL-PPP.
 */
export class RouterVpnIpAllocatorService {
  private readonly startThird: number;
  private readonly endThird: number;
  private readonly startFourth: number;

  constructor(
    private readonly routerRepo: IRouterRepository,
    private readonly uniqueLockRepo?: IUniqueLockRepository,
    options?: RouterVpnIpAllocatorOptions
  ) {
    this.startThird = Math.max(1, Math.min(99, options?.startThirdOctet ?? 1));
    this.endThird = Math.max(this.startThird, Math.min(99, options?.endThirdOctet ?? 99));
    this.startFourth = Math.max(2, Math.min(250, options?.startFourthOctet ?? 20));
  }

  /**
   * Construit un identifiant PPP unique conforme à `^[a-z0-9][a-z0-9_-]{2,63}$`
   * à partir du `routerId` exact (ex: `RTR-8f3a12bc...` -> `rtr-8f3a12bc...`).
   */
  static buildVpnUsername(routerId: string): string {
    const normalized = routerId
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');
    if (normalized.length < 3) {
      throw new Error(`Impossible de dériver un vpnUsername valide depuis "${routerId}"`);
    }
    return normalized.slice(0, 64);
  }

  async allocateForRouter(routerId: string): Promise<VpnIpAllocationResult> {
    const vpnUsername = RouterVpnIpAllocatorService.buildVpnUsername(routerId);
    const existingRouters = await this.routerRepo.findAll(1000);

    const usedIps = new Set<string>();
    for (const r of existingRouters) {
      if (r.status === 'archived') continue;
      if (r.ipAddress) usedIps.add(r.ipAddress.trim());
      if (r.vpnIp) usedIps.add(r.vpnIp.trim());
    }

    for (let third = this.startThird; third <= this.endThird; third++) {
      const firstFourth = third === this.startThird ? this.startFourth : 2;
      for (let fourth = firstFourth; fourth <= 254; fourth++) {
        const candidateIp = `10.200.${third}.${fourth}`;
        if (usedIps.has(candidateIp)) continue;

        if (this.uniqueLockRepo) {
          const locked = await this.uniqueLockRepo.acquireLock(
            'router_vpn_ip',
            candidateIp,
            routerId
          );
          if (!locked) {
            continue;
          }
        }

        return {
          vpnIp: candidateIp,
          vpnUsername,
        };
      }
    }

    throw new ConflictError(
      'Aucune adresse VPN statique disponible dans la plage 10.200.1.10 - 10.200.99.254'
    );
  }

  async releaseVpnIp(vpnIp: string, routerId: string): Promise<void> {
    if (!this.uniqueLockRepo || !vpnIp) return;
    try {
      await this.uniqueLockRepo.releaseLock('router_vpn_ip', vpnIp.trim(), routerId);
    } catch {
      // Non bloquant lors d'un nettoyage défensif
    }
  }
}
