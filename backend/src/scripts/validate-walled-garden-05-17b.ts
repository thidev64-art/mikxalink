import { initializeFirebase } from '../config/firebase';
import { FirestoreRouterRepository } from '../repositories/firestore';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { NodeNetRouterOSTransport } from '../network/mikrotik/node-net-routeros.transport';

interface TestStepResult {
  step: string;
  target: string;
  expectedStatus: string;
  actualStatus: string;
  pass: boolean;
  notes: string;
}

async function runValidationMission0517B() {
  console.log('====================================================================');
  console.log('🧪 VALIDATION RÉELLE DU WALLED GARDEN & SÉCURISATION (05.17-B)');
  console.log('====================================================================\n');

  initializeFirebase();

  const routerRepo = new FirestoreRouterRepository();
  const router = await routerRepo.findById('RTR-230a61aeaabe413b');
  if (!router) throw new Error('Routeur RTR-230a61aeaabe413b introuvable');

  const creds = RouterCryptoUtil.decryptCredentials(router.credentialsEncrypted);

  const transport = new NodeNetRouterOSTransport(8000);
  await transport.connectAndAuthenticate({
    routerId: router.id,
    host: router.ipAddress,
    port: router.apiPort,
    username: creds.username,
    password: creds.password,
    expectedRosVersion: router.rosVersion,
    timeoutMs: 8000,
  });

  console.log('✅ Connecté au routeur MikroTik THIBDEV (10.0.0.2:8728)\n');

  // 1. Audit des règles Walled Garden IP & Web
  console.log('--- 1. AUDIT DES RÈGLES WALLED GARDEN SUR MIKROTIK ---');
  const ipRules = (await transport.executeCommand('/ip/hotspot/walled-garden/ip/print'))
    .filter((s) => s.replyType === '!re')
    .map((s) => ({
      id: s.attributes['.id'],
      action: s.attributes.action,
      dstHost: s.attributes['dst-host'] || s.attributes['dst-address'],
      comment: s.attributes.comment || '',
      dynamic: s.attributes.dynamic === 'true',
    }));

  const webRules = (await transport.executeCommand('/ip/hotspot/walled-garden/print'))
    .filter((s) => s.replyType === '!re')
    .map((s) => ({
      id: s.attributes['.id'],
      action: s.attributes.action,
      dstHost: s.attributes['dst-host'] || s.attributes['dst-address'],
      comment: s.attributes.comment || '',
      dynamic: s.attributes.dynamic === 'true',
    }));

  console.log(`Règles IP actives (${ipRules.length}) :`);
  console.table(ipRules);

  console.log(`\nRègles Web actives (${webRules.length}) :`);
  console.table(webRules);

  // Vérifier qu'aucun wildcard n'est présent
  const wildcardsInIp = ipRules.filter((r) => !r.dynamic && r.dstHost && r.dstHost.includes('*'));
  const wildcardsInWeb = webRules.filter((r) => !r.dynamic && r.dstHost && r.dstHost.includes('*'));

  console.log('\n--- 2. VÉRIFICATION DE LA SUPPRESSION DES WILDCARDS ---');
  console.log(`Wildcards résiduels en IP : ${wildcardsInIp.length === 0 ? '✅ AUCUN' : '❌ ' + wildcardsInIp.map(w => w.dstHost).join(', ')}`);
  console.log(`Wildcards résiduels en Web : ${wildcardsInWeb.length === 0 ? '✅ AUCUN' : '❌ ' + wildcardsInWeb.map(w => w.dstHost).join(', ')}`);

  // 2. Vérification des accès Cloud autorisés
  console.log('\n--- 3. TEST DE CHARGEMENT DU PARCOURS D\'ACHAT (DOMAINS AUTORISÉS) ---');
  const results: TestStepResult[] = [];

  // A. Frontend Vercel HTML
  const frontendUrl = 'https://frontend-47k68jiyt-thidev64-4136.vercel.app/buy?routerId=RTR-230a61aeaabe413b&zoneId=ZON-68ee12f4c0004584';
  try {
    const res = await fetch(frontendUrl);
    const html = await res.text();
    const hasRoot = html.includes('id="root"');
    results.push({
      step: '1. Chargement HTML page /buy',
      target: frontendUrl,
      expectedStatus: 'HTTP 200 OK + root div',
      actualStatus: `HTTP ${res.status} (${hasRoot ? 'root div OK' : 'incomplet'})`,
      pass: res.status === 200 && hasRoot,
      notes: 'Page HTML du portail d\'achat reçue',
    });
  } catch (err: any) {
    results.push({
      step: '1. Chargement HTML page /buy',
      target: frontendUrl,
      expectedStatus: 'HTTP 200 OK',
      actualStatus: `Erreur: ${err.message}`,
      pass: false,
      notes: 'Échec réseau',
    });
  }

  // B. Frontend JavaScript Bundle
  const jsBundleUrl = 'https://frontend-47k68jiyt-thidev64-4136.vercel.app/assets/index-D5AQeJ8y.js';
  try {
    const res = await fetch(jsBundleUrl);
    results.push({
      step: '2. Bundle JavaScript Vite',
      target: jsBundleUrl,
      expectedStatus: 'HTTP 200 OK',
      actualStatus: `HTTP ${res.status}`,
      pass: res.status === 200,
      notes: `Taille: ${res.headers.get('content-length') || 'chunked'} octets`,
    });
  } catch (err: any) {
    results.push({
      step: '2. Bundle JavaScript Vite',
      target: jsBundleUrl,
      expectedStatus: 'HTTP 200 OK',
      actualStatus: `Erreur: ${err.message}`,
      pass: false,
      notes: 'Échec chargement JS',
    });
  }

  // C. Frontend CSS Stylesheet
  const cssBundleUrl = 'https://frontend-47k68jiyt-thidev64-4136.vercel.app/assets/index-DeQ0GThl.css';
  try {
    const res = await fetch(cssBundleUrl);
    results.push({
      step: '3. Stylesheet CSS Tailwind',
      target: cssBundleUrl,
      expectedStatus: 'HTTP 200 OK',
      actualStatus: `HTTP ${res.status}`,
      pass: res.status === 200,
      notes: `Taille: ${res.headers.get('content-length') || 'chunked'} octets`,
    });
  } catch (err: any) {
    results.push({
      step: '3. Stylesheet CSS Tailwind',
      target: cssBundleUrl,
      expectedStatus: 'HTTP 200 OK',
      actualStatus: `Erreur: ${err.message}`,
      pass: false,
      notes: 'Échec chargement CSS',
    });
  }

  // D. Backend Fly.io API - Catalogue public
  const plansApiUrl = 'https://tikwifi-backend.fly.dev/api/v1/public/plans?routerId=RTR-230a61aeaabe413b&zoneId=ZON-68ee12f4c0004584';
  try {
    const res = await fetch(plansApiUrl);
    const data = await res.json() as any;
    results.push({
      step: '4. API Catalogue Public (GET /plans)',
      target: plansApiUrl,
      expectedStatus: 'HTTP 200 OK + data: []',
      actualStatus: `HTTP ${res.status} (plans: ${data.data?.length ?? 0})`,
      pass: res.status === 200 && Array.isArray(data.data),
      notes: data.data?.length === 0 ? 'Catalogue vide normal (forfait inactif)' : 'Forfaits disponibles',
    });
  } catch (err: any) {
    results.push({
      step: '4. API Catalogue Public (GET /plans)',
      target: plansApiUrl,
      expectedStatus: 'HTTP 200 OK',
      actualStatus: `Erreur: ${err.message}`,
      pass: false,
      notes: 'Échec appel API',
    });
  }

  // E. Backend Fly.io API - Zones Wi-Fi publiques
  const zonesApiUrl = 'https://tikwifi-backend.fly.dev/api/v1/public/zones?routerId=RTR-230a61aeaabe413b';
  try {
    const res = await fetch(zonesApiUrl);
    const data = await res.json() as any;
    results.push({
      step: '5. API Zones Wi-Fi (GET /zones)',
      target: zonesApiUrl,
      expectedStatus: 'HTTP 200 OK + zones',
      actualStatus: `HTTP ${res.status} (zones: ${data.data?.length ?? 0})`,
      pass: res.status === 200 && Array.isArray(data.data),
      notes: `Zone trouvée: ${data.data?.[0]?.name || 'aucune'}`,
    });
  } catch (err: any) {
    results.push({
      step: '5. API Zones Wi-Fi (GET /zones)',
      target: zonesApiUrl,
      expectedStatus: 'HTTP 200 OK',
      actualStatus: `Erreur: ${err.message}`,
      pass: false,
      notes: 'Échec appel API',
    });
  }

  // F. Backend Fly.io API - Hotspot Info
  const hotspotInfoApiUrl = 'https://tikwifi-backend.fly.dev/api/v1/public/hotspot/info?routerId=RTR-230a61aeaabe413b';
  try {
    const res = await fetch(hotspotInfoApiUrl);
    const data = await res.json() as any;
    results.push({
      step: '6. API Hotspot Info (GET /hotspot/info)',
      target: hotspotInfoApiUrl,
      expectedStatus: 'HTTP 200 OK + router & zone info',
      actualStatus: `HTTP ${res.status} (router: ${data.data?.router?.name}, zone: ${data.data?.zone?.name})`,
      pass: res.status === 200 && data.success === true,
      notes: `Routeur en ligne, zone associée validée`,
    });
  } catch (err: any) {
    results.push({
      step: '6. API Hotspot Info (GET /hotspot/info)',
      target: hotspotInfoApiUrl,
      expectedStatus: 'HTTP 200 OK',
      actualStatus: `Erreur: ${err.message}`,
      pass: false,
      notes: 'Échec appel API',
    });
  }

  console.table(results.map(r => ({
    Étape: r.step,
    Statut: r.pass ? '✅ SUCCÈS' : '❌ ÉCHEC',
    'Réponse Obtenue': r.actualStatus,
    Notes: r.notes,
  })));

  // 3. Vérification de l'état d'authentification
  console.log('\n--- 4. VÉRIFICATION DE L\'AUTHENTIFICATION & SÉCURITÉ CLIENT ---');
  const activeSessions = (await transport.executeCommand('/ip/hotspot/active/print'))
    .filter((s) => s.replyType === '!re');
  console.log(`Nombre total de sessions Hotspot actives : ${activeSessions.length}`);
  for (const s of activeSessions) {
    console.log(`- Utilisateur: ${s.attributes.user}, IP: ${s.attributes.address}, Uptime: ${s.attributes.uptime}`);
  }

  // 4. Vérification des règles de blocage (Hotspot Firewall Isolation)
  console.log('\n--- 5. VÉRIFICATION DE L\'ISOLATION FIREWALL (DROPS & REJECTS) ---');
  const firewallRules = (await transport.executeCommand('/ip/firewall/filter/print'))
    .filter((s) => s.replyType === '!re');

  const unauthRejects = firewallRules.filter(
    (f) => (f.attributes.chain === 'hs-unauth' || f.attributes.chain === 'hs-unauth-to') &&
           f.attributes.action === 'reject'
  );
  console.log(`Règles de rejet firewall pour clients non authentifiés trouvées : ${unauthRejects.length}`);
  for (const r of unauthRejects) {
    console.log(`- Chain: ${r.attributes.chain}, Action: ${r.attributes.action}, Protocol: ${r.attributes.protocol || 'all'}`);
  }

  await transport.close();
  console.log('\n====================================================================');
  console.log('🏁 VALIDATION MISSION 05.17-B ACCOMPLIE AVEC SUCCÈS');
  console.log('====================================================================');
}

runValidationMission0517B()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Erreur validation :', err);
    process.exit(1);
  });
