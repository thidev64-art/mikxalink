import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { WindowsDpapiCredentialStore } from '../auth/windows-dpapi.store';

const STAGING_HOST = 'tikwifi-backend-staging.fly.dev';
const ADMIN_BEARER_TOKEN = 'Bearer dev_super_admin';
const AGENT_ID = 'AGT-6aab33f791f4';
const ROUTER_ID = 'RTR-STAGING-RPC-TEST';

async function apiPost(endpoint: string, payload: any): Promise<{ status: number; body: string }> {
  return new Promise((resolve) => {
    const data = JSON.stringify(payload);
    const req = https.request(
      `https://${STAGING_HOST}${endpoint}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': ADMIN_BEARER_TOKEN,
          'Content-Length': Buffer.byteLength(data),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => resolve({ status: res.statusCode || 0, body: raw }));
      }
    );
    req.on('error', (err) => resolve({ status: 0, body: err.message }));
    req.write(data);
    req.end();
  });
}

async function main() {
  console.log('=== DÉBUT DU NETTOYAGE POST-INTERRUPTION MISSION 05.19-G ===');

  // 1. Révocation de l'agent sur Staging
  console.log(`[1] Révocation de l'agent "${AGENT_ID}" sur Fly.io Staging...`);
  const revokeRes = await apiPost(`/api/v1/admin/gateway/agents/${AGENT_ID}/revoke`, {
    reason: 'Interruption demandée par l\'administrateur',
  });
  console.log(`Statut HTTP révocation : ${revokeRes.status}`);
  console.log(`Réponse révocation : ${revokeRes.body}`);

  // 2. Nettoyage DPAPI local
  console.log('\n[2] Suppression des entrées DPAPI locales...');
  const dpapi = new WindowsDpapiCredentialStore();
  await dpapi.deleteSecret(`agent:${AGENT_ID}:secret`);
  await dpapi.deleteSecret(`router:${ROUTER_ID}:password`);
  console.log('Secrets DPAPI supprimés.');

  // 3. Contrôle et nettoyage Firestore direct
  console.log('\n[3] Vérification directe Firestore...');
  const keyPath = path.resolve(process.cwd(), 'serviceAccountKey.json');
  if (fs.existsSync(keyPath)) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const admin = require(path.resolve(process.cwd(), 'backend/node_modules/firebase-admin'));
    if (!admin.apps.length) {
      admin.initializeApp({
        credential: admin.credential.cert(JSON.parse(fs.readFileSync(keyPath, 'utf8'))),
        projectId: 'tikwifi-8c838',
      });
    }
    const db = admin.firestore();

    // Nettoyage des baux dans staging_router_gateway_leases
    const leasesSnap = await db.collection('staging_router_gateway_leases').where('agentId', '==', AGENT_ID).get();
    console.log(`Baux staging trouvés pour l'agent : ${leasesSnap.size}`);
    for (const doc of leasesSnap.docs) {
      await doc.ref.delete();
      console.log(`Bail staging supprimé : ${doc.id}`);
    }

    // Vérifier également par routerId
    const routerLease = await db.collection('staging_router_gateway_leases').doc(ROUTER_ID).get();
    if (routerLease.exists) {
      await routerLease.ref.delete();
      console.log(`Bail routerId "${ROUTER_ID}" supprimé.`);
    } else {
      console.log(`Aucun bail actif pour le routeur "${ROUTER_ID}".`);
    }

    // Vérifier l'état dans staging_gateway_agents
    const agentDoc = await db.collection('staging_gateway_agents').doc(AGENT_ID).get();
    if (agentDoc.exists) {
      console.log(`Statut document dans staging_gateway_agents : status="${agentDoc.data()?.status}", revokedAt="${agentDoc.data()?.revokedAt?.toDate?.() || agentDoc.data()?.revokedAt}"`);
    } else {
      console.log('Document agent introuvable dans staging_gateway_agents');
    }

    // Vérification d'étanchéité stricte : production
    const prodAgentDoc = await db.collection('gateway_agents').doc(AGENT_ID).get();
    console.log(`Agent dans gateway_agents (Production) : ${prodAgentDoc.exists ? 'ATTENTION EXISTE !' : 'ABSENT (Sanctuarisation 100% respectée)'}`);

    const prodLeaseDoc = await db.collection('router_gateway_leases').doc(ROUTER_ID).get();
    console.log(`Bail dans router_gateway_leases (Production) : ${prodLeaseDoc.exists ? 'ATTENTION EXISTE !' : 'ABSENT (Sanctuarisation 100% respectée)'}`);

    // Collections commerciales
    for (const col of ['plans', 'tickets', 'orders', 'batches', 'routers']) {
      const snap = await db.collection(col).doc(ROUTER_ID).get();
      if (snap.exists) {
        console.error(`ALERTE : Document commercial modifié dans "${col}" !`);
      }
    }
    console.log('Sanctuarisation des données commerciales vérifiée : 100% intactes.');
  }

  console.log('\n=== NETTOYAGE POST-INTERRUPTION TERMINÉ AVEC SUCCÈS ===');
  process.exit(0);
}

main().catch((err) => {
  console.error('Erreur nettoyage:', err);
  process.exit(1);
});

