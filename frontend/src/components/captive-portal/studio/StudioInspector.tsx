import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Code, Copy, Image, MousePointer2, Trash2, Zap } from 'lucide-react';
import type { PublicPlanDto } from '@/services/publicBuyService';
import {
  SourceElement,
  canMove,
  duplicateElement,
  editableText,
  insertAfter,
  moveElement,
  removeElement,
  setAttribute,
  setStyleProperties,
  setText,
  visibleText,
} from './portalSource';
import { planPriceForElement } from './portalAnalysis';

export interface SelectedInfo {
  color: string;
  background: string;
}

export interface InspectorEdit {
  html: string;
  /** Position (dans le nouveau texte) de l'élément à garder sélectionné ; null = désélectionner. */
  selectStart?: number | null;
  /** Frappes successives regroupées en une seule étape d'annulation. */
  group?: string;
}

const TAG_LABELS: Record<string, string> = {
  a: 'Lien',
  button: 'Bouton',
  img: 'Image',
  input: 'Champ',
  form: 'Formulaire',
  div: 'Bloc',
  section: 'Section',
  article: 'Carte',
  header: 'En-tête',
  footer: 'Pied de page',
  main: 'Contenu',
  nav: 'Menu',
  p: 'Paragraphe',
  span: 'Texte',
  strong: 'Texte en gras',
  label: 'Libellé',
  ul: 'Liste',
  ol: 'Liste',
  li: 'Élément de liste',
  body: 'Page',
  h1: 'Titre',
  h2: 'Titre',
  h3: 'Sous-titre',
  h4: 'Sous-titre',
  h5: 'Sous-titre',
  h6: 'Sous-titre',
};

export function elementLabel(html: string, el: SourceElement): string {
  const base = TAG_LABELS[el.tag] || el.tag.toUpperCase();
  const text = el.tag === 'input' ? el.attrs.placeholder || el.attrs.name || '' : visibleText(html, el);
  return text ? `${base} « ${text.length > 24 ? `${text.slice(0, 24)}…` : text} »` : base;
}

export function formatPlanDuration(minutes: number): string {
  if (minutes % 1440 === 0) return minutes === 1440 ? '24 h' : `${minutes / 1440} jours`;
  if (minutes % 60 === 0) return `${minutes / 60} h`;
  return minutes > 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60}` : `${minutes} min`;
}

export function formatPlanPrice(amount: number): string {
  return `${amount.toLocaleString('fr-FR').replace(/ | /g, ' ')} F`;
}

function rgbToHex(value: string): string {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(value || '');
  if (!m || (m[4] !== undefined && Number(m[4]) === 0)) return '';
  return `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
}

function isClickable(el: SourceElement): boolean {
  return el.tag === 'a' || el.tag === 'button' || (el.tag === 'input' && /^(submit|button)$/i.test(el.attrs.type || ''));
}

type ActionValue = '' | 'list' | 'recover' | `plan:${string}`;

function currentAction(el: SourceElement): ActionValue {
  const mx = (el.attrs['data-mx'] || '').toLowerCase();
  if (mx === 'recuperer') return 'recover';
  if (mx === 'acheter') return el.attrs['data-mx-forfait'] ? `plan:${el.attrs['data-mx-forfait']}` : 'list';
  return '';
}

function Section({ title, children }: { title: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="px-3 py-3 border-b border-neutral-100">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500 mb-2">{title}</div>
      {children}
    </div>
  );
}

