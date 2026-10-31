import {
  IVendorRepository,
  IPointOfSaleRepository,
  IAuditLogRepository,
  IUniqueLockRepository,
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
    private auditLogRepo: IAuditLogRepository,
    private uniqueLockRepo?: IUniqueLockRepository
  ) {}

  private requireSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
      throw new ForbiddenError('Seul le Super Admin est autorisé à administrer les vendeurs');
    }
  }

  async createVendor(input: unknown, context: ExecutionContext): Promise<VendorEntity> {
    this.requireSuperAdmin(context);
    const validated = createVendorSchema.parse(input);

    const vendorId = generateEntityId('VND');

    // Réservation transactionnelle des verrous d'unicité (téléphone et Clerk userId)
    if (this.uniqueLockRepo) {
      const phoneLock = await this.uniqueLockRepo.acquireLock('vendor_phone', validated.phone, vendorId);
      if (!phoneLock) {
        throw new ConflictError(
          `Un compte vendeur utilise déjà le numéro de téléphone "${validated.phone}"`
        );
      }

      const userLock = await this.uniqueLockRepo.acquireLock('vendor_user_id', validated.userId, vendorId);
      if (!userLock) {
        await this.uniqueLockRepo.releaseLock('vendor_phone', validated.phone);
        throw new ConflictError(
          `Un compte vendeur existe déjà pour l'utilisateur Clerk "${validated.userId}"`
        );
      }
    }

    // Contrôle supplémentaire sur la base existante
    const existingByUser = await this.vendorRepo.findByUserId(validated.userId);
    if (existingByUser) {
      if (this.uniqueLockRepo) {
        await this.uniqueLockRepo.releaseLock('vendor_phone', validated.phone);
        await this.uniqueLockRepo.releaseLock('vendor_user_id', validated.userId);
      }
      throw new ConflictError(
        `Un compte vendeur existe déjà pour l'utilisateur Clerk "${validated.userId}"`
      );
    }

    const existingByPhone = await this.vendorRepo.findByPhone(validated.phone);
    if (existingByPhone) {
      if (this.uniqueLockRepo) {
        await this.uniqueLockRepo.releaseLock('vendor_phone', validated.phone);
        await this.uniqueLockRepo.releaseLock('vendor_user_id', validated.userId);
      }
      throw new ConflictError(
        `Un compte vendeur utilise déjà le numéro de téléphone "${validated.phone}"`
      );
    }

    // Vérifier les points de vente spécifiés
    for (const posId of validated.pointOfSaleIds) {
      const pos = await this.posRepo.findById(posId);
      if (!pos) {
        if (this.uniqueLockRepo) {
          await this.uniqueLockRepo.releaseLock('vendor_phone', validated.phone);
          await this.uniqueLockRepo.releaseLock('vendor_user_id', validated.userId);
        }
        throw new NotFoundError(`Point de vente introuvable avec l'identifiant ${posId}`);
      }
    }

    try {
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
    } catch (err) {
      if (this.uniqueLockRepo) {
        await this.uniqueLockRepo.releaseLock('vendor_phone', validated.phone);
        await this.uniqueLockRepo.releaseLock('vendor_user_id', validated.userId);
      }
      throw err;
    }
  }

  async updateVendor(id: string, input: unknown, context: ExecutionContext): Promise<VendorEntity> {
    this.requireSuperAdmin(context);
    const validated = updateVendorSchema.parse(input);

    const existing = await this.vendorRepo.findById(id);
    if (!existing) {
      throw new NotFoundError(`Vendeur introuvable avec l'identifiant ${id}`);
    }

    if (validated.phone && validated.phone !== existing.phone) {
      if (this.uniqueLockRepo) {
        const phoneLock = await this.uniqueLockRepo.acquireLock('vendor_phone', validated.phone, id);
        if (!phoneLock) {
          throw new ConflictError(
            `Un compte vendeur utilise déjà le numéro de téléphone "${validated.phone}"`
          );
        }
      }

      const existingByPhone = await this.vendorRepo.findByPhone(validated.phone);
      if (existingByPhone && existingByPhone.id !== id) {
        if (this.uniqueLockRepo) {
          await this.uniqueLockRepo.releaseLock('vendor_phone', validated.phone);
        }
        throw new ConflictError(
          `Un compte vendeur utilise déjà le numéro de téléphone "${validated.phone}"`
        );
      }
    }

    try {
      const updated = await this.vendorRepo.update(id, validated);

      // Libération de l'ancien numéro si le numéro a changé
      if (validated.phone && validated.phone !== existing.phone && this.uniqueLockRepo) {
        await this.uniqueLockRepo.releaseLock('vendor_phone', existing.phone);
      }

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
    } catch (err) {
      if (validated.phone && validated.phone !== existing.phone && this.uniqueLockRepo) {
        await this.uniqueLockRepo.releaseLock('vendor_phone', validated.phone);
      }
      throw err;
    }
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
