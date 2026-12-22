import crypto from 'crypto';
import {
  IOrderRepository,
  IPaymentRepository,
  IIdempotencyRepository,
  IAuditLogRepository,
  IUniqueLockRepository,
  ITransactionRunner,
  TransactionContext,
} from '../repositories/interfaces/repository.interfaces';
import { IPaymentGateway, WebhookVerificationResult } from './interfaces/payment-gateway.interface';
import { PaymentEntity, PublicOrderEntity } from '../domain/types';
import {
  InitiateOrderPaymentResponseDto,
  WebhookProcessedResponseDto,
} from '../domain/schemas/order-payment.schema';
import {
  AppError,
  BadRequestError,
  NotFoundError,
  ConflictError,
  ForbiddenError,
  UnauthorizedError,
} from '../errors/AppError';
import { isValidReturnUrl, buildServerCallbackUrl } from '../utils/url-validator';
import { OrderFulfillmentService } from './order-fulfillment.service';
import { NotificationService } from './notification.service';
import { CustomerWalletService, orderChargeXOF } from './customer-wallet.service';
import { CustomerWalletEntity } from '../domain/types';
import { isPaymentTestModeEnabled, isProductionEnvironment } from '../config/env';
import { SimulatedPaymentGateway } from './gateways/simulated-payment.gateway';

export interface InitiateOrderPaymentOptions {
  returnUrl?: string;
  clientIp?: string | null;
  userAgent?: string | null;
}

export interface PaymentServiceOptions {
  /** Âge maximal accepté d'une notification webhook (défaut : 5 minutes) */
  webhookMaxAgeMs?: number;
  /** Avance d'horloge maximale tolérée pour un horodatage futur (défaut : 60 secondes) */
  webhookMaxFutureSkewMs?: number;
  /** Délai minimal entre deux vérifications serveur-à-serveur MoneyFusion par commande (défaut : 4000 ms) */
  reconcileCooldownMs?: number;
  /** Horloge injectable (tests) */
  now?: () => Date;
  /** Orchestrateur de provisionnement C3 (génération + sync MikroTik après confirmation) */
  orderFulfillmentService?: OrderFulfillmentService;
  /** Service de notifications opérationnelles (idempotent, non bloquant) */
  notificationService?: NotificationService;
  /** Solde client : reçoit la part « recharge » des paiements relevés au minimum MoneyFusion */
  walletService?: CustomerWalletService;
}

const DEFAULT_WEBHOOK_MAX_AGE_MS = 5 * 60 * 1000;
const DEFAULT_WEBHOOK_MAX_FUTURE_SKEW_MS = 60 * 1000;
const DEFAULT_RECONCILE_COOLDOWN_MS = 4000;

/**
 * Exécuteur de repli NON atomique, utilisé uniquement si aucun ITransactionRunner n'est injecté
 * (compatibilité de signature). En production, les routes injectent FirestoreTransactionRunner.
 */
const NON_ATOMIC_RUNNER: ITransactionRunner = {
  runTransaction: async <T>(fn: (tx: TransactionContext) => Promise<T>) => fn(undefined),
};

type WebhookTxOutcome =
  | { kind: 'duplicate_event'; orderReference: string }
  | { kind: 'already_paid'; orderReference: string }
  | { kind: 'expired'; orderReference: string }
  | { kind: 'pending'; orderReference: string }
  | { kind: 'confirmed'; orderReference: string }
  | { kind: 'cancelled'; orderReference: string }
  | { kind: 'failed'; orderReference: string };

export class PaymentService {
  private readonly transactionRunner: ITransactionRunner;
  private readonly webhookMaxAgeMs: number;
  private readonly webhookMaxFutureSkewMs: number;
  private readonly reconcileCooldownMs: number;
  private readonly now: () => Date;
  private readonly lastReconcileCheckByOrder = new Map<string, number>();
  private orderFulfillmentService?: OrderFulfillmentService;
  private notificationService?: NotificationService;

  /**
   * @param _idempotencyRepo Conservé pour la compatibilité de la signature d'injection.
   *        Depuis la mission 05.13-C2.1, la déduplication des webhooks est assurée par un verrou
   *        d'événement écrit DANS la même transaction que la confirmation du paiement.
   */
  constructor(
    private readonly orderRepo: IOrderRepository,
    private readonly paymentRepo: IPaymentRepository,
    private readonly paymentGateway: IPaymentGateway,
    _idempotencyRepo: IIdempotencyRepository,
    private readonly auditLogRepo: IAuditLogRepository,
    private readonly uniqueLockRepo: IUniqueLockRepository,
    transactionRunner?: ITransactionRunner,
    options?: PaymentServiceOptions
  ) {
    this.transactionRunner = transactionRunner || NON_ATOMIC_RUNNER;
    this.webhookMaxAgeMs = options?.webhookMaxAgeMs ?? DEFAULT_WEBHOOK_MAX_AGE_MS;
    this.webhookMaxFutureSkewMs =
      options?.webhookMaxFutureSkewMs ?? DEFAULT_WEBHOOK_MAX_FUTURE_SKEW_MS;
    this.reconcileCooldownMs = options?.reconcileCooldownMs ?? DEFAULT_RECONCILE_COOLDOWN_MS;
    this.now = options?.now || (() => new Date());
    this.orderFulfillmentService = options?.orderFulfillmentService;
    this.notificationService = options?.notificationService;
    this.walletService = options?.walletService;
  }

