import crypto from 'node:crypto';
import { RouterOSVersion, RouterOnboardingScriptsBundleDto } from '../domain/types';

export const MIKSALINK_MANAGED_TAG = 'miksalink:managed';
export const MIKSALINK_VPN_GATEWAY_IP = '10.200.0.1';
export const MIKSALINK_SSTP_INTERFACE_NAME = 'miksalink-sstp';
export const MIKSALINK_API_GROUP_NAME = 'miksalink-service';
export const MIKSALINK_API_USERNAME = 'miksalink-ops';
export const MIKSALINK_SSTP_CA_FILENAME = 'miksalink-sstp-ca.pem';

export interface BuildRouterBootstrapScriptsInput {
  routerId: string;
  routerName: string;
  vpnUsername: string;
  provisionalPppSecret: string;
  provisionalApiPassword: string;
  apiUsername?: string;
  apiPort?: number;
  sstpServerHost: string;
  sstpServerPort?: number;
  verifyServerCertificate?: boolean;
  /** Certificat CA RACINE PUBLIC uniquement (jamais de clé privée !) */
  sstpPublicCaCertPem?: string | null;
  targetRosVersion: RouterOSVersion | 'auto';
  quickFetchUrl: string;
  expiresAtIso: string;
  maxFetches: number;
}

/**
 * Échappe une chaîne pour une insertion sûre dans un littéral entre guillemets RouterOS.
 * Rejette tout retour à la ligne ou caractère de contrôle (anti-injection RouterOS).
 */
export function escapeRouterOSString(value: string): string {
  if (/[\r\n\0]/.test(value)) {
    throw new Error('Caractère de contrôle interdit dans un paramètre RouterOS');
  }
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$');
}

function sanitizeCommentLabel(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 48) || 'router';
}

/**
 * Encapsule une commande propre à une branche RouterOS (v6 ou v7) pour qu'elle ne soit analysée
 * qu'à l'exécution. RouterOS valide la syntaxe de tout le bloc avant de l'exécuter : sans cela,
 * une commande v7 (ex. `/system ntp client servers`) fait échouer le script entier sur un v6,
 * même placée dans une branche `:if` jamais exécutée — et inversement.
 */
function runtimeParsed(command: string, indent: string): string[] {
  return [
    `${indent}:local miksaCmd [:parse "${escapeRouterOSString(command)}"]`,
    `${indent}$miksaCmd`,
  ];
}

/**
 * Empreinte SHA-256 du certificat telle que RouterOS l'expose dans `/certificate fingerprint`
 * (hexadécimal minuscule sans séparateur). Sert à l'idempotence exacte de l'import de la CA.
 */
function computeRouterOsCertFingerprint(pem: string): string {
  const cert = new crypto.X509Certificate(pem);
  return cert.fingerprint256.replace(/:/g, '').toLowerCase();
}

