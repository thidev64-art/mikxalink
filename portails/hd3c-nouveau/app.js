/* HD3C Wi-Fi — interactions du portail (ES5, sans dépendance, pour les mini-navigateurs captifs). */
(function (window, document) {
  /* Forfaits du routeur HD3C, affichés si la plateforme ne répond pas (tickets vendus chez HD3C Center) */
  var TARIFS = [
    { name: '1HR', minutes: 60, price: 50 },
    { name: '5HRS', minutes: 300, price: 100 },
    { name: '10HRS', minutes: 600, price: 100 },
    { name: '24HRS', minutes: 1440, price: 200 },
    { name: '7JRS', minutes: 10080, price: 500 },
    { name: '15JRS', minutes: 21600, price: 1000 },
    { name: 'UN-MOIS', minutes: 43200, price: 2000 },
    { name: '1HR-POSTE', minutes: 60, price: 100 },
    { name: '3HRS-POSTE', minutes: 180, price: 200 },
    { name: '24HRS-POSTE', minutes: 1440, price: 500 }
  ];

  function byId(id) { return document.getElementById(id); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function hasClass(el, c) { return (' ' + el.className + ' ').indexOf(' ' + c + ' ') > -1; }
  function addClass(el, c) { if (!hasClass(el, c)) { el.className = (el.className + ' ' + c).replace(/^\s+/, ''); } }
  function removeClass(el, c) { el.className = (' ' + el.className + ' ').replace(' ' + c + ' ', ' ').replace(/^\s+|\s+$/g, ''); }
  function price(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' F'; }
  function duration(minutes) {
    var m = Number(minutes) || 0;
    if (m >= 43200 && m % 43200 === 0) { var mo = m / 43200; return { n: mo, u: mo > 1 ? 'mois' : 'mois', s: 'M' }; }
    if (m > 1440 && m % 1440 === 0) { var d = m / 1440; return { n: d, u: d > 1 ? 'jours' : 'jour', s: 'J' }; }
    if (m >= 60 && m % 60 === 0) { var h = m / 60; return { n: h, u: h > 1 ? 'heures' : 'heure', s: 'H' }; }
    return { n: m, u: 'minutes', s: 'MIN' };
  }
  function isPoste(p) { return /POSTE/i.test(p.name || ''); }

  /* ---------- Forfaits ---------- */
  var allPlans = [], buyFor = null, filter = 'all';

  function planRow(p, i, buyHref) {
    var d = duration(p.minutes), poste = isPoste(p);
    var label = d.n + ' ' + d.u;
    var best = !poste && p.minutes === 1440;
    var tag = best ? 'Le plus choisi' : (poste ? 'Poste HD3C' : (p.minutes >= 10080 ? 'Longue durée' : 'Wi-Fi'));
    var inner =
      '<span class="label">' + tag + '</span>' +
      '<span class="row"><span class="name">' + esc(label) + '</span><span class="price">' + price(p.price) + '</span></span>' +
      '<span class="meta">' + (poste ? 'Sur un ordinateur de HD3C Center' : 'Sur votre téléphone ou PC') + ' · ' + esc(p.name) + '</span>' +
      '<span class="buy" aria-hidden="true">Acheter</span>';
    var cls = 'plan' + (best ? ' best' : '') + (buyHref ? '' : ' static');
    return buyHref
      ? '<a class="' + cls + '" href="' + esc(buyHref) + '" aria-label="Acheter ' + esc(label) + ' pour ' + price(p.price) + '">' + inner + '</a>'
      : '<div class="' + cls + '">' + inner + '</div>';
  }
  function render() {
    var box = byId('plans'), html = '', i, n = 0, min = null;
    if (!box) { return; }
    for (i = 0; i < allPlans.length; i++) {
      var p = allPlans[i];
      if (min === null || p.price < min) { min = p.price; }
      if (filter === 'poste' && !isPoste(p)) { continue; }
      if (filter === 'wifi' && isPoste(p)) { continue; }
      if (filter === 'long' && (isPoste(p) || p.minutes < 10080)) { continue; }
      html += planRow(p, n++, buyFor ? buyFor(p) : null);
    }
    box.innerHTML = html || '<p class="muted" style="margin:12px 4px">Aucun forfait dans cette catégorie.</p>';
    if (byId('plans-count')) { byId('plans-count').textContent = allPlans.length + ' forfaits'; }
    if (byId('tile-count')) { byId('tile-count').textContent = String(allPlans.length); }
    if (byId('tile-min') && min !== null) { byId('tile-min').textContent = price(min); }
  }
  function sortPlans(list) {
    /* Wi-Fi d'abord, puis par durée */
    list.sort(function (a, b) { return (isPoste(a) - isPoste(b)) || (a.minutes - b.minutes) || (a.price - b.price); });
    return list;
  }
  function initFilters() {
    var box = byId('filters'), btns, i;
    if (!box) { return; }
    btns = box.getElementsByTagName('button');
    for (i = 0; i < btns.length; i++) {
      btns[i].onclick = function () {
        filter = this.getAttribute('data-filter');
        for (var j = 0; j < btns.length; j++) { removeClass(btns[j], 'is-on'); }
        addClass(this, 'is-on');
        render();
      };
    }
  }
  function initPlans() {
    if (!byId('plans')) { return; }
    allPlans = sortPlans(TARIFS.slice(0));
    initFilters();
    render();

    /* Offres achetables en ligne (Mikxalink) : remplacent la liste si la plateforme répond */
    var c = window.MIKXALINK_CONFIG || {}, live = byId('plans-live');
    if (!c.apiBase || !c.routerId || !window.XMLHttpRequest) { return; }
    if (live) { live.style.display = ''; }
    var xhr = new XMLHttpRequest(), done = false;
    function finish() { done = true; if (live) { live.style.display = 'none'; } }
    try {
      xhr.open('GET', String(c.apiBase).replace(/\/+$/, '') + '/public/plans?routerId=' + encodeURIComponent(c.routerId), true);
      xhr.timeout = 6000;
      xhr.onload = function () {
        finish();
        var body = null;
        try { body = JSON.parse(xhr.responseText); } catch (e) { body = null; }
        var plans = body && body.data;
        if (xhr.status !== 200 || !plans || !plans.length) { return; }
        var api = window.Mikxalink && window.Mikxalink._internals;
        if (!api || !api.buyUrl) { return; }
        var online = [];
        for (var k = 0; k < plans.length; k++) {
          online.push({ id: plans[k].id, name: plans[k].name, minutes: plans[k].durationMinutes, price: plans[k].priceAmountXOF });
        }
        allPlans = sortPlans(online);
        buyFor = function (p) { return api.buyUrl(p.id); };
        render();
        var note = byId('plans-note-text');
        if (note) { note.innerHTML = 'Touchez un forfait, payez par Flooz ou T-Money : vous êtes connecté tout seul. Tickets aussi en vente chez HD3C Center.'; }
      };
      xhr.onerror = xhr.ontimeout = finish;
      xhr.send();
      setTimeout(function () { if (!done) { finish(); } }, 7000);
    } catch (e) { finish(); }
  }

  /* ---------- Connexion au Hotspot ---------- */
  function initLogin() {
    var form = document.forms.login, out = document.forms.sendin;
    if (!form || !out) { return; }
    var user = form.username, pass = form.password, passField = byId('field-pass'), btn = byId('btn-login');
    var label = byId('btn-login-label'), msg = byId('login-msg'), hint = byId('login-hint');
    var tabs = [byId('tab-compte'), byId('tab-code')], mode = 'compte', guard = null;

    function setMode(m, focus) {
      mode = m;
      byId('ico-ticket').style.display = m === 'compte' ? 'none' : '';
      byId('ico-user').style.display = m === 'compte' ? '' : 'none';
      for (var i = 0; i < tabs.length; i++) {
        var on = tabs[i].getAttribute('data-mode') === m;
        if (on) { addClass(tabs[i], 'is-on'); } else { removeClass(tabs[i], 'is-on'); }
        tabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
      }
      passField.style.display = m === 'compte' ? '' : 'none';
      byId('user-label').textContent = m === 'compte' ? 'NOM D’UTILISATEUR' : 'CODE DU TICKET';
      user.placeholder = m === 'compte' ? 'Votre nom d’utilisateur' : 'Ex. 4KX9P2';
      hint.textContent = m === 'compte'
        ? 'Imprimés sur votre ticket'
        : 'Le code est imprimé sur votre ticket';
      clearMsg();
      if (focus) { try { user.focus(); } catch (e) { /* clavier non disponible */ } }
    }
    function say(text, kind) {
      msg.innerHTML = '<div class="alert alert-' + (kind || 'error') + '" role="alert">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><path d="M12 7v6M12 17h.01"/></svg>' +
        '<span>' + esc(text) + '</span></div>';
    }
    function clearMsg() { msg.innerHTML = ''; }
    function loading(on) {
      btn.disabled = !!on;
      if (on) { addClass(btn, 'is-loading'); label.textContent = 'Connexion…'; }
      else { removeClass(btn, 'is-loading'); label.textContent = 'Se connecter'; }
    }
    function shake() { removeClass(form, 'shake'); void form.offsetWidth; addClass(form, 'shake'); }

    for (var t = 0; t < tabs.length; t++) {
      tabs[t].onclick = function () { setMode(this.getAttribute('data-mode'), true); };
    }
    var inputs = [user, pass];
    for (var j = 0; j < inputs.length; j++) {
      inputs[j].onfocus = function () { addClass(this.parentNode, 'is-focus'); };
      inputs[j].onblur = function () { removeClass(this.parentNode, 'is-focus'); };
      inputs[j].oninput = clearMsg;
    }
    var eye = byId('eye');
    eye.onclick = function () {
      var show = pass.type === 'password';
      pass.type = show ? 'text' : 'password';
      eye.setAttribute('aria-label', show ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
      eye.setAttribute('aria-pressed', show ? 'true' : 'false');
    };

    form.onsubmit = function () {
      var u = String(user.value || '').replace(/^\s+|\s+$/g, '');
      var p = mode === 'compte' ? String(pass.value || '') : u;
      if (!u) { say(mode === 'compte' ? 'Saisissez votre nom d’utilisateur.' : 'Saisissez le code de votre ticket.'); shake(); user.focus(); return false; }
      if (mode === 'compte' && !p) { say('Saisissez votre mot de passe.'); shake(); pass.focus(); return false; }
      clearMsg();
      loading(true);
      try { window.sessionStorage.setItem('hd3c-mode', mode); } catch (e) { /* stockage indisponible */ }
      out.username.value = u;
      /* CHAP : le mot de passe ne circule jamais en clair (fonction définie par la page du routeur) */
      out.password.value = typeof window.HD3C_CHAP === 'function' ? window.HD3C_CHAP(p) : p;
      clearTimeout(guard);
      guard = setTimeout(function () {
        loading(false);
        say('Le routeur ne répond pas. Vérifiez que vous êtes bien connecté au Wi-Fi HD3C, puis réessayez.');
      }, 20000);
      out.submit();
      return false;
    };
    /* Retour arrière du navigateur : bouton de nouveau utilisable */
    window.addEventListener('pageshow', function () { clearTimeout(guard); loading(false); });

    /* Refus du routeur : garder le mode choisi et amener le message sous les yeux du client */
    var refus = document.querySelector('#s-home > .alert-error'), saved = null;
    try { saved = window.sessionStorage.getItem('hd3c-mode'); } catch (e) { saved = null; }
    setMode(refus && saved === 'code' ? 'code' : 'compte', false);
    if (refus && refus.scrollIntoView) { setTimeout(function () { refus.scrollIntoView({ block: 'center' }); }, 50); }
  }

  /* ---------- Navigation entre écrans (comme une application) ---------- */
  var SCREENS = { home: 's-home', plans: 's-plans', services: 's-services', help: 's-help' };
  var HASH = { '#forfaits': 'plans', '#services': 'services', '#aide': 'help', '#accueil': 'home' };
  function show(name) {
    var k, el;
    if (!SCREENS[name]) { name = 'home'; }
    for (k in SCREENS) {
      if (SCREENS.hasOwnProperty(k)) {
        el = byId(SCREENS[k]);
        if (el) { if (k === name) { addClass(el, 'is-on'); } else { removeClass(el, 'is-on'); } }
      }
    }
    var nav = { home: 'nav-home', plans: 'nav-plans', services: 'nav-services', help: 'nav-help' };
    var order = ['home', 'plans', 'services', 'help'], lens = byId('lens'), idx = 0;
    for (var o = 0; o < order.length; o++) { if (order[o] === name) { idx = o; } }
    if (lens) {
      var v = 'translateX(' + (idx * 100) + '%)';
      lens.style.webkitTransform = v; lens.style.transform = v;
    }
    for (k in nav) {
      if (nav.hasOwnProperty(k) && byId(nav[k])) {
        if (k === name) { addClass(byId(nav[k]), 'is-on'); } else { removeClass(byId(nav[k]), 'is-on'); }
      }
    }
    try { window.scrollTo(0, 0); } catch (e) { /* rien */ }
  }
  function initNav() {
    var links = document.querySelectorAll ? document.querySelectorAll('[data-go]') : [], i;
    for (i = 0; i < links.length; i++) {
      links[i].onclick = function () {
        var go = this.getAttribute('data-go');
        show(go);
        try { window.history.replaceState(null, '', '#' + ({ home: 'accueil', plans: 'forfaits', services: 'services', help: 'aide' }[go] || 'accueil')); } catch (e) { /* ancien navigateur */ }
        return false;
      };
    }
    show(HASH[window.location.hash] || 'home');
    var h = new Date().getHours(), g = byId('greet');
    if (g) { g.textContent = h >= 18 || h < 4 ? 'Bonsoir' : 'Bonjour'; }
  }

  /* ---------- Carrousel : défilement automatique + balayage au doigt ---------- */
  function initCarousel() {
    var root = byId('pub');
    if (!root) { return; }
    var track = root.querySelector('.track'), slides = track.children, dots = root.querySelector('.dots').children;
    var n = slides.length, cur = 0, timer = null, x0 = null, y0 = null, dx = 0, moved = false, width = 0;
    function setX(px, pct) {
      var v = 'translate3d(' + (pct ? px + '%' : px + 'px') + ',0,0)';
      track.style.webkitTransform = v; track.style.transform = v;
    }
    function go(i) {
      cur = (i + n) % n;
      setX(-cur * 100, true);
      for (var k = 0; k < dots.length; k++) { dots[k].className = k === cur ? 'on' : ''; }
      if (hasClass(slides[cur], 'cream')) { addClass(root, 'on-cream'); } else { removeClass(root, 'on-cream'); }
    }
    function play() { stop(); timer = setInterval(function () { go(cur + 1); }, 4000); }
    function stop() { if (timer) { clearInterval(timer); timer = null; } }
    function start(x, y) { x0 = x; y0 = y; dx = 0; moved = false; width = root.offsetWidth; stop(); addClass(root, 'dragging'); }
    function move(x, y) {
      if (x0 === null) { return; }
      dx = x - x0;
      if (!moved && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(y - y0)) { moved = true; }
      if (moved) { setX(-cur * width + dx); }
    }
    function end() {
      if (x0 === null) { return; }
      removeClass(root, 'dragging');
      if (moved && Math.abs(dx) > width * 0.18) { go(cur + (dx < 0 ? 1 : -1)); } else { go(cur); }
      x0 = null;
      play();
    }
    if (root.addEventListener) {
      root.addEventListener('touchstart', function (e) { start(e.touches[0].clientX, e.touches[0].clientY); }, false);
      root.addEventListener('touchmove', function (e) { move(e.touches[0].clientX, e.touches[0].clientY); if (moved && e.cancelable) { e.preventDefault(); } }, false);
      root.addEventListener('touchend', end, false);
      root.addEventListener('mousedown', function (e) { start(e.clientX, e.clientY); e.preventDefault(); }, false);
      window.addEventListener('mousemove', function (e) { move(e.clientX, e.clientY); }, false);
      window.addEventListener('mouseup', end, false);
      /* Un glissement ne doit pas ouvrir la diapositive */
      root.addEventListener('click', function (e) { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }, true);
      window.addEventListener('resize', function () { go(cur); }, false);
      document.addEventListener('visibilitychange', function () { if (document.hidden) { stop(); } else { play(); } }, false);
    }
    go(0);
    play();
  }

  window.HD3C = { initPlans: initPlans, initLogin: initLogin, initNav: initNav, initCarousel: initCarousel };
})(window, document);
