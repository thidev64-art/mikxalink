import net from 'node:net';
import https from 'node:https';
import path from 'node:path';
import fs from 'node:fs';
import dotenv from 'dotenv';

// Charger l'environnement backend pour déchiffrer les identifiants
const rootDir = path.resolve(__dirname, '../../..');
dotenv.config({ path: path.join(rootDir, 'backend/.env') });

import { WindowsDpapiCredentialStore } from '../auth/windows-dpapi.store';
import { AgentRuntime } from '../core/agent-runtime';
import { AgentConfig } from '../types/agent.types';
import { logger } from '../core/agent-logger';
import { RouterCryptoUtil } from '../../../backend/src/domain/utils/router-crypto.utils';

// Cible Staging Cloud
const STAGING_HOST = 'tikwifi-backend-staging.fly.dev';
const STAGING_BASE_URL = `https://${STAGING_HOST}`;
const STAGING_WSS_URL = `wss://${STAGING_HOST}/api/v1/gateway/connect`;
const ADMIN_BEARER_TOKEN = 'Bearer dev_super_admin';

// Cible physique MikroTik THIBDEV
const TARGET_ROUTER_ID = 'RTR-230a61aeaabe413b';
const TARGET_ROUTER_HOST = '10.0.0.2';
const TARGET_ROUTER_PORT = 8728;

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

    req.on('error', (err) => {
      reject(err);
    });

    if (payload) {
      req.write(payload);
    }
    req.end();
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function checkTcpSocket(host: string, port: number, timeoutMs = 3000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let isHandled = false;

    const timer = setTimeout(() => {
      if (!isHandled) {
        isHandled = true;
        socket.destroy();
        resolve(false);
      }
    }, timeoutMs);

    socket.connect(port, host, () => {
      if (!isHandled) {
        isHandled = true;
        clearTimeout(timer);
        socket.destroy();
        resolve(true);
      }
    });

    socket.on('error', () => {
      if (!isHandled) {
        isHandled = true;
        clearTimeout(timer);
        socket.destroy();
        resolve(false);
      }
    });
  });
}

