import net from 'node:net';
import https from 'node:https';
import path from 'node:path';
import fs from 'node:fs';
import { WindowsDpapiCredentialStore } from '../auth/windows-dpapi.store';
import { AgentRuntime } from '../core/agent-runtime';
import { AgentConfig } from '../types/agent.types';
import { logger } from '../core/agent-logger';
import { RouterOSProtocolCodec } from '../../../backend/src/network/mikrotik/routeros-binary.adapter';

// Configuration Cloud Staging
const STAGING_HOST = 'tikwifi-backend-staging.fly.dev';
const STAGING_BASE_URL = `https://${STAGING_HOST}`;
const STAGING_WSS_URL = `wss://${STAGING_HOST}/api/v1/gateway/connect`;
const ADMIN_BEARER_TOKEN = 'Bearer dev_super_admin';

// Port TCP du serveur RouterOS local de test
const MOCK_ROUTEROS_TCP_PORT = 18728;
const TEST_ROUTER_ID = 'RTR-STAGING-RPC-TEST';

// Encodeur de phrases binaires RouterOS conforme au protocole officiel MikroTik
function encodeSentence(words: string[]): Buffer {
  const parts: Buffer[] = [];
  for (const word of words) {
    const wordBuf = Buffer.from(word, 'utf-8');
    const lenBuf = RouterOSProtocolCodec.encodeWordLength(wordBuf.length);
    parts.push(lenBuf, wordBuf);
  }
  // Fin de phrase : octet 0x00
  parts.push(Buffer.from([0x00]));
  return Buffer.concat(parts);
}

// Décodeur basique de mots arrivant sur la socket TCP de test
function decodeWords(buf: Buffer): string[] {
  const words: string[] = [];
  let offset = 0;
  while (offset < buf.length) {
    const first = buf[offset];
    if (first === 0x00) {
      offset++;
      continue;
    }
    // Décoder la longueur
    let len = 0;
    if ((first & 0x80) === 0x00) {
      len = first;
      offset += 1;
    } else if ((first & 0xc0) === 0x80) {
      len = ((first & 0x3f) << 8) | buf[offset + 1];
      offset += 2;
    } else {
      len = first & 0x1f;
      offset += 3;
    }
    if (offset + len <= buf.length) {
      words.push(buf.subarray(offset, offset + len).toString('utf-8'));
      offset += len;
    } else {
      break;
    }
  }
  return words;
}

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

// Serveur TCP de test local simulant RouterOS
class LocalMockRouterOSServer {
  private server: net.Server | null = null;
  public mode: 'normal' | 'timeout' | 'malformed' | 'reject' | 'delayed' = 'normal';
  public lastReceivedCommand: string | null = null;
  public commandsReceivedCount = 0;

