import {
  ITicketBatchRepository,
  IBatchAssignmentRepository,
  IPlanRepository,
  IPointOfSaleRepository,
  IVendorRepository,
  ICommissionRepository,
  IAuditLogRepository,
  IUniqueLockRepository,
  ITransactionRunner,
  ITicketRepository,
} from '../repositories/interfaces/repository.interfaces';
import {
  TicketBatchEntity,
  BatchAssignmentEntity,
  CommissionEntity,
  CommissionPayoutRecord,
  BatchCollectionRecord,
  BatchReturnRecord,
  BatchDiscrepancyRecord,
  PlanSnapshot,
  TicketEntity,
} from '../domain/types';
import {
  createTicketBatchSchema,
  assignBatchSchema,
  recordBatchCollectionSchema,
  closeBatchSchema,
  payoutCommissionSchema,
  declareDiscrepancySchema,
  returnUnsoldTicketsSchema,
  CreateTicketBatchInput,
  AssignBatchInput,
  RecordBatchCollectionInput,
  CloseBatchInput,
  PayoutCommissionInput,
  DeclareDiscrepancyInput,
  ReturnUnsoldTicketsInput,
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
  recalculateCommissionAfterReturns,
} from '../domain/utils/accounting.utils';
import { validateBatchStatusTransition } from '../domain/utils/batch-state-machine';
import {
  generateEntityId,
  generateBatchNumber,
} from '../domain/utils/id-generator';
import { TicketService } from './ticket.service';

export class BatchService {
  constructor(
    private batchRepo: ITicketBatchRepository,
    private assignmentRepo: IBatchAssignmentRepository,
    private planRepo: IPlanRepository,
    private posRepo: IPointOfSaleRepository,
    private vendorRepo: IVendorRepository,
    private commissionRepo: ICommissionRepository,
    private auditLogRepo: IAuditLogRepository,
    private uniqueLockRepo: IUniqueLockRepository,
    private transactionRunner?: ITransactionRunner,
    protected ticketRepo?: ITicketRepository,
    private ticketService?: TicketService
  ) {}

  private async executeTx<T>(operation: (tx?: any) => Promise<T>): Promise<T> {
    if (this.transactionRunner) {
      return this.transactionRunner.runTransaction(operation);
    }
    return operation(undefined);
  }