  private walletService?: CustomerWalletService;

  setWalletService(walletService: CustomerWalletService): void {
    this.walletService = walletService;
  }

  /**
   * Configure ou met à jour l'orchestrateur de provisionnement de ticket post-paiement (Mission 05.13-C3).
   */
  setOrderFulfillmentService(fulfillmentService: OrderFulfillmentService): void {
    this.orderFulfillmentService = fulfillmentService;
  }

  /**
   * Initialise le paiement d'une commande publique existante.
   * - Exige la preuve de possession via le jeton X-Order-Token
   * - Vérifie l'état et le délai d'expiration (TTL 15 min)
   * - Lit exclusivement le montant et la devise depuis Firestore (aucun montant client accepté)
   * - Protège contre deux initialisations simultanées (verrou de concurrence)
   * - Enregistre la transaction de paiement en état 'pending'
   */
  async initiateOrderPayment(
    orderReference: string,
    secretToken: string,
    options?: InitiateOrderPaymentOptions
  ): Promise<InitiateOrderPaymentResponseDto> {
    // 1. Contrôle préalable de présence du jeton
    if (!secretToken || typeof secretToken !== 'string' || secretToken.trim().length === 0) {
      throw new ForbiddenError(
        'Accès refusé : en-tête X-Order-Token requis pour initialiser le paiement'
      );
    }

    // 2. Récupération de la commande & défense anti-énumération
    const order = await this.orderRepo.findByReference(orderReference);
    if (!order || !order.secretHash) {
      throw new NotFoundError('Commande introuvable ou jeton de possession invalide');
    }

    const providedHash = crypto.createHash('sha256').update(secretToken.trim()).digest('hex');
    const bufProvided = Buffer.from(providedHash, 'hex');
    const bufStored = Buffer.from(order.secretHash, 'hex');

    if (
      bufProvided.length !== bufStored.length ||
      !crypto.timingSafeEqual(bufProvided, bufStored)
    ) {
      throw new NotFoundError('Commande introuvable ou jeton de possession invalide');
    }

    // 3. Validation de l'état de la commande
    if (
      order.status === 'paid' ||
      order.status === 'ticket_provisioning' ||
      order.status === 'completed'
    ) {
      throw new BadRequestError('Cette commande a déjà été payée avec succès');
    }
    if (order.status === 'expired') {
      throw new BadRequestError('La commande a expiré et ne peut plus être payée');
    }
    if (order.status === 'cancelled') {
      throw new BadRequestError('Cette commande a été annulée');
    }
    if (order.status === 'failed') {
      throw new BadRequestError('Cette commande a échoué et ne peut plus être traitée');
    }

    // 4. Contrôle d'expiration du TTL (15 minutes)
    const now = new Date();
    if (now > order.expiresAt) {
      order.status = 'expired';
      await this.orderRepo.update(order.id, { status: 'expired' });
      await this.auditLogRepo.createLog({
        action: 'order.expire',
        actorId: 'system',
        actorRole: 'system',
        targetEntity: 'order',
        targetId: order.id,
        changes: {
          before: { status: 'pending_payment' },
          after: { status: 'expired' },
        },
        ipAddress: options?.clientIp || null,
        userAgent: options?.userAgent || null,
      });
      throw new BadRequestError('La commande a expiré et ne peut plus être payée');
    }

    // 5. Verrouillage de concurrence pour empêcher deux initialisations simultanées
    const lockAcquired = await this.uniqueLockRepo.acquireLock(
      'order_payment_initiation',
      order.id,
      order.orderReference
    );
    if (!lockAcquired) {
      throw new ConflictError(
        'Une initialisation de paiement est déjà en cours pour cette commande'
      );
    }

    try {
      // 6. Si un paiement est déjà en cours pour cette commande, réutiliser la session
      if (order.paymentId) {
        const existingPayment = await this.paymentRepo.findById(order.paymentId);
        if (existingPayment && existingPayment.status === 'pending') {
          return {
            orderReference: order.orderReference,
            paymentReference: existingPayment.paymentReference,
            provider: existingPayment.provider,
            providerTransactionId: existingPayment.providerTransactionId,
            checkoutUrl: (existingPayment.metadata?.checkoutUrl as string) || null,
            status: order.status,
            amountXOF: order.amountXOF,
            paymentAmountXOF: orderChargeXOF(order),
            currency: 'XOF',
            expiresAt: order.expiresAt.toISOString(),
          };
        }
      }

      // 7. Règle absolue de tarification serveur (prix relevé au minimum de paiement MoneyFusion)
      const amountXOF = orderChargeXOF(order);
      const currency = 'XOF';

      // 8. Appel de la passerelle de paiement
      // - returnUrl : revalidée côté service (défense en profondeur, anti Open Redirect)
      // - callbackUrl : construite EXCLUSIVEMENT depuis la configuration serveur (anti SSRF)
      if (options?.returnUrl && !isValidReturnUrl(options.returnUrl)) {
        throw new BadRequestError("L'URL de redirection (returnUrl) n'est pas autorisée");
      }
      const gatewayResult = await this.paymentGateway.initiatePayment({
        orderReference: order.orderReference,
        amountXOF,
        currency,
        phoneNumber: order.phoneNumber,
        clientIp: options?.clientIp || null,
        callbackUrl: buildServerCallbackUrl(this.paymentGateway.providerName),
        returnUrl: options?.returnUrl,
        metadata: {
          orderId: order.id,
          planName: order.planSnapshot?.planName || undefined,
        },
      });

      // 9. Persistance de la transaction de paiement dans Firestore
      const paymentReference =
        gatewayResult.paymentReference || this.generatePaymentReference();

      const payment = await this.paymentRepo.create({
        paymentReference,
        provider: this.paymentGateway.providerName as any,
        providerTransactionId: gatewayResult.providerTransactionId,
        amountXOF,
        currency,
        idempotencyKey: `pay_init_${order.orderReference}_${Date.now()}`,
        status: 'pending',
        payerType: 'client',
        payerPhone: order.phoneNumber,
        payerUserId: null,
        confirmedAt: null,
        verifiedBy: 'server_webhook',
        relatedEntityType: 'order',
        relatedEntityId: order.id,
        metadata: {
          orderReference: order.orderReference,
          checkoutUrl: gatewayResult.checkoutUrl || null,
          clientIp: options?.clientIp || null,
          userAgent: options?.userAgent || null,
        },
      });

      // 10. Mise à jour du statut de la commande à 'payment_processing'
      order.status = 'payment_processing';
      order.paymentId = payment.id;
      await this.orderRepo.update(order.id, {
        status: 'payment_processing',
        paymentId: payment.id,
      });

      // 11. Journalisation d'audit immuable
      await this.auditLogRepo.createLog({
        action: 'order.payment_initiated',
        actorId: 'public_visitor',
        actorRole: 'client',
        targetEntity: 'order',
        targetId: order.id,
        changes: {
          after: {
            orderReference: order.orderReference,
            paymentId: payment.id,
            paymentReference: payment.paymentReference,
            provider: payment.provider,
            amountXOF: payment.amountXOF,
            status: order.status,
          },
        },
        ipAddress: options?.clientIp || null,
        userAgent: options?.userAgent || null,
      });

      return {
        orderReference: order.orderReference,
        paymentReference: payment.paymentReference,
        provider: payment.provider,
        providerTransactionId: payment.providerTransactionId,
        checkoutUrl: gatewayResult.checkoutUrl || null,
        status: order.status,
        amountXOF: order.amountXOF,
        paymentAmountXOF: amountXOF,
        currency: 'XOF',
        expiresAt: order.expiresAt.toISOString(),
      };
    } finally {
      await this.uniqueLockRepo.releaseLock('order_payment_initiation', order.id);
    }
  }

