import {
  ITicketBatchRepository,
  IBatchAssignmentRepository,
  IPlanRepository,
  IPointOfSaleRepository,
  IVendorRepository,
  ICommissionRepository,
  IAuditLogRepository,
  IUniqueLockRepository,
} from '../repositories/interfaces/repository.interfaces';
import {
  TicketBatchEntity,
  BatchAssignmentEntity,
  CommissionEntity,
  CommissionPayoutRecord,
  PlanSnapshot,
} from '../domain/types';
import {
  createTicketBatchSchema,
  assignBatchSchema,
  recordBatchCollectionSchema,
  closeBatchSchema,
  payoutCommissionSchema,
  CreateTicketBatchInput,
  AssignBatchInput,
  RecordBatchCollectionInput,
  CloseBatchInput,
  PayoutCommissionInput,
} from '../domain/schemas';
import { ExecutionContext } from './interfaces/context.interface';
import {
  ForbiddenError,
  NotFoundError,
  BadRequestError,
  ConflictError,
} from '../errors/AppError';
import {
  calculateBatchFinancials,
  reconcileBatchAccounting,
  validateCommissionPayout,
} from '../domain/utils/accounting.utils';
import { validateBatchStatusTransition } from '../domain/utils/batch-state-machine';
import {
  generateEntityId,
  generateBatchNumber,
  generateCommissionReference,
} from '../domain/utils/id-generator';

export class BatchService {
  constructor(
    private batchRepo: ITicketBatchRepository,
    private assignmentRepo: IBatchAssignmentRepository,
    private planRepo: IPlanRepository,
    private posRepo: IPointOfSaleRepository,
    private vendorRepo: IVendorRepository,
    private commissionRepo: ICommissionRepository,
    private auditLogRepo: IAuditLogRepository,
    private uniqueLockRepo: IUniqueLockRepository
  ) {}

