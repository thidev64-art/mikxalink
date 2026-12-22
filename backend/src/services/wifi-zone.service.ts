import {
  IWifiZoneRepository,
  IAuditLogRepository,
  IPointOfSaleRepository,
  IRouterRepository,
  IPlanRepository,
  ITicketBatchRepository,
  ITicketRepository,
  IOrderRepository,
} from '../repositories/interfaces/repository.interfaces';
import { WifiZoneEntity } from '../domain/types';
import {
  createWifiZoneSchema,
  updateWifiZoneSchema,
  archiveEntitySchema,
} from '../domain/schemas/infrastructure.schema';
import { ExecutionContext } from './interfaces/context.interface';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../errors/AppError';
import { generateEntityId } from '../domain/utils/id-generator';
import { sharedReadCache } from '../domain/utils/memory-ttl-cache';
import {
  ACTIVE_BATCH_STATUSES,
  ACTIVE_ORDER_STATUSES,
  DependencyDetail,
  EntityDependenciesReport,
} from './commercial-relations.helper';

export class WifiZoneService {
  constructor(
    private zoneRepo: IWifiZoneRepository,
    private auditLogRepo: IAuditLogRepository,
    private posRepo?: IPointOfSaleRepository,
    private routerRepo?: IRouterRepository,
    private planRepo?: IPlanRepository,
    private batchRepo?: ITicketBatchRepository,
    private ticketRepo?: ITicketRepository,
    private orderRepo?: IOrderRepository
  ) {}

