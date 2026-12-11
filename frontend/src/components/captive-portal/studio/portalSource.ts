/**
 * Modèle du code source d'un portail captif pour le studio.
 *
 * Le studio ne réécrit JAMAIS tout le fichier : il repère la position exacte de chaque élément
 * dans le texte et modifie uniquement la portion concernée. La mise en forme de l'administrateur,
 * les variables RouterOS ($(...)) et les blocs $(if ...) restent intacts.
 */

export interface SourceElement {
  index: number;
  tag: string;
  /** Position du « < » de la balise ouvrante. */
  start: number;
  /** Position juste après le « > » de la balise ouvrante. */
  startTagEnd: number;
  /** Position juste après la balise fermante ; null si l'élément n'est pas fermé explicitement. */
  end: number | null;
  innerStart: number;
  innerEnd: number | null;
  attrs: Record<string, string>;
  parent: number | null;
  children: number[];
}

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr',
]);
const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title']);
/** Éléments non sélectionnables dans l'aperçu. */
const NON_VISUAL_TAGS = new Set([
  'html', 'head', 'meta', 'link', 'script', 'style', 'title', 'base', 'br', 'wbr', 'noscript', 'template',
]);

const ATTR_REGEX = /([^\s"'=<>`/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function parseAttributes(inside: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  let m: RegExpExecArray | null;
  ATTR_REGEX.lastIndex = 0;
  while ((m = ATTR_REGEX.exec(inside))) {
    const name = m[1].toLowerCase();
    if (name.startsWith('$') || name.endsWith(')')) continue; // $(if ...) dans la balise
    attrs[name] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return attrs;
}

/** Fin d'une balise : premier « > » hors guillemets. */
function findTagEnd(html: string, from: number): number {
  let quote: string | null = null;
  for (let i = from; i < html.length; i++) {
    const c = html[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '>') {
      return i + 1;
    }
  }
  return html.length;
}

export function parsePortalSource(html: string): SourceElement[] {
  const elements: SourceElement[] = [];
  const stack: number[] = [];
  let i = 0;

  const open = (el: SourceElement) => {
    el.parent = stack.length ? stack[stack.length - 1] : null;
    if (el.parent !== null) elements[el.parent].children.push(el.index);
    elements.push(el);
  };

  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;
    if (html.startsWith('<!--', lt)) {
      const close = html.indexOf('-->', lt + 4);
      i = close === -1 ? html.length : close + 3;
      continue;
    }
    if (html[lt + 1] === '!' || html[lt + 1] === '?') {
      i = findTagEnd(html, lt + 1);
      continue;
    }
    if (html[lt + 1] === '/') {
      const m = /^<\/([a-zA-Z][\w:-]*)/.exec(html.slice(lt, lt + 64));
      const tagEnd = findTagEnd(html, lt + 2);
      if (m) {
        const name = m[1].toLowerCase();
        for (let s = stack.length - 1; s >= 0; s--) {
          if (elements[stack[s]].tag === name) {
            const el = elements[stack[s]];
            el.end = tagEnd;
            el.innerEnd = lt;
            stack.length = s; // les éléments non fermés au-dessus restent end = null
            break;
          }
        }
      }
      i = tagEnd;
      continue;
    }
    const m = /^<([a-zA-Z][\w:-]*)/.exec(html.slice(lt, lt + 64));
    if (!m) {
      i = lt + 1;
      continue;
    }
    const tag = m[1].toLowerCase();
    const startTagEnd = findTagEnd(html, lt + 1 + m[1].length);
    const inside = html.slice(lt + 1 + m[1].length, startTagEnd - 1);
    const selfClosing = /\/\s*$/.test(inside);
    const el: SourceElement = {
      index: elements.length,
      tag,
      start: lt,
      startTagEnd,
      end: null,
      innerStart: startTagEnd,
      innerEnd: null,
      attrs: parseAttributes(inside.replace(/\/\s*$/, '')),
      parent: null,
      children: [],
    };
    open(el);

    if (VOID_TAGS.has(tag) || selfClosing) {
      el.end = startTagEnd;
      el.innerEnd = startTagEnd;
      i = startTagEnd;
      continue;
    }
    if (RAW_TEXT_TAGS.has(tag)) {
      const closeIdx = html.toLowerCase().indexOf(`</${tag}`, startTagEnd);
      if (closeIdx === -1) {
        i = html.length;
      } else {
        el.innerEnd = closeIdx;
        el.end = findTagEnd(html, closeIdx + 2);
        i = el.end;
      }
      continue;
    }
    stack.push(el.index);
    i = startTagEnd;
  }
  return elements;
}

export function isSelectable(el: SourceElement): boolean {
  return !NON_VISUAL_TAGS.has(el.tag);
}

/** Texte de l'aperçu : chaque élément visuel reçoit data-mx-sid (jamais enregistré dans le fichier). */
export function annotateForPreview(html: string, elements: SourceElement[]): string {
  let out = html;
  for (let k = elements.length - 1; k >= 0; k--) {
    const el = elements[k];
    if (!isSelectable(el)) continue;
    const at = el.start + 1 + el.tag.length;
    out = `${out.slice(0, at)} data-mx-sid="${el.index}"${out.slice(at)}`;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Lecture d'un élément
// ---------------------------------------------------------------------------

export function innerSource(html: string, el: SourceElement): string | null {
  return el.innerEnd === null ? null : html.slice(el.innerStart, el.innerEnd);
}

/** Texte modifiable : élément fermé dont le contenu ne contient aucune balise. */
export function editableText(html: string, el: SourceElement): string | null {
  if (VOID_TAGS.has(el.tag) || RAW_TEXT_TAGS.has(el.tag) || el.innerEnd === null) return null;
  const inner = html.slice(el.innerStart, el.innerEnd);
  if (inner.includes('<')) return null;
  return decodeEntities(inner.trim());
}

/** Texte visible (approximatif) pour les libellés et l'analyse. */
export function visibleText(html: string, el: SourceElement): string {
  if (el.innerEnd === null) return '';
  return decodeEntities(
    html
      .slice(el.innerStart, el.innerEnd)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

// ---------------------------------------------------------------------------
// Modifications ciblées (retournent le nouveau texte complet)
// ---------------------------------------------------------------------------

/** Ajoute, remplace ou retire (value = null) un attribut sur la balise ouvrante. */
export function setAttribute(html: string, el: SourceElement, name: string, value: string | null): string {
  let tagText = html.slice(el.start, el.startTagEnd);
  const nameRe = name.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
  const existing = new RegExp(`\\s${nameRe}(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'=<>\`]+))?(?=[\\s/>])`, 'i');
  tagText = tagText.replace(existing, '');
  if (value !== null) {
    const closeMatch = /\s*\/?>$/.exec(tagText);
    const insertAt = closeMatch ? closeMatch.index : tagText.length - 1;
    tagText = `${tagText.slice(0, insertAt)} ${name}="${escapeAttr(value)}"${tagText.slice(insertAt)}`;
  }
  return html.slice(0, el.start) + tagText + html.slice(el.startTagEnd);
}

/** Fusionne des propriétés CSS dans l'attribut style (valeur vide = retirer la propriété). */
export function setStyleProperties(html: string, el: SourceElement, props: Record<string, string>): string {
  const current = el.attrs.style || '';
  const map = new Map<string, string>();
  for (const decl of current.split(';')) {
    const idx = decl.indexOf(':');
    if (idx > 0) map.set(decl.slice(0, idx).trim().toLowerCase(), decl.slice(idx + 1).trim());
  }
  for (const [k, v] of Object.entries(props)) {
    if (v) map.set(k, v);
    else map.delete(k);
  }
  const next = Array.from(map.entries())
    .map(([k, v]) => `${k}: ${v}`)
    .join('; ');
  return setAttribute(html, el, 'style', next ? `${next};` : null);
}

export function setText(html: string, el: SourceElement, text: string): string {
  if (editableText(html, el) === null || el.innerEnd === null) return html;
  const inner = html.slice(el.innerStart, el.innerEnd);
  const lead = /^\s*/.exec(inner)?.[0] ?? '';
  const trail = /\s*$/.exec(inner)?.[0] ?? '';
  return html.slice(0, el.innerStart) + lead + escapeText(text) + trail + html.slice(el.innerEnd);
}

function siblingOf(elements: SourceElement[], el: SourceElement, dir: -1 | 1): SourceElement | null {
  const siblings =
    el.parent === null
      ? elements.filter((e) => e.parent === null).map((e) => e.index)
      : elements[el.parent].children;
  const pos = siblings.indexOf(el.index);
  const target = siblings[pos + dir];
  return target === undefined ? null : elements[target];
}

/** Déplacement possible : les deux éléments ont une fin connue. */
export function canMove(elements: SourceElement[], el: SourceElement, dir: -1 | 1): boolean {
  const sib = siblingOf(elements, el, dir);
  return Boolean(sib && sib.end !== null && el.end !== null && isSelectable(sib));
}

export function moveElement(html: string, elements: SourceElement[], el: SourceElement, dir: -1 | 1): string {
  const sib = siblingOf(elements, el, dir);
  if (!sib || sib.end === null || el.end === null) return html;
  const [first, second] = dir === -1 ? [sib, el] : [el, sib];
  const a = html.slice(first.start, first.end!);
  const between = html.slice(first.end!, second.start);
  const b = html.slice(second.start, second.end!);
  return html.slice(0, first.start) + b + between + a + html.slice(second.end!);
}

export function duplicateElement(html: string, el: SourceElement): string {
  if (el.end === null) return html;
  const lineStart = html.lastIndexOf('\n', el.start) + 1;
  const indent = /^[ \t]*/.exec(html.slice(lineStart, el.start))?.[0] ?? '';
  return html.slice(0, el.end) + `\n${indent}` + html.slice(el.start, el.end) + html.slice(el.end);
}

export function removeElement(html: string, el: SourceElement): string {
  if (el.end === null) return html;
  // Retirer aussi la ligne devenue vide
  const lineStart = html.lastIndexOf('\n', el.start - 1) + 1;
  const before = html.slice(lineStart, el.start);
  const lineEnd = html.indexOf('\n', el.end);
  const after = html.slice(el.end, lineEnd === -1 ? html.length : lineEnd);
  if (/^[ \t]*$/.test(before) && /^[ \t]*$/.test(after)) {
    return html.slice(0, lineStart) + html.slice(lineEnd === -1 ? html.length : lineEnd + 1);
  }
  return html.slice(0, el.start) + html.slice(el.end);
}

/** Insère un bloc après l'élément, avec son indentation. */
export function insertAfter(html: string, el: SourceElement, snippet: string): string {
  if (el.end === null) return html;
  const lineStart = html.lastIndexOf('\n', el.start) + 1;
  const indent = /^[ \t]*/.exec(html.slice(lineStart, el.start))?.[0] ?? '';
  const block = snippet
    .trimEnd()
    .split('\n')
    .map((line) => indent + line)
    .join('\n');
  return html.slice(0, el.end) + '\n' + block + html.slice(el.end);
}

/** Insère un bloc juste avant </body> (ou à la fin). */
export function insertAtBodyEnd(html: string, snippet: string): string {
  const idx = html.search(/<\/body\s*>/i);
  const block = snippet.trimEnd() + '\n';
  return idx === -1 ? html + '\n' + block : html.slice(0, idx) + block + html.slice(idx);
}

/** Applique plusieurs attributs à la même balise (la fin de balise est relue après chaque modification). */
export function setAttributes(html: string, el: SourceElement, attrs: Record<string, string | null>): string {
  let next = html;
  for (const [name, value] of Object.entries(attrs)) {
    const current = { ...el, startTagEnd: findTagEnd(next, el.start + 1) };
    next = setAttribute(next, current, name, value);
  }
  return next;
}

// ---------------------------------------------------------------------------
// Glisser-déposer : déplacer un élément avant / après n'importe quel autre
// ---------------------------------------------------------------------------

export type DropPosition = 'before' | 'after';

function isInside(elements: SourceElement[], el: SourceElement, maybeAncestor: SourceElement): boolean {
  let p = el.parent;
  while (p !== null) {
    if (p === maybeAncestor.index) return true;
    p = elements[p].parent;
  }
  return false;
}

/** Dépôt possible : éléments visuels fermés, hors <body>/<head>, et jamais à l'intérieur de lui-même. */
export function canDropOn(elements: SourceElement[], el: SourceElement, target: SourceElement): boolean {
  if (el.index === target.index) return false;
  if (el.end === null || target.end === null) return false;
  if (!isSelectable(el) || !isSelectable(target)) return false;
  if (el.tag === 'body' || target.tag === 'body') return false;
  if (elements.some((e) => e.tag === 'head' && (isInside(elements, target, e) || isInside(elements, el, e)))) return false;
  return !isInside(elements, target, el);
}

export function moveElementTo(
  html: string,
  elements: SourceElement[],
  el: SourceElement,
  target: SourceElement,
  position: DropPosition
): string {
  return moveElementToWithStart(html, elements, el, target, position).html;
}

/** Comme moveElementTo, avec la position de l'élément déplacé dans le nouveau texte (null si rien n'a bougé). */
export function moveElementToWithStart(
  html: string,
  elements: SourceElement[],
  el: SourceElement,
  target: SourceElement,
  position: DropPosition
): { html: string; start: number | null } {
  if (!canDropOn(elements, el, target)) return { html, start: null };
  const block = html.slice(el.start, el.end!);

  // Zone retirée : l'élément, et sa ligne si elle ne contenait que lui
  let rs = el.start;
  let re = el.end!;
  const lineStart = html.lastIndexOf('\n', el.start - 1) + 1;
  const lineEnd = html.indexOf('\n', el.end!);
  if (/^[ \t]*$/.test(html.slice(lineStart, el.start)) && /^[ \t]*$/.test(html.slice(el.end!, lineEnd === -1 ? html.length : lineEnd))) {
    rs = lineStart;
    re = lineEnd === -1 ? html.length : lineEnd + 1;
  }

  // Point d'insertion et indentation de la cible
  const pos = position === 'before' ? target.start : target.end!;
  const targetLineStart = html.lastIndexOf('\n', target.start - 1) + 1;
  const beforeTarget = html.slice(targetLineStart, target.start);
  const ownLine = /^[ \t]*$/.test(beforeTarget);
  const indent = ownLine ? beforeTarget : '';
  const insertion =
    position === 'before'
      ? block + (ownLine ? '\n' + indent : ' ')
      : (ownLine ? '\n' + indent : ' ') + block;

  const lead = position === 'before' ? 0 : insertion.length - block.length;
  if (pos <= rs) {
    return { html: html.slice(0, pos) + insertion + html.slice(pos, rs) + html.slice(re), start: pos + lead };
  }
  if (pos >= re) {
    return { html: html.slice(0, rs) + html.slice(re, pos) + insertion + html.slice(pos), start: pos - (re - rs) + lead };
  }
  return { html, start: null };
}
