/**
 * Interface unifiée de stockage pour les fichiers du portail captif MikroTik.
 * Permet d'abstraire le stockage local sur disque et le stockage cloud (Firebase Storage / GCS).
 */
export interface IHotspotPortalFileStorage {
  /**
   * Sauvegarde un fichier de sauvegarde (backup immuable) avec vérification SHA-256.
   */
  saveBackupFile(
    routerId: string,
    version: number,
    backupId: string,
    relativePath: string,
    contentBuffer: Buffer,
    expectedSha256: string
  ): Promise<string>;

  /**
   * Lit un fichier de sauvegarde (backup immuable) avec vérification facultative du SHA-256.
   */
  readBackupFile(
    routerId: string,
    version: number,
    backupId: string,
    relativePath: string,
    expectedSha256?: string | null
  ): Promise<Buffer>;

  /**
   * Sauvegarde un fichier de brouillon de travail (draft modifiable).
   */
  saveDraftFile(
    routerId: string,
    relativePath: string,
    contentBuffer: Buffer,
    expectedSha256: string
  ): Promise<string>;

  /**
   * Lit un fichier de brouillon de travail (draft).
   */
  readDraftFile(
    routerId: string,
    relativePath: string
  ): Promise<Buffer>;

  /**
   * Vérifie l'existence d'un fichier dans le stockage.
   */
  fileExists(
    targetPath: string
  ): Promise<boolean>;

  /**
   * Retourne l'URI ou le préfixe racine du stockage (ex: "local:/storage/..." ou "gs://bucket/...").
   */
  getStorageLocationDescriptor(routerId: string, versionOrDraft: string): string;
}

