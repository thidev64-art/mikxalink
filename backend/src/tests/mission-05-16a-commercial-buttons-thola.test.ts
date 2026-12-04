import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { CaptivePortalDraftService } from '../services/captive-portal-draft.service';
import { InMemoryAuditLogRepository } from './mocks/in-memory-repositories';
import {
  HotspotPortalBackupEntity,
  HotspotPortalDraftEntity,
  RouterEntity,
} from '../domain/types';
import { ExecutionContext } from '../services/interfaces/context.interface';

// Mocks In-Memory
class MockBackupRepository {
  private backups: Map<string, HotspotPortalBackupEntity> = new Map();

  async create(backup: HotspotPortalBackupEntity): Promise<HotspotPortalBackupEntity> {
    this.backups.set(backup.id, JSON.parse(JSON.stringify(backup)));
    return backup;
  }

  async findById(id: string): Promise<HotspotPortalBackupEntity | null> {
    const found = this.backups.get(id);
    return found ? JSON.parse(JSON.stringify(found)) : null;
  }

  async findByRouterId(routerId: string, limit = 50): Promise<HotspotPortalBackupEntity[]> {
    const list = Array.from(this.backups.values())
      .filter((b) => b.routerId === routerId)
      .sort((a, b) => b.version - a.version);
    return JSON.parse(JSON.stringify(list.slice(0, limit)));
  }
}

class MockDraftRepository {
  private drafts: Map<string, HotspotPortalDraftEntity> = new Map();

  async save(draft: HotspotPortalDraftEntity): Promise<HotspotPortalDraftEntity> {
    this.drafts.set(draft.routerId, JSON.parse(JSON.stringify(draft)));
    return draft;
  }

  async findByRouterId(routerId: string): Promise<HotspotPortalDraftEntity | null> {
    const found = this.drafts.get(routerId);
    return found ? JSON.parse(JSON.stringify(found)) : null;
  }

  async deleteByRouterId(routerId: string): Promise<boolean> {
    return this.drafts.delete(routerId);
  }
}

