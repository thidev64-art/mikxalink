import {
  IPointOfSaleRepository,
  IWifiZoneRepository,
  IVendorRepository,
  IAuditLogRepository,
  IUniqueLockRepository,
  ITransactionRunner,
  ITicketBatchRepository,
  ITicketRepository,
  ISaleRepository,
  TransactionContext,
} from '../repositories/interfaces/repository.interfaces';
import { CommercialAssignmentHistoryEntry, PointOfSaleEntity } from '../domain/types';
import {
  createPointOfSaleSchema,
  updatePointOfSaleSchema,
  assignVendorToPosSchema,
  replaceVendorOnPosSchema,
  unassignVendorFromPosSchema,
  archiveEntitySchema,
} from '../domain/schemas/infrastructure.schema';
import { ExecutionContext } from './interfaces/context.interface';
import { ForbiddenError, NotFoundError, BadRequestError, ConflictError } from '../errors/AppError';
import { generateEntityId } from '../domain/utils/id-generator';
import {
  ACTIVE_BATCH_STATUSES,
  DependencyDetail,
  EntityDependenciesReport,
  executeVendorPosAssignment,
} from './commercial-relations.helper';

export class PointOfSaleService {
  constructor(
    private posRepo: IPointOfSaleRepository,
    private zoneRepo: IWifiZoneRepository,
    private vendorRepo: IVendorRepository,
    private auditLogRepo: IAuditLogRepository,
    private uniqueLockRepo?: IUniqueLockRepository,
    private txRunner?: ITransactionRunner,
    private batchRepo?: ITicketBatchRepository,
    private ticketRepo?: ITicketRepository,
    private saleRepo?: ISaleRepository
  ) {}

