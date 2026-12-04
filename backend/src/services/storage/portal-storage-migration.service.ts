import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import * as admin from 'firebase-admin';
import { IHotspotPortalFileStorage } from './portal-file-storage.interface';
import { getDb } from '../../config/firebase';

export interface LocalScannedFile {
  routerId: string;
  category: 'draft' | 'backup';
  versionTag: string; // ex: "v5-CPB-a1fc939c13144dc8" ou "draft"
  relativePath: string;
  absolutePath: string;
  sizeBytes: number;
  sha256: string;
}

export interface MigrationPlanSummary {
  dryRun: boolean;
  totalRouters: number;
  totalBackups: number;
  totalDrafts: number;
  totalFiles: number;
  totalBytes: number;
  filesToTransfer: {
    routerId: string;
    category: 'draft' | 'backup';
    versionTag: string;
    relativePath: string;
    sizeBytes: number;
    sha256: string;
    cloudDestination: string;
  }[];
  firestoreAlignment: {
    backupsInFirestore: number;
    draftsInFirestore: number;
    matchedCount: number;
    discrepancies: string[];
  };
  status: 'dry_run_ready' | 'executed';
  executionNotice: string;
}

/**
 * Service de migration idempotente des fichiers du portail captif MikroTik
 * du disque local vers Firebase Cloud Storage.
 * 
 * En mode dry-run (défaut) :
 * - Aucune écriture dans Firebase Storage.
 * - Aucun fichier local supprimé.
 * - Aucun document Firestore modifié.
 * - Audit complet des empreintes SHA-256 et alignement avec les métadonnées Firestore.
 */
export class CaptivePortalStorageMigrationService {
  constructor(
    private readonly localRootDir: string,
    private readonly _cloudAdapter?: IHotspotPortalFileStorage,
    private readonly customDb?: admin.firestore.Firestore
  ) {
    void this._cloudAdapter;
  }

  private async collectFilesRecursively(dir: string, baseDir: string): Promise<string[]> {
    let results: string[] = [];
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          const subFiles = await this.collectFilesRecursively(fullPath, baseDir);
          results = results.concat(subFiles);
        } else if (entry.isFile()) {
          results.push(fullPath);
        }
      }
    } catch {
      // Ignorer si dossier absent
    }
    return results;
  }

  async scanLocalInventory(): Promise<LocalScannedFile[]> {
    const scanned: LocalScannedFile[] = [];
    let routerDirs: string[] = [];

    try {
      const entries = await fs.readdir(this.localRootDir, { withFileTypes: true });
      routerDirs = entries.filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
      return [];
    }

    for (const routerId of routerDirs) {
      const routerPath = path.join(this.localRootDir, routerId);
      const subEntries = await fs.readdir(routerPath, { withFileTypes: true });

      for (const sub of subEntries) {
        if (!sub.isDirectory()) continue;
        const versionTag = sub.name;
        const isDraft = versionTag === 'draft';
        const versionPath = path.join(routerPath, versionTag);

        const allFiles = await this.collectFilesRecursively(versionPath, versionPath);
        for (const filePath of allFiles) {
          const relPath = path.relative(versionPath, filePath).split(path.sep).join('/');
          const buf = await fs.readFile(filePath);
          const hash = crypto.createHash('sha256').update(buf).digest('hex');

          scanned.push({
            routerId,
            category: isDraft ? 'draft' : 'backup',
            versionTag,
            relativePath: relPath,
            absolutePath: filePath,
            sizeBytes: buf.length,
            sha256: hash,
          });
        }
      }
    }

    return scanned;
  }

  async runDryRun(): Promise<MigrationPlanSummary> {
    const files = await this.scanLocalInventory();
    const routerIds = new Set(files.map((f) => f.routerId));
    const backupTags = new Set(files.filter((f) => f.category === 'backup').map((f) => `${f.routerId}:${f.versionTag}`));
    const draftTags = new Set(files.filter((f) => f.category === 'draft').map((f) => f.routerId));

    const totalBytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);

    // Comparaison avec les métadonnées Firestore existantes (lecture seule)
    const db = this.customDb || getDb();
    let backupsInFirestore = 0;
    let draftsInFirestore = 0;
    const discrepancies: string[] = [];

    try {
      const backupsSnap = await db.collection('hotspot_portal_backups').get();
      backupsInFirestore = backupsSnap.size;

      const draftsSnap = await db.collection('hotspot_portal_drafts').get();
      draftsInFirestore = draftsSnap.size;

      for (const doc of backupsSnap.docs) {
        const d = doc.data();
        const hasLocal = files.some(
          (f) => f.routerId === d.routerId && f.versionTag.startsWith(`v${d.version}`)
        );
        if (!hasLocal) {
          discrepancies.push(`Sauvegarde Firestore ${doc.id} (v${d.version}) pour ${d.routerId} absente sur disque local`);
        }
      }
    } catch (e: any) {
      discrepancies.push(`Impossible de vérifier Firestore : ${e.message}`);
    }

    const filesToTransfer = files.map((f) => ({
      routerId: f.routerId,
      category: f.category,
      versionTag: f.versionTag,
      relativePath: f.relativePath,
      sizeBytes: f.sizeBytes,
      sha256: f.sha256,
      cloudDestination: `captive-portals/${f.routerId}/${f.versionTag}/${f.relativePath}`,
    }));

    return {
      dryRun: true,
      totalRouters: routerIds.size,
      totalBackups: backupTags.size,
      totalDrafts: draftTags.size,
      totalFiles: files.length,
      totalBytes,
      filesToTransfer,
      firestoreAlignment: {
        backupsInFirestore,
        draftsInFirestore,
        matchedCount: backupTags.size,
        discrepancies,
      },
      status: 'dry_run_ready',
      executionNotice:
        'MODE DRY-RUN : aucun fichier transféré, aucun fichier local supprimé, aucune modification dans Firestore. Pour exécuter réellement, une autorisation formelle est requise.',
    };
  }
}
