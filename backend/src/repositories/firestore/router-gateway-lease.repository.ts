import * as admin from 'firebase-admin';
import { getDb } from '../../config/firebase';
import {
  IRouterGatewayLeaseRepository,
  RouterGatewayLeaseEntity,
  LeaseAcquisitionResult,
} from '../interfaces/router-gateway-lease.repository.interface';
import { env } from '../../config/env';

export class FirestoreRouterGatewayLeaseRepository implements IRouterGatewayLeaseRepository {
  private readonly customDb?: admin.firestore.Firestore;
  private readonly collectionName: string;

  constructor(customDb?: admin.firestore.Firestore, customCollectionName?: string) {
    this.customDb = customDb;
    const isStaging = (env.APP_ENV === 'staging') || (process.env.APP_ENV === 'staging');
    this.collectionName =
      customCollectionName || (isStaging ? 'staging_router_gateway_leases' : 'router_gateway_leases');
  }

  private get db(): admin.firestore.Firestore {
    return this.customDb || getDb();
  }

  getCollectionName(): string {
    return this.collectionName;
  }

  async acquireLease(
    routerId: string,
    agentId: string,
    instanceId: string,
    leaseTtlMs: number
  ): Promise<LeaseAcquisitionResult> {
    const docRef = this.db.collection(this.collectionName).doc(routerId);

    return this.db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(docRef);
      const now = new Date();

      if (snapshot.exists) {
        const data = snapshot.data()!;
        const expiresAt: Date = data.expiresAt?.toDate ? data.expiresAt.toDate() : new Date(data.expiresAt);

        // Si le bail est encore valide et détenu par un autre agent -> Conflit
        if (expiresAt > now && data.agentId !== agentId) {
          return {
            acquired: false,
            currentOwner: data.agentId,
            expiresAt,
          };
        }
      }

      // Acquisition ou renouvellement du bail
      const newExpiresAt = new Date(now.getTime() + leaseTtlMs);
      transaction.set(docRef, {
        routerId,
        agentId,
        instanceId,
        acquiredAt: snapshot.exists && snapshot.data()?.agentId === agentId
          ? snapshot.data()!.acquiredAt
          : admin.firestore.Timestamp.fromDate(now),
        heartbeatAt: admin.firestore.Timestamp.fromDate(now),
        expiresAt: admin.firestore.Timestamp.fromDate(newExpiresAt),
      });

      return {
        acquired: true,
        currentOwner: agentId,
        expiresAt: newExpiresAt,
      };
    });
  }

  async renewLeases(_agentId: string, routerIds: string[], leaseTtlMs: number): Promise<void> {
    if (routerIds.length === 0) return;

    const batch = this.db.batch();
    const now = new Date();
    const newExpiresAt = new Date(now.getTime() + leaseTtlMs);

    for (const routerId of routerIds) {
      const docRef = this.db.collection(this.collectionName).doc(routerId);
      batch.update(docRef, {
        heartbeatAt: admin.firestore.Timestamp.fromDate(now),
        expiresAt: admin.firestore.Timestamp.fromDate(newExpiresAt),
      });
    }

    try {
      await batch.commit();
    } catch {
      // Ignorer si certains baux ont expiré ou ont été supprimés entretemps
    }
  }

  async releaseLeases(_agentId: string, routerIds: string[]): Promise<void> {
    if (routerIds.length === 0) return;

    const batch = this.db.batch();
    for (const routerId of routerIds) {
      const docRef = this.db.collection(this.collectionName).doc(routerId);
      batch.delete(docRef);
    }

    try {
      await batch.commit();
    } catch {}
  }

  async getLease(routerId: string): Promise<RouterGatewayLeaseEntity | null> {
    const snapshot = await this.db.collection(this.collectionName).doc(routerId).get();
    if (!snapshot.exists) return null;

    const data = snapshot.data()!;
    return {
      routerId: data.routerId,
      agentId: data.agentId,
      instanceId: data.instanceId,
      acquiredAt: data.acquiredAt?.toDate ? data.acquiredAt.toDate() : new Date(data.acquiredAt),
      expiresAt: data.expiresAt?.toDate ? data.expiresAt.toDate() : new Date(data.expiresAt),
      heartbeatAt: data.heartbeatAt?.toDate ? data.heartbeatAt.toDate() : new Date(data.heartbeatAt),
    };
  }
}
