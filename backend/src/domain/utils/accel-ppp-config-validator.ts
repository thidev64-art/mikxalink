import crypto from 'node:crypto';

/**
 * Validateur strict de configuration ACCEL-PPP 1.12, chap-secrets et certificats TLS pour TikWiFi
 * 
 * Analyse et valide rigoureusement :
 * 1. Les directives officielles du manuel ACCEL-PPP 1.12 (sections, noms exacts, paramètres requis).
 * 2. L'attribution d'adresse passerelle gw-ip-address sous [ip-pool] ET sous [chap-secrets].
 * 3. L'association stricte entre le module ippool, la section [ip-pool] et la directive ip-pool sous [sstp].
 * 4. L'étanchéité et la non-collision entre passerelle (gw-ip-address), pool dynamique et adresses statiques chap-secrets.
 * 5. L'intersection cryptographique TLS avec le client MikroTik RouterOS 6.49.6 et OpenSSL 3.0.
 * 6. La validation cryptographique des certificats et clés privées (rejet ECDSA, adéquation clé/certificat).
 */

export interface AccelPppValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  section?: string;
  directive?: string;
  message: string;
}

export interface AccelPppValidationReport {
  isValid: boolean;
  issues: AccelPppValidationIssue[];
  details: {
    hasSstpModule: boolean;
    hasIpPoolModule: boolean;
    hasChapSecretsModule: boolean;
    sstpAcceptMode?: string;
    tlsProtocol?: string;
    linkedPoolName?: string;
    declaredPoolNames: string[];
    gatewayIpPool?: string;
    gatewayIpChapSecrets?: string;
    dynamicRanges: { start: string; end: string; poolName: string }[];
    staticChapIps: { username: string; ip: string }[];
    ros6CompatibleCipherFound: boolean;
    ros6PfsNoCompatible: boolean;
    ros6PfsYesCompatible: boolean;
    openSsl3SecLevelWarning: boolean;
  };
}

export interface TlsCertValidationReport {
  isValid: boolean;
  keyType: string;
  keySizeBits?: number;
  subject: string;
  issuer: string;
  validFrom: string;
  validTo: string;
  isKeyMatch: boolean;
  issues: AccelPppValidationIssue[];
}

export class AccelPppConfigValidator {
  /**
   * Convertit une chaîne IPv4 en entier 32 bits non signé.
   */
  public static ipToInt(ip: string): number {
    const parts = ip.trim().split('.').map(Number);
    if (parts.length !== 4 || parts.some((p) => isNaN(p) || p < 0 || p > 255)) {
      throw new Error(`Adresse IPv4 invalide : ${ip}`);
    }
    return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
  }

