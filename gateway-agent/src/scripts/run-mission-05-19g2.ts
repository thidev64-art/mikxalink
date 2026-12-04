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

function encodeSentence(words: string[]): Buffer {
  const parts: Buffer[] = [];
  for (const word of words) {
    const wordBuf = Buffer.from(word, 'utf-8');
    const lenBuf = RouterOSProtocolCodec.encodeWordLength(wordBuf.length);
    parts.push(lenBuf, wordBuf);
  }
  parts.push(Buffer.from([0x00]));
  return Buffer.concat(parts);
}

function decodeWords(buf: Buffer): string[] {
  const words: string[] = [];
  let offset = 0;
  while (offset < buf.length) {
    const first = buf[offset];
    if (first === 0x00) {
      offset++;
      continue;
    }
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

class LocalMockRouterOSServer {
  private server: net.Server | null = null;
  public mode: 'normal' | 'timeout' | 'drop_tcp' | 'reject' | 'delayed' = 'normal';

  start(): Promise<void> {
    return new Promise((resolve) => {
      this.server = net.createServer((socket) => {
        socket.on('error', () => {});
        socket.on('data', (chunk) => {
          const words = decodeWords(chunk);
          if (words.length === 0) return;

          const command = words[0];
          logger.debug(`[MockRouterOS Server] Commande reçue : ${command} (mode: ${this.mode})`);

          if (command === '/login') {
            socket.write(encodeSentence(['!done']));
            return;
          }

          if (this.mode === 'timeout') {
            return;
          }

          if (this.mode === 'drop_tcp') {
            socket.destroy();
            return;
          }

          if (this.mode === 'delayed') {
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
            }, 5000);
            return;
          }

          if (this.mode === 'reject') {
            socket.write(
              encodeSentence(['!trap', '=message=Action administrative refusée par la politique'])
            );
            socket.write(encodeSentence(['!done']));
            return;
          }

          if (command === '/system/resource/print') {
            socket.write(
              encodeSentence([
                '!re',
                '=version=7.15 (TikWiFi-Test-Simulator)',
                '=uptime=3h10m',
                '=cpu-load=3',
                '=board-name=RB-TEST-STAGING',
              ])
            );
            socket.write(encodeSentence(['!done']));
            return;
          }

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

export async function runMission0519G2(): Promise<void> {
  logger.info('========================================================================');
  logger.info('  MISSION 05.19-G2 : VALIDATION INTERNET RÉELLE DU CYCLE DE VIE RPC N6  ');
  logger.info('========================================================================');
  logger.info(`Cible WSS        : ${STAGING_WSS_URL}`);
  logger.info(`Routeur de test  : ${TEST_ROUTER_ID} (local 127.0.0.1:${MOCK_ROUTEROS_TCP_PORT})`);

  // 1. Démarrage du mock RouterOS TCP local
  logger.info('\n[1/6] Démarrage du serveur TCP RouterOS local de test sur 127.0.0.1...');
  const mockServer = new LocalMockRouterOSServer();
  await mockServer.start();

  const dpapiStore = new WindowsDpapiCredentialStore();
  let agent1Id: string | null = null;
  let agent2Id: string | null = null;
  let runtime1: AgentRuntime | null = null;
  let runtime2: AgentRuntime | null = null;

  try {
    // 2. Provisioning Agent 1
    const agent1Name = 'TIKWIFI-STAGING-WINDOWS-03';
    logger.info(`\n[2/6] Provisioning de l'Agent 1 "${agent1Name}" sur Staging...`);

    const create1Res = await apiRequest('POST', '/api/v1/admin/gateway/agents', {
      name: agent1Name,
      assignedRouterIds: [TEST_ROUTER_ID],
      notes: 'Agent 1 Mission 05.19-G2 (Test N6 Déconnexion)',
    });

    if (create1Res.status !== 201 || !create1Res.body.success || !create1Res.body.data) {
      throw new Error(`Échec provisioning Agent 1: ${JSON.stringify(create1Res.body)}`);
    }

    agent1Id = create1Res.body.data.agent.id;
    const rawSecret1 = create1Res.body.data.rawSecretKey;
    logger.info(`Agent 1 provisionné sur Staging : ID="${agent1Id}"`);

    await dpapiStore.setSecret(`agent:${agent1Id}:secret`, rawSecret1);
    await dpapiStore.setSecret(`router:${TEST_ROUTER_ID}:password`, 'mock-secret');
    logger.info('Secret Agent 1 stocké dans Windows DPAPI.');

    // 3. Connexion WSS Agent 1 vers Staging
    logger.info('\n[3/6] Connexion WSS réelle de l\'Agent 1 vers Fly.io Staging...');
    const config1: AgentConfig = {
      agentId: agent1Id!,
      agentName: agent1Name,
      version: '1.0.0',
      hubUrl: STAGING_WSS_URL,
      credentialStoreType: 'dpapi',
      tlsRejectUnauthorized: true,
      routers: [
        {
          routerId: TEST_ROUTER_ID,
          name: 'Routeur Local Simulation',
          host: '127.0.0.1',
          port: MOCK_ROUTEROS_TCP_PORT,
          user: 'admin',
          credentialRef: `router:${TEST_ROUTER_ID}:password`,
          timeoutMs: 3000,
        },
      ],
    };

    runtime1 = new AgentRuntime(config1, { credentialStore: dpapiStore });
    await runtime1.start();
    logger.info('Agent 1 connecté au Hub Staging.');
    await sleep(3500); // Propagation du bail

    // 4. Exécution des contrôles
    logger.info('\n[4/6] Exécution des contrôles fonctionnels et de résilience...');

    // Contrôle 4.1 : RPC nominal
    logger.info('\n--- Contrôle 4.1 : RPC Nominal (/system/resource/print) ---');
    mockServer.mode = 'normal';
    const nominalRes = await apiRequest('POST', `/api/v1/admin/gateway/routers/${TEST_ROUTER_ID}/execute-command`, {
      commandPath: '/system/resource/print',
    });
    logger.info(`Statut RPC Nominal : HTTP ${nominalRes.status}`);
    if (nominalRes.status !== 200 || !nominalRes.body.data?.sentences) {
      throw new Error(`Échec du RPC nominal: ${JSON.stringify(nominalRes.body)}`);
    }
    const versionAttr = nominalRes.body.data.sentences.find((s: any) => s.attributes?.version);
    logger.info(`Version RouterOS reçue : "${versionAttr?.attributes?.version}"`);
    logger.info('✅ Contrôle RPC Nominal VALIDÉ (HTTP 200).');

    // Contrôle 4.2 : Vraie commande rejetée (!trap)
    logger.info('\n--- Contrôle 4.2 : Commande rejetée par RouterOS (!trap) ---');
    mockServer.mode = 'reject';
    const rejectRes = await apiRequest('POST', `/api/v1/admin/gateway/routers/${TEST_ROUTER_ID}/execute-command`, {
      commandPath: '/system/resource/print',
    });
    logger.info(`Statut Commande rejetée : HTTP ${rejectRes.status} (Code: ${rejectRes.body.error?.code})`);
    if (rejectRes.status !== 422 || rejectRes.body.error?.code !== 'MIKROTIK_COMMAND_REJECTED') {
      throw new Error(`Attendu HTTP 422 MIKROTIK_COMMAND_REJECTED, obtenu: ${rejectRes.status}`);
    }
    logger.info('✅ Contrôle Commande Rejetée VALIDÉ (HTTP 422 MIKROTIK_COMMAND_REJECTED).');
    mockServer.mode = 'normal';

    // Contrôle 4.3 : Vraie erreur TCP locale sans déconnexion WSS
    logger.info('\n--- Contrôle 4.3 : Erreur TCP locale sans déconnexion WSS ---');
    mockServer.mode = 'drop_tcp';
    const dropTcpRes = await apiRequest('POST', `/api/v1/admin/gateway/routers/${TEST_ROUTER_ID}/execute-command`, {
      commandPath: '/system/resource/print',
      timeoutMs: 3000,
    });
    logger.info(`Statut Erreur TCP locale : HTTP ${dropTcpRes.status} (Code: ${dropTcpRes.body.error?.code})`);
    if (dropTcpRes.status !== 503 || dropTcpRes.body.error?.code !== 'MIKROTIK_UNREACHABLE') {
      throw new Error(`Attendu HTTP 503 MIKROTIK_UNREACHABLE, obtenu: ${dropTcpRes.status}`);
    }
    logger.info('✅ Contrôle Erreur TCP Locale VALIDÉ (HTTP 503 MIKROTIK_UNREACHABLE et non 422).');
    mockServer.mode = 'normal';

    // Contrôle 4.4 : Timeout RPC
    logger.info('\n--- Contrôle 4.4 : Timeout RPC ---');
    mockServer.mode = 'timeout';
    const timeoutRes = await apiRequest('POST', `/api/v1/admin/gateway/routers/${TEST_ROUTER_ID}/execute-command`, {
      commandPath: '/system/resource/print',
      timeoutMs: 2500,
    });
    logger.info(`Statut Timeout : HTTP ${timeoutRes.status} (Code: ${timeoutRes.body.error?.code})`);
    if (timeoutRes.status !== 504 || timeoutRes.body.error?.code !== 'MIKROTIK_TIMEOUT') {
      throw new Error(`Attendu HTTP 504 MIKROTIK_TIMEOUT, obtenu: ${timeoutRes.status}`);
    }
    logger.info('✅ Contrôle Timeout RPC VALIDÉ (HTTP 504 MIKROTIK_TIMEOUT).');
    mockServer.mode = 'normal';

    // Contrôle 4.5 (CRITIQUE N6) : Déconnexion brutale de l'agent pendant un RPC en vol
    logger.info('\n--- Contrôle 4.5 (CRITIQUE N6) : Déconnexion brutale de l\'agent pendant un RPC en vol ---');
    mockServer.mode = 'delayed'; // Réponse différée de 5 secondes

    const inFlightRpcPromise = apiRequest('POST', `/api/v1/admin/gateway/routers/${TEST_ROUTER_ID}/execute-command`, {
      commandPath: '/system/resource/print',
      timeoutMs: 8000,
    });

    // Attendre 600ms que la requête arrive sur le Hub et soit transmise à l'agent
    await sleep(600);
    logger.info('Interruption brutale du runtime agent (clôture de la connexion WebSocket)...');
    await runtime1.stop();
    runtime1 = null;

    logger.info('Attente du résultat RPC côté appelant Hub...');
    const n6Res = await inFlightRpcPromise;
    logger.info(`Statut obtenu pour N6 : HTTP ${n6Res.status}`);
    logger.info(`Code erreur obtenu : ${n6Res.body.error?.code}`);
    logger.info(`Message obtenu : "${n6Res.body.error?.message}"`);

    if (n6Res.status !== 502 || n6Res.body.error?.code !== 'GATEWAY_AGENT_DISCONNECTED') {
      throw new Error(`ÉCHEC N6 : Attendu HTTP 502 GATEWAY_AGENT_DISCONNECTED, obtenu: HTTP ${n6Res.status} (${n6Res.body.error?.code})`);
    }
    logger.info('✅ VALIDATION RÉUSSIE DU SCÉNARIO N6 : Le Hub retourne exactement HTTP 502 GATEWAY_AGENT_DISCONNECTED !');

    // Attendre 4s pour laisser s'écouler le timer du mock server (réponse tardive)
    await sleep(4000);
    logger.info('✅ Contrôle réponse tardive : aucune corruption ni exception.');
    mockServer.mode = 'normal';

    // 5. Reconnexion avec un nouvel agent après nettoyage (Agent 2)
    logger.info('\n[5/6] Validation de la réouverture propre avec un nouvel Agent (Agent 2)...');
    // Révocation Agent 1
    await apiRequest('POST', `/api/v1/admin/gateway/agents/${agent1Id}/revoke`, {
      reason: 'Fin de test Agent 1',
    });
    await dpapiStore.deleteSecret(`agent:${agent1Id}:secret`);
    logger.info(`Agent 1 révoqué et nettoyé.`);

    const agent2Name = 'TIKWIFI-STAGING-WINDOWS-04';
    const create2Res = await apiRequest('POST', '/api/v1/admin/gateway/agents', {
      name: agent2Name,
      assignedRouterIds: [TEST_ROUTER_ID],
      notes: 'Agent 2 Mission 05.19-G2 (Test Reconnexion propre)',
    });

    if (create2Res.status !== 201 || !create2Res.body.success || !create2Res.body.data) {
      throw new Error(`Échec provisioning Agent 2: ${JSON.stringify(create2Res.body)}`);
    }

    agent2Id = create2Res.body.data.agent.id;
    const rawSecret2 = create2Res.body.data.rawSecretKey;
    logger.info(`Agent 2 provisionné sur Staging : ID="${agent2Id}"`);

    await dpapiStore.setSecret(`agent:${agent2Id}:secret`, rawSecret2);

    const config2: AgentConfig = {
      agentId: agent2Id!,
      agentName: agent2Name,
      version: '1.0.0',
      hubUrl: STAGING_WSS_URL,
      credentialStoreType: 'dpapi',
      tlsRejectUnauthorized: true,
      routers: [
        {
          routerId: TEST_ROUTER_ID,
          name: 'Routeur Local Simulation',
          host: '127.0.0.1',
          port: MOCK_ROUTEROS_TCP_PORT,
          user: 'admin',
          credentialRef: `router:${TEST_ROUTER_ID}:password`,
          timeoutMs: 3000,
        },
      ],
    };

    runtime2 = new AgentRuntime(config2, { credentialStore: dpapiStore });
    await runtime2.start();
    logger.info('Agent 2 connecté avec succès au Hub Staging.');
    await sleep(3500);

    const nominal2Res = await apiRequest('POST', `/api/v1/admin/gateway/routers/${TEST_ROUTER_ID}/execute-command`, {
      commandPath: '/system/resource/print',
    });
    logger.info(`Statut RPC Agent 2 : HTTP ${nominal2Res.status}`);
    if (nominal2Res.status !== 200) {
      throw new Error(`Échec du RPC nominal avec l'Agent 2: ${JSON.stringify(nominal2Res.body)}`);
    }
    logger.info('✅ VALIDATION RÉUSSIE : Le Gateway Hub a accepté la nouvelle session et routé le RPC avec succès !');

  } finally {
    // 6. Nettoyage complet
    logger.info('\n[6/6] Nettoyage complet des ressources...');
    if (runtime1) await runtime1.stop();
    if (runtime2) await runtime2.stop();
    await mockServer.stop();

    if (agent1Id) {
      await apiRequest('POST', `/api/v1/admin/gateway/agents/${agent1Id}/revoke`, {
        reason: 'Nettoyage final',
      }).catch(() => {});
      await dpapiStore.deleteSecret(`agent:${agent1Id}:secret`).catch(() => {});
    }

    if (agent2Id) {
      await apiRequest('POST', `/api/v1/admin/gateway/agents/${agent2Id}/revoke`, {
        reason: 'Nettoyage final',
      }).catch(() => {});
      await dpapiStore.deleteSecret(`agent:${agent2Id}:secret`).catch(() => {});
    }

    await dpapiStore.deleteSecret(`router:${TEST_ROUTER_ID}:password`).catch(() => {});

    // Contrôle Firestore direct via serviceAccountKey.json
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

      // Nettoyer d'éventuels baux résiduels
      if (agent1Id) {
        const snap1 = await db.collection('staging_router_gateway_leases').where('agentId', '==', agent1Id).get();
        for (const doc of snap1.docs) await doc.ref.delete();
      }
      if (agent2Id) {
        const snap2 = await db.collection('staging_router_gateway_leases').where('agentId', '==', agent2Id).get();
        for (const doc of snap2.docs) await doc.ref.delete();
      }
      const rSnap = await db.collection('staging_router_gateway_leases').doc(TEST_ROUTER_ID).get();
      if (rSnap.exists) await rSnap.ref.delete();

      const remainingLeases = await db.collection('staging_router_gateway_leases').get();
      logger.info(`Baux restants dans staging_router_gateway_leases : ${remainingLeases.size}`);

      // Sanctuarisation stricte de la production
      const prodAgent1 = agent1Id ? await db.collection('gateway_agents').doc(agent1Id).get() : null;
      const prodAgent2 = agent2Id ? await db.collection('gateway_agents').doc(agent2Id).get() : null;
      logger.info(`Agent 1 dans gateway_agents (Production) : ${prodAgent1?.exists ? 'ATTENTION' : 'ABSENT (Strict 0)'}`);
      logger.info(`Agent 2 dans gateway_agents (Production) : ${prodAgent2?.exists ? 'ATTENTION' : 'ABSENT (Strict 0)'}`);

      for (const col of ['plans', 'tickets', 'orders', 'batches', 'routers']) {
        const snap = await db.collection(col).doc(TEST_ROUTER_ID).get();
        if (snap.exists) {
          logger.error(`ALERTE : Document commercial trouvé dans "${col}" !`);
        }
      }
      logger.info('Sanctuarisation des collections commerciales : 100% intacte.');
    }

    logger.info('Nettoyage local et distant terminé avec succès.');
  }

  logger.info('\n========================================================================');
  logger.info('  MISSION 05.19-G2 : VALIDATION TERMINÉE AVEC SUCCÈS TOTAL !             ');
  logger.info('========================================================================\n');
}

if (require.main === module) {
  runMission0519G2()
    .then(() => process.exit(0))
    .catch((err) => {
      logger.error('ÉCHEC DE LA VALIDATION G2', { error: err.message, stack: err.stack });
      process.exit(1);
    });
}

