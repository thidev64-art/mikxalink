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
import { validatePublicPortalBaseUrl } from '../domain/utils/security.utils';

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

describe('MISSION 05.16-A.1 — Sécurisation des destinations du portail THOLA_WIFI', () => {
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
    rosVersion: 'v6',
    status: 'online',
    zoneIds: ['ZONE-HOTSPOT-LOME-01'],
    totalTicketsCount: 42,
    activeTicketsCount: 15,
    lastSeenAt: new Date(),
    credentialsEncrypted: 'mock-enc',
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const THOLA_WIFI_LOGIN_HTML = `<!DOCTYPE html>
<html>
<head>
    <title id="title"></title>
    <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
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
            <div class="box"><h3 class="brand">THOLA_WIFI</h3></div>
            <div class="box">
                <button id="btnvrc" class="small-button" onclick="voucher();">Voucher</button>
                <button id="btnmem" class="small-button" onclick="member();">Compte</button>
            </div>
            <div class="box" id="infologin"></div>
            <form autocomplete="off" name="login" action="$(link-login-only)" method="post" $(if chap-id) onSubmit="return doLogin()" $(endif)>
                <input type="hidden" name="dst" value="$(link-orig)" />
                <input class="username" name="username" type="text" value="$(username)" />
                <input class="password" name="password" type="password" placeholder="Password" />
                <input type="submit" value="Connecter" />
            </form>
            <div class="box" style="color:#000;">
                <i>Alimentation générale, produits cosmétiques & divers</i><br />
                <i>Techniciens <a style="color:#000; text-decoration:underline;" href="wa.me/22899703399">98 17 16 51 / 91 92 59 63</a></i>
            </div>
        </div>
</body>
</html>`;

  const THOLA_WIFI_STYLE_CSS = `body { font-family: sans-serif; background: #ffffff; }
.main { background: #3B5998; color: #fff; max-width: 300px; margin: auto; }`;

  const MD5_JS = `function hexMD5(s) { return "md5_hash"; }`;

  beforeEach(async () => {
    tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tikwifi-dest-sec-'));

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

    // Initialiser une sauvegarde v5 avec les fichiers originaux THOLA_WIFI
    const backupDir = path.join(tempStorageDir, thibdevRouter.id, 'v5-CPB-a1fc939c13144dc8');
    await fs.mkdir(backupDir, { recursive: true });
    await fs.writeFile(path.join(backupDir, 'login.html'), THOLA_WIFI_LOGIN_HTML, 'utf-8');
    await fs.writeFile(path.join(backupDir, 'style.css'), THOLA_WIFI_STYLE_CSS, 'utf-8');
    await fs.writeFile(path.join(backupDir, 'md5.js'), MD5_JS, 'utf-8');

    await backupRepo.create({
      id: 'CPB-a1fc939c13144dc8',
      version: 5,
      routerId: thibdevRouter.id,
      routerName: thibdevRouter.name,
      rosVersion: thibdevRouter.rosVersion,
      status: 'completed',
      hotspotDirectory: 'hotspot',
      totalFilesCount: 3,
      filesSavedCount: 3,
      filesSkippedCount: 0,
      totalSizeBytes: 3000,
      storagePath: backupDir,
      hasMainLoginFile: true,
      initiatedByUserId: 'usr_admin',
      files: [],
      createdAt: new Date(),
      completedAt: new Date(),
    });
  });

  afterEach(async () => {
    delete process.env.PUBLIC_APP_URL;
    try {
      await fs.rm(tempStorageDir, { recursive: true, force: true });
    } catch {}
  });

  it('1. PUBLIC_APP_URL absent : désactive le bouton, affiche une alerte et interdit les URL relatives ou inventées', async () => {
    delete process.env.PUBLIC_APP_URL;

    // Test de la fonction de validation unitaire
    const val = validatePublicPortalBaseUrl(undefined);
    expect(val.isValid).toBe(false);
    expect(val.errorReason).toContain('PUBLIC_APP_URL est absent');

    // Chargement du brouillon
    const draft = await draftService.getOrInitDraft(thibdevRouter.id, adminCtx);

    // Vérifier l'alerte explicite dans le brouillon
    expect(draft.warnings).toBeDefined();
    expect(draft.warnings?.some((w) => w.toLowerCase().includes('public_app_url') || w.toLowerCase().includes('configuration requise'))).toBe(true);

    const draftDir = path.join(tempStorageDir, thibdevRouter.id, 'draft');
    const loginHtml = await fs.readFile(path.join(draftDir, 'login.html'), 'utf-8');

    // Interdiction formelle des URL relatives /buy et d'un domaine inventé
    expect(loginHtml).not.toContain('href="/buy');
    expect(loginHtml).not.toContain('href="https://example.com');
    expect(loginHtml).not.toContain('href="https://tikwifi.com');

    // Le bouton Acheter un ticket doit être désactivé dans la configuration
    const buyBtn = draft.visualConfig.buttons.find((b) => b.type === 'buy_online');
    expect(buyBtn?.enabled).toBe(false);

    // Et dans le HTML généré, aucun lien actif vers /buy n'est présent
    expect(loginHtml).not.toContain('href="/buy');
    expect(loginHtml).not.toContain('href="http://');

    // Si le bouton buy_online est forcé actif dans le moteur de rendu, il doit être rendu neutralisé (disabled)
    const forcedHtml = (draftService as any).renderVisualButtonsHtml([
      {
        id: 'btn-buy-online',
        type: 'buy_online',
        label: 'Acheter un ticket',
        enabled: true,
        order: 1,
        destination: '/buy',
        style: 'primary',
      },
    ]);
    expect(forcedHtml).toMatch(/tw-btn-disabled|aria-disabled="true"|data-btn-disabled="true"/);
    expect(forcedHtml).not.toContain('href="/buy');
  });

  it('2. PUBLIC_APP_URL avec localhost : rejet strict de localhost et des adresses IP de bouclage', async () => {
    process.env.PUBLIC_APP_URL = 'http://localhost:3000';

    const valHttpLocal = validatePublicPortalBaseUrl('http://localhost:3000');
    expect(valHttpLocal.isValid).toBe(false);
    expect(valHttpLocal.errorReason).toMatch(/(localhost|HTTPS)/i);

    const valHttpsLocal = validatePublicPortalBaseUrl('https://localhost');
    expect(valHttpsLocal.isValid).toBe(false);
    expect(valHttpsLocal.errorReason).toContain('localhost');

    const valLoopback = validatePublicPortalBaseUrl('https://127.0.0.1:5000');
    expect(valLoopback.isValid).toBe(false);
    expect(valLoopback.errorReason).toMatch(/(bouclage|privée|interdite)/i);

    const draft = await draftService.getOrInitDraft(thibdevRouter.id, adminCtx);
    const draftDir = path.join(tempStorageDir, thibdevRouter.id, 'draft');
    const loginHtml = await fs.readFile(path.join(draftDir, 'login.html'), 'utf-8');

    // Rejet : aucun lien vers localhost ne doit apparaître
    expect(loginHtml).not.toContain('localhost:3000/buy');
    expect(loginHtml).not.toContain('localhost/buy');
    expect(draft.warnings?.some((w) => w.includes('localhost') || w.includes('PUBLIC_APP_URL'))).toBe(true);
  });

  it('3. PUBLIC_APP_URL avec une URL HTTP : rejet strict et exigence impérative de HTTPS', async () => {
    process.env.PUBLIC_APP_URL = 'http://wifi.tikwifi.com';

    const valHttp = validatePublicPortalBaseUrl('http://wifi.tikwifi.com');
    expect(valHttp.isValid).toBe(false);
    expect(valHttp.errorReason).toContain('protocole sécurisé HTTPS');

    const draft = await draftService.getOrInitDraft(thibdevRouter.id, adminCtx);
    const draftDir = path.join(tempStorageDir, thibdevRouter.id, 'draft');
    const loginHtml = await fs.readFile(path.join(draftDir, 'login.html'), 'utf-8');

    // Doit refuser l'URL non sécurisée
    expect(loginHtml).not.toContain('http://wifi.tikwifi.com/buy');
    expect(draft.warnings?.some((w) => w.includes('HTTPS') || w.includes('PUBLIC_APP_URL'))).toBe(true);
  });

  it('4. URL HTTPS valide : activation et destination absolue HTTPS issue de PUBLIC_APP_URL', async () => {
    process.env.PUBLIC_APP_URL = 'https://wifi.tikwifi.com';

    const val = validatePublicPortalBaseUrl('https://wifi.tikwifi.com');
    expect(val.isValid).toBe(true);
    expect(val.normalizedUrl).toBe('https://wifi.tikwifi.com');

    // Forcer l'activation des boutons
    const draft = await draftService.getOrInitDraft(thibdevRouter.id, adminCtx);
    await draftService.updateVisualConfig(
      thibdevRouter.id,
      {
        buttons: [
          {
            id: 'btn-buy-online',
            type: 'buy_online',
            label: 'Acheter un ticket',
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
            label: 'Trouver un vendeur',
            enabled: true,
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

    // L'URL du bouton doit être absolue, en HTTPS, sans URL relative
    expect(loginHtml).toContain('href="https://wifi.tikwifi.com/buy?routerId=RTR-230a61aeaabe413b&amp;zoneId=ZONE-HOTSPOT-LOME-01"');
    expect(loginHtml).not.toContain('href="/buy');
  });

  it('5. Routeur associé à une seule zone : auto-sélection déterministe', async () => {
    process.env.PUBLIC_APP_URL = 'https://wifi.tikwifi.com';

    const draft = await draftService.getOrInitDraft(thibdevRouter.id, adminCtx);
    expect(draft.visualConfig.selectedZoneId).toBe('ZONE-HOTSPOT-LOME-01');

    const draftDir = path.join(tempStorageDir, thibdevRouter.id, 'draft');
    const loginHtml = await fs.readFile(path.join(draftDir, 'login.html'), 'utf-8');

    expect(loginHtml).toContain('zoneId=ZONE-HOTSPOT-LOME-01');
    expect(loginHtml).not.toContain('error=ambiguous_zone');
    expect(loginHtml).not.toContain('error=no_zone_assigned');
  });

  it('6. Routeur associé à plusieurs zones : refus de choix arbitraire et alerte d\'ambiguïté', async () => {
    process.env.PUBLIC_APP_URL = 'https://wifi.tikwifi.com';

    const routerMulti: RouterEntity = {
      ...thibdevRouter,
      id: 'RTR-MULTI-ZONES-TEST',
      zoneIds: ['ZONE-HOTSPOT-CENTRE', 'ZONE-HOTSPOT-PLAGE'],
    };

    const mockMultiRepo: any = {
      findById: async (id: string) => (id === routerMulti.id ? routerMulti : null),
    };

    const serviceMulti = new CaptivePortalDraftService(
      mockMultiRepo,
      backupRepo as any,
      draftRepo as any,
      auditLogRepo,
      tempStorageDir
    );

    const backupDir = path.join(tempStorageDir, routerMulti.id, 'v1');
    await fs.mkdir(backupDir, { recursive: true });
    await fs.writeFile(path.join(backupDir, 'login.html'), THOLA_WIFI_LOGIN_HTML, 'utf-8');
    await backupRepo.create({
      id: 'CPB-MULTI-1',
      version: 1,
      routerId: routerMulti.id,
      routerName: routerMulti.name,
      rosVersion: routerMulti.rosVersion,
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

    const draftMulti = await serviceMulti.getOrInitDraft(routerMulti.id, adminCtx);

    // Cas sans sélection : ne doit pas choisir arbitrairement
    expect(draftMulti.visualConfig.selectedZoneId).toBeNull();
    expect(draftMulti.warnings?.some((w) => w.toLowerCase().includes('ambigu'))).toBe(true);

    const draftDir = path.join(tempStorageDir, routerMulti.id, 'draft');
    const loginHtml = await fs.readFile(path.join(draftDir, 'login.html'), 'utf-8');
    expect(loginHtml).toContain('error=ambiguous_zone');

    // Cas avec sélection explicite : l'administrateur choisit la zone PLAGE
    await serviceMulti.updateVisualConfig(
      routerMulti.id,
      {
        selectedZoneId: 'ZONE-HOTSPOT-PLAGE',
        buttons: [
          {
            id: 'btn-buy-online',
            type: 'buy_online',
            label: 'Acheter un ticket',
            enabled: true,
            order: 1,
            destination: '/buy',
            style: 'primary',
          },
        ],
      },
      adminCtx
    );

    const updatedHtml = await fs.readFile(path.join(draftDir, 'login.html'), 'utf-8');
    expect(updatedHtml).toContain('zoneId=ZONE-HOTSPOT-PLAGE');
    expect(updatedHtml).not.toContain('error=ambiguous_zone');
  });

  it('7. Absence de zone : refus d\'inventer une zone et alerte explicite', async () => {
    process.env.PUBLIC_APP_URL = 'https://wifi.tikwifi.com';

    const routerNoZone: RouterEntity = {
      ...thibdevRouter,
      id: 'RTR-ZERO-ZONE',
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
      id: 'CPB-ZERO-1',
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

    const draft = await serviceNoZone.getOrInitDraft(routerNoZone.id, adminCtx);

    expect(draft.visualConfig.selectedZoneId).toBeNull();
    expect(draft.warnings?.some((w) => w.includes('aucune zone commerciale Wi-Fi'))).toBe(true);

    const draftDir = path.join(tempStorageDir, routerNoZone.id, 'draft');
    const loginHtml = await fs.readFile(path.join(draftDir, 'login.html'), 'utf-8');
    expect(loginHtml).toContain('error=no_zone_assigned');
  });

  it('8. Conservation stricte des paramètres et même base HTTPS dans les deux destinations commerciales', async () => {
    process.env.PUBLIC_APP_URL = 'https://wifi.tikwifi.com';

    await draftService.getOrInitDraft(thibdevRouter.id, adminCtx);

    await draftService.updateVisualConfig(
      thibdevRouter.id,
      {
        buttons: [
          {
            id: 'btn-buy-online',
            type: 'buy_online',
            label: 'Acheter un ticket',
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
            label: 'Trouver un vendeur',
            enabled: true,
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

    // Les deux URL doivent pointer sur https://wifi.tikwifi.com avec routerId et zoneId
    const buyUrlExpected = 'https://wifi.tikwifi.com/buy?routerId=RTR-230a61aeaabe413b&amp;zoneId=ZONE-HOTSPOT-LOME-01';
    const vendorUrlExpected = 'https://wifi.tikwifi.com/points-de-vente?routerId=RTR-230a61aeaabe413b&amp;zoneId=ZONE-HOTSPOT-LOME-01';

    expect(loginHtml).toContain(`href="${buyUrlExpected}"`);
    expect(loginHtml).toContain(`href="${vendorUrlExpected}"`);

    // Vérifier que les numéros de contact existants dans THOLA_WIFI sont vérifiés et préservés
    expect(loginHtml).toContain('98 17 16 51 / 91 92 59 63');
    expect(loginHtml).toContain('Alimentation générale, produits cosmétiques & divers');
  });

  it('9. Bouton J\'ai déjà un ticket : fonctionnement local strictly preserved', async () => {
    process.env.PUBLIC_APP_URL = 'https://wifi.tikwifi.com';

    await draftService.getOrInitDraft(thibdevRouter.id, adminCtx);
    const draftDir = path.join(tempStorageDir, thibdevRouter.id, 'draft');
    const loginHtml = await fs.readFile(path.join(draftDir, 'login.html'), 'utf-8');

    // Doit cibler #login-section
    expect(loginHtml).toContain('href="#login-section"');
    expect(loginHtml).toContain("voucher()");
    expect(loginHtml).toContain("document.login.username");

    // Le formulaire natif MikroTik et les variables RouterOS doivent rester intacts
    expect(loginHtml).toContain('<form autocomplete="off" name="login"');
    expect(loginHtml).toContain('<form name="sendin"');
    expect(loginHtml).toContain('$(chap-id)');
    expect(loginHtml).toContain('$(link-login-only)');
    expect(loginHtml).toContain('$(username)');
  });
});
