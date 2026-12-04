import { initializeFirebase } from '../config/firebase';
import { FirestoreRouterRepository } from '../repositories/firestore';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { NodeNetRouterOSTransport } from '../network/mikrotik/node-net-routeros.transport';

async function configureWalledGardenComplete() {
  console.log('===============================================================');
  console.log('🛡️ TIKWIFI — MISSION 05.17-A : DÉPLOIEMENT DU WALLED GARDEN');
  console.log('===============================================================\n');

  initializeFirebase();

  const routerRepo = new FirestoreRouterRepository();
  const router = await routerRepo.findById('RTR-230a61aeaabe413b');

  if (!router) {
    throw new Error('Routeur RTR-230a61aeaabe413b introuvable dans Firestore !');
  }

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

  console.log('✅ Connecté au routeur THIBDEV (10.0.0.2:8728)\n');

  // Nettoyage des éventuelles règles de test temporaires
  const testRulesResp = await transport.executeCommand('/ip/hotspot/walled-garden/ip/print');
  for (const s of testRulesResp.filter(s => s.replyType === '!re')) {
    if (s.attributes.comment === 'test-rule' || s.attributes.comment === 'test-with-server') {
      await transport.executeCommand('/ip/hotspot/walled-garden/ip/remove', {
        '.id': s.attributes['.id'],
      });
    }
  }

  // 1. Lire les règles existantes
  const existingIpResp = await transport.executeCommand('/ip/hotspot/walled-garden/ip/print');
  const existingIpRules = existingIpResp.filter((s) => s.replyType === '!re').map((s) => s.attributes);

  const existingWebResp = await transport.executeCommand('/ip/hotspot/walled-garden/print');
  const existingWebRules = existingWebResp.filter((s) => s.replyType === '!re').map((s) => s.attributes);

  // 2. Définition des cibles requises par la Mission 05.17-A
  const targets = [
    {
      host: 'frontend-47k68jiyt-thidev64-4136.vercel.app',
      comment: 'TikWiFi Frontend Vercel (Preview Active)',
    },
    {
      host: '*.vercel.app',
      comment: 'TikWiFi Vercel Cloud Platform & CDN',
    },
    {
      host: 'tikwifi-backend.fly.dev',
      comment: 'TikWiFi Backend API (Fly.io)',
    },
    {
      host: '*.fly.dev',
      comment: 'TikWiFi Fly.io Platform',
    },
    {
      host: '*.clerk.accounts.dev',
      comment: 'TikWiFi Clerk Auth Services (JS SDK)',
    },
    {
      host: 'fonts.googleapis.com',
      comment: 'Google Fonts CSS',
    },
    {
      host: 'fonts.gstatic.com',
      comment: 'Google Fonts WebFonts (WOFF2)',
    },
  ];

  // 3. Application dans Walled Garden IP (HTTPS 443 + DNS snoop IP)
  console.log('--- 1. CONFIGURATION WALLED GARDEN IP (HTTPS 443 / TCP) ---');
  for (const target of targets) {
    const alreadyExists = existingIpRules.some(
      (r) => r['dst-host'] === target.host && r.action === 'accept'
    );
    if (alreadyExists) {
      console.log(`  [DÉJÀ ACTIF] IP: ${target.host}`);
    } else {
      console.log(`  [AJOUT] IP: ${target.host} -> ${target.comment}`);
      await transport.executeCommand('/ip/hotspot/walled-garden/ip/add', {
        action: 'accept',
        'dst-host': target.host,
        comment: target.comment,
      });
    }
  }

  // 4. Application dans Walled Garden Web HTTP (Port 80)
  console.log('\n--- 2. CONFIGURATION WALLED GARDEN WEB (HTTP 80) ---');
  for (const target of targets) {
    const alreadyExists = existingWebRules.some(
      (r) => r['dst-host'] === target.host && r.action === 'allow'
    );
    if (alreadyExists) {
      console.log(`  [DÉJÀ ACTIF] Web: ${target.host}`);
    } else {
      console.log(`  [AJOUT] Web: ${target.host} -> ${target.comment}`);
      await transport.executeCommand('/ip/hotspot/walled-garden/add', {
        action: 'allow',
        'dst-host': target.host,
        comment: target.comment,
      });
    }
  }

  // 5. Vérification complète
  console.log('\n--- 3. TABLE DES RÈGLES WALLED GARDEN IP ACTIVES ---');
  const verifyIpResp = await transport.executeCommand('/ip/hotspot/walled-garden/ip/print');
  const activeIpRules = verifyIpResp.filter((s) => s.replyType === '!re').map((s) => ({
    id: s.attributes['.id'],
    action: s.attributes.action,
    dstHost: s.attributes['dst-host'],
    comment: s.attributes.comment,
    invalid: s.attributes.invalid,
    disabled: s.attributes.disabled,
  }));
  console.table(activeIpRules);

  console.log('\n--- 4. TABLE DES RÈGLES WALLED GARDEN WEB ACTIVES ---');
  const verifyWebResp = await transport.executeCommand('/ip/hotspot/walled-garden/print');
  const activeWebRules = verifyWebResp.filter((s) => s.replyType === '!re').map((s) => ({
    id: s.attributes['.id'],
    action: s.attributes.action,
    dstHost: s.attributes['dst-host'],
    comment: s.attributes.comment,
    disabled: s.attributes.disabled,
  }));
  console.table(activeWebRules);

  await transport.close();
  console.log('\n===============================================================');
  console.log('✅ WALLED GARDEN ENTIÈREMENT DÉPLOYÉ ET OPÉRATIONNEL SUR THIBDEV');
  console.log('===============================================================');
}

configureWalledGardenComplete()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Erreur configuration Walled Garden :', err);
    process.exit(1);
  });
