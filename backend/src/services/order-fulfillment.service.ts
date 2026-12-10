import {
  IOrderRepository,
  ITicketRepository,
  ISaleRepository,
  IRouterRepository,
  IUniqueLockRepository,
  IAuditLogRepository,
  ITransactionRunner,
  TransactionContext,
} from '../repositories/interfaces/repository.interfaces';
import { PublicOrderEntity, TicketEntity, SaleEntity, TicketCodeCharset } from '../domain/types';
import { TicketService } from './ticket.service';
import { ExecutionContext } from './interfaces/context.interface';
import {
  generateEntityId,
  generateTicketCode,
  generateTicketPassword,
} from '../domain/utils/id-generator';
import { BadRequestError, ConflictError, NotFoundError } from '../errors/AppError';

export type OrderFulfillmentStatus =
  | 'completed'
  | 'provisioning_pending'
  | 'permanent_failure';

export interface OrderFulfillmentResult {
  order: PublicOrderEntity;
  ticket: TicketEntity | null;
  sale: SaleEntity | null;
  status: OrderFulfillmentStatus;
  syncedOnRouter: boolean;
  reusedExistingTicket: boolean;
  errorCode?: string | null;
  errorMessage?: string | null;
}

export interface OrderRecoveryReport {
  scannedCount: number;
  completedCount: number;
  pendingRetryCount: number;
  failedCount: number;
  orderReferencesCompleted: string[];
  orderReferencesPending: string[];
}

const NON_ATOMIC_RUNNER: ITransactionRunner = {
  runTransaction: async <T>(fn: (tx: TransactionContext) => Promise<T>) => fn(undefined),
};

const SYSTEM_FULFILLMENT_CONTEXT: ExecutionContext = {
  actorId: 'system_order_fulfillment',
  actorRole: 'system',
  ipAddress: null,
  userAgent: 'OrderFulfillmentEngine',
};

export interface OrderFulfillmentOptions {
  codeLength?: number;
  codeCharset?: TicketCodeCharset;
  ticketPrefix?: string;
  voucherMode?: 'vc' | 'up';
  isTest?: boolean;
}

/**
 * Orchestrateur résilient (modèle Outbox / Machine à états persistante) pour la génération,
 * la synchronisation MikroTik et la livraison du ticket Hotspot après confirmation du paiement
 * d'une commande publique (Mission 05.13-C3).
 *
 * Comme Firestore et MikroTik ne partagent pas de transaction distribuée, le provisionnement
 * s'exécute en deux phases idempotentes et reprenables :
 * - Phase A (Transaction Firestore) : génération atomique d'un unique ticket lié à la commande
 *   (`order_ticket` lock sur `order.id`), création de la vente en ligne (`SaleEntity` `online_direct`),
 *   et transition de la commande vers `'ticket_provisioning'` avec `ticketId`.
 * - Phase B (Réseau MikroTik + Vérification) : création du compte Hotspot sur le routeur cible,
 *   vérification post-création par relecture réelle sur le routeur (`listHotspotUsers`), puis
 *   transition finale vers `ticket.syncStatus = 'synced'` et `order.status = 'completed'`.
 */
export class OrderFulfillmentService {
  private readonly transactionRunner: ITransactionRunner;

  constructor(
    private readonly orderRepo: IOrderRepository,
    private readonly ticketRepo: ITicketRepository,
    private readonly uniqueLockRepo: IUniqueLockRepository,
    private readonly auditLogRepo: IAuditLogRepository,
    private readonly ticketService: TicketService,
    private readonly saleRepo?: ISaleRepository,
    transactionRunner?: ITransactionRunner,
    private readonly defaultOptions?: OrderFulfillmentOptions,
    private readonly routerRepo?: IRouterRepository
  ) {
    this.transactionRunner = transactionRunner || NON_ATOMIC_RUNNER;
  }

  /**
   * Exécute ou reprend l'orchestration complète (Génération + Synchronisation MikroTik)
   * pour une commande publique payée ou en cours de provisionnement (par référence).
   */
  async fulfillPaidOrderByReference(
    orderReference: string,
    options?: OrderFulfillmentOptions
  ): Promise<OrderFulfillmentResult> {
    const order = await this.orderRepo.findByReference(orderReference);
    if (!order) {
      throw new NotFoundError(`Commande introuvable pour la référence "${orderReference}"`);
    }
    return this.fulfillPaidOrder(order.id, options);
  }

