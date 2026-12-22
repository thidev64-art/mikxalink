import { alignProfileRouterSettings, planProfileRouterSettings } from '../domain/utils/hotspot-validity-script';
import { buildMikhmonOnlineComment, buildMikhmonVoucherComment, isMikhmonOnlineComment } from '../domain/utils/mikhmon-parser';
import {
  ITicketRepository,
  ITicketBatchRepository,
  IPlanRepository,
  IUniqueLockRepository,
  IAuditLogRepository,
  ISaleRepository,
  ITransactionRunner,
  IVendorRepository,
  IRouterRepository,
  IPointOfSaleRepository,
  IWifiZoneRepository,
  TransactionContext,
} from '../repositories/interfaces/repository.interfaces';
import {
  TicketEntity,
  TicketBatchEntity,
  SaleEntity,
  PlanSnapshot,
  VoucherMode,
  TicketCodeCharset,
  TicketStatus,
  TicketSyncStatus,
  TicketSyncOperationType,
  TicketSyncAttemptRecord,
  RouterEntity,
  RouterStatus,
  PointOfSaleEntity,
  WifiZoneEntity,
  PlanEntity,
} from '../domain/types';
import { ExecutionContext } from './interfaces/context.interface';
import {
  ForbiddenError,
  NotFoundError,
  BadRequestError,
  ConflictError,
  InternalServerError,
  ServiceUnavailableError,
} from '../errors/AppError';
import {
  generateEntityId,
  generateTicketCode,
  generateTicketPassword,
} from '../domain/utils/id-generator';
import {
  computeTicketExpiration,
  isTicketExpired,
} from '../domain/utils/accounting.utils';
import {
  recordTicketFirstLoginSchema,
  recordTicketSessionUpdateSchema,
  expireOrExhaustTicketSchema,
  RecordTicketFirstLoginInput,
  RecordTicketSessionUpdateInput,
  ExpireOrExhaustTicketInput,
} from '../domain/schemas/ticket.schema';
import {
  listBatchTicketsQuerySchema,
  ListBatchTicketsQueryInput,
  synchronizeBatchTicketsSchema,
  SynchronizeBatchTicketsInput,
} from '../domain/schemas/batch.schema';
import { createSaleSchema } from '../domain/schemas/sale.schema';
import { RouterCryptoUtil, RouterCredentialsPayload } from '../domain/utils/router-crypto.utils';
import { NotificationService } from './notification.service';
import {
  IMikrotikClient,
  IMikrotikClientFactory,
  MikrotikHotspotProfile,
  MikrotikHotspotUser,
  MikrotikUnreachableError,
  MikrotikTimeoutError,
  MikrotikAuthenticationError,
  MikrotikCommandRejectedError,
  RouterOSProtocolCodec,
  buildMikrotikConnectionConfig,
} from '../network/mikrotik';

export interface GenerateTicketsInput {
  codeLength?: number;
  codeCharset?: TicketCodeCharset;
  ticketPrefix?: string | null;
  voucherMode?: VoucherMode;
  targetRouterId?: string;
  skipAutoSync?: boolean;
}

export interface TicketNetworkSyncConfig {
  routerRepo: IRouterRepository;
  posRepo: IPointOfSaleRepository;
  zoneRepo?: IWifiZoneRepository;
  mikrotikClientFactory: IMikrotikClientFactory;
  masterKeyHexOverride?: string;
}

export interface BatchTicketSyncErrorItem {
  ticketId: string;
  ticketCode: string;
  routerId: string;
  operation: TicketSyncOperationType;
  errorCode: string;
  errorMessage: string;
}

export interface BatchTicketSyncReport {
  batchId: string;
  batchNumber: string;
  routerId: string;
  profileSynced: boolean;
  totalTickets: number;
  syncedCount: number;
  disabledOnRouterCount: number;
  pendingCreateCount: number;
  pendingDisableCount: number;
  syncErrorCount: number;
  operationsExecuted: TicketSyncAttemptRecord[];
  errors: BatchTicketSyncErrorItem[];
}

export interface RouterTicketSyncReport {
  routerId: string;
  batchesProcessed: number;
  syncedCount: number;
  disabledOnRouterCount: number;
  pendingCreateCount: number;
  pendingDisableCount: number;
  syncErrorCount: number;
  batchReports: BatchTicketSyncReport[];
}

export interface RecordTicketFirstLoginResult {
  ticket: TicketEntity;
  sale: SaleEntity | null;
  batch: TicketBatchEntity | null;
  idempotentReplay: boolean;
}

export interface ExpireOrExhaustTicketResult {
  ticket: TicketEntity;
  batch: TicketBatchEntity | null;
  transitioned: boolean;
  previousStatus: TicketStatus;
}

export interface BatchTicketPublicItem {
  id: string;
  code: string;
  password: string | null;
  planId: string;
  planName: string;
  priceAmountXOF: number;
  timeAccountingMode: 'calendar_validity' | 'accumulated_uptime';
  durationMinutes: number;
  originType: 'physical_batch' | 'online_direct' | 'imported';
  batchId: string | null;
  originPointOfSaleId: string | null;
  status: TicketStatus;
  syncStatus?: TicketSyncStatus;
  targetRouterId?: string | null;
  provisionedRouterId?: string | null;
  lastSyncedAt?: Date | null;
  syncAttempts?: number;
  lastSyncError?: string | null;
  firstLoginAt: Date | null;
  lastSeenAt: Date | null;
  expiresAt: Date | null;
  consumedUptimeSeconds: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaginatedBatchTicketsResult {
  batchId: string;
  batchNumber: string;
  batchStatus: string;
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
  items: BatchTicketPublicItem[];
}

/**
 * Valide qu'une chaîne correspond strictement à un format de durée RouterOS
 * pris en charge par `RouterOSProtocolCodec.parseRouterOSUptimeToSeconds()` :
 * - `HH:MM:SS` (ex: `10:00:00`, `24:00:00`)
 * - `[Xw][Xd]HH:MM:SS` (ex: `1d00:00:00`, `1d 04:22:15`, `1w2d03:04:05`)
 * - Format composé unités RouterOS : `[Xw][Xd][Xh][Xm][Xs]` (ex: `600m`, `1440m`, `1d`, `1w2d3h4m5s`)
 */
export function isValidRouterOSDurationFormat(str: string): boolean {
  if (!str || typeof str !== 'string') return false;
  const trimmed = str.trim();
  if (!trimmed) return false;

  const colonMatch = trimmed.match(
    /^(?:(\d+)w\s*)?(?:(\d+)d\s*)?(\d{1,2}):([0-5]\d):([0-5]\d)$/i
  );
  if (colonMatch) {
    const h = parseInt(colonMatch[3], 10);
    if ((colonMatch[1] !== undefined || colonMatch[2] !== undefined) && h >= 24) {
      return false;
    }
    return true;
  }

  return (
    /^(?:(\d+)w)?(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i.test(trimmed) &&
    /[wdhms]/i.test(trimmed)
  );
}

export class TicketService {
  constructor(
    private ticketRepo: ITicketRepository,
    private batchRepo: ITicketBatchRepository,
    private planRepo: IPlanRepository,
    private uniqueLockRepo: IUniqueLockRepository,
    private auditLogRepo: IAuditLogRepository,
    private saleRepo?: ISaleRepository,
    private transactionRunner?: ITransactionRunner,
    private vendorRepo?: IVendorRepository,
    private routerRepo?: IRouterRepository,
    private posRepo?: IPointOfSaleRepository,
    private zoneRepo?: IWifiZoneRepository,
    private mikrotikClientFactory?: IMikrotikClientFactory,
    private masterKeyHexOverride?: string,
    private notificationService?: NotificationService
  ) { }

  /**
   * Validité du forfait appliquée par le routeur : pose (ou met à jour) le script on-login au modèle fixe
   * sur un profil existant. Ne touche jamais un script on-login installé par quelqu'un d'autre.
   */
  private async syncProfileValidity(
    client: { updateHotspotProfile: (name: string, u: any) => Promise<unknown> },
    profileName: string,
    existing: MikrotikHotspotProfile | undefined,
    plan: { timeAccountingMode?: string; durationMinutes: number; calendarExpiryAfterFirstLoginMinutes?: number | null }
  ): Promise<void> {
    if (!existing) return;
    await alignProfileRouterSettings(client, profileName, existing, plan);
  }

  setNotificationService(notificationService: NotificationService): void {
    this.notificationService = notificationService;
  }

  /**
   * Configure ou met à jour les dépendances de synchronisation réseau MikroTik.
   */
  configureNetworkSync(config: TicketNetworkSyncConfig): void {
    this.routerRepo = config.routerRepo;
    this.posRepo = config.posRepo;
    if (config.zoneRepo !== undefined) {
      this.zoneRepo = config.zoneRepo;
    }
    this.mikrotikClientFactory = config.mikrotikClientFactory;
    if (config.masterKeyHexOverride !== undefined) {
      this.masterKeyHexOverride = config.masterKeyHexOverride;
    }
  }

  /**
   * Indique si l'orchestration de synchronisation réseau MikroTik est active.
   */
  isNetworkSyncConfigured(): boolean {
    return Boolean(this.routerRepo && this.posRepo && this.mikrotikClientFactory);
  }

  /**
   * Expose les dépôts réseau (routerRepo, zoneRepo) pour les contrôles multi-MikroTik (Mission 05.14-B).
   */
  getNetworkRepositories(): {
    routerRepo?: IRouterRepository;
    zoneRepo?: IWifiZoneRepository;
  } {
    return {
      routerRepo: this.routerRepo,
      zoneRepo: this.zoneRepo,
    };
  }

  /**
   * Vérifie la compatibilité entre les paramètres d'un forfait et la configuration RouterOS
   * du routeur MikroTik cible lors de la création d'un lot (Mission 05.14-B).
   */
  async verifyPlanProfileCompatibilityOnRouter(
    plan: PlanEntity,
    router: RouterEntity
  ): Promise<void> {
    if (plan.routerId && plan.routerId !== router.id) {
      throw new BadRequestError(
        `Le forfait "${plan.name}" appartient à un autre routeur MikroTik (${plan.routerId}) et n'est pas compatible avec le routeur sélectionné (${router.id})`
      );
    }

    if (router.status === 'maintenance') {
      throw new ConflictError(
        `Le routeur MikroTik "${router.name}" (${router.id}) est en maintenance`
      );
    }

    if (router.status === 'offline' || router.status === 'unreachable') {
      throw new ServiceUnavailableError(
        `Le routeur MikroTik "${router.name}" (${router.id}) est actuellement indisponible (${router.status})`
      );
    }

    if (!this.mikrotikClientFactory) {
      return;
    }

    const { client } = this.getClientForRouter(router);
    try {
      const profiles = await client.listHotspotProfiles();
      const existingProfile = profiles.find((p) => p.name === plan.mikrotikProfile);
      if (plan.importSource === 'mikhmon') {
        // Profil géré par Mikhmon : on vérifie seulement qu'il existe, sans jamais le créer ni le modifier.
        if (!existingProfile) {
          throw new BadRequestError(
            `Le profil Mikhmon « ${plan.mikrotikProfile} » n'existe plus sur le routeur "${router.name}". Réimportez les forfaits Mikhmon de ce routeur.`
          );
        }
        return;
      }
      const expectedRateLimit = (plan.rateLimit || '').trim();
      const expectedSharedUsers = plan.sharedUsers ?? 1;

      if (existingProfile) {
        const currentRate = (existingProfile.rateLimit || '').trim();
        const currentShared = existingProfile.sharedUsers ?? 1;
        const rateConflict =
          Boolean(currentRate) && Boolean(expectedRateLimit) && currentRate !== expectedRateLimit;
        const sharedConflict =
          existingProfile.sharedUsers !== undefined && currentShared !== expectedSharedUsers;

        if (rateConflict || sharedConflict) {
          throw new BadRequestError(
            `Conflit de configuration RouterOS sur le routeur "${router.name}" (${router.id}) : le profil Hotspot "${plan.mikrotikProfile}" a des paramètres (${currentRate || 'sans limite'}, shared-users=${currentShared}) incompatibles avec le forfait "${plan.name}" (${expectedRateLimit}, shared-users=${expectedSharedUsers}).`
          );
        }
      } else {
        await client.createHotspotProfile({
          name: plan.mikrotikProfile,
          sharedUsers: expectedSharedUsers,
          rateLimit: expectedRateLimit || null,
          ...planProfileRouterSettings(plan),
        });
      }
      if (existingProfile) {
        await this.syncProfileValidity(client, plan.mikrotikProfile, existingProfile, plan);
      }
    } catch (err: any) {
      if (
        err instanceof BadRequestError ||
        err instanceof ConflictError ||
        err instanceof ServiceUnavailableError
      ) {
        throw err;
      }
      throw new ServiceUnavailableError(
        `Impossible de vérifier la configuration RouterOS sur le routeur "${router.name}" (${router.id}) : le routeur est indisponible.`
      );
    }
  }

  private requireSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
      throw new ForbiddenError(
        'Seul le Super Admin est autorisé à générer des tickets Hotspot'
      );
    }
  }

  private requireSystemOrSuperAdmin(context: ExecutionContext): void {
    if (
      context.actorRole !== 'system' &&
      context.actorRole !== 'super_admin' &&
      context.actorRole !== 'admin'
    ) {
      throw new ForbiddenError(
        'Opération réservée au moteur système interne, au Super Admin ou à l\'Admin opérateur'
      );
    }
  }

  private getClientForRouter(router: RouterEntity): {
    client: IMikrotikClient;
    decryptedCredentials: RouterCredentialsPayload;
  } {
    const decryptedCredentials = RouterCryptoUtil.decryptCredentials(
      router.credentialsEncrypted,
      this.masterKeyHexOverride
    );

    const client = this.mikrotikClientFactory!.createClient(
      buildMikrotikConnectionConfig(router, decryptedCredentials)
    );

    return { client, decryptedCredentials };
  }

  /**
   * P-06 : Limite la taille de l'historique embarqué aux 20 tentatives les plus récentes
   * pour éviter le gonflement excessif des documents Firestore, tout en maintenant
   * le compteur cumulatif exact syncAttempts.
   */
  private appendSyncHistory(
    existingHistory: TicketSyncAttemptRecord[] | undefined,
    newRecord: TicketSyncAttemptRecord
  ): TicketSyncAttemptRecord[] {
    return [...(existingHistory || []), newRecord].slice(-20);
  }

  /**
   * Détecte si une erreur MikroTik est attribuable à un défaut de connectivité, d'accessibilité ou d'authentification.
   */
  private isConnectivityOrAuthFailure(err: unknown): boolean {
    return (
      err instanceof MikrotikUnreachableError ||
      err instanceof MikrotikTimeoutError ||
      err instanceof MikrotikAuthenticationError
    );
  }

  /**
   * Exécute une opération dans une transaction Firestore atomique si un TransactionRunner
   * est disponible. En production (NODE_ENV === 'production'), l'absence de TransactionRunner
   * lève une erreur explicite.
   */
  private async executeTx<T>(fn: (tx?: TransactionContext) => Promise<T>): Promise<T> {
    if (this.transactionRunner) {
      return this.transactionRunner.runTransaction(fn);
    }
    if (process.env.NODE_ENV === 'production') {
      throw new InternalServerError(
        'Configuration critique manquante : TransactionRunner Firestore obligatoire en production pour les opérations sur le cycle de vie des tickets'
      );
    }
    return fn(undefined);
  }

