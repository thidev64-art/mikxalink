import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

import { MIKXALINK_PORTAL_RUNTIME_JS } from '../portal-runtime/mikxalink-portal.runtime';
import {
  MIKXALINK_RUNTIME_FILE_PATH,
  PortalRuntimeContext,
  injectPortalRuntime,
  serializeRuntimeConfig,
  stripMikxalinkRuntimeBlock,
} from '../portal-runtime/portal-runtime-injector';
import { createPortalRuntimeContextResolver } from '../portal-runtime/portal-runtime-context';
import { isCaptivePortalOrigin, isPublicPortalCatalogRead } from '../middlewares/security';
import { CaptivePortalPublishService } from '../services/captive-portal-publish.service';
import { HotspotDraftFileStorage } from '../services/captive-portal-draft.service';
import { InMemoryHotspotPortalDraftRepository } from '../repositories/firestore/captive-portal-draft.repository';

/** Exécute le script du portail dans un bac à sable minimal et retourne window.Mikxalink. */
function loadRuntime(options: { hash?: string; hotspotAttrs?: Record<string, string> } = {}) {
  const submitted: Array<{ action: string; fields: Record<string, string> }> = [];
  const hotspotAttrs = options.hotspotAttrs || {};
  const makeElement = (tag: string): any => {
    const el: any = {
      tagName: tag.toUpperCase(),
      children: [] as any[],
      style: {},
      attrs: {} as Record<string, string>,
      setAttribute(k: string, v: string) { this.attrs[k] = v; },
      getAttribute(k: string) { return k in this.attrs ? this.attrs[k] : null; },
      appendChild(child: any) { this.children.push(child); return child; },
      submit() {
        const fields: Record<string, string> = {};
        for (const c of this.children) fields[c.name] = c.value;
        submitted.push({ action: this.action, fields });
      },
    };
    return el;
  };
  const hotspotEl = {
    getAttribute: (name: string) => {
      const key = name.replace(/^data-/, '');
      return key in hotspotAttrs ? hotspotAttrs[key] : '';
    },
  };
  const document: any = {
    readyState: 'complete',
    body: makeElement('body'),
    getElementById: (id: string) => (id === 'mx-hotspot' ? hotspotEl : null),
    querySelectorAll: () => [],
    createElement: makeElement,
    addEventListener: () => undefined,
  };
  const window: any = {
    location: { hash: options.hash || '', pathname: '/login', search: '', href: '' },
    history: { replaceState: () => undefined },
    MIKXALINK_CONFIG: {
      appBase: 'https://app.example.com',
      apiBase: 'https://api.example.com/api/v1',
      routerId: 'RTR-1',
      zoneId: 'ZON-1',
      plans: [],
    },
    alert: () => undefined,
  };
  vm.runInNewContext(MIKXALINK_PORTAL_RUNTIME_JS, { window, document });
  return { mx: window.Mikxalink, submitted, window };
}

const baseContext: PortalRuntimeContext = {
  apiBase: 'https://api.example.com/api/v1',
  appBase: 'https://app.example.com',
  routerId: 'RTR-1',
  zoneId: 'ZON-1',
  plans: [
    {
      id: 'PLN-1',
      name: 'Pass $(identity) <b>1h</b>',
      description: null,
      priceAmountXOF: 200,
      durationMinutes: 60,
      rateLimit: null,
    },
  ],
};

