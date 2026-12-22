import {
  alignProfileRouterSettings,
  ensureMacCookieLogin,
  planProfileRouterSettings,
} from '../domain/utils/hotspot-validity-script';
import crypto from 'node:crypto';
import {
  IAuditLogRepository,
  IPlanRepository,
  IRouterOnboardingSessionRepository,
  IRouterRepository,
  IUniqueLockRepository,
  IWifiZoneRepository,
} from '../repositories/interfaces/repository.interfaces';
import {
  OnboardingDetectedRouterInfo,
  OnboardingManualNotice,
  OnboardingStepKey,
  OnboardingStepRecord,
  OnboardingStepStatus,
  RouterOnboardingPublicDto,
  RouterOnboardingScriptsBundleDto,
  RouterOnboardingSessionEntity,
  RouterOSVersion,
} from '../domain/types';
import {
  StartRouterOnboardingInput,
  startRouterOnboardingInputSchema,
} from '../domain/schemas/onboarding.schema';
import { ExecutionContext } from './interfaces/context.interface';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../errors/AppError';
import { generateEntityId } from '../domain/utils/id-generator';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import {
  RouterPublicDto,
  redactSensitiveText,
  sanitizeRouterForApi,
} from '../domain/utils/security.utils';
import {
  IMikrotikClientFactory,
  IVpsProvisioningClient,
  MikrotikAuthenticationError,
  MikrotikTimeoutError,
  MikrotikUnreachableError,
  buildMikrotikConnectionConfig,
  normalizePemEnvValue,
} from '../network/mikrotik';
import { RouterVpnIpAllocatorService } from './router-vpn-ip-allocator.service';
import {
  MIKSALINK_API_USERNAME,
  MIKSALINK_SSTP_INTERFACE_NAME,
  buildRouterBootstrapScripts,
  buildRouterRollbackScript,
} from './router-bootstrap-script.builder';
import { MikrotikWalledGardenService } from './mikrotik-walled-garden.service';
import { sharedReadCache } from '../domain/utils/memory-ttl-cache';

const DEFAULT_ENROLLMENT_TTL_MINUTES = 20;
const DEFAULT_MAX_ENROLLMENT_FETCHES = 5;
/**
 * Délai par opération routeur pendant l'onboarding (session mTLS + commande API à travers le tunnel).
 * 8 s ne suffisaient pas sur THIBDEV via Starlink : 500-900 ms de latence, ~4,3 s pour un simple test.
 */
const ONBOARDING_ROUTER_TIMEOUT_MS = 20_000;

export interface RouterOnboardingServiceConfig {
  masterKeyHexOverride?: string;
  sstpServerHost?: string;
  sstpServerPort?: number;
  verifyServerCertificate?: boolean;
  sstpPublicCaCertPem?: string | null;
  authorizedCertCNs?: string[];
  publicApiBaseUrl?: string;
  enrollmentTtlMinutes?: number;
  maxEnrollmentFetches?: number;
  /** Délai d'attente après changement de secret PPP sur le routeur avant revérification (ms) */
  pppRotationReconnectDelayMs?: number;
  /** Durée maximale d'attente de la reconnexion du tunnel après rotation PPP (défaut : 90 s). */
  pppRotationReconnectTimeoutMs?: number;
  /** Pause entre deux tentatives de reconnexion (défaut : 3 s). */
  pppRotationRetryIntervalMs?: number;
}

export interface StartRouterOnboardingResponseDto {
  router: RouterPublicDto;
  session: RouterOnboardingPublicDto;
  scripts: RouterOnboardingScriptsBundleDto | null;
}

export interface CheckRouterOnboardingResponseDto {
  router: RouterPublicDto;
  session: RouterOnboardingPublicDto;
}

function generateStrongSecret(bytes = 24): string {
  // Base64URL sans guillemets, espaces ni caractères spéciaux posant problème dans chap-secrets / RouterOS
  return crypto.randomBytes(bytes).toString('base64url');
}

function hashEnrollmentToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function createInitialSteps(): OnboardingStepRecord[] {
  return [
    {
      key: 'router_created',
      label: 'Routeur enregistré dans Mikxalink',
      phase: 'preparation',
      status: 'pending',
      detail: null,
      error: null,
      manualActionRequired: null,
      updatedAt: null,
    },
    {
      key: 'vpn_allocated',
      label: 'Identité et adresse VPN statique attribuées',
      phase: 'preparation',
      status: 'pending',
      detail: null,
      error: null,
      manualActionRequired: null,
      updatedAt: null,
    },
    {
      key: 'vps_provisioned',
      label: 'Passerelle sécurisée provisionnée et vérifiée',
      phase: 'preparation',
      status: 'pending',
      detail: null,
      error: null,
      manualActionRequired: null,
      updatedAt: null,
    },
    {
      key: 'script_generated',
      label: 'Script personnalisé généré (identifiants provisoires)',
      phase: 'preparation',
      status: 'pending',
      detail: null,
      error: null,
      manualActionRequired: null,
      updatedAt: null,
    },
    {
      key: 'script_executed',
      label: 'Script exécuté dans Winbox',
      phase: 'installation',
      status: 'pending',
      detail: null,
      error: null,
      manualActionRequired: null,
      updatedAt: null,
    },
    {
      key: 'vpn_tunnel_detected',
      label: 'Tunnel VPN sécurisé détecté',
      phase: 'connection',
      status: 'pending',
      detail: null,
      error: null,
      manualActionRequired: null,
      updatedAt: null,
    },
    {
      key: 'certificate_validated',
      label: 'Certificat de liaison validé',
      phase: 'connection',
      status: 'pending',
      detail: null,
      error: null,
      manualActionRequired: null,
      updatedAt: null,
    },
    {
      key: 'mtls_relay_ready',
      label: 'Relais sécurisé opérationnel',
      phase: 'connection',
      status: 'pending',
      detail: null,
      error: null,
      manualActionRequired: null,
      updatedAt: null,
    },
    {
      key: 'router_identified',
      label: 'Routeur MikroTik identifié',
      phase: 'connection',
      status: 'pending',
      detail: null,
      error: null,
      manualActionRequired: null,
      updatedAt: null,
    },
    {
      key: 'routeros_api_reachable',
      label: 'API RouterOS accessible',
      phase: 'connection',
      status: 'pending',
      detail: null,
      error: null,
      manualActionRequired: null,
      updatedAt: null,
    },
    {
      key: 'credentials_rotated',
      label: 'Identifiants provisoires remplacés automatiquement',
      phase: 'connection',
      status: 'pending',
      detail: null,
      error: null,
      manualActionRequired: null,
      updatedAt: null,
    },
    {
      key: 'ros_version_detected',
      label: 'Version RouterOS détectée',
      phase: 'configuration',
      status: 'pending',
      detail: null,
      error: null,
      manualActionRequired: null,
      updatedAt: null,
    },
    {
      key: 'hotspot_checked',
      label: 'État du serveur Hotspot vérifié',
      phase: 'configuration',
      status: 'pending',
      detail: null,
      error: null,
      manualActionRequired: null,
      updatedAt: null,
    },
    {
      key: 'profiles_synced',
      label: 'Profils Hotspot synchronisés',
      phase: 'configuration',
      status: 'pending',
      detail: null,
      error: null,
      manualActionRequired: null,
      updatedAt: null,
    },
    {
      key: 'walled_garden_synced',
      label: 'Domaines Mikxalink & MoneyFusion (Walled Garden)',
      phase: 'configuration',
      status: 'pending',
      detail: null,
      error: null,
      manualActionRequired: null,
      updatedAt: null,
    },
    {
      key: 'verification_completed',
      label: 'Vérification finale de liaison terminée',
      phase: 'configuration',
      status: 'pending',
      detail: null,
      error: null,
      manualActionRequired: null,
      updatedAt: null,
    },
  ];
}

function createEmptyDetectedInfo(): OnboardingDetectedRouterInfo {
  return {
    identity: null,
    rawVersion: null,
    rosMajorVersion: null,
    model: null,
    architecture: null,
    latencyMs: null,
    hotspotActive: false,
    hotspotServerName: null,
    hotspotDirectory: null,
    hotspotLoginUrl: null,
    walledGardenStatus: null,
    walledGardenRulesCount: 0,
    profilesSyncedCount: 0,
  };
}

