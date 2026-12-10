import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  ProvisionerHealthResult,
  ProvisionerRequest,
  ProvisionerResponse,
  ProvisionRouterRequest,
  ProvisionRouterResult,
  RevokeRouterRequest,
  RevokeRouterResult,
  RotatePppSecretRequest,
  RotatePppSecretResult,
  SessionStatusRequest,
  SstpSessionInfo,
} from './provisioner.types';

const execFileAsync = promisify(execFile);

export const ROUTER_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;
export const VPN_USERNAME_REGEX = /^[a-z0-9][a-z0-9_-]{2,63}$/;
// Aucun espace, guillemet double, apostrophe ou caractère de contrôle dans chap-secrets
export const PPP_SECRET_REGEX = /^[A-Za-z0-9_!@#$%^&*+=.:~-]{16,128}$/;

export interface RegistryRouterEntry {
  routerId: string;
  vpnIp: string;
  port: number;
  authorizedCertCNs: string[];
  authorizedCertFingerprints?: string[];
  isRevoked: boolean;
}

export interface CommandExecutionResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export type CommandRunner = (
  command: string,
  args: string[],
  timeoutMs?: number
) => Promise<CommandExecutionResult>;

export interface VpsProvisionerCoreOptions {
  chapSecretsPath: string;
  routersRegistryPath: string;
  accelCmdPath?: string;
  ipCmdPath?: string;
  systemctlPath?: string;
  relayServiceName?: string;
  relayPidFile?: string;
  allowedVpnCidrPrefix?: string; // Défaut : '10.200.'
  commandRunner?: CommandRunner;
  onRegistryReloaded?: () => Promise<void> | void;
}

export class ProvisionerError extends Error {
  constructor(
    public readonly code: NonNullable<ProvisionerResponse['code']>,
    message: string
  ) {
    super(message);
    this.name = 'ProvisionerError';
  }
}

/**
 * Valide qu'une IP VPN appartient strictement à la plage statique autorisée (10.200.1.2 .. 10.200.99.254).
 * Rejette la passerelle 10.200.0.1, le pool dynamique 10.200.100.x et toute IP hors 10.200.0.0/16.
 */
export function isValidStaticVpnIp(ip: string): boolean {
  if (typeof ip !== 'string') return false;
  const trimmed = ip.trim();
  const match = trimmed.match(/^10\.200\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return false;
  const third = parseInt(match[1], 10);
  const fourth = parseInt(match[2], 10);
  if (third < 1 || third > 99) return false;
  if (fourth < 1 || fourth > 254) return false;
  return true;
}

export function validateRouterId(routerId: unknown): string {
  if (typeof routerId !== 'string' || !ROUTER_ID_REGEX.test(routerId.trim())) {
    throw new ProvisionerError(
      'VALIDATION_ERROR',
      'Identifiant routerId invalide (attendu : 3 à 64 caractères alphanumériques, tirets ou underscores)'
    );
  }
  return routerId.trim();
}

export function validateVpnUsername(vpnUsername: unknown): string {
  if (typeof vpnUsername !== 'string' || !VPN_USERNAME_REGEX.test(vpnUsername.trim())) {
    throw new ProvisionerError(
      'VALIDATION_ERROR',
      'Identifiant PPP vpnUsername invalide (attendu : minuscules/chiffres/tirets, 3 à 64 caractères)'
    );
  }
  return vpnUsername.trim();
}

export function validatePppSecret(secret: unknown): string {
  if (typeof secret !== 'string' || !PPP_SECRET_REGEX.test(secret)) {
    throw new ProvisionerError(
      'VALIDATION_ERROR',
      'Secret PPP invalide (attendu : 16 à 128 caractères sans espaces ni guillemets)'
    );
  }
  return secret;
}

export function validateVpnIp(ip: unknown): string {
  if (typeof ip !== 'string' || !isValidStaticVpnIp(ip)) {
    throw new ProvisionerError(
      'VALIDATION_ERROR',
      `Adresse VPN statique refusée : "${String(ip || '')}" doit être dans la plage 10.200.1.1 - 10.200.99.254`
    );
  }
  return ip.trim();
}

export function validateAuthorizedCertCNs(cns: unknown): string[] {
  if (!Array.isArray(cns) || cns.length === 0) {
    throw new ProvisionerError(
      'VALIDATION_ERROR',
      'authorizedCertCNs doit contenir au moins un CN de certificat client autorisé'
    );
  }
  const clean: string[] = [];
  for (const item of cns) {
    if (typeof item !== 'string' || item.trim().length < 2 || item.trim().length > 128) {
      throw new ProvisionerError('VALIDATION_ERROR', 'CN de certificat client invalide');
    }
    clean.push(item.trim());
  }
  return Array.from(new Set(clean));
}

/**
 * Parse la sortie tabulaire de `accel-cmd show sessions match username <user>`.
 * Format typique :
 *  ifname | username             | calling-sid    | ip           | rate-limit | type | comp | state  | uptime
 * --------+----------------------+----------------+--------------+------------+------+------+--------+----------
 *  sstp0  | rtr-230a61aeaabe413b | 196.170.x.x    | 10.200.1.10  |            | sstp |      | active | 00:12:34
 */
export function parseAccelCmdSessionOutput(
  stdout: string,
  routerId: string,
  vpnUsername: string,
  checkedAt = new Date().toISOString()
): SstpSessionInfo {
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('---') && !l.startsWith('ifname'));

  let headerIndices: Record<string, number> | null = null;
  const allLines = stdout.split(/\r?\n/).map((l) => l.trim());
  for (const rawLine of allLines) {
    if (rawLine.includes('|') && rawLine.toLowerCase().includes('username')) {
      const cols = rawLine.split('|').map((c) => c.trim().toLowerCase());
      headerIndices = {};
      cols.forEach((col, idx) => {
        headerIndices![col] = idx;
      });
      break;
    }
  }

  for (const line of lines) {
    if (!line.includes('|')) continue;
    const cols = line.split('|').map((c) => c.trim());
    const userIdx = headerIndices?.['username'] ?? 1;
    const ifIdx = headerIndices?.['ifname'] ?? 0;
    const callingIdx = headerIndices?.['calling-sid'] ?? 2;
    const ipIdx = headerIndices?.['ip'] ?? 3;
    const stateIdx = headerIndices?.['state'] ?? (cols.length >= 8 ? cols.length - 2 : -1);
    const uptimeIdx = headerIndices?.['uptime'] ?? (cols.length >= 2 ? cols.length - 1 : -1);

    const rowUser = cols[userIdx] || '';
    if (rowUser.toLowerCase() === vpnUsername.toLowerCase()) {
      const state = stateIdx >= 0 ? cols[stateIdx] || 'active' : 'active';
      const isConnected = state.toLowerCase() === 'active' || state.toLowerCase() === 'start';
      return {
        connected: isConnected,
        routerId,
        vpnUsername,
        interfaceName: cols[ifIdx] || null,
        vpnIp: cols[ipIdx] || null,
        callingStationId: cols[callingIdx] || null,
        state,
        uptime: uptimeIdx >= 0 ? cols[uptimeIdx] || null : null,
        checkedAt,
      };
    }
  }

  return {
    connected: false,
    routerId,
    vpnUsername,
    interfaceName: null,
    vpnIp: null,
    callingStationId: null,
    state: null,
    uptime: null,
    checkedAt,
  };
}

function defaultCommandRunner(
  command: string,
  args: string[],
  timeoutMs = 8000
): Promise<CommandExecutionResult> {
  return execFileAsync(command, args, {
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 256 * 1024,
  })
    .then(({ stdout, stderr }) => ({
      stdout: String(stdout || ''),
      stderr: String(stderr || ''),
      exitCode: 0,
    }))
    .catch((err: any) => ({
      stdout: String(err?.stdout || ''),
      stderr: String(err?.stderr || err?.message || 'Command failed'),
      exitCode: typeof err?.code === 'number' ? err.code : 1,
    }));
}

function atomicWriteFile(filePath: string, content: string, mode = 0o600): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  const fd = fs.openSync(tmpPath, 'w', mode);
  try {
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.chmodSync(tmpPath, mode);
  } catch {
    // Sur Windows en environnement de test local, chmod peut être ignoré
  }
  // Préserve le propriétaire/groupe du fichier existant (ex: root:tikwifi pour routers.json)
  try {
    if (fs.existsSync(filePath) && typeof process.getuid === 'function') {
      const st = fs.statSync(filePath);
      fs.chownSync(tmpPath, st.uid, st.gid);
    }
  } catch {
    // Non bloquant (environnements non-POSIX)
  }
  fs.renameSync(tmpPath, filePath);
}

