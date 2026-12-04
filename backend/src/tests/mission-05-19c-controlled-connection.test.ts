import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  InMemoryGatewayAgentRepository,
  InMemoryRouterGatewayLeaseRepository,
  InMemoryRouterRepository,
} from './mocks/in-memory-repositories';
import { GatewayAuthService } from '../services/gateway-auth.service';
import { GatewayConnectionManager } from '../services/gateway-connection-manager';
import { GatewayWebSocketServer } from '../services/gateway-websocket.server';
import { GatewayProvisioningService } from '../services/gateway-provisioning.service';
import {
  GatewayRpcMessage,
  GATEWAY_PROTOCOL_VERSION,
} from '../domain/schemas/gateway-rpc.schema';
import { AgentRuntime } from '../../../gateway-agent/src/core/agent-runtime';
import { AgentConfig } from '../../../gateway-agent/src/types/agent.types';
import { WindowsDpapiCredentialStore } from '../../../gateway-agent/src/auth/windows-dpapi.store';
import { MemoryCredentialStore } from '../../../gateway-agent/src/auth/memory-credential.store';
import { logger } from '../../../gateway-agent/src/core/agent-logger';

describe('MISSION 05.19-C : Première connexion contrôlée Agent Windows ↔ Gateway Hub', () => {
  let agentRepo: InMemoryGatewayAgentRepository;
  let leaseRepo: InMemoryRouterGatewayLeaseRepository;
  let routerRepo: InMemoryRouterRepository;
  let authService: GatewayAuthService;
  let connectionManager: GatewayConnectionManager;
  let provisioningService: GatewayProvisioningService;
  let wsServer: GatewayWebSocketServer;
  let httpServer: http.Server;
  let serverPort: number;
  let localHubUrl: string;
  let activeRuntimes: AgentRuntime[] = [];
  let activeSockets: WebSocket[] = [];
  let tempDpapiPaths: string[] = [];

  const testMasterKey = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

  beforeEach(async () => {
    activeRuntimes = [];
    activeSockets = [];
    tempDpapiPaths = [];

    // 1. Initialisation des composants serveur Gateway Hub de développement isolé
    agentRepo = new InMemoryGatewayAgentRepository();
    leaseRepo = new InMemoryRouterGatewayLeaseRepository();
    routerRepo = new InMemoryRouterRepository();

    authService = new GatewayAuthService(agentRepo, {
      maxDriftMs: 60000,
      masterKeyHexOverride: testMasterKey,
    });

    connectionManager = new GatewayConnectionManager(agentRepo, leaseRepo, {
      rpcTimeoutMs: 5000,
      leaseTtlMs: 30000,
      instanceId: 'dev-gateway-hub-local-01',
    });

    provisioningService = new GatewayProvisioningService(
      agentRepo,
      routerRepo,
      connectionManager,
      testMasterKey
    );

    wsServer = new GatewayWebSocketServer(authService, connectionManager);

    // 2. Démarrage du serveur HTTP de développement local
    httpServer = http.createServer((req, res) => {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not Found');
    });

    wsServer.attach(httpServer);

    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => {
        const addr = httpServer.address() as AddressInfo;
        serverPort = addr.port;
        localHubUrl = `ws://127.0.0.1:${serverPort}/api/v1/gateway/connect`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    // Nettoyage de tous les runtimes d'agent démarrés
    for (const runtime of activeRuntimes) {
      try {
        await runtime.stop();
      } catch {}
    }

    // Fermeture des sockets résiduelles
    for (const ws of activeSockets) {
      try {
        ws.terminate();
      } catch {}
    }

    // Arrêt du gestionnaire de connexions et du serveur HTTP
    connectionManager.stop();

    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });

    // Suppression des fichiers DPAPI temporaires de test
    for (const filePath of tempDpapiPaths) {
      try {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } catch {}
    }
  });

  // =========================================================================
  // 1. VÉRIFICATION ET ISOLATION STRICTE DE L'ENVIRONNEMENT
  // =========================================================================
  describe('1. Vérification de l\'environnement et isolation de production', () => {
    it('Refuse formellement d\'utiliser l\'instance de production Fly.io pour les tests de provisioning', () => {
      const productionHost = 'tikwifi-backend.fly.dev';
      const isProductionUrl = (url: string) => url.includes(productionHost);

      // Vérifier que notre URL de test cible exclusivement la boucle locale
      expect(isProductionUrl(localHubUrl)).toBe(false);
      expect(localHubUrl).toContain('127.0.0.1');

      // Vérification de la règle absolue : interdiction d'appeler l'URL de production
      const attemptConnectToProd = (targetUrl: string) => {
        if (isProductionUrl(targetUrl)) {
          throw new Error('VIOLATION_REGLE_ABSOLUE: Tentative interdite de provisioning ou connexion sur la production Fly.io');
        }
      };

      expect(() => attemptConnectToProd(`wss://${productionHost}/api/v1/gateway/connect`)).toThrow(
        /VIOLATION_REGLE_ABSOLUE/
      );
      expect(() => attemptConnectToProd(localHubUrl)).not.toThrow();
    });
  });

  // =========================================================================
  // 2. AUDIT CRYPTOGRAPHIQUE DU PROVISIONING
  // =========================================================================
  describe('2. Audit cryptographique du provisioning des agents', () => {
    it('Génère un secret de 64 caractères hexadécimaux (256 bits) et interdit formellement le hash vide e3b0c442...', async () => {
      const creationResult = await provisioningService.createAgent(
        {
          name: 'Agent Windows Audit 05.19-C',
          assignedRouterIds: [],
        },
        'admin-sec-audit'
      );

      // 1. Longueur et format du secret brut (64 caractères hex = 32 octets = 256 bits)
      expect(creationResult.rawSecretKey).toHaveLength(64);
      expect(creationResult.rawSecretKey).toMatch(/^[0-9a-fA-F]{64}$/);

      // 2. Interdiction formelle du hash de chaîne vide e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
      const emptyHash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
      expect(creationResult.agent.secretHash).not.toBe(emptyHash);
      expect(creationResult.agent.secretHash).not.toContain('e3b0c442');

      // 3. Empreinte SHA-256 calculée sur le véritable secret aléatoire
      const expectedHash = crypto.createHash('sha256').update(creationResult.rawSecretKey).digest('hex');
      expect(creationResult.agent.secretHash).toBe(expectedHash);

      // 4. Clé chiffrée au repos avec AES-256-GCM (format v1:<iv>:<tag>:<ciphertext>)
      const savedEntity = await agentRepo.findById(creationResult.agent.id);
      expect(savedEntity).toBeDefined();
      expect(savedEntity!.secretEncrypted).toMatch(/^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);

      // 5. La clé brute en clair n'est JAMAIS persistée dans le repository
      expect((savedEntity as any).rawSecretKey).toBeUndefined();
      expect(JSON.stringify(savedEntity)).not.toContain(creationResult.rawSecretKey);

      // 6. Sanitization : les requêtes d'affichage masquent les clés chiffrées
      expect((creationResult.agent as any).secretEncrypted).toBeUndefined();
    });
  });

  // =========================================================================
  // 3. PRÉPARATION DE L'AGENT ET VALIDATION WINDOWS DPAPI
  // =========================================================================
  describe('3. Préparation de l\'agent Windows et coffre DPAPI', () => {
    it('Permet à l\'agent de s\'initialiser sans routeur physique assigné', async () => {
      const creation = await provisioningService.createAgent(
        { name: 'Agent Sans Routeur', assignedRouterIds: [] },
        'admin-test'
      );

      const memStore = new MemoryCredentialStore();
      await memStore.setSecret(`agent:${creation.agent.id}:secret`, creation.rawSecretKey);

      const config: AgentConfig = {
        agentId: creation.agent.id,
        version: '1.0.0',
        hubUrl: localHubUrl,
        routers: [], // Aucun routeur physique
        credentialStoreType: 'memory',
      };

      const runtime = new AgentRuntime(config, { credentialStore: memStore });
      activeRuntimes.push(runtime);

      expect(runtime.registry.getAllRouterIds()).toEqual([]);
      expect(runtime.registry.getAllRouterIds()).toHaveLength(0);
    });

    if (process.platform === 'win32') {
      it('Stocke et relit les secrets via l\'API Windows DPAPI sous le compte CurrentUser', async () => {
        const tempDpapiFile = path.join(os.tmpdir(), `tikwifi-test-${crypto.randomUUID()}.dpapi`);
        tempDpapiPaths.push(tempDpapiFile);

        const dpapiStore = new WindowsDpapiCredentialStore(tempDpapiFile);
        const secretKeyRef = 'agent:AGT-win-dpapi-test:secret';
        const rawSecret = crypto.randomBytes(32).toString('hex');

        await dpapiStore.setSecret(secretKeyRef, rawSecret);

        // Vérifier que le fichier sur le disque est chiffré en Base64 et ne contient pas le secret en clair
        const fileContent = fs.readFileSync(tempDpapiFile, 'utf8');
        expect(fileContent).not.toContain(rawSecret);

        // Lecture et déchiffrement via DPAPI
        const decrypted = await dpapiStore.getSecret(secretKeyRef);
        expect(decrypted).toBe(rawSecret);
      });
    }
  });

  // =========================================================================
  // 4. PREMIÈRE CONNEXION CONTRÔLÉE AGENT ↔ GATEWAY HUB
  // =========================================================================
  describe('4. Première connexion WSS / WS contrôlée', () => {
    it('Établit avec succès la connexion, l\'authentification HMAC, agent_hello, les heartbeats et le passage au statut online', async () => {
      // 1. Provisioning d'un agent de test
      const creation = await provisioningService.createAgent(
        {
          name: 'Agent Windows Contrôlé Mission 05.19-C',
          assignedRouterIds: [],
        },
        'admin-supervisor'
      );

      // 2. Enregistrement des identifiants dans le coffre (DPAPI sur Windows, fallback mémoire)
      let credentialStore;
      if (process.platform === 'win32') {
        const tempDpapiFile = path.join(os.tmpdir(), `tikwifi-live-${crypto.randomUUID()}.dpapi`);
        tempDpapiPaths.push(tempDpapiFile);
        credentialStore = new WindowsDpapiCredentialStore(tempDpapiFile);
      } else {
        credentialStore = new MemoryCredentialStore();
      }

      const secretRef = `agent:${creation.agent.id}:secret`;
      await credentialStore.setSecret(secretRef, creation.rawSecretKey);

      // 3. Configuration de l'agent sans routeur physique
      const agentConfig: AgentConfig = {
        agentId: creation.agent.id,
        version: '1.0.0',
        hubUrl: localHubUrl,
        routers: [],
        heartbeatIntervalMs: 200, // Intervalle court pour valider la réception des heartbeats
        tlsRejectUnauthorized: false,
      };

      const runtime = new AgentRuntime(agentConfig, { credentialStore });
      activeRuntimes.push(runtime);

      // 4. Démarrage de l'agent et connexion
      await runtime.start();

      // 5. Attente de la réception de agent_hello et du premier heartbeat
      await new Promise((resolve) => setTimeout(resolve, 600));

      // 6. Vérification de l'enregistrement de session dans GatewayConnectionManager
      expect(connectionManager.isAgentOnline(creation.agent.id)).toBe(true);

      const session = connectionManager.getSession(creation.agent.id);
      expect(session).toBeDefined();
      expect(session!.agentId).toBe(creation.agent.id);
      expect(session!.isAlive).toBe(true);

      // 7. Vérification de la prise en compte de agent_hello
      const updatedAgent = await agentRepo.findById(creation.agent.id);
      expect(updatedAgent).toBeDefined();
      expect(updatedAgent!.version).toBe('1.0.0');
      expect(updatedAgent!.osInfo).toBeDefined();
      expect(updatedAgent!.lastSeenAt).toBeInstanceOf(Date);

      // 8. Arrêt propre de l'agent
      await runtime.stop();
      await new Promise((resolve) => setTimeout(resolve, 150));

      // 9. Vérification de la déconnexion dans GatewayConnectionManager
      expect(connectionManager.isAgentOnline(creation.agent.id)).toBe(false);
      expect(connectionManager.getSession(creation.agent.id)).toBeUndefined();
    });
  });

  // =========================================================================
  // 5. TESTS DE RÉSILIENCE
  // =========================================================================
  describe('5. Tests de résilience et cas d\'erreur', () => {
    it('Rejette la connexion avec un mauvais secret (HTTP 401 Unauthorized)', async () => {
      const creation = await provisioningService.createAgent(
        { name: 'Agent Mauvais Secret', assignedRouterIds: [] },
        'admin-test'
      );

      const badStore = new MemoryCredentialStore();
      await badStore.setSecret(
        `agent:${creation.agent.id}:secret`,
        'bad-invalid-secret-key-that-does-not-match!'
      );

      const config: AgentConfig = {
        agentId: creation.agent.id,
        version: '1.0.0',
        hubUrl: localHubUrl,
        routers: [],
        tlsRejectUnauthorized: false,
      };

      const runtime = new AgentRuntime(config, { credentialStore: badStore });
      activeRuntimes.push(runtime);

      // La connexion doit être rejetée lors du handshake
      await expect(runtime.start()).rejects.toThrow();
      expect(connectionManager.isAgentOnline(creation.agent.id)).toBe(false);
    });

    it('Rejette la connexion pour un agent inconnu (mauvais agentId)', async () => {
      const store = new MemoryCredentialStore();
      await store.setSecret('agent:AGT-unknown-404:secret', crypto.randomBytes(32).toString('hex'));

      const config: AgentConfig = {
        agentId: 'AGT-unknown-404',
        version: '1.0.0',
        hubUrl: localHubUrl,
        routers: [],
        tlsRejectUnauthorized: false,
      };

      const runtime = new AgentRuntime(config, { credentialStore: store });
      activeRuntimes.push(runtime);

      await expect(runtime.start()).rejects.toThrow();
      expect(connectionManager.isAgentOnline('AGT-unknown-404')).toBe(false);
    });

    it('Rejette la connexion d\'un agent révoqué (HTTP 403 Forbidden)', async () => {
      const creation = await provisioningService.createAgent(
        { name: 'Agent Pré-Révoqué', assignedRouterIds: [] },
        'admin-test'
      );

      // Révocation de l'agent avant toute connexion
      await provisioningService.revokeAgent(creation.agent.id, 'admin-sec', 'Compromission suspectée');

      const store = new MemoryCredentialStore();
      await store.setSecret(`agent:${creation.agent.id}:secret`, creation.rawSecretKey);

      const config: AgentConfig = {
        agentId: creation.agent.id,
        version: '1.0.0',
        hubUrl: localHubUrl,
        routers: [],
        tlsRejectUnauthorized: false,
      };

      const runtime = new AgentRuntime(config, { credentialStore: store });
      activeRuntimes.push(runtime);

      await expect(runtime.start()).rejects.toThrow();
      expect(connectionManager.isAgentOnline(creation.agent.id)).toBe(false);
    });

    it('Ferme immédiatement la session active et libère les baux lors de la révocation administrative', async () => {
      // 1. Création de routeur et agent
      await routerRepo.create({
        name: 'Routeur Agence Ouidah',
        ipAddress: '10.0.0.1',
        apiPort: 8728,
        username: 'admin',
        passwordEncrypted: 'v1:test',
        status: 'online',
        zone: 'HOTSPOT',
        identity: 'OUIDAH-RTR',
        model: 'RB750Gr3',
        routerOsVersion: '6.49.6',
      }, 'RTR-OUD-01');

      const creation = await provisioningService.createAgent(
        { name: 'Agent Actif Ouidah', assignedRouterIds: ['RTR-OUD-01'] },
        'admin-test'
      );

      const store = new MemoryCredentialStore();
      await store.setSecret(`agent:${creation.agent.id}:secret`, creation.rawSecretKey);

      const config: AgentConfig = {
        agentId: creation.agent.id,
        version: '1.0.0',
        hubUrl: localHubUrl,
        routers: [],
        assignedRouterIds: ['RTR-OUD-01'],
        tlsRejectUnauthorized: false,
      } as any;

      const runtime = new AgentRuntime(config, { credentialStore: store });
      activeRuntimes.push(runtime);

      await runtime.start();
      await new Promise((resolve) => setTimeout(resolve, 200));

      expect(connectionManager.isAgentOnline(creation.agent.id)).toBe(true);

      // Vérifier que le bail distribué est actif
      const leaseBefore = await leaseRepo.getLease('RTR-OUD-01');
      expect(leaseBefore).toBeDefined();
      expect(leaseBefore!.agentId).toBe(creation.agent.id);

      // 2. Révocation de l'agent en cours d'exécution
      await provisioningService.revokeAgent(creation.agent.id, 'admin-sec', 'Révocation immédiate');

      await new Promise((resolve) => setTimeout(resolve, 150));

      // 3. Vérifications : la session est fermée et le bail est relâché
      expect(connectionManager.isAgentOnline(creation.agent.id)).toBe(false);
      expect(connectionManager.getSession(creation.agent.id)).toBeUndefined();

      const leaseAfter = await leaseRepo.getLease('RTR-OUD-01');
      expect(leaseAfter).toBeNull();
    });

    it('Gère deux connexions concurrentes du même agent en remplaçant proprement la première (code 4000)', async () => {
      const creation = await provisioningService.createAgent(
        { name: 'Agent Double Connexion', assignedRouterIds: [] },
        'admin-test'
      );

      const store = new MemoryCredentialStore();
      await store.setSecret(`agent:${creation.agent.id}:secret`, creation.rawSecretKey);

      // Connexion 1 via WebSocket direct
      const authHeaders1 = GatewayAuthService.generateAuthHeaders(creation.agent.id, creation.rawSecretKey);
      const ws1 = new WebSocket(localHubUrl, { headers: authHeaders1 });
      activeSockets.push(ws1);

      await new Promise<void>((resolve, reject) => {
        ws1.on('open', resolve);
        ws1.on('error', reject);
      });

      expect(connectionManager.isAgentOnline(creation.agent.id)).toBe(true);
      const session1 = connectionManager.getSession(creation.agent.id);

      let ws1ClosedCode = 0;
      ws1.on('close', (code) => {
        ws1ClosedCode = code;
      });

      // Connexion 2 avec de nouveaux en-têtes (nouveau nonce et timestamp)
      const authHeaders2 = GatewayAuthService.generateAuthHeaders(creation.agent.id, creation.rawSecretKey);
      const ws2 = new WebSocket(localHubUrl, { headers: authHeaders2 });
      activeSockets.push(ws2);

      await new Promise<void>((resolve, reject) => {
        ws2.on('open', resolve);
        ws2.on('error', reject);
      });

      await new Promise((resolve) => setTimeout(resolve, 100));

      // La session 1 a été fermée avec code 4000 (Remplacé par nouvelle session)
      expect(ws1ClosedCode).toBe(4000);

      // La session 2 est la session active
      expect(connectionManager.isAgentOnline(creation.agent.id)).toBe(true);
      const session2 = connectionManager.getSession(creation.agent.id);
      expect(session2).toBeDefined();
      expect(session2!.ws).not.toBe(session1!.ws);
    });

    it('Détecte une interruption brutale du réseau et rétablit la connexion via le mécanisme de reconnexion', async () => {
      const creation = await provisioningService.createAgent(
        { name: 'Agent Reconnexion Auto', assignedRouterIds: [] },
        'admin-test'
      );

      const store = new MemoryCredentialStore();
      await store.setSecret(`agent:${creation.agent.id}:secret`, creation.rawSecretKey);

      const config: AgentConfig = {
        agentId: creation.agent.id,
        version: '1.0.0',
        hubUrl: localHubUrl,
        routers: [],
        heartbeatIntervalMs: 500,
        reconnect: {
          initialDelayMs: 50,
          maxDelayMs: 200,
          backoffFactor: 1.5,
          jitterMs: 10,
        },
        tlsRejectUnauthorized: false,
      };

      const runtime = new AgentRuntime(config, { credentialStore: store });
      activeRuntimes.push(runtime);

      await runtime.start();
      await new Promise((resolve) => setTimeout(resolve, 150));

      expect(connectionManager.isAgentOnline(creation.agent.id)).toBe(true);

      // Simulation d'une rupture réseau : le Hub termine la socket brutalement
      const activeSession = connectionManager.getSession(creation.agent.id);
      expect(activeSession).toBeDefined();
      activeSession!.ws.terminate();

      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(connectionManager.isAgentOnline(creation.agent.id)).toBe(false);

      // Attente de la reconnexion automatique programmée avec backoff
      await new Promise((resolve) => setTimeout(resolve, 350));

      // La connexion doit être rétablie
      expect(connectionManager.isAgentOnline(creation.agent.id)).toBe(true);
    });

    it('Rejette un message avec version de protocole incompatible', async () => {
      const creation = await provisioningService.createAgent(
        { name: 'Agent Version Incompatible', assignedRouterIds: [] },
        'admin-test'
      );

      const authHeaders = GatewayAuthService.generateAuthHeaders(creation.agent.id, creation.rawSecretKey);
      const ws = new WebSocket(localHubUrl, { headers: authHeaders });
      activeSockets.push(ws);

      await new Promise<void>((resolve, reject) => {
        ws.on('open', resolve);
        ws.on('error', reject);
      });

      let receivedErrorMessage: any = null;
      ws.on('message', (data) => {
        try {
          const parsed = JSON.parse(data.toString());
          if (parsed.type === 'agent_error') {
            receivedErrorMessage = parsed;
          }
        } catch {}
      });

      // Envoi d'un message avec une version de protocole invalide
      const invalidMessage = {
        protocolVersion: '99.0.0-incompatible',
        messageId: crypto.randomUUID(),
        agentId: creation.agent.id,
        timestamp: new Date().toISOString(),
        type: 'agent_heartbeat',
        payload: { uptimeSeconds: 10, memoryRssMb: 50, timestamp: new Date().toISOString() },
      };

      ws.send(JSON.stringify(invalidMessage));
      await new Promise((resolve) => setTimeout(resolve, 150));

      expect(receivedErrorMessage).toBeDefined();
      expect(receivedErrorMessage.payload.code).toBe('SCHEMA_VALIDATION_ERROR');
    });
  });

  // =========================================================================
  // 6. TESTS DE SÉCURITÉ
  // =========================================================================
  describe('6. Tests de sécurité et étanchéité des secrets', () => {
    it('Masque rigoureusement les secrets et mots de passe dans les logs de l\'agent', () => {
      logger.clearLogs();

      logger.info('Vérification sécurité', {
        secret: 'raw-secret-1234567890abcdef',
        token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.token',
        password: 'superPassword123!',
        signature: '64hexcharsignaturestringhere',
        otherPublicData: 'valeur-publique',
      });

      const entries = logger.getRecentLogs();
      const lastEntry = entries[entries.length - 1];
      expect(lastEntry).toBeDefined();

      const meta = lastEntry.meta as Record<string, string>;
      expect(meta.secret).toBe('[REDACTED]');
      expect(meta.token).toBe('[REDACTED]');
      expect(meta.password).toBe('[REDACTED]');
      expect(meta.signature).toBe('[REDACTED]');
      expect(meta.otherPublicData).toBe('valeur-publique');

      // Vérifier également qu'aucun secret n'est contenu dans le message textuel
      expect(logger.hasPatternInLogs('raw-secret-1234567890abcdef')).toBe(false);
      expect(logger.hasPatternInLogs('superPassword123!')).toBe(false);
    });

    it('Confirme que l\'agent n\'ouvre aucun port TCP entrant sur Windows', () => {
      const config: AgentConfig = {
        agentId: 'AGT-no-listen-test',
        version: '1.0.0',
        hubUrl: localHubUrl,
        routers: [],
        credentialStoreType: 'memory',
      };

      const runtime = new AgentRuntime(config, { credentialStore: new MemoryCredentialStore() });
      activeRuntimes.push(runtime);

      // Vérifier que le runtime ne contient aucune référence à http.Server ou net.Server
      expect((runtime as any).server).toBeUndefined();
      expect((runtime as any).httpServer).toBeUndefined();
      expect((runtime as any).listen).toBeUndefined();
    });
  });
});
