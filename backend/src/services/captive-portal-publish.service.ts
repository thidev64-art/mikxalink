import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import {
  IRouterRepository,
  IAuditLogRepository,
  IUniqueLockRepository,
} from '../repositories/interfaces/repository.interfaces';
import {
  IHotspotPortalBackupRepository,
  HotspotPortalBackupEntity,
} from '../repositories/firestore/captive-portal-backup.repository';
import { IHotspotPortalDraftRepository } from '../repositories/firestore/captive-portal-draft.repository';
import {
  IHotspotPortalPublicationRepository,
  HotspotPortalPublicationEntity,
  HotspotPublishedFileRecord,
  PortalPublicationRollbackStatus,
} from '../repositories/firestore/captive-portal-publication.repository';
import { HotspotPortalDraftEntity } from '../domain/types/captive-portal-draft.types';
import { RouterEntity, RouterOSVersion } from '../domain/types';
import {
  IMikrotikClient,
  IMikrotikClientFactory,
  MikrotikHotspotDirectoryInfo,
  MikrotikHotspotFileEntry,
  MikrotikHotspotWriteResult,
  MikrotikUnreachableError,
  MikrotikTimeoutError,
  MikrotikAuthenticationError,
  MikrotikInvalidResponseError,
  validatePortalPackageEntry,
  MAX_HOTSPOT_PACKAGE_FILES,
  MAX_HOTSPOT_PACKAGE_TOTAL_BYTES,
  ROUTEROS_V6_API_CONTENT_LIMIT_BYTES,
  buildMikrotikConnectionConfig,
} from '../network/mikrotik';
import {
  RouterCryptoUtil,
  RouterCredentialsPayload,
} from '../domain/utils/router-crypto.utils';
import { redactSensitiveText } from '../domain/utils/security.utils';
import { generateEntityId } from '../domain/utils/id-generator';
import { ExecutionContext } from './interfaces/context.interface';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
} from '../errors/AppError';
import {
  CaptivePortalFileService,
  HotspotPortalFileStorage,
} from './captive-portal-file.service';
import { HotspotDraftFileStorage } from './captive-portal-draft.service';
import {
  MIKXALINK_RUNTIME_FILE_PATH,
  PortalRuntimeContext,
  injectPortalRuntime,
} from '../portal-runtime/portal-runtime-injector';

/**
 * Vérifie et complète le Walled Garden du parcours d'achat (application, API, paiement).
 * Retourne un message à afficher à l'administrateur, ou null si tout est déjà en place.
 */
export type PurchaseJourneyWalledGardenEnsurer = (routerId: string) => Promise<string | null>;

/** Fournit la configuration des composants Mikxalink (URLs publiques, forfaits) pour un routeur. */
export type PortalRuntimeContextResolver = (routerId: string) => Promise<PortalRuntimeContext | null>;

/** Durée pendant laquelle un même contexte est réutilisé : aperçu puis publication gardent la même empreinte. */
const PORTAL_RUNTIME_CONTEXT_TTL_MS = 5 * 60_000;

export interface ValidatedPackageFile {
  relativePath: string;
  baseName: string;
  sizeBytes: number;
  sha256: string;
  isMainLoginFile: boolean;
  isBinary: boolean;
  maxAllowedBytes: number;
  buffer: Buffer;
}

export interface ValidatedPortalPackage {
  draftId: string | null;
  files: ValidatedPackageFile[];
  totalFiles: number;
  totalBytes: number;
  packageHash: string;
  hasMainLoginFile: boolean;
  warnings: string[];
}

export interface PublishPreflightFileDiff {
  relativePath: string;
  fullRouterPath: string;
  action: 'create' | 'update' | 'unchanged';
  localSizeBytes: number;
  remoteSizeBytes: number | null;
  localSha256: string;
  requiresFtpOnV6: boolean;
}

export interface CaptivePortalPublishPreflightDto {
  router: {
    id: string;
    name: string;
    identity: string;
    rosVersion: RouterOSVersion;
    rawVersion: string;
    model: string | null;
    latencyMs: number;
  };
  hotspot: {
    directory: string;
    serverProfileName: string;
    hotspotServerName: string | null;
    directoryExists: boolean;
  };
  draft: {
    id: string;
    isDirty: boolean;
    sourceBackupId: string;
    sourceBackupVersion: number;
    updatedAt: Date;
    packageHash: string;
  };
  validation: {
    isValid: boolean;
    errors: string[];
    warnings: string[];
    totalFiles: number;
    totalBytes: number;
  };
  diff: {
    toCreateCount: number;
    toUpdateCount: number;
    unchangedCount: number;
    preservedRemoteFilesCount: number;
    files: PublishPreflightFileDiff[];
    preservedRemoteFiles: string[];
    /**
     * Fichiers encore sur le routeur mais retirés du brouillon (ils venaient du portail récupéré
     * ou d'une publication précédente). Supprimés seulement si l'administrateur coche l'option.
     */
    removableFiles: Array<{ relativePath: string; fullRouterPath: string; sizeBytes: number }>;
  };
  concurrency: {
    isLocked: boolean;
  };
  lastPublication: HotspotPortalPublicationEntity | null;
}

export interface CaptivePortalPublicationSummaryDto {
  routerId: string;
  currentDraftPackageHash: string | null;
  isDraftDirty: boolean;
  isSyncedWithPublished: boolean;
  isPublishingNow: boolean;
  effectiveState:
    | 'no_draft'
    | 'draft_unsaved'
    | 'draft_saved'
    | 'publishing'
    | 'published'
    | 'failed';
  lastPublication: HotspotPortalPublicationEntity | null;
  history: HotspotPortalPublicationEntity[];
}

function backedUpSha(backup: HotspotPortalBackupEntity, relativePath: string): string {
  return backup.files.find((f) => f.relativePath === relativePath)?.sha256 ?? '';
}

/** Avancement d'une publication / restauration (mémoire seulement). */
export interface PortalOperationProgress {
  operation: 'publish' | 'restore';
  phase: 'connexion' | 'sauvegarde' | 'envoi' | 'verification' | 'suppression' | 'finalisation' | 'annulation';
  done: number;
  total: number;
  currentFile: string | null;
  /** Fichiers identiques sur le routeur, donc non renvoyés. */
  skippedUnchanged: number;
  startedAt: string;
  updatedAt: string;
}

export class CaptivePortalPublishService {
  private static readonly activeInProcessLocks = new Set<string>();

  /**
   * Avancement des publications / restaurations en cours, en mémoire uniquement (aucune écriture Firestore) :
   * la fenêtre de publication l'interroge toutes les quelques secondes.
   */
  private static readonly progressByRouter = new Map<string, PortalOperationProgress>();

