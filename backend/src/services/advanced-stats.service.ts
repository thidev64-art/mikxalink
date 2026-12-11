import { ExecutionContext } from './interfaces/context.interface';
import { ForbiddenError } from '../errors/AppError';
import { sharedReadCache, resolveReadCacheTtlMs } from '../domain/utils/memory-ttl-cache';
import {
  AdvancedStats,
  StatsBatch,
  StatsOrder,
  StatsPeriod,
  StatsSale,
  computeAdvancedStats,
} from '../domain/utils/advanced-stats';

/**
 * Statistiques avancées (super admin et admin).
 * Quota Firestore : seules les ventes et commandes des 180 derniers jours sont lues, une fois par quart
 * d'heure au plus pour tout le monde ; chaque affichage ensuite est calculé en mémoire.
 */
const RAW_CACHE_TTL_MS = 15 * 60 * 1000;
const HISTORY_DAYS = 180;
const MAX_DOCS = 20_000;

interface Repo<T> {
  findAll(limit?: number): Promise<T[]>;
  findWhere?(field: string, op: any, value: unknown, limit?: number): Promise<T[]>;
}

export interface AdvancedStatsRepos {
  saleRepo: Repo<any>;
  orderRepo: Repo<any>;
  batchRepo: Repo<any>;
  routerRepo: Repo<any>;
  zoneRepo: Repo<any>;
  vendorRepo: Repo<any>;
  planRepo: Repo<any>;
  pointOfSaleRepo: Repo<any>;
}

async function loadSince<T extends { createdAt: Date }>(repo: Repo<T>, since: Date): Promise<T[]> {
  if (typeof repo.findWhere === 'function') return repo.findWhere('createdAt', '>=', since, MAX_DOCS);
  return (await repo.findAll(MAX_DOCS)).filter((x) => new Date(x.createdAt).getTime() >= since.getTime());
}

export class AdvancedStatsService {
  constructor(private readonly repos: AdvancedStatsRepos, private readonly now: () => Date = () => new Date()) {}

  private async loadRaw() {
    return sharedReadCache.getOrLoad('stats:advanced:raw', resolveReadCacheTtlMs(RAW_CACHE_TTL_MS), async () => {
      const since = new Date(this.now().getTime() - HISTORY_DAYS * 86_400_000);
      const r = this.repos;
      const [sales, orders, batches, routers, zones, vendors, plans, pos] = await Promise.all([
        loadSince(r.saleRepo, since),
        loadSince(r.orderRepo, since),
        r.batchRepo.findAll(5000),
        r.routerRepo.findAll(500),
        r.zoneRepo.findAll(500),
        r.vendorRepo.findAll(2000),
        r.planRepo.findAll(1000),
        r.pointOfSaleRepo.findAll(2000),
      ]);
      return {
        sales: sales.map(
          (s: any): StatsSale => ({
            id: s.id,
            saleType: s.saleType,
            batchId: s.batchId ?? null,
            ticketId: s.ticketId ?? null,
            paymentId: s.paymentId ?? null,
            nominalAmountXOF: s.nominalAmountXOF,
            createdAt: s.createdAt,
          })
        ),
        orders: orders
          .filter((o: any) => o.ticketId || o.paymentId)
          .map(
            (o: any): StatsOrder => ({
              id: o.id,
              planId: o.planId,
              planName: o.planSnapshot?.planName ?? o.planSnapshot?.name ?? null,
              routerId: o.routerId,
              zoneId: o.zoneId,
              ticketId: o.ticketId ?? null,
              paymentId: o.paymentId ?? null,
            })
          ),
        batches: batches.map(
          (b: any): StatsBatch => ({
            id: b.id,
            planId: b.planId,
            planName: b.planSnapshot?.planName ?? b.planSnapshot?.name ?? null,
            zoneId: b.zoneId ?? null,
            targetRouterId: b.targetRouterId ?? null,
            assignedVendorId: b.assignedVendorId ?? null,
            pointOfSaleId: b.pointOfSaleId ?? null,
          })
        ),
        lookups: {
          plans: new Map<string, string>(plans.map((p: any) => [p.id, p.name])),
          routers: new Map<string, { name: string; zoneIds: string[] }>(
            routers.map((x: any) => [x.id, { name: x.name, zoneIds: x.zoneIds || [] }])
          ),
          zones: new Map<string, string>(zones.map((z: any) => [z.id, z.name])),
          vendors: new Map<string, string>(
            vendors.map((v: any) => [v.id, v.businessName ? `${v.fullName} (${v.businessName})` : v.fullName])
          ),
          pointsOfSale: new Map<string, { zoneId: string | null; vendorId: string | null }>(
            pos.map((p: any) => [p.id, { zoneId: p.zoneId ?? null, vendorId: p.assignedVendorId ?? null }])
          ),
        },
        zonesList: zones.map((z: any) => ({ id: z.id as string, name: z.name as string })),
        loadedAt: this.now().toISOString(),
      };
    });
  }

  async getStats(
    context: ExecutionContext,
    options: { period: StatsPeriod; tzOffsetMinutes: number; zoneId?: string | null }
  ): Promise<AdvancedStats & { zones: Array<{ id: string; name: string }>; dataLoadedAt: string }> {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
      throw new ForbiddenError('Statistiques réservées aux administrateurs.');
    }
    const raw = await this.loadRaw();
    const stats = computeAdvancedStats({
      period: options.period,
      now: this.now(),
      tzOffsetMinutes: options.tzOffsetMinutes,
      sales: raw.sales,
      batches: raw.batches,
      orders: raw.orders,
      lookups: raw.lookups,
      zoneId: options.zoneId || null,
    });
    return { ...stats, zones: raw.zonesList, dataLoadedAt: raw.loadedAt };
  }
}
