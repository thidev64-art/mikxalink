import { VpsProvisionerCore } from './provisioner.core';
import { UnixProvisionerServer } from './server';

const SOCKET_PATH = process.env.PROVISIONER_SOCKET_PATH || '/run/tikwifi/provisioner.sock';
const CHAP_SECRETS_PATH = process.env.CHAP_SECRETS_PATH || '/etc/accel-ppp/chap-secrets';
const ROUTERS_REGISTRY_PATH = process.env.ROUTERS_REGISTRY_PATH || '/etc/tikwifi/routers.json';
const ACCEL_CMD_PATH = process.env.ACCEL_CMD_PATH || '/usr/local/bin/accel-cmd';
const IP_CMD_PATH = process.env.IP_CMD_PATH || '/usr/sbin/ip';
const SYSTEMCTL_PATH = process.env.SYSTEMCTL_PATH || '/usr/bin/systemctl';
const RELAY_SERVICE_NAME = process.env.RELAY_SERVICE_NAME || 'tikwifi-mtls-relay';

async function main(): Promise<void> {
  console.log('================================================================');
  console.log(' Démarrage du Provisioner VPS Miksalink (Socket Unix Locale)    ');
  console.log('================================================================');

  const core = new VpsProvisionerCore({
    chapSecretsPath: CHAP_SECRETS_PATH,
    routersRegistryPath: ROUTERS_REGISTRY_PATH,
    accelCmdPath: ACCEL_CMD_PATH,
    ipCmdPath: IP_CMD_PATH,
    systemctlPath: SYSTEMCTL_PATH,
    relayServiceName: RELAY_SERVICE_NAME,
  });

  const server = new UnixProvisionerServer({
    socketPath: SOCKET_PATH,
    core,
    socketMode: 0o660,
  });

  await server.start();
  console.log(`[OK] Provisioner local à l'écoute sur ${SOCKET_PATH}`);

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[SIGNAL] ${signal} reçu — arrêt propre du provisioner...`);
    await server.stop();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[FATAL] Erreur critique provisioner VPS :', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