  /**
   * Exécute ou reprend l'orchestration complète (Génération + Synchronisation MikroTik)
   * pour une commande publique identifiée par son ID.
   *
   * Totalement idempotent et protégé contre les exécutions concurrentes :
   * - Une commande ne génère jamais plus d'un ticket.
   * - Un ticket déjà synchronisé sur MikroTik n'est jamais recréé.
   * - Une commande n'est marquée `'completed'` QUE si le routeur MikroTik a confirmé la présence du compte.
   */
  async fulfillPaidOrder(
    orderId: string,
    options?: OrderFulfillmentOptions
  ): Promise<OrderFulfillmentResult> {
    const initialOrder = await this.orderRepo.findById(orderId);
    if (!initialOrder) {
      throw new NotFoundError(`Commande introuvable avec l'identifiant "${orderId}"`);
    }

    // 1. Garde stricte d'état : refus formel des commandes non payées, expirées ou annulées
    if (
      initialOrder.status === 'pending_payment' ||
      initialOrder.status === 'payment_processing' ||
      initialOrder.status === 'expired' ||
      initialOrder.status === 'cancelled'
    ) {
      throw new BadRequestError(
        `Refus de provisionnement : la commande "${initialOrder.orderReference}" est au statut "${initialOrder.status}" (paiement serveur requis)`
      );
    }

    // Si la commande est déjà terminée avec un ticket synchronisé, retourner immédiatement
    if (initialOrder.status === 'completed' && initialOrder.ticketId) {
      const existingTicket = await this.ticketRepo.findById(initialOrder.ticketId);
      if (existingTicket && existingTicket.syncStatus === 'synced') {
        const existingSale =
          initialOrder.saleId && this.saleRepo
            ? await this.saleRepo.findById(initialOrder.saleId)
            : null;
        return {
          order: initialOrder,
          ticket: existingTicket,
          sale: existingSale,
          status: 'completed',
          syncedOnRouter: true,
          reusedExistingTicket: true,
        };
      }
    }

    if (initialOrder.status === 'failed') {
      const existingTicket = initialOrder.ticketId
        ? await this.ticketRepo.findById(initialOrder.ticketId)
        : null;
      return {
        order: initialOrder,
        ticket: existingTicket,
        sale: null,
        status: 'permanent_failure',
        syncedOnRouter: false,
        reusedExistingTicket: Boolean(existingTicket),
        errorCode: 'ORDER_FAILED',
        errorMessage: initialOrder.failureReason || 'La commande est en échec définitif',
      };
    }

    // 2. Verrou d'exclusion mutuelle pendant l'orchestration de cette commande
    const lockAcquired = await this.uniqueLockRepo.acquireLock(
      'order_ticket_provisioning',
      initialOrder.id,
      initialOrder.orderReference
    );

    if (!lockAcquired) {
      // Une autre exécution concurrente est déjà en train de provisionner cette commande.
      // Relire l'état courant sans générer de doublon.
      const latestOrder = (await this.orderRepo.findById(orderId)) || initialOrder;
      let latestTicket: TicketEntity | null = null;
      if (latestOrder.ticketId) {
        latestTicket = await this.ticketRepo.findById(latestOrder.ticketId);
      } else if (typeof this.ticketRepo.findByOrderId === 'function') {
        latestTicket = await this.ticketRepo.findByOrderId(latestOrder.id);
      }

      const isCompleted =
        latestOrder.status === 'completed' && latestTicket?.syncStatus === 'synced';
      return {
        order: latestOrder,
        ticket: latestTicket,
        sale: null,
        status: isCompleted ? 'completed' : 'provisioning_pending',
        syncedOnRouter: isCompleted,
        reusedExistingTicket: true,
      };
    }

    try {
      // ─────────────────────────────────────────────────────────────────────────
      // PHASE A : GÉNÉRATION ATOMIQUE ET IDEMPOTENTE DU TICKET (FIRESTORE)
      // ─────────────────────────────────────────────────────────────────────────
      const targetRouter =
        this.routerRepo && initialOrder.routerId
          ? await this.routerRepo.findById(initialOrder.routerId).catch(() => null)
          : null;
      const routerOnlineConfig = targetRouter?.onlineTicketConfig ?? null;

      const { orderAfterGen, ticket, sale, reusedExistingTicket } =
        await this.ensureTicketGeneratedForOrder(orderId, {
          ...options,
          ...(options?.voucherMode === undefined && routerOnlineConfig?.voucherMode
            ? { voucherMode: routerOnlineConfig.voucherMode }
            : {}),
          ...(options?.codeLength === undefined && routerOnlineConfig?.codeLength !== undefined
            ? { codeLength: routerOnlineConfig.codeLength }
            : {}),
          ...(options?.codeCharset === undefined && routerOnlineConfig?.codeCharset !== undefined
            ? { codeCharset: routerOnlineConfig.codeCharset }
            : {}),
          ...(options?.ticketPrefix === undefined &&
          routerOnlineConfig?.ticketPrefix !== undefined &&
          !(options?.isTest || initialOrder.isTest || initialOrder.metadata?.isTest)
            ? { ticketPrefix: routerOnlineConfig.ticketPrefix }
            : {}),
          isTest: Boolean(options?.isTest || initialOrder.isTest || initialOrder.metadata?.isTest),
        });

      // Si le ticket est déjà synchronisé sur le routeur (ex: reprise après crash entre màj ticket et màj order)
      if (ticket.syncStatus === 'synced' && ticket.provisionedRouterId) {
        const completedAt = orderAfterGen.completedAt || new Date();
        const completedOrder =
          orderAfterGen.status === 'completed'
            ? orderAfterGen
            : await this.orderRepo.update(orderAfterGen.id, {
                status: 'completed',
                completedAt,
                ticketId: ticket.id,
                saleId: sale?.id ?? orderAfterGen.saleId ?? null,
                lastProvisioningError: null,
              });

        return {
          order: completedOrder,
          ticket,
          sale,
          status: 'completed',
          syncedOnRouter: true,
          reusedExistingTicket,
        };
      }

      // ─────────────────────────────────────────────────────────────────────────
      // PHASE B : SYNCHRONISATION MIKROTIK + VÉRIFICATION POST-CRÉATION
      // ─────────────────────────────────────────────────────────────────────────
      const attemptAt = new Date();
      const attempts = (orderAfterGen.provisioningAttempts || 0) + 1;

      const syncResult = await this.ticketService.synchronizeOnlineTicket(
        ticket.id,
        SYSTEM_FULFILLMENT_CONTEXT,
        {
          targetRouterId: orderAfterGen.routerId,
          zoneId: orderAfterGen.zoneId,
          orderId: orderAfterGen.id,
        }
      );

      if (syncResult.synced) {
        const completedAt = new Date();
        const completedOrder = await this.orderRepo.update(orderAfterGen.id, {
          status: 'completed',
          completedAt,
          ticketId: syncResult.ticket.id,
          saleId: sale?.id ?? orderAfterGen.saleId ?? null,
          provisioningAttempts: attempts,
          lastProvisioningAttemptAt: attemptAt,
          lastProvisioningError: null,
          failureReason: null,
        });

        await this.auditLogRepo.createLog({
          action: 'order.completed',
          actorId: SYSTEM_FULFILLMENT_CONTEXT.actorId,
          actorRole: SYSTEM_FULFILLMENT_CONTEXT.actorRole,
          targetEntity: 'order',
          targetId: completedOrder.id,
          changes: {
            before: { status: orderAfterGen.status },
            after: {
              status: 'completed',
              orderReference: completedOrder.orderReference,
              ticketId: syncResult.ticket.id,
              routerId: syncResult.routerId,
              completedAt,
              provisioningAttempts: attempts,
            },
          },
          ipAddress: null,
          userAgent: SYSTEM_FULFILLMENT_CONTEXT.userAgent ?? null,
        });

        return {
          order: completedOrder,
          ticket: syncResult.ticket,
          sale,
          status: 'completed',
          syncedOnRouter: true,
          reusedExistingTicket,
        };
      }

      // Échec de synchronisation MikroTik :
      // Ne JAMAIS déclarer la commande 'completed' si le routeur n'a pas confirmé le compte.
      const errorMsg =
        syncResult.errorMessage || 'Le routeur MikroTik cible est temporairement injoignable';

      if (syncResult.permanentFailure) {
        const failedOrder = await this.orderRepo.update(orderAfterGen.id, {
          status: 'failed',
          ticketId: syncResult.ticket.id,
          saleId: sale?.id ?? orderAfterGen.saleId ?? null,
          provisioningAttempts: attempts,
          lastProvisioningAttemptAt: attemptAt,
          lastProvisioningError: errorMsg,
          failureReason: errorMsg,
        });

        await this.auditLogRepo.createLog({
          action: 'order.provisioning_failed_permanent',
          actorId: SYSTEM_FULFILLMENT_CONTEXT.actorId,
          actorRole: SYSTEM_FULFILLMENT_CONTEXT.actorRole,
          targetEntity: 'order',
          targetId: failedOrder.id,
          changes: {
            before: { status: orderAfterGen.status },
            after: {
              status: 'failed',
              orderReference: failedOrder.orderReference,
              ticketId: syncResult.ticket.id,
              errorCode: syncResult.errorCode || 'PERMANENT_SYNC_FAILURE',
              errorMessage: errorMsg,
              provisioningAttempts: attempts,
            },
          },
          ipAddress: null,
          userAgent: SYSTEM_FULFILLMENT_CONTEXT.userAgent ?? null,
        });

        return {
          order: failedOrder,
          ticket: syncResult.ticket,
          sale,
          status: 'permanent_failure',
          syncedOnRouter: false,
          reusedExistingTicket,
          errorCode: syncResult.errorCode || 'PERMANENT_SYNC_FAILURE',
          errorMessage: errorMsg,
        };
      }

      // Erreur temporaire (routeur hors ligne, timeout TCP, coupure électrique, etc.) :
      // La commande reste en 'ticket_provisioning' dans l'Outbox pour reprise automatique.
      const pendingOrder = await this.orderRepo.update(orderAfterGen.id, {
        status: 'ticket_provisioning',
        ticketId: syncResult.ticket.id,
        saleId: sale?.id ?? orderAfterGen.saleId ?? null,
        provisioningAttempts: attempts,
        lastProvisioningAttemptAt: attemptAt,
        lastProvisioningError: errorMsg,
      });

      await this.auditLogRepo.createLog({
        action: 'order.provisioning_retry_scheduled',
        actorId: SYSTEM_FULFILLMENT_CONTEXT.actorId,
        actorRole: SYSTEM_FULFILLMENT_CONTEXT.actorRole,
        targetEntity: 'order',
        targetId: pendingOrder.id,
        changes: {
          before: { status: orderAfterGen.status },
          after: {
            status: 'ticket_provisioning',
            orderReference: pendingOrder.orderReference,
            ticketId: syncResult.ticket.id,
            errorCode: syncResult.errorCode || 'MIKROTIK_SYNC_DEFERRED',
            errorMessage: errorMsg,
            provisioningAttempts: attempts,
          },
        },
        ipAddress: null,
        userAgent: SYSTEM_FULFILLMENT_CONTEXT.userAgent ?? null,
      });

      return {
        order: pendingOrder,
        ticket: syncResult.ticket,
        sale,
        status: 'provisioning_pending',
        syncedOnRouter: false,
        reusedExistingTicket,
        errorCode: syncResult.errorCode || 'MIKROTIK_SYNC_DEFERRED',
        errorMessage: errorMsg,
      };
    } finally {
      await this.uniqueLockRepo.releaseLock(
        'order_ticket_provisioning',
        initialOrder.id,
        initialOrder.orderReference
      );
    }
  }

