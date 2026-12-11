import fs from 'fs/promises';
import { buildZip } from '../domain/utils/zip-writer';
import { readZip, ZipReadError } from '../domain/utils/zip-reader';
import { validatePortalPackageEntry } from '../network/mikrotik/hotspot-file.utils';
import path from 'path';
import crypto from 'crypto';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
  ServiceUnavailableError,
} from '../errors/AppError';
import { IRouterRepository, IAuditLogRepository } from '../repositories/interfaces/repository.interfaces';
import {
  IHotspotPortalBackupRepository,
  HotspotPortalBackupEntity,
} from '../repositories/firestore/captive-portal-backup.repository';
import {
  IHotspotPortalDraftRepository,
} from '../repositories/firestore/captive-portal-draft.repository';
import {
  HotspotPortalDraftEntity,
  VisualPortalConfig,
  HotspotDraftFileRecord,
  DEFAULT_VISUAL_PORTAL_CONFIG,
  PortalActionButton,
} from '../domain/types/captive-portal-draft.types';
import { ExecutionContext } from './interfaces/context.interface';
import { HotspotFileCategory } from '../network/mikrotik';
import { generateEntityId } from '../domain/utils/id-generator';
import { validatePublicPortalBaseUrl } from '../domain/utils/security.utils';

const DEFAULT_STORAGE_ROOT = path.resolve(process.cwd(), 'storage', 'captive-portals');

const ALLOWED_TEXT_EXTENSIONS = new Set(['.html', '.htm', '.css', '.js', '.txt', '.json']);
const ALLOWED_IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.ico']);
/** Polices envoyées depuis le studio (traitées comme des binaires, au même plafond que les images). */
const ALLOWED_FONT_EXTENSIONS = new Set(['.woff', '.woff2', '.ttf']);

/** Vérifie que le contenu envoyé correspond bien à son extension (pas d'exécutable renommé en .png). */
export function assetContentMatchesExtension(ext: string, buf: Buffer): boolean {
  const starts = (...bytes: number[]) => bytes.every((b, i) => buf[i] === b);
  switch (ext) {
    case '.png':
      return starts(0x89, 0x50, 0x4e, 0x47);
    case '.jpg':
    case '.jpeg':
      return starts(0xff, 0xd8, 0xff);
    case '.gif':
      return starts(0x47, 0x49, 0x46, 0x38);
    case '.webp':
      return starts(0x52, 0x49, 0x46, 0x46) && buf.subarray(8, 12).toString('ascii') === 'WEBP';
    case '.ico':
      return starts(0x00, 0x00, 0x01, 0x00);
    case '.svg':
      return /<svg[\s>]/i.test(buf.subarray(0, 4096).toString('utf8'));
    case '.woff':
      return buf.subarray(0, 4).toString('ascii') === 'wOFF';
    case '.woff2':
      return buf.subarray(0, 4).toString('ascii') === 'wOF2';
    case '.ttf':
      return starts(0x00, 0x01, 0x00, 0x00) || buf.subarray(0, 4).toString('ascii') === 'true';
    default:
      return false;
  }
}
const MAX_TEXT_FILE_BYTES = 512 * 1024; // 512 Ko
const MAX_IMAGE_FILE_BYTES = 2 * 1024 * 1024; // 2 Mo

const STARTER_HOTSPOT_LOGIN_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Portail Captif TikWiFi</title>
  <link rel="stylesheet" href="css/style.css">
  <link rel="stylesheet" href="css/tikwifi-theme.css">
</head>
<body>
  <div class="tw-portal-container">
    <!-- TIKWIFI:VISUAL_HEADER_START -->
    <div class="tw-header-section" data-tikwifi-element="header">
      <h1 class="tw-header-title" data-tikwifi-element="title">Bienvenue sur le réseau Wi-Fi</h1>
      <h2 class="tw-header-subtitle" data-tikwifi-element="subtitle">Connexion Internet rapide et sécurisée</h2>
      <p class="tw-welcome-text" data-tikwifi-element="welcome">Choisissez une option ci-dessous pour activer ou acheter votre accès Internet.</p>
    </div>
    <!-- TIKWIFI:VISUAL_HEADER_END -->

    $(if error)
    <div class="tw-error-notice" style="background:#fee2e2; color:#991b1b; padding:8px 12px; border-radius:8px; margin-bottom:12px; font-size:13px; text-align:center;">
      $(error)
    </div>
    $(endif)

    <form name="login" action="$(link-login-only)" method="post" id="login-form">
      <input type="hidden" name="dst" value="$(link-orig)" />
      <input type="hidden" name="popup" value="true" />
      
      <div style="margin-bottom: 12px; text-align: left;">
        <label style="display:block; font-size:12px; font-weight:600; margin-bottom:4px;">Identifiant ou Code Ticket :</label>
        <input type="text" name="username" value="$(username)" placeholder="Ex: TIK-892147" style="width:100%; box-sizing:border-box; padding:10px; border:1px solid #d1d5db; border-radius:8px; font-size:14px;" required />
      </div>

      <div style="margin-bottom: 16px; text-align: left;">
        <label style="display:block; font-size:12px; font-weight:600; margin-bottom:4px;">Mot de passe (si requis) :</label>
        <input type="password" name="password" placeholder="••••••••" style="width:100%; box-sizing:border-box; padding:10px; border:1px solid #d1d5db; border-radius:8px; font-size:14px;" />
      </div>

      <button type="submit" class="tw-btn tw-btn-primary" style="width:100%; border:none; padding:12px; font-size:14px; font-weight:bold; cursor:pointer;">
        Se connecter à Internet
      </button>
    </form>

    <!-- TIKWIFI:VISUAL_BUTTONS_START -->
    <div class="tw-action-buttons" data-tikwifi-element="buttons">
      <a href="/buy" class="tw-btn tw-btn-primary" data-btn-id="btn-buy-online" data-btn-type="buy_online">
        Acheter un ticket en ligne
      </a>
      <a href="#login-form" class="tw-btn tw-btn-secondary" data-btn-id="btn-has-ticket" data-btn-type="has_ticket">
        J'ai déjà un ticket
      </a>
      <a href="/points-de-vente" class="tw-btn tw-btn-outline" data-btn-id="btn-find-vendor" data-btn-type="find_vendor">
        Trouver un vendeur
      </a>
    </div>
    <!-- TIKWIFI:VISUAL_BUTTONS_END -->

    <div style="margin-top: 24px; font-size: 11px; opacity: 0.7; text-align: center;">
      <span>Routeur : $(identity) &bull; IP : $(ip)</span>
    </div>
  </div>
