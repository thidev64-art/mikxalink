import {
  IVendorRepository,
  IPointOfSaleRepository,
  IAuditLogRepository,
} from '../repositories/interfaces/repository.interfaces';
import { VendorEntity } from '../domain/types';
import {
  createVendorSchema,
  updateVendorSchema,
} from '../domain/schemas/infrastructure.schema';
import { ExecutionContext } from './interfaces/context.interface';
import { ForbiddenError, NotFoundError, ConflictError } from '../errors/AppError';
import { generateEntityId } from '../domain/utils/id-generator';

export class VendorService {
  constructor(
    private vendorRepo: IVendorRepository,
    private posRepo: IPointOfSaleRepository,
    private auditLogRepo: IAuditLogRepository
  ) {}

  private requireSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin') {
      throw new ForbiddenError('Seul le Super Admin est autorisé à administrer les vendeurs');
    }
  }

  async createVendor(input: unknown, context: ExecutionContext): Promise<VendorEntity> {
    this.requireSuperAdmin(context);
    const validated = createVendorSchema.parse(input);

    // Contrôle d'unicité de l'identifiant utilisateur Clerk
    const existingByUser = await this.vendorRepo.findByUserId(validated.userId);
    if (existingByUser) {
      throw new ConflictError(
        `Un compte vendeur existe déjà pour l'utilisateur Clerk "${validated.userId}"`
      );
    }

    // Contrôle d'unicité du numéro de téléphone
    const existingByPhone = await this.vendorRepo.findByPhone(validated.phone);
    if (existingByPhone) {
      throw new ConflictError(
        `Un compte vendeur utilise déjà le numéro de téléphone "${validated.phone}"`
      );
    }

    // Vérifier les points de vente spécifiés
    for (const posId of validated.pointOfSaleIds) {
      const pos = await this.posRepo.findById(posId);
      if (!pos) {
        throw new NotFoundError(`Point de vente introuvable avec l'identifiant ${posId}`);
      }
    }

    const vendorId = generateEntityId('VND');
    const newVendor = await this.vendorRepo.create(
      {
        ...validated,
        email: validated.email ?? null,
      },
      vendorId
    );

    // Mettre à jour l'assignation sur les points de vente
    for (const posId of validated.pointOfSaleIds) {
      await this.posRepo.update(posId, { assignedVendorId: newVendor.id });
    }

    await this.auditLogRepo.createLog({
      action: 'vendor.create',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'vendors',
      targetId: newVendor.id,
      changes: { after: newVendor as unknown as Record<string, unknown> },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return newVendor;
  }

  async updateVendor(id: string, input: unknown, context: ExecutionContext): Promise<VendorEntity> {
    this.requireSuperAdmin(context);
    const validated = updateVendorSchema.parse(input);

    const existing = await this.vendorRepo.findById(id);
    if (!existing) {
      throw new NotFoundError(`Vendeur introuvable avec l'identifiant ${id}`);
    }

    if (validated.phone && validated.phone !== existing.phone) {
      const existingByPhone = await this.vendorRepo.findByPhone(validated.phone);
      if (existingByPhone && existingByPhone.id !== id) {
        throw new ConflictError(
          `Un compte vendeur utilise déjà le numéro de téléphone "${validated.phone}"`
        );
      }
    }

    const updated = await this.vendorRepo.update(id, validated);

    await this.auditLogRepo.createLog({
      action: 'vendor.update',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'vendors',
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

  async getVendorById(id: string, context: ExecutionContext): Promise<VendorEntity> {
    const vendor = await this.vendorRepo.findById(id);
    if (!vendor) {
      throw new NotFoundError(`Vendeur introuvable avec l'identifiant ${id}`);
    }

    // Un vendeur ne peut consulter que ses propres informations privées
    if (context.actorRole === 'vendor') {
      const currentVendor = await this.vendorRepo.findByUserId(context.actorId);
      if (!currentVendor || currentVendor.id !== id) {
        throw new ForbiddenError('Accès non autorisé aux données de ce vendeur');
      }
    }

    return vendor;
  }

  async getVendorByUserId(userId: string): Promise<VendorEntity | null> {
    return this.vendorRepo.findByUserId(userId);
  }

  async listAllVendors(context: ExecutionContext): Promise<VendorEntity[]> {
    this.requireSuperAdmin(context);
    return this.vendorRepo.findAll(200);
  }
}
