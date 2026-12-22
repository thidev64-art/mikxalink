import {
  IMikrotikClient,
  IMikrotikClientFactory,
  MikrotikWalledGardenWebRule,
  MikrotikWalledGardenIpRule,
  CreateMikrotikWalledGardenWebRuleInput,
  UpdateMikrotikWalledGardenWebRuleInput,
  CreateMikrotikWalledGardenIpRuleInput,
  UpdateMikrotikWalledGardenIpRuleInput,
  buildMikrotikConnectionConfig,
} from '../network/mikrotik/mikrotik-client.interface';
import { IRouterRepository } from '../repositories/interfaces/repository.interfaces';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import {
  BadRequestError,
  NotFoundError,
  ConflictError,
  ServiceUnavailableError,
} from '../errors/AppError';
import {
  MikrotikUnreachableError,
  MikrotikTimeoutError,
  MikrotikAuthenticationError,
  MikrotikCommandRejectedError,
} from '../network/mikrotik/mikrotik.errors';

export type WalledGardenRuleType = 'web' | 'ip';

export interface DesiredWalledGardenWebRule {
  targetKey: string;
  dstHost: string;
  dstPort?: string | number;
  path?: string;
  method?: string;
  server?: string;
  action?: 'allow' | 'deny';
  disabled?: boolean;
}

export interface DesiredWalledGardenIpRule {
  targetKey: string;
  dstHost?: string;
  dstAddress?: string;
  dstPort?: string | number;
  protocol?: string;
  server?: string;
  action?: 'accept' | 'drop' | 'reject';
  disabled?: boolean;
}

export interface EnhancedWalledGardenWebRule extends MikrotikWalledGardenWebRule {
  isTikWiFiOwned: boolean;
  targetKey: string | null;
  isAmbiguous: boolean;
}

export interface EnhancedWalledGardenIpRule extends MikrotikWalledGardenIpRule {
  isTikWiFiOwned: boolean;
  targetKey: string | null;
  isAmbiguous: boolean;
}

export interface WalledGardenListResult {
  routerId: string;
  webRules: EnhancedWalledGardenWebRule[];
  ipRules: EnhancedWalledGardenIpRule[];
}

export type EnsureRuleStatus = 'already_exists' | 'created' | 'updated';

export interface EnsureRuleResult<T> {
  status: EnsureRuleStatus;
  rule: T;
  writePerformed: boolean;
  note?: string;
}

export interface VerifyWalledGardenRuleQuery {
  type: WalledGardenRuleType;
  targetKey: string;
  expectedDstHost?: string;
  expectedDstAddress?: string;
  expectedDstPort?: string | number;
  expectedAction?: string;
}

export interface VerifyRuleResult {
  exists: boolean;
  matches: boolean;
  isOwnedByTikWiFi: boolean;
  rule?: MikrotikWalledGardenWebRule | MikrotikWalledGardenIpRule;
  differences: string[];
}

export interface RemoveRuleResult {
  status: 'removed' | 'not_found';
  targetKey: string;
  type: WalledGardenRuleType;
  deleted: boolean;
  writePerformed: boolean;
}

// =============================================================================
// PARCOURS D'ACHAT TIKWIFI — TYPES ET STRUCTURES (MISSION 05.20-C)
// =============================================================================

export type PurchaseJourneyReadinessStatus = 'ready' | 'incomplete' | 'blocked';

export type PurchaseJourneyDestinationCategory =
  | 'frontend'
  | 'backend'
  | 'payment_gateway'
  | 'cdn_assets';

export interface PurchaseJourneyRuleRequirement {
  category: PurchaseJourneyDestinationCategory;
  targetKey: string;
  type: 'web' | 'ip';
  dstHost: string;
  dstPort?: number | string;
  path?: string;
  description: string;
  isRequired: boolean;
}

export type RuleEvaluationStatus =
  | 'present'
  | 'missing'
  | 'needs_update'
  | 'conflict'
  | 'ambiguous';

export interface PurchaseJourneyRuleEvaluation {
  requirement: PurchaseJourneyRuleRequirement;
  status: RuleEvaluationStatus;
  currentRuleId?: string;
  isOwnedByTikWiFi?: boolean;
  conflictReason?: string;
  note?: string;
}

export interface PurchaseJourneyReadinessReport {
  routerId: string;
  status: PurchaseJourneyReadinessStatus;
  isReady: boolean;
  summary: {
    totalRequired: number;
    presentCount: number;
    missingCount: number;
    needsUpdateCount: number;
    conflictCount: number;
  };
  categories: {
    frontend: { ready: boolean; host: string; status: RuleEvaluationStatus };
    backend: { ready: boolean; host: string; status: RuleEvaluationStatus };
    cdnAssets: { ready: boolean; rulesCount: number; allPresent: boolean };
    paymentGateway: {
      status: 'not_configured' | 'ready' | 'missing' | 'conflict';
      host?: string;
      note: string;
    };
  };
  evaluations: PurchaseJourneyRuleEvaluation[];
  syncPlan: {
    rulesToCreate: PurchaseJourneyRuleRequirement[];
    rulesToUpdate: PurchaseJourneyRuleRequirement[];
    unresolvableConflicts: string[];
  };
}

export interface PurchaseJourneySyncResult {
  routerId: string;
  status: PurchaseJourneyReadinessStatus;
  synced: boolean;
  writePerformed: boolean;
  rulesCreatedCount: number;
  rulesUpdatedCount: number;
  report: PurchaseJourneyReadinessReport;
  error?: string;
}

export interface PurchaseJourneyConfigOptions {
  frontendHost?: string;
  backendHost?: string;
  paymentGatewayHost?: string;
  paymentGatewayHosts?: string[];
  includeFontsCdn?: boolean;
  includeHttpsIpRules?: boolean;
  includeMoneyFusion?: boolean;
}

export interface MikrotikWalledGardenServiceConfig {
  routerRepo?: IRouterRepository;
  clientFactory?: IMikrotikClientFactory;
  masterKeyHexOverride?: string;
  clientResolver?: (routerId: string) => Promise<IMikrotikClient>;
  registeredTargetKeys?: string[];
}

/**
 * Cibles Walled Garden par défaut connues pour le bon fonctionnement de TikWiFi.
 */
export const DEFAULT_TIKWIFI_WALLED_GARDEN_TARGET_KEYS = [
  'frontend',
  'backend',
  'payment_gateway',
  'moneyfusion_api',
  'moneyfusion_payin',
  'moneyfusion_flags_cdn',
  'moneyfusion_logos_cdn',
  'moneyfusion_icons_cdn',
  'cdn_assets',
  'google_fonts_css',
  'google_fonts_assets',
  'vercel_platform',
  'clerk_auth',
] as const;

/**
 * Hôtes d'où la page de paiement MoneyFusion (payin.moneyfusion.net) charge ses images, relevés le
 * 2026-12-18. Sans eux, le client pas encore connecté voit la page sans drapeaux ni logos d'opérateurs.
 */
