import * as admin from 'firebase-admin';
import { getDb } from '../../config/firebase';
import { RouterOSVersion } from '../../domain/types';
import { PortalPublicationStatus } from '../../domain/types/captive-portal-draft.types';
import { generateEntityId } from '../../domain/utils/id-generator';

export type PortalPublicationOperation = 'publish' | 'restore';

export type PortalPublicationRollbackStatus =
  | 'not_needed'
  | 'rolled_back'
  | 'rollback_failed';

export interface HotspotPublishedFileRecord {
  relativePath: string;
  fullRouterPath: string;
  action: 'created' | 'updated' | 'unchanged' | 'restored' | 'removed';
  sizeBytes: number;
  sha256: string;
  verified: boolean;
  transportUsed: string | null;
  errorMessage: string | null;
}

export interface HotspotPortalPublicationEntity {
  id: string;
  routerId: string;
  routerName: string;
  routerIdentity: string | null;
  rosVersion: RouterOSVersion;
  hotspotDirectory: string;
  serverProfileName: string;
  operation: PortalPublicationOperation;
  status: PortalPublicationStatus;
  sourceDraftId: string | null;
  sourceBackupId: string | null;
  preOperationBackupId: string | null;
  preOperationBackupVersion: number | null;
  packageHash: string;
  filesPlannedCount: number;
  filesUploadedCount: number;
  filesVerifiedCount: number;
  filesRemovedOnRollbackCount: number;
  totalBytesTransferred: number;
  files: HotspotPublishedFileRecord[];
  warnings: string[];
  errorMessage: string | null;
  rollbackStatus: PortalPublicationRollbackStatus;
  rollbackMessage: string | null;
  actorId: string;
  actorRole: string;
  notes: string | null;
  startedAt: Date;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface IHotspotPortalPublicationRepository {
  create(
    data: Omit<HotspotPortalPublicationEntity, 'id' | 'createdAt' | 'updatedAt'>,
    customId?: string
  ): Promise<HotspotPortalPublicationEntity>;
  update(
    id: string,
    data: Partial<Omit<HotspotPortalPublicationEntity, 'id' | 'createdAt' | 'updatedAt'>>
  ): Promise<HotspotPortalPublicationEntity>;
  findById(id: string): Promise<HotspotPortalPublicationEntity | null>;
  findByRouterId(routerId: string, limit?: number): Promise<HotspotPortalPublicationEntity[]>;
}

export class InMemoryHotspotPortalPublicationRepository
  implements IHotspotPortalPublicationRepository
{
  private items = new Map<string, HotspotPortalPublicationEntity>();

  async create(
    data: Omit<HotspotPortalPublicationEntity, 'id' | 'createdAt' | 'updatedAt'>,
    customId?: string
  ): Promise<HotspotPortalPublicationEntity> {
    const id = customId || generateEntityId('CPP');
    const now = new Date();
    const entity: HotspotPortalPublicationEntity = {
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
    data: Partial<Omit<HotspotPortalPublicationEntity, 'id' | 'createdAt' | 'updatedAt'>>
  ): Promise<HotspotPortalPublicationEntity> {
    const existing = this.items.get(id);
    if (!existing) {
      throw new Error(`Historique de publication introuvable (${id})`);
    }
    const updated: HotspotPortalPublicationEntity = {
      ...existing,
      ...data,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: new Date(),
    };
    this.items.set(id, updated);
    return { ...updated, files: [...updated.files], warnings: [...updated.warnings] };
  }

  async findById(id: string): Promise<HotspotPortalPublicationEntity | null> {
    const found = this.items.get(id);
    if (!found) return null;
    return { ...found, files: [...found.files], warnings: [...found.warnings] };
  }

  async findByRouterId(
    routerId: string,
    limit = 50
  ): Promise<HotspotPortalPublicationEntity[]> {
    return Array.from(this.items.values())
      .filter((p) => p.routerId === routerId)
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
      .slice(0, limit)
      .map((p) => ({ ...p, files: [...p.files], warnings: [...p.warnings] }));
  }
}

export class FirestoreHotspotPortalPublicationRepository
  implements IHotspotPortalPublicationRepository
{
  private readonly collectionName = 'hotspot_portal_publications';

  private toDate(val: any): Date {
    if (val instanceof Date) return val;
    if (val && typeof val.toDate === 'function') return val.toDate();
    if (typeof val === 'string' || typeof val === 'number') return new Date(val);
    return new Date();
  }

  private mapDoc(id: string, raw: Record<string, any>): HotspotPortalPublicationEntity {
    return {
      id,
      routerId: raw.routerId,
      routerName: raw.routerName || raw.routerId,
      routerIdentity: raw.routerIdentity ?? null,
      rosVersion: raw.rosVersion || 'v6',
      hotspotDirectory: raw.hotspotDirectory || 'hotspot',
      serverProfileName: raw.serverProfileName || 'default',
      operation: raw.operation || 'publish',
      status: raw.status || 'failed',
      sourceDraftId: raw.sourceDraftId ?? null,
      sourceBackupId: raw.sourceBackupId ?? null,
      preOperationBackupId: raw.preOperationBackupId ?? null,
      preOperationBackupVersion:
        raw.preOperationBackupVersion !== undefined && raw.preOperationBackupVersion !== null
          ? Number(raw.preOperationBackupVersion)
          : null,
      packageHash: raw.packageHash || '',
      filesPlannedCount: Number(raw.filesPlannedCount || 0),
      filesUploadedCount: Number(raw.filesUploadedCount || 0),
      filesVerifiedCount: Number(raw.filesVerifiedCount || 0),
      filesRemovedOnRollbackCount: Number(raw.filesRemovedOnRollbackCount || 0),
      totalBytesTransferred: Number(raw.totalBytesTransferred || 0),
      files: Array.isArray(raw.files) ? raw.files : [],
      warnings: Array.isArray(raw.warnings) ? raw.warnings : [],
      errorMessage: raw.errorMessage ?? null,
      rollbackStatus: raw.rollbackStatus || 'not_needed',
      rollbackMessage: raw.rollbackMessage ?? null,
      actorId: raw.actorId || 'system',
      actorRole: raw.actorRole || 'super_admin',
      notes: raw.notes ?? null,
      startedAt: this.toDate(raw.startedAt),
      completedAt: raw.completedAt ? this.toDate(raw.completedAt) : null,
      createdAt: this.toDate(raw.createdAt),
      updatedAt: this.toDate(raw.updatedAt),
    };
  }

  async create(
    data: Omit<HotspotPortalPublicationEntity, 'id' | 'createdAt' | 'updatedAt'>,
    customId?: string
  ): Promise<HotspotPortalPublicationEntity> {
    const db = getDb();
    const id = customId || generateEntityId('CPP');
    const now = new Date();
    const entity: HotspotPortalPublicationEntity = {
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
    data: Partial<Omit<HotspotPortalPublicationEntity, 'id' | 'createdAt' | 'updatedAt'>>
  ): Promise<HotspotPortalPublicationEntity> {
    const db = getDb();
    const docRef = db.collection(this.collectionName).doc(id);
    const snap = await docRef.get();
    if (!snap.exists) {
      throw new Error(`Historique de publication introuvable (${id})`);
    }
    const updatedAt = new Date();
    await docRef.update({
      ...data,
      updatedAt,
    });
    const refreshed = await docRef.get();
    return this.mapDoc(id, refreshed.data() || {});
  }

  async findById(id: string): Promise<HotspotPortalPublicationEntity | null> {
    const db = getDb();
    const snap = await db.collection(this.collectionName).doc(id).get();
    if (!snap.exists) return null;
    return this.mapDoc(snap.id, snap.data() || {});
  }

  async findByRouterId(
    routerId: string,
    limit = 50
  ): Promise<HotspotPortalPublicationEntity[]> {
    const db = getDb();
    const fetchLimit = Math.max(limit * 4, 100);
    const snap = await db
      .collection(this.collectionName)
      .where('routerId', '==', routerId)
      .limit(fetchLimit)
      .get();
    const items = snap.docs.map((d: admin.firestore.QueryDocumentSnapshot) =>
      this.mapDoc(d.id, d.data() || {})
    );
    return items
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
      .slice(0, limit);
  }
}

