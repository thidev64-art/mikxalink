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

function buildPublicCaInstallBlock(
  sstpPublicCaCertPem: string | null | undefined,
  verifyCert: boolean
): string[] {
  if (!verifyCert) {
    return [
      ':log info "[Miksalink] Vérification certificat SSTP désactivée par configuration serveur."',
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

    return [
      ':put "==> [2/6] Installation idempotente du certificat CA public Miksalink..."',
      ':do {',
      `  :if ([:len [/certificate find where name~"${MIKSALINK_SSTP_CA_FILENAME.replace('.pem', '')}" or common-name~"TikWiFi|Miksalink|ISRG"]] = 0) do={`,
      `    /file print file="${MIKSALINK_SSTP_CA_FILENAME}"`,
      '    :delay 1s',
      `    /file set "${MIKSALINK_SSTP_CA_FILENAME}" contents="${escapedLines}\\r\\n"`,
      '    :delay 1s',
      `    /certificate import file-name="${MIKSALINK_SSTP_CA_FILENAME}" passphrase=""`,
      '    :delay 1s',
      `    /file remove [find name="${MIKSALINK_SSTP_CA_FILENAME}"]`,
      '    :put "    [OK] Certificat CA public importé."',
      '  } else={',
      '    :put "    [OK] Certificat CA déjà présent."',
      '  }',
      '} on-error={',
      '  :put "    [ATTENTION] Import du certificat CA incomplet : vérifiez la mémoire disponible et l horloge du routeur."',
      '  :log warning "[Miksalink] Échec partiel de l import du certificat CA SSTP"',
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
    '  :log warning "[Miksalink] Vérification certificat racine non bloquante"',
    '}',
  ];
}

function buildNtpBlock(targetRosVersion: RouterOSVersion | 'auto'): string[] {
  const lines: string[] = [
    ':put "==> [1/6] Synchronisation horaire (requis pour TLS, non destructif)..."',
    ':do {',
    '  /ip cloud set update-time=yes',
  ];

  if (targetRosVersion === 'v6') {
    lines.push(
      '  /system ntp client set enabled=yes mode=unicast primary-ntp=162.159.200.1 secondary-ntp=162.159.200.123'
    );
  } else if (targetRosVersion === 'v7') {
    lines.push(
      '  /system ntp client set enabled=yes',
      '  :if ([:len [/system ntp client servers find where address=162.159.200.1]] = 0) do={ /system ntp client servers add address=162.159.200.1 }',
      '  :if ([:len [/system ntp client servers find where address=162.159.200.123]] = 0) do={ /system ntp client servers add address=162.159.200.123 }'
    );
  } else {
    // Mode auto : détection directe de la branche RouterOS sur l'équipement (6.x vs 7.x)
    lines.push(
      '  :local rosMajor [:pick [/system resource get version] 0 1]',
      '  :if ($rosMajor = "6") do={',
      '    /system ntp client set enabled=yes mode=unicast primary-ntp=162.159.200.1 secondary-ntp=162.159.200.123',
      '  } else={',
      '    /system ntp client set enabled=yes',
      '    :if ([:len [/system ntp client servers find where address=162.159.200.1]] = 0) do={ /system ntp client servers add address=162.159.200.1 }',
      '    :if ([:len [/system ntp client servers find where address=162.159.200.123]] = 0) do={ /system ntp client servers add address=162.159.200.123 }',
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

  const makeAddCmd = (ciphers: string) =>
    `/interface sstp-client add name=${MIKSALINK_SSTP_INTERFACE_NAME} connect-to="${host}:${params.sstpServerPort}" user="${user}" password="${pass}" profile=default add-default-route=no verify-server-certificate=${verifyFlag} verify-server-address-from-certificate=${verifyFlag} ciphers=${ciphers} pfs=yes keepalive-timeout=20s disabled=no comment="${comment}"`;

  const lines: string[] = [
    ':put "==> [5/6] Création idempotente du tunnel SSTP sortant (sans route par défaut)..."',
    ':do {',
    `  /interface sstp-client remove [find name=${MIKSALINK_SSTP_INTERFACE_NAME}]`,
    `  /interface sstp-client remove [find comment~"${MIKSALINK_MANAGED_TAG}"]`,
  ];

  if (params.targetRosVersion === 'v6') {
    lines.push(`  ${makeAddCmd('aes256-sha')}`);
  } else if (params.targetRosVersion === 'v7') {
    lines.push(`  ${makeAddCmd('aes256-gcm-sha384,aes256-sha')}`);
  } else {
    lines.push(
      '  :local rosMajor [:pick [/system resource get version] 0 1]',
      '  :if ($rosMajor = "6") do={',
      `    ${makeAddCmd('aes256-sha')}`,
      '  } else={',
      `    ${makeAddCmd('aes256-gcm-sha384,aes256-sha')}`,
      '  }'
    );
  }

  lines.push(
    '  :put "    [OK] Tunnel SSTP configuré (add-default-route=no, trafic Internet préservé)."',
    '} on-error={',
    '  :put "    [ERREUR] Échec de création du client SSTP : vérifiez que le paquet PPP/SSTP est actif."',
    '  :log error "[Miksalink] Échec création interface SSTP"',
    '}'
  );
  return lines;
}

/**
 * Construit le script de désinstallation chirurgicale limité exclusivement aux ressources Miksalink.
 */
export function buildRouterRollbackScript(routerId: string): string {
  const safeId = sanitizeCommentLabel(routerId);
  return [
    `# ==============================================================================`,
    `# Miksalink — Procédure de retour arrière / désinstallation (${safeId})`,
    `# Supprime UNIQUEMENT les ressources créées par Miksalink (commentaire miksalink:managed).`,
    `# Ne modifie aucune autre interface, route, compte admin ou règle client.`,
    `# ==============================================================================`,
    `:put "==> Suppression sécurisée des ressources Miksalink..."`,
    `:do { /interface sstp-client remove [find name=${MIKSALINK_SSTP_INTERFACE_NAME}] } on-error={}`,
    `:do { /interface sstp-client remove [find comment~"${MIKSALINK_MANAGED_TAG}"] } on-error={}`,
    `:do { /ip firewall filter remove [find comment~"${MIKSALINK_MANAGED_TAG}"] } on-error={}`,
    `:do { /user remove [find name=${MIKSALINK_API_USERNAME} comment~"${MIKSALINK_MANAGED_TAG}"] } on-error={}`,
    `:do { /user group remove [find name=${MIKSALINK_API_GROUP_NAME} comment~"${MIKSALINK_MANAGED_TAG}"] } on-error={}`,
    `:do { /ip hotspot walled-garden remove [find comment~"tikwifi:managed:|${MIKSALINK_MANAGED_TAG}"] } on-error={}`,
    `:do { /ip hotspot walled-garden ip remove [find comment~"tikwifi:managed:|${MIKSALINK_MANAGED_TAG}"] } on-error={}`,
    `:put "==> Retour arrière Miksalink terminé sans toucher à vos configurations locales."`,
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
    `# Miksalink — Script d'initialisation sécurisé (${routerIdTag})`,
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
    `    /user group add name=${MIKSALINK_API_GROUP_NAME} policy=api,read,write comment="${MIKSALINK_MANAGED_TAG}:${routerIdTag}:group"`,
    '  } else={',
    `    /user group set [find name=${MIKSALINK_API_GROUP_NAME}] policy=api,read,write comment="${MIKSALINK_MANAGED_TAG}:${routerIdTag}:group"`,
    '  }',
    `  :if ([:len [/user find where name="${apiUsername}"]] = 0) do={`,
    `    /user add name="${apiUsername}" group=${MIKSALINK_API_GROUP_NAME} address=${MIKSALINK_VPN_GATEWAY_IP}/32 password="${apiPassword}" comment="${MIKSALINK_MANAGED_TAG}:${routerIdTag}:api-user"`,
    '  } else={',
    `    /user set [find name="${apiUsername}"] group=${MIKSALINK_API_GROUP_NAME} address=${MIKSALINK_VPN_GATEWAY_IP}/32 password="${apiPassword}" disabled=no comment="${MIKSALINK_MANAGED_TAG}:${routerIdTag}:api-user"`,
    '  }',
    '  :put "    [OK] Compte API opérationnel configuré (compte admin local intact)."',
    '} on-error={',
    '  :put "    [ERREUR] Droits insuffisants pour créer le compte API Miksalink (exécutez depuis un compte admin Winbox)."',
    '  :log error "[Miksalink] Échec création compte API"',
    '}',
    '',
    ':put "==> [4/6] Restriction de l API RouterOS au tunnel VPN (Winbox/LAN préservés)..."',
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
    `  :if ([:len [/ip firewall filter find chain=input]] > 0) do={`,
    `    /ip firewall filter add chain=input in-interface=${MIKSALINK_SSTP_INTERFACE_NAME} protocol=tcp dst-port=${apiPort} src-address=${MIKSALINK_VPN_GATEWAY_IP} action=accept place-before=0 comment="${MIKSALINK_MANAGED_TAG}:${routerIdTag}:api-allow"`,
    `    /ip firewall filter add chain=input in-interface=!${MIKSALINK_SSTP_INTERFACE_NAME} protocol=tcp dst-port=${apiPort} action=drop place-before=1 comment="${MIKSALINK_MANAGED_TAG}:${routerIdTag}:api-drop"`,
    `  } else={`,
    `    /ip firewall filter add chain=input in-interface=${MIKSALINK_SSTP_INTERFACE_NAME} protocol=tcp dst-port=${apiPort} src-address=${MIKSALINK_VPN_GATEWAY_IP} action=accept comment="${MIKSALINK_MANAGED_TAG}:${routerIdTag}:api-allow"`,
    `    /ip firewall filter add chain=input in-interface=!${MIKSALINK_SSTP_INTERFACE_NAME} protocol=tcp dst-port=${apiPort} action=drop comment="${MIKSALINK_MANAGED_TAG}:${routerIdTag}:api-drop"`,
    `  }`,
    '  :put "    [OK] Port API sécurisé sur le tunnel VPN (Winbox 8291 et LAN intacts)."',
    '} on-error={',
    '  :put "    [ERREUR] Échec de sécurisation du service API / pare-feu."',
    '  :log error "[Miksalink] Échec sécurisation API"',
    '}',
    '',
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
    ':put "==> [6/6] Contrôle de démarrage du tunnel sécurisé..."',
    ':delay 3s',
    ':do {',
    `  :if ([/interface sstp-client get [find name=${MIKSALINK_SSTP_INTERFACE_NAME}] running] = true) do={`,
    '    :put "    [OK] Tunnel sécurisé actif ! Retournez dans Miksalink pour suivre la finalisation."',
    '  } else={',
    '    :put "    [INFO] Tunnel en cours de négociation... Vérifiez que le routeur a accès à Internet (TCP 443) et que l horloge est à l heure (/system clock print)."',
    '  }',
    '} on-error={',
    '  :put "    [INFO] Vérification immédiate ignorée : retournez dans Miksalink pour vérifier la détection."',
    '}',
  ];

  const precautions = [
    'Connectez-vous au MikroTik avec un compte administrateur dans Winbox, puis ouvrez New Terminal.',
    'Assurez-vous que le routeur dispose déjà d’un accès Internet actif (port sortant TCP 443 ouvert).',
    'Ce script ne modifie pas votre accès Internet, vos bridges LAN, votre serveur DHCP ni votre compte admin local.',
    'Les identifiants contenus dans ce script sont strictement provisoires et seront remplacés automatiquement dès que Miksalink détectera le routeur.',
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
