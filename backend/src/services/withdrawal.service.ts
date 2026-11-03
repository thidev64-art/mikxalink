import {
  IWithdrawalRepository,
  ICommissionRepository,
  IVendorRepository,
  IAuditLogRepository,
  IUniqueLockRepository,
} from '../repositories/interfaces/repository.interfaces';
import { WithdrawalEntity, WithdrawalStatus } from '../domain/types';
import {
  requestWithdrawalSchema,
  approveWithdrawalSchema,
  rejectWithdrawalSchema,
  confirmWithdrawalPayoutSchema,
  listWithdrawalsQuerySchema,
} from '../domain/schemas/withdrawal.schema';
import { ExecutionContext } from './interfaces/context.interface';
import {
  ForbiddenError,
  NotFoundError,
  BadRequestError,
  ConflictError,
} from '../errors/AppError';
import { generateEntityId } from '../domain/utils/id-generator';

export interface VendorCommissionBalance {
  totalEarnedXOF: number;
  totalPaidXOF: number;
  remainingCommissionXOF: number;
  activeWithdrawalsXOF: number;
  availableToWithdrawXOF: number;
}

export class WithdrawalService {
  constructor(
    private withdrawalRepo: IWithdrawalRepository,
    private commissionRepo: ICommissionRepository,
    private vendorRepo: IVendorRepository,
    private auditLogRepo: IAuditLogRepository,
    _uniqueLockRepo?: IUniqueLockRepository
  ) { }