  private requireSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
      throw new ForbiddenError('Seul le Super Admin est autorisé à gérer les zones Wi-Fi');
    }
  }

  async createZone(input: unknown, context: ExecutionContext): Promise<WifiZoneEntity> {
    this.requireSuperAdmin(context);
    const validated = createWifiZoneSchema.parse(input);
    if (validated.status === 'archived') {
      throw new BadRequestError('Une zone Wi-Fi ne peut pas être créée directement au statut archivé');
    }

    const zoneId = generateEntityId('ZON');
    const newZone = await this.zoneRepo.create(
      {
        ...validated,
        description: validated.description ?? null,
      },
      zoneId
    );

    await this.auditLogRepo.createLog({
      action: 'wifi_zone.create',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'wifi_zones',
      targetId: newZone.id,
      changes: { after: newZone as unknown as Record<string, unknown> },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return newZone;
  }

  async updateZone(id: string, input: unknown, context: ExecutionContext): Promise<WifiZoneEntity> {
    this.requireSuperAdmin(context);
    const validated = updateWifiZoneSchema.parse(input);

    if (validated.status === 'archived') {
      return this.archiveZone(id, { reason: validated.archiveReason ?? undefined }, context);
    }

    const existing = await this.zoneRepo.findById(id);
    if (!existing) {
      throw new NotFoundError(`Zone Wi-Fi introuvable avec l'identifiant ${id}`);
    }

    const updateData: Partial<Omit<WifiZoneEntity, 'id' | 'createdAt'>> = { ...validated };
    if (existing.status === 'archived' && validated.status) {
      updateData.archivedAt = null;
      updateData.archivedBy = null;
      updateData.archiveReason = null;
    }

    const updated = await this.zoneRepo.update(id, updateData);
    // Prix en ligne affichés aux clients : le réglage des frais s'applique tout de suite
    sharedReadCache.invalidate('public:zones:entities');

    await this.auditLogRepo.createLog({
      action: 'wifi_zone.update',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'wifi_zones',
      targetId: id,
      changes: {
        before: existing as unknown as Record<string, unknown>,
        after: updated as unknown as Record<string, unknown>,
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }

  async getDependencies(id: string, context: ExecutionContext): Promise<EntityDependenciesReport> {
    this.requireSuperAdmin(context);
    const zone = await this.zoneRepo.findById(id);
    if (!zone) {
      throw new NotFoundError(`Zone Wi-Fi introuvable avec l'identifiant ${id}`);
    }

    const [posList, allRouters, allPlans, allBatches, allTickets, allOrders] = await Promise.all([
      this.posRepo ? this.posRepo.findByZoneId(id) : Promise.resolve([]),
      this.routerRepo ? this.routerRepo.findAll(1000) : Promise.resolve([]),
      this.planRepo
        ? this.planRepo.findByZoneId
          ? this.planRepo.findByZoneId(id)
          : this.planRepo.findAll(1000).then((items) => items.filter((p) => p.zoneId === id))
        : Promise.resolve([]),
      this.batchRepo ? this.batchRepo.findAll(1000) : Promise.resolve([]),
      this.ticketRepo ? this.ticketRepo.findAll(1000) : Promise.resolve([]),
      this.orderRepo ? this.orderRepo.findAll(1000) : Promise.resolve([]),
    ]);

    const linkedRouters = allRouters.filter(
      (r) => (r.zoneIds || []).includes(id) || (zone.routerIds || []).includes(r.id)
    );
    const activeRouters = linkedRouters.filter((r) => r.status !== 'archived');

    const activePosList = posList.filter((p) => p.status !== 'archived' && p.status !== 'closed');
    const activePlans = allPlans.filter((p) => p.status === 'active');

    const posIdSet = new Set(posList.map((p) => p.id));
    const linkedBatches = allBatches.filter((b) => b.zoneId === id || posIdSet.has(b.pointOfSaleId));
    const batchIdSet = new Set(linkedBatches.map((b) => b.id));
    const activeBatches = linkedBatches.filter((b) => ACTIVE_BATCH_STATUSES.has(b.status));

    const linkedTickets = allTickets.filter(
      (t) =>
        (t.originPointOfSaleId && posIdSet.has(t.originPointOfSaleId)) ||
        (t.batchId && batchIdSet.has(t.batchId))
    );
    const linkedOrders = allOrders.filter((o) => o.zoneId === id);
    const activeOrders = linkedOrders.filter((o) => ACTIVE_ORDER_STATUSES.has(o.status));

    const dependencies: DependencyDetail[] = [
      {
        type: 'points_of_sale',
        label: 'Points de vente rattachés',
        count: posList.length,
        blockingForArchive: activePosList.length > 0,
        blockingForDelete: posList.length > 0,
        items: posList.slice(0, 10).map((p) => ({ id: p.id, name: p.name, status: p.status })),
      },
      {
        type: 'routers',
        label: 'Routeurs MikroTik associés',
        count: linkedRouters.length,
        blockingForArchive: activeRouters.length > 0,
        blockingForDelete: linkedRouters.length > 0,
        items: linkedRouters.slice(0, 10).map((r) => ({ id: r.id, name: r.name, status: r.status })),
      },
      {
        type: 'plans',
        label: 'Forfaits Wi-Fi associés',
        count: allPlans.length,
        blockingForArchive: activePlans.length > 0,
        blockingForDelete: allPlans.length > 0,
        items: allPlans.slice(0, 10).map((p) => ({ id: p.id, name: p.name, status: p.status })),
      },
      {
        type: 'batches',
        label: 'Lots de tickets historiques',
        count: linkedBatches.length,
        blockingForArchive: activeBatches.length > 0,
        blockingForDelete: linkedBatches.length > 0,
        sampleIds: linkedBatches.slice(0, 5).map((b) => b.batchNumber || b.id),
      },
      {
        type: 'tickets',
        label: 'Tickets générés ou distribués',
        count: linkedTickets.length,
        blockingForArchive: false,
        blockingForDelete: linkedTickets.length > 0,
        sampleIds: linkedTickets.slice(0, 5).map((t) => t.id),
      },
      {
        type: 'orders',
        label: 'Commandes clients en ligne',
        count: linkedOrders.length,
        blockingForArchive: activeOrders.length > 0,
        blockingForDelete: linkedOrders.length > 0,
        sampleIds: linkedOrders.slice(0, 5).map((o) => o.orderReference || o.id),
      },
    ];

    const archiveBlockReasons: string[] = [];
    if (activePosList.length > 0) {
      archiveBlockReasons.push(
        `${activePosList.length} point(s) de vente actif(s) appartiennent encore à cette zone (archivez-les ou réaffectez-les d'abord).`
      );
    }
    if (activeRouters.length > 0) {
      archiveBlockReasons.push(
        `${activeRouters.length} routeur(s) MikroTik non archivé(s) sont encore rattachés à cette zone (détachez la zone sur les routeurs concernés).`
      );
    }
    if (activePlans.length > 0) {
      archiveBlockReasons.push(
        `${activePlans.length} forfait(s) actif(s) ciblent encore cette zone.`
      );
    }
    if (activeBatches.length > 0) {
      archiveBlockReasons.push(
        `${activeBatches.length} lot(s) de tickets en cours sont liés à cette zone.`
      );
    }
    if (activeOrders.length > 0) {
      archiveBlockReasons.push(
        `${activeOrders.length} commande(s) client en cours sont liées à cette zone.`
      );
    }

    const deleteBlockReasons: string[] = [];
    if (posList.length > 0) {
      deleteBlockReasons.push(`${posList.length} point(s) de vente référencent encore cette zone.`);
    }
    if (linkedRouters.length > 0) {
      deleteBlockReasons.push(`${linkedRouters.length} routeur(s) MikroTik référencent encore cette zone.`);
    }
    if (allPlans.length > 0) {
      deleteBlockReasons.push(`${allPlans.length} forfait(s) référencent cette zone.`);
    }
    if (linkedBatches.length > 0) {
      deleteBlockReasons.push(`${linkedBatches.length} lot(s) de tickets historiques sont liés à cette zone.`);
    }
    if (linkedTickets.length > 0) {
      deleteBlockReasons.push(`${linkedTickets.length} ticket(s) historiques sont rattachés à cette zone.`);
    }
    if (linkedOrders.length > 0) {
      deleteBlockReasons.push(`${linkedOrders.length} commande(s) client historiques sont rattachées à cette zone.`);
    }

    const hasHistoricalData =
      posList.some((p) => p.status === 'archived' || p.status === 'closed') ||
      allPlans.some((p) => p.status !== 'active') ||
      linkedBatches.length > 0 ||
      linkedTickets.length > 0 ||
      linkedOrders.length > 0;

    const canArchive = archiveBlockReasons.length === 0;
    const canDelete = deleteBlockReasons.length === 0;

    return {
      entityId: zone.id,
      entityType: 'wifi_zone',
      entityName: zone.name,
      currentStatus: zone.status,
      canArchive,
      canDelete,
      hasHistoricalData,
      archiveBlockReasons,
      deleteBlockReasons,
      recommendedAction: canDelete ? 'delete' : canArchive ? 'archive' : 'resolve_dependencies',
      dependencies: dependencies.filter((d) => d.count > 0),
    };
  }

  async archiveZone(
    id: string,
    input: unknown,
    context: ExecutionContext
  ): Promise<WifiZoneEntity> {
    this.requireSuperAdmin(context);
    const parsed = archiveEntitySchema.parse(input || {});
    const existing = await this.zoneRepo.findById(id);
    if (!existing) {
      throw new NotFoundError(`Zone Wi-Fi introuvable avec l'identifiant ${id}`);
    }

    if (existing.status === 'archived') {
      return existing;
    }

    const report = await this.getDependencies(id, context);
    if (!report.canArchive) {
      throw new ConflictError(
        `Impossible d'archiver la zone Wi-Fi "${existing.name}" : ${report.archiveBlockReasons.join(' ')}`
      );
    }

    const now = new Date();
    const updated = await this.zoneRepo.update(id, {
      status: 'archived',
      archivedAt: now,
      archivedBy: context.actorId,
      archiveReason: parsed.reason ?? null,
    });

    await this.auditLogRepo.createLog({
      action: 'wifi_zone.archive',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'wifi_zones',
      targetId: id,
      changes: {
        before: { status: existing.status },
        after: { status: 'archived', reason: parsed.reason ?? null, archivedAt: now.toISOString() },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }

  async deleteZone(id: string, context: ExecutionContext): Promise<{ deleted: true; id: string }> {
    this.requireSuperAdmin(context);
    const existing = await this.zoneRepo.findById(id);
    if (!existing) {
      throw new NotFoundError(`Zone Wi-Fi introuvable avec l'identifiant ${id}`);
    }

    const report = await this.getDependencies(id, context);
    if (!report.canDelete) {
      throw new ConflictError(
        `Suppression physique bloquée pour la zone Wi-Fi "${existing.name}" : ${report.deleteBlockReasons.join(' ')} ${
          report.hasHistoricalData
            ? 'Veuillez utiliser l\'archivage afin de préserver la traçabilité historique.'
            : 'Traitez ou détachez ces dépendances au préalable.'
        }`
      );
    }

    await this.zoneRepo.delete(id);

    await this.auditLogRepo.createLog({
      action: 'wifi_zone.delete',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'wifi_zones',
      targetId: id,
      changes: {
        before: existing as unknown as Record<string, unknown>,
        after: { deleted: true },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return { deleted: true, id };
  }

  async getZoneById(id: string): Promise<WifiZoneEntity> {
    const zone = await this.zoneRepo.findById(id);
    if (!zone) {
      throw new NotFoundError(`Zone Wi-Fi introuvable avec l'identifiant ${id}`);
    }
    return zone;
  }

  async listActiveZones(): Promise<WifiZoneEntity[]> {
    return this.zoneRepo.findActive();
  }

  async listAllZones(context: ExecutionContext): Promise<WifiZoneEntity[]> {
    this.requireSuperAdmin(context);
    return this.zoneRepo.findAll(200);
  }
}
