/*
 * Aperçu local d'un portail captif MikroTik, sans routeur.
 * Imite le Hotspot RouterOS : variables $(...), blocs $(if)/$(elif)/$(else)/$(endif), errors.txt,
 * vérification CHAP réelle (challenge différent à chaque affichage), pages login/alogin/status/logout/error.
 *
 *   node portails/apercu-routeur.js [dossier-du-portail] [port]
 *
 * Paramètres d'URL utiles :
 *   /login?chap=0         connexion PAP (sans CHAP)
 *   /login?offres=demo    forfaits en ligne fictifs (API et parcours d'achat simulés en local)
 *   /login?erreur=uptime-limit   affiche une erreur du Hotspot
 * Identifiants de test : ticket « gjpb24 » ; compte « client » / « motdepasse ».
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(process.argv[2] || path.join(__dirname, 'gjpb'));
const PORT = Number(process.argv[3] || process.env.PORT || 5180);

const USERS = {
  gjpb24: { password: 'gjpb24', profile: '24Heures', timeLeft: '23h41m12s' },
  client: { password: 'motdepasse', profile: '7JRS', timeLeft: '6d4h12m' },
};
const DEMO_PLANS = [
  { id: 'PLN-DEMO-12H', name: '12 heures', priceAmountXOF: 100, durationMinutes: 720 },
  { id: 'PLN-DEMO-24H', name: '24 heures', priceAmountXOF: 200, durationMinutes: 1440 },
  { id: 'PLN-DEMO-7J', name: '7 jours', priceAmountXOF: 500, durationMinutes: 10080 },
  { id: 'PLN-DEMO-30J', name: '30 jours', priceAmountXOF: 2000, durationMinutes: 43200 },
];

let lastChap = null; // { id: Buffer, challenge: Buffer }
let session = null; // { username, since }
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8' };

function octal(buf) { return Array.from(buf).map((b) => '\\' + b.toString(8).padStart(3, '0')).join(''); }

function loadErrors() {
  const out = {};
  const file = path.join(ROOT, 'errors.txt');
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([a-z-]+)\s*=\s*(.*)$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

/* Moteur de gabarit RouterOS (sous-ensemble suffisant pour les portails) */
function render(tpl, vars) {
  const val = (name) => (vars[name] === undefined || vars[name] === null ? '' : String(vars[name]));
  const test = (cond) => {
    const m = /^\s*([a-z0-9-]+)\s*(==|!=)\s*['"]([^'"]*)['"]\s*$/.exec(cond);
    if (m) return m[2] === '==' ? val(m[1]) === m[3] : val(m[1]) !== m[3];
    return val(cond.trim()) !== '';
  };
  const re = /\$\((if|elif) ([^)]*)\)|\$\((else|endif)\)|\$\(([a-z0-9-]+)\)/g;
  let out = '';
  const stack = []; // { active, taken, parentActive }
  let active = true;
  let last = 0;
  let m;
  while ((m = re.exec(tpl))) {
    if (active) out += tpl.slice(last, m.index);
    last = re.lastIndex;
    if (m[1] === 'if') {
      stack.push({ parentActive: active, taken: false });
      const top = stack[stack.length - 1];
      const ok = active && test(m[2]);
      top.taken = ok;
      active = ok;
    } else if (m[1] === 'elif') {
      const top = stack[stack.length - 1];
      const ok = top.parentActive && !top.taken && test(m[2]);
      if (ok) top.taken = true;
      active = ok;
    } else if (m[3] === 'else') {
      const top = stack[stack.length - 1];
      active = top.parentActive && !top.taken;
      top.taken = true;
    } else if (m[3] === 'endif') {
      const top = stack.pop();
      active = top ? top.parentActive : true;
    } else if (active) {
      out += val(m[4]);
    }
  }
  if (active) out += tpl.slice(last);
  if (stack.length) throw new Error('Bloc $(if) non fermé');
  return out;
}

function baseVars(req, extra) {
  const host = req.headers.host || 'localhost:' + PORT;
  const u = session && USERS[session.username];
  const up = session ? Math.max(1, Math.round((Date.now() - session.since) / 1000)) : 0;
  return Object.assign({
    hostname: host, ip: '10.5.50.23', mac: 'A4:C3:F0:12:9B:7E', 'mac-esc': 'A4%3AC3%3AF0%3A12%3A9B%3A7E',
    'link-login': '/login', 'link-login-only': '/login', 'link-logout': '/logout', 'link-status': '/status',
    'link-orig': 'http://www.google.com/', 'link-orig-esc': 'http%3A%2F%2Fwww.google.com%2F',
    'link-redirect': 'http://www.google.com/', 'link-redirect-esc': 'http%3A%2F%2Fwww.google.com%2F',
    'link-advert': '/radvert', username: session ? session.username : '',
    'login-by': session ? 'http-chap' : '', uptime: up ? Math.floor(up / 60) + 'm' + (up % 60) + 's' : '0s',
    'bytes-in-nice': '3.8 MiB', 'bytes-out-nice': '57.2 MiB', 'session-time-left': u ? u.timeLeft : '',
    'refresh-timeout': '1m', 'refresh-timeout-secs': '60', 'remain-bytes-total': '', 'login-by-mac': 'no',
  }, extra || {});
}

