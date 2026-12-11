/**
 * Script ajouté à l'aperçu du studio (jamais publié) : survol et sélection des éléments au clic,
 * glisser-déposer des éléments, raccourcis annuler / rétablir.
 *
 * L'aperçu est isolé (iframe sandbox sans allow-same-origin) : le studio et l'aperçu ne se parlent
 * que par postMessage. Le script ne lit ni n'envoie rien d'autre que l'identifiant de l'élément
 * (data-mx-sid), sa balise et ses couleurs calculées.
 *
 * Attention : le serveur d'aperçu réécrit les motifs « src= » / « href= » suivis d'un guillemet ;
 * ce script n'en contient volontairement aucun.
 */
export const STUDIO_PREVIEW_AGENT = `<script>
(function () {
  var mode = 'select';
  var selected = null;
  var hovered = null;
  function makeBox(color, dashed) {
    var b = document.createElement('div');
    b.setAttribute('data-mx-studio', '1');
    b.style.cssText = 'position:fixed;pointer-events:none;max-width:100vw;z-index:2147483646;border-radius:4px;display:none;box-sizing:border-box;' +
      'border:2px ' + (dashed ? 'dashed ' : 'solid ') + color + ';';
    document.documentElement.appendChild(b);
    return b;
  }
  var hoverBox = makeBox('rgba(59,130,246,.85)', true);
  var selBox = makeBox('#2563eb', false);
  var tag = document.createElement('div');
  tag.setAttribute('data-mx-studio', '1');
  tag.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;background:#2563eb;color:#fff;font:600 11px/1.6 system-ui,sans-serif;padding:0 6px;border-radius:4px;display:none;white-space:nowrap';
  document.documentElement.appendChild(tag);
  var dropLine = document.createElement('div');
  dropLine.setAttribute('data-mx-studio', '1');
  dropLine.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;height:3px;background:#2563eb;border-radius:2px;display:none;box-shadow:0 0 0 2px rgba(255,255,255,.8)';
  document.documentElement.appendChild(dropLine);

  /* ---- Glisser-déposer : l'élément est déplacé dans le code par le studio ---- */
  var drag = null;
  var suppressClick = false;
  function isPageRoot(el) {
    var t = el.tagName.toLowerCase();
    return t === 'body' || t === 'html';
  }
  function dropTargetAt(x, y) {
    var node = document.elementFromPoint(x, y);
    var t = sidOf(node);
    while (t && (t === drag.el || drag.el.contains(t))) { t = sidOf(t.parentElement); }
    if (!t || isPageRoot(t) || t.contains(drag.el)) { return null; }
    return t;
  }
  function showDrop(t, position) {
    if (!t) { dropLine.style.display = 'none'; return; }
    var r = t.getBoundingClientRect();
    dropLine.style.display = 'block';
    dropLine.style.left = r.left + 'px';
    dropLine.style.width = Math.max(20, r.width) + 'px';
    dropLine.style.top = (position === 'before' ? r.top - 2 : r.bottom - 1) + 'px';
  }
  document.addEventListener('mousedown', function (e) {
    if (mode !== 'select' || e.button !== 0) { return; }
    var el = sidOf(e.target);
    if (!el || isPageRoot(el)) { return; }
    drag = { el: el, x: e.clientX, y: e.clientY, active: false, target: null, position: 'after' };
  }, true);
  document.addEventListener('mousemove', function (e) {
    if (!drag) { return; }
    if (!drag.active) {
      if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) < 6) { return; }
      drag.active = true;
      selected = drag.el;
      document.documentElement.style.cursor = 'grabbing';
      tag.textContent = 'Déplacer ' + drag.el.tagName.toLowerCase();
    }
    e.preventDefault();
    var t = dropTargetAt(e.clientX, e.clientY);
    var position = 'after';
    if (t) {
      var r = t.getBoundingClientRect();
      position = e.clientY < r.top + r.height / 2 ? 'before' : 'after';
    }
    drag.target = t;
    drag.position = position;
    hovered = t;
    draw();
    showDrop(t, position);
  }, true);
  document.addEventListener('mouseup', function () {
    if (!drag) { return; }
    var d = drag;
    drag = null;
    dropLine.style.display = 'none';
    document.documentElement.style.cursor = '';
    if (!d.active) { return; }
    suppressClick = true;
    setTimeout(function () { suppressClick = false; }, 0);
    if (d.target) {
      window.parent.postMessage({
        type: 'mx-studio-drop',
        id: d.el.getAttribute('data-mx-sid'),
        targetId: d.target.getAttribute('data-mx-sid'),
        position: d.position
      }, '*');
    }
    draw();
  }, true);
  document.addEventListener('dragstart', function (e) {
    if (mode === 'select') { e.preventDefault(); }
  }, true);

  /* ---- Annuler / rétablir depuis l'aperçu ---- */
  document.addEventListener('keydown', function (e) {
    if (!(e.ctrlKey || e.metaKey)) { return; }
    var t = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
    if (t === 'input' || t === 'textarea' || (e.target && e.target.isContentEditable)) { return; }
    var k = String(e.key || '').toLowerCase();
    var action = k === 'z' ? (e.shiftKey ? 'redo' : 'undo') : k === 'y' ? 'redo' : null;
    if (!action) { return; }
    e.preventDefault();
    window.parent.postMessage({ type: 'mx-studio-key', action: action }, '*');
  }, true);

  function sidOf(node) {
    while (node && node.nodeType === 1) {
      var v = node.getAttribute('data-mx-sid');
      if (v) { return node; }
      node = node.parentElement;
    }
    return null;
  }
  function place(box, el) {
    if (!el || mode !== 'select') { box.style.display = 'none'; return null; }
    var r = el.getBoundingClientRect();
    if (!r.width && !r.height) { box.style.display = 'none'; return null; }
    var vw = document.documentElement.clientWidth || window.innerWidth;
    var left = Math.max(0, r.left - 2);
    var right = Math.min(vw, r.right + 2);
    box.style.display = 'block';
    box.style.left = left + 'px';
    box.style.top = (r.top - 2) + 'px';
    box.style.width = Math.max(0, right - left) + 'px';
    box.style.height = (r.height + 4) + 'px';
    return r;
  }
  function draw() {
    place(hoverBox, hovered && hovered !== selected ? hovered : null);
    var r = place(selBox, selected);
    if (r) {
      tag.style.display = 'block';
      tag.textContent = selected.tagName.toLowerCase();
      tag.style.left = Math.max(0, r.left - 2) + 'px';
      tag.style.top = Math.max(0, r.top - 20) + 'px';
    } else {
      tag.style.display = 'none';
    }
  }
  function describe(el) {
    var cs = window.getComputedStyle(el);
    return {
      type: 'mx-studio-select',
      id: el.getAttribute('data-mx-sid'),
      tag: el.tagName.toLowerCase(),
      color: cs.color,
      background: cs.backgroundColor,
      fontSize: cs.fontSize
    };
  }
  document.addEventListener('mouseover', function (e) {
    if (mode !== 'select') { return; }
    hovered = sidOf(e.target);
    draw();
  }, true);
  document.addEventListener('mouseleave', function () { hovered = null; draw(); }, true);
  document.addEventListener('click', function (e) {
    if (mode !== 'select') { return; }
    var el = sidOf(e.target);
    e.preventDefault();
    if (suppressClick) { e.stopPropagation(); suppressClick = false; return; }
    e.stopPropagation();
    if (e.stopImmediatePropagation) { e.stopImmediatePropagation(); }
    if (!el) { return; }
    selected = el;
    draw();
    window.parent.postMessage(describe(el), '*');
  }, true);
  document.addEventListener('submit', function (e) {
    if (mode === 'select') { e.preventDefault(); e.stopPropagation(); }
  }, true);
  var scrollTimer = null;
  window.addEventListener('scroll', function () {
    draw();
    if (scrollTimer) { return; }
    scrollTimer = setTimeout(function () {
      scrollTimer = null;
      window.parent.postMessage({ type: 'mx-studio-scroll', y: window.scrollY || 0 }, '*');
    }, 150);
  }, true);
  window.addEventListener('resize', draw);
  window.addEventListener('message', function (e) {
    var d = e.data || {};
    if (d.type === 'mx-studio-init') {
      mode = d.mode === 'test' ? 'test' : 'select';
      if (d.scrollY) { window.scrollTo(0, d.scrollY); }
      selected = d.id === null || d.id === undefined ? null : document.querySelector('[data-mx-sid="' + d.id + '"]');
      draw();
      if (selected) { window.parent.postMessage(describe(selected), '*'); }
    } else if (d.type === 'mx-studio-patch') {
      var target = document.querySelector('[data-mx-sid="' + d.id + '"]');
      if (target) {
        if (typeof d.text === 'string') { target.textContent = d.text; }
        if (d.style) { for (var k in d.style) { if (Object.prototype.hasOwnProperty.call(d.style, k)) { target.style.setProperty(k, d.style[k]); } } }
        draw();
      }
    } else if (d.type === 'mx-studio-mode') {
      mode = d.mode === 'test' ? 'test' : 'select';
      hovered = null;
      draw();
    } else if (d.type === 'mx-studio-highlight') {
      selected = d.id === null ? null : document.querySelector('[data-mx-sid="' + d.id + '"]');
      if (selected && selected.scrollIntoView) { selected.scrollIntoView({ block: 'nearest' }); }
      draw();
      if (selected) { window.parent.postMessage(describe(selected), '*'); }
    }
  });
  window.parent.postMessage({ type: 'mx-studio-ready' }, '*');
})();
</script>`;
