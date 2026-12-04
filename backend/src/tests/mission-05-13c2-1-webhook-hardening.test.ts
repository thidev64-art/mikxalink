import { describe, it, expect, beforeEach, vi } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import crypto from 'crypto';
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
  InMemoryTransactionRunner,
  InMemoryTicketRepository,
} from './mocks/in-memory-repositories';
import { resetRateLimiter } from '../middlewares/rateLimiter';
import { PlanEntity, WifiZoneEntity, RouterEntity, PublicOrderEntity } from '../domain/types';

// Validateur URL
import { isValidReturnUrl, buildServerCallbackUrl } from '../utils/url-validator';

const WEBHOOK_SECRET = 'test_c21_webhook_secret_key_for_hmac_verify_01234';

describe('MISSION 05.13-C2.1 — Durcissement Final du Webhook et Intégrité des Paiements', () => {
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
  let txRunner: InMemoryTransactionRunner;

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

  /** Horloge pilotable pour les tests anti-rejeu */
  let nowMs: number;

  beforeEach(async () => {
    vi.restoreAllMocks();
    resetRateLimiter();
    nowMs = Date.now();

    planRepo = new InMemoryPlanRepository();
    routerRepo = new InMemoryRouterRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    orderRepo = new InMemoryOrderRepository();
    paymentRepo = new InMemoryPaymentRepository();
    idempotencyRepo = new InMemoryIdempotencyRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    uniqueLockRepo = new InMemoryUniqueLockRepository();
    ticketRepo = new InMemoryTicketRepository();

    txRunner = new InMemoryTransactionRunner([
      orderRepo, paymentRepo, auditLogRepo, uniqueLockRepo,
    ]);

    publicCatalogService = new PublicCatalogService(planRepo, routerRepo, zoneRepo);
    publicOrderService = new PublicOrderService(
      orderRepo, planRepo, routerRepo, zoneRepo, idempotencyRepo, auditLogRepo
    );

    simulatedGateway = new SimulatedPaymentGateway({ webhookSecret: WEBHOOK_SECRET });

    paymentService = new PaymentService(
      orderRepo, paymentRepo, simulatedGateway, idempotencyRepo, auditLogRepo, uniqueLockRepo,
      txRunner,
      { now: () => new Date(nowMs) }
    );

    planActive = await planRepo.create({
      name: 'Pass 3H Direct', description: 'Accès 3 heures',
      priceAmountXOF: 500, currency: 'XOF', durationMinutes: 180,
      timeAccountingMode: 'calendar_validity', calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '5M/2M', mikrotikProfile: 'tikwifi-3h', dataLimitBytes: null,
      expirationMode: 'remove', lockToMacOnFirstLogin: true, sharedUsers: 1,
      availableOnline: true, status: 'active',
    });

    zoneLome = await zoneRepo.create({
      name: 'Zone Lomé Test', description: 'Test', routerIds: [], status: 'active',
    });

    routerOnline = await routerRepo.create({
      name: 'MikroTik RB951', ipAddress: '10.0.0.2', apiPort: 8728, rosVersion: 'v6',
      status: 'online', lastSeenAt: new Date(), zoneIds: [zoneLome.id],
      credentialsEncrypted: 'mock', macAddress: null, model: 'RB951Ui-2HnD',
      uptimeSeconds: 3600, notes: null,
    });

    const dto = await publicOrderService.createOrder({
      planId: planActive.id, routerId: routerOnline.id, zoneId: zoneLome.id,
      phoneNumber: '+22890112233',
      idempotencyKey: `idemp_c21_${crypto.randomUUID()}`,
    });
    orderRef = dto.orderReference;
    orderToken = dto.orderSecretToken;
    sampleOrder = (await orderRepo.findByReference(orderRef))!;

    app = express();
    app.use(express.json({
      verify: (req: any, _res: any, buf: Buffer) => { req.rawBody = buf; },
    }));
    app.use(
      '/api/v1/public',
      createPublicRouter(
        publicCatalogService, planRepo, routerRepo, zoneRepo,
        publicOrderService, orderRepo, idempotencyRepo, auditLogRepo,
        paymentService, paymentRepo, simulatedGateway, uniqueLockRepo,
        txRunner
      )
    );
    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  /** Utilitaire : initie le paiement et renvoie le providerTransactionId */
  const initiatePayment = async (): Promise<string> => {
    const res = await request(app)
      .post(`/api/v1/public/orders/${orderRef}/pay`)
      .set('X-Order-Token', orderToken)
      .send({});
    expect(res.status).toBe(200);
    return res.body.data.providerTransactionId;
  };

  /** Utilitaire : signe un payload sur les octets bruts */
  const signAndSend = async (payload: Record<string, unknown>) => {
    const { rawBody, signature } = simulatedGateway.buildSignedRequest(payload);
    return request(app)
      .post('/api/v1/public/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-TikWiFi-Signature', signature)
      .send(rawBody);
  };

  // ─── 1. SIGNATURE HMAC SUR CORPS BRUT ─────────────────────────────────

  describe('1. Signature HMAC calculée sur le corps HTTP brut', () => {
    it('accepte un webhook dont la signature correspond aux octets bruts exacts', async () => {
      const txnId = await initiatePayment();
      const payload = {
        orderReference: orderRef, providerTransactionId: txnId,
        amountXOF: 500, currency: 'XOF', status: 'confirmed', timestamp: nowMs,
      };
      const res = await signAndSend(payload);
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('paid');
    });

    it('rejette si le corps JSON est re-sérialisé avec un ordre de clé différent', async () => {
      const txnId = await initiatePayment();
      // Signer sur un objet dans un certain ordre
      const payloadOriginal = {
        orderReference: orderRef, providerTransactionId: txnId,
        amountXOF: 500, currency: 'XOF', status: 'confirmed', timestamp: nowMs,
      };
      const rawBodyOriginal = JSON.stringify(payloadOriginal);
      const sig = 'sha256=' + simulatedGateway.generateSignature(rawBodyOriginal);

      // Envoyer les MÊMES clés/valeurs mais dans un AUTRE ORDRE de sérialisation
      const payloadReordered = {
        status: 'confirmed', amountXOF: 500, currency: 'XOF',
        orderReference: orderRef, providerTransactionId: txnId, timestamp: nowMs,
      };
      const rawBodyReordered = JSON.stringify(payloadReordered);

      // Seulement différent si les sérialisations diffèrent
      if (rawBodyOriginal !== rawBodyReordered) {
        const res = await request(app)
          .post('/api/v1/public/payments/webhook')
          .set('Content-Type', 'application/json')
          .set('X-TikWiFi-Signature', sig)
          .send(rawBodyReordered);
        expect(res.status).toBe(401);
      }
    });

    it('rejette si un seul octet du corps est altéré après la signature', async () => {
      const txnId = await initiatePayment();
      const payload = {
        orderReference: orderRef, providerTransactionId: txnId,
        amountXOF: 500, currency: 'XOF', status: 'confirmed', timestamp: nowMs,
      };
      const rawBody = JSON.stringify(payload);
      const sig = 'sha256=' + simulatedGateway.generateSignature(rawBody);

      // Altérer un seul caractère dans le corps (montant 500 -> 501)
      const altered = rawBody.replace('"amountXOF":500', '"amountXOF":501');

      const res = await request(app)
        .post('/api/v1/public/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('X-TikWiFi-Signature', sig)
        .send(altered);
      expect(res.status).toBe(401);
    });
  });

  // ─── 2. PROTECTION ANTI-REJEU TEMPOREL ────────────────────────────────

  describe('2. Protection anti-rejeu temporel', () => {
    it('rejette une notification avec un timestamp expiré (> 5 minutes)', async () => {
      const txnId = await initiatePayment();
      const expiredTs = nowMs - 6 * 60 * 1000;
      const payload = {
        orderReference: orderRef, providerTransactionId: txnId,
        amountXOF: 500, currency: 'XOF', status: 'confirmed', timestamp: expiredTs,
      };
      const res = await signAndSend(payload);
      expect(res.status).toBe(401);
      expect(res.body.error.message).toContain('expiré');
    });

    it('rejette une notification avec un timestamp anormalement dans le futur (> 60s)', async () => {
      const txnId = await initiatePayment();
      const futureTs = nowMs + 120_000;
      const payload = {
        orderReference: orderRef, providerTransactionId: txnId,
        amountXOF: 500, currency: 'XOF', status: 'confirmed', timestamp: futureTs,
      };
      const res = await signAndSend(payload);
      expect(res.status).toBe(401);
      expect(res.body.error.message).toContain('futur');
    });

    it('accepte un timestamp dans la fenêtre autorisée (< 5 minutes, < 60s dans le futur)', async () => {
      const txnId = await initiatePayment();
      const recentTs = nowMs - 2 * 60 * 1000;
      const payload = {
        orderReference: orderRef, providerTransactionId: txnId,
        amountXOF: 500, currency: 'XOF', status: 'confirmed', timestamp: recentTs,
      };
      const res = await signAndSend(payload);
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('paid');
    });

    it('rejette si le timestamp est absent du payload', async () => {
      const txnId = await initiatePayment();
      const payload = {
        orderReference: orderRef, providerTransactionId: txnId,
        amountXOF: 500, currency: 'XOF', status: 'confirmed',
        // pas de timestamp
      };
      const res = await signAndSend(payload);
      expect(res.status).toBe(401);
      expect(res.body.error.message).toContain('manquant');
    });
  });

  // ─── 3. RÉUTILISATION D'ÉVÉNEMENT ─────────────────────────────────────

  describe('3. Protection contre la réutilisation d\'un événement', () => {
    it('rejette un rejeu du même webhook signé (même corps exact)', async () => {
      const txnId = await initiatePayment();
      const payload = {
        orderReference: orderRef, providerTransactionId: txnId,
        amountXOF: 500, currency: 'XOF', status: 'confirmed', timestamp: nowMs,
      };

      const res1 = await signAndSend(payload);
      expect(res1.status).toBe(200);
      expect(res1.body.data.status).toBe('paid');

      const res2 = await signAndSend(payload);
      expect(res2.status).toBe(200);
      expect(res2.body.data.status).toBe('already_processed');
    });

    it('rejette un webhook avec un eventId déjà traité même si le corps change légèrement', async () => {
      const txnId = await initiatePayment();
      const eventId = 'EVT-UNIQUE-001';

      const payload1 = {
        eventId, orderReference: orderRef, providerTransactionId: txnId,
        amountXOF: 500, currency: 'XOF', status: 'confirmed', timestamp: nowMs,
      };
      const res1 = await signAndSend(payload1);
      expect(res1.status).toBe(200);
      expect(res1.body.data.status).toBe('paid');

      // Créer une nouvelle commande pour vérifier que le même eventId est bloqué
      const dto2 = await publicOrderService.createOrder({
        planId: planActive.id, routerId: routerOnline.id,
        phoneNumber: '+22890999999',
        idempotencyKey: `idemp_c21_evt_reuse_${crypto.randomUUID()}`,
      });
      const orderRef2 = dto2.orderReference;
      const order2 = (await orderRepo.findByReference(orderRef2))!;
      await orderRepo.update(order2.id, { status: 'payment_processing' });

      const payload2 = {
        eventId, orderReference: orderRef2, providerTransactionId: 'SIM-TXN-OTHER-002',
        amountXOF: 500, currency: 'XOF', status: 'confirmed', timestamp: nowMs,
      };
      const res2 = await signAndSend(payload2);
      expect(res2.status).toBe(200);
      expect(res2.body.data.status).toBe('already_processed');
    });
  });

  // ─── 4. UNICITÉ DES TRANSACTIONS PRESTATAIRE ──────────────────────────

  describe('4. Unicité des transactions prestataire', () => {
    it('empêche un même providerTransactionId de confirmer deux commandes différentes', async () => {
      const txnId = await initiatePayment();

      // Confirmer la première commande
      const payload1 = {
        orderReference: orderRef, providerTransactionId: txnId,
        amountXOF: 500, currency: 'XOF', status: 'confirmed', timestamp: nowMs,
      };
      const res1 = await signAndSend(payload1);
      expect(res1.status).toBe(200);
      expect(res1.body.data.status).toBe('paid');

      // Créer une deuxième commande
      const dto2 = await publicOrderService.createOrder({
        planId: planActive.id, routerId: routerOnline.id,
        phoneNumber: '+22890445566',
        idempotencyKey: `idemp_c21_txn_reuse_${crypto.randomUUID()}`,
      });
      const order2 = (await orderRepo.findByReference(dto2.orderReference))!;
      await orderRepo.update(order2.id, { status: 'payment_processing' });

      // Tenter de confirmer la 2e commande avec le MÊME providerTransactionId
      const payload2 = {
        orderReference: dto2.orderReference, providerTransactionId: txnId,
        amountXOF: 500, currency: 'XOF', status: 'confirmed', timestamp: nowMs + 1000,
      };
      const res2 = await signAndSend(payload2);
      expect(res2.status).toBe(409);
      expect(res2.body.error.message).toContain('autre commande');
    });

    it('gère proprement deux webhooks concurrents identiques sur la même commande (une seule confirmation effective)', async () => {
      const txnId = await initiatePayment();
      const payload = {
        eventId: 'EVT-CONCURRENT-SAME-ORDER-001',
        orderReference: orderRef,
        providerTransactionId: txnId,
        amountXOF: 500,
        currency: 'XOF',
        status: 'confirmed',
        timestamp: nowMs,
      };

      const [resA, resB] = await Promise.all([signAndSend(payload), signAndSend(payload)]);

      expect(resA.status).toBe(200);
      expect(resB.status).toBe(200);

      const statuses = [resA.body.data.status, resB.body.data.status].sort();
      expect(statuses).toEqual(['already_processed', 'paid']);

      const logs = await auditLogRepo.findByTarget('order', sampleOrder.id);
      const confirmLogs = logs.filter((l) => l.action === 'order.payment_confirmed');
      expect(confirmLogs).toHaveLength(1);
    });

    it('bloque la collision lorsque deux webhooks concurrents tentent d\'utiliser le même providerTransactionId sur deux commandes distinctes', async () => {
      const txnId = await initiatePayment();

      const dto2 = await publicOrderService.createOrder({
        planId: planActive.id,
        routerId: routerOnline.id,
        phoneNumber: '+22890778899',
        idempotencyKey: `idemp_c21_concurrent_diff_${crypto.randomUUID()}`,
      });
      const order2 = (await orderRepo.findByReference(dto2.orderReference))!;
      await orderRepo.update(order2.id, { status: 'payment_processing' });

      const payload1 = {
        eventId: 'EVT-CONCURRENT-DIFF-A',
        orderReference: orderRef,
        providerTransactionId: txnId,
        amountXOF: 500,
        currency: 'XOF',
        status: 'confirmed',
        timestamp: nowMs,
      };
      const payload2 = {
        eventId: 'EVT-CONCURRENT-DIFF-B',
        orderReference: dto2.orderReference,
        providerTransactionId: txnId,
        amountXOF: 500,
        currency: 'XOF',
        status: 'confirmed',
        timestamp: nowMs + 10,
      };

      const [res1, res2] = await Promise.all([signAndSend(payload1), signAndSend(payload2)]);
      const statusCodes = [res1.status, res2.status].sort();

      // Exactement l'une réussit (200) et l'autre est rejetée pour conflit de transaction (409)
      expect(statusCodes).toEqual([200, 409]);

      const updatedOrder1 = await orderRepo.findByReference(orderRef);
      const updatedOrder2 = await orderRepo.findByReference(dto2.orderReference);
      const paidOrders = [updatedOrder1, updatedOrder2].filter((o) => o?.status === 'paid');
      expect(paidOrders).toHaveLength(1);
    });
  });

  // ─── 5. ATOMICITÉ FIRESTORE ───────────────────────────────────────────

  describe('5. Atomicité Firestore (transaction)', () => {
    it('annule toutes les écritures si une erreur survient pendant la confirmation', async () => {
      const txnId = await initiatePayment();
      const orderBefore = (await orderRepo.findByReference(orderRef))!;

      // Forcer une erreur : saboter orderRepo.update pour qu'il lève une exception
      const originalUpdate = orderRepo.update.bind(orderRepo);
      let callCount = 0;
      vi.spyOn(orderRepo, 'update').mockImplementation(async (...args: any[]) => {
        callCount++;
        // La 2e écriture (statut → 'paid') échoue
        if (callCount >= 1 && args[1]?.status === 'paid') {
          throw new Error('Simulated Firestore write failure');
        }
        return originalUpdate(...args);
      });

      const payload = {
        orderReference: orderRef, providerTransactionId: txnId,
        amountXOF: 500, currency: 'XOF', status: 'confirmed', timestamp: nowMs,
      };
      const res = await signAndSend(payload);
      expect(res.status).toBe(500);

      // Vérifier le rollback : la commande est revenue à son état initial
      const orderAfter = (await orderRepo.findByReference(orderRef))!;
      expect(orderAfter.status).toBe(orderBefore.status);
      expect(orderAfter.paidAt).toBe(orderBefore.paidAt);

      // Le verrou de transaction ne doit pas avoir été posé
      const txnOwner = await uniqueLockRepo.getLockOwner('payment_provider_txn', txnId);
      expect(txnOwner).toBeNull();
    });
  });

  // ─── 6. VALIDATION DES URLs ───────────────────────────────────────────

  describe('6. Validation des URLs', () => {
    describe('6a. returnUrl — Open Redirect protection', () => {
      it('accepte un chemin relatif strict', () => {
        expect(isValidReturnUrl('/orders/status/CMD-123')).toBe(true);
      });

      it('rejette un chemin proto-relatif (//evil.com)', () => {
        expect(isValidReturnUrl('//evil.com/steal')).toBe(false);
      });

      it('rejette un chemin avec antislash (/\\evil.com)', () => {
        expect(isValidReturnUrl('/\\evil.com')).toBe(false);
      });

      it('rejette javascript: protocol', () => {
        expect(isValidReturnUrl('javascript:alert(1)')).toBe(false);
      });

      it('rejette data: protocol', () => {
        expect(isValidReturnUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
      });

      it('rejette un domaine externe non autorisé', () => {
        expect(isValidReturnUrl('https://evil.com/phishing')).toBe(false);
      });

      it('rejette une URL avec identifiants intégrés (user@host)', () => {
        expect(isValidReturnUrl('https://admin:pass@localhost/path')).toBe(false);
      });

      it('accepte localhost en dev/test', () => {
        expect(isValidReturnUrl('http://localhost:3000/status')).toBe(true);
      });
    });

    describe('6b. callbackUrl — SSRF protection : supprimée du client', () => {
      it('rejette tout champ callbackUrl dans le body (schéma .strict())', async () => {
        const res = await request(app)
          .post(`/api/v1/public/orders/${orderRef}/pay`)
          .set('X-Order-Token', orderToken)
          .send({ callbackUrl: 'http://169.254.169.254/latest/meta-data/' });

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      });

      it('buildServerCallbackUrl utilise exclusivement la configuration serveur', () => {
        const originalBase = process.env.PAYMENT_WEBHOOK_BASE_URL;
        try {
          process.env.PAYMENT_WEBHOOK_BASE_URL = 'https://api.tikwifi.com';
          const url = buildServerCallbackUrl('moneyfusion');
          expect(url).toContain('/api/v1/public/payments/webhook/moneyfusion');
          expect(url).toContain('https://api.tikwifi.com');
        } finally {
          process.env.PAYMENT_WEBHOOK_BASE_URL = originalBase;
        }
      });

      it('buildServerCallbackUrl renvoie undefined si aucune base n\'est configurée', () => {
        const originalBase = process.env.PAYMENT_WEBHOOK_BASE_URL;
        try {
          delete process.env.PAYMENT_WEBHOOK_BASE_URL;
          expect(buildServerCallbackUrl('simulator')).toBeUndefined();
        } finally {
          if (originalBase !== undefined) {
            process.env.PAYMENT_WEBHOOK_BASE_URL = originalBase;
          }
        }
      });
    });

    describe('6c. returnUrl malveillante rejetée par le service', () => {
      it('rejette une returnUrl malveillante au niveau du schéma Zod', async () => {
        const res = await request(app)
          .post(`/api/v1/public/orders/${orderRef}/pay`)
          .set('X-Order-Token', orderToken)
          .send({ returnUrl: 'https://evil-phishing.com/capture' });

        expect(res.status).toBe(400);
      });
    });
  });

  // ─── 7. TESTS DE RÉGRESSION C2 ───────────────────────────────────────

  describe('7. Non-régression C2 — les scénarios fondamentaux restent fonctionnels', () => {
    it('confirme un paiement valide de bout en bout', async () => {
      const txnId = await initiatePayment();
      const payload = {
        orderReference: orderRef, providerTransactionId: txnId,
        amountXOF: 500, currency: 'XOF', status: 'confirmed', timestamp: nowMs,
      };
      const res = await signAndSend(payload);
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('paid');

      const order = await orderRepo.findByReference(orderRef);
      expect(order?.status).toBe('paid');
      expect(order?.paidAt).not.toBeNull();

      // Aucun ticket généré
      expect(await ticketRepo.findAll()).toHaveLength(0);
    });

    it('rejette une commande déjà payée lors d\'une ré-initialisation', async () => {
      const txnId = await initiatePayment();
      const payload = {
        orderReference: orderRef, providerTransactionId: txnId,
        amountXOF: 500, currency: 'XOF', status: 'confirmed', timestamp: nowMs,
      };
      await signAndSend(payload);

      const res = await request(app)
        .post(`/api/v1/public/orders/${orderRef}/pay`)
        .set('X-Order-Token', orderToken)
        .send({});
      expect(res.status).toBe(400);
      expect(res.body.error.message).toContain('déjà été payée');
    });

    it('rejette le montant falsifié', async () => {
      const txnId = await initiatePayment();
      const payload = {
        orderReference: orderRef, providerTransactionId: txnId,
        amountXOF: 100, currency: 'XOF', status: 'confirmed', timestamp: nowMs,
      };
      const res = await signAndSend(payload);
      expect(res.status).toBe(400);
      expect(res.body.error.message).toContain('discordant');
    });

    it('rejette la devise falsifiée', async () => {
      const txnId = await initiatePayment();
      const payload = {
        orderReference: orderRef, providerTransactionId: txnId,
        amountXOF: 500, currency: 'USD', status: 'confirmed', timestamp: nowMs,
      };
      const res = await signAndSend(payload);
      expect(res.status).toBe(400);
      expect(res.body.error.message).toContain('discordante');
    });

    it('traite correctement un échec de paiement', async () => {
      const txnId = await initiatePayment();
      const payload = {
        orderReference: orderRef, providerTransactionId: txnId,
        amountXOF: 500, currency: 'XOF', status: 'failed',
        failureReason: 'Solde insuffisant', timestamp: nowMs,
      };
      const res = await signAndSend(payload);
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('failed');

      const order = await orderRepo.findByReference(orderRef);
      expect(order?.status).toBe('failed');
      expect(order?.failureReason).toBe('Solde insuffisant');
    });

    it('le simulateur est interdit en production', () => {
      const original = process.env.NODE_ENV;
      try {
        process.env.NODE_ENV = 'production';
        expect(() => new SimulatedPaymentGateway()).toThrow(/strictement interdit/);
      } finally {
        process.env.NODE_ENV = original;
      }
    });
  });
});

