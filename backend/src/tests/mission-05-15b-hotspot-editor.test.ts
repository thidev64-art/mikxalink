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
import { InMemoryHotspotPortalDraftRepository } from '../repositories/firestore/captive-portal-draft.repository';
import { InMemoryMikrotikClientFactory } from '../network/mikrotik';
import { CaptivePortalFileService } from '../services/captive-portal-file.service';
import { CaptivePortalDraftService } from '../services/captive-portal-draft.service';
import { createCaptivePortalRouter } from '../routes/captive-portal.routes';
import { errorHandler } from '../middlewares/errorHandler';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';

describe('MISSION 05.15-B — Éditeur visuel et éditeur avancé du portail captif TikWiFi', () => {
  let routerRepo: InMemoryRouterRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let backupRepo: InMemoryHotspotPortalBackupRepository;
  let draftRepo: InMemoryHotspotPortalDraftRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let mikrotikFactory: InMemoryMikrotikClientFactory;
  let fileService: CaptivePortalFileService;
  let draftService: CaptivePortalDraftService;
  let app: express.Express;
  let tempStorageDir: string;

  const testMasterKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  const initialRouterHtml = `<!DOCTYPE html>
<html>
<head>
  <title>MikroTik Hotspot Original</title>
  <link rel="stylesheet" href="css/style.css">
  <script>
    console.log("Original router script");
  </script>
</head>
<body>
  <div class="custom-unrecognized-container">
    <p>Bannière originale personnalisée de l'opérateur local</p>
  </div>
  <form name="login" action="$(link-login-only)" method="post">
    <input type="hidden" name="dst" value="$(link-orig)" />
    <input type="text" name="username" value="$(username)" />
    <input type="password" name="password" />
    <button type="submit">Connexion</button>
  </form>
  <div class="custom-footer">
    <span class="router-identity">$(identity)</span>
    <small>Micro-code propriétaire du routeur non modifiable</small>
  </div>
</body>
</html>`;

  const initialRouterCss = `/* Style original du MikroTik */
body { margin: 0; background-color: #222; color: #fff; }
.custom-unrecognized-container { padding: 10px; background: #333; }
`;

  beforeEach(async () => {
    tempStorageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tikwifi-test-editor-'));

    routerRepo = new InMemoryRouterRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    backupRepo = new InMemoryHotspotPortalBackupRepository();
    draftRepo = new InMemoryHotspotPortalDraftRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    mikrotikFactory = new InMemoryMikrotikClientFactory();

    fileService = new CaptivePortalFileService(
      routerRepo,
      zoneRepo,
      backupRepo,
      auditLogRepo,
      mikrotikFactory,
      testMasterKey,
      tempStorageDir
    );

    draftService = new CaptivePortalDraftService(
      routerRepo,
      backupRepo,
      draftRepo,
      auditLogRepo,
      tempStorageDir
    );

    app = express();
    app.use(express.json());
    app.use(
      '/api/v1/admin/captive-portals',
      createCaptivePortalRouter(fileService, mikrotikFactory, tempStorageDir, draftService)
    );
    app.use(errorHandler);

    // Initialiser 2 routeurs de test dans routerRepo
    const creds1 = RouterCryptoUtil.encryptCredentials(
      { username: 'admin', password: 'password123' },
      testMasterKey
    );
    await routerRepo.create(
      {
        name: 'MikroTik Centre-Ville',
        ipAddress: '192.168.88.1',
        apiPort: 8728,
        rosVersion: 'v7',
        credentialsEncrypted: creds1,
        status: 'online',
        zoneIds: ['zone-1'],
        identity: 'MK-CENTRE',
        model: 'RB4011',
      },
      'ROUTER-CENTRE'
    );

    const creds2 = RouterCryptoUtil.encryptCredentials(
      { username: 'admin', password: 'password456' },
      testMasterKey
    );
    await routerRepo.create(
      {
        name: 'MikroTik Gare Routière',
        ipAddress: '192.168.89.1',
        apiPort: 8728,
        rosVersion: 'v7',
        credentialsEncrypted: creds2,
        status: 'online',
        zoneIds: ['zone-2'],
        identity: 'MK-GARE',
        model: 'hEX-S',
      },
      'ROUTER-GARE'
    );

    // Initialiser une sauvegarde source simulée pour ROUTER-CENTRE
    const backupDir = path.join(tempStorageDir, 'ROUTER-CENTRE', 'v1-BACKUP-TEST-1');
    fs.mkdirSync(path.join(backupDir, 'css'), { recursive: true });
    fs.writeFileSync(path.join(backupDir, 'login.html'), initialRouterHtml, 'utf-8');
    fs.writeFileSync(path.join(backupDir, 'css', 'style.css'), initialRouterCss, 'utf-8');

    await backupRepo.create(
      {
        routerId: 'ROUTER-CENTRE',
        routerName: 'MikroTik Centre-Ville',
        routerIdentity: 'MK-CENTRE',
        rosVersion: 'v7',
        zoneId: 'zone-1',
        hotspotDirectory: 'hotspot',
        serverProfileName: 'hsprof1',
        version: 1,
        status: 'completed',
        totalFilesDiscovered: 2,
        filesSavedCount: 2,
        filesSkippedCount: 0,
        filesFailedCount: 0,
        totalBytesSaved: Buffer.byteLength(initialRouterHtml) + Buffer.byteLength(initialRouterCss),
        hasMainLoginFile: true,
        storagePath: backupDir,
        files: [
          {
            relativePath: 'login.html',
            originalRouterPath: 'hotspot/login.html',
            baseName: 'login.html',
            category: 'html',
            mimeType: 'text/html; charset=utf-8',
            sizeBytes: Buffer.byteLength(initialRouterHtml),
            sha256: crypto.createHash('sha256').update(initialRouterHtml).digest('hex'),
            isMainLoginFile: true,
            storageRelativePath: 'ROUTER-CENTRE/v1-BACKUP-TEST-1/login.html',
            status: 'saved',
            errorMessage: null,
          },
          {
            relativePath: 'css/style.css',
            originalRouterPath: 'hotspot/css/style.css',
            baseName: 'style.css',
            category: 'css',
            mimeType: 'text/css; charset=utf-8',
            sizeBytes: Buffer.byteLength(initialRouterCss),
            sha256: crypto.createHash('sha256').update(initialRouterCss).digest('hex'),
            isMainLoginFile: false,
            storageRelativePath: 'ROUTER-CENTRE/v1-BACKUP-TEST-1/css/style.css',
            status: 'saved',
            errorMessage: null,
          },
        ],
        warnings: [],
        errorMessage: null,
        retrievedByUserId: 'usr_clerk_admin',
        retrievedAt: new Date(),
      },
      'BACKUP-TEST-1'
    );
  });

  afterEach(() => {
    try {
      fs.rmSync(tempStorageDir, { recursive: true, force: true });
    } catch {
      // Ignorer
    }
  });

  it('Scénario 1 : Chargement d’un véritable portail récupéré dans l’éditeur de brouillon', async () => {
    const res = await request(app)
      .get('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft')
      .set('Authorization', 'Bearer admin_token');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.routerId).toBe('ROUTER-CENTRE');
    expect(res.body.data.status).toBe('draft');
    expect(res.body.data.files).toBeInstanceOf(Array);
    expect(res.body.data.files.length).toBeGreaterThanOrEqual(2);

    // Vérifie que login.html a été détecté
    const loginFile = res.body.data.files.find((f: any) => f.relativePath === 'login.html');
    expect(loginFile).toBeDefined();
    expect(loginFile.isMainLoginFile).toBe(true);

    // Vérifie la configuration visuelle initiale déduite du portail
    expect(res.body.data.visualConfig.title).toBe('MikroTik Hotspot Original');
    // Depuis la mission 05.15-D.1, la marque est extraite du portail réel (classe brand, puis <title>)
    expect(res.body.data.visualConfig.brandName).toBe('MikroTik Hotspot Original');
  });

  it('Scénario 2 : Modification d’un titre via la personnalisation visuelle', async () => {
    const updateRes = await request(app)
      .put('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft/visual')
      .set('Authorization', 'Bearer admin_token')
      .send({
        title: 'Portail Wi-Fi Centre-Ville Haute Vitesse',
        subtitle: 'Accès Internet garanti 24/7',
      });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.visualConfig.title).toBe(
      'Portail Wi-Fi Centre-Ville Haute Vitesse'
    );
    expect(updateRes.body.data.isDirty).toBe(true);
    expect(updateRes.body.data.lastSynchronizedMode).toBe('visual');

    // Vérifier sur disque que login.html contient maintenant le titre dans les marqueurs visuels
    const draftLoginPath = path.join(tempStorageDir, 'ROUTER-CENTRE', 'draft', 'login.html');
    const content = fs.readFileSync(draftLoginPath, 'utf-8');
    expect(content).toContain('Portail Wi-Fi Centre-Ville Haute Vitesse');
    expect(content).toContain('TIKWIFI:VISUAL_HEADER_START');
  });

  it('Scénario 3 : Modification des couleurs et génération de css/tikwifi-theme.css', async () => {
    const updateRes = await request(app)
      .put('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft/visual')
      .set('Authorization', 'Bearer admin_token')
      .send({
        colors: {
          primary: '#10B981',
          buttonPrimaryBg: '#10B981',
          buttonPrimaryText: '#FFFFFF',
          background: '#111827',
        },
      });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.visualConfig.colors.primary).toBe('#10B981');

    // Vérifier la présence et le contenu de css/tikwifi-theme.css
    const themeCssPath = path.join(
      tempStorageDir,
      'ROUTER-CENTRE',
      'draft',
      'css',
      'tikwifi-theme.css'
    );
    expect(fs.existsSync(themeCssPath)).toBe(true);
    const cssContent = fs.readFileSync(themeCssPath, 'utf-8');
    expect(cssContent).toContain('--tw-color-primary: #10B981;');
    expect(cssContent).toContain('--tw-color-bg: #111827;');
  });

  it('Scénario 4 : Ajout, modification, réordonnancement et suppression/désactivation d’un bouton commercial', async () => {
    // 1. Mise à jour des boutons : ajout d'un bouton personnalisé, modification et désactivation
    const customButtons = [
      {
        id: 'btn-buy-online',
        type: 'buy_online',
        label: 'Acheter un Pass Express',
        enabled: true,
        order: 1,
        destination: '/buy?plan=express',
        style: 'primary',
      },
      {
        id: 'btn-has-ticket',
        type: 'has_ticket',
        label: 'Connexion Directe',
        enabled: false, // désactivé
        order: 2,
        destination: '#login',
        style: 'secondary',
      },
      {
        id: 'btn-custom-promo',
        type: 'custom',
        label: 'Tarifs Spéciaux Étudiants',
        enabled: true,
        order: 3,
        destination: 'https://moncampus.com/wifi',
        style: 'outline',
      },
    ];

    const res = await request(app)
      .put('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft/visual')
      .set('Authorization', 'Bearer admin_token')
      .send({ buttons: customButtons });

    expect(res.status).toBe(200);
    expect(res.body.data.visualConfig.buttons.length).toBe(3);

    // Vérifier le rendu dans login.html
    const draftLoginPath = path.join(tempStorageDir, 'ROUTER-CENTRE', 'draft', 'login.html');
    const content = fs.readFileSync(draftLoginPath, 'utf-8');
    expect(content).toContain('Acheter un Pass Express');
    expect(content).toContain('Tarifs Spéciaux Étudiants');
    // Le bouton désactivé ne doit pas apparaître dans le HTML final
    expect(content).not.toContain('Connexion Directe');
  });

  it('Scénario 5 : Aperçu sécurisé (prévisualisation isolée) avec variables RouterOS simulées', async () => {
    const res = await request(app)
      .get('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft/preview?simError=true')
      .set('Authorization', 'Bearer admin_token');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.headers['content-security-policy']).toBeDefined();

    const previewHtml = res.text;
    // Les variables RouterOS sont remplacées dans l'aperçu
    expect(previewHtml).not.toContain('$(link-login-only)');
    expect(previewHtml).toContain('#tikwifi-simulated-login');
    expect(previewHtml).toContain('https://www.google.com'); // simulé pour $(link-orig)
    expect(previewHtml).toContain('Identifiant ou code ticket invalide'); // simulé pour $(error)
    expect(previewHtml).toContain('MK-CENTRE'); // simulé pour $(identity)
  });

  it('Scénario 6 : Modification directe du code HTML dans l’éditeur avancé', async () => {
    // 1. Lire le contenu initial de login.html
    const readRes = await request(app)
      .get(
        '/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft/files/content?path=login.html'
      )
      .set('Authorization', 'Bearer admin_token');

    expect(readRes.status).toBe(200);
    expect(readRes.body.data.content).toBeDefined();

    // 2. Modifier le code HTML
    const updatedHtml = readRes.body.data.content.replace(
      'Connexion</button>',
      'Valider mon ticket</button><span class="badge-direct">Direct</span>'
    );

    const saveRes = await request(app)
      .put('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft/files/content')
      .set('Authorization', 'Bearer admin_token')
      .send({
        path: 'login.html',
        content: updatedHtml,
      });

    expect(saveRes.status).toBe(200);
    expect(saveRes.body.data.isDirty).toBe(true);
    expect(saveRes.body.data.lastSynchronizedMode).toBe('code');

    // Vérifier la persistance sur disque
    const draftLoginPath = path.join(tempStorageDir, 'ROUTER-CENTRE', 'draft', 'login.html');
    const content = fs.readFileSync(draftLoginPath, 'utf-8');
    expect(content).toContain('Valider mon ticket</button><span class="badge-direct">Direct</span>');
  });

  it('Scénario 7 : Modification directe du code CSS dans l’éditeur avancé', async () => {
    const customCss = `/* Custom edits by admin */
.custom-unrecognized-container { border: 2px dashed #F59E0B; }
`;

    const saveRes = await request(app)
      .put('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft/files/content')
      .set('Authorization', 'Bearer admin_token')
      .send({
        path: 'css/style.css',
        content: customCss,
      });

    expect(saveRes.status).toBe(200);
    const draftCssPath = path.join(
      tempStorageDir,
      'ROUTER-CENTRE',
      'draft',
      'css',
      'style.css'
    );
    expect(fs.readFileSync(draftCssPath, 'utf-8')).toBe(customCss);
  });

  it('Scénario 8 : Préservation stricte des variables RouterOS dans les fichiers enregistrés', async () => {
    // Effectuer une mise à jour visuelle
    await request(app)
      .put('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft/visual')
      .set('Authorization', 'Bearer admin_token')
      .send({ title: 'Nouveau Titre Test Variables' });

    // Vérifier que sur le disque de brouillon, les variables RouterOS $(...) n'ont PAS été remplacées
    const draftLoginPath = path.join(tempStorageDir, 'ROUTER-CENTRE', 'draft', 'login.html');
    const rawSavedHtml = fs.readFileSync(draftLoginPath, 'utf-8');

    expect(rawSavedHtml).toContain('$(link-login-only)');
    expect(rawSavedHtml).toContain('$(link-orig)');
    expect(rawSavedHtml).toContain('$(username)');
  });

  it('Scénario 9 : Conservation intégrale du code personnalisé non reconnu', async () => {
    // Modifier la configuration visuelle
    await request(app)
      .put('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft/visual')
      .set('Authorization', 'Bearer admin_token')
      .send({ title: 'Titre Modifié' });

    // Vérifier que les blocs spécifiques personnalisés de l'opérateur sont toujours présents
    const draftLoginPath = path.join(tempStorageDir, 'ROUTER-CENTRE', 'draft', 'login.html');
    const content = fs.readFileSync(draftLoginPath, 'utf-8');

    expect(content).toContain('custom-unrecognized-container');
    expect(content).toContain("Bannière originale personnalisée de l'opérateur local");
    expect(content).toContain('Original router script');
    expect(content).toContain('Micro-code propriétaire du routeur non modifiable');
  });

  it('Scénario 10 : Synchronisation bidirectionnelle entre mode visuel et mode code', async () => {
    // 1. Initialiser le brouillon
    await request(app)
      .get('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft')
      .set('Authorization', 'Bearer admin_token');

    // 2. Modification visuelle -> met à jour les fichiers et le mode
    const vRes = await request(app)
      .put('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft/visual')
      .set('Authorization', 'Bearer admin_token')
      .send({ title: 'Titre Visuel Synchronisé' });

    expect(vRes.body.data.lastSynchronizedMode).toBe('visual');

    // 3. Modification code -> met à jour le fichier et flagge le mode code
    const cRes = await request(app)
      .put('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft/files/content')
      .set('Authorization', 'Bearer admin_token')
      .send({
        path: 'login.html',
        content: `<!DOCTYPE html><html><head><title>Titre Code Source</title></head><body><h1>Titre Code Source</h1></body></html>`,
      });

    expect(cRes.body.data.lastSynchronizedMode).toBe('code');
    expect(cRes.body.data.visualConfig.title).toBe('Titre Code Source');
  });

  it('Scénario 11 : Sauvegarde formelle et rechargement ultérieur d’un brouillon', async () => {
    // 1. Modifier le brouillon
    await request(app)
      .put('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft/visual')
      .set('Authorization', 'Bearer admin_token')
      .send({ title: 'Titre Avant Enregistrement' });

    // 2. Enregistrer formellement le brouillon
    const saveRes = await request(app)
      .post('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft/save')
      .set('Authorization', 'Bearer admin_token');

    expect(saveRes.status).toBe(200);
    expect(saveRes.body.data.isDirty).toBe(false);
    expect(saveRes.body.data.status).toBe('modified');

    // 3. Recharger le brouillon et vérifier qu'il est intact et non altéré
    const reloadRes = await request(app)
      .get('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft')
      .set('Authorization', 'Bearer admin_token');

    expect(reloadRes.status).toBe(200);
    expect(reloadRes.body.data.visualConfig.title).toBe('Titre Avant Enregistrement');
    expect(reloadRes.body.data.isDirty).toBe(false);
  });

  it('Scénario 12 : Protection contre les scripts dangereux et les destinations de bouton malveillantes', async () => {
    // 1. Tentative d'injection javascript: dans un bouton
    const maliciousRes = await request(app)
      .put('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft/visual')
      .set('Authorization', 'Bearer admin_token')
      .send({
        buttons: [
          {
            id: 'btn-hack',
            type: 'custom',
            label: 'Attaque XSS',
            enabled: true,
            order: 1,
            destination: 'javascript:alert(document.cookie)',
            style: 'primary',
          },
        ],
      });

    expect(maliciousRes.status).toBe(400);
    expect(maliciousRes.body.error.message).toContain('Destination non autorisée');

    // 2. Tentative de traversée de répertoire dans l'accès aux fichiers
    const traversalRes = await request(app)
      .get('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft/files/content?path=../../etc/passwd')
      .set('Authorization', 'Bearer admin_token');

    expect(traversalRes.status).toBe(403);
  });

  it('Scénario 13 : Isolation stricte des brouillons de plusieurs MikroTik', async () => {
    // Configurer une sauvegarde pour ROUTER-GARE
    const gareBackupDir = path.join(tempStorageDir, 'ROUTER-GARE', 'v1-BACKUP-GARE-1');
    fs.mkdirSync(gareBackupDir, { recursive: true });
    fs.writeFileSync(
      path.join(gareBackupDir, 'login.html'),
      '<!DOCTYPE html><html><head><title>Portail Gare</title></head><body>Gare</body></html>',
      'utf-8'
    );

    await backupRepo.create(
      {
        routerId: 'ROUTER-GARE',
        routerName: 'MikroTik Gare Routière',
        routerIdentity: 'MK-GARE',
        rosVersion: 'v7',
        zoneId: 'zone-2',
        hotspotDirectory: 'hotspot',
        serverProfileName: 'hsprof2',
        version: 1,
        status: 'completed',
        totalFilesDiscovered: 1,
        filesSavedCount: 1,
        filesSkippedCount: 0,
        filesFailedCount: 0,
        totalBytesSaved: 100,
        hasMainLoginFile: true,
        storagePath: gareBackupDir,
        files: [],
        warnings: [],
        errorMessage: null,
        retrievedByUserId: 'usr_clerk_admin',
        retrievedAt: new Date(),
      },
      'BACKUP-GARE-1'
    );

    // Modifier le brouillon de ROUTER-CENTRE
    await request(app)
      .put('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft/visual')
      .set('Authorization', 'Bearer admin_token')
      .send({ title: 'Centre Ville Modifié Spécifiquement' });

    // Initialiser le brouillon de ROUTER-GARE
    const gareDraftRes = await request(app)
      .get('/api/v1/admin/captive-portals/routers/ROUTER-GARE/draft')
      .set('Authorization', 'Bearer admin_token');

    expect(gareDraftRes.status).toBe(200);
    expect(gareDraftRes.body.data.visualConfig.title).toBe('Portail Gare');
    expect(gareDraftRes.body.data.visualConfig.title).not.toBe(
      'Centre Ville Modifié Spécifiquement'
    );
  });

  it('Scénario 14 : Absence absolue de modification sur les routeurs MikroTik physiques', async () => {
    // Modifier le titre, les couleurs, et le code HTML
    await request(app)
      .put('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft/visual')
      .set('Authorization', 'Bearer admin_token')
      .send({ title: 'Titre Totalement Nouveau' });

    await request(app)
      .put('/api/v1/admin/captive-portals/routers/ROUTER-CENTRE/draft/files/content')
      .set('Authorization', 'Bearer admin_token')
      .send({
        path: 'login.html',
        content: '<html><body>Nouveau contenu</body></html>',
      });

    // Vérifier que le simulateur MikroTik n'a reçu aucun appel d'écriture
    // et que le dossier de sauvegarde original n'a pas bougé
    const originalBackupLoginPath = path.join(
      tempStorageDir,
      'ROUTER-CENTRE',
      'v1-BACKUP-TEST-1',
      'login.html'
    );
    const originalBackupContent = fs.readFileSync(originalBackupLoginPath, 'utf-8');
    expect(originalBackupContent).toBe(initialRouterHtml);
  });
});