  private requireAdminOrSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
      throw new ForbiddenError('Seul un administrateur peut gérer les demandes de retrait');
    }
  }

  /**
   * Calcule le solde disponible pour un retrait pour un vendeur donné.
   */
  async getVendorBalance(vendorId: string): Promise<VendorCommissionBalance> {
    const commissions = await this.commissionRepo.findByVendorId(vendorId);
    const totalEarnedXOF = commissions.reduce((sum, c) => sum + (c.amountXOF || 0), 0);
    const legacyPaidXOF = commissions.reduce((sum, c) => sum + (c.paidAmountXOF || 0), 0);

    const withdrawals = await this.withdrawalRepo.findByVendorId(vendorId);
    const paidWithdrawalsXOF = withdrawals
      .filter((w) => w.status === 'paid')
      .reduce((sum, w) => sum + (w.amountXOF || 0), 0);

    const totalPaidXOF = Math.max(legacyPaidXOF, paidWithdrawalsXOF);
    const remainingCommissionXOF = Math.max(0, totalEarnedXOF - totalPaidXOF);

    const activeWithdrawalsXOF = withdrawals
      .filter((w) => w.status === 'pending' || w.status === 'approved')
      .reduce((sum, w) => sum + (w.amountXOF || 0), 0);

    const availableToWithdrawXOF = Math.max(0, remainingCommissionXOF - activeWithdrawalsXOF);

    return {
      totalEarnedXOF,
      totalPaidXOF,
      remainingCommissionXOF,
      activeWithdrawalsXOF,
      availableToWithdrawXOF,
    };
  }

  /**
   * Crée une nouvelle demande de retrait pour le vendeur connecté.
   */
  async requestWithdrawal(
    input: unknown,
    context: ExecutionContext
  ): Promise<WithdrawalEntity> {
    if (context.actorRole !== 'vendor' && context.actorRole !== 'admin' && context.actorRole !== 'super_admin') {
      throw new ForbiddenError('Rôle non autorisé pour demander un retrait');
    }

    const validated = requestWithdrawalSchema.parse(input);

    const vendor = await this.vendorRepo.findByUserId(context.actorId);
    if (!vendor) {
      throw new NotFoundError('Profil vendeur introuvable pour cet utilisateur');
    }

    if (vendor.status === 'suspended') {
      throw new ForbiddenError('Votre compte vendeur est suspendu. Impossible d\'effectuer une demande de retrait.');
    }

    // Vérification du solde disponible
    const balance = await this.getVendorBalance(vendor.id);
    if (validated.amountXOF > balance.availableToWithdrawXOF) {
      throw new BadRequestError(
        `Solde insuffisant pour ce retrait. Solde disponible : ${balance.availableToWithdrawXOF.toLocaleString('fr-FR')} FCFA, montant demandé : ${validated.amountXOF.toLocaleString('fr-FR')} FCFA`
      );
    }

    const withdrawalId = generateEntityId('WTH');
    const reference = `WTH-${Date.now().toString().slice(-6)}`;
    const now = new Date().toISOString();

    const newWithdrawal = await this.withdrawalRepo.create(
      {
        vendorId: vendor.id,
        vendorName: vendor.fullName,
        amountXOF: validated.amountXOF,
        currency: 'XOF',
        operator: validated.operator,
        beneficiaryPhone: validated.beneficiaryPhone.trim(),
        beneficiaryName: validated.beneficiaryName.trim(),
        status: 'pending',
        reference,
        statusHistory: [
          {
            fromStatus: null,
            toStatus: 'pending',
            changedAt: now,
            actorId: context.actorId,
            actorRole: context.actorRole,
            notes: 'Demande de retrait initiée',
          },
        ],
      },
      withdrawalId
    );

    await this.auditLogRepo.createLog({
      action: 'vendor.withdrawal_requested',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'withdrawals',
      targetId: newWithdrawal.id,
      changes: {
        after: {
          vendorId: vendor.id,
          amountXOF: validated.amountXOF,
          operator: validated.operator,
          reference,
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return newWithdrawal;
  }

  /**
   * Liste les demandes de retrait du vendeur connecté.
   */
  async listMyWithdrawals(context: ExecutionContext): Promise<WithdrawalEntity[]> {
    const vendor = await this.vendorRepo.findByUserId(context.actorId);
    if (!vendor) {
      return [];
    }

    const list = await this.withdrawalRepo.findByVendorId(vendor.id);
    list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return list;
  }

  /**
   * Liste toutes les demandes de retrait (Réservé Super Admin & Admin).
   */
  async listAllWithdrawals(
    query: unknown,
    context: ExecutionContext
  ): Promise<WithdrawalEntity[]> {
    this.requireAdminOrSuperAdmin(context);
    const validated = listWithdrawalsQuerySchema.parse(query || {});

    let list: WithdrawalEntity[];
    if (validated.vendorId) {
      list = await this.withdrawalRepo.findByVendorId(validated.vendorId);
    } else if (validated.status) {
      list = await this.withdrawalRepo.findByStatus(validated.status);
    } else {
      list = await this.withdrawalRepo.findAll(validated.limit || 100);
    }

    if (validated.status && validated.vendorId) {
      list = list.filter((w) => w.status === validated.status);
    }

    list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return list;
  }

  /**
   * Approuve une demande de retrait en attente.
   */
  async approveWithdrawal(
    id: string,
    input: unknown,
    context: ExecutionContext
  ): Promise<WithdrawalEntity> {
    this.requireAdminOrSuperAdmin(context);
    const validated = approveWithdrawalSchema.parse(input || {});

    const withdrawal = await this.withdrawalRepo.findById(id);
    if (!withdrawal) {
      throw new NotFoundError(`Demande de retrait introuvable avec l'identifiant ${id}`);
    }

    if (withdrawal.status !== 'pending') {
      if (withdrawal.status === 'approved') return withdrawal;
      throw new BadRequestError(
        `Seule une demande en attente (pending) peut être approuvée. Statut actuel : "${withdrawal.status}"`
      );
    }

    const now = new Date().toISOString();
    const updatedHistory = [
      ...(withdrawal.statusHistory || []),
      {
        fromStatus: withdrawal.status,
        toStatus: 'approved' as WithdrawalStatus,
        changedAt: now,
        actorId: context.actorId,
        actorRole: context.actorRole,
        notes: validated.notes || 'Demande de retrait approuvée par l\'administrateur',
      },
    ];

    const updated = await this.withdrawalRepo.update(id, {
      status: 'approved',
      statusHistory: updatedHistory,
    });

    await this.auditLogRepo.createLog({
      action: 'vendor.withdrawal_approved',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'withdrawals',
      targetId: id,
      changes: {
        before: { status: withdrawal.status },
        after: { status: 'approved', notes: validated.notes },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }

  /**
   * Rejette une demande de retrait avec un motif obligatoire.
   */
  async rejectWithdrawal(
    id: string,
    input: unknown,
    context: ExecutionContext
  ): Promise<WithdrawalEntity> {
    this.requireAdminOrSuperAdmin(context);
    const validated = rejectWithdrawalSchema.parse(input);

    const withdrawal = await this.withdrawalRepo.findById(id);
    if (!withdrawal) {
      throw new NotFoundError(`Demande de retrait introuvable avec l'identifiant ${id}`);
    }

    if (withdrawal.status === 'paid') {
      throw new BadRequestError('Impossible de rejeter un retrait déjà payé');
    }

    if (withdrawal.status === 'rejected') {
      return withdrawal; // Idempotent
    }

    const now = new Date().toISOString();
    const updatedHistory = [
      ...(withdrawal.statusHistory || []),
      {
        fromStatus: withdrawal.status,
        toStatus: 'rejected' as WithdrawalStatus,
        changedAt: now,
        actorId: context.actorId,
        actorRole: context.actorRole,
        notes: validated.reason,
      },
    ];

    const updated = await this.withdrawalRepo.update(id, {
      status: 'rejected',
      rejectionReason: validated.reason,
      statusHistory: updatedHistory,
    });

    await this.auditLogRepo.createLog({
      action: 'vendor.withdrawal_rejected',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'withdrawals',
      targetId: id,
      changes: {
        before: { status: withdrawal.status },
        after: { status: 'rejected', reason: validated.reason },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }

  /**
   * Confirme le paiement effectif d'un retrait avec référence transaction Mobile Money.
   * Idempotent et protégé contre les doubles règlements.
   */
  async confirmPayout(
    id: string,
    input: unknown,
    context: ExecutionContext
  ): Promise<WithdrawalEntity> {
    this.requireAdminOrSuperAdmin(context);
    const validated = confirmWithdrawalPayoutSchema.parse(input);

    const withdrawal = await this.withdrawalRepo.findById(id);
    if (!withdrawal) {
      throw new NotFoundError(`Demande de retrait introuvable avec l'identifiant ${id}`);
    }

    // Protection contre les doubles règlements (Idempotence)
    if (withdrawal.status === 'paid') {
      if (withdrawal.transactionReference === validated.transactionReference.trim()) {
        return withdrawal;
      }
      throw new ConflictError(
        `Ce retrait a déjà été marqué comme payé avec la référence "${withdrawal.transactionReference}"`
      );
    }

    if (withdrawal.status !== 'approved' && withdrawal.status !== 'pending') {
      throw new BadRequestError(
        `Impossible de régler un retrait au statut "${withdrawal.status}". Le retrait doit être approuvé.`
      );
    }

    const now = new Date().toISOString();
    const updatedHistory = [
      ...(withdrawal.statusHistory || []),
      {
        fromStatus: withdrawal.status,
        toStatus: 'paid' as WithdrawalStatus,
        changedAt: now,
        actorId: context.actorId,
        actorRole: context.actorRole,
        notes: `Règlement Mobile Money confirmé (Réf: ${validated.transactionReference})`,
      },
    ];

    const updated = await this.withdrawalRepo.update(id, {
      status: 'paid',
      transactionReference: validated.transactionReference.trim(),
      paidAt: now,
      statusHistory: updatedHistory,
    });

    await this.auditLogRepo.createLog({
      action: 'vendor.withdrawal_paid',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'withdrawals',
      targetId: id,
      changes: {
        before: { status: withdrawal.status },
        after: {
          status: 'paid',
          transactionReference: validated.transactionReference.trim(),
          paidAt: now,
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }
}
