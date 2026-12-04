import fs from 'node:fs';
import {
  AuthorizedRouterConfig,
  RelayRegistryFilePayload,
} from './mtls-relay.types';

export interface ParsedRouterRegistry {
  routers: AuthorizedRouterConfig[];
  revokedCertificates?: string[];
}

/**
 * Valide et parse le contenu JSON du registre mTLS des routeurs autorisés.
 * Supporte :
 * - Format tableau historique : `[ { routerId, vpnIp, port, authorizedCertCNs, isRevoked }, ... ]`
 * - Format structuré étendu : `{ "routers": [...], "revokedCertificates": [...] }`
 *
 * Préserve strictement la casse des `routerId` (ex: `RTR-230a61aeaabe413b`).
 */
export function parseRouterRegistryJson(rawJson: string): ParsedRouterRegistry {
  let parsed: RelayRegistryFilePayload;
  try {
    parsed = JSON.parse(rawJson) as RelayRegistryFilePayload;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`JSON de registre routeurs invalide : ${msg}`);
  }

  let rawRouters: unknown;
  let rawRevokedCertificates: unknown;

  if (Array.isArray(parsed)) {
    rawRouters = parsed;
    rawRevokedCertificates = undefined;
  } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.routers)) {
    rawRouters = parsed.routers;
    rawRevokedCertificates = parsed.revokedCertificates;
  } else {
    throw new Error(
      'Format de registre invalide : attendu un tableau JSON de routeurs ou un objet { "routers": [...] }'
    );
  }

  const seenIds = new Set<string>();
  const routers: AuthorizedRouterConfig[] = [];

  for (const item of rawRouters as unknown[]) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('Chaque entrée du registre doit être un objet JSON valide');
    }
    const entry = item as Record<string, unknown>;

    if (typeof entry.routerId !== 'string' || entry.routerId.trim().length === 0) {
      throw new Error('Entrée de registre invalide : "routerId" obligatoire');
    }
    const routerId = entry.routerId.trim();
    if (seenIds.has(routerId)) {
      throw new Error(`Identifiant de routeur en doublon dans le registre : "${routerId}"`);
    }
    seenIds.add(routerId);

    if (typeof entry.vpnIp !== 'string' || entry.vpnIp.trim().length === 0) {
      throw new Error(`Entrée de registre invalide pour "${routerId}" : "vpnIp" obligatoire`);
    }
    if (typeof entry.port !== 'number' || !Number.isInteger(entry.port) || entry.port < 1 || entry.port > 65535) {
      throw new Error(`Entrée de registre invalide pour "${routerId}" : "port" doit être un entier (1..65535)`);
    }
    if (
      !Array.isArray(entry.authorizedCertCNs) ||
      !entry.authorizedCertCNs.every((cn) => typeof cn === 'string' && cn.trim().length > 0)
    ) {
      throw new Error(`Entrée de registre invalide pour "${routerId}" : "authorizedCertCNs" doit être un tableau de chaînes`);
    }
    if (
      entry.authorizedCertFingerprints !== undefined &&
      (!Array.isArray(entry.authorizedCertFingerprints) ||
        !entry.authorizedCertFingerprints.every((fp) => typeof fp === 'string' && fp.trim().length > 0))
    ) {
      throw new Error(`Entrée de registre invalide pour "${routerId}" : "authorizedCertFingerprints" invalide`);
    }
    if (typeof entry.isRevoked !== 'boolean') {
      throw new Error(`Entrée de registre invalide pour "${routerId}" : "isRevoked" booléen obligatoire`);
    }

    routers.push({
      routerId,
      vpnIp: entry.vpnIp.trim(),
      port: entry.port,
      authorizedCertCNs: (entry.authorizedCertCNs as string[]).map((cn) => cn.trim()),
      ...(entry.authorizedCertFingerprints !== undefined
        ? {
            authorizedCertFingerprints: (entry.authorizedCertFingerprints as string[]).map((fp) =>
              fp.trim().toUpperCase()
            ),
          }
        : {}),
      isRevoked: entry.isRevoked,
    });
  }

  let revokedCertificates: string[] | undefined;
  if (rawRevokedCertificates !== undefined) {
    if (
      !Array.isArray(rawRevokedCertificates) ||
      !rawRevokedCertificates.every((c) => typeof c === 'string' && c.trim().length > 0)
    ) {
      throw new Error('Champ "revokedCertificates" invalide : tableau de chaînes non vides attendu');
    }
    revokedCertificates = (rawRevokedCertificates as string[]).map((c) => c.trim());
  }

  return { routers, revokedCertificates };
}

export function loadRouterRegistryFile(registryPath: string): ParsedRouterRegistry {
  if (!fs.existsSync(registryPath)) {
    console.warn(`[WARN] Fichier de registre introuvable (${registryPath}). Démarrage avec registre vide.`);
    return { routers: [] };
  }

  const raw = fs.readFileSync(registryPath, 'utf8');
  return parseRouterRegistryJson(raw);
}
