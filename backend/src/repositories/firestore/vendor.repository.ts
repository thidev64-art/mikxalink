import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { VendorEntity } from '../../domain/types';
import { IVendorRepository } from '../interfaces/repository.interfaces';
import {
  createVendorSchema,
  updateVendorSchema,
} from '../../domain/schemas/infrastructure.schema';

export class FirestoreVendorRepository
  extends BaseFirestoreRepository<VendorEntity>
  implements IVendorRepository
{
  constructor(customDb?: admin.firestore.Firestore) {
    super('vendors', customDb);
  }

  override async create(
    data: Omit<VendorEntity, 'id' | 'createdAt' | 'updatedAt'>,
    customId?: string
  ): Promise<VendorEntity> {
    createVendorSchema.parse(data);
    return super.create(data, customId);
  }

  override async update(
    id: string,
    data: Partial<Omit<VendorEntity, 'id' | 'createdAt'>>
  ): Promise<VendorEntity> {
    updateVendorSchema.parse(data);
    return super.update(id, data);
  }

  async findByUserId(userId: string): Promise<VendorEntity | null> {
    const vendors = await this.findWhere('userId', '==', userId, 1);
    return vendors.length > 0 ? vendors[0] : null;
  }

  async findByPhone(phone: string): Promise<VendorEntity | null> {
    const vendors = await this.findWhere('phone', '==', phone, 1);
    return vendors.length > 0 ? vendors[0] : null;
  }

  async findByEmail(email: string): Promise<VendorEntity | null> {
    const vendors = await this.findWhere('email', '==', email, 1);
    return vendors.length > 0 ? vendors[0] : null;
  }

  async findByInvitationToken(token: string): Promise<VendorEntity | null> {
    const vendors = await this.findWhere('invitation.token', '==', token, 1);
    return vendors.length > 0 ? vendors[0] : null;
  }
}
