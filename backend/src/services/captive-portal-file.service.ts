import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import {
  IRouterRepository,
  IWifiZoneRepository,
  IAuditLogRepository,
} from '../repositories/interfaces/repository.interfaces';
import {
  IHotspotPortalBackupRepository,
  HotspotPortalBackupEntity,
  HotspotBackupFileRecord,
  HotspotBackupTriggerReason,
} from '../repositories/firestore/captive-portal-backup.repository';
import {
  IMikrotikClient,
  IMikrotikClientFactory,
  MikrotikHotspotFileEntry,
  HotspotFileCategory,
  MikrotikUnreachableError,
  MikrotikTimeoutError,
  MikrotikAuthenticationError,
  MikrotikInvalidResponseError,
  validateAndResolveHotspotPath,
  buildMikrotikConnectionConfig,
} from '../network/mikrotik';
import { RouterEntity, RouterStatus, RouterOSVersion } from '../domain/types';
import { ExecutionContext } from './interfaces/context.interface';
import {
  ForbiddenError,
  NotFoundError,
  BadRequestError,
  ConflictError,
  ServiceUnavailableError,
} from '../errors/AppError';
import {
  RouterCryptoUtil,
  RouterCredentialsPayload,
} from '../domain/utils/router-crypto.utils';
import {
  redactSensitiveText,
} from '../domain/utils/security.utils';
import { generateEntityId } from '../domain/utils/id-generator';

export interface CaptivePortalRouterSummaryDto {
  id: string;
  name: string;
  model: string | null;
  rosVersion: RouterOSVersion;
  status: RouterStatus;
  zoneIds: string[];
  zoneNames: string[];
  lastSeenAt: Date | null;
}

export interface HotspotFileTreeNode {
  name: string;
  relativePath: string;
  type: 'directory' | 'file';
  category: HotspotFileCategory;
  sizeBytes: number;
  isMainLoginFile: boolean;
  isTextPreviewable: boolean;
  apiRetrievable: boolean;
  children?: HotspotFileTreeNode[];
}

export interface HotspotFilesExplorationResult {
  router: {
    id: string;
    name: string;
    identity: string;
    rosVersion: RouterOSVersion;
    rawVersion: string;
    model: string | null;
    status: RouterStatus;
    zoneIds: string[];
    latencyMs: number;
  };
  hotspot: {
    directory: string;
    serverProfileName: string;
    hotspotServerName: string | null;
    exists: boolean;
    hasMainLoginFile: boolean;
    mainLoginFilePath: string | null;
  };
  summary: {
    totalDirectories: number;
    totalFiles: number;
    totalSizeBytes: number;
    htmlCount: number;
    cssCount: number;
    jsCount: number;
    imageCount: number;
    otherCount: number;
    apiLimitedCount: number;
  };
  entries: MikrotikHotspotFileEntry[];
  tree: HotspotFileTreeNode[];
  exploredAt: Date;
}

export interface HotspotFilePreviewResult {
  routerId: string;
  hotspotDirectory: string;
  relativePath: string;
  name: string;
  category: HotspotFileCategory;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  isMainLoginFile: boolean;
  contentText: string;
  base64Content?: string | null;
}

/**
 * Gestionnaire de stockage sur disque pour les fichiers de portails captifs récupérés.
 * Évite tout stockage de contenu de fichier dans des documents Firestore volumineux
 * et préserve la structure exacte des sous-dossiers ainsi que chaque version de sauvegarde.
 */
export class HotspotPortalFileStorage {
  private readonly rootDir: string;

  constructor(customRootDir?: string) {
    this.rootDir = path.resolve(
      customRootDir || path.join(process.cwd(), 'storage', 'captive-portals')
    );
  }

  getRootDir(): string {
    return this.rootDir;
  }

  getBackupVersionDir(routerId: string, version: number, backupId: string): string {
    const safeRouterId = routerId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeBackupId = backupId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const dir = path.resolve(this.rootDir, safeRouterId, `v${version}-${safeBackupId}`);
    if (!dir.startsWith(this.rootDir + path.sep)) {
      throw new ForbiddenError('Chemin de stockage de sauvegarde invalide');
    }
    return dir;
  }