  private requireSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin') {
      throw new ForbiddenError('Seul le Super Admin est autorisé à effectuer cette opération sur les lots');
    }
  }

  /**
   * Vérifie formellement la conformité d'un ticket individuel pour un retour d'invendu.
   */
  private validateTicketForReturn(ticket: TicketEntity, batch: TicketBatchEntity): void {
    if (ticket.batchId !== batch.id) {
      throw new BadRequestError(`Le ticket "${ticket.code}" n'appartient pas au lot "${batch.batchNumber}"`);
    }
    if (ticket.originPointOfSaleId !== batch.pointOfSaleId) {
      throw new BadRequestError(
        `Le ticket "${ticket.code}" ne correspond pas au point de vente d'origine du lot`
      );
    }
    if (ticket.status === 'disabled') {
      throw new BadRequestError(`Le ticket "${ticket.code}" a déjà été retourné ou désactivé`);
    }
    if (
      ticket.status === 'sold' ||
      ticket.status === 'active' ||
      ticket.status === 'exhausted' ||
      ticket.status === 'expired' ||
      ticket.firstLoginAt !== null
    ) {
      throw new BadRequestError(
        `Le ticket "${ticket.code}" est déjà utilisé ou vendu et ne peut pas être retourné`
      );
    }
    if (ticket.status !== 'available' && ticket.status !== 'assigned') {
      throw new BadRequestError(
        `Le ticket "${ticket.code}" est au statut "${ticket.status}" et ne peut pas être retourné`
      );
    }
  }

  /**
   * Création et préparation d'un lot de tickets.
   * - Rattachement à un point de vente optionnel lors de la préparation préalable du lot.
   * - Forfait actif et disponible en vente physique.
   * - Snapshot immuable du forfait et de la règle de commission.
   * - Mémorisation des options de génération (longueur, préfixe, mode vc/up).
   * - Calcul et séparation des montants nominaux, dus et commissions.
   */
  async createBatch(input: CreateTicketBatchInput, context: ExecutionContext): Promise<TicketBatchEntity> {
    this.requireSuperAdmin(context);
    const validated = createTicketBatchSchema.parse(input);

    // 1. Vérifier le point de vente (obligatoire pour tout lot physique - Mission 04.3C-2)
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
      dataLimitBytes: plan.dataLimitBytes ?? null,
      expirationMode: plan.expirationMode ?? 'remove',
      lockToMacOnFirstLogin: plan.lockToMacOnFirstLogin ?? true,
      sharedUsers: plan.sharedUsers ?? 1,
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
      batchGenerationOptions: {
        codeLength: validated.codeLength,
        ticketPrefix: validated.ticketPrefix ? validated.ticketPrefix.trim().toUpperCase() : null,
        voucherMode: validated.voucherMode,
      },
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
      ticketsGeneratedCount: 0,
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
      collectionHistory: [],
      returnHistory: [],
      discrepancyDeclarations: [],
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
   * Si TicketService est injecté et que les tickets n'ont pas encore été créés, déclenche leur génération.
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

    if (this.ticketService && batch.ticketsGeneratedCount === 0) {
      await this.ticketService.generateTicketsForBatch(batch.id, context);
      const refreshed = await this.batchRepo.findById(batch.id);
      return refreshed || batch;
    }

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
   * Transaction Firestore multi-documents atomique avec idempotence durable (si transactionRunner actif),
   * ou mode séquentiel avec compensation (si sans transactionRunner).
   */
  async assignBatch(
    batchId: string,
    input: AssignBatchInput,
    context: ExecutionContext
  ): Promise<{ batch: TicketBatchEntity; assignment: BatchAssignmentEntity }> {
    this.requireSuperAdmin(context);
    const validated = assignBatchSchema.parse(input);

    if (this.transactionRunner) {
      return this.transactionRunner.runTransaction(async (tx) => {
        // 1. Lectures transactionnelles préalables (Reads before writes)
        const batch = await this.batchRepo.findById(batchId, tx);
        if (!batch) {
          throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
        }

        const existingAssignment = await this.assignmentRepo.findByBatchId(batch.id, tx);

        // 2. Détection d'un rejeu idempotent
        if (batch.status === 'assigned' && existingAssignment && existingAssignment.status === 'active') {
          if (
            existingAssignment.pointOfSaleId === validated.pointOfSaleId &&
            existingAssignment.vendorId === validated.vendorId
          ) {
            return { batch, assignment: existingAssignment };
          }
          throw new ConflictError(
            `Le lot "${batch.batchNumber}" a déjà une attribution active (ID: ${existingAssignment.id}) pour un autre vendeur ou point de vente`
          );
        }

        validateBatchStatusTransition(batch.status, 'assigned', {
          actorRole: context.actorRole,
          actorUserId: context.actorId,
        });

        if (validated.pointOfSaleId !== batch.pointOfSaleId) {
          throw new BadRequestError(
            `Le point de vente spécifié (${validated.pointOfSaleId}) ne correspond pas au point de vente d'origine du lot (${batch.pointOfSaleId})`
          );
        }

        const pos = await this.posRepo.findById(validated.pointOfSaleId, tx);
        if (!pos || pos.status !== 'active') {
          throw new BadRequestError('Le point de vente spécifié pour l\'attribution est introuvable ou inactif');
        }

        const vendor = await this.vendorRepo.findById(validated.vendorId, tx);
        if (!vendor || vendor.status !== 'active') {
          throw new BadRequestError('Le vendeur spécifié est introuvable ou inactif');
        }

        if (!vendor.pointOfSaleIds.includes(pos.id) && pos.assignedVendorId !== vendor.id) {
          throw new BadRequestError(`Le vendeur "${vendor.fullName}" n'est pas assigné au point de vente "${pos.name}"`);
        }

        if (existingAssignment && existingAssignment.status === 'active') {
          throw new ConflictError(`Le lot "${batch.batchNumber}" a déjà une attribution active (ID: ${existingAssignment.id})`);
        }

        const now = new Date();
        const assignmentId = generateEntityId('ASN');

        // 3. Écritures atomiques (Writes after reads - exactement 3 opérations légères)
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
          assignmentId,
          tx
        );

        const updatedBatch = await this.batchRepo.update(
          batch.id,
          {
            status: 'assigned',
            assignedVendorId: vendor.id,
            assignedAt: now,
          },
          tx,
          batch
        );

        await this.auditLogRepo.createLog(
          {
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
          },
          tx
        );

        return { batch: updatedBatch, assignment };
      });
    }

    // Mode séquentiel avec compensation (fallback sans TransactionRunner)
    const batch = await this.batchRepo.findById(batchId);
    if (!batch) {
      throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
    }

    validateBatchStatusTransition(batch.status, 'assigned', {
      actorRole: context.actorRole,
      actorUserId: context.actorId,
    });

    if (validated.pointOfSaleId !== batch.pointOfSaleId) {
      throw new BadRequestError(
        `Le point de vente spécifié (${validated.pointOfSaleId}) ne correspond pas au point de vente d'origine du lot (${batch.pointOfSaleId})`
      );
    }

    const pos = await this.posRepo.findById(validated.pointOfSaleId);
    if (!pos || pos.status !== 'active') {
      throw new BadRequestError('Le point de vente spécifié pour l\'attribution est introuvable ou inactif');
    }

    const vendor = await this.vendorRepo.findById(validated.vendorId);
    if (!vendor || vendor.status !== 'active') {
      throw new BadRequestError('Le vendeur spécifié est introuvable ou inactif');
    }

    if (!vendor.pointOfSaleIds.includes(pos.id) && pos.assignedVendorId !== vendor.id) {
      throw new BadRequestError(`Le vendeur "${vendor.fullName}" n'est pas assigné au point de vente "${pos.name}"`);
    }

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
        assignedVendorId: vendor.id,
        assignedAt: now,
      });
    } catch (error) {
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
   * Transaction Firestore atomique, idempotence durable sur collectionHistory et unique_locks.
   */
  async recordBatchCollection(
    batchId: string,
    input: RecordBatchCollectionInput,
    context: ExecutionContext
  ): Promise<TicketBatchEntity> {
    this.requireSuperAdmin(context);
    const validated = recordBatchCollectionSchema.parse(input);

    if (this.transactionRunner) {
      return this.transactionRunner.runTransaction(async (tx) => {
        // 1. Lecture préalable (Read before write)
        const batch = await this.batchRepo.findById(batchId, tx);
        if (!batch) {
          throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
        }

        if (batch.status !== 'assigned' && batch.status !== 'in_reconciliation') {
          throw new BadRequestError(
            `Impossible d'enregistrer un encaissement pour un lot au statut "${batch.status}". Le lot doit être au statut "assigned" ou "in_reconciliation"`
          );
        }

        // 2. Vérification d'idempotence durable sur l'historique du lot
        const normPaymentRef = validated.paymentReference.trim().toUpperCase();
        const existingRecord = (batch.collectionHistory || []).find(
          (c) => c.paymentReference.trim().toUpperCase() === normPaymentRef
        );

        if (existingRecord) {
          if (existingRecord.amountXOF === validated.collectedAmountXOF) {
            // Rejeu idempotent exact : retourner l'état actuel sans double comptabilisation
            return batch;
          }
          // Conflit : même référence avec un payload différent
          throw new ConflictError(
            `Conflit d'idempotence : la référence de paiement "${validated.paymentReference}" a déjà été enregistrée pour ce lot avec un montant différent (${existingRecord.amountXOF} FCFA vs ${validated.collectedAmountXOF} FCFA)`
          );
        }

        if (validated.collectedAmountXOF > batch.dueAmountXOF) {
          throw new BadRequestError(
            `Le montant collecté (${validated.collectedAmountXOF} FCFA) dépasse le montant restant dû (${batch.dueAmountXOF} FCFA) sur ce lot`
          );
        }

        // 3. Réservation durable de la référence financière dans les verrous uniques
        const lockAcquired = await this.uniqueLockRepo.acquireLock(
          'payment_reference',
          validated.paymentReference,
          batch.id,
          tx
        );
        if (!lockAcquired) {
          throw new ConflictError(
            `La référence de paiement "${validated.paymentReference}" a déjà été enregistrée pour un encaissement`
          );
        }

        const newCollected = batch.collectedAmountXOF + validated.collectedAmountXOF;
        const newDue = Math.max(0, batch.totalNominalValueXOF - (newCollected + batch.discrepancyAmountXOF));
        const newStatus = batch.status === 'assigned' ? 'in_reconciliation' : batch.status;
        const now = new Date();

        const newRecord: BatchCollectionRecord = {
          collectionId: generateEntityId('COL'),
          paymentReference: normPaymentRef,
          amountXOF: validated.collectedAmountXOF,
          collectedAt: now,
          collectedByUserId: context.actorId,
          notes: validated.notes || null,
        };

        // 4. Écritures atomiques
        const updated = await this.batchRepo.update(
          batch.id,
          {
            collectedAmountXOF: newCollected,
            dueAmountXOF: newDue,
            status: newStatus,
            collectionHistory: [...(batch.collectionHistory || []), newRecord],
          },
          tx,
          batch
        );

        await this.auditLogRepo.createLog(
          {
            action: 'batch.collection',
            actorId: context.actorId,
            actorRole: context.actorRole,
            targetEntity: 'ticket_batches',
            targetId: batch.id,
            changes: {
              before: { collectedAmountXOF: batch.collectedAmountXOF, dueAmountXOF: batch.dueAmountXOF },
              after: {
                collectedAmountXOF: newCollected,
                dueAmountXOF: newDue,
                paymentReference: validated.paymentReference,
              },
            },
            ipAddress: context.ipAddress ?? null,
            userAgent: context.userAgent ?? null,
          },
          tx
        );

        return updated;
      });
    }

    // Mode séquentiel avec compensation (fallback sans TransactionRunner)
    const batch = await this.batchRepo.findById(batchId);
    if (!batch) {
      throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
    }

    if (batch.status !== 'assigned' && batch.status !== 'in_reconciliation') {
      throw new BadRequestError(
        `Impossible d'enregistrer un encaissement pour un lot au statut "${batch.status}". Le lot doit être au statut "assigned" ou "in_reconciliation"`
      );
    }

    // Vérification d'idempotence durable sur l'historique du lot AVANT acquisition de verrou
    const normPaymentRef = validated.paymentReference.trim().toUpperCase();
    const existingRecord = (batch.collectionHistory || []).find(
      (c) => c.paymentReference.trim().toUpperCase() === normPaymentRef
    );

    if (existingRecord) {
      if (existingRecord.amountXOF === validated.collectedAmountXOF) {
        return batch;
      }
      throw new ConflictError(
        `Conflit d'idempotence : la référence de paiement "${validated.paymentReference}" a déjà été enregistrée pour ce lot avec un montant différent (${existingRecord.amountXOF} FCFA vs ${validated.collectedAmountXOF} FCFA)`
      );
    }

    if (validated.collectedAmountXOF > batch.dueAmountXOF) {
      throw new BadRequestError(
        `Le montant collecté (${validated.collectedAmountXOF} FCFA) dépasse le montant restant dû (${batch.dueAmountXOF} FCFA) sur ce lot`
      );
    }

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
    const newStatus = batch.status === 'assigned' ? 'in_reconciliation' : batch.status;

    let updated: TicketBatchEntity;
    try {
      updated = await this.batchRepo.update(batch.id, {
        collectedAmountXOF: newCollected,
        dueAmountXOF: newDue,
        status: newStatus,
        collectionHistory: [
          ...(batch.collectionHistory || []),
          {
            collectionId: generateEntityId('COL'),
            paymentReference: validated.paymentReference.trim().toUpperCase(),
            amountXOF: validated.collectedAmountXOF,
            collectedAt: new Date(),
            collectedByUserId: context.actorId,
            notes: validated.notes || null,
          },
        ],
      });
    } catch (error) {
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
   * Enregistre la déclaration dans le document du lot (discrepancyDeclarations)
   * avec statut 'pending' et conserve la traçabilité complète dans audit_logs.
   */
  async declareDiscrepancy(
    batchId: string,
    input: DeclareDiscrepancyInput,
    context: ExecutionContext
  ): Promise<TicketBatchEntity> {
    const validated = declareDiscrepancySchema.parse(input);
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

    if (validated.amountXOF > batch.dueAmountXOF) {
      throw new BadRequestError(
        `Le montant de l'écart déclaré (${validated.amountXOF} FCFA) dépasse le montant restant dû (${batch.dueAmountXOF} FCFA) sur ce lot`
      );
    }

    // Détection d'un rejeu idempotent : même montant, même motif et même déclarant
    const normReason = validated.reason.trim().toLowerCase();
    const existing = (batch.discrepancyDeclarations || []).find(
      (d) =>
        d.amountXOF === validated.amountXOF &&
        d.reason.trim().toLowerCase() === normReason &&
        d.declaredByUserId === context.actorId
    );

    if (existing) {
      return batch;
    }

    const now = new Date();
    const declarationRecord: BatchDiscrepancyRecord = {
      declarationId: generateEntityId('DISC'),
      amountXOF: validated.amountXOF,
      reason: validated.reason.trim(),
      declaredByUserId: context.actorId,
      declaredByRole: context.actorRole,
      declaredAt: now,
      status: 'pending',
    };

    const updated = await this.batchRepo.update(
      batch.id,
      {
        discrepancyDeclarations: [...(batch.discrepancyDeclarations || []), declarationRecord],
      },
      undefined,
      batch
    );

    await this.auditLogRepo.createLog({
      action: 'batch.discrepancy_declared',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'ticket_batches',
      targetId: batch.id,
      changes: {
        after: {
          declarationId: declarationRecord.declarationId,
          declaredAmountXOF: validated.amountXOF,
          reason: validated.reason,
          declaredByRole: context.actorRole,
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return updated;
  }

  /**
   * Clôture commerciale du lot après audit et réconciliation par le Super Admin.
   * Transaction Firestore multi-documents atomique (ticket_batches, commissions, unique_locks, audit_logs).
   */
  async reconcileAndCloseBatch(
    batchId: string,
    input: CloseBatchInput,
    context: ExecutionContext
  ): Promise<{ batch: TicketBatchEntity; commission: CommissionEntity }> {
    this.requireSuperAdmin(context);
    const validated = closeBatchSchema.parse(input);

    return this.executeTx(async (tx) => {
      // 1. Lectures préalables (Reads before writes)
      const batch = await this.batchRepo.findById(batchId, tx);
      if (!batch) {
        throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
      }

      const existingCommission = await this.commissionRepo.findByBatchId(batch.id, tx);

      // 2. Détection d'un rejeu idempotent
      if (batch.status === 'closed' || batch.status === 'settled') {
        if (existingCommission) {
          if (
            validated.approvedDiscrepancyAmountXOF === batch.discrepancyAmountXOF ||
            validated.approvedDiscrepancyAmountXOF === 0
          ) {
            // Rejeu idempotent exact : retourner l'état déjà validé
            return { batch, commission: existingCommission };
          }
          throw new ConflictError(
            `Le lot "${batch.batchNumber}" est déjà clôturé avec un écart approuvé de ${batch.discrepancyAmountXOF} FCFA (demandé: ${validated.approvedDiscrepancyAmountXOF} FCFA)`
          );
        }
        throw new ConflictError(`Le lot "${batch.batchNumber}" est déjà clôturé`);
      }

      if (batch.status !== 'assigned' && batch.status !== 'in_reconciliation') {
        throw new BadRequestError(
          `Impossible de clôturer un lot au statut "${batch.status}". Le lot doit être au statut "assigned" ou "in_reconciliation"`
        );
      }

      if (existingCommission) {
        throw new ConflictError(
          `Une commission a déjà été générée pour le lot "${batch.id}" (Ref: ${existingCommission.commissionReference})`
        );
      }

      // 3. Calculs financiers et comptables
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
      // Dérivation déterministe de la référence de commission à partir du lot (Règle Mission 04.4-E)
      // Suppression de findAll(1000, tx) pour éviter le dépassement de limite et les contentions Firestore
      const commissionRef = batch.batchNumber.startsWith('LOT-')
        ? batch.batchNumber.replace('LOT-', 'COM-')
        : `COM-${batch.batchNumber}`;
      const commissionId = generateEntityId('COM');

      const lockAcquired = await this.uniqueLockRepo.acquireLock(
        'commission_reference',
        commissionRef,
        commissionId,
        tx
      );

      if (!lockAcquired) {
        throw new ConflictError(
          `La référence de commission "${commissionRef}" pour le lot "${batch.batchNumber}" est déjà réservée`
        );
      }

      // 4. Écritures atomiques multi-documents
      const initialCommissionStatus = batch.commissionEarnedXOF === 0 ? 'paid_out' : 'payable';
      const commission = await this.commissionRepo.create(
        {
          commissionReference: commissionRef,
          vendorId: batch.assignedVendorId || '',
          pointOfSaleId: batch.pointOfSaleId || '',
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
        commissionId,
        tx
      );

      const updatedBatch = await this.batchRepo.update(
        batch.id,
        {
          status: targetStatus,
          discrepancyAmountXOF: totalDiscrepancy,
          dueAmountXOF: reconciliation.dueAmountXOF,
          reconciledByUserId: context.actorId,
          reconciledAt: now,
          closedByUserId: context.actorId,
          closedAt: now,
          settledByUserId: isSettled ? context.actorId : null,
          settledAt: isSettled ? now : null,
          discrepancyDeclarations: (batch.discrepancyDeclarations || []).map((d) =>
            d.status === 'pending' ? { ...d, status: 'approved' as const } : d
          ),
        },
        tx,
        batch
      );

      await this.auditLogRepo.createLog(
        {
          action: 'batch.close_reconciled',
          actorId: context.actorId,
          actorRole: context.actorRole,
          targetEntity: 'ticket_batches',
          targetId: batch.id,
          changes: {
            before: { status: batch.status },
            after: {
              status: targetStatus,
              commissionId: commission.id,
              approvedDiscrepancy: validated.approvedDiscrepancyAmountXOF,
            },
          },
          ipAddress: context.ipAddress ?? null,
          userAgent: context.userAgent ?? null,
        },
        tx
      );

      return { batch: updatedBatch, commission };
    });
  }

  /**
   * Enregistre un versement de commission (total ou partiel).
   * Transaction Firestore multi-documents atomique avec idempotence stricte.
   */
  async payoutCommission(
    commissionId: string,
    input: PayoutCommissionInput,
    context: ExecutionContext
  ): Promise<{ commission: CommissionEntity; payoutRecord: CommissionPayoutRecord }> {
    this.requireSuperAdmin(context);
    const validated = payoutCommissionSchema.parse(input);

    if (this.transactionRunner) {
      return this.transactionRunner.runTransaction(async (tx) => {
        // 1. Lectures préalables (Reads before writes)
        const commission = await this.commissionRepo.findById(commissionId, tx);
        if (!commission) {
          throw new NotFoundError(`Commission introuvable avec l'identifiant ${commissionId}`);
        }

        // 2. Détection d'un rejeu idempotent sur l'historique inaltérable
        const normPaymentId = validated.payoutPaymentId.trim().toUpperCase();
        const existingPayout = commission.payoutHistory.find(
          (p) => p.paymentId.trim().toUpperCase() === normPaymentId
        );

        if (existingPayout) {
          if (existingPayout.amountXOF === validated.amountXOF) {
            // Rejeu idempotent exact : renvoyer l'état existant sans double débit
            return { commission, payoutRecord: existingPayout };
          }
          throw new ConflictError(
            `Le versement avec la référence "${validated.payoutPaymentId}" a déjà été enregistré pour cette commission avec un montant différent (${existingPayout.amountXOF} FCFA vs ${validated.amountXOF} FCFA)`
          );
        }

        // 3. Lectures préalables (Reads before writes) : lecture du lot associé avant toute écriture/verrou
        const batch = await this.batchRepo.findById(commission.batchId, tx);

        // Verrou d'unicité global durable sur la référence de paiement de versement
        const lockAcquired = await this.uniqueLockRepo.acquireLock(
          'payout_payment_id',
          validated.payoutPaymentId,
          commission.id,
          tx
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
          paymentId: normPaymentId,
          paidAt: now,
          paidByUserId: context.actorId,
        };

        // 4. Écritures atomiques multi-documents
        const updatedCommission = await this.commissionRepo.update(
          commission.id,
          {
            paidAmountXOF: validation.newPaidAmountXOF,
            remainingAmountXOF: validation.newRemainingAmountXOF,
            status: validation.newStatus,
            payoutHistory: [...commission.payoutHistory, payoutRecord],
          },
          tx,
          commission
        );

        if (batch) {
          const newCommissionPaid = batch.commissionPaidXOF + validated.amountXOF;
          const isBatchSettled = validation.newStatus === 'paid_out' && batch.dueAmountXOF === 0;

          await this.batchRepo.update(
            batch.id,
            {
              commissionPaidXOF: newCommissionPaid,
              status: isBatchSettled ? 'settled' : batch.status,
              settledAt: isBatchSettled ? now : null,
              settledByUserId: isBatchSettled ? context.actorId : null,
            },
            tx,
            batch
          );
        }

        await this.auditLogRepo.createLog(
          {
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
          },
          tx
        );

        return { commission: updatedCommission, payoutRecord };
      });
    }

    // Mode séquentiel avec compensation (fallback sans TransactionRunner)
    const commission = await this.commissionRepo.findById(commissionId);
    if (!commission) {
      throw new NotFoundError(`Commission introuvable avec l'identifiant ${commissionId}`);
    }

    if (commission.payoutHistory.some((p) => p.paymentId === validated.payoutPaymentId)) {
      throw new ConflictError(
        `Le versement avec la référence "${validated.payoutPaymentId}" a déjà été enregistré pour cette commission`
      );
    }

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
      try {
        await this.commissionRepo.update(commission.id, {
          paidAmountXOF: commission.paidAmountXOF,
          remainingAmountXOF: commission.remainingAmountXOF,
          status: commission.status,
          payoutHistory: commission.payoutHistory,
        });
      } catch (rollbackErr) {}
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
   * - Vérification d'intégrité de chaque ticket (existence, lot, POS, non-utilisé, non-vendu, statut available/assigned).
   * - Désactivation formelle dans ticketRepo (status: 'disabled').
   * - Recalcul exact de la commission exigible (commissionEarnedXOF) selon la règle commerciale.
   * - Transaction Firestore atomique, traçabilité durable dans returnHistory et protection anti-rejeu.
   */
  async returnUnsoldTickets(
    batchId: string,
    input: ReturnUnsoldTicketsInput,
    context: ExecutionContext
  ): Promise<TicketBatchEntity> {
    this.requireSuperAdmin(context);
    const validated = returnUnsoldTicketsSchema.parse(input);

    if (this.transactionRunner) {
      return this.transactionRunner.runTransaction(async (tx) => {
        // 1. Lecture transactionnelle préalable (Read before write)
        const batch = await this.batchRepo.findById(batchId, tx);
        if (!batch) {
          throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
        }

        if (batch.status !== 'assigned' && batch.status !== 'in_reconciliation') {
          throw new BadRequestError(
            `Impossible de retourner des tickets sur un lot au statut "${batch.status}". Le lot doit être au statut "assigned" ou "in_reconciliation"`
          );
        }

        // 2. Détection d'un rejeu idempotent sur l'historique durable AVANT toute tentative de verrou
        if (validated.returnReference) {
          const normRef = validated.returnReference.trim().toUpperCase();
          const existingReturn = (batch.returnHistory || []).find(
            (r) => r.returnReference && r.returnReference.trim().toUpperCase() === normRef
          );

          if (existingReturn) {
            const requestedCount =
              validated.ticketIds?.length ||
              validated.ticketCodes?.length ||
              validated.returnedCount ||
              0;
            const sameReason = !validated.reason || existingReturn.reason === validated.reason.trim();
            if (existingReturn.returnedCount === requestedCount && sameReason) {
              return batch;
            }
            throw new ConflictError(
              `Conflit d'idempotence : la référence de retour "${validated.returnReference}" a déjà été traitée avec des paramètres différents`
            );
          }
        }

        // 3. Résolution et validation rigoureuse des tickets ciblés
        let ticketsToDisable: TicketEntity[] = [];

        if (validated.ticketIds && validated.ticketIds.length > 0) {
          const uniqueIds = Array.from(new Set(validated.ticketIds));
          for (const ticketId of uniqueIds) {
            const ticket = this.ticketRepo ? await this.ticketRepo.findById(ticketId, tx) : null;
            if (!ticket) {
              throw new NotFoundError(`Ticket introuvable avec l'identifiant ${ticketId}`);
            }
            this.validateTicketForReturn(ticket, batch);
            ticketsToDisable.push(ticket);
          }
        } else if (validated.ticketCodes && validated.ticketCodes.length > 0) {
          const uniqueCodes = Array.from(new Set(validated.ticketCodes.map((c) => c.trim().toUpperCase())));
          for (const code of uniqueCodes) {
            const ticket = this.ticketRepo ? await this.ticketRepo.findByCode(code) : null;
            if (!ticket) {
              throw new NotFoundError(`Ticket introuvable avec le code "${code}"`);
            }
            this.validateTicketForReturn(ticket, batch);
            ticketsToDisable.push(ticket);
          }
        } else if (validated.returnedCount) {
          if (this.ticketRepo) {
            const batchTickets = await this.ticketRepo.findByBatchId(batch.id, batch.quantity);
            if (batchTickets.length > 0) {
              const eligible = batchTickets.filter(
                (t) => (t.status === 'available' || t.status === 'assigned') && !t.firstLoginAt
              );
              if (eligible.length < validated.returnedCount) {
                throw new BadRequestError(
                  `Nombre insuffisant de tickets disponibles pour le retour (${eligible.length} disponibles, ${validated.returnedCount} demandés)`
                );
              }
              ticketsToDisable = eligible.slice(0, validated.returnedCount);
            }
          }
        }

        const effectiveReturnedCount =
          ticketsToDisable.length > 0 ? ticketsToDisable.length : (validated.returnedCount || 0);

        if (effectiveReturnedCount <= 0) {
          throw new BadRequestError('Le nombre de tickets à retourner doit être strictement supérieur à 0');
        }

        const newDisabled = batch.ticketsDisabledCount + effectiveReturnedCount;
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

        // Régularisation financière : la valeur des tickets retournés réduit le montant restant dû
        const returnedValueXOF = effectiveReturnedCount * batch.planSnapshot.priceAmountXOF;
        if (returnedValueXOF > batch.dueAmountXOF) {
          throw new BadRequestError(
            `La valeur des tickets retournés (${returnedValueXOF} FCFA) dépasse le montant restant dû (${batch.dueAmountXOF} FCFA) sur ce lot`
          );
        }

        // Recalcul de la commission exigible après restitution d'invendus (Mission 04.4-E)
        const newCommissionEarnedXOF = recalculateCommissionAfterReturns(
          batch.quantity,
          batch.planSnapshot.priceAmountXOF,
          newDisabled,
          batch.commissionRuleSnapshot
        );

        // Verrouillage d'unicité sur la référence de retour après validation
        if (validated.returnReference) {
          const lockAcquired = await this.uniqueLockRepo.acquireLock(
            'returned_tickets_ref',
            validated.returnReference,
            batch.id,
            tx
          );
          if (!lockAcquired) {
            throw new ConflictError(
              `La référence de retour "${validated.returnReference}" a déjà été traitée pour un retour de tickets`
            );
          }
        }

        const newDiscrepancy = batch.discrepancyAmountXOF + returnedValueXOF;
        const newDue = Math.max(0, batch.totalNominalValueXOF - (batch.collectedAmountXOF + newDiscrepancy));
        const now = new Date();

        const newReturnRecord: BatchReturnRecord = {
          returnId: generateEntityId('RET'),
          returnReference: validated.returnReference ? validated.returnReference.trim().toUpperCase() : null,
          returnedCount: effectiveReturnedCount,
          returnedValueXOF,
          returnedTicketIds: ticketsToDisable.length > 0 ? ticketsToDisable.map((t) => t.id) : undefined,
          returnedTicketCodes: ticketsToDisable.length > 0 ? ticketsToDisable.map((t) => t.code) : undefined,
          reason: validated.reason,
          returnedAt: now,
          returnedByUserId: context.actorId,
        };

        // 4. Écritures atomiques : désactivation physique des tickets dans ticketRepo
        if (this.ticketRepo && ticketsToDisable.length > 0) {
          for (const ticket of ticketsToDisable) {
            await this.ticketRepo.update(ticket.id, { status: 'disabled' }, tx, ticket);
          }
        }

        // Mise à jour atomique du lot
        const updated = await this.batchRepo.update(
          batch.id,
          {
            ticketsDisabledCount: newDisabled,
            discrepancyAmountXOF: newDiscrepancy,
            dueAmountXOF: newDue,
            commissionEarnedXOF: newCommissionEarnedXOF,
            status: 'in_reconciliation',
            returnHistory: [...(batch.returnHistory || []), newReturnRecord],
          },
          tx,
          batch
        );

        await this.auditLogRepo.createLog(
          {
            action: 'batch.return_unsold_tickets',
            actorId: context.actorId,
            actorRole: context.actorRole,
            targetEntity: 'ticket_batches',
            targetId: batch.id,
            changes: {
              after: {
                returnedCount: effectiveReturnedCount,
                returnedValueXOF,
                reason: validated.reason,
                returnReference: validated.returnReference || null,
                returnedTicketCodes: newReturnRecord.returnedTicketCodes,
                newCommissionEarnedXOF,
              },
            },
            ipAddress: context.ipAddress ?? null,
            userAgent: context.userAgent ?? null,
          },
          tx
        );

        return updated;
      });
    }

    // Mode séquentiel avec compensation (fallback sans TransactionRunner)
    const batch = await this.batchRepo.findById(batchId);
    if (!batch) {
      throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
    }

    if (batch.status !== 'assigned' && batch.status !== 'in_reconciliation') {
      throw new BadRequestError(
        `Impossible de retourner des tickets sur un lot au statut "${batch.status}". Le lot doit être au statut "assigned" ou "in_reconciliation"`
      );
    }

    // Détection d'un rejeu idempotent AVANT toute tentative de verrou
    if (validated.returnReference) {
      const normRef = validated.returnReference.trim().toUpperCase();
      const existingReturn = (batch.returnHistory || []).find(
        (r) => r.returnReference && r.returnReference.trim().toUpperCase() === normRef
      );

      if (existingReturn) {
        const requestedCount =
          validated.ticketIds?.length ||
          validated.ticketCodes?.length ||
          validated.returnedCount ||
          0;
        const sameReason = !validated.reason || existingReturn.reason === validated.reason.trim();
        if (existingReturn.returnedCount === requestedCount && sameReason) {
          return batch;
        }
        throw new ConflictError(
          `Conflit d'idempotence : la référence de retour "${validated.returnReference}" a déjà été traitée avec des paramètres différents`
        );
      }
    }

    let ticketsToDisable: TicketEntity[] = [];

    if (validated.ticketIds && validated.ticketIds.length > 0) {
      const uniqueIds = Array.from(new Set(validated.ticketIds));
      for (const ticketId of uniqueIds) {
        const ticket = this.ticketRepo ? await this.ticketRepo.findById(ticketId) : null;
        if (!ticket) {
          throw new NotFoundError(`Ticket introuvable avec l'identifiant ${ticketId}`);
        }
        this.validateTicketForReturn(ticket, batch);
        ticketsToDisable.push(ticket);
      }
    } else if (validated.ticketCodes && validated.ticketCodes.length > 0) {
      const uniqueCodes = Array.from(new Set(validated.ticketCodes.map((c) => c.trim().toUpperCase())));
      for (const code of uniqueCodes) {
        const ticket = this.ticketRepo ? await this.ticketRepo.findByCode(code) : null;
        if (!ticket) {
          throw new NotFoundError(`Ticket introuvable avec le code "${code}"`);
        }
        this.validateTicketForReturn(ticket, batch);
        ticketsToDisable.push(ticket);
      }
    } else if (validated.returnedCount) {
      if (this.ticketRepo) {
        const batchTickets = await this.ticketRepo.findByBatchId(batch.id, batch.quantity);
        if (batchTickets.length > 0) {
          const eligible = batchTickets.filter(
            (t) => (t.status === 'available' || t.status === 'assigned') && !t.firstLoginAt
          );
          if (eligible.length < validated.returnedCount) {
            throw new BadRequestError(
              `Nombre insuffisant de tickets disponibles pour le retour (${eligible.length} disponibles, ${validated.returnedCount} demandés)`
            );
          }
          ticketsToDisable = eligible.slice(0, validated.returnedCount);
        }
      }
    }

    const effectiveReturnedCount =
      ticketsToDisable.length > 0 ? ticketsToDisable.length : (validated.returnedCount || 0);

    if (effectiveReturnedCount <= 0) {
      throw new BadRequestError('Le nombre de tickets à retourner doit être strictement supérieur à 0');
    }

    const newDisabled = batch.ticketsDisabledCount + effectiveReturnedCount;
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

    const returnedValueXOF = effectiveReturnedCount * batch.planSnapshot.priceAmountXOF;
    if (returnedValueXOF > batch.dueAmountXOF) {
      throw new BadRequestError(
        `La valeur des tickets retournés (${returnedValueXOF} FCFA) dépasse le montant restant dû (${batch.dueAmountXOF} FCFA) sur ce lot`
      );
    }

    const newCommissionEarnedXOF = recalculateCommissionAfterReturns(
      batch.quantity,
      batch.planSnapshot.priceAmountXOF,
      newDisabled,
      batch.commissionRuleSnapshot
    );

    if (validated.returnReference) {
      const lockAcquired = await this.uniqueLockRepo.acquireLock(
        'returned_tickets_ref',
        validated.returnReference,
        batch.id
      );
      if (!lockAcquired) {
        throw new ConflictError(
          `La référence de retour "${validated.returnReference}" a déjà été traitée pour un retour de tickets`
        );
      }
    }

    const newDiscrepancy = batch.discrepancyAmountXOF + returnedValueXOF;
    const newDue = Math.max(0, batch.totalNominalValueXOF - (batch.collectedAmountXOF + newDiscrepancy));

    const deactivatedTickets: TicketEntity[] = [];
    let updated: TicketBatchEntity;
    try {
      if (this.ticketRepo && ticketsToDisable.length > 0) {
        for (const ticket of ticketsToDisable) {
          await this.ticketRepo.update(ticket.id, { status: 'disabled' }, undefined, ticket);
          deactivatedTickets.push(ticket);
        }
      }

      updated = await this.batchRepo.update(batch.id, {
        ticketsDisabledCount: newDisabled,
        discrepancyAmountXOF: newDiscrepancy,
        dueAmountXOF: newDue,
        commissionEarnedXOF: newCommissionEarnedXOF,
        status: 'in_reconciliation',
        returnHistory: [
          ...(batch.returnHistory || []),
          {
            returnId: generateEntityId('RET'),
            returnReference: validated.returnReference || null,
            returnedCount: effectiveReturnedCount,
            returnedValueXOF,
            returnedTicketIds: ticketsToDisable.length > 0 ? ticketsToDisable.map((t) => t.id) : undefined,
            returnedTicketCodes: ticketsToDisable.length > 0 ? ticketsToDisable.map((t) => t.code) : undefined,
            reason: validated.reason,
            returnedAt: new Date(),
            returnedByUserId: context.actorId,
          },
        ],
      });
    } catch (error) {
      if (this.ticketRepo && deactivatedTickets.length > 0) {
        for (const ticket of deactivatedTickets) {
          try {
            await this.ticketRepo.update(ticket.id, { status: ticket.status }, undefined, ticket);
          } catch (_) {}
        }
      }
      if (validated.returnReference) {
        await this.uniqueLockRepo.releaseLock('returned_tickets_ref', validated.returnReference, batch.id);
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
          returnedCount: effectiveReturnedCount,
          returnedValueXOF,
          reason: validated.reason,
          returnReference: validated.returnReference || null,
          newCommissionEarnedXOF,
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
      if (!vendor) {
        throw new ForbiddenError('Accès non autorisé aux données de ce lot');
      }

      const isDirectlyAssigned = batch.assignedVendorId === vendor.id;
      const pos = await this.posRepo.findById(batch.pointOfSaleId);
      const isPosAssigned = pos
        ? pos.assignedVendorId === vendor.id || vendor.pointOfSaleIds?.includes(pos.id)
        : false;

      if (!isDirectlyAssigned && !isPosAssigned) {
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
