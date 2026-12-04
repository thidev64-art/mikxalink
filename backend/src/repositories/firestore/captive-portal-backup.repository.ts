import * as admin from 'firebase-admin';
import { getDb } from '../../config/firebase';
import { RouterOSVersion } from '../../domain/types';
import { HotspotFileCategory } from '../../network/mikrotik';
import { generateEntityId } from '../../domain/utils/id-generator';

export type HotspotBackupStatus =
  | 'in_progress'
  | 'completed'
  | 'completed_with_warnings'
  | 'failed';

export interface HotspotBackupFileRecord {
  relativePath: string;
  originalRouterPath: string;
  baseName: string;
  category: HotspotFileCategory;
  mimeType: string;
  sizeBytes: number;
  sha256: string | null;
  isMainLoginFile: boolean;
  storageRelativePath: string | null;
  status: 'saved' | 'skipped_api_limit' | 'failed';
  errorMessage: string | null;
}

export type HotspotBackupTriggerReason = 'manual_retrieve' | 'pre_publish' | 'pre_restore';

export interface HotspotPortalBackupEntity {
  id: string;
  routerId: string;
  routerName: string;
  routerIdentity: string | null;
  rosVersion: RouterOSVersion;
  zoneId: string | null;
  hotspotDirectory: string;
  serverProfileName: string;
  version: number;
  status: HotspotBackupStatus;
  triggerReason?: HotspotBackupTriggerReason;
  totalFilesDiscovered: number;
  filesSavedCount: number;
  filesSkippedCount: number;
  filesFailedCount: number;
  totalBytesSaved: number;
  hasMainLoginFile: boolean;
  storagePath: string;
  files: HotspotBackupFileRecord[];
  warnings: string[];
  errorMessage: string | null;
  retrievedByUserId: string;
  retrievedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface IHotspotPortalBackupRepository {
  create(
    data: Omit<HotspotPortalBackupEntity, 'id' | 'createdAt' | 'updatedAt'>,
    customId?: string
  ): Promise<HotspotPortalBackupEntity>;
  update(
    id: string,
    data: Partial<Omit<HotspotPortalBackupEntity, 'id' | 'createdAt' | 'updatedAt'>>
  ): Promise<HotspotPortalBackupEntity>;
  findById(id: string): Promise<HotspotPortalBackupEntity | null>;
  findByRouterId(routerId: string, limit?: number): Promise<HotspotPortalBackupEntity[]>;
}

export class InMemoryHotspotPortalBackupRepository implements IHotspotPortalBackupRepository {
  private items = new Map<string, HotspotPortalBackupEntity>();

  async create(
    data: Omit<HotspotPortalBackupEntity, 'id' | 'createdAt' | 'updatedAt'>,
    customId?: string
  ): Promise<HotspotPortalBackupEntity> {
    const id = customId || generateEntityId('CPB');
    const now = new Date();
    const entity: HotspotPortalBackupEntity = {
      ...data,
      id,
      createdAt: now,
      updatedAt: now,
    };
    this.items.set(id, entity);
    return { ...entity, files: [...entity.files], warnings: [...entity.warnings] };
  }

  async update(
    id: string,
    data: Partial<Omit<HotspotPortalBackupEntity, 'id' | 'createdAt' | 'updatedAt'>>
  ): Promise<HotspotPortalBackupEntity> {
    const existing = this.items.get(id);
    if (!existing) {
      throw new Error(`Sauvegarde de portail captif introuvable (${id})`);
    }
    const updated: HotspotPortalBackupEntity = {
      ...existing,
      ...data,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: new Date(),
    };
    this.items.set(id, updated);
    return { ...updated, files: [...updated.files], warnings: [...updated.warnings] };
  }

  async findById(id: string): Promise<HotspotPortalBackupEntity | null> {
    const found = this.items.get(id);
    if (!found) return null;
    return { ...found, files: [...found.files], warnings: [...found.warnings] };
  }