  private requireSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
      throw new ForbiddenError('Seul le Super Admin est autorisé à configurer les points de vente');
    }
  }

  async createPointOfSale(input: unknown, context: ExecutionContext): Promise<PointOfSaleEntity> {
    this.requireSuperAdmin(context);
    const validated = createPointOfSaleSchema.parse(input);

    if (validated.status === 'archived') {
      throw new BadRequestError('Un point de vente ne peut pas être créé directement au statut archivé');
    }

    const posId = generateEntityId('POS');

    const runCreate = async (tx?: TransactionContext): Promise<PointOfSaleEntity> => {
      // 1. LECTURES PRÉALABLES STRICTES
      const zone = await this.zoneRepo.findById(validated.zoneId, tx);
      if (!zone) {
        throw new NotFoundError(`Zone Wi-Fi introuvable avec l'identifiant ${validated.zoneId}`);
      }
      if (zone.status !== 'active') {
        throw new BadRequestError(`La zone Wi-Fi "${zone.name}" est inactive ou archivée`);
      }

      const vendorId = validated.assignedVendorId ?? null;
      const vendor = vendorId ? await this.vendorRepo.findById(vendorId, tx) : null;
      if (vendorId && !vendor) {
        throw new NotFoundError(`Vendeur introuvable avec l'identifiant ${vendorId}`);
      }
      if (vendor && vendor.status !== 'active') {
        throw new BadRequestError(`Le vendeur "${vendor.fullName}" est inactif, suspendu ou archivé`);
      }

      if (vendorId && vendor) {
        const lockOwner = this.uniqueLockRepo
          ? await this.uniqueLockRepo.getLockOwner('vendor_pos_assignment', vendorId, tx)
          : null;
        if (lockOwner && lockOwner !== posId) {
          throw new ConflictError(
            `Le vendeur "${vendor.fullName}" est déjà affecté à un autre point de vente (${lockOwner}). Un vendeur ne peut gérer qu'un seul point de vente à la fois.`
          );
        }

        const existingForVendor = await this.posRepo.findByVendorId(vendorId, tx);
        if (existingForVendor.length > 0) {
          throw new ConflictError(
            `Le vendeur "${vendor.fullName}" est déjà affecté au point de vente "${existingForVendor[0].name}" (${existingForVendor[0].id}).`
          );
        }

        if ((vendor.pointOfSaleIds || []).length > 0) {
          throw new ConflictError(
            `Le vendeur "${vendor.fullName}" est déjà rattaché au point de vente ${vendor.pointOfSaleIds[0]}.`
          );
        }
      }

      // 2. ÉCRITURES ATOMIQUES
      const now = new Date();
      const initialHistory: CommercialAssignmentHistoryEntry[] =
        vendorId && vendor
          ? [
              {
                vendorId,
                vendorName: vendor.fullName,
                pointOfSaleId: posId,
                pointOfSaleName: validated.name,
                action: 'assigned',
                previousVendorId: null,
                previousVendorName: null,
                reason: 'Affectation lors de la création du point de vente',
                actorId: context.actorId,
                changedAt: now,
              },
            ]
          : [];

      if (vendorId && vendor && this.uniqueLockRepo) {
        await this.uniqueLockRepo.writeLock('vendor_pos_assignment', vendorId, posId, tx);
      }

      const newPos = await this.posRepo.create(
        {
          ...validated,
          assignedVendorId: vendorId,
          ...(initialHistory.length > 0 ? { assignmentHistory: initialHistory } : {}),
        },
        posId,
        tx
      );

      if (vendorId && vendor) {
        await this.vendorRepo.update(
          vendor.id,
          {
            pointOfSaleIds: [newPos.id],
            assignedPointOfSaleId: newPos.id,
            assignmentHistory: [...(vendor.assignmentHistory || []), initialHistory[0]],
          },
          tx,
          vendor
        );
      }

      await this.auditLogRepo.createLog(
        {
          action: 'point_of_sale.create',
          actorId: context.actorId,
          actorRole: context.actorRole,
          targetEntity: 'points_of_sale',
          targetId: newPos.id,
          changes: { after: newPos as unknown as Record<string, unknown> },
          ipAddress: context.ipAddress ?? null,
          userAgent: context.userAgent ?? null,
        },
        tx
      );

      return newPos;
    };

    if (this.txRunner) {
      return this.txRunner.runTransaction((tx) => runCreate(tx));
    }
    return runCreate();
  }

  async updatePointOfSale(
    id: string,
    input: unknown,
    context: ExecutionContext
  ): Promise<PointOfSaleEntity> {
    this.requireSuperAdmin(context);
    const validated = updatePointOfSaleSchema.parse(input);

    if (validated.status === 'archived') {
      return this.archivePointOfSale(id, { reason: validated.archiveReason ?? undefined }, context);
    }

    const existing = await this.posRepo.findById(id);
    if (!existing) {
      throw new NotFoundError(`Point de vente introuvable avec l'identifiant ${id}`);
    }

    if (validated.zoneId) {
      const zone = await this.zoneRepo.findById(validated.zoneId);
      if (!zone) {
        throw new NotFoundError(`Zone Wi-Fi introuvable avec l'identifiant ${validated.zoneId}`);
      }
      if (zone.status !== 'active') {
        throw new BadRequestError(`La zone Wi-Fi "${zone.name}" est inactive ou archivée`);
      }
    }

    const { assignedVendorId: requestedVendorId, ...otherFields } = validated;
    const hasOtherUpdates = Object.keys(otherFields).length > 0;

    if (existing.status === 'archived' && otherFields.status && otherFields.status !== 'archived') {
      (otherFields as any).archivedAt = null;
      (otherFields as any).archivedBy = null;
      (otherFields as any).archiveReason = null;
    }

    let currentPos = existing;
    if (hasOtherUpdates) {
      currentPos = await this.posRepo.update(id, otherFields);
      await this.auditLogRepo.createLog({
        action: 'point_of_sale.update',
        actorId: context.actorId,
        actorRole: context.actorRole,
        targetEntity: 'points_of_sale',
        targetId: id,
        changes: {
          before: existing as unknown as Record<string, unknown>,
          after: currentPos as unknown as Record<string, unknown>,
        },
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });
    }

    if (requestedVendorId !== undefined && requestedVendorId !== currentPos.assignedVendorId) {
      if (requestedVendorId === null) {
        const result = await executeVendorPosAssignment({
          mode: 'unassign',
          pointOfSaleId: id,
          vendorId: null,
          reason: 'Retrait via mise à jour du point de vente',
          context,
          posRepo: this.posRepo,
          vendorRepo: this.vendorRepo,
          auditLogRepo: this.auditLogRepo,
          uniqueLockRepo: this.uniqueLockRepo,
          txRunner: this.txRunner,
        });
        currentPos = result.pointOfSale;
      } else {
        const result = await executeVendorPosAssignment({
          mode: 'assign',
          pointOfSaleId: id,
          vendorId: requestedVendorId,
          reason: 'Affectation via mise à jour du point de vente',
          context,
          posRepo: this.posRepo,
          vendorRepo: this.vendorRepo,
          auditLogRepo: this.auditLogRepo,
          uniqueLockRepo: this.uniqueLockRepo,
          txRunner: this.txRunner,
        });
        currentPos = result.pointOfSale;
      }
    }

    return currentPos;
  }

  /**
   * Affecte un vendeur disponible à un point de vente libre (échoue en 409 si déjà occupé).
   */
  async assignVendor(
    posId: string,
    input: unknown,
    context: ExecutionContext
  ): Promise<PointOfSaleEntity> {
    this.requireSuperAdmin(context);
    const { vendorId, reason } = assignVendorToPosSchema.parse(input);
    const result = await executeVendorPosAssignment({
      mode: 'assign',
      pointOfSaleId: posId,
      vendorId,
      reason: reason ?? null,
      context,
      posRepo: this.posRepo,
      vendorRepo: this.vendorRepo,
      auditLogRepo: this.auditLogRepo,
      uniqueLockRepo: this.uniqueLockRepo,
      txRunner: this.txRunner,
    });
    return result.pointOfSale;
  }

  /**
   * Remplace le vendeur d'un point de vente par un autre vendeur disponible en conservant l'historique.
   */
  async replaceVendor(
    posId: string,
    input: unknown,
    context: ExecutionContext
  ): Promise<PointOfSaleEntity> {
    this.requireSuperAdmin(context);
    const { vendorId, reason } = replaceVendorOnPosSchema.parse(input);
    const result = await executeVendorPosAssignment({
      mode: 'replace',
      pointOfSaleId: posId,
      vendorId,
      reason: reason ?? null,
      context,
      posRepo: this.posRepo,
      vendorRepo: this.vendorRepo,
      auditLogRepo: this.auditLogRepo,
      uniqueLockRepo: this.uniqueLockRepo,
      txRunner: this.txRunner,
    });
    return result.pointOfSale;
  }

  /**
   * Retire l'affectation actuelle du vendeur d'un point de vente tout en conservant l'historique.
   */
  async unassignVendor(
    posId: string,
    input: unknown,
    context: ExecutionContext
  ): Promise<PointOfSaleEntity> {
    this.requireSuperAdmin(context);
    const { reason } = unassignVendorFromPosSchema.parse(input || {});
    const result = await executeVendorPosAssignment({
      mode: 'unassign',
      pointOfSaleId: posId,
      vendorId: null,
      reason: reason ?? null,
      context,
      posRepo: this.posRepo,
      vendorRepo: this.vendorRepo,
      auditLogRepo: this.auditLogRepo,
      uniqueLockRepo: this.uniqueLockRepo,
      txRunner: this.txRunner,
    });
    return result.pointOfSale;
  }

  async getDependencies(id: string, context: ExecutionContext): Promise<EntityDependenciesReport> {
    this.requireSuperAdmin(context);
    const pos = await this.posRepo.findById(id);
    if (!pos) {
      throw new NotFoundError(`Point de vente introuvable avec l'identifiant ${id}`);
    }

    const [assignedVendor, batches, tickets, allSales] = await Promise.all([
      pos.assignedVendorId ? this.vendorRepo.findById(pos.assignedVendorId) : Promise.resolve(null),
      this.batchRepo ? this.batchRepo.findByPointOfSaleId(id) : Promise.resolve([]),
      this.ticketRepo ? this.ticketRepo.findByOriginPointOfSaleId(id, 1000) : Promise.resolve([]),
      this.saleRepo ? this.saleRepo.findAll(1000) : Promise.resolve([]),
    ]);

    const linkedSales = allSales.filter((s) => s.pointOfSaleId === id);
    const activeBatches = batches.filter((b) => ACTIVE_BATCH_STATUSES.has(b.status));

    const dependencies: DependencyDetail[] = [
      {
        type: 'assigned_vendor',
        label: 'Vendeur actuellement affecté',
        count: pos.assignedVendorId ? 1 : 0,
        blockingForArchive: false, // Détaché proprement lors de l'archivage avec historique conservé
        blockingForDelete: Boolean(pos.assignedVendorId),
        items: pos.assignedVendorId
          ? [
              {
                id: pos.assignedVendorId,
                name: assignedVendor?.fullName || pos.assignedVendorId,
                status: assignedVendor?.status,
              },
            ]
          : [],
      },
      {
        type: 'batches',
        label: 'Lots de tickets',
        count: batches.length,
        blockingForArchive: activeBatches.length > 0,
        blockingForDelete: batches.length > 0,
        items: batches.slice(0, 10).map((b) => ({
          id: b.id,
          name: b.batchNumber,
          status: b.status,
        })),
      },
      {
        type: 'tickets',
        label: 'Tickets rattachés à ce point de vente',
        count: tickets.length,
        blockingForArchive: false,
        blockingForDelete: tickets.length > 0,
        sampleIds: tickets.slice(0, 5).map((t) => t.id),
      },
      {
        type: 'sales',
        label: 'Ventes enregistrées',
        count: linkedSales.length,
        blockingForArchive: false,
        blockingForDelete: linkedSales.length > 0,
        sampleIds: linkedSales.slice(0, 5).map((s) => s.saleNumber || s.id),
      },
    ];

    const archiveBlockReasons: string[] = [];
    if (activeBatches.length > 0) {
      archiveBlockReasons.push(
        `${activeBatches.length} lot(s) de tickets sont encore en cours (statut : ${activeBatches
          .map((b) => b.status)
          .filter((v, i, a) => a.indexOf(v) === i)
          .join(', ')}). Soldez ou annulez ces lots avant d'archiver.`
      );
    }

    const deleteBlockReasons: string[] = [];
    if (pos.assignedVendorId) {
      deleteBlockReasons.push(
        `Le vendeur "${assignedVendor?.fullName || pos.assignedVendorId}" est encore affecté à ce point de vente (retirez-le d'abord).`
      );
    }
    if (batches.length > 0) {
      deleteBlockReasons.push(`${batches.length} lot(s) de tickets historiques sont liés à ce point de vente.`);
    }
    if (tickets.length > 0) {
      deleteBlockReasons.push(`${tickets.length} ticket(s) historiques proviennent de ce point de vente.`);
    }
    if (linkedSales.length > 0) {
      deleteBlockReasons.push(`${linkedSales.length} vente(s) financières sont rattachées à ce point de vente.`);
    }

    const hasHistoricalData =
      batches.length > 0 ||
      tickets.length > 0 ||
      linkedSales.length > 0 ||
      (pos.assignmentHistory?.length || 0) > 0;

    const canArchive = archiveBlockReasons.length === 0;
    const canDelete = deleteBlockReasons.length === 0;

    return {
      entityId: pos.id,
      entityType: 'point_of_sale',
      entityName: pos.name,
      currentStatus: pos.status,
      canArchive,
      canDelete,
      hasHistoricalData,
      archiveBlockReasons,
      deleteBlockReasons,
      recommendedAction: canDelete ? 'delete' : canArchive ? 'archive' : 'resolve_dependencies',
      dependencies: dependencies.filter((d) => d.count > 0),
    };
  }

  /**
   * Archive logiquement un point de vente (détache proprement l'éventuel vendeur en conservant l'historique).
   */
  async archivePointOfSale(
    id: string,
    input: unknown,
    context: ExecutionContext
  ): Promise<PointOfSaleEntity> {
    this.requireSuperAdmin(context);
    const parsed = archiveEntitySchema.parse(input || {});
    const existing = await this.posRepo.findById(id);
    if (!existing) {
      throw new NotFoundError(`Point de vente introuvable avec l'identifiant ${id}`);
    }

    if (existing.status === 'archived') {
      return existing;
    }

    const report = await this.getDependencies(id, context);
    if (!report.canArchive) {
      throw new ConflictError(
        `Impossible d'archiver le point de vente "${existing.name}" : ${report.archiveBlockReasons.join(' ')}`
      );
    }

    // Si un vendeur est encore affecté, le détacher proprement avec historique conservé
    if (existing.assignedVendorId) {
      await executeVendorPosAssignment({
        mode: 'unassign',
        pointOfSaleId: id,
        vendorId: null,
        reason: parsed.reason || 'Archivage du point de vente',
        context,
        posRepo: this.posRepo,
        vendorRepo: this.vendorRepo,
        auditLogRepo: this.auditLogRepo,
        uniqueLockRepo: this.uniqueLockRepo,
        txRunner: this.txRunner,
      });
    }

    const now = new Date();
    const updated = await this.posRepo.update(id, {
      status: 'archived',
      archivedAt: now,
      archivedBy: context.actorId,
      archiveReason: parsed.reason ?? null,
    });

    await this.auditLogRepo.createLog({
      action: 'point_of_sale.archive',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'points_of_sale',
      targetId: id,
      changes: {
        before: { status: existing.status, assignedVendorId: existing.assignedVendorId },
        after: { status: 'archived', reason: parsed.reason ?? null, archivedAt: now.toISOString() },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }

  /**
   * Supprime physiquement un point de vente uniquement s'il n'a aucune dépendance active ni historique.
   */
  async deletePointOfSale(
    id: string,
    context: ExecutionContext
  ): Promise<{ deleted: true; id: string }> {
    this.requireSuperAdmin(context);
    const existing = await this.posRepo.findById(id);
    if (!existing) {
      throw new NotFoundError(`Point de vente introuvable avec l'identifiant ${id}`);
    }

    const report = await this.getDependencies(id, context);
    if (!report.canDelete) {
      throw new ConflictError(
        `Suppression physique bloquée pour le point de vente "${existing.name}" : ${report.deleteBlockReasons.join(' ')} ${
          report.hasHistoricalData
            ? 'Utilisez l\'archivage afin de préserver les lots, tickets et ventes historiques.'
            : 'Retirez d\'abord le vendeur affecté.'
        }`
      );
    }

    await this.posRepo.delete(id);

    await this.auditLogRepo.createLog({
      action: 'point_of_sale.delete',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'points_of_sale',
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

  async getPointOfSaleById(id: string, context?: ExecutionContext): Promise<PointOfSaleEntity> {
    const pos = await this.posRepo.findById(id);
    if (!pos) {
      throw new NotFoundError(`Point de vente introuvable avec l'identifiant ${id}`);
    }

    if (context && context.actorRole === 'vendor') {
      const vendor = await this.vendorRepo.findByUserId(context.actorId);
      if (!vendor || pos.assignedVendorId !== vendor.id) {
        throw new ForbiddenError('Accès non autorisé aux données de ce point de vente');
      }
    }

    return pos;
  }

  async listPointsOfSaleByZone(zoneId: string, context?: ExecutionContext): Promise<PointOfSaleEntity[]> {
    const list = await this.posRepo.findByZoneId(zoneId);
    if (context && context.actorRole === 'vendor') {
      const currentVendor = await this.vendorRepo.findByUserId(context.actorId);
      if (!currentVendor) {
        return [];
      }
      return list.filter((p) => p.assignedVendorId === currentVendor.id);
    }
    return list;
  }

  async listPointsOfSaleForVendor(vendorId: string, context: ExecutionContext): Promise<PointOfSaleEntity[]> {
    if (context.actorRole === 'vendor') {
      const currentVendor = await this.vendorRepo.findByUserId(context.actorId);
      if (!currentVendor || currentVendor.id !== vendorId) {
        throw new ForbiddenError('Un vendeur ne peut consulter que ses propres points de vente');
      }
    }
    return this.posRepo.findByVendorId(vendorId);
  }

  async listAllPointsOfSale(context: ExecutionContext): Promise<PointOfSaleEntity[]> {
    this.requireSuperAdmin(context);
    return this.posRepo.findAll(200);
  }
}