  /**
   * Traitement sécurisé d'une notification webhook entrante (durci en mission 05.13-C2.1).
   *
   * 1. Signature HMAC vérifiée par la passerelle sur le CORPS HTTP BRUT.
   * 2. Anti-rejeu temporel : horodatage signé obligatoire, ni trop ancien, ni dans le futur.
   * 3. Anti-rejeu d'événement : clé d'événement = eventId prestataire, ou à défaut empreinte
   *    SHA-256 du corps brut signé. Chaque événement n'est appliqué qu'une seule fois.
   * 4. Unicité transactionnelle : un providerTransactionId ne peut être lié qu'à UNE commande.
   * 5. Atomicité : paiement, commande (statut + paidAt), verrous d'événement et de transaction
   *    et journal d'audit sont écrits dans UNE SEULE transaction Firestore. Toute erreur
   *    annule l'ensemble ; aucun état partiel n'est possible.
   * Aucun ticket n'est généré ici (réservé à la mission C3).
   */
  async handleWebhook(
    headers: Record<string, string | string[] | undefined>,
    payload: unknown,
    clientIp?: string,
    rawBody?: Buffer | string
  ): Promise<WebhookProcessedResponseDto> {
    // 1. Authenticité cryptographique (calculée sur le corps brut par la passerelle)
    const verification = await this.paymentGateway.verifyWebhook(headers, payload, rawBody);
    if (!verification.isValid) {
      throw new UnauthorizedError(
        verification.failureReason || 'Signature webhook invalide ou falsifiée'
      );
    }

    // 2. Fenêtre temporelle anti-rejeu (pour les passerelles reposant uniquement sur une signature temporelle)
    if (!verification.skipTimestampWindow) {
      this.assertFreshTimestamp(verification);
    }

    return this.processVerifiedWebhookEvent(
      verification,
      this.paymentGateway.providerName,
      rawBody,
      clientIp
    );
  }

