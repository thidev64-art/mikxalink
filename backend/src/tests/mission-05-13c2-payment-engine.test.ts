import { describe, it, expect, beforeEach, vi } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createPublicRouter } from '../routes/public.routes';
import { PublicCatalogService } from '../services/public-catalog.service';
import { PublicOrderService } from '../services/public-order.service';
import { PaymentService } from '../services/payment.service';
import { SimulatedPaymentGateway } from '../services/gateways/simulated-payment.gateway';
import {
  InMemoryPlanRepository,
  InMemoryRouterRepository,
  InMemoryWifiZoneRepository,
  InMemoryOrderRepository,
  InMemoryPaymentRepository,
  InMemoryIdempotencyRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryTicketRepository,
  InMemoryCommissionRepository,
} from './mocks/in-memory-repositories';
import { resetRateLimiter } from '../middlewares/rateLimiter';
import { PlanEntity, WifiZoneEntity, RouterEntity, PublicOrderEntity } from '../domain/types';

describe('MISSION 05.13-C2 — Moteur de Paiement Public (Sans Fournisseur Réel)', () => {
  let app: Express;

  let planRepo: InMemoryPlanRepository;
  let routerRepo: InMemoryRouterRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let orderRepo: InMemoryOrderRepository;
  let paymentRepo: InMemoryPaymentRepository;
  let idempotencyRepo: InMemoryIdempotencyRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let uniqueLockRepo: InMemoryUniqueLockRepository;
  let ticketRepo: InMemoryTicketRepository;
  let commissionRepo: InMemoryCommissionRepository;

  let publicCatalogService: PublicCatalogService;
  let publicOrderService: PublicOrderService;
  let simulatedGateway: SimulatedPaymentGateway;
  let paymentService: PaymentService;

  let planActive: PlanEntity;
  let zoneLome: WifiZoneEntity;
  let routerOnline: RouterEntity;

  let sampleOrder: PublicOrderEntity;
  let orderRef: string;
  let orderToken: string;

  beforeEach(async () => {
    vi.restoreAllMocks();
    resetRateLimiter();

    planRepo = new InMemoryPlanRepository();
    routerRepo = new InMemoryRouterRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    orderRepo = new InMemoryOrderRepository();
    paymentRepo = new InMemoryPaymentRepository();
    idempotencyRepo = new InMemoryIdempotencyRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    uniqueLockRepo = new InMemoryUniqueLockRepository();
    ticketRepo = new InMemoryTicketRepository();
    commissionRepo = new InMemoryCommissionRepository();

    publicCatalogService = new PublicCatalogService(planRepo, routerRepo, zoneRepo);
    publicOrderService = new PublicOrderService(
      orderRepo,
      planRepo,
      routerRepo,
      zoneRepo,
      idempotencyRepo,
      auditLogRepo
    );
    simulatedGateway = new SimulatedPaymentGateway({
      webhookSecret: 'test_sim_webhook_secret_key_1234567890',
    });
    paymentService = new PaymentService(
      orderRepo,
      paymentRepo,
      simulatedGateway,
      idempotencyRepo,
      auditLogRepo,
      uniqueLockRepo
    );

    // Initialisation du catalogue
    planActive = await planRepo.create({
      name: 'Pass 3 Heures Direct',
      description: 'Accès 3 heures',
      priceAmountXOF: 500,
      currency: 'XOF',
      durationMinutes: 180,
      timeAccountingMode: 'calendar_validity',
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '5M/2M',
      mikrotikProfile: 'tikwifi-3h-profile',
      dataLimitBytes: null,
      expirationMode: 'remove',
      lockToMacOnFirstLogin: true,
      sharedUsers: 1,
      availableOnline: true,
      status: 'active',
    });

    zoneLome = await zoneRepo.create({
      name: 'Zone Marché Lomé',
      description: 'Centre commercial',
      routerIds: [],
      status: 'active',
    });

    routerOnline = await routerRepo.create({
      name: 'MikroTik RB951Ui Marché',
      ipAddress: '10.0.0.2',
      apiPort: 8728,
      rosVersion: 'v6',
      status: 'online',
      lastSeenAt: new Date(),
      zoneIds: [zoneLome.id],
      credentialsEncrypted: 'mock',
      macAddress: null,
      model: 'RB951Ui-2HnD',
      uptimeSeconds: 3600,
      notes: null,
    });

    // Création d'une commande de test valide
    const createdOrderDto = await publicOrderService.createOrder({
      planId: planActive.id,
      routerId: routerOnline.id,
      zoneId: zoneLome.id,
      phoneNumber: '+22890112233',
      idempotencyKey: 'idemp_key_payment_test_001_1234567890',
    });

    orderRef = createdOrderDto.orderReference;
    orderToken = createdOrderDto.orderSecretToken;
    sampleOrder = (await orderRepo.findByReference(orderRef))!;

    // Initialisation d'Express (avec capture du corps brut comme dans configureSecurityMiddlewares)
    app = express();
    app.use(
      express.json({
        verify: (req: any, _res: any, buf: Buffer) => {
          req.rawBody = buf;
        },
      })
    );

    app.use(
      '/api/v1/public',
      createPublicRouter(
        publicCatalogService,
        planRepo,
        routerRepo,
        zoneRepo,
        publicOrderService,
        orderRepo,
        idempotencyRepo,
        auditLogRepo,
        paymentService,
        paymentRepo,
        simulatedGateway,
        uniqueLockRepo
      )
    );

    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  describe('1. Initialisation normale du paiement (POST /api/v1/public/orders/:reference/pay)', () => {
    it('doit initialiser le paiement avec succès pour une commande en attente valide', async () => {
      const res = await request(app)
        .post(`/api/v1/public/orders/${orderRef}/pay`)
        .set('X-Order-Token', orderToken)
        .send({
          returnUrl: 'http://localhost:3000/success',
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toBeDefined();

      const payData = res.body.data;
      expect(payData.orderReference).toBe(orderRef);
      expect(payData.paymentReference).toMatch(/^PAY-\d{4}-[A-F0-9]{8}$/);
      expect(payData.provider).toBe('simulator');
      expect(payData.providerTransactionId).toMatch(/^SIM-TXN-/);
      expect(payData.checkoutUrl).toContain(payData.providerTransactionId);
      expect(payData.status).toBe('payment_processing');
      expect(payData.amountXOF).toBe(500); // Strictement 500 FCFA issu de Firestore
      expect(payData.currency).toBe('XOF');

      // Vérification de la commande en base : statut passé à 'payment_processing'
      const updatedOrder = await orderRepo.findByReference(orderRef);
      expect(updatedOrder?.status).toBe('payment_processing');
      expect(updatedOrder?.paymentId).toBeDefined();

      // Vérification du paiement enregistré en base
      const paymentInDb = await paymentRepo.findById(updatedOrder!.paymentId!);
      expect(paymentInDb).not.toBeNull();
      expect(paymentInDb?.status).toBe('pending');
      expect(paymentInDb?.amountXOF).toBe(500);
      expect(paymentInDb?.relatedEntityType).toBe('order');
      expect(paymentInDb?.relatedEntityId).toBe(updatedOrder!.id);

      // Audit log de l'initialisation
      const auditLogs = await auditLogRepo.findByTarget('order', updatedOrder!.id);
      const initLog = auditLogs.find((l) => l.action === 'order.payment_initiated');
      expect(initLog).toBeDefined();

      // Zéro ticket généré dans cette mission
      const tickets = await ticketRepo.findAll();
      expect(tickets).toHaveLength(0);
      const commissions = await commissionRepo.findAll();
      expect(commissions).toHaveLength(0);
    });

    it('doit réutiliser la session de paiement existante si le paiement est déjà initié', async () => {
      // 1ère initialisation
      const res1 = await request(app)
        .post(`/api/v1/public/orders/${orderRef}/pay`)
        .set('X-Order-Token', orderToken)
        .send({});
      expect(res1.status).toBe(200);
      const paymentRef1 = res1.body.data.paymentReference;

      // 2nde initialisation (retry utilisateur)
      const res2 = await request(app)
        .post(`/api/v1/public/orders/${orderRef}/pay`)
        .set('X-Order-Token', orderToken)
        .send({});
      expect(res2.status).toBe(200);
      expect(res2.body.data.paymentReference).toBe(paymentRef1);

      // Un seul paiement en base
      const allPayments = await paymentRepo.findAll();
      expect(allPayments).toHaveLength(1);
    });
  });

  describe('2. Défense et contrôles d\'accès lors de l\'initialisation', () => {
    it('doit renvoyer 404 (anti-énumération) si la commande est inconnue', async () => {
      const res = await request(app)
        .post('/api/v1/public/orders/CMD-2026-UNKNOWN/pay')
        .set('X-Order-Token', orderToken)
        .send({});

      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toBe('Commande introuvable ou jeton de possession invalide');
    });

    it('doit renvoyer 404 (anti-énumération) si le jeton est invalide', async () => {
      const res = await request(app)
        .post(`/api/v1/public/orders/${orderRef}/pay`)
        .set('X-Order-Token', 'mauvais_jeton_qui_ne_correspond_pas_1234567890')
        .send({});

      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toBe('Commande introuvable ou jeton de possession invalide');
    });

    it('doit renvoyer 403 si l\'en-tête X-Order-Token est manquant', async () => {
      const res = await request(app)
        .post(`/api/v1/public/orders/${orderRef}/pay`)
        .send({});

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toContain('en-tête X-Order-Token requis');
    });

    it('doit refuser l\'initialisation d\'une commande expirée', async () => {
      await orderRepo.update(sampleOrder.id, {
        expiresAt: new Date(Date.now() - 60 * 1000), // Expirée
      });

      const res = await request(app)
        .post(`/api/v1/public/orders/${orderRef}/pay`)
        .set('X-Order-Token', orderToken)
        .send({});

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toContain('expiré');

      // Statut mis à jour à 'expired'
      const updatedOrder = await orderRepo.findByReference(orderRef);
      expect(updatedOrder?.status).toBe('expired');
    });

    it('doit interdire toute tentative d\'injection de montant par le navigateur', async () => {
      const res = await request(app)
        .post(`/api/v1/public/orders/${orderRef}/pay`)
        .set('X-Order-Token', orderToken)
        .send({
          amountXOF: 50, // Tentative de falsification de prix
        });

      // Le schéma strict rejette le champ non autorisé
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('3. Concurrence : deux initialisations simultanées', () => {
    it('doit empêcher deux initialisations concurrentes grâce au verrou technique', async () => {
      // Simuler un verrouillage actif pour cette commande
      await uniqueLockRepo.acquireLock(
        'order_payment_initiation',
        sampleOrder.id,
        sampleOrder.orderReference
      );

      const res = await request(app)
        .post(`/api/v1/public/orders/${orderRef}/pay`)
        .set('X-Order-Token', orderToken)
        .send({});

      expect(res.status).toBe(409);
      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toContain('déjà en cours');
    });
  });

  describe('4. Confirmation du paiement par Webhook (POST /api/v1/public/payments/webhook)', () => {
    let txnId: string;

    beforeEach(async () => {
      // Initialiser d'abord le paiement
      const initRes = await request(app)
        .post(`/api/v1/public/orders/${orderRef}/pay`)
        .set('X-Order-Token', orderToken)
        .send({});
      txnId = initRes.body.data.providerTransactionId;
    });

    it('doit confirmer le paiement et basculer la commande à "paid" avec une signature valide', async () => {
      const payload = {
        orderReference: orderRef,
        providerTransactionId: txnId,
        amountXOF: 500,
        currency: 'XOF',
        status: 'confirmed',
        timestamp: Date.now(),
      };
      const signature = simulatedGateway.generateSignature(payload);

      const res = await request(app)
        .post('/api/v1/public/payments/webhook')
        .set('X-TikWiFi-Signature', `sha256=${signature}`)
        .send(payload);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.status).toBe('paid');

      // Vérification de la commande en base : passée à 'paid'
      const updatedOrder = await orderRepo.findByReference(orderRef);
      expect(updatedOrder?.status).toBe('paid');
      expect(updatedOrder?.paidAt).not.toBeNull();

      // Vérification du paiement en base : passé à 'confirmed'
      const paymentInDb = await paymentRepo.findByProviderTransactionId(txnId);
      expect(paymentInDb?.status).toBe('confirmed');
      expect(paymentInDb?.confirmedAt).not.toBeNull();

      // Journalisation d'audit de la confirmation
      const logs = await auditLogRepo.findByTarget('order', updatedOrder!.id);
      const confirmLog = logs.find((l) => l.action === 'order.payment_confirmed');
      expect(confirmLog).toBeDefined();
      expect(confirmLog?.actorRole).toBe('system');

      // ZÉRO génération de ticket ou altération comptable dans cette mission
      expect(await ticketRepo.findAll()).toHaveLength(0);
      expect(await commissionRepo.findAll()).toHaveLength(0);
    });

    it('doit rejeter le webhook avec 401 si la signature est invalide ou falsifiée', async () => {
      const payload = {
        orderReference: orderRef,
        providerTransactionId: txnId,
        amountXOF: 500,
        currency: 'XOF',
        status: 'confirmed',
        timestamp: Date.now(),
      };

      const res = await request(app)
        .post('/api/v1/public/payments/webhook')
        .set('X-TikWiFi-Signature', 'sha256=mauvaise_signature_falsifiee_1234567890abcdef')
        .send(payload);

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toContain('Signature cryptographique invalide');

      // La commande reste en 'payment_processing'
      const orderInDb = await orderRepo.findByReference(orderRef);
      expect(orderInDb?.status).toBe('payment_processing');
    });

    it('doit rejeter le webhook avec 401 si l\'en-tête de signature est manquant', async () => {
      const payload = {
        orderReference: orderRef,
        providerTransactionId: txnId,
        amountXOF: 500,
        currency: 'XOF',
        status: 'confirmed',
        timestamp: Date.now(),
      };

      const res = await request(app)
        .post('/api/v1/public/payments/webhook')
        .send(payload);

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toContain('signature webhook manquant');
    });

    it('doit rejeter avec 400 si le montant notifié est falsifié (ne correspond pas à la commande)', async () => {
      const payload = {
        orderReference: orderRef,
        providerTransactionId: txnId,
        amountXOF: 100, // Montant falsifié : attendu 500 FCFA !
        currency: 'XOF',
        status: 'confirmed',
        timestamp: Date.now(),
      };
      const signature = simulatedGateway.generateSignature(payload);

      const res = await request(app)
        .post('/api/v1/public/payments/webhook')
        .set('X-TikWiFi-Signature', `sha256=${signature}`)
        .send(payload);

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toContain('Montant du paiement discordant');

      // La commande n'est PAS payée
      const orderInDb = await orderRepo.findByReference(orderRef);
      expect(orderInDb?.status).toBe('payment_processing');
    });

    it('doit rejeter avec 400 si la devise notifiée est incorrecte (non XOF)', async () => {
      const payload = {
        orderReference: orderRef,
        providerTransactionId: txnId,
        amountXOF: 500,
        currency: 'USD', // Devise non conforme
        status: 'confirmed',
        timestamp: Date.now(),
      };
      const signature = simulatedGateway.generateSignature(payload);

      const res = await request(app)
        .post('/api/v1/public/payments/webhook')
        .set('X-TikWiFi-Signature', `sha256=${signature}`)
        .send(payload);

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toContain('Devise du paiement discordante');
    });

    it('doit gérer l\'idempotence des webhooks dupliqués sans double traitement', async () => {
      const payload = {
        orderReference: orderRef,
        providerTransactionId: txnId,
        amountXOF: 500,
        currency: 'XOF',
        status: 'confirmed',
        timestamp: Date.now(),
      };
      const signature = simulatedGateway.generateSignature(payload);

      // 1er appel webhook
      const res1 = await request(app)
        .post('/api/v1/public/payments/webhook')
        .set('X-TikWiFi-Signature', `sha256=${signature}`)
        .send(payload);
      expect(res1.status).toBe(200);
      expect(res1.body.data.status).toBe('paid');

      // 2nd appel webhook (rejeu / retry du prestataire)
      const res2 = await request(app)
        .post('/api/v1/public/payments/webhook')
        .set('X-TikWiFi-Signature', `sha256=${signature}`)
        .send(payload);
      expect(res2.status).toBe(200);
      expect(res2.body.data.status).toBe('already_processed');
    });

    it('doit refuser un double paiement pour une commande déjà confirmée ("paid")', async () => {
      // 1. Confirmer d'abord la commande
      const payload = {
        orderReference: orderRef,
        providerTransactionId: txnId,
        amountXOF: 500,
        currency: 'XOF',
        status: 'confirmed',
        timestamp: Date.now(),
      };
      const signature = simulatedGateway.generateSignature(payload);
      await request(app)
        .post('/api/v1/public/payments/webhook')
        .set('X-TikWiFi-Signature', `sha256=${signature}`)
        .send(payload);

      // 2. Tenter de ré-initialiser le paiement
      const resPayAgain = await request(app)
        .post(`/api/v1/public/orders/${orderRef}/pay`)
        .set('X-Order-Token', orderToken)
        .send({});
      expect(resPayAgain.status).toBe(400);
      expect(resPayAgain.body.error.message).toContain('déjà été payée');

      // 3. Tenter de re-confirmer avec une autre transaction
      const otherTxnPayload = {
        orderReference: orderRef,
        providerTransactionId: 'SIM-TXN-OTHER-999',
        amountXOF: 500,
        currency: 'XOF',
        status: 'confirmed',
        timestamp: Date.now(),
      };
      const otherSig = simulatedGateway.generateSignature(otherTxnPayload);
      const resWebhookOther = await request(app)
        .post('/api/v1/public/payments/webhook')
        .set('X-TikWiFi-Signature', `sha256=${otherSig}`)
        .send(otherTxnPayload);
      expect(resWebhookOther.status).toBe(200);
      expect(resWebhookOther.body.data.status).toBe('already_paid');
    });

    it('doit refuser la confirmation après expiration du délai TTL (15 minutes)', async () => {
      // Modifier la commande pour la rendre expirée
      await orderRepo.update(sampleOrder.id, {
        status: 'expired',
        expiresAt: new Date(Date.now() - 1000),
      });

      const payload = {
        orderReference: orderRef,
        providerTransactionId: 'SIM-TXN-EXPIRED-LATE',
        amountXOF: 500,
        currency: 'XOF',
        status: 'confirmed',
        timestamp: Date.now(),
      };
      const signature = simulatedGateway.generateSignature(payload);

      const res = await request(app)
        .post('/api/v1/public/payments/webhook')
        .set('X-TikWiFi-Signature', `sha256=${signature}`)
        .send(payload);

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toContain('expiré');

      // La commande demeure à 'expired'
      const orderInDb = await orderRepo.findByReference(orderRef);
      expect(orderInDb?.status).toBe('expired');
    });

    it('doit refuser la confirmation pour une transition de statut interdite (ex: annulée ou échouée)', async () => {
      await orderRepo.update(sampleOrder.id, {
        status: 'cancelled',
      });

      const payload = {
        orderReference: orderRef,
        providerTransactionId: 'SIM-TXN-CANCELLED-TRY',
        amountXOF: 500,
        currency: 'XOF',
        status: 'confirmed',
        timestamp: Date.now(),
      };
      const signature = simulatedGateway.generateSignature(payload);

      const res = await request(app)
        .post('/api/v1/public/payments/webhook')
        .set('X-TikWiFi-Signature', `sha256=${signature}`)
        .send(payload);

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.message).toContain('Transition de statut interdite');
    });

    it('doit traiter correctement une notification d\'échec de paiement ("failed")', async () => {
      const payload = {
        orderReference: orderRef,
        providerTransactionId: txnId,
        amountXOF: 500,
        currency: 'XOF',
        status: 'failed',
        failureReason: 'Solde insuffisant sur le compte client',
        timestamp: Date.now(),
      };
      const signature = simulatedGateway.generateSignature(payload);

      const res = await request(app)
        .post('/api/v1/public/payments/webhook')
        .set('X-TikWiFi-Signature', `sha256=${signature}`)
        .send(payload);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(false);
      expect(res.body.data.status).toBe('failed');

      // Commande passée à 'failed'
      const updatedOrder = await orderRepo.findByReference(orderRef);
      expect(updatedOrder?.status).toBe('failed');
      expect(updatedOrder?.failureReason).toBe('Solde insuffisant sur le compte client');
    });
  });

  describe('5. Résilience de l\'état persistant & Protection Environnement', () => {
    it('doit préserver l\'état d\'un paiement en attente même après ré-instanciation du service (simulation redémarrage)', async () => {
      // 1. Initialiser le paiement
      const initRes = await request(app)
        .post(`/api/v1/public/orders/${orderRef}/pay`)
        .set('X-Order-Token', orderToken)
        .send({});
      const txnId = initRes.body.data.providerTransactionId;

      // 2. Simuler un redémarrage du serveur : ré-instancier PaymentService avec les mêmes dépôts
      const reloadedPaymentService = new PaymentService(
        orderRepo,
        paymentRepo,
        simulatedGateway,
        idempotencyRepo,
        auditLogRepo,
        uniqueLockRepo
      );

      // 3. Traiter le webhook via le nouveau service
      const payload = {
        orderReference: orderRef,
        providerTransactionId: txnId,
        amountXOF: 500,
        currency: 'XOF',
        status: 'confirmed',
        timestamp: Date.now(),
      };
      const rawBody = JSON.stringify(payload);
      const signature = simulatedGateway.generateSignature(rawBody);

      const result = await reloadedPaymentService.handleWebhook(
        { 'x-tikwifi-signature': `sha256=${signature}` },
        payload,
        undefined,
        rawBody
      );

      expect(result.success).toBe(true);
      expect(result.status).toBe('paid');

      const finalizedOrder = await orderRepo.findByReference(orderRef);
      expect(finalizedOrder?.status).toBe('paid');
      expect(finalizedOrder?.paidAt).toBeDefined();
    });

    it('doit formellement refuser le simulateur de paiement en production (NODE_ENV=production)', () => {
      const originalEnv = process.env.NODE_ENV;
      try {
        process.env.NODE_ENV = 'production';
        expect(() => new SimulatedPaymentGateway()).toThrow(/strictement interdit en environnement de production/);
      } finally {
        process.env.NODE_ENV = originalEnv;
      }
    });

    it('doit bloquer avec 403 l\'endpoint webhook/simulator en environnement de production', async () => {
      const originalEnv = process.env.NODE_ENV;
      try {
        process.env.NODE_ENV = 'production';
        const res = await request(app)
          .post('/api/v1/public/payments/webhook/simulator')
          .send({});

        expect(res.status).toBe(403);
        expect(res.body.success).toBe(false);
        expect(res.body.error.message).toContain('strictement interdit en production');
      } finally {
        process.env.NODE_ENV = originalEnv;
      }
    });
  });
});

