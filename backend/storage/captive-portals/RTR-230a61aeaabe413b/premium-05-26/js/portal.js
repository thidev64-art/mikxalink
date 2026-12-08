(function () {
  var ROUTER_ID = 'RTR-230a61aeaabe413b';
  var ZONE_ID = 'ZON-68ee12f4c0004584';
  var BUY_BASE = 'https://tikwifi.vercel.app/buy?routerId=' + ROUTER_ID + '&zoneId=' + ZONE_ID;
  var PLANS_API = 'https://tikwifi-backend-staging-v2.fly.dev/api/v1/public/plans?routerId=' + ROUTER_ID + '&zoneId=' + ZONE_ID;

  // 1. Dynamic hostname title
  var titleEl = document.getElementById('page-title');
  if (titleEl && window.location && window.location.hostname) {
    titleEl.textContent = 'TikWiFi • ' + window.location.hostname;
  }

  // 2. Voucher / Compte login mode
  var form = document.forms && document.forms.login;
  var rawLoginAction = form ? form.getAttribute('action') : '';
  var safeHotspotLoginUrl =
    rawLoginAction &&
    /^https?:\/\//i.test(rawLoginAction) &&
    rawLoginAction.indexOf('$(') === -1
      ? rawLoginAction.split('?')[0].split('#')[0]
      : '';

  function buildBuyHref(extraPlanId) {
    var href = BUY_BASE;
    if (extraPlanId) {
      href += '&planId=' + encodeURIComponent(extraPlanId);
    }
    if (safeHotspotLoginUrl) {
      href += '&link-login-only=' + encodeURIComponent(safeHotspotLoginUrl);
    }
    return href;
  }

  // Propagate real MikroTik link-login-only onto static /buy links for post-payment reconnect
  if (safeHotspotLoginUrl) {
    var staticBuyLinks = document.querySelectorAll('a[href*="/buy"]');
    for (var l = 0; l < staticBuyLinks.length; l++) {
      var existingHref = staticBuyLinks[l].getAttribute('href') || '';
      if (existingHref.indexOf('link-login-only=') === -1) {
        var sep = existingHref.indexOf('?') === -1 ? '?' : '&';
        staticBuyLinks[l].setAttribute(
          'href',
          existingHref + sep + 'link-login-only=' + encodeURIComponent(safeHotspotLoginUrl)
        );
      }
    }
  }
  var usernameInput = form ? form.username : document.getElementById('username-input');
  var passwordInput = form ? form.password : document.getElementById('password-input');
  var passwordField = document.getElementById('password-field');
  var tabVoucher = document.getElementById('tab-voucher');
  var tabMember = document.getElementById('tab-member');
  var hintEl = document.getElementById('login-hint');
  var togglePassBtn = document.getElementById('toggle-pass');
  var currentMode = 'voucher';

  function syncVoucherPassword() {
    if (currentMode === 'voucher' && usernameInput && passwordInput) {
      passwordInput.value = usernameInput.value;
    }
  }

  window.setLoginMode = function (mode) {
    currentMode = mode === 'member' ? 'member' : 'voucher';
    if (!usernameInput || !passwordInput) return;

    if (currentMode === 'voucher') {
      if (tabVoucher) tabVoucher.classList.add('active');
      if (tabMember) tabMember.classList.remove('active');
      if (passwordField) passwordField.classList.add('is-hidden');
      passwordInput.type = 'hidden';
      passwordInput.value = usernameInput.value;
      usernameInput.placeholder = 'Ex : TIK-892147';
      var lblV = document.getElementById('username-label');
      if (lblV) lblV.textContent = 'Code Ticket';
      if (hintEl) hintEl.textContent = 'Saisissez votre code ticket pour vous connecter.';
    } else {
      if (tabMember) tabMember.classList.add('active');
      if (tabVoucher) tabVoucher.classList.remove('active');
      if (passwordField) passwordField.classList.remove('is-hidden');
      passwordInput.type = 'password';
      passwordInput.value = '';
      usernameInput.placeholder = 'Nom d’utilisateur';
      var lblM = document.getElementById('username-label');
      if (lblM) lblM.textContent = 'Identifiant';
      if (hintEl) hintEl.textContent = 'Entrez votre identifiant et votre mot de passe.';
    }
    usernameInput.focus();
  };

  if (usernameInput) {
    usernameInput.addEventListener('input', syncVoucherPassword);
    usernameInput.addEventListener('keyup', syncVoucherPassword);
  }

  if (form) {
    form.addEventListener('submit', function () {
      syncVoucherPassword();
    });
  }

  if (togglePassBtn && passwordInput) {
    togglePassBtn.addEventListener('click', function () {
      if (passwordInput.type === 'password') {
        passwordInput.type = 'text';
        togglePassBtn.textContent = 'Masquer';
      } else {
        passwordInput.type = 'password';
        togglePassBtn.textContent = 'Afficher';
      }
    });
  }

  window.focusTicketLogin = function () {
    window.setLoginMode('voucher');
    var sec = document.getElementById('login-section');
    if (sec && sec.scrollIntoView) {
      sec.scrollIntoView({ behavior: 'smooth' });
    }
    if (usernameInput) usernameInput.focus();
  };

  // 3. Lightweight auto-carousel with manual controls
  var track = document.getElementById('carousel-track');
  var dots = document.querySelectorAll('.carousel-dot');
  var prevBtn = document.getElementById('carousel-prev');
  var nextBtn = document.getElementById('carousel-next');
  var slideCount = track ? track.children.length : 0;
  var currentSlide = 0;
  var autoTimer = null;

  function goToSlide(index) {
    if (!track || slideCount === 0) return;
    currentSlide = (index + slideCount) % slideCount;
    track.style.transform = 'translateX(-' + (currentSlide * 100) + '%)';
    for (var i = 0; i < dots.length; i++) {
      if (i === currentSlide) dots[i].classList.add('active');
      else dots[i].classList.remove('active');
    }
  }

  function startAuto() {
    stopAuto();
    if (slideCount > 1) {
      autoTimer = setInterval(function () {
        goToSlide(currentSlide + 1);
      }, 4500);
    }
  }

  function stopAuto() {
    if (autoTimer) {
      clearInterval(autoTimer);
      autoTimer = null;
    }
  }

  if (prevBtn) {
    prevBtn.addEventListener('click', function () {
      goToSlide(currentSlide - 1);
      startAuto();
    });
  }
  if (nextBtn) {
    nextBtn.addEventListener('click', function () {
      goToSlide(currentSlide + 1);
      startAuto();
    });
  }
  for (var d = 0; d < dots.length; d++) {
    (function (idx) {
      dots[idx].addEventListener('click', function () {
        goToSlide(idx);
        startAuto();
      });
    })(d);
  }
  if (track) {
    track.addEventListener('mouseenter', stopAuto);
    track.addEventListener('mouseleave', startAuto);
    startAuto();
  }

  // 4. Dynamic plans fetch from backend (with graceful fallback to static cards)
  var plansGrid = document.getElementById('plans-grid');
  var plansStatus = document.getElementById('plans-status');

  function formatDuration(minutes) {
    if (!minutes || isNaN(minutes)) return 'Accès Wi-Fi';
    if (minutes < 60) return minutes + ' min';
    var hours = Math.round(minutes / 60);
    if (hours < 24) return hours + 'H';
    var days = Math.round(hours / 24);
    return days + (days > 1 ? ' Jours' : ' Jour');
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderPlans(plans) {
    if (!plansGrid || !plans || !plans.length) return;
    var html = '';
    for (var i = 0; i < plans.length; i++) {
      var p = plans[i];
      var isPopular = i === 1 || /24h|jour/i.test(p.name || '');
      var price = Number(
        p.priceAmountXOF != null ? p.priceAmountXOF : (p.priceFcfa || p.price || 0)
      );
      var buyHref = buildBuyHref(p.id || '');
      var durText = p.durationMinutes ? formatDuration(p.durationMinutes) : (p.durationLabel || 'Haut débit');
      var valText = p.validityMinutes ? 'Validité ' + formatDuration(p.validityMinutes) : 'Activation immédiate';

      html += '<article class="plan-card' + (isPopular ? ' popular' : '') + '">';
      html += '<div>';
      if (isPopular) html += '<span class="plan-badge">Le plus choisi</span>';
      html += '<h3 class="plan-name">' + escapeHtml(p.name || durText) + '</h3>';
      html += '<p class="plan-meta">' + escapeHtml(durText) + ' • ' + escapeHtml(valText) + '</p>';
      html += '<div class="plan-price">' + price.toLocaleString('fr-FR') + ' <span>FCFA</span></div>';
      html += '</div>';
      html += '<a class="btn ' + (isPopular ? 'btn-peach' : 'btn-outline') + ' btn-full" href="' + buyHref + '">Choisir</a>';
      html += '</article>';
    }
    plansGrid.innerHTML = html;
    if (plansStatus) plansStatus.textContent = 'Tarifs en direct';
  }

  if (plansGrid && typeof window.fetch === 'function') {
    var didFinish = false;
    setTimeout(function () {
      if (!didFinish && plansStatus) plansStatus.textContent = 'Tarifs de la zone';
    }, 3500);

    fetch(PLANS_API)
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (payload) {
        didFinish = true;
        var list = payload && payload.data && (payload.data.plans || payload.data);
        if (Array.isArray(list) && list.length > 0) {
          renderPlans(list);
        }
      })
      .catch(function () {
        didFinish = true;
      });
  }
})();

