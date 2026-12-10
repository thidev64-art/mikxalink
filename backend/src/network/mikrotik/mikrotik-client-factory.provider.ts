import { isProductionEnvironment } from '../../config/env';
import { GatewayConnectionManager } from '../../services/gateway-connection-manager';
import { DelegatingMikrotikClientFactory } from './delegating-mikrotik-client.factory';
import { InMemoryMikrotikClientFactory } from './in-memory-mikrotik.simulator';
import { IMikrotikClientFactory } from './mikrotik-client.interface';
import { MtlsRelayClientOptions } from './mtls-relay-routeros.transport';
import { IVpsProvisioningClient, MtlsRelayControlClient } from './mtls-relay-control.client';
import { RouterOSBinaryClientFactory } from './routeros-binary.adapter';

let registeredGatewayConnectionManager: GatewayConnectionManager | undefined;

/**
 * Enregistre l'instance active du GatewayConnectionManager au démarrage du serveur HTTP/WS
 * afin que toutes les routes métier utilisant la fabrique déléguée y accèdent sans dépendance circulaire.
 */
export function registerDefaultGatewayConnectionManager(
  manager: GatewayConnectionManager | undefined
): void {
  registeredGatewayConnectionManager = manager;
}

export function getDefaultGatewayConnectionManager(): GatewayConnectionManager | undefined {
  return registeredGatewayConnectionManager;
}

/**
 * Normalise un certificat ou une clé PEM issu d'une variable d'environnement :
 * - Supprime les guillemets enveloppants éventuels ;
 * - Convertit les séquences littérales `\n` en retours à la ligne réels ;
 * - Décode le Base64 uniquement si le résultat décodé est bien un bloc PEM (`-----BEGIN `).
 */
export function normalizePemEnvValue(rawValue?: string): string | undefined {
  if (!rawValue || typeof rawValue !== 'string') return undefined;
  let value = rawValue.trim();
  if (!value) return undefined;

  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }

  if (value.includes('\\r\\n') || value.includes('\\n')) {
    value = value.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n');
  }
  if (value.includes('\r\n')) {
    value = value.replace(/\r\n/g, '\n');
  }

  if (value.includes('-----BEGIN ')) {
    return value;
  }

  try {
    const decoded = Buffer.from(value, 'base64').toString('utf8').replace(/\r\n/g, '\n').trim();
    if (decoded.includes('-----BEGIN ')) {
      return decoded;
    }
  } catch {
    // Non-Base64 : rejeté en fail-closed ci-dessous
  }

  return undefined;
}

/**
 * Résout de manière fail-closed les options client du relais mTLS depuis l'environnement.
 * Retourne `undefined` si `MTLS_RELAY_ENABLED !== 'true'` ou si un certificat/clé obligatoire manque.
 */
export function resolveMtlsRelayClientOptionsFromEnv(
  envSource: NodeJS.ProcessEnv = process.env
): MtlsRelayClientOptions | undefined {
  const enabled = (envSource.MTLS_RELAY_ENABLED || '').trim().toLowerCase() === 'true';
  if (!enabled) {
    return undefined;
  }

  const relayHost = (envSource.MTLS_RELAY_HOST || 'vpn.tikwifi.com').trim();
  const parsedPort = parseInt((envSource.MTLS_RELAY_PORT || '8443').trim(), 10);
  if (!relayHost || !Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    return undefined;
  }

  const ca = normalizePemEnvValue(envSource.MTLS_RELAY_CA_CERT);
  const cert = normalizePemEnvValue(envSource.MTLS_RELAY_CLIENT_CERT);
  const key = normalizePemEnvValue(envSource.MTLS_RELAY_CLIENT_KEY);

  if (!ca || !cert || !key) {
    return undefined;
  }

  const parsedTimeout = parseInt((envSource.MTLS_RELAY_TIMEOUT_MS || '10000').trim(), 10);
  const defaultTimeoutMs =
    Number.isInteger(parsedTimeout) && parsedTimeout >= 1000 && parsedTimeout <= 60000
      ? parsedTimeout
      : 10000;

  return {
    relayHost,
    relayPort: parsedPort,
    ca,
    cert,
    key,
    defaultTimeoutMs,
  };
}

/**
 * Fabrique MikroTik centrale utilisée par toutes les routes métier :
 * - En dev/test uniquement si `USE_MIKROTIK_SIMULATOR === 'true'` : retourne le simulateur mémoire.
 * - Dans tous les autres cas : retourne systématiquement `DelegatingMikrotikClientFactory`
 *   raccordé au relais mTLS (via variables d'environnement), au Gateway Hub actif et à
 *   `RouterOSBinaryClientFactory` (uniquement si TCP direct explicitement autorisé).
 */
export function getDefaultMikrotikClientFactory(): IMikrotikClientFactory {
  if (process.env.USE_MIKROTIK_SIMULATOR === 'true' && !isProductionEnvironment()) {
    return new InMemoryMikrotikClientFactory();
  }

  return new DelegatingMikrotikClientFactory(
    new RouterOSBinaryClientFactory(),
    () => getDefaultGatewayConnectionManager(),
    {
      allowDirectTcpGlobal:
        (process.env.ALLOW_DIRECT_MIKROTIK_TCP || '').trim().toLowerCase() === 'true',
      mtlsRelayOptionsResolver: () => resolveMtlsRelayClientOptionsFromEnv(process.env),
    }
  );
}

/**
 * Client de provisionnement VPS officiel s'appuyant sur le même relais mTLS (port 8443)
 * et les mêmes certificats clients Fly.io. Fail-closed si mTLS non configuré.
 */
export function getDefaultVpsProvisioningClient(): IVpsProvisioningClient {
  return new MtlsRelayControlClient(() => resolveMtlsRelayClientOptionsFromEnv(process.env));
}
