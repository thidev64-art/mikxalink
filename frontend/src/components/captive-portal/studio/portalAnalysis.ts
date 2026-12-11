import { SourceElement, visibleText } from './portalSource';

/**
 * Analyse d'un portail existant : ce qu'il contient déjà, pour ne proposer que ce qui manque.
 * Fonctionne sur le portail réel du routeur (pas seulement sur les modèles Mikxalink).
 */
export type PortalFeatureKind =
  | 'login_form'
  | 'voucher_field'
  | 'username_field'
  | 'password_field'
  | 'plan_buttons'
  | 'plans_list'
  | 'buy_button'
  | 'recover'
  | 'error_message';

export interface PortalFeature {
  kind: PortalFeatureKind;
  label: string;
  /** Éléments concernés (un clic sélectionne le premier). */
  elementIndexes: number[];
  /** Branché sur les vraies fonctions Mikxalink (attribut data-mx présent). */
  connected: boolean;
}

export interface PortalSuggestion {
  id: 'recover' | 'error' | 'plans_list' | 'buy';
  label: string;
  description: string;
}

export interface PortalAnalysis {
  features: PortalFeature[];
  suggestions: PortalSuggestion[];
}

const PRICE_REGEX = /(\d[\d\s.,]*)\s*(f\b|fcfa|f\s*cfa|cfa|xof|francs?)/i;
const CLICKABLE_TAGS = new Set(['a', 'button']);

function isClickable(el: SourceElement): boolean {
  if (CLICKABLE_TAGS.has(el.tag)) return true;
  if (el.tag === 'input' && /^(submit|button)$/i.test(el.attrs.type || '')) return true;
  return 'onclick' in el.attrs || el.attrs.role === 'button';
}

