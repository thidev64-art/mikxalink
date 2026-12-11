import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

vi.mock('@clerk/express', () => {
  return {
    clerkMiddleware: vi.fn(() => (_req: any, _res: any, next: any) => next()),
    getAuth: vi.fn((req: any) => {
      const authHeader = req.headers['authorization'];
      if (!authHeader) {
        return { userId: null, sessionId: null, sessionClaims: null };
      }
      if (authHeader === 'Bearer super_admin_token') {
        return {
          userId: 'usr_clerk_super_admin',
          sessionId: 'sess_sa_1',
          sessionClaims: { role: 'super_admin' },
        };
      }
      if (authHeader === 'Bearer admin_token') {
        return {
          userId: 'usr_clerk_admin',
          sessionId: 'sess_admin_1',
          sessionClaims: { role: 'admin' },
        };
      }
      if (authHeader === 'Bearer vendor_token') {
        return {
          userId: 'usr_clerk_vendor',
          sessionId: 'sess_vendor_1',
          sessionClaims: { role: 'vendor' },
        };
      }
      if (authHeader === 'Bearer client_token') {
        return {
          userId: 'usr_clerk_client',
          sessionId: 'sess_client_1',
          sessionClaims: { role: 'client' },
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
  InMemoryUniqueLockRepository,
} from './mocks/in-memory-repositories';
import { InMemoryHotspotPortalBackupRepository } from '../repositories/firestore/captive-portal-backup.repository';
import { InMemoryHotspotPortalDraftRepository } from '../repositories/firestore/captive-portal-draft.repository';
import { InMemoryHotspotPortalPublicationRepository } from '../repositories/firestore/captive-portal-publication.repository';
import {
  InMemoryMikrotikClientFactory,
  InMemoryMikrotikSimulator,
} from '../network/mikrotik';
import { CaptivePortalFileService } from '../services/captive-portal-file.service';
import { CaptivePortalDraftService } from '../services/captive-portal-draft.service';
import { CaptivePortalPublishService } from '../services/captive-portal-publish.service';
import { createCaptivePortalRouter } from '../routes/captive-portal.routes';
import { errorHandler } from '../middlewares/errorHandler';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';

describe('MISSION 05.24-B — Publication réelle, sauvegarde préalable, vérification SHA-256 et restauration sur MikroTik', () => {
  let routerRepo: InMemoryRouterRepository;
  let zoneRepo: InMemoryWifiZoneRepository;
  let backupRepo: InMemoryHotspotPortalBackupRepository;
  let draftRepo: InMemoryHotspotPortalDraftRepository;
  let publicationRepo: InMemoryHotspotPortalPublicationRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let uniqueLockRepo: InMemoryUniqueLockRepository;
  let mikrotikFactory: InMemoryMikrotikClientFactory;
  let fileService: CaptivePortalFileService;
  let draftService: CaptivePortalDraftService;
  let publishService: CaptivePortalPublishService;
  let app: express.Express;
  let tempStorageDir: string;

  const testMasterKey =
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  const superAdminCtx = {
    actorId: 'usr_clerk_super_admin',
    actorRole: 'super_admin' as const,
    ipAddress: '127.0.0.1',
    userAgent: 'Vitest',
  };

  const originalLoginHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>THOLA_WIFI Origine</title>
  <link rel="stylesheet" href="css/style.css">
</head>
<body>
  <h3 class="brand">THOLA_WIFI</h3>
  <form name="login" action="$(link-login-only)" method="post">
    <input type="hidden" name="dst" value="$(link-orig)" />
    <input type="text" name="username" value="$(username)" />
    <input type="password" name="password" />
    <button type="submit">Connexion</button>
  </form>
  <footer>ID: $(identity)</footer>
</body>
</html>`;

  const originalStyleCss = `/* Style original MikroTik */\nbody { background: #111827; color: #f8fafc; }\n`;
  const untouchedAloginHtml = `<!DOCTYPE html><html><body>Connecté : $(username)</body></html>`;
  const smallPngBuffer = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );

  async function seedRouterWithSimulator(options: {
    routerId: string;
    name: string;
    rosVersion: 'v6' | 'v7';
    hotspotDirectory?: string;
    ftpEnabled?: boolean;
  }): Promise<InMemoryMikrotikSimulator> {
    const hotspotDir = options.hotspotDirectory || 'hotspot';
    const sim = new InMemoryMikrotikSimulator({
      routerId: options.routerId,
      identity: `${options.name}-ID`,
      rosVersion: options.rosVersion,
      rawVersion: options.rosVersion === 'v6' ? '6.49.13 (long-term)' : '7.15.3 (stable)',
      boardName: options.rosVersion === 'v6' ? 'RB951Ui-2HnD' : 'RB750Gr3',
    });
    sim.ftpEnabled = options.ftpEnabled ?? true;
    sim.setHotspotDirectoryConfig({
      hotspotDirectory: hotspotDir,
      serverProfileName: 'hsprof-tikwifi',
      hotspotServerName: 'hotspot1',
      exists: true,
    });
    sim.seedFile(`${hotspotDir}/login.html`, originalLoginHtml);
    sim.seedFile(`${hotspotDir}/css/style.css`, originalStyleCss);
    sim.seedFile(`${hotspotDir}/alogin.html`, untouchedAloginHtml);
    // Fichier système/tiers hors portail et fichier tiers dans hotspot à préserver absolument
    sim.seedFile('auto-before-reset.backup', Buffer.from('SYSTEM_BACKUP_BINARY'));
    sim.seedFile('tikwifi-config.rsc', '/ip firewall filter print\n');
    sim.seedFile(`${hotspotDir}/vendor-support.dat`, Buffer.from('FOREIGN_DATA'));

    mikrotikFactory.registerSimulator(options.routerId, sim);

    const encrypted = RouterCryptoUtil.encryptCredentials(
      { username: 'tikwifi-api', password: 'SuperSecretRouterPassword#2026' },
      testMasterKey
    );

    await routerRepo.create(
      {
        name: options.name,
        ipAddress: '10.99.0.10',
        apiPort: 8728,
        rosVersion: options.rosVersion,
        status: 'online',
        lastSeenAt: new Date(),
        zoneIds: ['zone-main'],
        credentialsEncrypted: encrypted,
        macAddress: 'AA:BB:CC:DD:EE:01',
        model: options.rosVersion === 'v6' ? 'RB951Ui-2HnD' : 'RB750Gr3',
        uptimeSeconds: 12000,
        notes: 'Routeur test publication portail',
      },
      options.routerId
    );

    return sim;
  }

  beforeEach(async () => {
    process.env.NODE_ENV = 'test';
    tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tikwifi-0524b-'));

    routerRepo = new InMemoryRouterRepository();
    zoneRepo = new InMemoryWifiZoneRepository();
    backupRepo = new InMemoryHotspotPortalBackupRepository();
    draftRepo = new InMemoryHotspotPortalDraftRepository();
    publicationRepo = new InMemoryHotspotPortalPublicationRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    uniqueLockRepo = new InMemoryUniqueLockRepository();
    mikrotikFactory = new InMemoryMikrotikClientFactory();

    await zoneRepo.create(
      {
        name: 'Zone Principale',
        description: 'Zone de test',
        routerIds: ['RTR-V7', 'RTR-V6'],
        status: 'active',
      },
      'zone-main'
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

    draftService = new CaptivePortalDraftService(
      routerRepo,
      backupRepo,
      draftRepo,
      auditLogRepo,
      tempStorageDir,
      fileService
    );

    publishService = new CaptivePortalPublishService(
      routerRepo,
      backupRepo,
      draftRepo,
      publicationRepo,
      auditLogRepo,
      mikrotikFactory,
      fileService,
      uniqueLockRepo,
      testMasterKey,
      tempStorageDir
    );

    app = express();
    app.use(express.json());
    app.use(
      '/api/v1/admin/captive-portals',
      createCaptivePortalRouter(
        fileService,
        mikrotikFactory,
        tempStorageDir,
        draftService,
        publishService
      )
    );
    app.use(errorHandler);
  });

  afterEach(async () => {
    await fs.rm(tempStorageDir, { recursive: true, force: true });
  });

  it('1. Préparation du paquet & états distincts : initialise le brouillon, modifie/ajoute des fichiers et produit le preflight exact sans modifier le MikroTik', async () => {
    const sim = await seedRouterWithSimulator({
      routerId: 'RTR-V7',
      name: 'Router-V7-Central',
      rosVersion: 'v7',
      hotspotDirectory: 'hotspot',
    });

    // Charger le brouillon depuis le MikroTik
    const draft = await draftService.getOrInitDraft('RTR-V7', superAdminCtx);
    expect(draft.files.length).toBeGreaterThanOrEqual(2);

    // Modifier login.html + créer un nouveau fichier CSS personnalisé
    const updatedHtml = originalLoginHtml.replace('THOLA_WIFI Origine', 'THOLA_WIFI V2 Publié');
    await draftService.saveDraftFileContent('RTR-V7', 'login.html', updatedHtml, superAdminCtx);
    await draftService.createNewDraftFile(
      'RTR-V7',
      'css/tikwifi-custom.css',
      '.badge { color: #f59e0b; }\n',
      superAdminCtx
    );

    // Sauvegarder le brouillon localement -> ne publie PAS sur le routeur
    await draftService.saveDraftState('RTR-V7', superAdminCtx);

    const statusBeforePublish = await request(app)
      .get('/api/v1/admin/captive-portals/routers/RTR-V7/publications')
      .set('Authorization', 'Bearer super_admin_token')
      .expect(200);

    expect(statusBeforePublish.body.data.effectiveState).toBe('draft_saved');
    expect(statusBeforePublish.body.data.isSyncedWithPublished).toBe(false);

    // Preflight : inspecte le MikroTik et calcule le diff sans toucher les fichiers distants
    const preflightRes = await request(app)
      .get('/api/v1/admin/captive-portals/routers/RTR-V7/publish/preflight')
      .set('Authorization', 'Bearer super_admin_token')
      .expect(200);

    const preflight = preflightRes.body.data;
    expect(preflight.router.id).toBe('RTR-V7');
    expect(preflight.router.rosVersion).toBe('v7');
    expect(preflight.hotspot.directory).toBe('hotspot');
    expect(preflight.diff.toCreateCount).toBeGreaterThanOrEqual(1);
    const customCssDiff = preflight.diff.files.find(
      (f: any) => f.relativePath === 'css/tikwifi-custom.css'
    );
    expect(customCssDiff?.action).toBe('create');
    expect(preflight.diff.toUpdateCount).toBeGreaterThanOrEqual(2); // login.html, css/style.css, alogin.html
    expect(preflight.diff.preservedRemoteFiles).toContain('vendor-support.dat');

    // Vérifier que le routeur physique n'a pas été modifié par l'enregistrement du brouillon ni par le preflight
    expect(sim.inspectSimulatedFile('hotspot/login.html')!.content.toString('utf8')).toBe(
      originalLoginHtml
    );
    expect(sim.inspectSimulatedFile('hotspot/css/tikwifi-custom.css')).toBeUndefined();
  });

  it('2. Validation stricte des noms, extensions, chemins et tailles de fichiers (anti-traversée, anti-commandes RouterOS, anti-.rsc)', async () => {
    await seedRouterWithSimulator({
      routerId: 'RTR-V7',
      name: 'Router-V7-Sec',
      rosVersion: 'v7',
    });

    await draftService.getOrInitDraft('RTR-V7', superAdminCtx);
    const draftDir = path.join(tempStorageDir, 'RTR-V7', 'draft');

    // A. Extension système interdite (.rsc) déposée sur disque
    await fs.writeFile(path.join(draftDir, 'malicious.rsc'), '/system reset-configuration\n');
    await expect(publishService.preparePublishPackage('RTR-V7', 'hotspot')).rejects.toThrow(
      /Extension non autorisée|fichiers système/i
    );
    await fs.unlink(path.join(draftDir, 'malicious.rsc'));

    // B. Caractère de commande RouterOS dans le nom de fichier
    await fs.writeFile(path.join(draftDir, 'bad$(script).html'), '<html></html>');
    await expect(publishService.preparePublishPackage('RTR-V7', 'hotspot')).rejects.toThrow(
      /dangereux refusé/i
    );
    await fs.unlink(path.join(draftDir, 'bad$(script).html'));

    // C. Dépassement taille fichier texte (> 512 Ko)
    await fs.writeFile(path.join(draftDir, 'css', 'huge.css'), 'a'.repeat(600 * 1024));
    await expect(publishService.preparePublishPackage('RTR-V7', 'hotspot')).rejects.toThrow(
      /taille maximale autorisée/i
    );
    await fs.unlink(path.join(draftDir, 'css', 'huge.css'));

    // D. Suppression illégale de login.html -> bloqué avant transfert
    await fs.unlink(path.join(draftDir, 'login.html'));
    await expect(publishService.preparePublishPackage('RTR-V7', 'hotspot')).rejects.toThrow(
      /login\.html.*absent/i
    );
  });

  it('3 & 4 & 5. Sauvegarde préalable obligatoire, transfert contrôlé, préservation des fichiers système/tiers et vérification SHA-256 post-transfert', async () => {
    const sim = await seedRouterWithSimulator({
      routerId: 'RTR-V7',
      name: 'Router-V7-ProdSim',
      rosVersion: 'v7',
    });

    await draftService.getOrInitDraft('RTR-V7', superAdminCtx);
    const newHtml = originalLoginHtml.replace('THOLA_WIFI Origine', 'THOLA_WIFI Édition Live');
    await draftService.saveDraftFileContent('RTR-V7', 'login.html', newHtml, superAdminCtx);
    await draftService.createNewDraftFile(
      'RTR-V7',
      'img/logo.png',
      smallPngBuffer.toString('latin1'),
      superAdminCtx
    );
    // Écrire directement les vrais octets PNG binaires dans le brouillon
    await fs.writeFile(path.join(tempStorageDir, 'RTR-V7', 'draft', 'img', 'logo.png'), smallPngBuffer);
    await draftService.saveDraftState('RTR-V7', superAdminCtx);

    // Exiger confirmation explicite
    await request(app)
      .post('/api/v1/admin/captive-portals/routers/RTR-V7/publish')
      .set('Authorization', 'Bearer super_admin_token')
      .send({ confirmed: false })
      .expect(400);

    // Publication confirmée
    const res = await request(app)
      .post('/api/v1/admin/captive-portals/routers/RTR-V7/publish')
      .set('Authorization', 'Bearer super_admin_token')
      .send({ confirmed: true, notes: 'Déploiement campagne Nov' })
      .expect(200);

    const pub = res.body.data;
    expect(pub.status).toBe('succeeded');
    expect(pub.operation).toBe('publish');
    expect(pub.preOperationBackupId).toBeTruthy();
    expect(pub.preOperationBackupVersion).toBeGreaterThanOrEqual(2);
    expect(pub.filesVerifiedCount).toBe(pub.filesPlannedCount);

    // Vérifier que les fichiers du MikroTik ont bien changé avec exact SHA-256
    const remoteLogin = sim.inspectSimulatedFile('hotspot/login.html')!;
    expect(remoteLogin.content.toString('utf8')).toBe(newHtml);
    expect(remoteLogin.content.toString('utf8')).toContain('$(link-login-only)');
    expect(remoteLogin.content.toString('utf8')).toContain('$(identity)');

    const expectedPngSha = crypto.createHash('sha256').update(smallPngBuffer).digest('hex');
    expect(sim.inspectSimulatedFile('hotspot/img/logo.png')!.sha256).toBe(expectedPngSha);

    // Vérifier que les fichiers système et tiers N'ONT PAS été supprimés
    expect(sim.inspectSimulatedFile('auto-before-reset.backup')).toBeDefined();
    expect(sim.inspectSimulatedFile('tikwifi-config.rsc')).toBeDefined();
    expect(sim.inspectSimulatedFile('hotspot/vendor-support.dat')).toBeDefined();
    expect(sim.inspectSimulatedFile('hotspot/alogin.html')!.content.toString('utf8')).toBe(
      untouchedAloginHtml
    );

    // Vérifier que le statut passe à "published" (à jour avec le MikroTik)
    const statusRes = await request(app)
      .get('/api/v1/admin/captive-portals/routers/RTR-V7/publications')
      .set('Authorization', 'Bearer super_admin_token')
      .expect(200);

    expect(statusRes.body.data.effectiveState).toBe('published');
    expect(statusRes.body.data.isSyncedWithPublished).toBe(true);

    // Vérifier la sauvegarde préalable contient bien l'ancien login.html exact
    const preBackup = await backupRepo.findById(pub.preOperationBackupId);
    expect(preBackup).not.toBeNull();
    expect(preBackup!.triggerReason).toBe('pre_publish');
  });

  it('3 bis. N’envoie que les fichiers modifiés, garde les autres vérifiés, et expose l’avancement le temps de l’opération', async () => {
    const sim = await seedRouterWithSimulator({ routerId: 'RTR-V7', name: 'Router-V7-Diff', rosVersion: 'v7' });
    await draftService.getOrInitDraft('RTR-V7', superAdminCtx);
    const newHtml = originalLoginHtml.replace('THOLA_WIFI Origine', 'THOLA_WIFI Rapide');
    await draftService.saveDraftFileContent('RTR-V7', 'login.html', newHtml, superAdminCtx);
    await draftService.saveDraftState('RTR-V7', superAdminCtx);

    const written: string[] = [];
    const phases = new Set<string>();
    const origWrite = sim.writeHotspotFile.bind(sim);
    vi.spyOn(sim, 'writeHotspotFile').mockImplementation(async (p: string, b: Buffer, o?: any) => {
      written.push(p);
      const progress = publishService.getOperationProgress('RTR-V7', superAdminCtx);
      if (progress) phases.add(progress.phase);
      return origWrite(p, b, o);
    });
    const origRead = sim.readHotspotFile.bind(sim);
    vi.spyOn(sim, 'readHotspotFile').mockImplementation(async (p: string, o?: any) => {
      const progress = publishService.getOperationProgress('RTR-V7', superAdminCtx);
      if (progress) phases.add(progress.phase);
      return origRead(p, o);
    });

    const pub = await publishService.publishDraftToRouter('RTR-V7', { confirmed: true } as any, superAdminCtx);
    expect(pub.status).toBe('succeeded');
    // Seuls login.html (modifié) et le thème (nouveau) sont envoyés ; style.css et alogin.html restent intacts
    expect(written.sort()).toEqual(['css/tikwifi-theme.css', 'login.html']);
    const byPath = new Map(pub.files.map((f: any) => [f.relativePath, f]));
    expect(byPath.get('login.html')!.action).toBe('updated');
    expect(byPath.get('css/style.css')!.action).toBe('unchanged');
    expect(byPath.get('css/tikwifi-theme.css')!.action).toBe('created');
    expect(pub.files.every((f: any) => f.verified)).toBe(true);
    expect(pub.filesVerifiedCount).toBe(pub.filesPlannedCount);
    expect(sim.inspectSimulatedFile('hotspot/login.html')!.content.toString('utf8')).toBe(newHtml);

    expect(phases).toEqual(new Set(['sauvegarde', 'envoi', 'verification']));
    // Rien ne reste en mémoire une fois l'opération terminée
    expect(publishService.getOperationProgress('RTR-V7', superAdminCtx)).toBeNull();
  });

  it('3 bis (restauration). Ne renvoie que les fichiers différents, vérifie tout et suit l’avancement', async () => {
    const sim = await seedRouterWithSimulator({ routerId: 'RTR-V7', name: 'Router-V7-Restore', rosVersion: 'v7' });
    await draftService.getOrInitDraft('RTR-V7', superAdminCtx);
    const newHtml = originalLoginHtml.replace('THOLA_WIFI Origine', 'THOLA_WIFI Nouveau');
    await draftService.saveDraftFileContent('RTR-V7', 'login.html', newHtml, superAdminCtx);
    await draftService.saveDraftState('RTR-V7', superAdminCtx);
    const pub = await publishService.publishDraftToRouter('RTR-V7', { confirmed: true } as any, superAdminCtx);
    expect(sim.inspectSimulatedFile('hotspot/login.html')!.content.toString('utf8')).toBe(newHtml);

    const written: string[] = [];
    const phases = new Set<string>();
    const origWrite = sim.writeHotspotFile.bind(sim);
    vi.spyOn(sim, 'writeHotspotFile').mockImplementation(async (p: string, b: Buffer, o?: any) => {
      written.push(p);
      const progress = publishService.getOperationProgress('RTR-V7', superAdminCtx);
      if (progress) phases.add(`${progress.operation}:${progress.phase}`);
      return origWrite(p, b, o);
    });

    // Restaurer la sauvegarde prise juste avant la publication (portail d'origine)
    const restored = await publishService.restoreBackupToRouter(
      'RTR-V7',
      pub.preOperationBackupId!,
      { confirmed: true },
      superAdminCtx
    );
    expect(restored.status).toBe('succeeded');
    expect(written).toEqual(['login.html']); // seul fichier différent
    expect(sim.inspectSimulatedFile('hotspot/login.html')!.content.toString('utf8')).toBe(originalLoginHtml);
    const byPath = new Map(restored.files.map((f: any) => [f.relativePath, f]));
    expect(byPath.get('login.html')!.action).toBe('restored');
    expect(byPath.get('css/style.css')!.action).toBe('unchanged');
    expect(restored.files.every((f: any) => f.verified)).toBe(true);
    expect(phases).toEqual(new Set(['restore:envoi']));
    expect(publishService.getOperationProgress('RTR-V7', superAdminCtx)).toBeNull();
  });

  it('3 ter. Supprime du routeur, sur demande, les fichiers retirés du brouillon — jamais ceux d’un tiers', async () => {
    const sim = await seedRouterWithSimulator({ routerId: 'RTR-V7', name: 'Router-V7-Clean', rosVersion: 'v7' });
    await draftService.getOrInitDraft('RTR-V7', superAdminCtx);
    // Un fichier ajouté sur le routeur après la récupération du portail (par quelqu'un d'autre)
    sim.seedFile('hotspot/autre-equipe.html', '<html>tiers</html>');
    await draftService.deleteDraftFileFromStudio('RTR-V7', 'alogin.html', superAdminCtx);

    const preflight = await publishService.getPublishPreflight('RTR-V7', superAdminCtx);
    expect(preflight.diff.removableFiles.map((f) => f.relativePath)).toEqual(['alogin.html']);
    expect(preflight.diff.preservedRemoteFiles).toContain('autre-equipe.html');
    expect(preflight.diff.preservedRemoteFiles).not.toContain('alogin.html');

    // Sans l'option : rien n'est supprimé
    await publishService.publishDraftToRouter('RTR-V7', { confirmed: true }, superAdminCtx);
    expect(sim.inspectSimulatedFile('hotspot/alogin.html')).toBeDefined();

    // Avec l'option : seul le fichier retiré et éligible part, même si on en demande d'autres
    const pub = await publishService.publishDraftToRouter(
      'RTR-V7',
      { confirmed: true, removeRemotePaths: ['alogin.html', 'autre-equipe.html', 'vendor-support.dat'] },
      superAdminCtx
    );
    expect(pub.status).toBe('succeeded');
    expect(sim.inspectSimulatedFile('hotspot/alogin.html')).toBeUndefined();
    expect(sim.inspectSimulatedFile('hotspot/autre-equipe.html')).toBeDefined();
    expect(sim.inspectSimulatedFile('hotspot/vendor-support.dat')).toBeDefined();
    expect(pub.files.find((f) => f.relativePath === 'alogin.html')!.action).toBe('removed');

    // La sauvegarde préalable garde le fichier supprimé, récupérable par « Restaurer »
    const backup = await backupRepo.findById(pub.preOperationBackupId!);
    expect(backup!.files.find((f) => f.relativePath === 'alogin.html')!.status).toBe('saved');

    // Il n'est plus proposé ensuite
    const again = await publishService.getPublishPreflight('RTR-V7', superAdminCtx);
    expect(again.diff.removableFiles).toEqual([]);
  });

  it('3 quater. Si la suppression tourne mal, l’annulation automatique remet le fichier supprimé', async () => {
    const sim = await seedRouterWithSimulator({ routerId: 'RTR-V7', name: 'Router-V7-Undo', rosVersion: 'v7' });
    await draftService.getOrInitDraft('RTR-V7', superAdminCtx);
    await draftService.deleteDraftFileFromStudio('RTR-V7', 'alogin.html', superAdminCtx);
    const origRemove = sim.removeHotspotFile.bind(sim);
    vi.spyOn(sim, 'removeHotspotFile').mockImplementationOnce(async (p: string, o?: any) => {
      await origRemove(p, o);
      throw new Error('coupure juste après la suppression');
    });
    await expect(
      publishService.publishDraftToRouter('RTR-V7', { confirmed: true, removeRemotePaths: ['alogin.html'] }, superAdminCtx)
    ).rejects.toThrow();
    expect(sim.inspectSimulatedFile('hotspot/alogin.html')!.content.toString('utf8')).toBe(untouchedAloginHtml);
  });

  it('6. Échec de vérification / corruption durant le transfert : détecte le hash invalide, déclenche le rollback automatique et restaure l’état antérieur', async () => {
    const sim = await seedRouterWithSimulator({
      routerId: 'RTR-V7',
      name: 'Router-V7-Corrupt',
      rosVersion: 'v7',
    });

    await draftService.getOrInitDraft('RTR-V7', superAdminCtx);
    const modifiedHtml = originalLoginHtml.replace('THOLA_WIFI Origine', 'Version Corrompue');
    await draftService.saveDraftFileContent('RTR-V7', 'login.html', modifiedHtml, superAdminCtx);
    await draftService.createNewDraftFile(
      'RTR-V7',
      'css/added-during-fail.css',
      '/* nouveau */',
      superAdminCtx
    );
    await draftService.saveDraftState('RTR-V7', superAdminCtx);

    // Simuler une corruption silencieuse ponctuelle lors de l'écriture de login.html (octets tronqués)
    sim.setCorruptWriteForFile('hotspot/login.html', true, true);

    const res = await request(app)
      .post('/api/v1/admin/captive-portals/routers/RTR-V7/publish')
      .set('Authorization', 'Bearer super_admin_token')
      .send({ confirmed: true })
      .expect(400);

    expect(res.body.error.message).toMatch(/SHA-256|Rollback automatique/i);

    // Le rollback automatique doit avoir restauré l'ancien login.html et supprimé le nouveau fichier css/added-during-fail.css
    const remoteLoginAfterRollback = sim.inspectSimulatedFile('hotspot/login.html');
    expect(remoteLoginAfterRollback?.content.toString('utf8')).toBe(originalLoginHtml);
    expect(sim.inspectSimulatedFile('hotspot/css/added-during-fail.css')).toBeUndefined();

    // L'historique doit refléter l'échec et le rollback sans jamais mentir
    const history = await publicationRepo.findByRouterId('RTR-V7');
    expect(history[0].status).toBe('failed');
    expect(history[0].rollbackStatus).toBe('rolled_back');
    expect(history[0].preOperationBackupId).toBeTruthy();
  });

  it('7. Coupure réseau en plein transfert : échoue proprement (503), signale le rollback incomplet et permet la restauration manuelle après reconnexion', async () => {
    const sim = await seedRouterWithSimulator({
      routerId: 'RTR-V7',
      name: 'Router-V7-Drop',
      rosVersion: 'v7',
    });

    await draftService.getOrInitDraft('RTR-V7', superAdminCtx);
    await draftService.saveDraftFileContent(
      'RTR-V7',
      'css/style.css',
      '/* style interrompu */',
      superAdminCtx
    );
    await draftService.saveDraftFileContent(
      'RTR-V7',
      'login.html',
      originalLoginHtml.replace('THOLA_WIFI Origine', 'Version Interrompue'),
      superAdminCtx
    );
    await draftService.saveDraftState('RTR-V7', superAdminCtx);

    // Coupure réseau après 1 écriture réussie sur le MikroTik
    sim.setFailAfterFileWrites(1, 'unreachable');

    const failRes = await request(app)
      .post('/api/v1/admin/captive-portals/routers/RTR-V7/publish')
      .set('Authorization', 'Bearer super_admin_token')
      .send({ confirmed: true })
      .expect(503);

    expect(failRes.body.error.message).toMatch(/inaccessible|rollback/i);

    const history = await publicationRepo.findByRouterId('RTR-V7');
    expect(history[0].status).toBe('failed');
    expect(history[0].rollbackStatus).toBe('rollback_failed');
    const preBackupId = history[0].preOperationBackupId!;
    expect(preBackupId).toBeTruthy();

    // Reconnexion du MikroTik puis restauration explicite de la sauvegarde préalable
    sim.setFailureMode('none');
    const restoreRes = await request(app)
      .post(`/api/v1/admin/captive-portals/routers/RTR-V7/backups/${preBackupId}/restore`)
      .set('Authorization', 'Bearer super_admin_token')
      .send({ confirmed: true })
      .expect(200);

    expect(restoreRes.body.data.operation).toBe('restore');
    expect(restoreRes.body.data.status).toBe('succeeded');
    expect(sim.inspectSimulatedFile('hotspot/css/style.css')!.content.toString('utf8')).toBe(
      originalStyleCss
    );
    expect(sim.inspectSimulatedFile('hotspot/login.html')!.content.toString('utf8')).toBe(
      originalLoginHtml
    );
  });

  it('8. Contrôle d’accès RBAC & confidentialité : super_admin et admin peuvent publier/restaurer, aucun secret RouterOS exposé', async () => {
    await seedRouterWithSimulator({
      routerId: 'RTR-V7',
      name: 'Router-V7-RBAC',
      rosVersion: 'v7',
    });

    const draft = await draftService.getOrInitDraft('RTR-V7', superAdminCtx);
    await draftService.saveDraftState('RTR-V7', superAdminCtx);

    // Sans token -> 401
    await request(app)
      .post('/api/v1/admin/captive-portals/routers/RTR-V7/publish')
      .send({ confirmed: true })
      .expect(401);

    // Vendeur & Client -> 403 Forbidden sur preflight, publish et restore
    await request(app)
      .get('/api/v1/admin/captive-portals/routers/RTR-V7/publish/preflight')
      .set('Authorization', 'Bearer vendor_token')
      .expect(403);

    await request(app)
      .post('/api/v1/admin/captive-portals/routers/RTR-V7/publish')
      .set('Authorization', 'Bearer vendor_token')
      .send({ confirmed: true })
      .expect(403);

    await request(app)
      .post(`/api/v1/admin/captive-portals/routers/RTR-V7/backups/${draft.sourceBackupId}/restore`)
      .set('Authorization', 'Bearer vendor_token')
      .send({ confirmed: true })
      .expect(403);

    await request(app)
      .post('/api/v1/admin/captive-portals/routers/RTR-V7/publish')
      .set('Authorization', 'Bearer client_token')
      .send({ confirmed: true })
      .expect(403);

    // Admin opérationnel (`admin`) -> 200 autorisé sur preflight, publish et restore
    await request(app)
      .get('/api/v1/admin/captive-portals/routers/RTR-V7/publish/preflight')
      .set('Authorization', 'Bearer admin_token')
      .expect(200);

    const adminPubRes = await request(app)
      .post('/api/v1/admin/captive-portals/routers/RTR-V7/publish')
      .set('Authorization', 'Bearer admin_token')
      .send({ confirmed: true })
      .expect(200);

    expect(adminPubRes.body.data.status).toBe('succeeded');

    const adminRestoreRes = await request(app)
      .post(`/api/v1/admin/captive-portals/routers/RTR-V7/backups/${draft.sourceBackupId}/restore`)
      .set('Authorization', 'Bearer admin_token')
      .send({ confirmed: true })
      .expect(200);

    expect(adminRestoreRes.body.data.status).toBe('succeeded');

    // Vérifier qu'une publication super_admin réussit aussi et ne fuit jamais les identifiants RouterOS
    const pubRes = await request(app)
      .post('/api/v1/admin/captive-portals/routers/RTR-V7/publish')
      .set('Authorization', 'Bearer super_admin_token')
      .send({ confirmed: true })
      .expect(200);

    const serialized = JSON.stringify(pubRes.body) + JSON.stringify(adminPubRes.body);
    expect(serialized).not.toContain('SuperSecretRouterPassword#2026');
    expect(serialized).not.toContain('tikwifi-api');
  });

  it('9. Compatibilité RouterOS v6 (flash/hotspot) avec FTP et limites v6 sans FTP, ainsi que RouterOS v7 sans FTP pour texte', async () => {
    // Cas A : RouterOS v6 sur flash/hotspot avec FTP actif -> succès même > 4095 octets + binaire
    const simV6 = await seedRouterWithSimulator({
      routerId: 'RTR-V6',
      name: 'RB951Ui-V6',
      rosVersion: 'v6',
      hotspotDirectory: 'flash/hotspot',
      ftpEnabled: true,
    });

    await draftService.getOrInitDraft('RTR-V6', superAdminCtx);
    const largeLoginHtml =
      originalLoginHtml + '\n<!-- padding ' + 'x'.repeat(5500) + ' -->';
    await draftService.saveDraftFileContent('RTR-V6', 'login.html', largeLoginHtml, superAdminCtx);
    await draftService.createNewDraftFile('RTR-V6', 'css/v6-new.css', 'body{}', superAdminCtx);
    await draftService.saveDraftState('RTR-V6', superAdminCtx);

    const v6PubRes = await request(app)
      .post('/api/v1/admin/captive-portals/routers/RTR-V6/publish')
      .set('Authorization', 'Bearer super_admin_token')
      .send({ confirmed: true })
      .expect(200);

    expect(v6PubRes.body.data.hotspotDirectory).toBe('flash/hotspot');
    expect(simV6.inspectSimulatedFile('flash/hotspot/login.html')!.content.length).toBeGreaterThan(
      5000
    );
    expect(simV6.inspectSimulatedFile('flash/hotspot/css/v6-new.css')).toBeDefined();

    // Cas B : RouterOS v6 sans FTP -> échoue proprement sur création/taille > 4095 octets sans faux succès et rollback propre
    simV6.ftpEnabled = false;
    await draftService.createNewDraftFile(
      'RTR-V6',
      'css/v6-noftp.css',
      '/* fail without ftp */',
      superAdminCtx
    );
    await draftService.saveDraftState('RTR-V6', superAdminCtx);

    const v6NoFtpRes = await request(app)
      .post('/api/v1/admin/captive-portals/routers/RTR-V6/publish')
      .set('Authorization', 'Bearer super_admin_token')
      .send({ confirmed: true });

    expect(v6NoFtpRes.status).toBeGreaterThanOrEqual(400);
    expect(simV6.inspectSimulatedFile('flash/hotspot/css/v6-noftp.css')).toBeUndefined();

    // Cas C : RouterOS v7 sans FTP -> sait créer un nouveau fichier texte via API /file/add (hors binaires)
    const simV7NoFtp = await seedRouterWithSimulator({
      routerId: 'RTR-V7-NOFTP',
      name: 'Router-V7-NoFtp',
      rosVersion: 'v7',
      hotspotDirectory: 'hotspot',
      ftpEnabled: false,
    });
    // Retirer l'image binaire par défaut pour vérifier le flux 100% texte sans FTP sur v7
    simV7NoFtp.removeSimulatedFile('hotspot/img/logo.png');

    await draftService.getOrInitDraft('RTR-V7-NOFTP', superAdminCtx);
    await draftService.createNewDraftFile(
      'RTR-V7-NOFTP',
      'css/v7-api-only.css',
      '.api-v7 { opacity: 1; }\n',
      superAdminCtx
    );
    await draftService.saveDraftState('RTR-V7-NOFTP', superAdminCtx);

    const v7NoFtpRes = await request(app)
      .post('/api/v1/admin/captive-portals/routers/RTR-V7-NOFTP/publish')
      .set('Authorization', 'Bearer super_admin_token')
      .send({ confirmed: true })
      .expect(200);

    expect(v7NoFtpRes.body.data.status).toBe('succeeded');
    expect(simV7NoFtp.inspectSimulatedFile('hotspot/css/v7-api-only.css')).toBeDefined();
  });

  it('10. Empêchement de deux publications concurrentes sur le même routeur (verrou 409 Conflict) puis libération propre', async () => {
    const sim = await seedRouterWithSimulator({
      routerId: 'RTR-V7',
      name: 'Router-V7-Lock',
      rosVersion: 'v7',
    });

    await draftService.getOrInitDraft('RTR-V7', superAdminCtx);
    await draftService.saveDraftFileContent(
      'RTR-V7',
      'login.html',
      originalLoginHtml.replace('THOLA_WIFI Origine', 'Test Concurrence'),
      superAdminCtx
    );
    await draftService.saveDraftState('RTR-V7', superAdminCtx);

    let releaseFirstWrite!: () => void;
    const firstWriteStarted = new Promise<void>((resolveStarted) => {
      sim.setOnBeforeWriteHotspotFileHook(async () => {
        resolveStarted();
        await new Promise<void>((resolveContinue) => {
          releaseFirstWrite = resolveContinue;
        });
        sim.setOnBeforeWriteHotspotFileHook(undefined);
      });
    });

    // Important : attacher .then() déclenche immédiatement la requête Supertest (lazy thenable)
    const firstPublishPromise = request(app)
      .post('/api/v1/admin/captive-portals/routers/RTR-V7/publish')
      .set('Authorization', 'Bearer super_admin_token')
      .send({ confirmed: true })
      .then((res) => res);

    // Attendre que la 1re publication ait acquis le verrou et commencé l'écriture
    await firstWriteStarted;

    // La 2e publication simultanée sur le même routeur doit être immédiatement rejetée en 409 Conflict
    const concurrentRes = await request(app)
      .post('/api/v1/admin/captive-portals/routers/RTR-V7/publish')
      .set('Authorization', 'Bearer super_admin_token')
      .send({ confirmed: true })
      .expect(409);

    expect(concurrentRes.body.error.message).toMatch(/déjà en cours/i);

    // Débloquer la 1re publication et vérifier qu'elle réussit complètement
    releaseFirstWrite();
    const firstRes = await firstPublishPromise;
    expect(firstRes.status).toBe(200);
    expect(firstRes.body.data.status).toBe('succeeded');

    // Une publication ultérieure doit à nouveau être autorisée après libération du verrou
    const followUpRes = await request(app)
      .post('/api/v1/admin/captive-portals/routers/RTR-V7/publish')
      .set('Authorization', 'Bearer super_admin_token')
      .send({ confirmed: true })
      .expect(200);
    expect(followUpRes.body.data.status).toBe('succeeded');
  });
});