  /**
   * Génère les tickets physiques pour un lot au statut 'draft'.
   * - Vérifie l'état du lot.
   * - Produit des codes aléatoires sécurisés selon la longueur, le préfixe et le mode choisis.
   * - Exclut les caractères ambigus pour une lisibilité optimale sur ticket imprimé.
   * - Réserve un verrou d'unicité durable pour chaque code avec boucle de réessai anti-collision.
   * - Rattache chaque ticket au lot et sauvegarde son état initial 'available'.
   * - Met à jour le lot au statut 'generated' avec le décompte exact des tickets créés.
   */
  async generateTicketsForBatch(
    batchId: string,
    context: ExecutionContext,
    options?: GenerateTicketsInput
  ): Promise<TicketEntity[]> {
    this.requireSuperAdmin(context);

    const batch = await this.batchRepo.findById(batchId);
    if (!batch) {
      throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
    }

    if (batch.status !== 'draft' && batch.status !== 'generated') {
      throw new BadRequestError(
        `Impossible de générer des tickets pour un lot au statut "${batch.status}". Le lot doit être au statut "draft"`
      );
    }

    if (!batch.pointOfSaleId) {
      throw new BadRequestError(
        `Le lot "${batchId}" n'a pas de point de vente d'origine. Tout lot physique doit être rattaché à un point de vente`
      );
    }

    if (batch.quantity <= 0 || batch.quantity > 1000) {
      throw new BadRequestError(
        `La quantité de tickets du lot (${batch.quantity}) est invalide (doit être comprise entre 1 et 1000)`
      );
    }

    // Détermination des options de génération (priorité aux options passées, sinon celles du lot, sinon défauts)
    const codeLength =
      options?.codeLength ??
      batch.batchGenerationOptions?.codeLength ??
      6;
    const codeCharset: TicketCodeCharset =
      options?.codeCharset ??
      batch.batchGenerationOptions?.codeCharset ??
      'alphanumeric_upper';
    const ticketPrefix =
      options?.ticketPrefix !== undefined
        ? (options.ticketPrefix ? options.ticketPrefix.trim() : null)
        : (batch.batchGenerationOptions?.ticketPrefix ?? null);
    const voucherMode: VoucherMode =
      options?.voucherMode ??
      batch.batchGenerationOptions?.voucherMode ??
      'vc';

    if (codeLength < 3 || codeLength > 16) {
      throw new BadRequestError(
        `La longueur du code ticket (${codeLength}) doit être comprise entre 3 et 16 caractères`
      );
    }

    // Si un routeur cible explicite est demandé ou si la synchronisation réseau est activée,
    // valider immédiatement l'association Point de Vente -> Zone Wi-Fi -> Routeur avant toute écriture
    let resolvedTargetRouter: RouterEntity | null = null;
    if (options?.targetRouterId || this.isNetworkSyncConfigured()) {
      const resolution = await this.resolveTargetRouterForBatch(
        batch,
        options?.targetRouterId ?? null
      );
      resolvedTargetRouter = resolution.router;
    }

    // Réservation du verrou d'opération de génération sur le lot pour empêcher les exécutions concurrentes
    const isGenerationLocked = await this.uniqueLockRepo.acquireLock(
      'batch_generation',
      batch.id,
      context.actorId
    );
    if (!isGenerationLocked) {
      throw new ConflictError(
        `Une opération de génération de tickets est déjà en cours pour le lot "${batch.id}"`
      );
    }

    let shouldRunAutoSync = false;

    try {
      // 1. Contrôle physique des tickets déjà enregistrés dans le dépôt (reprise après coupure ou échec partiel)
      // Ne jamais considérer ticketsGeneratedCount comme une preuve suffisante sans vérifier les tickets réels
      const existingTickets = await this.ticketRepo.findByBatchId(batch.id, batch.quantity);

      // Si tous les tickets du lot ont déjà été créés et persistés, transition idempotente
      if (existingTickets.length >= batch.quantity) {
        if (batch.status === 'draft') {
          await this.batchRepo.update(batch.id, {
            ticketsGeneratedCount: existingTickets.length,
            status: 'generated',
            batchGenerationOptions: {
              codeLength,
              codeCharset,
              ticketPrefix,
              voucherMode,
            },
          });
        }
        shouldRunAutoSync = Boolean(this.isNetworkSyncConfigured() && !options?.skipAutoSync);
        if (!shouldRunAutoSync) {
          return existingTickets;
        }
      } else {
        // Si le lot a déjà été marqué 'generated' mais n'a pas tous ses tickets persistés, rejeter
        if (batch.status !== 'draft') {
          throw new BadRequestError(
            `Impossible de compléter la génération pour un lot au statut "${batch.status}". Le lot doit être au statut "draft"`
          );
        }

        const createdTickets: TicketEntity[] = [...existingTickets];
        const persistedTicketCodes = new Set<string>(existingTickets.map((t) => t.code));
        const newlyAcquiredLocks: { code: string; ticketId: string }[] = [];
        const CHUNK_SIZE = 50;

        try {
          for (let i = existingTickets.length; i < batch.quantity; i++) {
            let code = '';
            let ticketId = '';
            let lockAcquired = false;

            // Boucle de réessai cryptographique anti-collision (jusqu'à 10 tentatives par ticket)
            for (let attempt = 0; attempt < 10; attempt++) {
              code = generateTicketCode(codeLength, ticketPrefix || '', codeCharset);
              ticketId = generateEntityId('TCK');

              // Vérification préalable en mémoire/repo pour fail-fast
              const existingTicket = await this.ticketRepo.findByCode(code);
              if (existingTicket) {
                continue; // Collision locale, réessai
              }

              // Réservation formelle du verrou d'unicité
              lockAcquired = await this.uniqueLockRepo.acquireLock(
                'ticket_code',
                code,
                ticketId
              );
              if (lockAcquired) {
                newlyAcquiredLocks.push({ code, ticketId });
                break;
              }
            }

            if (!lockAcquired) {
              throw new ConflictError(
                `Collision d'identifiant critique : impossible de générer un code de ticket unique après plusieurs tentatives (ticket #${i + 1}/${batch.quantity})`
              );
            }

            // Mode 'vc' (Username = Password) ou mode 'up' (Username + Password distinct numérique)
            let password = code;
            if (voucherMode === 'up') {
              // Mot de passe numérique lisible (6 chiffres sans 0 ni 1 conforme à randN Mikhmon)
              password = generateTicketPassword(6, true);
            }

            const ticketData: Omit<TicketEntity, 'id' | 'createdAt' | 'updatedAt'> = {
              code,
              password,
              planId: batch.planId,
              planSnapshot: batch.planSnapshot,
              originType: 'physical_batch',
              batchId: batch.id,
              originPointOfSaleId: batch.pointOfSaleId, // Immuable dès la création du ticket
              status: 'available',
              syncStatus: 'pending_create',
              targetRouterId: resolvedTargetRouter?.id ?? null,
              provisionedRouterId: null,
              lastSyncedAt: null,
              syncAttempts: 0,
              lastSyncError: null,
              syncHistory: [],
              firstLoginAt: null,
              firstLoginRouterId: null,
              lastSeenAt: null,
              expiresAt: null,
              consumedUptimeSeconds: 0,
              macAddress: null,
            };

            try {
              const created = await this.ticketRepo.create(ticketData, ticketId);
              persistedTicketCodes.add(code);
              createdTickets.push(created);
            } catch (createErr) {
              // Si l'insertion échoue, libérer immédiatement ce verrou précis non persisté
              try {
                await this.uniqueLockRepo.releaseLock('ticket_code', code, ticketId);
              } catch (_) { }
              throw createErr;
            }

            // Enregistrement de l'état d'avancement par blocs (chunks) de 50 tickets
            if ((createdTickets.length % CHUNK_SIZE === 0) || (createdTickets.length === batch.quantity)) {
              await this.batchRepo.update(batch.id, {
                ticketsGeneratedCount: createdTickets.length,
              });
            }
          }

          // Mise à jour finale de l'état du lot : transition vers 'generated'
          await this.batchRepo.update(batch.id, {
            ticketsGeneratedCount: createdTickets.length,
            status: 'generated',
            batchGenerationOptions: {
              codeLength,
              codeCharset,
              ticketPrefix,
              voucherMode,
            },
          });

          await this.auditLogRepo.createLog({
            action: 'batch.generate_tickets',
            actorId: context.actorId,
            actorRole: context.actorRole,
            targetEntity: 'ticket_batches',
            targetId: batch.id,
            changes: {
              after: {
                ticketsGeneratedCount: createdTickets.length,
                codeLength,
                codeCharset,
                ticketPrefix,
                voucherMode,
                status: 'generated',
              },
            },
            ipAddress: context.ipAddress ?? null,
            userAgent: context.userAgent ?? null,
          });

          shouldRunAutoSync = Boolean(this.isNetworkSyncConfigured() && !options?.skipAutoSync);
          if (!shouldRunAutoSync) {
            return createdTickets;
          }
        } catch (error) {
          // En cas d'échec, ne libérer QUE les verrous des tickets qui n'ont PAS été persistés !
          // Un ticket déjà persisté en base CONSERVE impérativement son verrou d'unicité.
          for (const item of newlyAcquiredLocks) {
            if (!persistedTicketCodes.has(item.code)) {
              try {
                await this.uniqueLockRepo.releaseLock('ticket_code', item.code, item.ticketId);
              } catch (_) {
                // Ignorer les erreurs de nettoyage
              }
            }
          }
          throw error;
        }
      }
    } finally {
      try {
        await this.uniqueLockRepo.releaseLock('batch_generation', batch.id);
      } catch (_) {
        // Ignorer les erreurs de libération du verrou de génération
      }
    }

    if (shouldRunAutoSync) {
      await this.synchronizeBatchTickets(batch.id, context, {
        targetRouterId: resolvedTargetRouter?.id ?? options?.targetRouterId,
      });
    }

    return this.ticketRepo.findByBatchId(batch.id, batch.quantity);
  }