export function StudioInspector({
  html,
  elements,
  selected,
  info,
  plans,
  plansLoaded,
  imagePaths,
  onEdit,
  onLivePatch,
  onSelect,
  onRevealInCode,
}: {
  html: string;
  elements: SourceElement[];
  selected: SourceElement | null;
  info: SelectedInfo | null;
  plans: PublicPlanDto[];
  plansLoaded: boolean;
  imagePaths: string[];
  onEdit: (edit: InspectorEdit) => void;
  onLivePatch: (patch: { text?: string; style?: Record<string, string> }) => void;
  onSelect: (index: number) => void;
  onRevealInCode: (el: SourceElement) => void;
}): React.JSX.Element {
  const [textDraft, setTextDraft] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const text = selected ? editableText(html, selected) : null;

  useEffect(() => {
    setTextDraft(text ?? '');
    setConfirmRemove(false);
    // Recharger seulement quand on change d'élément (pas à chaque frappe)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.index, selected?.start]);

  if (!selected) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center px-6 text-neutral-500">
        <MousePointer2 className="w-6 h-6 mb-2 text-neutral-400" />
        <p className="text-[13px] font-medium text-neutral-700">Cliquez sur un élément de l’aperçu</p>
        <p className="text-[12px] mt-1 leading-snug">
          Bouton, titre, image, formulaire… Vous pourrez changer son texte, ses couleurs, l’image, ou le relier au
          paiement Mikxalink.
        </p>
      </div>
    );
  }

  const el = selected;
  const ancestors: SourceElement[] = [];
  for (let p = el.parent; p !== null && ancestors.length < 3; p = elements[p].parent) {
    if (elements[p].tag !== 'html') ancestors.unshift(elements[p]);
  }
  const textHasVariable = text !== null && /\$\(/.test(text);
  const price = isClickable(el) ? planPriceForElement(html, elements, el) : null;
  const priceMatches = price === null ? [] : plans.filter((p) => p.priceAmountXOF === price);
  const action = currentAction(el);
  const styleColor = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(el.attrs.style || '')?.[1]?.trim();
  const styleBg = /(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/i.exec(el.attrs.style || '')?.[1]?.trim();

  const applyAction = (value: ActionValue) => {
    let next = html;
    // Les modifications successives d'attributs portent sur la même balise : on relit l'élément à chaque fois
    const reparse = (src: string): SourceElement => ({ ...el, startTagEnd: findTagEndSimple(src, el.start) });
    const set = (name: string, v: string | null) => {
      next = setAttribute(next, reparse(next), name, v);
    };
    if (value === '') {
      set('data-mx', null);
      set('data-mx-forfait', null);
    } else if (value === 'recover') {
      set('data-mx', 'recuperer');
      set('data-mx-forfait', null);
    } else if (value === 'list') {
      set('data-mx', 'acheter');
      set('data-mx-forfait', null);
    } else {
      set('data-mx', 'acheter');
      set('data-mx-forfait', value.slice(5));
    }
    onEdit({ html: next, selectStart: el.start });
  };

  const setLoginManaged = (managed: boolean) => {
    let next = html;
    const reparse = (src: string): SourceElement => {
      const tagEnd = findTagEndSimple(src, el.start);
      return { ...el, startTagEnd: tagEnd };
    };
    if (managed) {
      next = setAttribute(next, reparse(next), 'data-mx', 'connexion');
      // L'ancien script CHAP du portail ferait un double envoi : Mikxalink gère le CHAP lui-même
      next = setAttribute(next, reparse(next), 'onsubmit', null);
      const hasPassword = elements.some(
        (e) => e.tag === 'input' && e.start > el.start && el.end !== null && e.start < el.end && /^password$/i.test(e.attrs.name || '') && !/^hidden$/i.test(e.attrs.type || '')
      );
      next = setAttribute(next, reparse(next), 'data-mx-mode', hasPassword ? null : 'code');
    } else {
      next = setAttribute(next, reparse(next), 'data-mx', null);
      next = setAttribute(next, reparse(next), 'data-mx-mode', null);
    }
    onEdit({ html: next, selectStart: el.start });
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="px-3 py-3 border-b border-neutral-200 bg-neutral-50/60">
        <div className="flex flex-wrap items-center gap-1 text-[11px] text-neutral-500 mb-1">
          {ancestors.map((a) => (
            <React.Fragment key={a.index}>
              <button type="button" className="hover:text-blue-700 hover:underline" onClick={() => onSelect(a.index)}>
                {TAG_LABELS[a.tag] || a.tag}
              </button>
              <span>›</span>
            </React.Fragment>
          ))}
        </div>
        <div className="text-[13px] font-semibold text-neutral-900 truncate" title={elementLabel(html, el)}>
          {elementLabel(html, el)}
        </div>
        {el.attrs['data-mx'] && (
          <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5">
            <Zap className="w-3 h-3" /> Relié à Mikxalink
          </div>
        )}
      </div>

      {isClickable(el) && (
        <Section title="Action Mikxalink">
          <select
            value={action}
            onChange={(e) => applyAction(e.target.value as ActionValue)}
            className="w-full text-[12px] border border-neutral-300 rounded-md px-2 py-1.5 bg-white"
          >
            <option value="">Aucune (comportement actuel du portail)</option>
            {plans.length > 0 && (
              <optgroup label="Payer un forfait">
                {plans.map((p) => (
                  <option key={p.id} value={`plan:${p.id}`}>
                    {p.name} — {formatPlanPrice(p.priceAmountXOF)} · {formatPlanDuration(p.durationMinutes)}
                  </option>
                ))}
              </optgroup>
            )}
            <option value="list">Acheter : le client choisit son forfait</option>
            <option value="recover">Récupérer un ticket déjà payé</option>
            {action.startsWith('plan:') && !plans.some((p) => `plan:${p.id}` === action) && (
              <option value={action}>Forfait inconnu ({action.slice(5)})</option>
            )}
          </select>
          <p className="mt-1.5 text-[11px] text-neutral-500 leading-snug">
            {action === ''
              ? 'Ce bouton fonctionne comme dans votre portail d’origine.'
              : action === 'recover'
                ? 'Le client retrouve le ticket qu’il a payé mais pas reçu.'
                : action === 'list'
                  ? 'Le client choisit son forfait puis paie par Mobile Money. Il est connecté automatiquement après le paiement.'
                  : 'Le client paie ce forfait par Mobile Money puis il est connecté automatiquement.'}
          </p>
          {price !== null && action === '' && plansLoaded && (
            <div className="mt-2 text-[11px] rounded-md border px-2 py-1.5 leading-snug bg-amber-50 border-amber-200 text-amber-800">
              {priceMatches.length === 1 ? (
                <>
                  Ce bouton affiche {formatPlanPrice(price)}.{' '}
                  <button
                    type="button"
                    className="font-semibold underline"
                    onClick={() => applyAction(`plan:${priceMatches[0].id}`)}
                  >
                    Le relier au forfait « {priceMatches[0].name} »
                  </button>
                </>
              ) : priceMatches.length > 1 ? (
                <>Plusieurs forfaits Mikxalink coûtent {formatPlanPrice(price)} : choisissez le bon dans la liste.</>
              ) : (
                <>
                  Aucun forfait Mikxalink à {formatPlanPrice(price)} n’est en vente sur ce routeur. Créez-le dans
                  Forfaits pour pouvoir le vendre en ligne.
                </>
              )}
            </div>
          )}
        </Section>
      )}

      {el.tag === 'form' && (
        <Section title="Connexion Mikxalink">
          <label className="flex items-start gap-2 text-[12px] text-neutral-700 cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={(el.attrs['data-mx'] || '').toLowerCase() === 'connexion'}
              onChange={(e) => setLoginManaged(e.target.checked)}
            />
            <span>
              Mikxalink gère la connexion de ce formulaire
              <span className="block text-[11px] text-neutral-500 mt-0.5 leading-snug">
                Mot de passe sécurisé (CHAP), messages d’erreur clairs, et connexion automatique après un paiement.
                L’ancien script de connexion du formulaire est alors désactivé.
              </span>
            </span>
          </label>
        </Section>
      )}

      {text !== null && (
        <Section title="Texte">
          <textarea
            value={textDraft}
            rows={Math.min(5, Math.max(2, Math.ceil(textDraft.length / 32)))}
            disabled={textHasVariable}
            onChange={(e) => {
              const value = e.target.value;
              setTextDraft(value);
              onLivePatch({ text: value });
              onEdit({ html: setText(html, el, value), selectStart: el.start, group: 'saisie-' + el.start });
            }}
            className="w-full text-[12px] border border-neutral-300 rounded-md px-2 py-1.5 resize-y disabled:bg-neutral-50 disabled:text-neutral-500"
          />
          {textHasVariable && (
            <p className="text-[11px] text-neutral-500 mt-1">
              Ce texte vient du routeur (variable {text.match(/\$\([^)]*\)/)?.[0]}) : modifiez-le dans le code.
            </p>
          )}
        </Section>
      )}

      {el.tag === 'a' && !el.attrs['data-mx'] && (
        <Section title="Lien">
          <input
            defaultValue={el.attrs.href || ''}
            key={`href-${el.start}`}
            onBlur={(e) => {
              if (e.target.value !== (el.attrs.href || '')) {
                onEdit({ html: setAttribute(html, el, 'href', e.target.value || null), selectStart: el.start, group: 'saisie-' + el.start });
              }
            }}
            placeholder="https://… ou #section"
            className="w-full text-[12px] border border-neutral-300 rounded-md px-2 py-1.5"
          />
        </Section>
      )}

      {el.tag === 'img' && (
        <Section title="Image">
          <select
            value={imagePaths.includes(el.attrs.src || '') ? el.attrs.src : ''}
            onChange={(e) => e.target.value && onEdit({ html: setAttribute(html, el, 'src', e.target.value), selectStart: el.start })}
            className="w-full text-[12px] border border-neutral-300 rounded-md px-2 py-1.5 bg-white"
          >
            <option value="">{el.attrs.src ? `Actuelle : ${el.attrs.src}` : 'Choisir une image…'}</option>
            {imagePaths.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <p className="text-[11px] text-neutral-500 mt-1">Pour une nouvelle image, importez-la d’abord dans Fichiers (à gauche).</p>
          <input
            defaultValue={el.attrs.alt || ''}
            key={`alt-${el.start}`}
            onBlur={(e) => {
              if (e.target.value !== (el.attrs.alt || '')) {
                onEdit({ html: setAttribute(html, el, 'alt', e.target.value), selectStart: el.start, group: 'saisie-' + el.start });
              }
            }}
            placeholder="Description (lue par les lecteurs d’écran)"
            className="mt-2 w-full text-[12px] border border-neutral-300 rounded-md px-2 py-1.5"
          />
        </Section>
      )}

      {el.tag === 'input' && !/^(hidden|submit|button|checkbox|radio)$/i.test(el.attrs.type || '') && (
        <Section title="Champ">
          <input
            defaultValue={el.attrs.placeholder || ''}
            key={`ph-${el.start}`}
            onBlur={(e) => {
              if (e.target.value !== (el.attrs.placeholder || '')) {
                onEdit({ html: setAttribute(html, el, 'placeholder', e.target.value || null), selectStart: el.start, group: 'saisie-' + el.start });
              }
            }}
            placeholder="Texte d’exemple dans le champ"
            className="w-full text-[12px] border border-neutral-300 rounded-md px-2 py-1.5"
          />
        </Section>
      )}

      {el.tag !== 'img' && el.tag !== 'input' && (
        <Section title="Couleurs">
          <div className="grid grid-cols-2 gap-2">
            {[
              { label: 'Texte', prop: 'color', current: styleColor, computed: info?.color },
              { label: 'Fond', prop: 'background', current: styleBg, computed: info?.background },
            ].map((c) => (
              <label key={c.prop} className="text-[11px] text-neutral-600">
                {c.label}
                <div className="mt-1 flex items-center gap-1.5">
                  <input
                    type="color"
                    value={rgbToHex(c.computed || '') || (c.prop === 'color' ? '#000000' : '#ffffff')}
                    onChange={(e) => {
                      onLivePatch({ style: { [c.prop]: e.target.value } });
                      onEdit({ html: setStyleProperties(html, el, { [c.prop]: e.target.value }), selectStart: el.start, group: 'style-' + el.start });
                    }}
                    className="w-8 h-7 p-0 border border-neutral-300 rounded cursor-pointer"
                  />
                  {c.current ? (
                    <button
                      type="button"
                      className="text-[10px] text-neutral-500 hover:text-red-600 underline"
                      onClick={() => onEdit({ html: setStyleProperties(html, el, { [c.prop]: '' }), selectStart: el.start })}
                    >
                      Retirer
                    </button>
                  ) : (
                    <span className="text-[10px] text-neutral-400">du thème</span>
                  )}
                </div>
              </label>
            ))}
          </div>
        </Section>
      )}

      {imagePaths.length > 0 && el.end !== null && el.tag !== 'img' && el.tag !== 'form' && el.tag !== 'body' && (
        <Section title="Ajouter une image après">
          <select
            value=""
            onChange={(e) => {
              if (!e.target.value) return;
              onEdit({
                html: insertAfter(html, el, `<img src="${e.target.value}" alt="" style="max-width: 100%; height: auto;" />`),
                selectStart: el.start,
              });
            }}
            className="w-full text-[12px] border border-neutral-300 rounded-md px-2 py-1.5 bg-white"
          >
            <option value="">Choisir une image…</option>
            {imagePaths.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <div className="text-[10px] text-neutral-400 mt-1 flex items-center gap-1">
            <Image className="w-3 h-3" /> Insérée juste sous cet élément.
          </div>
        </Section>
      )}

      <Section title="Disposition">
        <div className="grid grid-cols-2 gap-1.5">
          {[
            { label: 'Monter', icon: ArrowUp, dir: -1 as const },
            { label: 'Descendre', icon: ArrowDown, dir: 1 as const },
          ].map((m) => (
            <button
              key={m.label}
              type="button"
              disabled={!canMove(elements, el, m.dir)}
              onClick={() => {
                const sibIdx = m.dir === -1 ? siblingIndex(elements, el, -1) : siblingIndex(elements, el, 1);
                const sib = sibIdx === null ? null : elements[sibIdx];
                if (!sib || sib.end === null || el.end === null) return;
                const next = moveElement(html, elements, el, m.dir);
                const newStart = m.dir === -1 ? sib.start : el.start + (sib.end - el.end);
                onEdit({ html: next, selectStart: newStart });
              }}
              className="inline-flex items-center justify-center gap-1 text-[12px] px-2 py-1.5 rounded-md border border-neutral-200 hover:bg-neutral-50 disabled:opacity-40"
            >
              <m.icon className="w-3.5 h-3.5" /> {m.label}
            </button>
          ))}
          <button
            type="button"
            disabled={el.end === null}
            onClick={() => onEdit({ html: duplicateElement(html, el), selectStart: el.start })}
            className="inline-flex items-center justify-center gap-1 text-[12px] px-2 py-1.5 rounded-md border border-neutral-200 hover:bg-neutral-50 disabled:opacity-40"
          >
            <Copy className="w-3.5 h-3.5" /> Dupliquer
          </button>
          {confirmRemove ? (
            <button
              type="button"
              onClick={() => onEdit({ html: removeElement(html, el), selectStart: null })}
              className="text-[12px] px-2 py-1.5 rounded-md bg-red-600 text-white font-semibold"
            >
              Confirmer
            </button>
          ) : (
            <button
              type="button"
              disabled={el.end === null || el.tag === 'body'}
              onClick={() => setConfirmRemove(true)}
              className="inline-flex items-center justify-center gap-1 text-[12px] px-2 py-1.5 rounded-md border border-red-200 text-red-700 hover:bg-red-50 disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" /> Supprimer
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => onRevealInCode(el)}
          className="mt-2 w-full inline-flex items-center justify-center gap-1.5 text-[12px] px-2 py-1.5 rounded-md bg-neutral-900 text-white hover:bg-neutral-800"
        >
          <Code className="w-3.5 h-3.5" /> Voir dans le code
        </button>
      </Section>
    </div>
  );
}

function siblingIndex(elements: SourceElement[], el: SourceElement, dir: -1 | 1): number | null {
  const siblings =
    el.parent === null ? elements.filter((e) => e.parent === null).map((e) => e.index) : elements[el.parent].children;
  const v = siblings[siblings.indexOf(el.index) + dir];
  return v === undefined ? null : v;
}

function findTagEndSimple(src: string, from: number): number {
  let quote: string | null = null;
  for (let i = from + 1; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '>') return i + 1;
  }
  return src.length;
}
