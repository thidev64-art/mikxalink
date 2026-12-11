import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { CaptivePortalDraftService } from '../services/captive-portal-draft.service';
import { RouterEntity } from '../domain/types';
import { ExecutionContext } from '../services/interfaces/context.interface';
import { PortalRuntimeContext } from '../portal-runtime/portal-runtime-injector';

describe('Studio du portail captif — aperçu en direct', () => {
  let tempDir: string;
  let service: CaptivePortalDraftService;
  let drafts: any[];
  let routerReads: number;
  let draftReads: number;

  const admin: ExecutionContext = { actorId: 'adm', actorRole: 'admin' };
  const router: RouterEntity = {
    id: 'RTR-STUDIO',
    name: 'Hotel-Plage',
    model: 'hAP',
    rosVersion: 'v6',
    ipAddress: '10.0.0.2',
    apiPort: 8728,
    credentialsEncrypted: 'x',
    status: 'online',
    zoneIds: ['ZON-1'],
    currentVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const runtimeContext: PortalRuntimeContext = {
    apiBase: 'https://api.example.com/api/v1',
    appBase: 'https://app.example.com',
    routerId: router.id,
    zoneId: 'ZON-1',
    plans: [
      { id: 'PLN-1', name: 'Pass 1h', description: null, priceAmountXOF: 100, durationMinutes: 60, rateLimit: null },
    ],
  };

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mx-studio-'));
    drafts = [];
    routerReads = 0;
    draftReads = 0;
    service = new CaptivePortalDraftService(
      {
        findById: async (id: string) => {
          routerReads++;
          return id === router.id ? router : null;
        },
      } as any,
      { findByRouterId: async () => [], findById: async () => null } as any,
      {
        findByRouterId: async (routerId: string) => {
          draftReads++;
          return drafts.find((d) => d.routerId === routerId) || null;
        },
        save: async (d: any) => {
          drafts = drafts.filter((x) => x.routerId !== d.routerId).concat(d);
          return d;
        },
        deleteByRouterId: async () => undefined,
      } as any,
      { createLog: async (l: any) => l } as any,
      tempDir
    );
    await service.getOrInitDraft(router.id, admin, undefined, true);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("rend le code non enregistré de l'éditeur sans toucher au brouillon", async () => {
    const unsaved = '<!DOCTYPE html><html><body><h1>Bienvenue $(identity)</h1></body></html>';
    const html = await service.generateSimulatedPreview(router.id, admin, {
      overrides: { 'login.html': unsaved },
    });
    expect(html).toContain('<h1>Bienvenue');
    const onDisk = await fs.readFile(path.join(tempDir, router.id, 'draft', 'login.html'), 'utf8');
    expect(onDisk).not.toContain('<h1>Bienvenue');
  });

  it('utilise aussi la feuille de style non enregistrée', async () => {
    const html = await service.generateSimulatedPreview(router.id, admin, {
      overrides: {
        'login.html': '<html><head><link rel="stylesheet" href="css/maison.css"></head><body></body></html>',
        'css/maison.css': 'body { background: #123456; }',
      },
    });
    expect(html).toContain('#123456');
  });

  it('ne relit pas Firestore à chaque frappe (identité gardée en mémoire)', async () => {
    const before = { routerReads, draftReads };
    for (let i = 0; i < 5; i++) {
      await service.generateSimulatedPreview(router.id, admin, {
        overrides: { 'login.html': `<html><body>v${i}</body></html>` },
      });
    }
    expect(routerReads - before.routerReads).toBeLessThanOrEqual(1);
    expect(draftReads - before.draftReads).toBeLessThanOrEqual(1);
  });

  it("active les composants Mikxalink dans l'aperçu, en mode simulé", async () => {
    let resolverCalls = 0;
    service.setPortalRuntimeContextResolver(async () => {
      resolverCalls++;
      return runtimeContext;
    });
    const page = '<html><body><div data-mx="forfaits"></div><form data-mx="connexion"></form></body></html>';
    const html = await service.generateSimulatedPreview(router.id, admin, { overrides: { 'login.html': page } });
    expect(html).toContain('"preview":true');
    expect(html).toContain('Pass 1h');
    expect(html).toContain('window.Mikxalink');
    // Le simulateur générique ne double pas les formulaires des composants
    expect(html).toContain("if (f.getAttribute('data-mx')) return;");
    await service.generateSimulatedPreview(router.id, admin, { overrides: { 'login.html': page } });
    expect(resolverCalls).toBe(1);
  });

  it("n'ajoute rien à un portail sans composant", async () => {
    service.setPortalRuntimeContextResolver(async () => runtimeContext);
    const html = await service.generateSimulatedPreview(router.id, admin, {
      overrides: { 'login.html': '<html><body><form action="$(link-login-only)"></form></body></html>' },
    });
    expect(html).not.toContain('MIKXALINK_CONFIG');
  });

  it("valide strictement le corps de l'aperçu en direct (chemins, taille, nombre)", async () => {
    const { livePreviewBodySchema } = await import('../routes/captive-portal.routes');
    expect(livePreviewBodySchema.safeParse({ files: { 'login.html': '<html></html>', 'css/a.css': '' } }).success).toBe(true);
    expect(livePreviewBodySchema.safeParse({ files: { '../secret.txt': 'x' } }).success).toBe(false);
    expect(livePreviewBodySchema.safeParse({ files: { '/etc/passwd': 'x' } }).success).toBe(false);
    expect(livePreviewBodySchema.safeParse({ files: { 'login.html': 'x'.repeat(1_000_001) } }).success).toBe(false);
    const many: Record<string, string> = {};
    for (let i = 0; i < 41; i++) many[`f${i}.css`] = '';
    expect(livePreviewBodySchema.safeParse({ files: many }).success).toBe(false);
    expect(livePreviewBodySchema.safeParse({ files: {}, extra: 1 }).success).toBe(false);
  });

  describe('fichiers du studio', () => {
    const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);

    it('importe une image valide et la liste dans le brouillon', async () => {
      const draft = await service.uploadDraftAsset(router.id, 'img/logo.png', PNG.toString('base64'), admin);
      expect(draft.files.some((f: any) => f.relativePath === 'img/logo.png')).toBe(true);
      expect(draft.isDirty).toBe(true);
    });

    it('refuse un fichier déguisé en image et les types non autorisés', async () => {
      await expect(
        service.uploadDraftAsset(router.id, 'img/logo.png', Buffer.from('MZ fake exe').toString('base64'), admin)
      ).rejects.toThrow(/ne correspond pas/);
      await expect(
        service.uploadDraftAsset(router.id, 'img/script.js', Buffer.from('x').toString('base64'), admin)
      ).rejects.toThrow(/non accepté/);
    });

    it('renomme sans écraser et protège login.html', async () => {
      await service.uploadDraftAsset(router.id, 'img/a.png', PNG.toString('base64'), admin);
      await service.uploadDraftAsset(router.id, 'img/b.png', PNG.toString('base64'), admin);
      await expect(service.renameDraftFile(router.id, 'img/a.png', 'img/b.png', admin)).rejects.toThrow(/existe déjà/);
      await expect(service.renameDraftFile(router.id, 'img/a.png', 'img/a.jpg', admin)).rejects.toThrow(/extension/);
      await expect(service.renameDraftFile(router.id, 'login.html', 'old.html', admin)).rejects.toThrow(/login.html/);
      const draft = await service.renameDraftFile(router.id, 'img/a.png', 'images/logo.png', admin);
      const paths = draft.files.map((f: any) => f.relativePath);
      expect(paths).toContain('images/logo.png');
      expect(paths).not.toContain('img/a.png');
    });

    it('supprime un fichier mais jamais login.html', async () => {
      await service.uploadDraftAsset(router.id, 'img/a.png', PNG.toString('base64'), admin);
      const draft = await service.deleteDraftFileFromStudio(router.id, 'img/a.png', admin);
      expect(draft.files.some((f: any) => f.relativePath === 'img/a.png')).toBe(false);
      await expect(service.deleteDraftFileFromStudio(router.id, 'login.html', admin)).rejects.toThrow(/login.html/);
    });

    it("garde les repères de sélection et le script du studio dans l'aperçu", async () => {
      const agent =
        '<script>(function(){var el=document.querySelector(\'[data-mx-sid="\' + 3 + \'"]\');window.parent.postMessage({type:"mx-studio-ready"},"*");})();</script>';
      const html = await service.generateSimulatedPreview(router.id, admin, {
        overrides: {
          'login.html': '<html><body data-mx-sid="1"><h1 data-mx-sid="2">Salut</h1><img data-mx-sid="3" src="img/x.png">' + agent + '</body></html>',
        },
      });
      expect(html).toContain('<h1 data-mx-sid="2">Salut</h1>');
      expect(html).toContain('mx-studio-ready');
      expect(html).toContain('data-mx-sid="3"');
    });
  });
});