  /**
   * Génération unitaire d'un ticket acheté en ligne directe (Mode A).
   * Totalement isolé des stocks physiques de points de vente.
   */
  async generateOnlineTicket(
    planId: string,
    context: ExecutionContext,
    options?: GenerateTicketsInput
  ): Promise<TicketEntity> {
    const plan = await this.planRepo.findById(planId);
    if (!plan) {
      throw new NotFoundError(`Forfait introuvable avec l'identifiant ${planId}`);
    }

    if (plan.status !== 'active') {
      throw new BadRequestError(`Le forfait "${plan.name}" n'est pas actif`);
    }

    if (!plan.availableOnline) {
      throw new BadRequestError(
        `Le forfait "${plan.name}" n'est pas disponible pour la vente directe en ligne`
      );
    }

    const codeLength = options?.codeLength ?? 8;
    const codeCharset: TicketCodeCharset = options?.codeCharset ?? 'alphanumeric_upper';
    const ticketPrefix = options?.ticketPrefix ? options.ticketPrefix.trim() : 'ONL-';
    const voucherMode = options?.voucherMode ?? 'vc';

    let code = '';
    let ticketId = '';
    let lockAcquired = false;

    for (let attempt = 0; attempt < 10; attempt++) {
      code = generateTicketCode(codeLength, ticketPrefix, codeCharset);
      ticketId = generateEntityId('TCK');

      const existing = await this.ticketRepo.findByCode(code);
      if (existing) continue;

      lockAcquired = await this.uniqueLockRepo.acquireLock('ticket_code', code, ticketId);
      if (lockAcquired) break;
    }

    if (!lockAcquired) {
      throw new ConflictError(
        'Impossible de réserver un code de ticket en ligne unique après plusieurs tentatives'
      );
    }

    let password = code;
    if (voucherMode === 'up') {
      password = generateTicketPassword(6, true);
    }

    const planSnapshot: PlanSnapshot = {
      planId: plan.id,
      planName: plan.name,
      priceAmountXOF: plan.priceAmountXOF,
      timeAccountingMode: plan.timeAccountingMode,
      durationMinutes: plan.durationMinutes,
      calendarExpiryAfterFirstLoginMinutes: plan.calendarExpiryAfterFirstLoginMinutes,
      rateLimit: plan.rateLimit,
      mikrotikProfile: plan.mikrotikProfile,
      ...(plan.importSource ? { importSource: plan.importSource } : {}),
      dataLimitBytes: plan.dataLimitBytes,
      expirationMode: plan.expirationMode,
      lockToMacOnFirstLogin: plan.lockToMacOnFirstLogin,
      sharedUsers: plan.sharedUsers,
      zoneId: plan.zoneId ?? null,
      routerId: plan.routerId ?? null,
    };

    const ticketData: Omit<TicketEntity, 'id' | 'createdAt' | 'updatedAt'> = {
      code,
      password,
      planId: plan.id,
      planSnapshot,
      originType: 'online_direct',
      batchId: null,
      originPointOfSaleId: null,
      status: 'available',
      syncStatus: 'pending_create',
      targetRouterId: options?.targetRouterId ?? plan.routerId ?? null,
      provisionedRouterId: null,
      lastSyncedAt: null,
      syncAttempts: 0,
      lastSyncError: null,
      syncHistory: [],
      firstLoginAt: null,
      firstLoginRouterId: null,
      lastSeenAt: null,
      expiresAt: null,
      consumedUptimeSeconds: 0,
      macAddress: null,
    };

    let created: TicketEntity;
    try {
      created = await this.ticketRepo.create(ticketData, ticketId);
    } catch (createErr) {
      try {
        await this.uniqueLockRepo.releaseLock('ticket_code', code, ticketId);
      } catch (_) { }
      throw createErr;
    }

    await this.auditLogRepo.createLog({
      action: 'ticket.generate_online',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'tickets',
      targetId: created.id,
      changes: {
        after: {
          ticketId: created.id,
          planId: plan.id,
          originType: 'online_direct',
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return created;
  }

  /**
   * Cherche un compte Hotspot par son nom. Requête filtrée côté routeur quand le client la propose :
   * relire toute la liste prend des dizaines de secondes sur un routeur chargé de tickets Mikhmon.
   */
  private async findHotspotUserOnRouter(
    client: IMikrotikClient,
    name: string
  ): Promise<MikrotikHotspotUser | undefined> {
    if (client.findHotspotUserByName) {
      return (await client.findHotspotUserByName(name)) ?? undefined;
    }
    const users = await client.listHotspotUsers();
    return users.find((u: MikrotikHotspotUser) => u.name === name);
  }

  /**
   * Synchronise de manière idempotente et vérifiée un ticket individuel acheté en ligne (Mode A)
   * sur son routeur MikroTik cible (Mission 05.13-C3).
   *
   * Garanties obligatoires :
   * 1. Utilise le véritable adaptateur RouterOS configuré et les identifiants API chiffrés AES-256-GCM.
   * 2. Vérifie et crée le profil Hotspot du forfait s'il est absent sur le routeur.
   * 3. Cherche préalablement le compte par son nom pour éviter tout doublon lors de tentatives répétées.
   * 4. Crée le compte Hotspot sur le routeur cible si absent.
   * 5. Relit le compte sur le routeur APRÈS création pour confirmer qu'il existe réellement et est actif.
   * 6. Ne déclare JAMAIS un ticket `'synced'` si le routeur ne l'a pas confirmé.
   * 7. Nettoie toute erreur et n'expose JAMAIS les identifiants du ticket ou du routeur dans les logs/audits.
   */
  async synchronizeOnlineTicket(
    ticketId: string,
    context: ExecutionContext,
    options?: { targetRouterId?: string | null; zoneId?: string | null; orderId?: string | null }
  ): Promise<{
    synced: boolean;
    ticket: TicketEntity;
    routerId: string;
    errorCode?: string | null;
    errorMessage?: string | null;
    permanentFailure?: boolean;
  }> {
    this.requireSystemOrSuperAdmin(context);

    if (!this.routerRepo || !this.mikrotikClientFactory) {
      throw new ServiceUnavailableError(
        "Le service de synchronisation réseau MikroTik n'est pas configuré sur TicketService"
      );
    }

    const ticket = await this.ticketRepo.findById(ticketId);
    if (!ticket) {
      throw new NotFoundError(`Ticket introuvable avec l'identifiant "${ticketId}"`);
    }

    if (ticket.originType !== 'online_direct') {
      throw new BadRequestError(
        `synchronizeOnlineTicket est réservé aux tickets achetés en ligne (reçu : ${ticket.originType})`
      );
    }

    if (ticket.status === 'disabled') {
      throw new ConflictError(`Impossible de synchroniser un ticket désactivé (${ticket.id})`);
    }

    const targetRouterId = options?.targetRouterId || ticket.targetRouterId;
    if (!targetRouterId) {
      throw new BadRequestError(
        `Aucun routeur MikroTik cible n'est défini pour le ticket en ligne "${ticket.id}"`
      );
    }

    if (ticket.planSnapshot?.routerId && ticket.planSnapshot.routerId !== targetRouterId) {
      const attemptNum = (ticket.syncAttempts || 0) + 1;
      const attemptedAt = new Date();
      const errMsg = `Refus de synchronisation : le forfait "${ticket.planSnapshot.planName}" est verrouillé sur le routeur "${ticket.planSnapshot.routerId}" et ne peut pas être synchronisé sur "${targetRouterId}"`;
      const attemptRecord: TicketSyncAttemptRecord = {
        attemptId: generateEntityId('SYNC'),
        routerId: targetRouterId,
        ticketId: ticket.id,
        operation: 'create_user',
        attemptedAt,
        status: 'failed',
        attemptNumber: attemptNum,
        errorCode: 'ROUTER_PLAN_MISMATCH',
        errorMessage: errMsg,
      };
      const updated = await this.ticketRepo.update(ticket.id, {
        syncStatus: 'sync_error',
        syncAttempts: attemptNum,
        lastSyncError: errMsg,
        syncHistory: this.appendSyncHistory(ticket.syncHistory, attemptRecord),
      });
      return {
        synced: false,
        ticket: updated,
        routerId: targetRouterId,
        errorCode: 'ROUTER_PLAN_MISMATCH',
        errorMessage: errMsg,
        permanentFailure: true,
      };
    }

    const router = await this.routerRepo.findById(targetRouterId);
    if (!router) {
      const attemptNum = (ticket.syncAttempts || 0) + 1;
      const attemptedAt = new Date();
      const errMsg = `Routeur MikroTik cible introuvable (${targetRouterId})`;
      const attemptRecord: TicketSyncAttemptRecord = {
        attemptId: generateEntityId('SYNC'),
        routerId: targetRouterId,
        ticketId: ticket.id,
        operation: 'create_user',
        attemptedAt,
        status: 'failed',
        attemptNumber: attemptNum,
        errorCode: 'ROUTER_NOT_FOUND',
        errorMessage: errMsg,
      };
      const updated = await this.ticketRepo.update(ticket.id, {
        syncStatus: 'sync_error',
        targetRouterId,
        syncAttempts: attemptNum,
        lastSyncError: errMsg,
        syncHistory: this.appendSyncHistory(ticket.syncHistory, attemptRecord),
      });
      return {
        synced: false,
        ticket: updated,
        routerId: targetRouterId,
        errorCode: 'ROUTER_NOT_FOUND',
        errorMessage: errMsg,
        permanentFailure: true,
      };
    }

    if (router.status === 'maintenance') {
      const attemptNum = (ticket.syncAttempts || 0) + 1;
      const attemptedAt = new Date();
      const errMsg = `Le routeur MikroTik "${router.name}" (${router.id}) est en maintenance`;
      const attemptRecord: TicketSyncAttemptRecord = {
        attemptId: generateEntityId('SYNC'),
        routerId: router.id,
        ticketId: ticket.id,
        operation: 'create_user',
        attemptedAt,
        status: 'failed',
        attemptNumber: attemptNum,
        errorCode: 'ROUTER_IN_MAINTENANCE',
        errorMessage: errMsg,
      };
      const updated = await this.ticketRepo.update(ticket.id, {
        syncStatus: 'sync_error',
        targetRouterId: router.id,
        syncAttempts: attemptNum,
        lastSyncError: errMsg,
        syncHistory: this.appendSyncHistory(ticket.syncHistory, attemptRecord),
      });
      return {
        synced: false,
        ticket: updated,
        routerId: router.id,
        errorCode: 'ROUTER_IN_MAINTENANCE',
        errorMessage: errMsg,
        permanentFailure: false,
      };
    }

    const { client, decryptedCredentials } = this.getClientForRouter(router);
    const attemptNum = (ticket.syncAttempts || 0) + 1;
    const attemptedAt = new Date();
    const orderIdTag = options?.orderId || ticket.orderId || 'none';
    const zoneIdTag = options?.zoneId || 'none';
    const envPart = ticket.isTest ? ';env=test' : '';
    const fromMikhmon = ticket.planSnapshot.importSource === 'mikhmon';
    // Profil Mikhmon : commentaire au format Mikhmon pour que son script on-login prenne le ticket en charge
    // (validité, suppression à l'expiration, enregistrement de la vente dans ses rapports).
    const expectedComment = fromMikhmon
      ? buildMikhmonOnlineComment(ticket, attemptedAt)
      : `tikwifi:ticket=${ticket.id};order=${orderIdTag};zone=${zoneIdTag}${envPart}`;

    // Le client attend son ticket : une seule session routeur (une connexion à travers le tunnel)
    // pour toute l'opération, au lieu d'une par commande.
    const inRouterSession = <T>(fn: () => Promise<T>): Promise<T> =>
      client.withSharedSession ? client.withSharedSession(fn) : fn();

    try {
      return await inRouterSession(async () => {
      // 1. Vérification et création automatique du profil Hotspot sur le routeur
      const existingProfiles = await client.listHotspotProfiles();
      const targetProfileName = ticket.planSnapshot.mikrotikProfile;
      const hasProfile = existingProfiles.some(
        (p: MikrotikHotspotProfile) => p.name === targetProfileName
      );
      if (fromMikhmon) {
        // Jamais de création ni de modification d'un profil géré par Mikhmon
        if (!hasProfile) {
          throw new BadRequestError(
            `Le profil Mikhmon « ${targetProfileName} » n'existe plus sur le routeur « ${router.name} » : le ticket ne peut pas être créé. Réimportez les forfaits depuis Mikhmon.`
          );
        }
      } else if (!hasProfile) {
        await client.createHotspotProfile({
          name: targetProfileName,
          sharedUsers: ticket.planSnapshot.sharedUsers ?? 1,
          rateLimit: ticket.planSnapshot.rateLimit,
          ...planProfileRouterSettings(ticket.planSnapshot),
        });
      } else {
        await this.syncProfileValidity(
          client,
          targetProfileName,
          existingProfiles.find((p: MikrotikHotspotProfile) => p.name === targetProfileName),
          ticket.planSnapshot
        );
      }

      // 2. Recherche préalable du compte Hotspot (idempotence anti-doublon)
      const preExisting = await this.findHotspotUserOnRouter(client, ticket.code);

      if (preExisting) {
        const compatibility = this.isExistingMikrotikUserCompatible(preExisting, ticket);
        if (!compatibility.compatible) {
          const safeConflictMsg = this.sanitizeSyncErrorMessage(
            compatibility.reason || 'Conflit de compte Hotspot existant sur le routeur',
            [
              decryptedCredentials.password,
              decryptedCredentials.username,
              router.credentialsEncrypted,
              ticket.password,
              ticket.code,
            ]
          );
          const conflictRecord: TicketSyncAttemptRecord = {
            attemptId: generateEntityId('SYNC'),
            routerId: router.id,
            ticketId: ticket.id,
            operation: 'create_user',
            attemptedAt,
            status: 'failed',
            attemptNumber: attemptNum,
            errorCode: 'MIKROTIK_USER_CONFLICT',
            errorMessage: safeConflictMsg,
          };
          const updatedConflict = await this.ticketRepo.update(ticket.id, {
            syncStatus: 'sync_error',
            targetRouterId: router.id,
            syncAttempts: attemptNum,
            lastSyncError: safeConflictMsg,
            syncHistory: this.appendSyncHistory(ticket.syncHistory, conflictRecord),
          });
          return {
            synced: false,
            ticket: updatedConflict,
            routerId: router.id,
            errorCode: 'MIKROTIK_USER_CONFLICT',
            errorMessage: safeConflictMsg,
            permanentFailure: true,
          };
        }
      } else {
        // 3. Création du compte Hotspot sur le routeur cible
        await client.createHotspotUser({
          name: ticket.code,
          password: ticket.password,
          profile: ticket.planSnapshot.mikrotikProfile,
          limitUptime: this.formatMikrotikLimitUptime(ticket.planSnapshot.durationMinutes),
          limitBytesTotal: ticket.planSnapshot.dataLimitBytes ?? null,
          comment: expectedComment,
          disabled: false,
        });
      }

      // 4. VÉRIFICATION POST-CRÉATION OBLIGATOIRE SUR LE ROUTEUR
      // Ne jamais déclarer un ticket synchronisé si le routeur ne confirme pas sa présence réelle.
      const verifiedOnRouter = await this.findHotspotUserOnRouter(client, ticket.code);

      if (!verifiedOnRouter) {
        const verifyMsg =
          'Vérification post-création échouée : le compte Hotspot est introuvable sur le routeur après création';
        const verifyFailRecord: TicketSyncAttemptRecord = {
          attemptId: generateEntityId('SYNC'),
          routerId: router.id,
          ticketId: ticket.id,
          operation: 'create_user',
          attemptedAt,
          status: 'failed',
          attemptNumber: attemptNum,
          errorCode: 'MIKROTIK_VERIFICATION_FAILED',
          errorMessage: verifyMsg,
        };
        const updatedVerifyFail = await this.ticketRepo.update(ticket.id, {
          syncStatus: 'sync_error',
          targetRouterId: router.id,
          syncAttempts: attemptNum,
          lastSyncError: verifyMsg,
          syncHistory: this.appendSyncHistory(ticket.syncHistory, verifyFailRecord),
        });
        return {
          synced: false,
          ticket: updatedVerifyFail,
          routerId: router.id,
          errorCode: 'MIKROTIK_VERIFICATION_FAILED',
          errorMessage: verifyMsg,
          permanentFailure: false,
        };
      }

      const verifyCompatibility = this.isExistingMikrotikUserCompatible(verifiedOnRouter, ticket);
      if (!verifyCompatibility.compatible) {
        const safeIncompatMsg = this.sanitizeSyncErrorMessage(
          verifyCompatibility.reason ||
          'Vérification post-création échouée : paramètres du compte Hotspot non conformes sur le routeur',
          [
            decryptedCredentials.password,
            decryptedCredentials.username,
            router.credentialsEncrypted,
            ticket.password,
            ticket.code,
          ]
        );
        const incompatRecord: TicketSyncAttemptRecord = {
          attemptId: generateEntityId('SYNC'),
          routerId: router.id,
          ticketId: ticket.id,
          operation: 'create_user',
          attemptedAt,
          status: 'failed',
          attemptNumber: attemptNum,
          errorCode: 'MIKROTIK_VERIFICATION_MISMATCH',
          errorMessage: safeIncompatMsg,
        };
        const updatedIncompat = await this.ticketRepo.update(ticket.id, {
          syncStatus: 'sync_error',
          targetRouterId: router.id,
          syncAttempts: attemptNum,
          lastSyncError: safeIncompatMsg,
          syncHistory: this.appendSyncHistory(ticket.syncHistory, incompatRecord),
        });
        return {
          synced: false,
          ticket: updatedIncompat,
          routerId: router.id,
          errorCode: 'MIKROTIK_VERIFICATION_MISMATCH',
          errorMessage: safeIncompatMsg,
          permanentFailure: true,
        };
      }

      // 5. Confirmation réussie : mise à jour de l'état de santé du routeur et du ticket
      if (router.status !== 'online') {
        // Vérifié en tête de méthode (le rétrécissement de type ne traverse pas la fonction fléchée)
        await this.routerRepo!.update(router.id, {
          status: 'online',
          lastSeenAt: attemptedAt,
        });
      }

      const successRecord: TicketSyncAttemptRecord = {
        attemptId: generateEntityId('SYNC'),
        routerId: router.id,
        ticketId: ticket.id,
        operation: 'create_user',
        attemptedAt,
        status: 'success',
        attemptNumber: attemptNum,
        errorCode: null,
        errorMessage: null,
      };

      const syncedTicket = await this.ticketRepo.update(ticket.id, {
        syncStatus: 'synced',
        targetRouterId: router.id,
        provisionedRouterId: router.id,
        lastSyncedAt: attemptedAt,
        syncAttempts: attemptNum,
        lastSyncError: null,
        syncHistory: this.appendSyncHistory(ticket.syncHistory, successRecord),
      });

      await this.auditLogRepo.createLog({
        action: 'ticket.sync_online_success',
        actorId: context.actorId,
        actorRole: context.actorRole,
        targetEntity: 'tickets',
        targetId: ticket.id,
        changes: {
          before: { syncStatus: ticket.syncStatus || 'pending_create' },
          after: {
            syncStatus: 'synced',
            provisionedRouterId: router.id,
            orderId: ticket.orderId || options?.orderId || null,
            attemptNumber: attemptNum,
          },
        },
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });

      return {
        synced: true,
        ticket: syncedTicket,
        routerId: router.id,
        errorCode: null,
        errorMessage: null,
      };
      });
    } catch (err: any) {
      const safeMsg = this.sanitizeSyncErrorMessage(
        err?.message || 'Échec de synchronisation MikroTik du ticket en ligne',
        [
          decryptedCredentials.password,
          decryptedCredentials.username,
          router.credentialsEncrypted,
          ticket.password,
          ticket.code,
        ]
      );
      const errorCode = err?.errorCode || err?.mikrotikCode || 'MIKROTIK_SYNC_ERROR';

      const failRecord: TicketSyncAttemptRecord = {
        attemptId: generateEntityId('SYNC'),
        routerId: router.id,
        ticketId: ticket.id,
        operation: 'create_user',
        attemptedAt,
        status: 'failed',
        attemptNumber: attemptNum,
        errorCode,
        errorMessage: safeMsg,
      };

      const updatedFailedTicket = await this.ticketRepo.update(ticket.id, {
        syncStatus: 'sync_error',
        targetRouterId: router.id,
        syncAttempts: attemptNum,
        lastSyncError: safeMsg,
        syncHistory: this.appendSyncHistory(ticket.syncHistory, failRecord),
      });

      if (this.isConnectivityOrAuthFailure(err)) {
        const failureStatus: RouterStatus =
          err instanceof MikrotikUnreachableError || err instanceof MikrotikTimeoutError
            ? 'unreachable'
            : 'offline';
        try {
          await this.routerRepo.update(router.id, { status: failureStatus });
        } catch (_) { }
      }

      await this.auditLogRepo.createLog({
        action: 'ticket.sync_online_failed',
        actorId: context.actorId,
        actorRole: context.actorRole,
        targetEntity: 'tickets',
        targetId: ticket.id,
        changes: {
          before: { syncStatus: ticket.syncStatus || 'pending_create' },
          after: {
            syncStatus: 'sync_error',
            targetRouterId: router.id,
            orderId: ticket.orderId || options?.orderId || null,
            errorCode,
            errorMessage: safeMsg,
            attemptNumber: attemptNum,
          },
        },
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });

      return {
        synced: false,
        ticket: updatedFailedTicket,
        routerId: router.id,
        errorCode,
        errorMessage: safeMsg,
        permanentFailure: false,
      };
    }
  }

  // ===========================================================================
  // MISSION 04.6-D — PROVISIONNEMENT ET SYNCHRONISATION MIKROTIK
  // ===========================================================================

  /**
   * Nettoie tout message d'erreur pour garantir qu'aucun mot de passe Hotspot,
   * identifiant routeur déchiffré ou payload chiffré AES-256-GCM ne fuite dans les journaux.
   */
  private sanitizeSyncErrorMessage(
    rawMessage: string,
    secretsToScrub: Array<string | null | undefined>
  ): string {
    let sanitized = rawMessage || 'Erreur de synchronisation MikroTik';
    for (const secret of secretsToScrub) {
      if (secret && secret.trim().length > 0) {
        const escaped = secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        sanitized = sanitized.replace(new RegExp(escaped, 'g'), '[REDACTED]');
      }
    }
    // Masquer également tout format d'identifiant chiffré v1:iv:authTag:cipher
    sanitized = sanitized.replace(/v1:[0-9a-fA-F]+:[0-9a-fA-F]+:[0-9a-fA-F]+/g, '[REDACTED_CIPHER]');
    return sanitized;
  }

  /**
   * Formate la limite d'uptime RouterOS à partir de durationMinutes du PlanSnapshot.
   */
  private formatMikrotikLimitUptime(durationMinutes: number): string {
    return `${durationMinutes}m`;
  }

  /**
   * Construit le commentaire technique structuré identifiant de manière unique un ticket TikWiFi sur RouterOS.
   */
  private buildMikrotikTicketComment(
    ticket: Pick<TicketEntity, 'id' | 'originPointOfSaleId'>,
    batch: Pick<TicketBatchEntity, 'id' | 'pointOfSaleId'>
  ): string {
    const posId = ticket.originPointOfSaleId || batch.pointOfSaleId;
    return `tikwifi:ticket=${ticket.id};batch=${batch.id};pos=${posId}`;
  }

  /**
   * Vérifie si un utilisateur Hotspot déjà présent sur le routeur MikroTik correspond
   * exactement et de manière compatible au ticket TikWiFi attendu (idempotence vs conflit).
   */
  private isExistingMikrotikUserCompatible(
    existingUser: MikrotikHotspotUser,
    ticket: TicketEntity,
    _batch?: TicketBatchEntity | null
  ): { compatible: boolean; reason?: string } {
    if (existingUser.profile !== ticket.planSnapshot.mikrotikProfile) {
      return {
        compatible: false,
        reason: `Conflit MikroTik : l'utilisateur "${ticket.code}" existe déjà sur le routeur avec un profil différent ("${existingUser.profile}" au lieu de "${ticket.planSnapshot.mikrotikProfile}")`,
      };
    }

    if (existingUser.disabled) {
      return {
        compatible: false,
        reason: `Conflit MikroTik : l'utilisateur "${ticket.code}" existe déjà sur le routeur mais est désactivé`,
      };
    }

    const comment = existingUser.comment || '';
    const hasMatchingTicketTag =
      ticket.planSnapshot.importSource === 'mikhmon'
        ? isMikhmonOnlineComment(comment)
        : comment.includes(`ticket=${ticket.id}`);
    if (!hasMatchingTicketTag) {
      return {
        compatible: false,
        reason: `Conflit MikroTik : un utilisateur Hotspot portant le code "${ticket.code}" préexiste sur le routeur avec un commentaire étranger ou incompatible`,
      };
    }

    // P-04 : Normalisation et comparaison numérique des durées RouterOS
    // (120m == 2h == 02:00:00, 1440m == 24:00:00 == 1d == 1d00:00:00)
    const expectedDurationSeconds = (ticket.planSnapshot.durationMinutes || 0) * 60;
    const existingUptimeStr = existingUser.limitUptime ? existingUser.limitUptime.trim() : '';

    if (!existingUptimeStr || !isValidRouterOSDurationFormat(existingUptimeStr)) {
      return {
        compatible: false,
        reason: `Conflit MikroTik : l'utilisateur "${ticket.code}" existe déjà sur le routeur avec une limite de durée invalide ou absente ("${existingUser.limitUptime || 'absente'}")`,
      };
    }

    const existingDurationSeconds =
      RouterOSProtocolCodec.parseRouterOSUptimeToSeconds(existingUptimeStr);
    if (existingDurationSeconds !== expectedDurationSeconds) {
      return {
        compatible: false,
        reason: `Conflit MikroTik : l'utilisateur "${ticket.code}" existe déjà avec une limite de durée incompatible ("${existingUser.limitUptime}" [${existingDurationSeconds}s] au lieu de "${this.formatMikrotikLimitUptime(ticket.planSnapshot.durationMinutes)}" [${expectedDurationSeconds}s])`,
      };
    }

    const expectedBytes = ticket.planSnapshot.dataLimitBytes ?? null;
    if ((existingUser.limitBytesTotal ?? null) !== expectedBytes) {
      return {
        compatible: false,
        reason: `Conflit MikroTik : l'utilisateur "${ticket.code}" existe déjà avec une limite de données incompatible`,
      };
    }

    return { compatible: true };
  }

  /**
   * Résout et valide de manière déterministe le routeur MikroTik cible pour un lot physique.
   * Règle AXE A :
   * - TicketBatch.pointOfSaleId -> PointOfSale.zoneId -> WifiZone <-> Router.zoneIds.
   * - Tout routeur non associé à la zone Wi-Fi du point de vente du lot est formellement rejeté.
   * - Si plusieurs routeurs couvrent la même zone, sélectionne un unique routeur primaire déterministe
   *   (priorité au statut 'online', puis ordre dans zone.routerIds, puis identifiant lexicographique)
   *   afin d'éviter toute duplication de provisionnement.
   */
  async resolveTargetRouterForBatch(
    batch: TicketBatchEntity,
    requestedRouterId?: string | null
  ): Promise<{ router: RouterEntity; pos: PointOfSaleEntity; zone: WifiZoneEntity | null }> {
    if (!this.routerRepo || !this.posRepo) {
      throw new ServiceUnavailableError(
        'Les dépôts d\'infrastructure réseau (routerRepo, posRepo) ne sont pas configurés sur TicketService'
      );
    }

    const pos = await this.posRepo.findById(batch.pointOfSaleId);
    if (!pos) {
      throw new NotFoundError(
        `Point de vente introuvable (${batch.pointOfSaleId}) pour le lot "${batch.batchNumber}"`
      );
    }

    let zone: WifiZoneEntity | null = null;
    if (this.zoneRepo) {
      zone = await this.zoneRepo.findById(pos.zoneId);
      if (!zone) {
        throw new NotFoundError(
          `Zone Wi-Fi introuvable (${pos.zoneId}) pour le point de vente "${pos.name}"`
        );
      }
      if (zone.status !== 'active') {
        throw new BadRequestError(
          `La zone Wi-Fi "${zone.name}" associée au point de vente "${pos.name}" est inactive`
        );
      }
    }

    const isRouterAssociatedWithZone = (router: RouterEntity): boolean => {
      const inRouterZones = Array.isArray(router.zoneIds) && router.zoneIds.includes(pos.zoneId);
      const inZoneRouters = Boolean(
        zone && Array.isArray(zone.routerIds) && zone.routerIds.includes(router.id)
      );
      return inRouterZones || inZoneRouters;
    };

    if (
      requestedRouterId &&
      batch.planSnapshot?.routerId &&
      requestedRouterId !== batch.planSnapshot.routerId
    ) {
      throw new BadRequestError(
        `Refus de synchronisation : le lot "${batch.batchNumber}" est verrouillé sur le routeur MikroTik "${batch.planSnapshot.routerId}" et ne peut pas être synchronisé sur "${requestedRouterId}"`
      );
    }

    const effectiveRouterId =
      requestedRouterId || batch.targetRouterId || batch.planSnapshot?.routerId || null;

    if (
      batch.planSnapshot?.routerId &&
      effectiveRouterId &&
      effectiveRouterId !== batch.planSnapshot.routerId
    ) {
      throw new BadRequestError(
        `Refus de synchronisation : le forfait "${batch.planSnapshot.planName}" du lot "${batch.batchNumber}" appartient au routeur "${batch.planSnapshot.routerId}" et n'est pas compatible avec le routeur "${effectiveRouterId}"`
      );
    }

    if (effectiveRouterId) {
      const explicitRouter = await this.routerRepo.findById(effectiveRouterId);
      if (!explicitRouter) {
        throw new NotFoundError(
          `Routeur MikroTik introuvable avec l'identifiant "${effectiveRouterId}"`
        );
      }

      if (!isRouterAssociatedWithZone(explicitRouter)) {
        throw new BadRequestError(
          `Refus de synchronisation : le routeur "${explicitRouter.name}" (${explicitRouter.id}) n'est pas associé à la zone Wi-Fi "${pos.zoneId}" du point de vente "${pos.name}"`
        );
      }

      if (explicitRouter.status === 'maintenance') {
        throw new ConflictError(
          `Le routeur "${explicitRouter.name}" (${explicitRouter.id}) est en maintenance et ne peut pas recevoir de provisionnement`
        );
      }

      return { router: explicitRouter, pos, zone };
    }

    const allRouters = await this.routerRepo.findAll(1000);
    const candidateMap = new Map<string, RouterEntity>();
    for (const r of allRouters) {
      if (isRouterAssociatedWithZone(r)) {
        candidateMap.set(r.id, r);
      }
    }

    if (zone && Array.isArray(zone.routerIds)) {
      for (const rId of zone.routerIds) {
        if (!candidateMap.has(rId)) {
          const found = await this.routerRepo.findById(rId);
          if (found) {
            candidateMap.set(found.id, found);
          }
        }
      }
    }

    const eligibleRouters = Array.from(candidateMap.values()).filter(
      (r) => isRouterAssociatedWithZone(r) && r.status !== 'maintenance' && r.status !== 'archived'
    );

    if (eligibleRouters.length === 0) {
      throw new BadRequestError(
        `Aucun routeur MikroTik éligible n'est associé à la zone Wi-Fi "${pos.zoneId}" du point de vente "${pos.name}"`
      );
    }

    const statusPriority: Record<RouterStatus, number> = {
      online: 0,
      offline: 1,
      unreachable: 2,
      maintenance: 3,
      archived: 4,
    };

    // Sticky preference : si des tickets du lot ont déjà été ciblés ou provisionnés sur un routeur
    // de la zone, conserver ce routeur pour éviter d'éparpiller le lot sur reprise automatique
    const existingRouterIds = new Set<string>();
    if (!requestedRouterId) {
      const batchTickets = await this.ticketRepo.findByBatchId(
        batch.id,
        Math.max(batch.quantity || 1000, 1000)
      );
      for (const t of batchTickets) {
        if (t.provisionedRouterId) existingRouterIds.add(t.provisionedRouterId);
        else if (t.targetRouterId) existingRouterIds.add(t.targetRouterId);
      }
    }

    eligibleRouters.sort((a, b) => {
      const aUsed = existingRouterIds.has(a.id);
      const bUsed = existingRouterIds.has(b.id);
      if (aUsed && !bUsed) return -1;
      if (!aUsed && bUsed) return 1;

      const prioDiff = (statusPriority[a.status] ?? 9) - (statusPriority[b.status] ?? 9);
      if (prioDiff !== 0) return prioDiff;

      if (zone && Array.isArray(zone.routerIds)) {
        const idxA = zone.routerIds.indexOf(a.id);
        const idxB = zone.routerIds.indexOf(b.id);
        if (idxA !== -1 && idxB !== -1 && idxA !== idxB) {
          return idxA - idxB;
        }
      }

      return a.id.localeCompare(b.id);
    });

    return { router: eligibleRouters[0], pos, zone };
  }

  /**
   * Synchronise de manière idempotente et reprenable les tickets d'un lot avec son routeur MikroTik cible.
   * Règles strictes (Mission 04.6-D) :
   * 1. Révocations prioritaires : tous les tickets en 'pending_disable' sont traités AVANT toute création.
   * 2. Synchronisation du profil Hotspot s'il est absent sur le routeur.
   * 3. Idempotence de création : vérification préalable via listHotspotUsers() :
   *    - Si l'utilisateur existe avec des attributs compatibles -> marqué 'synced' sans recréation (0 doublon).
   *    - Si l'utilisateur existe avec des attributs incompatibles -> marqué 'sync_error' (conflit explicite).
   *    - Si absent -> créé via createHotspotUser() et marqué 'synced' uniquement après confirmation.
   * 4. En cas de coupure réseau en cours de lot (ex: au 30e ticket sur 100), les 30 premiers restent 'synced',
   *    l'erreur est tracée et les suivants demeurent reprenables lors du retour en ligne du routeur.
   */
  async synchronizeBatchTickets(
    batchId: string,
    context: ExecutionContext,
    options?: SynchronizeBatchTicketsInput
  ): Promise<BatchTicketSyncReport> {
    this.requireSystemOrSuperAdmin(context);
    const validatedOptions = synchronizeBatchTicketsSchema.parse(options);

    if (!this.isNetworkSyncConfigured()) {
      throw new ServiceUnavailableError(
        'Le service de synchronisation réseau MikroTik n\'est pas configuré'
      );
    }

    const batch = await this.batchRepo.findById(batchId);
    if (!batch) {
      throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
    }

    if (batch.status === 'draft' || batch.status === 'cancelled') {
      throw new BadRequestError(
        `Impossible de synchroniser les tickets d'un lot au statut "${batch.status}"`
      );
    }

    // P-03 : Réservation du verrou d'exclusivité d'exécution pour la synchronisation du lot
    const isSyncLocked = await this.uniqueLockRepo.acquireLock(
      'batch_sync',
      batch.id,
      context.actorId
    );
    if (!isSyncLocked) {
      throw new ConflictError(
        `Une opération de synchronisation MikroTik est déjà en cours pour le lot "${batch.id}"`
      );
    }

    try {
      const { router, pos } = await this.resolveTargetRouterForBatch(
        batch,
        validatedOptions?.targetRouterId ?? null
      );
      // Forfait importé de Mikhmon : profil jamais touché, tickets au format Mikhmon (étiquette = point de vente)
      const fromMikhmon = batch.planSnapshot.importSource === 'mikhmon';

      const { client, decryptedCredentials } = this.getClientForRouter(router);

      const allTickets = await this.ticketRepo.findByBatchId(
        batch.id,
        Math.max(batch.quantity || 1000, 1000)
      );

      // 1. Sélection prioritaire des tickets à désactiver ('pending_disable')
      const ticketsToDisable = allTickets.filter(
        (t) =>
          t.syncStatus === 'pending_disable' ||
          (t.status === 'disabled' && t.syncStatus !== 'disabled_on_router')
      );

      // 2. Sélection des tickets à créer ou reprendre ('pending_create' ou 'sync_error', non désactivés)
      const ticketsToCreate = allTickets.filter(
        (t) =>
          t.status !== 'disabled' &&
          (!t.syncStatus || t.syncStatus === 'pending_create' || t.syncStatus === 'sync_error')
      );

      const operationsExecuted: TicketSyncAttemptRecord[] = [];
      const errors: BatchTicketSyncErrorItem[] = [];
      let profileSynced = false;
      let routerConnectivityAborted = false;
      let atLeastOneRouterCallSucceeded = false;

      const recordRouterConnectivityFailureStatus = async (
        err: unknown,
        rId: string = router.id
      ): Promise<void> => {
        if (!this.routerRepo) return;
        const failureStatus: RouterStatus =
          err instanceof MikrotikUnreachableError || err instanceof MikrotikTimeoutError
            ? 'unreachable'
            : 'offline';
        await this.routerRepo.update(rId, { status: failureStatus });
      };

      // Une seule session RouterOS pour tout le lot : à travers le tunnel (Starlink), ouvrir une session
      // par ticket coûtait plusieurs allers-retours chacun (≈ 4 s par ticket, 8 min pour 120 tickets).
      await (client.withSharedSession ? client.withSharedSession.bind(client) : <T>(fn: () => Promise<T>) => fn())(async () => {
      // -------------------------------------------------------------------------
      // ÉTAPE 1 (PRIORITÉ ABSOLUE) : RÉVOCATION DES TICKETS RETOURNÉS (pending_disable)
      // -------------------------------------------------------------------------
      for (const ticket of ticketsToDisable) {
        const attemptNum = (ticket.syncAttempts || 0) + 1;
        const attemptedAt = new Date();

        // P-02 : Révocation adressée au routeur hébergeant réellement le compte (provisionedRouterId)
        let targetClient = client;
        let targetRouterEntity = router;
        let targetDecryptedCreds = decryptedCredentials;

        if (
          ticket.provisionedRouterId &&
          ticket.provisionedRouterId !== router.id &&
          this.routerRepo
        ) {
          const ownerRouter = await this.routerRepo.findById(ticket.provisionedRouterId);
          if (ownerRouter) {
            targetRouterEntity = ownerRouter;
            const ownerSetup = this.getClientForRouter(ownerRouter);
            targetClient = ownerSetup.client;
            targetDecryptedCreds = ownerSetup.decryptedCredentials;
          }
        }

        try {
          try {
            await targetClient.disableHotspotUser(ticket.code);
          } catch (disableErr: any) {
            // Si le routeur cible est joignable mais confirme l'absence du compte ("no such item"),
            // l'utilisateur est confirmé inactif/absent sur le routeur portant le compte
            if (
              disableErr instanceof MikrotikCommandRejectedError &&
              typeof disableErr.message === 'string' &&
              disableErr.message.includes('no such item')
            ) {
              // Confirmé absent sur le routeur cible
            } else {
              throw disableErr;
            }
          }

          atLeastOneRouterCallSucceeded = true;
          const attemptRecord: TicketSyncAttemptRecord = {
            attemptId: generateEntityId('SYNC'),
            routerId: targetRouterEntity.id,
            ticketId: ticket.id,
            operation: 'disable_user',
            attemptedAt,
            status: 'success',
            attemptNumber: attemptNum,
            errorCode: null,
            errorMessage: null,
          };

          // P-07 : Dissociation de l'appel MikroTik (réussi) et de la persistance Firestore
          try {
            await this.ticketRepo.update(ticket.id, {
              syncStatus: 'disabled_on_router',
              targetRouterId: ticket.targetRouterId ?? targetRouterEntity.id,
              lastSyncedAt: attemptedAt,
              syncAttempts: attemptNum,
              lastSyncError: null,
              syncHistory: this.appendSyncHistory(ticket.syncHistory, attemptRecord),
            });

            operationsExecuted.push(attemptRecord);
          } catch (persistErr: any) {
            const persistMsg = `Échec de persistance Firestore après désactivation MikroTik : ${persistErr?.message || 'Erreur base de données'}`;
            const failedRecord: TicketSyncAttemptRecord = {
              ...attemptRecord,
              status: 'failed',
              errorCode: 'PERSISTENCE_ERROR',
              errorMessage: persistMsg,
            };
            operationsExecuted.push(failedRecord);
            errors.push({
              ticketId: ticket.id,
              ticketCode: ticket.code,
              routerId: targetRouterEntity.id,
              operation: 'disable_user',
              errorCode: 'PERSISTENCE_ERROR',
              errorMessage: persistMsg,
            });
            try {
              await this.ticketRepo.update(ticket.id, {
                syncStatus: 'pending_disable',
                syncAttempts: attemptNum,
                lastSyncError: persistMsg,
                syncHistory: this.appendSyncHistory(ticket.syncHistory, failedRecord),
              });
            } catch (_) { }
          }
        } catch (err: any) {
          const safeMsg = this.sanitizeSyncErrorMessage(
            err?.message || 'Échec de désactivation MikroTik',
            [
              targetDecryptedCreds.password,
              targetDecryptedCreds.username,
              targetRouterEntity.credentialsEncrypted,
              ticket.password,
            ]
          );
          const errorCode = err?.errorCode || err?.mikrotikCode || 'MIKROTIK_SYNC_ERROR';

          const attemptRecord: TicketSyncAttemptRecord = {
            attemptId: generateEntityId('SYNC'),
            routerId: targetRouterEntity.id,
            ticketId: ticket.id,
            operation: 'disable_user',
            attemptedAt,
            status: 'failed',
            attemptNumber: attemptNum,
            errorCode,
            errorMessage: safeMsg,
          };

          await this.ticketRepo.update(ticket.id, {
            syncStatus: 'pending_disable',
            targetRouterId: ticket.targetRouterId ?? targetRouterEntity.id,
            syncAttempts: attemptNum,
            lastSyncError: safeMsg,
            syncHistory: this.appendSyncHistory(ticket.syncHistory, attemptRecord),
          });

          operationsExecuted.push(attemptRecord);
          errors.push({
            ticketId: ticket.id,
            ticketCode: ticket.code,
            routerId: targetRouterEntity.id,
            operation: 'disable_user',
            errorCode,
            errorMessage: safeMsg,
          });

          if (this.isConnectivityOrAuthFailure(err)) {
            await recordRouterConnectivityFailureStatus(err, targetRouterEntity.id);
            if (targetRouterEntity.id === router.id) {
              routerConnectivityAborted = true;
              break;
            }
          }
        }
      }

      // -------------------------------------------------------------------------
      // ÉTAPE 2 & 3 : SYNCHRONISATION DU PROFIL ET PROVISIONNEMENT DES TICKETS
      // -------------------------------------------------------------------------
      if (!routerConnectivityAborted && ticketsToCreate.length > 0) {
        let existingUsersByName = new Map<string, MikrotikHotspotUser>();

        try {
          // 2.a. Vérification et création automatique du profil Hotspot s'il est absent
          const existingProfiles = await client.listHotspotProfiles();
          atLeastOneRouterCallSucceeded = true;

          const targetProfileName = batch.planSnapshot.mikrotikProfile;
          const existingProfile = existingProfiles.find(
            (p: MikrotikHotspotProfile) => p.name === targetProfileName
          );

          if (fromMikhmon) {
            if (!existingProfile) {
              const missingErr: any = new Error(
                `Le profil Mikhmon « ${targetProfileName} » n'existe plus sur le routeur "${router.name}" : réimportez les forfaits Mikhmon de ce routeur.`
              );
              missingErr.errorCode = 'MIKROTIK_PROFILE_INCOMPATIBLE';
              throw missingErr;
            }
          } else if (existingProfile) {
            const expectedRate = (batch.planSnapshot.rateLimit || '').trim();
            const currentRate = (existingProfile.rateLimit || '').trim();
            const expectedShared = batch.planSnapshot.sharedUsers ?? 1;
            const currentShared = existingProfile.sharedUsers ?? 1;
            const rateConflict =
              Boolean(currentRate) && Boolean(expectedRate) && currentRate !== expectedRate;
            const sharedConflict =
              existingProfile.sharedUsers !== undefined && currentShared !== expectedShared;

            if (rateConflict || sharedConflict) {
              const incompatErr: any = new Error(
                `Conflit de profil Hotspot RouterOS "${targetProfileName}" sur le routeur "${router.name}" (${router.id}) : paramètres du routeur (${currentRate || 'sans limite'}, shared-users=${currentShared}) incompatibles avec le forfait du lot (${expectedRate}, shared-users=${expectedShared})`
              );
              incompatErr.errorCode = 'MIKROTIK_PROFILE_INCOMPATIBLE';
              throw incompatErr;
            }
          } else {
            await client.createHotspotProfile({
              name: targetProfileName,
              sharedUsers: batch.planSnapshot.sharedUsers ?? 1,
              rateLimit: batch.planSnapshot.rateLimit,
              ...planProfileRouterSettings(batch.planSnapshot),
            });
          }
          if (existingProfile && !fromMikhmon) {
            await this.syncProfileValidity(
              client,
              targetProfileName,
              existingProfile,
              batch.planSnapshot
            );
          }
          profileSynced = true;

          // 2.b. Lecture des utilisateurs existants sur le routeur pour garantir l'idempotence (0 doublon)
          const existingUsers = await client.listHotspotUsers();
          existingUsersByName = new Map(existingUsers.map((u: MikrotikHotspotUser) => [u.name, u]));
        } catch (initErr: any) {
          // Si le routeur est indisponible dès la lecture du profil ou des utilisateurs,
          // enregistrer la trace sur le premier ticket en attente et interrompre proprement la passe
          const firstTicket = ticketsToCreate[0];
          const attemptNum = (firstTicket.syncAttempts || 0) + 1;
          const attemptedAt = new Date();
          const safeMsg = this.sanitizeSyncErrorMessage(
            initErr?.message || 'Échec d\'initialisation de la synchronisation MikroTik',
            [
              decryptedCredentials.password,
              decryptedCredentials.username,
              router.credentialsEncrypted,
              firstTicket.password,
            ]
          );
          const errorCode = initErr?.errorCode || initErr?.mikrotikCode || 'MIKROTIK_SYNC_ERROR';

          const attemptRecord: TicketSyncAttemptRecord = {
            attemptId: generateEntityId('SYNC'),
            routerId: router.id,
            ticketId: firstTicket.id,
            operation: 'sync_profile',
            attemptedAt,
            status: 'failed',
            attemptNumber: attemptNum,
            errorCode,
            errorMessage: safeMsg,
          };

          await this.ticketRepo.update(firstTicket.id, {
            syncStatus: 'sync_error',
            targetRouterId: router.id,
            syncAttempts: attemptNum,
            lastSyncError: safeMsg,
            syncHistory: this.appendSyncHistory(firstTicket.syncHistory, attemptRecord),
          });

          operationsExecuted.push(attemptRecord);
          errors.push({
            ticketId: firstTicket.id,
            ticketCode: firstTicket.code,
            routerId: router.id,
            operation: 'sync_profile',
            errorCode,
            errorMessage: safeMsg,
          });

          routerConnectivityAborted = true;
          await recordRouterConnectivityFailureStatus(initErr, router.id);
        }

        // 3. Provisionnement unitaire avec contrôle d'idempotence, contrôles anti-course et reprise sur coupure
        if (!routerConnectivityAborted) {
          for (const ticket of ticketsToCreate) {
            // P-01 : Relecture fraîche de l'état du ticket avant toute création
            const freshBefore = (await this.ticketRepo.findById(ticket.id)) || ticket;
            if (
              freshBefore.status === 'disabled' ||
              freshBefore.syncStatus === 'pending_disable' ||
              freshBefore.syncStatus === 'disabled_on_router'
            ) {
              // Le ticket a été retourné avant cette passe de création : ne JAMAIS créer sur MikroTik !
              if (existingUsersByName.has(ticket.code)) {
                try {
                  await client.disableHotspotUser(ticket.code);
                  await this.ticketRepo.update(ticket.id, {
                    syncStatus: 'disabled_on_router',
                    provisionedRouterId: router.id,
                    targetRouterId: router.id,
                    lastSyncedAt: new Date(),
                  });
                } catch (_) {
                  // Reste en pending_disable si échec de désactivation
                }
              } else {
                // Confirmé absent du routeur
                await this.ticketRepo.update(ticket.id, {
                  syncStatus: 'disabled_on_router',
                  lastSyncedAt: new Date(),
                });
              }
              continue;
            }

            const attemptNum = (freshBefore.syncAttempts || 0) + 1;
            const attemptedAt = new Date();
            const existingUser = existingUsersByName.get(ticket.code);

            // Cas A : Un utilisateur portant déjà ce code existe sur le routeur
            if (existingUser) {
              const compatibility = this.isExistingMikrotikUserCompatible(
                existingUser,
                freshBefore,
                batch
              );

              if (compatibility.compatible) {
                // Utilisateur déjà créé de façon compatible lors d'une passe précédente :
                // ne jamais le recréer, confirmer directement son état 'synced'
                const attemptRecord: TicketSyncAttemptRecord = {
                  attemptId: generateEntityId('SYNC'),
                  routerId: router.id,
                  ticketId: ticket.id,
                  operation: 'create_user',
                  attemptedAt,
                  status: 'success',
                  attemptNumber: attemptNum,
                  errorCode: null,
                  errorMessage: null,
                };

                // P-07 : Dissociation de la vérification MikroTik et de la persistance Firestore
                try {
                  await this.ticketRepo.update(ticket.id, {
                    syncStatus: 'synced',
                    targetRouterId: router.id,
                    provisionedRouterId: router.id,
                    lastSyncedAt: attemptedAt,
                    syncAttempts: attemptNum,
                    lastSyncError: null,
                    syncHistory: this.appendSyncHistory(freshBefore.syncHistory, attemptRecord),
                  });

                  operationsExecuted.push(attemptRecord);
                  continue;
                } catch (persistErr: any) {
                  const persistMsg = `Échec de persistance Firestore pour ticket déjà présent : ${persistErr?.message || 'Erreur base de données'}`;
                  const failedRecord: TicketSyncAttemptRecord = {
                    ...attemptRecord,
                    status: 'failed',
                    errorCode: 'PERSISTENCE_ERROR',
                    errorMessage: persistMsg,
                  };
                  operationsExecuted.push(failedRecord);
                  errors.push({
                    ticketId: ticket.id,
                    ticketCode: ticket.code,
                    routerId: router.id,
                    operation: 'create_user',
                    errorCode: 'PERSISTENCE_ERROR',
                    errorMessage: persistMsg,
                  });
                  try {
                    await this.ticketRepo.update(ticket.id, {
                      syncStatus: 'sync_error',
                      syncAttempts: attemptNum,
                      lastSyncError: persistMsg,
                      syncHistory: this.appendSyncHistory(freshBefore.syncHistory, failedRecord),
                    });
                  } catch (_) { }
                  continue;
                }
              } else {
                // Conflit d'utilisateur existant avec des attributs incompatibles :
                // marquer en 'sync_error' sans écraser ni considérer comme synchronisé
                const safeConflictMsg = this.sanitizeSyncErrorMessage(
                  compatibility.reason || 'Conflit d\'utilisateur Hotspot incompatible',
                  [
                    decryptedCredentials.password,
                    decryptedCredentials.username,
                    router.credentialsEncrypted,
                    ticket.password,
                  ]
                );

                const attemptRecord: TicketSyncAttemptRecord = {
                  attemptId: generateEntityId('SYNC'),
                  routerId: router.id,
                  ticketId: ticket.id,
                  operation: 'create_user',
                  attemptedAt,
                  status: 'failed',
                  attemptNumber: attemptNum,
                  errorCode: 'MIKROTIK_USER_CONFLICT',
                  errorMessage: safeConflictMsg,
                };

                await this.ticketRepo.update(ticket.id, {
                  syncStatus: 'sync_error',
                  targetRouterId: router.id,
                  syncAttempts: attemptNum,
                  lastSyncError: safeConflictMsg,
                  syncHistory: this.appendSyncHistory(freshBefore.syncHistory, attemptRecord),
                });

                operationsExecuted.push(attemptRecord);
                errors.push({
                  ticketId: ticket.id,
                  ticketCode: ticket.code,
                  routerId: router.id,
                  operation: 'create_user',
                  errorCode: 'MIKROTIK_USER_CONFLICT',
                  errorMessage: safeConflictMsg,
                });
                continue;
              }
            }

            // Cas B : L'utilisateur n'existe pas encore sur le routeur -> création via IMikrotikClient
            // P-02 : Sécurité migration multi-routeurs : si le ticket était déjà provisionné sur un autre routeur
            if (
              freshBefore.provisionedRouterId &&
              freshBefore.provisionedRouterId !== router.id &&
              this.routerRepo
            ) {
              const oldRouter = await this.routerRepo.findById(freshBefore.provisionedRouterId);
              if (oldRouter) {
                const oldCli = this.getClientForRouter(oldRouter).client;
                try {
                  await oldCli.disableHotspotUser(ticket.code);
                } catch (oldErr: any) {
                  if (!oldErr?.message?.includes('no such item')) {
                    throw new ConflictError(
                      `Impossible de migrer le ticket "${ticket.code}" : l'ancien routeur "${freshBefore.provisionedRouterId}" est inaccessible`
                    );
                  }
                }
              }
            }

            let createdUser: MikrotikHotspotUser;
            try {
              createdUser = await client.createHotspotUser({
                name: ticket.code,
                password: ticket.password,
                profile: ticket.planSnapshot.mikrotikProfile,
                limitUptime: this.formatMikrotikLimitUptime(ticket.planSnapshot.durationMinutes),
                limitBytesTotal: ticket.planSnapshot.dataLimitBytes ?? null,
                comment: fromMikhmon
                  ? buildMikhmonVoucherComment(ticket, attemptedAt, pos.name)
                  : this.buildMikrotikTicketComment(ticket, batch),
                disabled: false,
              });
            } catch (createErr: any) {
              const safeMsg = this.sanitizeSyncErrorMessage(
                createErr?.message || 'Échec de création d\'utilisateur Hotspot MikroTik',
                [
                  decryptedCredentials.password,
                  decryptedCredentials.username,
                  router.credentialsEncrypted,
                  ticket.password,
                ]
              );
              const errorCode =
                createErr?.errorCode || createErr?.mikrotikCode || 'MIKROTIK_SYNC_ERROR';

              const attemptRecord: TicketSyncAttemptRecord = {
                attemptId: generateEntityId('SYNC'),
                routerId: router.id,
                ticketId: ticket.id,
                operation: 'create_user',
                attemptedAt,
                status: 'failed',
                attemptNumber: attemptNum,
                errorCode,
                errorMessage: safeMsg,
              };

              await this.ticketRepo.update(ticket.id, {
                syncStatus: 'sync_error',
                targetRouterId: router.id,
                syncAttempts: attemptNum,
                lastSyncError: safeMsg,
                syncHistory: this.appendSyncHistory(freshBefore.syncHistory, attemptRecord),
              });

              operationsExecuted.push(attemptRecord);
              errors.push({
                ticketId: ticket.id,
                ticketCode: ticket.code,
                routerId: router.id,
                operation: 'create_user',
                errorCode,
                errorMessage: safeMsg,
              });

              if (this.isConnectivityOrAuthFailure(createErr)) {
                routerConnectivityAborted = true;
                await recordRouterConnectivityFailureStatus(createErr, router.id);
                break;
              }
              continue;
            }

            // Appel MikroTik createHotspotUser réussi
            atLeastOneRouterCallSucceeded = true;
            existingUsersByName.set(createdUser.name, createdUser);

            // P-01 : Contrôle post-création : le ticket a-t-il été retourné PENDANT l'appel createHotspotUser ?
            const freshAfterCreate = (await this.ticketRepo.findById(ticket.id)) || ticket;
            if (
              freshAfterCreate.status === 'disabled' ||
              freshAfterCreate.syncStatus === 'pending_disable' ||
              freshAfterCreate.syncStatus === 'disabled_on_router'
            ) {
              // Règle absolue P-01 : Le ticket a été retourné en vol pendant la création !
              // Ne JAMAIS écraser avec 'synced' : révocation immédiate sur le routeur qui vient de créer le compte.
              const revokeAttemptNum = (freshAfterCreate.syncAttempts || 0) + 1;
              const revokeAttemptedAt = new Date();

              try {
                await client.disableHotspotUser(ticket.code);
                const revokeRecord: TicketSyncAttemptRecord = {
                  attemptId: generateEntityId('SYNC'),
                  routerId: router.id,
                  ticketId: ticket.id,
                  operation: 'disable_user',
                  attemptedAt,
                  status: 'success',
                  attemptNumber: revokeAttemptNum,
                  errorCode: null,
                  errorMessage: null,
                };

                try {
                  await this.ticketRepo.update(ticket.id, {
                    status: 'disabled',
                    syncStatus: 'disabled_on_router',
                    provisionedRouterId: router.id,
                    targetRouterId: router.id,
                    lastSyncedAt: revokeAttemptedAt,
                    syncAttempts: revokeAttemptNum,
                    lastSyncError: null,
                    syncHistory: this.appendSyncHistory(freshAfterCreate.syncHistory, revokeRecord),
                  });
                  operationsExecuted.push(revokeRecord);
                } catch (persistErr: any) {
                  const persistMsg = `Échec de persistance Firestore après révocation en vol : ${persistErr?.message || 'Erreur base de données'}`;
                  const failedRecord: TicketSyncAttemptRecord = {
                    ...revokeRecord,
                    status: 'failed',
                    errorCode: 'PERSISTENCE_ERROR',
                    errorMessage: persistMsg,
                  };
                  operationsExecuted.push(failedRecord);
                  errors.push({
                    ticketId: ticket.id,
                    ticketCode: ticket.code,
                    routerId: router.id,
                    operation: 'disable_user',
                    errorCode: 'PERSISTENCE_ERROR',
                    errorMessage: persistMsg,
                  });
                }
              } catch (revokeErr: any) {
                const safeRevokeMsg = this.sanitizeSyncErrorMessage(
                  revokeErr?.message || 'Échec de révocation immédiate après retour en vol',
                  [
                    decryptedCredentials.password,
                    decryptedCredentials.username,
                    router.credentialsEncrypted,
                    ticket.password,
                  ]
                );
                const revokeErrorCode =
                  revokeErr?.errorCode || revokeErr?.mikrotikCode || 'MIKROTIK_SYNC_ERROR';

                const revokeRecord: TicketSyncAttemptRecord = {
                  attemptId: generateEntityId('SYNC'),
                  routerId: router.id,
                  ticketId: ticket.id,
                  operation: 'disable_user',
                  attemptedAt,
                  status: 'failed',
                  attemptNumber: revokeAttemptNum,
                  errorCode: revokeErrorCode,
                  errorMessage: safeRevokeMsg,
                };

                await this.ticketRepo.update(ticket.id, {
                  status: 'disabled',
                  syncStatus: 'pending_disable',
                  provisionedRouterId: router.id,
                  targetRouterId: router.id,
                  syncAttempts: revokeAttemptNum,
                  lastSyncError: safeRevokeMsg,
                  syncHistory: this.appendSyncHistory(freshAfterCreate.syncHistory, revokeRecord),
                });

                operationsExecuted.push(revokeRecord);
                errors.push({
                  ticketId: ticket.id,
                  ticketCode: ticket.code,
                  routerId: router.id,
                  operation: 'disable_user',
                  errorCode: revokeErrorCode,
                  errorMessage: safeRevokeMsg,
                });
              }

              continue;
            }

            // Pas de retour en vol : persistance nominale 'synced'
            const attemptRecord: TicketSyncAttemptRecord = {
              attemptId: generateEntityId('SYNC'),
              routerId: router.id,
              ticketId: ticket.id,
              operation: 'create_user',
              attemptedAt,
              status: 'success',
              attemptNumber: attemptNum,
              errorCode: null,
              errorMessage: null,
            };

            // P-07 : Dissociation de l'appel MikroTik (réussi) et de l'enregistrement Firestore
            try {
              await this.ticketRepo.update(ticket.id, {
                syncStatus: 'synced',
                targetRouterId: router.id,
                provisionedRouterId: router.id,
                lastSyncedAt: attemptedAt,
                syncAttempts: attemptNum,
                lastSyncError: null,
                syncHistory: this.appendSyncHistory(freshAfterCreate.syncHistory, attemptRecord),
              });

              operationsExecuted.push(attemptRecord);
            } catch (persistErr: any) {
              // P-07 : Si MikroTik a réussi mais que Firestore échoue :
              // - qualifier l'erreur en PERSISTENCE_ERROR
              // - ne pas marquer le ticket comme 'synced'
              // - ne pas attribuer l'erreur au routeur (qui fonctionne correctement)
              // - permettre une reprise ultérieure sans créer de doublon
              const persistMsg = `Échec d'enregistrement Firestore après création MikroTik réussie : ${persistErr?.message || 'Erreur base de données'}`;
              const failedRecord: TicketSyncAttemptRecord = {
                ...attemptRecord,
                status: 'failed',
                errorCode: 'PERSISTENCE_ERROR',
                errorMessage: persistMsg,
              };

              operationsExecuted.push(failedRecord);
              errors.push({
                ticketId: ticket.id,
                ticketCode: ticket.code,
                routerId: router.id,
                operation: 'create_user',
                errorCode: 'PERSISTENCE_ERROR',
                errorMessage: persistMsg,
              });

              try {
                await this.ticketRepo.update(ticket.id, {
                  syncStatus: 'sync_error',
                  targetRouterId: router.id,
                  provisionedRouterId: router.id,
                  syncAttempts: attemptNum,
                  lastSyncError: persistMsg,
                  syncHistory: this.appendSyncHistory(freshAfterCreate.syncHistory, failedRecord),
                });
              } catch (_) { }
            }
          }
        }
      }

      });

      if (!routerConnectivityAborted && atLeastOneRouterCallSucceeded && this.routerRepo) {
        await this.routerRepo.update(router.id, {
          status: 'online',
          lastSeenAt: new Date(),
        });
      }

      const refreshedTickets = await this.ticketRepo.findByBatchId(
        batch.id,
        Math.max(batch.quantity || 1000, 1000)
      );

      const syncedCount = refreshedTickets.filter((t) => t.syncStatus === 'synced').length;
      const disabledOnRouterCount = refreshedTickets.filter(
        (t) => t.syncStatus === 'disabled_on_router'
      ).length;
      const pendingCreateCount = refreshedTickets.filter(
        (t) => t.status !== 'disabled' && (!t.syncStatus || t.syncStatus === 'pending_create')
      ).length;
      const pendingDisableCount = refreshedTickets.filter(
        (t) =>
          t.syncStatus === 'pending_disable' ||
          (t.status === 'disabled' && t.syncStatus !== 'disabled_on_router')
      ).length;
      const syncErrorCount = refreshedTickets.filter((t) => t.syncStatus === 'sync_error').length;

      // Mise à jour durable des compteurs de synchronisation sur le lot (Mission 05.12-D)
      try {
        await this.batchRepo.update(batch.id, {
          targetRouterId: router.id,
          syncedTicketsCount: syncedCount,
          pendingTicketsCount: pendingCreateCount,
          errorTicketsCount: syncErrorCount,
          lastSyncedAt: new Date(),
        });
      } catch (_) {
        // Tolérer une erreur non bloquante de mise à jour des métadonnées du lot
      }

      await this.auditLogRepo.createLog({
        action: errors.length > 0 ? 'batch.mikrotik_sync_partial' : 'batch.mikrotik_sync',
        actorId: context.actorId,
        actorRole: context.actorRole,
        targetEntity: 'ticket_batches',
        targetId: batch.id,
        changes: {
          after: {
            routerId: router.id,
            profileSynced,
            totalTickets: refreshedTickets.length,
            syncedCount,
            disabledOnRouterCount,
            pendingCreateCount,
            pendingDisableCount,
            syncErrorCount,
            errorCount: errors.length,
          },
        },
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });

      return {
        batchId: batch.id,
        batchNumber: batch.batchNumber,
        routerId: router.id,
        profileSynced,
        totalTickets: refreshedTickets.length,
        syncedCount,
        disabledOnRouterCount,
        pendingCreateCount,
        pendingDisableCount,
        syncErrorCount,
        operationsExecuted,
        errors,
      };
    } finally {
      try {
        await this.uniqueLockRepo.releaseLock('batch_sync', batch.id);
      } catch (_) {
        // Ignorer les erreurs de libération de verrou
      }
    }
  }

  /**
   * Révoque sur le routeur MikroTik les tickets qui viennent d'être retournés (status: 'disabled', syncStatus: 'pending_disable').
   * Exécuté HORS transaction Firestore afin de ne jamais bloquer ou annuler le retour commercial
   * en cas d'indisponibilité temporaire du routeur.
   */
  async revokeReturnedTicketsOnRouter(
    batchId: string,
    returnedTicketIds: string[],
    _context: ExecutionContext,
    options: { removeFromRouter?: boolean } = {}
  ): Promise<void> {
    if (!this.isNetworkSyncConfigured() || returnedTicketIds.length === 0) {
      return;
    }

    const batch = await this.batchRepo.findById(batchId);
    if (!batch) return;

    let defaultRouter: RouterEntity | null = null;
    try {
      const resolved = await this.resolveTargetRouterForBatch(batch);
      defaultRouter = resolved.router;
    } catch (_) {
      // Ignorer si aucun routeur par défaut n'est disponible
    }

    const clientsByRouterId = new Map<
      string,
      { client: IMikrotikClient; router: RouterEntity; decryptedCredentials: RouterCredentialsPayload }
    >();

    const getClientForRouterId = async (
      routerId: string
    ): Promise<{
      client: IMikrotikClient;
      router: RouterEntity;
      decryptedCredentials: RouterCredentialsPayload;
    } | null> => {
      if (clientsByRouterId.has(routerId)) {
        return clientsByRouterId.get(routerId)!;
      }
      if (!this.routerRepo) return null;
      const r = await this.routerRepo.findById(routerId);
      if (!r) return null;
      const res = { ...this.getClientForRouter(r), router: r };
      clientsByRouterId.set(routerId, res);
      return res;
    };

    if (defaultRouter) {
      clientsByRouterId.set(defaultRouter.id, {
        ...this.getClientForRouter(defaultRouter),
        router: defaultRouter,
      });
    }

    // P-05 : Si un routeur subit un échec réseau persistant, cesser de le solliciter
    // pour éviter les timeouts en cascade pendant le traitement de la série de tickets
    const failedRouters = new Set<string>();

    for (const ticketId of returnedTicketIds) {
      const ticket = await this.ticketRepo.findById(ticketId);
      if (!ticket || ticket.syncStatus === 'disabled_on_router') continue;

      const attemptNum = (ticket.syncAttempts || 0) + 1;
      const attemptedAt = new Date();

      // P-02 : Ciblage strict du routeur qui porte le compte
      let targetRouterInfo: {
        client: IMikrotikClient;
        router: RouterEntity;
        decryptedCredentials: RouterCredentialsPayload;
      } | null = null;

      if (ticket.provisionedRouterId) {
        targetRouterInfo = await getClientForRouterId(ticket.provisionedRouterId);
      } else if (ticket.targetRouterId) {
        targetRouterInfo = await getClientForRouterId(ticket.targetRouterId);
      } else if (defaultRouter) {
        targetRouterInfo = clientsByRouterId.get(defaultRouter.id) || null;
      }

      if (!targetRouterInfo) {
        // Routeur introuvable : laisser en pending_disable
        continue;
      }

      const { client: routerClient, router: activeRouter, decryptedCredentials } = targetRouterInfo;

      // P-05 : Si ce routeur a déjà échoué dans la passe courante, ne pas le resolliciter
      if (failedRouters.has(activeRouter.id)) {
        const safeMsg = `Routeur MikroTik "${activeRouter.name}" (${activeRouter.id}) en échec persistant, tentative de révocation différée`;
        const attemptRecord: TicketSyncAttemptRecord = {
          attemptId: generateEntityId('SYNC'),
          routerId: activeRouter.id,
          ticketId: ticket.id,
          operation: 'disable_user',
          attemptedAt,
          status: 'failed',
          attemptNumber: attemptNum,
          errorCode: 'MIKROTIK_UNREACHABLE',
          errorMessage: safeMsg,
        };

        await this.ticketRepo.update(ticket.id, {
          syncStatus: 'pending_disable',
          targetRouterId: ticket.targetRouterId ?? activeRouter.id,
          syncAttempts: attemptNum,
          lastSyncError: safeMsg,
          syncHistory: this.appendSyncHistory(ticket.syncHistory, attemptRecord),
        });
        continue;
      }

      try {
        try {
          // Lot supprimé : le compte est effacé du routeur ; ticket retourné : il est seulement désactivé
          if (options.removeFromRouter) {
            await routerClient.removeHotspotUser(ticket.code);
          } else {
            await routerClient.disableHotspotUser(ticket.code);
          }
        } catch (disableErr: any) {
          if (
            disableErr instanceof MikrotikCommandRejectedError &&
            typeof disableErr.message === 'string' &&
            disableErr.message.includes('no such item')
          ) {
            // Confirmé absent sur le routeur cible
          } else {
            throw disableErr;
          }
        }

        const attemptRecord: TicketSyncAttemptRecord = {
          attemptId: generateEntityId('SYNC'),
          routerId: activeRouter.id,
          ticketId: ticket.id,
          operation: 'disable_user',
          attemptedAt,
          status: 'success',
          attemptNumber: attemptNum,
          errorCode: null,
          errorMessage: null,
        };

        await this.ticketRepo.update(ticket.id, {
          syncStatus: 'disabled_on_router',
          targetRouterId: ticket.targetRouterId ?? activeRouter.id,
          lastSyncedAt: attemptedAt,
          syncAttempts: attemptNum,
          lastSyncError: null,
          syncHistory: this.appendSyncHistory(ticket.syncHistory, attemptRecord),
        });
      } catch (err: any) {
        if (this.isConnectivityOrAuthFailure(err)) {
          failedRouters.add(activeRouter.id);
        }

        const safeMsg = this.sanitizeSyncErrorMessage(
          err?.message || 'Routeur MikroTik indisponible lors de la révocation du ticket retourné',
          [
            decryptedCredentials.password,
            decryptedCredentials.username,
            activeRouter.credentialsEncrypted,
            ticket.password,
          ]
        );
        const errorCode = err?.errorCode || err?.mikrotikCode || 'MIKROTIK_SYNC_ERROR';

        const attemptRecord: TicketSyncAttemptRecord = {
          attemptId: generateEntityId('SYNC'),
          routerId: activeRouter.id,
          ticketId: ticket.id,
          operation: 'disable_user',
          attemptedAt,
          status: 'failed',
          attemptNumber: attemptNum,
          errorCode,
          errorMessage: safeMsg,
        };

        await this.ticketRepo.update(ticket.id, {
          syncStatus: 'pending_disable',
          targetRouterId: ticket.targetRouterId ?? activeRouter.id,
          syncAttempts: attemptNum,
          lastSyncError: safeMsg,
          syncHistory: this.appendSyncHistory(ticket.syncHistory, attemptRecord),
        });

        if (
          this.routerRepo &&
          (err instanceof MikrotikUnreachableError || err instanceof MikrotikTimeoutError)
        ) {
          await this.routerRepo.update(activeRouter.id, { status: 'unreachable' });
        }
      }
    }
  }

  /**
   * Relance manuellement la synchronisation de tous les lots associés aux zones d'un routeur donné (Super Admin).
   * Traite en priorité les lots ayant des désactivations en attente ('pending_disable').
   */
  async synchronizeRouterTickets(
    routerId: string,
    context: ExecutionContext
  ): Promise<RouterTicketSyncReport> {
    this.requireSuperAdmin(context);

    if (!this.isNetworkSyncConfigured()) {
      throw new ServiceUnavailableError(
        'Le service de synchronisation réseau MikroTik n\'est pas configuré'
      );
    }

    const router = await this.routerRepo!.findById(routerId);
    if (!router) {
      throw new NotFoundError(`Routeur MikroTik introuvable avec l'identifiant "${routerId}"`);
    }

    const allBatches = await this.batchRepo.findAll(1000);
    const eligibleBatches: TicketBatchEntity[] = [];

    // P-06 : Cache local des points de vente pour factoriser les lectures utiles
    const posCache = new Map<string, PointOfSaleEntity | null>();
    const getPosCached = async (posId: string): Promise<PointOfSaleEntity | null> => {
      if (posCache.has(posId)) return posCache.get(posId)!;
      const p = await this.posRepo!.findById(posId);
      posCache.set(posId, p);
      return p;
    };

    for (const batch of allBatches) {
      if (batch.status === 'draft' || batch.status === 'cancelled') continue;
      const pos = await getPosCached(batch.pointOfSaleId);
      if (!pos) continue;
      if ((router.zoneIds || []).includes(pos.zoneId)) {
        eligibleBatches.push(batch);
      }
    }

    const batchReports: BatchTicketSyncReport[] = [];
    for (const batch of eligibleBatches) {
      const report = await this.synchronizeBatchTickets(batch.id, context, {
        targetRouterId: router.id,
      });
      batchReports.push(report);
    }

    return {
      routerId: router.id,
      batchesProcessed: batchReports.length,
      syncedCount: batchReports.reduce((sum, r) => sum + r.syncedCount, 0),
      disabledOnRouterCount: batchReports.reduce((sum, r) => sum + r.disabledOnRouterCount, 0),
      pendingCreateCount: batchReports.reduce((sum, r) => sum + r.pendingCreateCount, 0),
      pendingDisableCount: batchReports.reduce((sum, r) => sum + r.pendingDisableCount, 0),
      syncErrorCount: batchReports.reduce((sum, r) => sum + r.syncErrorCount, 0),
      batchReports,
    };
  }

  /**
   * Enregistre de manière atomique et idempotente la première connexion réseau d'un ticket.
   * Règle fondamentale :
   * - Pour un ticket physique ('physical_batch'), la première connexion déclenche la vente physique
   *   automatique unique (SaleEntity 'vendor_batch_cash', paymentId: null) et incrémente les compteurs
   *   du lot d'origine (ticketsSoldKnownCount + 1, ticketsActiveCount + 1).
   * - L'origine commerciale (originPointOfSaleId) est immuable et ne change jamais, même si firstLoginRouterId
   *   désigne un autre routeur du réseau.
   * - Pour un ticket en ligne ('online_direct'), met à jour firstLoginAt, expiresAt et status ('active')
   *   sans créer de seconde vente ni de commission vendeur.
   * - Strictement idempotent face aux doublons, appels concurrents ou rejeux après coupure.
   */
  async recordTicketFirstLogin(
    input: RecordTicketFirstLoginInput,
    context: ExecutionContext
  ): Promise<RecordTicketFirstLoginResult> {
    this.requireSystemOrSuperAdmin(context);
    const validated = recordTicketFirstLoginSchema.parse(input);

    const result = await this.executeTx(async (tx) => {
      // -----------------------------------------------------------------
      // PHASE 1 : LECTURES TRANSACTIONNELLES PRÉALABLES (Reads before writes)
      // -----------------------------------------------------------------
      let ticket: TicketEntity | null = null;
      if (validated.ticketId) {
        ticket = await this.ticketRepo.findById(validated.ticketId, tx);
      } else if (validated.ticketCode) {
        ticket = await this.ticketRepo.findByCode(validated.ticketCode.trim().toUpperCase(), tx);
      }

      if (!ticket) {
        const ref = validated.ticketId || validated.ticketCode;
        throw new NotFoundError(`Ticket introuvable (${ref})`);
      }

      if (
        validated.ticketId &&
        validated.ticketCode &&
        ticket.code.toUpperCase() !== validated.ticketCode.trim().toUpperCase()
      ) {
        throw new BadRequestError(
          `Incohérence d'identification : le ticketId "${validated.ticketId}" ne correspond pas au code "${validated.ticketCode}"`
        );
      }

      const deterministicSaleId = `SALE-TCK-${ticket.id}`;
      let batch: TicketBatchEntity | null = null;
      let existingSale: SaleEntity | null = null;

      if (ticket.originType === 'physical_batch') {
        if (!ticket.batchId || !ticket.originPointOfSaleId) {
          throw new BadRequestError(
            `Le ticket physique "${ticket.code}" est invalide : batchId et originPointOfSaleId sont obligatoires`
          );
        }

        batch = await this.batchRepo.findById(ticket.batchId, tx);
        if (!batch) {
          throw new NotFoundError(
            `Lot d'origine introuvable (${ticket.batchId}) pour le ticket "${ticket.code}"`
          );
        }

        if (this.saleRepo) {
          existingSale = await this.saleRepo.findById(deterministicSaleId, tx);
          if (!existingSale && typeof this.saleRepo.findByTicketId === 'function') {
            existingSale = await this.saleRepo.findByTicketId(ticket.id, tx);
          }
        }
      } else if (ticket.originType === 'online_direct') {
        if (this.saleRepo && typeof this.saleRepo.findByTicketId === 'function') {
          existingSale = await this.saleRepo.findByTicketId(ticket.id, tx);
        }
      }

      // -----------------------------------------------------------------
      // PHASE 2 : VALIDATIONS MÉTIER SUR L'ÉTAT DU TICKET ET DU LOT
      // -----------------------------------------------------------------
      if (ticket.status === 'disabled') {
        throw new ConflictError(
          `Connexion refusée : le ticket "${ticket.code}" est désactivé ou retourné`
        );
      }

      if (batch) {
        const isReturnedInHistory = (batch.returnHistory || []).some(
          (r) =>
            (r.returnedTicketIds && r.returnedTicketIds.includes(ticket!.id)) ||
            (r.returnedTicketCodes &&
              r.returnedTicketCodes.includes(ticket!.code.toUpperCase()))
        );
        if (isReturnedInHistory) {
          throw new ConflictError(
            `Connexion refusée : le ticket "${ticket.code}" figure dans l'historique des invendus retournés du lot "${batch.batchNumber}"`
          );
        }

        if (batch.status === 'draft' || batch.status === 'cancelled') {
          throw new BadRequestError(
            `Connexion refusée : le lot "${batch.batchNumber}" est au statut "${batch.status}" et n'autorise pas l'activation de tickets`
          );
        }

        if (ticket.originPointOfSaleId !== batch.pointOfSaleId) {
          throw new ConflictError(
            `Incohérence critique d'origine : le point de vente du ticket (${ticket.originPointOfSaleId}) diffère de celui du lot (${batch.pointOfSaleId})`
          );
        }
      }

      // -----------------------------------------------------------------
      // PHASE 3 : CONTRÔLE D'IDEMPOTENCE ET VERROUILLAGE TRANSACTIONNEL
      // -----------------------------------------------------------------
      const isAlreadyLoggedIn = ticket.firstLoginAt !== null;
      const isSaleComplete =
        ticket.originType !== 'physical_batch' || !this.saleRepo || existingSale !== null;

      if (isAlreadyLoggedIn && isSaleComplete) {
        // Rejeu idempotent intégral : aucune écriture supplémentaire, aucun doublon
        return {
          ticket,
          sale: existingSale,
          batch,
          idempotentReplay: true,
        };
      }

      if (ticket.status === 'expired' || ticket.status === 'exhausted') {
        throw new ConflictError(
          `Connexion refusée : le ticket "${ticket.code}" est déjà au statut terminal "${ticket.status}"`
        );
      }

      // Acquisition du verrou durable d'unicité de première connexion (tx.get puis tx.set)
      const lockAcquired = await this.uniqueLockRepo.acquireLock(
        'ticket_first_login',
        ticket.id,
        ticket.id,
        tx
      );

      if (!lockAcquired && isAlreadyLoggedIn && isSaleComplete) {
        return {
          ticket,
          sale: existingSale,
          batch,
          idempotentReplay: true,
        };
      }

      if (!lockAcquired && !isAlreadyLoggedIn && existingSale !== null) {
        // Cas où une vente déterministe existe déjà et le verrou est acquis
        return {
          ticket,
          sale: existingSale,
          batch,
          idempotentReplay: true,
        };
      }

      // -----------------------------------------------------------------
      // PHASE 4 : ÉCRITURES ATOMIQUES (Writes only after all reads)
      // -----------------------------------------------------------------
      const effectiveFirstLoginAt = ticket.firstLoginAt ?? validated.observedAt;
      const computedExpiresAt = computeTicketExpiration(
        ticket.planSnapshot,
        effectiveFirstLoginAt
      );
      const effectiveMac = validated.macAddress || ticket.macAddress || null;

      const updatedTicket = await this.ticketRepo.update(
        ticket.id,
        {
          status: 'active',
          firstLoginAt: effectiveFirstLoginAt,
          firstLoginRouterId: ticket.firstLoginRouterId ?? validated.routerId,
          macAddress: effectiveMac,
          lastSeenAt: validated.observedAt,
          expiresAt: computedExpiresAt,
        },
        tx,
        ticket
      );

      let finalSale: SaleEntity | null = existingSale;
      let updatedBatch: TicketBatchEntity | null = batch;

      if (ticket.originType === 'physical_batch' && batch) {
        // 1. Création de la vente physique unique si elle n'existe pas encore
        if (this.saleRepo && !existingSale) {
          const saleInput = createSaleSchema.parse({
            saleNumber: `VNT-${effectiveFirstLoginAt.getFullYear()}-${ticket.code.toUpperCase()}`,
            saleType: 'vendor_batch_cash',
            buyerType: 'client',
            buyerUserId: null,
            buyerPhone: null,
            pointOfSaleId: ticket.originPointOfSaleId, // Toujours le POS d'origine du ticket
            batchId: batch.id,
            ticketId: ticket.id,
            nominalAmountXOF: ticket.planSnapshot.priceAmountXOF,
            netAmountXOF: ticket.planSnapshot.priceAmountXOF,
            currency: 'XOF',
            paymentId: null,
          });

          finalSale = await this.saleRepo.create(
            {
              saleNumber: saleInput.saleNumber,
              saleType: saleInput.saleType,
              buyerType: saleInput.buyerType,
              buyerUserId: saleInput.buyerUserId ?? null,
              buyerPhone: saleInput.buyerPhone ?? null,
              pointOfSaleId: saleInput.pointOfSaleId ?? ticket.originPointOfSaleId,
              batchId: saleInput.batchId ?? batch.id,
              ticketId: saleInput.ticketId ?? ticket.id,
              nominalAmountXOF: saleInput.nominalAmountXOF,
              netAmountXOF: saleInput.netAmountXOF,
              currency: saleInput.currency,
              paymentId: saleInput.paymentId ?? null,
            },
            deterministicSaleId,
            tx
          );
        }

        // 2. Incrémentation des compteurs du lot uniquement lors de la transition initiale (évite tout double comptage)
        if (!isAlreadyLoggedIn) {
          const newSoldKnown = (batch.ticketsSoldKnownCount || 0) + 1;
          const newActive = (batch.ticketsActiveCount || 0) + 1;

          if (newSoldKnown + (batch.ticketsDisabledCount || 0) > batch.quantity) {
            throw new ConflictError(
              `Dépassement de capacité sur le lot "${batch.batchNumber}" : impossible d'incrémenter les tickets vendus (${newSoldKnown}) au-delà de la quantité disponible`
            );
          }

          updatedBatch = await this.batchRepo.update(
            batch.id,
            {
              ticketsSoldKnownCount: newSoldKnown,
              ticketsActiveCount: newActive,
            },
            tx,
            batch
          );
        }
      }

      await this.auditLogRepo.createLog(
        {
          action: 'ticket.first_login',
          actorId: context.actorId,
          actorRole: context.actorRole,
          targetEntity: 'tickets',
          targetId: ticket.id,
          changes: {
            before: {
              status: ticket.status,
              firstLoginAt: ticket.firstLoginAt,
            },
            after: {
              status: updatedTicket.status,
              firstLoginAt: updatedTicket.firstLoginAt,
              firstLoginRouterId: updatedTicket.firstLoginRouterId,
              originPointOfSaleId: updatedTicket.originPointOfSaleId,
              expiresAt: updatedTicket.expiresAt,
              saleId: finalSale?.id ?? null,
              clientIp: validated.clientIp ?? null,
            },
          },
          ipAddress: validated.clientIp ?? context.ipAddress ?? null,
          userAgent: context.userAgent ?? null,
        },
        tx
      );

      return {
        ticket: updatedTicket,
        sale: finalSale,
        batch: updatedBatch,
        idempotentReplay: false,
      };
    });

    // Notification vendeur idempotente uniquement lors de la PREMIÈRE utilisation réelle d'un ticket physique
    if (
      this.notificationService &&
      !result.idempotentReplay &&
      result.ticket.originType === 'physical_batch' &&
      result.batch?.assignedVendorId
    ) {
      try {
        const vendor = this.vendorRepo
          ? await this.vendorRepo.findById(result.batch.assignedVendorId)
          : null;
        const router =
          this.routerRepo && validated.routerId
            ? await this.routerRepo.findById(validated.routerId).catch(() => null)
            : null;
        await this.notificationService.notifyVendorTicketFirstUsed({
          ticketId: result.ticket.id,
          batchId: result.batch.id,
          batchNumber: result.batch.batchNumber,
          vendorId: result.batch.assignedVendorId,
          vendorUserId: vendor?.userId ?? null,
          planName: result.ticket.planSnapshot?.planName || 'Forfait Wi-Fi',
          priceAmountXOF: result.ticket.planSnapshot?.priceAmountXOF || 0,
          routerName: router?.name ?? null,
          usedAt: result.ticket.firstLoginAt ?? validated.observedAt,
        });
      } catch {
        // Non bloquant : l'enregistrement de la 1re utilisation reste acquis
      }
    }

    return result;
  }

  /**
   * Met à jour la session d'un ticket déjà activé (reconnexion ou suivi périodique d'uptime).
   * - Met à jour lastSeenAt, consumedUptimeSeconds (monotone croissant) et macAddress si non défini.
   * - Ne modifie JAMAIS firstLoginAt ni originPointOfSaleId.
   * - Ne crée AUCUNE SaleEntity.
   * - N'incrémente JAMAIS ticketsSoldKnownCount ni ticketsActiveCount.
   */
  async recordTicketSessionUpdate(
    input: RecordTicketSessionUpdateInput,
    context: ExecutionContext
  ): Promise<TicketEntity> {
    this.requireSystemOrSuperAdmin(context);
    const validated = recordTicketSessionUpdateSchema.parse(input);

    return this.executeTx(async (tx) => {
      let ticket: TicketEntity | null = null;
      if (validated.ticketId) {
        ticket = await this.ticketRepo.findById(validated.ticketId, tx);
      } else if (validated.ticketCode) {
        ticket = await this.ticketRepo.findByCode(validated.ticketCode.trim().toUpperCase(), tx);
      }

      if (!ticket) {
        const ref = validated.ticketId || validated.ticketCode;
        throw new NotFoundError(`Ticket introuvable (${ref})`);
      }

      if (ticket.status === 'disabled') {
        throw new ConflictError(
          `Mise à jour de session refusée : le ticket "${ticket.code}" est désactivé`
        );
      }

      if (ticket.status === 'expired' || ticket.status === 'exhausted') {
        throw new ConflictError(
          `Mise à jour de session refusée : le ticket "${ticket.code}" est déjà au statut "${ticket.status}"`
        );
      }

      if (!ticket.firstLoginAt || ticket.status !== 'active') {
        throw new BadRequestError(
          `Impossible de mettre à jour une session pour le ticket "${ticket.code}" avant l'enregistrement de sa première connexion`
        );
      }

      if (
        ticket.planSnapshot.lockToMacOnFirstLogin &&
        ticket.macAddress &&
        validated.macAddress &&
        ticket.macAddress.toUpperCase() !== validated.macAddress.toUpperCase()
      ) {
        throw new ConflictError(
          `Reconnexion refusée pour le ticket "${ticket.code}" : adresse MAC (${validated.macAddress}) différente de l'appareil verrouillé (${ticket.macAddress})`
        );
      }

      const newConsumedUptime =
        validated.consumedUptimeSeconds !== undefined
          ? Math.max(ticket.consumedUptimeSeconds || 0, validated.consumedUptimeSeconds)
          : ticket.consumedUptimeSeconds || 0;

      const newLastSeenAt =
        ticket.lastSeenAt && validated.observedAt.getTime() < ticket.lastSeenAt.getTime()
          ? ticket.lastSeenAt
          : validated.observedAt;

      const newMacAddress = ticket.macAddress || validated.macAddress || null;

      const updatedTicket = await this.ticketRepo.update(
        ticket.id,
        {
          lastSeenAt: newLastSeenAt,
          consumedUptimeSeconds: newConsumedUptime,
          macAddress: newMacAddress,
        },
        tx,
        ticket
      );

      return updatedTicket;
    });
  }

  /**
   * Évalue et applique la transition d'un ticket actif vers 'expired' (expiration calendaire)
   * ou 'exhausted' (épuisement du forfait temps cumulé).
   * - S'appuie sur computeTicketExpiration et isTicketExpired.
   * - Conserve le statut 'active' lors d'une simple déconnexion temporaire si le ticket est encore valide.
   * - Décrémente ticketsActiveCount (-1) sur le lot d'origine uniquement lors de la transition effective depuis 'active'.
   * - Incrémente ticketsExhaustedCount (+1) sur le lot lorsque le nouveau statut est 'exhausted' (ou consommé).
   * - Totalement idempotent : un appel répété sur un ticket déjà 'expired' ou 'exhausted' ne décrémente jamais deux fois.
   */
  async expireOrExhaustTicket(
    input: ExpireOrExhaustTicketInput,
    context: ExecutionContext
  ): Promise<ExpireOrExhaustTicketResult> {
    this.requireSystemOrSuperAdmin(context);
    const validated = expireOrExhaustTicketSchema.parse(input);

    return this.executeTx(async (tx) => {
      // 1. Lectures préalables (Reads before writes)
      let ticket: TicketEntity | null = null;
      if (validated.ticketId) {
        ticket = await this.ticketRepo.findById(validated.ticketId, tx);
      } else if (validated.ticketCode) {
        ticket = await this.ticketRepo.findByCode(validated.ticketCode.trim().toUpperCase(), tx);
      }

      if (!ticket) {
        const ref = validated.ticketId || validated.ticketCode;
        throw new NotFoundError(`Ticket introuvable (${ref})`);
      }

      let batch: TicketBatchEntity | null = null;
      if (ticket.batchId) {
        batch = await this.batchRepo.findById(ticket.batchId, tx);
      }

      const previousStatus = ticket.status;

      if (ticket.status === 'disabled') {
        throw new ConflictError(
          `Opération refusée : le ticket "${ticket.code}" est désactivé`
        );
      }

      // Idempotence stricte : déjà expiré ou épuisé -> aucune nouvelle transition ni décrémentation
      if (ticket.status === 'expired' || ticket.status === 'exhausted') {
        return {
          ticket,
          batch,
          transitioned: false,
          previousStatus,
        };
      }

      // Règle d'or : un ticket n'expire jamais avant sa première connexion
      if (!ticket.firstLoginAt) {
        return {
          ticket,
          batch,
          transitioned: false,
          previousStatus,
        };
      }

      const effectiveConsumedUptime =
        validated.consumedUptimeSeconds !== undefined
          ? Math.max(ticket.consumedUptimeSeconds || 0, validated.consumedUptimeSeconds)
          : ticket.consumedUptimeSeconds || 0;

      const expiredOrExhausted = isTicketExpired(
        ticket.planSnapshot,
        ticket.firstLoginAt,
        effectiveConsumedUptime,
        validated.evaluatedAt
      );

      // Si le ticket n'a atteint ni sa limite de temps cumulé ni son expiration calendaire (ex: déconnexion temporaire)
      if (!expiredOrExhausted) {
        if (effectiveConsumedUptime !== ticket.consumedUptimeSeconds) {
          const updatedActiveTicket = await this.ticketRepo.update(
            ticket.id,
            {
              consumedUptimeSeconds: effectiveConsumedUptime,
              lastSeenAt: validated.evaluatedAt,
            },
            tx,
            ticket
          );
          return {
            ticket: updatedActiveTicket,
            batch,
            transitioned: false,
            previousStatus,
          };
        }

        return {
          ticket,
          batch,
          transitioned: false,
          previousStatus,
        };
      }

      // Détermination précise du statut terminal ('exhausted' vs 'expired')
      const maxUptimeSeconds = ticket.planSnapshot.durationMinutes * 60;
      const isUptimeExhausted =
        ticket.planSnapshot.timeAccountingMode === 'accumulated_uptime' &&
        effectiveConsumedUptime >= maxUptimeSeconds;

      const targetStatus: TicketStatus = isUptimeExhausted ? 'exhausted' : 'expired';
      const computedExpiresAt =
        ticket.expiresAt ?? computeTicketExpiration(ticket.planSnapshot, ticket.firstLoginAt);

      // 2. Écritures atomiques (Writes after reads)
      const updatedTicket = await this.ticketRepo.update(
        ticket.id,
        {
          status: targetStatus,
          consumedUptimeSeconds: effectiveConsumedUptime,
          expiresAt: computedExpiresAt,
          lastSeenAt: validated.evaluatedAt,
        },
        tx,
        ticket
      );

      let updatedBatch: TicketBatchEntity | null = batch;
      if (batch && previousStatus === 'active') {
        const newActiveCount = Math.max(0, (batch.ticketsActiveCount || 0) - 1);
        const newExhaustedCount =
          targetStatus === 'exhausted'
            ? (batch.ticketsExhaustedCount || 0) + 1
            : batch.ticketsExhaustedCount || 0;

        updatedBatch = await this.batchRepo.update(
          batch.id,
          {
            ticketsActiveCount: newActiveCount,
            ticketsExhaustedCount: newExhaustedCount,
          },
          tx,
          batch
        );
      }

      await this.auditLogRepo.createLog(
        {
          action: targetStatus === 'exhausted' ? 'ticket.exhausted' : 'ticket.expired',
          actorId: context.actorId,
          actorRole: context.actorRole,
          targetEntity: 'tickets',
          targetId: ticket.id,
          changes: {
            before: {
              status: previousStatus,
              consumedUptimeSeconds: ticket.consumedUptimeSeconds,
            },
            after: {
              status: targetStatus,
              consumedUptimeSeconds: effectiveConsumedUptime,
              expiresAt: updatedTicket.expiresAt,
            },
          },
          ipAddress: context.ipAddress ?? null,
          userAgent: context.userAgent ?? null,
        },
        tx
      );

      return {
        ticket: updatedTicket,
        batch: updatedBatch,
        transitioned: true,
        previousStatus,
      };
    });
  }

  /**
   * Alias métier pour l'évaluation d'expiration ou d'épuisement d'un ticket.
   */
  async evaluateTicketExpiration(
    input: ExpireOrExhaustTicketInput,
    context: ExecutionContext
  ): Promise<ExpireOrExhaustTicketResult> {
    return this.expireOrExhaustTicket(input, context);
  }

  /**
   * Vérifie qu'un acteur a le droit de consulter les tickets d'un lot.
   * - Super Admin / System : autorisé sur tous les lots.
   * - Vendeur : autorisé uniquement sur les lots qui lui sont explicitement attribués.
   */
  private async verifyBatchTicketsReadAccess(
    batch: TicketBatchEntity,
    context: ExecutionContext
  ): Promise<void> {
    if (context.actorRole === 'super_admin' || context.actorRole === 'admin' || context.actorRole === 'system') {
      return;
    }

    if (context.actorRole === 'vendor') {
      let isAssignedToVendor = Boolean(
        batch.assignedVendorId && batch.assignedVendorId === context.actorId
      );

      if (!isAssignedToVendor && this.vendorRepo && batch.assignedVendorId) {
        const vendor = await this.vendorRepo.findByUserId(context.actorId);
        if (vendor && batch.assignedVendorId === vendor.id) {
          isAssignedToVendor = true;
        }
      }

      if (!isAssignedToVendor) {
        throw new ForbiddenError(
          'Un revendeur ne peut consulter que les tickets des lots qui lui sont attribués'
        );
      }
      return;
    }

    throw new ForbiddenError('Accès non autorisé aux tickets du lot');
  }

  /**
   * Consultation brute des tickets d'un lot avec contrôle d'accès RBAC.
   */
  async getTicketsByBatchId(
    batchId: string,
    context: ExecutionContext
  ): Promise<TicketEntity[]> {
    const batch = await this.batchRepo.findById(batchId);
    if (!batch) {
      throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
    }

    await this.verifyBatchTicketsReadAccess(batch, context);

    return this.ticketRepo.findByBatchId(batch.id, batch.quantity || 1000);
  }

  /**
   * Consultation paginée et sécurisée des tickets d'un lot (GET /api/v1/batches/:id/tickets).
   * - Filtre optionnel par statut.
   * - Masque le mot de passe des tickets déjà consommés ou désactivés.
   * - N'expose pas les attributs réseau internes (macAddress, firstLoginRouterId).
   */
  async listBatchTickets(
    batchId: string,
    query: ListBatchTicketsQueryInput,
    context: ExecutionContext
  ): Promise<PaginatedBatchTicketsResult> {
    const validatedQuery = listBatchTicketsQuerySchema.parse(query || {});

    const batch = await this.batchRepo.findById(batchId);
    if (!batch) {
      throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
    }

    await this.verifyBatchTicketsReadAccess(batch, context);

    const allBatchTickets = await this.ticketRepo.findByBatchId(
      batch.id,
      Math.max(batch.quantity || 1000, 1000)
    );

    const filtered = validatedQuery.status
      ? allBatchTickets.filter((t) => t.status === validatedQuery.status)
      : allBatchTickets;

    filtered.sort((a, b) => a.code.localeCompare(b.code));

    const total = filtered.length;
    const { page, limit } = validatedQuery;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;
    const pageSlice = filtered.slice(offset, offset + limit);
    const hasMore = offset + pageSlice.length < total;

    const items: BatchTicketPublicItem[] = pageSlice.map((t) => {
      // Le mot de passe n'est exposé que lorsque le ticket est encore distribuable ('available' ou 'assigned')
      const canShowPassword = t.status === 'available' || t.status === 'assigned';
      return {
        id: t.id,
        code: t.code,
        password: canShowPassword ? t.password : null,
        planId: t.planId,
        planName: t.planSnapshot.planName,
        priceAmountXOF: t.planSnapshot.priceAmountXOF,
        timeAccountingMode: t.planSnapshot.timeAccountingMode,
        durationMinutes: t.planSnapshot.durationMinutes,
        originType: t.originType,
        batchId: t.batchId,
        originPointOfSaleId: t.originPointOfSaleId,
        status: t.status,
        syncStatus: t.syncStatus || 'pending_create',
        targetRouterId: t.targetRouterId || null,
        provisionedRouterId: t.provisionedRouterId || null,
        lastSyncedAt: t.lastSyncedAt || null,
        syncAttempts: t.syncAttempts || 0,
        lastSyncError: t.lastSyncError || null,
        firstLoginAt: t.firstLoginAt,
        lastSeenAt: t.lastSeenAt,
        expiresAt: t.expiresAt,
        consumedUptimeSeconds: t.consumedUptimeSeconds,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
      };
    });

    return {
      batchId: batch.id,
      batchNumber: batch.batchNumber,
      batchStatus: batch.status,
      page,
      limit,
      total,
      totalPages,
      hasMore,
      items,
    };
  }

  /**
   * Consultation d'un ticket par son code unique.
   */
  async getTicketByCode(
    code: string,
    _context: ExecutionContext
  ): Promise<TicketEntity | null> {
    return this.ticketRepo.findByCode(code.trim().toUpperCase());
  }
}
