import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { IncidentEntity, IncidentStatus, IncidentCategory } from '../../domain/types';
import { IIncidentRepository } from '../interfaces/repository.interfaces';

export class FirestoreIncidentRepository
  extends BaseFirestoreRepository<IncidentEntity>
  implements IIncidentRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('incidents', customDb);
  }

  async findByStatus(status: IncidentStatus): Promise<IncidentEntity[]> {
    return this.findWhere('status', '==', status, 100);
  }

  async findByCategory(category: IncidentCategory): Promise<IncidentEntity[]> {
    return this.findWhere('category', '==', category, 100);
  }
}

