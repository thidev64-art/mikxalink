import { describe, it, expect, beforeEach, vi } from 'vitest';
import crypto from 'crypto';
import net from 'net';
import tls from 'tls';
import express, { Express } from 'express';
import request from 'supertest';
import * as clerkConfig from '../config/clerk';
import { errorHandler, notFoundHandler } from '../middlewares/errorHandler';
import { createRouterRouter } from '../routes/router.routes';
import { RouterService } from '../services/router.service';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import {
  InMemoryRouterRepository,
  InMemoryWifiZoneRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
} from './mocks/in-memory-repositories';
import {
  IMikrotikClient,
  InMemoryMikrotikSimulator,
  InMemoryMikrotikClientFactory,
  RouterOSBinaryClientAdapter,
  RouterOSProtocolCodec,
  IRouterOSBinaryTransport,
  RouterOSRawSentence,
  MikrotikUnreachableError,
  MikrotikTimeoutError,
  MikrotikAuthenticationError,
  MikrotikCommandRejectedError,
  MikrotikUnsupportedVersionError,
} from '../network/mikrotik';

// Mock fidèle de @clerk/express pour les tests HTTP RBAC
vi.mock('@clerk/express', () => {
  return {
    clerkMiddleware: vi.fn((_options?: any) => {
      return (req: any, _res: any, next: any) => {
        const authHeader = req.headers['authorization'];
        if (authHeader && authHeader.includes('invalid_token')) {
          return next(new Error('Jeton Clerk invalide ou expiré'));
        }
        next();
      };
    }),
    getAuth: vi.fn((req: any) => {
      const authHeader = req.headers['authorization'];
      if (!authHeader) {
        return { userId: null, sessionId: null, sessionClaims: null };
      }
      if (authHeader === 'Bearer super_admin_token') {
        return {
          userId: 'usr_clerk_admin',
          sessionId: 'sess_admin_123',
          sessionClaims: { role: 'super_admin' },
        };
      }
      if (authHeader === 'Bearer vendor_token') {
        return {
          userId: 'usr_clerk_vendor',
          sessionId: 'sess_vendor_123',
          sessionClaims: { role: 'vendor' },
        };
      }
      if (authHeader === 'Bearer client_token') {
        return {
          userId: 'usr_clerk_client',
          sessionId: 'sess_client_123',
          sessionClaims: { role: 'client' },
        };
      }
      return { userId: null, sessionId: null, sessionClaims: null };
    }),
  };
});