  /**
   * Réconciliation serveur-à-serveur d'une commande en cours de paiement MoneyFusion
   * (`order.status === 'payment_processing'`).
   *
   * Filet de sécurité en complément du webhook asynchrone : lors du retour navigateur
   * (`GET /orders/:reference/status`), interroge l'API autoritaire MoneyFusion
   * (`GET /paiementNotif/<tokenPay>`) et, uniquement si MoneyFusion confirme le paiement
   * (`paid`) ou son échec définitif (`failure`/`failed`/`no paid`/`cancelled`), passe par
   * le même pipeline transactionnel atomique (`processVerifiedWebhookEvent`) que le webhook.
   *
   * Ne fait jamais confiance au navigateur : aucun statut ou token client n'est accepté.
   */
  async reconcilePendingOrderPayment(
    orderId: string,
    clientIp?: string | null
  ): Promise<PublicOrderEntity | null> {
    if (this.paymentGateway.providerName !== 'moneyfusion') {
      return null;
    }

    const order = await this.orderRepo.findById(orderId);
    if (!order || order.status !== 'payment_processing' || !order.paymentId) {
      this.lastReconcileCheckByOrder.delete(orderId);
      return order;
    }

    const nowMs = this.now().getTime();
    if (nowMs > order.expiresAt.getTime()) {
      this.lastReconcileCheckByOrder.delete(orderId);
      return order;
    }

    const lastCheckMs = this.lastReconcileCheckByOrder.get(orderId);
    if (
      this.reconcileCooldownMs > 0 &&
      lastCheckMs !== undefined &&
      nowMs - lastCheckMs < this.reconcileCooldownMs
    ) {
      return order;
    }
    this.lastReconcileCheckByOrder.set(orderId, nowMs);

    // Purge légère pour borner la taille de la table de throttling
    if (this.lastReconcileCheckByOrder.size > 500) {
      for (const [key, ts] of this.lastReconcileCheckByOrder.entries()) {
        if (nowMs - ts > Math.max(this.reconcileCooldownMs * 10, 60_000)) {
          this.lastReconcileCheckByOrder.delete(key);
        }
      }
    }

    const payment = await this.paymentRepo.findById(order.paymentId);
    if (
      !payment ||
      payment.provider !== 'moneyfusion' ||
      !payment.providerTransactionId ||
      payment.status !== 'pending'
    ) {
      return order;
    }

    const tokenPay = payment.providerTransactionId.trim();
    if (!tokenPay) {
      return order;
    }

    let statusCheck;
    try {
      statusCheck = await this.paymentGateway.checkPaymentStatus(tokenPay);
    } catch {
      // Erreur réseau transitoire vers MoneyFusion : ne pas bloquer la consultation du statut
      return order;
    }

    if (statusCheck.status === 'pending' || statusCheck.status === 'processing') {
      return order;
    }

    if (statusCheck.orderReference && statusCheck.orderReference !== order.orderReference) {
      return order;
    }

    const isCancelled =
      statusCheck.providerStatus === 'cancelled' || statusCheck.providerStatus === 'no paid';
    const mappedStatus: WebhookVerificationResult['status'] =
      statusCheck.status === 'confirmed'
        ? 'confirmed'
        : isCancelled
          ? 'cancelled'
          : 'failed';

    const verification: WebhookVerificationResult = {
      isValid: true,
      orderReference: order.orderReference,
      providerTransactionId: tokenPay,
      amountXOF: statusCheck.amountXOF,
      grossAmountXOF: statusCheck.grossAmountXOF ?? null,
      currency: 'XOF',
      status: mappedStatus,
      failureReason:
        mappedStatus !== 'confirmed'
          ? `Paiement annulé ou non abouti sur MoneyFusion (${statusCheck.providerStatus || 'failed'})`
          : undefined,
      eventId: `${tokenPay}:status_reconcile:${mappedStatus}`,
      eventTimestamp: statusCheck.confirmedAt || this.now(),
      skipTimestampWindow: true,
      paymentReference: statusCheck.paymentReference ?? payment.paymentReference ?? null,
      rawPayload: statusCheck.rawResponse || {},
    };

    try {
      await this.processVerifiedWebhookEvent(
        verification,
        'moneyfusion',
        undefined,
        clientIp || undefined
      );
      this.lastReconcileCheckByOrder.delete(orderId);
    } catch {
      // Rejet métier (ex: montant discordant) déjà audité par processVerifiedWebhookEvent
    }

    return (await this.orderRepo.findById(order.id)) || order;
  }

