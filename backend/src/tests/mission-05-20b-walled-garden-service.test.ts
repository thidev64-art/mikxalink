import { describe, it, expect, beforeEach } from 'vitest';
import {
  MikrotikWalledGardenService,
  DesiredWalledGardenWebRule,
  DesiredWalledGardenIpRule,
} from '../services/mikrotik-walled-garden.service';
import { InMemoryMikrotikSimulator } from '../network/mikrotik/in-memory-mikrotik.simulator';
import { InMemoryMikrotikClientFactory } from '../network/mikrotik/in-memory-mikrotik.simulator';
import { InMemoryRouterRepository } from './mocks/in-memory-repositories';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { GatewayCommandGuard } from '../domain/utils/gateway-command-guard';
import {
  BadRequestError,
  ConflictError,
  ServiceUnavailableError,
} from '../errors/AppError';
import { RouterEntity } from '../domain/types';

describe('MISSION 05.20-B : Service de gestion du MikroTik Walled Garden', () => {
  const MASTER_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const ROUTER_ID = 'RTR-TEST-WG-01';

  let routerRepo: InMemoryRouterRepository;
  let clientFactory: InMemoryMikrotikClientFactory;
  let simulator: InMemoryMikrotikSimulator;
  let service: MikrotikWalledGardenService;

  beforeEach(async () => {
    routerRepo = new InMemoryRouterRepository();
    clientFactory = new InMemoryMikrotikClientFactory();

    simulator = clientFactory.getOrCreateSimulator(ROUTER_ID, 'v7');

    const encryptedCreds = RouterCryptoUtil.encryptCredentials(
      { username: 'admin', password: 'secure_password' },
      MASTER_KEY_HEX
    );

    const router: RouterEntity = {
      id: ROUTER_ID,
      name: 'MikroTik Test Walled Garden',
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

  // -------------------------------------------------------------------------
  // 1. LECTURE DES RÈGLES WEB & IP
  // -------------------------------------------------------------------------
  describe('1. Lecture des règles Walled Garden', () => {
    it('1.1. Lit les règles Web et distingue les règles TikWiFi des règles tierces', async () => {
      // Pré-création d'une règle tierce (opérateur) et d'une règle TikWiFi
      await simulator.createWalledGardenWebRule({
        action: 'allow',
        dstHost: 'operator-portal.local',
        comment: 'Manual admin rule',
      });

      await simulator.createWalledGardenWebRule({
        action: 'allow',
        dstHost: 'frontend-preview.vercel.app',
        comment: service.buildComment('web', 'frontend'),
      });

      const result = await service.listRules(ROUTER_ID);

      expect(result.routerId).toBe(ROUTER_ID);
      expect(result.webRules.length).toBe(2);

      const thirdParty = result.webRules.find((r) => r.dstHost === 'operator-portal.local');
      expect(thirdParty).toBeDefined();
      expect(thirdParty?.isTikWiFiOwned).toBe(false);
      expect(thirdParty?.targetKey).toBeNull();

      const owned = result.webRules.find((r) => r.dstHost === 'frontend-preview.vercel.app');
      expect(owned).toBeDefined();
      expect(owned?.isTikWiFiOwned).toBe(true);
      expect(owned?.targetKey).toBe('frontend');
      expect(owned?.isAmbiguous).toBe(false);
    });

    it('1.2. Lit les règles IP et identifie correctement les propriétés', async () => {
      await simulator.createWalledGardenIpRule({
        action: 'accept',
        dstHost: 'tikwifi-backend.fly.dev',
        dstPort: '443',
        protocol: 'tcp',
        comment: service.buildComment('ip', 'backend'),
      });

      const result = await service.listRules(ROUTER_ID);
      expect(result.ipRules.length).toBe(1);

      const ipRule = result.ipRules[0];
      expect(ipRule.isTikWiFiOwned).toBe(true);
      expect(ipRule.targetKey).toBe('backend');
      expect(ipRule.dstPort).toBe('443');
      expect(ipRule.protocol).toBe('tcp');
    });
  });

  // -------------------------------------------------------------------------
  // 2. AJOUT IDEMPOTENT (WEB & IP) & ABSENCE DE DOUBLONS
  // -------------------------------------------------------------------------
  describe('2. Ajout idempotent de règles Walled Garden', () => {
    it('2.1. Ajoute une règle Web avec succès et post-vérification', async () => {
      const desired: DesiredWalledGardenWebRule = {
        targetKey: 'frontend',
        dstHost: 'frontend-prod.vercel.app',
        dstPort: 80,
      };

      const result = await service.ensureWebRule(ROUTER_ID, desired);

      expect(result.status).toBe('created');
      expect(result.writePerformed).toBe(true);
      expect(result.rule.dstHost).toBe('frontend-prod.vercel.app');
      expect(result.rule.comment).toBe(service.buildComment('web', 'frontend'));

      // Vérification réelle dans le simulateur
      const rules = await simulator.listWalledGardenWebRules();
      expect(rules.length).toBe(1);
      expect(rules[0].dstHost).toBe('frontend-prod.vercel.app');
    });

    it('2.2. Ajoute une règle IP avec succès et post-vérification', async () => {
      const desired: DesiredWalledGardenIpRule = {
        targetKey: 'backend',
        dstHost: 'tikwifi-backend.fly.dev',
        dstPort: 443,
        protocol: 'tcp',
      };

      const result = await service.ensureIpRule(ROUTER_ID, desired);

      expect(result.status).toBe('created');
      expect(result.writePerformed).toBe(true);
      expect(result.rule.dstHost).toBe('tikwifi-backend.fly.dev');
      expect(result.rule.dstPort).toBe('443');

      const rules = await simulator.listWalledGardenIpRules();
      expect(rules.length).toBe(1);
    });

    it('2.3. Absence de doublon après deux appels identiques (No-Op)', async () => {
      const desired: DesiredWalledGardenWebRule = {
        targetKey: 'frontend',
        dstHost: 'frontend-prod.vercel.app',
      };

      // 1er appel -> création
      const first = await service.ensureWebRule(ROUTER_ID, desired);
      expect(first.status).toBe('created');
      expect(first.writePerformed).toBe(true);

      // 2e appel identique -> No-Op (already_exists)
      const second = await service.ensureWebRule(ROUTER_ID, desired);
      expect(second.status).toBe('already_exists');
      expect(second.writePerformed).toBe(false);
      expect(second.rule.id).toBe(first.rule.id);

      // Confirmation qu'une seule et unique règle existe sur le routeur
      const allRules = await simulator.listWalledGardenWebRules();
      expect(allRules.length).toBe(1);
    });
  });

  // -------------------------------------------------------------------------
  // 3. MODIFICATION CIBLÉE SUR .id RÉSOLU
  // -------------------------------------------------------------------------
  describe('3. Modification de règle TikWiFi existante', () => {
    it('3.1. Met à jour une règle existante si les paramètres diffèrent', async () => {
      // Règle initiale
      await service.ensureWebRule(ROUTER_ID, {
        targetKey: 'frontend',
        dstHost: 'old-url.vercel.app',
      });

      // Modification de l'hôte désiré pour la même clé TikWiFi
      const updateResult = await service.ensureWebRule(ROUTER_ID, {
        targetKey: 'frontend',
        dstHost: 'new-url.vercel.app',
      });

      expect(updateResult.status).toBe('updated');
      expect(updateResult.writePerformed).toBe(true);
      expect(updateResult.rule.dstHost).toBe('new-url.vercel.app');

      // Vérification qu'il n'y a toujours qu'une seule règle modifiée
      const rules = await simulator.listWalledGardenWebRules();
      expect(rules.length).toBe(1);
      expect(rules[0].dstHost).toBe('new-url.vercel.app');
    });

    it('3.2. Met à jour une règle IP existante si le port ou protocole change', async () => {
      await service.ensureIpRule(ROUTER_ID, {
        targetKey: 'backend',
        dstHost: 'tikwifi-backend.fly.dev',
        dstPort: 8080,
      });

      const updateResult = await service.ensureIpRule(ROUTER_ID, {
        targetKey: 'backend',
        dstHost: 'tikwifi-backend.fly.dev',
        dstPort: 443,
        protocol: 'tcp',
      });

      expect(updateResult.status).toBe('updated');
      expect(updateResult.rule.dstPort).toBe('443');
      expect(updateResult.rule.protocol).toBe('tcp');
    });
  });

  // -------------------------------------------------------------------------
  // 4. PROTECTION DES RÈGLES TIERCES & AMBIGUÏTÉS
  // -------------------------------------------------------------------------
  describe('4. Protection des règles tierces et gestion des ambiguïtés', () => {
    it('4.1. Ne modifie JAMAIS une règle tierce préexistante', async () => {
      // L'administrateur a créé manuellement une règle sans commentaire TikWiFi
      const thirdPartyRule = await simulator.createWalledGardenWebRule({
        action: 'allow',
        dstHost: 'frontend-prod.vercel.app',
        comment: 'Created by network admin manually',
      });

      const result = await service.ensureWebRule(ROUTER_ID, {
        targetKey: 'frontend',
        dstHost: 'frontend-prod.vercel.app',
      });

      // Le service détecte que l'hôte est déjà autorisé par le tiers et ne le touche pas
      expect(result.status).toBe('already_exists');
      expect(result.writePerformed).toBe(false);
      expect(result.note).toContain('règle tierce préexistante');

      // La règle tierce reste 100% intacte avec son commentaire original
      const current = await simulator.listWalledGardenWebRules();
      expect(current.length).toBe(1);
      expect(current[0].id).toBe(thirdPartyRule.id);
      expect(current[0].comment).toBe('Created by network admin manually');
    });

    it('4.2. Refuse toute modification en cas de collision avec une règle tierce restrictive', async () => {
      await simulator.createWalledGardenWebRule({
        action: 'deny',
        dstHost: 'frontend-blocked.vercel.app',
        comment: 'Third party deny rule',
      });

      await expect(
        service.ensureWebRule(ROUTER_ID, {
          targetKey: 'frontend',
          dstHost: 'frontend-blocked.vercel.app',
        })
      ).rejects.toThrow(ConflictError);
    });

    it('4.3. Rejette toute opération si plusieurs règles possèdent le même commentaire TikWiFi (Ambiguïté)', async () => {
      // Simulation d'une incohérence antérieure : 2 règles avec le même commentaire TikWiFi
      await simulator.createWalledGardenWebRule({
        action: 'allow',
        dstHost: 'url1.vercel.app',
        comment: service.buildComment('web', 'frontend'),
      });
      await simulator.createWalledGardenWebRule({
        action: 'allow',
        dstHost: 'url2.vercel.app',
        comment: service.buildComment('web', 'frontend'),
      });

      // ensureWebRule doit refuser d'écrire à l'aveugle
      await expect(
        service.ensureWebRule(ROUTER_ID, {
          targetKey: 'frontend',
          dstHost: 'url3.vercel.app',
        })
      ).rejects.toThrow(ConflictError);

      // removeOwnedRule doit également refuser de supprimer en cas d'ambiguïté
      await expect(
        service.removeOwnedRule(ROUTER_ID, 'frontend', 'web')
      ).rejects.toThrow(ConflictError);
    });

    it('4.4. Refuse les clés de cible non autorisées / non répertoriées', async () => {
      await expect(
        service.ensureWebRule(ROUTER_ID, {
          targetKey: 'malicious_target',
          dstHost: 'attack.com',
        })
      ).rejects.toThrow(BadRequestError);

      await expect(
        service.removeOwnedRule(ROUTER_ID, 'malicious_target', 'web')
      ).rejects.toThrow(BadRequestError);
    });
  });

  // -------------------------------------------------------------------------
  // 5. SUPPRESSION CONTRÔLÉE AVEC RÉSOLUTION DU .id
  // -------------------------------------------------------------------------
  describe('5. Suppression contrôlée de règles TikWiFi', () => {
    it('5.1. Supprime une règle TikWiFi possédée et confirme sa disparition', async () => {
      // Création initiale
      await service.ensureWebRule(ROUTER_ID, {
        targetKey: 'frontend',
        dstHost: 'frontend.vercel.app',
      });

      // Suppression
      const removeResult = await service.removeOwnedRule(ROUTER_ID, 'frontend', 'web');
      expect(removeResult.status).toBe('removed');
      expect(removeResult.deleted).toBe(true);
      expect(removeResult.writePerformed).toBe(true);

      // Relecture : table vide
      const rules = await simulator.listWalledGardenWebRules();
      expect(rules.length).toBe(0);
    });

    it('5.2. Retourne not_found sans erreur si la règle à supprimer n\'existe pas (No-Op)', async () => {
      const removeResult = await service.removeOwnedRule(ROUTER_ID, 'frontend', 'web');
      expect(removeResult.status).toBe('not_found');
      expect(removeResult.deleted).toBe(false);
      expect(removeResult.writePerformed).toBe(false);
    });

    it('5.3. Ne supprime JAMAIS une règle tierce sans commentaire TikWiFi', async () => {
      // Création d'une règle tierce avec le même hôte que frontend
      await simulator.createWalledGardenWebRule({
        action: 'allow',
        dstHost: 'frontend.vercel.app',
        comment: 'Third party admin',
      });

      // Tentative de suppression de la clé 'frontend' par TikWiFi
      const removeResult = await service.removeOwnedRule(ROUTER_ID, 'frontend', 'web');

      // Le service constate qu'aucune règle TikWiFi n'existe pour 'frontend'
      expect(removeResult.status).toBe('not_found');

      // La règle tierce est préservée intacte
      const rules = await simulator.listWalledGardenWebRules();
      expect(rules.length).toBe(1);
      expect(rules[0].comment).toBe('Third party admin');
    });
  });

  // -------------------------------------------------------------------------
  // 6. VÉRIFICATION D'ÉTAT (verifyRule)
  // -------------------------------------------------------------------------
  describe('6. Vérification d\'état Walled Garden', () => {
    it('6.1. Confirme la présence et la conformité d\'une règle', async () => {
      await service.ensureWebRule(ROUTER_ID, {
        targetKey: 'frontend',
        dstHost: 'app.tikwifi.com',
        dstPort: 80,
      });

      const verification = await service.verifyRule(ROUTER_ID, {
        type: 'web',
        targetKey: 'frontend',
        expectedDstHost: 'app.tikwifi.com',
        expectedDstPort: 80,
      });

      expect(verification.exists).toBe(true);
      expect(verification.matches).toBe(true);
      expect(verification.isOwnedByTikWiFi).toBe(true);
      expect(verification.differences.length).toBe(0);
    });

    it('6.2. Détecte les divergences si un paramètre diffère de l\'attendu', async () => {
      await service.ensureWebRule(ROUTER_ID, {
        targetKey: 'frontend',
        dstHost: 'app.tikwifi.com',
      });

      const verification = await service.verifyRule(ROUTER_ID, {
        type: 'web',
        targetKey: 'frontend',
        expectedDstHost: 'other.tikwifi.com',
      });

      expect(verification.exists).toBe(true);
      expect(verification.matches).toBe(false);
      expect(verification.differences.length).toBeGreaterThan(0);
      expect(verification.differences[0]).toContain('dstHost mismatch');
    });
  });

  // -------------------------------------------------------------------------
  // 7. RÉSILIENCE, ERREURS RÉSEAU & RÉCONCILIATION
  // -------------------------------------------------------------------------
  describe('7. Résilience, déconnexion et réconciliation', () => {
    it('7.1. Gère une déconnexion / panne routeur proprement', async () => {
      simulator.setFailureMode('unreachable');

      await expect(
        service.ensureWebRule(ROUTER_ID, {
          targetKey: 'frontend',
          dstHost: 'app.tikwifi.com',
        })
      ).rejects.toThrow(ServiceUnavailableError);
    });

    it('7.2. Réconciliation sans duplication après une opération interrompue', async () => {
      // Étape 1 : Création réussie
      await service.ensureWebRule(ROUTER_ID, {
        targetKey: 'frontend',
        dstHost: 'app.tikwifi.com',
      });

      // Étape 2 : Simulation d'une panne temporaire
      simulator.setFailureMode('timeout');
      await expect(service.listRules(ROUTER_ID)).rejects.toThrow(ServiceUnavailableError);

      // Étape 3 : Rétablissement du réseau et nouvel appel de réconciliation
      simulator.setFailureMode('none');
      const reconcileResult = await service.ensureWebRule(ROUTER_ID, {
        targetKey: 'frontend',
        dstHost: 'app.tikwifi.com',
      });

      // Reconnue comme déjà présente sans aucun doublon
      expect(reconcileResult.status).toBe('already_exists');
      expect(reconcileResult.writePerformed).toBe(false);

      const rules = await simulator.listWalledGardenWebRules();
      expect(rules.length).toBe(1);
    });
  });

  // -------------------------------------------------------------------------
  // 8. COMPATIBILITÉ DES PARAMÈTRES AVEC GATEWAY COMMAND GUARD
  // -------------------------------------------------------------------------
  describe('8. Compatibilité stricte avec GatewayCommandGuard', () => {
    it('8.1. Vérifie que toutes les commandes générées pour le Walled Garden Web passent le Guard', () => {
      // Lecture
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/print', {
          '.proplist': '.id,dst-host,dst-port,path,action,comment,disabled',
          '?comment': 'tikwifi:wg:web:frontend',
        })
      ).not.toThrow();

      // Ajout
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/add', {
          action: 'allow',
          'dst-host': 'frontend-app.vercel.app',
          'dst-port': '80',
          comment: 'tikwifi:wg:web:frontend',
          disabled: 'no',
        })
      ).not.toThrow();

      // Modification
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/set', {
          numbers: '*1',
          action: 'allow',
          'dst-host': 'frontend-app.vercel.app',
          comment: 'tikwifi:wg:web:frontend',
        })
      ).not.toThrow();

      // Suppression
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/remove', {
          numbers: '*1',
        })
      ).not.toThrow();
    });

    it('8.2. Vérifie que toutes les commandes générées pour le Walled Garden IP passent le Guard', () => {
      // Lecture
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/print', {
          '.proplist': '.id,dst-host,dst-address,dst-port,protocol,server,action,comment,disabled',
          '?comment': 'tikwifi:wg:ip:backend',
        })
      ).not.toThrow();

      // Ajout
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/add', {
          action: 'accept',
          'dst-host': 'tikwifi-backend.fly.dev',
          'dst-port': '443',
          protocol: 'tcp',
          comment: 'tikwifi:wg:ip:backend',
          disabled: 'no',
        })
      ).not.toThrow();

      // Modification
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/set', {
          numbers: '*2',
          action: 'accept',
          'dst-port': '443',
          protocol: 'tcp',
          comment: 'tikwifi:wg:ip:backend',
        })
      ).not.toThrow();

      // Suppression
      expect(() =>
        GatewayCommandGuard.validate('/ip/hotspot/walled-garden/ip/remove', {
          numbers: '*2',
        })
      ).not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // 8. RÉGRESSION LECTURES SÉQUENTIELLES WALLED GARDEN (MISSION 05.23-B)
  // -------------------------------------------------------------------------
  describe('8. Régression lectures séquentielles Walled Garden (Mission 05.23-B)', () => {
    it('8.1. Séquentialise listWalledGardenWebRules puis listWalledGardenIpRules sans concurrence sur le client', async () => {
      await simulator.createWalledGardenWebRule({
        action: 'allow',
        dstHost: 'frontend-preview.vercel.app',
        comment: service.buildComment('web', 'frontend'),
      });
      await simulator.createWalledGardenIpRule({
        action: 'accept',
        dstHost: 'backend-api.fly.dev',
        dstPort: '443',
        protocol: 'tcp',
        comment: service.buildComment('ip', 'backend'),
      });

      let inFlight = 0;
      let maxConcurrent = 0;
      const callOrder: string[] = [];

      const origWeb = simulator.listWalledGardenWebRules.bind(simulator);
      const origIp = simulator.listWalledGardenIpRules.bind(simulator);

      simulator.listWalledGardenWebRules = async () => {
        inFlight++;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        callOrder.push('web:start');
        await new Promise((r) => setTimeout(r, 15));
        const res = await origWeb();
        callOrder.push('web:end');
        inFlight--;
        return res;
      };

      simulator.listWalledGardenIpRules = async () => {
        inFlight++;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        callOrder.push('ip:start');
        await new Promise((r) => setTimeout(r, 15));
        const res = await origIp();
        callOrder.push('ip:end');
        inFlight--;
        return res;
      };

      const result = await service.listRules(ROUTER_ID);

      expect(maxConcurrent).toBe(1);
      expect(callOrder).toEqual(['web:start', 'web:end', 'ip:start', 'ip:end']);
      expect(result.webRules).toHaveLength(1);
      expect(result.ipRules).toHaveLength(1);
    });
  });

  it('Session partagée : withRouterClient réutilise le client fourni au lieu d\'en créer un par appel', async () => {
    let created = 0;
    const originalCreate = clientFactory.createClient.bind(clientFactory);
    (clientFactory as any).createClient = (cfg: any) => {
      created++;
      return originalCreate(cfg);
    };
    const shared = originalCreate({ routerId: ROUTER_ID } as any);

    await service.withRouterClient(ROUTER_ID, shared, async () => {
      await service.listRules(ROUTER_ID);
      await service.listRules(ROUTER_ID);
    });
    expect(created).toBe(0);

    // Hors de withRouterClient : comportement normal (un client par appel)
    await service.listRules(ROUTER_ID);
    expect(created).toBe(1);
  });
});
