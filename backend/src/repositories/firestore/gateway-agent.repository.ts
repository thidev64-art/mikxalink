import * as admin from 'firebase-admin';
import { BaseFirestoreRepository } from '../base.repository';
import { GatewayAgentEntity } from '../../domain/types';
import { IGatewayAgentRepository } from '../interfaces/gateway-agent.repository.interface';
import { env } from '../../config/env';

export class FirestoreGatewayAgentRepository
  extends BaseFirestoreRepository<GatewayAgentEntity>
  implements IGatewayAgentRepository
{
  constructor(customDb?: admin.firestore.Firestore, customCollectionName?: string) {
    const isStaging = (env.APP_ENV === 'staging') || (process.env.APP_ENV === 'staging');
    const defaultCollection = isStaging ? 'staging_gateway_agents' : 'gateway_agents';
    super(customCollectionName || defaultCollection, customDb);
  }

  override async create(
    data: GatewayAgentEntity,
    customId?: string,
    tx?: admin.firestore.Transaction
  ): Promise<GatewayAgentEntity> {
    const docId = customId || (data as any).id;
    return super.create(data, docId, tx);
  }

  async findByRouterId(routerId: string): Promise<GatewayAgentEntity | null> {
    const agents = await this.findWhere('assignedRouterIds', 'array-contains', routerId, 1);
    return agents.length > 0 ? agents[0] : null;
  }

  async list(): Promise<GatewayAgentEntity[]> {
    return this.findAll();
  }

  getCollectionName(): string {
    return this.collectionName;
  }
}