interface ParsedRegistryStructure {
  isStructured: boolean;
  routers: RegistryRouterEntry[];
  revokedCertificates?: string[];
}

function readRegistryStructure(registryPath: string): ParsedRegistryStructure {
  if (!fs.existsSync(registryPath)) {
    return { isStructured: false, routers: [] };
  }
  const raw = fs.readFileSync(registryPath, 'utf8').trim();
  if (!raw) {
    return { isStructured: false, routers: [] };
  }
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed)) {
    return { isStructured: false, routers: parsed as RegistryRouterEntry[] };
  }
  if (parsed && typeof parsed === 'object' && Array.isArray(parsed.routers)) {
    return {
      isStructured: true,
      routers: parsed.routers as RegistryRouterEntry[],
      revokedCertificates: Array.isArray(parsed.revokedCertificates)
        ? parsed.revokedCertificates
        : undefined,
    };
  }
  throw new ProvisionerError(
    'PROVISIONING_FAILED',
    'Format de /etc/tikwifi/routers.json invalide'
  );
}

function serializeRegistryStructure(data: ParsedRegistryStructure): string {
  if (data.isStructured || (data.revokedCertificates && data.revokedCertificates.length > 0)) {
    return (
      JSON.stringify(
        {
          routers: data.routers,
          ...(data.revokedCertificates ? { revokedCertificates: data.revokedCertificates } : {}),
        },
        null,
        2
      ) + '\n'
    );
  }
  return JSON.stringify(data.routers, null, 2) + '\n';
}

