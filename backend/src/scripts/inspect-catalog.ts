import * as admin from 'firebase-admin';
import * as fs from 'fs';
import * as path from 'path';

const candidatePaths = [
  path.resolve(process.cwd(), 'serviceAccountKey.json'),
  path.resolve(process.cwd(), '..', 'serviceAccountKey.json'),
  path.resolve(__dirname, '../../../serviceAccountKey.json'),
];
const credPath = candidatePaths.find((p) => fs.existsSync(p))!;
const sa = JSON.parse(fs.readFileSync(credPath, 'utf8'));

if (admin.apps.length === 0) {
  admin.initializeApp({
    credential: admin.credential.cert(sa),
    projectId: sa.project_id,
  });
}

const db = admin.firestore();

async function inspectPlans() {
  console.log('=== INSPECTION DE LA COLLECTION plans DANS FIRESTORE ===');
  const snap = await db.collection('plans').get();
  console.log(`Nombre total de documents dans 'plans': ${snap.size}`);

  if (snap.empty) {
    console.log('Aucun document dans la collection plans !');
  } else {
    snap.docs.forEach((doc, idx) => {
      const data = doc.data();
      console.log(`\n[Plan ${idx + 1}] ID: ${doc.id}`);
      console.log(`  Nom: ${data.name}`);
      console.log(`  Statut (status): ${data.status}`);
      console.log(`  Disponible en ligne (availableOnline): ${data.availableOnline}`);
      console.log(`  Profil synchronisé (profileSynced): ${data.profileSynced}`);
      console.log(`  Est un test (isTest): ${data.isTest}`);
      console.log(`  routerId: ${data.routerId}`);
      console.log(`  zoneId: ${data.zoneId}`);
      console.log(`  Prix XOF: ${data.priceAmountXOF}`);
      console.log(`  Durée: ${data.durationMinutes} min`);
      console.log(`  mikrotikProfile: ${data.mikrotikProfile}`);
    });
  }

  console.log('\n=== INSPECTION DE LA COLLECTION wifi_zones DANS FIRESTORE ===');
  const zonesSnap = await db.collection('wifi_zones').get();
  console.log(`Nombre total de zones: ${zonesSnap.size}`);
  zonesSnap.docs.forEach((doc) => {
    const data = doc.data();
    console.log(`  Zone ID: ${doc.id}, Nom: ${data.name}, Statut: ${data.status}, isTest: ${data.isTest}`);
  });

  console.log('\n=== INSPECTION DE LA COLLECTION routers DANS FIRESTORE ===');
  const routersSnap = await db.collection('routers').get();
  console.log(`Nombre total de routeurs: ${routersSnap.size}`);
  routersSnap.docs.forEach((doc) => {
    const data = doc.data();
    console.log(`  Routeur ID: ${doc.id}, Nom: ${data.name}, Statut: ${data.status}, zoneIds: ${JSON.stringify(data.zoneIds)}`);
  });
}

inspectPlans()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Erreur inspection:', err);
    process.exit(1);
  });
