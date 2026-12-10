import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { RouterOnboardingSessionEntity } from '../../domain/types';
import { IRouterOnboardingSessionRepository } from '../interfaces/repository.interfaces';

export class FirestoreRouterOnboardingSessionRepository
  extends BaseFirestoreRepository<RouterOnboardingSessionEntity>
  implements IRouterOnboardingSessionRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('router_onboarding_sessions', customDb);
  }

  async findByRouterId(routerId: string): Promise<RouterOnboardingSessionEntity | null> {
    const items = await this.findWhere('routerId', '==', routerId, 10);
    if (items.length === 0) return null;
    items.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    return items[0];
  }

  async findByEnrollmentTokenHash(
    tokenHash: string
  ): Promise<RouterOnboardingSessionEntity | null> {
    const items = await this.findWhere('enrollmentTokenHash', '==', tokenHash, 1);
    return items.length > 0 ? items[0] : null;
  }
}
