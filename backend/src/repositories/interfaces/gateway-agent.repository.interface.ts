import { GatewayAgentEntity } from '../../domain/types';

export interface IGatewayAgentRepository {
  findById(id: string): Promise<GatewayAgentEntity | null>;
  findByRouterId(routerId: string): Promise<GatewayAgentEntity | null>;
  create(agent: GatewayAgentEntity): Promise<GatewayAgentEntity>;
  update(id: string, patch: Partial<GatewayAgentEntity>): Promise<GatewayAgentEntity>;
  list(): Promise<GatewayAgentEntity[]>;
  delete?(id: string): Promise<boolean | void>;
}