  private setProgress(routerId: string, patch: Partial<PortalOperationProgress> & Pick<PortalOperationProgress, 'phase'>): void {
    const prev = CaptivePortalPublishService.progressByRouter.get(routerId);
    CaptivePortalPublishService.progressByRouter.set(routerId, {
      operation: patch.operation ?? prev?.operation ?? 'publish',
      phase: patch.phase,
      done: patch.done ?? 0,
      total: patch.total ?? 0,
      currentFile: patch.currentFile ?? null,
      skippedUnchanged: patch.skippedUnchanged ?? prev?.skippedUnchanged ?? 0,
      startedAt: prev?.startedAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }

  private clearProgress(routerId: string): void {
    CaptivePortalPublishService.progressByRouter.delete(routerId);
  }

  /** Avancement de l'opération en cours sur ce routeur (null si aucune). */
  getOperationProgress(routerId: string, context: ExecutionContext): PortalOperationProgress | null {
    this.requireReadAccess(context);
    return CaptivePortalPublishService.progressByRouter.get(routerId) ?? null;
  }
  private readonly backupStorage: HotspotPortalFileStorage;
  private readonly draftStorage: HotspotDraftFileStorage;
  private portalRuntimeResolver: PortalRuntimeContextResolver | null = null;
  private walledGardenEnsurer: PurchaseJourneyWalledGardenEnsurer | null = null;
  private readonly portalRuntimeContextCache = new Map<
    string,
    { context: PortalRuntimeContext | null; expiresAt: number }
  >();

  constructor(
    private readonly routerRepo: IRouterRepository,
    private readonly backupRepo: IHotspotPortalBackupRepository,
    private readonly draftRepo: IHotspotPortalDraftRepository,
    private readonly publicationRepo: IHotspotPortalPublicationRepository,
    private readonly auditLogRepo: IAuditLogRepository,
    private readonly mikrotikClientFactory: IMikrotikClientFactory,
    private readonly fileService: CaptivePortalFileService,
    private readonly uniqueLockRepo?: IUniqueLockRepository,
    private readonly masterKeyHexOverride?: string,
    customStorageRootDir?: string
  ) {
    this.backupStorage = new HotspotPortalFileStorage(customStorageRootDir);
    this.draftStorage = new HotspotDraftFileStorage(customStorageRootDir);
  }

  /** Active l'ajout automatique des composants Mikxalink aux portails publiés. */
  setPortalRuntimeContextResolver(resolver: PortalRuntimeContextResolver | null): void {
    this.portalRuntimeResolver = resolver;
    this.portalRuntimeContextCache.clear();
  }

  /** Après publication d'un portail à composants, complète le Walled Garden du parcours d'achat. */
  setPurchaseJourneyWalledGardenEnsurer(ensurer: PurchaseJourneyWalledGardenEnsurer | null): void {
    this.walledGardenEnsurer = ensurer;
  }

  private async resolvePortalRuntimeContext(routerId: string): Promise<PortalRuntimeContext | null> {
    if (!this.portalRuntimeResolver) {
      return null;
    }
    const cached = this.portalRuntimeContextCache.get(routerId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.context;
    }
    let context: PortalRuntimeContext | null = null;
    try {
      context = await this.portalRuntimeResolver(routerId);
    } catch {
      context = null;
    }
    this.portalRuntimeContextCache.set(routerId, {
      context,
      expiresAt: Date.now() + PORTAL_RUNTIME_CONTEXT_TTL_MS,
    });
    return context;
  }

  private requireReadAccess(context: ExecutionContext): void {
    if (!context || (context.actorRole !== 'super_admin' && context.actorRole !== 'admin')) {
      throw new ForbiddenError(
        'Accès refusé : rôle administrateur requis pour consulter l’état de publication du portail captif'
      );
    }
  }

  private requirePublishAccess(context: ExecutionContext): void {
    if (!context || (context.actorRole !== 'super_admin' && context.actorRole !== 'admin')) {
      throw new ForbiddenError(
        'Accès refusé : rôle administrateur requis pour publier ou restaurer un portail captif sur un routeur MikroTik'
      );
    }
  }

  private sanitizeError(
    err: any,
    router: RouterEntity,
    creds?: RouterCredentialsPayload
  ): string {
    let msg = redactSensitiveText(
      err?.message || 'Erreur de communication avec le routeur MikroTik'
    );
    const secrets = [creds?.password, creds?.username, router.credentialsEncrypted];
    for (const secret of secrets) {
      if (secret && secret.length >= 2) {
        msg = msg.split(secret).join('***');
      }
    }
    return msg;
  }

  private async getAuthorizedRouterAndClient(routerId: string): Promise<{
    router: RouterEntity;
    client: IMikrotikClient;
    decryptedCredentials: RouterCredentialsPayload;
  }> {
    if (!routerId || typeof routerId !== 'string' || !routerId.trim()) {
      throw new BadRequestError('Identifiant de routeur MikroTik requis (routerId)');
    }

    const router = await this.routerRepo.findById(routerId.trim());
    if (!router) {
      throw new NotFoundError(`Routeur MikroTik introuvable avec l'identifiant "${routerId}"`);
    }

    if (router.status === 'archived') {
      throw new ConflictError(
        `Le routeur MikroTik "${router.name}" (${router.id}) est archivé et ne peut pas recevoir de publication`
      );
    }

    if (router.status === 'maintenance') {
      throw new ConflictError(
        `Le routeur MikroTik "${router.name}" (${router.id}) est en maintenance`
      );
    }

    const decryptedCredentials = RouterCryptoUtil.decryptCredentials(
      router.credentialsEncrypted,
      this.masterKeyHexOverride
    );

    const client = this.mikrotikClientFactory.createClient(
      buildMikrotikConnectionConfig(router, decryptedCredentials)
    );

    return { router, client, decryptedCredentials };
  }

  private async acquireRouterLock(routerId: string, operationId: string): Promise<void> {
    if (CaptivePortalPublishService.activeInProcessLocks.has(routerId)) {
      throw new ConflictError(
        `Une publication ou restauration du portail captif est déjà en cours sur ce routeur (${routerId}).`
      );
    }
    CaptivePortalPublishService.activeInProcessLocks.add(routerId);

    if (this.uniqueLockRepo) {
      let acquired = false;
      try {
        acquired = await this.uniqueLockRepo.acquireLock(
          'captive_portal_publish',
          routerId,
          operationId
        );
      } catch (err) {
        CaptivePortalPublishService.activeInProcessLocks.delete(routerId);
        throw err;
      }

      if (!acquired) {
        let recovered = false;
        if (this.uniqueLockRepo.releaseStaleLock) {
          const existingOwner = await this.uniqueLockRepo.getLockOwner(
            'captive_portal_publish',
            routerId
          );
          const existingPub = existingOwner
            ? await this.publicationRepo.findById(existingOwner)
            : null;
          if (existingPub && existingPub.status !== 'in_progress' && existingOwner) {
            await this.uniqueLockRepo.releaseLock('captive_portal_publish', routerId, existingOwner);
            recovered = true;
          } else {
            const staleThresholdMs = existingPub ? 10 * 60 * 1000 : 2 * 60 * 1000;
            recovered = await this.uniqueLockRepo.releaseStaleLock(
              'captive_portal_publish',
              routerId,
              staleThresholdMs
            );
          }
          if (recovered) {
            acquired = await this.uniqueLockRepo.acquireLock(
              'captive_portal_publish',
              routerId,
              operationId
            );
          }
        }
        if (!acquired) {
          CaptivePortalPublishService.activeInProcessLocks.delete(routerId);
          throw new ConflictError(
            `Une publication ou restauration du portail captif est déjà en cours sur ce routeur (${routerId}).`
          );
        }
      }
    }
  }

  private async releaseRouterLock(routerId: string, operationId: string): Promise<void> {
    CaptivePortalPublishService.activeInProcessLocks.delete(routerId);
    if (this.uniqueLockRepo) {
      try {
        await this.uniqueLockRepo.releaseLock('captive_portal_publish', routerId, operationId);
      } catch {
        // Ne pas masquer l'erreur principale en cas d'échec de libération du verrou distribué
      }
    }
  }

  private async walkDraftDirectory(
    draftRootDir: string,
    currentRelDir = ''
  ): Promise<Array<{ relativePath: string; buffer: Buffer }>> {
    const targetDir = currentRelDir ? path.join(draftRootDir, currentRelDir) : draftRootDir;
    let entries;
    try {
      entries = await fs.readdir(targetDir, { withFileTypes: true });
    } catch {
      return [];
    }

    const collected: Array<{ relativePath: string; buffer: Buffer }> = [];
    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        throw new ForbiddenError(
          `Lien symbolique interdit dans le paquet du portail captif : "${entry.name}"`
        );
      }
      const relPath = currentRelDir ? `${currentRelDir}/${entry.name}` : entry.name;
      const fullPath = path.join(draftRootDir, ...relPath.split('/'));

      if (!fullPath.startsWith(draftRootDir + path.sep)) {
        throw new ForbiddenError(`Chemin hors du dossier brouillon détecté : "${relPath}"`);
      }

      if (entry.isDirectory()) {
        const sub = await this.walkDraftDirectory(draftRootDir, relPath);
        collected.push(...sub);
      } else if (entry.isFile()) {
        const buf = await fs.readFile(fullPath);
        collected.push({ relativePath: relPath, buffer: buf });
      }
    }
    return collected;
  }