  /**
   * Phase A : Garantit qu'exactement UN ticket Hotspot (`originType: 'online_direct'`)
   * et UNE vente en ligne (`saleType: 'online_direct'`) existent pour une commande payée.
   *
   * Si un ticket a déjà été généré lors d'une exécution précédente interrompue avant la fin,
   * il est réutilisé sans jamais créer de second ticket.
   */
  private async ensureTicketGeneratedForOrder(
    orderId: string,
    options?: OrderFulfillmentOptions
  ): Promise<{
    orderAfterGen: PublicOrderEntity;
    ticket: TicketEntity;
    sale: SaleEntity | null;
    reusedExistingTicket: boolean;
  }> {
    const codeLength = options?.codeLength ?? this.defaultOptions?.codeLength ?? 8;
    const codeCharset: TicketCodeCharset =
      options?.codeCharset ?? this.defaultOptions?.codeCharset ?? 'alphanumeric_upper';
    const isTestOrder = Boolean(options?.isTest);
    const ticketPrefix = (
      options?.ticketPrefix ??
      this.defaultOptions?.ticketPrefix ??
      (isTestOrder ? 'TEST-' : 'ONL-')
    ).trim();
    const voucherMode = options?.voucherMode ?? this.defaultOptions?.voucherMode ?? 'vc';

    // Pré-génération d'un code candidat unique hors transaction pour minimiser les collisions
    let candidateCode = '';
    for (let i = 0; i < 15; i++) {
      const generated = generateTicketCode(codeLength, ticketPrefix, codeCharset);
      const existingByCode = await this.ticketRepo.findByCode(generated);
      const codeOwner = await this.uniqueLockRepo.getLockOwner('ticket_code', generated);
      if (!existingByCode && !codeOwner) {
        candidateCode = generated;
        break;
      }
    }
    if (!candidateCode) {
      throw new ConflictError(
        'Impossible de générer un code de ticket unique après plusieurs tentatives'
      );
    }

    const candidatePassword =
      voucherMode === 'up' ? generateTicketPassword(6, true) : candidateCode;
    const candidateTicketId = generateEntityId('TCK');

    return this.transactionRunner.runTransaction(async (tx) => {
      // ───── PHASE LECTURE (toutes les lectures précèdent toutes les écritures) ─────
      const order = await this.orderRepo.findById(orderId, tx);
      if (!order) {
        throw new NotFoundError(`Commande introuvable (${orderId})`);
      }

      if (
        order.status !== 'paid' &&
        order.status !== 'ticket_provisioning' &&
        order.status !== 'completed'
      ) {
        throw new BadRequestError(
          `Génération de ticket interdite pour la commande "${order.orderReference}" au statut "${order.status}"`
        );
      }

      // Vérifier si un ticket est déjà rattaché par verrou d'idempotence `order_ticket:{order.id}` ou `order.ticketId`
      const lockedTicketId = await this.uniqueLockRepo.getLockOwner('order_ticket', order.id, tx);
      const resolvedExistingTicketId = order.ticketId || lockedTicketId;

      let existingTicket: TicketEntity | null = null;
      if (resolvedExistingTicketId) {
        existingTicket = await this.ticketRepo.findById(resolvedExistingTicketId, tx);
      }
      if (!existingTicket && typeof this.ticketRepo.findByOrderId === 'function') {
        existingTicket = await this.ticketRepo.findByOrderId(order.id, tx);
      }

      const deterministicSaleId = `SALE-ORD-${order.id}`;
      let existingSale: SaleEntity | null = null;
      if (this.saleRepo) {
        existingSale = await this.saleRepo.findById(
          order.saleId || deterministicSaleId,
          tx
        );
      }

      const existingCodeOwner = existingTicket
        ? null
        : await this.uniqueLockRepo.getLockOwner('ticket_code', candidateCode, tx);

      // ───── CAS 1 : UN TICKET EXISTE DÉJÀ POUR CETTE COMMANDE (REPRISE IDEMPOTENTE) ─────
      if (existingTicket) {
        const needsOrderLinkUpdate =
          order.ticketId !== existingTicket.id ||
          (order.status === 'paid' && existingTicket.syncStatus !== 'synced');

        let updatedOrder = order;
        if (needsOrderLinkUpdate) {
          updatedOrder = await this.orderRepo.update(
            order.id,
            {
              status: order.status === 'paid' ? 'ticket_provisioning' : order.status,
              ticketId: existingTicket.id,
              saleId: existingSale?.id ?? order.saleId ?? null,
            },
            tx,
            order
          );
        }

        if (!lockedTicketId) {
          await this.uniqueLockRepo.writeLock('order_ticket', order.id, existingTicket.id, tx);
        }

        return {
          orderAfterGen: updatedOrder,
          ticket: existingTicket,
          sale: existingSale,
          reusedExistingTicket: true,
        };
      }

      // ───── CAS 2 : PREMIÈRE GÉNÉRATION DU TICKET POUR CETTE COMMANDE ─────
      if (existingCodeOwner && existingCodeOwner !== candidateTicketId) {
        throw new ConflictError('Collision de code ticket détectée lors de la transaction');
      }

      const now = new Date();
      const createdTicket = await this.ticketRepo.create(
        {
          code: candidateCode,
          password: candidatePassword,
          voucherMode,
          planId: order.planId,
          planSnapshot: order.planSnapshot,
          originType: 'online_direct',
          batchId: null, // JAMAIS associé à un lot physique
          originPointOfSaleId: null, // JAMAIS associé à un vendeur ou POS physique
          orderId: order.id,
          isTest: Boolean(order.isTest || order.metadata?.isTest || isTestOrder),
          status: 'available',
          syncStatus: 'pending_create',
          targetRouterId: order.routerId,
          provisionedRouterId: null,
          lastSyncedAt: null,
          syncAttempts: 0,
          lastSyncError: null,
          syncHistory: [],
          firstLoginAt: null,
          firstLoginRouterId: null,
          lastSeenAt: null,
          expiresAt: null,
          consumedUptimeSeconds: 0,
          macAddress: null,
        },
        candidateTicketId,
        tx
      );

      // Verrous durables d'unicité du code et d'unicité 1-commande-1-ticket
      await this.uniqueLockRepo.writeLock('ticket_code', candidateCode, createdTicket.id, tx);
      await this.uniqueLockRepo.writeLock('order_ticket', order.id, createdTicket.id, tx);

      // Création de la vente directe en ligne (Mode A : online_direct, aucune commission vendeur)
      let finalSale: SaleEntity | null = existingSale;
      if (this.saleRepo && !existingSale) {
        finalSale = await this.saleRepo.create(
          {
            saleNumber: `VNT-${now.getFullYear()}-${order.orderReference.replace(/^CMD-\d{4}-/, '')}`,
            saleType: 'online_direct',
            buyerType: 'client',
            buyerUserId: null,
            buyerPhone: order.phoneNumber,
            pointOfSaleId: null,
            batchId: null,
            ticketId: createdTicket.id,
            nominalAmountXOF: order.amountXOF,
            netAmountXOF: order.amountXOF,
            currency: order.currency,
            paymentId: order.paymentId || null,
          },
          deterministicSaleId,
          tx
        );
      }

      // Transition de la commande vers 'ticket_provisioning' avec lien bidirectionnel
      const updatedOrder = await this.orderRepo.update(
        order.id,
        {
          status: 'ticket_provisioning',
          ticketId: createdTicket.id,
          saleId: finalSale?.id ?? null,
        },
        tx,
        order
      );

      // Audit immuable SANS exposer ni `code` ni `password` (Mission 05.13-C3 Section 7)
      await this.auditLogRepo.createLog(
        {
          action: 'order.ticket_generated',
          actorId: SYSTEM_FULFILLMENT_CONTEXT.actorId,
          actorRole: SYSTEM_FULFILLMENT_CONTEXT.actorRole,
          targetEntity: 'order',
          targetId: order.id,
          changes: {
            before: { status: order.status, ticketId: order.ticketId ?? null },
            after: {
              status: 'ticket_provisioning',
              orderReference: order.orderReference,
              ticketId: createdTicket.id,
              saleId: finalSale?.id ?? null,
              planId: order.planId,
              routerId: order.routerId,
              zoneId: order.zoneId,
              originType: 'online_direct',
            },
          },
          ipAddress: null,
          userAgent: SYSTEM_FULFILLMENT_CONTEXT.userAgent ?? null,
        },
        tx
      );

      return {
        orderAfterGen: updatedOrder,
        ticket: createdTicket,
        sale: finalSale,
        reusedExistingTicket: false,
      };
    });
  }