function buildPublicCaInstallBlock(
  sstpPublicCaCertPem: string | null | undefined,
  verifyCert: boolean
): string[] {
  if (!verifyCert) {
    return [
      ':log info "[Mikxalink] Vérification certificat SSTP désactivée par configuration serveur."',
    ];
  }

  const trimmedPem = (sstpPublicCaCertPem || '').trim();
  if (trimmedPem) {
    // Garde-fou absolu : ne JAMAIS embarquer une clé privée dans un script RouterOS !
    if (/PRIVATE KEY/i.test(trimmedPem)) {
      throw new Error(
        'Sécurité critique : une clé privée ne doit jamais être injectée dans SSTP_PUBLIC_CA_CERT'
      );
    }
    if (!trimmedPem.includes('-----BEGIN CERTIFICATE-----')) {
      throw new Error('SSTP_PUBLIC_CA_CERT doit être un certificat public PEM valide');
    }

    const escapedLines = trimmedPem
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .join('\\r\\n');

    let fingerprint: string;
    try {
      fingerprint = computeRouterOsCertFingerprint(trimmedPem);
    } catch {
      throw new Error('SSTP_PUBLIC_CA_CERT doit être un certificat public PEM valide');
    }

    // `/file print file=X` crée en réalité « X.txt » (v6 et v7) : on retrouve donc le fichier par motif.
    const caFileStem = MIKSALINK_SSTP_CA_FILENAME.replace('.pem', '');
    const caFileFind = `[/file find where name~"${caFileStem}"]`;

    return [
      ':put "==> [2/6] Installation idempotente du certificat CA public Mikxalink..."',
      ':do {',
      `  :if ([:len [/certificate find where fingerprint="${fingerprint}"]] = 0) do={`,
      `    :do { /file remove ${caFileFind} } on-error={}`,
      `    /file print file="${caFileStem}"`,
      '    :delay 2s',
      `    /file set ${caFileFind} contents="${escapedLines}\\r\\n"`,
      '    :delay 1s',
      `    /certificate import file-name=[/file get [:pick ${caFileFind} 0] name] passphrase=""`,
      '    :delay 1s',
      `    :do { /file remove ${caFileFind} } on-error={}`,
      '    :put "    [OK] Certificat CA public importé."',
      '  } else={',
      '    :put "    [OK] Certificat CA déjà présent."',
      '  }',
      '} on-error={',
      '  :put "    [ATTENTION] Import du certificat CA incomplet : vérifiez la mémoire disponible et l horloge du routeur."',
      '  :log warning "[Mikxalink] Échec partiel de l import du certificat CA SSTP"',
      '}',
    ];
  }

  // Sans CA personnalisée fournie : vérifier la présence d'ISRG Root X1 (Let's Encrypt) pour ROS v6 & v7
  return [
    ':put "==> [2/6] Vérification du certificat racine Let\'s Encrypt (ISRG Root X1)..."',
    ':do {',
    '  :if ([:len [/certificate find where common-name~"ISRG Root X1" or name~"isrgrootx1"]] = 0) do={',
    '    :do {',
    '      /tool fetch url="https://letsencrypt.org/certs/isrgrootx1.pem" mode=https check-certificate=no dst-path="miksalink-isrgrootx1.pem"',
    '      :delay 2s',
    '      /certificate import file-name="miksalink-isrgrootx1.pem" passphrase=""',
    '      :delay 1s',
    '      /file remove [find name="miksalink-isrgrootx1.pem"]',
    '      :put "    [OK] Certificat racine ISRG Root X1 importé."',
    '    } on-error={',
    '      :put "    [INFO] Téléchargement auto ISRG Root X1 ignoré (peut déjà être intégré au système sous RouterOS v7)."',
    '    }',
    '  } else={',
    '    :put "    [OK] Certificat racine ISRG Root X1 déjà présent."',
    '  }',
    '} on-error={',
    '  :log warning "[Mikxalink] Vérification certificat racine non bloquante"',
    '}',
  ];
}

// Client SNTP intégré de RouterOS v6 : pas de paramètre `mode` (rejeté sur 6.49.6, validé sur THIBDEV).
const V6_NTP_SNTP_CMD =
  '/system ntp client set enabled=yes primary-ntp=162.159.200.1 secondary-ntp=162.159.200.123';
// Variante v6 avec le paquet « ntp » optionnel installé (paramètre `servers`).
const V6_NTP_PACKAGE_CMD =
  '/system ntp client set enabled=yes servers=162.159.200.1,162.159.200.123';
const V7_NTP_CMD =
  '/system ntp client set enabled=yes; :if ([:len [/system ntp client servers find where address=162.159.200.1]] = 0) do={ /system ntp client servers add address=162.159.200.1 }; :if ([:len [/system ntp client servers find where address=162.159.200.123]] = 0) do={ /system ntp client servers add address=162.159.200.123 }';

function buildV6NtpLines(indent: string): string[] {
  return [
    `${indent}:do {`,
    ...runtimeParsed(V6_NTP_SNTP_CMD, `${indent}  `),
    `${indent}} on-error={`,
    ...runtimeParsed(V6_NTP_PACKAGE_CMD, `${indent}  `),
    `${indent}}`,
  ];
}

