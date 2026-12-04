import * as path from 'node:path';
import { HotspotFileCategory } from './mikrotik-client.interface';
import { BadRequestError, ForbiddenError } from '../../errors/AppError';

/**
 * Limite matérielle/logicielle de l'API RouterOS v6 sur l'attribut `=contents=` de `/file/print` (4095 octets).
 */
export const ROUTEROS_V6_API_CONTENT_LIMIT_BYTES = 4095;

/**
 * Taille maximale autorisée par fichier de portail captif dans TikWiFi (512 Ko par défaut pour texte, 2 Mo pour images/polices).
 */
export const DEFAULT_MAX_HOTSPOT_FILE_SIZE_BYTES = 512 * 1024;
export const MAX_HOTSPOT_TEXT_FILE_BYTES = 512 * 1024;
export const MAX_HOTSPOT_BINARY_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_HOTSPOT_PACKAGE_FILES = 250;
export const MAX_HOTSPOT_PACKAGE_TOTAL_BYTES = 10 * 1024 * 1024;

export function getMaxAllowedSizeForHotspotFile(classified: ClassifiedHotspotFile): number {
  return classified.isBinary ? MAX_HOTSPOT_BINARY_FILE_BYTES : MAX_HOTSPOT_TEXT_FILE_BYTES;
}

const ALLOWED_PORTAL_EXTENSIONS = new Set<string>([
  '.html',
  '.htm',
  '.css',
  '.js',
  '.json',
  '.xml',
  '.txt',
  '.md',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.svg',
  '.ico',
  '.webp',
  '.bmp',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
]);

const FORBIDDEN_SYSTEM_EXTENSIONS = new Set<string>([
  '.backup',
  '.rsc',
  '.npk',
  '.key',
  '.pem',
  '.crt',
  '.p12',
  '.pfx',
  '.der',
  '.exe',
  '.dll',
  '.sh',
  '.bat',
]);

const MIME_BY_EXTENSION: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
};

export interface ClassifiedHotspotFile {
  type: 'directory' | 'file';
  category: HotspotFileCategory;
  extension: string | null;
  mimeType: string;
  isTextPreviewable: boolean;
  isAllowedResource: boolean;
  isBinary: boolean;
}

/**
 * Normalise et valide le nom du répertoire Hotspot configuré sur le routeur MikroTik.
 */
export function normalizeHotspotDirectoryName(rawDir?: string | null): string {
  const cleaned = (rawDir || '').trim().replace(/^\/+|\/+$/g, '');
  if (!cleaned) {
    return 'hotspot';
  }
  if (
    cleaned.includes('\0') ||
    cleaned.includes('\\') ||
    cleaned.split('/').some((seg) => seg === '..' || seg === '.')
  ) {
    throw new BadRequestError(`Nom de répertoire Hotspot invalide ou non sécurisé : "${rawDir}"`);
  }
  return cleaned;
}

/**
 * Valide strictement qu'un chemin demandé appartient au répertoire Hotspot actif
 * et empêche toute traversée de répertoire (`..`, `\`, chemins absolus ou hors périmètre).
 */
export function validateAndResolveHotspotPath(
  hotspotDirectory: string,
  requestedPath: string
): {
  fullRouterPath: string;
  relativePath: string;
  parentPath: string;
  baseName: string;
} {
  const normalizedRoot = normalizeHotspotDirectoryName(hotspotDirectory);

  if (!requestedPath || typeof requestedPath !== 'string') {
    throw new BadRequestError('Chemin de fichier Hotspot manquant');
  }

  const raw = requestedPath.trim();
  if (!raw || raw.includes('\0') || raw.includes('\\')) {
    throw new ForbiddenError(
      `Accès refusé : chemin de fichier illégal ou hors du répertoire Hotspot autorisé ("${requestedPath}")`
    );
  }

  if (raw.startsWith('/')) {
    throw new ForbiddenError(
      `Accès refusé : les chemins absolus ne sont pas autorisés ("${requestedPath}")`
    );
  }

  const rawSegments = raw.split('/');
  if (rawSegments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    throw new ForbiddenError(
      `Accès refusé : tentative de traversée de répertoire détectée ("${requestedPath}")`
    );
  }

  let relativePath: string;
  if (raw === normalizedRoot) {
    throw new BadRequestError(`Le chemin "${requestedPath}" désigne le dossier racine lui-même`);
  } else if (raw.startsWith(`${normalizedRoot}/`)) {
    relativePath = raw.slice(normalizedRoot.length + 1);
  } else {
    relativePath = raw;
  }

  const relSegments = relativePath.split('/');
  if (
    !relativePath ||
    relSegments.some((seg) => !seg || seg === '.' || seg === '..' || seg.includes('..'))
  ) {
    throw new ForbiddenError(
      `Accès refusé : chemin hors du répertoire Hotspot autorisé ("${requestedPath}")`
    );
  }

  const fullRouterPath = `${normalizedRoot}/${relativePath}`;
  const lastSlash = relativePath.lastIndexOf('/');
  const parentPath = lastSlash === -1 ? '' : relativePath.slice(0, lastSlash);
  const baseName = lastSlash === -1 ? relativePath : relativePath.slice(lastSlash + 1);

  const ext = path.posix.extname(baseName).toLowerCase();
  if (FORBIDDEN_SYSTEM_EXTENSIONS.has(ext)) {
    throw new ForbiddenError(
      `Accès refusé : les fichiers système RouterOS ("${ext}") ne sont pas autorisés`
    );
  }

  return {
    fullRouterPath,
    relativePath,
    parentPath,
    baseName,
  };
}