const MONEYFUSION_CHECKOUT_ASSET_HOSTS: ReadonlyArray<{
  targetKey: string;
  dstHost: string;
  description: string;
}> = [
  {
    targetKey: 'moneyfusion_flags_cdn',
    dstHost: 'cdnjs.cloudflare.com',
    description: 'Drapeaux des pays du champ téléphone de la page MoneyFusion',
  },
  {
    targetKey: 'moneyfusion_logos_cdn',
    dstHost: 'sc-digital.nyc3.cdn.digitaloceanspaces.com',
    description: 'Logos des opérateurs Mobile Money (T-Money, Moov…) de la page MoneyFusion',
  },
  {
    targetKey: 'moneyfusion_icons_cdn',
    dstHost: 'img.icons8.com',
    description: 'Icônes des moyens de paiement de la page MoneyFusion',
  },
];

const TARGET_KEY_REGEX = /^[a-zA-Z0-9_\-]+$/;
const INTERNAL_ROUTEROS_ID_REGEX = /^(\*[0-9a-fA-F]+|\d+)$/;

export class MikrotikWalledGardenService {
  private readonly registeredTargetKeys: Set<string>;
  /** Client imposé pour un routeur le temps d'une opération (ex. session partagée de l'intégration). */
  private readonly clientOverrides = new Map<string, IMikrotikClient>();

  /**
   * Exécute fn en réutilisant le client fourni pour ce routeur au lieu d'en recréer un par appel :
   * à travers le tunnel, chaque nouveau client coûtait une connexion complète (plusieurs secondes).
   */
  async withRouterClient<T>(routerId: string, client: IMikrotikClient, fn: () => Promise<T>): Promise<T> {
    const previous = this.clientOverrides.get(routerId);
    this.clientOverrides.set(routerId, client);
    try {
      return await fn();
    } finally {
      if (previous) this.clientOverrides.set(routerId, previous);
      else this.clientOverrides.delete(routerId);
    }
  }

  constructor(private readonly config: MikrotikWalledGardenServiceConfig) {
    this.registeredTargetKeys = new Set([
      ...DEFAULT_TIKWIFI_WALLED_GARDEN_TARGET_KEYS,
      ...(config.registeredTargetKeys || []),
    ]);
  }

  /**
   * Enregistre dynamiquement une clé de cible autorisée pour TikWiFi.
   */
  registerTargetKey(targetKey: string): void {
    const trimmed = targetKey.trim();
    if (!TARGET_KEY_REGEX.test(trimmed)) {
      throw new BadRequestError(
        `Format de targetKey invalide : "${trimmed}". Caractères alphanumériques, tirets et underscores uniquement.`
      );
    }
    this.registeredTargetKeys.add(trimmed);
  }

  /**
   * Construit le commentaire officiel TikWiFi pour une règle Walled Garden.
   */
  buildComment(type: WalledGardenRuleType, targetKey: string): string {
    return `tikwifi:wg:${type}:${targetKey}`;
  }

  /**
   * Analyse un commentaire RouterOS pour déterminer s'il appartient à TikWiFi.
   */
  parseComment(
    comment?: string | null
  ): { isTikWiFi: boolean; type?: WalledGardenRuleType; targetKey?: string } {
    if (!comment || typeof comment !== 'string') {
      return { isTikWiFi: false };
    }

    const trimmed = comment.trim();
    const match = trimmed.match(/^tikwifi:wg:(web|ip):([a-zA-Z0-9_\-]+)$/);
    if (!match) {
      return { isTikWiFi: false };
    }

    const type = match[1] as WalledGardenRuleType;
    const targetKey = match[2];

    return {
      isTikWiFi: true,
      type,
      targetKey,
    };
  }

  /**
   * Résout le client MikroTik pour un routeur donné.
   */
  private async getClient(routerId: string): Promise<IMikrotikClient> {
    const override = this.clientOverrides.get(routerId);
    if (override) return override;
    if (this.config.clientResolver) {
      return this.config.clientResolver(routerId);
    }

    if (!this.config.routerRepo || !this.config.clientFactory) {
      throw new ServiceUnavailableError(
        'Configuration du service Walled Garden incomplète : routerRepo et clientFactory requis'
      );
    }

    const router = await this.config.routerRepo.findById(routerId);
    if (!router) {
      throw new NotFoundError(`Routeur MikroTik introuvable : "${routerId}"`);
    }

    const creds = RouterCryptoUtil.decryptCredentials(
      router.credentialsEncrypted,
      this.config.masterKeyHexOverride
    );

    return this.config.clientFactory.createClient(
      buildMikrotikConnectionConfig(router, creds, { timeoutMs: 10000 })
    );
  }

  /**
   * 1. Liste exhaustive des règles Walled Garden Web et IP du routeur.
   */
  async listRules(routerId: string): Promise<WalledGardenListResult> {
    const client = await this.getClient(routerId);

    try {
      const rawWebRules = await client.listWalledGardenWebRules();
      const rawIpRules = await client.listWalledGardenIpRules();

      // Comptage des occurrences de commentaires TikWiFi pour détecter les ambiguïtés
      const webCommentCounts = new Map<string, number>();
      for (const r of rawWebRules) {
        if (r.comment) {
          webCommentCounts.set(r.comment, (webCommentCounts.get(r.comment) || 0) + 1);
        }
      }

      const ipCommentCounts = new Map<string, number>();
      for (const r of rawIpRules) {
        if (r.comment) {
          ipCommentCounts.set(r.comment, (ipCommentCounts.get(r.comment) || 0) + 1);
        }
      }

      const enhancedWebRules: EnhancedWalledGardenWebRule[] = rawWebRules.map((r) => {
        const parsed = this.parseComment(r.comment);
        const isRegistered = parsed.targetKey ? this.registeredTargetKeys.has(parsed.targetKey) : false;
        const isOwned = parsed.isTikWiFi && parsed.type === 'web' && isRegistered;
        const count = r.comment ? webCommentCounts.get(r.comment) || 0 : 0;

        return {
          ...r,
          isTikWiFiOwned: isOwned,
          targetKey: isOwned ? parsed.targetKey! : null,
          isAmbiguous: isOwned && count > 1,
        };
      });

      const enhancedIpRules: EnhancedWalledGardenIpRule[] = rawIpRules.map((r) => {
        const parsed = this.parseComment(r.comment);
        const isRegistered = parsed.targetKey ? this.registeredTargetKeys.has(parsed.targetKey) : false;
        const isOwned = parsed.isTikWiFi && parsed.type === 'ip' && isRegistered;
        const count = r.comment ? ipCommentCounts.get(r.comment) || 0 : 0;

        return {
          ...r,
          isTikWiFiOwned: isOwned,
          targetKey: isOwned ? parsed.targetKey! : null,
          isAmbiguous: isOwned && count > 1,
        };
      });

      return {
        routerId,
        webRules: enhancedWebRules,
        ipRules: enhancedIpRules,
      };
    } catch (err: any) {
      this.handleRouterError(err, routerId, 'listRules');
      throw err;
    }
  }