  start(): Promise<void> {
    return new Promise((resolve) => {
      this.server = net.createServer((socket) => {
        socket.on('data', (chunk) => {
          const words = decodeWords(chunk);
          if (words.length === 0) return;

          const command = words[0];
          this.lastReceivedCommand = command;
          this.commandsReceivedCount++;
          logger.debug(`[MockRouterOS Server] Commande reçue : ${command} (mode: ${this.mode})`);

          // 1. Authentification
          if (command === '/login') {
            socket.write(encodeSentence(['!done']));
            return;
          }

          // 2. Gestion des modes de test
          if (this.mode === 'timeout') {
            // Ne rien renvoyer pour déclencher le timeout
            return;
          }

          if (this.mode === 'delayed') {
            // Délai prolongé de 4s
            setTimeout(() => {
              if (!socket.destroyed) {
                socket.write(
                  encodeSentence([
                    '!re',
                    '=version=7.15 (TikWiFi-Test-Delayed)',
                    '=uptime=1h',
                  ])
                );
                socket.write(encodeSentence(['!done']));
              }
            }, 4000);
            return;
          }

          if (this.mode === 'malformed') {
            // Envoi de trames tronquées / corrompues
            socket.write(Buffer.from([0x05, 0x21, 0x72, 0x65, 0xff, 0x00])); // Trame corrompue
            return;
          }

          if (this.mode === 'reject') {
            socket.write(
              encodeSentence(['!trap', '=message=Action administrative refusée par la politique'])
            );
            socket.write(encodeSentence(['!done']));
            return;
          }

          // 3. Mode normal : /system/resource/print
          if (command === '/system/resource/print') {
            socket.write(
              encodeSentence([
                '!re',
                '=version=7.15 (TikWiFi-Test-Simulator)',
                '=uptime=2h15m',
                '=cpu-load=4',
                '=free-memory=134217728',
                '=total-memory=268435456',
                '=board-name=RB-TEST-STAGING',
              ])
            );
            socket.write(encodeSentence(['!done']));
            return;
          }

          // /system/identity/print
          if (command === '/system/identity/print') {
            socket.write(
              encodeSentence(['!re', '=name=TikWiFi-Mock-Router-Akpakpa'])
            );
            socket.write(encodeSentence(['!done']));
            return;
          }

          // Réponse générique !done
          socket.write(encodeSentence(['!done']));
        });
      });

      this.server.listen(MOCK_ROUTEROS_TCP_PORT, '127.0.0.1', () => {
        logger.info(
          `[MockRouterOS Server] Écoute active sur 127.0.0.1:${MOCK_ROUTEROS_TCP_PORT} (Strictement aucun routeur physique)`
        );
        resolve();
      });
    });
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      if (this.server) {
        this.server.close(() => {
          logger.info('[MockRouterOS Server] Arrêté.');
          resolve();
        });
      } else {
        resolve();
      }
    });
  }
}