describe('Composants Mikxalink du portail captif — script du portail', () => {
  it('calcule un MD5 identique à Node pour la connexion CHAP RouterOS', () => {
    const { mx } = loadRuntime();
    const { md5, decodeOctal } = mx._internals;
    expect(md5('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5('The quick brown fox jumps over the lazy dog')).toBe(
      '9e107d9d372bb6826bd81d3542a419d6'
    );
    const chapId = decodeOctal('\\375');
    const challenge = decodeOctal('\\012\\233\\001\\377abc');
    const expected = crypto
      .createHash('md5')
      .update(Buffer.from(chapId + 'CODE1234' + challenge, 'latin1'))
      .digest('hex');
    expect(md5(chapId + 'CODE1234' + challenge)).toBe(expected);
  });

  it('formate les prix et durées en français', () => {
    const { mx } = loadRuntime();
    expect(mx._internals.formatPrice(1500)).toBe('1 500 FCFA');
    expect(mx._internals.formatDuration(60)).toBe('1 h');
    expect(mx._internals.formatDuration(90)).toBe('1 h 30');
    expect(mx._internals.formatDuration(2880)).toBe('2 jours');
  });

  it("construit le lien d'achat avec le routeur, le forfait et l'adresse de connexion du Hotspot", () => {
    const { mx } = loadRuntime({ hotspotAttrs: { 'link-login-only': 'http://wifi.local/login' } });
    const url = new URL(mx._internals.buyUrl('PLN-1'));
    expect(url.origin + url.pathname).toBe('https://app.example.com/buy');
    expect(url.searchParams.get('routerId')).toBe('RTR-1');
    expect(url.searchParams.get('planId')).toBe('PLN-1');
    expect(url.searchParams.get('link-login-only')).toBe('http://wifi.local/login');
    expect(url.searchParams.get('mx-portal')).toBe('1');
  });

  it('ignore les variables RouterOS non remplacées (aperçu hors routeur)', () => {
    const { mx } = loadRuntime({ hotspotAttrs: { 'link-login-only': '$(link-login-only)' } });
    expect(mx._internals.readHotspot().linkLoginOnly).toBe('');
  });

  it('se connecte automatiquement au retour du paiement, mot de passe haché en CHAP', () => {
    const { submitted } = loadRuntime({
      hash: '#mx-u=CODE1234&mx-p=CODE1234',
      hotspotAttrs: {
        'link-login-only': 'http://wifi.local/login',
        'link-orig': 'http%3A%2F%2Fexample.org%2F',
        'chap-id': '\\375',
        'chap-challenge': '\\012\\233',
      },
    });
    expect(submitted).toHaveLength(1);
    expect(submitted[0].action).toBe('http://wifi.local/login');
    expect(submitted[0].fields.username).toBe('CODE1234');
    const expectedHash = crypto
      .createHash('md5')
      .update(Buffer.from('\xfd' + 'CODE1234' + '\x0a\x9b', 'latin1'))
      .digest('hex');
    expect(submitted[0].fields.password).toBe(expectedHash);
    expect(submitted[0].fields.dst).toBe('http://example.org/');
  });

  it("n'envoie rien sans fragment de retour", () => {
    const { submitted } = loadRuntime({
      hotspotAttrs: { 'link-login-only': 'http://wifi.local/login' },
    });
    expect(submitted).toHaveLength(0);
  });
});

describe('Composants Mikxalink du portail captif — ajout au paquet publié', () => {
  const html = (body: string) =>
    Buffer.from(`<!DOCTYPE html><html><head></head><body>${body}</body></html>`, 'utf8');

  it('ne modifie pas un portail sans composant', () => {
    const files = [{ relativePath: 'login.html', buffer: html('<form action="$(link-login-only)"></form>') }];
    const res = injectPortalRuntime(files, baseContext);
    expect(res.injected).toBe(false);
    expect(res.files).toHaveLength(1);
    expect(res.files[0].buffer.toString()).not.toContain('mikxalink');
  });

  it('ajoute le script et la configuration aux pages qui déclarent des composants', () => {
    const files = [
      { relativePath: 'login.html', buffer: html('<div data-mx="forfaits"></div>') },
      { relativePath: 'pages/aide.html', buffer: html('<a data-mx="recuperer">Ticket perdu</a>') },
      { relativePath: 'css/style.css', buffer: Buffer.from('body{}') },
    ];
    const res = injectPortalRuntime(files, baseContext);
    expect(res.injected).toBe(true);
    expect(res.componentPages).toEqual(['login.html', 'pages/aide.html']);
    const login = res.files.find((f) => f.relativePath === 'login.html')!.buffer.toString();
    expect(login).toContain(`<script src="${MIKXALINK_RUNTIME_FILE_PATH}"></script>`);
    expect(login).toContain('data-link-login-only="$(link-login-only)"');
    expect(login.indexOf('mikxalink:runtime:end')).toBeLessThan(login.indexOf('</body>'));
    const aide = res.files.find((f) => f.relativePath === 'pages/aide.html')!.buffer.toString();
    expect(aide).toContain(`<script src="../${MIKXALINK_RUNTIME_FILE_PATH}"></script>`);
    expect(res.files.some((f) => f.relativePath === MIKXALINK_RUNTIME_FILE_PATH)).toBe(true);
  });

  it('protège la configuration contre RouterOS ($) et la fermeture de balise (<)', () => {
    const json = serializeRuntimeConfig(baseContext);
    expect(json).not.toContain('$');
    expect(json).not.toContain('<');
    expect(JSON.parse(json).plans[0].name).toBe('Pass $(identity) <b>1h</b>');
  });

  it("remplace un ancien bloc au lieu de l'empiler (portail récupéré depuis le routeur)", () => {
    const first = injectPortalRuntime(
      [{ relativePath: 'login.html', buffer: html('<div data-mx="forfaits"></div>') }],
      baseContext
    );
    const second = injectPortalRuntime(first.files, baseContext);
    const login = second.files.find((f) => f.relativePath === 'login.html')!.buffer.toString();
    expect(login.match(/mikxalink:runtime:start/g)).toHaveLength(1);
    expect(second.files.filter((f) => f.relativePath === MIKXALINK_RUNTIME_FILE_PATH)).toHaveLength(1);
    expect(stripMikxalinkRuntimeBlock(login)).not.toContain('MIKXALINK_CONFIG');
  });

  it("prévient l'administrateur quand aucun forfait n'est en vente ou que l'application n'est pas configurée", () => {
    const res = injectPortalRuntime(
      [{ relativePath: 'login.html', buffer: html('<div data-mx="forfaits"></div>') }],
      { ...baseContext, appBase: null, plans: [] }
    );
    expect(res.warnings.join(' ')).toMatch(/Aucun forfait/);
    expect(res.warnings.join(' ')).toMatch(/adresse publique de l'application/);
  });
});

describe('Composants Mikxalink du portail captif — contexte et publication', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mx-runtime-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('construit le contexte depuis le catalogue public et la zone du routeur', async () => {
    const resolver = createPortalRuntimeContextResolver({
      catalogService: {
        listPublicPlans: async () => [
          {
            id: 'PLN-1', name: '1 heure', description: 'Rapide', priceAmountXOF: 100,
            currency: 'XOF', durationMinutes: 60, timeAccountingMode: 'calendar_validity',
            calendarExpiryAfterFirstLoginMinutes: null, rateLimit: '2M/2M', dataLimitBytes: null,
            lockToMacOnFirstLogin: false, sharedUsers: 1,
          },
        ],
      },
      routerRepo: { findById: async () => ({ id: 'RTR-1', zoneIds: ['ZON-9'] }) as any },
      apiBaseUrl: 'https://api.example.com/',
      appBaseUrl: 'https://app.example.com/',
    });
    const ctx = await resolver('RTR-1');
    expect(ctx).toMatchObject({
      apiBase: 'https://api.example.com/api/v1',
      appBase: 'https://app.example.com',
      zoneId: 'ZON-9',
      plans: [{ id: 'PLN-1', priceAmountXOF: 100, rateLimit: '2M/2M' }],
    });
  });

  it('refuse une adresse non HTTPS pour les liens du portail', async () => {
    const resolver = createPortalRuntimeContextResolver({
      catalogService: { listPublicPlans: async () => [] },
      routerRepo: { findById: async () => ({ id: 'RTR-1', zoneIds: [] }) as any },
      apiBaseUrl: 'http://api.example.com',
      appBaseUrl: 'javascript:alert(1)',
    });
    const ctx = await resolver('RTR-1');
    expect(ctx?.apiBase).toBeNull();
    expect(ctx?.appBase).toBeNull();
  });

  it('le paquet publié contient le script, validé comme les autres fichiers du portail', async () => {
    const draftRepo = new InMemoryHotspotPortalDraftRepository();
    await draftRepo.save({
      id: 'DRF-1',
      routerId: 'RTR-1',
      hotspotDirectory: 'hotspot',
      visualConfig: {},
      files: [],
    } as any);
    const storage = new HotspotDraftFileStorage(tempDir);
    const draftDir = storage.getDraftDir('RTR-1');
    await fs.mkdir(draftDir, { recursive: true });
    await fs.writeFile(
      path.join(draftDir, 'login.html'),
      '<!DOCTYPE html><html><body><form data-mx="connexion" action="$(link-login-only)"></form><div data-mx="forfaits"></div></body></html>'
    );

    const service = new CaptivePortalPublishService(
      {} as any, {} as any, draftRepo, {} as any, {} as any, {} as any, {} as any,
      undefined, undefined, tempDir
    );
    let calls = 0;
    service.setPortalRuntimeContextResolver(async () => {
      calls++;
      return baseContext;
    });

    const pkg = await service.preparePublishPackage('RTR-1', 'hotspot');
    expect(pkg.files.map((f) => f.relativePath)).toEqual([MIKXALINK_RUNTIME_FILE_PATH, 'login.html']);
    expect(pkg.files[1].buffer.toString()).toContain('MIKXALINK_CONFIG');

    // Aperçu puis publication : même contexte, même empreinte, une seule résolution
    const again = await service.preparePublishPackage('RTR-1', 'hotspot');
    expect(again.packageHash).toBe(pkg.packageHash);
    expect(calls).toBe(1);

    // Le brouillon de l'administrateur n'est jamais modifié
    const draftHtml = await fs.readFile(path.join(draftDir, 'login.html'), 'utf8');
    expect(draftHtml).not.toContain('MIKXALINK_CONFIG');
  });
});

describe('CORS — lecture du catalogue depuis les portails des routeurs', () => {
  it("n'ouvre que la lecture des forfaits publics", () => {
    expect(isPublicPortalCatalogRead('GET', '/api/v1/public/plans')).toBe(true);
    expect(isPublicPortalCatalogRead('OPTIONS', '/api/v1/public/plans/')).toBe(true);
    expect(isPublicPortalCatalogRead('POST', '/api/v1/public/plans')).toBe(false);
    expect(isPublicPortalCatalogRead('GET', '/api/v1/public/orders')).toBe(false);
    expect(isPublicPortalCatalogRead('GET', '/api/v1/public/plans/PLN-1')).toBe(false);
    expect(isPublicPortalCatalogRead('GET', '/api/v1/admin/routers')).toBe(false);
  });

  it('ne reconnaît comme portail captif que les origines HTTP simples', () => {
    expect(isCaptivePortalOrigin('http://10.5.50.1')).toBe(true);
    expect(isCaptivePortalOrigin('http://wifi.thibdev:8080')).toBe(true);
    expect(isCaptivePortalOrigin('https://malicious-attacker.com')).toBe(false);
    expect(isCaptivePortalOrigin('null')).toBe(false);
    expect(isCaptivePortalOrigin('http://evil.com/path')).toBe(false);
  });
});
