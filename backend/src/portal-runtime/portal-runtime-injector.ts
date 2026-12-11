import { MIKXALINK_PORTAL_RUNTIME_JS, MIKXALINK_PORTAL_RUNTIME_VERSION } from './mikxalink-portal.runtime';

/**
 * Ajout automatique des composants fonctionnels Mikxalink à un paquet de portail captif.
 *
 * Le brouillon de l'administrateur reste intact : l'injection ne touche que le paquet publié.
 * Elle n'a lieu que si au moins une page HTML déclare un composant (attribut data-mx).
 */

export const MIKXALINK_RUNTIME_FILE_PATH = 'mikxalink/portal-v1.js';
const BLOCK_START = '<!-- mikxalink:runtime:start -->';
const BLOCK_END = '<!-- mikxalink:runtime:end -->';
const BLOCK_REGEX = /<!-- mikxalink:runtime:start -->[\s\S]*?<!-- mikxalink:runtime:end -->\s*/g;
const COMPONENT_REGEX = /\bdata-mx\s*=\s*["']?[a-z]/i;

export interface PortalRuntimePlan {
  id: string;
  name: string;
  description: string | null;
  priceAmountXOF: number;
  durationMinutes: number;
  rateLimit: string | null;
}

export interface PortalRuntimeContext {
  /** Base publique de l'API Mikxalink, ex. https://api.exemple.com/api/v1 */
  apiBase: string | null;
  /** Base publique de l'application (parcours d'achat), ex. https://app.exemple.com */
  appBase: string | null;
  routerId: string;
  zoneId: string | null;
  plans: PortalRuntimePlan[];
}

export interface PortalPackageFileInput {
  relativePath: string;
  buffer: Buffer;
}

export interface PortalRuntimeInjectionResult {
  files: PortalPackageFileInput[];
  injected: boolean;
  componentPages: string[];
  warnings: string[];
}

export function htmlUsesMikxalinkComponents(html: string): boolean {
  return COMPONENT_REGEX.test(html);
}

export function stripMikxalinkRuntimeBlock(html: string): string {
  return html.replace(BLOCK_REGEX, '');
}

/**
 * Sérialise la configuration pour une balise <script> en ligne servie par RouterOS :
 * - « < » échappé pour ne jamais fermer la balise ;
 * - « $ » échappé pour que RouterOS n'interprète pas de variable $(...) dans les données.
 */
export function serializeRuntimeConfig(
  context: PortalRuntimeContext,
  options: { preview?: boolean } = {}
): string {
  const payload = {
    version: MIKXALINK_PORTAL_RUNTIME_VERSION,
    ...(options.preview ? { preview: true } : {}),
    apiBase: context.apiBase,
    appBase: context.appBase,
    routerId: context.routerId,
    zoneId: context.zoneId,
    plans: context.plans.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      priceAmountXOF: p.priceAmountXOF,
      durationMinutes: p.durationMinutes,
      rateLimit: p.rateLimit,
    })),
  };
  return JSON.stringify(payload)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\$/g, '\\u0024')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function buildRuntimeBlock(context: PortalRuntimeContext, scriptRelativePath: string): string {
  return [
    BLOCK_START,
    // Variables RouterOS lues par le script (remplacées par le routeur à chaque affichage)
    '<div id="mx-hotspot" hidden data-link-login-only="$(link-login-only)" data-link-orig="$(link-orig-esc)" data-chap-id="$(chap-id)" data-chap-challenge="$(chap-challenge)" data-mac="$(mac-esc)" data-ip="$(ip)"></div>',
    '<div id="mx-hotspot-error" hidden>$(error)</div>',
    `<script>window.MIKXALINK_CONFIG=${serializeRuntimeConfig(context)};</script>`,
    `<script src="${scriptRelativePath}"></script>`,
    BLOCK_END,
  ].join('\n');
}

/**
 * Bloc pour l'aperçu du studio : aucune variable RouterOS (déjà simulées), script en ligne,
 * mode aperçu (boutons simulés, pas d'appel réseau).
 */
