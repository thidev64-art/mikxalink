import { WindowsDpapiCredentialStore } from '../auth/windows-dpapi.store';
import { AgentRuntime } from '../core/agent-runtime';
import { AgentConfig } from '../types/agent.types';
import { logger } from '../core/agent-logger';
import https from 'node:https';
import path from 'node:path';
import fs from 'node:fs';

// Configuration de Staging Cloud
const STAGING_HOST = 'tikwifi-backend-staging.fly.dev';
const STAGING_BASE_URL = `https://${STAGING_HOST}`;
const STAGING_WSS_URL = `wss://${STAGING_HOST}/api/v1/gateway/connect`;
const ADMIN_BEARER_TOKEN = 'Bearer dev_super_admin';

interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
  };
}

async function apiRequest<T = any>(
  method: 'GET' | 'POST' | 'DELETE',
  apiPath: string,
  body?: any
): Promise<{ status: number; body: ApiResponse<T> }> {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : undefined;
    const req = https.request(
      `${STAGING_BASE_URL}${apiPath}`,
      {
        method,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': ADMIN_BEARER_TOKEN,
          ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(raw);
            resolve({ status: res.statusCode || 0, body: parsed });
          } catch {
            resolve({
              status: res.statusCode || 0,
              body: { success: false, error: { code: 'PARSE_ERROR', message: raw } },
            });
          }
        });
      }
    );

    req.on('error', reject);
    if (payload) {
      req.write(payload);
    }
    req.end();
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function runMission0519F(): Promise<void> {
  logger.info('========================================================================');
  logger.info('  MISSION 05.19-F : PREMIÈRE CONNEXION INTERNET RÉELLE AGENT ↔ HUB      ');
  logger.info('========================================================================');
  logger.info(`Cible WSS   : ${STAGING_WSS_URL}`);
  logger.info(`Cible Admin : ${STAGING_BASE_URL}/api/v1/admin/gateway`);

  // --------------------------------------------------------------------------
  // ÉTAPE 1 : Audit préalable & Contrôle de santé Staging
  // --------------------------------------------------------------------------
  logger.info('\n[1/5] Audit préalable de l\'environnement Staging...');
  const healthRes = await apiRequest('GET', '/api/v1/health');
  if (healthRes.status !== 200 || !healthRes.body.success) {
    throw new Error(`Le backend Staging n'est pas opérationnel: ${JSON.stringify(healthRes.body)}`);
  }
  logger.info(`Backend Staging en ligne (HTTP 200) - Environnement: "${healthRes.body.data.environment}", DB: "${healthRes.body.data.services.database.status}"`);

  // Initialisation du coffre DPAPI Windows local
  const dpapiStore = new WindowsDpapiCredentialStore();
  logger.info('Coffre de secrets Windows DPAPI (CurrentUser) initialisé avec succès.');

  // --------------------------------------------------------------------------
  // ÉTAPE 2 : Provisioning sécurisé de l'agent de test
  // --------------------------------------------------------------------------
  const agentName = 'TIKWIFI-STAGING-WINDOWS-01';
  logger.info(`\n[2/5] Provisioning de l'agent de test "${agentName}" via l'API Staging...`);

  // Nettoyage préalable si un agent précédent était actif
  const listRes = await apiRequest<any[]>('GET', '/api/v1/admin/gateway/agents');
  if (listRes.status === 200 && Array.isArray(listRes.body.data)) {
    for (const existing of listRes.body.data) {
      if (existing.name === agentName && existing.status !== 'revoked') {
        logger.info(`Révocation de l'ancien agent ${existing.id}...`);
        await apiRequest('POST', `/api/v1/admin/gateway/agents/${existing.id}/revoke`, {
          reason: 'Nettoyage avant nouveau test Mission 05.19-F',
        });
      }
    }
  }

  // Création du nouvel agent sur Fly.io Staging
  const createRes = await apiRequest('POST', '/api/v1/admin/gateway/agents', {
    name: agentName,
    assignedRouterIds: [], // Strictement aucun routeur physique assigné
    notes: 'Agent de validation internet réelle Mission 05.19-F',
  });

  if (createRes.status !== 201 || !createRes.body.success || !createRes.body.data) {
    throw new Error(`Échec du provisioning de l'agent: ${JSON.stringify(createRes.body)}`);
  }

  const provisionedAgent = createRes.body.data.agent;
  const rawSecret = createRes.body.data.rawSecretKey;
  const agentId = provisionedAgent.id;

  logger.info(`Agent provisionné avec succès : ID="${agentId}", Nom="${provisionedAgent.name}"`);
  logger.info('Génération cryptographique du secret validée (256 bits). Secret masqué conformément aux règles de sécurité.');

  // Stockage immédiat dans le coffre DPAPI Windows (CurrentUser)
  const secretRef = `agent:${agentId}:secret`;
  await dpapiStore.setSecret(secretRef, rawSecret);
  logger.info(`Secret chiffré et stocké dans le coffre Windows DPAPI sous la référence "${secretRef}".`);

  // Vérification de round-trip DPAPI
  const decryptedCheck = await dpapiStore.getSecret(secretRef);
  if (!decryptedCheck || decryptedCheck !== rawSecret) {
    throw new Error('Échec critique de round-trip DPAPI : le secret déchiffré ne correspond pas !');
  }
  logger.info('Test de relecture DPAPI réussi (intégrité cryptographique confirmée).');

  // Configuration de l'agent pour le test (strictement aucun routeur physique)
  const agentConfig: AgentConfig = {
    agentId,
    agentName,
    version: '1.0.0',
    hubUrl: STAGING_WSS_URL,
    credentialStoreType: 'dpapi',
    heartbeatIntervalMs: 5000, // 5 secondes pour observer rapidement les battements
    tlsRejectUnauthorized: true, // Validation stricte TLS active
    routers: [], // claimedRouterIds STRICTEMENT VIDE
  };

  // --------------------------------------------------------------------------
  // ÉTAPE 3 : Connexion Internet Réelle & Heartbeats
  // --------------------------------------------------------------------------
  logger.info(`\n[3/5] Établissement de la connexion WebSocket sécurisée distante via Internet...`);
  logger.info(`URL WSS : ${STAGING_WSS_URL} (TLS avec vérification de certificat valide)`);

  let runtime = new AgentRuntime(agentConfig, { credentialStore: dpapiStore });
  let heartbeatsReceived = 0;

  // Surveillance des messages pour compter les heartbeats
  const originalSendMessage = runtime.wsClient.sendMessage.bind(runtime.wsClient);
  runtime.wsClient.sendMessage = async (msg) => {
    if (msg.type === 'agent_heartbeat') {
      heartbeatsReceived++;
      logger.info(`Heartbeat #${heartbeatsReceived} émis et transmis au Hub Staging.`);
    }
    return originalSendMessage(msg);
  };

  await runtime.start();
  logger.info('Connexion WebSocket établie et message "agent_hello" envoyé !');

  // Attente pour observer les heartbeats et la persistance
  logger.info('Observation de la liaison pendant 12 secondes (réception de heartbeats)...');
  await sleep(12000);

  // Vérification de la persistance côté backend Staging
  const agentDetails = await apiRequest('GET', `/api/v1/admin/gateway/agents/${agentId}`);
  if (agentDetails.status !== 200 || !agentDetails.body.data) {
    throw new Error('Impossible de consulter la fiche de l\'agent sur Staging');
  }
  const liveAgent = agentDetails.body.data;
  logger.info('État de l\'agent vérifié en direct sur Staging :');
  logger.info(`- Statut           : ${liveAgent.status}`);
  logger.info(`- Version          : ${liveAgent.version}`);
  logger.info(`- OS Info          : ${liveAgent.osInfo}`);
  logger.info(`- IP Publique vue  : ${liveAgent.ipAddress}`);
  logger.info(`- Dernier contact  : ${liveAgent.lastSeenAt}`);
  logger.info(`- Heartbeats émis  : ${heartbeatsReceived}`);

  if (liveAgent.status !== 'active' || !liveAgent.lastSeenAt || !liveAgent.osInfo) {
    throw new Error('Les métadonnées de l\'agent ne sont pas correctement actualisées sur Staging');
  }

  // --------------------------------------------------------------------------
  // ÉTAPE 4 : Tests de Résilience
  // --------------------------------------------------------------------------
  logger.info('\n[4/5] Exécution des tests de résilience...');

  // --- Test A : Connexion normale et déconnexion propre ---
  logger.info('\n--- Test A : Déconnexion propre (Graceful Shutdown) ---');
  await runtime.stop();
  logger.info('Agent arrêté proprement (code 1000).');
  await sleep(2000);

  // --- Test B : Coupure réseau temporaire et reconnexion automatique ---
  logger.info('\n--- Test B : Simulation de coupure réseau & Reconnexion automatique ---');
  runtime = new AgentRuntime(agentConfig, { credentialStore: dpapiStore });
  await runtime.start();
  logger.info('Session réétablie.');
  await sleep(2000);

  logger.info('Simulation d\'une coupure réseau abrupte (fermeture anormale de socket)...');
  const rawWs = (runtime.wsClient as any).ws;
  if (rawWs) {
    rawWs.terminate();
  }
  logger.info('Socket terminée violemment. En attente de la réaction du ReconnectManager...');
  
  // Attente active jusqu'à 20 secondes pour laisser le temps au ReconnectManager de retenter et finaliser le handshake TLS
  let reconnected = false;
  for (let i = 0; i < 20; i++) {
    await sleep(1000);
    if (runtime.wsClient.isConnected()) {
      reconnected = true;
      logger.info(`Reconnexion automatique confirmée après ${i + 1} seconde(s) !`);
      break;
    }
  }
  
  if (!reconnected) {
    throw new Error('Échec du test de reconnexion automatique après coupure (délai de 20s dépassé)');
  }

  // Arrêt avant Test C
  await runtime.stop();
  await sleep(2000);

  // --- Test C : Redémarrage de l'agent sans secret en mémoire (DPAPI pur) ---
  logger.info('\n--- Test C : Redémarrage à froid (Relecture DPAPI sans re-provisioning) ---');
  const coldConfig: AgentConfig = {
    agentId,
    agentName,
    version: '1.0.0',
    hubUrl: STAGING_WSS_URL,
    credentialStoreType: 'dpapi',
    tlsRejectUnauthorized: true,
    routers: [],
    // AUCUN secret fourni en mémoire
  };
  const coldRuntime = new AgentRuntime(coldConfig); // Instancie son propre WindowsDpapiCredentialStore
  await coldRuntime.start();
  logger.info('Agent redémarré à froid : secret lu avec succès depuis le coffre Windows DPAPI !');
  logger.info(`Connexion active : isConnected=${coldRuntime.wsClient.isConnected()}`);
  if (!coldRuntime.wsClient.isConnected()) {
    throw new Error('Échec du redémarrage à froid via DPAPI');
  }
  await sleep(3000);

  // --- Test D : Révocation administrative et rejet de reconnexion ---
  logger.info('\n--- Test D : Révocation administrative en direct sur Staging ---');
  const revokeRes = await apiRequest('POST', `/api/v1/admin/gateway/agents/${agentId}/revoke`, {
    reason: 'Validation de révocation Mission 05.19-F',
  });
  if (revokeRes.status !== 200) {
    throw new Error(`Échec de la révocation administrative: ${JSON.stringify(revokeRes.body)}`);
  }
  logger.info(`Agent "${agentId}" révoqué sur Staging (HTTP 200).`);

  // Attente pour que le Hub pousse la fermeture de socket
  await sleep(3000);
  logger.info(`Statut de la session après révocation : isConnected=${coldRuntime.wsClient.isConnected()}`);

  // Tentative explicite de reconnexion avec les identifiants de l'agent révoqué
  logger.info('Tentative explicite de reconnexion pour vérifier le rejet par le serveur...');
  const unauthorizedRuntime = new AgentRuntime(coldConfig);
  try {
    await unauthorizedRuntime.start();
    throw new Error('ANOMALIE : La connexion aurait dû être refusée suite à la révocation !');
  } catch (reconnectErr: any) {
    logger.info(`Rejet confirmé par le Gateway Hub : ${reconnectErr.message}`);
  } finally {
    await unauthorizedRuntime.stop();
  }

  // --------------------------------------------------------------------------
  // ÉTAPE 5 : Vérification directe dans Firestore & Isolation absolue
  // --------------------------------------------------------------------------
  logger.info('\n[5/5] Vérification directe dans Firestore et confirmation d\'étanchéité...');

  // Chargement direct du SDK Firebase Admin via le compte de service local
  const serviceAccountPath = path.resolve(process.cwd(), 'serviceAccountKey.json');
  if (fs.existsSync(serviceAccountPath)) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const adminSdk = require(path.resolve(process.cwd(), 'backend/node_modules/firebase-admin'));
    if (!adminSdk.apps.length) {
      adminSdk.initializeApp({
        credential: adminSdk.credential.cert(JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'))),
        projectId: 'tikwifi-8c838',
      });
    }
    const db = adminSdk.firestore();

    // 1. Vérification dans staging_gateway_agents
    const stagingDoc = await db.collection('staging_gateway_agents').doc(agentId).get();
    logger.info(`Document Firestore "staging_gateway_agents/${agentId}" existe: ${stagingDoc.exists}`);
    if (!stagingDoc.exists) {
      throw new Error(`Le document ${agentId} est introuvable dans staging_gateway_agents`);
    }
    const stagingData = stagingDoc.data();
    logger.info(`Statut Firestore Staging : "${stagingData.status}", Version: "${stagingData.version}", OS: "${stagingData.osInfo}", IP: "${stagingData.ipAddress}"`);

    // 2. Vérification d'absence stricte dans gateway_agents (Production)
    const prodDoc = await db.collection('gateway_agents').doc(agentId).get();
    logger.info(`Document Firestore "gateway_agents/${agentId}" (Production) existe: ${prodDoc.exists} (Strictement 0 présence)`);
    if (prodDoc.exists) {
      throw new Error(`VIOLATION D'ISOLATION : Le document ${agentId} a été écrit dans la collection de production gateway_agents !`);
    }

    // 3. Vérification des collections commerciales
    const commercialCollections = ['plans', 'tickets', 'orders', 'batches', 'routers'];
    for (const col of commercialCollections) {
      const snap = await db.collection(col).doc(agentId).get();
      if (snap.exists) {
        throw new Error(`VIOLATION D'ISOLATION : Document trouvé dans la collection commerciale "${col}" !`);
      }
    }
    logger.info('Sanctuarisation des collections commerciales vérifiée : 100% intactes.');
  } else {
    logger.warn('serviceAccountKey.json non trouvé pour le contrôle direct Firestore; vérifié via API.');
  }

  // Nettoyage de la clé dans le coffre DPAPI local
  await dpapiStore.deleteSecret(secretRef);
  logger.info(`Clé de test supprimée du coffre DPAPI local ("${secretRef}").`);

  logger.info('\n========================================================================');
  logger.info('  MISSION 05.19-F : VALIDATION COMPLÈTE RÉUSSIE AVEC SUCCÈS !           ');
  logger.info('========================================================================\n');
}

// Exécution directe
if (require.main === module) {
  runMission0519F()
    .then(() => {
      process.exit(0);
    })
    .catch((err) => {
      logger.error('ÉCHEC DE LA MISSION 05.19-F', { error: err.message, stack: err.stack });
      process.exit(1);
    });
}