function escapeChapLineRegex(username: string): RegExp {
  const escaped = username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^\\s*"?${escaped}"?\\s+`);
}

function formatChapSecretLine(vpnUsername: string, pppSecret: string, vpnIp: string): string {
  // Format natif ACCEL-PPP (sans guillemets, conforme à /etc/accel-ppp/chap-secrets)
  return `${vpnUsername}\t*\t${pppSecret}\t${vpnIp}`;
}

export function parseIpAddrPeerOutput(
  stdout: string,
  routerId: string,
  vpnUsername: string,
  expectedVpnIp: string
): SstpSessionInfo {
  const checkedAt = new Date().toISOString();
  const escapedIp = expectedVpnIp.replace(/\./g, '\\.');
  const peerRegex = new RegExp(`peer\\s+${escapedIp}(?:/32)?\\b`);
  const lines = (stdout || '').split(/\r?\n/);

  for (const line of lines) {
    if (!peerRegex.test(line)) continue;
    const ifMatch = line.match(/^\d+:\s+([^\s:]+)\s+/);
    const ifname = ifMatch ? ifMatch[1] : 'ppp0';
    if (!/^(ppp|sstp)/i.test(ifname)) continue;
    return {
      connected: true,
      routerId,
      vpnUsername,
      interfaceName: ifname,
      vpnIp: expectedVpnIp,
      callingStationId: null,
      state: 'active',
      uptime: null,
      checkedAt,
    };
  }

  return {
    connected: false,
    routerId,
    vpnUsername,
    interfaceName: null,
    vpnIp: null,
    callingStationId: null,
    state: null,
    uptime: null,
    checkedAt,
  };
}

export class VpsProvisionerCore {
  private readonly chapSecretsPath: string;
  private readonly routersRegistryPath: string;
  private readonly accelCmdPath: string;
  private readonly ipCmdPath: string;
  private readonly systemctlPath: string;
  private readonly relayServiceName: string;
  private readonly commandRunner: CommandRunner;
  private readonly onRegistryReloaded?: () => Promise<void> | void;
  private mutexChain: Promise<void> = Promise.resolve();

  constructor(options: VpsProvisionerCoreOptions) {
    this.chapSecretsPath = options.chapSecretsPath;
    this.routersRegistryPath = options.routersRegistryPath;
    this.accelCmdPath = options.accelCmdPath || '/usr/local/bin/accel-cmd';
    this.ipCmdPath = options.ipCmdPath || '/usr/sbin/ip';
    this.systemctlPath = options.systemctlPath || '/usr/bin/systemctl';
    this.relayServiceName = options.relayServiceName || 'tikwifi-mtls-relay';
    this.commandRunner = options.commandRunner || defaultCommandRunner;
    this.onRegistryReloaded = options.onRegistryReloaded;
  }

  private runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.mutexChain.then(fn, fn);
    this.mutexChain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  async handleRequest(raw: unknown): Promise<ProvisionerResponse> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return {
        status: 'error',
        code: 'INVALID_REQUEST',
        message: 'Requête JSON invalide',
      };
    }

    const req = raw as Partial<ProvisionerRequest>;
    try {
      switch (req.action) {
        case 'health':
          return { status: 'ok', data: await this.checkHealth() };
        case 'provision_router':
          return {
            status: 'ok',
            data: await this.runSerialized(() =>
              this.provisionRouter(req as ProvisionRouterRequest)
            ),
          };
        case 'rotate_ppp_secret':
          return {
            status: 'ok',
            data: await this.runSerialized(() =>
              this.rotatePppSecret(req as RotatePppSecretRequest)
            ),
          };
        case 'revoke_router':
          return {
            status: 'ok',
            data: await this.runSerialized(() => this.revokeRouter(req as RevokeRouterRequest)),
          };
        case 'session_status':
          return {
            status: 'ok',
            data: await this.getSessionStatus(req as SessionStatusRequest),
          };
        default:
          return {
            status: 'error',
            code: 'INVALID_REQUEST',
            message: `Action de provisionnement non autorisée : "${String(req.action || '')}"`,
          };
      }
    } catch (err) {
      if (err instanceof ProvisionerError) {
        return {
          status: 'error',
          code: err.code,
          message: err.message,
        };
      }
      return {
        status: 'error',
        code: 'INTERNAL_ERROR',
        message: err instanceof Error ? err.message : 'Erreur interne du provisioner VPS',
      };
    }
  }

  async checkHealth(): Promise<ProvisionerHealthResult> {
    const chapWritable = this.canAccessWrite(this.chapSecretsPath);
    const registryWritable = this.canAccessWrite(this.routersRegistryPath);
    let registeredRoutersCount = 0;
    try {
      registeredRoutersCount = readRegistryStructure(this.routersRegistryPath).routers.length;
    } catch {
      registeredRoutersCount = 0;
    }

    const accelRes = await this.commandRunner(this.accelCmdPath, ['show', 'stat'], 4000);
    const accelReachable = accelRes.exitCode === 0;
    const ipRes = accelReachable
      ? { exitCode: 0 }
      : await this.commandRunner(this.ipCmdPath, ['-o', '-4', 'addr', 'show'], 4000);
    const ipReachable = ipRes.exitCode === 0;

    return {
      status: chapWritable && registryWritable && (accelReachable || ipReachable) ? 'ok' : 'degraded',
      chapSecretsPath: this.chapSecretsPath,
      routersRegistryPath: this.routersRegistryPath,
      chapSecretsWritable: chapWritable,
      routersRegistryWritable: registryWritable,
      accelCmdReachable: accelReachable || ipReachable,
      registeredRoutersCount,
      checkedAt: new Date().toISOString(),
    };
  }

  async provisionRouter(req: ProvisionRouterRequest): Promise<ProvisionRouterResult> {
    const routerId = validateRouterId(req.routerId);
    const vpnUsername = validateVpnUsername(req.vpnUsername);
    const pppSecret = validatePppSecret(req.pppSecret);
    const vpnIp = validateVpnIp(req.vpnIp);
    const apiPort = req.apiPort === undefined ? 8728 : Number(req.apiPort);
    if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535) {
      throw new ProvisionerError('VALIDATION_ERROR', 'Port API invalide (1..65535)');
    }
    const authorizedCertCNs = validateAuthorizedCertCNs(req.authorizedCertCNs);
    const authorizedCertFingerprints = Array.isArray(req.authorizedCertFingerprints)
      ? req.authorizedCertFingerprints
          .filter((fp): fp is string => typeof fp === 'string' && fp.trim().length > 0)
          .map((fp) => fp.trim().toUpperCase())
      : undefined;

    // 1. Vérifier absence de conflit d'IP VPN dans routers.json
    const reg = readRegistryStructure(this.routersRegistryPath);
    const conflictingRouter = reg.routers.find(
      (r) => r.vpnIp === vpnIp && r.routerId !== routerId && !r.isRevoked
    );
    if (conflictingRouter) {
      throw new ProvisionerError(
        'VPN_IP_CONFLICT',
        `Conflit d'adresse VPN : ${vpnIp} est déjà attribuée au routeur "${conflictingRouter.routerId}"`
      );
    }

    // 2. Mise à jour atomique de /etc/ppp/chap-secrets
    this.upsertChapSecret(vpnUsername, pppSecret, vpnIp);
    const chapSecretsVerified = this.verifyChapSecretPresent(vpnUsername, vpnIp);
    if (!chapSecretsVerified) {
      throw new ProvisionerError(
        'VERIFICATION_FAILED',
        `Échec de vérification post-écriture dans ${this.chapSecretsPath} pour "${vpnUsername}"`
      );
    }

    // 3. Mise à jour atomique de /etc/tikwifi/routers.json (casse exacte de routerId)
    const nextEntry: RegistryRouterEntry = {
      routerId,
      vpnIp,
      port: apiPort,
      authorizedCertCNs,
      ...(authorizedCertFingerprints && authorizedCertFingerprints.length > 0
        ? { authorizedCertFingerprints }
        : {}),
      isRevoked: false,
    };

    const existingIdx = reg.routers.findIndex((r) => r.routerId === routerId);
    if (existingIdx >= 0) {
      reg.routers[existingIdx] = nextEntry;
    } else {
      reg.routers.push(nextEntry);
    }

    // Mode 0640 : lecture/écriture root, lecture seule pour le groupe système tikwifi (relais mTLS)
    atomicWriteFile(this.routersRegistryPath, serializeRegistryStructure(reg), 0o640);
    const verifiedReg = readRegistryStructure(this.routersRegistryPath);
    const persisted = verifiedReg.routers.find(
      (r) => r.routerId === routerId && r.vpnIp === vpnIp && r.port === apiPort && !r.isRevoked
    );
    const registryVerified = Boolean(persisted);
    if (!registryVerified) {
      throw new ProvisionerError(
        'VERIFICATION_FAILED',
        `Échec de vérification post-écriture dans ${this.routersRegistryPath} pour "${routerId}"`
      );
    }

    // 4. Rechargement atomique à chaud du relais mTLS (SIGHUP, zéro coupure des autres routeurs)
    const relayReloaded = await this.reloadMtlsRelay();
    if (!relayReloaded) {
      throw new ProvisionerError(
        'RELOAD_FAILED',
        `Le registre a été mis à jour mais le rechargement à chaud de ${this.relayServiceName} a échoué`
      );
    }

    return {
      routerId,
      vpnUsername,
      vpnIp,
      apiPort,
      chapSecretsVerified,
      registryVerified,
      relayReloaded,
      provisionedAt: new Date().toISOString(),
    };
  }

  async rotatePppSecret(req: RotatePppSecretRequest): Promise<RotatePppSecretResult> {
    const routerId = validateRouterId(req.routerId);
    const vpnUsername = validateVpnUsername(req.vpnUsername);
    const newPppSecret = validatePppSecret(req.newPppSecret);
    const vpnIp = validateVpnIp(req.vpnIp);

    this.upsertChapSecret(vpnUsername, newPppSecret, vpnIp);
    const chapSecretsVerified = this.verifyChapSecretPresent(vpnUsername, vpnIp);
    if (!chapSecretsVerified) {
      throw new ProvisionerError(
        'VERIFICATION_FAILED',
        `Échec de vérification de la rotation PPP pour "${vpnUsername}"`
      );
    }

    let sessionTerminated = false;
    if (req.terminateExistingSession) {
      const termRes = await this.commandRunner(
        this.accelCmdPath,
        ['terminate', 'username', vpnUsername],
        5000
      );
      sessionTerminated = termRes.exitCode === 0;
    }

    return {
      routerId,
      vpnUsername,
      vpnIp,
      chapSecretsVerified,
      sessionTerminated,
      rotatedAt: new Date().toISOString(),
    };
  }

  async revokeRouter(req: RevokeRouterRequest): Promise<RevokeRouterResult> {
    const routerId = validateRouterId(req.routerId);
    const vpnUsername = validateVpnUsername(req.vpnUsername);

    // 1. Terminer toute session SSTP active sur ACCEL-PPP
    const termRes = await this.commandRunner(
      this.accelCmdPath,
      ['terminate', 'username', vpnUsername],
      5000
    );
    const sessionTerminated = termRes.exitCode === 0;

    // 2. Retirer le compte de /etc/ppp/chap-secrets
    const chapSecretRemoved = this.removeChapSecret(vpnUsername);

    // 3. Marquer révoqué ou supprimer dans /etc/tikwifi/routers.json
    const reg = readRegistryStructure(this.routersRegistryPath);
    let registryUpdated = false;
    if (req.removeFromRegistry) {
      const before = reg.routers.length;
      reg.routers = reg.routers.filter((r) => r.routerId !== routerId);
      registryUpdated = reg.routers.length !== before;
    } else {
      const target = reg.routers.find((r) => r.routerId === routerId);
      if (target) {
        target.isRevoked = true;
        registryUpdated = true;
      }
    }

    if (registryUpdated) {
      atomicWriteFile(this.routersRegistryPath, serializeRegistryStructure(reg), 0o640);
    }

    // 4. Recharger le relais mTLS pour fermer immédiatement les sessions TCP actives
    const relayReloaded = await this.reloadMtlsRelay();

    return {
      routerId,
      vpnUsername,
      sessionTerminated,
      chapSecretRemoved,
      registryUpdated,
      relayReloaded,
      revokedAt: new Date().toISOString(),
    };
  }

  async getSessionStatus(req: SessionStatusRequest): Promise<SstpSessionInfo> {
    const routerId = validateRouterId(req.routerId);
    const vpnUsername = validateVpnUsername(req.vpnUsername);

    const res = await this.commandRunner(
      this.accelCmdPath,
      ['show', 'sessions', 'match', 'username', vpnUsername],
      5000
    );

    if (res.exitCode === 0) {
      return parseAccelCmdSessionOutput(res.stdout, routerId, vpnUsername);
    }

    // Repli réel noyau Linux lorsque le module CLI accel-cmd (port 2001) n'est pas activé sur le VPS :
    // vérifie directement la présence d'une interface active ppp*/sstp* avec `peer <vpnIp>/32`.
    const reg = readRegistryStructure(this.routersRegistryPath);
    const entry = reg.routers.find((r) => r.routerId === routerId && !r.isRevoked);
    if (!entry) {
      return {
        connected: false,
        routerId,
        vpnUsername,
        interfaceName: null,
        vpnIp: null,
        callingStationId: null,
        state: null,
        uptime: null,
        checkedAt: new Date().toISOString(),
      };
    }

    const ipRes = await this.commandRunner(this.ipCmdPath, ['-o', '-4', 'addr', 'show'], 5000);
    if (ipRes.exitCode !== 0) {
      throw new ProvisionerError(
        'PROVISIONING_FAILED',
        `Impossible de vérifier les interfaces SSTP/PPP actives pour "${vpnUsername}"`
      );
    }

    return parseIpAddrPeerOutput(ipRes.stdout, routerId, vpnUsername, entry.vpnIp);
  }

  private upsertChapSecret(vpnUsername: string, pppSecret: string, vpnIp: string): void {
    const existingContent = fs.existsSync(this.chapSecretsPath)
      ? fs.readFileSync(this.chapSecretsPath, 'utf8')
      : '# Miksalink ACCEL-PPP chap-secrets\n';

    const lines = existingContent.split(/\r?\n/);
    const matcher = escapeChapLineRegex(vpnUsername);
    const formattedLine = formatChapSecretLine(vpnUsername, pppSecret, vpnIp);

    let replaced = false;
    const nextLines: string[] = [];
    for (const line of lines) {
      if (matcher.test(line)) {
        if (!replaced) {
          nextLines.push(formattedLine);
          replaced = true;
        }
        // Supprime tout doublon historique éventuel pour le même username
      } else {
        nextLines.push(line);
      }
    }

    if (!replaced) {
      if (nextLines.length > 0 && nextLines[nextLines.length - 1].trim() === '') {
        nextLines.pop();
      }
      nextLines.push(formattedLine);
    }

    const finalContent = nextLines.join('\n').replace(/\n*$/, '\n');
    atomicWriteFile(this.chapSecretsPath, finalContent, 0o600);
  }

  private removeChapSecret(vpnUsername: string): boolean {
    if (!fs.existsSync(this.chapSecretsPath)) return false;
    const existingContent = fs.readFileSync(this.chapSecretsPath, 'utf8');
    const lines = existingContent.split(/\r?\n/);
    const matcher = escapeChapLineRegex(vpnUsername);
    const filtered = lines.filter((line) => !matcher.test(line));
    if (filtered.length === lines.length) return false;

    const finalContent = filtered.join('\n').replace(/\n*$/, '\n');
    atomicWriteFile(this.chapSecretsPath, finalContent, 0o600);
    return true;
  }

  private verifyChapSecretPresent(vpnUsername: string, vpnIp: string): boolean {
    if (!fs.existsSync(this.chapSecretsPath)) return false;
    const content = fs.readFileSync(this.chapSecretsPath, 'utf8');
    const matcher = escapeChapLineRegex(vpnUsername);
    const matchedLine = content.split(/\r?\n/).find((line) => matcher.test(line));
    return Boolean(matchedLine && matchedLine.includes(vpnIp));
  }

  private canAccessWrite(filePath: string): boolean {
    try {
      const target = fs.existsSync(filePath) ? filePath : path.dirname(filePath);
      fs.accessSync(target, fs.constants.R_OK | fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }

  private async reloadMtlsRelay(): Promise<boolean> {
    if (this.onRegistryReloaded) {
      await this.onRegistryReloaded();
      return true;
    }
    const res = await this.commandRunner(
      this.systemctlPath,
      ['reload', this.relayServiceName],
      6000
    );
    return res.exitCode === 0;
  }
}
