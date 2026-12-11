/**
 * Script « mikxalink/portal.js » ajouté automatiquement aux portails captifs publiés.
 *
 * Il donne vie aux composants fonctionnels déclarés dans le HTML du portail par l'attribut data-mx,
 * tout en laissant l'administrateur libre de leur apparence :
 *
 *   <div data-mx="forfaits"></div>                       liste des forfaits du routeur
 *   <button data-mx="acheter" data-mx-forfait="ID">      achat réel (parcours Mikxalink + MoneyFusion)
 *   <form data-mx="connexion">…</form>                   connexion RouterOS (CHAP/PAP, mode code)
 *   <a data-mx="recuperer">                              récupération d'un ticket (vendeur : par l'appareil ; en ligne : commande)
 *   <p data-mx="erreur"></p>                             message d'erreur du Hotspot
 *
 * Contraintes : ES5 sans dépendance (mini-navigateurs des portails captifs), aucun secret,
 * forfaits intégrés à la publication (aucune lecture Firestore par visiteur ; l'actualisation
 * en ligne passe par l'API publique, mise en cache 60 s côté serveur).
 *
 * IMPORTANT : ce texte est un modèle String.raw — ne jamais y écrire d'accent grave ni de « ${ ».
 */
export const MIKXALINK_PORTAL_RUNTIME_VERSION = '1.1.0';