function updateStepInList(
  steps: OnboardingStepRecord[],
  key: OnboardingStepKey,
  patch: {
    status: OnboardingStepStatus;
    detail?: string | null;
    error?: string | null;
    manualActionRequired?: string | null;
  }
): OnboardingStepRecord[] {
  const nowIso = new Date().toISOString();
  return steps.map((step) =>
    step.key === key
      ? {
          ...step,
          status: patch.status,
          detail: patch.detail !== undefined ? patch.detail : step.detail,
          error: patch.error !== undefined ? patch.error : null,
          manualActionRequired:
            patch.manualActionRequired !== undefined
              ? patch.manualActionRequired
              : step.manualActionRequired,
          updatedAt: nowIso,
        }
      : step
  );
}

function toPublicSessionDto(session: RouterOnboardingSessionEntity): RouterOnboardingPublicDto {
  return {
    sessionId: session.id,
    routerId: session.routerId,
    routerName: session.routerName,
    zoneIds: [...(session.zoneIds || [])],
    declaredRosVersion: session.declaredRosVersion,
    status: session.status,
    vpnIp: session.vpnIp,
    vpnUsername: session.vpnUsername,
    apiPort: session.apiPort,
    enrollmentExpiresAt: session.enrollmentTokenExpiresAt
      ? new Date(session.enrollmentTokenExpiresAt).toISOString()
      : null,
    enrollmentFetchCount: session.enrollmentFetchCount,
    enrollmentMaxFetches: session.enrollmentMaxFetches,
    scriptFetchedAt: session.scriptFetchedAt
      ? new Date(session.scriptFetchedAt).toISOString()
      : null,
    credentialsRotatedAt: session.credentialsRotatedAt
      ? new Date(session.credentialsRotatedAt).toISOString()
      : null,
    vpsProvisionedAt: session.vpsProvisionedAt
      ? new Date(session.vpsProvisionedAt).toISOString()
      : null,
    lastError: session.lastError,
    failedStepKey: session.failedStepKey,
    steps: session.steps.map((s) => ({ ...s })),
    manualNotices: session.manualNotices.map((n) => ({ ...n })),
    detectedInfo: { ...session.detectedInfo },
    createdAt: new Date(session.createdAt).toISOString(),
    updatedAt: new Date(session.updatedAt).toISOString(),
  };
}

/**
 * Orchestrateur complet d'onboarding automatique Mikxalink pour routeurs MikroTik (ROS v6 & v7).
 *
 * - Aucune simulation, aucune fausse réussite : chaque étape reflète une vérification réelle
 *   (VPS provisioner via mTLS 8443, tunnel SSTP ACCEL-PPP, API binaire RouterOS, rotation,
 *   Walled Garden, Hotspot et profils).
 * - Aucun secret permanent n'est renvoyé au navigateur ni conservé après la rotation automatique.
 */
export class RouterOnboardingService {
  private readonly vpnIpAllocator: RouterVpnIpAllocatorService;
  private readonly walledGardenService: MikrotikWalledGardenService;

  constructor(
    private readonly routerRepo: IRouterRepository,
    private readonly sessionRepo: IRouterOnboardingSessionRepository,
    private readonly auditLogRepo: IAuditLogRepository,
    private readonly vpsProvisioningClient: IVpsProvisioningClient,
    private readonly mikrotikClientFactory: IMikrotikClientFactory,
    private readonly uniqueLockRepo?: IUniqueLockRepository,
    private readonly zoneRepo?: IWifiZoneRepository,
    private readonly planRepo?: IPlanRepository,
    walledGardenService?: MikrotikWalledGardenService,
    private readonly config: RouterOnboardingServiceConfig = {}
  ) {
    this.vpnIpAllocator = new RouterVpnIpAllocatorService(routerRepo, uniqueLockRepo);
    this.walledGardenService =
      walledGardenService ||
      new MikrotikWalledGardenService({
        routerRepo,
        clientFactory: mikrotikClientFactory,
        masterKeyHexOverride: config.masterKeyHexOverride,
      });
  }

  /**
   * Attend que le routeur redevienne joignable (tunnel SSTP rétabli) après la rotation du secret PPP.
   * Réessaie jusqu'à expiration du budget : une seule tentative courte échoue sur les liaisons lentes.
   */
  private async waitForRouterReconnection<T extends { testConnection(): Promise<unknown> }>(
    createClient: () => T
  ): Promise<T> {
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const initialDelayMs = this.config.pppRotationReconnectDelayMs ?? 4000;
    const budgetMs = this.config.pppRotationReconnectTimeoutMs ?? 90_000;
    const intervalMs = this.config.pppRotationRetryIntervalMs ?? 3000;

    if (initialDelayMs > 0) {
      await sleep(initialDelayMs);
    }
    const deadline = Date.now() + budgetMs;
    let lastError: unknown = null;

    for (;;) {
      try {
        const candidate = createClient();
        await candidate.testConnection();
        return candidate;
      } catch (err) {
        lastError = err;
      }
      if (Date.now() >= deadline) break;
      if (intervalMs > 0) await sleep(intervalMs);
    }

    const reason = lastError instanceof Error ? lastError.message : 'aucune réponse';
    throw new Error(
      `Le routeur ne s'est pas reconnecté dans les ${Math.round(budgetMs / 1000)} s suivant la rotation du secret PPP (${reason})`
    );
  }

  private requireAdmin(context: ExecutionContext): void {
    if (!context || (context.actorRole !== 'super_admin' && context.actorRole !== 'admin')) {
      throw new ForbiddenError(
        'Seul l’administrateur est autorisé à lancer l’onboarding d’un routeur MikroTik'
      );
    }
  }

  private resolveSstpServerHost(): string {
    return (
      this.config.sstpServerHost ||
      process.env.SSTP_SERVER_HOST ||
      process.env.MTLS_RELAY_HOST ||
      '139.99.42.51'
    ).trim();
  }

  private resolveSstpServerPort(): number {
    if (this.config.sstpServerPort) return this.config.sstpServerPort;
    const raw = parseInt(process.env.SSTP_SERVER_PORT || '443', 10);
    return Number.isInteger(raw) && raw >= 1 && raw <= 65535 ? raw : 443;
  }

  private resolveVerifyServerCert(): boolean {
    if (typeof this.config.verifyServerCertificate === 'boolean') {
      return this.config.verifyServerCertificate;
    }
    return (process.env.SSTP_SERVER_VERIFY_CERT || 'true').trim().toLowerCase() !== 'false';
  }

  private resolveSstpPublicCaCert(): string | null {
    if (this.config.sstpPublicCaCertPem !== undefined) {
      return this.config.sstpPublicCaCertPem;
    }
    return normalizePemEnvValue(process.env.SSTP_PUBLIC_CA_CERT) || null;
  }

