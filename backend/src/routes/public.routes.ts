import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { DeviceTicketRecoveryService } from '../services/device-ticket-recovery.service';
import { PublicController } from '../controllers/public.controller';
import { PublicOrderController } from '../controllers/public-order.controller';
import { PaymentController } from '../controllers/payment.controller';
import { RouterOnboardingController } from '../controllers/router-onboarding.controller';
import { RouterOnboardingService } from '../services/router-onboarding.service';
import { getDefaultRouterOnboardingService } from '../services/default-router-onboarding';
import { PublicCatalogService } from '../services/public-catalog.service';
import { PublicOrderService } from '../services/public-order.service';
import { PaymentService } from '../services/payment.service';
import { CustomerWalletService } from '../services/customer-wallet.service';
import {
  FirestoreCustomerWalletMovementRepository,
  FirestoreCustomerWalletRepository,
} from '../repositories/firestore/customer-wallet.repository';
import { TicketService } from '../services/ticket.service';
import { OrderFulfillmentService } from '../services/order-fulfillment.service';
import { NotificationService } from '../services/notification.service';
import { SimulatedPaymentGateway } from '../services/gateways/simulated-payment.gateway';
import { MoneyFusionPaymentGateway } from '../services/gateways/moneyfusion-payment.gateway';
import { IPaymentGateway } from '../services/interfaces/payment-gateway.interface';
import { env, isPaymentTestModeEnabled, isProductionEnvironment } from '../config/env';
import { IMikrotikClientFactory, getDefaultMikrotikClientFactory } from '../network/mikrotik';
import { FirestoreTransactionRunner } from '../repositories/firestore/transaction-runner';
import {
  FirestorePlanRepository,
  FirestoreRouterRepository,
  FirestoreWifiZoneRepository,
  FirestoreOrderRepository,
  FirestoreIdempotencyRepository,
  FirestoreAuditLogRepository,
  FirestorePaymentRepository,
  FirestoreUniqueLockRepository,
  FirestoreTicketRepository,
  FirestoreTicketBatchRepository,
  FirestoreSaleRepository,
  FirestoreVendorRepository,
  FirestorePointOfSaleRepository,
  FirestoreNotificationRepository,
} from '../repositories/firestore';
import {
  IPlanRepository,
  IRouterRepository,
  IWifiZoneRepository,
  IOrderRepository,
  IIdempotencyRepository,
  IAuditLogRepository,
  IPaymentRepository,
  IUniqueLockRepository,
  ITransactionRunner,
  ITicketRepository,
  ISaleRepository,
} from '../repositories/interfaces/repository.interfaces';
import { validateRequest } from '../middlewares/validateRequest';
import { createRateLimiter } from '../middlewares/rateLimiter';
import {
  publicPlansQuerySchema,
  publicHotspotInfoQuerySchema,
} from '../domain/schemas/public.schema';
import {
  createPublicOrderSchema,
  recoverPublicOrderSchema,
  orderReferenceParamSchema,
} from '../domain/schemas/order.schema';
import { initiateOrderPaymentSchema } from '../domain/schemas/order-payment.schema';
import { idParamSchema } from '../domain/schemas/common.schema';
import { routerBootstrapTokenParamSchema } from '../domain/schemas/onboarding.schema';

// Instances par défaut pour l'environnement d'exécution de production
const defaultPlanRepo = new FirestorePlanRepository();
const defaultRouterRepo = new FirestoreRouterRepository();
const defaultZoneRepo = new FirestoreWifiZoneRepository();
const defaultOrderRepo = new FirestoreOrderRepository();
const defaultIdempotencyRepo = new FirestoreIdempotencyRepository();
const defaultAuditLogRepo = new FirestoreAuditLogRepository();
const defaultPaymentRepo = new FirestorePaymentRepository();
const defaultUniqueLockRepo = new FirestoreUniqueLockRepository();
const defaultTicketRepo = new FirestoreTicketRepository();
const defaultBatchRepo = new FirestoreTicketBatchRepository();
const defaultSaleRepo = new FirestoreSaleRepository();
const defaultVendorRepo = new FirestoreVendorRepository();
const defaultPosRepo = new FirestorePointOfSaleRepository();
const defaultNotificationService = new NotificationService(new FirestoreNotificationRepository());
const defaultTransactionRunner = new FirestoreTransactionRunner();
const defaultMikrotikFactory = getDefaultMikrotikClientFactory();

