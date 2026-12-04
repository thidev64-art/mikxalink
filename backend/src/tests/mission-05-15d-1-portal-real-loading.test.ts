import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { CaptivePortalDraftService } from '../services/captive-portal-draft.service';
import {
  InMemoryAuditLogRepository,
} from './mocks/in-memory-repositories';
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

describe('MISSION 05.15-D.1 — Correction du chargement réel du login.html dans l’éditeur', () => {
  let tempStorageDir: string;
  let backupRepo: MockBackupRepository;
  let draftRepo: MockDraftRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let draftService: CaptivePortalDraftService;

  const adminCtx: ExecutionContext = {
    actorId: 'usr_admin_test',
    actorRole: 'admin',
  };

  const testRouter: RouterEntity = {
    id: 'RTR-230a61aeaabe413b',
    name: 'THIBDEV',
    ipAddress: '10.0.0.2',
    apiPort: 8728,
    credentialsEncrypted: 'enc_cred_test',
    rosVersion: '6.49.6',
    model: 'RB951Ui-2HnD',
    uptimeSeconds: 84000,
    status: 'online',
    isIsolated: false,
    assignedZoneIds: ['ZONE-01'],
    currentActiveSessionsCount: 5,
    lastSeenAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  // Contenu authentique du login.html de THOLA_WIFI (MikroTik THIBDEV)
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

  const MD5_JS_CONTENT = `function hexMD5(s) { return "md5_hash_simulated_" + s.length; }`;

  beforeEach(async () => {
    tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tikwifi-draft-0515d1-'));

    const mockRouterRepo: any = {
      findById: async (id: string) => (id === testRouter.id ? testRouter : null),
      findAll: async () => [testRouter],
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
  });

  afterEach(async () => {
    try {
      await fs.rm(tempStorageDir, { recursive: true, force: true });
    } catch {}
  });

  it('1. Extraction fidèle de la marque et du titre réels depuis le véritable portail THOLA_WIFI', async () => {
    const backupDir = path.join(tempStorageDir, testRouter.id, 'v5-CPB-a1fc939c13144dc8');
    await fs.mkdir(backupDir, { recursive: true });
    await fs.writeFile(path.join(backupDir, 'login.html'), THOLA_WIFI_LOGIN_HTML, 'utf-8');
    await fs.writeFile(path.join(backupDir, 'style.css'), THOLA_WIFI_STYLE_CSS, 'utf-8');
    await fs.writeFile(path.join(backupDir, 'md5.js'), MD5_JS_CONTENT, 'utf-8');

    const realBackup: HotspotPortalBackupEntity = {
      id: 'CPB-a1fc939c13144dc8',
      version: 5,
      routerId: testRouter.id,
      routerName: testRouter.name,
      rosVersion: testRouter.rosVersion,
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
    };
    await backupRepo.create(realBackup);

    const draft = await draftService.getOrInitDraft(testRouter.id, adminCtx);

    // Vérifier que la marque et le titre sont bien extraits comme "THOLA_WIFI" et non "Bienvenue sur le réseau Wi-Fi"
    expect(draft.visualConfig.title).toBe('THOLA_WIFI');
    expect(draft.visualConfig.brandName).toBe('THOLA_WIFI');
    expect(draft.sourceBackupId).toBe('CPB-a1fc939c13144dc8');
  });

  it('2. Auto-migration d’un ancien brouillon générique vers la véritable sauvegarde MikroTik', async () => {
    const realBackupDir = path.join(tempStorageDir, testRouter.id, 'v5-CPB-a1fc939c13144dc8');
    await fs.mkdir(realBackupDir, { recursive: true });
    await fs.writeFile(path.join(realBackupDir, 'login.html'), THOLA_WIFI_LOGIN_HTML, 'utf-8');
    await fs.writeFile(path.join(realBackupDir, 'style.css'), THOLA_WIFI_STYLE_CSS, 'utf-8');
    await fs.writeFile(path.join(realBackupDir, 'md5.js'), MD5_JS_CONTENT, 'utf-8');

    await backupRepo.create({
      id: 'CPB-a1fc939c13144dc8',
      version: 5,
      routerId: testRouter.id,
      routerName: testRouter.name,
      rosVersion: testRouter.rosVersion,
      status: 'completed',
      hotspotDirectory: 'hotspot',
      totalFilesCount: 71,
      filesSavedCount: 71,
      filesSkippedCount: 0,
      totalSizeBytes: 350000,
      storagePath: realBackupDir,
      hasMainLoginFile: true,
      initiatedByUserId: 'usr_admin',
      files: [],
      createdAt: new Date(),
      completedAt: new Date(),
    });

    // Ancien brouillon générique pointant vers starter template
    const draftDir = path.join(tempStorageDir, testRouter.id, 'draft');
    await fs.mkdir(draftDir, { recursive: true });
    await fs.writeFile(
      path.join(draftDir, 'login.html'),
      '<html><body><div class="tw-starter-hotspot"><h1>Portail Captif TikWiFi</h1></div></body></html>',
      'utf-8'
    );

    await draftRepo.save({
      id: 'CPD-old-generic',
      routerId: testRouter.id,
      routerName: testRouter.name,
      rosVersion: testRouter.rosVersion,
      hotspotDirectory: 'hotspot',
      sourceBackupId: 'template-tikwifi-starter',
      sourceBackupVersion: 1,
      status: 'draft',
      visualConfig: {
        title: 'Portail Captif TikWiFi',
        brandName: 'TikWiFi Starter',
        networkSsid: 'TikWiFi_HighSpeed',
        subtitle: 'Sous-titre',
        welcomeText: 'Bienvenue',
        logoUrl: null,
        backgroundImageUrl: null,
        colors: {} as any,
        typography: {} as any,
        layout: {} as any,
        buttons: [],
      },
      files: [],
      storagePath: draftDir,
      isDirty: false,
      lastSynchronizedMode: 'initial',
      lastSavedByUserId: 'usr_admin',
      hasMainLoginFile: true,
      warnings: [],
      createdAt: new Date(Date.now() - 7200000),
      updatedAt: new Date(Date.now() - 7200000),
    });

    const draft = await draftService.getOrInitDraft(testRouter.id, adminCtx);

    // Le brouillon doit avoir été migré vers la sauvegarde v5 réelle
    expect(draft.sourceBackupId).toBe('CPB-a1fc939c13144dc8');
    expect(draft.sourceBackupVersion).toBe(5);
    expect(draft.visualConfig.title).toBe('THOLA_WIFI');
  });

  it('3. Respect de la structure native THOLA_WIFI : pas d’en-tête écrasant et pas d’écrasement CSS du body', async () => {
    const backupDir = path.join(tempStorageDir, testRouter.id, 'v5-CPB-a1fc939c13144dc8');
    await fs.mkdir(backupDir, { recursive: true });
    await fs.writeFile(path.join(backupDir, 'login.html'), THOLA_WIFI_LOGIN_HTML, 'utf-8');
    await fs.writeFile(path.join(backupDir, 'style.css'), THOLA_WIFI_STYLE_CSS, 'utf-8');
    await fs.writeFile(path.join(backupDir, 'md5.js'), MD5_JS_CONTENT, 'utf-8');

    await backupRepo.create({
      id: 'CPB-a1fc939c13144dc8',
      version: 5,
      routerId: testRouter.id,
      routerName: testRouter.name,
      rosVersion: testRouter.rosVersion,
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

    await draftService.getOrInitDraft(testRouter.id, adminCtx);

    const draftDir = path.join(tempStorageDir, testRouter.id, 'draft');
    const updatedLogin = await fs.readFile(path.join(draftDir, 'login.html'), 'utf-8');

    // 1. L'élément de marque natif THOLA_WIFI doit être préservé
    expect(updatedLogin).toContain('<h3 class="brand">THOLA_WIFI</h3>');

    // 2. L'ancien en-tête invasif TIKWIFI:VISUAL_HEADER ne doit PAS être inséré avant sendin
    expect(updatedLogin).not.toContain('<!-- TIKWIFI:VISUAL_HEADER_START -->');

    // 3. Les boutons natifs Voucher et Compte doivent être préservés
    expect(updatedLogin).toContain('id="btnvrc"');
    expect(updatedLogin).toContain('Voucher');
    expect(updatedLogin).toContain('id="btnmem"');
    expect(updatedLogin).toContain('Compte');

    // 4. La table des tarifs doit être préservée intacte
    expect(updatedLogin).toContain('NOS TARIFS');
    expect(updatedLogin).toContain('100 Fr');
    expect(updatedLogin).toContain('200 Fr');

    // 5. Le CSS généré ne doit pas forcer un body dark mode qui détruit le thème original
    const themeCss = await fs.readFile(path.join(draftDir, 'css', 'tikwifi-theme.css'), 'utf-8');
    expect(themeCss).not.toContain('background-color: var(--tw-color-bg);');
  });

  it('4. Simulation hermétique de l’aperçu : évaluation de CHAP, inlining de md5.js et variables RouterOS', async () => {
    const backupDir = path.join(tempStorageDir, testRouter.id, 'v5-CPB-a1fc939c13144dc8');
    await fs.mkdir(backupDir, { recursive: true });
    await fs.writeFile(path.join(backupDir, 'login.html'), THOLA_WIFI_LOGIN_HTML, 'utf-8');
    await fs.writeFile(path.join(backupDir, 'style.css'), THOLA_WIFI_STYLE_CSS, 'utf-8');
    await fs.writeFile(path.join(backupDir, 'md5.js'), MD5_JS_CONTENT, 'utf-8');

    await backupRepo.create({
      id: 'CPB-a1fc939c13144dc8',
      version: 5,
      routerId: testRouter.id,
      routerName: testRouter.name,
      rosVersion: testRouter.rosVersion,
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

    const preview = await draftService.generateSimulatedPreview(testRouter.id, adminCtx, {
      simulateUser: 'client_passbay_test',
    });

    // 1. Présence des éléments phares du portail THOLA_WIFI
    expect(preview).toContain('THOLA_WIFI');
    expect(preview).toContain('Voucher');
    expect(preview).toContain('Compte');
    expect(preview).toContain('NOS TARIFS');
    expect(preview).toContain('client_passbay_test');

    // 2. $(if chap-id) a été évalué sans laisser de balise RouterOS brute non interprétée
    expect(preview).not.toContain('$(if chap-id)');
    expect(preview).not.toContain('$(endif)');
    expect(preview).toContain('function doLogin()');

    // 3. md5.js a été inliné dans une balise <script data-tikwifi-inlined="md5.js">
    expect(preview).toContain('data-tikwifi-inlined="md5.js"');
    expect(preview).toContain('hexMD5');

    // 4. style.css a été inliné dans une balise <style data-tikwifi-source="style.css">
    expect(preview).toContain('data-tikwifi-source="style.css"');
  });
});
