import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import express, { Express } from 'express';
import { createWireguardRouter } from '../routes/wireguard.routes';
import { WireguardService } from '../services/wireguard.service';
import { InMemoryAuditLogRepository } from './mocks/in-memory-repositories';
import { errorHandler } from '../middlewares/errorHandler';

vi.mock('@clerk/express', () => ({
  clerkMiddleware: () => (_req: any, _res: any, next: any) => next(),
  getAuth: (req: any) => {
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer dev_')) {
      const role = authHeader.replace('Bearer dev_', '').trim();
      return {
        userId: `usr_dev_${role}`,
        sessionId: `sess_${role}`,
        sessionClaims: { role },
      };
    }
    return null;
  },
}));

describe('MISSION 05.6 — Module d\'Administration WireGuard VPN', () => {
  let app: Express;
  let auditRepo: InMemoryAuditLogRepository;
  let wgService: WireguardService;

  beforeEach(() => {
    auditRepo = new InMemoryAuditLogRepository();
    wgService = new WireguardService(auditRepo);

    app = express();
    app.use(express.json());
    app.use('/api/v1/admin/wireguard', createWireguardRouter(wgService, auditRepo));
    app.use(errorHandler);
  });

  it('1. Retourne l\'état réel du service VPN sans prétendre qu\'il est connecté', async () => {
    const res = await request(app)
      .get('/api/v1/admin/wireguard/status')
      .set('Authorization', 'Bearer dev_super_admin');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(['not_configured', 'unavailable', 'active']).toContain(res.body.data.status);
    // Sur l'environnement de développement Windows/local, le statut ne doit jamais être 'connected' fictif
    expect(res.body.data.status).not.toBe('connected');
    expect(res.body.data.config.interfaceName).toBe('wg0');
    expect(res.body.data.config.listenPort).toBe(51820);
    expect(res.body.data.config.publicKey).toBeDefined();
    expect(res.body.data.stats.totalPeers).toBe(0);
  });

  it('2. Permet au Super Admin d\'enregistrer la configuration du serveur VPN', async () => {
    const res = await request(app)
      .post('/api/v1/admin/wireguard/config')
      .set('Authorization', 'Bearer dev_super_admin')
      .send({
        interfaceName: 'wg0',
        listenPort: 51821,
        endpoint: 'vpn.tikwifi.bj:51821',
        subnet: '10.8.0.0/24',
        mtu: 1420,
        dns: ['1.1.1.1'],
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.listenPort).toBe(51821);
    expect(res.body.data.endpoint).toBe('vpn.tikwifi.bj:51821');
  });

  it('3. Refuse la modification de la configuration VPN par un Admin Opérationnel (Super Admin requis)', async () => {
    const res = await request(app)
      .post('/api/v1/admin/wireguard/config')
      .set('Authorization', 'Bearer dev_admin')
      .send({
        interfaceName: 'wg0',
        listenPort: 51820,
        endpoint: 'vpn.tikwifi.bj:51820',
      });

    expect(res.status).toBe(403);
  });

  it('4. Permet d\'ajouter un pair VPN avec génération de clés X25519 et allocation IP', async () => {
    const res = await request(app)
      .post('/api/v1/admin/wireguard/peers')
      .set('Authorization', 'Bearer dev_super_admin')
      .send({
        name: 'MikroTik-Cotonou-01',
        routerId: 'RTR-12345678',
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.peer.id).toMatch(/^WGP-/);
    expect(res.body.data.peer.name).toBe('MikroTik-Cotonou-01');
    expect(res.body.data.peer.publicKey).toBeDefined();
    expect(res.body.data.peer.allowedIps).toContain('10.8.0.2/32');
    expect(res.body.data.peer.status).toBe('active');

    // Vérification de la configuration client éphémère
    expect(res.body.data.clientConfig).toBeDefined();
    expect(res.body.data.clientConfig.privateKey).toBeDefined();
    expect(res.body.data.clientConfig.configText).toContain('[Interface]');
    expect(res.body.data.clientConfig.configText).toContain('[Peer]');
  });

  it('5. Permet de désactiver puis révoquer un pair VPN', async () => {
    const createRes = await request(app)
      .post('/api/v1/admin/wireguard/peers')
      .set('Authorization', 'Bearer dev_super_admin')
      .send({ name: 'Routeur-Test-Status' });

    const peerId = createRes.body.data.peer.id;

    // Désactiver
    const disableRes = await request(app)
      .patch(`/api/v1/admin/wireguard/peers/${peerId}/status`)
      .set('Authorization', 'Bearer dev_super_admin')
      .send({ status: 'disabled' });

    expect(disableRes.status).toBe(200);
    expect(disableRes.body.data.status).toBe('disabled');

    // Révoquer / Supprimer
    const deleteRes = await request(app)
      .delete(`/api/v1/admin/wireguard/peers/${peerId}`)
      .set('Authorization', 'Bearer dev_super_admin');

    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.success).toBe(true);
  });

  it('6. Permet de consulter les journaux d\'événements VPN', async () => {
    const res = await request(app)
      .get('/api/v1/admin/wireguard/logs')
      .set('Authorization', 'Bearer dev_super_admin');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data)).toBe(true);
  });
});