function sendPage(res, req, file, extra, status) {
  const full = path.join(ROOT, file);
  if (!fs.existsSync(full)) { res.writeHead(404); res.end('Page absente : ' + file); return; }
  let html = render(fs.readFileSync(full, 'utf8'), baseVars(req, extra));
  const q = new URL(req.url, 'http://x').searchParams;
  if (q.get('offres') === 'demo' || (req.headers.referer || '').includes('offres=demo')) {
    const origin = 'http://' + (req.headers.host || 'localhost:' + PORT);
    html = html.replace(/"apiBase":"[^"]*"/, '"apiBase":"' + origin + '/api/v1"').replace(/"appBase":"[^"]*"/, '"appBase":"' + origin + '/demo-app"');
  }
  res.writeHead(status || 200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
  res.end(html);
}

function loginPage(req, res, errorKey, errorVars) {
  const q = new URL(req.url, 'http://x').searchParams;
  const extra = {};
  if (req.method === 'HEAD') { res.writeHead(200, { 'Content-Type': MIME['.html'] }); res.end(); return; }
  if (q.get('chap') !== '0') {
    lastChap = { id: crypto.randomBytes(1), challenge: crypto.randomBytes(16) };
    extra['chap-id'] = octal(lastChap.id);
    extra['chap-challenge'] = octal(lastChap.challenge);
  } else {
    lastChap = null;
  }
  const key = errorKey || q.get('erreur');
  if (key) {
    const msg = loadErrors()[key] || key;
    extra.error = render(msg, Object.assign(baseVars(req), errorVars || {}, { 'error-orig': key }));
    if (errorVars && errorVars.username) extra.username = errorVars.username;
  }
  sendPage(res, req, 'login.html', extra);
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e5) req.destroy(); });
    req.on('end', () => resolve(new URLSearchParams(data)));
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  if (!/\.(svg|css|js|ico)$/.test(p)) console.log('[HTTP]', req.method, req.url);
  try {
    if (p === '/' || p === '/login' || p === '/login.html') {
      if (req.method === 'POST') {
        const body = await readBody(req);
        const username = body.get('username') || '';
        const sent = body.get('password') || '';
        const user = USERS[username];
        let ok = false;
        if (user) {
          if (lastChap) {
            const expected = crypto.createHash('md5').update(Buffer.concat([lastChap.id, Buffer.from(user.password, 'latin1'), lastChap.challenge])).digest('hex');
            ok = sent === expected;
            console.log('[CHAP] reçu', sent, ok ? '= attendu (OK)' : '≠ attendu ' + expected);
          } else {
            ok = sent === user.password;
            console.log('[PAP] mot de passe', ok ? 'correct' : 'incorrect');
          }
        }
        if (!ok) { loginPage(req, res, 'invalid-username', { username }); return; }
        session = { username, since: Date.now() };
        console.log('[Hotspot] connexion acceptée :', username);
        res.writeHead(302, { Location: '/alogin' });
        res.end();
        return;
      }
      if (session && !url.searchParams.has('erreur')) { res.writeHead(302, { Location: '/status' }); res.end(); return; }
      loginPage(req, res);
      return;
    }
    if (p === '/alogin' || p === '/alogin.html') { sendPage(res, req, 'alogin.html'); return; }
    if (p === '/success' || p === '/success.html') { sendPage(res, req, 'success.html'); return; }
    if (p === '/status' || p === '/status.html') {
      if (!session) { res.writeHead(302, { Location: '/login' }); res.end(); return; }
      sendPage(res, req, 'status.html'); return;
    }
    if (p === '/logout' || p === '/logout.html') {
      const html = baseVars(req);
      session = null;
      sendPage(res, req, 'logout.html', html); return;
    }
    if (p === '/error' || p === '/error.html') {
      const key = url.searchParams.get('erreur') || 'ippool-empty';
      sendPage(res, req, 'error.html', { error: render(loadErrors()[key] || key, baseVars(req)) }); return;
    }
    if (p === '/radvert') { sendPage(res, req, 'radvert.html'); return; }
    /* API Mikxalink simulée (mode ?offres=demo) */
    if (p === '/api/v1/public/plans') {
      setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, data: DEMO_PLANS })); }, 700);
      return;
    }
    if (p === '/api/v1/public/devices/reconnect') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: { message: 'Aperçu : aucun ticket déjà utilisé sur ce téléphone.' } }));
      return;
    }
    if (p.startsWith('/demo-app/')) {
      res.writeHead(200, { 'Content-Type': MIME['.html'] });
      res.end('<meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="font:16px system-ui;padding:24px"><h2>Aperçu : parcours Mikxalink</h2><p>Page ouverte : <b>' +
        p.replace('/demo-app', '') + '</b></p><p>Paramètres transmis :</p><pre style="white-space:pre-wrap">' +
        Array.from(url.searchParams.entries()).map(([k, v]) => k + ' = ' + v).join('\n').replace(/</g, '&lt;') + '</pre><p><a href="/login">Retour au portail</a></p>');
      return;
    }
    /* Fichiers statiques */
    const file = path.normalize(path.join(ROOT, decodeURIComponent(p)));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('Introuvable'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Erreur de l’aperçu : ' + e.message);
  }
});

server.listen(PORT, () => console.log('Aperçu du portail ' + ROOT + ' : http://localhost:' + PORT + '/login'));
