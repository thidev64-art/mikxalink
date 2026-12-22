import { routerLiveness } from '../domain/utils/router-liveness';
import * as crypto from 'crypto';
import {
  IOrderRepository,
  IPlanRepository,
  IRouterRepository,
  IWifiZoneRepository,
  IIdempotencyRepository,
  IAuditLogRepository,
  ITicketRepository,
} from '../repositories/interfaces/repository.interfaces';
import {
  PlanSnapshot,
  PublicOrderEntity,
  TicketEntity,
} from '../domain/types';
import {
  CreatePublicOrderInput,
  RecoverPublicOrderInput,
  PublicOrderCreatedDto,
  PublicOrderStatusDto,
  PublicOrderTicketDeliveryDto,
  PublicOrderTicketDeliveryStatus,
  PublicDeliveredTicketCredentialsDto,
} from '../domain/schemas/order.schema';
import {
  BadRequestError,
  NotFoundError,
  ConflictError,
  ForbiddenError,
} from '../errors/AppError';
import { OrderCryptoUtil } from '../domain/utils/order-crypto.utils';
import { sanitizeHotspotLoginUrl } from '../utils/url-validator';
import { OrderFulfillmentService } from './order-fulfillment.service';
import {
  computeOnlineCharge,
  onlineFeePercentForZone,
  CustomerWalletService,
  orderChargeXOF,
} from './customer-wallet.service';

export interface OrderServiceContext {
  clientIp?: string | null;
  userAgent?: string | null;
  isTest?: boolean;
}

export interface IOrderPaymentReconciler {
  reconcilePendingOrderPayment(
    orderId: string,
    clientIp?: string | null
  ): Promise<PublicOrderEntity | null>;
}

export class PublicOrderService {
  constructor(
    private readonly orderRepo: IOrderRepository,
    private readonly planRepo: IPlanRepository,
    private readonly routerRepo: IRouterRepository,
    private readonly wifiZoneRepo: IWifiZoneRepository,
    private readonly idempotencyRepo: IIdempotencyRepository,
    private readonly auditLogRepo: IAuditLogRepository,
    private ticketRepo?: ITicketRepository,
    private orderFulfillmentService?: OrderFulfillmentService,
    private paymentReconciler?: IOrderPaymentReconciler,
    private walletService?: CustomerWalletService
  ) {}

  /**
   * Configure ou met à jour le dépôt de tickets et l'orchestrateur de provisionnement C3.
   */
  configureFulfillment(
    ticketRepo: ITicketRepository,
    orderFulfillmentService?: OrderFulfillmentService
  ): void {
    this.ticketRepo = ticketRepo;
    if (orderFulfillmentService) {
      this.orderFulfillmentService = orderFulfillmentService;
    }
  }

  /**
   * Configure le service de réconciliation serveur-à-serveur des paiements en cours
   * (filet de sécurité MoneyFusion lors du retour navigateur).
   */
  configurePaymentReconciliation(paymentReconciler?: IOrderPaymentReconciler): void {
    this.paymentReconciler = paymentReconciler;
  }