  private resolveAuthorizedCertCNs(): string[] {
    if (this.config.authorizedCertCNs && this.config.authorizedCertCNs.length > 0) {
      return this.config.authorizedCertCNs;
    }
    const raw =
      process.env.MTLS_RELAY_AUTHORIZED_CLIENT_CNS ||
      'TikWiFi Backend Staging,TikWiFi Backend Production';
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  private resolvePublicApiBaseUrl(): string {
    const raw =
      this.config.publicApiBaseUrl ||
      process.env.PUBLIC_API_BASE_URL ||
      process.env.PAYMENT_WEBHOOK_BASE_URL ||
      'https://tikwifi-backend-staging-v2.fly.dev';
    return raw.replace(/\/+$/, '');
  }

  private resolveEnrollmentTtlMinutes(): number {
    if (this.config.enrollmentTtlMinutes) return this.config.enrollmentTtlMinutes;
    const parsed = parseInt(process.env.ONBOARDING_ENROLLMENT_TTL_MINUTES || '20', 10);
    return Number.isInteger(parsed) && parsed >= 5 && parsed <= 120
      ? parsed
      : DEFAULT_ENROLLMENT_TTL_MINUTES;
  }

  private buildScriptsForSession(
    session: RouterOnboardingSessionEntity,
    rawEnrollmentToken: string,
    provisionalPppSecret: string,
    provisionalApiPassword: string,
    targetRosVersionOverride?: RouterOSVersion | 'auto'
  ): RouterOnboardingScriptsBundleDto {
    const apiBase = this.resolvePublicApiBaseUrl();
    const prefix = (process.env.API_PREFIX || '/api/v1').replace(/\/+$/, '');
    const quickFetchUrl = `${apiBase}${prefix}/public/routers/bootstrap/${encodeURIComponent(
      rawEnrollmentToken
    )}`;

    return buildRouterBootstrapScripts({
      routerId: session.routerId,
      routerName: session.routerName,
      vpnUsername: session.vpnUsername,
      provisionalPppSecret,
      provisionalApiPassword,
      apiUsername: session.apiUsername,
      apiPort: session.apiPort,
      sstpServerHost: this.resolveSstpServerHost(),
      sstpServerPort: this.resolveSstpServerPort(),
      verifyServerCertificate: this.resolveVerifyServerCert(),
      sstpPublicCaCertPem: this.resolveSstpPublicCaCert(),
      targetRosVersion: targetRosVersionOverride || session.declaredRosVersion,
      quickFetchUrl,
      expiresAtIso: session.enrollmentTokenExpiresAt
        ? new Date(session.enrollmentTokenExpiresAt).toISOString()
        : new Date(Date.now() + this.resolveEnrollmentTtlMinutes() * 60_000).toISOString(),
      maxFetches: session.enrollmentMaxFetches,
    });
  }

  /**
   * ÉTAPES 1 & 2 — Crée le routeur, alloue son IP VPN unique, provisionne le VPS via mTLS
   * et génère le script personnalisé (sans aucun secret permanent).
   */
  async startOnboarding(
    input: StartRouterOnboardingInput,
    context: ExecutionContext
  ): Promise<StartRouterOnboardingResponseDto> {
    this.requireAdmin(context);
    const validated = startRouterOnboardingInputSchema.parse(input);

    // 1. Vérifier les zones Wi-Fi si renseignées
    const uniqueZoneIds = Array.from(new Set(validated.zoneIds));
    if (this.zoneRepo && uniqueZoneIds.length > 0) {
      for (const zId of uniqueZoneIds) {
        const zone = await this.zoneRepo.findById(zId);
        if (!zone) {
          throw new BadRequestError(`Zone Wi-Fi introuvable : "${zId}"`);
        }
      }
    }

    const routerId = generateEntityId('RTR');
    const sessionId = generateEntityId('ONB');
    let nameLocked = false;
    let allocatedVpnIp: string | null = null;
    let ipLocked = false;

    try {
      if (this.uniqueLockRepo) {
        nameLocked = await this.uniqueLockRepo.acquireLock('router_name', validated.name, routerId);
        if (!nameLocked) {
          throw new ConflictError(
            `Un routeur portant le nom "${validated.name}" existe déjà dans Mikxalink`
          );
        }
      }

      // 2. Allocation atomique de l'IP VPN statique et du vpnUsername unique
      const allocation = await this.vpnIpAllocator.allocateForRouter(routerId);
      allocatedVpnIp = allocation.vpnIp;

      if (this.uniqueLockRepo) {
        ipLocked = await this.uniqueLockRepo.acquireLock('router_ip', allocation.vpnIp, routerId);
        if (!ipLocked) {
          throw new ConflictError(`Conflit d'adresse VPN "${allocation.vpnIp}"`);
        }
      }

      // 3. Génération des secrets PROVISOIRES (256 bits) + jeton temporaire d'enrôlement
      const provisionalPppSecret = generateStrongSecret(24);
      const provisionalApiPassword = generateStrongSecret(24);
      const rawEnrollmentToken = generateStrongSecret(32);
      const enrollmentTokenHash = hashEnrollmentToken(rawEnrollmentToken);
      const ttlMinutes = this.resolveEnrollmentTtlMinutes();
      const enrollmentTokenExpiresAt = new Date(Date.now() + ttlMinutes * 60_000);
      const maxFetches = this.config.maxEnrollmentFetches ?? DEFAULT_MAX_ENROLLMENT_FETCHES;

      const credentialsEncrypted = RouterCryptoUtil.encryptCredentials(
        { username: MIKSALINK_API_USERNAME, password: provisionalApiPassword },
        this.config.masterKeyHexOverride
      );
      const provisionalPppSecretEncrypted = RouterCryptoUtil.encryptSecret(
        provisionalPppSecret,
        this.config.masterKeyHexOverride
      );
      const provisionalApiPasswordEncrypted = RouterCryptoUtil.encryptSecret(
        provisionalApiPassword,
        this.config.masterKeyHexOverride
      );

      // 4. Création du routeur dans le dépôt (mode mtls-relay strict, zéro TCP direct)
      const router = await this.routerRepo.create(
        {
          name: validated.name,
          ipAddress: allocation.vpnIp,
          apiPort: 8728,
          rosVersion: validated.rosVersion === 'v6' ? 'v6' : 'v7',
          status: 'offline',
          lastSeenAt: null,
          zoneIds: uniqueZoneIds,
          credentialsEncrypted,
          connectionMode: 'mtls-relay',
          allowDirectTcp: false,
          vpnUsername: allocation.vpnUsername,
          vpnIp: allocation.vpnIp,
          onboardingStatus: 'preparing',
          onboardingSessionId: sessionId,
          bootstrapRotatedAt: null,
          macAddress: null,
          model: validated.model ?? null,
          uptimeSeconds: null,
          notes: validated.notes ?? null,
        },
        routerId
      );

      // Lier le routeur aux zones Wi-Fi sélectionnées
      if (this.zoneRepo && uniqueZoneIds.length > 0) {
        for (const zId of uniqueZoneIds) {
          const z = await this.zoneRepo.findById(zId);
          if (z && !(z.routerIds || []).includes(routerId)) {
            await this.zoneRepo.update(zId, {
              routerIds: [...(z.routerIds || []), routerId],
            });
          }
        }
      }

      let steps = createInitialSteps();
      steps = updateStepInList(steps, 'router_created', {
        status: 'completed',
        detail: `Identifiant unique attribué : ${routerId}`,
      });
      steps = updateStepInList(steps, 'vpn_allocated', {
        status: 'completed',
        detail: `Adresse privée dédiée : ${allocation.vpnIp}`,
      });

      // 5. Provisionnement RÉEL sur le VPS OVHcloud via le canal mTLS existant (port 8443)
      let vpsProvisionedAt: Date | null = null;
      let sessionStatus: RouterOnboardingSessionEntity['status'] = 'script_ready';
      let lastError: string | null = null;
      let failedStepKey: OnboardingStepKey | null = null;

      try {
        const { vpsRes, vpnIp: provisionedIp } = await this.provisionOnVpsWithIpFallback({
          routerId,
          vpnUsername: allocation.vpnUsername,
          pppSecret: provisionalPppSecret,
          vpnIp: allocation.vpnIp,
          apiPort: 8728,
        });
        if (provisionedIp !== allocation.vpnIp) {
          allocation.vpnIp = provisionedIp;
          allocatedVpnIp = provisionedIp;
          steps = updateStepInList(steps, 'vpn_allocated', {
            status: 'completed',
            detail: `Adresse privée dédiée : ${provisionedIp}`,
          });
        }

        if (!vpsRes.chapSecretsVerified || !vpsRes.registryVerified || !vpsRes.relayReloaded) {
          throw new Error(
            'Le provisionnement VPS a répondu sans confirmer la vérification complète (chap-secrets / registre / rechargement relais).'
          );
        }

        vpsProvisionedAt = new Date();
        steps = updateStepInList(steps, 'vps_provisioned', {
          status: 'completed',
          detail: `Passerelle provisionnée et rechargée sans interruption (${vpsRes.vpnIp})`,
        });
        steps = updateStepInList(steps, 'script_generated', {
          status: 'completed',
          detail: `Script prêt (valide ${ttlMinutes} min, jusqu'à ${maxFetches} téléchargements en cas de coupure réseau)`,
        });
      } catch (vpsErr: unknown) {
        const safeMsg = redactSensitiveText(
          vpsErr instanceof Error
            ? vpsErr.message
            : 'Impossible de provisionner la passerelle sécurisée VPS'
        );
        sessionStatus = 'failed';
        lastError = safeMsg;
        failedStepKey = 'vps_provisioned';
        steps = updateStepInList(steps, 'vps_provisioned', {
          status: 'failed',
          error: safeMsg,
          manualActionRequired:
            'Vérifiez que MTLS_RELAY_ENABLED=true, les certificats mTLS et le service miksalink-vps-provisioner sont actifs sur le VPS OVHcloud, puis cliquez sur « Réessayer ».',
        });
      }

      const session = await this.sessionRepo.create(
        {
          routerId,
          routerName: validated.name,
          zoneIds: uniqueZoneIds,
          declaredRosVersion: validated.rosVersion,
          vpnIp: allocation.vpnIp,
          vpnUsername: allocation.vpnUsername,
          apiUsername: MIKSALINK_API_USERNAME,
          apiPort: 8728,
          provisionalPppSecretEncrypted,
          provisionalApiPasswordEncrypted,
          enrollmentTokenHash,
          enrollmentTokenExpiresAt,
          enrollmentFetchCount: 0,
          enrollmentMaxFetches: maxFetches,
          scriptFetchedAt: null,
          credentialsRotatedAt: null,
          vpsProvisionedAt,
          status: sessionStatus,
          lastError,
          failedStepKey,
          steps,
          manualNotices: [],
          detectedInfo: createEmptyDetectedInfo(),
          createdBy: context.actorId,
        },
        sessionId
      );

      await this.routerRepo.update(routerId, {
        onboardingStatus: sessionStatus,
      });

      const updatedRouter = (await this.routerRepo.findById(routerId)) || router;

      await this.auditLogRepo.createLog({
        action: 'router.onboarding.start',
        actorId: context.actorId,
        actorRole: context.actorRole,
        targetEntity: 'routers',
        targetId: routerId,
        changes: {
          after: {
            sessionId,
            routerId,
            name: validated.name,
            vpnIp: allocation.vpnIp,
            status: sessionStatus,
            vpsProvisioned: Boolean(vpsProvisionedAt),
          },
        },
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });

      sharedReadCache.clear();

      const scripts = vpsProvisionedAt
        ? this.buildScriptsForSession(
            session,
            rawEnrollmentToken,
            provisionalPppSecret,
            provisionalApiPassword
          )
        : null;

      return {
        router: sanitizeRouterForApi(updatedRouter),
        session: toPublicSessionDto(session),
        scripts,
      };
    } catch (err) {
      if (allocatedVpnIp) {
        await this.vpnIpAllocator.releaseVpnIp(allocatedVpnIp, routerId);
      }
      if (this.uniqueLockRepo) {
        if (ipLocked && allocatedVpnIp) {
          try {
            await this.uniqueLockRepo.releaseLock('router_ip', allocatedVpnIp, routerId);
          } catch {}
        }
        if (nameLocked) {
          try {
            await this.uniqueLockRepo.releaseLock('router_name', validated.name, routerId);
          } catch {}
        }
      }
      throw err;
    }
  }

  /**
   * Relance le provisionnement VPS ou régénère un nouveau jeton d'enrôlement (avec nouveaux secrets provisoires).
   * Utile en cas de panne temporaire VPS ou d'expiration du jeton.
   */
  /**
   * Provisionne le compte VPN sur le VPS. Si le VPS signale que l'adresse est déjà tenue par un
   * autre routeur (VPN_IP_CONFLICT, ex. base remise à zéro alors que le VPS garde ses comptes),
   * on ne la lui prend jamais : elle est marquée occupée et une autre adresse est attribuée.
   */
  private async provisionOnVpsWithIpFallback(params: {
    routerId: string;
    vpnUsername: string;
    pppSecret: string;
    vpnIp: string;
    apiPort: number;
  }): Promise<{ vpsRes: Awaited<ReturnType<IVpsProvisioningClient['provisionRouter']>>; vpnIp: string }> {
    let vpnIp = params.vpnIp;
    for (let attempt = 0; ; attempt++) {
      try {
        const vpsRes = await this.vpsProvisioningClient.provisionRouter({
          routerId: params.routerId,
          vpnUsername: params.vpnUsername,
          pppSecret: params.pppSecret,
          vpnIp,
          apiPort: params.apiPort,
          authorizedCertCNs: this.resolveAuthorizedCertCNs(),
        });
        return { vpsRes, vpnIp };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        const code = (err as { code?: string } | null)?.code;
        const isConflict = code === 'VPN_IP_CONFLICT' || /VPN_IP_CONFLICT/.test(msg);
        if (!isConflict || attempt >= 4) throw err;

        // Libérer l'adresse refusée pour ce routeur, puis la réserver définitivement comme occupée sur le VPS
        await this.vpnIpAllocator.releaseVpnIp(vpnIp, params.routerId);
        if (this.uniqueLockRepo) {
          try {
            await this.uniqueLockRepo.releaseLock('router_ip', vpnIp, params.routerId);
          } catch {}
          await this.uniqueLockRepo.acquireLock('router_vpn_ip', vpnIp, 'VPS-OCCUPEE');
        }

        const next = await this.vpnIpAllocator.allocateForRouter(params.routerId);
        if (this.uniqueLockRepo) {
          const locked = await this.uniqueLockRepo.acquireLock('router_ip', next.vpnIp, params.routerId);
          if (!locked) throw new ConflictError(`Conflit d'adresse VPN "${next.vpnIp}"`);
        }
        await this.routerRepo.update(params.routerId, { ipAddress: next.vpnIp, vpnIp: next.vpnIp });
        console.warn(
          `[Onboarding] ${vpnIp} déjà tenue sur le VPS : nouvelle adresse ${next.vpnIp} pour ${params.routerId}`
        );
        vpnIp = next.vpnIp;
      }
    }
  }

  async retryOrRegenerateOnboarding(
    routerId: string,
    context: ExecutionContext,
    targetRosVersionOverride?: RouterOSVersion | 'auto'
  ): Promise<StartRouterOnboardingResponseDto> {
    this.requireAdmin(context);
    const router = await this.routerRepo.findById(routerId);
    if (!router) {
      throw new NotFoundError(`Routeur introuvable (${routerId})`);
    }
    const session = await this.sessionRepo.findByRouterId(routerId);
    if (!session) {
      throw new NotFoundError(`Aucune session d'onboarding trouvée pour le routeur "${routerId}"`);
    }
    if (session.credentialsRotatedAt || session.status === 'operational') {
      throw new ConflictError(
        'Ce routeur a déjà terminé la rotation de ses identifiants permanents. Le script provisoire ne peut plus être réémis.'
      );
    }

    const provisionalPppSecret = generateStrongSecret(24);
    const provisionalApiPassword = generateStrongSecret(24);
    const rawEnrollmentToken = generateStrongSecret(32);
    const enrollmentTokenHash = hashEnrollmentToken(rawEnrollmentToken);
    const ttlMinutes = this.resolveEnrollmentTtlMinutes();
    const enrollmentTokenExpiresAt = new Date(Date.now() + ttlMinutes * 60_000);
    const declaredRosVersion = targetRosVersionOverride || session.declaredRosVersion;

    const credentialsEncrypted = RouterCryptoUtil.encryptCredentials(
      { username: session.apiUsername, password: provisionalApiPassword },
      this.config.masterKeyHexOverride
    );

    let steps = [...session.steps];
    let vpsProvisionedAt = session.vpsProvisionedAt;
    let nextStatus: RouterOnboardingSessionEntity['status'] = 'script_ready';
    let lastError: string | null = null;
    let failedStepKey: OnboardingStepKey | null = null;

    let sessionVpnIp = session.vpnIp;
    try {
      const { vpsRes, vpnIp: provisionedIp } = await this.provisionOnVpsWithIpFallback({
        routerId: session.routerId,
        vpnUsername: session.vpnUsername,
        pppSecret: provisionalPppSecret,
        vpnIp: session.vpnIp,
        apiPort: session.apiPort,
      });
      if (provisionedIp !== session.vpnIp) {
        sessionVpnIp = provisionedIp;
        steps = updateStepInList(steps, 'vpn_allocated', {
          status: 'completed',
          detail: `Adresse privée dédiée : ${provisionedIp}`,
          error: null,
        });
      }

      if (!vpsRes.chapSecretsVerified || !vpsRes.registryVerified || !vpsRes.relayReloaded) {
        throw new Error('Vérification incomplète du provisionnement VPS');
      }

      vpsProvisionedAt = new Date();
      steps = updateStepInList(steps, 'vps_provisioned', {
        status: 'completed',
        detail: `Passerelle provisionnée et vérifiée (${vpsRes.vpnIp})`,
        error: null,
        manualActionRequired: null,
      });
      steps = updateStepInList(steps, 'script_generated', {
        status: 'completed',
        detail: `Nouveau script généré (valide ${ttlMinutes} min, jeton renouvelé)`,
        error: null,
      });
    } catch (vpsErr: unknown) {
      const safeMsg = redactSensitiveText(
        vpsErr instanceof Error ? vpsErr.message : 'Échec du provisionnement VPS'
      );
      nextStatus = 'failed';
      lastError = safeMsg;
      failedStepKey = 'vps_provisioned';
      steps = updateStepInList(steps, 'vps_provisioned', {
        status: 'failed',
        error: safeMsg,
        manualActionRequired:
          'Vérifiez la joignabilité du relais mTLS VPS (port 8443) et le service miksalink-vps-provisioner, puis réessayez.',
      });
    }

    await this.routerRepo.update(routerId, {
      credentialsEncrypted,
      onboardingStatus: nextStatus,
    });

    const updatedSession = await this.sessionRepo.update(session.id, {
      vpnIp: sessionVpnIp,
      declaredRosVersion,
      provisionalPppSecretEncrypted: RouterCryptoUtil.encryptSecret(
        provisionalPppSecret,
        this.config.masterKeyHexOverride
      ),
      provisionalApiPasswordEncrypted: RouterCryptoUtil.encryptSecret(
        provisionalApiPassword,
        this.config.masterKeyHexOverride
      ),
      enrollmentTokenHash,
      enrollmentTokenExpiresAt,
      enrollmentFetchCount: 0,
      scriptFetchedAt: null,
      vpsProvisionedAt,
      status: nextStatus,
      lastError,
      failedStepKey,
      steps,
    });

    await this.auditLogRepo.createLog({
      action: 'router.onboarding.regenerate',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'routers',
      targetId: routerId,
      changes: {
        after: {
          sessionId: session.id,
          status: nextStatus,
          declaredRosVersion,
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    const refreshedRouter = (await this.routerRepo.findById(routerId)) || router;
    const scripts =
      nextStatus === 'script_ready'
        ? this.buildScriptsForSession(
            updatedSession,
            rawEnrollmentToken,
            provisionalPppSecret,
            provisionalApiPassword,
            declaredRosVersion
          )
        : null;

    return {
      router: sanitizeRouterForApi(refreshedRouter),
      session: toPublicSessionDto(updatedSession),
      scripts,
    };
  }

  /**
   * Téléchargement sécurisé du script par le MikroTik via `/tool fetch` (jeton temporaire haché SHA-256).
   * Tolérant aux micro-coupures réseau : autorise jusqu'à `enrollmentMaxFetches` (défaut 5) récupérations
   * pendant la fenêtre TTL, puis s'invalide définitivement dès la rotation des secrets ou l'expiration.
   */
  async fetchBootstrapScriptByToken(rawToken: string): Promise<{
    script: string;
    routerId: string;
    fetchCount: number;
  }> {
    const cleanToken = (rawToken || '').trim();
    if (!cleanToken || cleanToken.length < 24) {
      throw new BadRequestError('Jeton d’enrôlement invalide');
    }

    const tokenHash = hashEnrollmentToken(cleanToken);
    const session = await this.sessionRepo.findByEnrollmentTokenHash(tokenHash);
    if (!session) {
      throw new NotFoundError('Jeton d’enrôlement introuvable, déjà consommé ou révoqué');
    }

    if (session.credentialsRotatedAt || session.status === 'operational') {
      throw new ConflictError(
        'Ce routeur est déjà enrôlé et ses identifiants provisoires ont été remplacés'
      );
    }

    const now = new Date();
    if (
      session.enrollmentTokenExpiresAt &&
      now.getTime() > new Date(session.enrollmentTokenExpiresAt).getTime()
    ) {
      await this.sessionRepo.update(session.id, {
        status: 'expired',
        lastError: 'Le jeton temporaire d’enrôlement a expiré. Générez un nouveau script dans Mikxalink.',
        failedStepKey: 'script_executed',
      });
      throw new BadRequestError('Jeton d’enrôlement expiré : veuillez régénérer un nouveau script');
    }

    if (session.enrollmentFetchCount >= session.enrollmentMaxFetches) {
      throw new ConflictError(
        'Nombre maximal de téléchargements atteint pour ce jeton. Régénérez un nouveau script dans Mikxalink.'
      );
    }

    if (!session.provisionalPppSecretEncrypted || !session.provisionalApiPasswordEncrypted) {
      throw new ConflictError('Les identifiants provisoires de cette session ne sont plus disponibles');
    }

    const provisionalPppSecret = RouterCryptoUtil.decryptSecret(
      session.provisionalPppSecretEncrypted,
      this.config.masterKeyHexOverride
    );
    const provisionalApiPassword = RouterCryptoUtil.decryptSecret(
      session.provisionalApiPasswordEncrypted,
      this.config.masterKeyHexOverride
    );

    const nextFetchCount = session.enrollmentFetchCount + 1;
    const steps = updateStepInList(session.steps, 'script_executed', {
      status: 'completed',
      detail: `Script récupéré par le routeur (téléchargement ${nextFetchCount}/${session.enrollmentMaxFetches})`,
    });

    const updated = await this.sessionRepo.update(session.id, {
      enrollmentFetchCount: nextFetchCount,
      scriptFetchedAt: now,
      status: session.status === 'script_ready' ? 'awaiting_script' : session.status,
      steps,
    });

    const bundle = this.buildScriptsForSession(
      updated,
      cleanToken,
      provisionalPppSecret,
      provisionalApiPassword
    );

    return {
      script: bundle.fullScript,
      routerId: session.routerId,
      fetchCount: nextFetchCount,
    };
  }

  async getOnboardingStatus(
    routerId: string,
    context: ExecutionContext
  ): Promise<CheckRouterOnboardingResponseDto> {
    this.requireAdmin(context);
    const router = await this.routerRepo.findById(routerId);
    if (!router) {
      throw new NotFoundError(`Routeur introuvable (${routerId})`);
    }
    const session = await this.sessionRepo.findByRouterId(routerId);
    if (!session) {
      throw new NotFoundError(`Aucune session d'onboarding associée au routeur "${routerId}"`);
    }
    return {
      router: sanitizeRouterForApi(router),
      session: toPublicSessionDto(session),
    };
  }

  async getRollbackScript(routerId: string, context: ExecutionContext): Promise<string> {
    this.requireAdmin(context);
    const router = await this.routerRepo.findById(routerId);
    if (!router) {
      throw new NotFoundError(`Routeur introuvable (${routerId})`);
    }
    return buildRouterRollbackScript(router.id);
  }

  /**
   * ÉTAPES 4, 5 & 6 — Vérification RÉELLE du tunnel VPN, connexion API via relais mTLS,
   * rotation automatique des secrets provisoires (API + PPP), audit Hotspot,
   * synchronisation Walled Garden (+ MoneyFusion), profils Hotspot et contrôle final.
   */
  async checkAndAdvanceOnboarding(
    routerId: string,
    context: ExecutionContext
  ): Promise<CheckRouterOnboardingResponseDto> {
    this.requireAdmin(context);

    let router = await this.routerRepo.findById(routerId);
    if (!router) {
      throw new NotFoundError(`Routeur introuvable (${routerId})`);
    }

    let session = await this.sessionRepo.findByRouterId(routerId);
    if (!session) {
      throw new NotFoundError(`Aucune session d'onboarding trouvée pour le routeur "${routerId}"`);
    }

    if (session.status === 'operational') {
      return {
        router: sanitizeRouterForApi(router),
        session: toPublicSessionDto(session),
      };
    }

    if (!session.vpsProvisionedAt) {
      return {
        router: sanitizeRouterForApi(router),
        session: toPublicSessionDto(session),
      };
    }

    // L'expiration du jeton n'est évaluée qu'APRÈS le contrôle du tunnel (voir plus bas) : un routeur
    // déjà connecté avec ses identifiants provisoires a prouvé son enrôlement, quel que soit le délai.
    const enrollmentExpired =
      !session.credentialsRotatedAt &&
      Boolean(session.enrollmentTokenExpiresAt) &&
      Date.now() > new Date(session.enrollmentTokenExpiresAt as Date).getTime();

    let steps = [...session.steps];
    const manualNotices: OnboardingManualNotice[] = [];
    const detectedInfo: OnboardingDetectedRouterInfo = { ...session.detectedInfo };

    // -------------------------------------------------------------------------
    // 1. VÉRIFICATION RÉELLE DU TUNNEL VPN SSTP SUR LE VPS (accel-cmd)
    // -------------------------------------------------------------------------
    let vpnSession;
    try {
      vpnSession = await this.vpsProvisioningClient.getSessionStatus(
        session.routerId,
        session.vpnUsername
      );
    } catch (err: unknown) {
      const safeErr = redactSensitiveText(
        err instanceof Error ? err.message : 'Erreur de contrôle de session VPN sur le VPS'
      );
      steps = updateStepInList(steps, 'vpn_tunnel_detected', {
        status: 'failed',
        error: safeErr,
      });
      session = await this.sessionRepo.update(session.id, {
        status: 'failed',
        lastError: safeErr,
        failedStepKey: 'vpn_tunnel_detected',
        steps,
      });
      return {
        router: sanitizeRouterForApi(router),
        session: toPublicSessionDto(session),
      };
    }

    if (!vpnSession.connected && enrollmentExpired) {
      steps = updateStepInList(steps, 'vpn_tunnel_detected', {
        status: 'failed',
        error:
          'Délai d’enrôlement expiré avant détection du tunnel VPN. Régénérez un nouveau script.',
      });
      session = await this.sessionRepo.update(session.id, {
        status: 'expired',
        lastError: 'Session d’enrôlement expirée : veuillez régénérer un nouveau script.',
        failedStepKey: 'vpn_tunnel_detected',
        steps,
      });
      await this.routerRepo.update(routerId, { onboardingStatus: 'expired' });
      router = (await this.routerRepo.findById(routerId)) || router;
      return {
        router: sanitizeRouterForApi(router),
        session: toPublicSessionDto(session),
      };
    }

    if (!vpnSession.connected) {
      steps = updateStepInList(steps, 'vpn_tunnel_detected', {
        status: 'running',
        detail:
          'En attente de la connexion du routeur… Collez le script dans Winbox > New Terminal puis patientez quelques secondes.',
        error: null,
      });
      session = await this.sessionRepo.update(session.id, {
        status: 'awaiting_script',
        lastError: null,
        failedStepKey: null,
        steps,
      });
      return {
        router: sanitizeRouterForApi(router),
        session: toPublicSessionDto(session),
      };
    }

    // Tunnel SSTP réellement établi !
    if (steps.find((s) => s.key === 'script_executed')?.status !== 'completed') {
      steps = updateStepInList(steps, 'script_executed', {
        status: 'completed',
        detail: 'Exécution confirmée par l’établissement du tunnel sortant',
      });
    }
    steps = updateStepInList(steps, 'vpn_tunnel_detected', {
      status: 'completed',
      detail: `Tunnel actif (${vpnSession.interfaceName || 'sstp'}, IP ${
        vpnSession.vpnIp || session.vpnIp
      }${vpnSession.uptime ? `, actif depuis ${vpnSession.uptime}` : ''})`,
    });
    const saveProgress = async (): Promise<void> => {
      try {
        session = await this.sessionRepo.update(session!.id, { steps });
      } catch {
        // Simple affichage de progression : ne jamais faire échouer la vérification pour ça
      }
    };

    // Progression visible pendant la vérification (l'écran relit l'état toutes les quelques secondes)
    await saveProgress();

    // -------------------------------------------------------------------------
    // 2. CONNEXION RÉELLE VIA RELAIS mTLS + VALIDATION CERTIFICAT + API ROUTEROS
    // -------------------------------------------------------------------------
    let activeCredentials = RouterCryptoUtil.decryptCredentials(
      router.credentialsEncrypted,
      this.config.masterKeyHexOverride
    );

    const buildClient = (
      creds: { username: string; password: string },
      timeoutMs = ONBOARDING_ROUTER_TIMEOUT_MS
    ) =>
      this.mikrotikClientFactory.createClient(
        buildMikrotikConnectionConfig(router!, creds, { timeoutMs })
      );

    let client = buildClient(activeCredentials);
    let testResult;
    try {
      testResult = await client.testConnection();
    } catch (connErr: unknown) {
      const rawMsg =
        connErr instanceof Error ? connErr.message : 'Échec de communication avec le routeur';
      const safeMsg = redactSensitiveText(rawMsg);

      let failingKey: OnboardingStepKey = 'routeros_api_reachable';
      if (/certificat|TLS|CERT|SSL/i.test(rawMsg)) {
        failingKey = 'certificate_validated';
      } else if (
        /ROUTER_NOT_FOUND|ROUTER_REVOKED|relais mTLS|MTLS_RELAY/i.test(rawMsg)
      ) {
        failingKey = 'mtls_relay_ready';
      } else if (connErr instanceof MikrotikAuthenticationError) {
        failingKey = 'routeros_api_reachable';
      }

      steps = updateStepInList(steps, failingKey, {
        status: 'failed',
        error: safeMsg,
        manualActionRequired:
          connErr instanceof MikrotikAuthenticationError
            ? 'Le compte API provisoire a été refusé par le routeur. Réexécutez le script dans Winbox ou régénérez un nouveau script.'
            : connErr instanceof MikrotikTimeoutError || connErr instanceof MikrotikUnreachableError
            ? 'Le tunnel VPN est actif mais le port API 8728 ne répond pas encore. Vérifiez les règles pare-feu input sur le routeur puis réessayez.'
            : null,
      });

      session = await this.sessionRepo.update(session.id, {
        status: 'failed',
        lastError: safeMsg,
        failedStepKey: failingKey,
        steps,
      });
      await this.routerRepo.update(routerId, { onboardingStatus: 'failed' });
      router = (await this.routerRepo.findById(routerId)) || router;

      return {
        router: sanitizeRouterForApi(router),
        session: toPublicSessionDto(session),
      };
    }

    // Liaison mTLS + API RouterOS réellement validées !
    steps = updateStepInList(steps, 'certificate_validated', {
      status: 'completed',
      detail: 'Authentification mutuelle TLS 1.2+ validée',
    });
    steps = updateStepInList(steps, 'mtls_relay_ready', {
      status: 'completed',
      detail: `Canal relais mTLS actif vers ${session.vpnIp}:${session.apiPort}`,
    });
    steps = updateStepInList(steps, 'router_identified', {
      status: 'completed',
      detail: `Identité : ${testResult.identity}${testResult.model ? ` (${testResult.model})` : ''}`,
    });
    steps = updateStepInList(steps, 'routeros_api_reachable', {
      status: 'completed',
      detail: `API RouterOS accessible (${testResult.latencyMs} ms)`,
    });
    steps = updateStepInList(steps, 'ros_version_detected', {
      status: 'completed',
      detail: `RouterOS ${testResult.rawVersion} (${testResult.rosMajorVersion.toUpperCase()})`,
    });

    detectedInfo.identity = testResult.identity;
    detectedInfo.rawVersion = testResult.rawVersion;
    detectedInfo.rosMajorVersion = testResult.rosMajorVersion;
    detectedInfo.model = testResult.model || router.model;
    detectedInfo.architecture = testResult.architecture || null;
    detectedInfo.latencyMs = testResult.latencyMs;

    await this.routerRepo.update(routerId, {
      rosVersion: testResult.rosMajorVersion,
      model: detectedInfo.model,
      uptimeSeconds: testResult.uptimeSeconds,
      status: 'online',
      lastSeenAt: new Date(),
      onboardingStatus: session.credentialsRotatedAt ? 'configuring' : 'rotating_credentials',
    });
    router = (await this.routerRepo.findById(routerId)) || router;

    // Progression visible pendant la vérification (l'écran relit l'état toutes les quelques secondes)
    await saveProgress();

    // -------------------------------------------------------------------------
    // 3. ROTATION AUTOMATIQUE DES IDENTIFIANTS PROVISOIRES (API + PPP)
    // -------------------------------------------------------------------------
    if (!session.credentialsRotatedAt) {
      try {
        if (
          typeof client.updateApiUserPassword !== 'function' ||
          typeof client.updateSstpClientPassword !== 'function'
        ) {
          throw new Error(
            'Le client RouterOS ne supporte pas la rotation automatique des identifiants'
          );
        }

        // 3a. Rotation du mot de passe API RouterOS (256 bits) + vérification immédiate
        const permanentApiPassword = generateStrongSecret(28);
        await client.updateApiUserPassword(session.apiUsername, permanentApiPassword);

        const nextCreds = {
          username: session.apiUsername,
          password: permanentApiPassword,
        };
        const verifiedClient = buildClient(nextCreds);
        await verifiedClient.testConnection();

        // Chiffrement AES-256-GCM immédiat des identifiants permanents
        const permanentEncrypted = RouterCryptoUtil.encryptCredentials(
          nextCreds,
          this.config.masterKeyHexOverride
        );
        await this.routerRepo.update(routerId, {
          credentialsEncrypted: permanentEncrypted,
        });
        router = (await this.routerRepo.findById(routerId)) || router;
        activeCredentials = nextCreds;
        client = verifiedClient;

        // 3b. Rotation du secret PPP SSTP (VPS d'abord puis MikroTik)
        const permanentPppSecret = generateStrongSecret(28);
        const pppRotateRes = await this.vpsProvisioningClient.rotatePppSecret({
          routerId: session.routerId,
          vpnUsername: session.vpnUsername,
          newPppSecret: permanentPppSecret,
          vpnIp: session.vpnIp,
          terminateExistingSession: false,
        });
        if (!pppRotateRes.chapSecretsVerified) {
          throw new Error('Échec de vérification de la rotation du secret PPP sur le VPS');
        }

        try {
          await client.updateSstpClientPassword!(
            MIKSALINK_SSTP_INTERFACE_NAME,
            permanentPppSecret
          );
        } catch {
          // Normal : RouterOS redémarre l'interface SSTP en appliquant le nouveau secret et coupe
          // souvent la session API avant d'acquitter la commande.
        }

        // Dans TOUS les cas, l'interface SSTP redémarre : la session API en cours est morte.
        // Attendre la reconnexion réelle du tunnel avec le nouveau secret (observé sur THIBDEV via
        // Starlink : ~10 s de coupure et 500-900 ms de latence), puis repartir d'une session neuve.
        client = await this.waitForRouterReconnection(() => buildClient(activeCredentials));

        const rotatedAt = new Date();
        steps = updateStepInList(steps, 'credentials_rotated', {
          status: 'completed',
          detail:
            'Mot de passe API et secret VPN provisoires remplacés par des clés permanentes 256 bits chiffrées AES-256-GCM',
        });

        session = await this.sessionRepo.update(session.id, {
          provisionalPppSecretEncrypted: null,
          provisionalApiPasswordEncrypted: null,
          enrollmentTokenHash: null,
          credentialsRotatedAt: rotatedAt,
          status: 'configuring',
          steps,
          detectedInfo,
        });

        await this.routerRepo.update(routerId, {
          bootstrapRotatedAt: rotatedAt,
          onboardingStatus: 'configuring',
        });
        router = (await this.routerRepo.findById(routerId)) || router;

        await this.auditLogRepo.createLog({
          action: 'router.onboarding.credentials_rotated',
          actorId: context.actorId,
          actorRole: context.actorRole,
          targetEntity: 'routers',
          targetId: routerId,
          changes: {
            after: {
              sessionId: session.id,
              rotatedAt: rotatedAt.toISOString(),
            },
          },
          ipAddress: context.ipAddress ?? null,
          userAgent: context.userAgent ?? null,
        });
      } catch (rotErr: unknown) {
        const safeErr = redactSensitiveText(
          rotErr instanceof Error
            ? rotErr.message
            : 'Échec de la rotation des identifiants provisoires'
        );
        steps = updateStepInList(steps, 'credentials_rotated', {
          status: 'failed',
          error: safeErr,
        });
        session = await this.sessionRepo.update(session.id, {
          status: 'failed',
          lastError: safeErr,
          failedStepKey: 'credentials_rotated',
          steps,
          detectedInfo,
        });
        await this.routerRepo.update(routerId, { onboardingStatus: 'failed' });
        router = (await this.routerRepo.findById(routerId)) || router;

        return {
          router: sanitizeRouterForApi(router),
          session: toPublicSessionDto(session),
        };
      }
    }

    // -------------------------------------------------------------------------
    // 4. CONFIGURATION AUTOMATIQUE VÉRIFIÉE (Hotspot, Profils, Walled Garden)
    // -------------------------------------------------------------------------

    // 4a. Audit non destructif du serveur Hotspot (ne touche jamais aux bridges, LAN ou DHCP)
    try {
      if (typeof client.inspectHotspotConfig === 'function') {
        const hs = await client.inspectHotspotConfig();
        detectedInfo.hotspotActive = hs.hasActiveHotspot;
        detectedInfo.hotspotServerName = hs.serverName;
        detectedInfo.hotspotDirectory = hs.htmlDirectory;
        detectedInfo.hotspotLoginUrl = hs.recommendedLoginUrl;

        if (hs.hasActiveHotspot) {
          steps = updateStepInList(steps, 'hotspot_checked', {
            status: 'completed',
            detail: `Serveur Hotspot actif (${hs.serverName || 'default'}${
              hs.htmlDirectory ? `, dossier ${hs.htmlDirectory}` : ''
            })`,
          });

          if (hs.recommendedLoginUrl && !router.onlineTicketConfig?.hotspotLoginUrl) {
            await this.routerRepo.update(routerId, {
              onlineTicketConfig: {
                voucherMode: router.onlineTicketConfig?.voucherMode || 'vc',
                codeLength: router.onlineTicketConfig?.codeLength || 8,
                ...(router.onlineTicketConfig?.codeCharset
                  ? { codeCharset: router.onlineTicketConfig.codeCharset }
                  : {}),
                ticketPrefix: router.onlineTicketConfig?.ticketPrefix ?? 'ONL-',
                hotspotLoginUrl: hs.recommendedLoginUrl,
              },
            });
            router = (await this.routerRepo.findById(routerId)) || router;
          }
        } else {
          steps = updateStepInList(steps, 'hotspot_checked', {
            status: 'warning',
            detail: 'Aucun serveur Hotspot actif détecté sur cet équipement',
            manualActionRequired:
              'Créez le serveur Hotspot sur votre interface LAN/Bridge depuis Winbox (IP → Hotspot → Hotspot Setup), sans modifier les interfaces existantes.',
          });
          manualNotices.push({
            code: 'HOTSPOT_SERVER_MISSING',
            title: 'Serveur Hotspot à activer dans Winbox',
            description:
              'Mikxalink ne modifie pas automatiquement vos bridges, interfaces LAN ni pools DHCP. Créez le serveur Hotspot via Winbox (IP → Hotspot → Hotspot Setup), puis relancez la vérification.',
            severity: 'warning',
          });
        }
      } else {
        steps = updateStepInList(steps, 'hotspot_checked', {
          status: 'completed',
          detail: 'Audit Hotspot non requis sur cet adaptateur',
        });
      }
    } catch (hsErr: unknown) {
      const safeErr = redactSensitiveText(
        hsErr instanceof Error ? hsErr.message : 'Impossible de lire l’état Hotspot'
      );
      steps = updateStepInList(steps, 'hotspot_checked', {
        status: 'warning',
        error: safeErr,
      });
      manualNotices.push({
        code: 'HOTSPOT_INSPECTION_WARNING',
        title: 'Vérification Hotspot incomplète',
        description: safeErr,
        severity: 'warning',
      });
    }

    const inRouterSession = <T>(fn: () => Promise<T>): Promise<T> =>
      client.withSharedSession ? client.withSharedSession(fn) : fn();

    // 4b. Synchronisation idempotente des profils Hotspot liés aux forfaits de la zone/routeur
    try {
      // Une seule session RouterOS pour toutes les commandes des profils (tunnel lent)
      await inRouterSession(async () => {
        let syncedProfilesCount = 0;
        const candidatePlans = this.planRepo
          ? (await this.planRepo.findActive()).filter(
              (p) =>
                p.status === 'active' &&
                // Profils Mikhmon importés : gérés par Mikhmon, jamais réalignés par Mikxalink
                !p.importSource &&
                (p.routerId === routerId ||
                  (!p.routerId && p.zoneId && (router!.zoneIds || []).includes(p.zoneId)))
            )
          : [];
  
        if (candidatePlans.length > 0) {
          const existingProfiles = await client.listHotspotProfiles();
          const existingByName = new Map(existingProfiles.map((p) => [p.name, p]));
  
          for (const plan of candidatePlans) {
            const profileName = (plan.mikrotikProfile || '').trim();
            if (!profileName || profileName === 'default') continue;
  
            if (existingByName.has(profileName)) {
              await client.updateHotspotProfile(profileName, {
                rateLimit: plan.rateLimit,
                sharedUsers: plan.sharedUsers || 1,
              });
              await alignProfileRouterSettings(client as any, profileName, existingByName.get(profileName)!, plan);
            } else {
              await client.createHotspotProfile({
                name: profileName,
                rateLimit: plan.rateLimit,
                sharedUsers: plan.sharedUsers || 1,
                ...planProfileRouterSettings(plan),
              });
            }
            syncedProfilesCount++;
          }
  
          await ensureMacCookieLogin(client);
  
          // Relecture réelle de vérification
          const verifiedProfiles = await client.listHotspotProfiles();
          detectedInfo.profilesSyncedCount = syncedProfilesCount;
          steps = updateStepInList(steps, 'profiles_synced', {
            status: 'completed',
            detail: `${syncedProfilesCount} profil(s) synchronisé(s) et vérifié(s) (${verifiedProfiles.length} au total sur le routeur)`,
          });
        } else {
          const verifiedProfiles = await client.listHotspotProfiles();
          detectedInfo.profilesSyncedCount = 0;
          steps = updateStepInList(steps, 'profiles_synced', {
            status: 'completed',
            detail: `Aucun forfait rattaché pour le moment (${verifiedProfiles.length} profil(s) présents sur le routeur)`,
          });
        }
        });
    } catch (profErr: unknown) {
      const safeErr = redactSensitiveText(
        profErr instanceof Error ? profErr.message : 'Erreur de synchronisation des profils Hotspot'
      );
      steps = updateStepInList(steps, 'profiles_synced', {
        status: 'failed',
        error: safeErr,
      });
      session = await this.sessionRepo.update(session.id, {
        status: 'failed',
        lastError: safeErr,
        failedStepKey: 'profiles_synced',
        steps,
        manualNotices,
        detectedInfo,
      });
      await this.routerRepo.update(routerId, { onboardingStatus: 'failed' });
      router = (await this.routerRepo.findById(routerId)) || router;
      return {
        router: sanitizeRouterForApi(router),
        session: toPublicSessionDto(session),
      };
    }

    await saveProgress();

    // 4c. Synchronisation Walled Garden (Mikxalink Frontend, Backend, MoneyFusion, Polices)
    try {
      // Toutes les règles dans UNE session : auparavant chaque règle rouvrait plusieurs connexions
      // (relecture des listes + écriture), soit plusieurs minutes à travers le tunnel.
      const wgSync = await inRouterSession(() =>
        this.walledGardenService.withRouterClient(routerId, client, () =>
          this.walledGardenService.syncPurchaseJourneyRules(routerId, {
            includeFontsCdn: true,
            includeHttpsIpRules: true,
            includeMoneyFusion: true,
          })
        )
      );

      detectedInfo.walledGardenStatus = wgSync.status;
      detectedInfo.walledGardenRulesCount = wgSync.report.summary.presentCount;

      if (wgSync.status === 'ready') {
        steps = updateStepInList(steps, 'walled_garden_synced', {
          status: 'completed',
          detail: `${wgSync.report.summary.presentCount}/${wgSync.report.summary.totalRequired} règles vérifiées (Mikxalink + MoneyFusion)`,
        });
      } else {
        const conflictText =
          wgSync.report.syncPlan.unresolvableConflicts.join(' ; ') ||
          wgSync.error ||
          'Certaines règles Walled Garden nécessitent une vérification manuelle.';
        steps = updateStepInList(steps, 'walled_garden_synced', {
          status: 'warning',
          detail: `${wgSync.report.summary.presentCount}/${wgSync.report.summary.totalRequired} règles conformes`,
          error: conflictText,
          manualActionRequired:
            'Consultez l’écran Walled Garden du routeur pour lever le conflit sans écraser vos règles manuelles.',
        });
        manualNotices.push({
          code: 'WALLED_GARDEN_CONFLICT',
          title: 'Vérification manuelle Walled Garden recommandée',
          description: conflictText,
          severity: 'warning',
        });
      }
    } catch (wgErr: unknown) {
      const safeErr = redactSensitiveText(
        wgErr instanceof Error
          ? wgErr.message
          : 'Erreur lors de la synchronisation Walled Garden'
      );
      if (wgErr instanceof ConflictError) {
        detectedInfo.walledGardenStatus = 'blocked';
        steps = updateStepInList(steps, 'walled_garden_synced', {
          status: 'warning',
          detail: 'Conflit détecté avec une règle Walled Garden existante (non écrasée)',
          error: safeErr,
          manualActionRequired:
            'Ouvrez l’écran Walled Garden du routeur pour résoudre le conflit manuellement sans altérer vos règles tierces.',
        });
        manualNotices.push({
          code: 'WALLED_GARDEN_CONFLICT',
          title: 'Règles Walled Garden en conflit à vérifier',
          description: safeErr,
          severity: 'warning',
        });
      } else {
        steps = updateStepInList(steps, 'walled_garden_synced', {
          status: 'failed',
          error: safeErr,
        });
        session = await this.sessionRepo.update(session.id, {
          status: 'failed',
          lastError: safeErr,
          failedStepKey: 'walled_garden_synced',
          steps,
          manualNotices,
          detectedInfo,
        });
        await this.routerRepo.update(routerId, { onboardingStatus: 'failed' });
        router = (await this.routerRepo.findById(routerId)) || router;
        return {
          router: sanitizeRouterForApi(router),
          session: toPublicSessionDto(session),
        };
      }
    }

    // 4d. Vérification finale réelle avec les identifiants permanents
    try {
      const finalCheck = await buildClient(activeCredentials).testConnection();
      detectedInfo.latencyMs = finalCheck.latencyMs;
      steps = updateStepInList(steps, 'verification_completed', {
        status: 'completed',
        detail: `Liaison finale validée (${finalCheck.identity} — ${finalCheck.latencyMs} ms)`,
      });
    } catch (finalErr: unknown) {
      const safeErr = redactSensitiveText(
        finalErr instanceof Error ? finalErr.message : 'Échec de la vérification finale'
      );
      steps = updateStepInList(steps, 'verification_completed', {
        status: 'failed',
        error: safeErr,
      });
      session = await this.sessionRepo.update(session.id, {
        status: 'failed',
        lastError: safeErr,
        failedStepKey: 'verification_completed',
        steps,
        manualNotices,
        detectedInfo,
      });
      await this.routerRepo.update(routerId, { onboardingStatus: 'failed' });
      router = (await this.routerRepo.findById(routerId)) || router;
      return {
        router: sanitizeRouterForApi(router),
        session: toPublicSessionDto(session),
      };
    }

    // -------------------------------------------------------------------------
    // 5. ROUTEUR OPÉRATIONNEL !
    // -------------------------------------------------------------------------
    session = await this.sessionRepo.update(session.id, {
      status: 'operational',
      lastError: null,
      failedStepKey: null,
      steps,
      manualNotices,
      detectedInfo,
    });

    await this.routerRepo.update(routerId, {
      status: 'online',
      lastSeenAt: new Date(),
      onboardingStatus: 'operational',
    });
    router = (await this.routerRepo.findById(routerId)) || router;

    await this.auditLogRepo.createLog({
      action: 'router.onboarding.completed',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'routers',
      targetId: routerId,
      changes: {
        after: {
          sessionId: session.id,
          identity: detectedInfo.identity,
          rosVersion: detectedInfo.rosMajorVersion,
          hotspotActive: detectedInfo.hotspotActive,
          walledGardenStatus: detectedInfo.walledGardenStatus,
          profilesSyncedCount: detectedInfo.profilesSyncedCount,
          manualNoticesCount: manualNotices.length,
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    sharedReadCache.clear();

    return {
      router: sanitizeRouterForApi(router),
      session: toPublicSessionDto(session),
    };
  }
}