  /**
   * Pipeline métier central et atomique de traitement d'un événement de paiement vérifié.
   * Partagé entre les webhooks réels (MoneyFusion) et le mode de paiement simulé.
   */
  private async processVerifiedWebhookEvent(
    verification: WebhookVerificationResult,
    providerName: string,
    rawBody?: Buffer | string,
    clientIp?: string
  ): Promise<WebhookProcessedResponseDto> {
    // 3. Clé d'événement unique
    const eventKey = this.buildEventKey(verification, providerName, rawBody);
    const providerTxnId = verification.providerTransactionId.trim();

    // Contexte de rejet à auditer hors transaction (réinitialisé à chaque tentative)
    let rejection: { orderId: string; reason: string } | null = null;

    let outcome: WebhookTxOutcome;
    try {
      outcome = await this.transactionRunner.runTransaction(async (tx) => {
        rejection = null;

        // ───── PHASE LECTURE (aucune écriture avant la fin de cette phase) ─────
        const order = await this.orderRepo.findByReference(verification.orderReference, tx);
        if (!order) {
          throw new NotFoundError(
            `Commande introuvable pour la référence de notification ${verification.orderReference}`
          );
        }

        const eventOwner = await this.uniqueLockRepo.getLockOwner(
          'payment_webhook_event',
          eventKey,
          tx
        );
        const txnOwner = await this.uniqueLockRepo.getLockOwner(
          'payment_provider_txn',
          providerTxnId,
          tx
        );
        const payment: PaymentEntity | null = order.paymentId
          ? await this.paymentRepo.findById(order.paymentId, tx)
          : null;
        // Solde à créditer : lu ici, avant toute écriture (règle des transactions Firestore)
        const walletToCredit: CustomerWalletEntity | null =
          this.walletService && (order.walletTopUpXOF ?? 0) > 0 && verification.status === 'confirmed'
            ? await this.walletService.readWalletForOrder(order, tx)
            : null;

        // ───── PHASE DÉCISION ─────
        if (eventOwner) {
          return { kind: 'duplicate_event', orderReference: order.orderReference };
        }

        if (txnOwner && txnOwner !== order.id) {
          rejection = {
            orderId: order.id,
            reason: 'provider_transaction_reused_on_other_order',
          };
          throw new ConflictError(
            "Cet identifiant de transaction prestataire est déjà associé à une autre commande"
          );
        }

        if (
          order.status === 'paid' ||
          order.status === 'ticket_provisioning' ||
          order.status === 'completed'
        ) {
          return { kind: 'already_paid', orderReference: order.orderReference };
        }

        const now = this.now();
        if (order.status === 'expired' || now > order.expiresAt) {
          if (order.status !== 'expired') {
            await this.orderRepo.update(order.id, { status: 'expired' }, tx, order);
          }
          return { kind: 'expired', orderReference: order.orderReference };
        }

        if (order.status === 'cancelled' || order.status === 'failed') {
          throw new BadRequestError(
            `Transition de statut interdite : la commande est à l'état "${order.status}"`
          );
        }

        const expectedChargeXOF = orderChargeXOF(order);
        const matchesExpectedAmount =
          verification.amountXOF === expectedChargeXOF ||
          (typeof verification.grossAmountXOF === 'number' &&
            Number.isInteger(verification.grossAmountXOF) &&
            verification.grossAmountXOF === expectedChargeXOF);

        if (!matchesExpectedAmount) {
          rejection = { orderId: order.id, reason: 'amount_mismatch' };
          throw new BadRequestError(
            `Montant du paiement discordant : attendu ${expectedChargeXOF} XOF, reçu ${verification.amountXOF} XOF`
          );
        }
        if (verification.currency !== order.currency) {
          rejection = { orderId: order.id, reason: 'currency_mismatch' };
          throw new BadRequestError(
            `Devise du paiement discordante : attendue ${order.currency}, reçue ${verification.currency}`
          );
        }

        // Concordance avec la session de paiement initiée côté serveur
        if (
          payment &&
          payment.providerTransactionId &&
          payment.providerTransactionId !== providerTxnId
        ) {
          rejection = { orderId: order.id, reason: 'provider_transaction_mismatch' };
          throw new ConflictError(
            "L'identifiant de transaction notifié ne correspond pas au paiement initié pour cette commande"
          );
        }
        if (
          payment &&
          verification.paymentReference &&
          verification.paymentReference !== payment.paymentReference
        ) {
          rejection = { orderId: order.id, reason: 'payment_reference_mismatch' };
          throw new ConflictError(
            'La référence de paiement notifiée ne correspond pas au paiement initié'
          );
        }

        // ───── PHASE ÉCRITURE (atomique) ─────
        if (verification.status === 'confirmed') {
          return this.applyConfirmation(
            tx,
            order,
            payment,
            verification,
            providerName,
            eventKey,
            clientIp,
            walletToCredit
          );
        }
        if (verification.status === 'pending') {
          return this.applyPending(tx, order, verification, eventKey, clientIp);
        }
        return this.applyFailure(tx, order, payment, verification, eventKey, clientIp);
      });
    } catch (error) {
      if (rejection) {
        await this.auditRejection(rejection, verification, eventKey, clientIp, error);
      }
      throw error;
    }

    switch (outcome.kind) {
      case 'duplicate_event':
        return {
          success: true,
          orderReference: outcome.orderReference,
          status: 'already_processed',
          message: 'Notification webhook déjà traitée (idempotence)',
        };
      case 'already_paid':
        if (this.orderFulfillmentService) {
          try {
            await this.orderFulfillmentService.fulfillPaidOrderByReference(outcome.orderReference);
          } catch {
            // Reprise silencieuse : l'Outbox reste en 'ticket_provisioning' si le routeur est injoignable
          }
        }
        return {
          success: true,
          orderReference: outcome.orderReference,
          status: 'already_paid',
          message: 'Cette commande a déjà été confirmée et payée',
        };
      case 'expired':
        throw new BadRequestError('Impossible de confirmer le paiement : la commande a expiré');
      case 'pending':
        return {
          success: true,
          orderReference: outcome.orderReference,
          status: 'pending',
          message: 'Paiement en cours de confirmation auprès du prestataire',
        };
      case 'confirmed':
        if (this.orderFulfillmentService) {
          try {
            await this.orderFulfillmentService.fulfillPaidOrderByReference(outcome.orderReference);
          } catch {
            // Ne jamais faire échouer l'acquittement HTTP 200 du webhook en cas d'indisponibilité MikroTik :
            // le paiement est déjà validé dans Firestore et l'Outbox reprendra la synchronisation.
          }
        }
        if (this.notificationService) {
          try {
            await this.notificationService.notifyAdminPaymentEvent({
              orderReference: outcome.orderReference,
              amountXOF: verification.amountXOF,
              provider: providerName,
              status: 'confirmed',
            });
          } catch {
            // Non bloquant
          }
        }
        return {
          success: true,
          orderReference: outcome.orderReference,
          status: 'paid',
          message: 'Paiement confirmé avec succès',
        };
      case 'cancelled':
        if (this.notificationService) {
          try {
            await this.notificationService.notifyAdminPaymentEvent({
              orderReference: outcome.orderReference,
              amountXOF: verification.amountXOF,
              provider: providerName,
              status: 'failed',
              reason: verification.failureReason || 'Paiement annulé',
            });
          } catch {
            // Non bloquant
          }
        }
        return {
          success: false,
          orderReference: outcome.orderReference,
          status: 'cancelled',
          message: "Notification d'annulation de paiement enregistrée",
        };
      case 'failed':
      default:
        if (this.notificationService) {
          try {
            await this.notificationService.notifyAdminPaymentEvent({
              orderReference: outcome.orderReference,
              amountXOF: verification.amountXOF,
              provider: providerName,
              status: 'failed',
              reason: verification.failureReason || 'Échec de paiement',
            });
          } catch {
            // Non bloquant
          }
        }
        return {
          success: false,
          orderReference: outcome.orderReference,
          status: 'failed',
          message: "Notification d'échec de paiement enregistrée",
        };
    }
  }

