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
import { NotificationService } from './notification.service';

export interface VendorCommissionBalance {
  totalEarnedXOF: number;
  totalPaidXOF: number;
  remainingCommissionXOF: number;
  activeWithdrawalsXOF: number;
  availableToWithdrawXOF: number;
}

export interface VendorWalletMovement {
  id: string;
  type: 'commission_credit' | 'commission_payout' | 'withdrawal_paid' | 'withdrawal_pending' | 'withdrawal_rejected';
  direction: 'credit' | 'debit' | 'pending';
  amountXOF: number;
  reference: string;
  label: string;
  status: string;
  date: string;
}

export interface VendorWalletDetail {
  vendorId: string;
  vendorName: string;
  balance: VendorCommissionBalance;
  movements: VendorWalletMovement[];
  commissionsCount: number;
  withdrawalsCount: number;
}

export class WithdrawalService {
  constructor(
    private withdrawalRepo: IWithdrawalRepository,
    private commissionRepo: ICommissionRepository,
    private vendorRepo: IVendorRepository,
    private auditLogRepo: IAuditLogRepository,
    private uniqueLockRepo?: IUniqueLockRepository,
    private notificationService?: NotificationService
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
   * Retourne le portefeuille complet d'un vendeur : soldes réels + journal chronologique
   * des mouvements (crédits de commissions, règlements directs, retraits en attente/payés/rejetés).
   */
  async getVendorWallet(vendorId: string, context: ExecutionContext): Promise<VendorWalletDetail> {
    const vendor = await this.vendorRepo.findById(vendorId);
    if (!vendor) {
      throw new NotFoundError(`Vendeur introuvable avec l'identifiant "${vendorId}"`);
    }

    if (context.actorRole === 'vendor' && vendor.userId !== context.actorId) {
      throw new ForbiddenError('Vous ne pouvez consulter que votre propre portefeuille vendeur');
    }
    if (
      context.actorRole !== 'super_admin' &&
      context.actorRole !== 'admin' &&
      context.actorRole !== 'vendor'
    ) {
      throw new ForbiddenError('Rôle non autorisé à consulter un portefeuille vendeur');
    }

    const [balance, commissions, withdrawals] = await Promise.all([
      this.getVendorBalance(vendor.id),
      this.commissionRepo.findByVendorId(vendor.id),
      this.withdrawalRepo.findByVendorId(vendor.id),
    ]);

    const movements: VendorWalletMovement[] = [];

    for (const c of commissions) {
      const createdIso =
        c.createdAt instanceof Date ? c.createdAt.toISOString() : new Date(c.createdAt).toISOString();
      const ruleLabel =
        c.ruleSnapshot?.description ||
        (c.ruleSnapshot?.ruleType === 'percentage'
          ? `${c.ruleSnapshot.ruleValue}%`
          : `${c.ruleSnapshot?.ruleValue ?? 0} FCFA`);
      movements.push({
        id: `comm-${c.id}`,
        type: 'commission_credit',
        direction: 'credit',
        amountXOF: c.amountXOF,
        reference: c.commissionReference || c.batchId,
        label: `Commission lot ${c.batchId} (${ruleLabel})`,
        status: c.status,
        date: createdIso,
      });

      for (const payout of c.payoutHistory || []) {
        const paidIso =
          payout.paidAt instanceof Date
            ? payout.paidAt.toISOString()
            : new Date(payout.paidAt).toISOString();
        movements.push({
          id: `cpay-${payout.payoutId}`,
          type: 'commission_payout',
          direction: 'debit',
          amountXOF: payout.amountXOF,
          reference: payout.paymentId || payout.payoutId,
          label: `Règlement direct commission (${c.commissionReference || c.batchId})`,
          status: 'paid',
          date: paidIso,
        });
      }
    }

    for (const w of withdrawals) {
      const createdIso =
        w.createdAt instanceof Date ? w.createdAt.toISOString() : new Date(w.createdAt).toISOString();
      if (w.status === 'paid') {
        movements.push({
          id: `wth-${w.id}`,
          type: 'withdrawal_paid',
          direction: 'debit',
          amountXOF: w.amountXOF,
          reference: w.transactionReference || w.reference,
          label: `Retrait payé (${w.operator} • ${w.beneficiaryPhone})`,
          status: w.status,
          date: w.paidAt || createdIso,
        });
      } else if (w.status === 'pending' || w.status === 'approved') {
        movements.push({
          id: `wth-${w.id}`,
          type: 'withdrawal_pending',
          direction: 'pending',
          amountXOF: w.amountXOF,
          reference: w.reference,
          label: `Retrait ${w.status === 'approved' ? 'approuvé' : 'en attente'} (${w.operator})`,
          status: w.status,
          date: createdIso,
        });
      } else {
        movements.push({
          id: `wth-${w.id}`,
          type: 'withdrawal_rejected',
          direction: 'pending',
          amountXOF: w.amountXOF,
          reference: w.reference,
          label: `Retrait refusé : ${w.rejectionReason || 'non motivé'}`,
          status: w.status,
          date: createdIso,
        });
      }
    }

    movements.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));

