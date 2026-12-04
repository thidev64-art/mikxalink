export interface RouterGatewayLeaseEntity {
  routerId: string;
  agentId: string;
  instanceId: string;
  acquiredAt: Date;
  expiresAt: Date;
  heartbeatAt: Date;
}

export interface LeaseAcquisitionResult {
  acquired: boolean;
  currentOwner?: string;
  expiresAt?: Date;
}

export interface IRouterGatewayLeaseRepository {
  /**
   * Tente d'acquérir le bail exclusif sur un routeur de manière atomique (Transaction).
   * Si le bail est déjà détenu par un autre agent et n'est pas expiré, acquired = false.
   * Si le bail est expiré ou n'existe pas ou appartient déjà à cet agent, acquired = true.
   */
  acquireLease(
    routerId: string,
    agentId: string,
    instanceId: string,
    leaseTtlMs: number
  ): Promise<LeaseAcquisitionResult>;

  /**
   * Renouvelle les baux actifs détenus par un agent (Heartbeat).
   */
  renewLeases(agentId: string, routerIds: string[], leaseTtlMs: number): Promise<void>;

  /**
   * Libère les baux détenus par un agent lors de sa déconnexion propre.
   */
  releaseLeases(agentId: string, routerIds: string[]): Promise<void>;

  /**
   * Récupère le bail actuel d'un routeur.
   */
  getLease(routerId: string): Promise<RouterGatewayLeaseEntity | null>;
}