  /**
   * Écritures atomiques d'une confirmation de paiement.
   */
  private async applyConfirmation(
    tx: TransactionContext,
    order: PublicOrderEntity,
    payment: PaymentEntity | null,
    verification: WebhookVerificationResult,
    providerName: string,
    eventKey: string,
    clientIp?: string,
    walletToCredit: CustomerWalletEntity | null = null
  ): Promise<WebhookTxOutcome> {
    const confirmedAt = this.now();
    const providerTxnId = verification.providerTransactionId.trim();
    let paymentId: string;
    // Frais prélevés par MoneyFusion : rapportés comme « net + frais » (brut − montant)
    const providerFeeXOF =
      typeof verification.grossAmountXOF === 'number' &&
      Number.isFinite(verification.grossAmountXOF) &&
      verification.grossAmountXOF > verification.amountXOF
        ? Math.round(verification.grossAmountXOF - verification.amountXOF)
        : null;
    const netReceivedXOF = providerFeeXOF !== null ? orderChargeXOF(order) - providerFeeXOF : null;

    if (payment) {
      await this.paymentRepo.update(
        payment.id,
        { status: 'confirmed', confirmedAt, providerTransactionId: providerTxnId, providerFeeXOF, netReceivedXOF },
        tx,
        payment
      );
      paymentId = payment.id;
    } else {
      const created = await this.paymentRepo.create(
        {
          paymentReference: this.generatePaymentReference(),
          provider: providerName as any,
          providerTransactionId: providerTxnId,
          amountXOF: verification.amountXOF,
          currency: 'XOF',
          idempotencyKey: `wh_${providerTxnId}`,
          status: 'confirmed',
          payerType: 'client',
          payerPhone: order.phoneNumber,
          payerUserId: null,
          confirmedAt,
          verifiedBy: 'server_webhook',
          relatedEntityType: 'order',
          relatedEntityId: order.id,
          metadata: { rawWebhook: verification.rawPayload, webhookEventKey: eventKey },
          providerFeeXOF,
          netReceivedXOF,
        },
        undefined,
        tx
      );
      paymentId = created.id;
    }

    await this.orderRepo.update(
      order.id,
      { status: 'paid', paidAt: confirmedAt, paymentId, paidWith: 'gateway', providerFeeXOF, netReceivedXOF },
      tx,
      order
    );

    // Part « recharge » du paiement minimum versée sur le solde du client, dans la même transaction
    if (this.walletService && (order.walletTopUpXOF ?? 0) > 0) {
      await this.walletService.creditTopUpInTransaction(tx, order, walletToCredit, paymentId);
    }

    await this.uniqueLockRepo.writeLock('payment_provider_txn', providerTxnId, order.id, tx);
    await this.uniqueLockRepo.writeLock('payment_webhook_event', eventKey, order.id, tx);

    await this.auditLogRepo.createLog(
      {
        action: 'order.payment_confirmed',
        actorId: 'system_webhook',
        actorRole: 'system',
        targetEntity: 'order',
        targetId: order.id,
        changes: {
          before: { status: order.status },
          after: {
            status: 'paid',
            paymentId,
            providerTransactionId: providerTxnId,
            webhookEventKey: eventKey,
          },
        },
        ipAddress: clientIp || null,
        userAgent: 'PaymentGatewayWebhook',
      },
      tx
    );

    return { kind: 'confirmed', orderReference: order.orderReference };
  }

  /**
   * Écritures atomiques d'une notification d'attente de paiement ('pending').
   * Conserve la commande en cours de traitement sans délivrer de ticket.
   */
  private async applyPending(
    tx: TransactionContext,
    order: PublicOrderEntity,
    verification: WebhookVerificationResult,
    eventKey: string,
    clientIp?: string
  ): Promise<WebhookTxOutcome> {
    const providerTxnId = verification.providerTransactionId.trim();

    if (order.status === 'pending_payment') {
      await this.orderRepo.update(order.id, { status: 'payment_processing' }, tx, order);
    }

    await this.uniqueLockRepo.writeLock('payment_provider_txn', providerTxnId, order.id, tx);
    await this.uniqueLockRepo.writeLock('payment_webhook_event', eventKey, order.id, tx);

    await this.auditLogRepo.createLog(
      {
        action: 'order.payment_pending',
        actorId: 'system_webhook',
        actorRole: 'system',
        targetEntity: 'order',
        targetId: order.id,
        changes: {
          before: { status: order.status },
          after: {
            status: 'payment_processing',
            providerTransactionId: providerTxnId,
            webhookEventKey: eventKey,
          },
        },
        ipAddress: clientIp || null,
        userAgent: 'PaymentGatewayWebhook',
      },
      tx
    );

    return { kind: 'pending', orderReference: order.orderReference };
  }

