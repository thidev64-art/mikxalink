import { Request, Response, NextFunction } from 'express';
import { CaptivePortalFileService } from '../services/captive-portal-file.service';
import { getExecutionContext } from './context.helper';
import { BadRequestError } from '../errors/AppError';

export class CaptivePortalController {
  constructor(private readonly captivePortalFileService: CaptivePortalFileService) {}

  /**
   * GET /api/v1/admin/captive-portals/routers
   * Liste les routeurs MikroTik accessibles à l'administrateur pour la gestion des portails captifs.
   */
  listRouters = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const routers = await this.captivePortalFileService.listAccessibleRouters(context);
      res.status(200).json({
        success: true,
        data: routers,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/admin/captive-portals/routers/:routerId/files
   * Explore en lecture seule le répertoire Hotspot actif d'un MikroTik explicitement sélectionné.
   */
  exploreRouterHotspotFiles = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const context = getExecutionContext(req);
      const result = await this.captivePortalFileService.exploreRouterHotspotFiles(
        routerId,
        context
      );
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/admin/captive-portals/routers/:routerId/files/preview?path=...
   * Prévisualise de manière sécurisée un fichier texte du portail captif depuis le MikroTik.
   */
  previewRouterHotspotFile = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const relativePath = typeof req.query.path === 'string' ? req.query.path : '';
      if (!relativePath.trim()) {
        throw new BadRequestError(
          'Le paramètre query "path" est obligatoire pour prévisualiser un fichier Hotspot.'
        );
      }

      const context = getExecutionContext(req);
      const preview = await this.captivePortalFileService.previewRouterHotspotFile(
        routerId,
        relativePath,
        context
      );
      res.status(200).json({
        success: true,
        data: preview,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/admin/captive-portals/routers/:routerId/files/download?path=...
   * Télécharge un fichier réel du portail captif depuis le MikroTik avec Content-Disposition attachment.
   */
  downloadRouterHotspotFile = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const relativePath = typeof req.query.path === 'string' ? req.query.path : '';
      if (!relativePath.trim()) {
        throw new BadRequestError(
          'Le paramètre query "path" est obligatoire pour télécharger un fichier Hotspot.'
        );
      }

      const context = getExecutionContext(req);
      const file = await this.captivePortalFileService.downloadRouterHotspotFile(
        routerId,
        relativePath,
        context
      );

      res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
      res.setHeader('Content-Length', file.sizeBytes);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${encodeURIComponent(file.fileName)}"`
      );
      res.setHeader('X-File-SHA256', file.sha256);
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

      res.status(200).send(file.buffer);
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/v1/admin/captive-portals/routers/:routerId/retrieve
   * Récupère et sauvegarde une version horodatée des fichiers du portail captif du MikroTik.
   */
  retrieveAndBackupHotspotPortal = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const context = getExecutionContext(req);
      const backup = await this.captivePortalFileService.retrieveAndBackupHotspotPortal(
        routerId,
        context
      );
      res.status(201).json({
        success: true,
        message: `Portail captif du routeur "${backup.routerName}" récupéré et sauvegardé en version v${backup.version}.`,
        data: backup,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/admin/captive-portals/routers/:routerId/backups
   * Liste l'historique des récupérations / sauvegardes d'un routeur MikroTik.
   */
  listRouterBackups = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const context = getExecutionContext(req);
      const backups = await this.captivePortalFileService.listRouterBackups(routerId, context);
      res.status(200).json({
        success: true,
        data: backups,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/admin/captive-portals/routers/:routerId/backups/:backupId
   * Consulte les détails d'une version sauvegardée du portail captif.
   */
  getBackupDetails = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const backupId = req.params.backupId as string;
      const context = getExecutionContext(req);
      const backup = await this.captivePortalFileService.getRouterBackupById(
        routerId,
        backupId,
        context
      );
      res.status(200).json({
        success: true,
        data: backup,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/admin/captive-portals/routers/:routerId/backups/:backupId/files/preview?path=...
   * Prévisualise de manière sécurisée un fichier texte depuis une sauvegarde locale versionnée.
   */
  previewBackupFile = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const backupId = req.params.backupId as string;
      const relativePath = typeof req.query.path === 'string' ? req.query.path : '';
      if (!relativePath.trim()) {
        throw new BadRequestError(
          'Le paramètre query "path" est obligatoire pour prévisualiser un fichier sauvegardé.'
        );
      }

      const context = getExecutionContext(req);
      const preview = await this.captivePortalFileService.previewBackupFile(
        routerId,
        backupId,
        relativePath,
        context
      );
      res.status(200).json({
        success: true,
        data: preview,
      });
    } catch (error) {
      next(error);
    }
  };
}