  /**
   * 2. Assure la présence idempotente d'une règle Walled Garden Web.
   */
  async ensureWebRule(
    routerId: string,
    desired: DesiredWalledGardenWebRule
  ): Promise<EnsureRuleResult<MikrotikWalledGardenWebRule>> {
    this.validateTargetKey(desired.targetKey);
    if (!desired.dstHost || typeof desired.dstHost !== 'string' || desired.dstHost.trim() === '') {
      throw new BadRequestError('Le paramètre dstHost est obligatoire pour une règle Walled Garden Web');
    }

    // Validation des paramètres non autorisés sur Web (dstAddress et protocol sont exclusifs à IP)
    if ((desired as any).dstAddress !== undefined || (desired as any).protocol !== undefined) {
      throw new BadRequestError(
        'Paramètre non autorisé pour Walled Garden Web : "dstAddress" et "protocol" sont réservés au Walled Garden IP'
      );
    }

    // Validation des actions autorisées sur Web (allow, deny)
    if (desired.action !== undefined && desired.action !== 'allow' && desired.action !== 'deny') {
      throw new BadRequestError(
        `Action Walled Garden Web invalide "${desired.action}". Valeurs RouterOS autorisées : "allow", "deny"`
      );
    }

    const client = await this.getClient(routerId);
    const expectedComment = this.buildComment('web', desired.targetKey);
    const expectedDstHost = desired.dstHost.trim();
    const expectedDstPort =
      desired.dstPort !== undefined && desired.dstPort !== null ? String(desired.dstPort) : null;
    const expectedAction = desired.action || 'allow';
    const expectedPath = desired.path || null;
    const expectedMethod = desired.method || null;
    const expectedServer = desired.server || null;
    const expectedDisabled = Boolean(desired.disabled);

    try {
      // Étape 1 : Lecture de l'état réel actuel
      const currentRules = await client.listWalledGardenWebRules();

      // Étape 2 : Détection d'ambiguïté sur la clé TikWiFi
      const matchingOwned = currentRules.filter((r) => r.comment === expectedComment);
      if (matchingOwned.length > 1) {
        throw new ConflictError(
          `Ambiguïté Walled Garden Web sur "${routerId}" : ${matchingOwned.length} règles trouvées avec le commentaire "${expectedComment}". Résolution manuelle requise.`
        );
      }

      // Étape 3 : Contrôle de collision avec des règles tierces (non-TikWiFi, statiques et valides)
      const thirdPartyMatches = currentRules.filter(
        (r) =>
          !r.dynamic &&
          !r.invalid &&
          r.dstHost === expectedDstHost &&
          (!r.comment || !this.parseComment(r.comment).isTikWiFi)
      );

      if (thirdPartyMatches.length > 0) {
        const allowRule = thirdPartyMatches.find((r) => r.action === 'allow' && !r.disabled);
        if (allowRule) {
          // L'hôte est déjà autorisé par une règle tierce. Ne jamais toucher à la règle tierce.
          return {
            status: 'already_exists',
            rule: allowRule,
            writePerformed: false,
            note: `L'hôte "${expectedDstHost}" est déjà autorisé par une règle tierce préexistante (id: ${allowRule.id})`,
          };
        } else {
          // Collision : une règle tierce existe mais rejette ou bloque l'accès
          throw new ConflictError(
            `Collision Walled Garden Web sur "${routerId}" : une règle tierce (id: ${thirdPartyMatches[0].id}) cible "${expectedDstHost}" avec une action restrictive (${thirdPartyMatches[0].action}). Modification refusée pour préserver la règle tierce.`
          );
        }
      }

      // Étape 4 : Si la règle TikWiFi existe déjà
      if (matchingOwned.length === 1) {
        const existing = matchingOwned[0];
        const isHostMatch = existing.dstHost === expectedDstHost;
        const isPortMatch = (existing.dstPort || null) === expectedDstPort;
        const isPathMatch = (existing.path || null) === expectedPath;
        const isMethodMatch = (existing.method || null) === expectedMethod;
        const isServerMatch = (existing.server || null) === expectedServer;
        const isActionMatch = existing.action === expectedAction;
        const isDisabledMatch = existing.disabled === expectedDisabled;

        // Idempotence : si tout est identique, aucun appel d'écriture
        if (
          isHostMatch &&
          isPortMatch &&
          isPathMatch &&
          isMethodMatch &&
          isServerMatch &&
          isActionMatch &&
          isDisabledMatch
        ) {
          return {
            status: 'already_exists',
            rule: existing,
            writePerformed: false,
          };
        }

        // Modification ciblée sur l'identifiant interne résolu
        this.validateInternalId(existing.id);
        const updateInput: UpdateMikrotikWalledGardenWebRuleInput = {
          action: expectedAction,
          dstHost: expectedDstHost,
          dstPort: expectedDstPort,
          path: expectedPath,
          method: expectedMethod,
          server: expectedServer,
          comment: expectedComment,
          disabled: expectedDisabled,
        };

        await client.updateWalledGardenWebRule(existing.id, updateInput);

        // Relecture obligatoire post-modification
        const postRules = await client.listWalledGardenWebRules();
        const confirmed = postRules.find((r) => r.id === existing.id);
        if (!confirmed || confirmed.dstHost !== expectedDstHost) {
          throw new ServiceUnavailableError(
            `Échec de confirmation après modification de la règle Walled Garden Web (id: ${existing.id}) sur "${routerId}"`
          );
        }

        return {
          status: 'updated',
          rule: confirmed,
          writePerformed: true,
        };
      }

      // Étape 5 : Création de la règle
      const createInput: CreateMikrotikWalledGardenWebRuleInput = {
        action: expectedAction,
        dstHost: expectedDstHost,
        dstPort: expectedDstPort,
        path: expectedPath,
        method: expectedMethod,
        server: expectedServer,
        comment: expectedComment,
        disabled: expectedDisabled,
      };

      await client.createWalledGardenWebRule(createInput);

      // Relecture obligatoire post-création pour récupérer le .id réel
      const postRules = await client.listWalledGardenWebRules();
      const confirmed = postRules.find((r) => r.comment === expectedComment);
      if (!confirmed) {
        throw new ServiceUnavailableError(
          `Échec de confirmation après création de la règle Walled Garden Web "${expectedComment}" sur "${routerId}"`
        );
      }

      return {
        status: 'created',
        rule: confirmed,
        writePerformed: true,
      };
    } catch (err: any) {
      this.handleRouterError(err, routerId, 'ensureWebRule');
      throw err;
    }
  }

