import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

vi.mock('@clerk/express', () => {
  return {
    clerkMiddleware: vi.fn(() => (req: any, _res: any, next: any) => next()),
    getAuth: vi.fn((req: any) => {
      const authHeader = req.headers['authorization'];
      if (!authHeader) {
        return { userId: null, sessionId: null, sessionClaims: null };
      }
      if (authHeader === 'Bearer admin_token') {
        return {
          userId: 'usr_clerk_admin',
          sessionId: 'sess_admin_123',
          sessionClaims: { role: 'admin' },
        };
      }
      if (authHeader === 'Bearer vendor_token') {
        return {
          userId: 'usr_clerk_vendor',
          sessionId: 'sess_vendor_123',
          sessionClaims: { role: 'vendor' },
        };
      }
      return { userId: null, sessionId: null, sessionClaims: null };
    }),
  };
});

import {
  InMemoryRouterRepository,
  InMemoryWifiZoneRepository,
  InMemoryAuditLogRepository,
} from './mocks/in-memory-repositories';
import { InMemoryHotspotPortalBackupRepository } from '../repositories/firestore/captive-portal-backup.repository';
import { InMemoryMikrotikClientFactory } from '../network/mikrotik';
import {
  CaptivePortalFileService,
  HotspotPortalFileStorage,
} from '../services/captive-portal-file.service';
import { createCaptivePortalRouter } from '../routes/captive-portal.routes';
import { errorHandler } from '../middlewares/errorHandler';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';

