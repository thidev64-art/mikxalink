import { describe, it, expect, beforeEach, vi } from 'vitest';
import express, { Express, Request, Response } from 'express';
import request from 'supertest';
import fs from 'fs';
import path from 'path';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createPublicRouter } from '../routes/public.routes';
import { PublicCatalogService } from '../services/public-catalog.service';
import { PublicOrderService } from '../services/public-order.service';
import { PaymentService } from '../services/payment.service';
import { TicketService } from '../services/ticket.service';
import { OrderFulfillmentService } from '../services/order-fulfillment.service';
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
  InMemoryTicketBatchRepository,
  InMemorySaleRepository,
  InMemoryCommissionRepository,
  InMemoryVendorRepository,
  InMemoryPointOfSaleRepository,
  InMemoryTransactionRunner,
} from './mocks/in-memory-repositories';
import {
  InMemoryMikrotikClientFactory,
  InMemoryMikrotikSimulator,
} from '../network/mikrotik';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { resetRateLimiter } from '../middlewares/rateLimiter';
import { PlanEntity, WifiZoneEntity, RouterEntity } from '../domain/types';
import { sanitizeHotspotLoginUrl as backendSanitizeHotspotLoginUrl } from '../utils/url-validator';
import {
  publicBuyService,
  sanitizeHotspotLoginUrl as frontendSanitizeHotspotLoginUrl,
  generateIdempotencyKey,
} from '../../../frontend/src/services/publicBuyService';

