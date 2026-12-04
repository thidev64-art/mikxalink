import * as crypto from 'node:crypto';
import {
  IVendorRepository,
  IPointOfSaleRepository,
  IAuditLogRepository,
  IUniqueLockRepository,
  ITransactionRunner,
  ITicketBatchRepository,
  ICommissionRepository,
  IWithdrawalRepository,
  IBatchAssignmentRepository,
} from '../repositories/interfaces/repository.interfaces';
import { VendorEntity } from '../domain/types';
import {
  createVendorSchema,
  updateVendorSchema,
  updateVendorStatusSchema,
  archiveEntitySchema,
} from '../domain/schemas/infrastructure.schema';
import { ExecutionContext } from './interfaces/context.interface';
import { ForbiddenError, NotFoundError, ConflictError, BadRequestError } from '../errors/AppError';
import { generateEntityId } from '../domain/utils/id-generator';
import { createClerkClient } from '@clerk/express';
import { isClerkConfigured } from '../config/clerk';
import { env } from '../config/env';
import { invalidateIdentityCache } from '../middlewares/auth';
import {
  ACTIVE_BATCH_STATUSES,
  ACTIVE_WITHDRAWAL_STATUSES,
  DependencyDetail,
  EntityDependenciesReport,
  executeVendorPosAssignment,
} from './commercial-relations.helper';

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
    private uniqueLockRepo?: IUniqueLockRepository,
    private txRunner?: ITransactionRunner,
    private batchRepo?: ITicketBatchRepository,
    private commissionRepo?: ICommissionRepository,
    private withdrawalRepo?: IWithdrawalRepository,
    private assignmentRepo?: IBatchAssignmentRepository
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

    if (validated.status === 'archived') {
      throw new BadRequestError('Un vendeur ne peut pas être créé directement au statut archivé');
    }

    const targetPosId = validated.assignedPointOfSaleId ?? validated.pointOfSaleIds[0] ?? null;

    // Vérifier l'unique point de vente spécifié (1-pour-1 strict)
    let targetPos = null;
    if (targetPosId) {
      targetPos = await this.posRepo.findById(targetPosId);
      if (!targetPos) {
        if (this.uniqueLockRepo) {
          await this.uniqueLockRepo.releaseLock('vendor_phone', validated.phone);
          if (validated.userId) {
            await this.uniqueLockRepo.releaseLock('vendor_user_id', validated.userId);
          }
        }
        throw new NotFoundError(`Point de vente introuvable avec l'identifiant ${targetPosId}`);
      }
      if (targetPos.status !== 'active') {
        if (this.uniqueLockRepo) {
          await this.uniqueLockRepo.releaseLock('vendor_phone', validated.phone);
          if (validated.userId) {
            await this.uniqueLockRepo.releaseLock('vendor_user_id', validated.userId);
          }
        }
        throw new BadRequestError(
          `Impossible d'affecter le point de vente "${targetPos.name}" car il n'est pas actif (${targetPos.status})`
        );
      }
      if (targetPos.assignedVendorId) {
        if (this.uniqueLockRepo) {
          await this.uniqueLockRepo.releaseLock('vendor_phone', validated.phone);
          if (validated.userId) {
            await this.uniqueLockRepo.releaseLock('vendor_user_id', validated.userId);
          }
        }
        throw new ConflictError(
          `Le point de vente "${targetPos.name}" (${targetPos.id}) est déjà attribué à un autre vendeur (${targetPos.assignedVendorId}). Retirez ou remplacez d'abord le vendeur existant.`
        );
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
          pointOfSaleIds: [],
          assignedPointOfSaleId: null,
          activationStatus: validated.userId ? 'active' : 'pending_activation',
          invitation: initialInvitation,
        },
        vendorId
      );

      let finalVendor = newVendor;
      if (targetPosId) {
        try {
          const syncRes = await executeVendorPosAssignment({
            mode: 'assign',
            pointOfSaleId: targetPosId,
            vendorId: newVendor.id,
            reason: 'Affectation initiale à la création du vendeur',
            context,
            posRepo: this.posRepo,
            vendorRepo: this.vendorRepo,
            auditLogRepo: this.auditLogRepo,
            uniqueLockRepo: this.uniqueLockRepo,
            txRunner: this.txRunner,
          });
          if (syncRes.vendor) {
            finalVendor = syncRes.vendor;
          }
        } catch (assignErr) {
          // Compenser la création si l'affectation échoue (concurrence)
          await this.vendorRepo.delete(newVendor.id);
          throw assignErr;
        }
      }

      await this.auditLogRepo.createLog({
        action: 'vendor.create',
        actorId: context.actorId,
        actorRole: context.actorRole,
        targetEntity: 'vendors',
        targetId: finalVendor.id,
        changes: { after: finalVendor as unknown as Record<string, unknown> },
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });

      return finalVendor;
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

    if (vendor.status === 'suspended' || vendor.status === 'archived' || vendor.status === 'inactive') {
      throw new ForbiddenError(
        `Impossible d'inviter un vendeur au statut "${vendor.status}". Réactivez-le d'abord.`
      );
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

    if (vendor.status === 'suspended' || vendor.status === 'archived' || vendor.status === 'inactive') {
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
    if (vendor.status === 'suspended' || vendor.status === 'archived' || vendor.status === 'inactive') {
      throw new ForbiddenError('Ce compte vendeur est suspendu ou archivé. Veuillez contacter l\'administrateur.');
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

    if (validated.status === 'archived') {
      return this.archiveVendor(vendorId, {}, context);
    }

    const existing = await this.vendorRepo.findById(vendorId);
    if (!existing) {
      throw new NotFoundError(`Vendeur introuvable avec l'identifiant ${vendorId}`);
    }

    const updatePayload: Partial<VendorEntity> = {};
    if (validated.status) updatePayload.status = validated.status;
    if (validated.activationStatus) updatePayload.activationStatus = validated.activationStatus;

    // Si on suspend ou désactive le statut métier, suspendre également le compte
    if (validated.status === 'suspended' || validated.status === 'inactive') {
      updatePayload.activationStatus = 'suspended';
    } else if (existing.status === 'archived' && validated.status === 'active') {
      updatePayload.archivedAt = null;
      updatePayload.archivedBy = null;
      updatePayload.archiveReason = null;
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

    if (validated.status === 'archived') {
      return this.archiveVendor(id, { reason: validated.archiveReason ?? undefined }, context);
    }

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

    const {
      pointOfSaleIds: requestedPosIds,
      assignedPointOfSaleId: requestedSinglePosId,
      ...scalarUpdates
    } = validated;

    const hasPosMutation =
      requestedPosIds !== undefined || requestedSinglePosId !== undefined;
    const desiredPosId: string | null | undefined = !hasPosMutation
      ? undefined
      : requestedSinglePosId !== undefined
      ? requestedSinglePosId
      : requestedPosIds && requestedPosIds.length > 0
      ? requestedPosIds[0]
      : null;

    if (scalarUpdates.status === 'suspended' || scalarUpdates.status === 'inactive') {
      scalarUpdates.activationStatus = 'suspended';
    }

    try {
      let currentVendor = existing;
      const hasScalarUpdates = Object.keys(scalarUpdates).length > 0;
      if (hasScalarUpdates) {
        currentVendor = await this.vendorRepo.update(id, scalarUpdates);
        if (existing.userId) {
          invalidateIdentityCache(existing.userId);
        }
      }

      // Libération de l'ancien numéro si le numéro a changé
      if (validated.phone && validated.phone !== existing.phone && this.uniqueLockRepo) {
        await this.uniqueLockRepo.releaseLock('vendor_phone', existing.phone);
      }

      // Synchronisation bidirectionnelle stricte 1-pour-1 de l'affectation Point de Vente
      if (desiredPosId !== undefined) {
        const assignedViaPos = await this.posRepo.findByVendorId(id);
        const currentPosId =
          assignedViaPos[0]?.id ??
          currentVendor.assignedPointOfSaleId ??
          (currentVendor.pointOfSaleIds || [])[0] ??
          null;

        if (desiredPosId === null && currentPosId) {
          const syncRes = await executeVendorPosAssignment({
            mode: 'unassign',
            pointOfSaleId: currentPosId,
            vendorId: null,
            reason: 'Retrait via mise à jour de la fiche vendeur',
            context,
            posRepo: this.posRepo,
            vendorRepo: this.vendorRepo,
            auditLogRepo: this.auditLogRepo,
            uniqueLockRepo: this.uniqueLockRepo,
            txRunner: this.txRunner,
          });
          currentVendor = syncRes.previousVendor || (await this.vendorRepo.findById(id)) || currentVendor;
        } else if (desiredPosId !== null) {
          if (currentPosId && currentPosId !== desiredPosId) {
            throw new ConflictError(
              `Le vendeur "${currentVendor.fullName}" est déjà affecté au point de vente "${
                assignedViaPos[0]?.name || currentPosId
              }". Retirez d'abord son affectation actuelle avant de le réaffecter ailleurs.`
            );
          }
          const syncRes = await executeVendorPosAssignment({
            mode: 'assign',
            pointOfSaleId: desiredPosId,
            vendorId: id,
            reason: 'Affectation via mise à jour de la fiche vendeur',
            context,
            posRepo: this.posRepo,
            vendorRepo: this.vendorRepo,
            auditLogRepo: this.auditLogRepo,
            uniqueLockRepo: this.uniqueLockRepo,
            txRunner: this.txRunner,
          });
          currentVendor = syncRes.vendor || currentVendor;
        }
      }

      await this.auditLogRepo.createLog({
        action: 'vendor.update',
        actorId: context.actorId,
        actorRole: context.actorRole,
        targetEntity: 'vendors',
        targetId: id,
        changes: {
          before: existing as unknown as Record<string, unknown>,
          after: currentVendor as unknown as Record<string, unknown>,
        },
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });

      return currentVendor;
    } catch (err) {
      if (validated.phone && validated.phone !== existing.phone && this.uniqueLockRepo) {
        await this.uniqueLockRepo.releaseLock('vendor_phone', validated.phone);
      }
      throw err;
    }
  }

  async getDependencies(id: string, context: ExecutionContext): Promise<EntityDependenciesReport> {
    this.requireSuperAdmin(context);
    const vendor = await this.vendorRepo.findById(id);
    if (!vendor) {
      throw new NotFoundError(`Vendeur introuvable avec l'identifiant ${id}`);
    }

    const [assignedPosList, batches, assignments, commissions, withdrawals] = await Promise.all([
      this.posRepo.findByVendorId(id),
      this.batchRepo ? this.batchRepo.findByVendorId(id) : Promise.resolve([]),
      this.assignmentRepo ? this.assignmentRepo.findByVendorId(id) : Promise.resolve([]),
      this.commissionRepo ? this.commissionRepo.findByVendorId(id) : Promise.resolve([]),
      this.withdrawalRepo ? this.withdrawalRepo.findByVendorId(id) : Promise.resolve([]),
    ]);

    const activeBatches = batches.filter((b) => ACTIVE_BATCH_STATUSES.has(b.status));
    const openWithdrawals = withdrawals.filter((w) => ACTIVE_WITHDRAWAL_STATUSES.has(w.status));

    const dependencies: DependencyDetail[] = [
      {
        type: 'points_of_sale',
        label: 'Point de vente actuellement affecté',
        count: assignedPosList.length,
        blockingForArchive: false, // Détaché proprement lors de l'archivage avec historique conservé
        blockingForDelete: assignedPosList.length > 0,
        items: assignedPosList.map((p) => ({ id: p.id, name: p.name, status: p.status })),
      },
      {
        type: 'batches',
        label: 'Lots de tickets attribués',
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
        type: 'batch_assignments',
        label: 'Historique des remises de lots',
        count: assignments.length,
        blockingForArchive: false,
        blockingForDelete: assignments.length > 0,
      },
      {
        type: 'commissions',
        label: 'Commissions financières enregistrées',
        count: commissions.length,
        blockingForArchive: false,
        blockingForDelete: commissions.length > 0,
      },
      {
        type: 'withdrawals',
        label: 'Demandes et paiements de retraits',
        count: withdrawals.length,
        blockingForArchive: openWithdrawals.length > 0,
        blockingForDelete: withdrawals.length > 0,
        items: openWithdrawals.slice(0, 10).map((w) => ({
          id: w.id,
          name: w.reference || `${w.amountXOF} XOF`,
          status: w.status,
        })),
      },
    ];

    const archiveBlockReasons: string[] = [];
    if (activeBatches.length > 0) {
      archiveBlockReasons.push(
        `${activeBatches.length} lot(s) de tickets attribués sont encore en cours (réconciliez, clôturez ou révoquez-les avant d'archiver).`
      );
    }
    if (openWithdrawals.length > 0) {
      archiveBlockReasons.push(
        `${openWithdrawals.length} demande(s) de retrait sont encore en attente ou approuvées (traitez ou rejetez-les avant d'archiver).`
      );
    }

    const deleteBlockReasons: string[] = [];
    if (assignedPosList.length > 0) {
      deleteBlockReasons.push(
        `Le vendeur est encore affecté au point de vente "${assignedPosList[0].name}" (retirez son affectation d'abord).`
      );
    }
    if (batches.length > 0 || assignments.length > 0) {
      deleteBlockReasons.push(
        `${Math.max(batches.length, assignments.length)} lot(s) / remise(s) historiques sont rattachés à ce vendeur.`
      );
    }
    if (commissions.length > 0) {
      deleteBlockReasons.push(`${commissions.length} commission(s) financières sont rattachées à ce vendeur.`);
    }
    if (withdrawals.length > 0) {
      deleteBlockReasons.push(`${withdrawals.length} retrait(s) historiques sont rattachés à ce vendeur.`);
    }

    const hasHistoricalData =
      batches.length > 0 ||
      assignments.length > 0 ||
      commissions.length > 0 ||
      withdrawals.length > 0 ||
      (vendor.assignmentHistory?.length || 0) > 0;

    const canArchive = archiveBlockReasons.length === 0;
    const canDelete = deleteBlockReasons.length === 0;

    return {
      entityId: vendor.id,
      entityType: 'vendor',
      entityName: vendor.businessName || vendor.fullName,
      currentStatus: vendor.status,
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
   * Archive logiquement un vendeur : désactive l'accès, révoque l'invitation, détache le POS actuel
   * tout en conservant l'intégralité de son historique financier et commercial.
   */
  async archiveVendor(
    vendorId: string,
    input: unknown,
    context: ExecutionContext
  ): Promise<VendorEntity> {
    this.requireSuperAdmin(context);
    const parsed = archiveEntitySchema.parse(input || {});
    const existing = await this.vendorRepo.findById(vendorId);
    if (!existing) {
      throw new NotFoundError(`Vendeur introuvable avec l'identifiant ${vendorId}`);
    }

    if (existing.status === 'archived') {
      return existing;
    }

    const report = await this.getDependencies(vendorId, context);
    if (!report.canArchive) {
      throw new ConflictError(
        `Impossible d'archiver le vendeur "${existing.fullName}" : ${report.archiveBlockReasons.join(' ')}`
      );
    }

    // Détacher proprement de son point de vente actuel (avec historique & libération de verrou)
    const assignedPosList = await this.posRepo.findByVendorId(vendorId);
    for (const pos of assignedPosList) {
      await executeVendorPosAssignment({
        mode: 'unassign',
        pointOfSaleId: pos.id,
        vendorId: null,
        reason: parsed.reason || 'Archivage du vendeur',
        context,
        posRepo: this.posRepo,
        vendorRepo: this.vendorRepo,
        auditLogRepo: this.auditLogRepo,
        uniqueLockRepo: this.uniqueLockRepo,
        txRunner: this.txRunner,
      });
    }

    const now = new Date();
    const updatedInvitation = existing.invitation
      ? {
          ...existing.invitation,
          revokedAt: existing.invitation.revokedAt || now.toISOString(),
        }
      : existing.invitation;

    const updated = await this.vendorRepo.update(vendorId, {
      status: 'archived',
      activationStatus: 'suspended',
      pointOfSaleIds: [],
      assignedPointOfSaleId: null,
      invitation: updatedInvitation ?? null,
      archivedAt: now,
      archivedBy: context.actorId,
      archiveReason: parsed.reason ?? null,
    });

    if (existing.userId) {
      invalidateIdentityCache(existing.userId);
    }

    await this.auditLogRepo.createLog({
      action: 'vendor.archive',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'vendors',
      targetId: vendorId,
      changes: {
        before: {
          status: existing.status,
          activationStatus: existing.activationStatus,
          pointOfSaleIds: existing.pointOfSaleIds,
        },
        after: {
          status: 'archived',
          activationStatus: 'suspended',
          pointOfSaleIds: [],
          reason: parsed.reason ?? null,
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }

  /**
   * Supprime physiquement un vendeur uniquement s'il n'a aucune donnée historique ni affectation active.
   */
  async deleteVendor(
    vendorId: string,
    context: ExecutionContext
  ): Promise<{ deleted: true; id: string }> {
    this.requireSuperAdmin(context);
    const existing = await this.vendorRepo.findById(vendorId);
    if (!existing) {
      throw new NotFoundError(`Vendeur introuvable avec l'identifiant ${vendorId}`);
    }

    const report = await this.getDependencies(vendorId, context);
    if (!report.canDelete) {
      throw new ConflictError(
        `Suppression physique bloquée pour le vendeur "${existing.fullName}" : ${report.deleteBlockReasons.join(' ')} ${
          report.hasHistoricalData
            ? 'Utilisez l\'archivage pour désactiver son accès tout en préservant les commissions, lots et paiements historiques.'
            : ''
        }`
      );
    }

    await this.vendorRepo.delete(vendorId);

    if (this.uniqueLockRepo) {
      await this.uniqueLockRepo.releaseLock('vendor_phone', existing.phone, vendorId);
      if (existing.userId) {
        await this.uniqueLockRepo.releaseLock('vendor_user_id', existing.userId, vendorId);
      }
      await this.uniqueLockRepo.releaseLock('vendor_pos_assignment', vendorId);
    }

    if (existing.userId) {
      invalidateIdentityCache(existing.userId);
    }

    await this.auditLogRepo.createLog({
      action: 'vendor.delete',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'vendors',
      targetId: vendorId,
      changes: {
        before: existing as unknown as Record<string, unknown>,
        after: { deleted: true },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return { deleted: true, id: vendorId };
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
