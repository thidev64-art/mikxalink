import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { CustomerWalletEntity, CustomerWalletMovementEntity } from '../../domain/types';
import {
  ICustomerWalletMovementRepository,
  ICustomerWalletRepository,
} from '../interfaces/repository.interfaces';

export class FirestoreCustomerWalletRepository
  extends BaseFirestoreRepository<CustomerWalletEntity>
  implements ICustomerWalletRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('customer_wallets', customDb);
  }
}

export class FirestoreCustomerWalletMovementRepository
  extends BaseFirestoreRepository<CustomerWalletMovementEntity>
  implements ICustomerWalletMovementRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('customer_wallet_movements', customDb);
  }

  async findByWalletId(walletId: string, limit = 50): Promise<CustomerWalletMovementEntity[]> {
    // Sans orderBy : évite un index composite ; le tri se fait en mémoire.
    const items = await this.findWhere('walletId', '==', walletId, 500);
    return items
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit);
  }
}
