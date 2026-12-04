import { describe, it, expect, beforeEach } from 'vitest';
import { GatewayCommandGuard } from '../domain/utils/gateway-command-guard';
import { InMemoryMikrotikSimulator } from '../network/mikrotik/in-memory-mikrotik.simulator';
import { InMemoryMikrotikClientFactory } from '../network/mikrotik/in-memory-mikrotik.simulator';
import { InMemoryRouterRepository } from './mocks/in-memory-repositories';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import {
  MikrotikWalledGardenService,
  DesiredWalledGardenWebRule,
  DesiredWalledGardenIpRule,
} from '../services/mikrotik-walled-garden.service';
import {
  RouterOSBinaryClientAdapter,
  IRouterOSBinaryTransport,
  RouterOSRawSentence,
} from '../network/mikrotik/routeros-binary.adapter';
import { BadRequestError, ForbiddenError } from '../errors/AppError';
import { MikrotikCommandRejectedError } from '../network/mikrotik/mikrotik.errors';
import { RouterEntity } from '../domain/types';

describe('MISSION 05.20-B1 : Validation des actions RouterOS et correction du Walled Garden', () => {
  const MASTER_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const ROUTER_ID = 'RTR-TEST-WG-B1';

  let simulator: InMemoryMikrotikSimulator;
  let clientFactory: InMemoryMikrotikClientFactory;
  let routerRepo: InMemoryRouterRepository;
  let service: MikrotikWalledGardenService;

  beforeEach(async () => {
    clientFactory = new InMemoryMikrotikClientFactory();
    simulator = clientFactory.getOrCreateSimulator(ROUTER_ID, 'v7');
    routerRepo = new InMemoryRouterRepository();

    const encryptedCreds = RouterCryptoUtil.encryptCredentials(
      { username: 'admin', password: 'secure_password' },
      MASTER_KEY_HEX
    );

    const router: RouterEntity = {
      id: ROUTER_ID,
      name: 'MikroTik Test Walled Garden B1',
      ipAddress: '10.0.0.1',
      apiPort: 8728,
      credentialsEncrypted: encryptedCreds,
      rosVersion: 'v7',
      status: 'online',
      lastSeenAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await routerRepo.create(router, ROUTER_ID);

    service = new MikrotikWalledGardenService({
      routerRepo,
      clientFactory,
      masterKeyHexOverride: MASTER_KEY_HEX,
    });
  });

  // =========================================================================
  // 1. GATEWAY COMMAND GUARD : ACTIONS AUTORISÉES ET REJETÉES
  // =========================================================================
  describe('1. GatewayCommandGuard : Validation sémantique des actions RouterOS', () => {
    describe('1.1. Walled Garden Web (/ip/hotspot/walled-garden/*)', () => {
      it('accepte action="allow" et action="deny" pour add et set', () => {
        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/add', {
            action: 'allow',
            'dst-host': 'tikwifi.com',
          })
        ).not.toThrow();

        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/add', {
            action: 'deny',
            'dst-host': 'blocked.com',
          })
        ).not.toThrow();

        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/set', {
            numbers: '*1',
            action: 'deny',
          })
        ).not.toThrow();
      });

      it('rejette catégoriquement action="drop" sur Walled Garden Web', () => {
        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/add', {
            action: 'drop',
            'dst-host': 'tikwifi.com',
          })
        ).toThrow(BadRequestError);

        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/set', {
            numbers: '*1',
            action: 'drop',
          })
        ).toThrow(BadRequestError);
      });

      it('rejette action="reject" ou action="accept" sur Walled Garden Web', () => {
        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/add', {
            action: 'accept',
            'dst-host': 'tikwifi.com',
          })
        ).toThrow(BadRequestError);

        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/add', {
            action: 'reject',
            'dst-host': 'tikwifi.com',
          })
        ).toThrow(BadRequestError);
      });

      it('valide le filtre ?action sur print (allow / deny acceptés, drop rejeté)', () => {
        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/print', {
            '?action': 'allow',
          })
        ).not.toThrow();

        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/print', {
            '?action': 'deny',
          })
        ).not.toThrow();

        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/print', {
            '?action': 'drop',
          })
        ).toThrow(BadRequestError);
      });
    });

    describe('1.2. Walled Garden IP (/ip/hotspot/walled-garden/ip/*)', () => {
      it('accepte action="accept", action="drop" et action="reject" pour add et set', () => {
        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/add', {
            action: 'accept',
            'dst-address': '192.168.1.1',
          })
        ).not.toThrow();

        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/add', {
            action: 'drop',
            'dst-address': '192.168.1.2',
          })
        ).not.toThrow();

        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/add', {
            action: 'reject',
            'dst-address': '192.168.1.3',
          })
        ).not.toThrow();

        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/set', {
            numbers: '*1',
            action: 'drop',
          })
        ).not.toThrow();
      });

      it('rejette action="allow" et action="deny" sur Walled Garden IP', () => {
        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/add', {
            action: 'allow',
            'dst-address': '192.168.1.1',
          })
        ).toThrow(BadRequestError);

        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/set', {
            numbers: '*1',
            action: 'allow',
          })
        ).toThrow(BadRequestError);

        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/add', {
            action: 'deny',
            'dst-address': '192.168.1.1',
          })
        ).toThrow(BadRequestError);
      });

      it('valide le filtre ?action sur IP print (accept/drop/reject acceptés, allow/deny rejetés)', () => {
        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/print', {
            '?action': 'accept',
          })
        ).not.toThrow();

        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/print', {
            '?action': 'drop',
          })
        ).not.toThrow();

        expect(() =>
          GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/print', {
            '?action': 'allow',
          })
        ).toThrow(BadRequestError);
      });
    });
  });

  // =========================================================================
  // 2. CONFINEMENT DES PARAMÈTRES (TABLES WEB VS IP)
  // =========================================================================
  describe('2. Confinement des paramètres entre tables Web et IP', () => {
    it('autorise dst-host, dst-port, path, method, server sur Walled Garden Web', () => {
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/add', {
          'dst-host': 'app.tikwifi.com',
          'dst-port': '80',
          path: '/login',
          method: 'POST',
          server: 'hotspot1',
          comment: 'test-web',
        })
      ).not.toThrow();
    });

    it('interdit dst-address et protocol sur Walled Garden Web', () => {
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/add', {
          'dst-address': '10.0.0.2',
        })
      ).toThrow(ForbiddenError);

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/add', {
          protocol: 'tcp',
        })
      ).toThrow(ForbiddenError);
    });

    it('autorise dst-host, dst-address, dst-port, protocol, server sur Walled Garden IP', () => {
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/add', {
          'dst-host': 'api.tikwifi.com',
          'dst-address': '1.2.3.4',
          'dst-port': '443',
          protocol: 'tcp',
          server: 'hotspot1',
          comment: 'test-ip',
        })
      ).not.toThrow();
    });

    it('interdit path et method sur Walled Garden IP', () => {
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/add', {
          path: '/api/v1',
        })
      ).toThrow(ForbiddenError);

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/add', {
          method: 'GET',
        })
      ).toThrow(ForbiddenError);
    });
  });

  // =========================================================================
  // 3. SIMULATEUR : REPRODUCTION DES VALIDATIONS DU TRANSPORT RÉEL
  // =========================================================================
  describe('3. Simulateur InMemory : Reproduction fidèle des validations RouterOS', () => {
    it('Web : accepte allow et deny, rejette drop avec MikrotikCommandRejectedError', async () => {
      const allowed = await simulator.createWalledGardenWebRule({
        action: 'allow',
        dstHost: 'portal.tikwifi.com',
      });
      expect(allowed.action).toBe('allow');

      const denied = await simulator.createWalledGardenWebRule({
        action: 'deny',
        dstHost: 'blocked.tikwifi.com',
      });
      expect(denied.action).toBe('deny');

      await expect(
        simulator.createWalledGardenWebRule({
          action: 'drop' as any,
          dstHost: 'error.tikwifi.com',
        })
      ).rejects.toThrow(MikrotikCommandRejectedError);
    });

    it('Web : rejette les paramètres dstAddress et protocol', async () => {
      await expect(
        simulator.createWalledGardenWebRule({
          dstHost: 'portal.tikwifi.com',
          dstAddress: '10.0.0.1',
        } as any)
      ).rejects.toThrow(MikrotikCommandRejectedError);

      await expect(
        simulator.createWalledGardenWebRule({
          dstHost: 'portal.tikwifi.com',
          protocol: 'tcp',
        } as any)
      ).rejects.toThrow(MikrotikCommandRejectedError);
    });

    it('IP : accepte accept, drop et reject, rejette allow et deny', async () => {
      const accepted = await simulator.createWalledGardenIpRule({
        action: 'accept',
        dstHost: 'api.tikwifi.com',
      });
      expect(accepted.action).toBe('accept');

      const dropped = await simulator.createWalledGardenIpRule({
        action: 'drop',
        dstHost: 'bad.tikwifi.com',
      });
      expect(dropped.action).toBe('drop');

      const rejected = await simulator.createWalledGardenIpRule({
        action: 'reject',
        dstHost: 'forbidden.tikwifi.com',
      });
      expect(rejected.action).toBe('reject');

      await expect(
        simulator.createWalledGardenIpRule({
          action: 'allow' as any,
          dstHost: 'portal.tikwifi.com',
        })
      ).rejects.toThrow(MikrotikCommandRejectedError);

      await expect(
        simulator.createWalledGardenIpRule({
          action: 'deny' as any,
          dstHost: 'portal.tikwifi.com',
        })
      ).rejects.toThrow(MikrotikCommandRejectedError);
    });

    it('IP : rejette les paramètres path et method', async () => {
      await expect(
        simulator.createWalledGardenIpRule({
          dstHost: 'api.tikwifi.com',
          path: '/test',
        } as any)
      ).rejects.toThrow(MikrotikCommandRejectedError);

      await expect(
        simulator.createWalledGardenIpRule({
          dstHost: 'api.tikwifi.com',
          method: 'GET',
        } as any)
      ).rejects.toThrow(MikrotikCommandRejectedError);
    });
  });

  // =========================================================================
  // 4. SERVICE MÉTIER : MikrotikWalledGardenService
  // =========================================================================
  describe('4. MikrotikWalledGardenService : Contrôles d\'entrée métier', () => {
    it('ensureWebRule accepte allow et deny, mais rejette drop avec BadRequestError', async () => {
      const allowResult = await service.ensureWebRule(ROUTER_ID, {
        targetKey: 'frontend',
        dstHost: 'frontend.tikwifi.com',
        action: 'allow',
      });
      expect(allowResult.status).toBe('created');
      expect(allowResult.rule.action).toBe('allow');

      await expect(
        service.ensureWebRule(ROUTER_ID, {
          targetKey: 'frontend',
          dstHost: 'frontend.tikwifi.com',
          action: 'drop' as any,
        })
      ).rejects.toThrow(BadRequestError);
    });

    it('ensureWebRule rejette dstAddress et protocol avec BadRequestError', async () => {
      await expect(
        service.ensureWebRule(ROUTER_ID, {
          targetKey: 'frontend',
          dstHost: 'frontend.tikwifi.com',
          dstAddress: '10.0.0.1',
        } as any)
      ).rejects.toThrow(BadRequestError);
    });

    it('ensureIpRule accepte accept, drop et reject, mais rejette allow/deny avec BadRequestError', async () => {
      const acceptResult = await service.ensureIpRule(ROUTER_ID, {
        targetKey: 'backend',
        dstHost: 'backend.tikwifi.com',
        action: 'accept',
      });
      expect(acceptResult.status).toBe('created');
      expect(acceptResult.rule.action).toBe('accept');

      await expect(
        service.ensureIpRule(ROUTER_ID, {
          targetKey: 'backend',
          dstHost: 'backend.tikwifi.com',
          action: 'allow' as any,
        })
      ).rejects.toThrow(BadRequestError);

      await expect(
        service.ensureIpRule(ROUTER_ID, {
          targetKey: 'backend',
          dstHost: 'backend.tikwifi.com',
          action: 'deny' as any,
        })
      ).rejects.toThrow(BadRequestError);
    });

    it('ensureIpRule rejette path et method avec BadRequestError', async () => {
      await expect(
        service.ensureIpRule(ROUTER_ID, {
          targetKey: 'backend',
          dstHost: 'backend.tikwifi.com',
          path: '/api/v1',
        } as any)
      ).rejects.toThrow(BadRequestError);
    });
  });

  // =========================================================================
  // 5. ADAPTATEUR BINAIRE : SÉRIALISATION EXACTE DES COMMANDES ROUTEROS
  // =========================================================================
  describe('5. RouterOSBinaryClientAdapter : Sérialisation exacte des commandes et actions', () => {
    it('sérialise /ip/hotspot/walled-garden/add avec action="allow" et action="deny"', async () => {
      const executedCommands: { path: string; params?: Record<string, string | number> }[] = [];

      const mockTransport: IRouterOSBinaryTransport = {
        connectAndAuthenticate: async () => {},
        close: async () => {},
        executeCommand: async (
          path: string,
          params?: Record<string, string | number>
        ): Promise<RouterOSRawSentence[]> => {
          executedCommands.push({ path, params });
          return [{ replyType: '!done', attributes: { ret: '*1' } }];
        },
      };

      const adapter = new RouterOSBinaryClientAdapter(
        {
          routerId: ROUTER_ID,
          host: '10.0.0.1',
          port: 8728,
          username: 'admin',
          password: 'pwd',
          expectedRosVersion: 'v7',
        },
        mockTransport
      );

      await adapter.createWalledGardenWebRule({
        action: 'allow',
        dstHost: 'tikwifi.com',
      });

      expect(executedCommands.length).toBe(1);
      expect(executedCommands[0].path).toBe('/ip/hotspot/walled-garden/add');
      expect(executedCommands[0].params?.action).toBe('allow');

      await adapter.createWalledGardenWebRule({
        action: 'deny',
        dstHost: 'bad.com',
      });

      expect(executedCommands.length).toBe(2);
      expect(executedCommands[1].params?.action).toBe('deny');
    });

    it('sérialise /ip/hotspot/walled-garden/ip/add avec action="accept" et action="drop"', async () => {
      const executedCommands: { path: string; params?: Record<string, string | number> }[] = [];

      const mockTransport: IRouterOSBinaryTransport = {
        connectAndAuthenticate: async () => {},
        close: async () => {},
        executeCommand: async (
          path: string,
          params?: Record<string, string | number>
        ): Promise<RouterOSRawSentence[]> => {
          executedCommands.push({ path, params });
          return [{ replyType: '!done', attributes: { ret: '*2' } }];
        },
      };

      const adapter = new RouterOSBinaryClientAdapter(
        {
          routerId: ROUTER_ID,
          host: '10.0.0.1',
          port: 8728,
          username: 'admin',
          password: 'pwd',
          expectedRosVersion: 'v7',
        },
        mockTransport
      );

      await adapter.createWalledGardenIpRule({
        action: 'accept',
        dstHost: 'backend.fly.dev',
      });

      expect(executedCommands.length).toBe(1);
      expect(executedCommands[0].path).toBe('/ip/hotspot/walled-garden/ip/add');
      expect(executedCommands[0].params?.action).toBe('accept');

      await adapter.createWalledGardenIpRule({
        action: 'drop',
        dstAddress: '10.200.0.1',
      });

      expect(executedCommands.length).toBe(2);
      expect(executedCommands[1].params?.action).toBe('drop');
    });
  });
});
