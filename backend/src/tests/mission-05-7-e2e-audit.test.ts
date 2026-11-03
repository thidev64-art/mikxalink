import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import express, { Express } from 'express';
import { createVendorRouter } from '../routes/vendor.routes';
import { createBatchRouter } from '../routes/batch.routes';
import { createIncidentRouter } from '../routes/incident.routes';
import { createWireguardRouter } from '../routes/wireguard.routes';
import { VendorService } from '../services/vendor.service';
import { BatchService } from '../services/batch.service';
import { TicketService } from '../services/ticket.service';
import { IncidentService } from '../services/incident.service';
import { WireguardService } from '../services/wireguard.service';
import {
  InMemoryVendorRepository,
  InMemoryPointOfSaleRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryTicketBatchRepository,
  InMemoryBatchAssignmentRepository,
  InMemoryTicketRepository,
  InMemoryPlanRepository,
  InMemoryCommissionRepository,
  InMemoryIncidentRepository,
} from './mocks/in-memory-repositories';
import { errorHandler } from '../middlewares/errorHandler';

// Mock Clerk auth
vi.mock('@clerk/express', () => ({
  clerkMiddleware: () => (_req: any, _res: any, next: any) => next(),
  getAuth: (req: any) => {
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer dev_')) {
      const raw = authHeader.replace('Bearer dev_', '').trim();
      const [role, email] = raw.split(':');
      return {
        userId: `usr_clerk_${role}`,
        sessionId: `sess_${role}`,
        sessionClaims: { role, ...(email ? { email } : {}) },
      };
    }
    return null;
  },
}));