describe('MISSION 05.14-A.1 — Sécurisation du Contexte de Zone et de la Connexion Hotspot', () => {
  const TEST_MASTER_KEY_HEX =
    'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const ROUTER_SECRET_PASSWORD = 'MikrotikSecretPassword#2026!0514A1';
  const WEBHOOK_SECRET = '0514a1_webhook_secret_hmac_key_2026_tikwifi';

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
  let batchRepo: InMemoryTicketBatchRepository;
  let saleRepo: InMemorySaleRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let vendorRepo: InMemoryVendorRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let txRunner: InMemoryTransactionRunner;

  let mikrotikSimulator1: InMemoryMikrotikSimulator;
  let mikrotikClientFactory: InMemoryMikrotikClientFactory;

  let ticketService: TicketService;
  let orderFulfillmentService: OrderFulfillmentService;
  let publicCatalogService: PublicCatalogService;
  let publicOrderService: PublicOrderService;
  let simulatedGateway: SimulatedPaymentGateway;
  let paymentService: PaymentService;

  let planStandard: PlanEntity;
  let zoneCampus: WifiZoneEntity;
  let routerCampus: RouterEntity;
  let encryptedCredentials: string;

  beforeEach(async () => {
    vi.restoreAllMocks();
    resetRateLimiter();
    publicBuyService.resetAllForTests();

    planRepo = new InMemoryPlanRepository();
    routerRepo = new InMemoryRouterRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    orderRepo = new InMemoryOrderRepository();
    paymentRepo = new InMemoryPaymentRepository();
    idempotencyRepo = new InMemoryIdempotencyRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    uniqueLockRepo = new InMemoryUniqueLockRepository();
    ticketRepo = new InMemoryTicketRepository();
    batchRepo = new InMemoryTicketBatchRepository();
    saleRepo = new InMemorySaleRepository();
    commissionRepo = new InMemoryCommissionRepository();
    vendorRepo = new InMemoryVendorRepository();
    posRepo = new InMemoryPointOfSaleRepository();

    txRunner = new InMemoryTransactionRunner([
      orderRepo,
      paymentRepo,
      ticketRepo,
      batchRepo,
      saleRepo,
      commissionRepo,
      uniqueLockRepo,
      auditLogRepo,
    ]);

    mikrotikClientFactory = new InMemoryMikrotikClientFactory();

    ticketService = new TicketService(
      ticketRepo,
      batchRepo,
      planRepo,
      uniqueLockRepo,
      auditLogRepo,
      saleRepo,
      txRunner,
      vendorRepo,
      routerRepo,
      posRepo,
      zoneRepo,
      mikrotikClientFactory,
      TEST_MASTER_KEY_HEX
    );

    orderFulfillmentService = new OrderFulfillmentService(
      orderRepo,
      ticketRepo,
      uniqueLockRepo,
      auditLogRepo,
      ticketService,
      saleRepo,
      txRunner,
      { voucherMode: 'up' }
    );

    publicCatalogService = new PublicCatalogService(planRepo, routerRepo, zoneRepo);
    publicOrderService = new PublicOrderService(
      orderRepo,
      planRepo,
      routerRepo,
      zoneRepo,
      idempotencyRepo,
      auditLogRepo,
      ticketRepo,
      orderFulfillmentService
    );

    simulatedGateway = new SimulatedPaymentGateway({
      webhookSecret: WEBHOOK_SECRET,
    });

    paymentService = new PaymentService(
      orderRepo,
      paymentRepo,
      simulatedGateway,
      idempotencyRepo,
      auditLogRepo,
      uniqueLockRepo,
      txRunner,
      { orderFulfillmentService }
    );

    planStandard = await planRepo.create({
      name: 'Forfait 2 Heures',
      description: 'Navigation Hotspot 2h',
      priceAmountXOF: 200,
      currency: 'XOF',
      durationMinutes: 120,
      timeAccountingMode: 'calendar_validity',
      calendarExpiryAfterFirstLoginMinutes: null,
      rateLimit: '5M/2M',
      mikrotikProfile: 'default',
      dataLimitBytes: 1073741824,
      expirationMode: 'remove',
      lockToMacOnFirstLogin: true,
      sharedUsers: 1,
      availableOnline: true,
      status: 'active',
    });

    zoneCampus = await zoneRepo.create({
      name: 'Zone Campus Nord',
      description: 'Amphithéâtres et bibliothèque',
      routerIds: [],
      status: 'active',
    });

    encryptedCredentials = RouterCryptoUtil.encryptCredentials(
      {
        username: 'tikwifi-api',
        password: ROUTER_SECRET_PASSWORD,
      },
      TEST_MASTER_KEY_HEX
    );

    routerCampus = await routerRepo.create({
      name: 'MikroTik RB951Ui-2HnD Campus Nord',
      ipAddress: '10.0.0.2',
      apiPort: 8728,
      rosVersion: 'v6',
      status: 'online',
      lastSeenAt: new Date(),
      credentialsEncrypted: encryptedCredentials,
      zoneIds: [zoneCampus.id],
      model: 'RB951Ui-2HnD',
      serialNumber: '0514A1-RB951-NORD',
      notes: 'Routeur Campus Nord',
    });

    await zoneRepo.update(zoneCampus.id, { routerIds: [routerCampus.id] });

    mikrotikSimulator1 = mikrotikClientFactory.getOrCreateSimulator(routerCampus.id, 'v6');
    mikrotikSimulator1.setExpectedCredentials('tikwifi-api', ROUTER_SECRET_PASSWORD);

    app = express();
    app.use(
      express.json({
        verify: (req: Request, _res: Response, buf: Buffer) => {
          (req as any).rawBody = Buffer.from(buf);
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
        uniqueLockRepo,
        txRunner,
        ticketRepo,
        saleRepo,
        mikrotikClientFactory,
        orderFulfillmentService
      )
    );
    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  // =========================================================================
  // 1. UNE SEULE ZONE DISPONIBLE SANS CONTEXTE (NON AMBIGUË vs AMBIGUË MULTI-ROUTEURS)
  // =========================================================================
  it('1. Une seule zone disponible sans contexte : autorise la création si son routeur est unique et en ligne, mais rejette si la zone rattache plusieurs routeurs en ligne ambigus', async () => {
    // 1.a. Cas non ambigu : 1 seule zone active et 1 seul routeur en ligne rattaché
    const zonesRes = await request(app).get('/api/v1/public/zones');
    expect(zonesRes.status).toBe(200);
    expect(zonesRes.body.data).toHaveLength(1);
    expect(zonesRes.body.data[0].id).toBe(zoneCampus.id);

    const createRes = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: planStandard.id,
        phoneNumber: '+22890112233',
        idempotencyKey: generateIdempotencyKey('idem_single_zone_ok'),
      });
    expect(createRes.status).toBe(201);
    const createdOrder = await orderRepo.findByReference(createRes.body.data.orderReference);
    expect(createdOrder?.zoneId).toBe(zoneCampus.id);
    expect(createdOrder?.routerId).toBe(routerCampus.id);

    // 1.b. Si un second routeur en ligne est rattaché à cette même zone sans routerId explicite -> rejet (ambiguïté)
    const routerCampus2 = await routerRepo.create({
      name: 'MikroTik RB951Ui-2HnD Campus Nord Bis',
      ipAddress: '10.0.0.3',
      apiPort: 8728,
      rosVersion: 'v6',
      status: 'online',
      lastSeenAt: new Date(),
      credentialsEncrypted: encryptedCredentials,
      zoneIds: [zoneCampus.id],
      model: 'RB951Ui-2HnD',
      serialNumber: '0514A1-RB951-NORD-2',
      notes: 'Second routeur même zone',
    });
    await zoneRepo.update(zoneCampus.id, { routerIds: [routerCampus.id, routerCampus2.id] });

    const ambiguousRes = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: planStandard.id,
        phoneNumber: '+22890112233',
        idempotencyKey: generateIdempotencyKey('idem_single_zone_ambiguous_routers'),
      });
    expect(ambiguousRes.status).toBe(400);
    expect(ambiguousRes.body.error.message).toContain('Plusieurs routeurs sont rattachés');
  });

  // =========================================================================
  // 2. PLUSIEURS ZONES DISPONIBLES SANS CONTEXTE (SÉLECTION EXPLICITE OBLIGATOIRE)
  // =========================================================================
  it('2. Plusieurs zones disponibles sans contexte : expose la liste publique des zones et refuse toute commande sans sélection explicite de zone', async () => {
    const zoneResidence = await zoneRepo.create({
      name: 'Zone Résidence Sud',
      description: 'Cité universitaire Sud',
      routerIds: [],
      status: 'active',
    });
    const routerResidence = await routerRepo.create({
      name: 'MikroTik RB951Ui-2HnD Résidence Sud',
      ipAddress: '10.0.0.4',
      apiPort: 8728,
      rosVersion: 'v6',
      status: 'online',
      lastSeenAt: new Date(),
      credentialsEncrypted: encryptedCredentials,
      zoneIds: [zoneResidence.id],
      model: 'RB951Ui-2HnD',
      serialNumber: '0514A1-RB951-SUD',
      notes: 'Routeur Résidence Sud',
    });
    await zoneRepo.update(zoneResidence.id, { routerIds: [routerResidence.id] });

    // GET /api/v1/public/zones retourne les 2 zones commerciales triées par nom
    const zonesRes = await request(app).get('/api/v1/public/zones');
    expect(zonesRes.status).toBe(200);
    expect(zonesRes.body.data).toHaveLength(2);
    expect(zonesRes.body.data.map((z: any) => z.name)).toEqual([
      'Zone Campus Nord',
      'Zone Résidence Sud',
    ]);

    // Toute tentative de création de commande sans zoneId ni routerId est refusée (ne choisit jamais arbitrairement le 1er routeur)
    const noZoneOrderRes = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: planStandard.id,
        phoneNumber: '+22890112233',
        idempotencyKey: generateIdempotencyKey('idem_multi_zone_no_context'),
      });

    expect(noZoneOrderRes.status).toBe(400);
    expect(noZoneOrderRes.body.success).toBe(false);
    expect(noZoneOrderRes.body.error.message).toContain(
      'Plusieurs zones Wi-Fi sont disponibles. Veuillez sélectionner explicitement votre zone Wi-Fi'
    );
  });

  // =========================================================================
  // 3. ZONE EXPLICITEMENT SÉLECTIONNÉE (RÉSOLUTION DU ROUTEUR OPÉRATIONNEL DE LA ZONE)
  // =========================================================================
  it('3. Une zone explicitement sélectionnée : résout le routeur opérationnel de la zone choisie et crée la commande', async () => {
    const zoneResidence = await zoneRepo.create({
      name: 'Zone Résidence Sud',
      description: 'Cité universitaire Sud',
      routerIds: [],
      status: 'active',
    });
    const routerResidence = await routerRepo.create({
      name: 'MikroTik RB951Ui-2HnD Résidence Sud',
      ipAddress: '10.0.0.4',
      apiPort: 8728,
      rosVersion: 'v6',
      status: 'online',
      lastSeenAt: new Date(),
      credentialsEncrypted: encryptedCredentials,
      zoneIds: [zoneResidence.id],
      model: 'RB951Ui-2HnD',
      serialNumber: '0514A1-RB951-SUD',
      notes: 'Routeur Résidence Sud',
    });
    await zoneRepo.update(zoneResidence.id, { routerIds: [routerResidence.id] });

    // Le client sélectionne explicitement la 2e zone (zoneResidence) sans passer routerId
    const createRes = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: planStandard.id,
        zoneId: zoneResidence.id,
        phoneNumber: '+22890112233',
        idempotencyKey: generateIdempotencyKey('idem_explicit_zone_selected'),
      });

    expect(createRes.status).toBe(201);
    const createdOrder = await orderRepo.findByReference(createRes.body.data.orderReference);
    expect(createdOrder?.zoneId).toBe(zoneResidence.id);
    expect(createdOrder?.routerId).toBe(routerResidence.id);
  });

  // =========================================================================
  // 4. ROUTEUR INDISPONIBLE (OFFLINE OU MAINTENANCE)
  // =========================================================================
  it('4. Routeur indisponible : refuse la création de commande si le routeur cible ou le routeur de la zone est hors ligne / en maintenance', async () => {
    await routerRepo.update(routerCampus.id, { status: 'offline' });

    // 4.a. Avec routerId explicite hors ligne
    const resExplicitRouter = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: planStandard.id,
        routerId: routerCampus.id,
        zoneId: zoneCampus.id,
        phoneNumber: '+22890112233',
        idempotencyKey: generateIdempotencyKey('idem_router_offline_explicit'),
      });
    expect(resExplicitRouter.status).toBe(400);
    expect(resExplicitRouter.body.error.message).toContain('indisponible');

    // 4.b. Avec zoneId explicite dont le routeur est en maintenance
    await routerRepo.update(routerCampus.id, { status: 'maintenance' });
    const resZoneMaintenance = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: planStandard.id,
        zoneId: zoneCampus.id,
        phoneNumber: '+22890112233',
        idempotencyKey: generateIdempotencyKey('idem_router_maintenance_zone'),
      });
    expect(resZoneMaintenance.status).toBe(400);
    expect(resZoneMaintenance.body.error.message).toContain('indisponible');

    // 4.c. Sans contexte lorsque l'unique routeur de l'unique zone est hors ligne
    const resNoContextOffline = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: planStandard.id,
        phoneNumber: '+22890112233',
        idempotencyKey: generateIdempotencyKey('idem_router_offline_nocontext'),
      });
    expect(resNoContextOffline.status).toBe(400);
  });

  // =========================================================================
  // 5. CONTEXTE ROUTEUR / ZONE INCOHÉRENT
  // =========================================================================
  it("5. Contexte routeur/zone incohérent : rejette toute commande où le routerId n'appartient pas au zoneId fourni ou si la zone est inactive", async () => {
    const zoneAutre = await zoneRepo.create({
      name: 'Zone Marché Central',
      description: 'Autre zone sans routerCampus',
      routerIds: [],
      status: 'active',
    });

    // routerCampus appartient à zoneCampus, pas à zoneAutre
    const mismatchRes = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: planStandard.id,
        routerId: routerCampus.id,
        zoneId: zoneAutre.id,
        phoneNumber: '+22890112233',
        idempotencyKey: generateIdempotencyKey('idem_router_zone_mismatch'),
      });
    expect(mismatchRes.status).toBe(400);
    expect(mismatchRes.body.error.message).toContain("n'appartient pas à la zone");

    // Zone désactivée
    await zoneRepo.update(zoneCampus.id, { status: 'inactive' });
    const inactiveZoneRes = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: planStandard.id,
        routerId: routerCampus.id,
        zoneId: zoneCampus.id,
        phoneNumber: '+22890112233',
        idempotencyKey: generateIdempotencyKey('idem_inactive_zone'),
      });
    expect(inactiveZoneRes.status).toBe(400);
    expect(inactiveZoneRes.body.error.message).toMatch(/indisponible|inactive/i);
  });

  // =========================================================================
  // 6. ARRIVÉE AVEC link-login-only (PORTAIL CAPTIF MIKROTIK)
  // =========================================================================
  it("6. Arrivée avec link-login-only : conserve l'adresse réelle du portail captif MikroTik et l'utilise comme action du formulaire POST", async () => {
    // Capture côté frontend depuis la query string du portail captif MikroTik
    const capturedContext = publicBuyService.captureHotspotContextFromSearch(
      `?routerId=${routerCampus.id}&zoneId=${zoneCampus.id}&link-login-only=${encodeURIComponent(
        'http://10.5.50.1/login'
      )}`
    );
    expect(capturedContext.routerId).toBe(routerCampus.id);
    expect(capturedContext.zoneId).toBe(zoneCampus.id);
    expect(capturedContext.linkLoginOnly).toBe('http://10.5.50.1/login');

    // Création de la commande avec linkLoginOnly
    const createRes = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: planStandard.id,
        routerId: capturedContext.routerId,
        zoneId: capturedContext.zoneId,
        linkLoginOnly: capturedContext.linkLoginOnly,
        phoneNumber: '+22890112233',
        idempotencyKey: generateIdempotencyKey('idem_with_link_login_only'),
      });
    expect(createRes.status).toBe(201);
    const { orderReference, orderSecretToken } = createRes.body.data;

    // Paiement et synchronisation MikroTik
    await request(app)
      .post(`/api/v1/public/orders/${orderReference}/pay`)
      .set('X-Order-Token', orderSecretToken)
      .send({});
    await request(app)
      .post(`/api/v1/public/orders/${orderReference}/pay/simulate`)
      .set('X-Order-Token', orderSecretToken)
      .send({ status: 'confirmed' });

    // Vérification de la livraison
    const ticketRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', orderSecretToken);
    expect(ticketRes.status).toBe(200);
    expect(ticketRes.body.data.ready).toBe(true);
    expect(ticketRes.body.data.ticket.hotspotLoginUrl).toBe('http://10.5.50.1/login');
    expect(ticketRes.body.data.ticket.hotspotLoginForm).toEqual({
      method: 'POST',
      actionUrl: 'http://10.5.50.1/login',
      usernameField: 'username',
      passwordField: 'password',
    });
  });

  // =========================================================================
  // 7. ARRIVÉE DIRECTE SANS CONTEXTE HOTSPOT (ZÉRO URL INVENTÉE)
  // =========================================================================
  it("7. Arrivée directe sur /buy sans contexte Hotspot : n'invente jamais d'URL de connexion (hotspotLoginUrl: null, hotspotLoginForm: null) et prévoit une instruction adaptée", async () => {
    const createRes = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: planStandard.id,
        zoneId: zoneCampus.id,
        phoneNumber: '+22890112233',
        idempotencyKey: generateIdempotencyKey('idem_direct_without_hotspot_context'),
      });
    expect(createRes.status).toBe(201);
    const { orderReference, orderSecretToken } = createRes.body.data;

    await request(app)
      .post(`/api/v1/public/orders/${orderReference}/pay`)
      .set('X-Order-Token', orderSecretToken)
      .send({});
    await request(app)
      .post(`/api/v1/public/orders/${orderReference}/pay/simulate`)
      .set('X-Order-Token', orderSecretToken)
      .send({ status: 'confirmed' });

    const statusRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/status`)
      .set('X-Order-Token', orderSecretToken);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.status).toBe('completed');
    expect(statusRes.body.data.hotspotLoginUrl).toBeNull();

    const ticketRes = await request(app)
      .get(`/api/v1/public/orders/${orderReference}/ticket`)
      .set('X-Order-Token', orderSecretToken);
    expect(ticketRes.status).toBe(200);
    expect(ticketRes.body.data.ready).toBe(true);
    expect(ticketRes.body.data.ticket.code).toMatch(/^ONL-/);
    expect(ticketRes.body.data.ticket.password).toBeTruthy();

    // Aucune URL inventée (pas de http://tikwifi.login/login en l'absence de link-login-only)
    expect(ticketRes.body.data.ticket.hotspotLoginUrl).toBeNull();
    expect(ticketRes.body.data.ticket.hotspotLoginForm).toBeNull();

    // Vérification du composant frontend PublicOrderStatusPage : présence de l'instruction directe et absence d'URL fixe en dur
    const orderStatusPageSource = fs.readFileSync(
      path.resolve(__dirname, '../../../frontend/src/pages/public/PublicOrderStatusPage.tsx'),
      'utf8'
    );
    expect(orderStatusPageSource).toContain('data-testid="direct-hotspot-instructions"');
    expect(orderStatusPageSource).not.toContain('http://tikwifi.login/login');
  });

  // =========================================================================
  // 8. ABSENCE D'IDENTIFIANTS DANS LES URLS ET PROTECTION DES DONNÉES INTERNES
  // =========================================================================
  it("8. Absence d'identifiants dans les URLs et aucune exposition d'adresses IP privées ou secrets MikroTik dans les API publiques", async () => {
    // 8.a. Assainissement strict de link-login-only (suppression query string, fragment, rejet user:pass@, rejet javascript:)
    expect(
      backendSanitizeHotspotLoginUrl(
        'http://10.5.50.1/login?username=admin&password=secret#frag'
      )
    ).toBe('http://10.5.50.1/login');
    expect(
      frontendSanitizeHotspotLoginUrl(
        'http://10.5.50.1/login?username=admin&password=secret#frag'
      )
    ).toBe('http://10.5.50.1/login');

    expect(backendSanitizeHotspotLoginUrl('http://user:pass@10.5.50.1/login')).toBeNull();
    expect(frontendSanitizeHotspotLoginUrl('http://user:pass@10.5.50.1/login')).toBeNull();
    expect(backendSanitizeHotspotLoginUrl('javascript:alert(1)')).toBeNull();
    expect(frontendSanitizeHotspotLoginUrl('javascript:alert(1)')).toBeNull();

    // 8.b. GET /api/v1/public/zones n'expose jamais d'adresse IP privée, port API ou credentials MikroTik
    const zonesRes = await request(app).get('/api/v1/public/zones');
    expect(zonesRes.status).toBe(200);
    const rawZonesJson = JSON.stringify(zonesRes.body);
    expect(rawZonesJson).not.toContain(routerCampus.ipAddress);
    expect(rawZonesJson).not.toContain(String(routerCampus.apiPort));
    expect(rawZonesJson).not.toContain(ROUTER_SECRET_PASSWORD);
    expect(rawZonesJson).not.toContain(encryptedCredentials);
    expect(rawZonesJson).not.toContain('routerIds');
  });

  // =========================================================================
  // 9. BLOCAGE SYSTÉMATIQUE DU SIMULATEUR DE PAIEMENT EN PRODUCTION
  // =========================================================================
  it('9. Bloque systématiquement /pay/simulate en production côté backend (403 Forbidden) et ne divulgue jamais la clé HMAC au navigateur', async () => {
    const createRes = await request(app)
      .post('/api/v1/public/orders')
      .send({
        planId: planStandard.id,
        zoneId: zoneCampus.id,
        phoneNumber: '+22890112233',
        idempotencyKey: generateIdempotencyKey('idem_prod_sim_block_0514a1'),
      });
    const { orderReference, orderSecretToken } = createRes.body.data;

    await request(app)
      .post(`/api/v1/public/orders/${orderReference}/pay`)
      .set('X-Order-Token', orderSecretToken)
      .send({});

    const prevEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';

      // Même si le frontend est mal configuré et tente d'appeler /pay/simulate, le middleware routeur bloque en 403
      const simRes = await request(app)
        .post(`/api/v1/public/orders/${orderReference}/pay/simulate`)
        .set('X-Order-Token', orderSecretToken)
        .send({ status: 'confirmed' });

      expect(simRes.status).toBe(403);
      expect(simRes.body.success).toBe(false);
      expect(simRes.body.error.code).toBe('FORBIDDEN');

      // La commande reste en payment_processing (non payée)
      const orderAfterAttempt = await orderRepo.findByReference(orderReference);
      expect(orderAfterAttempt?.status).toBe('payment_processing');
    } finally {
      process.env.NODE_ENV = prevEnv;
    }

    // Audit statique frontend : aucune présence de WEBHOOK_SECRET ou X-TikWiFi-Signature dans le code frontend
    const frontendPublicDir = path.resolve(__dirname, '../../../frontend/src/pages/public');
    const frontendServiceFile = path.resolve(
      __dirname,
      '../../../frontend/src/services/publicBuyService.ts'
    );
    const filesToInspect = [
      frontendServiceFile,
      ...fs.readdirSync(frontendPublicDir).map((f) => path.join(frontendPublicDir, f)),
    ];
    for (const file of filesToInspect) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toContain('X-TikWiFi-Signature');
      expect(content).not.toContain('PAYMENT_WEBHOOK_SECRET');
      expect(content).not.toContain(WEBHOOK_SECRET);
    }
  });
});