  private resolveSafeFileTarget(backupDir: string, relativePath: string): string {
    if (
      !relativePath ||
      relativePath.includes('\0') ||
      relativePath.includes('\\') ||
      relativePath.startsWith('/')
    ) {
      throw new ForbiddenError(`Chemin relatif de fichier invalide : "${relativePath}"`);
    }
    const segments = relativePath.split('/');
    if (segments.some((s) => !s || s === '.' || s === '..')) {
      throw new ForbiddenError(
        `Traversée de répertoire interdite dans le stockage de sauvegarde : "${relativePath}"`
      );
    }

    const fullPath = path.resolve(backupDir, ...segments);
    if (!fullPath.startsWith(backupDir + path.sep)) {
      throw new ForbiddenError(
        `Accès refusé en dehors du dossier de sauvegarde : "${relativePath}"`
      );
    }
    return fullPath;
  }

  async saveBackupFile(
    routerId: string,
    version: number,
    backupId: string,
    relativePath: string,
    contentBuffer: Buffer,
    expectedSha256: string
  ): Promise<string> {
    const backupDir = this.getBackupVersionDir(routerId, version, backupId);
    const fullFilePath = this.resolveSafeFileTarget(backupDir, relativePath);

    await fs.mkdir(path.dirname(fullFilePath), { recursive: true });
    await fs.writeFile(fullFilePath, contentBuffer);

    // Vérification immédiate après écriture sur disque (intégrité bout-en-bout)
    const diskBuffer = await fs.readFile(fullFilePath);
    const diskSha256 = crypto.createHash('sha256').update(diskBuffer).digest('hex');

    if (diskBuffer.length !== contentBuffer.length || diskSha256 !== expectedSha256) {
      throw new Error(
        `Échec de vérification d'intégrité sur disque pour "${relativePath}" (attendu: ${expectedSha256}, écrit: ${diskSha256})`
      );
    }

    return path.relative(this.rootDir, fullFilePath).split(path.sep).join('/');
  }

  async readBackupFile(
    routerId: string,
    version: number,
    backupId: string,
    relativePath: string,
    expectedSha256?: string | null
  ): Promise<Buffer> {
    const backupDir = this.getBackupVersionDir(routerId, version, backupId);
    const fullFilePath = this.resolveSafeFileTarget(backupDir, relativePath);

    let diskBuffer: Buffer;
    try {
      diskBuffer = await fs.readFile(fullFilePath);
    } catch {
      throw new NotFoundError(
        `Fichier sauvegardé introuvable dans le stockage : "${relativePath}"`
      );
    }

    if (expectedSha256) {
      const diskSha256 = crypto.createHash('sha256').update(diskBuffer).digest('hex');
      if (diskSha256 !== expectedSha256) {
        throw new ConflictError(
          `Alerte d'intégrité : l'empreinte SHA-256 du fichier sauvegardé "${relativePath}" ne correspond plus à la sauvegarde d'origine`
        );
      }
    }

    return diskBuffer;
  }

  async removePartialBackupDir(
    routerId: string,
    version: number,
    backupId: string
  ): Promise<void> {
    const backupDir = this.getBackupVersionDir(routerId, version, backupId);
    try {
      await fs.rm(backupDir, { recursive: true, force: true });
    } catch {
      // Ignorer si déjà absent
    }
  }
}

export class CaptivePortalFileService {
  private readonly fileStorage: HotspotPortalFileStorage;

  constructor(
    private readonly routerRepo: IRouterRepository,
    private readonly zoneRepo: IWifiZoneRepository,
    private readonly backupRepo: IHotspotPortalBackupRepository,
    private readonly auditLogRepo: IAuditLogRepository,
    private readonly mikrotikClientFactory: IMikrotikClientFactory,
    private readonly masterKeyHexOverride?: string,
    customStorageRootDir?: string
  ) {
    this.fileStorage = new HotspotPortalFileStorage(customStorageRootDir);
  }

  private requireAdminAccess(context: ExecutionContext): void {
    if (!context || (context.actorRole !== 'super_admin' && context.actorRole !== 'admin')) {
      throw new ForbiddenError(
        'Accès refusé : seul un administrateur opérationnel ou Super Admin est autorisé à consulter ou récupérer les fichiers Hotspot MikroTik'
      );
    }
  }