  private requireSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin') {
      throw new ForbiddenError('Seul le Super Admin est autorisé à effectuer cette opération sur les lots');
    }
  }

  /**
   * Création et préparation d'un lot de tickets.
   * - Rattachement obligatoire à un point de vente valide et actif.
   * - Forfait actif et disponible en vente physique.
   * - Snapshot immuable du forfait et de la règle de commission.
   * - Calcul et séparation des montants nominaux, dus et commissions.
   */
  async createBatch(input: CreateTicketBatchInput, context: ExecutionContext): Promise<TicketBatchEntity> {
    this.requireSuperAdmin(context);
    const validated = createTicketBatchSchema.parse(input);

    // 1. Vérifier le point de vente
    const pos = await this.posRepo.findById(validated.pointOfSaleId);
    if (!pos) {
      throw new NotFoundError(`Point de vente introuvable avec l'identifiant ${validated.pointOfSaleId}`);
    }
    if (pos.status !== 'active') {
      throw new BadRequestError(`Le point de vente "${pos.name}" est inactif ou fermé`);
    }

    // 2. Vérifier le forfait
    const plan = await this.planRepo.findById(validated.planId);
    if (!plan) {
      throw new NotFoundError(`Forfait introuvable avec l'identifiant ${validated.planId}`);
    }
    if (plan.status !== 'active') {
      throw new BadRequestError(`Le forfait "${plan.name}" n'est pas actif`);
    }
    if (!plan.availablePhysical) {
      throw new BadRequestError(`Le forfait "${plan.name}" n'est pas disponible pour la vente physique par lot`);
    }

    // 3. Calculs financiers
    const financials = calculateBatchFinancials(
      validated.quantity,
      plan.priceAmountXOF,
      validated.commissionRule
    );

    const planSnapshot: PlanSnapshot = {
      planId: plan.id,
      planName: plan.name,
      priceAmountXOF: plan.priceAmountXOF,
      timeAccountingMode: plan.timeAccountingMode,
      durationMinutes: plan.durationMinutes,
      calendarExpiryAfterFirstLoginMinutes: plan.calendarExpiryAfterFirstLoginMinutes,
      rateLimit: plan.rateLimit,
      mikrotikProfile: plan.mikrotikProfile,
    };

    // 4. Génération de référence et réservation de verrou d'unicité
    const now = new Date();
    const batchId = generateEntityId('LOT');
    const existingBatches = await this.batchRepo.findAll(1000);
    const sequenceNumber = existingBatches.length + 1;
    const batchNumber = generateBatchNumber(sequenceNumber, now.getFullYear());

    const lockAcquired = await this.uniqueLockRepo.acquireLock('batch_number', batchNumber, batchId);
    if (!lockAcquired) {
      throw new ConflictError(`Collision de référence : le numéro de lot "${batchNumber}" est déjà réservé`);
    }

    const batchData: Omit<TicketBatchEntity, 'id' | 'createdAt' | 'updatedAt'> = {
      batchNumber,
      planId: plan.id,
      planSnapshot,
      pointOfSaleId: pos.id,
      quantity: validated.quantity,
      totalNominalValueXOF: financials.totalNominalValueXOF,
      commissionRuleSnapshot: {
        ...validated.commissionRule,
        expectedCommissionAmountXOF: financials.expectedCommissionAmountXOF,
      },
      collectedAmountXOF: 0,
      dueAmountXOF: financials.totalNominalValueXOF,
      commissionEarnedXOF: financials.expectedCommissionAmountXOF,
      commissionPaidXOF: 0,
      discrepancyAmountXOF: 0,
      ticketsGeneratedCount: 0, // Les tickets seront générés lors de la mission MikroTik
      ticketsSoldKnownCount: 0,
      ticketsActiveCount: 0,
      ticketsExhaustedCount: 0,
      ticketsDisabledCount: 0,
      status: 'draft',
      generatedByUserId: context.actorId,
      assignedVendorId: validated.assignedVendorId || pos.assignedVendorId || null,
      assignedAt: null,
      reconciledByUserId: null,
      reconciledAt: null,
      closedByUserId: null,
      closedAt: null,
      settledByUserId: null,
      settledAt: null,
    };

    const newBatch = await this.batchRepo.create(batchData, batchId);

    await this.auditLogRepo.createLog({
      action: 'batch.create',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'ticket_batches',
      targetId: newBatch.id,
      changes: { after: newBatch as unknown as Record<string, unknown> },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return newBatch;
  }

  /**
   * Prépare et marque le lot comme 'generated' (prêt pour attribution physique).
   */
  async markBatchAsGenerated(
    batchId: string,
    context: ExecutionContext
  ): Promise<TicketBatchEntity> {
    this.requireSuperAdmin(context);

    const batch = await this.batchRepo.findById(batchId);
    if (!batch) {
      throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
    }

    validateBatchStatusTransition(batch.status, 'generated', {
      actorRole: context.actorRole,
      actorUserId: context.actorId,
    });

    const updated = await this.batchRepo.update(batch.id, {
      status: 'generated',
    });

    await this.auditLogRepo.createLog({
      action: 'batch.generate',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'ticket_batches',
      targetId: batch.id,
      changes: { before: { status: batch.status }, after: { status: 'generated' } },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }

  /**
   * Attribution explicite d'un lot à un point de vente et à un vendeur.
   */
  async assignBatch(
    batchId: string,
    input: AssignBatchInput,
    context: ExecutionContext
  ): Promise<{ batch: TicketBatchEntity; assignment: BatchAssignmentEntity }> {
    this.requireSuperAdmin(context);
    const validated = assignBatchSchema.parse(input);

    const batch = await this.batchRepo.findById(batchId);
    if (!batch) {
      throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
    }

    validateBatchStatusTransition(batch.status, 'assigned', {
      actorRole: context.actorRole,
      actorUserId: context.actorId,
    });

    const pos = await this.posRepo.findById(validated.pointOfSaleId);
    if (!pos || pos.status !== 'active') {
      throw new BadRequestError('Le point de vente spécifié pour l\'attribution est introuvable ou inactif');
    }

    const vendor = await this.vendorRepo.findById(validated.vendorId);
    if (!vendor || vendor.status !== 'active') {
      throw new BadRequestError('Le vendeur spécifié est introuvable ou inactif');
    }

    // Vérifier que le vendeur est bien habilité sur ce point de vente
    if (!vendor.pointOfSaleIds.includes(pos.id) && pos.assignedVendorId !== vendor.id) {
      throw new BadRequestError(`Le vendeur "${vendor.fullName}" n'est pas assigné au point de vente "${pos.name}"`);
    }

    const now = new Date();
    const assignmentId = generateEntityId('ASN');
    const assignment = await this.assignmentRepo.create(
      {
        batchId: batch.id,
        pointOfSaleId: pos.id,
        vendorId: vendor.id,
        assignedByUserId: context.actorId,
        handoverDate: now,
        initialDueAmountXOF: batch.totalNominalValueXOF,
        status: 'active',
        notes: validated.notes || null,
      },
      assignmentId
    );

    const updatedBatch = await this.batchRepo.update(batch.id, {
      status: 'assigned',
      pointOfSaleId: pos.id,
      assignedVendorId: vendor.id,
      assignedAt: now,
    });

    await this.auditLogRepo.createLog({
      action: 'batch.assign',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'ticket_batches',
      targetId: batch.id,
      changes: {
        before: { status: batch.status },
        after: {
          status: 'assigned',
          assignedVendorId: vendor.id,
          pointOfSaleId: pos.id,
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return { batch: updatedBatch, assignment };
  }

  /**
   * Enregistre la remise de fonds collectés par la vendeuse pour ce lot.
   */
  async recordBatchCollection(
    batchId: string,
    input: RecordBatchCollectionInput,
    context: ExecutionContext
  ): Promise<TicketBatchEntity> {
    this.requireSuperAdmin(context);
    const validated = recordBatchCollectionSchema.parse(input);

    const batch = await this.batchRepo.findById(batchId);
    if (!batch) {
      throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
    }

    if (batch.status !== 'assigned' && batch.status !== 'in_reconciliation') {
      throw new BadRequestError(
        `Impossible d'enregistrer un encaissement pour un lot au statut "${batch.status}". Le lot doit être au statut "assigned" ou "in_reconciliation"`
      );
    }

    const newCollected = batch.collectedAmountXOF + validated.collectedAmountXOF;
    const newDue = Math.max(0, batch.totalNominalValueXOF - (newCollected + batch.discrepancyAmountXOF));

    // Si le lot était 'assigned', le premier encaissement le passe en 'in_reconciliation'
    const newStatus = batch.status === 'assigned' ? 'in_reconciliation' : batch.status;

    const updated = await this.batchRepo.update(batch.id, {
      collectedAmountXOF: newCollected,
      dueAmountXOF: newDue,
      status: newStatus,
    });

    await this.auditLogRepo.createLog({
      action: 'batch.collection',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'ticket_batches',
      targetId: batch.id,
      changes: {
        before: { collectedAmountXOF: batch.collectedAmountXOF, dueAmountXOF: batch.dueAmountXOF },
        after: { collectedAmountXOF: newCollected, dueAmountXOF: newDue, paymentReference: validated.paymentReference },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }

  /**
   * Déclaration d'un écart (par un vendeur ou Super Admin).
   */
  async declareDiscrepancy(
    batchId: string,
    input: { amountXOF: number; reason: string },
    context: ExecutionContext
  ): Promise<TicketBatchEntity> {
    const batch = await this.batchRepo.findById(batchId);
    if (!batch) {
      throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
    }

    if (context.actorRole === 'vendor') {
      const vendor = await this.vendorRepo.findByUserId(context.actorId);
      if (!vendor || batch.assignedVendorId !== vendor.id) {
        throw new ForbiddenError('Un vendeur ne peut déclarer des écarts que sur ses propres lots');
      }
    }

    if (input.amountXOF <= 0 || !Number.isInteger(input.amountXOF)) {
      throw new BadRequestError('Le montant de l\'écart doit être un entier positif');
    }

    await this.auditLogRepo.createLog({
      action: 'batch.discrepancy_declared',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'ticket_batches',
      targetId: batch.id,
      changes: {
        after: {
          declaredAmountXOF: input.amountXOF,
          reason: input.reason,
          declaredByRole: context.actorRole,
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return batch;
  }

  /**
   * Clôture commerciale du lot après audit et réconciliation par le Super Admin.
   * - Vérifie l'équilibre comptable.
   * - Passe le lot au statut 'closed'.
   * - Crée ou débloque la commission officielle au statut 'payable'.
   */
  async reconcileAndCloseBatch(
    batchId: string,
    input: CloseBatchInput,
    context: ExecutionContext
  ): Promise<{ batch: TicketBatchEntity; commission: CommissionEntity }> {
    this.requireSuperAdmin(context);
    const validated = closeBatchSchema.parse(input);

    const batch = await this.batchRepo.findById(batchId);
    if (!batch) {
      throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
    }

    const totalDiscrepancy = batch.discrepancyAmountXOF + validated.approvedDiscrepancyAmountXOF;

    const reconciliation = reconcileBatchAccounting({
      totalNominalValueXOF: batch.totalNominalValueXOF,
      collectedAmountXOF: batch.collectedAmountXOF,
      commissionEarnedXOF: batch.commissionEarnedXOF,
      commissionPaidXOF: batch.commissionPaidXOF,
      discrepancyAmountXOF: totalDiscrepancy,
      isClosedByAdmin: true,
    });

    validateBatchStatusTransition(batch.status, 'closed', {
      actorRole: context.actorRole,
      actorUserId: context.actorId,
      isFullyBalanced: reconciliation.isBalanced,
    });

    const now = new Date();
    const updatedBatch = await this.batchRepo.update(batch.id, {
      status: 'closed',
      discrepancyAmountXOF: totalDiscrepancy,
      dueAmountXOF: reconciliation.dueAmountXOF,
      reconciledByUserId: context.actorId,
      reconciledAt: now,
      closedByUserId: context.actorId,
      closedAt: now,
    });

    // Création de l'enregistrement de commission payable
    const existingCommissions = await this.commissionRepo.findAll(1000);
    const commissionRef = generateCommissionReference(existingCommissions.length + 1, now.getFullYear());
    const commissionId = generateEntityId('COM');

    const commission = await this.commissionRepo.create(
      {
        commissionReference: commissionRef,
        vendorId: batch.assignedVendorId || '',
        pointOfSaleId: batch.pointOfSaleId,
        batchId: batch.id,
        nominalBatchValueXOF: batch.totalNominalValueXOF,
        amountXOF: batch.commissionEarnedXOF,
        paidAmountXOF: 0,
        remainingAmountXOF: batch.commissionEarnedXOF,
        ruleSnapshot: batch.commissionRuleSnapshot,
        status: 'payable', // Débloquée suite à la clôture Super Admin !
        triggerEvent: 'batch_closure',
        approvedByUserId: context.actorId,
        approvedAt: now,
        payoutHistory: [],
        notes: validated.notes || null,
      },
      commissionId
    );

    await this.auditLogRepo.createLog({
      action: 'batch.close_reconciled',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'ticket_batches',
      targetId: batch.id,
      changes: {
        before: { status: batch.status },
        after: { status: 'closed', commissionId: commission.id, approvedDiscrepancy: validated.approvedDiscrepancyAmountXOF },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return { batch: updatedBatch, commission };
  }

  /**
   * Enregistre un versement de commission (total ou partiel).
   */
  async payoutCommission(
    commissionId: string,
    input: PayoutCommissionInput,
    context: ExecutionContext
  ): Promise<{ commission: CommissionEntity; payoutRecord: CommissionPayoutRecord }> {
    this.requireSuperAdmin(context);
    const validated = payoutCommissionSchema.parse(input);

    const commission = await this.commissionRepo.findById(commissionId);
    if (!commission) {
      throw new NotFoundError(`Commission introuvable avec l'identifiant ${commissionId}`);
    }

    const validation = validateCommissionPayout(commission, validated.amountXOF);

    const now = new Date();
    const payoutRecord: CommissionPayoutRecord = {
      payoutId: generateEntityId('PAYOUT'),
      amountXOF: validated.amountXOF,
      paymentId: validated.payoutPaymentId,
      paidAt: now,
      paidByUserId: context.actorId,
    };

    const updatedCommission = await this.commissionRepo.update(commission.id, {
      paidAmountXOF: validation.newPaidAmountXOF,
      remainingAmountXOF: validation.newRemainingAmountXOF,
      status: validation.newStatus,
      payoutHistory: [...commission.payoutHistory, payoutRecord],
    });

    // Mettre à jour le batch lié
    const batch = await this.batchRepo.findById(commission.batchId);
    if (batch) {
      const newCommissionPaid = batch.commissionPaidXOF + validated.amountXOF;
      const isBatchSettled = validation.newStatus === 'paid_out' && batch.dueAmountXOF === 0;

      await this.batchRepo.update(batch.id, {
        commissionPaidXOF: newCommissionPaid,
        status: isBatchSettled ? 'settled' : batch.status,
        settledAt: isBatchSettled ? now : null,
        settledByUserId: isBatchSettled ? context.actorId : null,
      });
    }

    await this.auditLogRepo.createLog({
      action: 'commission.payout',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'commissions',
      targetId: commission.id,
      changes: {
        after: payoutRecord as unknown as Record<string, unknown>,
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return { commission: updatedCommission, payoutRecord };
  }

  /**
   * Gestion du retour et de la désactivation contrôlée de tickets physiques invendus.
   */
  async returnUnsoldTickets(
    batchId: string,
    input: { returnedCount: number; reason: string },
    context: ExecutionContext
  ): Promise<TicketBatchEntity> {
    this.requireSuperAdmin(context);

    if (!Number.isInteger(input.returnedCount) || input.returnedCount <= 0) {
      throw new BadRequestError('Le nombre de tickets retournés doit être un entier positif');
    }

    const batch = await this.batchRepo.findById(batchId);
    if (!batch) {
      throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
    }

    if (batch.status !== 'assigned' && batch.status !== 'in_reconciliation') {
      throw new BadRequestError(
        `Impossible de retourner des tickets sur un lot au statut "${batch.status}". Le lot doit être au statut "assigned" ou "in_reconciliation"`
      );
    }

    const newDisabled = batch.ticketsDisabledCount + input.returnedCount;
    if (newDisabled > batch.quantity) {
      throw new BadRequestError(
        `Le nombre total de tickets désactivés (${newDisabled}) ne peut pas dépasser la quantité du lot (${batch.quantity})`
      );
    }

    // Régularisation financière : la valeur des tickets retournés réduit le montant nominal exigible
    const returnedValueXOF = input.returnedCount * batch.planSnapshot.priceAmountXOF;
    const newDiscrepancy = batch.discrepancyAmountXOF + returnedValueXOF;
    const newDue = Math.max(0, batch.totalNominalValueXOF - (batch.collectedAmountXOF + newDiscrepancy));

    const updated = await this.batchRepo.update(batch.id, {
      ticketsDisabledCount: newDisabled,
      discrepancyAmountXOF: newDiscrepancy,
      dueAmountXOF: newDue,
      status: 'in_reconciliation',
    });

    await this.auditLogRepo.createLog({
      action: 'batch.return_unsold_tickets',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'ticket_batches',
      targetId: batch.id,
      changes: {
        after: {
          returnedCount: input.returnedCount,
          returnedValueXOF,
          reason: input.reason,
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }
}