  async findByRouterId(routerId: string, limit = 50): Promise<HotspotPortalBackupEntity[]> {
    return Array.from(this.items.values())
      .filter((b) => b.routerId === routerId)
      .sort((a, b) => b.version - a.version)
      .slice(0, limit)
      .map((b) => ({ ...b, files: [...b.files], warnings: [...b.warnings] }));
  }
}

export class FirestoreHotspotPortalBackupRepository implements IHotspotPortalBackupRepository {
  private readonly collectionName = 'hotspot_portal_backups';

  private toDate(val: any): Date {
    if (val instanceof Date) return val;
    if (val && typeof val.toDate === 'function') return val.toDate();
    if (typeof val === 'string' || typeof val === 'number') return new Date(val);
    return new Date();
  }

  private mapDoc(id: string, raw: Record<string, any>): HotspotPortalBackupEntity {
    return {
      id,
      routerId: raw.routerId,
      routerName: raw.routerName || raw.routerId,
      routerIdentity: raw.routerIdentity ?? null,
      rosVersion: raw.rosVersion || 'v6',
      zoneId: raw.zoneId ?? null,
      hotspotDirectory: raw.hotspotDirectory || 'hotspot',
      serverProfileName: raw.serverProfileName || 'default',
      version: Number(raw.version || 1),
      status: raw.status || 'completed',
      triggerReason: raw.triggerReason || 'manual_retrieve',
      totalFilesDiscovered: Number(raw.totalFilesDiscovered || 0),
      filesSavedCount: Number(raw.filesSavedCount || 0),
      filesSkippedCount: Number(raw.filesSkippedCount || 0),
      filesFailedCount: Number(raw.filesFailedCount || 0),
      totalBytesSaved: Number(raw.totalBytesSaved || 0),
      hasMainLoginFile: Boolean(raw.hasMainLoginFile),
      storagePath: raw.storagePath || '',
      files: Array.isArray(raw.files) ? raw.files : [],
      warnings: Array.isArray(raw.warnings) ? raw.warnings : [],
      errorMessage: raw.errorMessage ?? null,
      retrievedByUserId: raw.retrievedByUserId || 'system',
      retrievedAt: this.toDate(raw.retrievedAt),
      createdAt: this.toDate(raw.createdAt),
      updatedAt: this.toDate(raw.updatedAt),
    };
  }

  async create(
    data: Omit<HotspotPortalBackupEntity, 'id' | 'createdAt' | 'updatedAt'>,
    customId?: string
  ): Promise<HotspotPortalBackupEntity> {
    const db = getDb();
    const id = customId || generateEntityId('CPB');
    const now = new Date();
    const entity: HotspotPortalBackupEntity = {
      ...data,
      id,
      createdAt: now,
      updatedAt: now,
    };
    await db.collection(this.collectionName).doc(id).set(entity);
    return entity;
  }

  async update(
    id: string,
    data: Partial<Omit<HotspotPortalBackupEntity, 'id' | 'createdAt' | 'updatedAt'>>
  ): Promise<HotspotPortalBackupEntity> {
    const db = getDb();
    const docRef = db.collection(this.collectionName).doc(id);
    const snap = await docRef.get();
    if (!snap.exists) {
      throw new Error(`Sauvegarde de portail captif introuvable (${id})`);
    }
    const updatedAt = new Date();
    await docRef.update({
      ...data,
      updatedAt,
    });
    const refreshed = await docRef.get();
    return this.mapDoc(id, refreshed.data() || {});
  }

  async findById(id: string): Promise<HotspotPortalBackupEntity | null> {
    const db = getDb();
    const snap = await db.collection(this.collectionName).doc(id).get();
    if (!snap.exists) return null;
    return this.mapDoc(snap.id, snap.data() || {});
  }

  async findByRouterId(routerId: string, limit = 50): Promise<HotspotPortalBackupEntity[]> {
    const db = getDb();
    const fetchLimit = Math.max(limit * 5, 100);
    const snap = await db
      .collection(this.collectionName)
      .where('routerId', '==', routerId)
      .limit(fetchLimit)
      .get();
    const items = snap.docs.map((d: admin.firestore.QueryDocumentSnapshot) => this.mapDoc(d.id, d.data() || {}));
    const sorted = items.sort((a: HotspotPortalBackupEntity, b: HotspotPortalBackupEntity) => b.version - a.version);
    return sorted.slice(0, limit);
  }
}

