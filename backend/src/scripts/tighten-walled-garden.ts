import { initializeFirebase } from '../config/firebase';
import { FirestoreRouterRepository } from '../repositories/firestore';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { NodeNetRouterOSTransport } from '../network/mikrotik/node-net-routeros.transport';
import * as fs from 'fs';
import * as path from 'path';

async function auditAndTightenWalledGarden() {
  console.log('===============================================================');
  console.log('🛡️ TIKWIFI — MISSION 05.17-B : AUDIT & RÉDUCTION WALLED GARDEN');
  console.log('===============================================================\n');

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

  console.log('✅ Connecté à THIBDEV (10.0.0.2:8728)\n');

  // 1. Lire toutes les règles IP et Web
  const rawIp = await transport.executeCommand('/ip/hotspot/walled-garden/ip/print');
  const ipRules = rawIp.filter((s) => s.replyType === '!re').map((s) => s.attributes);

  const rawWeb = await transport.executeCommand('/ip/hotspot/walled-garden/print');
  const webRules = rawWeb.filter((s) => s.replyType === '!re').map((s) => s.attributes);

  console.log(`📋 Règles Walled Garden IP actuelles (${ipRules.length}) :`);
  console.table(ipRules.map(r => ({ id: r['.id'], action: r.action, dstHost: r['dst-host'], comment: r.comment })));

  console.log(`\n📋 Règles Walled Garden Web actuelles (${webRules.length}) :`);
  console.table(webRules.map(r => ({ id: r['.id'], action: r.action, dstHost: r['dst-host'], comment: r.comment })));

  // Sauvegarder l'état initial pour restauration (Rollback Snapshot)
  const backup = {
    timestamp: new Date().toISOString(),
    routerId: router.id,
    routerName: router.name,
    ipRules,
    webRules,
  };
  const backupPath = path.resolve(__dirname, '../../storage/walled-garden-backup-05-17b.json');
  fs.writeFileSync(backupPath, JSON.stringify(backup, null, 2), 'utf-8');
  console.log(`\n💾 Sauvegarde de l'état initial enregistrée dans : ${backupPath}\n`);

  // Identifier les règles génériques à supprimer
  const genericHosts = ['*.vercel.app', '*.fly.dev', '*.clerk.accounts.dev'];
  console.log('🔍 Analyse des règles génériques / wildcards à supprimer :');

  const ipToDelete = ipRules.filter(r => genericHosts.includes(r['dst-host']));
  const webToDelete = webRules.filter(r => genericHosts.includes(r['dst-host']));

  console.log(`- IP génériques trouvées : ${ipToDelete.map(r => `${r['.id']}:${r['dst-host']}`).join(', ') || 'aucune'}`);
  console.log(`- Web génériques trouvées : ${webToDelete.map(r => `${r['.id']}:${r['dst-host']}`).join(', ') || 'aucune'}`);

  // Suppression sécurisée des règles IP génériques
  for (const r of ipToDelete) {
    console.log(`🗑️ Suppression IP générique : id=${r['.id']} (${r['dst-host']})`);
    const res = await transport.executeCommand('/ip/hotspot/walled-garden/ip/remove', {
      numbers: r['.id'],
    });
    console.log(`   Résultat suppression :`, res.map(s => s.replyType));
  }

  // Suppression sécurisée des règles Web génériques
  for (const r of webToDelete) {
    console.log(`🗑️ Suppression Web générique : id=${r['.id']} (${r['dst-host']})`);
    const res = await transport.executeCommand('/ip/hotspot/walled-garden/remove', {
      numbers: r['.id'],
    });
    console.log(`   Résultat suppression :`, res.map(s => s.replyType));
  }

  // Vérifier et s'assurer que les domaines strictement nécessaires sont présents
  const requiredStrictHosts = [
    { host: 'frontend-47k68jiyt-thidev64-4136.vercel.app', comment: 'TikWiFi Frontend Vercel (Strict Preview)' },
    { host: 'tikwifi-backend.fly.dev', comment: 'TikWiFi Backend Fly.io (Strict API)' },
  ];

  console.log('\n🔒 Vérification des domaines stricts requis :');

  // Re-lire IP
  const postIp = (await transport.executeCommand('/ip/hotspot/walled-garden/ip/print'))
    .filter(s => s.replyType === '!re')
    .map(s => s.attributes);
  for (const strict of requiredStrictHosts) {
    const exists = postIp.some(r => r['dst-host'] === strict.host && r.action === 'accept');
    if (!exists) {
      console.log(`➕ Ajout IP strict manquant : ${strict.host}`);
      await transport.executeCommand('/ip/hotspot/walled-garden/ip/add', {
        action: 'accept',
        'dst-host': strict.host,
        comment: strict.comment,
      });
    } else {
      console.log(`✅ IP strict actif : ${strict.host}`);
    }
  }

  // Re-lire Web
  const postWeb = (await transport.executeCommand('/ip/hotspot/walled-garden/print'))
    .filter(s => s.replyType === '!re')
    .map(s => s.attributes);
  for (const strict of requiredStrictHosts) {
    const exists = postWeb.some(r => r['dst-host'] === strict.host && r.action === 'allow');
    if (!exists) {
      console.log(`➕ Ajout Web strict manquant : ${strict.host}`);
      await transport.executeCommand('/ip/hotspot/walled-garden/add', {
        action: 'allow',
        'dst-host': strict.host,
        comment: strict.comment,
      });
    } else {
      console.log(`✅ Web strict actif : ${strict.host}`);
    }
  }

  // État final
  const finalIp = (await transport.executeCommand('/ip/hotspot/walled-garden/ip/print'))
    .filter(s => s.replyType === '!re')
    .map(s => ({
      id: s.attributes['.id'],
      action: s.attributes.action,
      dstHost: s.attributes['dst-host'],
      comment: s.attributes.comment,
      invalid: s.attributes.invalid,
      disabled: s.attributes.disabled,
    }));

  const finalWeb = (await transport.executeCommand('/ip/hotspot/walled-garden/print'))
    .filter(s => s.replyType === '!re')
    .map(s => ({
      id: s.attributes['.id'],
      action: s.attributes.action,
      dstHost: s.attributes['dst-host'],
      comment: s.attributes.comment,
      disabled: s.attributes.disabled,
    }));

  console.log('\n===============================================================');
  console.log('🏁 ÉTAT FINAL SÉCURISÉ — WALLED GARDEN IP (THIBDEV)');
  console.log('===============================================================');
  console.table(finalIp);

  console.log('\n===============================================================');
  console.log('🏁 ÉTAT FINAL SÉCURISÉ — WALLED GARDEN WEB (THIBDEV)');
  console.log('===============================================================');
  console.table(finalWeb);

  await transport.close();
  console.log('\n🎉 Mission 05.17-B : Réduction des autorisations appliquée avec succès !');
}

auditAndTightenWalledGarden()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Erreur :', err);
    process.exit(1);
  });
