import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  annotateForPreview,
  duplicateElement,
  editableText,
  moveElement,
  parsePortalSource,
  removeElement,
  setAttributes,
  setStyleProperties,
  setText,
} from '../portalSource';
import { analyzePortal, planPriceForElement } from '../portalAnalysis';

const PORTAL = `<!DOCTYPE html>
<html>
<head><title>Wi-Fi</title><style>.a > b { color: red }</style></head>
<body>
  $(if chap-id)
  <form name="sendin" action="$(link-login-only)" method="post">
    <input type="hidden" name="username" />
    <input type="hidden" name="password" />
  </form>
  <script>if (a < b && c > d) { document.write("<p>x</p>"); }</script>
  $(endif)
  <h1 class="titre">Bienvenue</h1>
  <!-- <div>commentaire</div> -->
  <form name="login" action="$(link-login-only)" method="post" $(if chap-id) onSubmit="return doLogin()" $(endif)>
    <input class="input100" type="text" name="username" placeholder="Code Voucher" required>
    <input type="password" name="password" readonly>
    <button type="submit">Se connecter</button>
  </form>
  $(if error)<div class="err">$(error)</div>$(endif)
  <div class="plans">
    <article class="plan-card"><h3>Pass 6 Heures</h3><div class="price">100 <span>FCFA</span></div><a class="btn" href="#">Choisir</a></article>
    <article class="plan-card"><h3>Pass 24 Heures</h3><div class="price">200 <span>FCFA</span></div><a class="btn" href="#">Choisir</a></article>
    <button onclick="buy(3)">1 000 F</button>
  </div>
  <img src="img/logo.png" alt="logo">
</body>
</html>`;

describe('portalSource', () => {
  const els = parsePortalSource(PORTAL);
  const find = (pred: (e: (typeof els)[number]) => boolean) => els.find(pred)!;

  it('repère les éléments sans se tromper sur scripts, commentaires et $(if) dans les balises', () => {
    assert.equal(els.some((e) => e.tag === 'p'), false); // dans le <script>
    assert.equal((els.filter((e) => e.tag === 'div' && e.attrs.class === undefined)).length, 0); // commentaire ignoré
    const login = find((e) => e.tag === 'form' && e.attrs.name === 'login');
    assert.notEqual(login.end, null);
    assert.equal(login.attrs.onsubmit, 'return doLogin()');
    assert.equal(els.every((e) => e.end !== null), true);
  });

  it("annote l'aperçu sans toucher au reste du texte", () => {
    const annotated = annotateForPreview(PORTAL, els);
    assert.equal(annotated.replace(/ data-mx-sid="\d+"/g, ''), PORTAL);
    assert.doesNotMatch(annotated, /<head data-mx-sid/);
    assert.match(annotated, /<h1 data-mx-sid="\d+" class="titre">/);
  });

  it('modifie uniquement la portion concernée', () => {
    const h1 = find((e) => e.tag === 'h1');
    assert.equal(editableText(PORTAL, h1), 'Bienvenue');
    const renamed = setText(PORTAL, h1, 'Salut & bienvenue');
    assert.ok((renamed).includes('<h1 class="titre">Salut &amp; bienvenue</h1>'));
    assert.equal(renamed.length - PORTAL.length, 'Salut &amp; bienvenue'.length - 'Bienvenue'.length);

    const styled = setStyleProperties(PORTAL, h1, { color: '#ff0000' });
    assert.ok((styled).includes('<h1 class="titre" style="color: #ff0000;">'));
    const reparsed = parsePortalSource(styled).find((e) => e.tag === 'h1')!;
    assert.equal(setStyleProperties(styled, reparsed, { color: '' }), PORTAL);

    const login = find((e) => e.tag === 'form' && e.attrs.name === 'login');
    const managed = setAttributes(PORTAL, login, { 'data-mx': 'connexion', onsubmit: null });
    assert.ok((managed).includes('<form name="login" action="$(link-login-only)" method="post" $(if chap-id) $(endif) data-mx="connexion">'));
  });

  it('déplace, duplique et supprime des éléments entiers', () => {
    const cards = els.filter((e) => e.tag === 'article');
    const moved = moveElement(PORTAL, els, cards[1], -1);
    assert.ok(moved.indexOf('Pass 24 Heures') < moved.indexOf('Pass 6 Heures'));
    assert.equal(moved.length, PORTAL.length);
    const dup = duplicateElement(PORTAL, cards[0]);
    assert.equal((dup.split('Pass 6 Heures')).length, 3);
    const img = find((e) => e.tag === 'img');
    assert.ok(!(removeElement(PORTAL, img)).includes('logo.png'));
  });
});

describe('portalAnalysis', () => {
  const els = parsePortalSource(PORTAL);
  const analysis = analyzePortal(PORTAL, els);
  const kinds = analysis.features.map((f) => f.kind);

  it('reconnaît les composants déjà présents dans un portail existant', () => {
    assert.ok((kinds).includes('login_form'));
    assert.ok((kinds).includes('voucher_field'));
    assert.ok((kinds).includes('error_message'));
    const login = analysis.features.find((f) => f.kind === 'login_form')!;
    assert.equal((login.elementIndexes).length, 1); // le formulaire CHAP « sendin » n'est pas compté
    const plans = analysis.features.find((f) => f.kind === 'plan_buttons')!;
    const prices = plans.elementIndexes.map((i) => planPriceForElement(PORTAL, els, els[i]));
    assert.deepEqual(prices, [100, 200, 1000]);
    assert.equal(plans.connected, false);
  });

  it('ne propose que ce qui manque', () => {
    const ids = analysis.suggestions.map((s) => s.id);
    assert.deepEqual(ids, ['recover']);
  });

  it('considère les boutons reliés comme branchés sur Mikxalink', () => {
    let html = PORTAL;
    const plans = analysis.features.find((f) => f.kind === 'plan_buttons')!;
    for (const i of [...plans.elementIndexes].reverse()) {
      html = setAttributes(html, els[i], { 'data-mx': 'acheter', 'data-mx-forfait': `PLN-${i}` });
    }
    const after = analyzePortal(html, parsePortalSource(html));
    assert.equal(after.features.find((f) => f.kind === 'plan_buttons')!.connected, true);
  });
});