export function buildPreviewRuntimeBlock(context: PortalRuntimeContext, simulatedError = ''): string {
  const safeError = simulatedError.replace(/[<>&]/g, '');
  return [
    BLOCK_START,
    '<div id="mx-hotspot" hidden></div>',
    `<div id="mx-hotspot-error" hidden>${safeError}</div>`,
    `<script>window.MIKXALINK_CONFIG=${serializeRuntimeConfig(context, { preview: true })};</script>`,
    `<script>${MIKXALINK_PORTAL_RUNTIME_JS.replace(/<\/script/gi, '<\\/script')}</script>`,
    BLOCK_END,
  ].join('\n');
}

/** Ajoute le bloc d'aperçu à une page qui déclare des composants (sinon la retourne telle quelle). */
export function injectPreviewRuntime(html: string, context: PortalRuntimeContext, simulatedError = ''): string {
  const cleaned = stripMikxalinkRuntimeBlock(html);
  if (!htmlUsesMikxalinkComponents(cleaned)) {
    return cleaned;
  }
  return insertBeforeBodyEnd(cleaned, buildPreviewRuntimeBlock(context, simulatedError));
}

function relativePrefixFor(pagePath: string): string {
  const depth = pagePath.split('/').length - 1;
  return depth > 0 ? '../'.repeat(depth) : '';
}

function insertBeforeBodyEnd(html: string, block: string): string {
  const idx = html.search(/<\/body\s*>/i);
  if (idx >= 0) {
    return `${html.slice(0, idx)}${block}\n${html.slice(idx)}`;
  }
  return `${html}\n${block}\n`;
}

/**
 * Injecte le script des composants et la configuration dans les pages qui en déclarent.
 * Retourne le paquet inchangé si aucune page n'utilise de composant Mikxalink.
 */
export function injectPortalRuntime(
  files: PortalPackageFileInput[],
  context: PortalRuntimeContext | null
): PortalRuntimeInjectionResult {
  const warnings: string[] = [];
  const componentPages: string[] = [];
  const out: PortalPackageFileInput[] = [];

  for (const file of files) {
    // Le script est toujours régénéré : on ignore toute ancienne copie (ex. portail récupéré du routeur)
    if (file.relativePath.toLowerCase() === MIKXALINK_RUNTIME_FILE_PATH) {
      continue;
    }
    if (!/\.html?$/i.test(file.relativePath)) {
      out.push(file);
      continue;
    }
    const original = file.buffer.toString('utf8');
    const cleaned = stripMikxalinkRuntimeBlock(original);
    if (!htmlUsesMikxalinkComponents(cleaned)) {
      out.push(cleaned === original ? file : { ...file, buffer: Buffer.from(cleaned, 'utf8') });
      continue;
    }
    componentPages.push(file.relativePath);
    if (!context) {
      out.push({ ...file, buffer: Buffer.from(cleaned, 'utf8') });
      continue;
    }
    const block = buildRuntimeBlock(
      context,
      `${relativePrefixFor(file.relativePath)}${MIKXALINK_RUNTIME_FILE_PATH}`
    );
    out.push({ ...file, buffer: Buffer.from(insertBeforeBodyEnd(cleaned, block), 'utf8') });
  }

  if (componentPages.length === 0) {
    return { files: out, injected: false, componentPages, warnings };
  }

  if (!context) {
    warnings.push(
      'Le portail utilise des composants Mikxalink (data-mx), mais la configuration de la plateforme est indisponible : ils resteront inactifs.'
    );
    return { files: out, injected: false, componentPages, warnings };
  }

  if (!context.appBase) {
    warnings.push(
      "L'adresse publique de l'application Mikxalink n'est pas configurée : les boutons d'achat et de récupération de ticket ne pourront pas ouvrir le parcours de paiement."
    );
  }
  if (context.plans.length === 0) {
    warnings.push(
      "Aucun forfait n'est disponible à la vente en ligne pour ce routeur : la liste des forfaits du portail sera vide. Vérifiez que le routeur est rattaché à une zone et que des forfaits actifs y sont proposés."
    );
  }

  out.push({
    relativePath: MIKXALINK_RUNTIME_FILE_PATH,
    buffer: Buffer.from(MIKXALINK_PORTAL_RUNTIME_JS, 'utf8'),
  });

  return { files: out, injected: true, componentPages, warnings };
}
