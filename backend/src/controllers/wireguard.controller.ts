import { Request, Response, NextFunction } from 'express';
import { WireguardService } from '../services/wireguard.service';
import { getExecutionContext } from './context.helper';

export class WireguardController {
  constructor(private wireguardService: WireguardService) {}

  getOverview = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const overview = await this.wireguardService.getOverview(context);
      res.status(200).json({
        success: true,
        data: overview,
      });
    } catch (error) {
      next(error);
    }
  };

  updateConfig = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const config = await this.wireguardService.updateConfig(req.body, context);
      res.status(200).json({
        success: true,
        data: config,
      });
    } catch (error) {
      next(error);
    }
  };

  listPeers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const statusFilter = req.query.status as any;
      const peers = await this.wireguardService.listPeers(context, statusFilter);
      res.status(200).json({
        success: true,
        data: peers,
      });
    } catch (error) {
      next(error);
    }
  };

  getPeerById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const peer = await this.wireguardService.getPeerById(id, context);
      res.status(200).json({
        success: true,
        data: peer,
      });
    } catch (error) {
      next(error);
    }
  };

  createPeer = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const result = await this.wireguardService.createPeer(req.body, context);
      res.status(201).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  updatePeerStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const { status } = req.body;
      const peer = await this.wireguardService.updatePeerStatus(id, status, context);
      res.status(200).json({
        success: true,
        data: peer,
      });
    } catch (error) {
      next(error);
    }
  };

  deletePeer = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      await this.wireguardService.deletePeer(id, context);
      res.status(200).json({
        success: true,
        message: 'Pair VPN révoqué et supprimé avec succès',
      });
    } catch (error) {
      next(error);
    }
  };

  getVpnLogs = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const limit = parseInt(req.query.limit as string, 10) || 50;
      const logs = await this.wireguardService.getVpnLogs(context, limit);
      res.status(200).json({
        success: true,
        data: logs,
      });
    } catch (error) {
      next(error);
    }
  };
}

