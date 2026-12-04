import { describe, it, expect, beforeEach } from 'vitest';
import {
  RouterOSBinaryClientAdapter,
  IRouterOSBinaryTransport,
  RouterOSRawSentence,
} from '../network/mikrotik/routeros-binary.adapter';
import { BadRequestError } from '../errors/AppError';
import { MikrotikInvalidResponseError } from '../network/mikrotik/mikrotik.errors';
import { InMemoryRouterRepository } from './mocks/in-memory-repositories';
import { InMemoryMikrotikClientFactory } from '../network/mikrotik/in-memory-mikrotik.simulator';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { MikrotikWalledGardenService } from '../services/mikrotik-walled-garden.service';
import { RouterEntity } from '../domain/types';

describe('MISSION 05.20-B2 : Suppression des conversions fail-open dans l\'adaptateur RouterOS', () => {
  const ROUTER_ID = 'RTR-TEST-WG-B2';
  const MASTER_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  let executedCommands: { path: string; params?: Record<string, string | number> }[];
  let mockSentences: RouterOSRawSentence[];
  let mockTransport: IRouterOSBinaryTransport;
  let adapter: RouterOSBinaryClientAdapter;

  beforeEach(() => {
    executedCommands = [];
    mockSentences = [{ replyType: '!done', attributes: { ret: '*1' } }];

    mockTransport = {
      connectAndAuthenticate: async () => {},
      close: async () => {},
      executeCommand: async (
        path: string,
        params?: Record<string, string | number>
      ): Promise<RouterOSRawSentence[]> => {
        executedCommands.push({ path, params });
        return mockSentences;
      },
    };

    adapter = new RouterOSBinaryClientAdapter(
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
  });

  // =========================================================================
  // 1. SÉRIALISATION CORRECTE DE CHAQUE ACTION WEB (allow, deny)
  // =========================================================================
  describe('1. Sérialisation correcte de chaque action Web', () => {
    it('1.1. Sérialise action="allow" sur createWalledGardenWebRule (/add)', async () => {
      await adapter.createWalledGardenWebRule({
        action: 'allow',
        dstHost: 'app.tikwifi.com',
      });

      expect(executedCommands.length).toBe(1);
      expect(executedCommands[0].path).toBe('/ip/hotspot/walled-garden/add');
      expect(executedCommands[0].params?.action).toBe('allow');
    });

    it('1.2. Sérialise action="deny" sur createWalledGardenWebRule (/add)', async () => {
      await adapter.createWalledGardenWebRule({
        action: 'deny',
        dstHost: 'malicious.com',
      });

      expect(executedCommands.length).toBe(1);
      expect(executedCommands[0].path).toBe('/ip/hotspot/walled-garden/add');
      expect(executedCommands[0].params?.action).toBe('deny');
    });

    it('1.3. Sérialise action="allow" et action="deny" sur updateWalledGardenWebRule (/set)', async () => {
      await adapter.updateWalledGardenWebRule('*1', {
        action: 'allow',
        dstHost: 'app.tikwifi.com',
      });

      expect(executedCommands.length).toBe(1);
      expect(executedCommands[0].path).toBe('/ip/hotspot/walled-garden/set');
      expect(executedCommands[0].params?.numbers).toBe('*1');
      expect(executedCommands[0].params?.action).toBe('allow');

      await adapter.updateWalledGardenWebRule('*1', {
        action: 'deny',
        dstHost: 'malicious.com',
      });

      expect(executedCommands.length).toBe(2);
      expect(executedCommands[1].params?.action).toBe('deny');
    });
  });

  // =========================================================================
  // 2. SÉRIALISATION CORRECTE DE CHAQUE ACTION IP (accept, drop, reject)
  // =========================================================================
  describe('2. Sérialisation correcte de chaque action IP', () => {
    it('2.1. Sérialise action="accept", "drop", "reject" sur createWalledGardenIpRule (/add)', async () => {
      await adapter.createWalledGardenIpRule({
        action: 'accept',
        dstAddress: '10.0.0.10',
      });
      expect(executedCommands[0].params?.action).toBe('accept');

      await adapter.createWalledGardenIpRule({
        action: 'drop',
        dstAddress: '10.0.0.11',
      });
      expect(executedCommands[1].params?.action).toBe('drop');

      await adapter.createWalledGardenIpRule({
        action: 'reject',
        dstAddress: '10.0.0.12',
      });
      expect(executedCommands[2].params?.action).toBe('reject');
    });

    it('2.2. Sérialise action="accept", "drop", "reject" sur updateWalledGardenIpRule (/set)', async () => {
      await adapter.updateWalledGardenIpRule('*2', {
        action: 'accept',
        dstAddress: '10.0.0.10',
      });
      expect(executedCommands[0].params?.numbers).toBe('*2');
      expect(executedCommands[0].params?.action).toBe('accept');

      await adapter.updateWalledGardenIpRule('*2', {
        action: 'drop',
      });
      expect(executedCommands[1].params?.action).toBe('drop');

      await adapter.updateWalledGardenIpRule('*2', {
        action: 'reject',
      });
      expect(executedCommands[2].params?.action).toBe('reject');
    });
  });

  // =========================================================================
  // 3. REJET D'UNE ACTION INCONNUE INJECTÉE À L'EXÉCUTION
  // =========================================================================
  describe('3. Rejet d\'une action inconnue injectée à l\'exécution', () => {
    it('3.1. Web create : rejette action="drop", "permissive", "bypass" sans appeler le transport', async () => {
      await expect(
        adapter.createWalledGardenWebRule({
          action: 'drop' as any,
          dstHost: 'test.com',
        })
      ).rejects.toThrow(BadRequestError);

      await expect(
        adapter.createWalledGardenWebRule({
          action: 'permissive' as any,
          dstHost: 'test.com',
        })
      ).rejects.toThrow(BadRequestError);

      expect(executedCommands.length).toBe(0);
    });

    it('3.2. Web update : rejette action="reject" ou action arbitraire', async () => {
      await expect(
        adapter.updateWalledGardenWebRule('*1', {
          action: 'reject' as any,
        })
      ).rejects.toThrow(BadRequestError);

      expect(executedCommands.length).toBe(0);
    });

    it('3.3. IP create : rejette action="allow", "deny", "bypass" sans appeler le transport', async () => {
      await expect(
        adapter.createWalledGardenIpRule({
          action: 'allow' as any,
          dstAddress: '1.2.3.4',
        })
      ).rejects.toThrow(BadRequestError);

      await expect(
        adapter.createWalledGardenIpRule({
          action: 'deny' as any,
          dstAddress: '1.2.3.4',
        })
      ).rejects.toThrow(BadRequestError);

      expect(executedCommands.length).toBe(0);
    });

    it('3.4. IP update : rejette action non autorisée', async () => {
      await expect(
        adapter.updateWalledGardenIpRule('*2', {
          action: 'invalid_action' as any,
        })
      ).rejects.toThrow(BadRequestError);

      expect(executedCommands.length).toBe(0);
    });
  });

  // =========================================================================
  // 4. REJET D'UNE ACTION ABSENTE (AUCUN FAIL-OPEN)
  // =========================================================================
  describe('4. Rejet d\'une action absente', () => {
    it('4.1. Web create : rejette si action est undefined, null ou vide', async () => {
      await expect(
        adapter.createWalledGardenWebRule({
          dstHost: 'tikwifi.com',
        })
      ).rejects.toThrow(BadRequestError);

      await expect(
        adapter.createWalledGardenWebRule({
          action: null as any,
          dstHost: 'tikwifi.com',
        })
      ).rejects.toThrow(BadRequestError);

      await expect(
        adapter.createWalledGardenWebRule({
          action: '' as any,
          dstHost: 'tikwifi.com',
        })
      ).rejects.toThrow(BadRequestError);

      expect(executedCommands.length).toBe(0);
    });

    it('4.2. Web update : rejette si action est absente', async () => {
      await expect(
        adapter.updateWalledGardenWebRule('*1', {
          dstHost: 'tikwifi.com',
        })
      ).rejects.toThrow(BadRequestError);

      expect(executedCommands.length).toBe(0);
    });

    it('4.3. IP create : rejette si action est absente', async () => {
      await expect(
        adapter.createWalledGardenIpRule({
          dstAddress: '10.0.0.1',
        })
      ).rejects.toThrow(BadRequestError);

      expect(executedCommands.length).toBe(0);
    });

    it('4.4. IP update : rejette si action est absente', async () => {
      await expect(
        adapter.updateWalledGardenIpRule('*2', {
          dstAddress: '10.0.0.1',
        })
      ).rejects.toThrow(BadRequestError);

      expect(executedCommands.length).toBe(0);
    });
  });

  // =========================================================================
  // 5. ABSENCE DE CONVERSION SILENCIEUSE VERS ALLOW / ACCEPT (FAIL-CLOSED)
  // =========================================================================
  describe('5. Absence totale de conversion silencieuse vers allow / accept', () => {
    it('5.1. listWalledGardenWebRules : lève MikrotikInvalidResponseError si le routeur renvoie une action inconnue ou absente', async () => {
      mockSentences = [
        {
          replyType: '!re',
          attributes: {
            '.id': '*1',
            action: 'corrupted_action',
            'dst-host': 'test.com',
          },
        },
        { replyType: '!done', attributes: {} },
      ];

      await expect(adapter.listWalledGardenWebRules()).rejects.toThrow(MikrotikInvalidResponseError);
    });

    it('5.2. listWalledGardenWebRules : lève MikrotikInvalidResponseError si action est absente dans la réponse RouterOS', async () => {
      mockSentences = [
        {
          replyType: '!re',
          attributes: {
            '.id': '*1',
            'dst-host': 'test.com',
          },
        },
        { replyType: '!done', attributes: {} },
      ];

      await expect(adapter.listWalledGardenWebRules()).rejects.toThrow(MikrotikInvalidResponseError);
    });

    it('5.3. listWalledGardenIpRules : lève MikrotikInvalidResponseError si le routeur renvoie une action inattendue (ex: "allow")', async () => {
      mockSentences = [
        {
          replyType: '!re',
          attributes: {
            '.id': '*2',
            action: 'allow', // Action Web illégale sur la table IP !
            'dst-address': '10.0.0.1',
          },
        },
        { replyType: '!done', attributes: {} },
      ];

      await expect(adapter.listWalledGardenIpRules()).rejects.toThrow(MikrotikInvalidResponseError);
    });
  });

  // =========================================================================
  // 6. CONSERVATION DES COMPORTEMENTS NOMINAUX EXISTANTS
  // =========================================================================
  describe('6. Conservation des comportements nominaux avec MikrotikWalledGardenService', () => {
    it('6.1. MikrotikWalledGardenService transmet toujours une action explicite lors de ensureWebRule', async () => {
      const clientFactory = new InMemoryMikrotikClientFactory();
      const routerRepo = new InMemoryRouterRepository();

      const encryptedCreds = RouterCryptoUtil.encryptCredentials(
        { username: 'admin', password: 'secure_password' },
        MASTER_KEY_HEX
      );

      const router: RouterEntity = {
        id: ROUTER_ID,
        name: 'MikroTik Test Walled Garden B2',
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

      const service = new MikrotikWalledGardenService({
        routerRepo,
        clientFactory,
        masterKeyHexOverride: MASTER_KEY_HEX,
      });

      // Création nominale (action implicite dans le modèle métier -> explicite vers le client)
      const res = await service.ensureWebRule(ROUTER_ID, {
        targetKey: 'frontend',
        dstHost: 'app.tikwifi.com',
      });

      expect(res.status).toBe('created');
      expect(res.rule.action).toBe('allow');

      // Vérification que le simulateur a bien stocké l'action
      const sim = clientFactory.getOrCreateSimulator(ROUTER_ID, 'v7');
      const rules = await sim.listWalledGardenWebRules();
      expect(rules.length).toBe(1);
      expect(rules[0].action).toBe('allow');
    });

    it('6.2. MikrotikWalledGardenService transmet toujours une action explicite lors de ensureIpRule', async () => {
      const clientFactory = new InMemoryMikrotikClientFactory();
      const routerRepo = new InMemoryRouterRepository();

      const encryptedCreds = RouterCryptoUtil.encryptCredentials(
        { username: 'admin', password: 'secure_password' },
        MASTER_KEY_HEX
      );

      const router: RouterEntity = {
        id: ROUTER_ID,
        name: 'MikroTik Test Walled Garden B2',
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

      const service = new MikrotikWalledGardenService({
        routerRepo,
        clientFactory,
        masterKeyHexOverride: MASTER_KEY_HEX,
      });

      const res = await service.ensureIpRule(ROUTER_ID, {
        targetKey: 'backend',
        dstHost: 'api.tikwifi.com',
        action: 'accept',
      });

      expect(res.status).toBe('created');
      expect(res.rule.action).toBe('accept');

      const sim = clientFactory.getOrCreateSimulator(ROUTER_ID, 'v7');
      const rules = await sim.listWalledGardenIpRules();
      expect(rules.length).toBe(1);
      expect(rules[0].action).toBe('accept');
    });
  });
});
