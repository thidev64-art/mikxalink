import fs from 'node:fs';
import { TikWiFiMtlsRelayServer } from './mtls-relay.server';
import { loadRouterRegistryFile } from './registry';

// ==============================================================================
// Démon Relais TCP mTLS TikWiFi pour Passerelle SSTP VPS
// ==============================================================================

const PORT = parseInt(process.env.MTLS_RELAY_PORT || '8443', 10);
const HOST = process.env.MTLS_RELAY_HOST || '0.0.0.0';

const CA_CERT_PATH = process.env.MTLS_RELAY_CA_PATH || '/etc/tikwifi/certs/ca.crt';
const SERVER_CERT_PATH = process.env.MTLS_RELAY_CERT_PATH || '/etc/tikwifi/certs/relay-server.crt';
const SERVER_KEY_PATH = process.env.MTLS_RELAY_KEY_PATH || '/etc/tikwifi/certs/relay-server.key';
const ROUTERS_CONFIG_PATH = process.env.ROUTERS_REGISTRY_PATH || '/etc/tikwifi/routers.json';

function loadRequiredFile(filePath: string, description: string): Buffer {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Fichier obligatoire manquant [${description}] : ${filePath}`);
  }
  return fs.readFileSync(filePath);
}

async function main(): Promise<void> {
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
    throw new Error(`Port relais mTLS invalide : ${process.env.MTLS_RELAY_PORT}`);
  }

  console.log('================================================================');
  console.log(' Démarrage du Relais TCP mTLS TikWiFi (Bridge Fly.io <-> SSTP)  ');
  console.log('================================================================');

  const caCert = loadRequiredFile(CA_CERT_PATH, 'Certificat CA racine privé');
  const serverCert = loadRequiredFile(SERVER_CERT_PATH, 'Certificat serveur mTLS');
  const serverKey = loadRequiredFile(SERVER_KEY_PATH, 'Clé privée serveur mTLS');
  const initialRegistry = loadRouterRegistryFile(ROUTERS_CONFIG_PATH);

  console.log(
    `[INIT] ${initialRegistry.routers.length} routeur(s) répertorié(s) dans le registre initial.`
  );
  for (const r of initialRegistry.routers) {
    console.log(
      `  -> [Routeur: ${r.routerId}] VPN IP: ${r.vpnIp}:${r.port} (CNs: ${r.authorizedCertCNs.length}, Révoqué: ${r.isRevoked})`
    );
  }

  const server = new TikWiFiMtlsRelayServer({
    host: HOST,
    port: PORT,
    ca: caCert,
    cert: serverCert,
    key: serverKey,
    authorizedRouters: initialRegistry.routers,
    revokedCertificates: initialRegistry.revokedCertificates,
    maxConcurrentConnections: 100,
    maxConnectionsPerRouter: 3,
    connectTimeoutMs: 10000,
    handshakeTimeoutMs: 10000,
    idleTimeoutMs: 300000, // 5 minutes
  });

  await server.start();
  console.log(`[OK] Serveur relais mTLS à l'écoute sur ${HOST}:${PORT}`);

  // Rechargement atomique à chaud du registre sur signal SIGHUP
  // Prend en charge ajouts, modifications, suppressions et révocations sans redémarrage
  process.on('SIGHUP', () => {
    console.log('[SIGNAL] Rechargement atomique du registre des routeurs (SIGHUP)...');
    try {
      const reloaded = loadRouterRegistryFile(ROUTERS_CONFIG_PATH);
      const report = server.reloadRegistry(reloaded.routers, reloaded.revokedCertificates);
      console.log(
        `[OK] Registre rechargé : total=${report.totalRouters}, ajoutés=${report.added.length}, modifiés=${report.updated.length}, supprimés=${report.removed.length}, révoqués=${report.revoked.length}, sessions_fermées=${report.terminatedSessions}, pending_annulées=${report.abortedPendingConnections}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[ERR] Échec du rechargement à chaud (registre précédent conservé) : ${msg}`);
    }
  });

  // Arrêt propre et idempotent
  let isShuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`\n[SIGNAL] Signal ${signal} reçu. Arrêt gracieux du relais mTLS...`);
    try {
      await server.stop();
      console.log('[OK] Relais arrêté proprement. Descripteurs libérés.');
      process.exit(0);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[ERR] Erreur lors de l'arrêt gracieux : ${msg}`);
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
}

main().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`[FATAL] Erreur critique au démarrage du relais : ${msg}`);
  process.exit(1);
});