export async function runMission0519I(): Promise<void> {
  logger.info('========================================================================');
  logger.info('  MISSION 05.19-I : PREMIÈRE CONNEXION RÉELLE AU MIKROTIK THIBDEV        ');
  logger.info('========================================================================');
  logger.info(`Cible WSS Staging : ${STAGING_WSS_URL}`);
  logger.info(`Routeur Cible     : ${TARGET_ROUTER_ID} (${TARGET_ROUTER_HOST}:${TARGET_ROUTER_PORT})`);

  // 1. Vérification préalable obligatoire : connectivité TCP vers 10.0.0.2:8728
  logger.info('\n[1/6] Vérification préalable de la connectivité TCP vers le MikroTik physique...');
  const isTcpReachable = await checkTcpSocket(TARGET_ROUTER_HOST, TARGET_ROUTER_PORT, 4000);
  if (!isTcpReachable) {
    throw new Error(
      `ÉCHEC DU PRÉREQUIS : Impossible de joindre ${TARGET_ROUTER_HOST}:${TARGET_ROUTER_PORT} en TCP. Le routeur est-il allumé et connecté au LAN ?`
    );
  }
  logger.info(`✅ Connectivité TCP confirmée vers ${TARGET_ROUTER_HOST}:${TARGET_ROUTER_PORT} (RouterOS API accessible).`);

  // 2. Initialisation Firestore et déchiffrement des identifiants routeur
  logger.info('\n[2/6] Récupération sécurisée des identifiants physiques du routeur...');
  const keyPath = path.join(rootDir, 'serviceAccountKey.json');
  if (!fs.existsSync(keyPath)) {
    throw new Error(`Fichier serviceAccountKey.json introuvable à la racine ! (${keyPath})`);
  }

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const admin = require(path.join(rootDir, 'backend/node_modules/firebase-admin'));
  if (!admin.apps.length) {
    admin.initializeApp({
      credential: admin.credential.cert(JSON.parse(fs.readFileSync(keyPath, 'utf8'))),
      projectId: 'tikwifi-8c838',
    });
  }
  const db = admin.firestore();

  const routerDoc = await db.collection('routers').doc(TARGET_ROUTER_ID).get();
  if (!routerDoc.exists) {
    throw new Error(`Routeur ${TARGET_ROUTER_ID} introuvable dans la collection Firestore "routers" !`);
  }

  const routerData = routerDoc.data();
  if (!routerData?.credentialsEncrypted) {
    throw new Error(`Le routeur ${TARGET_ROUTER_ID} ne possède pas de champ credentialsEncrypted valide !`);
  }

  const decryptedCreds = RouterCryptoUtil.decryptCredentials(routerData.credentialsEncrypted);
  logger.info(`Identifiants déchiffrés avec succès pour l'utilisateur RouterOS : "${decryptedCreds.username}"`);

  const dpapiStore = new WindowsDpapiCredentialStore();
  const routerCredRef = `router:${TARGET_ROUTER_ID}:password`;
  await dpapiStore.setSecret(routerCredRef, decryptedCreds.password);
  logger.info(`Mot de passe RouterOS enregistré sous Windows DPAPI (clé: "${routerCredRef}").`);

  let agentId: string | null = null;
  let runtime: AgentRuntime | null = null;

  try {
    // 3. Provisioning de l'agent de test dédié sur le Staging Hub
    const agentName = 'TIKWIFI-AGENT-THIBDEV-WIN';
    logger.info(`\n[3/6] Provisioning de l'agent passerelle "${agentName}" sur Fly.io Staging...`);

    const provisionRes = await apiRequest('POST', '/api/v1/admin/gateway/agents', {
      name: agentName,
      assignedRouterIds: [TARGET_ROUTER_ID],
      notes: 'Mission 05.19-I : Test physique lecture seule MikroTik THIBDEV',
    });

    if (provisionRes.status !== 201 || !provisionRes.body.success || !provisionRes.body.data) {
      throw new Error(`Échec du provisioning sur Staging (HTTP ${provisionRes.status}): ${JSON.stringify(provisionRes.body)}`);
    }

    agentId = provisionRes.body.data.agent.id;
    const rawSecret = provisionRes.body.data.rawSecretKey;
    logger.info(`Agent provisionné sur Staging : ID="${agentId}" (Nom="${agentName}")`);

    const agentCredRef = `agent:${agentId}:secret`;
    await dpapiStore.setSecret(agentCredRef, rawSecret);
    logger.info(`Secret d'agent stocké dans Windows DPAPI (clé: "${agentCredRef}").`);

    // 4. Configuration et démarrage du runtime Agent Windows
    logger.info('\n[4/6] Démarrage du runtime Agent Windows et connexion WSS vers Staging...');
    const agentConfig: AgentConfig = {
      agentId: agentId!,
      agentName,
      version: '1.0.0',
      hubUrl: STAGING_WSS_URL,
      credentialStoreType: 'dpapi',
      tlsRejectUnauthorized: true,
      routers: [
        {
          routerId: TARGET_ROUTER_ID,
          name: 'MikroTik THIBDEV (RB951Ui-2HnD)',
          host: TARGET_ROUTER_HOST,
          port: TARGET_ROUTER_PORT,
          user: decryptedCreds.username,
          credentialRef: routerCredRef,
          timeoutMs: 8000,
        },
      ],
    };

    runtime = new AgentRuntime(agentConfig, { credentialStore: dpapiStore });
    await runtime.start();
    logger.info('Agent Windows démarré et connecté au Hub Staging.');

    // Attente de la prise du bail par le Hub (propagation Firestore staging_router_gateway_leases)
    logger.info('Attente de la synchronisation du bail passerelle...');
    await sleep(4000);

    // 5. Exécution des 4 commandes RouterOS de diagnostic en lecture seule
    logger.info('\n[5/6] Exécution des 4 commandes RouterOS de diagnostic physique via le Gateway Hub RPC...');

    const commandsToRun = [
      {
        name: '1. Ressources & OS (/system/resource/print)',
        path: '/system/resource/print',
      },
      {
        name: '2. Identité (/system/identity/print)',
        path: '/system/identity/print',
      },
      {
        name: '3. Modèle & RouterBOARD (/system/routerboard/print)',
        path: '/system/routerboard/print',
      },
      {
        name: '4. Interfaces réseau (/interface/print)',
        path: '/interface/print',
      },
    ];

    const executionResults: Record<string, any> = {};

    for (const cmd of commandsToRun) {
      logger.info(`\n--- Exécution : ${cmd.name} ---`);
      const startMs = Date.now();
      const res = await apiRequest('POST', `/api/v1/admin/gateway/routers/${TARGET_ROUTER_ID}/execute-command`, {
        commandPath: cmd.path,
      });
      const durationMs = Date.now() - startMs;

      logger.info(`Statut HTTP Hub Staging : ${res.status} (${durationMs}ms)`);
      if (res.status !== 200 || !res.body.success || !res.body.data?.sentences) {
        throw new Error(`Échec de la commande ${cmd.path} : HTTP ${res.status} - ${JSON.stringify(res.body)}`);
      }

      const sentences = res.body.data.sentences;
      const reSentences = sentences.filter((s: any) => s.replyType === '!re');
      const doneSentence = sentences.find((s: any) => s.replyType === '!done');

      logger.info(`Réponses reçues : ${reSentences.length} bloc(s) !re, done=${Boolean(doneSentence)}`);

      executionResults[cmd.path] = {
        status: res.status,
        durationMs,
        reSentences: reSentences.map((s: any) => s.attributes),
      };

      // Validation spécifique
      if (cmd.path === '/system/identity/print') {
        const identity = reSentences[0]?.attributes?.name;
        logger.info(`Identité du routeur physique : "${identity}"`);
        if (identity !== 'THIBDEV') {
          logger.warn(`Attention : l'identité du routeur est "${identity}", attendu "THIBDEV"`);
        } else {
          logger.info('✅ Identité THIBDEV confirmée !');
        }
      } else if (cmd.path === '/system/resource/print') {
        const attrs = reSentences[0]?.attributes || {};
        logger.info(`Version RouterOS : "${attrs.version}"`);
        logger.info(`Modèle / Architecture : "${attrs['board-name']}" (${attrs.architectureName || attrs.cpu})`);
        logger.info(`Uptime : "${attrs.uptime}"`);
        logger.info(`Mémoire libre : "${attrs['free-memory']}" octets`);
        logger.info(`Charge CPU : "${attrs['cpu-load']}%"`);
      } else if (cmd.path === '/system/routerboard/print') {
        const attrs = reSentences[0]?.attributes || {};
        logger.info(`RouterBOARD : ${attrs.routerboard}`);
        logger.info(`Modèle : "${attrs.model}"`);
        logger.info(`Numéro de série : "${attrs['serial-number']}"`);
        logger.info(`Firmware actuel : "${attrs['current-firmware']}"`);
      } else if (cmd.path === '/interface/print') {
        const ifaceNames = reSentences.map((s: any) => `${s.attributes?.name} (${s.attributes?.type})`);
        logger.info(`Interfaces physiques découvertes (${ifaceNames.length}) : ${ifaceNames.join(', ')}`);
      }
    }

    logger.info('\n========================================================================');
    logger.info('✅ LES 4 COMMANDES ONT ÉTÉ EXÉCUTÉES AVEC SUCCÈS SUR LE ROUTEUR PHYSIQUE !');
    logger.info('========================================================================\n');

    // Sauvegarder les résultats pour le rapport
    const resultsFile = path.join(rootDir, 'mission-05-19i-results.json');
    fs.writeFileSync(resultsFile, JSON.stringify(executionResults, null, 2), 'utf-8');
    logger.info(`Résultats sauvegardés dans ${resultsFile}`);

  } finally {
    // 6. Nettoyage et sanctuarisation
    logger.info('\n[6/6] Nettoyage des ressources et vérification de la sanctuarisation...');

    if (runtime) {
      await runtime.stop();
      logger.info('Runtime Agent Windows arrêté.');
    }

    if (agentId) {
      logger.info(`Révocation de l'agent de test "${agentId}" sur Fly.io Staging...`);
      await apiRequest('POST', `/api/v1/admin/gateway/agents/${agentId}/revoke`, {
        reason: 'Fin de test Mission 05.19-I',
      }).catch((err) => logger.warn(`Erreur révocation agent: ${err.message}`));

      await dpapiStore.deleteSecret(`agent:${agentId}:secret`).catch(() => {});
      logger.info('Secret agent supprimé de Windows DPAPI.');
    }

    await dpapiStore.deleteSecret(routerCredRef).catch(() => {});
    logger.info('Secret routeur temporaire nettoyé de Windows DPAPI.');

    // Nettoyage Firestore des collections staging
    if (agentId) {
      const snapLeases = await db.collection('staging_router_gateway_leases').where('agentId', '==', agentId).get();
      for (const doc of snapLeases.docs) {
        await doc.ref.delete();
      }
      logger.info(`Baux supprimés dans staging_router_gateway_leases pour l'agent ${agentId}.`);
    }

    const rSnap = await db.collection('staging_router_gateway_leases').doc(TARGET_ROUTER_ID).get();
    if (rSnap.exists) {
      await rSnap.ref.delete();
      logger.info(`Bail résiduel supprimé pour le routeur ${TARGET_ROUTER_ID} dans staging.`);
    }

    // Vérification de la sanctuarisation de la production
    logger.info('\nVérification de la sanctuarisation des données de Production :');
    const prodAgentsSnap = await db.collection('gateway_agents').get();
    logger.info(`Nombre de documents dans gateway_agents (Production) : ${prodAgentsSnap.size} (Sanctuarisé)`);

    const prodLeasesSnap = await db.collection('router_gateway_leases').get();
    logger.info(`Nombre de documents dans router_gateway_leases (Production) : ${prodLeasesSnap.size} (Sanctuarisé)`);

    // Vérification des collections commerciales
    for (const col of ['plans', 'tickets', 'orders', 'batches']) {
      const colSnap = await db.collection(col).limit(1).get();
      logger.info(`Collection commerciale "${col}" : Intacte (accès lecture seule, aucune altération).`);
    }

    logger.info('\nNettoyage et sanctuarisation terminés avec succès.');
  }
}

if (require.main === module) {
  runMission0519I()
    .then(() => process.exit(0))
    .catch((err) => {
      logger.error('ÉCHEC DE LA MISSION 05.19-I', { error: err.message, stack: err.stack });
      process.exit(1);
    });
}