  /**
   * Écritures atomiques d'une notification d'échec ou d'annulation de paiement.
   */
  private async applyFailure(
    tx: TransactionContext,
    order: PublicOrderEntity,
    payment: PaymentEntity | null,
    verification: WebhookVerificationResult,
    eventKey: string,
    clientIp?: string
  ): Promise<WebhookTxOutcome> {
    const providerTxnId = verification.providerTransactionId.trim();
    const isCancelled = verification.status === 'cancelled';
    const nextOrderStatus = isCancelled ? 'cancelled' : 'failed';
    const failureReason =
      verification.failureReason ||
      (isCancelled
        ? 'Paiement annulé auprès du prestataire'
        : 'Échec du paiement auprès du prestataire');

    if (payment) {
      await this.paymentRepo.update(
        payment.id,
        { status: 'failed', providerTransactionId: providerTxnId },
        tx,
        payment
      );
    }

    await this.orderRepo.update(
      order.id,
      { status: nextOrderStatus, failureReason },
      tx,
      order
    );

    await this.uniqueLockRepo.writeLock('payment_provider_txn', providerTxnId, order.id, tx);
    await this.uniqueLockRepo.writeLock('payment_webhook_event', eventKey, order.id, tx);

    await this.auditLogRepo.createLog(
      {
        action: isCancelled ? 'order.payment_cancelled' : 'order.payment_failed',
        actorId: 'system_webhook',
        actorRole: 'system',
        targetEntity: 'order',
        targetId: order.id,
        changes: {
          before: { status: order.status },
          after: { status: nextOrderStatus, failureReason, webhookEventKey: eventKey },
        },
        ipAddress: clientIp || null,
        userAgent: 'PaymentGatewayWebhook',
      },
      tx
    );

    return {
      kind: isCancelled ? 'cancelled' : 'failed',
      orderReference: order.orderReference,
    };
  }

  /**
   * Fenêtre anti-rejeu : l'horodatage signé est obligatoire et doit être récent.
   */
  private assertFreshTimestamp(verification: WebhookVerificationResult): void {
    const ts = verification.eventTimestamp;
    if (!ts || Number.isNaN(ts.getTime())) {
      throw new UnauthorizedError('Horodatage de notification manquant ou invalide');
    }
    const nowMs = this.now().getTime();
    const tsMs = ts.getTime();
    if (nowMs - tsMs > this.webhookMaxAgeMs) {
      throw new UnauthorizedError('Notification rejetée : horodatage expiré (rejeu suspecté)');
    }
    if (tsMs - nowMs > this.webhookMaxFutureSkewMs) {
      throw new UnauthorizedError('Notification rejetée : horodatage anormalement dans le futur');
    }
  }

  /**
   * Clé d'événement : identifiant fournisseur si disponible, sinon empreinte du corps brut signé.
   */
  private buildEventKey(
    verification: WebhookVerificationResult,
    providerName: string,
    rawBody?: Buffer | string
  ): string {
    if (verification.eventId) {
      return `${providerName}:EVT:${verification.eventId.trim()}`;
    }
    const material =
      rawBody !== undefined && rawBody !== null
        ? rawBody
        : JSON.stringify(verification.rawPayload);
    const digest = crypto.createHash('sha256').update(material).digest('hex');
    return `${providerName}:BODY:${digest}`;
  }

  /**
   * Journalisation (hors transaction, au mieux) des notifications authentifiées mais rejetées.
   */
  private async auditRejection(
    rejection: { orderId: string; reason: string },
    verification: WebhookVerificationResult,
    eventKey: string,
    clientIp: string | undefined,
    error: unknown
  ): Promise<void> {
    try {
      await this.auditLogRepo.createLog({
        action: 'order.payment_webhook_rejected',
        actorId: 'system_webhook',
        actorRole: 'system',
        targetEntity: 'order',
        targetId: rejection.orderId,
        changes: {
          after: {
            reason: rejection.reason,
            providerTransactionId: verification.providerTransactionId,
            notifiedAmountXOF: verification.amountXOF,
            notifiedCurrency: verification.currency,
            webhookEventKey: eventKey,
            error: error instanceof AppError ? error.message : 'unknown',
          },
        },
        ipAddress: clientIp || null,
        userAgent: 'PaymentGatewayWebhook',
      });
    } catch {
      // L'échec de l'audit de rejet ne doit pas masquer l'erreur d'origine
    }
  }