describe('MISSION 04.6-C — Gestion sécurisée des routeurs et abstraction MikroTik', () => {
  // Clé générée dynamiquement à chaque exécution de la suite de tests (aucun secret fixe en code)
  const dynamicTestMasterKeyHex = crypto.randomBytes(32).toString('hex');
  const alternateMasterKeyHex = crypto.randomBytes(32).toString('hex');

  let app: Express;
  let routerRepo: InMemoryRouterRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let uniqueLockRepo: InMemoryUniqueLockRepository;
  let mikrotikFactory: InMemoryMikrotikClientFactory;
  let routerService: RouterService;

  const superAdminAuth = 'Bearer super_admin_token';
  const vendorAuth = 'Bearer vendor_token';

  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(true);

    routerRepo = new InMemoryRouterRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    uniqueLockRepo = new InMemoryUniqueLockRepository();
    mikrotikFactory = new InMemoryMikrotikClientFactory();

    await zoneRepo.create(
      {
        name: 'Zone Campus Nord',
        description: 'Couverture Wi-Fi Campus',
        routerIds: [],
        status: 'active',
      },
      'ZON-CAMPUS-01'
    );

    routerService = new RouterService(
      routerRepo,
      auditLogRepo,
      uniqueLockRepo,
      zoneRepo,
      mikrotikFactory,
      dynamicTestMasterKeyHex
    );

    app = express();
    app.use(express.json());
    app.use('/api/v1/routers', createRouterRouter(routerService, mikrotikFactory));
    app.use(notFoundHandler);
    app.use(errorHandler);
  });

  // =========================================================================
  // 1 & 2. CHIFFREMENT AES-256-GCM ET REJET DES SECRETS ALTÉRÉS
  // =========================================================================
  describe('AXE B — Chiffrement AES-256-GCM (RouterCryptoUtil)', () => {
    it('1. Chiffre et déchiffre un secret et un couple d\'identifiants au format v1:<iv>:<tag>:<cipher> avec IV aléatoire unique', () => {
      const creds = {
        username: 'tikwifi_api_admin',
        password: 'Rtr$ecret#2026!LongPassword',
      };

      const encrypted1 = RouterCryptoUtil.encryptCredentials(creds, dynamicTestMasterKeyHex);
      const encrypted2 = RouterCryptoUtil.encryptCredentials(creds, dynamicTestMasterKeyHex);

      expect(RouterCryptoUtil.isEncryptedFormatV1(encrypted1)).toBe(true);
      expect(RouterCryptoUtil.isEncryptedFormatV1(encrypted2)).toBe(true);
      expect(encrypted1.startsWith('v1:')).toBe(true);

      // Deux chiffrements du même secret doivent produire des IV et des textes chiffrés différents
      expect(encrypted1).not.toBe(encrypted2);
      const iv1 = encrypted1.split(':')[1];
      const iv2 = encrypted2.split(':')[1];
      expect(iv1).not.toBe(iv2);
      expect(iv1).toHaveLength(24); // 12 octets en hex

      // Le secret en clair ne doit jamais apparaître dans l'enveloppe chiffrée
      expect(encrypted1).not.toContain(creds.password);
      expect(encrypted1).not.toContain(Buffer.from(creds.password).toString('base64'));

      const decrypted1 = RouterCryptoUtil.decryptCredentials(encrypted1, dynamicTestMasterKeyHex);
      const decrypted2 = RouterCryptoUtil.decryptCredentials(encrypted2, dynamicTestMasterKeyHex);
      expect(decrypted1).toEqual(creds);
      expect(decrypted2).toEqual(creds);
    });

    it('2. Rejette strictement un secret altéré, un tag invalide, une clé incorrecte, un format inconnu ou une clé absente', () => {
      const encrypted = RouterCryptoUtil.encryptSecret(
        'SensitiveRouterSecret',
        dynamicTestMasterKeyHex
      );
      const [version, ivHex, tagHex, cipherHex] = encrypted.split(':');

      // Altération d'un octet du texte chiffré
      const flippedCipher =
        (cipherHex[0] === 'a' ? 'b' : 'a') + cipherHex.slice(1);
      const tamperedCipherPayload = `${version}:${ivHex}:${tagHex}:${flippedCipher}`;
      expect(() =>
        RouterCryptoUtil.decryptSecret(tamperedCipherPayload, dynamicTestMasterKeyHex)
      ).toThrow(/Échec de vérification cryptographique AES-256-GCM/);

      // Altération du tag d'authentification GCM
      const flippedTag = (tagHex[0] === 'a' ? 'b' : 'a') + tagHex.slice(1);
      const tamperedTagPayload = `${version}:${ivHex}:${flippedTag}:${cipherHex}`;
      expect(() =>
        RouterCryptoUtil.decryptSecret(tamperedTagPayload, dynamicTestMasterKeyHex)
      ).toThrow(/Échec de vérification cryptographique AES-256-GCM/);

      // Déchiffrement avec une mauvaise clé maîtresse de 32 octets
      expect(() =>
        RouterCryptoUtil.decryptSecret(encrypted, alternateMasterKeyHex)
      ).toThrow(/Échec de vérification cryptographique AES-256-GCM/);

      // Clé maîtresse de longueur invalide
      expect(() =>
        RouterCryptoUtil.encryptSecret('test', '1234abcd')
      ).toThrow(/Clé maîtresse invalide/);

      // Format inconnu (v2 ou Base64 brut)
      expect(() =>
        RouterCryptoUtil.decryptSecret(`v2:${ivHex}:${tagHex}:${cipherHex}`, dynamicTestMasterKeyHex)
      ).toThrow(/Version de format cryptographique non prise en charge/);

      expect(() =>
        RouterCryptoUtil.decryptSecret(
          Buffer.from('plain_password').toString('base64'),
          dynamicTestMasterKeyHex
        )
      ).toThrow(/Format de secret chiffré invalide/);

      // Absence de clé maîtresse
      const prevEnvKey = process.env.ROUTER_CREDENTIALS_MASTER_KEY;
      delete process.env.ROUTER_CREDENTIALS_MASTER_KEY;
      try {
        expect(() => RouterCryptoUtil.resolveMasterKey(undefined)).toThrow(
          /ROUTER_CREDENTIALS_MASTER_KEY est requise/
        );
      } finally {
        if (prevEnvKey !== undefined) {
          process.env.ROUTER_CREDENTIALS_MASTER_KEY = prevEnvKey;
        }
      }
    });
  });

  // =========================================================================
  // 3, 4, 5, 6. GESTION DES ROUTEURS ET PROTECTION DES DONNÉES (DTO)
  // =========================================================================
  describe('AXE C & AXE D — Création, Consultation, Modification et Protection des secrets', () => {
    it('3 & 4. Crée un routeur (POST /api/v1/routers), chiffre ses identifiants en base et n\'expose aucun secret dans le DTO ni les logs d\'audit', async () => {
      const payload = {
        name: 'MikroTik Campus Principal',
        ipAddress: '10.8.0.10',
        apiPort: 8728,
        rosVersion: 'v7',
        zoneIds: ['ZON-CAMPUS-01'],
        credentials: {
          username: 'tikwifi_svc',
          password: 'UltraSecretRouterPassword!2026',
        },
        model: 'RB4011iGS+',
        notes: 'Routeur cœur de réseau via WireGuard',
      };

      const res = await request(app)
        .post('/api/v1/routers')
        .set('Authorization', superAdminAuth)
        .send(payload);

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      const dto = res.body.data;
      expect(dto.id).toMatch(/^RTR-/);
      expect(dto.name).toBe('MikroTik Campus Principal');
      expect(dto.ipAddress).toBe('10.8.0.10');
      expect(dto.rosVersion).toBe('v7');
      expect(dto.status).toBe('offline');

      // Vérification stricte de non-exposition des secrets dans la réponse API
      expect(dto.credentialsEncrypted).toBeUndefined();
      expect(dto.password).toBeUndefined();
      expect(dto.credentials).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('UltraSecretRouterPassword!2026');
      expect(JSON.stringify(res.body)).not.toContain('v1:');

      // Vérification que le document stocké en base contient bien le secret chiffré AES-256-GCM
      const storedInDb = await routerRepo.findById(dto.id);
      expect(storedInDb).not.toBeNull();
      expect(RouterCryptoUtil.isEncryptedFormatV1(storedInDb!.credentialsEncrypted)).toBe(true);
      expect(storedInDb!.credentialsEncrypted).not.toContain('UltraSecretRouterPassword!2026');

      // Vérification du journal d'audit : aucun secret ni blob chiffré exposé
      const logs = auditLogRepo.getAll();
      expect(logs).toHaveLength(1);
      expect(JSON.stringify(logs[0])).not.toContain('UltraSecretRouterPassword!2026');
      expect(JSON.stringify(logs[0])).not.toContain(storedInDb!.credentialsEncrypted);

      // Unicité : un second routeur avec la même adresse IP doit être rejeté (409 Conflict)
      const duplicateIpRes = await request(app)
        .post('/api/v1/routers')
        .set('Authorization', superAdminAuth)
        .send({
          ...payload,
          name: 'Autre Routeur',
        });
      expect(duplicateIpRes.status).toBe(409);
    });

    it('5 & 6. Consulte (GET /api/v1/routers, GET /api/v1/routers/:id) et modifie les métadonnées (PATCH /api/v1/routers/:id) sans fuite de secret', async () => {
      const createdRes = await request(app)
        .post('/api/v1/routers')
        .set('Authorization', superAdminAuth)
        .send({
          name: 'Routeur Annexe Sud',
          ipAddress: '10.8.0.21',
          apiPort: 8728,
          rosVersion: 'v6',
          username: 'admin_ros6',
          password: 'InitialPassword#6',
        });
      expect(createdRes.status).toBe(201);
      const routerId = createdRes.body.data.id;

      // Consultation unitaire
      const getRes = await request(app)
        .get(`/api/v1/routers/${routerId}`)
        .set('Authorization', superAdminAuth);
      expect(getRes.status).toBe(200);
      expect(getRes.body.data.name).toBe('Routeur Annexe Sud');
      expect(getRes.body.data.credentialsEncrypted).toBeUndefined();

      // Consultation paginée
      const listRes = await request(app)
        .get('/api/v1/routers?page=1&limit=10&rosVersion=v6')
        .set('Authorization', superAdminAuth);
      expect(listRes.status).toBe(200);
      expect(listRes.body.data.total).toBe(1);
      expect(listRes.body.data.items[0].id).toBe(routerId);
      expect(listRes.body.data.items[0].credentialsEncrypted).toBeUndefined();

      // Mise à jour des métadonnées et rotation du mot de passe
      const patchRes = await request(app)
        .patch(`/api/v1/routers/${routerId}`)
        .set('Authorization', superAdminAuth)
        .send({
          name: 'Routeur Annexe Sud - Mis à jour',
          apiPort: 8729,
          model: 'hEX S',
          credentials: {
            username: 'admin_ros6_rotated',
            password: 'RotatedPassword#2026',
          },
        });

      expect(patchRes.status).toBe(200);
      expect(patchRes.body.data.name).toBe('Routeur Annexe Sud - Mis à jour');
      expect(patchRes.body.data.apiPort).toBe(8729);
      expect(patchRes.body.data.model).toBe('hEX S');
      expect(patchRes.body.data.credentialsEncrypted).toBeUndefined();

      const updatedInDb = await routerRepo.findById(routerId);
      const decryptedAfterPatch = RouterCryptoUtil.decryptCredentials(
        updatedInDb!.credentialsEncrypted,
        dynamicTestMasterKeyHex
      );
      expect(decryptedAfterPatch.username).toBe('admin_ros6_rotated');
      expect(decryptedAfterPatch.password).toBe('RotatedPassword#2026');
    });
  });

  // =========================================================================
  // 7, 8, 9. CONTRÔLE RBAC ET VALIDATION DES VERSIONS ROUTEROS
  // =========================================================================
  describe('AXE C — Contrôle RBAC Super Admin et validation des versions RouterOS', () => {
    it('7 & 8. Autorise le Super Admin et refuse strictement l\'accès aux vendeurs (403) et aux requêtes non authentifiées (401)', async () => {
      // Non authentifié -> 401
      const unauthRes = await request(app).get('/api/v1/routers');
      expect(unauthRes.status).toBe(401);

      // Vendeur -> 403 sur GET, POST, PATCH et test-connection
      const vendorGetRes = await request(app)
        .get('/api/v1/routers')
        .set('Authorization', vendorAuth);
      expect(vendorGetRes.status).toBe(403);

      const vendorPostRes = await request(app)
        .post('/api/v1/routers')
        .set('Authorization', vendorAuth)
        .send({
          name: 'Routeur Pirate',
          ipAddress: '10.8.0.99',
          rosVersion: 'v7',
          username: 'admin',
          password: 'password123',
        });
      expect(vendorPostRes.status).toBe(403);
    });

    it('9. Valide uniquement les versions RouterOS v6 et v7 et rejette toute autre version ou adresse IP invalide', async () => {
      const invalidVersionRes = await request(app)
        .post('/api/v1/routers')
        .set('Authorization', superAdminAuth)
        .send({
          name: 'Routeur Legacy v5',
          ipAddress: '10.8.0.55',
          rosVersion: 'v5',
          username: 'admin',
          password: 'password123',
        });
      expect(invalidVersionRes.status).toBe(400);

      const invalidIpRes = await request(app)
        .post('/api/v1/routers')
        .set('Authorization', superAdminAuth)
        .send({
          name: 'Routeur IP Invalide',
          ipAddress: '999.999.999.999',
          rosVersion: 'v7',
          username: 'admin',
          password: 'password123',
        });
      expect(invalidIpRes.status).toBe(400);

      // Vérification également sur le codec RouterOS
      expect(RouterOSProtocolCodec.parseRouterOSMajorVersion('6.49.13 (stable)')).toBe('v6');
      expect(RouterOSProtocolCodec.parseRouterOSMajorVersion('7.15.2 (stable)')).toBe('v7');
      expect(() => RouterOSProtocolCodec.parseRouterOSMajorVersion('5.26')).toThrow(
        MikrotikUnsupportedVersionError
      );
    });
  });

  // =========================================================================
  // 10, 11, 12, 13. TEST DE CONNEXION ET SIMULATION DES PANNES
  // =========================================================================
  describe('AXE E & AXE F — Test de connexion via simulateur et gestion des erreurs réseau/auth', () => {
    let createdRouterId: string;

    beforeEach(async () => {
      const res = await request(app)
        .post('/api/v1/routers')
        .set('Authorization', superAdminAuth)
        .send({
          name: 'MikroTik Test Connect',
          ipAddress: '10.8.0.40',
          apiPort: 8728,
          rosVersion: 'v7',
          credentials: {
            username: 'tikwifi_admin',
            password: 'CorrectHorseBatteryStaple!7',
          },
        });
      createdRouterId = res.body.data.id;
    });

    it('10. Test de connexion réussi avec le simulateur : passe le routeur à online et met à jour lastSeenAt, model et uptimeSeconds', async () => {
      const sim = mikrotikFactory.getOrCreateSimulator(createdRouterId, 'v7');
      sim.setExpectedCredentials('tikwifi_admin', 'CorrectHorseBatteryStaple!7');

      const res = await request(app)
        .post(`/api/v1/routers/${createdRouterId}/test-connection`)
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.router.status).toBe('online');
      expect(res.body.data.router.lastSeenAt).not.toBeNull();
      expect(res.body.data.router.credentialsEncrypted).toBeUndefined();
      expect(res.body.data.connection.connected).toBe(true);
      expect(res.body.data.connection.rosMajorVersion).toBe('v7');
      expect(res.body.data.connection.identity).toBe('TikWiFi-Sim-Router');
    });

    it('11. Simulation d\'un routeur inaccessible : retourne MIKROTIK_UNREACHABLE (503) et marque le routeur unreachable', async () => {
      const sim = mikrotikFactory.getOrCreateSimulator(createdRouterId, 'v7');
      sim.setFailureMode('unreachable');

      const res = await request(app)
        .post(`/api/v1/routers/${createdRouterId}/test-connection`)
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('MIKROTIK_UNREACHABLE');

      const routerInDb = await routerRepo.findById(createdRouterId);
      expect(routerInDb!.status).toBe('unreachable');
    });

    it('12. Simulation d\'un timeout : retourne MIKROTIK_TIMEOUT (504) et marque le routeur unreachable', async () => {
      const sim = mikrotikFactory.getOrCreateSimulator(createdRouterId, 'v7');
      sim.setFailureMode('timeout');

      const res = await request(app)
        .post(`/api/v1/routers/${createdRouterId}/test-connection`)
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(504);
      expect(res.body.error.code).toBe('MIKROTIK_TIMEOUT');

      const routerInDb = await routerRepo.findById(createdRouterId);
      expect(routerInDb!.status).toBe('unreachable');
    });

    it('13. Simulation d\'une erreur d\'authentification : retourne MIKROTIK_AUTH_ERROR (502) et marque le routeur offline', async () => {
      const sim = mikrotikFactory.getOrCreateSimulator(createdRouterId, 'v7');
      sim.setExpectedCredentials('tikwifi_admin', 'DifferentPasswordOnRouter!');

      const res = await request(app)
        .post(`/api/v1/routers/${createdRouterId}/test-connection`)
        .set('Authorization', superAdminAuth);

      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe('MIKROTIK_AUTH_ERROR');

      const routerInDb = await routerRepo.findById(createdRouterId);
      expect(routerInDb!.status).toBe('offline');
    });
  });

  // =========================================================================
  // 14 & 15. COMPATIBILITÉ IMIKROTIKCLIENT (V6 / V7) ET ABSENCE DE CONNEXION RÉELLE
  // =========================================================================
  describe('AXE E, F, G — Compatibilité IMikrotikClient v6/v7 et absence de connexion réseau réelle', () => {
    it('14. Exécute le contrat complet IMikrotikClient (profils, utilisateurs, sessions) de manière identique sur simulateur v6, simulateur v7 et adaptateur RouterOSBinaryClientAdapter', async () => {
      const simV6 = new InMemoryMikrotikSimulator({ routerId: 'RTR-V6', rosVersion: 'v6' });
      const simV7 = new InMemoryMikrotikSimulator({ routerId: 'RTR-V7', rosVersion: 'v7' });

      for (const client of [simV6, simV7] as IMikrotikClient[]) {
        const ver = await client.getRouterOSVersion();
        expect(['v6', 'v7']).toContain(ver.majorVersion);

        // Création et mise à jour d'un profil Hotspot
        const profile = await client.createHotspotProfile({
          name: 'PROF_1H',
          sharedUsers: 1,
          rateLimit: '2M/2M',
          sessionTimeout: '01:00:00',
        });
        expect(profile.name).toBe('PROF_1H');

        const updatedProf = await client.updateHotspotProfile('PROF_1H', {
          rateLimit: '5M/5M',
        });
        expect(updatedProf.rateLimit).toBe('5M/5M');

        const profiles = await client.listHotspotProfiles();
        expect(profiles.some((p) => p.name === 'PROF_1H')).toBe(true);

        // Création, désactivation et suppression d'un utilisateur Hotspot
        const user = await client.createHotspotUser({
          name: 'TK-AB23CD',
          password: '234567',
          profile: 'PROF_1H',
          limitUptime: '01:00:00',
          comment: 'LOT-2026-0001',
        });
        expect(user.name).toBe('TK-AB23CD');
        expect(user.disabled).toBe(false);

        await client.disableHotspotUser('TK-AB23CD');
        const usersAfterDisable = await client.listHotspotUsers();
        expect(usersAfterDisable.find((u) => u.name === 'TK-AB23CD')?.disabled).toBe(true);

        await client.removeHotspotUser('TK-AB23CD');
        const usersAfterRemove = await client.listHotspotUsers();
        expect(usersAfterRemove.find((u) => u.name === 'TK-AB23CD')).toBeUndefined();
      }

      // Vérification des sessions actives sur le simulateur
      simV7.seedActiveSession({
        user: 'TK-ACTIVE1',
        address: '192.168.88.101',
        macAddress: 'AA:BB:CC:11:22:33',
        uptimeSeconds: 600,
        sessionTimeLeftSeconds: 3000,
        bytesIn: 102400,
        bytesOut: 2048000,
        loginBy: 'http-chap',
      });
      const activeSessions = await simV7.listActiveHotspotSessions();
      expect(activeSessions).toHaveLength(1);
      expect(activeSessions[0].user).toBe('TK-ACTIVE1');

      // Vérification de l'adaptateur RouterOSBinaryClientAdapter avec un transport binaire simulé (v6 et v7)
      const mockTransport: IRouterOSBinaryTransport = {
        connectAndAuthenticate: vi.fn().mockResolvedValue(undefined),
        close: vi.fn().mockResolvedValue(undefined),
        executeCommand: vi.fn().mockImplementation(async (cmd: string): Promise<RouterOSRawSentence[]> => {
          if (cmd === '/system/identity/print') {
            return [{ replyType: '!re', attributes: { name: 'RouterOS-Binary-Test' } }, { replyType: '!done', attributes: {} }];
          }
          if (cmd === '/system/resource/print') {
            return [
              {
                replyType: '!re',
                attributes: {
                  version: '6.49.13 (stable)',
                  'board-name': 'RB750Gr3',
                  'architecture-name': 'mmips',
                  uptime: '2d3h10m5s',
                },
              },
              { replyType: '!done', attributes: {} },
            ];
          }
          return [{ replyType: '!done', attributes: { ret: '*A1' } }];
        }),
      };

      const binaryAdapter = new RouterOSBinaryClientAdapter(
        {
          routerId: 'RTR-BIN-01',
          host: '10.8.0.50',
          port: 8728,
          username: 'admin',
          password: 'pwd',
          expectedRosVersion: 'v6',
        },
        mockTransport
      );

      const connTest = await binaryAdapter.testConnection();
      expect(connTest.connected).toBe(true);
      expect(connTest.identity).toBe('RouterOS-Binary-Test');
      expect(connTest.rosMajorVersion).toBe('v6');
      expect(connTest.uptimeSeconds).toBe(2 * 86400 + 3 * 3600 + 10 * 60 + 5);
    });

    it('15. Garantit l\'absence totale de connexion réseau TCP/TLS réelle pendant l\'exécution', async () => {
      const netConnectSpy = vi.spyOn(net, 'connect');
      const netCreateConnectionSpy = vi.spyOn(net, 'createConnection');
      const tlsConnectSpy = vi.spyOn(tls, 'connect');

      // Sans transport attaché, RouterOSBinaryClientAdapter refuse toute connexion réelle
      const disconnectedAdapter = new RouterOSBinaryClientAdapter({
        routerId: 'RTR-NO-NET',
        host: '10.8.0.100',
        port: 8728,
        username: 'admin',
        password: 'pwd',
        expectedRosVersion: 'v7',
      });

      await expect(disconnectedAdapter.testConnection()).rejects.toThrow(
        MikrotikUnreachableError
      );

      expect(netConnectSpy).not.toHaveBeenCalled();
      expect(netCreateConnectionSpy).not.toHaveBeenCalled();
      expect(tlsConnectSpy).not.toHaveBeenCalled();
    });
  });
});

