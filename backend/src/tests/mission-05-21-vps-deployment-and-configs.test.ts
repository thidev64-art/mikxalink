import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { AccelPppConfigValidator } from '../domain/utils/accel-ppp-config-validator';
import {
  DelegatingMikrotikClientFactory,
  IMikrotikClientFactory,
  IMikrotikClient,
  MikrotikClientConnectionConfig,
} from '../network/mikrotik';
import { RouterOSBinaryClientAdapter } from '../network/mikrotik/routeros-binary.adapter';

describe('MISSION 05.21 — Préparation et Déploiement VPS Hetzner CX23 pour le Pilote SSTP', () => {
  const vpsDir = path.resolve(__dirname, '../../../deploy/vps');

  // 1. Validation de la configuration ACCEL-PPP 1.12 officielle
  it('1. Valide formellement le fichier accel-ppp.conf et le template chap-secrets via AccelPppConfigValidator', () => {
    const configPath = path.join(vpsDir, 'config', 'accel-ppp.conf');
    const chapPath = path.join(vpsDir, 'config', 'chap-secrets.template');

    expect(fs.existsSync(configPath)).toBe(true);
    expect(fs.existsSync(chapPath)).toBe(true);

    const configContent = fs.readFileSync(configPath, 'utf8');
    const chapContent = fs.readFileSync(chapPath, 'utf8');

    const report = AccelPppConfigValidator.validate(configContent, chapContent);
    expect(report.isValid).toBe(true);
    expect(report.issues.filter((i) => i.severity === 'error')).toHaveLength(0);

    // Vérifie les suites doubles pfs=no et pfs=yes
    expect(report.details.ros6CompatibleCipherFound).toBe(true);
    expect(report.details.ros6PfsNoCompatible).toBe(true);
    expect(report.details.ros6PfsYesCompatible).toBe(true);
    expect(report.details.openSsl3SecLevelWarning).toBe(false);

    // Vérifie l'isolation des IP
    expect(report.details.gatewayIpPool).toBe('10.200.0.1');
    expect(report.details.gatewayIpChapSecrets).toBe('10.200.0.1');
    const routerFixedIp = report.details.staticChapIps.find((r) => r.username === 'rtr-230a61aeaabe413b');
    expect(routerFixedIp?.ip).toBe('10.200.1.10');
  });

  // 2. Validation du script de configuration MikroTik RouterOS 6.49.6 (THIBDEV)
  it('2. Valide que le script MikroTik ROS 6 bannit server-dns-names, utilise Cloudflare Anycast et restreint le pare-feu API', () => {
    const rscPath = path.join(vpsDir, 'mikrotik', 'rsc', 'rtr-thibdev-ros6-setup.rsc');
    expect(fs.existsSync(rscPath)).toBe(true);

    const rscContent = fs.readFileSync(rscPath, 'utf8');

    // Exclusion formelle de server-dns-names
    expect(rscContent).not.toContain('server-dns-names');

    // Présence des deux IP Anycast Cloudflare
    expect(rscContent).toContain('primary-ntp=162.159.200.1');
    expect(rscContent).toContain('secondary-ntp=162.159.200.123');
    expect(rscContent).toContain('mode=unicast');

    // Compte de service restreint sans password ni policy
    expect(rscContent).toContain('policy=api,read,write');
    expect(rscContent).toContain('address=10.200.0.1/32');

    // Positionnement des règles pare-feu en tête
    expect(rscContent).toContain('place-before=0');
    expect(rscContent).toContain('place-before=1');
    expect(rscContent).toContain('in-interface=sstp-out1');
    expect(rscContent).toContain('src-address=10.200.0.1');
    expect(rscContent).toContain('dst-port=8728');

    // Client SSTP avec ciphers et pfs=yes
    expect(rscContent).toContain('ciphers=aes256-sha');
    expect(rscContent).toContain('pfs=yes');
    expect(rscContent).toContain('keepalive-timeout=20s');
    expect(rscContent).toContain('verify-server-certificate=yes');
  });

  // 3. Validation de la configuration du pare-feu nftables
  it('3. Valide que nftables garantit l\'isolation inter-routeurs et interdit le rebond WAN', () => {
    const nftPath = path.join(vpsDir, 'config', 'nftables.conf');
    expect(fs.existsSync(nftPath)).toBe(true);

    const nftContent = fs.readFileSync(nftPath, 'utf8');

    // Règles anti-mouvement latéral et anti-rebond WAN
    expect(nftContent).toContain('iifname "ppp*" oifname "ppp*" drop');
    expect(nftContent).toContain('iifname "ppp*" oifname "eth0" drop');
    expect(nftContent).toContain('tcp dport 8728 drop');
    expect(nftContent).toContain('tcp dport 443 accept');
    expect(nftContent).toContain('tcp dport 8443 accept');
  });

  // 4. Validation de la configuration systemd du relais mTLS
  it('4. Valide le durcissement du service systemd tikwifi-mtls-relay.service', () => {
    const servicePath = path.join(vpsDir, 'config', 'tikwifi-mtls-relay.service');
    expect(fs.existsSync(servicePath)).toBe(true);

    const serviceContent = fs.readFileSync(servicePath, 'utf8');

    expect(serviceContent).toContain('User=tikwifi');
    expect(serviceContent).toContain('NoNewPrivileges=true');
    expect(serviceContent).toContain('ProtectSystem=strict');
    expect(serviceContent).toContain('PrivateTmp=true');
    expect(serviceContent).toContain('Restart=always');
  });

  // 5. Validation de la fabrique DelegatingMikrotikClientFactory avec le mode 'mtls-relay'
  it('5. Valide que DelegatingMikrotikClientFactory instancie correctement RouterOSBinaryClientAdapter avec le transport mTLS', () => {
    const dummyDirectFactory: IMikrotikClientFactory = {
      createClient: () => {
        throw new Error('Ne doit pas être appelé en mode mtls-relay');
      },
    };

    const certsDir = path.resolve(__dirname, 'fixtures', 'certs');
    const caCert = fs.readFileSync(path.join(certsDir, 'ca.crt'));
    const clientCert = fs.readFileSync(path.join(certsDir, 'relay.crt'));
    const clientKey = fs.readFileSync(path.join(certsDir, 'relay.key'));

    const delegatingFactory = new DelegatingMikrotikClientFactory(dummyDirectFactory, undefined, {
      mtlsRelayOptions: {
        relayHost: '127.0.0.1',
        relayPort: 8443,
        ca: caCert,
        cert: clientCert,
        key: clientKey,
        defaultTimeoutMs: 5000,
      },
    });

    const clientConfig: MikrotikClientConnectionConfig = {
      routerId: 'rtr-230a61aeaabe413b',
      host: '10.200.1.10',
      port: 8728,
      username: 'tikwifi-ops',
      password: 'test-password',
      expectedRosVersion: 'v6',
      connectionMode: 'mtls-relay',
    };

    const client = delegatingFactory.createClient(clientConfig);
    expect(client).toBeDefined();
    expect(client instanceof RouterOSBinaryClientAdapter).toBe(true);
  });
});