  static computePackageHash(
    files: Array<{ relativePath: string; sha256: string; sizeBytes: number }>
  ): string {
    const canonical = [...files]
      .sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'en'))
      .map((f) => `${f.relativePath}:${f.sha256}:${f.sizeBytes}`)
      .join('\n');
    return crypto.createHash('sha256').update(canonical).digest('hex');
  }

  /**
   * Prépare et valide strictement le paquet local du brouillon avant tout contact ou transfert sur le MikroTik.
   */
  async preparePublishPackage(
    routerId: string,
    targetHotspotDirectory: string = 'hotspot'
  ): Promise<ValidatedPortalPackage> {
    const draft = await this.draftRepo.findByRouterId(routerId);
    if (!draft) {
      throw new NotFoundError(
        `Aucun brouillon de portail captif trouvé pour le routeur "${routerId}". Ouvrez d'abord l'éditeur pour préparer le portail.`
      );
    }

    const draftDir = this.draftStorage.getDraftDir(routerId);
    const draftFiles = await this.walkDraftDirectory(draftDir);
    const warnings: string[] = [];

    // Composants fonctionnels Mikxalink (data-mx) : script et configuration ajoutés au paquet publié uniquement
    let rawFiles = draftFiles;
    if (this.portalRuntimeResolver) {
      const needsRuntime = draftFiles.some(
        (f) => /\.html?$/i.test(f.relativePath) && /\bdata-mx\s*=/i.test(f.buffer.toString('utf8'))
      );
      const injection = injectPortalRuntime(
        draftFiles,
        needsRuntime ? await this.resolvePortalRuntimeContext(routerId) : null
      );
      rawFiles = injection.files;
      warnings.push(...injection.warnings);
    }

    if (rawFiles.length === 0) {
      throw new BadRequestError(
        `Le dossier de brouillon du routeur "${routerId}" ne contient aucun fichier publiable.`
      );
    }

    if (rawFiles.length > MAX_HOTSPOT_PACKAGE_FILES) {
      throw new BadRequestError(
        `Le paquet contient ${rawFiles.length} fichiers (maximum autorisé : ${MAX_HOTSPOT_PACKAGE_FILES}).`
      );
    }

    const validatedFiles: ValidatedPackageFile[] = [];
    let totalBytes = 0;

    for (const raw of rawFiles) {
      const check = validatePortalPackageEntry(
        targetHotspotDirectory,
        raw.relativePath,
        raw.buffer.length
      );

      totalBytes += raw.buffer.length;
      if (totalBytes > MAX_HOTSPOT_PACKAGE_TOTAL_BYTES) {
        throw new BadRequestError(
          `La taille totale du paquet dépasse le plafond autorisé de ${Math.round(
            MAX_HOTSPOT_PACKAGE_TOTAL_BYTES / (1024 * 1024)
          )} Mo.`
        );
      }

      const sha256 = crypto.createHash('sha256').update(raw.buffer).digest('hex');
      const isMainLoginFile = check.relativePath.toLowerCase() === 'login.html';

      if (isMainLoginFile) {
        if (raw.buffer.length === 0) {
          throw new BadRequestError('Le fichier principal "login.html" ne peut pas être vide.');
        }
        const htmlStr = raw.buffer.toString('utf8');
        if (!/<html|<form|<!doctype/i.test(htmlStr)) {
          throw new BadRequestError(
            'Le fichier "login.html" ne contient pas de structure HTML valide.'
          );
        }
        if (!htmlStr.includes('$(link-login-only)') && !htmlStr.includes('$(link-login)')) {
          warnings.push(
            'Avertissement : "login.html" ne contient pas la variable MikroTik $(link-login-only) ou $(link-login). Vérifiez la soumission du formulaire Hotspot.'
          );
        }
      }

      validatedFiles.push({
        relativePath: check.relativePath,
        baseName: check.baseName,
        sizeBytes: raw.buffer.length,
        sha256,
        isMainLoginFile,
        isBinary: check.classified.isBinary,
        maxAllowedBytes: check.maxAllowedBytes,
        buffer: raw.buffer,
      });
    }

    // Tri déterministe : ressources d'abord, login.html en dernier afin que les CSS/JS/images soient présents avant bascule
    validatedFiles.sort((a, b) => {
      if (a.isMainLoginFile !== b.isMainLoginFile) {
        return a.isMainLoginFile ? 1 : -1;
      }
      return a.relativePath.localeCompare(b.relativePath, 'en');
    });

    const hasMainLoginFile = validatedFiles.some((f) => f.isMainLoginFile);
    if (!hasMainLoginFile) {
      throw new BadRequestError(
        'Le fichier principal obligatoire "login.html" est absent du brouillon à publier.'
      );
    }

    const packageHash = CaptivePortalPublishService.computePackageHash(validatedFiles);

    return {
      draftId: draft.id,
      files: validatedFiles,
      totalFiles: validatedFiles.length,
      totalBytes,
      packageHash,
      hasMainLoginFile,
      warnings,
    };
  }

  private async handleRouterErrorAndRethrow(
    err: any,
    router: RouterEntity,
    creds: RouterCredentialsPayload,
    extraContext?: string
  ): Promise<never> {
    const safeMsg = this.sanitizeError(err, router, creds);
    const suffix = extraContext ? ` (${extraContext})` : '';

    if (err instanceof MikrotikUnreachableError || err instanceof MikrotikTimeoutError) {
      await this.routerRepo.update(router.id, { status: 'unreachable' });
      throw new ServiceUnavailableError(
        `Le routeur MikroTik "${router.name}" est inaccessible : ${safeMsg}${suffix}`
      );
    }

    if (err instanceof MikrotikAuthenticationError) {
      await this.routerRepo.update(router.id, { status: 'offline' });
      throw new BadRequestError(
        `Authentification refusée par le routeur MikroTik "${router.name}"${suffix}`
      );
    }

    if (err instanceof MikrotikInvalidResponseError) {
      throw new BadRequestError(`${safeMsg}${suffix}`);
    }

    if (
      err instanceof NotFoundError ||
      err instanceof BadRequestError ||
      err instanceof ForbiddenError ||
      err instanceof ConflictError ||
      err instanceof ServiceUnavailableError
    ) {
      if (extraContext && !err.message.includes(extraContext)) {
        err.message = `${err.message}${suffix}`;
      }
      throw err;
    }

    throw new ServiceUnavailableError(
      `Erreur lors de l'opération sur le portail du routeur "${router.name}" : ${safeMsg}${suffix}`
    );
  }

  /** Au-delà, une opération « en cours » sans verrou actif a été interrompue (redémarrage du serveur…). */
  static readonly INTERRUPTED_AFTER_MS = 15 * 60 * 1000;

  /**
   * Une publication ou restauration coupée en plein milieu (redémarrage ou mise à jour du serveur) restait
   * « en cours » pour toujours. On la clôt une seule fois comme interrompue (une écriture, puis plus rien).
   */
  private async closeInterruptedOperations(
    routerId: string,
    history: HotspotPortalPublicationEntity[]
  ): Promise<HotspotPortalPublicationEntity[]> {
    if (CaptivePortalPublishService.activeInProcessLocks.has(routerId)) return history;
    const now = Date.now();
    return Promise.all(
      history.map(async (h) => {
        if (h.status !== 'in_progress') return h;
        const started = new Date(h.startedAt).getTime();
        if (!Number.isFinite(started) || now - started < CaptivePortalPublishService.INTERRUPTED_AFTER_MS) return h;
        const label = h.operation === 'restore' ? 'La restauration' : 'La publication';
        const patch = {
          status: 'failed' as const,
          completedAt: new Date(),
          errorMessage: `${label} a été interrompue (le serveur Mikxalink a redémarré pendant l'opération). Le routeur n'a peut-être reçu qu'une partie des fichiers : relancez la publication pour le remettre d'aplomb.`,
        };
        try {
          return await this.publicationRepo.update(h.id, patch);
        } catch {
          return { ...h, ...patch };
        }
      })
    );
  }

  /**
   * Retourne l'état consolidé brouillon vs publication réelle + l'historique des publications.
   */
  async getPublicationStatusAndHistory(
    routerId: string,
    context: ExecutionContext
  ): Promise<CaptivePortalPublicationSummaryDto> {
    this.requireReadAccess(context);

    const router = await this.routerRepo.findById(routerId);
    if (!router) {
      throw new NotFoundError(`Routeur MikroTik introuvable avec l'identifiant "${routerId}"`);
    }

    const [draft, rawHistory] = await Promise.all([
      this.draftRepo.findByRouterId(routerId),
      this.publicationRepo.findByRouterId(routerId, 50),
    ]);
    const history = await this.closeInterruptedOperations(routerId, rawHistory);

    const isPublishingNow =
      CaptivePortalPublishService.activeInProcessLocks.has(routerId) ||
      history.some((h) => h.status === 'in_progress');

    let currentDraftPackageHash: string | null = null;
    if (draft) {
      try {
        const pkg = await this.preparePublishPackage(routerId, draft.hotspotDirectory || 'hotspot');
        currentDraftPackageHash = pkg.packageHash;
      } catch {
        currentDraftPackageHash = null;
      }
    }

    const lastPublication = history[0] || null;
    const lastSucceeded = history.find((h) => h.status === 'succeeded') || null;
    const isDraftDirty = Boolean(draft?.isDirty);

    const isSyncedWithPublished = Boolean(
      draft &&
        !isDraftDirty &&
        currentDraftPackageHash &&
        lastSucceeded &&
        lastSucceeded.packageHash === currentDraftPackageHash
    );

    let effectiveState: CaptivePortalPublicationSummaryDto['effectiveState'] = 'no_draft';
    if (isPublishingNow) {
      effectiveState = 'publishing';
    } else if (!draft) {
      effectiveState = 'no_draft';
    } else if (lastPublication?.status === 'failed' && !isSyncedWithPublished) {
      effectiveState = 'failed';
    } else if (isSyncedWithPublished) {
      effectiveState = 'published';
    } else if (isDraftDirty) {
      effectiveState = 'draft_unsaved';
    } else {
      effectiveState = 'draft_saved';
    }

    return {
      routerId,
      currentDraftPackageHash,
      isDraftDirty,
      isSyncedWithPublished,
      isPublishingNow,
      effectiveState,
      lastPublication,
      history,
    };
  }

  /**
   * Étapes 1 à 4 du parcours utilisateur : vérifie l'accessibilité du routeur cible,
   * inspecte les fichiers Hotspot existants et prépare le diff de confirmation avant toute modification.
   */
  async getPublishPreflight(
    routerId: string,
    context: ExecutionContext
  ): Promise<CaptivePortalPublishPreflightDto> {
    this.requirePublishAccess(context);

    const draft = await this.draftRepo.findByRouterId(routerId);
    if (!draft) {
      throw new NotFoundError(
        `Aucun brouillon de portail captif trouvé pour le routeur "${routerId}".`
      );
    }

    // Valider le paquet localement avant d'ouvrir la session RouterOS
    const localCheck = await this.preparePublishPackage(routerId, draft.hotspotDirectory || 'hotspot');

    const { router, client, decryptedCredentials } =
      await this.getAuthorizedRouterAndClient(routerId);

    try {
      const connInfo = await client.testConnection();
      const dirInfo = await client.getHotspotDirectoryInfo();

      const pkg =
        dirInfo.hotspotDirectory === (draft.hotspotDirectory || 'hotspot')
          ? localCheck
          : await this.preparePublishPackage(routerId, dirInfo.hotspotDirectory);
      const warnings = [...pkg.warnings];

      if (!dirInfo.exists) {
        warnings.push(
          `Le répertoire Hotspot "${dirInfo.hotspotDirectory}" n'existe pas encore sur le routeur ; il sera créé lors de la publication.`
        );
      }

      if (draft.isDirty) {
        warnings.push(
          'Des modifications récentes existent dans le brouillon ; elles seront incluses dans cette publication.'
        );
      }

      let remoteEntries: MikrotikHotspotFileEntry[] = [];
      if (dirInfo.exists) {
        remoteEntries = await client.listHotspotFiles(dirInfo.hotspotDirectory);
      }

      const remoteFileByRelPath = new Map<string, MikrotikHotspotFileEntry>();
      for (const entry of remoteEntries) {
        if (entry.type === 'file') {
          remoteFileByRelPath.set(entry.relativePath, entry);
        }
      }

      const pkgRelPaths = new Set(pkg.files.map((f) => f.relativePath));
      const filesDiff: PublishPreflightFileDiff[] = [];
      let toCreateCount = 0;
      let toUpdateCount = 0;
      let unchangedCount = 0;

      for (const file of pkg.files) {
        const remote = remoteFileByRelPath.get(file.relativePath);
        let action: 'create' | 'update' | 'unchanged' = 'create';
        if (remote) {
          action = remote.sizeBytes === file.sizeBytes ? 'update' : 'update';
          toUpdateCount++;
        } else {
          action = 'create';
          toCreateCount++;
        }

        const requiresFtpOnV6 =
          connInfo.rosMajorVersion === 'v6' &&
          (file.isBinary ||
            action === 'create' ||
            file.sizeBytes > ROUTEROS_V6_API_CONTENT_LIMIT_BYTES);

        filesDiff.push({
          relativePath: file.relativePath,
          fullRouterPath: `${dirInfo.hotspotDirectory}/${file.relativePath}`,
          action,
          localSizeBytes: file.sizeBytes,
          remoteSizeBytes: remote ? remote.sizeBytes : null,
          localSha256: file.sha256,
          requiresFtpOnV6,
        });
      }

      if (
        connInfo.rosMajorVersion === 'v6' &&
        filesDiff.some((f) => f.requiresFtpOnV6)
      ) {
        warnings.push(
          'RouterOS v6 détecté : le transfert de fichiers binaires, nouveaux ou > 4095 octets nécessite le service FTP (port 21) actif sur le MikroTik.'
        );
      }

      const history = await this.publicationRepo.findByRouterId(routerId, 10);
      const removable = await this.findFilesRemovedFromDraft(draft, pkgRelPaths, remoteEntries, history);
      const removableSet = new Set(removable.map((e) => e.relativePath));
      const preservedRemoteFiles = remoteEntries
        .filter((e) => e.type === 'file' && !pkgRelPaths.has(e.relativePath) && !removableSet.has(e.relativePath))
        .map((e) => e.relativePath);

      return {
        router: {
          id: router.id,
          name: router.name,
          identity: connInfo.identity,
          rosVersion: connInfo.rosMajorVersion,
          rawVersion: connInfo.rawVersion,
          model: connInfo.model ?? router.model ?? null,
          latencyMs: connInfo.latencyMs,
        },
        hotspot: {
          directory: dirInfo.hotspotDirectory,
          serverProfileName: dirInfo.serverProfileName,
          hotspotServerName: dirInfo.hotspotServerName,
          directoryExists: dirInfo.exists,
        },
        draft: {
          id: draft.id,
          isDirty: draft.isDirty,
          sourceBackupId: draft.sourceBackupId,
          sourceBackupVersion: draft.sourceBackupVersion,
          updatedAt: draft.updatedAt,
          packageHash: pkg.packageHash || localCheck.packageHash,
        },
        validation: {
          isValid: true,
          errors: [],
          warnings,
          totalFiles: pkg.totalFiles,
          totalBytes: pkg.totalBytes,
        },
        diff: {
          toCreateCount,
          toUpdateCount,
          unchangedCount,
          preservedRemoteFilesCount: preservedRemoteFiles.length,
          files: filesDiff,
          preservedRemoteFiles,
          removableFiles: removable.map((e) => ({
            relativePath: e.relativePath,
            fullRouterPath: `${dirInfo.hotspotDirectory}/${e.relativePath}`,
            sizeBytes: e.sizeBytes,
          })),
        },
        concurrency: {
          isLocked: CaptivePortalPublishService.activeInProcessLocks.has(routerId),
        },
        lastPublication: history[0] || null,
      };
    } catch (err: any) {
      return await this.handleRouterErrorAndRethrow(err, router, decryptedCredentials);
    }
  }

  /**
   * Fichiers du routeur que le brouillon ne contient plus alors qu'ils en faisaient partie :
   * présents dans le portail d'origine du brouillon (sa sauvegarde source) ou dans la dernière
   * publication réussie. Un fichier ajouté sur le routeur par quelqu'un d'autre n'est jamais concerné.
   */
  private async findFilesRemovedFromDraft(
    draft: { sourceBackupId: string },
    pkgRelPaths: Set<string>,
    remoteEntries: MikrotikHotspotFileEntry[],
    history: HotspotPortalPublicationEntity[]
  ): Promise<MikrotikHotspotFileEntry[]> {
    const known = new Set<string>();
    const sourceBackup = draft.sourceBackupId ? await this.backupRepo.findById(draft.sourceBackupId) : null;
    for (const f of sourceBackup?.files ?? []) known.add(f.relativePath);
    const lastPublish = history.find((h) => h.operation === 'publish' && h.status === 'succeeded');
    for (const f of lastPublish?.files ?? []) if (f.action !== 'removed') known.add(f.relativePath);
    return remoteEntries.filter(
      (e) =>
        e.type === 'file' &&
        e.isAllowedResource &&
        !pkgRelPaths.has(e.relativePath) &&
        known.has(e.relativePath)
    );
  }

  /**
   * Étapes 5 à 9 : Sauvegarde préalable obligatoire -> transfert contrôlé -> vérification d'intégrité
   * -> journalisation & mise à jour d'état (avec rollback automatique en cas d'échec/interruption).
   */
  async publishDraftToRouter(
    routerId: string,
    input: {
      confirmed: boolean;
      expectedPackageHash?: string;
      notes?: string;
      /** Fichiers retirés du brouillon à supprimer aussi du routeur (tels qu'affichés à l'administrateur). */
      removeRemotePaths?: string[];
    },
    context: ExecutionContext
  ): Promise<HotspotPortalPublicationEntity> {
    this.requirePublishAccess(context);

    if (!input || input.confirmed !== true) {
      throw new BadRequestError(
        'Confirmation explicite requise (`confirmed: true`) avant toute publication sur le routeur MikroTik.'
      );
    }

    const { router, client, decryptedCredentials } =
      await this.getAuthorizedRouterAndClient(routerId);

    const draft = await this.draftRepo.findByRouterId(routerId);
    if (!draft) {
      throw new NotFoundError(
        `Aucun brouillon de portail captif trouvé pour le routeur "${routerId}".`
      );
    }

    if (input.expectedPackageHash) {
      const preflightHashPkg = await this.preparePublishPackage(
        router.id,
        draft.hotspotDirectory || 'hotspot'
      );
      if (input.expectedPackageHash !== preflightHashPkg.packageHash) {
        throw new ConflictError(
          'Le contenu du brouillon a changé depuis l’étape de vérification. Veuillez relancer le contrôle avant de publier.'
        );
      }
    }

    const publicationId = generateEntityId('CPP');
    await this.acquireRouterLock(router.id, publicationId);
    CaptivePortalPublishService.progressByRouter.delete(router.id);
    this.setProgress(router.id, { operation: 'publish', phase: 'connexion' });
    // Une seule session API RouterOS pour toute l'opération (sinon une reconnexion complète par fichier)
    const shared = <T>(fn: () => Promise<T>): Promise<T> =>
      client.withSharedSession ? client.withSharedSession(fn) : fn();

    let createdPublication: HotspotPortalPublicationEntity | null = null;
    let prePublishBackup: HotspotPortalBackupEntity | null = null;
    const prePublishRemotePaths = new Set<string>();
    const writtenFiles: Array<{
      relativePath: string;
      fullRouterPath: string;
      existedBefore: boolean;
      transportUsed: string | null;
      sha256: string;
      sizeBytes: number;
    }> = [];
    let resolvedDirInfo: MikrotikHotspotDirectoryInfo | null = null;
    let remoteEntriesBefore: MikrotikHotspotFileEntry[] = [];

    try {
      // 1. Revalidation stricte du paquet local avant de toucher au routeur
      const preCheckPkg = await this.preparePublishPackage(
        router.id,
        draft.hotspotDirectory || 'hotspot'
      );
      if (input.expectedPackageHash && input.expectedPackageHash !== preCheckPkg.packageHash) {
        throw new ConflictError(
          'Le contenu du brouillon a changé depuis l’étape de vérification. Veuillez relancer le contrôle avant de publier.'
        );
      }

      // 2. Vérifier accessibilité et chemin Hotspot réel (v6 / v7)
      const { connInfo, dirInfo } = await shared(async () => ({
        connInfo: await client.testConnection(),
        dirInfo: await client.getHotspotDirectoryInfo(),
      }));
      resolvedDirInfo = dirInfo;

      const pkg = await this.preparePublishPackage(router.id, dirInfo.hotspotDirectory);

      createdPublication = await this.publicationRepo.create(
        {
          routerId: router.id,
          routerName: router.name,
          routerIdentity: connInfo.identity || null,
          rosVersion: connInfo.rosMajorVersion,
          hotspotDirectory: dirInfo.hotspotDirectory,
          serverProfileName: dirInfo.serverProfileName,
          operation: 'publish',
          status: 'in_progress',
          sourceDraftId: draft.id,
          sourceBackupId: draft.sourceBackupId,
          preOperationBackupId: null,
          preOperationBackupVersion: null,
          packageHash: pkg.packageHash,
          filesPlannedCount: pkg.totalFiles,
          filesUploadedCount: 0,
          filesVerifiedCount: 0,
          filesRemovedOnRollbackCount: 0,
          totalBytesTransferred: 0,
          files: [],
          warnings: [...pkg.warnings],
          errorMessage: null,
          rollbackStatus: 'not_needed',
          rollbackMessage: null,
          actorId: context.actorId,
          actorRole: context.actorRole,
          notes: input.notes?.trim() || null,
          startedAt: new Date(),
          completedAt: null,
        },
        publicationId
      );

      // 3. Sauvegarde préalable obligatoire avant toute modification physique sur le MikroTik
      if (dirInfo.exists) {
        remoteEntriesBefore = await client.listHotspotFiles(dirInfo.hotspotDirectory);
        const unretrievableCollisions: string[] = [];

        for (const entry of remoteEntriesBefore) {
          if (entry.type === 'file') {
            prePublishRemotePaths.add(entry.relativePath);
            const willOverwrite = pkg.files.some((f) => f.relativePath === entry.relativePath);
            if (willOverwrite && entry.isAllowedResource && !entry.apiRetrievable) {
              unretrievableCollisions.push(entry.relativePath);
            }
          }
        }

        if (unretrievableCollisions.length > 0) {
          throw new ConflictError(
            `Publication bloquée par sécurité : impossible de sauvegarder au préalable le(s) fichier(s) existant(s) (${unretrievableCollisions.join(', ')}) avant écrasement.`
          );
        }

        prePublishBackup = await this.fileService.retrieveAndBackupHotspotPortal(
          router.id,
          context,
          {
            triggerReason: 'pre_publish',
            onProgress: (done, total, currentFile) =>
              this.setProgress(router.id, { phase: 'sauvegarde', done, total, currentFile }),
          }
        );

        if (prePublishBackup.status === 'failed' || prePublishBackup.filesFailedCount > 0) {
          throw new ServiceUnavailableError(
            `Sauvegarde préalable du portail existant incomplète (statut: ${prePublishBackup.status}). Publication annulée sans modification du MikroTik.`
          );
        }

        createdPublication = await this.publicationRepo.update(publicationId, {
          preOperationBackupId: prePublishBackup.id,
          preOperationBackupVersion: prePublishBackup.version,
        });
      }

      // 4. Transfert contrôlé des seuls fichiers du portail réellement modifiés.
      // La sauvegarde préalable vient de lire chaque fichier du routeur : même empreinte SHA-256 = identique,
      // inutile de le renvoyer (c'était l'essentiel du temps de publication à travers le tunnel).
      const remoteShaBefore = new Map<string, string>();
      for (const f of prePublishBackup?.files ?? []) {
        if (f.status === 'saved' && f.sha256) remoteShaBefore.set(f.relativePath, f.sha256);
      }
      const unchangedPaths = new Set(
        pkg.files.filter((f) => remoteShaBefore.get(f.relativePath) === f.sha256).map((f) => f.relativePath)
      );
      const filesToSend = pkg.files.filter((f) => !unchangedPaths.has(f.relativePath));

      let totalBytesTransferred = 0;
      const recordByPath = new Map<string, HotspotPublishedFileRecord>();
      const fileRecords: HotspotPublishedFileRecord[] = pkg.files.map((file) => {
        const existedBefore = prePublishRemotePaths.has(file.relativePath);
        const record: HotspotPublishedFileRecord = {
          relativePath: file.relativePath,
          fullRouterPath: `${dirInfo.hotspotDirectory}/${file.relativePath}`,
          action: unchangedPaths.has(file.relativePath) ? 'unchanged' : existedBefore ? 'updated' : 'created',
          sizeBytes: file.sizeBytes,
          sha256: file.sha256,
          verified: false,
          transportUsed: null,
          errorMessage: null,
        };
        recordByPath.set(file.relativePath, record);
        return record;
      });

      // Tous les fichiers à envoyer sont comptés comme « touchés » avant l'envoi : en cas de coupure,
      // l'annulation automatique les remet tous dans leur état d'origine (restaurer un fichier intact est sans risque).
      for (const file of filesToSend) {
        writtenFiles.push({
          relativePath: file.relativePath,
          fullRouterPath: `${dirInfo.hotspotDirectory}/${file.relativePath}`,
          existedBefore: prePublishRemotePaths.has(file.relativePath),
          transportUsed: null,
          sha256: file.sha256,
          sizeBytes: file.sizeBytes,
        });
      }
      this.setProgress(router.id, {
        phase: 'envoi',
        done: 0,
        total: filesToSend.length,
        skippedUnchanged: unchangedPaths.size,
      });

      const onWritten = (writeRes: MikrotikHotspotWriteResult, index: number) => {
        const record = recordByPath.get(writeRes.relativePath);
        if (record) {
          record.fullRouterPath = writeRes.name;
          record.transportUsed = writeRes.transportUsed;
        }
        const written = writtenFiles.find((w) => w.relativePath === writeRes.relativePath);
        if (written) {
          written.fullRouterPath = writeRes.name;
          written.transportUsed = writeRes.transportUsed;
        }
        totalBytesTransferred += writeRes.sizeBytes;
        this.setProgress(router.id, {
          phase: 'envoi',
          done: index + 1,
          total: filesToSend.length,
          currentFile: writeRes.relativePath,
        });
      };

      if (filesToSend.length > 0) {
        await shared(async () => {
          if (client.writeHotspotFiles) {
            let n = 0;
            await client.writeHotspotFiles(
              filesToSend.map((f) => ({
                relativePath: f.relativePath,
                contentBuffer: f.buffer,
                maxSizeBytes: f.maxAllowedBytes,
              })),
              { hotspotDirectory: dirInfo.hotspotDirectory, onFile: (r) => onWritten(r, n++) }
            );
          } else {
            for (let i = 0; i < filesToSend.length; i++) {
              const f = filesToSend[i];
              const writeRes = await client.writeHotspotFile(f.relativePath, f.buffer, {
                hotspotDirectory: dirInfo.hotspotDirectory,
                maxSizeBytes: f.maxAllowedBytes,
              });
              onWritten(writeRes, i);
            }
          }
        });
      }

      // 5. Vérification réelle de présence et d'intégrité (taille + SHA-256) sur le MikroTik.
      // Fichiers envoyés : relus et comparés. Fichiers inchangés : présence et taille contrôlées ici,
      // leur contenu vient d'être lu par la sauvegarde préalable (même empreinte SHA-256).
      this.setProgress(router.id, { phase: 'verification', done: 0, total: filesToSend.length });
      let filesVerifiedCount = 0;
      await shared(async () => {
      const remoteEntriesAfter = await client.listHotspotFiles(dirInfo.hotspotDirectory);
      const remoteMapAfter = new Map<string, MikrotikHotspotFileEntry>(
        remoteEntriesAfter.filter((e) => e.type === 'file').map((e) => [e.relativePath, e])
      );
      if (client.prefetchHotspotFiles && filesToSend.length > 0) {
        await client.prefetchHotspotFiles(
          filesToSend.map((f) => ({
            relativePath: f.relativePath,
            sizeBytes: remoteMapAfter.get(f.relativePath)?.sizeBytes ?? f.sizeBytes,
          })),
          { hotspotDirectory: dirInfo.hotspotDirectory }
        );
      }

      let verifiedSent = 0;
      for (let i = 0; i < pkg.files.length; i++) {
        const expected = pkg.files[i];
        const remoteEntry = remoteMapAfter.get(expected.relativePath);
        if (!remoteEntry) {
          throw new MikrotikInvalidResponseError(
            `Vérification post-publication échouée : "${expected.relativePath}" est absent sur le MikroTik.`
          );
        }
        if (remoteEntry.sizeBytes !== expected.sizeBytes) {
          throw new MikrotikInvalidResponseError(
            `Vérification post-publication échouée pour "${expected.relativePath}" : taille distante (${remoteEntry.sizeBytes} o) != attendue (${expected.sizeBytes} o).`
          );
        }

        if (unchangedPaths.has(expected.relativePath)) {
          fileRecords[i].verified = true;
          filesVerifiedCount++;
          continue;
        }

        this.setProgress(router.id, {
          phase: 'verification',
          done: verifiedSent++,
          total: filesToSend.length,
          currentFile: expected.relativePath,
        });
        const remoteRead = await client.readHotspotFile(expected.relativePath, {
          hotspotDirectory: dirInfo.hotspotDirectory,
          maxSizeBytes: expected.maxAllowedBytes,
        });
        if (
          remoteRead.sha256 !== expected.sha256 ||
          remoteRead.sizeBytes !== expected.sizeBytes
        ) {
          throw new MikrotikInvalidResponseError(
            `Échec d'intégrité SHA-256 après transfert pour "${expected.relativePath}" (attendu: ${expected.sha256}, distant: ${remoteRead.sha256}).`
          );
        }

        fileRecords[i].verified = true;
        filesVerifiedCount++;
      }
      });

      // 5 ter. Suppression demandée des fichiers retirés du brouillon. Seuls ceux que l'administrateur a vus
      // dans la liste ET qui restent éligibles maintenant ET qui figurent dans la sauvegarde préalable
      // (donc récupérables par « Restaurer ») sont supprimés.
      const requestedRemovals = new Set(input.removeRemotePaths ?? []);
      if (requestedRemovals.size > 0 && prePublishBackup) {
        const history = await this.publicationRepo.findByRouterId(router.id, 10);
        const eligible = await this.findFilesRemovedFromDraft(
          draft,
          new Set(pkg.files.map((f) => f.relativePath)),
          remoteEntriesBefore,
          history
        );
        const backedUp = new Set(
          prePublishBackup.files.filter((f) => f.status === 'saved').map((f) => f.relativePath)
        );
        const toRemove = eligible.filter(
          (e) => requestedRemovals.has(e.relativePath) && backedUp.has(e.relativePath)
        );
        if (toRemove.length > 0) {
          this.setProgress(router.id, { phase: 'suppression', done: 0, total: toRemove.length });
          await shared(async () => {
            for (let i = 0; i < toRemove.length; i++) {
              const entry = toRemove[i];
              this.setProgress(router.id, {
                phase: 'suppression',
                done: i,
                total: toRemove.length,
                currentFile: entry.relativePath,
              });
              // Compté avant la suppression : l'annulation automatique le remettra depuis la sauvegarde
              writtenFiles.push({
                relativePath: entry.relativePath,
                fullRouterPath: `${dirInfo.hotspotDirectory}/${entry.relativePath}`,
                existedBefore: true,
                transportUsed: null,
                sha256: '',
                sizeBytes: entry.sizeBytes,
              });
              await client.removeHotspotFile(entry.relativePath, { hotspotDirectory: dirInfo.hotspotDirectory });
            }
            const after = await client.listHotspotFiles(dirInfo.hotspotDirectory);
            const stillThere = toRemove.filter((e) =>
              after.some((a) => a.type === 'file' && a.relativePath === e.relativePath)
            );
            if (stillThere.length > 0) {
              throw new MikrotikInvalidResponseError(
                `Suppression non confirmée par le routeur pour : ${stillThere.map((e) => e.relativePath).join(', ')}`
              );
            }
          });
          for (const entry of toRemove) {
            fileRecords.push({
              relativePath: entry.relativePath,
              fullRouterPath: `${dirInfo.hotspotDirectory}/${entry.relativePath}`,
              action: 'removed',
              sizeBytes: entry.sizeBytes,
              sha256: backedUpSha(prePublishBackup, entry.relativePath),
              verified: true,
              transportUsed: null,
              errorMessage: null,
            });
          }
        }
      }

      this.setProgress(router.id, { phase: 'finalisation' });

      // 5 bis. Portail à composants Mikxalink : le client doit pouvoir joindre l'application,
      // l'API et le paiement avant d'être connecté. Non bloquant : le portail est déjà en place.
      const postPublishWarnings: string[] = [];
      if (
        this.walledGardenEnsurer &&
        pkg.files.some((f) => f.relativePath === MIKXALINK_RUNTIME_FILE_PATH)
      ) {
        try {
          const wgMessage = await this.walledGardenEnsurer(router.id);
          if (wgMessage) postPublishWarnings.push(wgMessage);
        } catch (wgErr: any) {
          postPublishWarnings.push(
            `Portail publié, mais le Walled Garden du parcours d'achat n'a pas pu être vérifié : ${this.sanitizeError(
              wgErr,
              router,
              decryptedCredentials
            )}. Sans ces autorisations, les clients ne pourront pas payer avant d'être connectés : relancez la synchronisation du Walled Garden depuis la fiche du routeur.`
          );
        }
      }

      // 6. Finalisation et mise à jour des états
      const completedAt = new Date();
      const finalized = await this.publicationRepo.update(publicationId, {
        status: 'succeeded',
        ...(postPublishWarnings.length > 0
          ? { warnings: [...pkg.warnings, ...postPublishWarnings] }
          : {}),
        filesUploadedCount: writtenFiles.length,
        filesVerifiedCount,
        totalBytesTransferred,
        files: fileRecords,
        errorMessage: null,
        rollbackStatus: 'not_needed',
        completedAt,
      });

      const updatedDraft: HotspotPortalDraftEntity = {
        ...draft,
        hotspotDirectory: dirInfo.hotspotDirectory,
        isDirty: false,
        status: 'ready_for_review',
        lastPublicationId: finalized.id,
        lastPublishedAt: completedAt,
        lastPublishedByUserId: context.actorId,
        lastPublishedPackageHash: pkg.packageHash,
        lastPublicationStatus: 'succeeded',
        updatedAt: completedAt,
      };
      await this.draftRepo.save(updatedDraft);

      await this.routerRepo.update(router.id, {
        status: 'online',
        rosVersion: connInfo.rosMajorVersion,
        model: connInfo.model ?? router.model,
        lastSeenAt: completedAt,
      });

      await this.auditLogRepo.createLog({
        action: 'captive_portal.publish',
        actorId: context.actorId,
        actorRole: context.actorRole,
        targetEntity: 'hotspot_portal_publications',
        targetId: finalized.id,
        changes: {
          after: {
            publicationId: finalized.id,
            routerId: router.id,
            routerName: router.name,
            rosVersion: connInfo.rosMajorVersion,
            hotspotDirectory: dirInfo.hotspotDirectory,
            prePublishBackupId: prePublishBackup?.id ?? null,
            packageHash: pkg.packageHash,
            filesUploadedCount: finalized.filesUploadedCount,
            filesVerifiedCount: finalized.filesVerifiedCount,
            totalBytesTransferred: finalized.totalBytesTransferred,
          },
        },
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });

      return finalized;
    } catch (err: any) {
      const safeMsg = this.sanitizeError(err, router, decryptedCredentials);

      let rollbackStatus: PortalPublicationRollbackStatus = 'not_needed';
      let rollbackMessage: string | null = null;
      let filesRemovedOnRollbackCount = 0;

      if (writtenFiles.length > 0 && resolvedDirInfo) {
        try {
          const rollbackRes = await this.executeAutomaticRollback(
            router,
            client,
            resolvedDirInfo.hotspotDirectory,
            writtenFiles,
            prePublishBackup
          );
          rollbackStatus = rollbackRes.success ? 'rolled_back' : 'rollback_failed';
          rollbackMessage = rollbackRes.message;
          filesRemovedOnRollbackCount = rollbackRes.removedCount;
        } catch (rbErr: any) {
          rollbackStatus = 'rollback_failed';
          rollbackMessage = `Échec du rollback automatique : ${this.sanitizeError(
            rbErr,
            router,
            decryptedCredentials
          )}. Restauration manuelle recommandée via la sauvegarde ${prePublishBackup?.id || 'la plus récente'}.`;
        }
      }

      if (createdPublication) {
        await this.publicationRepo.update(createdPublication.id, {
          status: 'failed',
          filesUploadedCount: writtenFiles.length,
          filesRemovedOnRollbackCount,
          errorMessage: safeMsg,
          rollbackStatus,
          rollbackMessage,
          completedAt: new Date(),
        });

        await this.draftRepo.save({
          ...draft,
          lastPublicationId: createdPublication.id,
          lastPublicationStatus: 'failed',
          updatedAt: new Date(),
        });

        try {
          await this.auditLogRepo.createLog({
            action: 'captive_portal.publish_failed',
            actorId: context.actorId,
            actorRole: context.actorRole,
            targetEntity: 'hotspot_portal_publications',
            targetId: createdPublication.id,
            changes: {
              after: {
                publicationId: createdPublication.id,
                routerId: router.id,
                prePublishBackupId: prePublishBackup?.id ?? null,
                rollbackStatus,
                rollbackMessage,
                errorMessage: safeMsg,
              },
            },
            ipAddress: context.ipAddress ?? null,
            userAgent: context.userAgent ?? null,
          });
        } catch {
          // Audit non bloquant lors du rollback d'erreur
        }
      }

      const alertSuffix =
        rollbackStatus === 'rolled_back'
          ? `Rollback automatique effectué depuis la sauvegarde v${prePublishBackup?.version ?? '?'}`
          : rollbackStatus === 'rollback_failed'
          ? `ALERTE : rollback automatique incomplet (${rollbackMessage})`
          : prePublishBackup
          ? `Aucune écriture engagée ; sauvegarde préalable v${prePublishBackup.version} préservée`
          : undefined;

      return await this.handleRouterErrorAndRethrow(err, router, decryptedCredentials, alertSuffix);
    } finally {
      await this.releaseRouterLock(router.id, publicationId);
      this.clearProgress(router.id);
    }
  }

  private async executeAutomaticRollback(
    router: RouterEntity,
    client: IMikrotikClient,
    hotspotDirectory: string,
    writtenFiles: Array<{ relativePath: string; existedBefore: boolean }>,
    prePublishBackup: HotspotPortalBackupEntity | null
  ): Promise<{ success: boolean; removedCount: number; message: string }> {
    const failures: string[] = [];
    let restoredCount = 0;
    let removedCount = 0;

    // 1. Restaurer les fichiers écrasés à partir de la sauvegarde préalable vérifiée sur disque
    if (prePublishBackup) {
      const savedMap = new Map(
        prePublishBackup.files
          .filter((f) => f.status === 'saved')
          .map((f) => [f.relativePath, f])
      );

      for (const written of writtenFiles) {
        if (!written.existedBefore) continue;
        const backupRecord = savedMap.get(written.relativePath);
        if (!backupRecord) {
          failures.push(`${written.relativePath} (absent de la sauvegarde préalable)`);
          continue;
        }
        try {
          const buf = await this.backupStorage.readBackupFile(
            router.id,
            prePublishBackup.version,
            prePublishBackup.id,
            backupRecord.relativePath,
            backupRecord.sha256
          );
          await client.writeHotspotFile(backupRecord.relativePath, buf, {
            hotspotDirectory,
          });
          restoredCount++;
        } catch (err: any) {
          failures.push(`${written.relativePath} (${err?.message || 'erreur écriture'})`);
        }
      }
    }

    // 2. Retirer uniquement les nouveaux fichiers ajoutés pendant la publication avortée
    for (const written of writtenFiles) {
      if (written.existedBefore) continue;
      try {
        await client.removeHotspotFile(written.relativePath, { hotspotDirectory });
        removedCount++;
      } catch (err: any) {
        failures.push(`suppression ${written.relativePath} (${err?.message || 'erreur'})`);
      }
    }

    if (failures.length === 0) {
      return {
        success: true,
        removedCount,
        message: `Portail précédent restauré automatiquement (${restoredCount} fichier(s) restauré(s), ${removedCount} nouveau(x) fichier(s) nettoyé(s)).`,
      };
    }

    return {
      success: false,
      removedCount,
      message: `Rollback partiel : échec sur ${failures.join('; ')}.`,
    };
  }

  /**
   * Restaure explicitement une sauvegarde versionnée antérieure sur le routeur MikroTik physique.
   */
  async restoreBackupToRouter(
    routerId: string,
    backupId: string,
    input: { confirmed: boolean; notes?: string },
    context: ExecutionContext
  ): Promise<HotspotPortalPublicationEntity> {
    this.requirePublishAccess(context);

    if (!input || input.confirmed !== true) {
      throw new BadRequestError(
        'Confirmation explicite requise (`confirmed: true`) avant toute restauration sur le routeur MikroTik.'
      );
    }

    const { router, client, decryptedCredentials } =
      await this.getAuthorizedRouterAndClient(routerId);

    const backup = await this.backupRepo.findById(backupId);
    if (!backup || backup.routerId !== router.id) {
      throw new NotFoundError(
        `Sauvegarde de portail captif introuvable (${backupId}) pour le routeur "${router.id}"`
      );
    }

    if (backup.status === 'failed' || backup.status === 'in_progress') {
      throw new BadRequestError(
        `Impossible de restaurer la sauvegarde v${backup.version} (statut invalide : "${backup.status}").`
      );
    }

    const savedRecords = backup.files.filter((f) => f.status === 'saved');
    if (savedRecords.length === 0) {
      throw new BadRequestError(
        `La sauvegarde v${backup.version} ne contient aucun fichier restaurable.`
      );
    }

    const publicationId = generateEntityId('CPP');
    await this.acquireRouterLock(router.id, publicationId);
    CaptivePortalPublishService.progressByRouter.delete(router.id);
    this.setProgress(router.id, { operation: 'restore', phase: 'connexion' });
    // Même mécanique que la publication : une seule session RouterOS pour toute l'opération
    const shared = <T>(fn: () => Promise<T>): Promise<T> =>
      client.withSharedSession ? client.withSharedSession(fn) : fn();

    let createdPublication: HotspotPortalPublicationEntity | null = null;
    let preRestoreBackup: HotspotPortalBackupEntity | null = null;
    const preRestoreRemotePaths = new Set<string>();
    const writtenFiles: Array<{ relativePath: string; existedBefore: boolean }> = [];
    let resolvedDirInfo: MikrotikHotspotDirectoryInfo | null = null;

    try {
      // 1. Lire et vérifier l'intégrité SHA-256 de tous les fichiers sauvegardés sur disque AVANT de toucher au routeur
      const preparedFiles: ValidatedPackageFile[] = [];
      for (const record of savedRecords) {
        const buf = await this.backupStorage.readBackupFile(
          backup.routerId,
          backup.version,
          backup.id,
          record.relativePath,
          record.sha256
        );
        const check = validatePortalPackageEntry(
          backup.hotspotDirectory,
          record.relativePath,
          buf.length
        );
        const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
        preparedFiles.push({
          relativePath: check.relativePath,
          baseName: check.baseName,
          sizeBytes: buf.length,
          sha256,
          isMainLoginFile: check.relativePath.toLowerCase() === 'login.html',
          isBinary: check.classified.isBinary,
          maxAllowedBytes: check.maxAllowedBytes,
          buffer: buf,
        });
      }

      preparedFiles.sort((a, b) => {
        if (a.isMainLoginFile !== b.isMainLoginFile) {
          return a.isMainLoginFile ? 1 : -1;
        }
        return a.relativePath.localeCompare(b.relativePath, 'en');
      });

      const packageHash = CaptivePortalPublishService.computePackageHash(preparedFiles);

      // 2. Connexion et résolution du répertoire Hotspot actif sur le routeur
      const { connInfo, dirInfo } = await shared(async () => ({
        connInfo: await client.testConnection(),
        dirInfo: await client.getHotspotDirectoryInfo(),
      }));
      resolvedDirInfo = dirInfo;

      createdPublication = await this.publicationRepo.create(
        {
          routerId: router.id,
          routerName: router.name,
          routerIdentity: connInfo.identity || null,
          rosVersion: connInfo.rosMajorVersion,
          hotspotDirectory: dirInfo.hotspotDirectory,
          serverProfileName: dirInfo.serverProfileName,
          operation: 'restore',
          status: 'in_progress',
          sourceDraftId: null,
          sourceBackupId: backup.id,
          preOperationBackupId: null,
          preOperationBackupVersion: null,
          packageHash,
          filesPlannedCount: preparedFiles.length,
          filesUploadedCount: 0,
          filesVerifiedCount: 0,
          filesRemovedOnRollbackCount: 0,
          totalBytesTransferred: 0,
          files: [],
          warnings: [],
          errorMessage: null,
          rollbackStatus: 'not_needed',
          rollbackMessage: null,
          actorId: context.actorId,
          actorRole: context.actorRole,
          notes: input.notes?.trim() || `Restauration de la sauvegarde v${backup.version}`,
          startedAt: new Date(),
          completedAt: null,
        },
        publicationId
      );

      // 3. Sauvegarde de sécurité de l'état courant avant restauration
      if (dirInfo.exists) {
        const remoteEntriesBefore = await shared(() => client.listHotspotFiles(dirInfo.hotspotDirectory));
        for (const e of remoteEntriesBefore) {
          if (e.type === 'file') {
            preRestoreRemotePaths.add(e.relativePath);
          }
        }

        preRestoreBackup = await this.fileService.retrieveAndBackupHotspotPortal(
          router.id,
          context,
          {
            triggerReason: 'pre_restore',
            onProgress: (done, total, currentFile) =>
              this.setProgress(router.id, { phase: 'sauvegarde', done, total, currentFile }),
          }
        );
        if (preRestoreBackup.status === 'failed' || preRestoreBackup.filesFailedCount > 0) {
          throw new ServiceUnavailableError(
            `Impossible de sécuriser l'état actuel avant restauration (statut sauvegarde: ${preRestoreBackup.status}).`
          );
        }

        await this.publicationRepo.update(publicationId, {
          preOperationBackupId: preRestoreBackup.id,
          preOperationBackupVersion: preRestoreBackup.version,
        });
      }

      // 4. Envoi des seuls fichiers différents de l'état actuel (la sauvegarde de sécurité vient de lire
      // chaque fichier du routeur : même empreinte SHA-256 = identique, inutile de le renvoyer).
      const remoteShaBefore = new Map<string, string>();
      for (const f of preRestoreBackup?.files ?? []) {
        if (f.status === 'saved' && f.sha256) remoteShaBefore.set(f.relativePath, f.sha256);
      }
      const unchangedPaths = new Set(
        preparedFiles.filter((f) => remoteShaBefore.get(f.relativePath) === f.sha256).map((f) => f.relativePath)
      );
      const filesToSend = preparedFiles.filter((f) => !unchangedPaths.has(f.relativePath));

      let totalBytesTransferred = 0;
      const recordByPath = new Map<string, HotspotPublishedFileRecord>();
      const fileRecords: HotspotPublishedFileRecord[] = preparedFiles.map((file) => {
        const record: HotspotPublishedFileRecord = {
          relativePath: file.relativePath,
          fullRouterPath: `${dirInfo.hotspotDirectory}/${file.relativePath}`,
          action: unchangedPaths.has(file.relativePath) ? 'unchanged' : 'restored',
          sizeBytes: file.sizeBytes,
          sha256: file.sha256,
          verified: false,
          transportUsed: null,
          errorMessage: null,
        };
        recordByPath.set(file.relativePath, record);
        return record;
      });
      // Comptés « touchés » avant l'envoi : en cas de coupure, l'annulation automatique remet l'état d'avant
      for (const file of filesToSend) {
        writtenFiles.push({ relativePath: file.relativePath, existedBefore: preRestoreRemotePaths.has(file.relativePath) });
      }
      this.setProgress(router.id, { phase: 'envoi', done: 0, total: filesToSend.length, skippedUnchanged: unchangedPaths.size });

      const onWritten = (writeRes: MikrotikHotspotWriteResult, index: number) => {
        const record = recordByPath.get(writeRes.relativePath);
        if (record) {
          record.fullRouterPath = writeRes.name;
          record.transportUsed = writeRes.transportUsed;
        }
        totalBytesTransferred += writeRes.sizeBytes;
        this.setProgress(router.id, {
          phase: 'envoi',
          done: index + 1,
          total: filesToSend.length,
          currentFile: writeRes.relativePath,
        });
      };

      if (filesToSend.length > 0) {
        await shared(async () => {
          if (client.writeHotspotFiles) {
            let n = 0;
            await client.writeHotspotFiles(
              filesToSend.map((f) => ({
                relativePath: f.relativePath,
                contentBuffer: f.buffer,
                maxSizeBytes: f.maxAllowedBytes,
              })),
              { hotspotDirectory: dirInfo.hotspotDirectory, onFile: (r) => onWritten(r, n++) }
            );
          } else {
            for (let i = 0; i < filesToSend.length; i++) {
              const f = filesToSend[i];
              const writeRes = await client.writeHotspotFile(f.relativePath, f.buffer, {
                hotspotDirectory: dirInfo.hotspotDirectory,
                maxSizeBytes: f.maxAllowedBytes,
              });
              onWritten(writeRes, i);
            }
          }
        });
      }

      // 5. Vérification réelle : présence et taille de tout, relecture SHA-256 des fichiers envoyés
      this.setProgress(router.id, { phase: 'verification', done: 0, total: filesToSend.length });
      let filesVerifiedCount = 0;
      await shared(async () => {
        const remoteEntriesAfter = await client.listHotspotFiles(dirInfo.hotspotDirectory);
        const remoteMapAfter = new Map<string, MikrotikHotspotFileEntry>(
          remoteEntriesAfter.filter((e) => e.type === 'file').map((e) => [e.relativePath, e])
        );
        if (client.prefetchHotspotFiles && filesToSend.length > 0) {
          await client.prefetchHotspotFiles(
            filesToSend.map((f) => ({
              relativePath: f.relativePath,
              sizeBytes: remoteMapAfter.get(f.relativePath)?.sizeBytes ?? f.sizeBytes,
            })),
            { hotspotDirectory: dirInfo.hotspotDirectory }
          );
        }
        let verifiedSent = 0;
        for (let i = 0; i < preparedFiles.length; i++) {
          const expected = preparedFiles[i];
          const remoteEntry = remoteMapAfter.get(expected.relativePath);
          if (!remoteEntry || remoteEntry.sizeBytes !== expected.sizeBytes) {
            throw new MikrotikInvalidResponseError(
              `Vérification après restauration échouée pour "${expected.relativePath}".`
            );
          }
          if (unchangedPaths.has(expected.relativePath)) {
            fileRecords[i].verified = true;
            filesVerifiedCount++;
            continue;
          }
          this.setProgress(router.id, {
            phase: 'verification',
            done: verifiedSent++,
            total: filesToSend.length,
            currentFile: expected.relativePath,
          });
          const remoteRead = await client.readHotspotFile(expected.relativePath, {
            hotspotDirectory: dirInfo.hotspotDirectory,
            maxSizeBytes: expected.maxAllowedBytes,
          });
          if (remoteRead.sha256 !== expected.sha256 || remoteRead.sizeBytes !== expected.sizeBytes) {
            throw new MikrotikInvalidResponseError(
              `Échec d'intégrité SHA-256 après restauration pour "${expected.relativePath}".`
            );
          }
          fileRecords[i].verified = true;
          filesVerifiedCount++;
        }
      });
      this.setProgress(router.id, { phase: 'finalisation' });

      const completedAt = new Date();
      const finalized = await this.publicationRepo.update(publicationId, {
        status: 'succeeded',
        filesUploadedCount: writtenFiles.length,
        filesVerifiedCount,
        totalBytesTransferred,
        files: fileRecords,
        errorMessage: null,
        rollbackStatus: 'not_needed',
        completedAt,
      });

      const currentDraft = await this.draftRepo.findByRouterId(router.id);
      if (currentDraft) {
        await this.draftRepo.save({
          ...currentDraft,
          lastPublicationId: finalized.id,
          lastPublishedAt: completedAt,
          lastPublishedByUserId: context.actorId,
          lastPublishedPackageHash: packageHash,
          lastPublicationStatus: 'succeeded',
          updatedAt: completedAt,
        });
      }

      await this.auditLogRepo.createLog({
        action: 'captive_portal.restore',
        actorId: context.actorId,
        actorRole: context.actorRole,
        targetEntity: 'hotspot_portal_publications',
        targetId: finalized.id,
        changes: {
          after: {
            publicationId: finalized.id,
            routerId: router.id,
            restoredBackupId: backup.id,
            restoredBackupVersion: backup.version,
            preRestoreBackupId: preRestoreBackup?.id ?? null,
            packageHash,
            filesVerifiedCount,
            totalBytesTransferred,
          },
        },
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });

      return finalized;
    } catch (err: any) {
      const safeMsg = this.sanitizeError(err, router, decryptedCredentials);
      let rollbackStatus: PortalPublicationRollbackStatus = 'not_needed';
      let rollbackMessage: string | null = null;
      let filesRemovedOnRollbackCount = 0;

      if (writtenFiles.length > 0 && resolvedDirInfo) {
        try {
          const dirForRollback = resolvedDirInfo.hotspotDirectory;
          this.setProgress(router.id, { phase: 'annulation' });
          const rollbackRes = await shared(() =>
            this.executeAutomaticRollback(router, client, dirForRollback, writtenFiles, preRestoreBackup)
          );
          rollbackStatus = rollbackRes.success ? 'rolled_back' : 'rollback_failed';
          rollbackMessage = rollbackRes.message;
          filesRemovedOnRollbackCount = rollbackRes.removedCount;
        } catch (rbErr: any) {
          rollbackStatus = 'rollback_failed';
          rollbackMessage = `Échec du rollback après restauration interrompue : ${this.sanitizeError(
            rbErr,
            router,
            decryptedCredentials
          )}`;
        }
      }

      if (createdPublication) {
        await this.publicationRepo.update(createdPublication.id, {
          status: 'failed',
          filesUploadedCount: writtenFiles.length,
          filesRemovedOnRollbackCount,
          errorMessage: safeMsg,
          rollbackStatus,
          rollbackMessage,
          completedAt: new Date(),
        });
      }

      return await this.handleRouterErrorAndRethrow(err, router, decryptedCredentials, rollbackMessage || undefined);
    } finally {
      await this.releaseRouterLock(router.id, publicationId);
      this.clearProgress(router.id);
    }
  }
}

