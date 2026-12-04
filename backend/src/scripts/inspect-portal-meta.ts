import * as admin from 'firebase-admin';
import * as fs from 'fs';
import * as path from 'path';

const candidatePaths = [
  path.resolve(process.cwd(), 'serviceAccountKey.json'),
  path.resolve(process.cwd(), '..', 'serviceAccountKey.json'),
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

async function inspectPortalMetadata() {
  console.log('=== INSPECTION hotspot_portal_drafts ===');
  const drafts = await db.collection('hotspot_portal_drafts').get();
  console.log(`Nombre de brouillons: ${drafts.size}`);
  drafts.docs.forEach((d) => {
    const data = d.data();
    console.log(`- Brouillon RouterID: ${d.id}, nom: ${data.routerName}, storagePath: ${data.storagePath}, filesCount: ${data.files?.length}`);
  });

  console.log('\n=== INSPECTION hotspot_portal_backups ===');
  const backups = await db.collection('hotspot_portal_backups').get();
  console.log(`Nombre de sauvegardes: ${backups.size}`);
  backups.docs.forEach((d) => {
    const data = d.data();
    console.log(`- Backup ID: ${d.id}, version: v${data.version}, routerId: ${data.routerId}, storagePath: ${data.storagePath}, totalFiles: ${data.totalFilesDiscovered}, savedCount: ${data.filesSavedCount}`);
  });
}

inspectPortalMetadata()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