export const defaultTicketService = new TicketService(
  defaultTicketRepo,
  defaultBatchRepo,
  defaultPlanRepo,
  defaultUniqueLockRepo,
  defaultAuditLogRepo,
  defaultSaleRepo,
  defaultTransactionRunner,
  defaultVendorRepo,
  defaultRouterRepo,
  defaultPosRepo,
  defaultZoneRepo,
  defaultMikrotikFactory
);

export const defaultOrderFulfillmentService = new OrderFulfillmentService(
  defaultOrderRepo,
  defaultTicketRepo,
  defaultUniqueLockRepo,
  defaultAuditLogRepo,
  defaultTicketService,
  defaultSaleRepo,
  defaultTransactionRunner,
  undefined,
  defaultRouterRepo
);

export const defaultPublicCatalogService = new PublicCatalogService(
  defaultPlanRepo,
  defaultRouterRepo,
  defaultZoneRepo
);

export const defaultPublicOrderService = new PublicOrderService(
  defaultOrderRepo,
  defaultPlanRepo,
  defaultRouterRepo,
  defaultZoneRepo,
  defaultIdempotencyRepo,
  defaultAuditLogRepo,
  defaultTicketRepo,
  defaultOrderFulfillmentService
);

const createUnconfiguredGateway = (): IPaymentGateway => ({
  providerName: 'none',
  initiatePayment: async () => {
    throw new Error('Aucun prestataire de paiement configuré en production');
  },
  verifyWebhook: async () => ({
    isValid: false,
    orderReference: '',
    providerTransactionId: '',
    amountXOF: 0,
    currency: 'XOF',
    status: 'failed',
    rawPayload: {},
    failureReason: 'Aucun prestataire en production',
  }),
  checkPaymentStatus: async () => ({ status: 'pending', amountXOF: 0 }),
});

export const resolveDefaultPaymentGateway = (): IPaymentGateway => {
  const configuredProvider = process.env.PAYMENT_PROVIDER || env.PAYMENT_PROVIDER;
  const apiUrl = (process.env.MONEYFUSION_API_URL ?? env.MONEYFUSION_API_URL ?? '').trim();

  if (configuredProvider === 'moneyfusion' || (configuredProvider === 'auto' && apiUrl.length > 0)) {
    return new MoneyFusionPaymentGateway({
      apiUrl,
      statusBaseUrl: process.env.MONEYFUSION_STATUS_URL || env.MONEYFUSION_STATUS_URL,
      timeoutMs: env.MONEYFUSION_TIMEOUT_MS,
    });
  }

  if (process.env.NODE_ENV !== 'production') {
    return new SimulatedPaymentGateway();
  }

  return createUnconfiguredGateway();
};

// Passerelle par défaut (MoneyFusion si configuré ; simulateur autorisé en dev/test uniquement)
export const defaultPaymentGateway: IPaymentGateway = resolveDefaultPaymentGateway();

export const defaultPaymentService = new PaymentService(
  defaultOrderRepo,
  defaultPaymentRepo,
  defaultPaymentGateway,
  defaultIdempotencyRepo,
  defaultAuditLogRepo,
  defaultUniqueLockRepo,
  defaultTransactionRunner,
  {
    orderFulfillmentService: defaultOrderFulfillmentService,
    notificationService: defaultNotificationService,
  }
);

defaultPublicOrderService.configurePaymentReconciliation(defaultPaymentService);

