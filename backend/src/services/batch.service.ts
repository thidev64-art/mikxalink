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

    // 4. Génération de référence et réservation de verrou d'unicité avec boucle de réessai
    const now = new Date();
    const batchId = generateEntityId('LOT');
    const existingBatches = await this.batchRepo.findAll(1000);
    const baseSeq = existingBatches.length + 1;
    let batchNumber = '';
    let lockAcquired = false;

    for (let attempt = 0; attempt < 5; attempt++) {
      batchNumber = generateBatchNumber(baseSeq + attempt, now.getFullYear());
      lockAcquired = await this.uniqueLockRepo.acquireLock('batch_number', batchNumber, batchId);
      if (lockAcquired) break;
    }

    if (!lockAcquired) {
      throw new ConflictError(`Collision de référence : impossible de réserver un numéro de lot unique après plusieurs tentatives`);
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

    let newBatch: TicketBatchEntity;
    try {
      newBatch = await this.batchRepo.create(batchData, batchId);
    } catch (error) {
      await this.uniqueLockRepo.releaseLock('batch_number', batchNumber, batchId);
      throw error;
    }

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

    // Vérifier si le lot a déjà une attribution active
    const existingAssignment = await this.assignmentRepo.findByBatchId(batch.id);
    if (existingAssignment && existingAssignment.status === 'active') {
      throw new ConflictError(`Le lot "${batch.batchNumber}" a déjà une attribution active (ID: ${existingAssignment.id})`);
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

    let updatedBatch: TicketBatchEntity;
    try {
      updatedBatch = await this.batchRepo.update(batch.id, {
        status: 'assigned',
        pointOfSaleId: pos.id,
        assignedVendorId: vendor.id,
        assignedAt: now,
      });
    } catch (error) {
      // Rollback de l'attribution si la mise à jour du lot échoue
      await this.assignmentRepo.update(assignment.id, {
        status: 'revoked',
        notes: 'Attribution révoquée suite à l\'échec de mise à jour du lot',
      });
      throw error;
    }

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

    if (validated.collectedAmountXOF > batch.dueAmountXOF) {
      throw new BadRequestError(
        `Le montant collecté (${validated.collectedAmountXOF} FCFA) dépasse le montant restant dû (${batch.dueAmountXOF} FCFA) sur ce lot`
      );
    }

    // Protection anti-rejeu et unicité de la référence de paiement
    const lockAcquired = await this.uniqueLockRepo.acquireLock(
      'payment_reference',
      validated.paymentReference,
      batch.id
    );
    if (!lockAcquired) {
      throw new ConflictError(
        `La référence de paiement "${validated.paymentReference}" a déjà été enregistrée pour un encaissement`
      );
    }

    const newCollected = batch.collectedAmountXOF + validated.collectedAmountXOF;
    const newDue = Math.max(0, batch.totalNominalValueXOF - (newCollected + batch.discrepancyAmountXOF));

    // Si le lot était 'assigned', le premier encaissement le passe en 'in_reconciliation'
    const newStatus = batch.status === 'assigned' ? 'in_reconciliation' : batch.status;

    let updated: TicketBatchEntity;
    try {
      updated = await this.batchRepo.update(batch.id, {
        collectedAmountXOF: newCollected,
        dueAmountXOF: newDue,
        status: newStatus,
      });
    } catch (error) {
      // Libérer le verrou si l'écriture échoue
      await this.uniqueLockRepo.releaseLock('payment_reference', validated.paymentReference, batch.id);
      throw error;
    }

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

    if (batch.status !== 'assigned' && batch.status !== 'in_reconciliation') {
      throw new BadRequestError(
        `Impossible de déclarer un écart sur un lot au statut "${batch.status}". Le lot doit être au statut "assigned" ou "in_reconciliation"`
      );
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

    if (input.amountXOF > batch.dueAmountXOF) {
      throw new BadRequestError(
        `Le montant de l'écart déclaré (${input.amountXOF} FCFA) dépasse le montant restant dû (${batch.dueAmountXOF} FCFA) sur ce lot`
      );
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
   * - Passe le lot au statut 'closed' (ou 'settled' si commission à 0).
   * - Crée ou débloque la commission officielle au statut 'payable' (ou 'paid_out' si 0).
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

    if (batch.status !== 'assigned' && batch.status !== 'in_reconciliation') {
      throw new BadRequestError(
        `Impossible de clôturer un lot au statut "${batch.status}". Le lot doit être au statut "assigned" ou "in_reconciliation"`
      );
    }

    // Vérifier si une commission a déjà été générée pour ce lot
    const existingCommission = await this.commissionRepo.findByBatchId(batch.id);
    if (existingCommission) {
      throw new ConflictError(
        `Une commission a déjà été générée pour le lot "${batch.id}" (Ref: ${existingCommission.commissionReference})`
      );
    }

    // Détermination de l'écart total approuvé :
    // Si l'admin confirme l'écart déjà enregistré sur le lot (ex: régularisation de tickets invendus),
    // ou si aucun écart additionnel n'est fourni (0), on conserve l'écart existant.
    // Sinon, on calcule l'écart additionnel et on vérifie qu'il ne dépasse pas le solde restant dû.
    let totalDiscrepancy: number;
    let additionalDiscrepancy = 0;

    if (validated.approvedDiscrepancyAmountXOF === batch.discrepancyAmountXOF || validated.approvedDiscrepancyAmountXOF === 0) {
      totalDiscrepancy = batch.discrepancyAmountXOF;
    } else if (validated.approvedDiscrepancyAmountXOF > batch.discrepancyAmountXOF) {
      totalDiscrepancy = validated.approvedDiscrepancyAmountXOF;
      additionalDiscrepancy = totalDiscrepancy - batch.discrepancyAmountXOF;
    } else {
      totalDiscrepancy = batch.discrepancyAmountXOF + validated.approvedDiscrepancyAmountXOF;
      additionalDiscrepancy = validated.approvedDiscrepancyAmountXOF;
    }

    if (additionalDiscrepancy > batch.dueAmountXOF) {
      throw new BadRequestError(
        `Le montant d'écart approuvé (${additionalDiscrepancy} FCFA) ne peut pas dépasser le montant restant dû (${batch.dueAmountXOF} FCFA)`
      );
    }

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

    const isSettled = reconciliation.isSettled;
    const targetStatus = isSettled ? 'settled' : 'closed';
    if (isSettled) {
      validateBatchStatusTransition('closed', 'settled', {
        actorRole: context.actorRole,
        actorUserId: context.actorId,
        isCommissionPaid: true,
      });
    }

    const now = new Date();

    // Réservation du verrou d'unicité pour la commission avec boucle de réessai
    const existingCommissions = await this.commissionRepo.findAll(1000);
    const baseSeq = existingCommissions.length + 1;
    let commissionRef = '';
    let lockAcquired = false;
    const commissionId = generateEntityId('COM');

    for (let attempt = 0; attempt < 5; attempt++) {
      commissionRef = generateCommissionReference(baseSeq + attempt, now.getFullYear());
      lockAcquired = await this.uniqueLockRepo.acquireLock('commission_reference', commissionRef, commissionId);
      if (lockAcquired) break;
    }

    if (!lockAcquired) {
      throw new ConflictError(
        `Impossible d'obtenir une référence de commission unique pour le lot "${batch.id}"`
      );
    }

    // 1. Créer la commission en premier : si cette écriture échoue, le lot n'a jamais été altéré
    let commission: CommissionEntity;
    try {
      const initialCommissionStatus = batch.commissionEarnedXOF === 0 ? 'paid_out' : 'payable';
      commission = await this.commissionRepo.create(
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
          status: initialCommissionStatus,
          triggerEvent: 'batch_closure',
          approvedByUserId: context.actorId,
          approvedAt: now,
          payoutHistory: [],
          notes: validated.notes || null,
        },
        commissionId
      );
    } catch (err) {
      await this.uniqueLockRepo.releaseLock('commission_reference', commissionRef, commissionId);
      throw err;
    }

    // 2. Mettre à jour le lot
    let updatedBatch: TicketBatchEntity;
    try {
      updatedBatch = await this.batchRepo.update(batch.id, {
        status: targetStatus,
        discrepancyAmountXOF: totalDiscrepancy,
        dueAmountXOF: reconciliation.dueAmountXOF,
        reconciledByUserId: context.actorId,
        reconciledAt: now,
        closedByUserId: context.actorId,
        closedAt: now,
        settledByUserId: isSettled ? context.actorId : null,
        settledAt: isSettled ? now : null,
      });
    } catch (error) {
      // Si la mise à jour du lot échoue, supprimer la commission et libérer le verrou
      try {
        await this.commissionRepo.delete(commission.id);
      } catch (delErr) {
        // Log de suppression silencieux
      }
      await this.uniqueLockRepo.releaseLock('commission_reference', commissionRef, commissionId);
      throw error;
    }

    await this.auditLogRepo.createLog({
      action: 'batch.close_reconciled',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'ticket_batches',
      targetId: batch.id,
      changes: {
        before: { status: batch.status },
        after: { status: targetStatus, commissionId: commission.id, approvedDiscrepancy: validated.approvedDiscrepancyAmountXOF },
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

    // 1. Vérifier si ce versement a déjà été enregistré sur cette commission
    if (commission.payoutHistory.some((p) => p.paymentId === validated.payoutPaymentId)) {
      throw new ConflictError(
        `Le versement avec la référence "${validated.payoutPaymentId}" a déjà été enregistré pour cette commission`
      );
    }

    // 2. Verrou d'unicité global sur la référence de paiement de versement
    const lockAcquired = await this.uniqueLockRepo.acquireLock(
      'payout_payment_id',
      validated.payoutPaymentId,
      commission.id
    );
    if (!lockAcquired) {
      throw new ConflictError(
        `La référence de paiement de versement "${validated.payoutPaymentId}" est déjà utilisée pour un autre versement`
      );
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

    let updatedCommission: CommissionEntity;
    try {
      updatedCommission = await this.commissionRepo.update(commission.id, {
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
    } catch (error) {
      // Rollback de la commission pour restaurer le solde et l'historique exacts
      try {
        await this.commissionRepo.update(commission.id, {
          paidAmountXOF: commission.paidAmountXOF,
          remainingAmountXOF: commission.remainingAmountXOF,
          status: commission.status,
          payoutHistory: commission.payoutHistory,
        });
      } catch (rollbackErr) {
        // Silencieux pour propager l'erreur d'origine
      }
      await this.uniqueLockRepo.releaseLock('payout_payment_id', validated.payoutPaymentId, commission.id);
      throw error;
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
    input: { returnedCount: number; reason: string; returnReference?: string },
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

    if (batch.ticketsSoldKnownCount + newDisabled > batch.quantity) {
      throw new BadRequestError(
        `Le nombre cumulé de tickets vendus (${batch.ticketsSoldKnownCount}) et désactivés/retournés (${newDisabled}) dépasse la quantité totale du lot (${batch.quantity})`
      );
    }

    // Régularisation financière : la valeur des tickets retournés réduit le montant nominal exigible
    const returnedValueXOF = input.returnedCount * batch.planSnapshot.priceAmountXOF;
    if (returnedValueXOF > batch.dueAmountXOF) {
      throw new BadRequestError(
        `La valeur des tickets retournés (${returnedValueXOF} FCFA) dépasse le montant restant dû (${batch.dueAmountXOF} FCFA) sur ce lot`
      );
    }

    // Verrouillage de la référence de retour si fournie (anti-rejeu)
    if (input.returnReference) {
      const lockAcquired = await this.uniqueLockRepo.acquireLock(
        'returned_tickets_ref',
        input.returnReference,
        batch.id
      );
      if (!lockAcquired) {
        throw new ConflictError(
          `La référence de retour "${input.returnReference}" a déjà été traitée pour un retour de tickets`
        );
      }
    }

    const newDiscrepancy = batch.discrepancyAmountXOF + returnedValueXOF;
    const newDue = Math.max(0, batch.totalNominalValueXOF - (batch.collectedAmountXOF + newDiscrepancy));

    let updated: TicketBatchEntity;
    try {
      updated = await this.batchRepo.update(batch.id, {
        ticketsDisabledCount: newDisabled,
        discrepancyAmountXOF: newDiscrepancy,
        dueAmountXOF: newDue,
        status: 'in_reconciliation',
      });
    } catch (error) {
      if (input.returnReference) {
        await this.uniqueLockRepo.releaseLock('returned_tickets_ref', input.returnReference, batch.id);
      }
      throw error;
    }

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
          returnReference: input.returnReference || null,
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }

  /**
   * Consultation sécurisée d'un lot par son ID avec cloisonnement vendeur strict.
   */
  async getBatchById(batchId: string, context: ExecutionContext): Promise<TicketBatchEntity> {
    const batch = await this.batchRepo.findById(batchId);
    if (!batch) {
      throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
    }

    if (context.actorRole === 'vendor') {
      const vendor = await this.vendorRepo.findByUserId(context.actorId);
      if (!vendor || batch.assignedVendorId !== vendor.id) {
        throw new ForbiddenError('Accès non autorisé aux données de ce lot');
      }
    }

    return batch;
  }

  /**
   * Liste des lots pour un vendeur donné avec contrôle de cloisonnement.
   */
  async listBatchesForVendor(vendorId: string, context: ExecutionContext): Promise<TicketBatchEntity[]> {
    if (context.actorRole === 'vendor') {
      const currentVendor = await this.vendorRepo.findByUserId(context.actorId);
      if (!currentVendor || currentVendor.id !== vendorId) {
        throw new ForbiddenError('Un vendeur ne peut consulter que ses propres lots');
      }
    }
    return this.batchRepo.findByVendorId(vendorId);
  }

  /**
   * Liste des lots pour un point de vente donné avec contrôle de cloisonnement.
   */
  async listBatchesByPointOfSale(
    pointOfSaleId: string,
    context: ExecutionContext
  ): Promise<TicketBatchEntity[]> {
    const pos = await this.posRepo.findById(pointOfSaleId);
    if (!pos) {
      throw new NotFoundError(`Point de vente introuvable avec l'identifiant ${pointOfSaleId}`);
    }

    if (context.actorRole === 'vendor') {
      const currentVendor = await this.vendorRepo.findByUserId(context.actorId);
      if (!currentVendor || (pos.assignedVendorId !== currentVendor.id && !currentVendor.pointOfSaleIds.includes(pos.id))) {
        throw new ForbiddenError('Accès non autorisé aux lots de ce point de vente');
      }
    }

    return this.batchRepo.findByPointOfSaleId(pointOfSaleId);
  }

  /**
   * Liste complète des lots (réservée au Super Admin).
   */
  async listAllBatches(context: ExecutionContext): Promise<TicketBatchEntity[]> {
    this.requireSuperAdmin(context);
    return this.batchRepo.findAll(200);
  }
}
