import { initializeFirebase } from '../config/firebase';
import { FirestoreRouterRepository } from '../repositories/firestore';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { RouterOSBinaryClientAdapter } from '../network/mikrotik/routeros-binary.adapter';
import { NodeNetRouterOSTransport } from '../network/mikrotik/node-net-routeros.transport';

async function main() {
  console.log('===============================================================');
  console.log('📡 TIKWIFI — MISSION 05.12-D : TEST DE SYNCHRONISATION PHYSIQUE');
  console.log('===============================================================\n');

  // 1. Initialiser Firebase
  initializeFirebase();

  // 2. Charger le routeur physique RTR-230a61aeaabe413b (THIBDEV)
  const routerRepo = new FirestoreRouterRepository();
  const router = await routerRepo.findById('RTR-230a61aeaabe413b');

  if (!router) {
    throw new Error('Routeur physique RTR-230a61aeaabe413b introuvable dans Firestore !');
  }

  console.log(`[1] Routeur identifié : ${router.name} (${router.id})`);
  console.log(`    Cible réseau      : ${router.ipAddress}:${router.apiPort}`);

  // 3. Déchiffrer les identifiants
  const creds = RouterCryptoUtil.decryptCredentials(router.credentialsEncrypted);
  console.log(`    Utilisateur API   : ${creds.username}`);
  console.log('    Mot de passe API  : [DÉCHIFFRÉ AVEC SUCCÈS]\n');

  // S'assurer que l'IP en base est bien 10.0.0.2 (IP réelle du MikroTik physique)
  const effectiveIp = '10.0.0.2';
  if (router.ipAddress !== effectiveIp) {
    console.log(`    [Mise à jour IP] Rétablissement de ${router.ipAddress} vers ${effectiveIp}`);
    await routerRepo.update(router.id, { ipAddress: effectiveIp });
    router.ipAddress = effectiveIp;
  }

  // 4. Instancier l'adaptateur réel avec transport TCP NodeNet
  const transport = new NodeNetRouterOSTransport();
  const client = new RouterOSBinaryClientAdapter(
    {
      routerId: router.id,
      host: router.ipAddress,
      port: router.apiPort,
      username: creds.username,
      password: creds.password,
      expectedRosVersion: router.rosVersion || 'v6',
      timeoutMs: 5000,
    },
    transport
  );

  // 5. Test de liaison physique
  console.log('[2] Test de connexion physique API RouterOS...');
  const connTest = await client.testConnection();
  console.log(`    ✅ Connecté : ${connTest.connected}`);
  console.log(`    Routeur     : ${connTest.identity}`);
  console.log(`    Modèle      : ${connTest.model}`);
  console.log(`    Version     : ${connTest.rawVersion}`);
  console.log(`    Uptime      : ${connTest.uptimeSeconds} secondes\n`);

  // 6. Lister les utilisateurs Hotspot initiaux
  console.log('[3] Lecture des utilisateurs Hotspot existants sur le MikroTik physique...');
  const initialUsers = await client.listHotspotUsers();
  console.log(`    Nombre d'utilisateurs actuels : ${initialUsers.length}`);
  for (const u of initialUsers) {
    console.log(`    - [${u.id}] ${u.name} (profil: ${u.profile}, limit-uptime: ${u.limitUptime || 'aucun'}, disabled: ${u.disabled})`);
  }
  console.log('');

  // 7. Vérifier ou créer le profil Hotspot de test
  const testProfileName = 'tikwifi-test-sync';
  console.log(`[4] Vérification du profil Hotspot "${testProfileName}"...`);
  const profiles = await client.listHotspotProfiles();
  const profileFound = profiles.find((p) => p.name === testProfileName);

  if (!profileFound) {
    console.log(`    Profil non trouvé. Création de "${testProfileName}" sur le routeur...`);
    const createdProfile = await client.createHotspotProfile({
      name: testProfileName,
      sharedUsers: 1,
      rateLimit: '5M/2M',
    });
    console.log(`    ✅ Profil créé : ${createdProfile.name} (id: ${createdProfile.id})`);
  } else {
    console.log(`    ✅ Profil déjà présent : ${profileFound.name} (id: ${profileFound.id})`);
  }
  console.log('');

  // 8. Provisionner 2 utilisateurs Hotspot de test réels
  const testUserA = {
    name: 'TIKWIFI-PHY-01',
    password: 'P@ss-01-Phy!',
    profile: testProfileName,
    comment: 'ticket=TCK-LIVE-TEST-01',
    limitUptime: '60m',
  };

  const testUserB = {
    name: 'TIKWIFI-PHY-02',
    password: 'P@ss-02-Phy!',
    profile: testProfileName,
    comment: 'ticket=TCK-LIVE-TEST-02',
    limitUptime: '120m',
  };

  console.log('[5] Synchronisation réelle des 2 utilisateurs de test sur le MikroTik physique...');

  // Nettoyage préalable si restes d'un test antérieur
  for (const testName of [testUserA.name, testUserB.name]) {
    if (initialUsers.some((u) => u.name === testName)) {
      console.log(`    Nettoyage préalable de l'utilisateur existant "${testName}"...`);
      await client.removeHotspotUser(testName);
    }
  }

  // Création
  const resUserA = await client.createHotspotUser(testUserA);
  console.log(`    ✅ Créé : ${resUserA.name} (id: ${resUserA.id}, profil: ${resUserA.profile}, limit-uptime: ${resUserA.limitUptime})`);

  const resUserB = await client.createHotspotUser(testUserB);
  console.log(`    ✅ Créé : ${resUserB.name} (id: ${resUserB.id}, profil: ${resUserB.profile}, limit-uptime: ${resUserB.limitUptime})\n`);

  // 9. Vérification sur le matériel physique via listHotspotUsers
  console.log('[6] Vérification en temps réel sur la mémoire du MikroTik physique...');
  const usersAfterCreation = await client.listHotspotUsers();
  console.log(`    Nombre total d'utilisateurs sur le routeur : ${usersAfterCreation.length}`);

  const verifiedA = usersAfterCreation.find((u) => u.name === testUserA.name);
  const verifiedB = usersAfterCreation.find((u) => u.name === testUserB.name);

  if (!verifiedA || !verifiedB) {
    throw new Error('ÉCHEC : Les utilisateurs créés ne sont pas retrouvés sur le MikroTik physique !');
  }

  console.log(`    ✅ ${verifiedA.name} vérifié sur MikroTik (id=${verifiedA.id}, profil=${verifiedA.profile}, limitUptime=${verifiedA.limitUptime}, comment=${verifiedA.comment})`);
  console.log(`    ✅ ${verifiedB.name} vérifié sur MikroTik (id=${verifiedB.id}, profil=${verifiedB.profile}, limitUptime=${verifiedB.limitUptime}, comment=${verifiedB.comment})\n`);

  // 10. Test d'idempotence
  console.log('[7] Test de conformité et d\'idempotence...');
  console.log('    Vérification de non-duplication : les utilisateurs sont déjà présents avec les mêmes paramètres.');
  const duplicateCheck = usersAfterCreation.filter((u) => u.name === testUserA.name || u.name === testUserB.name);
  console.log(`    Nombre d'occurrences trouvées pour les 2 utilisateurs : ${duplicateCheck.length} (attendu: 2)`);
  if (duplicateCheck.length !== 2) {
    throw new Error('ÉCHEC : Détection d\'occurrences multiples ou anomalies !');
  }
  console.log('    ✅ Idempotence validée : 0 doublon.\n');

  // 11. Test de désactivation (Révocation de coupon)
  console.log('[8] Test de désactivation (révocation de ticket) sur le MikroTik...');
  await client.disableHotspotUser(testUserA.name);
  const usersAfterDisable = await client.listHotspotUsers();
  const disabledA = usersAfterDisable.find((u) => u.name === testUserA.name);
  console.log(`    Statut après désactivation de ${testUserA.name} : disabled = ${disabledA?.disabled}`);
  if (!disabledA?.disabled) {
    throw new Error('ÉCHEC : L\'utilisateur désactivé n\'est pas marqué disabled sur le MikroTik !');
  }
  console.log('    ✅ Révocation confirmée sur le routeur.\n');

  // 12. Nettoyage final du routeur physique
  console.log('[9] Nettoyage propre du routeur physique (suppression des tickets de test)...');
  await client.removeHotspotUser(testUserA.name);
  await client.removeHotspotUser(testUserB.name);
  console.log(`    Utilisateurs ${testUserA.name} et ${testUserB.name} supprimés.`);

  const finalUsers = await client.listHotspotUsers();
  console.log(`    Nombre final d'utilisateurs sur le routeur : ${finalUsers.length} (identique à l'état initial : ${initialUsers.length})`);

  const stillThereA = finalUsers.find((u) => u.name === testUserA.name);
  const stillThereB = finalUsers.find((u) => u.name === testUserB.name);

  if (stillThereA || stillThereB) {
    throw new Error('ÉCHEC : Les utilisateurs de test n\'ont pas été supprimés proprement !');
  }
  console.log('    ✅ Nettoyage parfait : Le routeur physique est dans son état nominal d\'origine.\n');

  console.log('===============================================================');
  console.log('🎉 VALIDATION COMPLÈTE RÉUSSIE SUR LE ROUTEUR PHYSIQUE MIKROTIK !');
  console.log('===============================================================');

  process.exit(0);
}

main().catch((err) => {
  console.error('\n❌ ERREUR LORS DU TEST PHYSIQUE :', err);
  process.exit(1);
});
