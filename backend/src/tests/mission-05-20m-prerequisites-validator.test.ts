import { describe, it, expect } from 'vitest';
import { AccelPppConfigValidator } from '../domain/utils/accel-ppp-config-validator';

describe('MISSION 05.20-M — Audit TLS RouterOS 6.49.6 & Validation des Prérequis Pilote', () => {
  const baseConfig = `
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

  const dummySecrets = `"rtr-test" * "secret123" 10.200.1.10\n`;

  // 1. Suite complète recommandée avec pfs=no et pfs=yes
  it('1. Valide la suite complète recommandée offrant une compatibilité totale pfs=no et pfs=yes avec RouterOS 6.49.6', () => {
    const config = baseConfig.replace(
      'ip-pool=sstp-dynamic-pool',
      'ssl-ciphers=ECDHE-RSA-AES256-SHA384:ECDHE-RSA-AES256-SHA:ECDHE-RSA-AES128-SHA:AES256-SHA256:AES256-SHA:AES128-SHA:@SECLEVEL=1\nip-pool=sstp-dynamic-pool'
    );

    const report = AccelPppConfigValidator.validate(config, dummySecrets);
    expect(report.isValid).toBe(true);
    expect(report.details.ros6CompatibleCipherFound).toBe(true);
    expect(report.details.ros6PfsNoCompatible).toBe(true);
    expect(report.details.ros6PfsYesCompatible).toBe(true);
    expect(report.details.openSsl3SecLevelWarning).toBe(false);

    // Aucune alerte de type manquant
    const missingPfsWarning = report.issues.find((i) => i.code === 'ROS6_PFS_CIPHER_MISSING');
    const missingStaticWarning = report.issues.find((i) => i.code === 'ROS6_STATIC_RSA_MISSING');
    expect(missingPfsWarning).toBeUndefined();
    expect(missingStaticWarning).toBeUndefined();
  });

  // 2. Configuration pfs=no seule (suites RSA statiques)
  it('2. Émet un avertissement ROS6_PFS_CIPHER_MISSING si seules les suites RSA statiques (pfs=no) sont configurées', () => {
    const config = baseConfig.replace(
      'ip-pool=sstp-dynamic-pool',
      'ssl-ciphers=AES256-SHA256:AES256-SHA:AES128-SHA:@SECLEVEL=1\nip-pool=sstp-dynamic-pool'
    );

    const report = AccelPppConfigValidator.validate(config, dummySecrets);
    expect(report.isValid).toBe(true);
    expect(report.details.ros6CompatibleCipherFound).toBe(true);
    expect(report.details.ros6PfsNoCompatible).toBe(true);
    expect(report.details.ros6PfsYesCompatible).toBe(false);

    const warning = report.issues.find((i) => i.code === 'ROS6_PFS_CIPHER_MISSING');
    expect(warning).toBeDefined();
    expect(warning?.message).toContain('ECDHE-RSA-AES256-SHA');
  });

  // 3. Configuration pfs=yes seule (suites ECDHE)
  it('3. Émet un avertissement ROS6_STATIC_RSA_MISSING si seules les suites ECDHE (pfs=yes) sont configurées', () => {
    const config = baseConfig.replace(
      'ip-pool=sstp-dynamic-pool',
      'ssl-ciphers=ECDHE-RSA-AES256-SHA:ECDHE-RSA-AES128-SHA:@SECLEVEL=1\nip-pool=sstp-dynamic-pool'
    );

    const report = AccelPppConfigValidator.validate(config, dummySecrets);
    expect(report.isValid).toBe(true);
    expect(report.details.ros6CompatibleCipherFound).toBe(true);
    expect(report.details.ros6PfsNoCompatible).toBe(false);
    expect(report.details.ros6PfsYesCompatible).toBe(true);

    const warning = report.issues.find((i) => i.code === 'ROS6_STATIC_RSA_MISSING');
    expect(warning).toBeDefined();
    expect(warning?.message).toContain('pfs=no');
  });

  // 4. Configuration sans aucune suite RouterOS 6.49.6 (uniquement AES-GCM)
  it('4. Rejette formellement une configuration n\'incluant que des suites GCM (incompatibles RouterOS 6.49.6)', () => {
    const config = baseConfig.replace(
      'ip-pool=sstp-dynamic-pool',
      'ssl-ciphers=ECDHE-RSA-AES256-GCM-SHA384:ECDHE-RSA-AES128-GCM-SHA256\nip-pool=sstp-dynamic-pool'
    );

    const report = AccelPppConfigValidator.validate(config, dummySecrets);
    expect(report.isValid).toBe(false);
    expect(report.details.ros6CompatibleCipherFound).toBe(false);

    const error = report.issues.find((i) => i.code === 'NO_ROS6_COMPATIBLE_CIPHER');
    expect(error).toBeDefined();
  });

  // 5. Exigence @SECLEVEL=1 pour ECDHE-RSA-AES256-SHA sous OpenSSL 3.0
  it('5. Alerte si @SECLEVEL=1 est absent lorsqu\'une suite ECDHE avec HMAC SHA-1 est configurée', () => {
    const config = baseConfig.replace(
      'ip-pool=sstp-dynamic-pool',
      'ssl-ciphers=ECDHE-RSA-AES256-SHA:AES256-SHA\nip-pool=sstp-dynamic-pool'
    );

    const report = AccelPppConfigValidator.validate(config, dummySecrets);
    expect(report.details.openSsl3SecLevelWarning).toBe(true);

    const warning = report.issues.find((i) => i.code === 'OPENSSL_3_SECLEVEL_REQUIRED');
    expect(warning).toBeDefined();
  });
});

