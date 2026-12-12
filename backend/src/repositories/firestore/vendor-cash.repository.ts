import * as admin from 'firebase-admin';
import { getDb } from '../../config/firebase';
import { BaseFirestoreRepository } from '../base.repository';
import {
  DEFAULT_VENDOR_CASH_SETTINGS,
  VendorCashSettings,
  VendorRemittanceEntity,
} from '../../domain/types';
import { IVendorCashRepository } from '../interfaces/repository.interfaces';

const SETTINGS_COLLECTION = 'app_settings';
const SETTINGS_DOC_ID = 'vendor_cash';

const toDateOrNull = (value: unknown): Date | null => {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof (value as { toDate?: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate();
  }
  const d = new Date(value as string);
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * Caisse des vendeurs : versements (vendor_remittances) et réglages (app_settings/vendor_cash).
 */
export class FirestoreVendorCashRepository
  extends BaseFirestoreRepository<VendorRemittanceEntity>
  implements IVendorCashRepository
{
  private readonly settingsDb?: admin.firestore.Firestore;

  constructor(customDb?: admin.firestore.Firestore) {
    super('vendor_remittances', customDb);
    this.settingsDb = customDb;
  }

  private get settingsRef(): admin.firestore.DocumentReference {
    return (this.settingsDb || getDb()).collection(SETTINGS_COLLECTION).doc(SETTINGS_DOC_ID);
  }

  async getSettings(): Promise<VendorCashSettings> {
    const doc = await this.settingsRef.get();
    if (!doc.exists) return { ...DEFAULT_VENDOR_CASH_SETTINGS };
    const data = doc.data() || {};
    return {
      ...DEFAULT_VENDOR_CASH_SETTINGS,
      ...data,
      updatedAt: toDateOrNull(data.updatedAt),
    } as VendorCashSettings;
  }

  async saveSettings(settings: VendorCashSettings): Promise<VendorCashSettings> {
    await this.settingsRef.set(settings, { merge: true });
    return settings;
  }

  async createRemittance(
    data: Omit<VendorRemittanceEntity, 'id' | 'createdAt' | 'updatedAt'>,
    id: string,
    tx?: admin.firestore.Transaction
  ): Promise<VendorRemittanceEntity> {
    return this.create(data, id, tx);
  }

  async findRemittanceById(
    id: string,
    tx?: admin.firestore.Transaction
  ): Promise<VendorRemittanceEntity | null> {
    return this.findById(id, tx);
  }

  async listRemittancesByVendor(vendorId: string, limit = 50): Promise<VendorRemittanceEntity[]> {
    // Tri en mémoire : évite un index composite (vendorId + date)
    const list = await this.findWhere('vendorId', '==', vendorId, 500);
    return list
      .sort((a, b) => toTime(b.recordedAt) - toTime(a.recordedAt))
      .slice(0, limit);
  }
}

const toTime = (value: unknown): number => toDateOrNull(value)?.getTime() ?? 0;
