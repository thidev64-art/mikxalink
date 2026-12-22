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
  IRouterRepository,
  IWifiZoneRepository,
} from '../repositories/interfaces/repository.interfaces';
import {
  TicketBatchEntity,
  BatchAssignmentEntity,
  CommissionEntity,
  CommissionPayoutRecord,
  BatchCollectionRecord,
  BatchReturnRecord,
  BatchDiscrepancyRecord,
  DiscrepancyDeclarationStatus,
  BatchRefundRecord,
  PlanSnapshot,
  TicketEntity,
} from '../domain/types';
import {
  createTicketBatchSchema,
  assignBatchSchema,
  commissionRuleSchema,
  recordBatchCollectionSchema,
  closeBatchSchema,
  payoutCommissionSchema,
  declareDiscrepancySchema,
  resolveDiscrepancySchema,
  recordBatchRefundSchema,
  returnUnsoldTicketsSchema,
  CreateTicketBatchInput,
  AssignBatchInput,
  RecordBatchCollectionInput,
  CloseBatchInput,
  PayoutCommissionInput,
  DeclareDiscrepancyInput,
  ResolveDiscrepancyInput,
  RecordBatchRefundInput,
  ReturnUnsoldTicketsInput,
} from '../domain/schemas';
import { z } from 'zod';
import { ExecutionContext } from './interfaces/context.interface';
import {
  ForbiddenError,
  NotFoundError,
  BadRequestError,
  ConflictError,
  InternalServerError,
} from '../errors/AppError';
import {
  calculateBatchFinancials,
  reconcileBatchAccounting,
  validateCommissionPayout,
  recalculateCommissionAfterReturns,
  calculateBatchBalances,
} from '../domain/utils/accounting.utils';
import { validateBatchStatusTransition } from '../domain/utils/batch-state-machine';
import {
  generateEntityId,
  generateBatchNumber,
} from '../domain/utils/id-generator';
import { TicketService } from './ticket.service';