  /**
   * Crée une commande publique de forfait Wi-Fi pour un visiteur non authentifié.
   * - Vérifie l'éligibilité du forfait à la vente en ligne (availableOnline === true)
   * - Vérifie la disponibilité opérationnelle du routeur (status === 'online') et de la zone
   * - Lit le prix exclusivement depuis Firestore (rejette tout prix navigateur)
   * - Génère une référence et un jeton de possession secret (seul le hash SHA-256 est stocké)
   * - Déclenche un TTL d'expiration de 15 minutes
   * - Garantit une stricte idempotence
   */
  async createOrder(
    input: CreatePublicOrderInput,
    context?: OrderServiceContext
  ): Promise<PublicOrderCreatedDto> {
    const requestHash = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          planId: input.planId,
          routerId: input.routerId || null,
          zoneId: input.zoneId || null,
          phoneNumber: input.phoneNumber,
        })
      )
      .digest('hex');

    // 1. Vérification idempotence : si la commande existe déjà pour cette clé
    const existingOrder = await this.orderRepo.findByIdempotencyKey(input.idempotencyKey);
    if (existingOrder) {
      if (
        existingOrder.planId !== input.planId ||
        (input.routerId && existingOrder.routerId !== input.routerId) ||
        existingOrder.phoneNumber !== input.phoneNumber
      ) {
        throw new ConflictError(
          `Conflit d'idempotence : la clé "${input.idempotencyKey}" a déjà été utilisée avec des paramètres de commande différents`
        );
      }

      // Restitution sécurisée du jeton d'origine par déchiffrement AES-256-GCM du jeton chiffré au repos.
      // Le jeton n'a JAMAIS été stocké en clair dans Firestore.
      let restoredToken = '[RESTORED_SESSION]';
      if (existingOrder.encryptedSecretToken) {
        try {
          restoredToken = OrderCryptoUtil.decryptSecretToken(existingOrder.encryptedSecretToken);
        } catch (err) {
          // eslint-disable-next-line no-console
          console.error('[PublicOrderService] Échec du déchiffrement du jeton de possession :', err);
        }
      }

      return {
        orderReference: existingOrder.orderReference,
        orderSecretToken: restoredToken,
        status: existingOrder.status,
        amountXOF: existingOrder.amountXOF,
        paymentAmountXOF: orderChargeXOF(existingOrder),
        walletTopUpXOF: existingOrder.walletTopUpXOF ?? 0,
        paymentFeeXOF: existingOrder.paymentFeeXOF ?? 0,
        currency: 'XOF',
        planName: existingOrder.planSnapshot.planName,
        durationMinutes: existingOrder.planSnapshot.durationMinutes,
        expiresAt: existingOrder.expiresAt.toISOString(),
        createdAt: existingOrder.createdAt.toISOString(),
      };
    }

    // 2. Acquisition du verrou d'idempotence
    const acquired = await this.idempotencyRepo.acquireKey(
      input.idempotencyKey,
      'public_order_creation',
      86400,
      requestHash
    );

    if (!acquired) {
      const idempDoc = await this.idempotencyRepo.getKey(input.idempotencyKey);
      if (idempDoc?.responsePayload) {
        return idempDoc.responsePayload as unknown as PublicOrderCreatedDto;
      }
      throw new ConflictError(
        `Une opération de commande est déjà en cours ou complétée pour la clé "${input.idempotencyKey}"`
      );
    }

    try {
      // 3. Validation stricte du forfait Wi-Fi
      const plan = await this.planRepo.findById(input.planId);
      if (!plan) {
        throw new NotFoundError(`Forfait introuvable avec l'identifiant ${input.planId}`);
      }

      if (plan.status !== 'active') {
        throw new BadRequestError(`Le forfait "${plan.name}" n'est pas actif`);
      }

      if (!plan.availableOnline) {
        throw new BadRequestError(
          `Le forfait "${plan.name}" n'est pas disponible pour la vente directe en ligne`
        );
      }

      if (plan.profileSynced === false) {
        throw new BadRequestError(
          `Le forfait "${plan.name}" n'est pas validé techniquement sur son routeur MikroTik`
        );
      }

      if (plan.routerId && input.routerId && input.routerId !== plan.routerId) {
        throw new BadRequestError(
          `Le forfait "${plan.name}" appartient au routeur "${plan.routerId}" et n'est pas compatible avec le routeur sélectionné "${input.routerId}"`
        );
      }

      if (plan.zoneId && input.zoneId && input.zoneId !== plan.zoneId) {
        throw new BadRequestError(
          `Le forfait "${plan.name}" appartient à la zone "${plan.zoneId}" et n'est pas compatible avec la zone sélectionnée "${input.zoneId}"`
        );
      }

      // 4. Résolution et validation non ambiguës de la zone Wi-Fi et du routeur MikroTik (Mission 05.14-A.1 & 05.14-B)
      const effectiveInputRouterId = input.routerId || plan.routerId || undefined;
      let router = effectiveInputRouterId
        ? await this.routerRepo.findById(effectiveInputRouterId)
        : null;
      if (effectiveInputRouterId && !router) {
        throw new NotFoundError(
          `Point d'accès Wi-Fi introuvable avec l'identifiant ${effectiveInputRouterId}`
        );
      }

      let targetZoneId = input.zoneId || plan.zoneId || undefined;

      if (router) {
        // Cas A : routerId est explicitement fourni
        if (router.status !== 'online') {
          throw new BadRequestError(
            `Le point d'accès Wi-Fi "${router.name}" est temporairement indisponible (statut: ${router.status})`
          );
        }
        if (routerLiveness.isKnownOffline(router.id)) {
          throw new BadRequestError(
            `Le point d'accès Wi-Fi "${router.name}" est momentanément injoignable : l'achat en ligne reprendra dès son retour. Aucun paiement n'a été demandé.`
          );
        }

        if (targetZoneId) {
          if (!Array.isArray(router.zoneIds) || !router.zoneIds.includes(targetZoneId)) {
            throw new BadRequestError(
              `Le point d'accès "${router.name}" n'appartient pas à la zone spécifiée`
            );
          }
        } else {
          if (!Array.isArray(router.zoneIds) || router.zoneIds.length === 0) {
            throw new BadRequestError(
              `Le point d'accès "${router.name}" n'est rattaché à aucune zone Wi-Fi opérationnelle`
            );
          }
          if (router.zoneIds.length > 1) {
            throw new BadRequestError(
              `Le point d'accès "${router.name}" dessert plusieurs zones Wi-Fi. Veuillez sélectionner explicitement votre zone.`
            );
          }
          targetZoneId = router.zoneIds[0];
        }
      } else if (targetZoneId) {
        // Cas B : zoneId est explicitement fourni sans routerId
        const selectedZone = await this.wifiZoneRepo.findById(targetZoneId);
        if (!selectedZone) {
          throw new NotFoundError(`Zone Wi-Fi introuvable avec l'identifiant ${targetZoneId}`);
        }
        if (selectedZone.status !== 'active') {
          throw new BadRequestError(`La zone Wi-Fi "${selectedZone.name}" est actuellement inactive`);
        }

        const allRouters = await this.routerRepo.findAll();
        const zoneRouters = allRouters.filter(
          (r) =>
            (Array.isArray(r.zoneIds) && r.zoneIds.includes(selectedZone.id)) ||
            (Array.isArray(selectedZone.routerIds) && selectedZone.routerIds.includes(r.id))
        );
        const onlineZoneRouters = zoneRouters.filter(
          (r) => r.status === 'online' && !routerLiveness.isKnownOffline(r.id)
        );

        if (onlineZoneRouters.length === 0) {
          throw new BadRequestError(
            `Le point d'accès Wi-Fi de la zone "${selectedZone.name}" est momentanément indisponible : l'achat en ligne reprendra dès son retour. Aucun paiement n'a été demandé.`
          );
        }
        if (onlineZoneRouters.length > 1) {
          throw new BadRequestError(
            `Plusieurs points d'accès actifs sont rattachés à la zone "${selectedZone.name}". Veuillez préciser le routeur (routerId) pour éviter toute ambiguïté.`
          );
        }

        router = onlineZoneRouters[0];
      } else {
        // Cas C : ni routerId ni zoneId fourni -> autorisé UNIQUEMENT s'il existe une seule zone commerciale active non ambiguë
        const activeZones = (await this.wifiZoneRepo.findActive()).filter(
          (z) => z.status === 'active' && !(z as any).isTest
        );

        if (activeZones.length === 0) {
          throw new BadRequestError(
            "Aucune zone Wi-Fi commerciale active n'est actuellement disponible"
          );
        }
        if (activeZones.length > 1) {
          throw new BadRequestError(
            'Plusieurs zones Wi-Fi sont disponibles. Veuillez sélectionner explicitement votre zone Wi-Fi avant de confirmer la commande.'
          );
        }

        const singleZone = activeZones[0];
        targetZoneId = singleZone.id;

        const allRouters = await this.routerRepo.findAll();
        const zoneRouters = allRouters.filter(
          (r) =>
            (Array.isArray(r.zoneIds) && r.zoneIds.includes(singleZone.id)) ||
            (Array.isArray(singleZone.routerIds) && singleZone.routerIds.includes(r.id))
        );
        const onlineZoneRouters = zoneRouters.filter(
          (r) => r.status === 'online' && !routerLiveness.isKnownOffline(r.id)
        );

        if (onlineZoneRouters.length === 0) {
          throw new BadRequestError(
            `Le point d'accès Wi-Fi de la zone "${singleZone.name}" est momentanément indisponible : l'achat en ligne reprendra dès son retour. Aucun paiement n'a été demandé.`
          );
        }
        if (onlineZoneRouters.length > 1 || zoneRouters.length > 1) {
          throw new BadRequestError(
            `Plusieurs routeurs sont rattachés à la zone "${singleZone.name}". Veuillez préciser le point d'accès (routerId).`
          );
        }

        router = onlineZoneRouters[0];
      }

      // 5. Validation finale de la zone de couverture
      const zone = await this.wifiZoneRepo.findById(targetZoneId);
      if (!zone) {
        throw new NotFoundError(`Zone Wi-Fi introuvable avec l'identifiant ${targetZoneId}`);
      }

      if (zone.status !== 'active') {
        throw new BadRequestError(`La zone Wi-Fi "${zone.name}" est actuellement inactive`);
      }

      if (plan.routerId && router.id !== plan.routerId) {
        throw new BadRequestError(
          `Le forfait "${plan.name}" est rattaché au routeur "${plan.routerId}" et n'est pas compatible avec le routeur "${router.id}"`
        );
      }

      if (plan.zoneId && targetZoneId !== plan.zoneId) {
        throw new BadRequestError(
          `Le forfait "${plan.name}" est rattaché à la zone "${plan.zoneId}" et n'est pas compatible avec la zone "${targetZoneId}"`
        );
      }

      // 6. Règle absolue de tarification : lecture exclusive depuis Firestore
      const amountXOF = plan.priceAmountXOF;
      // Paiement minimum MoneyFusion : sous 200 F, le client paie 200 F et garde la différence en solde
      const { paymentAmountXOF, walletTopUpXOF, paymentFeeXOF } = computeOnlineCharge(
        amountXOF,
        undefined,
        onlineFeePercentForZone(zone)
      );

      // 7. Constitution du snapshot inaltérable du forfait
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
        dataLimitBytes: plan.dataLimitBytes,
        expirationMode: plan.expirationMode,
        lockToMacOnFirstLogin: plan.lockToMacOnFirstLogin,
        sharedUsers: plan.sharedUsers,
        zoneId: targetZoneId,
        routerId: router.id,
      };

      // 8. Génération de la référence imprévisible et du jeton de possession secret
      const orderReference = this.generateOrderReference();
      const orderSecretToken = crypto.randomBytes(32).toString('hex');
      const secretHash = crypto.createHash('sha256').update(orderSecretToken).digest('hex');
      // Chiffrement symétrique au repos AES-256-GCM : le jeton n'est JAMAIS écrit en clair dans Firestore
      const encryptedSecretToken = OrderCryptoUtil.encryptSecretToken(orderSecretToken);

      // 9. TTL d'expiration : 15 minutes
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 15 * 60 * 1000);

      const sanitizedLinkLogin = sanitizeHotspotLoginUrl(input.linkLoginOnly);
      const orderMetadata: Record<string, unknown> = {};
      if (context?.isTest) {
        orderMetadata.isTest = true;
      }
      if (sanitizedLinkLogin) {
        orderMetadata.linkLoginOnly = sanitizedLinkLogin;
      }

      // 10. Persistance de la commande publique
      const order = await this.orderRepo.create({
        orderReference,
        idempotencyKey: input.idempotencyKey,
        secretHash,
        encryptedSecretToken,
        phoneNumber: input.phoneNumber,
        planId: plan.id,
        planSnapshot,
        routerId: router.id,
        zoneId: targetZoneId,
        amountXOF,
        paymentAmountXOF,
        walletTopUpXOF,
        paymentFeeXOF,
        currency: 'XOF',
        status: 'pending_payment',
        expiresAt,
        clientIp: context?.clientIp || null,
        userAgent: context?.userAgent || null,
        isTest: Boolean(context?.isTest),
        metadata: orderMetadata,
      });

      // 11. Journalisation d'audit immuable
      await this.auditLogRepo.createLog({
        action: 'order.create',
        actorId: 'public_visitor',
        actorRole: 'client',
        targetEntity: 'order',
        targetId: order.id,
        changes: {
          after: {
            orderReference: order.orderReference,
            planId: order.planId,
            routerId: order.routerId,
            zoneId: order.zoneId,
            amountXOF: order.amountXOF,
            status: order.status,
            expiresAt: order.expiresAt,
          },
        },
        ipAddress: context?.clientIp || null,
        userAgent: context?.userAgent || null,
      });

      // 12. Construction de la réponse publique
      const responseDto: PublicOrderCreatedDto = {
        orderReference: order.orderReference,
        orderSecretToken,
        status: order.status,
        amountXOF: order.amountXOF,
        paymentAmountXOF,
        walletTopUpXOF,
        paymentFeeXOF,
        currency: 'XOF',
        planName: plan.name,
        durationMinutes: plan.durationMinutes,
        expiresAt: order.expiresAt.toISOString(),
        createdAt: order.createdAt.toISOString(),
      };

      // 13. Mémorisation de l'idempotence (SANS AUCUN jeton en clair dans Firestore)
      await this.idempotencyRepo.completeKey(
        input.idempotencyKey,
        order.id,
        {
          orderReference: order.orderReference,
          status: order.status,
          amountXOF: order.amountXOF,
          paymentAmountXOF,
          walletTopUpXOF,
          paymentFeeXOF,
          currency: 'XOF',
          planName: plan.name,
          durationMinutes: plan.durationMinutes,
          expiresAt: order.expiresAt.toISOString(),
          createdAt: order.createdAt.toISOString(),
          orderSecretToken: '[PROTECTED]',
        }
      );

      return responseDto;
    } catch (error) {
      await this.idempotencyRepo.failKey(input.idempotencyKey);
      throw error;
    }
  }

  /**
   * Vérifie la preuve de possession cryptographique `X-Order-Token` en temps constant
   * avec défense stricte anti-énumération (403 si absent, 404 uniforme si inconnu ou faux).
   */
  private async verifyOrderPossessionOrThrow(
    orderReference: string,
    secretToken?: string | null
  ): Promise<PublicOrderEntity> {
    if (!secretToken || typeof secretToken !== 'string' || secretToken.trim().length === 0) {
      throw new ForbiddenError(
        'Accès refusé : en-tête X-Order-Token requis pour consulter la commande'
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

    return order;
  }

  /**
   * Résout l'état de livraison du ticket pour une commande authentifiée :
   * - Déclenche proactivement l'orchestrateur Outbox si la commande est en `'paid'` ou `'ticket_provisioning'`.
   * - Ne livre JAMAIS les identifiants du ticket tant que `order.status !== 'completed'`
   *   ou `ticket.syncStatus !== 'synced'`.
   */
  private async resolveOrderAndTicketState(
    initialOrder: PublicOrderEntity,
    context?: OrderServiceContext
  ): Promise<{
    order: PublicOrderEntity;
    ticket: TicketEntity | null;
    deliveryStatus: PublicOrderTicketDeliveryStatus;
    credentialsDto: PublicDeliveredTicketCredentialsDto | null;
  }> {
    let order = initialOrder;
    const now = new Date();

    // 1. Expiration paresseuse du délai de paiement (15 minutes)
    if (order.status === 'pending_payment' && now > order.expiresAt) {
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
        ipAddress: context?.clientIp || null,
        userAgent: context?.userAgent || null,
      });
    }

    // 1b. Réconciliation serveur-à-serveur MoneyFusion si le paiement est en attente de confirmation
    if (order.status === 'payment_processing' && this.paymentReconciler) {
      try {
        const reconciled = await this.paymentReconciler.reconcilePendingOrderPayment(
          order.id,
          context?.clientIp
        );
        if (reconciled) {
          order = reconciled;
        }
      } catch {
        const refreshed = await this.orderRepo.findById(order.id);
        if (refreshed) {
          order = refreshed;
        }
      }
    }

    // 2. Reprise à la demande (Outbox) si la commande est payée ou en attente de synchronisation MikroTik
    if (
      (order.status === 'paid' || order.status === 'ticket_provisioning') &&
      this.orderFulfillmentService
    ) {
      try {
        const fulfillment = await this.orderFulfillmentService.fulfillPaidOrder(order.id);
        order = fulfillment.order;
      } catch {
        const refreshed = await this.orderRepo.findById(order.id);
        if (refreshed) {
          order = refreshed;
        }
      }
    }

    // 3. Chargement du ticket associé si présent
    let ticket: TicketEntity | null = null;
    if (this.ticketRepo) {
      if (order.ticketId) {
        ticket = await this.ticketRepo.findById(order.ticketId);
      } else if (typeof this.ticketRepo.findByOrderId === 'function') {
        ticket = await this.ticketRepo.findByOrderId(order.id);
      }
    }

    // 4. Règle absolue (Mission 05.13-C3 Section 7) :
    // Ne retourner les identifiants QUE si la commande est 'completed' ET le ticket est confirmé 'synced' sur le routeur
    const isSyncedAndCompleted =
      order.status === 'completed' &&
      ticket !== null &&
      ticket.syncStatus === 'synced' &&
      ticket.status !== 'disabled';

    if (isSyncedAndCompleted && ticket) {
      // Résolution du routeur et de la zone pour enrichir le reçu officiel et lire
      // l'éventuelle URL du portail captif configurée explicitement par l'administrateur.
      const [router, zone] = await Promise.all([
        order.routerId ? this.routerRepo.findById(order.routerId).catch(() => null) : null,
        order.zoneId ? this.wifiZoneRepo.findById(order.zoneId).catch(() => null) : null,
      ]);

      // Mission 05.13-C3.1 & 05.14-A.1 :
      // - Priorité absolue au paramètre `link-login-only` transmis par le portail captif MikroTik.
      // - Sinon, repli UNIQUEMENT sur l'URL explicitement configurée par l'admin sur ce routeur
      //   (`router.onlineTicketConfig.hotspotLoginUrl`). Ne JAMAIS inventer d'URL par défaut.
      const storedLinkLogin = sanitizeHotspotLoginUrl(
        order.metadata?.linkLoginOnly as string | undefined
      );
      const configuredRouterLoginUrl = sanitizeHotspotLoginUrl(
        router?.onlineTicketConfig?.hotspotLoginUrl
      );
      const hotspotLoginUrl = storedLinkLogin || configuredRouterLoginUrl;
      const hotspotLoginForm = hotspotLoginUrl
        ? {
            method: 'POST' as const,
            actionUrl: hotspotLoginUrl,
            usernameField: 'username' as const,
            passwordField: 'password' as const,
          }
        : null;

      const resolvedVoucherMode: 'vc' | 'up' =
        ticket.voucherMode === 'up' || ticket.voucherMode === 'vc'
          ? ticket.voucherMode
          : ticket.password === ticket.code
            ? 'vc'
            : 'up';

      const instructions = hotspotLoginForm
        ? resolvedVoucherMode === 'vc'
          ? 'Cliquez sur « Se connecter automatiquement au Wi-Fi » ou saisissez votre code voucher sur le portail captif.'
          : 'Cliquez sur « Se connecter automatiquement au Wi-Fi » ou saisissez votre identifiant et mot de passe sur le portail captif.'
        : resolvedVoucherMode === 'vc'
          ? 'Rejoignez le réseau Wi-Fi TikWiFi Hotspot de votre zone : la page de connexion s’ouvrira automatiquement pour y saisir votre code voucher unique.'
          : 'Rejoignez le réseau Wi-Fi TikWiFi Hotspot de votre zone : la page de connexion s’ouvrira automatiquement pour y saisir votre identifiant et votre mot de passe.';

      const credentialsDto: PublicDeliveredTicketCredentialsDto = {
        code: ticket.code,
        username: ticket.code,
        password: ticket.password,
        voucherMode: resolvedVoucherMode,
        planName: order.planSnapshot.planName,
        durationMinutes: order.planSnapshot.durationMinutes,
        timeAccountingMode: order.planSnapshot.timeAccountingMode,
        rateLimit: order.planSnapshot.rateLimit ?? null,
        dataLimitBytes: order.planSnapshot.dataLimitBytes ?? null,
        hotspotLoginUrl,
        hotspotLoginForm,
        instructions,
        orderReference: order.orderReference,
        amountXOF: order.amountXOF,
        currency: order.currency,
        paidAt: order.paidAt ? order.paidAt.toISOString() : null,
        completedAt: order.completedAt ? order.completedAt.toISOString() : null,
        routerName: router?.name ?? null,
        zoneName: zone?.name ?? null,
      };
      if (this.walletService) {
        try {
          credentialsDto.wallet = await this.walletService.getWalletForDelivery(order);
        } catch {
          credentialsDto.wallet = null;
        }
      }
      return {
        order,
        ticket,
        deliveryStatus: 'delivered',
        credentialsDto,
      };
    }

    let deliveryStatus: PublicOrderTicketDeliveryStatus = 'unpaid';
    if (
      order.status === 'paid' ||
      order.status === 'ticket_provisioning' ||
      (order.status === 'completed' && (!ticket || ticket.syncStatus !== 'synced'))
    ) {
      deliveryStatus = 'provisioning_pending';
    } else if (order.status === 'expired') {
      deliveryStatus = 'expired';
    } else if (order.status === 'cancelled') {
      deliveryStatus = 'cancelled';
    } else if (order.status === 'failed') {
      deliveryStatus = 'failed';
    }

    return {
      order,
      ticket,
      deliveryStatus,
      credentialsDto: null,
    };
  }

  /**
   * Consultation sécurisée du statut d'une commande par son visiteur.
   * - Exige la présentation exclusive de l'en-tête HTTP X-Order-Token.
   * - Empêche l'énumération des commandes : retourne la même erreur 404 que la commande
   *   n'existe pas ou que le jeton soit invalide.
   * - Vérification cryptographique en temps constant (crypto.timingSafeEqual).
   * - Retourne les identifiants du ticket uniquement lorsque la commande est 'completed' et le ticket 'synced'.
   */
  /** Solde client : affiché avec le ticket (recharge ou achat par solde). */
  configureWallet(walletService: CustomerWalletService): void {
    this.walletService = walletService;
  }

  async getOrderStatus(
    orderReference: string,
    secretToken?: string | null,
    context?: OrderServiceContext
  ): Promise<PublicOrderStatusDto> {
    const initialOrder = await this.verifyOrderPossessionOrThrow(orderReference, secretToken);
    const { order, deliveryStatus, credentialsDto } = await this.resolveOrderAndTicketState(
      initialOrder,
      context
    );

    return {
      orderReference: order.orderReference,
      status: order.status,
      amountXOF: order.amountXOF,
      currency: 'XOF',
      planName: order.planSnapshot.planName,
      durationMinutes: order.planSnapshot.durationMinutes,
      timeAccountingMode: order.planSnapshot.timeAccountingMode,
      expiresAt: order.expiresAt.toISOString(),
      createdAt: order.createdAt.toISOString(),
      paidAt: order.paidAt ? order.paidAt.toISOString() : null,
      completedAt: order.completedAt ? order.completedAt.toISOString() : null,
      ticketReady: credentialsDto !== null,
      ticketDeliveryStatus: deliveryStatus,
      ticketCode: credentialsDto ? credentialsDto.code : null,
      ticketPassword: credentialsDto ? credentialsDto.password : null,
      hotspotLoginUrl: credentialsDto ? credentialsDto.hotspotLoginUrl : null,
      ticket: credentialsDto,
    };
  }

  /**
   * Consultation sécurisée et récupération du ticket Hotspot livré pour une commande publique
   * (GET /api/v1/public/orders/:reference/ticket — Mission 05.13-C3 Section 7).
   *
   * - Exige X-Order-Token et applique la défense anti-énumération en temps constant.
   * - Ne divulgue JAMAIS d'identifiants tant que le routeur MikroTik n'a pas confirmé le compte.
   * - Fournit un état d'attente clair ('provisioning_pending') si le routeur est temporairement hors ligne.
   */
  async getOrderTicket(
    orderReference: string,
    secretToken?: string | null,
    context?: OrderServiceContext
  ): Promise<PublicOrderTicketDeliveryDto> {
    const initialOrder = await this.verifyOrderPossessionOrThrow(orderReference, secretToken);
    const { order, deliveryStatus, credentialsDto } = await this.resolveOrderAndTicketState(
      initialOrder,
      context
    );

    let message = 'Votre commande est en attente de paiement.';
    if (deliveryStatus === 'delivered') {
      message = 'Votre ticket Wi-Fi Hotspot est prêt et activé sur le routeur.';
    } else if (deliveryStatus === 'provisioning_pending') {
      message =
        'Paiement confirmé. Activation de votre ticket sur le routeur Wi-Fi en cours, veuillez patienter quelques instants.';
    } else if (deliveryStatus === 'expired') {
      message = 'Cette commande a expiré avant le règlement.';
    } else if (deliveryStatus === 'cancelled') {
      message = 'Cette commande a été annulée.';
    } else if (deliveryStatus === 'failed') {
      message =
        order.failureReason ||
        "Le traitement de cette commande a rencontré une erreur nécessitant une vérification.";
    }

    return {
      orderReference: order.orderReference,
      orderStatus: order.status,
      ready: credentialsDto !== null,
      deliveryStatus,
      message,
      paidAt: order.paidAt ? order.paidAt.toISOString() : null,
      completedAt: order.completedAt ? order.completedAt.toISOString() : null,
      ticket: credentialsDto,
    };
  }

  /**
   * Récupération sécurisée de la session de commande lorsqu'un utilisateur sur mobile
   * a perdu son onglet ou que le mini-navigateur du portail captif s'est fermé après paiement.
   *
   * Sécurité :
   * - Exige la preuve combinée `orderReference` (entropie 32 bits) + `phoneNumber` de la commande.
   * - Comparaison en temps constant des numéros normalisés (tolère l'indicatif pays, ex: +22890112233 / 90112233).
   * - Défense anti-énumération uniforme : même erreur 404 que la référence soit inconnue ou le numéro incorrect.
   * - Restitue le jeton `orderSecretToken` déchiffré depuis AES-256-GCM uniquement dans le corps JSON `no-store`.
   */
  async recoverOrderSession(
    input: RecoverPublicOrderInput,
    context?: OrderServiceContext
  ): Promise<PublicOrderCreatedDto> {
    const cleanRef = input.orderReference.trim().toUpperCase();
    const order = await this.orderRepo.findByReference(cleanRef);

    if (!order || !order.encryptedSecretToken || !order.phoneNumber) {
      throw new NotFoundError('Commande introuvable ou numéro de téléphone non reconnu');
    }

    if (!this.phonesMatchConstantTime(order.phoneNumber, input.phoneNumber)) {
      throw new NotFoundError('Commande introuvable ou numéro de téléphone non reconnu');
    }

    let restoredToken: string;
    try {
      restoredToken = OrderCryptoUtil.decryptSecretToken(order.encryptedSecretToken);
    } catch {
      throw new NotFoundError('Commande introuvable ou numéro de téléphone non reconnu');
    }

    // Reconcilier/résoudre l'état courant au passage si le paiement vient d'aboutir
    const { order: refreshedOrder } = await this.resolveOrderAndTicketState(order, context);

    await this.auditLogRepo.createLog({
      action: 'order.recover',
      actorId: 'public_visitor',
      actorRole: 'client',
      targetEntity: 'order',
      targetId: refreshedOrder.id,
      changes: {
        after: {
          orderReference: refreshedOrder.orderReference,
          status: refreshedOrder.status,
        },
      },
      ipAddress: context?.clientIp || null,
      userAgent: context?.userAgent || null,
    });

    return {
      orderReference: refreshedOrder.orderReference,
      orderSecretToken: restoredToken,
      status: refreshedOrder.status,
      amountXOF: refreshedOrder.amountXOF,
      currency: 'XOF',
      planName: refreshedOrder.planSnapshot.planName,
      durationMinutes: refreshedOrder.planSnapshot.durationMinutes,
      expiresAt: refreshedOrder.expiresAt.toISOString(),
      createdAt: refreshedOrder.createdAt.toISOString(),
    };
  }

  private phonesMatchConstantTime(storedPhone: string, providedPhone: string): boolean {
    const storedDigits = storedPhone.replace(/\D/g, '');
    const providedDigits = providedPhone.replace(/\D/g, '');
    if (storedDigits.length < 8 || providedDigits.length < 8) {
      return false;
    }

    // Comparaison stricte des chiffres complets ou du suffixe local (>= 8 chiffres) si l'un inclut l'indicatif pays
    const shorterLen = Math.min(storedDigits.length, providedDigits.length);
    const compareLen = storedDigits.length === providedDigits.length ? storedDigits.length : shorterLen;
    const storedSlice = storedDigits.slice(-compareLen);
    const providedSlice = providedDigits.slice(-compareLen);

    const hashA = crypto.createHash('sha256').update(storedSlice).digest();
    const hashB = crypto.createHash('sha256').update(providedSlice).digest();
    return crypto.timingSafeEqual(hashA, hashB);
  }

  /**
   * Balayage proactif des commandes non réglées après 15 minutes.
   */
  async expireStaleOrders(): Promise<number> {
    const now = new Date();
    const staleOrders = await this.orderRepo.findPendingExpired(now, 100);

    for (const order of staleOrders) {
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
        ipAddress: null,
        userAgent: null,
      });
    }

    return staleOrders.length;
  }

  private generateOrderReference(): string {
    const year = new Date().getFullYear();
    const randomHex = crypto.randomBytes(4).toString('hex').toUpperCase();
    return `CMD-${year}-${randomHex}`;
  }
}