  /**
   * 3. Assure la présence idempotente d'une règle Walled Garden IP.
   */
  async ensureIpRule(
    routerId: string,
    desired: DesiredWalledGardenIpRule
  ): Promise<EnsureRuleResult<MikrotikWalledGardenIpRule>> {
    this.validateTargetKey(desired.targetKey);

    // Validation des paramètres non autorisés sur IP (path et method sont exclusifs à Web)
    if ((desired as any).path !== undefined || (desired as any).method !== undefined) {
      throw new BadRequestError(
        'Paramètre non autorisé pour Walled Garden IP : "path" et "method" sont réservés au Walled Garden Web'
      );
    }

    // Validation des actions autorisées sur IP (accept, drop, reject)
    if (
      desired.action !== undefined &&
      desired.action !== 'accept' &&
      desired.action !== 'drop' &&
      desired.action !== 'reject'
    ) {
      throw new BadRequestError(
        `Action Walled Garden IP invalide "${desired.action}". Valeurs RouterOS autorisées : "accept", "drop", "reject"`
      );
    }

    const hasDstHost = Boolean(desired.dstHost && desired.dstHost.trim() !== '');
    const hasDstAddress = Boolean(desired.dstAddress && desired.dstAddress.trim() !== '');

    if (!hasDstHost && !hasDstAddress) {
      throw new BadRequestError(
        'Une règle Walled Garden IP exige au moins un paramètre dstHost ou dstAddress'
      );
    }

    const client = await this.getClient(routerId);
    const expectedComment = this.buildComment('ip', desired.targetKey);
    const expectedDstHost = desired.dstHost ? desired.dstHost.trim() : null;
    const expectedDstAddress = desired.dstAddress ? desired.dstAddress.trim() : null;
    const expectedDstPort =
      desired.dstPort !== undefined && desired.dstPort !== null ? String(desired.dstPort) : null;
    const expectedProtocol = desired.protocol ? desired.protocol.trim() : null;
    const expectedServer = desired.server ? desired.server.trim() : null;
    const expectedAction = desired.action || 'accept';
    const expectedDisabled = Boolean(desired.disabled);

    try {
      // Étape 1 : Lecture de l'état réel actuel
      const currentRules = await client.listWalledGardenIpRules();

      // Étape 2 : Détection d'ambiguïté sur la clé TikWiFi
      const matchingOwned = currentRules.filter((r) => r.comment === expectedComment);
      if (matchingOwned.length > 1) {
        throw new ConflictError(
          `Ambiguïté Walled Garden IP sur "${routerId}" : ${matchingOwned.length} règles trouvées avec le commentaire "${expectedComment}". Résolution manuelle requise.`
        );
      }

      // Étape 3 : Contrôle de collision avec des règles tierces (non-TikWiFi, statiques et valides)
      const thirdPartyMatches = currentRules.filter(
        (r) =>
          !r.dynamic &&
          !r.invalid &&
          ((expectedDstHost && r.dstHost === expectedDstHost) ||
            (expectedDstAddress && r.dstAddress === expectedDstAddress)) &&
          (!r.comment || !this.parseComment(r.comment).isTikWiFi)
      );

      if (thirdPartyMatches.length > 0) {
        const acceptRule = thirdPartyMatches.find((r) => r.action === 'accept' && !r.disabled);
        if (acceptRule) {
          // Déjà accepté par un tiers : ne jamais écraser ou altérer
          return {
            status: 'already_exists',
            rule: acceptRule,
            writePerformed: false,
            note: `La cible IP est déjà autorisée par une règle tierce préexistante (id: ${acceptRule.id})`,
          };
        } else {
          throw new ConflictError(
            `Collision Walled Garden IP sur "${routerId}" : une règle tierce (id: ${thirdPartyMatches[0].id}) cible la même destination avec une action restrictive (${thirdPartyMatches[0].action}).`
          );
        }
      }

      // Étape 4 : Si la règle TikWiFi existe déjà
      if (matchingOwned.length === 1) {
        const existing = matchingOwned[0];
        const isHostMatch = (existing.dstHost || null) === expectedDstHost;
        const isAddressMatch = (existing.dstAddress || null) === expectedDstAddress;
        const isPortMatch = (existing.dstPort || null) === expectedDstPort;
        const isProtocolMatch = (existing.protocol || null) === expectedProtocol;
        const isServerMatch = (existing.server || null) === expectedServer;
        const isActionMatch = existing.action === expectedAction;
        const isDisabledMatch = existing.disabled === expectedDisabled;

        // Idempotence : si tout est identique, aucun appel d'écriture
        if (
          isHostMatch &&
          isAddressMatch &&
          isPortMatch &&
          isProtocolMatch &&
          isServerMatch &&
          isActionMatch &&
          isDisabledMatch
        ) {
          return {
            status: 'already_exists',
            rule: existing,
            writePerformed: false,
          };
        }

        // Modification ciblée sur l'identifiant interne résolu
        this.validateInternalId(existing.id);
        const updateInput: UpdateMikrotikWalledGardenIpRuleInput = {
          action: expectedAction,
          dstHost: expectedDstHost,
          dstAddress: expectedDstAddress,
          dstPort: expectedDstPort,
          protocol: expectedProtocol,
          server: expectedServer,
          comment: expectedComment,
          disabled: expectedDisabled,
        };

        await client.updateWalledGardenIpRule(existing.id, updateInput);

        // Relecture post-modification
        const postRules = await client.listWalledGardenIpRules();
        const confirmed = postRules.find((r) => r.id === existing.id);
        if (!confirmed) {
          throw new ServiceUnavailableError(
            `Échec de confirmation après modification de la règle Walled Garden IP (id: ${existing.id}) sur "${routerId}"`
          );
        }

        return {
          status: 'updated',
          rule: confirmed,
          writePerformed: true,
        };
      }

      // Étape 5 : Création de la règle
      const createInput: CreateMikrotikWalledGardenIpRuleInput = {
        action: expectedAction,
        dstHost: expectedDstHost,
        dstAddress: expectedDstAddress,
        dstPort: expectedDstPort,
        protocol: expectedProtocol,
        server: expectedServer,
        comment: expectedComment,
        disabled: expectedDisabled,
      };

      await client.createWalledGardenIpRule(createInput);

      // Relecture post-création pour récupérer le .id réel
      const postRules = await client.listWalledGardenIpRules();
      const confirmed = postRules.find((r) => r.comment === expectedComment);
      if (!confirmed) {
        throw new ServiceUnavailableError(
          `Échec de confirmation après création de la règle Walled Garden IP "${expectedComment}" sur "${routerId}"`
        );
      }

      return {
        status: 'created',
        rule: confirmed,
        writePerformed: true,
      };
    } catch (err: any) {
      this.handleRouterError(err, routerId, 'ensureIpRule');
      throw err;
    }
  }