export const MIKXALINK_PORTAL_RUNTIME_JS = String.raw`/* Mikxalink — composants du portail captif v1.1.0 */
(function (window, document) {
  'use strict';
  if (window.Mikxalink && window.Mikxalink.version) { return; }

  /* ---------- MD5 (connexion CHAP RouterOS) ---------- */
  function add32(a, b) { return (a + b) & 0xFFFFFFFF; }
  function cmn(q, a, b, x, s, t) { a = add32(add32(a, q), add32(x, t)); return add32((a << s) | (a >>> (32 - s)), b); }
  function ff(a, b, c, d, x, s, t) { return cmn((b & c) | ((~b) & d), a, b, x, s, t); }
  function gg(a, b, c, d, x, s, t) { return cmn((b & d) | (c & (~d)), a, b, x, s, t); }
  function hh(a, b, c, d, x, s, t) { return cmn(b ^ c ^ d, a, b, x, s, t); }
  function ii(a, b, c, d, x, s, t) { return cmn(c ^ (b | (~d)), a, b, x, s, t); }
  function md5cycle(x, k) {
    var a = x[0], b = x[1], c = x[2], d = x[3];
    a = ff(a, b, c, d, k[0], 7, -680876936); d = ff(d, a, b, c, k[1], 12, -389564586); c = ff(c, d, a, b, k[2], 17, 606105819); b = ff(b, c, d, a, k[3], 22, -1044525330);
    a = ff(a, b, c, d, k[4], 7, -176418897); d = ff(d, a, b, c, k[5], 12, 1200080426); c = ff(c, d, a, b, k[6], 17, -1473231341); b = ff(b, c, d, a, k[7], 22, -45705983);
    a = ff(a, b, c, d, k[8], 7, 1770035416); d = ff(d, a, b, c, k[9], 12, -1958414417); c = ff(c, d, a, b, k[10], 17, -42063); b = ff(b, c, d, a, k[11], 22, -1990404162);
    a = ff(a, b, c, d, k[12], 7, 1804603682); d = ff(d, a, b, c, k[13], 12, -40341101); c = ff(c, d, a, b, k[14], 17, -1502002290); b = ff(b, c, d, a, k[15], 22, 1236535329);
    a = gg(a, b, c, d, k[1], 5, -165796510); d = gg(d, a, b, c, k[6], 9, -1069501632); c = gg(c, d, a, b, k[11], 14, 643717713); b = gg(b, c, d, a, k[0], 20, -373897302);
    a = gg(a, b, c, d, k[5], 5, -701558691); d = gg(d, a, b, c, k[10], 9, 38016083); c = gg(c, d, a, b, k[15], 14, -660478335); b = gg(b, c, d, a, k[4], 20, -405537848);
    a = gg(a, b, c, d, k[9], 5, 568446438); d = gg(d, a, b, c, k[14], 9, -1019803690); c = gg(c, d, a, b, k[3], 14, -187363961); b = gg(b, c, d, a, k[8], 20, 1163531501);
    a = gg(a, b, c, d, k[13], 5, -1444681467); d = gg(d, a, b, c, k[2], 9, -51403784); c = gg(c, d, a, b, k[7], 14, 1735328473); b = gg(b, c, d, a, k[12], 20, -1926607734);
    a = hh(a, b, c, d, k[5], 4, -378558); d = hh(d, a, b, c, k[8], 11, -2022574463); c = hh(c, d, a, b, k[11], 16, 1839030562); b = hh(b, c, d, a, k[14], 23, -35309556);
    a = hh(a, b, c, d, k[1], 4, -1530992060); d = hh(d, a, b, c, k[4], 11, 1272893353); c = hh(c, d, a, b, k[7], 16, -155497632); b = hh(b, c, d, a, k[10], 23, -1094730640);
    a = hh(a, b, c, d, k[13], 4, 681279174); d = hh(d, a, b, c, k[0], 11, -358537222); c = hh(c, d, a, b, k[3], 16, -722521979); b = hh(b, c, d, a, k[6], 23, 76029189);
    a = hh(a, b, c, d, k[9], 4, -640364487); d = hh(d, a, b, c, k[12], 11, -421815835); c = hh(c, d, a, b, k[15], 16, 530742520); b = hh(b, c, d, a, k[2], 23, -995338651);
    a = ii(a, b, c, d, k[0], 6, -198630844); d = ii(d, a, b, c, k[7], 10, 1126891415); c = ii(c, d, a, b, k[14], 15, -1416354905); b = ii(b, c, d, a, k[5], 21, -57434055);
    a = ii(a, b, c, d, k[12], 6, 1700485571); d = ii(d, a, b, c, k[3], 10, -1894986606); c = ii(c, d, a, b, k[10], 15, -1051523); b = ii(b, c, d, a, k[1], 21, -2054922799);
    a = ii(a, b, c, d, k[8], 6, 1873313359); d = ii(d, a, b, c, k[15], 10, -30611744); c = ii(c, d, a, b, k[6], 15, -1560198380); b = ii(b, c, d, a, k[13], 21, 1309151649);
    a = ii(a, b, c, d, k[4], 6, -145523070); d = ii(d, a, b, c, k[11], 10, -1120210379); c = ii(c, d, a, b, k[2], 15, 718787259); b = ii(b, c, d, a, k[9], 21, -343485551);
    x[0] = add32(a, x[0]); x[1] = add32(b, x[1]); x[2] = add32(c, x[2]); x[3] = add32(d, x[3]);
  }
  function md5blk(s) {
    var blks = [], i;
    for (i = 0; i < 64; i += 4) {
      blks[i >> 2] = s.charCodeAt(i) + (s.charCodeAt(i + 1) << 8) + (s.charCodeAt(i + 2) << 16) + (s.charCodeAt(i + 3) << 24);
    }
    return blks;
  }
  function md51(s) {
    var n = s.length, state = [1732584193, -271733879, -1732584194, 271733878], i, tail;
    for (i = 64; i <= n; i += 64) { md5cycle(state, md5blk(s.substring(i - 64, i))); }
    s = s.substring(i - 64);
    tail = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (i = 0; i < s.length; i++) { tail[i >> 2] |= s.charCodeAt(i) << ((i % 4) << 3); }
    tail[i >> 2] |= 0x80 << ((i % 4) << 3);
    if (i > 55) { md5cycle(state, tail); for (i = 0; i < 16; i++) { tail[i] = 0; } }
    tail[14] = n * 8;
    md5cycle(state, tail);
    return state;
  }
  var HEX = '0123456789abcdef';
  function rhex(n) {
    var s = '', j;
    for (j = 0; j < 4; j++) { s += HEX.charAt((n >> (j * 8 + 4)) & 0x0F) + HEX.charAt((n >> (j * 8)) & 0x0F); }
    return s;
  }
  function md5(s) {
    var x = md51(s), out = '', i;
    for (i = 0; i < x.length; i++) { out += rhex(x[i]); }
    return out;
  }

  /* ---------- Utilitaires ---------- */
  /* RouterOS écrit chap-id / chap-challenge sous forme d'échappements octaux (\375\012…) */
  function decodeOctal(value) {
    return String(value || '').replace(/\\([0-7]{1,3})/g, function (m, oct) {
      return String.fromCharCode(parseInt(oct, 8) & 0xFF);
    });
  }
  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function formatPrice(amount) {
    var n = Math.round(Number(amount) || 0), s = String(n), out = '';
    while (s.length > 3) { out = ' ' + s.slice(-3) + out; s = s.slice(0, -3); }
    return s + out + ' FCFA';
  }
  function formatDuration(minutes) {
    var m = Math.round(Number(minutes) || 0);
    if (m <= 0) { return ''; }
    if (m % 1440 === 0) { var d = m / 1440; return d + (d > 1 ? ' jours' : ' jour'); }
    if (m >= 60) {
      var h = Math.floor(m / 60), r = m % 60;
      return h + ' h' + (r ? ' ' + (r < 10 ? '0' : '') + r : '');
    }
    return m + ' min';
  }
  function readHotspot() {
    var el = document.getElementById('mx-hotspot');
    var errEl = document.getElementById('mx-hotspot-error');
    function attr(name) {
      var v = el ? el.getAttribute('data-' + name) : '';
      /* Variable non remplacée (aperçu hors routeur) : la considérer vide */
      if (!v || v.indexOf('$(') === 0) { return ''; }
      return v;
    }
    var err = errEl ? String(errEl.textContent || '') : '';
    if (err.indexOf('$(') === 0) { err = ''; }
    return {
      linkLoginOnly: attr('link-login-only'),
      linkOrig: safeDecode(attr('link-orig')),
      chapId: attr('chap-id'),
      chapChallenge: attr('chap-challenge'),
      mac: safeDecode(attr('mac')),
      ip: attr('ip'),
      error: err.replace(/^\s+|\s+$/g, '')
    };
  }
  function safeDecode(v) { try { return decodeURIComponent(v); } catch (e) { return v; } }
  function config() { return window.MIKXALINK_CONFIG || {}; }
  function trimSlash(u) { return String(u || '').replace(/\/+$/, ''); }
  function buildQuery(params) {
    var parts = [], k;
    for (k in params) {
      if (Object.prototype.hasOwnProperty.call(params, k) && params[k]) {
        parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
      }
    }
    return parts.length ? '?' + parts.join('&') : '';
  }
  function buyUrl(planId) {
    var c = config(), h = readHotspot();
    return trimSlash(c.appBase) + '/buy' + buildQuery({
      routerId: c.routerId, zoneId: c.zoneId, planId: planId, 'link-login-only': h.linkLoginOnly, 'mx-portal': '1'
    });
  }
  function recoverUrl() {
    var c = config(), h = readHotspot();
    return trimSlash(c.appBase) + '/buy/recover' + buildQuery({
      routerId: c.routerId, zoneId: c.zoneId, 'link-login-only': h.linkLoginOnly, 'mx-portal': '1'
    });
  }
  function isPreview() { return config().preview === true; }
  /* Aperçu du studio : afficher ce que ferait le bouton au lieu de quitter l'aperçu */
  function previewNotice(text) {
    var n = document.getElementById('mx-apercu-notice');
    if (!n) {
      n = document.createElement('div');
      n.id = 'mx-apercu-notice';
      n.setAttribute('style', 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);max-width:90%;' +
        'background:#0f172a;color:#fff;padding:10px 16px;border-radius:12px;font:600 13px/1.4 sans-serif;' +
        'box-shadow:0 6px 20px rgba(0,0,0,.35);z-index:2147483647;text-align:center');
      document.body.appendChild(n);
    }
    n.textContent = text;
    n.style.display = '';
    clearTimeout(n.__mxTimer);
    n.__mxTimer = setTimeout(function () { n.style.display = 'none'; }, 4000);
  }
  function planName(planId) {
    var plans = config().plans || [], i;
    for (i = 0; i < plans.length; i++) { if (plans[i].id === planId) { return plans[i].name + ' (' + formatPrice(plans[i].priceAmountXOF) + ')'; } }
    return '';
  }
  function navigate(url, previewText) {
    if (isPreview()) { previewNotice(previewText || 'Aperçu : ce lien sera actif une fois le portail publié.'); return; }
    window.location.href = url;
  }
  function all(selector, root) {
    var list = (root || document).querySelectorAll(selector), out = [], i;
    for (i = 0; i < list.length; i++) { out.push(list[i]); }
    return out;
  }

  /* ---------- Composant : forfaits ---------- */
  function planFields(p) {
    return {
      id: p.id, nom: p.name, prix: formatPrice(p.priceAmountXOF), montant: String(p.priceAmountXOF || 0),
      duree: formatDuration(p.durationMinutes), description: p.description || '', debit: p.rateLimit || ''
    };
  }
  function renderPlans(container, plans) {
    var tpl = null, kids = container.children || [], i;
    for (i = 0; i < kids.length; i++) {
      if (kids[i].getAttribute && kids[i].getAttribute('data-mx-modele') !== null) { tpl = kids[i]; break; }
    }
    /* Le modèle entier (balise englobante comprise) est répété pour chaque forfait */
    if (tpl && !container.__mxTemplate) {
      container.__mxTemplate = String(tpl.outerHTML || '').replace(/\sdata-mx-modele(="[^"]*")?/, '');
    }
    var html = '';
    if (!plans || !plans.length) {
      html = '<p class="mx-vide">' + escapeHtml(container.getAttribute('data-mx-vide') || 'Aucun forfait disponible pour le moment.') + '</p>';
    }
    for (i = 0; plans && i < plans.length; i++) {
      var f = planFields(plans[i]);
      if (container.__mxTemplate) {
        html += container.__mxTemplate.replace(/\{\{\s*(id|nom|prix|montant|duree|description|debit)\s*\}\}/g, function (m, key) {
          return escapeHtml(f[key]);
        });
      } else {
        html += '<div class="mx-forfait">' +
          '<div class="mx-forfait-nom">' + escapeHtml(f.nom) + '</div>' +
          '<div class="mx-forfait-prix">' + escapeHtml(f.prix) + '</div>' +
          (f.duree ? '<div class="mx-forfait-duree">' + escapeHtml(f.duree) + '</div>' : '') +
          (f.description ? '<div class="mx-forfait-description">' + escapeHtml(f.description) + '</div>' : '') +
          '<button type="button" class="mx-forfait-acheter" data-mx="acheter" data-mx-forfait="' + escapeHtml(f.id) + '">Acheter</button>' +
          '</div>';
      }
    }
    if (tpl) { tpl.style.display = 'none'; }
    var list = container.__mxList;
    if (!list) {
      list = document.createElement('div');
      list.className = 'mx-forfaits-liste';
      container.appendChild(list);
      container.__mxList = list;
    }
    list.innerHTML = html;
    bindBuyButtons(list);
  }
  function refreshPlans(containers) {
    var c = config();
    if (!c.apiBase || !c.routerId || !window.XMLHttpRequest) { return; }
    var xhr = new XMLHttpRequest();
    try {
      xhr.open('GET', trimSlash(c.apiBase) + '/public/plans' + buildQuery({ routerId: c.routerId }), true);
      xhr.timeout = 5000;
      xhr.onload = function () {
        if (xhr.status !== 200) { return; }
        try {
          var body = JSON.parse(xhr.responseText);
          var plans = body && body.data;
          if (plans && plans.length !== undefined) {
            c.plans = plans;
            for (var i = 0; i < containers.length; i++) { renderPlans(containers[i], plans); }
          }
        } catch (e) { /* forfaits intégrés conservés */ }
      };
      xhr.send();
    } catch (e) { /* hors ligne : forfaits intégrés conservés */ }
  }

  /* ---------- Composant : acheter ---------- */
  function bindBuyButtons(root) {
    var buttons = all('[data-mx="acheter"]', root), i;
    for (i = 0; i < buttons.length; i++) {
      (function (btn) {
        if (btn.__mxBound) { return; }
        btn.__mxBound = true;
        var planId = btn.getAttribute('data-mx-forfait') || '';
        if (btn.tagName && btn.tagName.toLowerCase() === 'a') { btn.setAttribute('href', buyUrl(planId)); }
        btn.addEventListener('click', function (ev) {
          if (ev && ev.preventDefault) { ev.preventDefault(); }
          var name = planName(planId);
          navigate(buyUrl(planId), name
            ? 'Aperçu : le client ouvrira le paiement du forfait ' + name + '.'
            : (planId ? 'Aperçu : forfait introuvable (' + planId + '). Vérifiez data-mx-forfait.' : 'Aperçu : le client ouvrira la liste des forfaits.'));
        });
      })(buttons[i]);
    }
  }

  /* ---------- Composant : connexion RouterOS ---------- */
  function fieldValue(form, name) {
    var f = form.querySelector('[name="' + name + '"]');
    return f ? String(f.value || '').replace(/^\s+|\s+$/g, '') : '';
  }
  function showMessage(form, text) {
    var target = form.querySelector('[data-mx="message"]');
    if (target) { target.textContent = text; target.style.display = ''; } else { window.alert(text); }
  }
  function submitLogin(form) {
    var username = fieldValue(form, 'username') || fieldValue(form, 'code');
    var password = fieldValue(form, 'password');
    if (form.getAttribute('data-mx-mode') === 'code' || !password) { password = username; }
    if (!username) { showMessage(form, 'Saisissez votre code ou votre identifiant.'); return; }
    if (!readHotspot().linkLoginOnly || isPreview()) {
      var text = 'Aperçu : le code « ' + username + ' » sera envoyé au routeur une fois le portail publié.';
      if (isPreview()) { previewNotice(text); } else { showMessage(form, text); }
      return;
    }
    postLogin(username, password);
  }
  /* Envoi au routeur : mot de passe haché en CHAP quand le Hotspot le demande */
  function postLogin(username, password) {
    var h = readHotspot();
    if (h.chapId) { password = md5(decodeOctal(h.chapId) + password + decodeOctal(h.chapChallenge)); }
    var out = document.createElement('form');
    out.method = 'post';
    out.action = h.linkLoginOnly;
    out.style.display = 'none';
    var fields = { username: username, password: password, dst: h.linkOrig, popup: 'true' }, k;
    for (k in fields) {
      if (Object.prototype.hasOwnProperty.call(fields, k)) {
        var input = document.createElement('input');
        input.type = 'hidden'; input.name = k; input.value = fields[k] || '';
        out.appendChild(input);
      }
    }
    document.body.appendChild(out);
    out.submit();
  }
  function bindLoginForms() {
    var forms = all('[data-mx="connexion"]'), i;
    for (i = 0; i < forms.length; i++) {
      (function (form) {
        form.addEventListener('submit', function (ev) {
          if (ev && ev.preventDefault) { ev.preventDefault(); }
          submitLogin(form);
        });
      })(forms[i]);
    }
  }

  /* ---------- Composants : récupérer, erreur ---------- */
  /* Reconnexion par l'appareil : le serveur retrouve le ticket déjà utilisé par ce téléphone (MAC)
     et le routeur le connecte. Le code du ticket n'est jamais renvoyé au navigateur. */
  function canReconnectDevice() {
    var c = config(), h = readHotspot();
    return !!(c.apiBase && c.routerId && h.mac && h.ip && window.XMLHttpRequest);
  }
  function reconnectDevice(done) {
    var c = config(), h = readHotspot(), xhr = new XMLHttpRequest();
    try {
      xhr.open('POST', trimSlash(c.apiBase) + '/public/devices/reconnect', true);
      /* Formulaire simple : pas de requête préalable CORS dans les mini-navigateurs */
      xhr.setRequestHeader('Content-Type', 'application/x-www-form-urlencoded');
      xhr.timeout = 30000;
      xhr.onload = function () {
        var body = null;
        try { body = JSON.parse(xhr.responseText); } catch (e) { body = null; }
        if (xhr.status === 200 && body && body.data && body.data.connected) { done(true, body.data); return; }
        var msg = (body && body.error && (body.error.message || body.error)) || (body && body.message) || '';
        if (xhr.status === 429) { msg = 'Trop de tentatives. Patientez quelques minutes, puis réessayez.'; }
        done(false, null, typeof msg === 'string' && msg ? msg : 'Impossible de retrouver votre ticket pour le moment.');
      };
      xhr.onerror = xhr.ontimeout = function () { done(false, null, 'Connexion au service impossible. Réessayez dans un instant.'); };
      xhr.send('routerId=' + encodeURIComponent(c.routerId) + '&mac=' + encodeURIComponent(h.mac) + '&ip=' + encodeURIComponent(h.ip));
    } catch (e) { done(false, null, 'Connexion au service impossible. Réessayez dans un instant.'); }
  }
  function recoverPanel() {
    var p = document.getElementById('mx-recuperer-panneau');
    if (p) { p.style.display = ''; return p; }
    p = document.createElement('div');
    p.id = 'mx-recuperer-panneau';
    p.setAttribute('style', 'position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:2147483646;display:flex;' +
      'align-items:center;justify-content:center;padding:16px;font:14px/1.45 sans-serif');
    p.innerHTML =
      '<div style="background:#fff;color:#0f172a;border-radius:16px;max-width:360px;width:100%;padding:20px;box-shadow:0 12px 40px rgba(0,0,0,.35)">' +
      '<div style="font-weight:800;font-size:17px;margin-bottom:6px">Retrouver mon ticket</div>' +
      '<div style="color:#475569;margin-bottom:14px">Où avez-vous acheté votre ticket ?</div>' +
      '<button type="button" data-mx-choix="vendeur" style="display:block;width:100%;margin-bottom:8px;padding:12px;border:0;border-radius:10px;background:#1d4ed8;color:#fff;font-weight:700;font-size:14px">Chez un vendeur (déjà utilisé sur ce téléphone)</button>' +
      '<button type="button" data-mx-choix="enligne" style="display:block;width:100%;margin-bottom:8px;padding:12px;border:1px solid #cbd5e1;border-radius:10px;background:#fff;color:#0f172a;font-weight:700;font-size:14px">En ligne (paiement mobile)</button>' +
      '<div data-mx-statut style="display:none;margin:10px 0 4px;color:#0f172a"></div>' +
      '<button type="button" data-mx-choix="fermer" style="display:block;width:100%;padding:8px;border:0;background:none;color:#64748b;font-size:13px">Fermer</button>' +
      '</div>';
    document.body.appendChild(p);
    var statut = p.querySelector('[data-mx-statut]');
    function say(text, color) { statut.textContent = text; statut.style.color = color || '#0f172a'; statut.style.display = ''; }
    p.addEventListener('click', function (ev) {
      var t = ev.target, choix = t && t.getAttribute ? t.getAttribute('data-mx-choix') : null;
      if (t === p || choix === 'fermer') { p.style.display = 'none'; statut.style.display = 'none'; return; }
      if (choix === 'enligne') { navigate(recoverUrl(), 'Aperçu : le client ouvrira la récupération de sa commande en ligne.'); return; }
      if (choix !== 'vendeur') { return; }
      if (isPreview()) { previewNotice('Aperçu : le routeur reconnectera ce téléphone avec le ticket qu’il a déjà utilisé.'); return; }
      if (!canReconnectDevice()) { say('Ouvrez cette page depuis le Wi-Fi pour retrouver votre ticket, ou saisissez le code inscrit sur le ticket.', '#b91c1c'); return; }
      if (p.__mxBusy) { return; }
      p.__mxBusy = true;
      say('Recherche de votre ticket…');
      reconnectDevice(function (ok, data, message) {
        p.__mxBusy = false;
        if (!ok) { say(message, '#b91c1c'); return; }
        say('Ticket retrouvé' + (data && data.planName ? ' (' + data.planName + ')' : '') + ' : vous êtes connecté.', '#15803d');
        setTimeout(function () {
          var h = readHotspot();
          window.location.href = h.linkOrig || window.location.href.split('#')[0];
        }, 1500);
      });
    });
    return p;
  }
  function bindRecover() {
    var links = all('[data-mx="recuperer"]'), i;
    for (i = 0; i < links.length; i++) {
      (function (el) {
        if (el.tagName && el.tagName.toLowerCase() === 'a') { el.setAttribute('href', recoverUrl()); }
        el.addEventListener('click', function (ev) {
          if (ev && ev.preventDefault) { ev.preventDefault(); }
          recoverPanel();
        });
      })(links[i]);
    }
  }
  function showHotspotError() {
    var h = readHotspot(), els = all('[data-mx="erreur"]'), i;
    for (i = 0; i < els.length; i++) {
      els[i].textContent = h.error;
      els[i].style.display = h.error ? '' : 'none';
    }
  }

  /* Retour du parcours d'achat : #mx-u=CODE&mx-p=MOTDEPASSE (fragment jamais envoyé sur le réseau) */
  function readAutoLogin() {
    var hash = String(window.location.hash || '').replace(/^#/, '');
    if (hash.indexOf('mx-u=') === -1) { return null; }
    var parts = hash.split('&'), out = {}, i;
    for (i = 0; i < parts.length; i++) {
      var kv = parts[i].split('=');
      if (kv.length === 2) { out[kv[0]] = safeDecode(kv[1]); }
    }
    if (!out['mx-u']) { return null; }
    return { username: out['mx-u'], password: out['mx-p'] || out['mx-u'] };
  }
  function autoLogin() {
    var creds = readAutoLogin();
    if (!creds) { return false; }
    try { window.history.replaceState(null, '', window.location.pathname + window.location.search); } catch (e) { window.location.hash = ''; }
    if (!readHotspot().linkLoginOnly) { return false; }
    postLogin(creds.username, creds.password);
    return true;
  }

  function init() {
    if (autoLogin()) { return; }
    var containers = all('[data-mx="forfaits"]'), i;
    for (i = 0; i < containers.length; i++) { renderPlans(containers[i], config().plans || []); }
    bindBuyButtons(document);
    bindLoginForms();
    bindRecover();
    showHotspotError();
    if (containers.length && !isPreview()) { refreshPlans(containers); }
  }

  window.Mikxalink = {
    version: '1.1.0',
    init: init,
    _internals: {
      md5: md5, decodeOctal: decodeOctal, formatPrice: formatPrice, formatDuration: formatDuration,
      escapeHtml: escapeHtml, readAutoLogin: readAutoLogin, buyUrl: buyUrl, recoverUrl: recoverUrl, readHotspot: readHotspot,
      reconnectDevice: reconnectDevice, recoverPanel: recoverPanel
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window, document);
`;
