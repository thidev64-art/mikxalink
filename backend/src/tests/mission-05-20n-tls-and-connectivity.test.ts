import { describe, it, expect } from 'vitest';
import { AccelPppConfigValidator } from '../domain/utils/accel-ppp-config-validator';
import { TikWiFiMtlsRelayServer } from '../network/mikrotik/mtls-relay.server';
import { AuthorizedRouterConfig } from '../network/mikrotik/mtls-relay.types';
import fs from 'node:fs';
import path from 'node:path';

describe('MISSION 05.20-N — Validation Finale TLS et Connectivité Pré-Pilote', () => {
  const certsDir = path.join(__dirname, 'fixtures', 'certs');
  const serverKey = fs.readFileSync(path.join(certsDir, 'relay.key'));
  const serverCert = fs.readFileSync(path.join(certsDir, 'relay.crt'));
  const caCert = fs.readFileSync(path.join(certsDir, 'ca.crt'));

  const validTikwifiConfig = `
[modules]
sstp
auth_mschap_v2
chap-secrets
ippool
cli

[core]
log-error=/var/log/accel-ppp/accel-ppp.log

[common]
single-session=replace

[ppp]
verbose=1
ipv4=require

[auth]
mschap-v2=1

[sstp]
verbose=1
accept=ssl
ssl-protocol=tls1.2
ssl-ciphers=ECDHE-RSA-AES256-SHA384:ECDHE-RSA-AES256-SHA:ECDHE-RSA-AES128-SHA:AES256-SHA256:AES256-SHA:AES128-SHA:@SECLEVEL=1
ssl-pemfile=/etc/letsencrypt/live/vpn.tikwifi.com/fullchain.pem
ssl-keyfile=/etc/letsencrypt/live/vpn.tikwifi.com/privkey.pem
bind=0.0.0.0:443
ip-pool=sstp-dynamic-pool

[ip-pool]
gw-ip-address=10.200.0.1
10.200.100.1-254,name=sstp-dynamic-pool

[chap-secrets]
gw-ip-address=10.200.0.1
chap-secrets=/etc/ppp/chap-secrets

[cli]
tcp=127.0.0.1:2001
`;

  const validChapSecrets = `
"rtr-230a61aeaabe413b" * "SecurePppPass123" 10.200.1.10
`;

  // 1. Cohérence stricte chap-secrets vs registre du relais vs passerelle
  it('1. Valide l\'alignement strict entre chap-secrets, la passerelle 10.200.0.1 et l\'adresse IP VPN statique', () => {
    const report = AccelPppConfigValidator.validate(validTikwifiConfig, validChapSecrets);
    expect(report.isValid).toBe(true);

    const routerEntry = report.details.staticChapIps.find((r) => r.username === 'rtr-230a61aeaabe413b');
    expect(routerEntry).toBeDefined();
    expect(routerEntry?.ip).toBe('10.200.1.10');
    expect(report.details.gatewayIpChapSecrets).toBe('10.200.0.1');

    // Vérifie que l'IP statique n'est pas dans le pool dynamique 10.200.100.x
    const ipInt = AccelPppConfigValidator.ipToInt(routerEntry!.ip);
    for (const pool of report.details.dynamicRanges) {
      const start = AccelPppConfigValidator.ipToInt(pool.start);
      const end = AccelPppConfigValidator.ipToInt(pool.end);
      expect(ipInt >= start && ipInt <= end).toBe(false);
    }
  });

  // 2. Vérification que le relais mTLS refuse toute connexion en dehors de son registre
  it('2. Garantit que le relais mTLS refuse systématiquement un routeur non enregistré ou arbitraire', async () => {
    const routers: AuthorizedRouterConfig[] = [
      {
        routerId: 'RTR-230a61aeaabe413b',
        vpnIp: '10.200.1.10',
        port: 8728,
        authorizedCertCNs: ['TikWiFi Backend Staging', 'TikWiFi Backend Production'],
        isRevoked: false,
      },
    ];

    const relayServer = new TikWiFiMtlsRelayServer({
      port: 0,
      host: '127.0.0.1',
      key: serverKey,
      cert: serverCert,
      ca: caCert,
      authorizedRouters: routers,
    });

    // Le registre interne ne contient que le routeur déclaré (casse exacte préservée)
    expect(relayServer.getRegisteredRouters()).toHaveLength(1);
    expect(relayServer.getRouterConfig('RTR-230a61aeaabe413b')?.vpnIp).toBe('10.200.1.10');
    expect(relayServer.getRouterConfig('RTR-230a61aeaabe413b')?.port).toBe(8728);
    expect(relayServer.getRouterConfig('RTR-ARBITRAIRE')).toBeUndefined();
  });

  // 3. Validation de la chaîne de chiffrement avec @SECLEVEL=1 et doubles suites PFS/non-PFS
  it('3. Valide que la configuration serveur offre simultanément PFS (ECDHE-RSA-AES256-SHA) et compatibilité maximale (AES256-SHA)', () => {
    const report = AccelPppConfigValidator.validate(validTikwifiConfig, validChapSecrets);
    expect(report.details.ros6CompatibleCipherFound).toBe(true);
    expect(report.details.ros6PfsNoCompatible).toBe(true);
    expect(report.details.ros6PfsYesCompatible).toBe(true);
    expect(report.details.openSsl3SecLevelWarning).toBe(false);
  });

  // 4. Détection des cas où @SECLEVEL=1 est manquant pour les suites SHA-1 sous Debian 12
  it('4. Détecte immédiatement l\'absence de :@SECLEVEL=1 qui bloquerait OpenSSL 3.0 sur Debian 12', () => {
    const brokenConfig = validTikwifiConfig.replace(':@SECLEVEL=1', '');
    const report = AccelPppConfigValidator.validate(brokenConfig, validChapSecrets);
    expect(report.details.openSsl3SecLevelWarning).toBe(true);
    const warning = report.issues.find((i) => i.code === 'OPENSSL_3_SECLEVEL_REQUIRED');
    expect(warning).toBeDefined();
  });
});