  /**
   * 4. Vérifie l'état réel d'une règle par rapport aux critères désirés.
   */
  async verifyRule(
    routerId: string,
    query: VerifyWalledGardenRuleQuery
  ): Promise<VerifyRuleResult> {
    this.validateTargetKey(query.targetKey);
    const expectedComment = this.buildComment(query.type, query.targetKey);

    const client = await this.getClient(routerId);
    const differences: string[] = [];

    try {
      if (query.type === 'web') {
        const rules = await client.listWalledGardenWebRules();
        const found = rules.filter((r) => r.comment === expectedComment);

        if (found.length === 0) {
          return { exists: false, matches: false, isOwnedByTikWiFi: false, differences: ['Règle introuvable'] };
        }
        if (found.length > 1) {
          return {
            exists: true,
            matches: false,
            isOwnedByTikWiFi: true,
            differences: [`Ambiguïté : ${found.length} règles trouvées avec le commentaire "${expectedComment}"`],
          };
        }

        const rule = found[0];
        if (query.expectedDstHost && rule.dstHost !== query.expectedDstHost) {
          differences.push(`dstHost mismatch: actuel="${rule.dstHost}" vs attendu="${query.expectedDstHost}"`);
        }
        if (query.expectedDstPort !== undefined && query.expectedDstPort !== null) {
          const expectedPortStr = String(query.expectedDstPort);
          if (rule.dstPort !== expectedPortStr) {
            differences.push(`dstPort mismatch: actuel="${rule.dstPort}" vs attendu="${expectedPortStr}"`);
          }
        }
        if (query.expectedAction && rule.action !== query.expectedAction) {
          differences.push(`action mismatch: actuel="${rule.action}" vs attendu="${query.expectedAction}"`);
        }

        return {
          exists: true,
          matches: differences.length === 0,
          isOwnedByTikWiFi: true,
          rule,
          differences,
        };
      } else {
        const rules = await client.listWalledGardenIpRules();
        const found = rules.filter((r) => r.comment === expectedComment);

        if (found.length === 0) {
          return { exists: false, matches: false, isOwnedByTikWiFi: false, differences: ['Règle introuvable'] };
        }
        if (found.length > 1) {
          return {
            exists: true,
            matches: false,
            isOwnedByTikWiFi: true,
            differences: [`Ambiguïté : ${found.length} règles trouvées avec le commentaire "${expectedComment}"`],
          };
        }

        const rule = found[0];
        if (query.expectedDstHost && rule.dstHost !== query.expectedDstHost) {
          differences.push(`dstHost mismatch: actuel="${rule.dstHost}" vs attendu="${query.expectedDstHost}"`);
        }
        if (query.expectedDstAddress && rule.dstAddress !== query.expectedDstAddress) {
          differences.push(`dstAddress mismatch: actuel="${rule.dstAddress}" vs attendu="${query.expectedDstAddress}"`);
        }
        if (query.expectedDstPort !== undefined && query.expectedDstPort !== null) {
          const expectedPortStr = String(query.expectedDstPort);
          if (rule.dstPort !== expectedPortStr) {
            differences.push(`dstPort mismatch: actuel="${rule.dstPort}" vs attendu="${expectedPortStr}"`);
          }
        }
        if (query.expectedAction && rule.action !== query.expectedAction) {
          differences.push(`action mismatch: actuel="${rule.action}" vs attendu="${query.expectedAction}"`);
        }

        return {
          exists: true,
          matches: differences.length === 0,
          isOwnedByTikWiFi: true,
          rule,
          differences,
        };
      }
    } catch (err: any) {
      this.handleRouterError(err, routerId, 'verifyRule');
      throw err;
    }
  }

  /**
   * 5. Supprime une règle appartenant EXCLUSIVEMENT à TikWiFi.
   */
  async removeOwnedRule(
    routerId: string,
    targetKey: string,
    type: WalledGardenRuleType
  ): Promise<RemoveRuleResult> {
    this.validateTargetKey(targetKey);
    const expectedComment = this.buildComment(type, targetKey);
    const client = await this.getClient(routerId);

    try {
      if (type === 'web') {
        // Lecture préalable
        const rules = await client.listWalledGardenWebRules();
        const matching = rules.filter((r) => r.comment === expectedComment);

        // Idempotence : si la règle n'existe pas, succès immédiat No-Op
        if (matching.length === 0) {
          return {
            status: 'not_found',
            targetKey,
            type,
            deleted: false,
            writePerformed: false,
          };
        }

        // Rejet catégorique si plusieurs règles possèdent le même commentaire
        if (matching.length > 1) {
          throw new ConflictError(
            `Ambiguïté lors de la suppression sur "${routerId}" : ${matching.length} règles Walled Garden Web trouvées pour "${expectedComment}". Suppression refusée pour éviter tout dommage collatéral.`
          );
        }

        const ruleToRemove = matching[0];
        this.validateInternalId(ruleToRemove.id);

        // Suppression par l'identifiant interne strict
        await client.removeWalledGardenWebRule(ruleToRemove.id);

        // Relecture post-suppression obligatoire pour confirmer la disparition
        const postRules = await client.listWalledGardenWebRules();
        const stillPresent = postRules.some((r) => r.id === ruleToRemove.id);
        if (stillPresent) {
          throw new ServiceUnavailableError(
            `Échec de confirmation de suppression : la règle Walled Garden Web (id: ${ruleToRemove.id}) est toujours présente sur "${routerId}"`
          );
        }

        return {
          status: 'removed',
          targetKey,
          type,
          deleted: true,
          writePerformed: true,
        };
      } else {
        // Suppression IP
        const rules = await client.listWalledGardenIpRules();
        const matching = rules.filter((r) => r.comment === expectedComment);

        if (matching.length === 0) {
          return {
            status: 'not_found',
            targetKey,
            type,
            deleted: false,
            writePerformed: false,
          };
        }

        if (matching.length > 1) {
          throw new ConflictError(
            `Ambiguïté lors de la suppression sur "${routerId}" : ${matching.length} règles Walled Garden IP trouvées pour "${expectedComment}".`
          );
        }

        const ruleToRemove = matching[0];
        this.validateInternalId(ruleToRemove.id);

        await client.removeWalledGardenIpRule(ruleToRemove.id);

        const postRules = await client.listWalledGardenIpRules();
        const stillPresent = postRules.some((r) => r.id === ruleToRemove.id);
        if (stillPresent) {
          throw new ServiceUnavailableError(
            `Échec de confirmation de suppression : la règle Walled Garden IP (id: ${ruleToRemove.id}) est toujours présente sur "${routerId}"`
          );
        }

        return {
          status: 'removed',
          targetKey,
          type,
          deleted: true,
          writePerformed: true,
        };
      }
    } catch (err: any) {
      this.handleRouterError(err, routerId, 'removeOwnedRule');
      throw err;
    }
  }