  /**
   * Valide conjointement un contenu accel-ppp.conf et un contenu chap-secrets.
   */
  public static validate(
    configContent: string,
    chapSecretsContent: string
  ): AccelPppValidationReport {
    const issues: AccelPppValidationIssue[] = [];

    const sections = this.parseIni(configContent);

    // 1. MODULES
    const modulesSection = sections['modules'] || [];
    const hasSstp = modulesSection.includes('sstp');
    const hasIpPool = modulesSection.includes('ippool');
    const hasChapSecrets = modulesSection.includes('chap-secrets');
    const hasCli = modulesSection.includes('cli');

    if (!hasSstp) {
      issues.push({
        severity: 'error',
        code: 'MISSING_SSTP_MODULE',
        section: 'modules',
        message: 'Le module "sstp" est absent de la section [modules]',
      });
    }
    if (!hasIpPool) {
      issues.push({
        severity: 'error',
        code: 'MISSING_IPPOOL_MODULE',
        section: 'modules',
        message: 'Le module "ippool" est absent de la section [modules]',
      });
    }
    if (!hasChapSecrets) {
      issues.push({
        severity: 'error',
        code: 'MISSING_CHAP_SECRETS_MODULE',
        section: 'modules',
        message: 'Le module "chap-secrets" est absent de la section [modules]',
      });
    }
    if (!hasCli) {
      issues.push({
        severity: 'warning',
        code: 'MISSING_CLI_MODULE',
        section: 'modules',
        message: 'Le module "cli" est absent de [modules] (nécessaire pour accel-cmd terminate)',
      });
    }

    // 2. SECTION [sstp]
    const sstpMap = this.getSectionMap(configContent, 'sstp');
    let sstpAcceptMode: string | undefined;
    let linkedPoolName: string | undefined;
    let tlsProtocol: string | undefined;
    let ros6CompatibleCipherFound = false;
    let ros6PfsNoCompatible = false;
    let ros6PfsYesCompatible = false;
    let openSsl3SecLevelWarning = false;

    if (!sstpMap) {
      issues.push({
        severity: 'error',
        code: 'MISSING_SSTP_SECTION',
        message: 'La section [sstp] est absente du fichier de configuration',
      });
    } else {
      sstpAcceptMode = sstpMap.get('accept');
      linkedPoolName = sstpMap.get('ip-pool');
      tlsProtocol = sstpMap.get('ssl-protocol');

      // Contrôle de accept=ssl
      if (!sstpAcceptMode) {
        issues.push({
          severity: 'error',
          code: 'MISSING_ACCEPT_DIRECTIVE',
          section: 'sstp',
          directive: 'accept',
          message: 'La directive "accept=ssl" est obligatoire sous [sstp] pour activer le chiffrement SSL/TLS',
        });
      } else if (sstpAcceptMode === 'all') {
        issues.push({
          severity: 'error',
          code: 'INVALID_ACCEPT_VALUE',
          section: 'sstp',
          directive: 'accept',
          message: '"accept=all" est une directive invalide sous [sstp]. La valeur requise est "accept=ssl"',
        });
      } else if (!sstpAcceptMode.includes('ssl')) {
        issues.push({
          severity: 'error',
          code: 'INVALID_ACCEPT_MODE',
          section: 'sstp',
          directive: 'accept',
          message: `Mode accept invalide "${sstpAcceptMode}". "accept=ssl" ou "accept=ssl,proxy" requis`,
        });
      }

      // Contrôle de ssl-protocol
      if (!tlsProtocol) {
        issues.push({
          severity: 'error',
          code: 'MISSING_SSL_PROTOCOL',
          section: 'sstp',
          directive: 'ssl-protocol',
          message: 'Directive "ssl-protocol" absente sous [sstp]',
        });
      } else if (!tlsProtocol.includes('tls1.2')) {
        issues.push({
          severity: 'error',
          code: 'INCOMPATIBLE_TLS_VERSION',
          section: 'sstp',
          directive: 'ssl-protocol',
          message: 'RouterOS 6.49.6 exige TLS 1.2. La valeur doit inclure "tls1.2"',
        });
      }

      // Contrôle de ssl-pemfile et ssl-keyfile (sans tiret)
      if (sstpMap.has('ssl-pem-file') || sstpMap.has('ssl-key-file')) {
        issues.push({
          severity: 'error',
          code: 'INVALID_CERT_DIRECTIVE_SYNTAX',
          section: 'sstp',
          message: 'Directives avec tiret détectées. Utiliser "ssl-pemfile" et "ssl-keyfile" selon le manuel officiel 1.12',
        });
      }

      // Contrôle des suites de chiffrement TLS
      const ciphers = sstpMap.get('ssl-ciphers') || '';
      const cipherTokens = ciphers.split(':').map((s) => s.trim()).filter(Boolean);

      // 1. Suites compatibles pfs=no sur RouterOS 6.49.6 (échange de clé RSA statique)
      const ros6PfsNoCiphers = ['AES256-SHA', 'AES128-SHA', 'AES256-SHA256', 'AES128-SHA256'];
      // 2. Suites compatibles pfs=yes ou pfs=required sur RouterOS 6.49.6 (échange de clé éphémère ECDHE/DHE avec SHA-1)
      const ros6PfsYesCiphers = [
        'ECDHE-RSA-AES256-SHA',
        'ECDHE-RSA-AES128-SHA',
        'DHE-RSA-AES256-SHA',
        'DHE-RSA-AES128-SHA',
      ];

      ros6PfsNoCompatible = ros6PfsNoCiphers.some((c) => cipherTokens.includes(c));
      ros6PfsYesCompatible = ros6PfsYesCiphers.some((c) => cipherTokens.includes(c));
      ros6CompatibleCipherFound = ros6PfsNoCompatible || ros6PfsYesCompatible;

      if (!ros6CompatibleCipherFound) {
        issues.push({
          severity: 'error',
          code: 'NO_ROS6_COMPATIBLE_CIPHER',
          section: 'sstp',
          directive: 'ssl-ciphers',
          message:
            'Aucune suite de chiffrement compatible RouterOS 6.49.6 (ni statique RSA comme AES256-SHA, ni PFS comme ECDHE-RSA-AES256-SHA) n\'est incluse dans ssl-ciphers. Les suites GCM seules provoqueront un échec handshake.',
        });
      } else {
        if (!ros6PfsNoCompatible) {
          issues.push({
            severity: 'warning',
            code: 'ROS6_STATIC_RSA_MISSING',
            section: 'sstp',
            directive: 'ssl-ciphers',
            message:
              'Aucune suite RSA statique (ex: AES256-SHA) n\'est configurée. Si le client RouterOS 6.49.6 est configuré avec pfs=no (valeur par défaut), la connexion échouera.',
          });
        }
        if (!ros6PfsYesCompatible) {
          issues.push({
            severity: 'warning',
            code: 'ROS6_PFS_CIPHER_MISSING',
            section: 'sstp',
            directive: 'ssl-ciphers',
            message:
              'Aucune suite ECDHE avec SHA-1 (ex: ECDHE-RSA-AES256-SHA) n\'est configurée. Si le client RouterOS 6.49.6 est configuré avec pfs=yes ou pfs=required, le handshake échouera ou rétrogradera en RSA statique sans Perfect Forward Secrecy.',
          });
        }
      }

      // Avertissement sur l'usage du mot-clé générique HIGH dans une liste restrictive
      if (ciphers.includes('HIGH')) {
        issues.push({
          severity: 'warning',
          code: 'TLS_CIPHER_WILDCARD_HIGH',
          section: 'sstp',
          directive: 'ssl-ciphers',
          message:
            'L\'utilisation du mot-clé générique "HIGH" élargit inutilement les suites acceptées. Une liste restrictive explicite (ex: ECDHE-RSA-AES256-SHA384:ECDHE-RSA-AES256-SHA:ECDHE-RSA-AES128-SHA:AES256-SHA256:AES256-SHA:AES128-SHA) est recommandée.',
        });
      }

      // OpenSSL 3.0 sur Debian 12 exige @SECLEVEL=1 pour autoriser les HMAC SHA-1
      const usesSha1 =
        ciphers.includes('AES256-SHA') ||
        ciphers.includes('AES128-SHA') ||
        ciphers.includes('ECDHE-RSA-AES256-SHA') ||
        ciphers.includes('ECDHE-RSA-AES128-SHA');

      if (usesSha1) {
        if (!ciphers.includes('@SECLEVEL=1') && !ciphers.includes('@SECLEVEL=0')) {
          openSsl3SecLevelWarning = true;
          issues.push({
            severity: 'warning',
            code: 'OPENSSL_3_SECLEVEL_REQUIRED',
            section: 'sstp',
            directive: 'ssl-ciphers',
            message:
              'OpenSSL 3.0 (Debian 12) bloque SHA-1 par défaut au SECLEVEL 2. Ajoutez ":@SECLEVEL=1" à ssl-ciphers pour garantir le handshake avec RouterOS 6.',
          });
        }
      }
    }

    // 3. SECTION [ppp]
    const pppMap = this.getSectionMap(configContent, 'ppp');
    if (pppMap) {
      if (pppMap.has('ippool') || pppMap.has('ip-pool')) {
        issues.push({
          severity: 'error',
          code: 'INVALID_IPPOOL_IN_PPP_SECTION',
          section: 'ppp',
          message:
            'La directive de pool ne doit PAS être placée sous [ppp]. Elle doit être déclarée sous [sstp] via "ip-pool=<nom>"',
        });
      }
    }

    // 4. SECTION [ip-pool]
    const ipPoolMap = this.getSectionMap(configContent, 'ip-pool');
    let gatewayIpPool: string | undefined;
    const declaredPoolNames: string[] = [];
    const dynamicRanges: { start: string; end: string; poolName: string }[] = [];

    if (!ipPoolMap) {
      issues.push({
        severity: 'error',
        code: 'MISSING_IP_POOL_SECTION',
        message: 'Section [ip-pool] absente du fichier de configuration',
      });
    } else {
      gatewayIpPool = ipPoolMap.get('gw-ip-address');
      if (!gatewayIpPool) {
        issues.push({
          severity: 'error',
          code: 'MISSING_GW_IP_ADDRESS_IN_IP_POOL',
          section: 'ip-pool',
          directive: 'gw-ip-address',
          message: 'La directive "gw-ip-address" doit être définie dans [ip-pool] pour fournir l\'IP locale au pool',
        });
      }

      // Analyse des lignes de plage d'adresses (ex: 10.200.100.1-254,name=sstp-dynamic-pool)
      const rawLines = this.getSectionRawLines(configContent, 'ip-pool');
      for (const line of rawLines) {
        if (line.includes('gw-ip-address') || line.includes('attr=') || line.trim() === '') continue;

        const nameMatch = line.match(/name=([a-zA-Z0-9_-]+)/);
        const poolName = nameMatch ? nameMatch[1] : 'default';
        declaredPoolNames.push(poolName);

        const rangeMatch = line.match(/^([0-9.]+)-([0-9.]+)/);
        if (rangeMatch) {
          const startIp = rangeMatch[1];
          let endIp = rangeMatch[2];
          if (!endIp.includes('.')) {
            const prefix = startIp.slice(0, startIp.lastIndexOf('.') + 1);
            endIp = prefix + endIp;
          }
          dynamicRanges.push({ start: startIp, end: endIp, poolName });
        }
      }
    }

    // 5. SECTION [chap-secrets]
    const chapSecretsSectionMap = this.getSectionMap(configContent, 'chap-secrets');
    let gatewayIpChapSecrets: string | undefined;

    if (!chapSecretsSectionMap) {
      issues.push({
        severity: 'error',
        code: 'MISSING_CHAP_SECRETS_SECTION',
        message: 'Section [chap-secrets] absente du fichier de configuration',
      });
    } else {
      gatewayIpChapSecrets = chapSecretsSectionMap.get('gw-ip-address');
      if (!gatewayIpChapSecrets) {
        issues.push({
          severity: 'error',
          code: 'MISSING_GW_IP_ADDRESS_IN_CHAP_SECRETS',
          section: 'chap-secrets',
          directive: 'gw-ip-address',
          message:
            'La directive "gw-ip-address" doit être définie sous [chap-secrets] pour fournir l\'IP locale de passerelle aux routeurs authentifiés statiquement',
        });
      } else if (gatewayIpPool && gatewayIpChapSecrets !== gatewayIpPool) {
        issues.push({
          severity: 'error',
          code: 'GATEWAY_IP_MISMATCH_BETWEEN_SECTIONS',
          message: `Incohérence : gw-ip-address sous [chap-secrets] (${gatewayIpChapSecrets}) est différente de celle sous [ip-pool] (${gatewayIpPool}). Les deux sections doivent utiliser la même passerelle.`,
        });
      }
    }

    // Vérification que le pool lié dans [sstp] existe dans [ip-pool]
    if (linkedPoolName && !declaredPoolNames.includes(linkedPoolName)) {
      issues.push({
        severity: 'error',
        code: 'LINKED_POOL_NOT_DECLARED',
        section: 'sstp',
        directive: 'ip-pool',
        message: `Le pool "${linkedPoolName}" référencé sous [sstp] n'est pas déclaré dans [ip-pool]`,
      });
    }

    // 6. ANALYSE DU FICHIER chap-secrets ET CONTRÔLE DE NON-CHEVAUCHEMENT
    const staticChapIps: { username: string; ip: string }[] = [];
    const seenIps = new Set<string>();

    const effectiveGatewayIp = gatewayIpChapSecrets || gatewayIpPool;

    const chapLines = chapSecretsContent.split('\n');
    for (let lineNum = 0; lineNum < chapLines.length; lineNum++) {
      const line = chapLines[lineNum].trim();
      if (!line || line.startsWith('#')) continue;

      // Format: <client> <server> <secret> <ip_addresses>
      const tokens = line.split(/\s+/);
      if (tokens.length < 4) continue;

      const username = tokens[0].replace(/"/g, '');
      const serverField = tokens[1].replace(/"/g, '');
      const ip = tokens[3].replace(/"/g, '');

      // Vérification du second champ (doit être * en standard)
      if (serverField !== '*') {
        issues.push({
          severity: 'warning',
          code: 'CHAP_SECRETS_SERVER_FIELD_NOT_WILDCARD',
          message: `Entrée "${username}" dans chap-secrets utilise server="${serverField}". L'étoile "*" est recommandée pour éviter tout échec d'authentification.`,
        });
      }

      if (ip && ip !== '*' && ip !== '-') {
        staticChapIps.push({ username, ip });

        // A. Vérification de doublon d'IP dans chap-secrets
        if (seenIps.has(ip)) {
          issues.push({
            severity: 'error',
            code: 'DUPLICATE_STATIC_IP',
            message: `L'adresse IP fixe ${ip} est attribuée en doublon dans chap-secrets (utilisateur "${username}")`,
          });
        }
        seenIps.add(ip);

        // B. Vérification de collision avec l'adresse passerelle
        if (effectiveGatewayIp && ip === effectiveGatewayIp) {
          issues.push({
            severity: 'error',
            code: 'STATIC_IP_COLLIDES_WITH_GATEWAY',
            message: `L'adresse statique ${ip} de "${username}" est identique à l'adresse gw-ip-address (${effectiveGatewayIp})`,
          });
        }

        // C. Vérification de collision avec les plages dynamiques du pool
        try {
          const ipNum = this.ipToInt(ip);
          for (const range of dynamicRanges) {
            const startNum = this.ipToInt(range.start);
            const endNum = this.ipToInt(range.end);
            if (ipNum >= startNum && ipNum <= endNum) {
              issues.push({
                severity: 'error',
                code: 'STATIC_IP_OVERLAPS_DYNAMIC_POOL',
                message: `L'adresse statique ${ip} de "${username}" se trouve dans la plage dynamique du pool "${range.poolName}" (${range.start}-${range.end}). Risque de conflit d'IP.`,
              });
            }
          }
        } catch {
          issues.push({
            severity: 'error',
            code: 'INVALID_IP_FORMAT_IN_CHAP_SECRETS',
            message: `Format d'adresse IP invalide "${ip}" pour l'utilisateur "${username}" dans chap-secrets`,
          });
        }
      }
    }

    const isValid = issues.every((i) => i.severity !== 'error');

    return {
      isValid,
      issues,
      details: {
        hasSstpModule: hasSstp,
        hasIpPoolModule: hasIpPool,
        hasChapSecretsModule: hasChapSecrets,
        sstpAcceptMode,
        tlsProtocol,
        linkedPoolName,
        declaredPoolNames,
        gatewayIpPool,
        gatewayIpChapSecrets,
        dynamicRanges,
        staticChapIps,
        ros6CompatibleCipherFound,
        ros6PfsNoCompatible,
        ros6PfsYesCompatible,
        openSsl3SecLevelWarning,
      },
    };
  }

  /**
   * Valide la compatibilité cryptographique d'un certificat TLS et de sa clé privée.
   */
  public static validateTlsCertificateAndKey(
    certPem: string,
    keyPem: string,
    options: { requiredKeyType?: 'rsa' | 'ec'; minRsaBits?: number } = {
      requiredKeyType: 'rsa',
      minRsaBits: 2048,
    }
  ): TlsCertValidationReport {
    const issues: AccelPppValidationIssue[] = [];
    let x509: crypto.X509Certificate;

    try {
      x509 = new crypto.X509Certificate(certPem);
    } catch (err: any) {
      return {
        isValid: false,
        keyType: 'unknown',
        subject: '',
        issuer: '',
        validFrom: '',
        validTo: '',
        isKeyMatch: false,
        issues: [
          {
            severity: 'error',
            code: 'INVALID_CERTIFICATE_PEM',
            message: `Impossible de parser le certificat X.509 : ${err.message}`,
          },
        ],
      };
    }

    const keyType = x509.publicKey.asymmetricKeyType || 'unknown';
    const requiredType = options.requiredKeyType || 'rsa';

    // 1. Contrôle du type de clé publique (RSA obligatoire pour AES256-SHA)
    if (requiredType === 'rsa' && keyType !== 'rsa') {
      issues.push({
        severity: 'error',
        code: 'CERTIFICATE_KEY_TYPE_INCOMPATIBLE',
        message: `Le certificat serveur utilise une clé de type "${keyType}" (ECDSA/courbe elliptique). RouterOS 6.49.6 exige une clé RSA pour négocier la suite AES256-SHA (TLS_RSA_WITH_AES_256_CBC_SHA).`,
      });
    }

    // 2. Contrôle de la correspondance cryptographique Certificat <-> Clé Privée
    let isKeyMatch = false;
    try {
      const testBuffer = Buffer.from('TikWiFi-Cryptographic-Keypair-Verification-Payload', 'utf8');

      // Signature avec la clé privée
      const signer = crypto.createSign('SHA256');
      signer.update(testBuffer);
      signer.end();
      const signature = signer.sign(keyPem);

      // Vérification avec la clé publique du certificat
      const verifier = crypto.createVerify('SHA256');
      verifier.update(testBuffer);
      verifier.end();
      isKeyMatch = verifier.verify(certPem, signature);

      if (!isKeyMatch) {
        issues.push({
          severity: 'error',
          code: 'CERTIFICATE_KEY_MISMATCH',
          message: 'La clé privée fournie ne correspond pas au certificat serveur (échec de vérification cryptographique de signature).',
        });
      }
    } catch (err: any) {
      isKeyMatch = false;
      issues.push({
        severity: 'error',
        code: 'CERTIFICATE_KEY_MISMATCH',
        message: `Erreur lors du test de correspondance entre clé privée et certificat : ${err.message}`,
      });
    }

    const isValid = issues.every((i) => i.severity !== 'error');

    return {
      isValid,
      keyType,
      subject: x509.subject,
      issuer: x509.issuer,
      validFrom: x509.validFrom,
      validTo: x509.validTo,
      isKeyMatch,
      issues,
    };
  }

  private static parseIni(content: string): Record<string, string[]> {
    const sections: Record<string, string[]> = {};
    let currentSection = '';

    for (const rawLine of content.split('\n')) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;

      const secMatch = line.match(/^\[([a-zA-Z0-9_-]+)\]$/);
      if (secMatch) {
        currentSection = secMatch[1];
        if (!sections[currentSection]) {
          sections[currentSection] = [];
        }
      } else if (currentSection) {
        sections[currentSection].push(line);
      }
    }
    return sections;
  }

  private static getSectionMap(content: string, sectionName: string): Map<string, string> | null {
    const lines = this.getSectionRawLines(content, sectionName);
    if (!lines) return null;

    const map = new Map<string, string>();
    for (const line of lines) {
      const eqIdx = line.indexOf('=');
      if (eqIdx !== -1) {
        const key = line.slice(0, eqIdx).trim();
        const val = line.slice(eqIdx + 1).trim();
        map.set(key, val);
      }
    }
    return map;
  }

  private static getSectionRawLines(content: string, sectionName: string): string[] {
    const lines: string[] = [];
    let inside = false;

    for (const rawLine of content.split('\n')) {
      const line = rawLine.trim();
      if (line.startsWith(`[${sectionName}]`)) {
        inside = true;
        continue;
      }
      if (inside) {
        if (line.startsWith('[') && line.endsWith(']')) {
          break; // Fin de la section
        }
        if (line && !line.startsWith('#')) {
          lines.push(line);
        }
      }
    }
    return lines;
  }
}
