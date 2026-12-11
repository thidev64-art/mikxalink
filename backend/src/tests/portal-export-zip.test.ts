import { describe, it, expect } from 'vitest';
import * as zlib from 'zlib';
import { buildZip, crc32 } from '../domain/utils/zip-writer';

/** Lecteur ZIP minimal (répertoire central) pour vérifier l'archive produite. */
function readZip(buf: Buffer): Array<{ name: string; data: Buffer }> {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out: Array<{ name: string; data: Buffer }> = [];
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString('utf8');
    const lnlen = buf.readUInt16LE(local + 26);
    const body = buf.slice(local + 30 + lnlen, local + 30 + lnlen + csize);
    const data = method === 8 ? zlib.inflateRawSync(body) : body;
    expect(crc32(data)).toBe(crc);
    out.push({ name, data });
    p += 46 + nlen;
  }
  return out;
}

describe('Export du portail en archive ZIP', () => {
  it('produit une archive relisible : dossiers, accents, texte compressé, image stockée', () => {
    const html = Buffer.from('<html><body>' + 'Forfait été '.repeat(200) + '</body></html>');
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5]);
    const zip = buildZip([
      { path: 'login.html', data: html },
      { path: 'img/logo é.png', data: png },
      { path: 'css/vide.css', data: Buffer.alloc(0) },
    ]);
    const files = readZip(zip);
    expect(files.map((f) => f.name)).toEqual(['login.html', 'img/logo é.png', 'css/vide.css']);
    expect(files[0].data.equals(html)).toBe(true);
    expect(files[1].data.equals(png)).toBe(true);
    expect(files[2].data.length).toBe(0);
    expect(zip.length).toBeLessThan(html.length); // le HTML répétitif est bien compressé
  });

  it('crc32 conforme', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });
});

describe('Import d’un portail depuis un ZIP', () => {
  const ctx = { actorId: 'admin', actorRole: 'admin' as const };
  const router = { id: 'RTR-Z', name: 'Z', status: 'online' };
  async function makeService() {
    const fs = await import('fs/promises');
    const os = await import('os');
    const path = await import('path');
    const { CaptivePortalDraftService } = await import('../services/captive-portal-draft.service');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mx-zip-'));
    let drafts: any[] = [];
    const service = new CaptivePortalDraftService(
      { findById: async (id: string) => (id === router.id ? router : null), findAll: async () => [router] } as any,
      { findByRouterId: async () => [], findById: async () => null } as any,
      {
        findByRouterId: async (r: string) => drafts.find((d) => d.routerId === r) || null,
        save: async (e: any) => {
          drafts = drafts.filter((d) => d.routerId !== e.routerId).concat(e);
          return e;
        },
        deleteByRouterId: async () => undefined,
      } as any,
      { createLog: async (l: any) => l } as any,
      dir
    );
    return { service, cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
  }
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

  it('aller-retour avec l’export, dossier englobant retiré, fichiers parasites et types refusés écartés', async () => {
    const { service, cleanup } = await makeService();
    try {
      const zip = buildZip([
        { path: 'hotspot/login.html', data: Buffer.from('<html>$(link-login-only) Été</html>') },
        { path: 'hotspot/css/style.css', data: Buffer.from('body{}') },
        { path: 'hotspot/img/logo.png', data: png },
        { path: 'hotspot/img/faux.png', data: Buffer.from('MZ exécutable') },
        { path: 'hotspot/outil.exe', data: Buffer.from('MZ') },
        { path: 'hotspot/.DS_Store', data: Buffer.from('x') },
      ]);
      const r = await service.importDraftZip(router.id, zip.toString('base64'), ctx as any);
      expect(r.stripPrefix).toBe('hotspot');
      expect(r.importedCount).toBe(3);
      expect(r.skipped.join(' | ')).toMatch(/faux\.png.*outil\.exe|outil\.exe.*faux\.png/);
      expect(r.draft.files.map((f) => f.relativePath).sort()).toEqual(['css/style.css', 'img/logo.png', 'login.html']);

      // L'export redonne exactement les mêmes fichiers
      const exported = await service.exportDraftZip(router.id, ctx as any);
      const back = readZip(exported.buffer);
      expect(back.find((f) => f.name === 'login.html')!.data.toString()).toBe('<html>$(link-login-only) Été</html>');

      // Un second import remplace tout le brouillon (pas de fichiers orphelins)
      await service.importDraftZip(router.id, buildZip([{ path: 'login.html', data: Buffer.from('<p>v2</p>') }]).toString('base64'), ctx as any);
      const again = readZip((await service.exportDraftZip(router.id, ctx as any)).buffer);
      expect(again.map((f) => f.name)).toEqual(['login.html']);
    } finally {
      await cleanup();
    }
  });

  it('refuse les archives dangereuses ou invalides sans toucher au brouillon', async () => {
    const { service, cleanup } = await makeService();
    try {
      await service.importDraftZip(router.id, buildZip([{ path: 'login.html', data: Buffer.from('<p>ok</p>') }]).toString('base64'), ctx as any);
      const tryImport = (b: Buffer) => service.importDraftZip(router.id, b.toString('base64'), ctx as any);

      await expect(tryImport(buildZip([{ path: '../../etc/x.html', data: Buffer.from('x') }]))).rejects.toThrow(/Chemin refusé/);
      await expect(tryImport(buildZip([{ path: 'index.html', data: Buffer.from('x') }]))).rejects.toThrow(/login\.html/);
      await expect(tryImport(Buffer.from('pas un zip'))).rejects.toThrow(/archive ZIP valide/);

      // Bombe ZIP : taille annoncée faible, contenu réel énorme → arrêt pendant la décompression
      const bomb = buildZip([{ path: 'login.html', data: Buffer.alloc(3 * 1024 * 1024, 0x41) }]);
      const eocd = bomb.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
      const cd = bomb.readUInt32LE(eocd + 16);
      bomb.writeUInt32LE(1000, cd + 24); // taille décompressée mensongère
      await expect(tryImport(bomb)).rejects.toThrow(/décompresser|corrompu/);

      const still = readZip((await service.exportDraftZip(router.id, ctx as any)).buffer);
      expect(still.map((f) => f.data.toString())).toEqual(['<p>ok</p>']);
    } finally {
      await cleanup();
    }
  });
});