  private async getAuthorizedRouterAndClient(routerId: string): Promise<{
    router: RouterEntity;
    client: IMikrotikClient;
    decryptedCredentials: RouterCredentialsPayload;
  }> {
    if (!routerId || typeof routerId !== 'string' || !routerId.trim()) {
      throw new BadRequestError(
        'Veuillez sélectionner explicitement un routeur MikroTik (routerId requis)'
      );
    }

    const router = await this.routerRepo.findById(routerId.trim());
    if (!router) {
      throw new NotFoundError(`Routeur MikroTik introuvable avec l'identifiant "${routerId}"`);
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

  private sanitizeError(
    err: any,
    router: RouterEntity,
    creds: RouterCredentialsPayload
  ): string {
    let msg = redactSensitiveText(err?.message || 'Erreur de communication avec le routeur MikroTik');
    for (const secret of [creds.password, creds.username, router.credentialsEncrypted]) {
      if (secret && secret.length >= 2) {
        msg = msg.split(secret).join('***');
      }
    }
    return msg;
  }

  private async handleRouterErrorAndRethrow(
    err: any,
    router: RouterEntity,
    creds: RouterCredentialsPayload
  ): Promise<never> {
    const safeMsg = this.sanitizeError(err, router, creds);

    if (err instanceof MikrotikUnreachableError || err instanceof MikrotikTimeoutError) {
      await this.routerRepo.update(router.id, { status: 'unreachable' });
      throw new ServiceUnavailableError(
        `Le routeur MikroTik "${router.name}" est inaccessible : ${safeMsg}`
      );
    }

    if (err instanceof MikrotikAuthenticationError) {
      await this.routerRepo.update(router.id, { status: 'offline' });
      throw new BadRequestError(
        `Authentification refusée par le routeur MikroTik "${router.name}" : vérifiez les identifiants API du routeur`
      );
    }

    if (err instanceof MikrotikInvalidResponseError) {
      throw new BadRequestError(safeMsg);
    }

    if (
      err instanceof NotFoundError ||
      err instanceof BadRequestError ||
      err instanceof ForbiddenError ||
      err instanceof ConflictError ||
      err instanceof ServiceUnavailableError
    ) {
      throw err;
    }

    throw new ServiceUnavailableError(
      `Erreur lors de l'opération Hotspot sur le routeur "${router.name}" : ${safeMsg}`
    );
  }

  private buildTree(entries: MikrotikHotspotFileEntry[]): HotspotFileTreeNode[] {
    const rootNodes: HotspotFileTreeNode[] = [];
    const dirMap = new Map<string, HotspotFileTreeNode>();

    // 1. Créer tous les noeuds de dossiers
    const directories = entries
      .filter((e) => e.type === 'directory')
      .sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'fr'));

    for (const dir of directories) {
      const node: HotspotFileTreeNode = {
        name: dir.baseName,
        relativePath: dir.relativePath,
        type: 'directory',
        category: 'directory',
        sizeBytes: 0,
        isMainLoginFile: false,
        isTextPreviewable: false,
        apiRetrievable: true,
        children: [],
      };
      dirMap.set(dir.relativePath, node);
    }

    for (const dir of directories) {
      const node = dirMap.get(dir.relativePath)!;
      if (dir.parentPath && dirMap.has(dir.parentPath)) {
        dirMap.get(dir.parentPath)!.children!.push(node);
      } else {
        rootNodes.push(node);
      }
    }

    // 2. Rattacher tous les fichiers à leur dossier parent ou à la racine
    const files = entries
      .filter((e) => e.type === 'file')
      .sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'fr'));

    for (const file of files) {
      const fileNode: HotspotFileTreeNode = {
        name: file.baseName,
        relativePath: file.relativePath,
        type: 'file',
        category: file.category,
        sizeBytes: file.sizeBytes,
        isMainLoginFile: file.isMainLoginFile,
        isTextPreviewable: file.isTextPreviewable,
        apiRetrievable: file.apiRetrievable,
      };
      if (file.parentPath && dirMap.has(file.parentPath)) {
        dirMap.get(file.parentPath)!.children!.push(fileNode);
      } else {
        rootNodes.push(fileNode);
      }
    }

    return rootNodes;
  }

  /**
   * A. Liste les routeurs MikroTik accessibles à l'administrateur sans exposer aucun secret ni sélectionner arbitrairement un routeur.
   */
  async listAccessibleRouters(
    context: ExecutionContext
  ): Promise<CaptivePortalRouterSummaryDto[]> {
    this.requireAdminAccess(context);

    const [routers, zones] = await Promise.all([
      this.routerRepo.findAll(500),
      this.zoneRepo.findAll(500),
    ]);

    const zoneNameById = new Map<string, string>(zones.map((z) => [z.id, z.name]));

    return routers.map((r) => ({
      id: r.id,
      name: r.name,
      model: r.model ?? null,
      rosVersion: r.rosVersion,
      status: r.status,
      zoneIds: Array.isArray(r.zoneIds) ? [...r.zoneIds] : [],
      zoneNames: (Array.isArray(r.zoneIds) ? r.zoneIds : [])
        .map((zId) => zoneNameById.get(zId) || zId),
      lastSeenAt: r.lastSeenAt ?? null,
    }));
  }

  /**
   * B. Explore en lecture seule le répertoire Hotspot actif configuré sur le MikroTik sélectionné.
   */
  async exploreRouterHotspotFiles(
    routerId: string,
    context: ExecutionContext
  ): Promise<HotspotFilesExplorationResult> {
    this.requireAdminAccess(context);

    const { router, client, decryptedCredentials } =
      await this.getAuthorizedRouterAndClient(routerId);

    try {
      const connInfo = await client.testConnection();
      const dirInfo = await client.getHotspotDirectoryInfo();

      if (!dirInfo.exists) {
        await this.routerRepo.update(router.id, {
          status: 'online',
          lastSeenAt: new Date(),
        });
        throw new NotFoundError(
          `Le répertoire Hotspot configuré ("${dirInfo.hotspotDirectory}") dans le profil "${dirInfo.serverProfileName}" est introuvable sur le routeur MikroTik "${router.name}"`
        );
      }

      const entries = await client.listHotspotFiles(dirInfo.hotspotDirectory);

      const updatedRouter = await this.routerRepo.update(router.id, {
        status: 'online',
        rosVersion: connInfo.rosMajorVersion,
        model: connInfo.model ?? router.model,
        lastSeenAt: new Date(),
      });

      const fileEntries = entries.filter((e) => e.type === 'file');
      const dirEntries = entries.filter((e) => e.type === 'directory');
      const mainLoginEntry = fileEntries.find((e) => e.isMainLoginFile) || null;

      return {
        router: {
          id: updatedRouter.id,
          name: updatedRouter.name,
          identity: connInfo.identity,
          rosVersion: connInfo.rosMajorVersion,
          rawVersion: connInfo.rawVersion,
          model: connInfo.model ?? updatedRouter.model ?? null,
          status: 'online',
          zoneIds: Array.isArray(updatedRouter.zoneIds) ? [...updatedRouter.zoneIds] : [],
          latencyMs: connInfo.latencyMs,
        },
        hotspot: {
          directory: dirInfo.hotspotDirectory,
          serverProfileName: dirInfo.serverProfileName,
          hotspotServerName: dirInfo.hotspotServerName,
          exists: true,
          hasMainLoginFile: Boolean(mainLoginEntry),
          mainLoginFilePath: mainLoginEntry ? mainLoginEntry.relativePath : null,
        },
        summary: {
          totalDirectories: dirEntries.length,
          totalFiles: fileEntries.length,
          totalSizeBytes: fileEntries.reduce((sum, f) => sum + f.sizeBytes, 0),
          htmlCount: fileEntries.filter((f) => f.category === 'html').length,
          cssCount: fileEntries.filter((f) => f.category === 'css').length,
          jsCount: fileEntries.filter((f) => f.category === 'javascript').length,
          imageCount: fileEntries.filter((f) => f.category === 'image').length,
          otherCount: fileEntries.filter(
            (f) => !['html', 'css', 'javascript', 'image'].includes(f.category)
          ).length,
          apiLimitedCount: fileEntries.filter((f) => !f.apiRetrievable).length,
        },
        entries,
        tree: this.buildTree(entries),
        exploredAt: new Date(),
      };
    } catch (err: any) {
      return await this.handleRouterErrorAndRethrow(err, router, decryptedCredentials);
    }
  }

  /**
   * E.5. Prévisualise en lecture seule un fichier texte compatible du répertoire Hotspot actif sur le routeur.
   */
  async previewRouterHotspotFile(
    routerId: string,
    requestedFilePath: string,
    context: ExecutionContext
  ): Promise<HotspotFilePreviewResult> {
    this.requireAdminAccess(context);

    const { router, client, decryptedCredentials } =
      await this.getAuthorizedRouterAndClient(routerId);

    try {
      const dirInfo = await client.getHotspotDirectoryInfo();
      if (!dirInfo.exists) {
        throw new NotFoundError(
          `Le répertoire Hotspot configuré ("${dirInfo.hotspotDirectory}") est introuvable sur le routeur "${router.name}"`
        );
      }

      // Valide l'absence de traversée de répertoire avant même l'appel de lecture
      const resolved = validateAndResolveHotspotPath(
        dirInfo.hotspotDirectory,
        requestedFilePath
      );

      const fileContent = await client.readHotspotFile(resolved.relativePath, {
        hotspotDirectory: dirInfo.hotspotDirectory,
      });

      const isImage = fileContent.category === 'image';
      if (fileContent.isBinary && !isImage) {
        throw new BadRequestError(
          `Le fichier "${fileContent.relativePath}" est un fichier binaire (${fileContent.mimeType}) et ne peut pas être affiché dans l'aperçu`
        );
      }

      return {
        routerId: router.id,
        hotspotDirectory: dirInfo.hotspotDirectory,
        relativePath: fileContent.relativePath,
        name: fileContent.name,
        category: fileContent.category,
        mimeType: fileContent.mimeType,
        sizeBytes: fileContent.sizeBytes,
        sha256: fileContent.sha256,
        isMainLoginFile: fileContent.relativePath.toLowerCase() === 'login.html',
        contentText: isImage ? '' : fileContent.contentBuffer.toString('utf8'),
        base64Content: isImage ? fileContent.contentBuffer.toString('base64') : null,
      };
    } catch (err: any) {
      // Si la lecture directe échoue en raison de la limitation API RouterOS v6 (fichier > 4095 octets)
      const msg = String(err?.message || '');
      if (
        msg.includes('dépasse la limite de récupération directe par API RouterOS') ||
        msg.includes('Limitation API RouterOS v6')
      ) {
        const latestBackups = await this.backupRepo.findByRouterId(router.id, 1);
        if (latestBackups.length > 0) {
          const b = latestBackups[0];
          try {
            const buf = await this.fileStorage.readBackupFile(
              router.id,
              b.version,
              b.id,
              requestedFilePath
            );
            const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
            return {
              routerId: router.id,
              hotspotDirectory: b.hotspotDirectory,
              relativePath: requestedFilePath,
              name: `${b.hotspotDirectory}/${requestedFilePath}`,
              category: 'html',
              mimeType: 'text/html; charset=utf-8',
              sizeBytes: buf.length,
              sha256,
              isMainLoginFile: requestedFilePath.toLowerCase() === 'login.html',
              contentText: buf.toString('utf8'),
              base64Content: null,
            };
          } catch {
            // Continuer vers l'erreur explicite
          }
        }
      }
      return await this.handleRouterErrorAndRethrow(err, router, decryptedCredentials);
    }
  }

  /**
   * Télécharge un fichier réel du portail Hotspot depuis le MikroTik avec vérification d'intégrité et streaming direct.
   */
  async downloadRouterHotspotFile(
    routerId: string,
    requestedFilePath: string,
    context: ExecutionContext
  ): Promise<{
    buffer: Buffer;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
  }> {
    this.requireAdminAccess(context);

    const { router, client, decryptedCredentials } =
      await this.getAuthorizedRouterAndClient(routerId);

    try {
      const dirInfo = await client.getHotspotDirectoryInfo();
      if (!dirInfo.exists) {
        throw new NotFoundError(
          `Le répertoire Hotspot configuré ("${dirInfo.hotspotDirectory}") est introuvable sur le routeur "${router.name}"`
        );
      }

      const resolved = validateAndResolveHotspotPath(
        dirInfo.hotspotDirectory,
        requestedFilePath
      );

      const fileContent = await client.readHotspotFile(resolved.relativePath, {
        hotspotDirectory: dirInfo.hotspotDirectory,
      });

      // Audit log pour traçabilité opérationnelle
      try {
        await this.auditLogRepo.createLog({
          action: 'captive_portal.file_download',
          actorId: context.actorId,
          actorRole: context.actorRole,
          targetEntity: 'mikrotik_hotspot_files',
          targetId: `${router.id}:${resolved.relativePath}`,
          changes: {
            after: {
              routerId: router.id,
              routerName: router.name,
              relativePath: resolved.relativePath,
              sizeBytes: fileContent.sizeBytes,
              sha256: fileContent.sha256,
              mimeType: fileContent.mimeType,
            },
          },
          ipAddress: context.ipAddress ?? null,
          userAgent: context.userAgent ?? null,
        });
      } catch {
        // Traçabilité non bloquante
      }

      return {
        buffer: fileContent.contentBuffer,
        fileName: resolved.baseName,
        mimeType: fileContent.mimeType,
        sizeBytes: fileContent.sizeBytes,
        sha256: fileContent.sha256,
      };
    } catch (err: any) {
      return await this.handleRouterErrorAndRethrow(err, router, decryptedCredentials);
    }
  }

  /**
   * C & D. Récupère les fichiers autorisés du portail Hotspot depuis le MikroTik
   * et crée une nouvelle version de sauvegarde immuable sur disque + métadonnées Firestore.
   */
  async retrieveAndBackupHotspotPortal(
    routerId: string,
    context: ExecutionContext,
    options?: {
      zoneId?: string | null;
      triggerReason?: HotspotBackupTriggerReason;
      /** Avancement (fichiers sauvegardés / total), pour l'affichage pendant une publication. */
      onProgress?: (done: number, total: number, relativePath: string | null) => void;
    }
  ): Promise<HotspotPortalBackupEntity> {
    this.requireAdminAccess(context);

    const { router, client, decryptedCredentials } =
      await this.getAuthorizedRouterAndClient(routerId);

    const effectiveZoneId: string | null =
      options?.zoneId ?? (Array.isArray(router.zoneIds) && router.zoneIds.length > 0 ? router.zoneIds[0] : null);

    if (
      options?.zoneId &&
      (!Array.isArray(router.zoneIds) || !router.zoneIds.includes(options.zoneId))
    ) {
      throw new BadRequestError(
        `Le routeur MikroTik "${router.name}" (${router.id}) n'est pas associé à la zone Wi-Fi "${options.zoneId}"`
      );
    }

    const existingBackups = await this.backupRepo.findByRouterId(router.id, 500);
    const maxVersion = existingBackups.reduce((max, b) => Math.max(max, b.version || 0), 0);
    const nextVersion = maxVersion + 1;
    const backupId = generateEntityId('CPB');

    // Assigné dans la session partagée : type explicite pour que le catch le voie
    let createdBackup = null as HotspotPortalBackupEntity | null;

    // Une seule session routeur pour toute la récupération (sinon une reconnexion complète par fichier)
    const runInSharedSession = <T>(fn: () => Promise<T>): Promise<T> =>
      client.withSharedSession ? client.withSharedSession(fn) : fn();

    try {
      return await runInSharedSession(async () => {
        const connInfo = await client.testConnection();
        const dirInfo = await client.getHotspotDirectoryInfo();

        if (!dirInfo.exists) {
          throw new NotFoundError(
            `Le répertoire Hotspot configuré ("${dirInfo.hotspotDirectory}") est introuvable sur le routeur "${router.name}"`
          );
        }

        const entries = await client.listHotspotFiles(dirInfo.hotspotDirectory);
        const allowedFiles = entries.filter((e) => e.type === 'file' && e.isAllowedResource);

        const storageDir = this.fileStorage.getBackupVersionDir(
          router.id,
          nextVersion,
          backupId
        );

        createdBackup = await this.backupRepo.create(
          {
            routerId: router.id,
            routerName: router.name,
            routerIdentity: connInfo.identity || null,
            rosVersion: connInfo.rosMajorVersion,
            zoneId: effectiveZoneId,
            hotspotDirectory: dirInfo.hotspotDirectory,
            serverProfileName: dirInfo.serverProfileName,
            version: nextVersion,
            status: 'in_progress',
            triggerReason: options?.triggerReason || 'manual_retrieve',
            totalFilesDiscovered: allowedFiles.length,
            filesSavedCount: 0,
            filesSkippedCount: 0,
            filesFailedCount: 0,
            totalBytesSaved: 0,
            hasMainLoginFile: false,
            storagePath: storageDir,
            files: [],
            warnings: [],
            errorMessage: null,
            retrievedByUserId: context.actorId,
            retrievedAt: new Date(),
          },
          backupId
        );

        const savedFileRecords: HotspotBackupFileRecord[] = [];
        const warnings: string[] = [];
        let filesSavedCount = 0;
        let filesSkippedCount = 0;
        let totalBytesSaved = 0;
        let hasMainLoginFile = false;

        // Lire d'avance, en une seule session FTP, les fichiers trop gros pour l'API RouterOS v6
        const progressTotal = allowedFiles.length;
        let progressDone = 0;
        options?.onProgress?.(0, progressTotal, null);
        if (client.prefetchHotspotFiles) {
          await client.prefetchHotspotFiles(
            allowedFiles.filter((f) => f.apiRetrievable),
            { hotspotDirectory: dirInfo.hotspotDirectory }
          );
        }

        for (const fileEntry of allowedFiles) {
          options?.onProgress?.(progressDone++, progressTotal, fileEntry.relativePath);
          if (!fileEntry.apiRetrievable) {
            filesSkippedCount++;
            const reason =
              fileEntry.apiLimitationReason ||
              'Fichier dépassant la limite de taille de récupération directe par API RouterOS';
            warnings.push(`${fileEntry.relativePath}: ${reason}`);
            savedFileRecords.push({
              relativePath: fileEntry.relativePath,
              originalRouterPath: fileEntry.name,
              baseName: fileEntry.baseName,
              category: fileEntry.category,
              mimeType: fileEntry.mimeType,
              sizeBytes: fileEntry.sizeBytes,
              sha256: null,
              isMainLoginFile: fileEntry.isMainLoginFile,
              storageRelativePath: null,
              status: 'skipped_api_limit',
              errorMessage: reason,
            });
            continue;
          }

          const fileContent = await client.readHotspotFile(fileEntry.relativePath, {
            hotspotDirectory: dirInfo.hotspotDirectory,
          });

          // Double contrôle d'intégrité entre l'entrée listée et le buffer transféré
          if (fileContent.contentBuffer.length !== fileEntry.sizeBytes) {
            throw new MikrotikInvalidResponseError(
              `Échec d'intégrité sur "${fileEntry.relativePath}" : ${fileContent.contentBuffer.length} octets transférés au lieu de ${fileEntry.sizeBytes} octets`
            );
          }

          const storageRelPath = await this.fileStorage.saveBackupFile(
            router.id,
            nextVersion,
            backupId,
            fileEntry.relativePath,
            fileContent.contentBuffer,
            fileContent.sha256
          );

          filesSavedCount++;
          totalBytesSaved += fileContent.sizeBytes;
          if (fileEntry.isMainLoginFile) {
            hasMainLoginFile = true;
          }

          savedFileRecords.push({
            relativePath: fileEntry.relativePath,
            originalRouterPath: fileEntry.name,
            baseName: fileEntry.baseName,
            category: fileEntry.category,
            mimeType: fileEntry.mimeType,
            sizeBytes: fileContent.sizeBytes,
            sha256: fileContent.sha256,
            isMainLoginFile: fileEntry.isMainLoginFile,
            storageRelativePath: storageRelPath,
            status: 'saved',
            errorMessage: null,
          });
        }

        const finalStatus =
          filesSkippedCount > 0 ? 'completed_with_warnings' : 'completed';

        const finalizedBackup = await this.backupRepo.update(backupId, {
          status: finalStatus,
          filesSavedCount,
          filesSkippedCount,
          filesFailedCount: 0,
          totalBytesSaved,
          hasMainLoginFile,
          files: savedFileRecords,
          warnings,
          errorMessage: null,
        });

        await this.auditLogRepo.createLog({
          action: 'captive_portal.retrieve',
          actorId: context.actorId,
          actorRole: context.actorRole,
          targetEntity: 'hotspot_portal_backups',
          targetId: finalizedBackup.id,
          changes: {
            after: {
              backupId: finalizedBackup.id,
              routerId: router.id,
              zoneId: effectiveZoneId,
              hotspotDirectory: dirInfo.hotspotDirectory,
              version: nextVersion,
              status: finalStatus,
              filesSavedCount,
              filesSkippedCount,
              totalBytesSaved,
              hasMainLoginFile,
            },
          },
          ipAddress: context.ipAddress ?? null,
          userAgent: context.userAgent ?? null,
        });

        return finalizedBackup;
      });
    } catch (err: any) {
      const safeMsg = this.sanitizeError(err, router, decryptedCredentials);

      if (createdBackup) {
        await this.fileStorage.removePartialBackupDir(router.id, nextVersion, backupId);
        await this.backupRepo.update(createdBackup.id, {
          status: 'failed',
          filesSavedCount: 0,
          filesFailedCount: createdBackup.totalFilesDiscovered,
          totalBytesSaved: 0,
          errorMessage: safeMsg,
        });
      }

      return await this.handleRouterErrorAndRethrow(err, router, decryptedCredentials);
    }
  }

  /**
   * E.7. Liste l'historique des récupérations (sauvegardes versionnées) pour un MikroTik.
   */
  async listRouterBackups(
    routerId: string,
    context: ExecutionContext
  ): Promise<HotspotPortalBackupEntity[]> {
    this.requireAdminAccess(context);

    const router = await this.routerRepo.findById(routerId);
    if (!router) {
      throw new NotFoundError(`Routeur MikroTik introuvable avec l'identifiant "${routerId}"`);
    }

    return this.backupRepo.findByRouterId(router.id, 100);
  }

  /**
   * Consulte le détail d'une sauvegarde versionnée spécifique d'un MikroTik.
   */
  async getRouterBackupById(
    routerId: string,
    backupId: string,
    context: ExecutionContext
  ): Promise<HotspotPortalBackupEntity> {
    this.requireAdminAccess(context);

    const backup = await this.backupRepo.findById(backupId);
    if (!backup || backup.routerId !== routerId) {
      throw new NotFoundError(
        `Sauvegarde de portail captif introuvable (${backupId}) pour le routeur "${routerId}"`
      );
    }

    return backup;
  }

  /**
   * Prévisualise un fichier texte issu d'une sauvegarde récupérée, avec vérification d'intégrité SHA-256.
   */
  async previewBackupFile(
    routerId: string,
    backupId: string,
    requestedRelativePath: string,
    context: ExecutionContext
  ): Promise<HotspotFilePreviewResult> {
    this.requireAdminAccess(context);

    const backup = await this.getRouterBackupById(routerId, backupId, context);
    if (backup.status === 'failed' || backup.status === 'in_progress') {
      throw new BadRequestError(
        `Impossible de lire les fichiers d'une sauvegarde au statut "${backup.status}"`
      );
    }

    const resolved = validateAndResolveHotspotPath(
      backup.hotspotDirectory,
      requestedRelativePath
    );

    const fileRecord = backup.files.find((f) => f.relativePath === resolved.relativePath);
    if (!fileRecord || fileRecord.status !== 'saved') {
      throw new NotFoundError(
        `Fichier "${resolved.relativePath}" introuvable ou non récupéré dans la sauvegarde v${backup.version}`
      );
    }

    if (fileRecord.category === 'image' && !fileRecord.mimeType.includes('svg')) {
      throw new BadRequestError(
        `Le fichier "${fileRecord.relativePath}" est binaire et ne peut pas être prévisualisé en mode texte`
      );
    }

    const diskBuffer = await this.fileStorage.readBackupFile(
      backup.routerId,
      backup.version,
      backup.id,
      fileRecord.relativePath,
      fileRecord.sha256
    );

    return {
      routerId: backup.routerId,
      hotspotDirectory: backup.hotspotDirectory,
      relativePath: fileRecord.relativePath,
      name: fileRecord.originalRouterPath,
      category: fileRecord.category,
      mimeType: fileRecord.mimeType,
      sizeBytes: fileRecord.sizeBytes,
      sha256: fileRecord.sha256 || '',
      isMainLoginFile: fileRecord.isMainLoginFile,
      contentText: diskBuffer.toString('utf8'),
    };
  }
}