function buildNtpBlock(targetRosVersion: RouterOSVersion | 'auto'): string[] {
  // NTP est utile mais non bloquant : toutes les variantes sont analysées à l'exécution
  // pour qu'une syntaxe absente sur une version précise ne casse jamais le reste du script.
  const lines: string[] = [
    ':put "==> [1/6] Synchronisation horaire (requis pour TLS, non destructif)..."',
    ':do { /ip cloud set update-time=yes } on-error={}',
    ':do {',
  ];

  if (targetRosVersion === 'v6') {
    lines.push(...buildV6NtpLines('  '));
  } else if (targetRosVersion === 'v7') {
    lines.push(...runtimeParsed(V7_NTP_CMD, '  '));
  } else {
    // Mode auto : détection directe de la branche RouterOS sur l'équipement (6.x vs 7.x)
    lines.push(
      '  :local rosMajor [:pick [/system resource get version] 0 1]',
      '  :if ($rosMajor = "6") do={',
      ...buildV6NtpLines('    '),
      '  } else={',
      ...runtimeParsed(V7_NTP_CMD, '    '),
      '  }'
    );
  }

  lines.push(
    '  :put "    [OK] Synchronisation horaire configurée."',
    '} on-error={',
    '  :put "    [ATTENTION] Impossible de régler le client NTP automatiquement (vérifiez /system clock print)."',
    '}'
  );
  return lines;
}

function buildSstpBlock(params: {
  routerIdTag: string;
  sstpServerHost: string;
  sstpServerPort: number;
  vpnUsername: string;
  provisionalPppSecret: string;
  verifyServerCertificate: boolean;
  targetRosVersion: RouterOSVersion | 'auto';
}): string[] {
  const host = escapeRouterOSString(params.sstpServerHost);
  const user = escapeRouterOSString(params.vpnUsername);
  const pass = escapeRouterOSString(params.provisionalPppSecret);
  const verifyFlag = params.verifyServerCertificate ? 'yes' : 'no';
  const comment = `${MIKSALINK_MANAGED_TAG}:${params.routerIdTag}:sstp`;

  // Paramètres alignés sur la configuration réellement validée sur THIBDEV (RouterOS 6.49.6) :
  // `ciphers` n'existe pas en v6 (la commande entière serait rejetée) et pfs reste par défaut.
  // En v7, `ciphers` est accepté : aes256-sha garantit la compatibilité avec la liste ACCEL-PPP.
  const makeAddCmd = (versionSpecificArgs: string) =>
    `/interface sstp-client add name=${MIKSALINK_SSTP_INTERFACE_NAME} connect-to="${host}:${params.sstpServerPort}" user="${user}" password="${pass}" profile=default add-default-route=no verify-server-certificate=${verifyFlag} verify-server-address-from-certificate=${verifyFlag} ${versionSpecificArgs} keepalive-timeout=20 disabled=no comment="${comment}"`;
  // keepalive-timeout : nombre de secondes SANS unité (« 20s » est rejeté par RouterOS 6.49.6).
  const V6_ARGS = 'authentication=mschap2';
  const V7_ARGS = 'authentication=mschap2 ciphers=aes256-gcm-sha384,aes256-sha';

  const lines: string[] = [
    ':put "==> [4/6] Création idempotente du tunnel SSTP sortant (sans route par défaut)..."',
    ':do {',
    `  /interface sstp-client remove [find name=${MIKSALINK_SSTP_INTERFACE_NAME}]`,
    `  /interface sstp-client remove [find comment~"${MIKSALINK_MANAGED_TAG}"]`,
  ];

  // Création analysée à l'exécution dans tous les modes : une erreur de syntaxe devient une
  // erreur interceptée (message [ERREUR] clair) au lieu de casser le bloc collé dans le terminal.
  if (params.targetRosVersion === 'v6') {
    lines.push(...runtimeParsed(makeAddCmd(V6_ARGS), '  '));
  } else if (params.targetRosVersion === 'v7') {
    lines.push(...runtimeParsed(makeAddCmd(V7_ARGS), '  '));
  } else {
    lines.push(
      '  :local rosMajor [:pick [/system resource get version] 0 1]',
      '  :if ($rosMajor = "6") do={',
      ...runtimeParsed(makeAddCmd(V6_ARGS), '    '),
      '  } else={',
      ...runtimeParsed(makeAddCmd(V7_ARGS), '    '),
      '  }'
    );
  }

  // Preuve réelle : l'interface doit exister, sinon on bascule dans on-error.
  lines.push(
    `  :if ([:len [/interface sstp-client find where name=${MIKSALINK_SSTP_INTERFACE_NAME}]] = 0) do={ :error "interface SSTP absente" }`
  );

  lines.push(
    '  :put "    [OK] Tunnel SSTP configuré (add-default-route=no, trafic Internet préservé)."',
    '} on-error={',
    '  :put "    [ERREUR] Échec de création du client SSTP : vérifiez que le paquet PPP/SSTP est actif."',
    '  :log error "[Mikxalink] Échec création interface SSTP"',
    '}'
  );
  return lines;
}