/** Prix lu dans un libellé de bouton (« 200 F », « 1 000 FCFA »…). */
export function priceFromText(text: string): number | null {
  const m = PRICE_REGEX.exec(text);
  if (!m) return null;
  const n = parseInt(m[1].replace(/[\s.,]/g, ''), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function descendants(elements: SourceElement[], el: SourceElement): SourceElement[] {
  if (el.end === null) return [];
  const out: SourceElement[] = [];
  for (let i = el.index + 1; i < elements.length && elements[i].start < el.end; i++) out.push(elements[i]);
  return out;
}

/** Formulaire technique RouterOS (CHAP « sendin ») : uniquement des champs cachés. */
function isHiddenOnlyForm(elements: SourceElement[], form: SourceElement): boolean {
  const fields = descendants(elements, form).filter((e) => ['input', 'select', 'textarea', 'button'].includes(e.tag));
  return fields.length > 0 && fields.every((e) => e.tag === 'input' && /^hidden$/i.test(e.attrs.type || ''));
}

function countPrices(text: string): number {
  const re = new RegExp(PRICE_REGEX.source, 'gi');
  return (text.match(re) || []).length;
}

/**
 * Prix associé à un élément cliquable : son propre libellé (« 200 F »), sinon la carte qui le contient
 * (ex. <article class="plan-card"> … 100 FCFA … <a>Choisir</a>) si elle n'affiche qu'un seul prix.
 */
export function planPriceForElement(html: string, elements: SourceElement[], el: SourceElement): number | null {
  const own = priceFromText(visibleText(html, el) || el.attrs.value || '');
  if (own !== null) return own;
  // Carte de forfait : ancêtre proche avec un seul prix et au plus deux éléments cliquables
  let cursor = el.parent;
  for (let depth = 0; cursor !== null && depth < 3; depth++) {
    const ancestor = elements[cursor];
    if (ancestor.end === null || ['body', 'main', 'form', 'section', 'html'].includes(ancestor.tag)) return null;
    if (descendants(elements, ancestor).filter(isClickable).length > 2) return null;
    const text = visibleText(html, ancestor);
    const n = countPrices(text);
    if (n === 1) return priceFromText(text);
    if (n > 1) return null;
    cursor = ancestor.parent;
  }
  return null;
}

export function analyzePortal(html: string, elements: SourceElement[]): PortalAnalysis {
  const features: PortalFeature[] = [];
  const add = (kind: PortalFeatureKind, label: string, els: SourceElement[], connected: boolean) => {
    if (els.length) features.push({ kind, label, elementIndexes: els.map((e) => e.index), connected });
  };
  const mx = (el: SourceElement) => (el.attrs['data-mx'] || '').toLowerCase();

  const loginForms = elements.filter(
    (e) =>
      e.tag === 'form' &&
      (/link-login/i.test(e.attrs.action || '') || mx(e) === 'connexion') &&
      !isHiddenOnlyForm(elements, e)
  );
  const technicalForms = elements.filter((e) => e.tag === 'form' && isHiddenOnlyForm(elements, e));
  const inTechnicalForm = (e: SourceElement) =>
    technicalForms.some((f) => f.end !== null && e.start > f.start && e.start < f.end);
  add(
    'login_form',
    loginForms.length > 1 ? `${loginForms.length} formulaires de connexion` : 'Formulaire de connexion',
    loginForms,
    loginForms.some((f) => mx(f) === 'connexion')
  );

  const inputs = elements.filter((e) => e.tag === 'input' && !inTechnicalForm(e));
  const byName = (re: RegExp) => inputs.filter((e) => re.test(e.attrs.name || ''));
  const passwordInputs = byName(/^password$/i);
  const usernameInputs = byName(/^username$/i);
  const voucherInputs = inputs.filter(
    (e) =>
      /^(code|voucher)$/i.test(e.attrs.name || '') ||
      (/^username$/i.test(e.attrs.name || '') && /voucher|ticket|code/i.test(`${e.attrs.placeholder || ''} ${e.attrs.id || ''}`))
  );
  // Champ unique « username » sans mot de passe dans le même formulaire = code voucher
  add('voucher_field', 'Champ code / voucher', voucherInputs, voucherInputs.length > 0);
  add('username_field', 'Champ identifiant', usernameInputs.filter((e) => !voucherInputs.includes(e)), false);
  add('password_field', 'Champ mot de passe', passwordInputs, false);

  // Boutons de forfaits : éléments cliquables portant un prix (le leur ou celui de leur carte)
  const planLeaves = elements.filter(
    (e) =>
      (mx(e) === 'acheter' && Boolean(e.attrs['data-mx-forfait'])) ||
      (isClickable(e) && e.tag !== 'form' && planPriceForElement(html, elements, e) !== null)
  );
  const planIdx = new Set(planLeaves.map((e) => e.index));
  add(
    'plan_buttons',
    planLeaves.length > 1 ? `${planLeaves.length} boutons de forfaits` : 'Bouton de forfait',
    planLeaves,
    planLeaves.length > 0 && planLeaves.every((e) => mx(e) === 'acheter')
  );

  add('plans_list', 'Liste automatique des forfaits', elements.filter((e) => mx(e) === 'forfaits'), true);

  const buyButtons = elements.filter(
    (e) =>
      !planIdx.has(e.index) &&
      ((mx(e) === 'acheter' && !e.attrs['data-mx-forfait']) ||
        (isClickable(e) && (/\/buy\b/i.test(e.attrs.href || '') || /achet|acheter|buy/i.test(visibleText(html, e)))))
  );
  add('buy_button', "Bouton d'achat", buyButtons, buyButtons.some((e) => mx(e) === 'acheter'));

  const recover = elements.filter(
    (e) =>
      mx(e) === 'recuperer' ||
      (isClickable(e) && /récupér|recuper|retrouv|perdu/i.test(visibleText(html, e)))
  );
  add('recover', 'Récupération de ticket', recover, recover.some((e) => mx(e) === 'recuperer'));

  const errorEls = elements.filter(
    (e) => e.tag !== 'script' && (mx(e) === 'erreur' || (e.innerEnd !== null && !e.children.length && /\$\(error\)/.test(html.slice(e.innerStart, e.innerEnd))))
  );
  const hasErrorVar = /\$\(error\)/.test(html);
  if (errorEls.length) add('error_message', "Message d'erreur du routeur", errorEls, errorEls.some((e) => mx(e) === 'erreur'));
  else if (hasErrorVar) features.push({ kind: 'error_message', label: "Message d'erreur du routeur", elementIndexes: [], connected: false });

  const has = (k: PortalFeatureKind) => features.some((f) => f.kind === k);
  const suggestions: PortalSuggestion[] = [];
  if (!has('recover')) {
    suggestions.push({
      id: 'recover',
      label: 'Récupérer un ticket',
      description: "Lien pour le client qui a payé mais n'a pas reçu son code.",
    });
  }
  if (!has('error_message')) {
    suggestions.push({
      id: 'error',
      label: "Message d'erreur",
      description: 'Affiche « code invalide », « session expirée »… envoyés par le routeur.',
    });
  }
  if (!has('plan_buttons') && !has('plans_list')) {
    suggestions.push({
      id: 'plans_list',
      label: 'Liste des forfaits',
      description: 'Forfaits réellement en vente sur ce routeur, mis à jour automatiquement.',
    });
  }
  if (!has('plan_buttons') && !has('plans_list') && !has('buy_button')) {
    suggestions.push({ id: 'buy', label: "Bouton d'achat", description: 'Ouvre le paiement Mikxalink.' });
  }
  return { features, suggestions };
}
