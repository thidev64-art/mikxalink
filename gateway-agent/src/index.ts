import dotenv from 'dotenv';
import { AgentRuntime } from './core/agent-runtime';
import { AgentConfig } from './types/agent.types';
import { logger } from './core/agent-logger';

// Chargement des variables d'environnement locales
dotenv.config();

const agentId = process.env.TIKWIFI_AGENT_ID || 'AGT-LOCAL-WIN-01';
const hubUrl = process.env.TIKWIFI_HUB_URL || 'ws://127.0.0.1:3000/api/v1/gateway/connect';
const secretKey = process.env.TIKWIFI_AGENT_SECRET || 'dev-local-agent-secret-key-32ch!';
const routerId = process.env.TIKWIFI_ROUTER_ID || 'RTR-230a61aeaabe413b';
const routerHost = process.env.TIKWIFI_ROUTER_HOST || '10.0.0.2';
const routerPort = parseInt(process.env.TIKWIFI_ROUTER_PORT || '8728', 10);
const routerUser = process.env.TIKWIFI_ROUTER_USER || 'admin';
const routerPassword = process.env.TIKWIFI_ROUTER_PASSWORD || '';

const config: AgentConfig = {
  agentId,
  agentName: 'TikWiFi Local Agent (Windows)',
  version: '1.0.0',
  hubUrl,
  secretKey,
  credentialStoreType: process.platform === 'win32' ? 'dpapi' : 'memory',
  heartbeatIntervalMs: 20000,
  tlsRejectUnauthorized: process.env.NODE_ENV === 'production',
  routers: [
    {
      routerId,
      name: 'Routeur MikroTik Local Test',
      host: routerHost,
      port: routerPort,
      user: routerUser,
      credentialRef: `router:${routerId}:password`,
      timeoutMs: 5000,
      ...({ password: routerPassword } as any),
    },
  ],
};

async function main(): Promise<void> {
  logger.info('========================================================');
  logger.info('   TIKWIFI LOCAL GATEWAY AGENT (WINDOWS v1.0.0)         ');
  logger.info('========================================================');
  logger.info(`Agent ID  : ${config.agentId}`);
  logger.info(`Hub URL   : ${config.hubUrl}`);
  logger.info(`Routeurs  : ${config.routers.map((r) => `${r.routerId} (${r.host}:${r.port})`).join(', ')}`);
  logger.info('Initialisation du runtime et connexion au Gateway Hub...');

  const runtime = new AgentRuntime(config);

  try {
    await runtime.start({ attachSignals: true });
    logger.info('Agent passerelle opérationnel. Appuyez sur Ctrl+C pour arrêter.');
  } catch (err: any) {
    logger.error('Erreur au démarrage de l\'agent', { error: err.message });
    logger.info('Le gestionnaire de reconnexion automatique tentera de rétablir la liaison en tâche de fond.');
  }
}

main().catch((err) => {
  logger.error('Erreur fatale', { error: err.message });
  process.exit(1);
});