/**
 * Construit le script de désinstallation chirurgicale limité exclusivement aux ressources Mikxalink.
 */
export function buildRouterRollbackScript(routerId: string): string {
  const safeId = sanitizeCommentLabel(routerId);
  return [
    `# ==============================================================================`,
    `# Mikxalink — Procédure de retour arrière / désinstallation (${safeId})`,
    `# Supprime UNIQUEMENT les ressources créées par Mikxalink (commentaire miksalink:managed).`,
    `# Ne modifie aucune autre interface, route, compte admin ou règle client.`,
    `# ==============================================================================`,
    `:put "==> Suppression sécurisée des ressources Mikxalink..."`,
    `:do { /interface sstp-client remove [find name=${MIKSALINK_SSTP_INTERFACE_NAME}] } on-error={}`,
    `:do { /interface sstp-client remove [find comment~"${MIKSALINK_MANAGED_TAG}"] } on-error={}`,
    `:do { /ip firewall filter remove [find comment~"${MIKSALINK_MANAGED_TAG}"] } on-error={}`,
    `:do { /user remove [find name=${MIKSALINK_API_USERNAME} comment~"${MIKSALINK_MANAGED_TAG}"] } on-error={}`,
    `:do { /user group remove [find name=${MIKSALINK_API_GROUP_NAME} comment~"${MIKSALINK_MANAGED_TAG}"] } on-error={}`,
    `:do { /ip hotspot walled-garden remove [find comment~"tikwifi:managed:|${MIKSALINK_MANAGED_TAG}"] } on-error={}`,
    `:do { /ip hotspot walled-garden ip remove [find comment~"tikwifi:managed:|${MIKSALINK_MANAGED_TAG}"] } on-error={}`,
    `:put "==> Retour arrière Mikxalink terminé sans toucher à vos configurations locales."`,
  ].join('\n');
}

/**
 * Construit l'ensemble des scripts d'enrôlement personnalisés RouterOS v6 / v7 pour un routeur.
 * - Zéro secret permanent : les identifiants inclus sont strictement provisoires et automatiquement
 *   rotés vers des mots de passe 256 bits dès la première connexion confirmée du backend.
 * - Idempotent : réexécutable plusieurs fois sans créer de doublons.
 * - Non destructif : préserve le LAN, Winbox, le compte admin local, les bridges, DHCP et routes WAN.
 */
