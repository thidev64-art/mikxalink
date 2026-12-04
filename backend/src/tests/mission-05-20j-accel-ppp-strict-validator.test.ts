import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  AccelPppConfigValidator,
} from '../domain/utils/accel-ppp-config-validator';

const certsDir = path.join(__dirname, 'fixtures', 'certs');
const rsaCert = fs.readFileSync(path.join(certsDir, 'relay.crt'), 'utf8');
const rsaKey = fs.readFileSync(path.join(certsDir, 'relay.key'), 'utf8');
const ecdsaCert = fs.readFileSync(path.join(certsDir, 'ecdsa.crt'), 'utf8');
const ecdsaKey = fs.readFileSync(path.join(certsDir, 'ecdsa.key'), 'utf8');
const mismatchedRsaKey = fs.readFileSync(path.join(certsDir, 'mismatched.key'), 'utf8');

describe('MISSION 05.20-K — Validation Finale de l\'Attribution IP et du Certificat TLS', () => {
  const validTikwifiConfig = `
[modules]
log_file
sstp
auth_mschap_v2
chap-secrets
ippool
cli
sigchld

[core]
log-error=/var/log/accel-ppp/accel-ppp.log
thread-count=2

[common]
single-session=replace

[ppp]
verbose=1
min-mtu=1280
mtu=1400
mru=1400
check-ip=0
ccp=0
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
# Comptes statiques des routeurs TikWiFi
"rtr-230a61aeaabe413b"    *    "K9#mX2$vL9pQ!zR7wE4"    10.200.1.10
"rtr-site-bordeaux-01"    *    "P8@dF5#tN2yU&vW3kL6"    10.200.1.11
`;

  // ---------------------------------------------------------------------------
  // 1. Validation Nominale Sans Erreur de la Configuration Complète
  // ---------------------------------------------------------------------------
  it('1. Valide sans aucune erreur la configuration officielle avec gw-ip-address dans les deux sections [ip-pool] et [chap-secrets]', () => {
    const report = AccelPppConfigValidator.validate(validTikwifiConfig, validChapSecrets);

    expect(report.isValid).toBe(true);
    expect(report.issues.filter((i) => i.severity === 'error')).toHaveLength(0);
    expect(report.details.hasSstpModule).toBe(true);
    expect(report.details.hasIpPoolModule).toBe(true);
    expect(report.details.hasChapSecretsModule).toBe(true);
    expect(report.details.gatewayIpPool).toBe('10.200.0.1');
    expect(report.details.gatewayIpChapSecrets).toBe('10.200.0.1');
    expect(report.details.sstpAcceptMode).toBe('ssl');
    expect(report.details.linkedPoolName).toBe('sstp-dynamic-pool');
    expect(report.details.ros6CompatibleCipherFound).toBe(true);
    expect(report.details.ros6PfsNoCompatible).toBe(true);
    expect(report.details.ros6PfsYesCompatible).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // 2. Détection de gw-ip-address Manquant sous [chap-secrets]
  // ---------------------------------------------------------------------------
  it('2. Détecte et rejette l\'absence de gw-ip-address sous [chap-secrets] (nécessaire pour l\'IP locale des clients statiques)', () => {
    const missingChapGwConfig = validTikwifiConfig.replace(
      '[chap-secrets]\ngw-ip-address=10.200.0.1',
      '[chap-secrets]'
    );

    const report = AccelPppConfigValidator.validate(missingChapGwConfig, validChapSecrets);

    expect(report.isValid).toBe(false);
    const issue = report.issues.find((i) => i.code === 'MISSING_GW_IP_ADDRESS_IN_CHAP_SECRETS');
    expect(issue).toBeDefined();
    expect(issue?.message).toContain('gw-ip-address');
  });

  // ---------------------------------------------------------------------------
  // 3. Détection d'Incohérence entre les Passerelles [chap-secrets] et [ip-pool]
  // ---------------------------------------------------------------------------
  it('3. Détecte et bloque toute divergence d\'adresse IP locale entre [chap-secrets] et [ip-pool]', () => {
    const mismatchGwConfig = validTikwifiConfig.replace(
      '[chap-secrets]\ngw-ip-address=10.200.0.1',
      '[chap-secrets]\ngw-ip-address=10.200.0.254'
    );

    const report = AccelPppConfigValidator.validate(mismatchGwConfig, validChapSecrets);

    expect(report.isValid).toBe(false);
    const issue = report.issues.find((i) => i.code === 'GATEWAY_IP_MISMATCH_BETWEEN_SECTIONS');
    expect(issue).toBeDefined();
    expect(issue?.message).toContain('10.200.0.254');
  });

  // ---------------------------------------------------------------------------
  // 4. Détection et Rejet d'un Certificat Serveur ECDSA (Incompatible avec AES256-SHA)
  // ---------------------------------------------------------------------------
  it('4. Détecte et rejette un certificat serveur ECDSA car RouterOS 6.49.6 exige une clé RSA pour négocier AES256-SHA', () => {
    const certReport = AccelPppConfigValidator.validateTlsCertificateAndKey(
      ecdsaCert,
      ecdsaKey,
      { requiredKeyType: 'rsa', minRsaBits: 2048 }
    );

    expect(certReport.isValid).toBe(false);
    expect(certReport.keyType).toBe('ec');
    const issue = certReport.issues.find((i) => i.code === 'CERTIFICATE_KEY_TYPE_INCOMPATIBLE');
    expect(issue).toBeDefined();
    expect(issue?.message).toContain('ECDSA');
    expect(issue?.message).toContain('RouterOS 6.49.6');
  });

  // ---------------------------------------------------------------------------
  // 5. Validation d'un Certificat Serveur RSA Compatible
  // ---------------------------------------------------------------------------
  it('5. Valide avec succès un certificat serveur RSA correspondant à sa clé privée pour AES256-SHA', () => {
    const certReport = AccelPppConfigValidator.validateTlsCertificateAndKey(
      rsaCert,
      rsaKey,
      { requiredKeyType: 'rsa', minRsaBits: 2048 }
    );

    expect(certReport.isValid).toBe(true);
    expect(certReport.keyType).toBe('rsa');
    expect(certReport.isKeyMatch).toBe(true);
    expect(certReport.issues).toHaveLength(0);
  });

  // ---------------------------------------------------------------------------
  // 6. Détection d'une Clé Privée Ne Correspondant Pas au Certificat
  // ---------------------------------------------------------------------------
  it('6. Détecte cryptographiquement une clé privée RSA ne correspondant pas au certificat public fourni', () => {
    const certReport = AccelPppConfigValidator.validateTlsCertificateAndKey(
      rsaCert,
      mismatchedRsaKey,
      { requiredKeyType: 'rsa', minRsaBits: 2048 }
    );

    expect(certReport.isValid).toBe(false);
    expect(certReport.isKeyMatch).toBe(false);
    const issue = certReport.issues.find((i) => i.code === 'CERTIFICATE_KEY_MISMATCH');
    expect(issue).toBeDefined();
    expect(issue?.message).toContain('ne correspond pas');
  });

  // ---------------------------------------------------------------------------
  // 7. Détection de Directive Invalide sous [sstp] ou [ppp]
  // ---------------------------------------------------------------------------
  it('7. Détecte les directives invalides (accept=all sous [sstp] ou ippool sous [ppp])', () => {
    const invalidConfig = validTikwifiConfig
      .replace('accept=ssl', 'accept=all')
      .replace('[ppp]\nverbose=1', '[ppp]\nverbose=1\nippool=sstp-dynamic-pool');

    const report = AccelPppConfigValidator.validate(invalidConfig, validChapSecrets);

    expect(report.isValid).toBe(false);
    expect(report.issues.find((i) => i.code === 'INVALID_ACCEPT_VALUE')).toBeDefined();
    expect(report.issues.find((i) => i.code === 'INVALID_IPPOOL_IN_PPP_SECTION')).toBeDefined();
  });

  // ---------------------------------------------------------------------------
  // 8. Détection de Chevauchement entre Adresses Statiques et Plage Dynamique
  // ---------------------------------------------------------------------------
  it('8. Détecte et bloque le chevauchement d\'une IP statique avec la passerelle ou la plage dynamique', () => {
    const collidingChapSecrets = `
"rtr-collision-gw"        *    "Secret1"    10.200.0.1
"rtr-collision-pool"      *    "Secret2"    10.200.100.50
`;

    const report = AccelPppConfigValidator.validate(validTikwifiConfig, collidingChapSecrets);

    expect(report.isValid).toBe(false);
    expect(report.issues.find((i) => i.code === 'STATIC_IP_COLLIDES_WITH_GATEWAY')).toBeDefined();
    expect(report.issues.find((i) => i.code === 'STATIC_IP_OVERLAPS_DYNAMIC_POOL')).toBeDefined();
  });

  // ---------------------------------------------------------------------------
  // 9. Détection de Suites TLS Incompatibles (GCM seul sans AES-CBC)
  // ---------------------------------------------------------------------------
  it('9. Détecte l\'incompatibilité si seules des suites GCM sont configurées (RouterOS 6.49.6 non supporté)', () => {
    const gcmOnlyConfig = validTikwifiConfig.replace(
      'ssl-ciphers=ECDHE-RSA-AES256-SHA384:ECDHE-RSA-AES256-SHA:ECDHE-RSA-AES128-SHA:AES256-SHA256:AES256-SHA:AES128-SHA:@SECLEVEL=1',
      'ssl-ciphers=ECDHE-RSA-AES256-GCM-SHA384:ECDHE-RSA-AES128-GCM-SHA256'
    );

    const report = AccelPppConfigValidator.validate(gcmOnlyConfig, validChapSecrets);

    expect(report.isValid).toBe(false);
    expect(report.issues.find((i) => i.code === 'NO_ROS6_COMPATIBLE_CIPHER')).toBeDefined();
  });

  // ---------------------------------------------------------------------------
  // 10. Avertissement sur l'Usage du Mot-Clé Générique HIGH
  // ---------------------------------------------------------------------------
  it('10. Émet un avertissement d\'ingénierie si le mot-clé permissif HIGH est inclus dans ssl-ciphers', () => {
    const highConfig = validTikwifiConfig.replace(
      'ssl-ciphers=ECDHE-RSA-AES256-SHA384:ECDHE-RSA-AES256-SHA:ECDHE-RSA-AES128-SHA:AES256-SHA256:AES256-SHA:AES128-SHA:@SECLEVEL=1',
      'ssl-ciphers=ECDHE-RSA-AES256-SHA384:AES256-SHA:HIGH:@SECLEVEL=1'
    );

    const report = AccelPppConfigValidator.validate(highConfig, validChapSecrets);

    const highIssue = report.issues.find((i) => i.code === 'TLS_CIPHER_WILDCARD_HIGH');
    expect(highIssue).toBeDefined();
    expect(highIssue?.severity).toBe('warning');
  });
});