// Solde client : reste des paiements relevés au minimum MoneyFusion, dépensable sur les tickets suivants
export const defaultCustomerWalletService = new CustomerWalletService(
  new FirestoreCustomerWalletRepository(),
  new FirestoreCustomerWalletMovementRepository(),
  defaultOrderRepo,
  defaultPaymentRepo,
  defaultAuditLogRepo,
  defaultTransactionRunner
);
defaultCustomerWalletService.setOrderFulfillmentService(defaultOrderFulfillmentService);
defaultPaymentService.setWalletService(defaultCustomerWalletService);
defaultPublicOrderService.configureWallet(defaultCustomerWalletService);

export const createPublicRouter = (
  customService?: PublicCatalogService,
  customPlanRepo?: IPlanRepository,
  customRouterRepo?: IRouterRepository,
  customZoneRepo?: IWifiZoneRepository,
  customOrderService?: PublicOrderService,
  customOrderRepo?: IOrderRepository,
  customIdempotencyRepo?: IIdempotencyRepository,
  customAuditLogRepo?: IAuditLogRepository,
  customPaymentService?: PaymentService,
  customPaymentRepo?: IPaymentRepository,
  customPaymentGateway?: IPaymentGateway,
  customUniqueLockRepo?: IUniqueLockRepository,
  customTransactionRunner?: ITransactionRunner,
  customTicketRepo?: ITicketRepository,
  customSaleRepo?: ISaleRepository,
  customMikrotikFactory?: IMikrotikClientFactory,
  customFulfillmentService?: OrderFulfillmentService,
  customOnboardingService?: RouterOnboardingService,
  customWalletService?: CustomerWalletService
): Router => {
  const router = Router();

  const planRepo = customPlanRepo || defaultPlanRepo;
  const routerRepo = customRouterRepo || defaultRouterRepo;
  const zoneRepo = customZoneRepo || defaultZoneRepo;
  const orderRepo = customOrderRepo || defaultOrderRepo;
  const idempotencyRepo = customIdempotencyRepo || defaultIdempotencyRepo;
  const auditLogRepo = customAuditLogRepo || defaultAuditLogRepo;
  const paymentRepo = customPaymentRepo || defaultPaymentRepo;
  const uniqueLockRepo = customUniqueLockRepo || defaultUniqueLockRepo;
  const paymentGateway = customPaymentGateway || defaultPaymentGateway;
  const txRunner = customTransactionRunner || defaultTransactionRunner;
  const ticketRepo = customTicketRepo || defaultTicketRepo;

  const fulfillmentService =
    customFulfillmentService ||
    (customTicketRepo || customSaleRepo || customMikrotikFactory
      ? new OrderFulfillmentService(
          orderRepo,
          ticketRepo,
          uniqueLockRepo,
          auditLogRepo,
          new TicketService(
            ticketRepo,
            defaultBatchRepo,
            planRepo,
            uniqueLockRepo,
            auditLogRepo,
            customSaleRepo || defaultSaleRepo,
            txRunner,
            defaultVendorRepo,
            routerRepo,
            defaultPosRepo,
            zoneRepo,
            customMikrotikFactory || defaultMikrotikFactory
          ),
          customSaleRepo || defaultSaleRepo,
          txRunner,
          undefined,
          routerRepo
        )
      : undefined);

  const service =
    customService ||
    (customPlanRepo || customRouterRepo || customZoneRepo
      ? new PublicCatalogService(planRepo, routerRepo, zoneRepo)
      : defaultPublicCatalogService);
  const controller = new PublicController(service);

  const orderService =
    customOrderService ||
    (customOrderRepo ||
    customPlanRepo ||
    customRouterRepo ||
    customZoneRepo ||
    customIdempotencyRepo ||
    customAuditLogRepo ||
    customTicketRepo ||
    fulfillmentService
      ? new PublicOrderService(
          orderRepo,
          planRepo,
          routerRepo,
          zoneRepo,
          idempotencyRepo,
          auditLogRepo,
          ticketRepo,
          fulfillmentService
        )
      : defaultPublicOrderService);
  const orderController = new PublicOrderController(orderService);

  const paymentService =
    customPaymentService ||
    (customPaymentRepo ||
    customPaymentGateway ||
    customUniqueLockRepo ||
    customTransactionRunner ||
    fulfillmentService
      ? new PaymentService(
          orderRepo,
          paymentRepo,
          paymentGateway,
          idempotencyRepo,
          auditLogRepo,
          uniqueLockRepo,
          txRunner,
          fulfillmentService ? { orderFulfillmentService: fulfillmentService } : undefined
        )
      : defaultPaymentService);
  orderService.configurePaymentReconciliation(paymentService);
  // Solde client : celui fourni, ou celui de production quand le routeur utilise les services par défaut
  const walletService =
    customWalletService ||
    (orderService === defaultPublicOrderService ? defaultCustomerWalletService : undefined);
  if (customWalletService) {
    paymentService.setWalletService(customWalletService);
    orderService.configureWallet(customWalletService);
  }
  const paymentController = new PaymentController(paymentService);
  const onboardingController = new RouterOnboardingController(
    customOnboardingService || getDefaultRouterOnboardingService()
  );

  // Protection contre le déni de service et le scraping agressif
  const publicRateLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 60,
  });
  const recoverRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 10,
  });
  const bootstrapFetchRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 25,
  });
  router.use(publicRateLimiter);

  // 0. Téléchargement éphémère du script d'initialisation MikroTik (/tool fetch)
  // GET /api/v1/public/routers/bootstrap/:token
  router.get(
    '/routers/bootstrap/:token',
    bootstrapFetchRateLimiter,
    validateRequest({ params: routerBootstrapTokenParamSchema }),
    onboardingController.fetchBootstrapScript
  );

  // 1. Catalogue et points d'accès
  // GET /api/v1/public/plans (Catalogue des forfaits disponibles en ligne)
  router.get(
    '/plans',
    validateRequest({ query: publicPlansQuerySchema }),
    controller.listPlans
  );

  // GET /api/v1/public/plans/:id (Fiche d'un forfait disponible en ligne)
  router.get(
    '/plans/:id',
    validateRequest({ params: idParamSchema }),
    controller.getPlanById
  );

  // GET /api/v1/public/zones (Liste des zones Wi-Fi commerciales actives)
  router.get('/zones', controller.listZones);

  // GET /api/v1/public/zones/:id (Informations publiques d'une zone Wi-Fi)
  router.get(
    '/zones/:id',
    validateRequest({ params: idParamSchema }),
    controller.getZoneById
  );

  // GET /api/v1/public/hotspot/info (Synthèse du point d'accès pour visiteur captive portal)
  router.get(
    '/hotspot/info',
    validateRequest({ query: publicHotspotInfoQuerySchema }),
    controller.getHotspotInfo
  );

  // 2. Commandes publiques
  // POST /api/v1/public/orders (Création d'une commande publique)
  router.post(
    '/orders',
    validateRequest({ body: createPublicOrderSchema }),
    orderController.createOrder
  );

  // POST /api/v1/public/devices/reconnect (Retrouver mon ticket sur le même téléphone, depuis le portail)
  // Le routeur connecte lui-même l'appareil : le code du ticket n'est jamais renvoyé.
  const deviceRecovery = new DeviceTicketRecoveryService(
    ticketRepo,
    routerRepo,
    customMikrotikFactory || defaultMikrotikFactory
  );
  // Tous les clients d'un Wi-Fi sortent par l'IP publique du routeur : limite large par IP,
  // limite stricte par appareil (MAC).
  const deviceIpLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 120 });
  const deviceMacLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    maxRequests: 6,
    keyGenerator: (req) =>
      'mac:' + String((req.body && req.body.mac) || '').trim().replace(/-/g, ':').toUpperCase().slice(0, 40),
  });
  router.post(
    '/devices/reconnect',
    deviceIpLimiter,
    deviceMacLimiter,
    validateRequest({
      body: z.object({
        routerId: z.string().trim().min(3).max(64),
        mac: z.string().trim().min(11).max(40),
        ip: z.string().trim().min(7).max(15),
      }),
    }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const data = await deviceRecovery.reconnect(req.body);
        res.status(200).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/v1/public/orders/recover (Récupération sécurisée d'une commande via référence + téléphone)
  router.post(
    '/orders/recover',
    recoverRateLimiter,
    validateRequest({ body: recoverPublicOrderSchema }),
    orderController.recoverOrder
  );

  // GET /api/v1/public/orders/:reference/status (Consultation sécurisée du statut de la commande)
  router.get(
    '/orders/:reference/status',
    validateRequest({
      params: orderReferenceParamSchema,
    }),
    orderController.getOrderStatus
  );

  // GET /api/v1/public/orders/:reference/ticket (Récupération sécurisée du ticket Hotspot — Mission 05.13-C3)
  router.get(
    '/orders/:reference/ticket',
    validateRequest({
      params: orderReferenceParamSchema,
    }),
    orderController.getOrderTicket
  );

  // POST /api/v1/public/orders/:reference/pay-with-balance (Achat payé avec le solde du client)
  // Le code solde est limité à 5 essais par solde ; cette limite par IP freine en plus le balayage.
  const walletPayLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 30 });
  router.post(
    '/orders/:reference/pay-with-balance',
    walletPayLimiter,
    validateRequest({
      params: orderReferenceParamSchema,
      body: z.object({ pin: z.string().trim().regex(/^[0-9]{4}$/, 'Le code solde a 4 chiffres') }),
    }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!walletService) {
          return res.status(503).json({
            success: false,
            error: { code: 'SERVICE_UNAVAILABLE', message: "Le paiement par solde n'est pas disponible" },
          });
        }
        const data = await walletService.payOrderWithBalance(
          String(req.params.reference).toUpperCase(),
          req.headers['x-order-token'] as string,
          req.body.pin,
          {
            clientIp: (req.headers['x-forwarded-for'] as string) || req.ip || null,
            userAgent: (req.headers['user-agent'] as string) || null,
          }
        );
        return res.status(200).json({ success: true, data });
      } catch (err) {
        return next(err);
      }
    }
  );

  // 3. Moteur de Paiement Public (Mission 05.13-C2)
  // POST /api/v1/public/orders/:reference/pay (Initialisation sécurisée du paiement)
  router.post(
    '/orders/:reference/pay',
    validateRequest({
      params: orderReferenceParamSchema,
      body: initiateOrderPaymentSchema,
    }),
    paymentController.initiatePayment
  );

  // GET /api/v1/public/payments/test-mode (État du mode test côté serveur — false en production)
  router.get('/payments/test-mode', paymentController.getTestModeStatus);

  // POST /api/v1/public/orders/:reference/pay/simulate (Déclenchement local/staging du webhook simulé)
  router.post(
    '/orders/:reference/pay/simulate',
    (_req: Request, res: Response, next) => {
      const isTestEnv = (process.env.APP_ENV || process.env.NODE_ENV) === 'test';
      if (isProductionEnvironment() || (!isPaymentTestModeEnabled() && !isTestEnv)) {
        return res.status(403).json({
          success: false,
          error: {
            code: 'FORBIDDEN',
            message:
              'Le simulateur de paiement est désactivé ou strictement interdit en environnement de production',
          },
        });
      }
      return next();
    },
    validateRequest({
      params: orderReferenceParamSchema,
    }),
    paymentController.simulatePayment
  );

  // POST /api/v1/public/payments/webhook (Réception webhook générique)
  router.post(
    '/payments/webhook',
    paymentController.handleWebhook
  );

  // POST /api/v1/public/payments/webhook/:provider (Variante par prestataire avec garde de production)
  router.post(
    '/payments/webhook/:provider',
    (req: Request, res: Response, next) => {
      if (req.params.provider === 'simulator' && isProductionEnvironment()) {
        return res.status(403).json({
          success: false,
          error: {
            code: 'FORBIDDEN',
            message: 'Le simulateur de paiement est strictement interdit en production',
          },
        });
      }
      return paymentController.handleWebhook(req, res, next);
    }
  );

  return router;
};

export const publicRoutes = createPublicRouter();
