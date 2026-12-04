import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { FirestoreGatewayAgentRepository } from '../repositories/firestore/gateway-agent.repository';
import { FirestoreRouterGatewayLeaseRepository } from '../repositories/firestore/router-gateway-lease.repository';
import { env } from '../config/env';

describe('MISSION 05.19-E2 : Isolation logique Firestore Staging au sein du projet tikwifi-8c838', () => {
  const originalAppEnv = process.env.APP_ENV;

  afterEach(() => {
    process.env.APP_ENV = originalAppEnv;
  });

  it('1. En environnement Staging (APP_ENV=staging), les collections sont préfixées par staging_', () => {
    process.env.APP_ENV = 'staging';

    const agentRepo = new FirestoreGatewayAgentRepository();
    const leaseRepo = new FirestoreRouterGatewayLeaseRepository();

    expect(agentRepo.getCollectionName()).toBe('staging_gateway_agents');
    expect(leaseRepo.getCollectionName()).toBe('staging_router_gateway_leases');
  });

  it('2. En environnement Production (APP_ENV non défini ou production), les collections standard sont préservées', () => {
    delete process.env.APP_ENV;

    const agentRepo = new FirestoreGatewayAgentRepository();
    const leaseRepo = new FirestoreRouterGatewayLeaseRepository();

    expect(agentRepo.getCollectionName()).toBe('gateway_agents');
    expect(leaseRepo.getCollectionName()).toBe('router_gateway_leases');
  });

  it('3. Permet de surcharger explicitement le nom de collection via le constructeur si requis', () => {
    const customAgentRepo = new FirestoreGatewayAgentRepository(undefined, 'custom_agents_test');
    const customLeaseRepo = new FirestoreRouterGatewayLeaseRepository(undefined, 'custom_leases_test');

    expect(customAgentRepo.getCollectionName()).toBe('custom_agents_test');
    expect(customLeaseRepo.getCollectionName()).toBe('custom_leases_test');
  });

  it('4. Les collections commerciales de production ne sont jamais confondues avec les collections staging', () => {
    const commercialCollections = [
      'plans',
      'batches',
      'tickets',
      'orders',
      'payments',
      'routers',
      'users',
    ];

    const stagingAgentCol = new FirestoreGatewayAgentRepository(undefined, 'staging_gateway_agents').getCollectionName();
    const stagingLeaseCol = new FirestoreRouterGatewayLeaseRepository(undefined, 'staging_router_gateway_leases').getCollectionName();

    for (const commCol of commercialCollections) {
      expect(commCol).not.toBe(stagingAgentCol);
      expect(commCol).not.toBe(stagingLeaseCol);
      expect(commCol.startsWith('staging_')).toBe(false);
    }
  });
});

