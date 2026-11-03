import { Router } from 'express';
import { WireguardController } from '../controllers/wireguard.controller';
import { WireguardService } from '../services/wireguard.service';
import { FirestoreAuditLogRepository } from '../repositories/firestore';
import { IAuditLogRepository } from '../repositories/interfaces/repository.interfaces';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import {
  wireguardServerConfigInputSchema,
  createWireguardPeerInputSchema,
  updateWireguardPeerStatusSchema,
} from '../domain/schemas/wireguard.schema';
import { idParamSchema } from '../domain/schemas/common.schema';

export const createWireguardRouter = (
  customService?: WireguardService,
  customAuditRepo?: IAuditLogRepository
): Router => {
  const router = Router();

  const auditRepo = customAuditRepo || new FirestoreAuditLogRepository();
  const service = customService || new WireguardService(auditRepo);
  const controller = new WireguardController(service);

  // Strictement réservé au Super Admin & Admin
  router.use(requireAuth());
  router.use(requireRole(['super_admin', 'admin']));

  // GET /api/v1/admin/wireguard/status
  router.get('/status', controller.getOverview);

  // POST /api/v1/admin/wireguard/config
  router.post(
    '/config',
    requireRole(['super_admin']), // Seul le Super Admin peut modifier la configuration globale serveur
    validateRequest({ body: wireguardServerConfigInputSchema }),
    controller.updateConfig
  );

  // GET /api/v1/admin/wireguard/peers
  router.get('/peers', controller.listPeers);

  // POST /api/v1/admin/wireguard/peers
  router.post(
    '/peers',
    validateRequest({ body: createWireguardPeerInputSchema }),
    controller.createPeer
  );

  // GET /api/v1/admin/wireguard/peers/:id
  router.get(
    '/peers/:id',
    validateRequest({ params: idParamSchema }),
    controller.getPeerById
  );

  // PATCH /api/v1/admin/wireguard/peers/:id/status
  router.patch(
    '/peers/:id/status',
    validateRequest({ params: idParamSchema, body: updateWireguardPeerStatusSchema }),
    controller.updatePeerStatus
  );

  // DELETE /api/v1/admin/wireguard/peers/:id
  router.delete(
    '/peers/:id',
    validateRequest({ params: idParamSchema }),
    controller.deletePeer
  );

  // GET /api/v1/admin/wireguard/logs
  router.get('/logs', controller.getVpnLogs);

  return router;
};

export const wireguardRoutes = createWireguardRouter();

