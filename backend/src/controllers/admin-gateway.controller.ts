import { Request, Response, NextFunction } from 'express';
import { GatewayProvisioningService } from '../services/gateway-provisioning.service';
import { GatewayConnectionManager } from '../services/gateway-connection-manager';
import {
  createGatewayAgentSchema,
  revokeGatewayAgentSchema,
  executeRouterCommandSchema,
} from '../domain/schemas/gateway-admin.schema';
import { ServiceUnavailableError } from '../errors/AppError';

export class AdminGatewayController {
  constructor(
    private readonly provisioningService: GatewayProvisioningService,
    private readonly connectionManager?: GatewayConnectionManager,
    private readonly connectionManagerResolver?: () => GatewayConnectionManager | undefined
  ) {}

  createAgent = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const input = createGatewayAgentSchema.parse(req.body);
      const adminUserId = req.authenticatedUser?.userId || 'admin';

      const result = await this.provisioningService.createAgent(input, adminUserId);

      res.status(201).json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  };

  listAgents = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agents = await this.provisioningService.listAgents();

      res.status(200).json({
        success: true,
        data: agents,
      });
    } catch (err) {
      next(err);
    }
  };

  getAgent = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const id = req.params.id as string;
      const agent = await this.provisioningService.getAgent(id);

      res.status(200).json({
        success: true,
        data: agent,
      });
    } catch (err) {
      next(err);
    }
  };

  rotateSecret = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const id = req.params.id as string;
      const adminUserId = req.authenticatedUser?.userId || 'admin';

      const result = await this.provisioningService.rotateSecret(id, adminUserId);

      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  };

  revokeAgent = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const id = req.params.id as string;
      const { reason } = revokeGatewayAgentSchema.parse(req.body || {});
      const adminUserId = req.authenticatedUser?.userId || 'admin';

      const agent = await this.provisioningService.revokeAgent(id, adminUserId, reason);

      res.status(200).json({
        success: true,
        data: agent,
      });
    } catch (err) {
      next(err);
    }
  };

  executeCommand = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const { commandPath, params, timeoutMs } = executeRouterCommandSchema.parse(req.body);

      const connectionManager = this.connectionManagerResolver
        ? this.connectionManagerResolver()
        : this.connectionManager;

      if (!connectionManager) {
        throw new ServiceUnavailableError('Le gestionnaire de connexions Gateway Hub n\'est pas disponible');
      }

      const sentences = await connectionManager.executeRouterCommand(
        routerId,
        commandPath,
        params,
        timeoutMs
      );

      res.status(200).json({
        success: true,
        data: {
          routerId,
          commandPath,
          sentences,
        },
      });
    } catch (err) {
      next(err);
    }
  };
}