describe('MISSION 05.15-A — Moteur de gestion des fichiers Hotspot MikroTik', () => {
  let routerRepo: InMemoryRouterRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let backupRepo: InMemoryHotspotPortalBackupRepository;
  let mikrotikFactory: InMemoryMikrotikClientFactory;
  let tempStorageDir: string;
  let fileStorage: HotspotPortalFileStorage;
  let service: CaptivePortalFileService;
  let app: express.Express;

  const adminToken = 'Bearer admin_token';
  const vendorToken = 'Bearer vendor_token';

  beforeEach(async () => {
    process.env.ALLOW_DEV_BEARER_SHORTCUT = 'true';

    routerRepo = new InMemoryRouterRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    auditRepo = new InMemoryAuditLogRepository();
    backupRepo = new InMemoryHotspotPortalBackupRepository();
    mikrotikFactory = new InMemoryMikrotikClientFactory();

    tempStorageDir = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), 'tikwifi-0515a-portal-tests-')
    );
    fileStorage = new HotspotPortalFileStorage(tempStorageDir);

    service = new CaptivePortalFileService(
      routerRepo,
      zoneRepo,
      backupRepo,
      auditRepo,
      mikrotikFactory,
      undefined,
      tempStorageDir
    );

    app = express();
    app.use(express.json());
    app.use(
      '/api/v1/admin/captive-portals',
      createCaptivePortalRouter(service, mikrotikFactory, tempStorageDir)
    );
    app.use(errorHandler);
  });

  afterEach(async () => {
    if (tempStorageDir && fs.existsSync(tempStorageDir)) {
      await fs.promises.rm(tempStorageDir, { recursive: true, force: true });
    }
  });

  async function seedZoneAndRouter(options?: {
    zoneName?: string;
    routerName?: string;
    ipAddress?: string;
    routerOsVersion?: 'v6' | 'v7';
    reachable?: boolean;
    validCredentials?: boolean;
    hotspotDirectory?: string;
    seedDefaultFiles?: boolean;
  }) {
    const zone = await zoneRepo.create({
      name: options?.zoneName || 'Zone Principale Cotonou',
      description: 'Zone de test',
      routerIds: [],
      status: 'active',
    });

    const credentialsEncrypted = RouterCryptoUtil.encryptCredentials({
      username: 'tikwifi-api',
      password: 'SecretMikrotik2026!',
    });

    const router = await routerRepo.create({
      name: options?.routerName || 'MikroTik-RB951Ui-A',
      ipAddress: options?.ipAddress || '10.8.0.10',
      apiPort: 8728,
      rosVersion: options?.routerOsVersion || 'v6',
      status: 'online',
      lastSeenAt: new Date(),
      zoneIds: [zone.id],
      credentialsEncrypted,
      macAddress: 'D4:CA:6D:E8:12:34',
      model: 'RB951Ui-2HnD',
      uptimeSeconds: 3600,
      notes: null,
    });

    const sim = mikrotikFactory.getOrCreateSimulator(
      router.id,
      options?.routerOsVersion || 'v6'
    );
    (sim as any).state.identity = router.name;
    if (options?.reachable === false) {
      sim.setFailureMode('unreachable');
    } else if (options?.validCredentials === false) {
      sim.setFailureMode('auth_error');
    } else {
      sim.setFailureMode('none');
    }

    if (options?.hotspotDirectory) {
      sim.setHotspotDirectoryConfig({
        hotspotDirectory: options.hotspotDirectory,
        serverProfileName: 'hsprof-custom',
        hotspotServerName: 'hotspot-main',
        exists: options.seedDefaultFiles ?? true,
      });
      if (options.seedDefaultFiles) {
        sim.seedDefaultHotspotPortalFiles(options.hotspotDirectory);
      }
    }

    return { zone, router, sim };
  }

  it('Scénarios 1, 5, 6, 7, 8 : Routeur accessible, sous-dossiers, répertoire personnalisé et identification HTML (login.html), CSS, JS', async () => {
    const { router } = await seedZoneAndRouter({
      hotspotDirectory: 'flash/hotspot-custom',
      seedDefaultFiles: true,
    });

    const res = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files`)
      .set('Authorization', adminToken);

    expect(res.status).toBe(200);
    const data = res.body.data;

    // 1. Routeur accessible & identité
    expect(data.router.id).toBe(router.id);
    expect(data.router.identity).toBe(router.name);
    expect(data.router.rawVersion).toContain('6.49.13');

    // 5. Répertoire configuré dans le profil Hotspot (pas supposé 'hotspot' fixe) + sous-dossiers
    expect(data.hotspot.directory).toBe('flash/hotspot-custom');
    expect(data.hotspot.serverProfileName).toBe('hsprof-custom');
    expect(data.hotspot.exists).toBe(true);
    expect(data.summary.totalDirectories).toBeGreaterThanOrEqual(3); // css, js, img

    // 6. Fichier HTML & identification de login.html
    expect(data.hotspot.hasMainLoginFile).toBe(true);
    expect(data.hotspot.mainLoginFilePath).toBe('login.html');
    const loginEntry = data.entries.find((e: any) => e.relativePath === 'login.html');
    expect(loginEntry).toBeDefined();
    expect(loginEntry.isMainLoginFile).toBe(true);
    expect(loginEntry.category).toBe('html');

    // 7. Fichier CSS
    const cssEntry = data.entries.find((e: any) => e.relativePath === 'css/style.css');
    expect(cssEntry).toBeDefined();
    expect(cssEntry.category).toBe('css');
    expect(cssEntry.sizeBytes).toBeGreaterThan(0);

    // 8. Fichier JavaScript
    const jsEntry = data.entries.find((e: any) => e.relativePath === 'js/md5.js');
    expect(jsEntry).toBeDefined();
    expect(jsEntry.category).toBe('javascript');
    expect(jsEntry.isTextPreviewable).toBe(true);

    // Prévisualisation sécurisée de login.html, css/style.css et js/md5.js
    const previewHtml = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files/preview`)
      .query({ path: 'login.html' })
      .set('Authorization', adminToken);
    expect(previewHtml.status).toBe(200);
    expect(previewHtml.body.data.isMainLoginFile).toBe(true);
    expect(previewHtml.body.data.contentText).toContain('$(link-login-only)');

    const previewCss = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files/preview`)
      .query({ path: 'css/style.css' })
      .set('Authorization', adminToken);
    expect(previewCss.status).toBe(200);
    expect(previewCss.body.data.category).toBe('css');

    const previewJs = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files/preview`)
      .query({ path: 'js/md5.js' })
      .set('Authorization', adminToken);
    expect(previewJs.status).toBe(200);
    expect(previewJs.body.data.category).toBe('javascript');
  });

  it('Scénario 2 : Routeur MikroTik injoignable renvoie une erreur 503 claire sans exposer les secrets API', async () => {
    const { router } = await seedZoneAndRouter({ reachable: false });

    const res = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files`)
      .set('Authorization', adminToken);

    expect(res.status).toBe(503);
    expect(res.body.error.message).toMatch(/inaccessible|injoignable/i);
    expect(JSON.stringify(res.body)).not.toContain('SecretMikrotik2026!');
  });

  it('Scénario 3 : Authentification MikroTik incorrecte renvoie une erreur explicite sans fuite de mot de passe', async () => {
    const { router } = await seedZoneAndRouter({
      reachable: true,
      validCredentials: false,
    });

    const res = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files`)
      .set('Authorization', adminToken);

    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/Authentification refusée/i);
    expect(JSON.stringify(res.body)).not.toContain('SecretMikrotik2026!');
  });

  it('Scénario 4 : Répertoire Hotspot absent sur le MikroTik (signalé proprement en exploration et refusé à la récupération)', async () => {
    const { router } = await seedZoneAndRouter({
      hotspotDirectory: 'hotspot-inexistant',
      seedDefaultFiles: false,
    });

    const exploreRes = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files`)
      .set('Authorization', adminToken);

    expect(exploreRes.status).toBe(404);
    expect(exploreRes.body.error.message).toMatch(/introuvable/i);

    const retrieveRes = await request(app)
      .post(`/api/v1/admin/captive-portals/routers/${router.id}/retrieve`)
      .set('Authorization', adminToken);

    expect(retrieveRes.status).toBe(404);
    expect(retrieveRes.body.error.message).toMatch(/introuvable/i);
  });

  it('Scénario 9 : Fichier image binaire récupéré avec intégrité exacte octet par octet et empreinte SHA-256 identique', async () => {
    const { router, sim } = await seedZoneAndRouter();

    // Créer un binaire arbitraire avec des octets non-UTF8 (0x89, 0xFF, 0x00, 0xFE, etc.)
    const binaryPayload = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00, 0xfe, 0xc3, 0x28, 0xa0,
      0xa1, 0x00, 0x9f, 0x80, 0x7f, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const expectedSha256 = crypto.createHash('sha256').update(binaryPayload).digest('hex');

    sim.seedFile('hotspot/img/logo.png', binaryPayload);

    const retrieveRes = await request(app)
      .post(`/api/v1/admin/captive-portals/routers/${router.id}/retrieve`)
      .set('Authorization', adminToken);

    expect(retrieveRes.status).toBe(201);
    const backup = retrieveRes.body.data;
    const imgRecord = backup.files.find((f: any) => f.relativePath === 'img/logo.png');

    expect(imgRecord).toBeDefined();
    expect(imgRecord.status).toBe('saved');
    expect(imgRecord.sizeBytes).toBe(binaryPayload.length);
    expect(imgRecord.sha256).toBe(expectedSha256);

    // Vérifier le fichier réellement écrit sur le disque local de TikWiFi
    const storedBytes = await fileStorage.readBackupFile(
      router.id,
      backup.version,
      backup.id,
      'img/logo.png'
    );
    expect(Buffer.compare(storedBytes, binaryPayload)).toBe(0);
  });

  it('Scénario 10 : Fichier trop volumineux (limite API RouterOS v6 > 4095 octets signalée sans troncature silencieuse, et limite globale > 512 Ko refusée)', async () => {
    const { router, sim } = await seedZoneAndRouter({ routerOsVersion: 'v6' });

    // Ajouter un fichier de 6000 octets (> 4095 octets sous RouterOS v6)
    const largeBufferV6 = Buffer.alloc(6000, 'A');
    sim.seedFile('hotspot/img/banner-hd.png', largeBufferV6);

    const exploreRes = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files`)
      .set('Authorization', adminToken);

    expect(exploreRes.status).toBe(200);
    const bannerEntry = exploreRes.body.data.entries.find(
      (e: any) => e.relativePath === 'img/banner-hd.png'
    );
    expect(bannerEntry.apiRetrievable).toBe(false);
    expect(bannerEntry.apiLimitationReason).toMatch(/4095 octets/i);

    // La récupération du portail récupère les fichiers compatibles et marque banner-hd.png en 'skipped_api_limit'
    const retrieveRes = await request(app)
      .post(`/api/v1/admin/captive-portals/routers/${router.id}/retrieve`)
      .set('Authorization', adminToken);

    expect(retrieveRes.status).toBe(201);
    expect(retrieveRes.body.data.status).toBe('completed_with_warnings');
    expect(retrieveRes.body.data.filesSkippedCount).toBe(1);
    const skippedFile = retrieveRes.body.data.files.find(
      (f: any) => f.relativePath === 'img/banner-hd.png'
    );
    expect(skippedFile.status).toBe('skipped_api_limit');

    // Sous RouterOS v7, un fichier > 512 Ko est également refusé proprement
    const { router: routerV7, sim: simV7 } = await seedZoneAndRouter({
      routerName: 'MikroTik-v7',
      ipAddress: '10.8.0.17',
      routerOsVersion: 'v7',
    });
    simV7.seedFile('hotspot/huge.txt', Buffer.alloc(600 * 1024, 'B'));

    const previewHugeRes = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${routerV7.id}/files/preview`)
      .query({ path: 'huge.txt' })
      .set('Authorization', adminToken);

    expect(previewHugeRes.status).toBe(400);
    expect(previewHugeRes.body.error.message).toMatch(/dépasse la taille maximale/i);
  });

  it('Scénario 11 : Erreur de transfert / corruption d’intégrité détectée et rejetée', async () => {
    const { router, sim } = await seedZoneAndRouter();
    sim.setCorruptTransferForFile('hotspot/login.html');

    const retrieveRes = await request(app)
      .post(`/api/v1/admin/captive-portals/routers/${router.id}/retrieve`)
      .set('Authorization', adminToken);

    expect(retrieveRes.status).toBe(400);
    expect(retrieveRes.body.error.message).toMatch(/intégrité/i);

    // Vérifier que l'historique trace l'échec et ne présente pas la sauvegarde comme réussie
    const backups = await backupRepo.findByRouterId(router.id);
    expect(backups).toHaveLength(1);
    expect(backups[0].status).toBe('failed');
  });

  it('Scénario 12 : Interruption pendant la récupération (coupure après 2 fichiers -> nettoyage complet, jamais présenté comme complet)', async () => {
    const { router, sim } = await seedZoneAndRouter();
    // Interrompre la connexion après la lecture de 2 fichiers
    sim.setFailAfterFileReads(2);

    const retrieveRes = await request(app)
      .post(`/api/v1/admin/captive-portals/routers/${router.id}/retrieve`)
      .set('Authorization', adminToken);

    expect(retrieveRes.status).toBe(503);
    expect(retrieveRes.body.error.message).toMatch(/inaccessible/i);

    const backups = await backupRepo.findByRouterId(router.id);
    expect(backups).toHaveLength(1);
    expect(backups[0].status).toBe('failed');
    expect(backups[0].filesSavedCount).toBe(0);

    // Vérifier que le dossier partiel sur disque a été intégralement nettoyé
    const routerDir = path.join(tempStorageDir, router.id);
    if (fs.existsSync(routerDir)) {
      const remainingEntries = await fs.promises.readdir(routerDir);
      expect(remainingEntries).toHaveLength(0);
    }
  });

  it('Scénario 13 : Permissions insuffisantes (un vendeur ou un client non authentifié est refusé)', async () => {
    const { router } = await seedZoneAndRouter();

    const unauthRes = await request(app).get(
      `/api/v1/admin/captive-portals/routers/${router.id}/files`
    );
    expect(unauthRes.status).toBe(401);

    const vendorRes = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files`)
      .set('Authorization', vendorToken);
    expect(vendorRes.status).toBe(403);
  });

  it('Scénario 14 : Tentative d’accès à un fichier hors répertoire Hotspot autorisé ou fichier système RouterOS (.backup, .rsc, ../)', async () => {
    const { router, sim } = await seedZoneAndRouter();
    sim.seedFile('auto-before-reset.backup', '.backup file', Buffer.from('SECRET_BACKUP'));
    sim.seedFile('hotspot/export.rsc', 'script', Buffer.from('/ip hotspot user add'));

    const traversalPaths = [
      '../auto-before-reset.backup',
      '../../etc/passwd',
      '/auto-before-reset.backup',
      'css/../../secret.key',
      'export.rsc',
    ];

    for (const forbiddenPath of traversalPaths) {
      const res = await request(app)
        .get(`/api/v1/admin/captive-portals/routers/${router.id}/files/preview`)
        .query({ path: forbiddenPath })
        .set('Authorization', adminToken);

      expect(res.status).toBe(403);
    }
  });

  it('Scénario 15 : Plusieurs MikroTik indépendants et versions multiples (v1, v2) sans écrasement', async () => {
    const { router: routerA, sim: simA } = await seedZoneAndRouter({
      routerName: 'MikroTik-Zone-A',
      ipAddress: '10.8.0.21',
      hotspotDirectory: 'hotspot-a',
    });
    const { router: routerB, sim: simB } = await seedZoneAndRouter({
      routerName: 'MikroTik-Zone-B',
      ipAddress: '10.8.0.22',
      hotspotDirectory: 'hotspot-b',
    });

    simA.seedFile('hotspot-a/login.html', '<html><body>Portail A v1</body></html>');
    simB.seedFile('hotspot-b/login.html', '<html><body>Portail B v1</body></html>');

    // Sauvegarde v1 sur Routeur A
    const resA1 = await request(app)
      .post(`/api/v1/admin/captive-portals/routers/${routerA.id}/retrieve`)
      .set('Authorization', adminToken);
    expect(resA1.status).toBe(201);
    expect(resA1.body.data.version).toBe(1);

    // Sauvegarde v1 sur Routeur B
    const resB1 = await request(app)
      .post(`/api/v1/admin/captive-portals/routers/${routerB.id}/retrieve`)
      .set('Authorization', adminToken);
    expect(resB1.status).toBe(201);
    expect(resB1.body.data.version).toBe(1);

    // Simuler un changement sur le MikroTik A puis récupérer une v2 sur Routeur A
    simA.seedFile('hotspot-a/login.html', '<html><body>Portail A v2</body></html>');
    const resA2 = await request(app)
      .post(`/api/v1/admin/captive-portals/routers/${routerA.id}/retrieve`)
      .set('Authorization', adminToken);
    expect(resA2.status).toBe(201);
    expect(resA2.body.data.version).toBe(2);

    // Vérifier que la v1 de A contient toujours "Portail A v1" et la v2 contient "Portail A v2"
    const previewA1 = await request(app)
      .get(
        `/api/v1/admin/captive-portals/routers/${routerA.id}/backups/${resA1.body.data.id}/files/preview`
      )
      .query({ path: 'login.html' })
      .set('Authorization', adminToken);
    expect(previewA1.status).toBe(200);
    expect(previewA1.body.data.contentText).toContain('Portail A v1');

    const previewA2 = await request(app)
      .get(
        `/api/v1/admin/captive-portals/routers/${routerA.id}/backups/${resA2.body.data.id}/files/preview`
      )
      .query({ path: 'login.html' })
      .set('Authorization', adminToken);
    expect(previewA2.status).toBe(200);
    expect(previewA2.body.data.contentText).toContain('Portail A v2');

    // Et que le Routeur B a toujours uniquement sa propre sauvegarde v1 ("Portail B v1")
    const listB = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${routerB.id}/backups`)
      .set('Authorization', adminToken);
    expect(listB.status).toBe(200);
    expect(listB.body.data).toHaveLength(1);
  });

  it('Scénario 16 : Aucune modification des fichiers d’origine sur le MikroTik après exploration, aperçu et récupération', async () => {
    const { router, sim } = await seedZoneAndRouter();

    const beforeLogin = sim.inspectSimulatedFile('hotspot/login.html');
    const beforeCss = sim.inspectSimulatedFile('hotspot/css/style.css');
    const beforeImg = sim.inspectSimulatedFile('hotspot/img/logo.png');

    expect(beforeLogin).toBeDefined();
    expect(beforeCss).toBeDefined();
    expect(beforeImg).toBeDefined();

    // Exécuter exploration + aperçu + récupération complète
    await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files`)
      .set('Authorization', adminToken)
      .expect(200);

    await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files/preview`)
      .query({ path: 'login.html' })
      .set('Authorization', adminToken)
      .expect(200);

    await request(app)
      .post(`/api/v1/admin/captive-portals/routers/${router.id}/retrieve`)
      .set('Authorization', adminToken)
      .expect(201);

    const afterLogin = sim.inspectSimulatedFile('hotspot/login.html');
    const afterCss = sim.inspectSimulatedFile('hotspot/css/style.css');
    const afterImg = sim.inspectSimulatedFile('hotspot/img/logo.png');

    expect(Buffer.compare(beforeLogin!.content, afterLogin!.content)).toBe(0);
    expect(Buffer.compare(beforeCss!.content, afterCss!.content)).toBe(0);
    expect(Buffer.compare(beforeImg!.content, afterImg!.content)).toBe(0);
  });
});

