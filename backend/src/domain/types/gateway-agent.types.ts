import { BaseDomainEntity } from './common';

export type GatewayAgentStatus = 'active' | 'revoked' | 'pending';

export interface GatewayAgentEntity extends BaseDomainEntity {
  name: string;
  status: GatewayAgentStatus;
  secretHash: string; // Empreinte SHA-256 du secret d'authentification
  secretEncrypted: string; // Clé secrète chiffrée AES-256-GCM au repos (v1:iv:authTag:ciphertext)
  secondarySecretEncrypted?: string | null; // Clé secondaire pour rotation sans rupture de service
  secondarySecretHash?: string | null;
  assignedRouterIds: string[];
  version: string | null;
  osInfo: string | null;
  ipAddress: string | null;
  lastSeenAt: Date | null;
  revokedAt: Date | null;
  notes?: string | null;
}

export interface CreateGatewayAgentInput {
  id?: string;
  name: string;
  secretKey: string; // Clé en clair fournie lors de la création pour être chiffrée et hachée
  assignedRouterIds?: string[];
  notes?: string;
}