  /**
   * Valide que targetKey est conforme et fait partie des clés répertoriées.
   */
  private validateTargetKey(targetKey: string): void {
    if (!targetKey || typeof targetKey !== 'string') {
      throw new BadRequestError('Le paramètre targetKey est obligatoire');
    }

    const trimmed = targetKey.trim();
    if (!TARGET_KEY_REGEX.test(trimmed)) {
      throw new BadRequestError(
        `Format de targetKey non conforme : "${trimmed}". Caractères alphanumériques, tirets et underscores uniquement.`
      );
    }

    if (!this.registeredTargetKeys.has(trimmed)) {
      throw new BadRequestError(
        `Clé cible non autorisée : "${trimmed}". La clé doit être préalablement répertoriée dans la liste des règles gérées par TikWiFi.`
      );
    }
  }

  /**
   * Vérifie que l'identifiant pour /set ou /remove correspond au format RouterOS résolu (*1 ou index numérique).
   */
  private validateInternalId(id: string): void {
    if (!id || typeof id !== 'string' || !INTERNAL_ROUTEROS_ID_REGEX.test(id.trim())) {
      throw new BadRequestError(
        `Identifiant RouterOS interne invalide : "${id}". Une opération de modification ou suppression exige un identifiant strict résolu (ex: '*1' ou '0').`
      );
    }
  }

  /**
   * Normalisation et classification fine des erreurs transport/routeur.
   */
  private handleRouterError(err: unknown, routerId: string, operation: string): void {
    if (
      err instanceof MikrotikUnreachableError ||
      err instanceof MikrotikTimeoutError ||
      err instanceof MikrotikAuthenticationError
    ) {
      throw new ServiceUnavailableError(
        `Échec de l'opération Walled Garden "${operation}" sur le routeur "${routerId}" : routeur injoignable ou session interrompue (${err.message})`
      );
    }
    if (err instanceof MikrotikCommandRejectedError) {
      throw new BadRequestError(
        `Commande Walled Garden "${operation}" rejetée par RouterOS sur le routeur "${routerId}" : ${err.message}`
      );
    }
  }

  // =============================================================================
  // INTÉGRATION PARCOURS D'ACHAT TIKWIFI DIRECT (MISSION 05.20-C)
  // =============================================================================

  /**
   * 6. Calcule la liste des exigences de règles Walled Garden indispensables au parcours d'achat.
   * Catégories : frontend, backend, payment_gateway, cdn_assets.
   * Inclut les règles Web (HTTP 80) et les règles IP (HTTPS 443 sur RouterOS v6/v7).
   * Aucun wildcard ni domaine générique ou fictif n'est généré.
   */
  getPurchaseJourneyRequirements(
    options?: PurchaseJourneyConfigOptions
  ): PurchaseJourneyRuleRequirement[] {
    const baseHosts: Array<{
      category: PurchaseJourneyDestinationCategory;
      targetKey: string;
      dstHost: string;
      description: string;
    }> = [];

    // 1. Frontend : application et portail d'achat
    const frontendHost =
      options?.frontendHost?.trim() ||
      this.extractHostFromEnv(process.env.PUBLIC_APP_URL) ||
      this.extractHostFromEnv(process.env.CORS_ORIGIN) ||
      'tikwifi.vercel.app';

    baseHosts.push({
      category: 'frontend',
      targetKey: 'frontend',
      dstHost: frontendHost,
      description: "Portail captif et interface d'achat TikWiFi Direct",
    });

    // 2. Backend : API publique TikWiFi (catalogue, zones, commandes, tickets)
    const backendHost =
      options?.backendHost?.trim() ||
      this.extractHostFromEnv(process.env.PAYMENT_WEBHOOK_BASE_URL) ||
      'tikwifi-backend-staging-v2.fly.dev';

    baseHosts.push({
      category: 'backend',
      targetKey: 'backend',
      dstHost: backendHost,
      description: 'API publique TikWiFi Direct (routes catalogue, zones, commandes, tickets)',
    });

    // 3. CDN Assets : polices Google Fonts indispensables au portail captif
    const includeFonts = options?.includeFontsCdn !== false;
    if (includeFonts) {
      baseHosts.push({
        category: 'cdn_assets',
        targetKey: 'google_fonts_css',
        dstHost: 'fonts.googleapis.com',
        description: 'Feuilles de styles Google Fonts (Inter)',
      });

      baseHosts.push({
        category: 'cdn_assets',
        targetKey: 'google_fonts_assets',
        dstHost: 'fonts.gstatic.com',
        description: 'Fichiers de polices binaires Google Fonts (.woff2)',
      });
    }

    // 4. Payment Gateway : hôtes explicites ou MoneyFusion actif
    const explicitHosts = (options?.paymentGatewayHosts || [])
      .map((h) => h.trim())
      .filter(Boolean);

    if (explicitHosts.length > 0) {
      explicitHosts.forEach((host, idx) => {
        const targetKey =
          host === 'pay.moneyfusion.net'
            ? 'moneyfusion_api'
            : host === 'payin.moneyfusion.net'
            ? 'moneyfusion_payin'
            : idx === 0
            ? 'payment_gateway'
            : `payment_gateway_${idx + 1}`;
        this.registerTargetKeyIfNeeded(targetKey);
        baseHosts.push({
          category: 'payment_gateway',
          targetKey,
          dstHost: host,
          description: 'Passerelle de paiement en ligne (fournisseur officiel)',
        });
      });
    } else if (options?.paymentGatewayHost && options.paymentGatewayHost.trim() !== '') {
      baseHosts.push({
        category: 'payment_gateway',
        targetKey: 'payment_gateway',
        dstHost: options.paymentGatewayHost.trim(),
        description: 'Passerelle de paiement en ligne (fournisseur officiel)',
      });
    } else {
      const isMoneyFusionEnvActive =
        process.env.PAYMENT_PROVIDER === 'moneyfusion' ||
        Boolean(process.env.MONEYFUSION_API_URL?.trim());
      const shouldIncludeMoneyFusion =
        options?.includeMoneyFusion === true ||
        (options?.includeMoneyFusion !== false && isMoneyFusionEnvActive);

      if (shouldIncludeMoneyFusion) {
        const apiHost =
          this.extractHostFromEnv(process.env.MONEYFUSION_API_URL) || 'pay.moneyfusion.net';
        baseHosts.push({
          category: 'payment_gateway',
          targetKey: 'moneyfusion_api',
          dstHost: apiHost,
          description: 'API et notifications de paiement MoneyFusion',
        });
        if (apiHost !== 'payin.moneyfusion.net') {
          baseHosts.push({
            category: 'payment_gateway',
            targetKey: 'moneyfusion_payin',
            dstHost: 'payin.moneyfusion.net',
            description: 'Page de paiement client MoneyFusion (checkout)',
          });
        }
      }
    }

    // 5. Images de la page de paiement MoneyFusion (drapeaux, logos des opérateurs)
    const usesMoneyFusion = baseHosts.some(
      (h) => h.category === 'payment_gateway' && h.dstHost.endsWith('moneyfusion.net')
    );
    if (usesMoneyFusion) {
      for (const asset of MONEYFUSION_CHECKOUT_ASSET_HOSTS) {
        if (!baseHosts.some((h) => h.dstHost === asset.dstHost)) {
          baseHosts.push({ category: 'cdn_assets', ...asset });
        }
      }
    }

    const requirements: PurchaseJourneyRuleRequirement[] = [];
    const includeHttpsIpRules = options?.includeHttpsIpRules !== false;

    for (const entry of baseHosts) {
      requirements.push({
        category: entry.category,
        targetKey: entry.targetKey,
        type: 'web',
        dstHost: entry.dstHost,
        description: entry.description,
        isRequired: true,
      });

      if (includeHttpsIpRules) {
        requirements.push({
          category: entry.category,
          targetKey: entry.targetKey,
          type: 'ip',
          dstHost: entry.dstHost,
          description: `${entry.description} (HTTPS / IP)`,
          isRequired: true,
        });
      }
    }

    return requirements;
  }

