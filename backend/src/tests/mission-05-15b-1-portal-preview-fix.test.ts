import { describe, it, expect, beforeEach, afterEach } from 'vitest';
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
import { ForbiddenError, NotFoundError, BadRequestError } from '../errors/AppError';

describe('MISSION 05.15-B.1 — Chargement HTML et Prévisualisation Réelle du Portail Captif', () => {
  let tempStorageDir: string;
  let draftService: CaptivePortalDraftService;

  const mockAdminContext: ExecutionContext = {
    actorId: 'admin_test_usr',
    actorRole: 'admin',
    actorEmail: 'admin@tikwifi.test',
  };

  const mockClientContext: ExecutionContext = {
    actorId: 'client_usr',
    actorRole: 'client',
  };

  const mockRouter: RouterEntity = {
    id: 'RTR-TEST-0515B1',
    name: 'MikroTik-Test-B1',
    model: 'RB951Ui-2HnD',
    rosVersion: 'v6',
    ipAddress: '10.0.0.2',
    apiPort: 8728,
    credentialsEncrypted: 'mock_encrypted_creds',
    status: 'online',
    zoneIds: ['zone-1'],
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

  beforeEach(async () => {
    tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tikwifi-test-0515b1-'));
    mockBackups = [];
    mockDrafts = [];
    mockAuditLogs = [];

    draftService = new CaptivePortalDraftService(
      mockRouterRepo,
      mockBackupRepo,
      mockDraftRepo,
      mockAuditRepo,
      tempStorageDir
    );
  });

  afterEach(async () => {
    try {
      await fs.rm(tempStorageDir, { recursive: true, force: true });
    } catch {
      // Ignore
    }
  });

  it('1. DIAGNOSTIC: Initialise un brouillon à partir d\'une sauvegarde où login.html a été sauté (limite 4095 octets RouterOS v6)', async () => {
    // Créer une sauvegarde sur disque avec alogin.html, style.css, logo.png mais SANS login.html (sauté par limite API)
    const backupDir = path.join(tempStorageDir, mockRouter.id, 'v1-CPB-1234');
    await fs.mkdir(path.join(backupDir, 'css'), { recursive: true });
    await fs.mkdir(path.join(backupDir, 'img'), { recursive: true });

    await fs.writeFile(path.join(backupDir, 'alogin.html'), '<html><body>Alogin Content</body></html>');
    await fs.writeFile(path.join(backupDir, 'css', 'style.css'), 'body { background: #333; color: #fff; }');
    await fs.writeFile(path.join(backupDir, 'img', 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]));

    const backupRecord: HotspotPortalBackupEntity = {
      id: 'CPB-1234',
      routerId: mockRouter.id,
      routerName: mockRouter.name,
      routerIdentity: 'MikroTik-Test-B1',
      rosVersion: 'v6',
      zoneId: 'zone-1',
      hotspotDirectory: 'hotspot',
      version: 1,
      status: 'success',
      totalFilesDiscovered: 4,
      filesSavedCount: 3,
      filesSkippedCount: 1, // login.html skipped due to 4095 bytes limit
      filesFailedCount: 0,
      totalBytesSaved: 1024,
      hasMainLoginFile: false,
      storagePath: backupDir,
      files: [],
      warnings: ['login.html: Limitation API RouterOS v6 (> 4095 octets)'],
      errorMessage: null,
      retrievedByUserId: 'usr_admin',
      retrievedAt: new Date(),
      createdAt: new Date(),
    };
    mockBackups.push(backupRecord);

    // Initialiser le brouillon
    const draft = await draftService.getOrInitDraft(mockRouter.id, mockAdminContext);

    // Vérifier que le brouillon a créé login.html de manière conforme sans planter
    expect(draft.hasMainLoginFile).toBe(true);
    expect(draft.files.some((f) => f.baseName === 'login.html')).toBe(true);
    expect(draft.files.some((f) => f.baseName === 'alogin.html')).toBe(true);
    expect(draft.files.some((f) => f.baseName === 'style.css')).toBe(true);
    expect(draft.warnings).toBeDefined();
    expect(draft.warnings?.length).toBeGreaterThan(0);
    expect(draft.warnings![0]).toContain('login.html');
  });

  it('2. LECTURE FICHIER: Cliquer sur login.html ouvre son contenu sans erreur 404', async () => {
    // Initialise le draft avec template
    await draftService.getOrInitDraft(mockRouter.id, mockAdminContext, undefined, true);

    const file = await draftService.getDraftFileContent(mockRouter.id, 'login.html', mockAdminContext);
    expect(file.relativePath).toBe('login.html');
    expect(file.mimeType).toBe('text/html; charset=utf-8');
    expect(file.content).toContain('<!DOCTYPE html>');
    expect(file.content).toContain('$(link-login-only)');
  });

  it('3. LECTURE SOUS-DOSSIER: Cliquer sur css/style.css ouvre le fichier dans un sous-dossier', async () => {
    await draftService.getOrInitDraft(mockRouter.id, mockAdminContext, undefined, true);

    const cssFile = await draftService.getDraftFileContent(
      mockRouter.id,
      'css/style.css',
      mockAdminContext
    );
    expect(cssFile.relativePath).toBe('css/style.css');
    expect(cssFile.mimeType).toBe('text/css; charset=utf-8');
    expect(cssFile.content).toContain('portail captif TikWiFi');
  });

  it('4. NORMALISATION DES CHEMINS: Gère les séparateurs Windows "\\" et les encodages URI', async () => {
    await draftService.getOrInitDraft(mockRouter.id, mockAdminContext, undefined, true);

    // Requête avec antislash Windows
    const fileWithBackslash = await draftService.getDraftFileContent(
      mockRouter.id,
      'css\\style.css',
      mockAdminContext
    );
    expect(fileWithBackslash.relativePath).toBe('css/style.css');

    // Requête avec slash de début
    const fileWithLeadingSlash = await draftService.getDraftFileContent(
      mockRouter.id,
      '/login.html',
      mockAdminContext
    );
    expect(fileWithLeadingSlash.relativePath).toBe('login.html');
  });

  it('5. SÉCURITÉ TRAVERSÉE: Rejette fermement les chemins contenant ".." ou des caractères nuls', async () => {
    await draftService.getOrInitDraft(mockRouter.id, mockAdminContext, undefined, true);

    await expect(
      draftService.getDraftFileContent(mockRouter.id, '../../etc/passwd', mockAdminContext)
    ).rejects.toThrow(ForbiddenError);

    await expect(
      draftService.getDraftFileContent(mockRouter.id, 'css/../../passwords.txt', mockAdminContext)
    ).rejects.toThrow(ForbiddenError);
  });

  it('6. FICHIER BINAIRE: Rejette la lecture en mode texte pour les images sans les altérer', async () => {
    await draftService.getOrInitDraft(mockRouter.id, mockAdminContext, undefined, true);

    // Écrire un fichier image PNG valide
    const draftDir = path.join(tempStorageDir, mockRouter.id, 'draft');
    await fs.mkdir(path.join(draftDir, 'img'), { recursive: true });
    const imgBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await fs.writeFile(path.join(draftDir, 'img', 'banner.png'), imgBuf);

    await expect(
      draftService.getDraftFileContent(mockRouter.id, 'img/banner.png', mockAdminContext)
    ).rejects.toThrow(BadRequestError);

    // Vérifier que la ressource brute reste accessible intacte
    const raw = await draftService.getRawDraftFile(mockRouter.id, 'img/banner.png', mockAdminContext);
    expect(raw.mimeType).toBe('image/png');
    expect(raw.buffer.equals(imgBuf)).toBe(true);
  });

  it('7. PRÉVISUALISATION RÉELLE: Inline les feuilles de style CSS locales pour éviter toute erreur 401', async () => {
    await draftService.getOrInitDraft(mockRouter.id, mockAdminContext, undefined, true);

    const preview = await draftService.generateSimulatedPreview(mockRouter.id, mockAdminContext);

    // Vérifier que <link rel="stylesheet" href="css/style.css"> a été inliné en <style data-tikwifi-source="css/style.css">
    expect(preview).toContain('<style data-tikwifi-source="css/style.css">');
    expect(preview).toContain('<style data-tikwifi-source="css/tikwifi-theme.css">');
    // Le lien externe non inliné a été remplacé
    expect(preview).not.toContain('<link rel="stylesheet" href="css/style.css">');
  });

  it('8. PRÉVISUALISATION RÉELLE: Convertit les images locales en Data URIs base64 autonomes', async () => {
    await draftService.getOrInitDraft(mockRouter.id, mockAdminContext, undefined, true);

    const draftDir = path.join(tempStorageDir, mockRouter.id, 'draft');
    await fs.mkdir(path.join(draftDir, 'img'), { recursive: true });
    await fs.writeFile(
      path.join(draftDir, 'img', 'wifi-icon.png'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02, 0x03])
    );

    // Ajouter une image dans login.html
    const customHtml = `<!DOCTYPE html><html><body><img src="img/wifi-icon.png" alt="Wi-Fi" /><form action="$(link-login-only)"></form></body></html>`;
    await draftService.saveDraftFileContent(mockRouter.id, 'login.html', customHtml, mockAdminContext);

    const preview = await draftService.generateSimulatedPreview(mockRouter.id, mockAdminContext);
    expect(preview).toContain('src="data:image/png;base64,');
  });

  it('9. SIMULATION ROUTEROS: Remplace $(link-login-only), $(username), $(identity), $(ip)', async () => {
    await draftService.getOrInitDraft(mockRouter.id, mockAdminContext, undefined, true);

    const preview = await draftService.generateSimulatedPreview(mockRouter.id, mockAdminContext, {
      simulateUser: 'client-special-vip',
    });

    expect(preview).toContain('action="#tikwifi-simulated-login"');
    expect(preview).toContain('value="client-special-vip"');
    expect(preview).toContain('MikroTik-Test-B1');
    expect(preview).toContain('192.168.88.254');
    expect(preview).not.toContain('$(link-login-only)');
    expect(preview).not.toContain('$(identity)');
  });

  it('10. CONDITIONS ROUTEROS: Évalue $(if error)...$(else)...$(endif) fidèlement', async () => {
    await draftService.getOrInitDraft(mockRouter.id, mockAdminContext, undefined, true);

    const htmlWithConditional = `
    <!DOCTYPE html><html><body>
    $(if error)
      <div id="error-box">Erreur: $(error)</div>
    $(else)
      <div id="welcome-box">Bienvenue sur le portail</div>
    $(endif)
    <form action="$(link-login-only)"></form>
    </body></html>`;

    await draftService.saveDraftFileContent(
      mockRouter.id,
      'login.html',
      htmlWithConditional,
      mockAdminContext
    );

    // Sans simulation d'erreur
    const previewNoError = await draftService.generateSimulatedPreview(
      mockRouter.id,
      mockAdminContext,
      { simulateError: false }
    );
    expect(previewNoError).toContain('Bienvenue sur le portail');
    expect(previewNoError).not.toContain('Erreur:');

    // Avec simulation d'erreur
    const previewWithError = await draftService.generateSimulatedPreview(
      mockRouter.id,
      mockAdminContext,
      { simulateError: true }
    );
    expect(previewWithError).toContain('Erreur: Identifiant ou code ticket invalide');
    expect(previewWithError).not.toContain('Bienvenue sur le portail');
  });

  it('11. SÉCURITÉ PRÉVISUALISATION: Injecte le script de neutralisation des soumissions de formulaire', async () => {
    await draftService.getOrInitDraft(mockRouter.id, mockAdminContext, undefined, true);

    const preview = await draftService.generateSimulatedPreview(mockRouter.id, mockAdminContext);
    expect(preview).toContain('addEventListener(\'submit\', function(e)');
    expect(preview).toContain('e.preventDefault()');
    expect(preview).toContain('tw-preview-notice');
  });

  it('12. SYNCHRONISATION BI-DIRECTIONNELLE: Les modifications de code ne sont pas effacées par la personnalisation visuelle', async () => {
    await draftService.getOrInitDraft(mockRouter.id, mockAdminContext, undefined, true);

    // Modification dans l'éditeur de code
    const customCode = `<!DOCTYPE html><html><head><title>Titre Personnalisé</title></head><body><!-- TIKWIFI:VISUAL_HEADER_START --><div class="tw-header-section" data-tikwifi-element="header"><h1 data-tikwifi-element="title">Ancien Titre</h1></div><!-- TIKWIFI:VISUAL_HEADER_END --><p>Mon texte sur mesure conservé</p></body></html>`;
    await draftService.saveDraftFileContent(mockRouter.id, 'login.html', customCode, mockAdminContext);

    // Mise à jour visuelle (changer la couleur et le titre)
    await draftService.updateVisualConfig(
      mockRouter.id,
      { title: 'Nouveau Titre Dynamique', colors: { primary: '#10B981' } as any },
      mockAdminContext
    );

    const updatedFile = await draftService.getDraftFileContent(
      mockRouter.id,
      'login.html',
      mockAdminContext
    );

    // Le titre a été mis à jour dans le marqueur visuel
    expect(updatedFile.content).toContain('Nouveau Titre Dynamique');
    // Le texte sur mesure a été rigoureusement conservé
    expect(updatedFile.content).toContain('Mon texte sur mesure conservé');

    // Le fichier CSS tikwifi-theme.css a été régénéré avec la nouvelle couleur
    const themeCss = await draftService.getDraftFileContent(
      mockRouter.id,
      'css/tikwifi-theme.css',
      mockAdminContext
    );
    expect(themeCss.content).toContain('--tw-color-primary: #10B981');
  });

  it('13. CONTRÔLE D\'ACCÈS: Rejette strictement les requêtes sans droits administrateurs', async () => {
    await expect(
      draftService.getOrInitDraft(mockRouter.id, mockClientContext)
    ).rejects.toThrow(ForbiddenError);

    await expect(
      draftService.getDraftFileContent(mockRouter.id, 'login.html', mockClientContext)
    ).rejects.toThrow(ForbiddenError);

    await expect(
      draftService.generateSimulatedPreview(mockRouter.id, mockClientContext)
    ).rejects.toThrow(ForbiddenError);
  });

  it('14. RÉSILIENCE: Si login.html a été accidentellement supprimé, getDraftFileContent le restaure automatiquement', async () => {
    await draftService.getOrInitDraft(mockRouter.id, mockAdminContext, undefined, true);

    // Supprimer login.html directement sur disque
    const draftDir = path.join(tempStorageDir, mockRouter.id, 'draft');
    await fs.rm(path.join(draftDir, 'login.html'), { force: true });

    // La demande de lecture restaure automatiquement le template standard
    const restored = await draftService.getDraftFileContent(
      mockRouter.id,
      'login.html',
      mockAdminContext
    );
    expect(restored.content).toContain('<!DOCTYPE html>');
    expect(restored.content).toContain('$(link-login-only)');
  });
});