export function buildRouterBootstrapScripts(
  input: BuildRouterBootstrapScriptsInput
): RouterOnboardingScriptsBundleDto {
  const routerIdTag = sanitizeCommentLabel(input.routerId);
  const apiUsername = escapeRouterOSString(input.apiUsername || MIKSALINK_API_USERNAME);
  const apiPassword = escapeRouterOSString(input.provisionalApiPassword);
  const apiPort = input.apiPort ?? 8728;
  const sstpServerPort = input.sstpServerPort ?? 443;
  const verifyServerCertificate = input.verifyServerCertificate !== false;
  const targetRosVersion = input.targetRosVersion || 'auto';
  const safeName = escapeRouterOSString(input.routerName);
  const safeFetchUrl = escapeRouterOSString(input.quickFetchUrl);

  const quickFetchCommand = [
    `:do { /file remove [find name="miksalink-init.rsc"] } on-error={}`,
    `/tool fetch url="${safeFetchUrl}" mode=https dst-path="miksalink-init.rsc"`,
    `:delay 2s`,
    `/import file-name="miksalink-init.rsc"`,
    `:do { /file remove [find name="miksalink-init.rsc"] } on-error={}`,
  ].join('; ');

  const scriptLines: string[] = [
    `# ==============================================================================`,
    `# Mikxalink — Script d'initialisation sécurisé (${routerIdTag})`,
    `# Routeur : ${safeName} | Cible RouterOS : ${targetRosVersion.toUpperCase()}`,
    `# Validité des identifiants provisoires : ${input.expiresAtIso}`,
    `# Sécurité : identifiants éphémères automatiquement remplacés après connexion.`,
    `# ==============================================================================`,
    '',
    ...buildNtpBlock(targetRosVersion),
    '',
    ...buildPublicCaInstallBlock(input.sstpPublicCaCertPem, verifyServerCertificate),
    '',
    ':put "==> [3/6] Création idempotente du compte API restreint (accès local préservé)..."',
    ':do {',
    `  :if ([:len [/user group find where name=${MIKSALINK_API_GROUP_NAME}]] = 0) do={`,
    `    /user group add name=${MIKSALINK_API_GROUP_NAME} policy=api,read,write,password,ftp comment="${MIKSALINK_MANAGED_TAG}:${routerIdTag}:group"`,
    '  } else={',
    `    /user group set [find name=${MIKSALINK_API_GROUP_NAME}] policy=api,read,write,password,ftp comment="${MIKSALINK_MANAGED_TAG}:${routerIdTag}:group"`,
    '  }',
    `  :if ([:len [/user find where name="${apiUsername}"]] = 0) do={`,
    `    /user add name="${apiUsername}" group=${MIKSALINK_API_GROUP_NAME} address=${MIKSALINK_VPN_GATEWAY_IP}/32 password="${apiPassword}" comment="${MIKSALINK_MANAGED_TAG}:${routerIdTag}:api-user"`,
    '  } else={',
    `    /user set [find name="${apiUsername}"] group=${MIKSALINK_API_GROUP_NAME} address=${MIKSALINK_VPN_GATEWAY_IP}/32 password="${apiPassword}" disabled=no comment="${MIKSALINK_MANAGED_TAG}:${routerIdTag}:api-user"`,
    '  }',
    '  :put "    [OK] Compte API opérationnel configuré (compte admin local intact)."',
    '} on-error={',
    '  :put "    [ERREUR] Droits insuffisants pour créer le compte API Mikxalink (exécutez depuis un compte admin Winbox)."',
    '  :log error "[Mikxalink] Échec création compte API"',
    '}',
    '',
    // Le tunnel doit exister AVANT les règles pare-feu : RouterOS refuse une règle
    // `in-interface=miksalink-sstp` tant que cette interface n'existe pas.
    ...buildSstpBlock({
      routerIdTag,
      sstpServerHost: input.sstpServerHost,
      sstpServerPort,
      vpnUsername: input.vpnUsername,
      provisionalPppSecret: input.provisionalPppSecret,
      verifyServerCertificate,
      targetRosVersion,
    }),
    '',
    ':put "==> [5/6] Restriction de l API RouterOS au tunnel VPN (Winbox/LAN préservés)..."',
    ':do {',
    `  /ip service set api disabled=no port=${apiPort}`,
    `  :local curAddr [/ip service get api address]`,
    `  :if ([:len $curAddr] = 0) do={`,
    `    /ip service set api address=${MIKSALINK_VPN_GATEWAY_IP}/32`,
    `  } else={`,
    `    :if ([:find [:tostr $curAddr] "${MIKSALINK_VPN_GATEWAY_IP}"] = nil) do={`,
    `      /ip service set api address=($curAddr, ${MIKSALINK_VPN_GATEWAY_IP}/32)`,
    `    }`,
    `  }`,
    `  /ip firewall filter remove [find comment~"${MIKSALINK_MANAGED_TAG}:.*:api-"]`,
    // Insertion en tête par identifiant interne : un numéro (place-before=0) n'est valide
    // qu'après un `print` dans la même session et échoue sinon dans un script collé.
    `  :if ([:len [/ip firewall filter find]] > 0) do={`,
    `    :local miksaFirstRule [:pick [/ip firewall filter find] 0]`,
    `    /ip firewall filter add chain=input in-interface=${MIKSALINK_SSTP_INTERFACE_NAME} protocol=tcp dst-port=${apiPort} src-address=${MIKSALINK_VPN_GATEWAY_IP} action=accept place-before=$miksaFirstRule comment="${MIKSALINK_MANAGED_TAG}:${routerIdTag}:api-allow"`,
    `    /ip firewall filter add chain=input in-interface=!${MIKSALINK_SSTP_INTERFACE_NAME} protocol=tcp dst-port=${apiPort} action=drop place-before=$miksaFirstRule comment="${MIKSALINK_MANAGED_TAG}:${routerIdTag}:api-drop"`,
    `  } else={`,
    `    /ip firewall filter add chain=input in-interface=${MIKSALINK_SSTP_INTERFACE_NAME} protocol=tcp dst-port=${apiPort} src-address=${MIKSALINK_VPN_GATEWAY_IP} action=accept comment="${MIKSALINK_MANAGED_TAG}:${routerIdTag}:api-allow"`,
    `    /ip firewall filter add chain=input in-interface=!${MIKSALINK_SSTP_INTERFACE_NAME} protocol=tcp dst-port=${apiPort} action=drop comment="${MIKSALINK_MANAGED_TAG}:${routerIdTag}:api-drop"`,
    `  }`,
    '  :put "    [OK] Port API sécurisé sur le tunnel VPN (Winbox 8291 et LAN intacts)."',
    '} on-error={',
    '  :put "    [ERREUR] Échec de sécurisation du service API / pare-feu."',
    '  :log error "[Mikxalink] Échec sécurisation API"',
    '}',
    // Transfert des fichiers du portail : l'API RouterOS v6 ne lit/écrit pas les fichiers > 4095 octets.
    // Le relais du VPS utilise FTP à l'intérieur du tunnel ; FTP n'est ouvert qu'à l'adresse du VPS.
    ':do {',
    '  :if ([/ip service get ftp disabled] = true) do={',
    `    /ip service set ftp disabled=no address=${MIKSALINK_VPN_GATEWAY_IP}/32`,
    '  } else={',
    '    :local ftpAddr [/ip service get ftp address]',
    '    :if ([:len $ftpAddr] > 0) do={',
    `      :if ([:find [:tostr $ftpAddr] "${MIKSALINK_VPN_GATEWAY_IP}"] = nil) do={`,
    `        /ip service set ftp address=($ftpAddr, ${MIKSALINK_VPN_GATEWAY_IP}/32)`,
    '      }',
    '    }',
    '  }',
    `  :local miksaFtpFirst [:pick [/ip firewall filter find] 0]`,
    `  :if ([:len $miksaFtpFirst] > 0) do={`,
    `    /ip firewall filter add chain=input in-interface=${MIKSALINK_SSTP_INTERFACE_NAME} src-address=${MIKSALINK_VPN_GATEWAY_IP} protocol=tcp action=accept place-before=$miksaFtpFirst comment="${MIKSALINK_MANAGED_TAG}:${routerIdTag}:api-ftp-allow"`,
    '  } else={',
    `    /ip firewall filter add chain=input in-interface=${MIKSALINK_SSTP_INTERFACE_NAME} src-address=${MIKSALINK_VPN_GATEWAY_IP} protocol=tcp action=accept comment="${MIKSALINK_MANAGED_TAG}:${routerIdTag}:api-ftp-allow"`,
    '  }',
    '  :put "    [OK] Transfert des fichiers du portail autorisé depuis le VPS uniquement (FTP dans le tunnel)."',
    '} on-error={',
    '  :put "    [ATTENTION] FTP non configuré : la récupération/publication de gros fichiers du portail sera limitée."',
    '}',
    '',
    ':put "==> [6/6] Contrôle de démarrage du tunnel sécurisé..."',
    ':delay 3s',
    ':do {',
    `  :if ([/interface sstp-client get [find name=${MIKSALINK_SSTP_INTERFACE_NAME}] running] = true) do={`,
    '    :put "    [OK] Tunnel sécurisé actif ! Retournez dans Mikxalink pour suivre la finalisation."',
    '  } else={',
    '    :put "    [INFO] Tunnel en cours de négociation... Vérifiez que le routeur a accès à Internet (TCP 443) et que l horloge est à l heure (/system clock print)."',
    '  }',
    '} on-error={',
    '  :put "    [INFO] Vérification immédiate ignorée : retournez dans Mikxalink pour vérifier la détection."',
    '}',
  ];

  const precautions = [
    'Connectez-vous au MikroTik avec un compte administrateur dans Winbox, puis ouvrez New Terminal.',
    'Assurez-vous que le routeur dispose déjà d’un accès Internet actif (port sortant TCP 443 ouvert).',
    'Ce script ne modifie pas votre accès Internet, vos bridges LAN, votre serveur DHCP ni votre compte admin local.',
    'Les identifiants contenus dans ce script sont strictement provisoires et seront remplacés automatiquement dès que Mikxalink détectera le routeur.',
  ];

  return {
    targetRosVersion,
    expiresAt: input.expiresAtIso,
    maxFetches: input.maxFetches,
    quickFetchCommand,
    fullScript: scriptLines.join('\n'),
    rollbackScript: buildRouterRollbackScript(input.routerId),
    precautions,
  };
}
