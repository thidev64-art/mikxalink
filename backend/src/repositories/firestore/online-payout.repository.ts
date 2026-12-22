import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import {
  OnlinePayoutBeneficiaryEntity,
  OnlinePayoutEntity,
  OnlinePayoutLedgerEntity,
} from '../../domain/types';
import {
  IOnlinePayoutBeneficiaryRepository,
  IOnlinePayoutLedgerRepository,
  IOnlinePayoutRepository,
} from '../interfaces/repository.interfaces';

export class FirestoreOnlinePayoutBeneficiaryRepository
  extends BaseFirestoreRepository<OnlinePayoutBeneficiaryEntity>
  implements IOnlinePayoutBeneficiaryRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('online_payout_beneficiaries', customDb);
  }
}

export class FirestoreOnlinePayoutRepository
  extends BaseFirestoreRepository<OnlinePayoutEntity>
  implements IOnlinePayoutRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('online_payouts', customDb);
  }

  async findByProviderToken(token: string): Promise<OnlinePayoutEntity | null> {
    const items = await this.findWhere('providerToken', '==', token, 1);
    return items[0] ?? null;
  }
}

export class FirestoreOnlinePayoutLedgerRepository
  extends BaseFirestoreRepository<OnlinePayoutLedgerEntity>
  implements IOnlinePayoutLedgerRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('online_payout_ledger', customDb);
  }
}