  private registerTargetKeyIfNeeded(targetKey: string): void {
    if (!this.registeredTargetKeys.has(targetKey) && TARGET_KEY_REGEX.test(targetKey)) {
      this.registeredTargetKeys.add(targetKey);
    }
  }

  private evaluateSingleRequirement(
    req: PurchaseJourneyRuleRequirement,
    rules: Array<EnhancedWalledGardenWebRule | EnhancedWalledGardenIpRule>,
    expectedAction: 'allow' | 'accept'
  ): {
    evaluation: PurchaseJourneyRuleEvaluation;
    createReq?: PurchaseJourneyRuleRequirement;
    updateReq?: PurchaseJourneyRuleRequirement;
    conflictReason?: string;
  } {
    const matchingOwned = rules.filter(
      (r) => r.isTikWiFiOwned && r.targetKey === req.targetKey
    );

    if (matchingOwned.length > 1) {
      const reason = `Ambiguïté : ${matchingOwned.length} règles TikWiFi (${req.type}) trouvées pour "${req.targetKey}" sur le routeur`;
      return {
        evaluation: {
          requirement: req,
          status: 'ambiguous',
          isOwnedByTikWiFi: true,
          conflictReason: reason,
        },
        conflictReason: reason,
      };
    }

    if (matchingOwned.length === 1) {
      const rule = matchingOwned[0];
      const isHostMatch = rule.dstHost === req.dstHost;
      const isPortMatch = req.dstPort ? rule.dstPort === String(req.dstPort) : true;
      const isActionMatch = rule.action === expectedAction;
      const isEnabled = !rule.disabled;

      if (isHostMatch && isPortMatch && isActionMatch && isEnabled) {
        return {
          evaluation: {
            requirement: req,
            status: 'present',
            currentRuleId: rule.id,
            isOwnedByTikWiFi: true,
          },
        };
      }

      return {
        evaluation: {
          requirement: req,
          status: 'needs_update',
          currentRuleId: rule.id,
          isOwnedByTikWiFi: true,
          note: `Paramètres divergents (${req.type}) : hôte="${rule.dstHost}" (attendu="${req.dstHost}"), action="${rule.action}", disabled=${rule.disabled}`,
        },
        updateReq: req,
      };
    }

    const thirdPartyMatches = rules.filter(
      (r) => !r.isTikWiFiOwned && !r.dynamic && !r.invalid && r.dstHost === req.dstHost
    );

    if (thirdPartyMatches.length > 0) {
      const allowRule = thirdPartyMatches.find(
        (r) => r.action === expectedAction && !r.disabled
      );
      if (allowRule) {
        return {
          evaluation: {
            requirement: req,
            status: 'present',
            currentRuleId: allowRule.id,
            isOwnedByTikWiFi: false,
            note: `Destination autorisée par une règle tierce préexistante (id: ${allowRule.id})`,
          },
        };
      }

      const conflictReason = `Règle tierce restrictive (${req.type}) sur "${req.dstHost}" (id: ${thirdPartyMatches[0].id}, action: ${thirdPartyMatches[0].action}). Modification interdite pour préserver la configuration tiers.`;
      return {
        evaluation: {
          requirement: req,
          status: 'conflict',
          currentRuleId: thirdPartyMatches[0].id,
          isOwnedByTikWiFi: false,
          conflictReason,
        },
        conflictReason,
      };
    }

    return {
      evaluation: {
        requirement: req,
        status: 'missing',
        isOwnedByTikWiFi: false,
      },
      createReq: req,
    };
  }

  private summarizeCategoryEvaluations(evals: PurchaseJourneyRuleEvaluation[]): {
    ready: boolean;
    host: string;
    status: RuleEvaluationStatus;
  } {
    const host = Array.from(new Set(evals.map((e) => e.requirement.dstHost))).join(', ');
    if (evals.length === 0) {
      return { ready: false, host: '', status: 'missing' };
    }
    if (evals.some((e) => e.status === 'conflict' || e.status === 'ambiguous')) {
      return { ready: false, host, status: 'conflict' };
    }
    if (evals.some((e) => e.status === 'needs_update')) {
      return { ready: false, host, status: 'needs_update' };
    }
    if (evals.some((e) => e.status === 'missing')) {
      return { ready: false, host, status: 'missing' };
    }
    return { ready: true, host, status: 'present' };
  }

