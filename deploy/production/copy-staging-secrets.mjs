#!/usr/bin/env node
/**
 * Copie les secrets du serveur de staging vers le serveur de production, SANS JAMAIS LES AFFICHER.
 * Les secrets sont seulement « mis en attente » (--stage) : rien ne redémarre, rien n'est déployé.
 *
 * Usage : node deploy/production/copy-staging-secrets.mjs <app-staging> <app-production> <https://url-api-production>
 * Exemple : node deploy/production/copy-staging-secrets.mjs tikwifi-backend-staging-v2 tikwifi-backend https://tikwifi-backend.fly.dev
 *
 * Changé au passage :
 *  - APP_ENV=production
 *  - nouvelles clés VAPID (notifications push) propres à la production
 *  - PUBLIC_API_BASE_URL et PAYMENT_WEBHOOK_BASE_URL → URL de production (si elles visaient le staging)
 * Tout le reste (Firebase, Clerk, MoneyFusion, relais mTLS, SSTP, clé maîtresse des routeurs) est repris tel quel :
 * la production utilise la même base et les mêmes routeurs.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';

const [staging, production, prodUrl] = process.argv.slice(2);
if (!staging || !production || !/^https:\/\/[a-z0-9.-]+$/i.test(prodUrl || '')) {
  console.error('Usage : node copy-staging-secrets.mjs <app-staging> <app-production> <https://url-api-production>');
  process.exit(1);
}
const fly = (args, opts = {}) => execFileSync('fly', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });

// 1. Noms des secrets du staging (les valeurs ne sont pas lisibles par l'API Fly)
const names = JSON.parse(fly(['secrets', 'list', '-a', staging, '--json'])).map((s) => s.name || s.Name);
if (!names.length) throw new Error('Aucun secret trouvé sur le staging.');

// 2. Valeurs lues dans l'environnement de la machine de staging (JSON : les certificats multi-lignes restent intacts)
const raw = fly(['ssh', 'console', '-a', staging, '-C', 'node -e "process.stdout.write(\'@@ENV@@\'+JSON.stringify(process.env)+\'@@FIN@@\')"']);
const m = raw.match(/@@ENV@@([\s\S]*)@@FIN@@/);
if (!m) throw new Error('Lecture de l’environnement du staging impossible.');
const stagingEnv = JSON.parse(m[1]);

const stagingHost = `https://${staging}.fly.dev`;
const values = {};
for (const name of names) {
  if (!(name in stagingEnv)) continue;
  values[name] = stagingEnv[name];
}
values.APP_ENV = 'production';
for (const k of ['PUBLIC_API_BASE_URL', 'PAYMENT_WEBHOOK_BASE_URL']) {
  if (!values[k] || values[k].startsWith(stagingHost)) values[k] = prodUrl;
}
// Nouvelles clés VAPID (P-256) : la clé privée ne quitte pas ce script
const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const pubJwk = publicKey.export({ format: 'jwk' });
const privJwk = privateKey.export({ format: 'jwk' });
const b64u = (b) => Buffer.from(b).toString('base64url');
values.VAPID_PUBLIC_KEY = b64u(Buffer.concat([Buffer.from([4]), Buffer.from(pubJwk.x, 'base64url'), Buffer.from(pubJwk.y, 'base64url')]));
values.VAPID_PRIVATE_KEY = privJwk.d;

// 3. Mise en attente sur la production, en un seul appel (valeurs passées en arguments, jamais affichées)
const args = ['secrets', 'set', '-a', production, '--stage', ...Object.entries(values).map(([k, v]) => `${k}=${v}`)];
const r = spawnSync('fly', args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
if (r.status !== 0) {
  console.error('Échec de fly secrets set :', (r.stderr || '').replace(/=\S+/g, '=***'));
  process.exit(1);
}
console.log(`${Object.keys(values).length} secrets mis en attente sur ${production} :`);
console.log(Object.keys(values).sort().join(', '));
console.log('Rien n’est déployé. Les secrets seront appliqués au prochain « fly deploy -c fly.toml ».');
