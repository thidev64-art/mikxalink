import {
  IPointOfSaleRepository,
  IWifiZoneRepository,
  IVendorRepository,
  IAuditLogRepository,
} from '../repositories/interfaces/repository.interfaces';
import { PointOfSaleEntity } from '../domain/types';
import {
  createPointOfSaleSchema,
  updatePointOfSaleSchema,
} from '../domain/schemas/infrastructure.schema';
import { ExecutionContext } from './interfaces/context.interface';
import { ForbiddenError, NotFoundError, BadRequestError } from '../errors/AppError';
import { generateEntityId } from '../domain/utils/id-generator';

export class PointOfSaleService {
  constructor(
    private posRepo: IPointOfSaleRepository,
    private zoneRepo: IWifiZoneRepository,
    private vendorRepo: IVendorRepository,
    private auditLogRepo: IAuditLogRepository
  ) {}

  private requireSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
      throw new ForbiddenError('Seul le Super Admin est autorisé à configurer les points de vente');
    }
  }

  private async validateRelations(zoneId?: string, vendorId?: string | null): Promise<void> {
    if (zoneId) {
      const zone = await this.zoneRepo.findById(zoneId);
      if (!zone) {
        throw new NotFoundError(`Zone Wi-Fi introuvable avec l'identifiant ${zoneId}`);
      }
      if (zone.status !== 'active') {
        throw new BadRequestError(`La zone Wi-Fi "${zone.name}" est inactive`);
      }
    }

    if (vendorId) {
      const vendor = await this.vendorRepo.findById(vendorId);
      if (!vendor) {
        throw new NotFoundError(`Vendeur introuvable avec l'identifiant ${vendorId}`);
      }
      if (vendor.status !== 'active') {
        throw new BadRequestError(`Le vendeur "${vendor.fullName}" est inactif ou suspendu`);
      }
    }
  }

  async createPointOfSale(input: unknown, context: ExecutionContext): Promise<PointOfSaleEntity> {
    this.requireSuperAdmin(context);
    const validated = createPointOfSaleSchema.parse(input);

    await this.validateRelations(validated.zoneId, validated.assignedVendorId);

    const posId = generateEntityId('POS');
    const newPos = await this.posRepo.create(
      {
        ...validated,
        assignedVendorId: validated.assignedVendorId ?? null,
      },
      posId
    );

    await this.auditLogRepo.createLog({
      action: 'point_of_sale.create',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'points_of_sale',
      targetId: newPos.id,
      changes: { after: newPos as unknown as Record<string, unknown> },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return newPos;
  }

  async updatePointOfSale(
    id: string,
    input: unknown,
    context: ExecutionContext
  ): Promise<PointOfSaleEntity> {
    this.requireSuperAdmin(context);
    const validated = updatePointOfSaleSchema.parse(input);

    const existing = await this.posRepo.findById(id);
    if (!existing) {
      throw new NotFoundError(`Point de vente introuvable avec l'identifiant ${id}`);
    }

    await this.validateRelations(validated.zoneId, validated.assignedVendorId);

    const updated = await this.posRepo.update(id, validated);

    await this.auditLogRepo.createLog({
      action: 'point_of_sale.update',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'points_of_sale',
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

  async getPointOfSaleById(id: string, context?: ExecutionContext): Promise<PointOfSaleEntity> {
    const pos = await this.posRepo.findById(id);
    if (!pos) {
      throw new NotFoundError(`Point de vente introuvable avec l'identifiant ${id}`);
    }

    // Si l'acteur est un vendeur, vérifier qu'il est bien assigné à ce point de vente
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