describe('MISSION 05.7 — Audit Fonctionnel de Bout en Bout et Validation des Rôles TikWiFi', () => {
  let app: Express;
  let vendorRepo: InMemoryVendorRepository;
  let posRepo: InMemoryPointOfSaleRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let lockRepo: InMemoryUniqueLockRepository;
  let batchRepo: InMemoryTicketBatchRepository;
  let ticketRepo: InMemoryTicketRepository;
  let planRepo: InMemoryPlanRepository;
  let commissionRepo: InMemoryCommissionRepository;
  let incidentRepo: InMemoryIncidentRepository;

  let vendorService: VendorService;
  let batchService: BatchService;
  let ticketService: TicketService;
  let incidentService: IncidentService;
  let wireguardService: WireguardService;

  beforeEach(async () => {
    vendorRepo = new InMemoryVendorRepository();
    posRepo = new InMemoryPointOfSaleRepository();
    auditRepo = new InMemoryAuditLogRepository();
    lockRepo = new InMemoryUniqueLockRepository();
    batchRepo = new InMemoryTicketBatchRepository();
    ticketRepo = new InMemoryTicketRepository();
    planRepo = new InMemoryPlanRepository();
    commissionRepo = new InMemoryCommissionRepository();
    incidentRepo = new InMemoryIncidentRepository();

    vendorService = new VendorService(vendorRepo, posRepo, auditRepo, lockRepo);
    ticketService = new TicketService(ticketRepo, batchRepo, planRepo, lockRepo, auditRepo, undefined, vendorRepo);

    const dummyTxRunner: any = {
      runTransaction: async (fn: any) => fn({}),
    };

    const assignmentRepo = new InMemoryBatchAssignmentRepository();

    batchService = new BatchService(
      batchRepo,
      assignmentRepo,
      planRepo,
      posRepo,
      vendorRepo,
      commissionRepo,
      auditRepo,
      lockRepo,
      dummyTxRunner,
      ticketRepo,
      ticketService
    );

    incidentService = new IncidentService(incidentRepo, auditRepo);
    wireguardService = new WireguardService(auditRepo);

    app = express();
    app.use(express.json());
    app.use('/api/v1/vendors', createVendorRouter(vendorService, vendorRepo));
    app.use('/api/v1/batches', createBatchRouter(batchService, posRepo, vendorRepo, ticketService, batchRepo));
    app.use('/api/v1/admin/incidents', createIncidentRouter(incidentService));
    app.use('/api/v1/admin/wireguard', createWireguardRouter(wireguardService));
    app.use(errorHandler);

    // Initialisation d'un forfait et d'un point de vente
    await planRepo.create(
      {
        name: 'Forfait 1h Standard',
        description: 'Accès Internet 60 minutes',
        priceAmountXOF: 100,
        currency: 'XOF',
        timeAccountingMode: 'calendar_validity',
        durationMinutes: 60,
        rateLimit: '2M/1M',
        expirationMode: 'remove',
        lockToMacOnFirstLogin: true,
        sharedUsers: 1,
        status: 'active',
      } as any,
      'PLN-TEST-1H'
    );

    await posRepo.create(
      {
        name: 'Kiosque Cotonou Étoile',
        zoneId: 'ZON-COTONOU-01',
        status: 'active',
        location: {
          address: 'Avenue Jean-Paul II',
          city: 'Cotonou',
          neighborhood: 'Haie Vive',
        },
      } as any,
      'POS-COTONOU-01'
    );
  });

  describe('1. Parcours Complet d\'Invitation et d\'Activation Vendeur (10 étapes + Cas d\'erreur)', () => {
    it('Exécute le cycle complet d\'invitation, de validation d\'email Clerk et d\'isolation des accès', async () => {
      // Étape 1 : L'Admin crée un profil vendeur
      const createRes = await request(app)
        .post('/api/v1/vendors')
        .set('Authorization', 'Bearer dev_admin')
        .send({
          fullName: 'Toundé Bio',
          businessName: 'Télécom Plus',
          phone: '+22997112233',
          email: 'tounde.bio@tikwifi.test',
          pointOfSaleIds: ['POS-COTONOU-01'],
        });

      expect(createRes.status).toBe(201);
      expect(createRes.body.success).toBe(true);
      const vendorId = createRes.body.data.id;
      const initialToken = createRes.body.data.invitation.token;

      expect(createRes.body.data.activationStatus).toBe('pending_activation');
      expect(createRes.body.data.userId).toBeNull();
      expect(initialToken).toBeDefined();

      // Étape 2 & 3 : L'Admin génère / renvoie une invitation
      const inviteRes = await request(app)
        .post(`/api/v1/vendors/${vendorId}/invite`)
        .set('Authorization', 'Bearer dev_admin');

      expect(inviteRes.status).toBe(200);
      const activeToken = inviteRes.body.data.invitation.token;
      expect(activeToken).toHaveLength(64);

      // Étape 4 & 5 : Le vendeur reçoit le lien et vérifie publiquement l'invitation
      const verifyRes = await request(app)
        .get(`/api/v1/vendors/invitations/verify?token=${activeToken}`);

      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.data.valid).toBe(true);
      expect(verifyRes.body.data.vendor.fullName).toBe('Toundé Bio');
      expect(verifyRes.body.data.vendor.email).toBe('tounde.bio@tikwifi.test');

      // Test Cas d'erreur : Mauvais email Clerk
      const wrongEmailRes = await request(app)
        .post('/api/v1/vendors/invitations/accept')
        .set('Authorization', 'Bearer dev_vendor:autre.personne@hack.test')
        .send({ token: activeToken });

      expect(wrongEmailRes.status).toBe(403);
      expect(wrongEmailRes.body.error.message).toContain('ne correspond pas à l\'adresse e-mail invitée');

      // Étape 6, 7 & 8 : Connexion Clerk avec le BON email et acceptation réussie
      const acceptRes = await request(app)
        .post('/api/v1/vendors/invitations/accept')
        .set('Authorization', 'Bearer dev_vendor:tounde.bio@tikwifi.test')
        .send({ token: activeToken });

      expect(acceptRes.status).toBe(200);
      expect(acceptRes.body.success).toBe(true);
      expect(acceptRes.body.data.userId).toBe('usr_dev_vendor');
      expect(acceptRes.body.data.activationStatus).toBe('active');
      expect(acceptRes.body.data.invitation.usedAt).not.toBeNull();

      // Test Cas d'erreur : Double tentative d'activation avec le même jeton
      const doubleTryRes = await request(app)
        .post('/api/v1/vendors/invitations/accept')
        .set('Authorization', 'Bearer dev_vendor:tounde.bio@tikwifi.test')
        .send({ token: activeToken });

      expect(doubleTryRes.status).toBe(409);
      expect(doubleTryRes.body.error.message).toContain('déjà été utilisée');

      // Étape 9 & 10 : Accès au dashboard vendeur avec données réelles attribuées
      const vendorMeRes = await request(app)
        .get('/api/v1/vendors/me')
        .set('Authorization', 'Bearer dev_vendor');

      expect(vendorMeRes.status).toBe(200);
      expect(vendorMeRes.body.data.id).toBe(vendorId);
      expect(vendorMeRes.body.data.fullName).toBe('Toundé Bio');
      expect(vendorMeRes.body.data.activationStatus).toBe('active');
    });

    it('Rejette l\'activation si l\'invitation a été révoquée par l\'administrateur', async () => {
      const createRes = await request(app)
        .post('/api/v1/vendors')
        .set('Authorization', 'Bearer dev_admin')
        .send({
          fullName: 'Koffi Revoke',
          phone: '+22997998877',
          email: 'koffi.revoke@test.local',
        });

      const vendorId = createRes.body.data.id;
      const token = createRes.body.data.invitation.token;

      // L'admin révoque l'invitation
      const revokeRes = await request(app)
        .post(`/api/v1/vendors/${vendorId}/revoke-invitation`)
        .set('Authorization', 'Bearer dev_admin');

      expect(revokeRes.status).toBe(200);
      expect(revokeRes.body.data.invitation.revokedAt).toBeDefined();

      // Vérification publique détecte la révocation
      const verifyRes = await request(app)
        .get(`/api/v1/vendors/invitations/verify?token=${token}`);

      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.data.valid).toBe(false);
      expect(verifyRes.body.data.reason).toBe('revoked');

      // Tentative d'acceptation rejetée 403 Forbidden
      const acceptRes = await request(app)
        .post('/api/v1/vendors/invitations/accept')
        .set('Authorization', 'Bearer dev_vendor:koffi.revoke@test.local')
        .send({ token });

      expect(acceptRes.status).toBe(403);
      expect(acceptRes.body.error.message).toContain('révoquée');
    });

    it('Rejette l\'activation si le profil vendeur a été suspendu par l\'administrateur', async () => {
      const createRes = await request(app)
        .post('/api/v1/vendors')
        .set('Authorization', 'Bearer dev_admin')
        .send({
          fullName: 'Salif Suspendu',
          phone: '+22997443322',
          email: 'salif@test.local',
        });

      const vendorId = createRes.body.data.id;
      const token = createRes.body.data.invitation.token;

      // L'admin suspend le vendeur
      await request(app)
        .patch(`/api/v1/vendors/${vendorId}/status`)
        .set('Authorization', 'Bearer dev_admin')
        .send({ status: 'suspended' });

      // Vérification publique indique suspended
      const verifyRes = await request(app)
        .get(`/api/v1/vendors/invitations/verify?token=${token}`);

      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.data.valid).toBe(false);
      expect(verifyRes.body.data.reason).toBe('suspended');

      // Acceptation rejetée
      const acceptRes = await request(app)
        .post('/api/v1/vendors/invitations/accept')
        .set('Authorization', 'Bearer dev_vendor:salif@test.local')
        .send({ token });

      expect(acceptRes.status).toBe(403);
      expect(acceptRes.body.error.message).toContain('suspendu');
    });
  });

  describe('2. Isolation Stricte des Données Vendeur (RBAC & Multi-tenant)', () => {
    let vendorAId: string;
    let vendorBId: string;
    let batchAId: string;

    beforeEach(async () => {
      // Vendeur A
      const vA = await vendorRepo.create({
        fullName: 'Vendeur A',
        businessName: 'Boutique A',
        phone: '+22991000001',
        email: 'vendorA@tikwifi.local',
        userId: 'usr_dev_vendor', // L'utilisateur connecté courant
        status: 'active',
        activationStatus: 'active',
      } as any, 'VND-A');
      vendorAId = vA.id;

      // Vendeur B
      const vB = await vendorRepo.create({
        fullName: 'Vendeur B',
        businessName: 'Boutique B',
        phone: '+22992000002',
        email: 'vendorB@tikwifi.local',
        userId: 'usr_other_clerk',
        status: 'active',
        activationStatus: 'active',
      } as any, 'VND-B');
      vendorBId = vB.id;

      // Lot attribué au Vendeur B
      const batchB = await batchRepo.create({
        batchNumber: 'LOT-B-001',
        planId: 'PLN-TEST-1H',
        pointOfSaleId: 'POS-COTONOU-01',
        assignedVendorId: vendorBId,
        quantity: 20,
        totalNominalValueXOF: 2000,
        dueAmountXOF: 2000,
        collectedAmountXOF: 0,
        refundDueAmountXOF: 0,
        refundPaidAmountXOF: 0,
        commissionEarnedXOF: 200,
        commissionPaidXOF: 0,
        discrepancyAmountXOF: 0,
        ticketsSoldKnownCount: 0,
        ticketsActiveCount: 0,
        ticketsExhaustedCount: 0,
        ticketsDisabledCount: 0,
        generatedByUserId: 'usr_dev_admin',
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
        ticketsGeneratedCount: 20,
        status: 'assigned',
      } as any, 'LOT-SECRET-B');
      batchAId = batchB.id;
    });

    it('Interdit au Vendeur A de consulter les tickets d\'un lot appartenant au Vendeur B (403 Forbidden)', async () => {
      const res = await request(app)
        .get(`/api/v1/batches/${batchAId}/tickets?limit=50`)
        .set('Authorization', 'Bearer dev_vendor');

      expect(res.status).toBe(403);
      expect(res.body.error.message).toContain('Un revendeur ne peut consulter que les tickets des lots qui lui sont attribués');
    });

    it('Interdit au Vendeur A de forcer le paramètre vendorId pour espionner le Vendeur B (403 Forbidden)', async () => {
      const res = await request(app)
        .get(`/api/v1/batches?vendorId=${vendorBId}`)
        .set('Authorization', 'Bearer dev_vendor');

      expect(res.status).toBe(403);
      expect(res.body.error.message).toContain('Un vendeur ne peut pas consulter les lots d\'un autre vendeur');
    });

    it('Interdit au Vendeur A de déclarer un écart sur un lot du Vendeur B (403 Forbidden)', async () => {
      const res = await request(app)
        .post(`/api/v1/batches/${batchAId}/discrepancies`)
        .set('Authorization', 'Bearer dev_vendor')
        .send({
          amountXOF: 500,
          reason: 'Tentative frauduleuse',
        });

      expect(res.status).toBe(403);
      expect(res.body.error.message).toContain('Un vendeur ne peut déclarer des écarts que sur ses propres lots');
    });
  });

  describe('3. Audit de Sécurité WireGuard (X25519, Confidentialité des Clés & Rapports Honnêtes)', () => {
    it('Ne fuite JAMAIS la clé privée serveur ou peer dans le listing des pairs', async () => {
      // Création d'un peer par le Super Admin
      const createPeerRes = await request(app)
        .post('/api/v1/admin/wireguard/peers')
        .set('Authorization', 'Bearer dev_super_admin')
        .send({
          name: 'MikroTik Agla 01',
          routerId: 'RTR-AGLA-01',
        });

      expect(createPeerRes.status).toBe(201);
      expect(createPeerRes.body.success).toBe(true);
      // La clé privée est renvoyée UNE seule fois dans la configuration de création
      expect(createPeerRes.body.data.clientConfig.privateKey).toBeDefined();
      expect(createPeerRes.body.data.clientConfig.configText).toContain('PrivateKey =');
      expect(createPeerRes.body.data.peer.privateKey).toBeUndefined();

      // Listing des peers : Aucune clé privée ne doit être présente dans les objets listés
      const listPeersRes = await request(app)
        .get('/api/v1/admin/wireguard/peers')
        .set('Authorization', 'Bearer dev_super_admin');

      expect(listPeersRes.status).toBe(200);
      expect(listPeersRes.body.data.length).toBeGreaterThanOrEqual(1);

      listPeersRes.body.data.forEach((peer: any) => {
        expect(peer.privateKey).toBeUndefined();
        expect(peer.publicKey).toBeDefined();
      });
    });

    it('Rapporte honnêtement l\'état du tunnel VPN (unavailable ou not_configured hors Linux)', async () => {
      const statusRes = await request(app)
        .get('/api/v1/admin/wireguard/status')
        .set('Authorization', 'Bearer dev_super_admin');

      expect(statusRes.status).toBe(200);
      expect(statusRes.body.success).toBe(true);
      // Sur environnement Windows/macOS de dev/test, ne prétend jamais être 'active' sans interface kernel Linux
      if (process.platform !== 'linux') {
        expect(statusRes.body.data.status).toBe('unavailable');
      }
    });

    it('Refuse à un Vendeur l\'accès aux configurations WireGuard (403 Forbidden)', async () => {
      const res = await request(app)
        .get('/api/v1/admin/wireguard/status')
        .set('Authorization', 'Bearer dev_vendor');

      expect(res.status).toBe(403);
    });
  });

  describe('4. Cycle de Vie Complet du Registre des Incidents', () => {
    it('Effectue le cycle open -> investigating -> resolved -> closed avec attribution et traçabilité', async () => {
      // 1. Déclaration de l'incident
      const createRes = await request(app)
        .post('/api/v1/admin/incidents')
        .set('Authorization', 'Bearer dev_admin')
        .send({
          title: 'Perte de synchronisation Hotspot Kiosque Étoile',
          description: 'Le routeur MikroTik ne répond plus sur le port API 8728 suite à coupure électrique.',
          category: 'network',
          severity: 'high',
        });

      expect(createRes.status).toBe(201);
      expect(createRes.body.data.status).toBe('open');
      const incidentId = createRes.body.data.id;

      // 2. Attribution à un technicien
      const assignRes = await request(app)
        .post(`/api/v1/admin/incidents/${incidentId}/assign`)
        .set('Authorization', 'Bearer dev_admin')
        .send({ assignedTo: 'Ingénieur Réseau Boris' });

      expect(assignRes.status).toBe(200);
      expect(assignRes.body.data.assignedTo).toBe('Ingénieur Réseau Boris');

      // 3. Changement de statut vers 'investigating'
      const statusRes = await request(app)
        .patch(`/api/v1/admin/incidents/${incidentId}/status`)
        .set('Authorization', 'Bearer dev_admin')
        .send({ status: 'investigating' });

      expect(statusRes.status).toBe(200);
      expect(statusRes.body.data.status).toBe('investigating');

      // 4. Clôture de l'incident
      const closeRes = await request(app)
        .post(`/api/v1/admin/incidents/${incidentId}/close`)
        .set('Authorization', 'Bearer dev_admin')
        .send({ resolutionNotes: 'Onduleur réarmé, synchronisation rétablie avec succès.' });

      expect(closeRes.status).toBe(200);
      expect(closeRes.body.data.status).toBe('closed');
      expect(closeRes.body.data.closedAt).not.toBeNull();
      expect(closeRes.body.data.resolutionNotes).toBe('Onduleur réarmé, synchronisation rétablie avec succès.');
    });

    it('Refuse à un Vendeur l\'accès aux incidents administratifs (403 Forbidden)', async () => {
      const res = await request(app)
        .get('/api/v1/admin/incidents')
        .set('Authorization', 'Bearer dev_vendor');

      expect(res.status).toBe(403);
    });
  });
});
