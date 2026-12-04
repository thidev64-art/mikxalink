import { Router } from 'express';
import { AdminGatewayController } from '../controllers/admin-gateway.controller';
import { GatewayProvisioningService } from '../services/gateway-provisioning.service';
import { GatewayConnectionManager } from '../services/gateway-connection-manager';
import { FirestoreGatewayAgentRepository } from '../repositories/firestore/gateway-agent.repository';
import { FirestoreRouterRepository } from '../repositories/firestore/router.repository';
import { requireAuth, requireRole } from '../middlewares/auth';
import { getDefaultGatewayConnectionManager } from '../network/mikrotik';

export const createAdminGatewayRouter = (
  customProvisioningService?: GatewayProvisioningService,
  customConnectionManager?: GatewayConnectionManager
): Router => {
  const router = Router();

  const provisioningService =
    customProvisioningService ||
    new GatewayProvisioningService(
      new FirestoreGatewayAgentRepository(),
      new FirestoreRouterRepository()
    );

  const controller = new AdminGatewayController(
    provisioningService,
    customConnectionManager,
    () => {
      if (customConnectionManager) return customConnectionManager;
      const registered = getDefaultGatewayConnectionManager();
      if (registered) return registered;
      try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        return require('../server').defaultGatewayConnectionManager;
      } catch {
        return undefined;
      }
    }
  );

  // Authentification et autorisation Super Admin obligatoires
  router.use(requireAuth());
  router.use(requireRole(['super_admin']));

  // Endpoints d'administration des passerelles
  router.post('/agents', controller.createAgent);
  router.get('/agents', controller.listAgents);
  router.get('/agents/:id', controller.getAgent);
  router.post('/agents/:id/rotate-secret', controller.rotateSecret);
  router.post('/agents/:id/revoke', controller.revokeAgent);
  router.post('/routers/:routerId/execute-command', controller.executeCommand);

  return router;
};

