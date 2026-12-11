/* GJPB Wi-Fi Zone — interactions du portail (ES5, sans dépendance, pour les mini-navigateurs captifs). */
(function (window, document) {
  var SERVICES = [
    { img: 'img/service-mikrotik.svg', bg: 'bg-lilac', t: 'Installation MikroTik & Wi-Fi', d: 'Routeurs, points d’accès et Hotspot installés et configurés pour durer.' },
    { img: 'img/service-maintenance.svg', bg: 'bg-peach', t: 'Maintenance réseau', d: 'Diagnostic, câblage et dépannage rapide de vos installations.' },
    { img: 'img/service-mobile.svg', bg: 'bg-mint', t: 'Applications mobiles', d: 'Des applications Android et iOS sur mesure pour votre activité.' },
    { img: 'img/service-web.svg', bg: 'bg-sky', t: 'Sites web', d: 'Sites vitrines et plateformes rapides, pensés pour le téléphone.' },
    { img: 'img/service-domotique.svg', bg: 'bg-butter', t: 'Domotique', d: 'Éclairage, sécurité et appareils pilotés depuis votre téléphone.' },
    { img: 'img/service-ingenierie.svg', bg: 'bg-pink', t: 'Ingénierie informatique', d: 'Conseil, configuration et accompagnement, de l’idée à la mise en service.' }
  ];

  /* Tarifs des tickets vendus chez les revendeurs (profils du routeur) */
  var TARIFS = [
    { minutes: 720, price: 100, name: 'Demi-journée' },
    { minutes: 1440, price: 200, name: 'Journée' },
    { minutes: 10080, price: 500, name: 'Semaine' },
    { minutes: 21600, price: 1000, name: 'Quinzaine' },
    { minutes: 43200, price: 2000, name: 'Mois' }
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
  function reducedMotion() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function price(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' F'; }
  function duration(minutes) {
    var m = Number(minutes) || 0;
    if (m > 1440 && m % 1440 === 0) { var d = m / 1440; return { n: d, u: d > 1 ? 'jours' : 'jour', s: 'j' }; }
    if (m >= 60 && m % 60 === 0) { var h = m / 60; return { n: h, u: h > 1 ? 'heures' : 'heure', s: 'h' }; }
    return { n: m, u: 'minutes', s: 'min' };
  }

  /* ---------- Diaporama des services ---------- */
  function initSlider(root) {
    if (!root) { return; }
    var track = root.querySelector('[data-slides]'), dotsEl = root.querySelector('[data-dots]');
    var html = '', dots = '', i;
    for (i = 0; i < SERVICES.length; i++) {
      var s = SERVICES[i];
      html += '<div class="slide" role="group" aria-roledescription="diapositive" aria-label="' + (i + 1) + ' sur ' + SERVICES.length + '">' +
        '<img class="slide-art" src="' + s.img + '" width="360" height="260" alt="">' +
        '<span class="eyebrow">Nos services</span><h2>' + esc(s.t) + '</h2><p>' + esc(s.d) + '</p></div>';
      dots += '<button type="button" aria-label="Service ' + (i + 1) + ' : ' + esc(s.t) + '"><span></span></button>';
    }
    track.innerHTML = html;
    dotsEl.innerHTML = dots;
    var slides = track.children, buttons = dotsEl.children, current = -1, timer = null;

    function show(n) {
      n = (n + slides.length) % slides.length;
      if (n === current) { return; }
      for (var k = 0; k < slides.length; k++) {
        if (k === n) { addClass(slides[k], 'is-on'); addClass(buttons[k], 'is-on'); buttons[k].setAttribute('aria-current', 'true'); }
        else { removeClass(slides[k], 'is-on'); removeClass(buttons[k], 'is-on'); buttons[k].removeAttribute('aria-current'); }
      }
      for (var b = 0; b < SERVICES.length; b++) { removeClass(root, SERVICES[b].bg); }
      addClass(root, SERVICES[n].bg);
      current = n;
    }
    function play() {
      stop();
      if (!reducedMotion()) { timer = setInterval(function () { show(current + 1); }, 5200); }
    }
    function stop() { if (timer) { clearInterval(timer); timer = null; } }
    for (i = 0; i < buttons.length; i++) {
      (function (n) { buttons[n].onclick = function () { show(n); play(); }; })(i);
    }
    /* Balayage au doigt */
    var x0 = null;
    root.addEventListener('touchstart', function (e) { x0 = e.touches[0].clientX; stop(); }, { passive: true });
    root.addEventListener('touchend', function (e) {
      if (x0 !== null) {
        var dx = e.changedTouches[0].clientX - x0;
        if (Math.abs(dx) > 40) { show(current + (dx < 0 ? 1 : -1)); }
      }
      x0 = null;
      play();
    }, { passive: true });
    document.addEventListener('visibilitychange', function () { if (document.hidden) { stop(); } else { play(); } });
    show(0);
    play();
  }

  /* ---------- Forfaits ---------- */
  function planCard(p, i, buyHref) {
    var d = duration(p.minutes);
    return '<div class="plan t' + ((i % 5) + 1) + '"' + (buyHref ? '' : ' style="-webkit-animation-delay:' + (i * 60) + 'ms;animation-delay:' + (i * 60) + 'ms"') + '>' +
      '<div class="plan-dur">' + d.n + '<small>' + d.s + '</small></div>' +
      '<div class="plan-name">' + esc(p.name || (d.n + ' ' + d.u)) + '</div>' +
      '<div class="plan-price">' + price(p.price) + '</div>' +
      (buyHref ? '<a class="btn btn-primary plan-buy" href="' + esc(buyHref) + '">Acheter</a>' : '') +
      '</div>';
  }
  function renderPlans(list, buy) {
    var box = byId('plans'), html = '', i;
    if (!box) { return; }
    for (i = 0; i < list.length; i++) { html += planCard(list[i], i, buy ? buy(list[i]) : null); }
    box.innerHTML = html;
    /* Nombre impair : le dernier forfait prend toute la largeur */
    if (list.length % 2 === 1 && box.lastChild) { addClass(box.lastChild, 'wide'); }
  }
  function initPlans() {
    if (!byId('plans')) { return; }
    var staticList = [], i;
    for (i = 0; i < TARIFS.length; i++) { staticList.push(TARIFS[i]); }
    renderPlans(staticList, null);

    /* Offres achetables en ligne (Mikxalink) : remplacent la grille si le routeur en propose */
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
        var online = [];
        for (var k = 0; k < plans.length; k++) {
          online.push({ id: plans[k].id, name: plans[k].name, minutes: plans[k].durationMinutes, price: plans[k].priceAmountXOF });
        }
        var api = window.Mikxalink && window.Mikxalink._internals;
        if (!api || !api.buyUrl) { return; }
        renderPlans(online, function (p) { return api.buyUrl(p.id); });
        var note = byId('plans-note-text');
        if (note) { note.innerHTML = 'Paiement par mobile money : votre ticket s’active tout seul après le paiement. Tickets aussi en vente chez <b>Julien &amp; Godwin</b>, 24h/24.'; }
        var sub = byId('plans-sub');
        if (sub) { sub.textContent = 'Achetez en ligne en quelques secondes'; }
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
    var tabs = [byId('tab-code'), byId('tab-compte')], mode = 'code', guard = null;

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
      user.placeholder = m === 'compte' ? 'Nom d’utilisateur' : 'Code du ticket';
      byId('user-label').textContent = user.placeholder;
      hint.textContent = m === 'compte'
        ? 'Saisissez l’identifiant et le mot de passe de votre compte.'
        : 'Le code est imprimé sur votre ticket.';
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
      try { window.sessionStorage.setItem('gjpb-mode', mode); } catch (e) { /* stockage indisponible */ }
      out.username.value = u;
      /* CHAP : le mot de passe ne circule jamais en clair (fonction définie par la page du routeur) */
      out.password.value = typeof window.GJPB_CHAP === 'function' ? window.GJPB_CHAP(p) : p;
      clearTimeout(guard);
      guard = setTimeout(function () {
        loading(false);
        say('Le routeur ne répond pas. Vérifiez que vous êtes bien connecté au Wi-Fi GJPB, puis réessayez.');
      }, 20000);
      out.submit();
      return false;
    };
    /* Retour arrière du navigateur : bouton de nouveau utilisable */
    window.addEventListener('pageshow', function () { clearTimeout(guard); loading(false); });

    /* Pas de clavier ouvert d'office sur téléphone : il cacherait la page */
    /* Refus du routeur : garder le mode choisi et amener le message sous les yeux du client */
    var refus = form.parentNode.querySelector('.alert-error'), saved = null;
    try { saved = window.sessionStorage.getItem('gjpb-mode'); } catch (e) { saved = null; }
    setMode(refus && saved === 'compte' ? 'compte' : 'code', false);
    if (refus && refus.scrollIntoView) { setTimeout(function () { refus.scrollIntoView({ block: 'center' }); }, 50); }
  }

  window.GJPB = { initSlider: initSlider, initPlans: initPlans, initLogin: initLogin };
})(window, document);
