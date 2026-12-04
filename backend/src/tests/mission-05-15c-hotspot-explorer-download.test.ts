import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  InMemoryRouterRepository,
  InMemoryWifiZoneRepository,
  InMemoryAuditLogRepository,
} from './mocks/in-memory-repositories';
import { InMemoryHotspotPortalBackupRepository } from '../repositories/firestore/captive-portal-backup.repository';
import {
  InMemoryMikrotikSimulator,
  InMemoryMikrotikClientFactory,
} from '../network/mikrotik';
import {
  CaptivePortalFileService,
  HotspotPortalFileStorage,
} from '../services/captive-portal-file.service';
import { createCaptivePortalRouter } from '../routes/captive-portal.routes';
import { errorHandler } from '../middlewares/errorHandler';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { RouterEntity, WifiZoneEntity } from '../domain/types';

describe('MISSION 05.15-C — Correction de l\'explorateur et téléchargement réel des fichiers MikroTik', () => {
  let routerRepo: InMemoryRouterRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let backupRepo: InMemoryHotspotPortalBackupRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let mikrotikFactory: InMemoryMikrotikClientFactory;
  let fileService: CaptivePortalFileService;
  let tempStorageDir: string;
  let app: express.Express;

  const adminToken = 'Bearer dev_admin:passbay42@gmail.com';
  const superAdminToken = 'Bearer dev_super_admin:thidev64@gmail.com';
  const clientToken = 'Bearer dev_client:client@tikwifi.com';

  const testMasterKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  beforeEach(async () => {
    routerRepo = new InMemoryRouterRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    backupRepo = new InMemoryHotspotPortalBackupRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    mikrotikFactory = new InMemoryMikrotikClientFactory();

    tempStorageDir = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), 'tikwifi-0515c-download-tests-')
    );

    fileService = new CaptivePortalFileService(
      routerRepo,
      zoneRepo,
      backupRepo,
      auditLogRepo,
      mikrotikFactory,
      testMasterKey,
      tempStorageDir
    );

    app = express();
    app.use(express.json());
    app.use(
      '/api/v1/admin/captive-portals',
      createCaptivePortalRouter(fileService, mikrotikFactory, tempStorageDir)
    );
    app.use(errorHandler);
  });

  afterEach(async () => {
    if (tempStorageDir && fs.existsSync(tempStorageDir)) {
      await fs.promises.rm(tempStorageDir, { recursive: true, force: true });
    }
  });

  async function seedTestEnvironment(options?: {
    routerOsVersion?: 'v6' | 'v7';
    hotspotDir?: string;
  }) {
    const rosVersion = options?.routerOsVersion || 'v6';
    const hotspotDir = options?.hotspotDir || 'hotspot';

    const zone = await zoneRepo.create(
      {
        name: 'Zone Test 15C',
        description: 'Zone pour tests mission 15C',
        hotspotProfileName: 'hsprof1',
        dnsName: 'wifi.test.lan',
        ipRange: '192.168.88.0/24',
        primaryRouterId: null,
        backupRouterId: null,
        isActive: true,
      },
      'ZON-test-15c'
    );

    const encryptedCreds = RouterCryptoUtil.encryptCredentials(
      { username: 'admin', password: 'password123' },
      testMasterKey
    );

    const router = await routerRepo.create(
      {
        name: 'MikroTik-Test-15C',
        ipAddress: '192.168.88.1',
        apiPort: 8728,
        rosVersion,
        credentialsEncrypted: encryptedCreds,
        zoneIds: [zone.id],
        status: 'online',
        model: 'RB951Ui-2HnD',
        serialNumber: 'SN-TEST-15C',
        firmwareVersion: rosVersion === 'v6' ? '6.49.6' : '7.12.1',
        lastSeenAt: new Date(),
        uptimeSeconds: 3600,
      },
      'RTR-test-15c'
    );

    const sim = new InMemoryMikrotikSimulator({
      routerId: router.id,
      identity: 'MikroTik-Test-15C',
      rosVersion,
      rawVersion: rosVersion === 'v6' ? '6.49.6 (long-term)' : '7.12.1 (stable)',
      boardName: 'RB951Ui-2HnD',
    });
    sim.seedDefaultHotspotPortalFiles(hotspotDir);
    sim.ftpEnabled = true; // Simule le service FTP RouterOS activé

    // Seed fichiers réalistes
    const loginContent = `<!DOCTYPE html><html><head><title>Hotspot Login</title></head><body><h1>Connexion TikWiFi</h1><form method="post"><input type="text" name="username"/><input type="password" name="password"/><input type="submit" value="Connect"/></form></body></html>`;
    const cssContent = `body { background-color: #f3f4f6; font-family: sans-serif; } .btn { color: white; background: #e11d48; }`;
    const binaryImage = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

    sim.seedFile(`${hotspotDir}/login.html`, Buffer.from(loginContent, 'utf8'));
    sim.seedFile(`${hotspotDir}/css/style.css`, Buffer.from(cssContent, 'utf8'));
    sim.seedFile(`${hotspotDir}/img/logo.png`, binaryImage);

    mikrotikFactory.registerSimulator(router.id, sim);

    return {
      router,
      zone,
      sim,
      loginContent,
      cssContent,
      binaryImage,
    };
  }

  it('1. Lecture réelle de login.html avec son véritable contenu textuel', async () => {
    const { router, loginContent } = await seedTestEnvironment();

    const res = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files/preview?path=login.html`)
      .set('Authorization', adminToken);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.relativePath).toBe('login.html');
    expect(res.body.data.category).toBe('html');
    expect(res.body.data.mimeType).toBe('text/html; charset=utf-8');
    expect(res.body.data.contentText).toBe(loginContent);
    expect(res.body.data.isMainLoginFile).toBe(true);
    expect(res.body.data.sizeBytes).toBe(Buffer.byteLength(loginContent));
  });

  it('2. Lecture réelle d\'une feuille de style CSS dans un sous-dossier (css/style.css)', async () => {
    const { router, cssContent } = await seedTestEnvironment();

    const res = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files/preview?path=css/style.css`)
      .set('Authorization', adminToken);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.relativePath).toBe('css/style.css');
    expect(res.body.data.category).toBe('css');
    expect(res.body.data.contentText).toBe(cssContent);
  });

  it('3. Lecture d\'une ressource image avec encodage base64 pour aperçu sécurisé', async () => {
    const { router, binaryImage } = await seedTestEnvironment();

    const res = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files/preview?path=img/logo.png`)
      .set('Authorization', adminToken);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.relativePath).toBe('img/logo.png');
    expect(res.body.data.category).toBe('image');
    expect(res.body.data.base64Content).toBe(binaryImage.toString('base64'));
  });

  it('4. Téléchargement réel de login.html avec Content-Disposition attachment et intégrité SHA-256', async () => {
    const { router, loginContent } = await seedTestEnvironment();

    const res = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files/download?path=login.html`)
      .set('Authorization', adminToken);

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/attachment;\s*filename="login\.html"/i);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toBe(loginContent);

    const expectedSha256 = crypto.createHash('sha256').update(Buffer.from(loginContent)).digest('hex');
    expect(res.headers['x-file-sha256']).toBe(expectedSha256);
  });

  it('5. Téléchargement réel d\'un fichier binaire (img/logo.png) sans aucune corruption', async () => {
    const { router, binaryImage } = await seedTestEnvironment();

    const res = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files/download?path=img/logo.png`)
      .set('Authorization', adminToken)
      .responseType('blob');

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/attachment;\s*filename="logo\.png"/i);
    expect(res.headers['content-type']).toMatch(/image\/png/);

    const receivedBuffer = Buffer.from(res.body);
    expect(receivedBuffer.equals(binaryImage)).toBe(true);
    expect(receivedBuffer.length).toBe(binaryImage.length);
  });

  it('6. Sécurité : Blocage absolu des tentatives de traversée de chemin (path traversal ../)', async () => {
    const { router } = await seedTestEnvironment();

    const res1 = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files/download?path=../../etc/passwd`)
      .set('Authorization', adminToken);

    expect(res1.status).toBe(403);
    expect(res1.body.error.message).toMatch(/Accès refusé|hors du répertoire/i);

    const res2 = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files/preview?path=..%2F..%2Fwinbox.cfg`)
      .set('Authorization', adminToken);

    expect(res2.status).toBe(403);
  });

  it('7. Sécurité : Blocage des extensions système sensibles (.backup, .rsc, .key, .npk)', async () => {
    const { router, sim } = await seedTestEnvironment();

    sim.seedFile('hotspot/mikrotik.backup', Buffer.from('backup-secret-data'));

    const res = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files/download?path=mikrotik.backup`)
      .set('Authorization', adminToken);

    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/fichiers système RouterOS/i);
  });

  it('8. Gestion d\'erreur explicite : fichier inexistant (404) et routeur inaccessible (503)', async () => {
    const { router, sim } = await seedTestEnvironment();

    // 8a. Fichier inexistant
    const resNotFound = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files/download?path=inexistant.html`)
      .set('Authorization', adminToken);

    expect(resNotFound.status).toBe(404);
    expect(resNotFound.body.error.message).toMatch(/introuvable/i);

    // 8b. Routeur inaccessible
    sim.setFailureMode('unreachable');
    const resUnreachable = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files/download?path=login.html`)
      .set('Authorization', adminToken);

    expect(resUnreachable.status).toBe(503);
    expect(resUnreachable.body.error.message).toMatch(/inaccessible/i);
  });

  it('9. Traçabilité : Enregistrement d\'un log audit lors du téléchargement d\'un fichier', async () => {
    const { router } = await seedTestEnvironment();

    const res = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files/download?path=login.html`)
      .set('Authorization', adminToken);

    expect(res.status).toBe(200);

    const logs = auditLogRepo.snapshot();
    const downloadLog = logs.find((l) => l.action === 'captive_portal.file_download');
    expect(downloadLog).toBeDefined();
    expect(downloadLog?.targetEntity).toBe('mikrotik_hotspot_files');
    expect(downloadLog?.targetId).toBe(`${router.id}:login.html`);
  });

  it('10. Contrôle d\'accès RBAC : Rejet des utilisateurs non autorisés (client)', async () => {
    const { router } = await seedTestEnvironment();

    const resClient = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files/download?path=login.html`)
      .set('Authorization', clientToken);

    expect(resClient.status).toBe(403);

    const resAnon = await request(app)
      .get(`/api/v1/admin/captive-portals/routers/${router.id}/files/download?path=login.html`);

    expect(resAnon.status).toBe(401);
  });
});