  /**
   * Déclenche une notification de paiement simulée authentifiée côté serveur (HMAC-SHA256 sur corps brut)
   * et l'injecte dans le même pipeline métier central (`processVerifiedWebhookEvent`) que MoneyFusion.
   *
   * Règles de sécurité (Mission 05.25-O) :
   * - Strictement refusé en production (`APP_ENV=production` ou `NODE_ENV=production` sans `APP_ENV=staging`).
   * - Autorisé uniquement si `isPaymentTestModeEnabled()` est vrai (ou en test unitaire avec `SimulatedPaymentGateway`).
   * - Ne touche jamais à la passerelle réelle (`MoneyFusionPaymentGateway`) et n'appelle jamais son endpoint de statut.
   */
  async simulateOrderPaymentWebhook(
    orderReference: string,
    secretToken: string,
    outcome: 'confirmed' | 'pending' | 'failed' = 'confirmed',
    clientIp?: string,
    options?: { eventId?: string }
  ): Promise<WebhookProcessedResponseDto> {
    const testModeActive = isPaymentTestModeEnabled();
    const isTestRunnerWithSimulator =
      (process.env.APP_ENV || process.env.NODE_ENV) === 'test' &&
      this.paymentGateway.providerName === 'simulator';

    if (isProductionEnvironment() || (!testModeActive && !isTestRunnerWithSimulator)) {
      throw new ForbiddenError(
        'Le simulateur de paiement est désactivé ou strictement interdit dans cet environnement'
      );
    }

    if (!secretToken || typeof secretToken !== 'string' || secretToken.trim().length === 0) {
      throw new ForbiddenError(
        'Accès refusé : en-tête X-Order-Token requis pour simuler le paiement'
      );
    }

    const order = await this.orderRepo.findByReference(orderReference);
    if (!order || !order.secretHash) {
      throw new NotFoundError('Commande introuvable ou jeton de possession invalide');
    }

    const providedHash = crypto.createHash('sha256').update(secretToken.trim()).digest('hex');
    const bufProvided = Buffer.from(providedHash, 'hex');
    const bufStored = Buffer.from(order.secretHash, 'hex');

    if (
      bufProvided.length !== bufStored.length ||
      !crypto.timingSafeEqual(bufProvided, bufStored)
    ) {
      throw new NotFoundError('Commande introuvable ou jeton de possession invalide');
    }

    const simGateway =
      this.paymentGateway instanceof SimulatedPaymentGateway
        ? this.paymentGateway
        : new SimulatedPaymentGateway();

    let payment: PaymentEntity | null = order.paymentId
      ? await this.paymentRepo.findById(order.paymentId)
      : null;

    const alreadyPaidOrder =
      order.status === 'paid' ||
      order.status === 'ticket_provisioning' ||
      order.status === 'completed';

    if (!payment && !alreadyPaidOrder) {
      if (order.status === 'expired' || this.now() > order.expiresAt) {
        if (order.status !== 'expired') {
          await this.orderRepo.update(order.id, { status: 'expired' });
        }
        throw new BadRequestError('Impossible de simuler le paiement : la commande a expiré');
      }

      if (order.status === 'cancelled' || order.status === 'failed') {
        throw new BadRequestError(
          `Transition de statut interdite : la commande est à l'état "${order.status}"`
        );
      }

      const initResult = await simGateway.initiatePayment({
        orderReference: order.orderReference,
        amountXOF: orderChargeXOF(order),
        currency: order.currency,
        phoneNumber: order.phoneNumber,
        clientIp: clientIp || null,
        callbackUrl: 'internal://simulated-payment',
        metadata: {
          orderId: order.id,
          planName: order.planSnapshot?.planName || undefined,
        },
      });

      payment = await this.paymentRepo.create({
        paymentReference: initResult.paymentReference,
        provider: 'simulator',
        providerTransactionId: initResult.providerTransactionId,
        amountXOF: orderChargeXOF(order),
        currency: order.currency,
        idempotencyKey: `sim_init_${order.id}_${initResult.providerTransactionId}`,
        status: 'pending',
        payerType: 'client',
        payerPhone: order.phoneNumber,
        payerUserId: null,
        confirmedAt: null,
        verifiedBy: 'server_webhook',
        relatedEntityType: 'order',
        relatedEntityId: order.id,
        metadata: {
          isSimulatedTest: true,
          checkoutUrl: initResult.checkoutUrl,
        },
      });

      await this.orderRepo.update(order.id, {
        paymentId: payment.id,
        status: order.status === 'pending_payment' ? 'payment_processing' : order.status,
      });
    } else if (payment && payment.provider !== 'simulator') {
      throw new ConflictError(
        'Cette commande possède déjà une session de paiement réelle auprès d\'un autre prestataire'
      );
    }

    const providerTxnId =
      payment?.providerTransactionId || `SIM-TXN-${order.orderReference}`;
    const paymentReference = payment?.paymentReference || `PAY-SIM-${order.orderReference}`;

    const webhookPayload: Record<string, unknown> = {
      orderReference: order.orderReference,
      paymentReference,
      providerTransactionId: providerTxnId,
      amountXOF: orderChargeXOF(order),
      currency: order.currency,
      status: outcome,
      failureReason:
        outcome === 'failed' ? 'Paiement refusé ou annulé dans le simulateur' : undefined,
      eventId: options?.eventId || `evt_sim_${order.orderReference}_${outcome}_${Date.now()}`,
      timestamp: this.now().getTime(),
    };

    const signed = simGateway.buildSignedRequest(webhookPayload);
    const verification = await simGateway.verifyWebhook(
      { 'x-tikwifi-signature': signed.signature },
      webhookPayload,
      Buffer.from(signed.rawBody, 'utf8')
    );

    if (!verification.isValid) {
      throw new UnauthorizedError(
        verification.failureReason || 'Signature de simulation invalide'
      );
    }

    this.assertFreshTimestamp(verification);

    return this.processVerifiedWebhookEvent(
      verification,
      'simulator',
      Buffer.from(signed.rawBody, 'utf8'),
      clientIp
    );
  }

  private generatePaymentReference(): string {
    const year = new Date().getFullYear();
    const randomHex = crypto.randomBytes(4).toString('hex').toUpperCase();
    return `PAY-${year}-${randomHex}`;
  }
}

