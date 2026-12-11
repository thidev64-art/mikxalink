import { describe, it, expect } from 'vitest';
import { RouterOnboardingService } from '../services/router-onboarding.service';
import { RouterService } from '../services/router.service';
import {
  InMemoryRouterRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryRouterOnboardingSessionRepository,
  InMemoryWifiZoneRepository,
} from './mocks/in-memory-repositories';
import { InMemoryMikrotikClientFactory } from '../network/mikrotik/in-memory-mikrotik.simulator';
import { IVpsProvisioningClient } from '../network/mikrotik/mtls-relay-control.client';

const KEY = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
const admin = { actorId: 'usr_admin', actorRole: 'super_admin' } as any;

/** Faux VPS : garde un registre d'adresses, refuse comme le vrai une adresse tenue par un autre routeur. */
function fakeVps(held: Record<string, string>) {
  const calls: string[] = [];
  const revoked: string[] = [];
  const client: IVpsProvisioningClient = {
    isConfigured: () => true,
    checkHealth: async () => ({}) as any,
    provisionRouter: async (input) => {
      calls.push(input.vpnIp);
      const owner = held[input.vpnIp];
      if (owner && owner !== input.routerId) {
        const err: any = new Error(
          `Provisionnement VPS refusé (VPN_IP_CONFLICT) : Conflit d'adresse VPN : ${input.vpnIp} est déjà attribuée au routeur "${owner}"`
        );
        err.code = 'VPN_IP_CONFLICT';
        throw err;
      }
      held[input.vpnIp] = input.routerId;
      return {
        routerId: input.routerId,
        vpnUsername: input.vpnUsername,
        vpnIp: input.vpnIp,
        apiPort: 8728,
        chapSecretsVerified: true,
        registryVerified: true,
        relayReloaded: true,
        provisionedAt: new Date().toISOString(),
      };
    },
    rotatePppSecret: async () => ({}) as any,
    revokeRouter: async (input) => {
      revoked.push(input.routerId);
      for (const ip of Object.keys(held)) if (held[ip] === input.routerId) delete held[ip];
      return {} as any;
    },
    getSessionStatus: async () => ({}) as any,
  } as IVpsProvisioningClient;
  return { client, calls, revoked, held };
}

function makeOnboarding(vps: IVpsProvisioningClient) {
  const routerRepo = new InMemoryRouterRepository();
  const lockRepo = new InMemoryUniqueLockRepository();
  const sessionRepo = new InMemoryRouterOnboardingSessionRepository();
  const auditRepo = new InMemoryAuditLogRepository();
  const service = new RouterOnboardingService(
    routerRepo,
    sessionRepo,
    auditRepo,
    vps,
    new InMemoryMikrotikClientFactory(),
    lockRepo,
    new InMemoryWifiZoneRepository(),
    undefined,
    undefined,
    {
      masterKeyHexOverride: KEY,
      sstpServerHost: '139.99.42.51',
      sstpServerPort: 443,
      authorizedCertCNs: ['tikwifi-fly-backend'],
      publicApiBaseUrl: 'https://exemple.test',
    } as any
  );
  return { service, routerRepo, lockRepo, sessionRepo, auditRepo };
}

describe('Adresse VPN déjà tenue par le VPS (base remise à zéro)', () => {
  it("1. L'installation prend automatiquement une autre adresse sans voler celle d'un autre routeur", async () => {
    const vps = fakeVps({ '10.200.1.20': 'RTR-ANCIEN-THIBDEV2', '10.200.1.21': 'RTR-ANCIEN-GJPB' });
    const { service, routerRepo, sessionRepo } = makeOnboarding(vps.client);

    const res = await service.startOnboarding({ name: 'Routeur réel', zoneIds: [] }, admin);

    expect(res.session.status).toBe('script_ready');
    expect(vps.calls).toEqual(['10.200.1.20', '10.200.1.21', '10.200.1.22']);
    const router = await routerRepo.findById(res.router.id);
    expect(router?.vpnIp).toBe('10.200.1.22');
    expect(router?.ipAddress).toBe('10.200.1.22');
    const session = await sessionRepo.findByRouterId(res.router.id);
    expect(session?.vpnIp).toBe('10.200.1.22');
    // Les anciens comptes du VPS sont intacts
    expect(vps.held['10.200.1.20']).toBe('RTR-ANCIEN-THIBDEV2');

    // Un routeur suivant ne repropose pas les adresses connues comme occupées
    const res2 = await service.startOnboarding({ name: 'Deuxième routeur', zoneIds: [] }, admin);
    expect(vps.calls.slice(3)).toEqual(['10.200.1.23']);
    expect((await routerRepo.findById(res2.router.id))?.vpnIp).toBe('10.200.1.23');
  });

  it('2. « Réessayer la préparation » contourne aussi le conflit', async () => {
    const held: Record<string, string> = { '10.200.1.20': 'RTR-ANCIEN' };
    const vps = fakeVps(held);
    let failNextWithOutage = true;
    const flaky: IVpsProvisioningClient = {
      ...vps.client,
      provisionRouter: async (input) => {
        if (failNextWithOutage) {
          failNextWithOutage = false;
          throw new Error('Service provisioner temporairement indisponible');
        }
        return vps.client.provisionRouter(input);
      },
    };
    const { service, sessionRepo } = makeOnboarding(flaky);
    const first = await service.startOnboarding({ name: 'Routeur réel', zoneIds: [] }, admin);
    expect(first.session.status).toBe('failed');
    expect((await sessionRepo.findByRouterId(first.router.id))?.vpnIp).toBe('10.200.1.20');

    const retry = await service.retryOrRegenerateOnboarding(first.router.id, admin);
    expect(retry.session.status).toBe('script_ready');
    expect((await sessionRepo.findByRouterId(first.router.id))?.vpnIp).toBe('10.200.1.21');
    expect(held['10.200.1.20']).toBe('RTR-ANCIEN');
  });

  it('3. Supprimer un routeur révoque son compte VPN sur le VPS', async () => {
    const vps = fakeVps({});
    const { service, routerRepo, lockRepo, auditRepo } = makeOnboarding(vps.client);
    const res = await service.startOnboarding({ name: 'À supprimer', zoneIds: [] }, admin);

    const routerService = new RouterService(routerRepo, auditRepo, lockRepo);
    routerService.setVpsProvisioningClient(vps.client);
    await routerService.deleteRouter(res.router.id, admin);

    expect(vps.revoked).toEqual([res.router.id]);
    expect(Object.keys(vps.held)).toHaveLength(0);

    // L'adresse redevient disponible pour le routeur suivant
    const next = await service.startOnboarding({ name: 'Remplaçant', zoneIds: [] }, admin);
    expect((await routerRepo.findById(next.router.id))?.vpnIp).toBe('10.200.1.20');
  });
});
