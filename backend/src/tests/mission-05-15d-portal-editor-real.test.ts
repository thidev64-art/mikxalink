import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { CaptivePortalDraftService } from '../services/captive-portal-draft.service';
import {
  HotspotPortalBackupEntity,
  RouterEntity,
} from '../domain/types';
import { VisualPortalConfig } from '../domain/types/captive-portal-draft.types';
import { ExecutionContext } from '../services/interfaces/context.interface';
import { ForbiddenError, NotFoundError } from '../errors/AppError';

describe('MISSION 05.15-D — Refonte fonctionnelle de l’éditeur à partir du véritable portail MikroTik', () => {
  let tempStorageDir: string;
  let draftService: CaptivePortalDraftService;

  const mockAdminContext: ExecutionContext = {
    actorId: 'admin_test_15d',
    actorRole: 'admin',
    actorEmail: 'admin@tikwifi.test',
  };

  const mockClientContext: ExecutionContext = {
    actorId: 'client_usr_15d',
    actorRole: 'client',
  };

  const mockRouter: RouterEntity = {
    id: 'RTR-TEST-0515D',
    name: 'THIBDEV-TEST',
    model: 'RB951Ui-2HnD',
    rosVersion: 'v6',
    ipAddress: '10.0.0.2',
    apiPort: 8728,
    credentialsEncrypted: 'mock_encrypted_creds',
    status: 'online',
    zoneIds: ['zone-hotspot-d'],
    currentVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  let mockBackups: HotspotPortalBackupEntity[] = [];
  let mockDrafts: any[] = [];
  let mockAuditLogs: any[] = [];

  const mockRouterRepo: any = {
    findById: async (id: string) => (id === mockRouter.id ? mockRouter : null),
    findAll: async () => [mockRouter],
  };

  const mockBackupRepo: any = {
    findByRouterId: async (routerId: string) =>
      mockBackups.filter((b) => b.routerId === routerId),
    findById: async (id: string) => mockBackups.find((b) => b.id === id) || null,
  };

  const mockDraftRepo: any = {
    findByRouterId: async (routerId: string) =>
      mockDrafts.find((d) => d.routerId === routerId) || null,
    save: async (entity: any) => {
      const idx = mockDrafts.findIndex((d) => d.routerId === entity.routerId);
      if (idx !== -1) {
        mockDrafts[idx] = entity;
      } else {
        mockDrafts.push(entity);
      }
      return entity;
    },
    deleteByRouterId: async (routerId: string) => {
      mockDrafts = mockDrafts.filter((d) => d.routerId !== routerId);
    },
  };

  const mockAuditRepo: any = {
    createLog: async (log: any) => {
      mockAuditLogs.push(log);
      return log;
    },
  };

  // Mock du service de fichiers MikroTik (05.15-C)
  let mockFileServiceCalled = false;
  const mockFileService: any = {
    retrieveAndBackupHotspotPortal: async (routerId: string) => {
      mockFileServiceCalled = true;
      const backupDir = path.join(tempStorageDir, 'backups', routerId, 'v1_auto');
      await fs.mkdir(backupDir, { recursive: true });

      const genuineLoginHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>MikroTik Hotspot Portal Live</title>
  <link rel="stylesheet" href="css/style.css">
</head>
<body>
  <h1>Portail MikroTik Réel de THIBDEV</h1>
  $(if error)<div class="notice">Erreur : $(error)</div>$(endif)
  <form name="login" action="$(link-login-only)" method="post">
    <input type="hidden" name="dst" value="$(link-orig)" />
    <input type="text" name="username" value="$(username)" placeholder="Code ticket" />
    <input type="password" name="password" placeholder="Mot de passe" />
    <input type="submit" value="Se connecter" />
  </form>
</body>
</html>`;
      await fs.writeFile(path.join(backupDir, 'login.html'), genuineLoginHtml, 'utf-8');

      const backupEntity: HotspotPortalBackupEntity = {
        id: 'CPB-AUTO-FETCH-01',
        routerId,
        routerName: mockRouter.name,
        routerIdentity: 'THIBDEV-IDENTITY',
        rosVersion: 'v6',
        zoneId: 'zone-hotspot-d',
        hotspotDirectory: 'hotspot',
        serverProfileName: 'hsprof1',
        version: 1,
        status: 'completed',
        totalFilesDiscovered: 2,
        filesSavedCount: 2,
        filesSkippedCount: 0,
        filesFailedCount: 0,
        totalBytesSaved: genuineLoginHtml.length,
        hasMainLoginFile: true,
        storagePath: backupDir,
        files: [],
        warnings: [],
        errorMessage: null,
        retrievedByUserId: 'system',
        retrievedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockBackups.push(backupEntity);
      return backupEntity;
    },
  };

  beforeEach(async () => {
    tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tikwifi-test-0515d-'));
    mockBackups = [];
    mockDrafts = [];
    mockAuditLogs = [];
    mockFileServiceCalled = false;

    draftService = new CaptivePortalDraftService(
      mockRouterRepo,
      mockBackupRepo,
      mockDraftRepo,
      mockAuditRepo,
      tempStorageDir,
      mockFileService
    );
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    try {
      await fs.rm(tempStorageDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  });

  it('1. Chargement du véritable login.html : récupère les vrais fichiers depuis MikroTik sans template fictif', async () => {
    // Aucune sauvegarde initiale présente : draftService doit déclencher la récupération via mockFileService
    const draft = await draftService.getOrInitDraft(mockRouter.id, mockAdminContext);

    expect(mockFileServiceCalled).toBe(true);
    expect(draft).toBeDefined();
    expect(draft.routerId).toBe(mockRouter.id);
    expect(draft.sourceBackupId).toBe('CPB-AUTO-FETCH-01');
    expect(draft.hasMainLoginFile).toBe(true);

    const loginContent = await draftService.getDraftFileContent(
      mockRouter.id,
      'login.html',
      mockAdminContext
    );
    expect(loginContent.content).toContain('Portail MikroTik Réel de THIBDEV');
    expect(loginContent.content).toContain('action="$(link-login-only)"');
  });

  it('2. Chargement des CSS et images : vérifie l’inventaire des fichiers réels dans le brouillon', async () => {
    const backupDir = path.join(tempStorageDir, 'backups', mockRouter.id, 'v1_assets');
    await fs.mkdir(path.join(backupDir, 'css'), { recursive: true });
    await fs.mkdir(path.join(backupDir, 'img'), { recursive: true });

    await fs.writeFile(
      path.join(backupDir, 'login.html'),
      '<!DOCTYPE html><html><head><link rel="stylesheet" href="css/theme.css"></head><body><img src="img/logo.png"><form action="$(link-login-only)"><input name="username" value="$(username)"></form></body></html>',
      'utf-8'
    );
    await fs.writeFile(path.join(backupDir, 'css', 'theme.css'), 'body { background: #000; }', 'utf-8');
    await fs.writeFile(path.join(backupDir, 'img', 'logo.png'), Buffer.from('fake-png-binary-data'));

    const backupEntity: HotspotPortalBackupEntity = {
      id: 'CPB-ASSETS-01',
      routerId: mockRouter.id,
      routerName: mockRouter.name,
      routerIdentity: 'THIBDEV',
      rosVersion: 'v6',
      zoneId: 'zone-1',
      hotspotDirectory: 'hotspot',
      serverProfileName: 'hsprof1',
      version: 1,
      status: 'completed',
      totalFilesDiscovered: 3,
      filesSavedCount: 3,
      filesSkippedCount: 0,
      filesFailedCount: 0,
      totalBytesSaved: 500,
      hasMainLoginFile: true,
      storagePath: backupDir,
      files: [],
      warnings: [],
      errorMessage: null,
      retrievedByUserId: 'admin',
      retrievedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    mockBackups.push(backupEntity);

    const draft = await draftService.getOrInitDraft(mockRouter.id, mockAdminContext, backupEntity.id);
    expect(draft.files.some((f) => f.relativePath === 'css/theme.css')).toBe(true);
    expect(draft.files.some((f) => f.relativePath === 'img/logo.png')).toBe(true);
    expect(draft.files.some((f) => f.relativePath === 'login.html')).toBe(true);
  });

  it('3. Fidélité de l’aperçu : préserve et simule fidèlement les variables $(...) de RouterOS', async () => {
    const backupDir = path.join(tempStorageDir, 'backups', mockRouter.id, 'v1_preview');
    await fs.mkdir(backupDir, { recursive: true });
    await fs.writeFile(
      path.join(backupDir, 'login.html'),
      `<html><body>
        <h1>Bienvenue sur $(identity)</h1>
        $(if error)<div class="error-msg">$(error)</div>$(else)<div class="ok-msg">Normal</div>$(endif)
        <form action="$(link-login-only)">
          <input name="username" value="$(username)">
          <input name="ip" value="$(ip)">
          <input name="mac" value="$(mac)">
        </form>
      </body></html>`,
      'utf-8'
    );

    const backupEntity: HotspotPortalBackupEntity = {
      id: 'CPB-PREVIEW-01',
      routerId: mockRouter.id,
      routerName: mockRouter.name,
      routerIdentity: 'THIBDEV-WIFI',
      rosVersion: 'v6',
      zoneId: null,
      hotspotDirectory: 'hotspot',
      serverProfileName: 'default',
      version: 1,
      status: 'completed',
      totalFilesDiscovered: 1,
      filesSavedCount: 1,
      filesSkippedCount: 0,
      filesFailedCount: 0,
      totalBytesSaved: 300,
      hasMainLoginFile: true,
      storagePath: backupDir,
      files: [],
      warnings: [],
      errorMessage: null,
      retrievedByUserId: 'admin',
      retrievedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    mockBackups.push(backupEntity);

    // Aperçu sans erreur simulée
    const previewNormal = await draftService.generateSimulatedPreview(
      mockRouter.id,
      mockAdminContext,
      { simulateError: false, simulateUser: 'passbay_client' }
    );
    expect(previewNormal).toContain('Bienvenue sur THIBDEV');
    expect(previewNormal).toContain('Normal');
    expect(previewNormal).not.toContain('$(if error)');
    expect(previewNormal).toContain('value="passbay_client"');
    expect(previewNormal).toContain('value="192.168.88.254"');
    expect(previewNormal).toContain('value="AA:BB:CC:11:22:33"');

    // Aperçu avec erreur simulée
    const previewError = await draftService.generateSimulatedPreview(
      mockRouter.id,
      mockAdminContext,
      { simulateError: true }
    );
    expect(previewError).toContain('error-msg');
    expect(previewError).toContain('Identifiant ou code ticket invalide');
  });

  it('4. Modification d’une couleur : modifie le CSS sans corrompre le template d’origine', async () => {
    await draftService.getOrInitDraft(mockRouter.id, mockAdminContext);

    const updated = await draftService.updateVisualConfig(
      mockRouter.id,
      {
        colors: {
          primary: '#10B981',
          secondary: '#3B82F6',
          background: '#111827',
          cardBackground: '#1F2937',
          textColor: '#FFFFFF',
          buttonPrimaryBg: '#10B981',
          buttonPrimaryText: '#FFFFFF',
          buttonHoverBg: '#059669',
        },
      },
      mockAdminContext
    );

    expect(updated.visualConfig.colors.primary).toBe('#10B981');
    expect(updated.isDirty).toBe(true);

    const themeCss = await draftService.getDraftFileContent(
      mockRouter.id,
      'css/tikwifi-theme.css',
      mockAdminContext
    );
    expect(themeCss.content).toContain('--tw-color-primary: #10B981');
  });

  it('5. Modification d’un texte et du titre : visible dans l’aperçu immédiat', async () => {
    await draftService.getOrInitDraft(mockRouter.id, mockAdminContext);

    await draftService.updateVisualConfig(
      mockRouter.id,
      {
        title: 'Super Wi-Fi Haut Débit Lomé',
        subtitle: 'Tickets disponibles 24h/24',
        welcomeText: 'Connectez-vous en 1 clic pour naviguer.',
      },
      mockAdminContext
    );

    const preview = await draftService.generateSimulatedPreview(mockRouter.id, mockAdminContext);
    expect(preview).toContain('Super Wi-Fi Haut Débit Lomé');
    expect(preview).toContain('Tickets disponibles 24h/24');
    expect(preview).toContain('Connectez-vous en 1 clic pour naviguer.');
  });

  it('6. Ajout des trois boutons commerciaux : préserve strictement le formulaire natif MikroTik', async () => {
    // Les boutons commerciaux exigent une URL publique HTTPS valide : la fixer ici plutôt que dépendre du .env local
    vi.stubEnv('PUBLIC_APP_URL', 'https://portal.example.com');
    await draftService.getOrInitDraft(mockRouter.id, mockAdminContext);

    const config: Partial<VisualPortalConfig> = {
      buttons: [
        {
          id: 'btn-buy-online',
          type: 'buy_online',
          label: 'Acheter un ticket en ligne',
          enabled: true,
          order: 1,
          destination: '/buy',
          style: 'primary',
        },
        {
          id: 'btn-has-ticket',
          type: 'has_ticket',
          label: "J'ai déjà un ticket",
          enabled: true,
          order: 2,
          destination: '#login-section',
          style: 'secondary',
        },
        {
          id: 'btn-find-vendor',
          type: 'find_vendor',
          label: 'Trouver un point de vente',
          enabled: true,
          order: 3,
          destination: '/points-de-vente',
          style: 'outline',
        },
      ],
    };

    await draftService.updateVisualConfig(mockRouter.id, config, mockAdminContext);

    const loginContent = await draftService.getDraftFileContent(
      mockRouter.id,
      'login.html',
      mockAdminContext
    );

    // Vérifie la présence des 3 boutons
    expect(loginContent.content).toContain('Acheter un ticket en ligne');
    expect(loginContent.content).toMatch(/J(&#039;|')ai déjà un ticket/);
    expect(loginContent.content).toContain('Trouver un point de vente');

    // Vérifie que le formulaire natif et ses variables RouterOS sont strictement conservés
    expect(loginContent.content).toContain('name="login"');
    expect(loginContent.content).toContain('action="$(link-login-only)"');
    expect(loginContent.content).toContain('name="username" value="$(username)"');
    expect(loginContent.content).toContain('name="password"');
  });

  it('7. Conservation des variables MikroTik : aucune balise $(...) n’est détruite dans login.html lors des éditions visuelles', async () => {
    await draftService.getOrInitDraft(mockRouter.id, mockAdminContext);

    // Mise à jour visuelle multiple
    await draftService.updateVisualConfig(
      mockRouter.id,
      {
        brandName: 'TikWiFi Test Pro',
        title: 'Nouveau Titre',
      },
      mockAdminContext
    );

    const file = await draftService.getDraftFileContent(mockRouter.id, 'login.html', mockAdminContext);
    expect(file.content).toContain('$(link-login-only)');
    expect(file.content).toContain('$(link-orig)');
    expect(file.content).toContain('$(username)');
    expect(file.content).toContain('$(if error)');
  });

  it('8. Réinitialisation vers l’original : restaure la sauvegarde initiale sans altération', async () => {
    await draftService.getOrInitDraft(mockRouter.id, mockAdminContext);

    // Apporter des modifications
    await draftService.updateVisualConfig(
      mockRouter.id,
      { title: 'Titre Modifié Qui Doit Disparaître' },
      mockAdminContext
    );

    let current = await draftService.getDraftFileContent(mockRouter.id, 'login.html', mockAdminContext);
    expect(current.content).toContain('Titre Modifié Qui Doit Disparaître');

    // Réinitialiser
    const resettedDraft = await draftService.resetDraftToBackup(mockRouter.id, mockAdminContext);
    expect(resettedDraft).toBeDefined();

    const restoredLogin = await draftService.getDraftFileContent(
      mockRouter.id,
      'login.html',
      mockAdminContext
    );
    expect(restoredLogin.content).toContain('Portail MikroTik Réel de THIBDEV');
    expect(restoredLogin.content).not.toContain('Titre Modifié Qui Doit Disparaître');
  });

  it('9. Erreur explicite si login.html est absent : aucun modèle fictif n’est substitué arbitrairement', async () => {
    const emptyBackupDir = path.join(tempStorageDir, 'backups', mockRouter.id, 'v1_empty');
    await fs.mkdir(emptyBackupDir, { recursive: true });
    // Fichier CSS seul, sans login.html
    await fs.writeFile(path.join(emptyBackupDir, 'style.css'), '/* css only */', 'utf-8');

    const emptyBackup: HotspotPortalBackupEntity = {
      id: 'CPB-NO-LOGIN',
      routerId: mockRouter.id,
      routerName: mockRouter.name,
      routerIdentity: 'ROUTER-NO-LOGIN',
      rosVersion: 'v6',
      zoneId: null,
      hotspotDirectory: 'hotspot',
      serverProfileName: 'default',
      version: 1,
      status: 'completed',
      totalFilesDiscovered: 1,
      filesSavedCount: 1,
      filesSkippedCount: 0,
      filesFailedCount: 0,
      totalBytesSaved: 20,
      hasMainLoginFile: false,
      storagePath: emptyBackupDir,
      files: [],
      warnings: [],
      errorMessage: null,
      retrievedByUserId: 'admin',
      retrievedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    mockBackups.push(emptyBackup);

    // L'initialisation doit lever NotFoundError explicite
    await expect(
      draftService.getOrInitDraft(mockRouter.id, mockAdminContext, emptyBackup.id)
    ).rejects.toThrow(NotFoundError);
  });

  it('10. Sécurité et contrôle d’accès : accès interdit aux utilisateurs non administrateurs', async () => {
    await expect(
      draftService.getOrInitDraft(mockRouter.id, mockClientContext)
    ).rejects.toThrow(ForbiddenError);

    await expect(
      draftService.generateSimulatedPreview(mockRouter.id, mockClientContext)
    ).rejects.toThrow(ForbiddenError);
  });
});
