import fs from 'node:fs';
import path from 'node:path';
import { TikWiFiMtlsRelayServer } from '../../../../backend/src/network/mikrotik/mtls-relay.server';
import { AuthorizedRouterConfig } from '../../../../backend/src/network/mikrotik/mtls-relay.types';

// ==============================================================================
// Démon Relais TCP mTLS TikWiFi pour Passerelle SSTP VPS
// ==============================================================================

const PORT = parseInt(process.env.MTLS_RELAY_PORT || '8443', 10);
const HOST = process.env.MTLS_RELAY_HOST || '0.0.0.0';

const CA_CERT_PATH = process.env.MTLS_RELAY_CA_PATH || '/etc/tikwifi/certs/ca.crt';
const SERVER_CERT_PATH = process.env.MTLS_RELAY_CERT_PATH || '/etc/tikwifi/certs/relay-server.crt';
const SERVER_KEY_PATH = process.env.MTLS_RELAY_KEY_PATH || '/etc/tikwifi/certs/relay-server.key';
const ROUTERS_CONFIG_PATH = process.env.ROUTERS_REGISTRY_PATH || '/etc/tikwifi/routers.json';

function loadFile(filePath: string, description: string): Buffer {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Fichier obligatoire manquant [${description}] : ${filePath}`);
  }
  return fs.readFileSync(filePath);
}

function loadRouterRegistry(registryPath: string): AuthorizedRouterConfig[] {
  if (!fs.existsSync(registryPath)) {
    console.warn(`[WARN] Fichier de registre introuvable (${registryPath}). Démarrage avec registre vide.`);
    return [];
  }
  try {
    const raw = fs.readFileSync(registryPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      throw new Error('Le registre des routeurs doit être un tableau JSON.');
    }
    return parsed as AuthorizedRouterConfig[];
  } catch (err: any) {
    throw new Error(`Erreur de lecture du registre des routeurs : ${err.message}`);
  }
}

async function main(): Promise<void> {
  console.log('================================================================');
  console.log(' Démarrage du Relais TCP mTLS TikWiFi (Bridge Fly.io <-> SSTP)  ');
  console.log('================================================================');

  const caCert = loadFile(CA_CERT_PATH, 'Certificat CA racine privé');
  const serverCert = loadFile(SERVER_CERT_PATH, 'Certificat serveur mTLS');
  const serverKey = loadFile(SERVER_KEY_PATH, 'Clé privée serveur mTLS');
  const routers = loadRouterRegistry(ROUTERS_CONFIG_PATH);

  console.log(`[INIT] ${routers.length} routeur(s) répertorié(s) dans le registre initial.`);
  routers.forEach((r) => {
    console.log(`  -> [Routeur: ${r.routerId}] VPN IP: ${r.vpnIp}:${r.port} (Révoqué: ${r.isRevoked})`);
  });

  const server = new TikWiFiMtlsRelayServer({
    host: HOST,
    port: PORT,
    ca: caCert,
    cert: serverCert,
    key: serverKey,
    authorizedRouters: routers,
    maxConcurrentConnections: 100,
    maxConnectionsPerRouter: 3,
    connectTimeoutMs: 10000,
    handshakeTimeoutMs: 10000,
    idleTimeoutMs: 300000, // 5 minutes
  });

  await server.start();
  console.log(`[OK] Serveur relais mTLS à l'écoute sur ${HOST}:${PORT}`);

  // Rechargement à chaud du registre sur signal SIGHUP
  process.on('SIGHUP', () => {
    console.log('[SIGNAL] Rechargement du registre des routeurs (SIGHUP)...');
    try {
      const reloaded = loadRouterRegistry(ROUTERS_CONFIG_PATH);
      for (const r of reloaded) {
        server.registerRouter(r);
      }
      console.log(`[OK] Registre mis à jour : ${reloaded.length} routeurs.`);
    } catch (err: any) {
      console.error(`[ERR] Échec du rechargement à chaud : ${err.message}`);
    }
  });

  // Arrêt propre
  const shutdown = async (signal: string) => {
    console.log(`\n[SIGNAL] Signal ${signal} reçu. Arrêt gracieux du relais mTLS...`);
    await server.stop();
    console.log('[OK] Relais arrêté proprement. Descripteurs libérés.');
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[FATAL] Erreur critique au démarrage du relais :', err);
  process.exit(1);
});
