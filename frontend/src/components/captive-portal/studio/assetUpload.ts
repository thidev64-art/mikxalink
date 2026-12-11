/**
 * Préparation des fichiers envoyés depuis le studio : les photos sont réduites dans le navigateur
 * (la mémoire des routeurs MikroTik est petite et le portail est chargé par chaque client).
 */
const MAX_DIMENSION = 1600;
const KEEP_AS_IS_BYTES = 150 * 1024;
export const MAX_ASSET_BYTES = 2 * 1024 * 1024;

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico'];
const FONT_EXT = ['woff', 'woff2', 'ttf'];

export function assetKind(fileName: string): 'image' | 'font' | null {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  if (IMAGE_EXT.includes(ext)) return 'image';
  if (FONT_EXT.includes(ext)) return 'font';
  return null;
}

/** Nom de fichier sûr : sans accents ni espaces (« Logo Café.PNG » → « logo-cafe.png »). */
export function safeAssetName(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  const base = (dot > 0 ? fileName.slice(0, dot) : fileName)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const ext = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : '';
  return `${base || 'fichier'}.${ext}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Cette image n'a pas pu être lue."));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

export interface PreparedAsset {
  fileName: string;
  contentBase64: string;
  sizeBytes: number;
  originalBytes: number;
  resized: boolean;
}

export async function prepareAsset(file: File): Promise<PreparedAsset> {
  const kind = assetKind(file.name);
  if (!kind) {
    throw new Error(`« ${file.name} » n'est ni une image (PNG, JPG, WEBP, GIF, SVG, ICO) ni une police (WOFF, WOFF2, TTF).`);
  }
  let fileName = safeAssetName(file.name);
  let blob: Blob = file;
  let resized = false;
  const ext = fileName.split('.').pop() || '';

  if (kind === 'image' && ['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
    const img = await loadImage(file);
    const ratio = Math.min(1, MAX_DIMENSION / Math.max(img.naturalWidth, img.naturalHeight));
    if (ratio < 1 || file.size > KEEP_AS_IS_BYTES) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        let hasAlpha = false;
        if (ext === 'png' || ext === 'webp') {
          const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          for (let i = 3; i < data.length; i += 16) {
            if (data[i] < 250) {
              hasAlpha = true;
              break;
            }
          }
        }
        // Photo sans transparence → JPEG (compatible avec tous les téléphones) ; sinon PNG redimensionné
        const out = hasAlpha
          ? await canvasToBlob(canvas, 'image/png')
          : await canvasToBlob(canvas, 'image/jpeg', 0.82);
        if (out && out.size < file.size) {
          blob = out;
          resized = true;
          if (!hasAlpha && ext !== 'jpg' && ext !== 'jpeg') fileName = fileName.replace(/\.[a-z0-9]+$/, '.jpg');
        }
      }
    }
  }

  if (blob.size > MAX_ASSET_BYTES) {
    throw new Error(
      `« ${file.name} » pèse ${Math.round(blob.size / 1024)} Ko après optimisation : la limite est de 2 Mo.`
    );
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return {
    fileName,
    contentBase64: bytesToBase64(bytes),
    sizeBytes: blob.size,
    originalBytes: file.size,
    resized,
  };
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} Ko`;
  return `${(n / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;
}