</body>
</html>`;

const STARTER_HOTSPOT_STYLE_CSS = `/* Feuille de style de base du portail captif TikWiFi */
body {
  margin: 0;
  padding: 0;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
}
`;

export class HotspotDraftFileStorage {
  private readonly rootDir: string;

  constructor(customRootDir?: string) {
    this.rootDir = customRootDir
      ? path.resolve(customRootDir)
      : DEFAULT_STORAGE_ROOT;
  }

  getDraftDir(routerId: string): string {
    const safeRouterId = routerId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const dir = path.resolve(this.rootDir, safeRouterId, 'draft');
    if (!dir.startsWith(this.rootDir + path.sep)) {
      throw new ForbiddenError('Chemin de stockage de brouillon invalide');
    }
    return dir;
  }

  getRouterDir(routerId: string): string {
    const safeRouterId = routerId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const dir = path.resolve(this.rootDir, safeRouterId);
    if (!dir.startsWith(this.rootDir + path.sep) && dir !== this.rootDir) {
      throw new ForbiddenError('Chemin de stockage invalide');
    }
    return dir;
  }

  async findLocalDiskBackups(routerId: string): Promise<Array<{ version: number; dirPath: string; dirName: string }>> {
    const routerDir = this.getRouterDir(routerId);
    try {
      const entries = await fs.readdir(routerDir, { withFileTypes: true });
      const backups: Array<{ version: number; dirPath: string; dirName: string }> = [];
      for (const entry of entries) {
        if (entry.isDirectory() && entry.name !== 'draft' && entry.name.startsWith('v')) {
          const dirPath = path.join(routerDir, entry.name);
          const hasLogin = await fs.access(path.join(dirPath, 'login.html')).then(() => true).catch(() => false);
          if (hasLogin) {
            const vMatch = entry.name.match(/^v(\d+)/i);
            const version = vMatch ? parseInt(vMatch[1], 10) : 1;
            backups.push({ version, dirPath, dirName: entry.name });
          }
        }
      }
      return backups.sort((a, b) => b.version - a.version);
    } catch {
      return [];
    }
  }

  resolveSafeTarget(routerId: string, relativePath: string): string {
    if (!relativePath || typeof relativePath !== 'string') {
      throw new ForbiddenError('Chemin relatif de fichier manquant');
    }

    const normalized = relativePath.split('\\').join('/').replace(/^\/+/, '');
    if (normalized.includes('\0')) {
      throw new ForbiddenError(`Chemin relatif de fichier invalide : "${relativePath}"`);
    }

    const segments = normalized.split('/');
    if (segments.some((s) => !s || s === '.' || s === '..')) {
      throw new ForbiddenError(
        `Traversée de répertoire interdite dans le stockage de brouillon : "${relativePath}"`
      );
    }

    const draftDir = this.getDraftDir(routerId);
    const fullPath = path.resolve(draftDir, ...segments);
    if (!fullPath.startsWith(draftDir + path.sep)) {
      throw new ForbiddenError(
        `Accès refusé en dehors du dossier de brouillon : "${relativePath}"`
      );
    }

    return fullPath;
  }

  async existsDraftFile(routerId: string, relativePath: string): Promise<boolean> {
    try {
      const fullPath = this.resolveSafeTarget(routerId, relativePath);
      await fs.access(fullPath);
      return true;
    } catch {
      return false;
    }
  }

  async clearDraftDir(routerId: string): Promise<void> {
    const draftDir = this.getDraftDir(routerId);
    try {
      await fs.rm(draftDir, { recursive: true, force: true });
    } catch {
      // Ignore if not present
    }
  }

  async copyDirectory(sourceDir: string, targetDir: string): Promise<void> {
    await fs.mkdir(targetDir, { recursive: true });
    const entries = await fs.readdir(sourceDir, { withFileTypes: true });

    for (const entry of entries) {
      const srcPath = path.join(sourceDir, entry.name);
      const dstPath = path.join(targetDir, entry.name);

      if (entry.isDirectory()) {
        await this.copyDirectory(srcPath, dstPath);
      } else if (entry.isFile()) {
        await fs.copyFile(srcPath, dstPath);
      }
    }
  }

  async scanFiles(routerId: string, currentRelDir = ''): Promise<HotspotDraftFileRecord[]> {
    const draftDir = this.getDraftDir(routerId);
    const scanDir = currentRelDir ? path.join(draftDir, currentRelDir) : draftDir;

    try {
      await fs.access(scanDir);
    } catch {
      return [];
    }

    const entries = await fs.readdir(scanDir, { withFileTypes: true });
    const records: HotspotDraftFileRecord[] = [];

    for (const entry of entries) {
      const relPath = currentRelDir ? `${currentRelDir}/${entry.name}` : entry.name;
      const fullPath = path.join(draftDir, relPath);

      if (entry.isDirectory()) {
        const sub = await this.scanFiles(routerId, relPath);
        records.push(...sub);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        const stat = await fs.stat(fullPath);
        const buf = await fs.readFile(fullPath);
        const sha256 = crypto.createHash('sha256').update(buf).digest('hex');

        let category: HotspotFileCategory = 'other';
        let isText = false;
        let mimeType = 'application/octet-stream';

        if (['.html', '.htm'].includes(ext)) {
          category = 'html';
          isText = true;
          mimeType = 'text/html; charset=utf-8';
        } else if (ext === '.css') {
          category = 'css';
          isText = true;
          mimeType = 'text/css; charset=utf-8';
        } else if (ext === '.js') {
          category = 'javascript';
          isText = true;
          mimeType = 'application/javascript; charset=utf-8';
        } else if (ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
          category = 'image';
          isText = false;
          mimeType =
            ext === '.svg'
              ? 'image/svg+xml'
              : ext === '.png'
              ? 'image/png'
              : ext === '.webp'
              ? 'image/webp'
              : ext === '.gif'
              ? 'image/gif'
              : 'image/jpeg';
        }

        records.push({
          relativePath: relPath.split(path.sep).join('/'),
          baseName: entry.name,
          category,
          mimeType,
          sizeBytes: stat.size,
          sha256,
          isMainLoginFile: entry.name.toLowerCase() === 'login.html' && !currentRelDir,
          isText,
          lastModifiedAt: stat.mtime,
        });
      }
    }

    return records;
  }

  async readDraftFile(
    routerId: string,
    relativePath: string
  ): Promise<{ buffer: Buffer; isText: boolean; mimeType: string }> {
    const fullPath = this.resolveSafeTarget(routerId, relativePath);
    let buffer: Buffer;
    try {
      buffer = await fs.readFile(fullPath);
    } catch {
      throw new NotFoundError(`Fichier introuvable dans le brouillon : "${relativePath}"`);
    }

    const ext = path.extname(relativePath).toLowerCase();
    const isText = ALLOWED_TEXT_EXTENSIONS.has(ext);
    let mimeType = 'application/octet-stream';
    if (['.html', '.htm'].includes(ext)) mimeType = 'text/html; charset=utf-8';
    else if (ext === '.css') mimeType = 'text/css; charset=utf-8';
    else if (ext === '.js') mimeType = 'application/javascript; charset=utf-8';
    else if (ext === '.svg') mimeType = 'image/svg+xml';
    else if (ext === '.png') mimeType = 'image/png';
    else if (['.jpg', '.jpeg'].includes(ext)) mimeType = 'image/jpeg';
    else if (ext === '.webp') mimeType = 'image/webp';
    else if (ext === '.gif') mimeType = 'image/gif';

    return { buffer, isText, mimeType };
  }

  async writeDraftFile(
    routerId: string,
    relativePath: string,
    content: Buffer | string
  ): Promise<HotspotDraftFileRecord> {
    const fullPath = this.resolveSafeTarget(routerId, relativePath);
    const ext = path.extname(relativePath).toLowerCase();

    const isText = ALLOWED_TEXT_EXTENSIONS.has(ext);
    const isImage = ALLOWED_IMAGE_EXTENSIONS.has(ext) || ALLOWED_FONT_EXTENSIONS.has(ext);

    if (!isText && !isImage) {
      throw new BadRequestError(
        `Extension de fichier non autorisée ("${ext}"). Seuls les fichiers HTML, CSS, JS, images et polices sont acceptés.`
      );
    }

    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf-8');

    if (isText && buf.length > MAX_TEXT_FILE_BYTES) {
      throw new BadRequestError(
        `Fichier trop volumineux (${Math.round(buf.length / 1024)} Ko). La limite pour un fichier texte est de 512 Ko.`
      );
    }

    if (isImage && buf.length > MAX_IMAGE_FILE_BYTES) {
      throw new BadRequestError(
        `Image trop volumineuse (${Math.round(buf.length / 1024)} Ko). La limite pour une image est de 2 Mo.`
      );
    }

    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, buf);

    const stat = await fs.stat(fullPath);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');

    let category: HotspotFileCategory = 'other';
    if (['.html', '.htm'].includes(ext)) category = 'html';
    else if (ext === '.css') category = 'css';
    else if (ext === '.js') category = 'javascript';
    else if (isImage) category = 'image';

    return {
      relativePath: relativePath.split(path.sep).join('/'),
      baseName: path.basename(relativePath),
      category,
      mimeType: isText ? 'text/plain; charset=utf-8' : 'application/octet-stream',
      sizeBytes: stat.size,
      sha256,
      isMainLoginFile: path.basename(relativePath).toLowerCase() === 'login.html' && !relativePath.includes('/'),
      isText,
      lastModifiedAt: stat.mtime,
    };
  }

  async deleteDraftFile(routerId: string, relativePath: string): Promise<void> {
    if (relativePath.toLowerCase() === 'login.html') {
      throw new BadRequestError('Le fichier principal "login.html" ne peut pas être supprimé');
    }
    const fullPath = this.resolveSafeTarget(routerId, relativePath);
    try {
      await fs.unlink(fullPath);
    } catch {
      throw new NotFoundError(`Fichier introuvable à supprimer : "${relativePath}"`);
    }
  }
}

import { CaptivePortalFileService } from './captive-portal-file.service';
import {
  PortalRuntimeContext,
  injectPreviewRuntime,
} from '../portal-runtime/portal-runtime-injector';

/** Fichiers texte non enregistrés envoyés par le studio pour l'aperçu en direct (chemin relatif -> contenu). */
export type PreviewFileOverrides = Record<string, string>;

/** Aperçu en direct : identité du routeur et forfaits gardés en mémoire pour ne pas relire Firestore à chaque frappe. */
const PREVIEW_CACHE_TTL_MS = 2 * 60_000;

export class CaptivePortalDraftService {
  private readonly fileStorage: HotspotDraftFileStorage;
  private portalRuntimeResolver: ((routerId: string) => Promise<PortalRuntimeContext | null>) | null =
    null;
  private readonly previewIdentityCache = new Map<string, { identity: string; expiresAt: number }>();
  private readonly previewRuntimeCache = new Map<
    string,
    { context: PortalRuntimeContext | null; expiresAt: number }
  >();

  /** Active les composants Mikxalink (forfaits réels, boutons simulés) dans l'aperçu du studio. */
  setPortalRuntimeContextResolver(
    resolver: ((routerId: string) => Promise<PortalRuntimeContext | null>) | null
  ): void {
    this.portalRuntimeResolver = resolver;
    this.previewRuntimeCache.clear();
  }

  private async getPreviewIdentity(routerId: string, context: ExecutionContext): Promise<string> {
    const cached = this.previewIdentityCache.get(routerId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.identity;
    }
    const draft = await this.getOrInitDraft(routerId, context, undefined, false, true);
    const identity = draft.routerIdentity || draft.routerName;
    this.previewIdentityCache.set(routerId, { identity, expiresAt: Date.now() + PREVIEW_CACHE_TTL_MS });
    return identity;
  }

  private async getPreviewRuntimeContext(routerId: string): Promise<PortalRuntimeContext | null> {
    if (!this.portalRuntimeResolver) return null;
    const cached = this.previewRuntimeCache.get(routerId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.context;
    }
    const context = await this.portalRuntimeResolver(routerId).catch(() => null);
    this.previewRuntimeCache.set(routerId, { context, expiresAt: Date.now() + PREVIEW_CACHE_TTL_MS });
    return context;
  }

  constructor(
    private readonly routerRepo: IRouterRepository,
    private readonly backupRepo: IHotspotPortalBackupRepository,
    private readonly draftRepo: IHotspotPortalDraftRepository,
    private readonly auditLogRepo: IAuditLogRepository,
    customStorageRootDir?: string,
    private readonly fileService?: CaptivePortalFileService
  ) {
    this.fileStorage = new HotspotDraftFileStorage(customStorageRootDir);
  }

  private requireAdminAccess(context: ExecutionContext): void {
    if (!context || (context.actorRole !== 'super_admin' && context.actorRole !== 'admin')) {
      throw new ForbiddenError(
        'Accès refusé : seul un administrateur opérationnel ou Super Admin est autorisé à éditer les portails captifs'
      );
    }
  }

  /**
   * Récupère le brouillon actif pour un routeur, ou l'initialise automatiquement
   * depuis sa dernière sauvegarde récupérée (ou directement depuis le routeur MikroTik si aucune sauvegarde n'existe encore).
   * Si login.html est introuvable ou illisible, lève une erreur explicite sans jamais injecter de modèle fictif.
   */
  async getOrInitDraft(
    routerId: string,
    context: ExecutionContext,
    forceBackupId?: string,
    useTemplateFallback: boolean = false,
    skipFileSync: boolean = false
  ): Promise<HotspotPortalDraftEntity> {
    this.requireAdminAccess(context);

    const router = await this.routerRepo.findById(routerId);
    if (!router) {
      throw new NotFoundError(`Routeur MikroTik introuvable avec l'identifiant "${routerId}"`);
    }

    // Sélectionner ou récupérer la sauvegarde source réelle
    let sourceBackup: HotspotPortalBackupEntity | null = null;
    let isStarterTemplate = false;

    let existingDraft = await this.draftRepo.findByRouterId(routerId);

    // Auto-détection : si aucun brouillon n'est enregistré dans draftRepo mais qu'un dossier draft/login.html existe sur disque
    if (!forceBackupId && !existingDraft) {
      const hasDiskLogin = await this.fileStorage.existsDraftFile(routerId, 'login.html');
      if (hasDiskLogin) {
        const diskFiles = await this.fileStorage.scanFiles(routerId);
        const visualConfig: VisualPortalConfig = JSON.parse(
          JSON.stringify(DEFAULT_VISUAL_PORTAL_CONFIG)
        );
        try {
          const rawLogin = await this.fileStorage.readDraftFile(routerId, 'login.html');
          const content = rawLogin.buffer.toString('utf-8');
          const brandMatch = content.match(/<h3\s+class="brand"[^>]*>([\s\S]*?)<\/h3>/i);
          if (brandMatch && brandMatch[1].trim()) {
            visualConfig.brandName = brandMatch[1].trim();
            visualConfig.title = brandMatch[1].trim();
          }
        } catch {
          // Ignorer
        }
        const zoneIds = Array.isArray(router.zoneIds) ? router.zoneIds : [];
        if (zoneIds.length === 1) {
          visualConfig.selectedZoneId = zoneIds[0];
        }
        const recoveredDraft: HotspotPortalDraftEntity = {
          id: generateEntityId('CPD'),
          routerId: router.id,
          routerName: router.name,
          routerIdentity: (router as any).identity || router.name,
          rosVersion: router.rosVersion,
          hotspotDirectory: 'hotspot',
          sourceBackupId: 'disk-recovered-draft',
          sourceBackupVersion: 1,
          status: 'draft',
          visualConfig,
          files: diskFiles,
          storagePath: this.fileStorage.getDraftDir(routerId),
          isDirty: false,
          lastSynchronizedMode: 'initial',
          lastSavedByUserId: context?.actorId || 'system',
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        await this.draftRepo.save(recoveredDraft);
        return recoveredDraft;
      }
    }

    if (!forceBackupId && existingDraft) {
      // Vérifier si login.html existe bien sur disque dans le brouillon
      const loginExists = await this.fileStorage.existsDraftFile(routerId, 'login.html');
      if (loginExists) {
        // MISSION 05.15-D.1 : Vérifier si le brouillon actuel est contaminé par l'ancien template générique
        // alors qu'une véritable sauvegarde avec le login.html réel existe
        let isGenericDraft = existingDraft.sourceBackupId === 'template-tikwifi-starter';
        if (!isGenericDraft) {
          try {
            const currentFile = await this.fileStorage.readDraftFile(routerId, 'login.html');
            const currentStr = currentFile.buffer.toString('utf-8');
            isGenericDraft =
              currentStr.includes('tw-starter-hotspot') ||
              (currentStr.includes('Portail Captif TikWiFi') && !currentStr.includes('THOLA_WIFI'));
          } catch {
            isGenericDraft = true;
          }
        }

        let validBackup: HotspotPortalBackupEntity | undefined;
        if (isGenericDraft) {
          const allBackups = await this.backupRepo.findByRouterId(routerId, 20);
          validBackup = allBackups.find((b) => b.hasMainLoginFile && b.status === 'completed');
        }

        if (isGenericDraft && validBackup) {
          // Auto-migration immédiate du brouillon vers la véritable sauvegarde MikroTik
          sourceBackup = validBackup;
        } else {
          if (skipFileSync && Array.isArray(existingDraft.files) && existingDraft.files.length > 0) {
            return existingDraft;
          }
          const diskFiles = await this.fileStorage.scanFiles(routerId);
          const prevSig = existingDraft.files
            .map((f) => `${f.relativePath}:${f.sizeBytes}:${f.sha256}`)
            .join('|');
          const nextSig = diskFiles
            .map((f) => `${f.relativePath}:${f.sizeBytes}:${f.sha256}`)
            .join('|');
          if (prevSig !== nextSig) {
            existingDraft.files = diskFiles;
            await this.draftRepo.save(existingDraft);
          }
          return existingDraft;
        }
      } else {
        if (existingDraft.sourceBackupId === 'template-tikwifi-starter') {
          isStarterTemplate = true;
        } else {
          sourceBackup = await this.backupRepo.findById(existingDraft.sourceBackupId);
        }
      }
    }

    if (!isStarterTemplate && !sourceBackup) {
      if (forceBackupId) {
        sourceBackup = await this.backupRepo.findById(forceBackupId);
        if (!sourceBackup || sourceBackup.routerId !== routerId) {
          throw new NotFoundError(`Sauvegarde spécifiée introuvable pour ce routeur : "${forceBackupId}"`);
        }
      } else {
        const backups = await this.backupRepo.findByRouterId(routerId, 50);
        const validBackup = backups.find((b) => b.hasMainLoginFile && b.status === 'completed') ||
                            backups.find((b) => b.hasMainLoginFile);

        if (!validBackup && backups.length === 0) {
          const diskBackups = await this.fileStorage.findLocalDiskBackups(routerId);
          if (diskBackups.length > 0) {
            const bestDisk = diskBackups[0];
            sourceBackup = {
              id: bestDisk.dirName,
              routerId: router.id,
              routerName: router.name,
              routerIdentity: (router as any).identity || router.name,
              rosVersion: router.rosVersion,
              zoneId: Array.isArray(router.zoneIds) && router.zoneIds.length > 0 ? router.zoneIds[0] : null,
              hotspotDirectory: 'hotspot',
              serverProfileName: 'default',
              version: bestDisk.version,
              status: 'completed',
              totalFilesDiscovered: 0,
              filesSavedCount: 0,
              filesSkippedCount: 0,
              filesFailedCount: 0,
              totalBytesSaved: 0,
              hasMainLoginFile: true,
              storagePath: bestDisk.dirPath,
              files: [],
              warnings: [],
              errorMessage: null,
              retrievedByUserId: context?.actorId || 'system',
              retrievedAt: new Date(),
              createdAt: new Date(),
              updatedAt: new Date(),
            };
          } else if (useTemplateFallback) {
            isStarterTemplate = true;
          } else if (this.fileService) {
            try {
              sourceBackup = await this.fileService.retrieveAndBackupHotspotPortal(routerId, context);
            } catch (retrievalError: any) {
              throw new ServiceUnavailableError(
                `Impossible de récupérer les fichiers du portail Hotspot sur le routeur MikroTik "${router.name}" : ${retrievalError?.message || 'Routeur inaccessible'}`
              );
            }
          } else {
            throw new ConflictError(
              `Aucune sauvegarde de portail captif n'est disponible pour le routeur "${router.name}". Veuillez d'abord explorer et récupérer les fichiers depuis l'onglet Explorateur.`
            );
          }
        } else {
          sourceBackup = validBackup || backups[0];
        }
      }
    }

    // Réinitialiser le dossier de travail draft
    await this.fileStorage.clearDraftDir(routerId);
    const draftDir = this.fileStorage.getDraftDir(routerId);

    let draftWarning: string | null = null;
    if (isStarterTemplate) {
      await this.fileStorage.writeDraftFile(routerId, 'login.html', STARTER_HOTSPOT_LOGIN_HTML);
      await this.fileStorage.writeDraftFile(routerId, 'css/style.css', STARTER_HOTSPOT_STYLE_CSS);
    } else if (sourceBackup) {
      // Copier les véritables fichiers depuis la sauvegarde
      await this.fileStorage.copyDirectory(sourceBackup.storagePath, draftDir);

      // Vérifier la présence impérative de login.html
      const loginExists = await this.fileStorage.existsDraftFile(routerId, 'login.html');
      if (!loginExists) {
        const scanned = await this.fileStorage.scanFiles(routerId);
        const subLogin = scanned.find((f) => f.baseName.toLowerCase() === 'login.html');
        if (subLogin) {
          const subFile = await this.fileStorage.readDraftFile(routerId, subLogin.relativePath);
          await this.fileStorage.writeDraftFile(routerId, 'login.html', subFile.buffer.toString('utf-8'));
          draftWarning = `Le fichier login.html a été initialisé depuis la ressource détectée "${subLogin.relativePath}".`;
        } else if (useTemplateFallback || sourceBackup.warnings?.some((w) => w.toLowerCase().includes('login.html'))) {
          await this.fileStorage.writeDraftFile(routerId, 'login.html', STARTER_HOTSPOT_LOGIN_HTML);
          const styleExists = await this.fileStorage.existsDraftFile(routerId, 'css/style.css');
          if (!styleExists) {
            await this.fileStorage.writeDraftFile(routerId, 'css/style.css', STARTER_HOTSPOT_STYLE_CSS);
          }
          draftWarning = `Note : Le fichier login.html original était absent de la sauvegarde. Un modèle standard Hotspot a été initialisé.`;
        } else {
          // MISSION 05.15-D : Si login.html est introuvable ou illisible, lever une erreur explicite.
          // NE JAMAIS afficher ni générer un modèle fictif à la place.
          throw new NotFoundError(
            `Le fichier login.html est introuvable dans le dossier Hotspot du MikroTik "${router.name}". L'éditeur ne peut pas s'ouvrir sans le portail réel.`
          );
        }
      }
    }

    const scannedFiles = await this.fileStorage.scanFiles(routerId);

    // Initialiser la configuration visuelle à partir du vrai portail (Mission 05.15-D.1)
    const visualConfig: VisualPortalConfig = JSON.parse(
      JSON.stringify(DEFAULT_VISUAL_PORTAL_CONFIG)
    );

    // Extraire le titre et la marque réels depuis le vrai login.html (ex: THOLA_WIFI)
    let extractedBrand = router.name || 'TikWiFi Hotspot';
    try {
      const loginFile = await this.fileStorage.readDraftFile(routerId, 'login.html');
      const loginHtml = loginFile.buffer.toString('utf-8');

      // 1. Chercher d'abord une classe brand, ex: <h3 class="brand">THOLA_WIFI</h3>
      const brandMatch = loginHtml.match(/<([hH][1-6]|div|span|p)[^>]*class=["'][^"']*\bbrand\b[^"']*["'][^>]*>([^<]+)<\/\1>/i);
      if (brandMatch && brandMatch[2]?.trim()) {
        extractedBrand = brandMatch[2].trim();
      } else {
        // 2. Chercher dans <title>
        const titleMatch = loginHtml.match(/<title[^>]*>([^<]+)<\/title>/i);
        if (titleMatch && titleMatch[1]?.trim() && !titleMatch[1].includes('$(hostname)')) {
          extractedBrand = titleMatch[1].trim();
        }
      }
    } catch {
      // Ignorer si lecture impossible
    }

    visualConfig.brandName = extractedBrand;
    visualConfig.title = extractedBrand;
    visualConfig.networkSsid = (router.name || extractedBrand).replace(/\s+/g, '_');

    // Contexte commercial : résolution de la zone Wi-Fi (Mission 05.16-A)
    const zoneIds = Array.isArray(router.zoneIds) ? router.zoneIds : [];
    if (zoneIds.length === 1) {
      visualConfig.selectedZoneId = zoneIds[0];
    } else if (zoneIds.length > 1) {
      visualConfig.selectedZoneId = null;
      if (!draftWarning) {
        draftWarning = `Alerte contexte ambigu : Ce routeur est rattaché à ${zoneIds.length} zones Wi-Fi (${zoneIds.join(', ')}). Veuillez sélectionner la zone spécifique dans l'éditeur.`;
      }
    } else {
      visualConfig.selectedZoneId = null;
      if (!draftWarning) {
        draftWarning = `Attention : Ce routeur MikroTik n'est rattaché à aucune zone commerciale Wi-Fi.`;
      }
    }

    const draftEntity: HotspotPortalDraftEntity = {
      id: existingDraft?.id || generateEntityId('CPD'),
      routerId: router.id,
      routerName: router.name,
      routerIdentity: (router as any).identity || sourceBackup?.routerIdentity || router.name,
      rosVersion: router.rosVersion,
      hotspotDirectory: sourceBackup?.hotspotDirectory || 'hotspot',
      sourceBackupId: sourceBackup?.id || 'template-tikwifi-starter',
      sourceBackupVersion: sourceBackup?.version || 1,
      status: 'draft',
      visualConfig,
      files: scannedFiles,
      storagePath: draftDir,
      isDirty: false,
      lastSynchronizedMode: 'initial',
      lastSavedByUserId: context?.actorId || 'system',
      hasMainLoginFile: true,
      warnings: draftWarning ? [draftWarning] : [],
      createdAt: existingDraft?.createdAt || new Date(),
      updatedAt: new Date(),
    };

    // Appliquer le thème CSS initial de manière non destructrice
    const applyRes = await this.applyVisualConfigToFiles(routerId, visualConfig);
    const updatedFiles = await this.fileStorage.scanFiles(routerId);
    draftEntity.files = updatedFiles;
    draftEntity.warnings = Array.from(
      new Set([...(draftEntity.warnings || []), ...(draftWarning ? [draftWarning] : []), ...applyRes.warnings])
    );

    await this.draftRepo.save(draftEntity);

    try {
      await this.auditLogRepo.createLog({
        action: 'captive_portal.draft_init',
        actorId: context?.actorId || 'system',
        actorRole: context?.actorRole || 'admin',
        targetEntity: 'hotspot_portal_drafts',
        targetId: draftEntity.id,
        changes: {
          after: {
            routerId: router.id,
            sourceBackupId: sourceBackup?.id || 'template-tikwifi-starter',
            sourceBackupVersion: sourceBackup?.version || 1,
          },
        },
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });
    } catch {
      // Tolérer en test si le mock n'implémente pas
    }

    return draftEntity;
  }

  /**
   * Met à jour la configuration visuelle (logo, titre, couleurs, typographie, boutons...)
   * et synchronise immédiatement les fichiers du brouillon (`css/tikwifi-theme.css` et `login.html`).
   */
  async updateVisualConfig(
    routerId: string,
    newConfig: Partial<VisualPortalConfig>,
    context: ExecutionContext
  ): Promise<HotspotPortalDraftEntity> {
    this.requireAdminAccess(context);

    const draft = await this.getOrInitDraft(routerId, context, undefined, false, true);

    // Validation des boutons
    if (newConfig.buttons) {
      if (!Array.isArray(newConfig.buttons)) {
        throw new BadRequestError('Le champ "buttons" doit être une liste');
      }
      for (const btn of newConfig.buttons) {
        if (!btn.label || !btn.label.trim()) {
          throw new BadRequestError('Chaque bouton doit posséder un libellé non vide');
        }
        if (!btn.destination || !btn.destination.trim()) {
          throw new BadRequestError(`Le bouton "${btn.label}" doit posséder une destination`);
        }
        // Validation destination autorisée (pas de javascript: ou data: malveillant)
        const dest = btn.destination.trim().toLowerCase();
        if (dest.startsWith('javascript:') || dest.startsWith('vbscript:')) {
          throw new BadRequestError(`Destination non autorisée pour le bouton "${btn.label}"`);
        }
      }
    }

    const mergedConfig: VisualPortalConfig = {
      ...draft.visualConfig,
      ...newConfig,
      colors: {
        ...draft.visualConfig.colors,
        ...(newConfig.colors || {}),
      },
      typography: {
        ...draft.visualConfig.typography,
        ...(newConfig.typography || {}),
      },
      layout: {
        ...draft.visualConfig.layout,
        ...(newConfig.layout || {}),
      },
      buttons: newConfig.buttons ? [...newConfig.buttons] : draft.visualConfig.buttons,
    };

    // Synchronisation sur disque (génération du CSS et mise à jour des marqueurs visuels dans login.html)
    const applyRes = await this.applyVisualConfigToFiles(routerId, mergedConfig);

    draft.visualConfig = mergedConfig;
    draft.warnings = applyRes.warnings;
    draft.isDirty = true;
    draft.lastSynchronizedMode = 'visual';
    draft.lastSavedByUserId = context.actorId;
    draft.updatedAt = new Date();
    draft.files = await this.fileStorage.scanFiles(routerId);

    await this.draftRepo.save(draft);

    return draft;
  }

  /**
   * Lit le contenu textuel d'un fichier du brouillon pour l'éditeur de code avancé.
   */
  async getDraftFileContent(
    routerId: string,
    relativePath: string,
    context: ExecutionContext
  ): Promise<{ relativePath: string; content: string; mimeType: string }> {
    this.requireAdminAccess(context);
    await this.getOrInitDraft(routerId, context);

    const cleanPath = relativePath.split('\\').join('/').replace(/^\/+/, '');

    try {
      const { buffer, isText, mimeType } = await this.fileStorage.readDraftFile(
        routerId,
        cleanPath
      );

      if (!isText) {
        throw new BadRequestError(
          `Le fichier "${cleanPath}" est un binaire (${mimeType}) et ne peut pas être édité dans l'éditeur de code.`
        );
      }

      return {
        relativePath: cleanPath,
        content: buffer.toString('utf-8'),
        mimeType,
      };
    } catch (err: any) {
      if (err instanceof NotFoundError && cleanPath.toLowerCase() === 'login.html') {
        const draft = await this.draftRepo.findByRouterId(routerId);
        if (draft?.sourceBackupId === 'template-tikwifi-starter') {
          await this.fileStorage.writeDraftFile(routerId, 'login.html', STARTER_HOTSPOT_LOGIN_HTML);
          return {
            relativePath: 'login.html',
            content: STARTER_HOTSPOT_LOGIN_HTML,
            mimeType: 'text/html; charset=utf-8',
          };
        }
        throw new NotFoundError(
          `Le fichier "${cleanPath}" est introuvable dans le dossier Hotspot du routeur "${routerId}".`
        );
      }
      throw err;
    }
  }

  /**
   * Sauvegarde le contenu d'un fichier édité dans l'éditeur de code avancé.
   */
  async saveDraftFileContent(
    routerId: string,
    relativePath: string,
    content: string,
    context: ExecutionContext
  ): Promise<HotspotPortalDraftEntity> {
    this.requireAdminAccess(context);

    const draft = await this.getOrInitDraft(routerId, context, undefined, false, true);

    // Écriture sécurisée sur disque
    await this.fileStorage.writeDraftFile(routerId, relativePath, content);

    // Si on a édité login.html, vérifier si des informations visuelles doivent être mises à jour
    if (relativePath.toLowerCase() === 'login.html') {
      const titleMatch = content.match(/<title>([^<]+)<\/title>/i);
      if (titleMatch && titleMatch[1]?.trim()) {
        draft.visualConfig.title = titleMatch[1].trim();
      }
      const headingMatch = content.match(/<h[1-2][^>]*>([^<]+)<\/h[1-2]>/i);
      if (headingMatch && headingMatch[1]?.trim()) {
        draft.visualConfig.subtitle = headingMatch[1].trim();
      }
    }

    draft.isDirty = true;
    draft.lastSynchronizedMode = 'code';
    draft.lastSavedByUserId = context.actorId;
    draft.updatedAt = new Date();
    draft.files = await this.fileStorage.scanFiles(routerId);

    await this.draftRepo.save(draft);

    return draft;
  }

  /**
   * Crée un nouveau fichier dans le brouillon (ex: custom.css ou alogin.html).
   */
  async createNewDraftFile(
    routerId: string,
    relativePath: string,
    initialContent: string,
    context: ExecutionContext
  ): Promise<HotspotPortalDraftEntity> {
    this.requireAdminAccess(context);

    const draft = await this.getOrInitDraft(routerId, context, undefined, false, true);
    await this.fileStorage.writeDraftFile(routerId, relativePath, initialContent || '/* Nouveau fichier TikWiFi */\n');

    draft.isDirty = true;
    draft.files = await this.fileStorage.scanFiles(routerId);
    draft.updatedAt = new Date();
    await this.draftRepo.save(draft);

    return draft;
  }

  /**
   * Studio : ajoute ou remplace une image ou une police du brouillon (contenu en base64).
   */
  async uploadDraftAsset(
    routerId: string,
    relativePath: string,
    contentBase64: string,
    context: ExecutionContext
  ): Promise<HotspotPortalDraftEntity> {
    this.requireAdminAccess(context);
    const ext = path.extname(relativePath).toLowerCase();
    if (!ALLOWED_IMAGE_EXTENSIONS.has(ext) && !ALLOWED_FONT_EXTENSIONS.has(ext)) {
      throw new BadRequestError(
        `Type de fichier non accepté ("${ext || 'sans extension'}"). Envoyez une image (PNG, JPG, WEBP, GIF, SVG, ICO) ou une police (WOFF, WOFF2, TTF).`
      );
    }
    const buf = Buffer.from(contentBase64, 'base64');
    if (buf.length === 0) {
      throw new BadRequestError('Le fichier envoyé est vide.');
    }
    if (!assetContentMatchesExtension(ext, buf)) {
      throw new BadRequestError(
        `Le contenu de "${path.basename(relativePath)}" ne correspond pas à un fichier ${ext.slice(1).toUpperCase()} valide.`
      );
    }
    const draft = await this.getOrInitDraft(routerId, context, undefined, false, true);
    await this.fileStorage.writeDraftFile(routerId, relativePath, buf);
    return this.touchDraftFiles(draft, context);
  }

  /** Studio : supprime un fichier du brouillon (login.html est protégé). */
  async deleteDraftFileFromStudio(
    routerId: string,
    relativePath: string,
    context: ExecutionContext
  ): Promise<HotspotPortalDraftEntity> {
    this.requireAdminAccess(context);
    const draft = await this.getOrInitDraft(routerId, context, undefined, false, true);
    await this.fileStorage.deleteDraftFile(routerId, relativePath);
    return this.touchDraftFiles(draft, context);
  }

  /** Studio : renomme ou déplace un fichier du brouillon sans écraser un fichier existant. */
  async renameDraftFile(
    routerId: string,
    fromPath: string,
    toPath: string,
    context: ExecutionContext
  ): Promise<HotspotPortalDraftEntity> {
    this.requireAdminAccess(context);
    if (fromPath.toLowerCase() === 'login.html' || toPath.toLowerCase() === 'login.html') {
      throw new BadRequestError('Le fichier principal "login.html" ne peut pas être renommé ni remplacé.');
    }
    if (path.extname(fromPath).toLowerCase() !== path.extname(toPath).toLowerCase()) {
      throw new BadRequestError("Le renommage doit conserver l'extension du fichier.");
    }
    const draft = await this.getOrInitDraft(routerId, context, undefined, false, true);
    if (await this.fileStorage.existsDraftFile(routerId, toPath)) {
      throw new BadRequestError(`Un fichier "${toPath}" existe déjà.`);
    }
    const source = await this.fileStorage.readDraftFile(routerId, fromPath);
    await this.fileStorage.writeDraftFile(routerId, toPath, source.buffer);
    await this.fileStorage.deleteDraftFile(routerId, fromPath);
    return this.touchDraftFiles(draft, context);
  }

  private async touchDraftFiles(
    draft: HotspotPortalDraftEntity,
    context: ExecutionContext
  ): Promise<HotspotPortalDraftEntity> {
    draft.isDirty = true;
    draft.lastSavedByUserId = context.actorId;
    draft.files = await this.fileStorage.scanFiles(draft.routerId);
    draft.updatedAt = new Date();
    await this.draftRepo.save(draft);
    return draft;
  }

  /**
   * Sauvegarde formellement l'état du brouillon (réinitialise l'état isDirty).
   */
  async saveDraftState(
    routerId: string,
    context: ExecutionContext
  ): Promise<HotspotPortalDraftEntity> {
    this.requireAdminAccess(context);

    const draft = await this.getOrInitDraft(routerId, context, undefined, false, true);
    draft.isDirty = false;
    draft.status = 'modified';
    draft.lastSavedByUserId = context.actorId;
    draft.updatedAt = new Date();

    await this.draftRepo.save(draft);

    try {
      await this.auditLogRepo.createLog({
        action: 'captive_portal.draft_saved',
        actorId: context.actorId,
        actorRole: context.actorRole,
        targetEntity: 'hotspot_portal_drafts',
        targetId: draft.id,
        changes: {
          after: {
            routerId,
            filesCount: draft.files.length,
            visualConfig: draft.visualConfig,
          },
        },
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });
    } catch {
      // Tolérer en test si le mock n'implémente pas
    }

    return draft;
  }

  /**
   * Réinitialise le brouillon en recopiant intégralement la sauvegarde d'origine.
   */
  async resetDraftToBackup(
    routerId: string,
    context: ExecutionContext
  ): Promise<HotspotPortalDraftEntity> {
    this.requireAdminAccess(context);

    const currentDraft = await this.draftRepo.findByRouterId(routerId);
    const sourceBackupId = currentDraft?.sourceBackupId;

    // Purger complètement l'environnement de brouillon
    await this.fileStorage.clearDraftDir(routerId);
    await this.draftRepo.deleteByRouterId(routerId);

    return this.getOrInitDraft(routerId, context, sourceBackupId);
  }

  /**
   * Génère le HTML de prévisualisation isolée avec variables RouterOS simulées.
   */
  async generateSimulatedPreview(
    routerId: string,
    context: ExecutionContext,
    options?: { simulateError?: boolean; simulateUser?: string; overrides?: PreviewFileOverrides }
  ): Promise<string> {
    this.requireAdminAccess(context);

    const routerIdentity = await this.getPreviewIdentity(routerId, context);

    // Fichiers non enregistrés du studio prioritaires sur le disque (aperçu en direct)
    const overrides = new Map<string, string>();
    for (const [rel, content] of Object.entries(options?.overrides || {})) {
      overrides.set(rel.replace(/^\.\//, ''), content);
    }
    const readPreviewFile = async (rel: string): Promise<{ buffer: Buffer; mimeType: string }> => {
      const clean = rel.replace(/^\.\//, '');
      const override = overrides.get(clean);
      if (override !== undefined) {
        return { buffer: Buffer.from(override, 'utf-8'), mimeType: 'text/plain' };
      }
      return this.fileStorage.readDraftFile(routerId, clean);
    };

    if (!overrides.has('login.html')) {
      const loginExists = await this.fileStorage.existsDraftFile(routerId, 'login.html');
      if (!loginExists) {
        throw new NotFoundError(
          `Impossible de générer l'aperçu : le fichier login.html est introuvable pour le routeur "${routerIdentity}".`
        );
      }
    }

    const file = await readPreviewFile('login.html');
    const rawHtml = file.buffer.toString('utf-8');

    // 1. Simulation des variables RouterOS indispensables et des blocs conditionnels
    const simulatedError = options?.simulateError
      ? 'Identifiant ou code ticket invalide. Veuillez vérifier vos identifiants.'
      : '';
    const simulatedUser = options?.simulateUser || 'client_test_tikwifi';

    let previewHtml = rawHtml;

    // Évaluation des conditions RouterOS Hotspot CHAP $(if chap-id)...$(endif)
    // Par défaut dans Hotspot RouterOS, CHAP est activé
    previewHtml = previewHtml.replace(
      /\$\(if\s+chap-id\)[\r\n]*([\s\S]*?)(?:\$\(else\)[\r\n]*([\s\S]*?))?\$\(endif\)/gi,
      '$1'
    );
    // Supprimer les balises conditionnelles inline dans les balises HTML, ex: $(if chap-id) onSubmit="..." $(endif)
    previewHtml = previewHtml.replace(
      /\$\(if\s+chap-id\)\s*([\s\S]*?)\s*\$\(endif\)/gi,
      '$1'
    );

    // Évaluation des conditions MikroTik Hotspot $(if error)...$(else)...$(endif)
    if (options?.simulateError) {
      previewHtml = previewHtml.replace(
        /\$\(if\s+error\)[\r\n]*([\s\S]*?)(?:\$\(else\)[\r\n]*([\s\S]*?))?\$\(endif\)/gi,
        '$1'
      );
    } else {
      previewHtml = previewHtml.replace(
        /\$\(if\s+error\)[\r\n]*([\s\S]*?)(?:\$\(else\)[\r\n]*([\s\S]*?))?\$\(endif\)/gi,
        (_m, _p1, p2) => p2 || ''
      );
    }

    // Évaluation des conditions $(if logged-in == 'yes')...$(endif)
    previewHtml = previewHtml.replace(
      /\$\(if\s+logged-in\s*==\s*['"]yes['"]\)[\r\n]*([\s\S]*?)(?:\$\(else\)[\r\n]*([\s\S]*?))?\$\(endif\)/gi,
      (_m, _p1, p2) => p2 || ''
    );
    previewHtml = previewHtml.replace(
      /\$\(if\s+trial\s*==\s*['"]yes['"]\)[\r\n]*([\s\S]*?)(?:\$\(else\)[\r\n]*([\s\S]*?))?\$\(endif\)/gi,
      '$1'
    );

    previewHtml = previewHtml
      .split('$(link-login-only)').join('#tikwifi-simulated-login')
      .split('$(link-login)').join('#tikwifi-simulated-login')
      .split('$(link-orig)').join('https://www.google.com')
      .split('$(link-orig-esc)').join('https%3A%2F%2Fwww.google.com')
      .split('$(username)').join(simulatedUser)
      .split('$(password)').join('••••••••')
      .split('$(error)').join(simulatedError)
      .split('$(hostname)').join('hotspot.tikwifi.local')
      .split('$(identity)').join(routerIdentity)
      .split('$(mac)').join('AA:BB:CC:11:22:33')
      .split('$(ip)').join('192.168.88.254')
      .split('$(logged-in)').join('no')
      .split('$(trial)').join('yes')
      .split('$(chap-id)').join('4')
      .split('$(chap-challenge)').join('abcdef0123456789abcdef0123456789')
      .split('$(interface-name)').join('wlan1');

    // Si une erreur était demandée mais que la template n'avait aucune balise $(error),
    // injecter un bandeau d'alerte simulé visible
    if (options?.simulateError && !previewHtml.includes(simulatedError)) {
      const errorBanner = `\n<div class="tw-simulated-error" style="background:#EF4444; color:#FFFFFF; padding:10px 14px; border-radius:8px; margin:12px auto; max-width:480px; text-align:center; font-size:13px; font-weight:600; display:flex; align-items:center; justify-content:center; gap:8px;"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg><span>${simulatedError}</span></div>\n`;
      if (previewHtml.includes('<form')) {
        previewHtml = previewHtml.replace('<form', `${errorBanner}<form`);
      } else if (previewHtml.includes('<body>')) {
        previewHtml = previewHtml.replace('<body>', `<body>${errorBanner}`);
      }
    }

    // 2. Inlining complet des feuilles de style CSS locales
    // pour garantir un rendu parfait dans l'iframe srcDoc sans requêtes réseau et sans erreurs 401
    const linkMatches = Array.from(
      previewHtml.matchAll(/<link\b(?=[^>]*\brel=["']stylesheet["'])(?=[^>]*\bhref=["']([^"']+)["'])[^>]*>/gi)
    );
    for (const match of linkMatches) {
      const fullTag = match[0];
      const href = match[1];
      if (!href.startsWith('http://') && !href.startsWith('https://') && !href.startsWith('//')) {
        const cleanRelPath = href.replace(/^\.\//, '').split('?')[0];
        try {
          const cssFile = await readPreviewFile(cleanRelPath);
          const inlinedStyle = `<style data-tikwifi-source="${cleanRelPath}">\n${cssFile.buffer.toString('utf-8')}\n</style>`;
          previewHtml = previewHtml.replace(fullTag, inlinedStyle);
        } catch {
          // Si le fichier CSS n'existe pas localement, laisser la balise
        }
      }
    }

    // 3. Conversion des polices locales en Data URIs dans les feuilles de styles inlinées
    const fontMatches = Array.from(
      previewHtml.matchAll(/url\(['"]?(\.\/font\/[a-zA-Z0-9_\-\.]+)(\?[^'"\)]*)?['"]?\)/gi)
    );
    for (const match of fontMatches) {
      const fullMatch = match[0];
      const fontRelPath = match[1].replace(/^\.\//, '');
      try {
        const fontFile = await this.fileStorage.readDraftFile(routerId, fontRelPath);
        const dataUri = `url("data:${fontFile.mimeType};base64,${fontFile.buffer.toString('base64')}")`;
        previewHtml = previewHtml.replace(fullMatch, dataUri);
      } catch {
        // Ignorer si police non présente
      }
    }

    // 4. Inlining complet des scripts JS locaux (ex: md5.js) pour fonctionnement hors réseau
    const scriptMatches = Array.from(
      previewHtml.matchAll(/<script\b(?=[^>]*\bsrc=["']([^"']+)["'])[^>]*>\s*<\/script>/gi)
    );
    for (const match of scriptMatches) {
      const fullTag = match[0];
      const src = match[1];
      if (!src.startsWith('http://') && !src.startsWith('https://') && !src.startsWith('//') && !src.startsWith('/api')) {
        const cleanRelPath = src.replace(/^\.\//, '').split('?')[0];
        try {
          const scriptFile = await readPreviewFile(cleanRelPath);
          const inlinedScript = `<script type="text/javascript" data-tikwifi-inlined="${cleanRelPath}">\n${scriptFile.buffer.toString('utf-8')}\n</script>`;
          previewHtml = previewHtml.replace(fullTag, inlinedScript);
        } catch {
          // Laisser tel quel si non trouvé
        }
      }
    }

    // 5. Conversion des images et logos locaux en Data URIs Base64 autonomes
    const imgMatches = Array.from(
      previewHtml.matchAll(/<(?:img|input)\b(?=[^>]*\bsrc=["'](?!http:\/\/|https:\/\/|data:|\/\/)([^"']+)["'])[^>]*>/gi)
    );
    for (const match of imgMatches) {
      const fullTag = match[0];
      const src = match[1];
      const cleanRelPath = src.replace(/^\.\//, '').split('?')[0];
      try {
        const imgFile = await this.fileStorage.readDraftFile(routerId, cleanRelPath);
        const dataUri = `data:${imgFile.mimeType};base64,${imgFile.buffer.toString('base64')}`;
        const newTag = fullTag
          .replace(`src="${src}"`, `src="${dataUri}"`)
          .replace(`src='${src}'`, `src='${dataUri}'`);
        previewHtml = previewHtml.replace(fullTag, newTag);
      } catch {
        // Laisser tel quel si non trouvé
      }
    }

    // 6. Réécriture de secours pour les éventuelles autres ressources relatives (polices, scripts)
    const assetBaseUrl = `/api/v1/admin/captive-portals/routers/${routerId}/draft/files/raw?path=`;
    previewHtml = previewHtml.replace(
      /(href|src)=["'](?!http:\/\/|https:\/\/|#|data:)([^"']+)["']/gi,
      (_match, attr, relPath) => {
        const cleanPath = relPath.startsWith('./') ? relPath.substring(2) : relPath;
        return `${attr}="${assetBaseUrl}${encodeURIComponent(cleanPath)}"`;
      }
    );

    // 3. Injection d'un intercepteur de formulaire pour empêcher les soumissions réelles
    // et neutraliser tout script pouvant tenter d'accéder au contexte parent TikWiFi
    const securityScript = `
<script>
  (function() {
    window.addEventListener('DOMContentLoaded', function() {
      function showNotice(text, bg) {
        var notice = document.getElementById('tw-preview-notice');
        if (!notice) {
          notice = document.createElement('div');
          notice.id = 'tw-preview-notice';
          notice.style.position = 'fixed';
          notice.style.bottom = '16px';
          notice.style.left = '50%';
          notice.style.transform = 'translateX(-50%)';
          notice.style.color = '#FFFFFF';
          notice.style.padding = '8px 16px';
          notice.style.borderRadius = '9999px';
          notice.style.fontSize = '12px';
          notice.style.fontWeight = 'bold';
          notice.style.boxShadow = '0 4px 6px -1px rgba(0,0,0,0.2)';
          notice.style.zIndex = '999999';
          notice.style.maxWidth = '90%';
          notice.style.textAlign = 'center';
          document.body.appendChild(notice);
        }
        notice.style.background = bg || '#10B981';
        notice.textContent = text;
        setTimeout(function() { if (notice) notice.remove(); }, 3500);
      }

      var forms = document.querySelectorAll('form');
      forms.forEach(function(f) {
        // Les composants Mikxalink (data-mx) affichent leur propre simulation
        if (f.getAttribute('data-mx')) return;
        f.addEventListener('submit', function(e) {
          e.preventDefault();
          showNotice('Simulateur TikWiFi : Formulaire Hotspot soumis avec succès (Mode Prévisualisation)', '#10B981');
        });
      });

      var actionLinks = document.querySelectorAll('a[data-btn-type]');
      actionLinks.forEach(function(a) {
        a.addEventListener('click', function(e) {
          var btnType = a.getAttribute('data-btn-type');
          if (btnType === 'buy_online') {
            e.preventDefault();
            showNotice('Simulateur TikWiFi : Clic « Acheter un ticket » -> Navigation vers ' + a.getAttribute('href'), '#10B981');
          } else if (btnType === 'find_vendor') {
            e.preventDefault();
            showNotice('Simulateur TikWiFi : Clic « Trouver un vendeur » -> ' + a.getAttribute('href') + ' (Service en cours de déploiement)', '#F59E0B');
          }
        });
      });
    });
  })();
</script>
`;

    // Composants fonctionnels Mikxalink : forfaits réels du routeur, boutons simulés
    if (/\bdata-mx\s*=/i.test(previewHtml)) {
      const runtimeContext = await this.getPreviewRuntimeContext(routerId);
      if (runtimeContext) {
        previewHtml = injectPreviewRuntime(previewHtml, runtimeContext, simulatedError);
      }
    }

    if (previewHtml.includes('</body>')) {
      previewHtml = previewHtml.replace('</body>', `${securityScript}</body>`);
    } else {
      previewHtml += securityScript;
    }

    return previewHtml;
  }

  /**
   * Export du brouillon enregistré : une archive ZIP de tous ses fichiers, à garder en sauvegarde
   * ou à réutiliser sur un autre routeur. Le script Mikxalink ajouté à la publication n'y figure pas.
   */
  async exportDraftZip(routerId: string, context: ExecutionContext): Promise<{ buffer: Buffer; fileCount: number }> {
    this.requireAdminAccess(context);
    await this.getOrInitDraft(routerId, context);
    const files = await this.fileStorage.scanFiles(routerId);
    if (!files.length) throw new NotFoundError('Le brouillon de ce portail ne contient aucun fichier.');
    const entries = [];
    for (const f of files) {
      const { buffer } = await this.fileStorage.readDraftFile(routerId, f.relativePath);
      entries.push({ path: f.relativePath, data: buffer, modifiedAt: new Date(f.lastModifiedAt) });
    }
    return { buffer: buildZip(entries), fileCount: entries.length };
  }

  /**
   * Remplace le brouillon par un portail envoyé en ZIP (portail Mikhmon, modèle acheté, export Mikxalink…).
   * Tout est vérifié en mémoire AVANT de toucher au brouillon ; le routeur n'est modifié qu'à la publication.
   */
  async importDraftZip(
    routerId: string,
    zipBase64: string,
    context: ExecutionContext
  ): Promise<{ draft: HotspotPortalDraftEntity; importedCount: number; skipped: string[]; stripPrefix: string | null }> {
    this.requireAdminAccess(context);
    const zipBuf = Buffer.from(zipBase64, 'base64');
    if (zipBuf.length === 0) throw new BadRequestError('Le fichier envoyé est vide.');

    let entries;
    try {
      entries = readZip(zipBuf, {
        maxEntries: 250,
        maxEntryBytes: MAX_IMAGE_FILE_BYTES,
        maxTotalBytes: 10 * 1024 * 1024,
      });
    } catch (err) {
      if (err instanceof ZipReadError) throw new BadRequestError(err.message);
      throw err;
    }

    // Fichiers parasites ajoutés par macOS / Windows
    const skipped: string[] = [];
    entries = entries.filter((e) => {
      const parts = e.path.split('/');
      const base = parts[parts.length - 1].toLowerCase();
      const junk = parts[0] === '__MACOSX' || parts.some((p) => p.startsWith('.')) || base === 'thumbs.db' || base === 'desktop.ini';
      return !junk;
    });

    // login.html à la racine, ou dans un unique dossier englobant (ex. « hotspot/login.html »)
    let stripPrefix: string | null = null;
    if (!entries.some((e) => e.path.toLowerCase() === 'login.html')) {
      const firstDirs = new Set(entries.map((e) => (e.path.includes('/') ? e.path.split('/')[0] : '')));
      const [only] = Array.from(firstDirs);
      if (firstDirs.size === 1 && only && entries.some((e) => e.path.toLowerCase() === `${only.toLowerCase()}/login.html`)) {
        stripPrefix = only;
        entries = entries.map((e) => ({ ...e, path: e.path.slice(only.length + 1) }));
      } else {
        throw new BadRequestError(
          'Aucun fichier login.html à la racine de l’archive : ce ZIP ne ressemble pas à un portail Hotspot MikroTik.'
        );
      }
    }

    const accepted: Array<{ path: string; data: Buffer }> = [];
    for (const e of entries) {
      const ext = path.extname(e.path).toLowerCase();
      const isText = ALLOWED_TEXT_EXTENSIONS.has(ext);
      const isAsset = ALLOWED_IMAGE_EXTENSIONS.has(ext) || ALLOWED_FONT_EXTENSIONS.has(ext);
      if (!isText && !isAsset) {
        skipped.push(`${e.path} (type de fichier non accepté)`);
        continue;
      }
      if (isText && e.data.length > MAX_TEXT_FILE_BYTES) {
        skipped.push(`${e.path} (plus de 512 Ko)`);
        continue;
      }
      if (isAsset && !assetContentMatchesExtension(ext, e.data)) {
        skipped.push(`${e.path} (contenu différent de son extension)`);
        continue;
      }
      try {
        // Mêmes règles qu'à la publication : noms dangereux et extensions refusées dès maintenant
        validatePortalPackageEntry('hotspot', e.path, e.data.length);
      } catch (err: any) {
        skipped.push(`${e.path} (${err?.message || 'refusé'})`);
        continue;
      }
      accepted.push(e);
    }
    if (!accepted.some((e) => e.path.toLowerCase() === 'login.html')) {
      throw new BadRequestError('Le fichier login.html de l’archive a été refusé : import annulé.');
    }

    if (!(await this.routerRepo.findById(routerId))) {
      throw new NotFoundError(`Routeur MikroTik introuvable avec l'identifiant "${routerId}"`);
    }
    await this.fileStorage.clearDraftDir(routerId);
    for (const e of accepted) {
      await this.fileStorage.writeDraftFile(routerId, e.path, e.data);
    }
    // Brouillon existant conservé ; sinon créé à partir des fichiers qui viennent d'être écrits
    const draft = await this.getOrInitDraft(routerId, context, undefined, false, true);
    const saved = await this.touchDraftFiles(draft, context);

    try {
      await this.auditLogRepo.createLog({
        action: 'captive_portal.draft_zip_imported',
        actorId: context.actorId,
        actorRole: context.actorRole,
        targetEntity: 'hotspot_portal_drafts',
        targetId: draft.id,
        changes: { after: { routerId, importedCount: accepted.length, skippedCount: skipped.length } },
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });
    } catch {
      // journal non bloquant
    }
    return { draft: saved, importedCount: accepted.length, skipped, stripPrefix };
  }

  /**
   * Sert un fichier statique brut du brouillon (image, CSS, police) pour le rendu iframe.
   */
  async getRawDraftFile(
    routerId: string,
    relativePath: string,
    context: ExecutionContext
  ): Promise<{ buffer: Buffer; mimeType: string }> {
    this.requireAdminAccess(context);
    await this.getOrInitDraft(routerId, context);
    const { buffer, mimeType } = await this.fileStorage.readDraftFile(routerId, relativePath);
    return { buffer, mimeType };
  }

  // =========================================================================
  // LOGIQUE DE SYNCHRONISATION VISUELLE <-> FICHIERS (HTML / CSS)
  // =========================================================================

  private async applyVisualConfigToFiles(
    routerId: string,
    config: VisualPortalConfig
  ): Promise<{ warnings: string[] }> {
    const appliedWarnings: string[] = [];
    // 1. Génération et écriture de css/tikwifi-theme.css
    const themeCss = this.generateThemeCss(config);
    await this.fileStorage.writeDraftFile(routerId, 'css/tikwifi-theme.css', themeCss);

    // 2. Mise à jour des balises visuelles dans login.html
    try {
      const loginFile = await this.fileStorage.readDraftFile(routerId, 'login.html');
      let loginHtml = loginFile.buffer.toString('utf-8');

      // Assurer l'inclusion de css/tikwifi-theme.css dans <head>
      if (!loginHtml.includes('css/tikwifi-theme.css')) {
        const linkTag = '\n  <link rel="stylesheet" href="css/tikwifi-theme.css">';
        if (loginHtml.includes('</head>')) {
          loginHtml = loginHtml.replace('</head>', `${linkTag}\n</head>`);
        } else {
          loginHtml = `${linkTag}\n${loginHtml}`;
        }
      }

      // Gestion de l'en-tête de marque (Header)
      const brandRegex = /(<([hH][1-6]|div|span|p)[^>]*class=["'][^"']*\bbrand\b[^"']*["'][^>]*>)([^<]+)(<\/\2>)/i;
      const hasNativeBrand = brandRegex.test(loginHtml);

      const headerMarkerStart = '<!-- TIKWIFI:VISUAL_HEADER_START -->';
      const headerMarkerEnd = '<!-- TIKWIFI:VISUAL_HEADER_END -->';

      if (hasNativeBrand) {
        // Mettre à jour directement l'élément de marque natif (ex: <h3 class="brand">THOLA_WIFI</h3>)
        loginHtml = loginHtml.replace(brandRegex, (_match, openTag, _tag, _oldText, closeTag) => {
          return `${openTag}${config.title || config.brandName || _oldText}${closeTag}`;
        });
        // Si un en-tête TikWiFi artificiel avait été injecté précédemment, le retirer proprement
        if (loginHtml.includes(headerMarkerStart) && loginHtml.includes(headerMarkerEnd)) {
          const bStart = loginHtml.indexOf(headerMarkerStart);
          const bEnd = loginHtml.indexOf(headerMarkerEnd) + headerMarkerEnd.length;
          loginHtml = loginHtml.substring(0, bStart) + loginHtml.substring(bEnd);
        }
      } else {
        const newHeaderHtml = this.renderVisualHeaderHtml(config);
        if (loginHtml.includes(headerMarkerStart) && loginHtml.includes(headerMarkerEnd)) {
          const before = loginHtml.substring(0, loginHtml.indexOf(headerMarkerStart));
          const after = loginHtml.substring(loginHtml.indexOf(headerMarkerEnd) + headerMarkerEnd.length);
          loginHtml = `${before}${headerMarkerStart}\n${newHeaderHtml}\n${headerMarkerEnd}${after}`;
        } else {
          // Insérer au début du body ou avant le premier formulaire non-sendin
          const formIndex = loginHtml.indexOf('<form');
          if (formIndex !== -1) {
            loginHtml =
              loginHtml.substring(0, formIndex) +
              `${headerMarkerStart}\n${newHeaderHtml}\n${headerMarkerEnd}\n\n` +
              loginHtml.substring(formIndex);
          } else if (loginHtml.includes('<body>')) {
            loginHtml = loginHtml.replace(
              '<body>',
              `<body>\n${headerMarkerStart}\n${newHeaderHtml}\n${headerMarkerEnd}\n`
            );
          }
        }
      }

      // Résolution et validation stricte de PUBLIC_APP_URL (Mission 05.16-A.1)
      const rawPublicUrl = process.env.PUBLIC_APP_URL;
      const urlValidation = validatePublicPortalBaseUrl(rawPublicUrl);

      if (!urlValidation.isValid) {
        appliedWarnings.push(
          `Configuration requise : ${urlValidation.errorReason} Les boutons commerciaux (« Acheter un ticket », « Trouver un vendeur ») sont désactivés pour empêcher toute redirection non sécurisée ou erronée.`
        );
        // Désactiver explicitement les boutons commerciaux dans la configuration si l'URL publique est absente ou invalide
        if (config.buttons) {
          for (const b of config.buttons) {
            if (b.type === 'buy_online' || b.type === 'find_vendor') {
              b.enabled = false;
            }
          }
        }
      }

      // Résolution du contexte Router et Zone commerciale pour les boutons (Mission 05.16-A)
      const router = await this.routerRepo.findById(routerId);
      let zoneId: string | null = null;
      let zoneError: string | null = null;

      if (router) {
        const zoneIds = Array.isArray(router.zoneIds) ? router.zoneIds : [];
        if (config.selectedZoneId && zoneIds.includes(config.selectedZoneId)) {
          zoneId = config.selectedZoneId;
        } else if (zoneIds.length === 1) {
          zoneId = zoneIds[0];
          config.selectedZoneId = zoneId;
        } else if (zoneIds.length > 1) {
          zoneError = 'ambiguous_zone';
          appliedWarnings.push(
            `Alerte contexte ambigu : Ce routeur est rattaché à ${zoneIds.length} zones Wi-Fi (${zoneIds.join(', ')}). Veuillez sélectionner la zone spécifique dans l'éditeur.`
          );
        } else {
          zoneError = 'no_zone_assigned';
          appliedWarnings.push(
            `Attention : Ce routeur MikroTik n'est rattaché à aucune zone commerciale Wi-Fi.`
          );
        }
      }

      const buttonContext = {
        routerId,
        zoneId,
        zoneError,
        publicAppUrl: urlValidation.isValid ? urlValidation.normalizedUrl : null,
        isPublicUrlValid: urlValidation.isValid,
        urlValidationError: urlValidation.errorReason,
      };

      // Marqueurs visuels de boutons d'action commerciaux
      const buttonsMarkerStart = '<!-- TIKWIFI:VISUAL_BUTTONS_START -->';
      const buttonsMarkerEnd = '<!-- TIKWIFI:VISUAL_BUTTONS_END -->';
      const hasActiveButtons = config.buttons && config.buttons.some((b) => b.enabled);
      const newButtonsHtml = hasActiveButtons ? this.renderVisualButtonsHtml(config.buttons, buttonContext) : '';

      // Assurer la présence de l'ancre id="login-section" sur le formulaire natif ou sa boîte
      if (!loginHtml.includes('id="login-section"')) {
        if (loginHtml.includes('id="infologin"')) {
          loginHtml = loginHtml.replace(
            /<div\b(?=[^>]*\bid=["']infologin["'])(?=[^>]*\bclass=["']([^"']*)["'])[^>]*>/i,
            '<div id="login-section" class="$1" id="infologin">'
          );
        }
        if (!loginHtml.includes('id="login-section"') && loginHtml.includes('<form')) {
          loginHtml = loginHtml.replace(/<form\b(?=[^>]*\bname=["']login["'])/i, '$& id="login-section"');
        }
      }

      // Nettoyer les marqueurs existants pour repositionnement ou mise à jour
      if (loginHtml.includes(buttonsMarkerStart) && loginHtml.includes(buttonsMarkerEnd)) {
        const bStart = loginHtml.indexOf(buttonsMarkerStart);
        const bEnd = loginHtml.indexOf(buttonsMarkerEnd) + buttonsMarkerEnd.length;
        loginHtml = loginHtml.substring(0, bStart) + loginHtml.substring(bEnd);
      }

      if (hasActiveButtons) {
        // Placement idéal THOLA_WIFI : directement sous le bloc d'en-tête de marque
        const brandBoxMatch = loginHtml.match(/<div[^>]*class=["'][^"']*\bbox\b[^"']*["'][^>]*>[\s\S]*?<[hH][1-6][^>]*class=["'][^"']*\bbrand\b[^"']*["'][\s\S]*?<\/div>/i);
        if (brandBoxMatch && brandBoxMatch.index !== undefined) {
          const insertPos = brandBoxMatch.index + brandBoxMatch[0].length;
          loginHtml =
            loginHtml.substring(0, insertPos) +
            `\n${buttonsMarkerStart}\n${newButtonsHtml}\n${buttonsMarkerEnd}\n` +
            loginHtml.substring(insertPos);
        } else {
          // Fallback : avant le formulaire login natif ou avant </body>
          const loginFormMatch = loginHtml.match(/<form[^>]*name=["']login["']/i);
          if (loginFormMatch && loginFormMatch.index !== undefined) {
            const insertPos = loginFormMatch.index;
            loginHtml =
              loginHtml.substring(0, insertPos) +
              `${buttonsMarkerStart}\n${newButtonsHtml}\n${buttonsMarkerEnd}\n` +
              loginHtml.substring(insertPos);
          } else if (loginHtml.includes('</body>')) {
            loginHtml = loginHtml.replace(
              '</body>',
              `${buttonsMarkerStart}\n${newButtonsHtml}\n${buttonsMarkerEnd}\n</body>`
            );
          }
        }
      }

      await this.fileStorage.writeDraftFile(routerId, 'login.html', loginHtml);
    } catch {
      // Si login.html n'existe pas encore, ignorer
    }

    return { warnings: appliedWarnings };
  }

  private generateThemeCss(config: VisualPortalConfig): string {
    return `/* ==========================================================================
   TIKWIFI THEME STYLESHEET
   Styles ciblés et non destructifs pour le portail captif TikWiFi
   ========================================================================== */

:root {
  --tw-font-family: ${config.typography.fontFamily};
  --tw-heading-size: ${config.typography.headingSize};
  --tw-body-size: ${config.typography.bodySize};

  --tw-color-primary: ${config.colors.primary};
  --tw-color-secondary: ${config.colors.secondary};
  --tw-color-bg: ${config.colors.background};
  --tw-color-card: ${config.colors.cardBackground};
  --tw-color-text: ${config.colors.textColor};

  --tw-btn-primary-bg: ${config.colors.buttonPrimaryBg};
  --tw-btn-primary-text: ${config.colors.buttonPrimaryText};
  --tw-btn-hover-bg: ${config.colors.buttonHoverBg};

  --tw-border-radius: ${config.layout.borderRadius};
  --tw-spacing: ${config.layout.spacing};
  --tw-alignment: ${config.layout.alignment};
}

${
  config.backgroundImageUrl
    ? `body {
  background-image: url('${config.backgroundImageUrl}');
  background-size: cover;
  background-position: center;
}`
    : ''
}

.tw-portal-container {
  max-width: 480px;
  margin: 2rem auto;
  padding: var(--tw-spacing);
  background: var(--tw-color-card);
  border-radius: var(--tw-border-radius);
  box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.3);
  text-align: var(--tw-alignment);
}

.tw-header-logo {
  max-height: 64px;
  max-width: 180px;
  margin: 0 auto 1rem auto;
  display: block;
  object-fit: contain;
}

.tw-header-title {
  font-size: var(--tw-heading-size);
  font-weight: 800;
  color: var(--tw-color-primary);
  margin: 0 0 0.5rem 0;
  line-height: 1.2;
}

.tw-header-subtitle {
  font-size: var(--tw-body-size);
  color: var(--tw-color-text);
  opacity: 0.85;
  margin: 0 0 1rem 0;
}

.tw-welcome-text {
  font-size: 0.875rem;
  opacity: 0.75;
  margin-bottom: 1.5rem;
}

.tw-action-buttons {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 1rem auto;
  max-width: 280px;
}

.tw-btn {
  display: inline-block;
  padding: 0.65rem 1rem;
  border-radius: var(--tw-border-radius, 6px);
  font-family: var(--tw-font-family, inherit);
  font-size: 0.9rem;
  font-weight: 600;
  text-decoration: none;
  text-align: center;
  transition: all 0.2s ease-in-out;
  cursor: pointer;
  border: none;
}

.tw-btn-primary {
  background-color: var(--tw-btn-primary-bg, #F59E0B);
  color: var(--tw-btn-primary-text, #000000);
}

.tw-btn-primary:hover {
  background-color: var(--tw-btn-hover-bg, #D97706);
}

.tw-btn-secondary {
  background-color: rgba(255, 255, 255, 0.2);
  color: #FFFFFF;
  border: 1px solid rgba(255, 255, 255, 0.35);
}

.tw-btn-secondary:hover {
  background-color: rgba(255, 255, 255, 0.3);
}

.tw-btn-custom {
  background-color: var(--tw-color-secondary, #1F2937);
  color: #FFFFFF;
}

.tw-btn-disabled,
.tw-btn[aria-disabled="true"] {
  opacity: 0.55;
  cursor: not-allowed;
  pointer-events: none;
  background-color: #64748B !important;
  color: #E2E8F0 !important;
  border: 1px dashed #94A3B8 !important;
}
`;
  }

  private renderVisualHeaderHtml(config: VisualPortalConfig): string {
    const logoTag = config.logoUrl
      ? `<img src="${config.logoUrl}" alt="${config.brandName}" class="tw-header-logo" />`
      : '';

    return `  <div class="tw-header-section" data-tikwifi-element="header">
    ${logoTag}
    <h1 class="tw-header-title" data-tikwifi-element="title">${this.escapeHtml(config.title)}</h1>
    <h2 class="tw-header-subtitle" data-tikwifi-element="subtitle">${this.escapeHtml(config.subtitle)}</h2>
    <p class="tw-welcome-text" data-tikwifi-element="welcome">${this.escapeHtml(config.welcomeText)}</p>
  </div>`;
  }

  private renderVisualButtonsHtml(
    buttons: PortalActionButton[],
    contextInfo?: {
      routerId: string;
      zoneId?: string | null;
      zoneError?: string | null;
      publicAppUrl?: string | null;
      isPublicUrlValid?: boolean;
      urlValidationError?: string | null;
    }
  ): string {
    const sorted = [...buttons].sort((a, b) => a.order - b.order);
    const enabledButtons = sorted.filter((b) => b.enabled);

    if (enabledButtons.length === 0) {
      return `  <div class="tw-action-buttons" data-tikwifi-element="buttons"><!-- Aucun bouton actif --></div>`;
    }

    const rawPublicUrl = contextInfo?.publicAppUrl !== undefined ? contextInfo.publicAppUrl : process.env.PUBLIC_APP_URL;
    const urlValidation = contextInfo?.isPublicUrlValid !== undefined
      ? { isValid: contextInfo.isPublicUrlValid, normalizedUrl: contextInfo.publicAppUrl || null, errorReason: contextInfo.urlValidationError || null }
      : validatePublicPortalBaseUrl(rawPublicUrl);

    const publicAppUrl = urlValidation.isValid ? urlValidation.normalizedUrl : null;

    const rendered = enabledButtons
      .map((b) => {
        let btnClass =
          b.style === 'primary'
            ? 'tw-btn tw-btn-primary'
            : b.style === 'secondary'
            ? 'tw-btn tw-btn-secondary'
            : 'tw-btn tw-btn-outline';

        let destination = b.destination;
        let onClickAttr = '';
        let extraAttrs = '';

        if (b.type === 'buy_online') {
          // MISSION 05.16-A.1 : Exclusivité HTTPS absolue issue de PUBLIC_APP_URL
          // Interdiction formelle des URL relatives (/buy), localhost, IP locales.
          if (!publicAppUrl || !urlValidation.isValid) {
            destination = '#';
            btnClass += ' tw-btn-disabled';
            onClickAttr = ` onclick="alert('Achat en ligne indisponible : ${this.escapeHtml(urlValidation.errorReason || 'Domaine public HTTPS non configuré')}'); return false;"`;
            extraAttrs = ' aria-disabled="true" data-btn-disabled="true"';
          } else if (contextInfo) {
            const basePath = `${publicAppUrl}/buy`;
            const params = new URLSearchParams();
            params.set('routerId', contextInfo.routerId);
            if (contextInfo.zoneId) {
              params.set('zoneId', contextInfo.zoneId);
            } else if (contextInfo.zoneError) {
              params.set('error', contextInfo.zoneError);
            }
            destination = `${basePath}?${params.toString()}`;
          }
        } else if (b.type === 'has_ticket') {
          // Fait apparaître / rejoint le formulaire natif et active le mode voucher
          destination = '#login-section';
          onClickAttr = ` onclick="if(typeof voucher==='function'){voucher();}var u=document.login&&document.login.username;if(u){u.focus();if(typeof u.scrollIntoView==='function'){u.scrollIntoView({behavior:'smooth'});}}"`;
        } else if (b.type === 'find_vendor') {
          // MISSION 05.16-A.1 : Même base HTTPS absolue et conservation des paramètres
          if (!publicAppUrl || !urlValidation.isValid) {
            destination = '#';
            btnClass += ' tw-btn-disabled';
            onClickAttr = ` onclick="alert('Recherche de vendeur indisponible : ${this.escapeHtml(urlValidation.errorReason || 'Domaine public HTTPS non configuré')}'); return false;"`;
            extraAttrs = ' aria-disabled="true" data-btn-disabled="true"';
          } else if (contextInfo) {
            const basePath = `${publicAppUrl}/points-de-vente`;
            const params = new URLSearchParams();
            params.set('routerId', contextInfo.routerId);
            if (contextInfo.zoneId) {
              params.set('zoneId', contextInfo.zoneId);
            } else if (contextInfo.zoneError) {
              params.set('error', contextInfo.zoneError);
            }
            destination = `${basePath}?${params.toString()}`;
          }
        }

        return `    <a href="${this.escapeHtml(destination)}" class="${btnClass}" data-btn-id="${b.id}" data-btn-type="${b.type}"${onClickAttr}${extraAttrs}>
      ${this.escapeHtml(b.label)}
    </a>`;
      })
      .join('\n');

    return `  <div class="tw-action-buttons" data-tikwifi-element="buttons">\n${rendered}\n  </div>`;
  }

  private escapeHtml(str: string): string {
    if (!str) return '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }
}
