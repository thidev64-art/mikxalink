import { describe, it, expect, beforeEach } from 'vitest';
import { InMemoryRouterRepository, InMemoryTicketRepository } from './mocks/in-memory-repositories';
import { InMemoryMikrotikClientFactory, InMemoryMikrotikSimulator } from '../network/mikrotik';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { GatewayCommandGuard } from '../domain/utils/gateway-command-guard';
import { DeviceTicketRecoveryService } from '../services/device-ticket-recovery.service';
import { MIKXALINK_PORTAL_RUNTIME_JS } from '../portal-runtime/mikxalink-portal.runtime';
import { isPortalDeviceReconnect } from '../middlewares/security';

const masterKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const MAC = 'AA:BB:CC:11:22:33';

describe('Retrouver mon ticket sur le même téléphone (ticket vendeur)', () => {
  let sim: InMemoryMikrotikSimulator;
  let tickets: InMemoryTicketRepository;
  let service: DeviceTicketRecoveryService;
  const now = new Date('2026-12-11T12:00:00Z');

  const addTicket = (over: Record<string, unknown>, id: string) =>
    tickets.create(
      {
        code: 'y7r87a',
        password: 'y7r87a',
        status: 'active',
        planSnapshot: { planId: 'PLN-1', planName: '24h200', durationMinutes: 1440 },
        firstLoginAt: new Date('2026-12-11T10:00:00Z'),
        firstLoginRouterId: 'RTR-1',
        expiresAt: new Date('2026-12-12T10:00:00Z'),
        macAddress: MAC,
        ...over,
      } as any,
      id
    );

  beforeEach(async () => {
    process.env.NODE_ENV = 'test';
    const routerRepo = new InMemoryRouterRepository();
    tickets = new InMemoryTicketRepository();
    const factory = new InMemoryMikrotikClientFactory();
    sim = new InMemoryMikrotikSimulator({
      routerId: 'RTR-1',
      identity: 'THIBDEV-2',
      rosVersion: 'v6',
      rawVersion: '6.49.6 (long-term)',
      boardName: 'RB951Ui-2HnD',
    });
    factory.registerSimulator('RTR-1', sim);
    await routerRepo.create(
      {
        name: 'THIBDEV-2',
        ipAddress: '10.200.1.20',
        apiPort: 8728,
        rosVersion: 'v6',
        status: 'online',
        credentialsEncrypted: RouterCryptoUtil.encryptCredentials({ username: 'u', password: 'p' }, masterKey),
      } as any,
      'RTR-1'
    );
    await sim.createHotspotUser({ name: 'y7r87a', password: 'y7r87a', profile: 'default' });
    sim.simulatedHosts.set(MAC, '10.5.50.23');
    service = new DeviceTicketRecoveryService(tickets, routerRepo, factory, () => now, masterKey);
  });

  it('connecte l’appareil par le routeur sans jamais renvoyer le code', async () => {
    await addTicket({}, 'TCK-1');
    const res = await service.reconnect({ routerId: 'RTR-1', mac: 'aa-bb-cc-11-22-33', ip: '10.5.50.23' });
    expect(res).toEqual({ connected: true, planName: '24h200', expiresAt: '2026-12-12T10:00:00.000Z' });
    expect(JSON.stringify(res)).not.toContain('y7r87a');
    const sessions = await sim.listActiveHotspotSessions();
    expect(sessions.map((s) => [s.user, s.macAddress, s.address])).toEqual([['y7r87a', MAC, '10.5.50.23']]);
  });

  it('refuse si le routeur ne voit pas cet appareil à cette adresse (MAC fournie par un tiers)', async () => {
    await addTicket({}, 'TCK-1');
    await expect(service.reconnect({ routerId: 'RTR-1', mac: MAC, ip: '10.5.50.99' })).rejects.toThrow(/pas reconnu/);
    sim.simulatedHosts.clear();
    await expect(service.reconnect({ routerId: 'RTR-1', mac: MAC, ip: '10.5.50.23' })).rejects.toThrow(/pas reconnu/);
    expect(await sim.listActiveHotspotSessions()).toHaveLength(0);
  });

  it('ignore les tickets expirés, épuisés ou d’un autre routeur', async () => {
    await addTicket({ expiresAt: new Date('2026-12-11T11:00:00Z') }, 'TCK-1');
    await addTicket({ status: 'exhausted' }, 'TCK-2');
    await addTicket({ firstLoginRouterId: 'RTR-9' }, 'TCK-3');
    await expect(service.reconnect({ routerId: 'RTR-1', mac: MAC, ip: '10.5.50.23' })).rejects.toThrow(
      /Aucun ticket encore valable/
    );
  });

  it('message clair si le routeur refuse (ticket désactivé à l’expiration de la validité)', async () => {
    await addTicket({}, 'TCK-1');
    await sim.disableHotspotUser('y7r87a');
    await expect(service.reconnect({ routerId: 'RTR-1', mac: MAC, ip: '10.5.50.23' })).rejects.toThrow(
      /épuisé ou expiré/
    );
  });

  it('rejette une MAC ou une IP mal formée', async () => {
    await expect(service.reconnect({ routerId: 'RTR-1', mac: '$(mac)', ip: '10.5.50.23' })).rejects.toThrow(
      /identifier votre appareil/
    );
    await expect(service.reconnect({ routerId: 'RTR-1', mac: MAC, ip: '10.5.50' })).rejects.toThrow();
  });

  it('garde des commandes : /ip/hotspot/active/login strictement encadré', () => {
    const ok = { user: 'y7r87a', password: 'y7r87a', 'mac-address': MAC, ip: '10.5.50.23' };
    expect(() => GatewayCommandGuard.validate('/ip/hotspot/active/login', ok)).not.toThrow();
    expect(() => GatewayCommandGuard.validate('/ip/hotspot/active/login', { ...ok, ip: '10.5.50.23; /system reboot' })).toThrow();
    expect(() => GatewayCommandGuard.validate('/ip/hotspot/active/login', { ...ok, user: 'a b' })).toThrow();
    expect(() => GatewayCommandGuard.validate('/ip/hotspot/active/login', { ...ok, 'mac-address': 'x' })).toThrow();
    expect(() => GatewayCommandGuard.validate('/ip/hotspot/active/login', { ...ok, server: 'hotspot1' })).toThrow();
  });

  it('CORS portail ouverte uniquement pour cette route en POST', () => {
    expect(isPortalDeviceReconnect('POST', '/api/v1/public/devices/reconnect')).toBe(true);
    expect(isPortalDeviceReconnect('POST', '/api/v1/public/orders/recover')).toBe(false);
    expect(isPortalDeviceReconnect('DELETE', '/api/v1/public/devices/reconnect')).toBe(false);
  });

  it('le portail propose le choix vendeur / en ligne et appelle la reconnexion par l’appareil', () => {
    expect(MIKXALINK_PORTAL_RUNTIME_JS).toContain('/public/devices/reconnect');
    expect(MIKXALINK_PORTAL_RUNTIME_JS).toContain('Chez un vendeur');
    expect(MIKXALINK_PORTAL_RUNTIME_JS).not.toMatch(/\$\{/);
    // Script exécutable (ES5 valide)
    expect(() => new Function(MIKXALINK_PORTAL_RUNTIME_JS)).not.toThrow();
  });
});