  /**
   * 7. Évalue l'état de préparation du Walled Garden pour le parcours d'achat public.
   * Détecte les règles présentes, manquantes, à mettre à jour, ou en conflit avec des règles tierces.
   * Produit un diagnostic clair : 'ready' (prêt), 'incomplete' (incomplet) ou 'blocked' (bloqué).
   */
  async assessPurchaseJourneyReadiness(
    routerId: string,
    options?: PurchaseJourneyConfigOptions,
    preloadedRules?: WalledGardenListResult
  ): Promise<PurchaseJourneyReadinessReport> {
    const requirements = this.getPurchaseJourneyRequirements(options);
    const { webRules, ipRules } = preloadedRules ?? (await this.listRules(routerId));

    const evaluations: PurchaseJourneyRuleEvaluation[] = [];
    const rulesToCreate: PurchaseJourneyRuleRequirement[] = [];
    const rulesToUpdate: PurchaseJourneyRuleRequirement[] = [];
    const unresolvableConflicts: string[] = [];

    for (const req of requirements) {
      const outcome =
        req.type === 'web'
          ? this.evaluateSingleRequirement(req, webRules, 'allow')
          : this.evaluateSingleRequirement(req, ipRules, 'accept');

      evaluations.push(outcome.evaluation);
      if (outcome.createReq) rulesToCreate.push(outcome.createReq);
      if (outcome.updateReq) rulesToUpdate.push(outcome.updateReq);
      if (outcome.conflictReason) unresolvableConflicts.push(outcome.conflictReason);
    }

    const presentCount = evaluations.filter((e) => e.status === 'present').length;
    const missingCount = evaluations.filter((e) => e.status === 'missing').length;
    const needsUpdateCount = evaluations.filter((e) => e.status === 'needs_update').length;
    const conflictCount = evaluations.filter(
      (e) => e.status === 'conflict' || e.status === 'ambiguous'
    ).length;

    let overallStatus: PurchaseJourneyReadinessStatus;
    if (conflictCount > 0) {
      overallStatus = 'blocked';
    } else if (missingCount > 0 || needsUpdateCount > 0) {
      overallStatus = 'incomplete';
    } else {
      overallStatus = 'ready';
    }

    const frontendSummary = this.summarizeCategoryEvaluations(
      evaluations.filter((e) => e.requirement.category === 'frontend')
    );
    const backendSummary = this.summarizeCategoryEvaluations(
      evaluations.filter((e) => e.requirement.category === 'backend')
    );
    const cdnEvals = evaluations.filter((e) => e.requirement.category === 'cdn_assets');
    const paymentEvals = evaluations.filter((e) => e.requirement.category === 'payment_gateway');
    const paymentSummary = this.summarizeCategoryEvaluations(paymentEvals);

    return {
      routerId,
      status: overallStatus,
      isReady: overallStatus === 'ready',
      summary: {
        totalRequired: requirements.length,
        presentCount,
        missingCount,
        needsUpdateCount,
        conflictCount,
      },
      categories: {
        frontend: frontendSummary,
        backend: backendSummary,
        cdnAssets: {
          ready: cdnEvals.length > 0 && cdnEvals.every((e) => e.status === 'present'),
          rulesCount: cdnEvals.length,
          allPresent: cdnEvals.length > 0 && cdnEvals.every((e) => e.status === 'present'),
        },
        paymentGateway:
          paymentEvals.length > 0
            ? {
                status:
                  paymentSummary.status === 'present'
                    ? 'ready'
                    : paymentSummary.status === 'conflict'
                    ? 'conflict'
                    : 'missing',
                host: paymentSummary.host,
                note: 'Passerelle externe configurée',
              }
            : {
                status: 'not_configured',
                note: 'Aucun prestataire de paiement externe actif (en attente du choix commercial)',
              },
      },
      evaluations,
      syncPlan: {
        rulesToCreate,
        rulesToUpdate,
        unresolvableConflicts,
      },
    };
  }

  private async ensureRequirementRule(
    routerId: string,
    req: PurchaseJourneyRuleRequirement
  ): Promise<EnsureRuleResult<MikrotikWalledGardenWebRule | MikrotikWalledGardenIpRule>> {
    if (req.type === 'ip') {
      return this.ensureIpRule(routerId, {
        targetKey: req.targetKey,
        dstHost: req.dstHost,
        dstPort: req.dstPort,
        action: 'accept',
      });
    }

    return this.ensureWebRule(routerId, {
      targetKey: req.targetKey,
      dstHost: req.dstHost,
      dstPort: req.dstPort,
      path: req.path,
      action: 'allow',
    });
  }

  /**
   * 8. Synchronise les règles indispensables au parcours d'achat sur le routeur cible.
   * Idempotent : si l'état est déjà 'ready', aucun appel d'écriture n'est effectué.
   * Sécurisé : si l'état est 'blocked', refuse immédiatement l'opération sans altérer les règles tierces.
   */
  async syncPurchaseJourneyRules(
    routerId: string,
    options?: PurchaseJourneyConfigOptions
  ): Promise<PurchaseJourneySyncResult> {
    const reportBefore = await this.assessPurchaseJourneyReadiness(routerId, options);

    if (reportBefore.status === 'blocked') {
      const conflictMsg = reportBefore.syncPlan.unresolvableConflicts.join(' ; ');
      throw new ConflictError(
        `Synchronisation Walled Garden refusée sur "${routerId}" en raison de blocages : ${conflictMsg}`
      );
    }

    if (reportBefore.status === 'ready') {
      return {
        routerId,
        status: 'ready',
        synced: true,
        writePerformed: false,
        rulesCreatedCount: 0,
        rulesUpdatedCount: 0,
        report: reportBefore,
      };
    }

    let createdCount = 0;
    let updatedCount = 0;

    for (const req of reportBefore.syncPlan.rulesToCreate) {
      const res = await this.ensureRequirementRule(routerId, req);
      if (res.writePerformed) createdCount++;
    }

    for (const req of reportBefore.syncPlan.rulesToUpdate) {
      const res = await this.ensureRequirementRule(routerId, req);
      if (res.writePerformed) updatedCount++;
    }

    const reportAfter = await this.assessPurchaseJourneyReadiness(routerId, options);

    return {
      routerId,
      status: reportAfter.status,
      synced: reportAfter.isReady,
      writePerformed: createdCount > 0 || updatedCount > 0,
      rulesCreatedCount: createdCount,
      rulesUpdatedCount: updatedCount,
      report: reportAfter,
    };
  }

  /**
   * Retourne les métadonnées réelles (issues de la configuration serveur et des intégrations
   * officiellement implémentées) des domaines de paiement applicables au Walled Garden.
   */
  getResolvedPaymentDomainsInfo(): {
    provider: string;
    moneyFusionEnvActive: boolean;
    activeHosts: string[];
    availableMoneyFusionHosts: string[];
  } {
    const provider = (process.env.PAYMENT_PROVIDER || 'auto').trim().toLowerCase();
    const apiHost =
      this.extractHostFromEnv(process.env.MONEYFUSION_API_URL) || 'pay.moneyfusion.net';
    const statusHost =
      this.extractHostFromEnv(process.env.MONEYFUSION_STATUS_URL) || 'pay.moneyfusion.net';
    const availableMoneyFusionHosts = Array.from(
      new Set([apiHost, statusHost, 'payin.moneyfusion.net'])
    );
    const moneyFusionEnvActive =
      provider === 'moneyfusion' || Boolean(process.env.MONEYFUSION_API_URL?.trim());

    return {
      provider,
      moneyFusionEnvActive,
      activeHosts: moneyFusionEnvActive ? availableMoneyFusionHosts : [],
      availableMoneyFusionHosts,
    };
  }

  /**
   * Extrait le nom d'hôte valide d'une chaîne d'URL ou d'hôte.
   */
  private extractHostFromEnv(urlStr?: string): string | null {
    if (!urlStr || typeof urlStr !== 'string') return null;
    const trimmed = urlStr.trim();
    try {
      const parsed = new URL(trimmed);
      if (parsed.hostname && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
        return parsed.hostname;
      }
    } catch {
      if (!trimmed.includes('/') && !trimmed.includes(':') && trimmed !== 'localhost') {
        return trimmed;
      }
    }
    return null;
  }
}