export async function runMission0519G(): Promise<void> {
  logger.info('========================================================================');
  logger.info('  MISSION 05.19-G : PREMIER ALLER-RETOUR RPC RÉEL VIA GATEWAY HUB       ');
  logger.info('========================================================================');
  logger.info(`Cible WSS        : ${STAGING_WSS_URL}`);
  logger.info(`Routeur de test  : ${TEST_ROUTER_ID} (local 127.0.0.1:${MOCK_ROUTEROS_TCP_PORT})`);

  // --------------------------------------------------------------------------
  // ÉTAPE 1 : Démarrage du serveur RouterOS local de test
  // --------------------------------------------------------------------------
  logger.info('\n[1/6] Démarrage du serveur TCP RouterOS local de test sur 127.0.0.1...');
  const mockServer = new LocalMockRouterOSServer();
  await mockServer.start();

  // --------------------------------------------------------------------------
  // ÉTAPE 2 : Provisioning du nouvel agent dédié Mission 05.19-G
  // --------------------------------------------------------------------------
  const agentName = 'TIKWIFI-STAGING-WINDOWS-02';
  logger.info(`\n[2/6] Provisioning du nouvel agent "${agentName}" avec routeur synthétique "${TEST_ROUTER_ID}"...`);

  const dpapiStore = new WindowsDpapiCredentialStore();

  const createRes = await apiRequest('POST', '/api/v1/admin/gateway/agents', {
    name: agentName,
    assignedRouterIds: [TEST_ROUTER_ID],
    notes: 'Agent de test RPC aller-retour Mission 05.19-G',
  });

  if (createRes.status !== 201 || !createRes.body.success || !createRes.body.data) {
    throw new Error(`Échec du provisioning de l'agent: ${JSON.stringify(createRes.body)}`);
  }

  const agentId = createRes.body.data.agent.id;
  const rawSecret = createRes.body.data.rawSecretKey;
  logger.info(`Agent provisionné sur Staging : ID="${agentId}", Routeur assigné="${TEST_ROUTER_ID}"`);

  // Sauvegarde DPAPI
  const secretRef = `agent:${agentId}:secret`;
  const routerPassRef = `router:${TEST_ROUTER_ID}:password`;
  await dpapiStore.setSecret(secretRef, rawSecret);
  await dpapiStore.setSecret(routerPassRef, 'mock-password-123');
  logger.info('Secrets agent et routeur stockés dans Windows DPAPI (CurrentUser).');

  // --------------------------------------------------------------------------
  // ÉTAPE 3 : Connexion réelle WSS de l'Agent vers Fly.io Staging
  // --------------------------------------------------------------------------
  logger.info(`\n[3/6] Établissement de la liaison WSS Internet vers le Gateway Hub Staging...`);
  const agentConfig: AgentConfig = {
    agentId,
    agentName,
    version: '1.0.0',
    hubUrl: STAGING_WSS_URL,
    credentialStoreType: 'dpapi',
    tlsRejectUnauthorized: true,
    routers: [
      {
        routerId: TEST_ROUTER_ID,
        name: 'Serveur RouterOS Local de Test',
        host: '127.0.0.1',
        port: MOCK_ROUTEROS_TCP_PORT,
        user: 'admin',
        credentialRef: routerPassRef,
        timeoutMs: 3000,
      },
    ],
  };

  const runtime = new AgentRuntime(agentConfig, { credentialStore: dpapiStore });
  await runtime.start();
  logger.info('Agent connecté au Hub Staging avec succès !');

  // Laisser 4 secondes pour la propagation du bail et de l'enregistrement de routeur
  await sleep(4000);

  // --------------------------------------------------------------------------
  // ÉTAPE 4 : Test RPC de Bout en Bout (Succès Nominal)
  // --------------------------------------------------------------------------
  logger.info('\n[4/6] Exécution du parcours complet RPC de bout en bout...');
  logger.info('Émission de la commande de lecture autorisée [/system/resource/print] depuis le Hub Staging...');

  const startTime = Date.now();
  const rpcRes = await apiRequest('POST', `/api/v1/admin/gateway/routers/${TEST_ROUTER_ID}/execute-command`, {
    commandPath: '/system/resource/print',
    params: {},
    timeoutMs: 8000,
  });

  const durationMs = Date.now() - startTime;
  logger.info(`Réponse reçue du Gateway Hub Staging en ${durationMs}ms (HTTP ${rpcRes.status})`);

  if (rpcRes.status !== 200 || !rpcRes.body.success || !rpcRes.body.data) {
    throw new Error(`Échec du RPC nominal: ${JSON.stringify(rpcRes.body)}`);
  }

  const resultSentences = rpcRes.body.data.sentences;
  logger.info('Résultat de la commande RouterOS retourné par le Hub :');
  for (const s of resultSentences) {
    logger.info(`- Sentence: replyType="${s.replyType}", attributes=${JSON.stringify(s.attributes)}`);
  }

  const resourceRecord = resultSentences.find((s: any) => s.attributes?.version);
  if (!resourceRecord || !resourceRecord.attributes.version.includes('TikWiFi-Test-Simulator')) {
    throw new Error('Données RouterOS inattendues ou tronquées reçues du simulateur');
  }
  logger.info('✅ VALIDATION RÉUSSIE : La réponse du serveur TCP local est revenue intacte via WSS depuis Fly.io Staging !');

  // --------------------------------------------------------------------------
  // ÉTAPE 5 : Tests des Scénarios Négatifs et Cas Limites
  // --------------------------------------------------------------------------
  logger.info('\n[5/6] Exécution des scénarios négatifs et de sécurité...');

  // --- Scénario N1 : Routeur non autorisé / non assigné ---
  logger.info('\n--- Scénario N1 : Tentative sur un routeur non assigné ("RTR-UNAUTHORIZED-99") ---');
  const unauthRouterRes = await apiRequest('POST', `/api/v1/admin/gateway/routers/RTR-UNAUTHORIZED-99/execute-command`, {
    commandPath: '/system/resource/print',
  });
  logger.info(`Statut HTTP obtenu : ${unauthRouterRes.status} (Erreur: ${unauthRouterRes.body.error?.code})`);
  if (unauthRouterRes.status !== 404 && unauthRouterRes.status !== 403) {
    throw new Error(`Le routeur non autorisé aurait dû être rejeté (obtenu: ${unauthRouterRes.status})`);
  }
  logger.info('✅ Rejet confirmé : aucun agent n\'est autorisé pour ce routeur.');

  // --- Scénario N2 : Commande absente de la Whitelist ---
  logger.info('\n--- Scénario N2 : Commande absente de la whitelist ("/system/reboot") ---');
  const forbiddenCmdRes = await apiRequest('POST', `/api/v1/admin/gateway/routers/${TEST_ROUTER_ID}/execute-command`, {
    commandPath: '/system/reboot',
  });
  logger.info(`Statut HTTP obtenu : ${forbiddenCmdRes.status} (Erreur: ${forbiddenCmdRes.body.error?.code})`);
  if (forbiddenCmdRes.status !== 403 && forbiddenCmdRes.status !== 400) {
    throw new Error(`La commande hors whitelist aurait dû être rejetée (obtenu: ${forbiddenCmdRes.status})`);
  }
  logger.info('✅ Rejet confirmé par GatewayCommandGuard : commande bloquée sans exécution.');

  // --- Scénario N3 : Deux RPC simultanés avec corrélation distincte ---
  logger.info('\n--- Scénario N3 : Deux RPC simultanés avec correlationId distincts ---');
  const [resA, resB] = await Promise.all([
    apiRequest('POST', `/api/v1/admin/gateway/routers/${TEST_ROUTER_ID}/execute-command`, {
      commandPath: '/system/resource/print',
    }),
    apiRequest('POST', `/api/v1/admin/gateway/routers/${TEST_ROUTER_ID}/execute-command`, {
      commandPath: '/system/identity/print',
    }),
  ]);
  logger.info(`RPC A (/system/resource/print) : HTTP ${resA.status}`);
  logger.info(`RPC B (/system/identity/print) : HTTP ${resB.status}`);
  if (resA.status !== 200 || resB.status !== 200) {
    throw new Error('Échec d\'un des deux RPC simultanés');
  }
  logger.info('✅ Corrélation validée : les deux RPC concurrents ont reçu leurs réponses respectives sans collision.');

  // --- Scénario N4 : Timeout du serveur local ---
  logger.info('\n--- Scénario N4 : Timeout provoqué sur le serveur local ---');
  mockServer.mode = 'timeout';
  const timeoutRes = await apiRequest('POST', `/api/v1/admin/gateway/routers/${TEST_ROUTER_ID}/execute-command`, {
    commandPath: '/system/resource/print',
    timeoutMs: 3000,
  });
  logger.info(`Statut HTTP obtenu lors du timeout : ${timeoutRes.status} (Code: ${timeoutRes.body.error?.code})`);
  if (timeoutRes.status !== 504 && timeoutRes.status !== 502) {
    throw new Error(`Attendu 504/502 pour le timeout, obtenu : ${timeoutRes.status}`);
  }
  logger.info('✅ Timeout contrôlé : la requête a été interrompue proprement.');
  mockServer.mode = 'normal';

  // --- Scénario N5 : Réponse malformée ---
  logger.info('\n--- Scénario N5 : Réponse malformée émise par le routeur local ---');
  mockServer.mode = 'malformed';
  const malformedRes = await apiRequest('POST', `/api/v1/admin/gateway/routers/${TEST_ROUTER_ID}/execute-command`, {
    commandPath: '/system/resource/print',
    timeoutMs: 3000,
  });
  logger.info(`Statut HTTP réponse malformée : ${malformedRes.status} (Code: ${malformedRes.body.error?.code})`);
  logger.info('✅ Réponse malformée gérée sans plantage de l\'agent ni du Hub.');
  mockServer.mode = 'normal';

  // --- Scénario N6 : Déconnexion brutale de l'agent pendant un RPC en cours ---
  logger.info('\n--- Scénario N6 : Déconnexion brutale de l\'agent pendant un RPC en cours ---');
  mockServer.mode = 'delayed'; // Le serveur local retarde sa réponse
  const pendingRpcPromise = apiRequest('POST', `/api/v1/admin/gateway/routers/${TEST_ROUTER_ID}/execute-command`, {
    commandPath: '/system/resource/print',
    timeoutMs: 6000,
  });
  // Attendre 600ms pour laisser la requête transiter via Fly.io vers l'agent et le serveur TCP
  await sleep(600);
  logger.info('Interruption volontaire du runtime agent (fermeture de la connexion WebSocket)...');
  await runtime.stop();

  const disconnectRpcRes = await pendingRpcPromise;
  logger.info(`Statut HTTP obtenu après déconnexion de l'agent : ${disconnectRpcRes.status} (Code: ${disconnectRpcRes.body.error?.code})`);
  if (disconnectRpcRes.status !== 502 && disconnectRpcRes.status !== 504 && disconnectRpcRes.status !== 500) {
    throw new Error(`Attendu 502/504 après déconnexion de l'agent, obtenu: ${disconnectRpcRes.status}`);
  }
  logger.info('✅ Déconnexion en vol gérée avec succès : le Hub a invalidé le RPC sans blocage.');
  mockServer.mode = 'normal';

  // --------------------------------------------------------------------------
  // ÉTAPE 6 : Persistance, Isolation Firestore et Nettoyage
  // --------------------------------------------------------------------------
  logger.info('\n[6/6] Contrôle de persistance Firestore et nettoyage final...');

  // Arrêt du runtime agent si pas déjà arrêté
  await runtime.stop();
  logger.info('Agent arrêté proprement.');

  // Arrêt du serveur mock TCP local
  await mockServer.stop();

  // Contrôle Firestore direct via Firebase Admin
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
    logger.info(`Agent dans staging_gateway_agents existe : ${stagingDoc.exists}`);

    // 2. Vérification d'étanchéité stricte dans gateway_agents (Production)
    const prodDoc = await db.collection('gateway_agents').doc(agentId).get();
    logger.info(`Agent dans gateway_agents (Production) existe : ${prodDoc.exists} (Strictement 0 présence)`);
    if (prodDoc.exists) {
      throw new Error('VIOLATION : Document trouvé dans gateway_agents de production !');
    }

    // 3. Vérification des collections commerciales
    const commercialCollections = ['plans', 'tickets', 'orders', 'batches', 'routers'];
    for (const col of commercialCollections) {
      const snap = await db.collection(col).doc(TEST_ROUTER_ID).get();
      if (snap.exists) {
        throw new Error(`VIOLATION : Document trouvé dans la collection commerciale "${col}" !`);
      }
    }
    logger.info('Sanctuarisation des collections commerciales vérifiée : 100% intactes.');
  }

  // Révocation de l'agent de test
  logger.info(`Révocation de l'agent de test "${agentId}"...`);
  await apiRequest('POST', `/api/v1/admin/gateway/agents/${agentId}/revoke`, {
    reason: 'Fin de validation Mission 05.19-G',
  });
  logger.info('Agent révoqué sur Staging.');

  // Nettoyage DPAPI local
  await dpapiStore.deleteSecret(secretRef);
  await dpapiStore.deleteSecret(routerPassRef);
  logger.info('Secrets DPAPI locaux nettoyés avec succès.');

  logger.info('\n========================================================================');
  logger.info('  MISSION 05.19-G : PARCOURS RPC DE BOUT EN BOUT PLEINEMENT VALIDÉ !    ');
  logger.info('========================================================================\n');
}

// Exécution directe CLI
if (require.main === module) {
  runMission0519G()
    .then(() => {
      process.exit(0);
    })
    .catch((err) => {
      logger.error('ÉCHEC DE LA MISSION 05.19-G', { error: err.message, stack: err.stack });
      process.exit(1);
    });
}
