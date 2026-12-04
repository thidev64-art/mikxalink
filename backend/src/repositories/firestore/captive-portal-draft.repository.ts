import * as admin from 'firebase-admin';
import { getDb } from '../../config/firebase';
import {
  HotspotPortalDraftEntity,
  VisualPortalConfig,
  HotspotDraftFileRecord,
} from '../../domain/types/captive-portal-draft.types';

export interface IHotspotPortalDraftRepository {
  save(draft: HotspotPortalDraftEntity): Promise<HotspotPortalDraftEntity>;
  findByRouterId(routerId: string): Promise<HotspotPortalDraftEntity | null>;
  deleteByRouterId(routerId: string): Promise<void>;
}

export class InMemoryHotspotPortalDraftRepository implements IHotspotPortalDraftRepository {
  private drafts = new Map<string, HotspotPortalDraftEntity>();

  async save(draft: HotspotPortalDraftEntity): Promise<HotspotPortalDraftEntity> {
    const clone: HotspotPortalDraftEntity = {
      ...draft,
      visualConfig: JSON.parse(JSON.stringify(draft.visualConfig)),
      files: [...draft.files],
      updatedAt: new Date(),
    };
    this.drafts.set(draft.routerId, clone);
    return JSON.parse(JSON.stringify(clone));
  }

  async findByRouterId(routerId: string): Promise<HotspotPortalDraftEntity | null> {
    const found = this.drafts.get(routerId);
    if (!found) return null;
    return JSON.parse(JSON.stringify(found));
  }

  async deleteByRouterId(routerId: string): Promise<void> {
    this.drafts.delete(routerId);
  }
}

export class FirestoreHotspotPortalDraftRepository implements IHotspotPortalDraftRepository {
  private readonly collectionName = 'hotspot_portal_drafts';

  private toFirestore(draft: HotspotPortalDraftEntity): admin.firestore.DocumentData {
    return {
      id: draft.id,
      routerId: draft.routerId,
      routerName: draft.routerName,
      routerIdentity: draft.routerIdentity,
      rosVersion: draft.rosVersion,
      hotspotDirectory: draft.hotspotDirectory,
      sourceBackupId: draft.sourceBackupId,
      sourceBackupVersion: draft.sourceBackupVersion,
      status: draft.status,
      visualConfig: draft.visualConfig,
      files: draft.files.map((f) => ({
        ...f,
        lastModifiedAt: admin.firestore.Timestamp.fromDate(
          f.lastModifiedAt instanceof Date ? f.lastModifiedAt : new Date(f.lastModifiedAt)
        ),
      })),
      storagePath: draft.storagePath,
      isDirty: draft.isDirty,
      lastSynchronizedMode: draft.lastSynchronizedMode,
      lastSavedByUserId: draft.lastSavedByUserId,
      lastPublicationId: draft.lastPublicationId ?? null,
      lastPublishedAt: draft.lastPublishedAt
        ? admin.firestore.Timestamp.fromDate(
            draft.lastPublishedAt instanceof Date ? draft.lastPublishedAt : new Date(draft.lastPublishedAt)
          )
        : null,
      lastPublishedByUserId: draft.lastPublishedByUserId ?? null,
      lastPublishedPackageHash: draft.lastPublishedPackageHash ?? null,
      lastPublicationStatus: draft.lastPublicationStatus ?? null,
      createdAt: admin.firestore.Timestamp.fromDate(
        draft.createdAt instanceof Date ? draft.createdAt : new Date(draft.createdAt)
      ),
      updatedAt: admin.firestore.Timestamp.fromDate(
        draft.updatedAt instanceof Date ? draft.updatedAt : new Date(draft.updatedAt)
      ),
    };
  }

  private fromFirestore(data: admin.firestore.DocumentData): HotspotPortalDraftEntity {
    return {
      id: data.id,
      routerId: data.routerId,
      routerName: data.routerName,
      routerIdentity: data.routerIdentity || null,
      rosVersion: data.rosVersion,
      hotspotDirectory: data.hotspotDirectory,
      sourceBackupId: data.sourceBackupId,
      sourceBackupVersion: data.sourceBackupVersion,
      status: data.status,
      visualConfig: data.visualConfig as VisualPortalConfig,
      files: ((data.files || []) as any[]).map(
        (f): HotspotDraftFileRecord => ({
          relativePath: f.relativePath,
          baseName: f.baseName,
          category: f.category,
          mimeType: f.mimeType,
          sizeBytes: f.sizeBytes,
          sha256: f.sha256,
          isMainLoginFile: Boolean(f.isMainLoginFile),
          isText: Boolean(f.isText),
          lastModifiedAt: f.lastModifiedAt?.toDate ? f.lastModifiedAt.toDate() : new Date(f.lastModifiedAt),
        })
      ),
      storagePath: data.storagePath,
      isDirty: Boolean(data.isDirty),
      lastSynchronizedMode: data.lastSynchronizedMode || 'initial',
      lastSavedByUserId: data.lastSavedByUserId,
      lastPublicationId: data.lastPublicationId ?? null,
      lastPublishedAt: data.lastPublishedAt
        ? data.lastPublishedAt?.toDate
          ? data.lastPublishedAt.toDate()
          : new Date(data.lastPublishedAt)
        : null,
      lastPublishedByUserId: data.lastPublishedByUserId ?? null,
      lastPublishedPackageHash: data.lastPublishedPackageHash ?? null,
      lastPublicationStatus: data.lastPublicationStatus ?? null,
      createdAt: data.createdAt?.toDate ? data.createdAt.toDate() : new Date(data.createdAt),
      updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate() : new Date(data.updatedAt),
    };
  }

  async save(draft: HotspotPortalDraftEntity): Promise<HotspotPortalDraftEntity> {
    const db = getDb();
    // Document ID basé sur routerId pour unicité absolue par routeur
    const docRef = db.collection(this.collectionName).doc(draft.routerId);
    const data = this.toFirestore(draft);
    await docRef.set(data, { merge: true });
    return draft;
  }

  async findByRouterId(routerId: string): Promise<HotspotPortalDraftEntity | null> {
    const db = getDb();
    const docRef = db.collection(this.collectionName).doc(routerId);
    const snap = await docRef.get();
    if (!snap.exists) {
      return null;
    }
    return this.fromFirestore(snap.data() as admin.firestore.DocumentData);
  }

  async deleteByRouterId(routerId: string): Promise<void> {
    const db = getDb();
    const docRef = db.collection(this.collectionName).doc(routerId);
    await docRef.delete();
  }
}