/** Rattachement de tickets importés de Mikhmon à un vendeur (nouveau lot remis). */
export const attachImportedTicketsSchema = z.object({
  ticketIds: z.array(z.string().min(1)).min(1, 'Choisissez au moins un ticket').max(1000, 'Au plus 1000 tickets par lot'),
  pointOfSaleId: z.string().min(1, 'Le point de vente est obligatoire'),
  vendorId: z.string().min(1, 'Le vendeur est obligatoire'),
  commissionRule: commissionRuleSchema,
  notes: z.string().trim().max(500).nullable().optional(),
});
import { NotificationService } from './notification.service';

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
    private ticketService?: TicketService,
    private notificationService?: NotificationService,
    private routerRepo?: IRouterRepository,
    private zoneRepo?: IWifiZoneRepository
  ) {
    if (this.transactionRunner && typeof (this.transactionRunner as any).register === 'function') {
      const runner = this.transactionRunner as any;
      if (this.batchRepo && typeof (this.batchRepo as any).snapshot === 'function') runner.register(this.batchRepo);
      if (this.ticketRepo && typeof (this.ticketRepo as any).snapshot === 'function') runner.register(this.ticketRepo);
      if (this.uniqueLockRepo && typeof (this.uniqueLockRepo as any).snapshot === 'function') runner.register(this.uniqueLockRepo);
      if (this.commissionRepo && typeof (this.commissionRepo as any).snapshot === 'function') runner.register(this.commissionRepo);
      if (this.assignmentRepo && typeof (this.assignmentRepo as any).snapshot === 'function') runner.register(this.assignmentRepo);
      if (this.auditLogRepo && typeof (this.auditLogRepo as any).snapshot === 'function') runner.register(this.auditLogRepo);
    }
  }

  /**
   * Active la validation stricte multi-MikroTik (Mission 05.14-B) sur les créations de lots.
   */
  configureMultiMikrotik(
    routerRepo: IRouterRepository,
    zoneRepo: IWifiZoneRepository
  ): void {
    this.routerRepo = routerRepo;
    this.zoneRepo = zoneRepo;
  }

  /** Contrôle optionnel du plafond de dette du vendeur avant de lui confier un nouveau lot. */
  private vendorDebtGuard?: (vendorId: string | null | undefined) => Promise<void>;

  setVendorDebtGuard(guard: (vendorId: string | null | undefined) => Promise<void>): void {
    this.vendorDebtGuard = guard;
  }

  private async executeTx<T>(operation: (tx?: any) => Promise<T>): Promise<T> {
    if (this.transactionRunner) {
      return this.transactionRunner.runTransaction(operation);
    }
    if (process.env.NODE_ENV === 'production') {
      throw new InternalServerError('TransactionRunner requis en environnement de production pour cette opération transactionnelle');
    }
    return operation(undefined);
  }

  private requireSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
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
  async createBatch(
    input: CreateTicketBatchInput,
    context: ExecutionContext,
    options: { skipRouterProbe?: boolean } = {}
  ): Promise<TicketBatchEntity> {
    this.requireSuperAdmin(context);
    const validated = createTicketBatchSchema.parse(input);

    // 1. Vérifier le point de vente (obligatoire pour tout lot physique - Mission 04.3C-2)
    const pos = await this.posRepo.findById(validated.pointOfSaleId);
    if (!pos) {
      throw new NotFoundError(`Point de vente introuvable avec l'identifiant ${validated.pointOfSaleId}`);
    }
    if (this.vendorDebtGuard) {
      await this.vendorDebtGuard(validated.assignedVendorId || pos.assignedVendorId || null);
    }
    if (pos.status !== 'active') {
      throw new BadRequestError(`Le point de vente "${pos.name}" est inactif ou fermé`);
    }

    const effectiveZoneId = validated.zoneId || pos.zoneId;
    if (validated.zoneId && pos.zoneId !== validated.zoneId) {
      throw new BadRequestError(
        `Le point de vente "${pos.name}" (${pos.id}) n'appartient pas à la zone Wi-Fi sélectionnée (${validated.zoneId})`
      );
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
    if (plan.profileSynced === false) {
      throw new BadRequestError(
        `Le forfait "${plan.name}" n'a pas encore été validé sur son routeur MikroTik cible`
      );
    }
    if (plan.zoneId && plan.zoneId !== effectiveZoneId) {
      throw new BadRequestError(
        `Le forfait "${plan.name}" appartient à une autre zone Wi-Fi (${plan.zoneId}) et n'est pas compatible avec la zone "${effectiveZoneId}"`
      );
    }

    // 2bis. Vérification multi-MikroTik (Mission 05.14-B)
    const activeRouterRepo =
      this.routerRepo || this.ticketService?.getNetworkRepositories().routerRepo;
    const activeZoneRepo =
      this.zoneRepo || this.ticketService?.getNetworkRepositories().zoneRepo;

    const explicitRouterId = validated.targetRouterId || validated.routerId || null;
    const requiresExplicitMultiMikrotik = Boolean(
      (this.routerRepo && this.zoneRepo) || plan.routerId || validated.zoneId
    );

    if (requiresExplicitMultiMikrotik && !explicitRouterId) {
      throw new BadRequestError(
        'La sélection explicite du routeur MikroTik cible (targetRouterId) est obligatoire lors de la création du lot.'
      );
    }

    if (explicitRouterId) {
      if (!activeRouterRepo) {
        throw new InternalServerError(
          'Dépôt de routeurs non configuré pour valider le routeur MikroTik cible du lot'
        );
      }

      const router = await activeRouterRepo.findById(explicitRouterId);
      if (!router) {
        throw new NotFoundError(
          `Routeur MikroTik cible introuvable avec l'identifiant "${explicitRouterId}"`
        );
      }

      const zone = activeZoneRepo ? await activeZoneRepo.findById(effectiveZoneId) : null;
      if (validated.zoneId && activeZoneRepo && !zone) {
        throw new NotFoundError(
          `Zone Wi-Fi introuvable avec l'identifiant "${effectiveZoneId}"`
        );
      }
      if (zone && zone.status !== 'active') {
        throw new BadRequestError(
          `La zone Wi-Fi "${zone.name}" (${zone.id}) est inactive`
        );
      }

      const inRouterZones =
        Array.isArray(router.zoneIds) && router.zoneIds.includes(effectiveZoneId);
      const inZoneRouters = Boolean(
        zone && Array.isArray(zone.routerIds) && zone.routerIds.includes(router.id)
      );
      if (!inRouterZones && !inZoneRouters) {
        throw new BadRequestError(
          `Le routeur MikroTik "${router.name}" (${router.id}) ne dessert pas la zone Wi-Fi "${effectiveZoneId}"`
        );
      }

      if (plan.routerId && plan.routerId !== router.id) {
        throw new BadRequestError(
          `Le forfait "${plan.name}" appartient au routeur "${plan.routerId}" et n'est pas compatible avec le routeur sélectionné "${router.id}"`
        );
      }

      if (options.skipRouterProbe) {
        // Tickets déjà présents sur le routeur (import Mikhmon) : rien à y créer, pas besoin qu'il soit joignable
      } else if (this.ticketService) {
        await this.ticketService.verifyPlanProfileCompatibilityOnRouter(plan, router);
      } else if (router.status === 'maintenance') {
        throw new ConflictError(
          `Le routeur MikroTik "${router.name}" (${router.id}) est en maintenance`
        );
      }
    }

    // 3. Calculs financiers
    const financials = calculateBatchFinancials(
      validated.quantity,
      plan.priceAmountXOF,
      validated.commissionRule
    );

    const resolvedTargetRouterId = explicitRouterId ?? plan.routerId ?? null;

    const planSnapshot: PlanSnapshot = {
      planId: plan.id,
      planName: plan.name,
      priceAmountXOF: plan.priceAmountXOF,
      timeAccountingMode: plan.timeAccountingMode,
      durationMinutes: plan.durationMinutes,
      calendarExpiryAfterFirstLoginMinutes: plan.calendarExpiryAfterFirstLoginMinutes,
      rateLimit: plan.rateLimit,
      mikrotikProfile: plan.mikrotikProfile,
      ...(plan.importSource ? { importSource: plan.importSource } : {}),
      dataLimitBytes: plan.dataLimitBytes ?? null,
      expirationMode: plan.expirationMode ?? 'remove',
      lockToMacOnFirstLogin: plan.lockToMacOnFirstLogin ?? true,
      sharedUsers: plan.sharedUsers ?? 1,
      zoneId: plan.zoneId ?? effectiveZoneId,
      routerId: plan.routerId ?? resolvedTargetRouterId,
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
      zoneId: effectiveZoneId,
      targetRouterId: resolvedTargetRouterId,
      quantity: validated.quantity,
      batchGenerationOptions: {
        codeLength: validated.codeLength,
        ...(validated.codeCharset ? { codeCharset: validated.codeCharset } : {}),
        ticketPrefix: validated.ticketPrefix ? validated.ticketPrefix.trim() : null,
        voucherMode: validated.voucherMode,
      },
      totalNominalValueXOF: financials.totalNominalValueXOF,
      commissionRuleSnapshot: {
        ...validated.commissionRule,
        expectedCommissionAmountXOF: financials.expectedCommissionAmountXOF,
      },
      collectedAmountXOF: 0,
      dueAmountXOF: financials.totalNominalValueXOF,
      refundDueAmountXOF: 0,
      refundPaidAmountXOF: 0,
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
      refundHistory: [],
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
   * Transforme des tickets importés de Mikhmon (déjà présents sur le routeur, jamais utilisés) en un
   * lot remis à un vendeur. Rien n'est recréé sur le routeur : les tickets sont seulement rattachés au
   * lot. Dès leur première connexion, chacun devient une vente du vendeur (caisse, commission, contrôle).
   */
  async attachImportedTicketsToVendor(
    input: z.input<typeof attachImportedTicketsSchema>,
    context: ExecutionContext
  ): Promise<TicketBatchEntity> {
    this.requireSuperAdmin(context);
    const validated = attachImportedTicketsSchema.parse(input);
    if (!this.ticketRepo) {
      throw new InternalServerError('Dépôt de tickets non configuré');
    }
    const ticketRepo = this.ticketRepo;

    const ids = Array.from(new Set(validated.ticketIds));
    const tickets = (await Promise.all(ids.map((id) => ticketRepo.findById(id)))).filter(
      (t): t is TicketEntity => Boolean(t)
    );
    if (tickets.length !== ids.length) {
      throw new NotFoundError('Certains tickets sont introuvables : rechargez la liste.');
    }
    const notEligible = tickets.filter(
      (t) => t.originType !== 'imported' || t.batchId || t.status !== 'available' || t.firstLoginAt
    );
    if (notEligible.length > 0) {
      throw new ConflictError(
        `${notEligible.length} ticket(s) ne peuvent plus être rattachés (déjà utilisés ou déjà dans un lot, ex. « ${notEligible[0].code} ») : rechargez la liste.`
      );
    }
    const planIds = new Set(tickets.map((t) => t.planId));
    const routerIds = new Set(tickets.map((t) => t.provisionedRouterId || t.targetRouterId || ''));
    if (planIds.size !== 1 || routerIds.size !== 1 || routerIds.has('')) {
      throw new BadRequestError('Un lot ne contient que des tickets du même forfait et du même routeur.');
    }
    const [planId] = Array.from(planIds);
    const [routerId] = Array.from(routerIds);

    // 1. Lot classique (mêmes contrôles qu'à la création : forfait, point de vente, routeur, dette du vendeur)
    const batch = await this.createBatch(
      {
        planId,
        pointOfSaleId: validated.pointOfSaleId,
        targetRouterId: routerId,
        quantity: tickets.length,
        commissionRule: validated.commissionRule,
        assignedVendorId: validated.vendorId,
        voucherMode: tickets[0].voucherMode ?? 'vc',
      } as CreateTicketBatchInput,
      context,
      { skipRouterProbe: true }
    );

    // 2. Rattachement des tickets au lot (sans toucher au routeur), puis lot « généré » et remis au vendeur
    const linked: TicketEntity[] = [];
    try {
      // Par paquets traités en parallèle : un ticket à la fois prenait ~0,8 s (≈ 45 s pour 57 tickets)
      const CHUNK = 25;
      for (let i = 0; i < tickets.length; i += CHUNK) {
        const chunk = tickets.slice(i, i + CHUNK);
        const fresh = await Promise.all(chunk.map((t) => ticketRepo.findById(t.id)));
        const taken = chunk.find((_t, k) => {
          const f = fresh[k];
          return !f || f.batchId || f.status !== 'available' || f.firstLoginAt;
        });
        if (taken) {
          throw new ConflictError(`Le ticket « ${taken.code} » vient d'être utilisé ou rattaché : réessayez.`);
        }
        const results = await Promise.allSettled(
          chunk.map((t) =>
            ticketRepo.update(t.id, {
              batchId: batch.id,
              originType: 'physical_batch',
              originPointOfSaleId: validated.pointOfSaleId,
              importedFromRouter: true,
            })
          )
        );
        results.forEach((r, k) => {
          if (r.status === 'fulfilled') linked.push(chunk[k]);
        });
        const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
        if (failed) throw failed.reason;
      }
      const now = new Date();
      await this.batchRepo.update(batch.id, {
        status: 'generated',
        ticketsGeneratedCount: tickets.length,
        syncedTicketsCount: tickets.length,
        pendingTicketsCount: 0,
        errorTicketsCount: 0,
        lastSyncedAt: now,
      });
      await this.auditLogRepo.createLog({
        action: 'batch.attach_imported_tickets',
        actorId: context.actorId,
        actorRole: context.actorRole,
        targetEntity: 'ticket_batches',
        targetId: batch.id,
        changes: {
          after: {
            ticketsCount: tickets.length,
            planId,
            routerId,
            vendorId: validated.vendorId,
            routerComment: tickets[0].routerComment ?? null,
          },
        },
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });
      const { batch: assigned } = await this.assignBatch(
        batch.id,
        { pointOfSaleId: validated.pointOfSaleId, vendorId: validated.vendorId, notes: validated.notes ?? null },
        context
      );
      return assigned;
    } catch (err) {
      // Annulation : les tickets redeviennent de simples tickets importés, le lot est marqué supprimé
      // On annule tous les tickets rattachés, même si certains échouent
      await Promise.allSettled(
        linked.map((t) => ticketRepo.update(t.id, { batchId: null, originType: 'imported', originPointOfSaleId: null }))
      );
      try {
        await this.batchRepo.update(batch.id, {
          status: 'cancelled',
          dueAmountXOF: 0,
          cancelledAt: new Date(),
          cancelledByUserId: context.actorId,
          cancelReason: 'Rattachement de tickets importés interrompu',
        });
      } catch {
        // Ignoré : l'erreur d'origine est remontée
      }
      throw err;
    }
  }

  /**
   * Prépare et marque le lot comme 'generated' (prêt pour attribution physique).
   * Si TicketService est injecté et que les tickets n'ont pas encore été créés, déclenche leur génération.
   */
  /**
   * Supprime un lot créé par erreur : seulement si aucun de ses tickets n'a servi et que rien
   * n'a été encaissé. Le lot passe à « cancelled » (gardé pour l'historique et la numérotation),
   * ses tickets sont désactivés puis effacés du routeur.
   */
  async cancelBatch(
    batchId: string,
    input: { reason?: string | null },
    context: ExecutionContext
  ): Promise<TicketBatchEntity> {
    this.requireSuperAdmin(context);
    const reason = (input?.reason || '').trim().slice(0, 300) || null;
    let ticketIdsToRemove: string[] = [];

    const cancelled = await this.executeTx(async (tx) => {
      // 1. Lectures (avant toute écriture)
      const batch = await this.batchRepo.findById(batchId, tx);
      if (!batch) {
        throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
      }
      if (batch.status === 'cancelled') return batch;
      if (batch.status !== 'draft' && batch.status !== 'generated' && batch.status !== 'assigned') {
        throw new BadRequestError(
          `Impossible de supprimer le lot ${batch.batchNumber} : il a déjà des versements ou est clôturé (statut "${batch.status}")`
        );
      }
      if ((batch.collectedAmountXOF || 0) > 0 || (batch.collectionHistory || []).length > 0) {
        throw new BadRequestError(
          `Impossible de supprimer le lot ${batch.batchNumber} : de l'argent a déjà été encaissé pour ce lot`
        );
      }
      if ((batch.ticketsSoldKnownCount || 0) > 0) {
        throw new BadRequestError(
          `Impossible de supprimer le lot ${batch.batchNumber} : des tickets ont déjà été vendus`
        );
      }
      const tickets = this.ticketRepo ? await this.ticketRepo.findByBatchId(batch.id, 10000, tx) : [];
      const used = tickets.filter(
        (t) =>
          t.status === 'sold' ||
          t.status === 'active' ||
          t.status === 'exhausted' ||
          t.status === 'expired' ||
          Boolean(t.firstLoginAt)
      );
      if (used.length > 0) {
        throw new BadRequestError(
          `Impossible de supprimer le lot ${batch.batchNumber} : ${used.length} ticket(s) ont déjà été utilisés (ex. ${used[0].code}). Utilisez plutôt « Retours » pour les invendus.`
        );
      }
      const assignment = await this.assignmentRepo.findByBatchId(batch.id, tx);

      validateBatchStatusTransition(batch.status, 'cancelled', {
        actorRole: context.actorRole,
        actorUserId: context.actorId,
      });

      // 2. Écritures
      for (const ticket of tickets) {
        if (ticket.status === 'disabled' && ticket.syncStatus === 'disabled_on_router') continue;
        await this.ticketRepo!.update(
          ticket.id,
          { status: 'disabled', syncStatus: 'pending_disable' },
          tx,
          ticket
        );
      }
      ticketIdsToRemove = tickets.map((t) => t.id);

      if (assignment && assignment.status === 'active') {
        await this.assignmentRepo.update(assignment.id, { status: 'revoked' }, tx, assignment);
      }

      const now = new Date();
      const updated = await this.batchRepo.update(
        batch.id,
        {
          status: 'cancelled',
          dueAmountXOF: 0,
          ticketsDisabledCount: tickets.length,
          cancelledAt: now,
          cancelledByUserId: context.actorId,
          cancelReason: reason,
        },
        tx,
        batch
      );

      await this.auditLogRepo.createLog(
        {
          action: 'batch.cancel',
          actorId: context.actorId,
          actorRole: context.actorRole,
          targetEntity: 'ticket_batches',
          targetId: batch.id,
          changes: {
            before: { status: batch.status },
            after: { status: 'cancelled', ticketsRemoved: tickets.length, reason },
          },
          ipAddress: context.ipAddress ?? null,
          userAgent: context.userAgent ?? null,
        },
        tx
      );
      return updated;
    });

    // 3. Effacement des comptes sur le routeur, hors transaction. Si le routeur est injoignable,
    // les tickets restent « pending_disable » (désactivés côté plateforme) et seront retraités.
    if (
      ticketIdsToRemove.length > 0 &&
      this.ticketService &&
      typeof this.ticketService.isNetworkSyncConfigured === 'function' &&
      this.ticketService.isNetworkSyncConfigured()
    ) {
      try {
        await this.ticketService.revokeReturnedTicketsOnRouter(cancelled.id, ticketIdsToRemove, context, {
          removeFromRouter: true,
        });
      } catch {
        // Non bloquant : le lot est supprimé côté plateforme
      }
    }
    return cancelled;
  }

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
    if (this.vendorDebtGuard) {
      await this.vendorDebtGuard(validated.vendorId);
    }

    if (this.transactionRunner) {
      let notifyPayload: {
        batchId: string;
        batchNumber: string;
        vendorId: string;
        vendorUserId?: string | null;
        quantity: number;
        planName: string;
        unitPriceXOF: number;
        totalNominalValueXOF: number;
        pointOfSaleName?: string | null;
        assignedAt: Date;
      } | null = null;

      const txResult = await this.transactionRunner.runTransaction(async (tx) => {
        notifyPayload = null;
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

        notifyPayload = {
          batchId: updatedBatch.id,
          batchNumber: updatedBatch.batchNumber,
          vendorId: vendor.id,
          vendorUserId: vendor.userId ?? null,
          quantity: updatedBatch.ticketsGeneratedCount || updatedBatch.quantity,
          planName: updatedBatch.planSnapshot?.planName || 'Forfait Wi-Fi',
          unitPriceXOF: updatedBatch.planSnapshot?.priceAmountXOF || 0,
          totalNominalValueXOF: updatedBatch.totalNominalValueXOF,
          pointOfSaleName: pos.name,
          assignedAt: now,
        };

        return { batch: updatedBatch, assignment };
      });

      if (this.notificationService && notifyPayload) {
        try {
          await this.notificationService.notifyVendorBatchAssigned(notifyPayload);
        } catch {
          // Non bloquant : l'attribution reste persistée
        }
      }

      return txResult;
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

    if (this.notificationService) {
      try {
        await this.notificationService.notifyVendorBatchAssigned({
          batchId: updatedBatch.id,
          batchNumber: updatedBatch.batchNumber,
          vendorId: vendor.id,
          vendorUserId: vendor.userId ?? null,
          quantity: updatedBatch.ticketsGeneratedCount || updatedBatch.quantity,
          planName: updatedBatch.planSnapshot?.planName || 'Forfait Wi-Fi',
          unitPriceXOF: updatedBatch.planSnapshot?.priceAmountXOF || 0,
          totalNominalValueXOF: updatedBatch.totalNominalValueXOF,
          pointOfSaleName: pos.name,
          assignedAt: now,
        });
      } catch {
        // Non bloquant
      }
    }

    return { batch: updatedBatch, assignment };
  }

  /**
   * Enregistre la remise de fonds collectés par la vendeuse pour ce lot.
   * Transaction Firestore atomique avec idempotence durable sur collectionHistory et unique_locks.
   */
  async recordBatchCollection(
    batchId: string,
    input: RecordBatchCollectionInput,
    context: ExecutionContext
  ): Promise<TicketBatchEntity> {
    this.requireSuperAdmin(context);
    const validated = recordBatchCollectionSchema.parse(input);

    return this.executeTx(async (tx) => {
      // 1. Lecture transactionnelle préalable (Read before write)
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
        // Conflit : même référence avec un montant différent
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
      const returnedValueXOF = (batch.returnHistory || []).reduce((s, r) => s + r.returnedValueXOF, 0);
      const approvedDiscrepancyXOF = (batch.discrepancyDeclarations || [])
        .filter((d) => d.status === 'approved')
        .reduce((s, d) => s + d.amountXOF, 0);

      const balances = calculateBatchBalances({
        totalNominalValueXOF: batch.totalNominalValueXOF,
        collectedAmountXOF: newCollected,
        returnedValueXOF,
        approvedDiscrepancyXOF,
      });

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
          dueAmountXOF: balances.dueAmountXOF,
          refundDueAmountXOF: balances.refundDueAmountXOF,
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
              dueAmountXOF: balances.dueAmountXOF,
              refundDueAmountXOF: balances.refundDueAmountXOF,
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

  /**
   * Déclaration d'un écart (par un vendeur ou Super Admin).
   * Enregistre la déclaration dans le document du lot (discrepancyDeclarations)
   * avec statut 'pending' sous transaction Firestore et traçabilité d'audit.
   */
  async declareDiscrepancy(
    batchId: string,
    input: DeclareDiscrepancyInput,
    context: ExecutionContext
  ): Promise<TicketBatchEntity> {
    const validated = declareDiscrepancySchema.parse(input);

    return this.executeTx(async (tx) => {
      const batch = await this.batchRepo.findById(batchId, tx);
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
      } else if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin' && context.actorRole !== 'system') {
        throw new ForbiddenError('Seul le vendeur assigné ou le Super Admin peut déclarer un écart');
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
        category: validated.category || null,
        justification: validated.justification || null,
        vendorId: batch.assignedVendorId || (context.actorRole === 'vendor' ? context.actorId : null),
        pointOfSaleId: batch.pointOfSaleId,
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
        tx,
        batch
      );

      await this.auditLogRepo.createLog(
        {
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
        },
        tx
      );

      // Notification asynchrone des administrateurs
      if (this.notificationService) {
        Promise.resolve().then(async () => {
          try {
            const vendor = batch.assignedVendorId ? await this.vendorRepo.findById(batch.assignedVendorId) : null;
            const pos = batch.pointOfSaleId ? await this.posRepo.findById(batch.pointOfSaleId) : null;
            await this.notificationService!.notifyAdminDiscrepancyDeclared({
              discrepancy: declarationRecord,
              batch,
              vendorName: vendor ? (vendor.fullName || vendor.businessName || undefined) : undefined,
              posName: pos ? pos.name : undefined,
            });
          } catch {
            // Pas d'échec bloquant en cas d'erreur de notification
          }
        });
      }

      return updated;
    });
  }

  /**
   * Décision explicite (Prise en charge, Approbation ou Rejet) sur une déclaration d'écart par l'Admin.
   * - 'in_review' : passe le statut en cours de traitement sans impacter la comptabilité.
   * - 'approved' / 'resolved' : valide l'écart et réajuste les soldes financiers (discrepancyAmountXOF, dueAmountXOF).
   * - 'rejected' : refuse l'écart et maintient l'intégralité du montant dû.
   */
  async resolveDiscrepancy(
    batchId: string,
    input: ResolveDiscrepancyInput,
    context: ExecutionContext
  ): Promise<TicketBatchEntity> {
    this.requireSuperAdmin(context);
    const validated = resolveDiscrepancySchema.parse(input);

    let resolvedDeclaration: BatchDiscrepancyRecord | null = null;
    let resolvedBatch: TicketBatchEntity | null = null;

    const result = await this.executeTx(async (tx) => {
      const batch = await this.batchRepo.findById(batchId, tx);
      if (!batch) {
        throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
      }

      if (batch.status === 'closed' || batch.status === 'settled') {
        throw new ConflictError(
          `Impossible de modifier une déclaration d'écart sur un lot déjà clôturé ("${batch.status}")`
        );
      }

      const declarations = batch.discrepancyDeclarations || [];
      const declarationIndex = declarations.findIndex((d) => d.declarationId === validated.declarationId);
      if (declarationIndex === -1) {
        throw new NotFoundError(`Déclaration d'écart introuvable avec l'identifiant "${validated.declarationId}"`);
      }

      const declaration = declarations[declarationIndex];
      const targetStatus: DiscrepancyDeclarationStatus =
        validated.decision === 'resolved' ? 'approved' : (validated.decision as DiscrepancyDeclarationStatus);

      // Idempotence : si la déclaration porte déjà la même décision
      if (declaration.status === targetStatus) {
        resolvedDeclaration = declaration;
        resolvedBatch = batch;
        return batch;
      }

      // Transitions valides : de pending vers (in_review, approved, rejected) ou de in_review vers (approved, rejected)
      if (declaration.status !== 'pending' && declaration.status !== 'in_review') {
        throw new ConflictError(
          `La déclaration "${validated.declarationId}" a déjà été clôturée avec la décision "${declaration.status}". Une décision finale ne peut pas être modifiée silencieusement.`
        );
      }

      const now = new Date();
      const updatedDeclaration: BatchDiscrepancyRecord = {
        ...declaration,
        status: targetStatus,
        reviewedByUserId: context.actorId,
        reviewedAt: now,
        reviewNotes: validated.notes || null,
        updatedAt: now,
      };

      const updatedDeclarations = [...declarations];
      updatedDeclarations[declarationIndex] = updatedDeclaration;
      resolvedDeclaration = updatedDeclaration;

      // 1. Cas "in_review" ou "rejected" : aucun impact financier immédiat
      if (targetStatus === 'in_review' || targetStatus === 'rejected') {
        const updated = await this.batchRepo.update(
          batch.id,
          {
            discrepancyDeclarations: updatedDeclarations,
          },
          tx,
          batch
        );

        await this.auditLogRepo.createLog(
          {
            action: targetStatus === 'in_review' ? 'batch.discrepancy_in_review' : 'batch.discrepancy_rejected',
            actorId: context.actorId,
            actorRole: context.actorRole,
            targetEntity: 'ticket_batches',
            targetId: batch.id,
            changes: {
              after: {
                declarationId: declaration.declarationId,
                decision: targetStatus,
                amountXOF: declaration.amountXOF,
                reviewNotes: validated.notes || null,
              },
            },
            ipAddress: context.ipAddress ?? null,
            userAgent: context.userAgent ?? null,
          },
          tx
        );

        resolvedBatch = updated;
        return updated;
      }

      // 2. Cas "approved" : réajustement des soldes financiers
      const totalReturnedValueXOF = (batch.returnHistory || []).reduce((s, r) => s + r.returnedValueXOF, 0);
      const approvedDeclarationsTotal = updatedDeclarations
        .filter((d) => d.status === 'approved')
        .reduce((s, d) => s + d.amountXOF, 0);

      const balances = calculateBatchBalances({
        totalNominalValueXOF: batch.totalNominalValueXOF,
        collectedAmountXOF: batch.collectedAmountXOF,
        returnedValueXOF: totalReturnedValueXOF,
        approvedDiscrepancyXOF: approvedDeclarationsTotal,
      });

      const totalDiscrepancy = totalReturnedValueXOF + approvedDeclarationsTotal;

      const updated = await this.batchRepo.update(
        batch.id,
        {
          discrepancyAmountXOF: totalDiscrepancy,
          dueAmountXOF: balances.dueAmountXOF,
          refundDueAmountXOF: balances.refundDueAmountXOF,
          discrepancyDeclarations: updatedDeclarations,
        },
        tx,
        batch
      );

      await this.auditLogRepo.createLog(
        {
          action: 'batch.discrepancy_resolved',
          actorId: context.actorId,
          actorRole: context.actorRole,
          targetEntity: 'ticket_batches',
          targetId: batch.id,
          changes: {
            after: {
              declarationId: declaration.declarationId,
              decision: targetStatus,
              amountXOF: declaration.amountXOF,
              newApprovedDiscrepancyXOF: approvedDeclarationsTotal,
              dueAmountXOF: balances.dueAmountXOF,
              refundDueAmountXOF: balances.refundDueAmountXOF,
              reviewNotes: validated.notes || null,
            },
          },
          ipAddress: context.ipAddress ?? null,
          userAgent: context.userAgent ?? null,
        },
        tx
      );

      resolvedBatch = updated;
      return updated;
    });

    // Notification asynchrone du vendeur
    if (this.notificationService && resolvedBatch && resolvedDeclaration) {
      const b: TicketBatchEntity = resolvedBatch;
      const d: BatchDiscrepancyRecord = resolvedDeclaration;
      if (b.assignedVendorId) {
        Promise.resolve().then(async () => {
          try {
            const vendor = await this.vendorRepo.findById(b.assignedVendorId!);
            if (vendor && vendor.userId) {
              await this.notificationService!.notifyVendorDiscrepancyStatusChanged({
                discrepancy: d,
                batch: b,
                vendorUserId: vendor.userId,
                newStatus: d.status,
                adminNotes: validated.notes || null,
              });
            }
          } catch {
            // Tolérance d'erreur de notification
          }
        });
      }
    }

    return result;
  }

  /**
   * Enregistre un remboursement ou avoir réglé au vendeur (suite aux retours après paiement).
   * Transaction Firestore atomique avec verrou d'unicité et mise à jour des soldes.
   */
  async recordBatchRefund(
    batchId: string,
    input: RecordBatchRefundInput,
    context: ExecutionContext
  ): Promise<TicketBatchEntity> {
    this.requireSuperAdmin(context);
    const validated = recordBatchRefundSchema.parse(input);

    return this.executeTx(async (tx) => {
      const batch = await this.batchRepo.findById(batchId, tx);
      if (!batch) {
        throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
      }

      // 1. Détection d'un rejeu idempotent sur l'historique des remboursements
      const normRef = validated.refundReference.trim().toUpperCase();
      const existing = (batch.refundHistory || []).find(
        (r) => r.refundReference && r.refundReference.trim().toUpperCase() === normRef
      );

      if (existing) {
        if (existing.amountXOF === validated.amountXOF) {
          return batch; // Idempotent
        }
        throw new ConflictError(
          `Conflit d'idempotence : la référence de remboursement "${validated.refundReference}" a déjà été enregistrée pour ce lot avec un montant différent (${existing.amountXOF} FCFA vs ${validated.amountXOF} FCFA)`
        );
      }

      // 2. Contrôle financier : le montant ne doit pas dépasser le solde restant à restituer
      const remainingRefundXOF = Math.max(0, (batch.refundDueAmountXOF || 0) - (batch.refundPaidAmountXOF || 0));
      if (remainingRefundXOF <= 0) {
        throw new BadRequestError('Aucun remboursement ou avoir n\'est dû au vendeur pour ce lot');
      }

      if (validated.amountXOF > remainingRefundXOF) {
        throw new BadRequestError(
          `Le montant du remboursement (${validated.amountXOF} FCFA) dépasse le solde restant dû au vendeur (${remainingRefundXOF} FCFA)`
        );
      }

      // 3. Verrou d'unicité durable
      const lockAcquired = await this.uniqueLockRepo.acquireLock(
        'refund_reference',
        validated.refundReference,
        batch.id,
        tx
      );
      if (!lockAcquired) {
        throw new ConflictError(
          `La référence de remboursement "${validated.refundReference}" est déjà utilisée pour une autre opération`
        );
      }

      const now = new Date();
      const newPaid = (batch.refundPaidAmountXOF || 0) + validated.amountXOF;
      const refundRecord: BatchRefundRecord = {
        refundId: generateEntityId('RFD'),
        refundReference: normRef,
        amountXOF: validated.amountXOF,
        reason: validated.reason.trim(),
        refundedAt: now,
        refundedByUserId: context.actorId,
        notes: validated.notes || null,
      };

      // Si le lot était déjà clos, et que ce remboursement solde l'avoir ainsi que la commission -> settled
      const isRefundSettled = newPaid >= (batch.refundDueAmountXOF || 0);
      const isCommissionSettled = batch.commissionEarnedXOF === 0 || batch.commissionPaidXOF >= batch.commissionEarnedXOF;
      const isSettled = batch.status === 'closed' && isRefundSettled && isCommissionSettled;

      const updated = await this.batchRepo.update(
        batch.id,
        {
          refundPaidAmountXOF: newPaid,
          status: isSettled ? 'settled' : batch.status,
          settledAt: isSettled ? now : batch.settledAt,
          settledByUserId: isSettled ? context.actorId : batch.settledByUserId,
          refundHistory: [...(batch.refundHistory || []), refundRecord],
        },
        tx,
        batch
      );

      await this.auditLogRepo.createLog(
        {
          action: 'batch.refund',
          actorId: context.actorId,
          actorRole: context.actorRole,
          targetEntity: 'ticket_batches',
          targetId: batch.id,
          changes: {
            after: {
              refundRecord,
              newRefundPaidAmountXOF: newPaid,
              remainingRefundXOF: (batch.refundDueAmountXOF || 0) - newPaid,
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
          return { batch, commission: existingCommission };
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

      // 3. Règle Mission 04.4-E.2 : Toutes les déclarations d'écarts doivent avoir été formellement résolues
      const pendingDeclarations = (batch.discrepancyDeclarations || []).filter((d) => d.status === 'pending');
      if (pendingDeclarations.length > 0) {
        throw new BadRequestError(
          `Le lot comporte ${pendingDeclarations.length} déclaration(s) d'écart en attente. Toutes les déclarations doivent être préalablement résolues (approuvées ou rejetées) par le Super Admin avant la clôture.`
        );
      }

      // 4. Calculs financiers et comptables
      let totalDiscrepancy = batch.discrepancyAmountXOF;

      if (
        validated.approvedDiscrepancyAmountXOF > 0 &&
        validated.approvedDiscrepancyAmountXOF !== batch.discrepancyAmountXOF
      ) {
        const additional = validated.approvedDiscrepancyAmountXOF - batch.discrepancyAmountXOF;
        if (additional > batch.dueAmountXOF) {
          throw new BadRequestError(
            `Le montant d'écart approuvé (${validated.approvedDiscrepancyAmountXOF} FCFA) ne peut pas dépasser le montant restant dû (${batch.dueAmountXOF} FCFA)`
          );
        }
        totalDiscrepancy = validated.approvedDiscrepancyAmountXOF;
      }

      const reconciliation = reconcileBatchAccounting({
        totalNominalValueXOF: batch.totalNominalValueXOF,
        collectedAmountXOF: batch.collectedAmountXOF,
        discrepancyAmountXOF: totalDiscrepancy,
        commissionEarnedXOF: batch.commissionEarnedXOF,
        commissionPaidXOF: batch.commissionPaidXOF,
        refundDueAmountXOF: batch.refundDueAmountXOF || 0,
        refundPaidAmountXOF: batch.refundPaidAmountXOF || 0,
        isClosedByAdmin: true,
      });

      if (!reconciliation.isBalanced) {
        throw new BadRequestError(
          `Impossible de clôturer le lot : le solde financier n'est pas équilibré (reste dû : ${reconciliation.dueAmountXOF} FCFA)`
        );
      }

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
      // Dérivation déterministe de la référence de commission à partir du lot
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

      // 5. Écritures atomiques multi-documents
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
          refundDueAmountXOF: reconciliation.refundDueAmountXOF,
          reconciledByUserId: context.actorId,
          reconciledAt: now,
          closedByUserId: context.actorId,
          closedAt: now,
          settledByUserId: isSettled ? context.actorId : null,
          settledAt: isSettled ? now : null,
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
              approvedDiscrepancy: totalDiscrepancy,
              dueAmountXOF: reconciliation.dueAmountXOF,
              refundDueAmountXOF: reconciliation.refundDueAmountXOF,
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

    return this.executeTx(async (tx) => {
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

      // 3. Lecture du lot associé avant toute écriture/verrou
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
        const isRefundSettled = (batch.refundDueAmountXOF || 0) <= (batch.refundPaidAmountXOF || 0);
        const isBatchSettled = validation.newStatus === 'paid_out' && batch.dueAmountXOF === 0 && isRefundSettled;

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

  /**
   * Enregistre le retour physique de tickets invendus par un point de vente.
   * Règle stricte Mission 04.4-E.2 :
   * - Identification explicite obligatoire des tickets (ticketIds ou ticketCodes). Le décompte seul est refusé.
   * - Plafond strict de 200 tickets par opération (respect absolu des quotas Firestore).
   * - Calcul financier déterministe avec prise en charge intégrale des retours après paiement (crédit / refundDueAmountXOF).
   * - Désactivation physique dans ticketRepo (status: 'disabled').
   */
  async returnUnsoldTickets(
    batchId: string,
    input: ReturnUnsoldTicketsInput,
    context: ExecutionContext
  ): Promise<TicketBatchEntity> {
    this.requireSuperAdmin(context);
    const validated = returnUnsoldTicketsSchema.parse(input);

    let newlyReturnedTicketIds: string[] = [];

    const updatedBatch = await this.executeTx(async (tx) => {
      // 1. Lecture préalable du lot (Reads before writes)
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

      // 3. Résolution et validation rigoureuse des tickets ciblés (Reads before writes)
      const ticketsToDisable: TicketEntity[] = [];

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
          const ticket = this.ticketRepo ? await this.ticketRepo.findByCode(code, tx) : null;
          if (!ticket) {
            throw new NotFoundError(`Ticket introuvable avec le code "${code}"`);
          }
          this.validateTicketForReturn(ticket, batch);
          ticketsToDisable.push(ticket);
        }
      }

      const effectiveReturnedCount = ticketsToDisable.length;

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

      // Valeur des tickets retournés dans cette opération
      const returnedValueXOF = effectiveReturnedCount * batch.planSnapshot.priceAmountXOF;

      // Recalcul de la commission exigible après restitution d'invendus
      const newCommissionEarnedXOF = recalculateCommissionAfterReturns(
        batch.quantity,
        batch.planSnapshot.priceAmountXOF,
        newDisabled,
        batch.commissionRuleSnapshot
      );

      // Calcul financier complet des soldes (dueAmountXOF et refundDueAmountXOF)
      const totalReturnedValueXOF =
        (batch.returnHistory || []).reduce((s, r) => s + r.returnedValueXOF, 0) + returnedValueXOF;
      const approvedDiscrepancyXOF = (batch.discrepancyDeclarations || [])
        .filter((d) => d.status === 'approved')
        .reduce((s, d) => s + d.amountXOF, 0);

      const balances = calculateBatchBalances({
        totalNominalValueXOF: batch.totalNominalValueXOF,
        collectedAmountXOF: batch.collectedAmountXOF,
        returnedValueXOF: totalReturnedValueXOF,
        approvedDiscrepancyXOF,
      });

      const newDiscrepancyAmountXOF = batch.discrepancyAmountXOF + returnedValueXOF;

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

      const now = new Date();
      const newReturnRecord: BatchReturnRecord = {
        returnId: generateEntityId('RET'),
        returnReference: validated.returnReference ? validated.returnReference.trim().toUpperCase() : null,
        returnedCount: effectiveReturnedCount,
        returnedValueXOF,
        returnedTicketIds: ticketsToDisable.map((t) => t.id),
        returnedTicketCodes: ticketsToDisable.map((t) => t.code),
        reason: validated.reason,
        returnedAt: now,
        returnedByUserId: context.actorId,
      };

      // 4. Écritures atomiques : désactivation physique des tickets dans ticketRepo et passage en 'pending_disable'
      if (this.ticketRepo) {
        for (const ticket of ticketsToDisable) {
          await this.ticketRepo.update(
            ticket.id,
            {
              status: 'disabled',
              syncStatus: 'pending_disable',
            },
            tx,
            ticket
          );
        }
      }

      newlyReturnedTicketIds = ticketsToDisable.map((t) => t.id);

      // Mise à jour atomique du lot
      const updated = await this.batchRepo.update(
        batch.id,
        {
          ticketsDisabledCount: newDisabled,
          discrepancyAmountXOF: newDiscrepancyAmountXOF,
          dueAmountXOF: balances.dueAmountXOF,
          refundDueAmountXOF: balances.refundDueAmountXOF,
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
              dueAmountXOF: balances.dueAmountXOF,
              refundDueAmountXOF: balances.refundDueAmountXOF,
            },
          },
          ipAddress: context.ipAddress ?? null,
          userAgent: context.userAgent ?? null,
        },
        tx
      );

      return updated;
    });

    // 5. Révocation réseau MikroTik HORS transaction Firestore (Mission 04.6-D)
    // Si le routeur est indisponible, le retour commercial reste acquis et les tickets demeurent en 'pending_disable'
    if (
      this.ticketService &&
      typeof this.ticketService.isNetworkSyncConfigured === 'function' &&
      this.ticketService.isNetworkSyncConfigured() &&
      newlyReturnedTicketIds.length > 0
    ) {
      await this.ticketService.revokeReturnedTicketsOnRouter(
        updatedBatch.id,
        newlyReturnedTicketIds,
        context
      );
    }

    if (
      this.notificationService &&
      newlyReturnedTicketIds.length > 0 &&
      updatedBatch.assignedVendorId
    ) {
      try {
        const vendor = await this.vendorRepo.findById(updatedBatch.assignedVendorId);
        const lastReturn = (updatedBatch.returnHistory || []).slice(-1)[0];
        if (vendor && lastReturn) {
          await this.notificationService.notifyVendorBatchStockReturned({
            batchId: updatedBatch.id,
            batchNumber: updatedBatch.batchNumber,
            returnId: lastReturn.returnId,
            vendorId: vendor.id,
            vendorUserId: vendor.userId ?? null,
            returnedCount: lastReturn.returnedCount,
            returnedValueXOF: lastReturn.returnedValueXOF,
            reason: lastReturn.reason,
          });
        }
      } catch {
        // Non bloquant
      }
    }

    return updatedBatch;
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
