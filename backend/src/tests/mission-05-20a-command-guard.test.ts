import { describe, it, expect, vi } from 'vitest';
import { GatewayCommandGuard, ALLOWED_COMMAND_RULES } from '../domain/utils/gateway-command-guard';
import { ForbiddenError, BadRequestError } from '../errors/AppError';
import { RouterCommandExecutor } from '../../../gateway-agent/src/router/router-command-executor';
import { RouterRegistry } from '../../../gateway-agent/src/router/router-registry';
import { LocalRouterManager } from '../../../gateway-agent/src/router/local-router-manager';
import { MemoryCredentialStore } from '../../../gateway-agent/src/auth/memory-credential.store';
import { IRouterOSBinaryTransport } from '../network/mikrotik/routeros-binary.adapter';

describe('MISSION 05.20-A & 05.20-A1 : Correction et Durcissement du GatewayCommandGuard', () => {
  // -------------------------------------------------------------------------
  // 1. CHEMINS DES PROFILS UTILISATEURS & REJET DES ANCIENS CHEMINS / SCRIPTS
  // -------------------------------------------------------------------------
  describe('1. Profils Utilisateurs Hotspot (/ip/hotspot/user/profile/*)', () => {
    it('1.1. Autorise les 4 opérations nominales sur les profils utilisateurs', () => {
      // Lecture
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/print', {
          '?name': 'tikwifi-1h',
          '.proplist': 'name,rate-limit,shared-users',
        })
      ).not.toThrow();

      // Création
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/add', {
          name: 'tikwifi-1h-100m',
          'rate-limit': '1024k/2048k',
          'shared-users': 1,
          'session-timeout': '1h',
        })
      ).not.toThrow();

      // Modification
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/set', {
          numbers: '*1',
          'rate-limit': '2048k/4096k',
          'shared-users': 2,
        })
      ).not.toThrow();

      // Suppression avec ID interne
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/remove', {
          numbers: '*1',
        })
      ).not.toThrow();
    });

    it('1.2. Rejette catégoriquement les anciens chemins erronés de profils', () => {
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/profile/add', {
          name: 'bad-profile',
          'rate-limit': '1M/1M',
        })
      ).toThrow(ForbiddenError);

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/profile/set', {
          numbers: 'default',
          'rate-limit': '1M/1M',
        })
      ).toThrow(ForbiddenError);

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/profile/remove', {
          numbers: 'default',
        })
      ).toThrow(ForbiddenError);
    });

    it('1.3. Conserve la lecture seule du profil serveur pour le répertoire HTML', () => {
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/profile/print', {
          '.proplist': 'name,html-directory',
        })
      ).not.toThrow();
    });

    it('1.4. (MISSION 05.20-A1) Rejette catégoriquement les scripts on-login et on-logout', () => {
      // Rejet sur /add
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/add', {
          name: 'profile-with-script',
          'on-login': ':log info "arbitrary script"',
        })
      ).toThrow(ForbiddenError);

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/add', {
          name: 'profile-with-script',
          'on-logout': ':log info "arbitrary script"',
        })
      ).toThrow(ForbiddenError);

      // Rejet sur /set
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/set', {
          numbers: '*1',
          'on-login': ':log info "injected script"',
        })
      ).toThrow(ForbiddenError);

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/set', {
          numbers: '*1',
          'on-logout': ':log info "injected script"',
        })
      ).toThrow(ForbiddenError);
    });
  });

  // -------------------------------------------------------------------------
  // 2. WALLED GARDEN WEB & IP
  // -------------------------------------------------------------------------
  describe('2. Administration Walled Garden Web et IP', () => {
    it('2.1. Autorise le cycle de vie Walled Garden Web (/ip/hotspot/walled-garden/*)', () => {
      // Lecture
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/print', {
          '?dst-host': '*.vercel.app',
          '.proplist': '.id,dst-host,action',
        })
      ).not.toThrow();

      // Ajout
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/add', {
          action: 'allow',
          'dst-host': '*.vercel.app',
          comment: 'tikwifi:wg:web:vercel',
        })
      ).not.toThrow();

      // Modification
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/set', {
          numbers: '*1',
          action: 'allow',
          'dst-host': '*.vercel.app',
          comment: 'tikwifi:wg:web:vercel:updated',
        })
      ).not.toThrow();

      // Suppression
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/remove', {
          numbers: '*1',
        })
      ).not.toThrow();
    });

    it('2.2. Autorise le cycle de vie Walled Garden IP (/ip/hotspot/walled-garden/ip/*)', () => {
      // Lecture
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/print', {
          '?comment': 'tikwifi:wg:ip:fly_api',
        })
      ).not.toThrow();

      // Ajout
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/add', {
          action: 'accept',
          'dst-host': 'tikwifi-backend.fly.dev',
          'dst-port': '443',
          comment: 'tikwifi:wg:ip:fly_api',
        })
      ).not.toThrow();

      // Modification
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/set', {
          '.id': '*3',
          action: 'accept',
          'dst-port': '443',
          comment: 'tikwifi:wg:ip:fly_api:mod',
        })
      ).not.toThrow();

      // Suppression
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/remove', {
          '.id': '*3',
        })
      ).not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 3. VALIDATION STRICTE DES IDENTIFIANTS CIBLES POUR /SET ET /REMOVE
  // -------------------------------------------------------------------------
  describe('3. Validation stricte des identifiants cibles (/set et /remove)', () => {
    it('3.1. Rejette /remove si aucun identifiant (numbers ou .id) n\'est fourni', () => {
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/remove')
      ).toThrow(BadRequestError);

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/remove', {})
      ).toThrow(BadRequestError);
    });

    it('3.2. Rejette /set si aucun identifiant n\'est fourni', () => {
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/set', {
          'rate-limit': '1M/1M',
        })
      ).toThrow(BadRequestError);
    });

    it('3.3. Rejette les identifiants vides ou composés d\'espaces', () => {
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/remove', {
          numbers: '',
        })
      ).toThrow(BadRequestError);

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/remove', {
          numbers: '   ',
        })
      ).toThrow(BadRequestError);
    });

    it('3.4. (MISSION 05.20-A1) Rejette les listes séparées par virgules pour /set et /remove', () => {
      // Rejet sur /remove
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/remove', {
          numbers: '0,1,2',
        })
      ).toThrow(BadRequestError);

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/remove', {
          numbers: '*1,*2',
        })
      ).toThrow(BadRequestError);

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/remove', {
          numbers: '1,2,3',
        })
      ).toThrow(BadRequestError);

      // Rejet sur /set
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/set', {
          numbers: '*1,*2',
          'rate-limit': '1M/1M',
        })
      ).toThrow(BadRequestError);
    });

    it('3.5. (MISSION 05.20-A1) Rejette les noms non résolus pour /remove (exige ID interne strict ou index)', () => {
      // Un nom de profil ou de commentaire arbitraire est interdit sur /remove
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/remove', {
          numbers: 'tikwifi-premium-plan',
        })
      ).toThrow(BadRequestError);

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/remove', {
          numbers: 'comment_tag',
        })
      ).toThrow(BadRequestError);

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/remove', {
          numbers: 'tikwifi:wg:ip:fly_api',
        })
      ).toThrow(BadRequestError);
    });

    it('3.6. Rejette les identifiants contenant des caractères d\'injection ou non conformes', () => {
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/remove', {
          numbers: '1; /system/reboot',
        })
      ).toThrow(BadRequestError);

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/remove', {
          numbers: '*1 | rm -rf',
        })
      ).toThrow(BadRequestError);

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/set', {
          numbers: 'user&admin',
          disabled: 'yes',
        })
      ).toThrow(BadRequestError);
    });

    it('3.7. Accepte un identifiant unique valide', () => {
      // ID interne strict avec astérisque pour /remove
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/remove', {
          numbers: '*1A',
        })
      ).not.toThrow();

      // Index numérique unique pour /remove
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/remove', {
          numbers: 0,
        })
      ).not.toThrow();

      // Utilisation via .id
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/remove', {
          '.id': '*4',
        })
      ).not.toThrow();

      // Identifiant nommé strict unique pour /set
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/set', {
          numbers: 'tikwifi-premium',
          'shared-users': 2,
        })
      ).not.toThrow();

      // ID interne pour /set
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/set', {
          '.id': '*2',
          action: 'accept',
        })
      ).not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 4. SÉPARATION DES FILTRES DE RECHERCHE ET PARAMÈTRES D'ÉCRITURE
  // -------------------------------------------------------------------------
  describe('4. Séparation stricte Filtres de Recherche vs Écriture', () => {
    it('4.1. Rejette les filtres de recherche (?) sur les commandes d\'écriture', () => {
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/add', {
          name: 'profile1',
          '?name': 'filter-attempt',
        })
      ).toThrow(ForbiddenError);

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/set', {
          numbers: '*1',
          '?dst-host': 'attack',
        })
      ).toThrow(ForbiddenError);
    });

    it('4.2. Rejette les paramètres d\'écriture sur les commandes /print', () => {
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/print', {
          'rate-limit': '1M/1M',
        })
      ).toThrow(ForbiddenError);

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/print', {
          action: 'allow',
        })
      ).toThrow(ForbiddenError);
    });

    it('4.3. Rejette .id ou numbers sur /add (réservés à /set et /remove)', () => {
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/add', {
          name: 'test',
          numbers: '*1',
        })
      ).toThrow(ForbiddenError);

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/add', {
          'dst-host': 'test.com',
          '.id': '*1',
        })
      ).toThrow(ForbiddenError);
    });
  });

  // -------------------------------------------------------------------------
  // 5. PROTECTION CONTRE LES COMMANDES SENSIBLES ET INJECTIONS
  // -------------------------------------------------------------------------
  describe('5. Protection des commandes sensibles & anti-injection', () => {
    it('5.1. Bloque toute commande système destructive', () => {
      expect(() => GatewayCommandGuard.validate('/system/reboot')).toThrow(ForbiddenError);
      expect(() => GatewayCommandGuard.validate('/system/reset-configuration')).toThrow(ForbiddenError);
      expect(() => GatewayCommandGuard.validate('/system/shutdown')).toThrow(ForbiddenError);
    });

    it('5.2. Bloque la gestion des utilisateurs RouterOS système', () => {
      expect(() => GatewayCommandGuard.validate('/user/add')).toThrow(ForbiddenError);
      expect(() => GatewayCommandGuard.validate('/user/set')).toThrow(ForbiddenError);
      expect(() => GatewayCommandGuard.validate('/user/remove')).toThrow(ForbiddenError);
      expect(() => GatewayCommandGuard.validate('/user/group/add')).toThrow(ForbiddenError);
    });

    it('5.3. Bloque les commandes réseau / pare-feu non autorisées', () => {
      expect(() => GatewayCommandGuard.validate('/ip/firewall/filter/add')).toThrow(ForbiddenError);
      expect(() => GatewayCommandGuard.validate('/ip/firewall/nat/add')).toThrow(ForbiddenError);
      expect(() => GatewayCommandGuard.validate('/tool/fetch')).toThrow(ForbiddenError);
      expect(() => GatewayCommandGuard.validate('/ip/route/add')).toThrow(ForbiddenError);
    });

    it('5.4. Bloque les tentatives d\'attaque par préfixe ou sous-chemins arbitraires', () => {
      expect(() => GatewayCommandGuard.validate('/system/resource/print/extra')).toThrow(ForbiddenError);
      expect(() => GatewayCommandGuard.validate('/system/resource/print;reboot')).toThrow(ForbiddenError);
      expect(() => GatewayCommandGuard.validate('/ip/hotspot/user/add/malicious')).toThrow(ForbiddenError);
    });

    it('5.5. Rejette les injections de sauts de ligne ou octets nuls dans les valeurs', () => {
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/profile/add', {
          name: "prof\n/system/reboot",
        })
      ).toThrow(BadRequestError);

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/add', {
          'dst-host': "host\r\nmalicious.com",
        })
      ).toThrow(BadRequestError);

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/add', {
          'dst-host': 'host\0null',
        })
      ).toThrow(BadRequestError);
    });

    it('5.6. Rejette les valeurs de paramètres anormalement longues (> 2048 caractères)', () => {
      const hugeString = 'a'.repeat(2049);
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/add', {
          comment: hugeString,
          'dst-host': 'test.com',
        })
      ).toThrow(BadRequestError);
    });
  });

  // -------------------------------------------------------------------------
  // 6. DOUBLE VALIDATION INDÉPENDANTE CÔTÉ AGENT (RouterCommandExecutor)
  // -------------------------------------------------------------------------
  describe('6. Validation côté Agent (RouterCommandExecutor)', () => {
    it('6.1. L\'agent rejette localement on-login et les listes sans toucher au transport', async () => {
      const registry = new RouterRegistry();
      registry.registerRouter({
        routerId: 'RTR-TEST-01',
        name: 'Test Router',
        host: '127.0.0.1',
        port: 8728,
        user: 'admin',
        credentialRef: 'router:RTR-TEST-01:password',
      });

      const fakeTransport: IRouterOSBinaryTransport = {
        connectAndAuthenticate: vi.fn(),
        executeCommand: vi.fn(),
        close: vi.fn(),
      };

      const manager = new LocalRouterManager(
        registry,
        new MemoryCredentialStore(),
        () => fakeTransport
      );

      const executor = new RouterCommandExecutor(registry, manager);

      // 1. Commande avec on-login rejetée par l'agent local
      const scriptResult = await executor.execute({
        routerId: 'RTR-TEST-01',
        commandPath: '/ip/hotspot/user/profile/add',
        params: {
          name: 'test-profile',
          'on-login': ':log info "injected"',
        },
      });

      expect(scriptResult.success).toBe(false);
      expect(scriptResult.errorCode).toBe('COMMAND_REJECTED');
      expect(scriptResult.errorMessage).toContain('on-login');
      expect(fakeTransport.executeCommand).not.toHaveBeenCalled();

      // 2. Commande avec liste séparée par virgule rejetée par l'agent local
      const listResult = await executor.execute({
        routerId: 'RTR-TEST-01',
        commandPath: '/ip/hotspot/user/remove',
        params: {
          numbers: '0,1,2',
        },
      });

      expect(listResult.success).toBe(false);
      expect(listResult.errorCode).toBe('COMMAND_REJECTED');
      expect(listResult.errorMessage).toContain('Opération multiple interdite');
      expect(fakeTransport.executeCommand).not.toHaveBeenCalled();

      // 3. /remove avec nom non résolu rejeté par l'agent local
      const unresolvedResult = await executor.execute({
        routerId: 'RTR-TEST-01',
        commandPath: '/ip/hotspot/user/profile/remove',
        params: {
          numbers: 'tikwifi-unresolved-name',
        },
      });

      expect(unresolvedResult.success).toBe(false);
      expect(unresolvedResult.errorCode).toBe('COMMAND_REJECTED');
      expect(unresolvedResult.errorMessage).toContain('Identifiant cible non résolu');
      expect(fakeTransport.executeCommand).not.toHaveBeenCalled();
    });

    it('6.2. L\'agent transmet avec succès les commandes autorisées durcies avec un identifiant unique', async () => {
      const registry = new RouterRegistry();
      registry.registerRouter({
        routerId: 'RTR-TEST-02',
        name: 'Test Router 2',
        host: '127.0.0.1',
        port: 8728,
        user: 'admin',
        credentialRef: 'router:RTR-TEST-02:password',
      });

      const fakeTransport: IRouterOSBinaryTransport = {
        connectAndAuthenticate: vi.fn().mockResolvedValue(undefined),
        executeCommand: vi.fn().mockResolvedValue([
          { replyType: '!done', attributes: {} },
        ]),
        close: vi.fn().mockResolvedValue(undefined),
      };

      const manager = new LocalRouterManager(
        registry,
        new MemoryCredentialStore(),
        () => fakeTransport
      );

      const executor = new RouterCommandExecutor(registry, manager);

      // Exécution autorisée de suppression avec ID interne unique résolu (*1)
      const validResult = await executor.execute({
        routerId: 'RTR-TEST-02',
        commandPath: '/ip/hotspot/user/profile/remove',
        params: {
          numbers: '*1',
        },
      });

      expect(validResult.success).toBe(true);
      expect(fakeTransport.executeCommand).toHaveBeenCalledWith(
        '/ip/hotspot/user/profile/remove',
        {
          numbers: '*1',
        }
      );
    });
  });

  // -------------------------------------------------------------------------
  // 7. NON-RÉGRESSION SUR LES COMMANDES EXISTANTES
  // -------------------------------------------------------------------------
  describe('7. Non-régression sur les commandes existantes', () => {
    it('7.1. Valide l\'ensemble des commandes de diagnostic physique de la mission 05.19-I', () => {
      expect(GatewayCommandGuard.isAllowed('/system/resource/print')).toBe(true);
      expect(GatewayCommandGuard.isAllowed('/system/identity/print')).toBe(true);
      expect(GatewayCommandGuard.isAllowed('/system/routerboard/print')).toBe(true);
      expect(GatewayCommandGuard.isAllowed('/interface/print')).toBe(true);

      expect(() => GatewayCommandGuard.validate('/system/resource/print')).not.toThrow();
      expect(() => GatewayCommandGuard.validate('/system/identity/print')).not.toThrow();
      expect(() => GatewayCommandGuard.validate('/system/routerboard/print')).not.toThrow();
      expect(() =>
        GatewayCommandGuard.validate('/interface/print', {
          '.proplist': 'name,type,mac-address',
          '?type': 'ether',
        })
      ).not.toThrow();
    });

    it('7.2. Valide les opérations sur les utilisateurs et sessions hotspot avec identifiant unique', () => {
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/print', {
          '?name': 'client1',
          '?profile': 'default',
        })
      ).not.toThrow();

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/add', {
          name: 'client1',
          password: 'pwd',
          profile: 'tikwifi-1h',
          'limit-uptime': '1h',
        })
      ).not.toThrow();

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/user/remove', {
          numbers: '*1',
        })
      ).not.toThrow();

      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/active/print', {
          '.proplist': 'user,address,uptime',
        })
      ).not.toThrow();
    });
  });
});
