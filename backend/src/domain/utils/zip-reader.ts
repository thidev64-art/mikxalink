import * as zlib from 'zlib';
import { crc32 } from './zip-writer';

/**
 * Lecture d'une archive ZIP (sans dépendance), pensée pour des fichiers envoyés par un administrateur :
 * nombre de fichiers, taille décompressée et chemins sont bornés AVANT et PENDANT la décompression
 * (une « bombe ZIP » est arrêtée par zlib dès que la taille annoncée est dépassée).
 */
export interface ZipReadEntry {
  path: string;
  data: Buffer;
}

export interface ZipReadLimits {
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
}

export class ZipReadError extends Error {}

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

function findEndOfCentralDirectory(buf: Buffer): number {
  // Le commentaire de fin d'archive fait au plus 65 535 octets
  const min = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) return i;
  }
  return -1;
}

/** Chemin propre et relatif, ou null s'il sort du dossier, est absolu ou contient des caractères douteux. */
export function sanitizeZipPath(raw: string): string | null {
  const p = raw.replace(/\\/g, '/');
  if (!p || p.startsWith('/') || /^[a-zA-Z]:/.test(p) || p.includes('\0')) return null;
  const parts = p.split('/').filter((s) => s !== '' && s !== '.');
  if (parts.some((s) => s === '..')) return null;
  return parts.join('/');
}

export function readZip(buf: Buffer, limits: ZipReadLimits): ZipReadEntry[] {
  const eocd = findEndOfCentralDirectory(buf);
  if (eocd < 0) throw new ZipReadError('Ce fichier n’est pas une archive ZIP valide.');
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) {
    throw new ZipReadError('Archive ZIP64 non prise en charge : recréez le ZIP avec l’outil standard de Windows ou de votre téléphone.');
  }
  if (count > limits.maxEntries * 2 + 50) {
    throw new ZipReadError(`L’archive contient trop de fichiers (${count}).`);
  }

  const out: ZipReadEntry[] = [];
  let total = 0;
  let pos = cdOffset;
  for (let n = 0; n < count; n++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== SIG_CENTRAL) {
      throw new ZipReadError('Archive ZIP endommagée (répertoire central illisible).');
    }
    const flags = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const crc = buf.readUInt32LE(pos + 16);
    const compSize = buf.readUInt32LE(pos + 20);
    const size = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString(flags & 0x800 ? 'utf8' : 'latin1');
    pos += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue; // dossier
    if (flags & 0x1) throw new ZipReadError('Les archives ZIP protégées par mot de passe ne sont pas acceptées.');
    const clean = sanitizeZipPath(name);
    if (!clean) throw new ZipReadError(`Chemin refusé dans l’archive : « ${name} ».`);

    if (size > limits.maxEntryBytes) {
      throw new ZipReadError(`« ${clean} » est trop volumineux (${Math.round(size / 1024)} Ko).`);
    }
    total += size;
    if (total > limits.maxTotalBytes) {
      throw new ZipReadError(`Le portail décompressé dépasse ${Math.round(limits.maxTotalBytes / 1024 / 1024)} Mo.`);
    }
    if (out.length >= limits.maxEntries) {
      throw new ZipReadError(`L’archive contient trop de fichiers (plus de ${limits.maxEntries}).`);
    }

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== SIG_LOCAL) {
      throw new ZipReadError(`Archive ZIP endommagée (« ${clean} »).`);
    }
    const dataStart = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    if (dataStart + compSize > buf.length) throw new ZipReadError(`Archive ZIP tronquée (« ${clean} »).`);
    const raw = buf.subarray(dataStart, dataStart + compSize);

    let data: Buffer;
    if (method === 0) {
      data = Buffer.from(raw);
    } else if (method === 8) {
      try {
        // maxOutputLength : zlib s'arrête si le contenu réel dépasse la taille annoncée
        data = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, size) });
      } catch {
        throw new ZipReadError(`Impossible de décompresser « ${clean} ».`);
      }
    } else {
      throw new ZipReadError(`Méthode de compression non prise en charge pour « ${clean} ».`);
    }
    if (data.length !== size || crc32(data) !== crc) {
      throw new ZipReadError(`« ${clean} » est corrompu dans l’archive.`);
    }
    out.push({ path: clean, data });
  }
  return out;
}