/**
 * Vérifie si une entrée `/file/print` appartient strictement à l'arborescence du répertoire Hotspot actif.
 */
export function isEntryInsideHotspotDirectory(
  hotspotDirectory: string,
  entryName: string
): boolean {
  const normalizedRoot = normalizeHotspotDirectoryName(hotspotDirectory);
  if (!entryName || typeof entryName !== 'string') return false;
  if (entryName.includes('\0') || entryName.includes('\\')) return false;
  if (!entryName.startsWith(`${normalizedRoot}/`)) return false;
  const rel = entryName.slice(normalizedRoot.length + 1);
  if (!rel) return false;
  const segments = rel.split('/');
  return !segments.some((s) => !s || s === '.' || s === '..');
}

/**
 * Classifie un fichier ou dossier Hotspot selon son nom et son type RouterOS.
 */
export function classifyHotspotFile(
  fileName: string,
  rawRouterOsType?: string | null
): ClassifiedHotspotFile {
  const normalizedRawType = (rawRouterOsType || '').trim().toLowerCase();
  if (normalizedRawType === 'directory' || normalizedRawType === 'dir') {
    return {
      type: 'directory',
      category: 'directory',
      extension: null,
      mimeType: 'inode/directory',
      isTextPreviewable: false,
      isAllowedResource: true,
      isBinary: false,
    };
  }

  const ext = path.posix.extname(fileName).toLowerCase() || null;

  if (ext && FORBIDDEN_SYSTEM_EXTENSIONS.has(ext)) {
    return {
      type: 'file',
      category: 'other',
      extension: ext,
      mimeType: 'application/octet-stream',
      isTextPreviewable: false,
      isAllowedResource: false,
      isBinary: true,
    };
  }

  let category: HotspotFileCategory = 'other';
  let isTextPreviewable = false;
  let isBinary = true;

  if (ext === '.html' || ext === '.htm') {
    category = 'html';
    isTextPreviewable = true;
    isBinary = false;
  } else if (ext === '.css') {
    category = 'css';
    isTextPreviewable = true;
    isBinary = false;
  } else if (ext === '.js') {
    category = 'javascript';
    isTextPreviewable = true;
    isBinary = false;
  } else if (ext === '.json') {
    category = 'json';
    isTextPreviewable = true;
    isBinary = false;
  } else if (ext === '.xml') {
    category = 'xml';
    isTextPreviewable = true;
    isBinary = false;
  } else if (ext === '.txt' || ext === '.md') {
    category = 'text';
    isTextPreviewable = true;
    isBinary = false;
  } else if (ext === '.svg') {
    category = 'image';
    isTextPreviewable = true;
    isBinary = false;
  } else if (
    ext === '.png' ||
    ext === '.jpg' ||
    ext === '.jpeg' ||
    ext === '.gif' ||
    ext === '.ico' ||
    ext === '.webp' ||
    ext === '.bmp'
  ) {
    category = 'image';
    isTextPreviewable = false;
    isBinary = true;
  } else if (ext === '.woff' || ext === '.woff2' || ext === '.ttf' || ext === '.eot') {
    category = 'font';
    isTextPreviewable = false;
    isBinary = true;
  }

  const isAllowedResource = ext ? ALLOWED_PORTAL_EXTENSIONS.has(ext) : false;
  const mimeType = (ext && MIME_BY_EXTENSION[ext]) || 'application/octet-stream';

  return {
    type: 'file',
    category,
    extension: ext,
    mimeType,
    isTextPreviewable,
    isAllowedResource,
    isBinary,
  };
}

/**
 * Valide strictement un fichier destiné à être publié dans le répertoire Hotspot MikroTik :
 * - refuse toute traversée de répertoire, caractère de contrôle ou métacaractère de commande RouterOS ;
 * - refuse les fichiers système ou extensions non autorisées ;
 * - vérifie les limites de taille par catégorie (texte vs image/police).
 */
export function validatePortalPackageEntry(
  hotspotDirectory: string,
  relativePath: string,
  sizeBytes: number
): {
  fullRouterPath: string;
  relativePath: string;
  parentPath: string;
  baseName: string;
  classified: ClassifiedHotspotFile;
  maxAllowedBytes: number;
} {
  if (/[\x00-\x1f$`|;&]/.test(relativePath) || relativePath.includes('$(')) {
    throw new ForbiddenError(
      `Nom ou chemin de fichier dangereux refusé pour la publication MikroTik : "${relativePath}"`
    );
  }

  const resolved = validateAndResolveHotspotPath(hotspotDirectory, relativePath);
  const classified = classifyHotspotFile(resolved.baseName, 'file');

  if (!classified.isAllowedResource) {
    throw new ForbiddenError(
      `Extension non autorisée pour un portail captif MikroTik : "${resolved.relativePath}"`
    );
  }

  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) {
    throw new BadRequestError(`Taille de fichier invalide pour "${resolved.relativePath}"`);
  }

  const maxAllowedBytes = getMaxAllowedSizeForHotspotFile(classified);
  if (sizeBytes > maxAllowedBytes) {
    throw new BadRequestError(
      `Le fichier "${resolved.relativePath}" (${sizeBytes} octets) dépasse la taille maximale autorisée (${maxAllowedBytes} octets)`
    );
  }

  return {
    ...resolved,
    classified,
    maxAllowedBytes,
  };
}