  /**
   * Balayage et reprise automatique (Outbox) de toutes les commandes publiques restées
   * à l'état `'paid'` (arrêt serveur avant génération) ou `'ticket_provisioning'`
   * (routeur MikroTik injoignable lors du paiement).
   *
   * Appelé :
   * 1. Au redémarrage du serveur (`OrderCleanupScheduler.runOnce()`).
   * 2. Périodiquement par le planificateur en arrière-plan.
   * 3. Lorsqu'un routeur revient en ligne ou à la demande.
   */
  async recoverPendingOrders(limit = 50): Promise<OrderRecoveryReport> {
    let pendingOrders: PublicOrderEntity[] = [];

    if (typeof this.orderRepo.findPendingFulfillment === 'function') {
      pendingOrders = await this.orderRepo.findPendingFulfillment(limit);
    } else {
      const allOrders = await this.orderRepo.findAll(limit * 4);
      pendingOrders = allOrders
        .filter((o) => o.status === 'paid' || o.status === 'ticket_provisioning')
        .slice(0, limit);
    }

    const report: OrderRecoveryReport = {
      scannedCount: pendingOrders.length,
      completedCount: 0,
      pendingRetryCount: 0,
      failedCount: 0,
      orderReferencesCompleted: [],
      orderReferencesPending: [],
    };

    for (const order of pendingOrders) {
      try {
        const result = await this.fulfillPaidOrder(order.id);
        if (result.status === 'completed') {
          report.completedCount++;
          report.orderReferencesCompleted.push(order.orderReference);
        } else if (result.status === 'permanent_failure') {
          report.failedCount++;
        } else {
          report.pendingRetryCount++;
          report.orderReferencesPending.push(order.orderReference);
        }
      } catch {
        report.pendingRetryCount++;
        report.orderReferencesPending.push(order.orderReference);
      }
    }

    return report;
  }
}

