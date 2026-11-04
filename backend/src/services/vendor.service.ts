import * as crypto from 'node:crypto';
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
  updateVendorStatusSchema,
} from '../domain/schemas/infrastructure.schema';
import { ExecutionContext } from './interfaces/context.interface';
import { ForbiddenError, NotFoundError, ConflictError, BadRequestError } from '../errors/AppError';
import { generateEntityId } from '../domain/utils/id-generator';
import { createClerkClient } from '@clerk/express';
import { isClerkConfigured } from '../config/clerk';
import { env } from '../config/env';
import { invalidateIdentityCache } from '../middlewares/auth';

export interface VerifyInvitationResult {
  valid: boolean;
  reason?: 'not_found' | 'already_used' | 'expired' | 'suspended' | 'revoked';
  vendor?: {
    id: string;
    fullName: string;
    businessName: string | null;
    email: string | null;
    phone: string;
  };
  expiresAt?: string;
}

export class VendorService {
  constructor(
    private vendorRepo: IVendorRepository,
    private posRepo: IPointOfSaleRepository,
    private auditLogRepo: IAuditLogRepository,
    private uniqueLockRepo?: IUniqueLockRepository
  ) {}

  private requireSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
      throw new ForbiddenError('Seul un administrateur est autorisé à administrer les vendeurs');
    }
  }

  async createVendor(input: unknown, context: ExecutionContext): Promise<VendorEntity> {
    this.requireSuperAdmin(context);
    const validated = createVendorSchema.parse(input);

    const vendorId = generateEntityId('VND');

    // Réservation transactionnelle des verrous d'unicité (téléphone et éventuel Clerk userId)
    if (this.uniqueLockRepo) {
      const phoneLock = await this.uniqueLockRepo.acquireLock('vendor_phone', validated.phone, vendorId);
      if (!phoneLock) {
        throw new ConflictError(
          `Un compte vendeur utilise déjà le numéro de téléphone "${validated.phone}"`
        );
      }

      if (validated.userId) {
        const userLock = await this.uniqueLockRepo.acquireLock('vendor_user_id', validated.userId, vendorId);
        if (!userLock) {
          await this.uniqueLockRepo.releaseLock('vendor_phone', validated.phone);
          throw new ConflictError(
            `Un compte vendeur existe déjà pour l'utilisateur Clerk "${validated.userId}"`
          );
        }
      }
    }

    // Contrôle supplémentaire sur la base existante
    if (validated.userId) {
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
    }

    const existingByPhone = await this.vendorRepo.findByPhone(validated.phone);
    if (existingByPhone) {
      if (this.uniqueLockRepo) {
        await this.uniqueLockRepo.releaseLock('vendor_phone', validated.phone);
        if (validated.userId) {
          await this.uniqueLockRepo.releaseLock('vendor_user_id', validated.userId);
        }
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
          if (validated.userId) {
            await this.uniqueLockRepo.releaseLock('vendor_user_id', validated.userId);
          }
        }
        throw new NotFoundError(`Point de vente introuvable avec l'identifiant ${posId}`);
      }
    }

    // Génération automatique d'un jeton d'invitation si pas encore de userId
    const initialInvitation = !validated.userId
      ? {
          token: crypto.randomBytes(32).toString('hex'),
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
          sentAt: new Date().toISOString(),
          usedAt: null,
        }
      : null;

    try {
      const newVendor = await this.vendorRepo.create(
        {
          ...validated,
          userId: validated.userId ?? null,
          email: validated.email ?? null,
          activationStatus: validated.userId ? 'active' : 'pending_activation',
          invitation: initialInvitation,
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
        if (validated.userId) {
          await this.uniqueLockRepo.releaseLock('vendor_user_id', validated.userId);
        }
      }
      throw err;
    }
  }

  /**
   * Génère et envoie / renvoie une invitation sécurisée pour un vendeur
   */
  async inviteVendor(vendorId: string, context: ExecutionContext): Promise<VendorEntity> {
    this.requireSuperAdmin(context);

    const vendor = await this.vendorRepo.findById(vendorId);
    if (!vendor) {
      throw new NotFoundError(`Vendeur introuvable avec l'identifiant ${vendorId}`);
    }

    if (vendor.status === 'suspended') {
      throw new ForbiddenError('Impossible d\'inviter un vendeur suspendu. Réactivez-le d\'abord.');
    }

    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(); // 7 jours de validité
    const sentAt = new Date().toISOString();

    const invitation = {
      token,
      expiresAt,
      sentAt,
      usedAt: null,
    };

    const updated = await this.vendorRepo.update(vendorId, {
      invitation,
      activationStatus: vendor.userId ? 'active' : 'pending_activation',
    });

    await this.auditLogRepo.createLog({
      action: 'vendor.invite',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'vendors',
      targetId: vendorId,
      changes: {
        after: {
          sentAt,
          expiresAt,
          tokenPrefix: token.substring(0, 8),
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }

  /**
   * Vérifie publiquement la validité d'un jeton d'invitation
   */
  async verifyInvitation(token: string): Promise<VerifyInvitationResult> {
    if (!token || token.length < 16) {
      return { valid: false, reason: 'not_found' };
    }

    const vendor = await this.vendorRepo.findByInvitationToken(token);
    if (!vendor || !vendor.invitation || vendor.invitation.token !== token) {
      return { valid: false, reason: 'not_found' };
    }

    if (vendor.invitation.revokedAt) {
      return { valid: false, reason: 'revoked' };
    }

    if (vendor.invitation.usedAt) {
      return { valid: false, reason: 'already_used' };
    }

    const now = new Date();
    if (new Date(vendor.invitation.expiresAt) < now) {
      return { valid: false, reason: 'expired' };
    }

    if (vendor.status === 'suspended') {
      return { valid: false, reason: 'suspended' };
    }

    return {
      valid: true,
      vendor: {
        id: vendor.id,
        fullName: vendor.fullName,
        businessName: vendor.businessName || null,
        email: vendor.email || null,
        phone: vendor.phone,
      },
      expiresAt: vendor.invitation.expiresAt,
    };
  }

  /**
   * Lie le compte Clerk connecté au profil Vendeur existant via le jeton d'invitation
   */
  async acceptInvitation(token: string, context: ExecutionContext): Promise<VendorEntity> {
    if (!context.actorId || context.actorId === 'anonymous') {
      throw new ForbiddenError('Authentification requise pour accepter l\'invitation');
    }

    const verify = await this.verifyInvitation(token);
    if (!verify.valid || !verify.vendor) {
      if (verify.reason === 'revoked') {
        throw new ForbiddenError('Cette invitation a été révoquée par l\'administrateur.');
      }
      if (verify.reason === 'already_used') {
        throw new ConflictError('Cette invitation a déjà été utilisée pour activer un compte');
      }
      if (verify.reason === 'expired') {
        throw new ForbiddenError('Cette invitation a expiré. Veuillez demander un nouvel envoi.');
      }
      if (verify.reason === 'suspended') {
        throw new ForbiddenError('Ce compte vendeur est suspendu. Veuillez contacter l\'administrateur.');
      }
      throw new NotFoundError('Jeton d\'invitation invalide ou introuvable');
    }

    const vendor = await this.vendorRepo.findById(verify.vendor.id);
    if (!vendor) {
      throw new NotFoundError('Profil vendeur introuvable');
    }

    // Sécurité supplémentaire : vérification du statut actif du vendeur
    if (vendor.status === 'suspended') {
      throw new ForbiddenError('Ce compte vendeur est suspendu. Veuillez contacter l\'administrateur.');
    }

    // Vérification de concordance de l'email : si un email a été enregistré sur la fiche vendeur,
    // l'utilisateur connecté via Clerk doit obligatoirement posséder ce même email.
    if (vendor.email && context.actorEmail) {
      if (vendor.email.toLowerCase().trim() !== context.actorEmail.toLowerCase().trim()) {
        throw new ForbiddenError(
          `L'adresse e-mail de votre compte (${context.actorEmail}) ne correspond pas à l'adresse e-mail invitée (${vendor.email})`
        );
      }
    }

    // Vérifier si cet utilisateur Clerk est déjà associé à un autre compte vendeur
    const existingByUser = await this.vendorRepo.findByUserId(context.actorId);
    if (existingByUser && existingByUser.id !== vendor.id) {
      throw new ConflictError(
        'Votre compte utilisateur est déjà associé à un autre compte vendeur TikWiFi'
      );
    }

    // Réservation du verrou d'unicité Clerk userId
    if (this.uniqueLockRepo) {
      const userLock = await this.uniqueLockRepo.acquireLock('vendor_user_id', context.actorId, vendor.id);
      if (!userLock && (!existingByUser || existingByUser.id !== vendor.id)) {
        throw new ConflictError(
          `Un compte vendeur existe déjà pour l'utilisateur Clerk "${context.actorId}"`
        );
      }
    }

    const updatedInvitation = {
      ...vendor.invitation!,
      usedAt: new Date().toISOString(),
    };

    const updatedVendor = await this.vendorRepo.update(vendor.id, {
      userId: context.actorId,
      activationStatus: 'active',
      invitation: updatedInvitation,
    });

    // Synchronisation des métadonnées publiques Clerk (rôle vendeur)
    if (isClerkConfigured() && context.actorId && !context.actorId.startsWith('usr_dev_')) {
      try {
        const clerk = createClerkClient({
          secretKey: env.CLERK_SECRET_KEY,
          publishableKey: env.CLERK_PUBLISHABLE_KEY,
        });
        await clerk.users.updateUserMetadata(context.actorId, {
          publicMetadata: {
            role: 'vendor',
            vendorId: vendor.id,
          },
        });
      } catch (clerkErr) {
        // eslint-disable-next-line no-console
        console.warn('[VendorService] Synchronisation Clerk échouée, la persistance Firestore fait foi:', clerkErr);
      }
    }

    // Invalider immédiatement le cache de session auth
    invalidateIdentityCache(context.actorId);

    await this.auditLogRepo.createLog({
      action: 'vendor.activation_accepted',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'vendors',
      targetId: vendor.id,
      changes: {
        after: {
          clerkUserId: context.actorId,
          activatedAt: updatedInvitation.usedAt,
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updatedVendor;
  }

  /**
   * Révoque une invitation active
   */
  async revokeInvitation(vendorId: string, context: ExecutionContext): Promise<VendorEntity> {
    this.requireSuperAdmin(context);

    const vendor = await this.vendorRepo.findById(vendorId);
    if (!vendor) {
      throw new NotFoundError(`Vendeur introuvable avec l'identifiant ${vendorId}`);
    }

    if (!vendor.invitation) {
      throw new BadRequestError('Aucune invitation en cours pour ce vendeur');
    }

    const updatedInvitation = {
      ...vendor.invitation,
      revokedAt: new Date().toISOString(),
    };

    const updated = await this.vendorRepo.update(vendorId, {
      invitation: updatedInvitation,
      activationStatus: vendor.userId ? 'active' : 'pending_activation',
    });

    await this.auditLogRepo.createLog({
      action: 'vendor.invitation_revoked',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'vendors',
      targetId: vendorId,
      changes: {
        after: {
          revokedAt: updatedInvitation.revokedAt,
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }

  /**
   * Met à jour le statut métier ou d'activation d'un vendeur (ex: suspension / réactivation)
   */
  async updateStatus(
    vendorId: string,
    input: unknown,
    context: ExecutionContext
  ): Promise<VendorEntity> {
    this.requireSuperAdmin(context);
    const validated = updateVendorStatusSchema.parse(input);

    const existing = await this.vendorRepo.findById(vendorId);
    if (!existing) {
      throw new NotFoundError(`Vendeur introuvable avec l'identifiant ${vendorId}`);
    }

    const updatePayload: Partial<VendorEntity> = {};
    if (validated.status) updatePayload.status = validated.status;
    if (validated.activationStatus) updatePayload.activationStatus = validated.activationStatus;

    // Si on suspend le statut métier, suspendre également le compte
    if (validated.status === 'suspended') {
      updatePayload.activationStatus = 'suspended';
    }

    const updated = await this.vendorRepo.update(vendorId, updatePayload);

    if (existing.userId) {
      invalidateIdentityCache(existing.userId);
    }

    await this.auditLogRepo.createLog({
      action: 'vendor.status_change',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'vendors',
      targetId: vendorId,
      changes: {
        before: { status: existing.status, activationStatus: existing.activationStatus },
        after: updatePayload,
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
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
