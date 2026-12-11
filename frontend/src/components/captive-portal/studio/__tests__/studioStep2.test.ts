import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { canDropOn, moveElementToWithStart, parsePortalSource } from '../portalSource';
import { EMPTY_HISTORY, forgetPath, recordEdit, takeRedo, takeUndo } from '../editHistory';
import { PORTAL_TEMPLATES, renderTemplate } from '../portalTemplates';
import { analyzePortal } from '../portalAnalysis';
import { STUDIO_PREVIEW_AGENT } from '../previewAgent';

const PAGE = `<html>
<head><title>x</title></head>
<body>
  <h1>Titre</h1>
  <div class="boite">
    <p>Un</p>
    <p>Deux</p>
  </div>
  <a href="#">Lien</a> <span>en ligne</span>
</body>
</html>
`;

const find = (html: string, tag: string, n = 0) => parsePortalSource(html).filter((e) => e.tag === tag)[n];

describe('Glisser-déposer dans le code source', () => {
  it('déplace un bloc après un autre en gardant l’indentation', () => {
    const els = parsePortalSource(PAGE);
    const h1 = els.find((e) => e.tag === 'h1')!;
    const deux = els.filter((e) => e.tag === 'p')[1];
    const { html, start } = moveElementToWithStart(PAGE, els, h1, deux, 'after');
    assert.ok(html.includes('    <p>Deux</p>\n    <h1>Titre</h1>\n  </div>'));
    assert.ok(!html.includes('<body>\n  <h1>'));
    assert.equal(html.slice(start!, start! + 4), '<h1>');
  });

  it('déplace un bloc avant un autre (vers le haut)', () => {
    const els = parsePortalSource(PAGE);
    const lien = els.find((e) => e.tag === 'a')!;
    const h1 = els.find((e) => e.tag === 'h1')!;
    const { html, start } = moveElementToWithStart(PAGE, els, lien, h1, 'before');
    assert.ok(html.includes('<body>\n  <a href="#">Lien</a>\n  <h1>Titre</h1>'));
    assert.ok(html.includes('  <span>en ligne</span>'));
    assert.equal(html.slice(start!, start! + 2), '<a');
    // Le texte reste exactement le même, à l'ordre près
    assert.equal(html.replace(/\s+/g, '').length, PAGE.replace(/\s+/g, '').length);
  });

  it('refuse de déposer un élément dans lui-même, ou à côté de <body>', () => {
    const els = parsePortalSource(PAGE);
    const boite = els.find((e) => e.tag === 'div')!;
    const un = els.find((e) => e.tag === 'p')!;
    const body = els.find((e) => e.tag === 'body')!;
    assert.equal(canDropOn(els, boite, un), false);
    assert.equal(canDropOn(els, un, body), false);
    assert.equal(canDropOn(els, boite, boite), false);
    assert.equal(canDropOn(els, un, find(PAGE, 'h1')), true);
    assert.equal(moveElementToWithStart(PAGE, els, boite, un, 'after').html, PAGE);
  });
});

describe('Annuler / rétablir', () => {
  it('annule puis rétablit les étapes dans l’ordre', () => {
    let h = recordEdit(EMPTY_HISTORY, { path: 'login.html', before: 'a', after: 'b', label: 'déplacer' }, 0);
    h = recordEdit(h, { path: 'login.html', before: 'b', after: 'c' }, 10);
    const u1 = takeUndo(h)!;
    assert.equal(u1.entry.before, 'b');
    const u2 = takeUndo(u1.history)!;
    assert.equal(u2.entry.before, 'a');
    assert.equal(takeUndo(u2.history), null);
    const r1 = takeRedo(u2.history)!;
    assert.equal(r1.entry.after, 'b');
    // Une nouvelle modification efface ce qui pouvait être rétabli
    const h2 = recordEdit(r1.history, { path: 'login.html', before: 'b', after: 'z' }, 20);
    assert.equal(h2.redo.length, 0);
  });

  it('regroupe les frappes rapprochées d’une même source', () => {
    let h = recordEdit(EMPTY_HISTORY, { path: 'login.html', before: 'a', after: 'ab', group: 'code' }, 0);
    h = recordEdit(h, { path: 'login.html', before: 'ab', after: 'abc', group: 'code' }, 300);
    assert.equal(h.undo.length, 1);
    assert.deepEqual([h.undo[0].before, h.undo[0].after], ['a', 'abc']);
    h = recordEdit(h, { path: 'login.html', before: 'abc', after: 'abcd', group: 'code' }, 5000);
    assert.equal(h.undo.length, 2);
    // Une action sans groupe n'est jamais fusionnée
    h = recordEdit(h, { path: 'login.html', before: 'abcd', after: 'x' }, 5001);
    assert.equal(h.undo.length, 3);
  });

  it('oublie les étapes d’un fichier supprimé et suit un fichier renommé', () => {
    let h = recordEdit(EMPTY_HISTORY, { path: 'css/a.css', before: '1', after: '2' }, 0);
    h = recordEdit(h, { path: 'login.html', before: '1', after: '2' }, 1);
    assert.deepEqual(forgetPath(h, 'css/a.css').undo.map((e) => e.path), ['login.html']);
    assert.deepEqual(forgetPath(h, 'css/a.css', 'css/b.css').undo.map((e) => e.path), ['css/b.css', 'login.html']);
  });
});

describe('Modèles de portail', () => {
  for (const t of PORTAL_TEMPLATES) {
    it(`« ${t.name} » est complet et relié aux composants Mikxalink`, () => {
      const html = renderTemplate(t, 'Chez <Thib>');
      assert.ok(html.includes('Chez &lt;Thib&gt;'));
      assert.ok(!html.includes('{{reseau}}'));
      for (const c of ['data-mx="forfaits"', 'data-mx-modele', 'data-mx="acheter"', 'data-mx="connexion"', 'data-mx="recuperer"', 'data-mx="erreur"']) {
        assert.ok(html.includes(c), `${c} manquant`);
      }
      assert.match(html, /<\/body>\s*<\/html>\s*$/);
      // Aucune ressource externe : rien à autoriser dans le walled garden
      assert.ok(!/https?:\/\//.test(html));
      const els = parsePortalSource(html);
      assert.ok(els.filter((e) => e.end === null && !['html', 'head', 'body'].includes(e.tag)).length === 0, 'balise non fermée');
      const analysis = analyzePortal(html, els);
      assert.ok(analysis.features.length > 0);
    });
  }
});

describe('Aperçu du studio', () => {
  it('le script d’aperçu reste valide et sans motif réécrit par le serveur', () => {
    const js = STUDIO_PREVIEW_AGENT.replace(/^<script>/, '').replace(/<\/script>$/, '');
    assert.doesNotThrow(() => new Function(js));
    assert.ok(js.includes('mx-studio-drop'));
    assert.ok(!/(src|href)=["']/.test(js));
  });
});