describe('MISSION 05.16-A — Intégration des boutons commerciaux TikWiFi dans THOLA_WIFI', () => {
  let tempStorageDir: string;
  let backupRepo: MockBackupRepository;
  let draftRepo: MockDraftRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let draftService: CaptivePortalDraftService;

  const adminCtx: ExecutionContext = {
    actorId: 'usr_admin_ops',
    actorRole: 'admin',
  };

  const thibdevRouter: RouterEntity = {
    id: 'RTR-230a61aeaabe413b',
    name: 'THIBDEV',
    ipAddress: '10.0.0.2',
    apiPort: 8728,
    credentialsEncrypted: 'mock_encrypted_creds',
    rosVersion: '6.49.6',
    model: 'RB951Ui-2HnD',
    uptimeSeconds: 98000,
    status: 'online',
    isIsolated: false,
    zoneIds: ['ZONE-HOTSPOT-LOME-01'],
    currentActiveSessionsCount: 4,
    lastSeenAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  // Contenu authentique de THOLA_WIFI
  const THOLA_WIFI_LOGIN_HTML = `<!DOCTYPE html>
<html>
<head>
    <title id="title"></title>
    <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
    <meta name="viewport" content="width=device-width; initial-scale=1.0; maximum-scale=1.0;" />
    <link rel="stylesheet" href="style.css">
</head>
<body>
        $(if chap-id)
        <form name="sendin" action="$(link-login-only)" method="post">
            <input type="hidden" name="username" />
            <input type="hidden" name="password" />
            <input type="hidden" name="dst" value="$(link-orig)" />
            <input type="hidden" name="popup" value="true" />
        </form>
        <script type="text/javascript" src="md5.js"></script>
        <script type="text/javascript">
            function doLogin() {
                document.sendin.username.value = document.login.username.value;
                document.sendin.password.value = hexMD5('$(chap-id)' + document.login.password.value + '$(chap-challenge)');
                document.sendin.submit();
                return false;
            }
        </script>
        $(endif)

        <div id="main" class="main">
            <div class="box">
                <h3 class="brand">THOLA_WIFI</h3>
            </div>
            <div class="box">
                <button id="btnvrc" class="small-button" onclick="voucher();"><i class="icon icon-ticket">&#xe802;</i> Voucher</button>
                <button id="btnmem" class="small-button" onclick="member();"><i class="icon icon-user-circle-o">&#xf2be;</i> Compte</button>
            </div>
            <div class="box" id="infologin"></div>
            <form autocomplete="off" name="login" action="$(link-login-only)" method="post" $(if chap-id) onSubmit="return doLogin()" $(endif)>
                <input type="hidden" name="dst" value="$(link-orig)" />
                <input type="hidden" name="popup" value="true" />
                <input class="username" name="username" type="text" value="$(username)" />
                <input class="password" name="password" placeholder="Password" type="hidden" />
                <button class="button" type="submit"><i class="icon icon-login">&#xe803;</i> VALIDER</button>
            </form>
            <table class="table">
                <caption style="font-size: 16px; font-weight: bold;">NOS TARIFS</caption>
                <tr><th>Temps</th><th>Validité</th><th>Montant</th></tr>
                <tr><td>6H</td><td>1 Jour</td><td>100 Fr</td></tr>
                <tr><td>24H</td><td>1 Jour</td><td>200 Fr</td></tr>
                <tr><td>15JRS</td><td>15 Jours</td><td>1000 Fr</td></tr>
                <tr><td>30J</td><td>30 Jours</td><td>2000 Fr</td></tr>
            </table>
        </div>
        <script type="text/javascript">
            var hostname = window.location.hostname;
            document.getElementById('title').innerHTML = hostname + " > login";
        </script>
</body>
</html>`;

  const THOLA_WIFI_STYLE_CSS = `body { font-family: sans-serif; margin: 0; background: #ffffff; }
.main { background: #3B5998; color: #f2f2f2; max-width: 300px; margin: 10% auto; padding: 10px; border-radius: 5px; text-align: center; }
.table { width: 100%; color: #fff; }`;

  const MD5_JS_CONTENT = `function hexMD5(s) { return "md5_challenge_hash"; }`;

  beforeEach(async () => {
    tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tikwifi-draft-0516a-'));

    const mockRouterRepo: any = {
      findById: async (id: string) => (id === thibdevRouter.id ? thibdevRouter : null),
      findAll: async () => [thibdevRouter],
    };

    backupRepo = new MockBackupRepository();
    draftRepo = new MockDraftRepository();
    auditLogRepo = new InMemoryAuditLogRepository();

    draftService = new CaptivePortalDraftService(
      mockRouterRepo,
      backupRepo as any,
      draftRepo as any,
      auditLogRepo,
      tempStorageDir
    );

    // Initialiser une sauvegarde v5 avec les véritables fichiers THOLA_WIFI
    const backupDir = path.join(tempStorageDir, thibdevRouter.id, 'v5-CPB-a1fc939c13144dc8');
    await fs.mkdir(backupDir, { recursive: true });
    await fs.writeFile(path.join(backupDir, 'login.html'), THOLA_WIFI_LOGIN_HTML, 'utf-8');
    await fs.writeFile(path.join(backupDir, 'style.css'), THOLA_WIFI_STYLE_CSS, 'utf-8');
    await fs.writeFile(path.join(backupDir, 'md5.js'), MD5_JS_CONTENT, 'utf-8');

    await backupRepo.create({
      id: 'CPB-a1fc939c13144dc8',
      version: 5,
      routerId: thibdevRouter.id,
      routerName: thibdevRouter.name,
      rosVersion: thibdevRouter.rosVersion,
      status: 'completed',
      hotspotDirectory: 'hotspot',
      totalFilesCount: 71,
      filesSavedCount: 71,
      filesSkippedCount: 0,
      totalSizeBytes: 350000,
      storagePath: backupDir,
      hasMainLoginFile: true,
      initiatedByUserId: 'usr_admin',
      files: [],
      createdAt: new Date(),
      completedAt: new Date(),
    });
    process.env.PUBLIC_APP_URL = 'https://wifi.tikwifi.com';
  });

  afterEach(async () => {
    delete process.env.PUBLIC_APP_URL;
    try {
      await fs.rm(tempStorageDir, { recursive: true, force: true });
    } catch {}
  });

  it('1. Le portail original THOLA_WIFI reste intact après intégration des boutons', async () => {
    const draft = await draftService.getOrInitDraft(thibdevRouter.id, adminCtx);

    const draftDir = path.join(tempStorageDir, thibdevRouter.id, 'draft');
    const loginHtml = await fs.readFile(path.join(draftDir, 'login.html'), 'utf-8');

    // Vérification de la préservation de tous les éléments originaux
    expect(loginHtml).toContain('<h3 class="brand">THOLA_WIFI</h3>');
    expect(loginHtml).toContain('id="btnvrc"');
    expect(loginHtml).toContain('Voucher');
    expect(loginHtml).toContain('id="btnmem"');
    expect(loginHtml).toContain('Compte');
    expect(loginHtml).toContain('NOS TARIFS');
    expect(loginHtml).toContain('100 Fr');
    expect(loginHtml).toContain('200 Fr');
    expect(loginHtml).toContain('<form autocomplete="off" name="login"');
    expect(loginHtml).toContain('<form name="sendin"');
    expect(loginHtml).toContain('md5.js');
  });

  it('2. Les trois boutons commerciaux apparaissent clairement', async () => {
    const draft = await draftService.getOrInitDraft(thibdevRouter.id, adminCtx);

    const draftDir = path.join(tempStorageDir, thibdevRouter.id, 'draft');
    const loginHtml = await fs.readFile(path.join(draftDir, 'login.html'), 'utf-8');

    // Les trois boutons doivent être présents dans le HTML
    expect(loginHtml).toContain('data-btn-type="buy_online"');
    expect(loginHtml).toContain('Acheter un ticket');

    expect(loginHtml).toContain('data-btn-type="has_ticket"');
    expect(loginHtml).toContain('J&#039;ai déjà un ticket');

    expect(loginHtml).toContain('data-btn-type="find_vendor"');
    expect(loginHtml).toContain('Trouver un vendeur');
  });

  it('3. Le bouton Acheter un ticket transmet le bon routerId et zoneId sans assignation arbitraire', async () => {
    const draft = await draftService.getOrInitDraft(thibdevRouter.id, adminCtx);

    const draftDir = path.join(tempStorageDir, thibdevRouter.id, 'draft');
    const loginHtml = await fs.readFile(path.join(draftDir, 'login.html'), 'utf-8');

    // Le routeur thibdevRouter a zoneIds: ['ZONE-HOTSPOT-LOME-01']
    // L'URL générée doit transmettre exactement ce routerId et cette zoneId
    expect(loginHtml).toContain('routerId=RTR-230a61aeaabe413b');
    expect(loginHtml).toContain('zoneId=ZONE-HOTSPOT-LOME-01');
    expect(loginHtml).not.toContain('localhost:'); // Pas de hardcode localhost
  });

  it('3b. Gestion explicite en cas d’absence de zone ou d’ambiguïté (ne jamais choisir arbitrairement)', async () => {
    // Cas A : Routeur sans aucune zone
    const routerNoZone: RouterEntity = {
      ...thibdevRouter,
      id: 'RTR-NO-ZONE',
      zoneIds: [],
    };
    const mockRepo: any = {
      findById: async (id: string) => (id === routerNoZone.id ? routerNoZone : null),
    };
    const serviceNoZone = new CaptivePortalDraftService(
      mockRepo,
      backupRepo as any,
      draftRepo as any,
      auditLogRepo,
      tempStorageDir
    );

    const backupDir = path.join(tempStorageDir, routerNoZone.id, 'v1');
    await fs.mkdir(backupDir, { recursive: true });
    await fs.writeFile(path.join(backupDir, 'login.html'), THOLA_WIFI_LOGIN_HTML, 'utf-8');
    await backupRepo.create({
      id: 'CPB-NZ-1',
      version: 1,
      routerId: routerNoZone.id,
      routerName: routerNoZone.name,
      rosVersion: routerNoZone.rosVersion,
      status: 'completed',
      hotspotDirectory: 'hotspot',
      totalFilesCount: 1,
      filesSavedCount: 1,
      filesSkippedCount: 0,
      totalSizeBytes: 1000,
      storagePath: backupDir,
      hasMainLoginFile: true,
      initiatedByUserId: 'usr_admin',
      files: [],
      createdAt: new Date(),
      completedAt: new Date(),
    });

    const draftNoZone = await serviceNoZone.getOrInitDraft(routerNoZone.id, adminCtx);
    const draftDirNZ = path.join(tempStorageDir, routerNoZone.id, 'draft');
    const htmlNZ = await fs.readFile(path.join(draftDirNZ, 'login.html'), 'utf-8');

    // Doit indiquer explicitement l'absence de zone et ne pas en inventer une
    expect(htmlNZ).toContain('error=no_zone_assigned');
    expect(draftNoZone.warnings?.[0]).toContain('aucune zone commerciale Wi-Fi');

    // Cas B : Routeur avec plusieurs zones mais sans sélection explicite
    const routerMultiZone: RouterEntity = {
      ...thibdevRouter,
      id: 'RTR-MULTI-ZONE',
      zoneIds: ['ZONE-A', 'ZONE-B'],
    };
    const mockRepoMulti: any = {
      findById: async (id: string) => (id === routerMultiZone.id ? routerMultiZone : null),
    };
    const serviceMulti = new CaptivePortalDraftService(
      mockRepoMulti,
      backupRepo as any,
      draftRepo as any,
      auditLogRepo,
      tempStorageDir
    );

    const backupDirMulti = path.join(tempStorageDir, routerMultiZone.id, 'v1');
    await fs.mkdir(backupDirMulti, { recursive: true });
    await fs.writeFile(path.join(backupDirMulti, 'login.html'), THOLA_WIFI_LOGIN_HTML, 'utf-8');
    await backupRepo.create({
      id: 'CPB-MZ-1',
      version: 1,
      routerId: routerMultiZone.id,
      routerName: routerMultiZone.name,
      rosVersion: routerMultiZone.rosVersion,
      status: 'completed',
      hotspotDirectory: 'hotspot',
      totalFilesCount: 1,
      filesSavedCount: 1,
      filesSkippedCount: 0,
      totalSizeBytes: 1000,
      storagePath: backupDirMulti,
      hasMainLoginFile: true,
      initiatedByUserId: 'usr_admin',
      files: [],
      createdAt: new Date(),
      completedAt: new Date(),
    });

    const draftMulti = await serviceMulti.getOrInitDraft(routerMultiZone.id, adminCtx);
    const draftDirMZ = path.join(tempStorageDir, routerMultiZone.id, 'draft');
    const htmlMZ = await fs.readFile(path.join(draftDirMZ, 'login.html'), 'utf-8');

    // Doit refuser de choisir arbitrairement et marquer le contexte comme ambigu
    expect(htmlMZ).toContain('error=ambiguous_zone');
    expect(draftMulti.warnings?.[0]).toContain('ambigu');
  });

  it('4. Le bouton J\'ai déjà un ticket ouvre et active le formulaire natif', async () => {
    await draftService.getOrInitDraft(thibdevRouter.id, adminCtx);

    const draftDir = path.join(tempStorageDir, thibdevRouter.id, 'draft');
    const loginHtml = await fs.readFile(path.join(draftDir, 'login.html'), 'utf-8');

    // 1. L'ancre pointe vers #login-section
    expect(loginHtml).toContain('href="#login-section"');

    // 2. L'attribut id="login-section" est bien inséré sur le conteneur de formulaire
    expect(loginHtml).toContain('id="login-section"');

    // 3. Le gestionnaire JavaScript appelle voucher() et place le focus sur le champ username
    expect(loginHtml).toContain('voucher()');
    expect(loginHtml).toContain('u.focus()');
  });

  it('5. Le formulaire CHAP fonctionne toujours dans la simulation hermétique', async () => {
    await draftService.getOrInitDraft(thibdevRouter.id, adminCtx);

    const preview = await draftService.generateSimulatedPreview(thibdevRouter.id, adminCtx, {
      simulateUser: 'client_thola_test',
    });

    // 1. Résolution de $(if chap-id) sans balises résiduelles
    expect(preview).not.toContain('$(if chap-id)');
    expect(preview).not.toContain('$(endif)');

    // 2. Variables de challenge CHAP simulées
    expect(preview).toContain('hexMD5(\'4\' + document.login.password.value + \'abcdef0123456789abcdef0123456789\')');

    // 3. md5.js inliné pour calcul autonome
    expect(preview).toContain('data-tikwifi-inlined="md5.js"');
    expect(preview).toContain('function hexMD5');

    // 4. Formulaire sendin et doLogin() intacts
    expect(preview).toContain('function doLogin()');
    expect(preview).toContain('name="sendin"');
  });

  it('6. Le bouton Trouver un vendeur ne simule pas une page inexistante', async () => {
    await draftService.getOrInitDraft(thibdevRouter.id, adminCtx);

    const draftDir = path.join(tempStorageDir, thibdevRouter.id, 'draft');
    const loginHtml = await fs.readFile(path.join(draftDir, 'login.html'), 'utf-8');

    // Le lien pointe vers la page réelle /points-de-vente avec contexte
    expect(loginHtml).toContain('/points-de-vente?routerId=RTR-230a61aeaabe413b&amp;zoneId=ZONE-HOTSPOT-LOME-01');
    expect(loginHtml).not.toContain('/page-fictive');
  });

  it('7. Les personnalisations sont conservées et répercutées immédiatement dans les fichiers', async () => {
    await draftService.getOrInitDraft(thibdevRouter.id, adminCtx);

    // Personnalisation des boutons : désactiver le bouton 3, changer le libellé du bouton 1
    const updatedDraft = await draftService.updateVisualConfig(
      thibdevRouter.id,
      {
        buttons: [
          {
            id: 'btn-buy-online',
            type: 'buy_online',
            label: 'Obtenir un Pass Wi-Fi',
            enabled: true,
            order: 1,
            destination: '/buy',
            style: 'primary',
          },
          {
            id: 'btn-has-ticket',
            type: 'has_ticket',
            label: 'Accès avec Ticket',
            enabled: true,
            order: 2,
            destination: '#login-section',
            style: 'secondary',
          },
          {
            id: 'btn-find-vendor',
            type: 'find_vendor',
            label: 'Trouver un vendeur',
            enabled: false, // DÉSACTIVÉ
            order: 3,
            destination: '/points-de-vente',
            style: 'outline',
          },
        ],
      },
      adminCtx
    );

    const draftDir = path.join(tempStorageDir, thibdevRouter.id, 'draft');
    const loginHtml = await fs.readFile(path.join(draftDir, 'login.html'), 'utf-8');

    // Vérifier les libellés personnalisés
    expect(loginHtml).toContain('Obtenir un Pass Wi-Fi');
    expect(loginHtml).toContain('Accès avec Ticket');

    // Le bouton désactivé ne doit plus figurer dans le HTML du portail
    expect(loginHtml).not.toContain('Trouver un vendeur');

    // Vérification de la persistance dans l'entité
    expect(updatedDraft.visualConfig.buttons[0].label).toBe('Obtenir un Pass Wi-Fi');
    expect(updatedDraft.visualConfig.buttons[2].enabled).toBe(false);
  });

  it('8. Aucun fichier physique du routeur MikroTik n\'est modifié', async () => {
    // Appel du service de brouillon
    await draftService.getOrInitDraft(thibdevRouter.id, adminCtx);
    await draftService.generateSimulatedPreview(thibdevRouter.id, adminCtx);

    // Vérifier que la sauvegarde originale d'origine dans backupDir est restée strictement identique
    const backupDir = path.join(tempStorageDir, thibdevRouter.id, 'v5-CPB-a1fc939c13144dc8');
    const originalLogin = await fs.readFile(path.join(backupDir, 'login.html'), 'utf-8');

    expect(originalLogin).toBe(THOLA_WIFI_LOGIN_HTML);
    expect(originalLogin).not.toContain('TIKWIFI:VISUAL_BUTTONS_START');
  });
});