    return {
      vendorId: vendor.id,
      vendorName: vendor.businessName || vendor.fullName,
      balance,
      movements,
      commissionsCount: commissions.length,
      withdrawalsCount: withdrawals.length,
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

    const lockOwner = generateEntityId('WTHLCK');
    if (this.uniqueLockRepo) {
      const acquired = await this.uniqueLockRepo.acquireLock(
        'vendor_withdrawal_request',
        vendor.id,
        lockOwner
      );
      if (!acquired) {
        throw new ConflictError(
          'Une autre demande de retrait est déjà en cours de traitement pour votre compte. Veuillez patienter quelques instants.'
        );
      }
    }

    try {
      // Vérification du solde disponible sous verrou exclusif (anti-double retrait concurrent)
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

      if (this.notificationService) {
        try {
          await this.notificationService.notifyWithdrawalRequested({
            withdrawalId: newWithdrawal.id,
            reference,
            vendorId: vendor.id,
            vendorName: vendor.businessName || vendor.fullName,
            amountXOF: validated.amountXOF,
            operator: validated.operator,
          });
        } catch {
          // Non bloquant
        }
      }

      return newWithdrawal;
    } finally {
      if (this.uniqueLockRepo) {
        try {
          await this.uniqueLockRepo.releaseLock('vendor_withdrawal_request', vendor.id, lockOwner);
        } catch {
          // Ignore cleanup error
        }
      }
    }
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

    if (this.notificationService) {
      try {
        const vendor = await this.vendorRepo.findById(withdrawal.vendorId);
        await this.notificationService.notifyVendorWithdrawalProcessed({
          withdrawalId: updated.id,
          reference: updated.reference,
          vendorUserId: vendor?.userId ?? null,
          status: 'approved',
          amountXOF: updated.amountXOF,
        });
      } catch {
        // Non bloquant
      }
    }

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

    if (this.notificationService) {
      try {
        const vendor = await this.vendorRepo.findById(withdrawal.vendorId);
        await this.notificationService.notifyVendorWithdrawalProcessed({
          withdrawalId: updated.id,
          reference: updated.reference,
          vendorUserId: vendor?.userId ?? null,
          status: 'rejected',
          amountXOF: updated.amountXOF,
          reasonOrRef: validated.reason,
        });
      } catch {
        // Non bloquant
      }
    }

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

    const payoutLockOwner = generateEntityId('WTHPAY');
    if (this.uniqueLockRepo) {
      const acquired = await this.uniqueLockRepo.acquireLock(
        'withdrawal_payout',
        id,
        payoutLockOwner
      );
      if (!acquired) {
        throw new ConflictError(
          'Un règlement est déjà en cours de confirmation pour cette demande de retrait.'
        );
      }
    }

    try {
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

      if (this.notificationService) {
        try {
          const vendor = await this.vendorRepo.findById(withdrawal.vendorId);
          await this.notificationService.notifyVendorWithdrawalProcessed({
            withdrawalId: updated.id,
            reference: updated.reference,
            vendorUserId: vendor?.userId ?? null,
            status: 'paid',
            amountXOF: updated.amountXOF,
            reasonOrRef: `Réf. ${validated.transactionReference.trim()}`,
          });
        } catch {
          // Non bloquant
        }
      }

      return updated;
    } finally {
      if (this.uniqueLockRepo) {
        try {
          await this.uniqueLockRepo.releaseLock('withdrawal_payout', id, payoutLockOwner);
        } catch {
          // Ignore cleanup
        }
      }
    }
  }
}
