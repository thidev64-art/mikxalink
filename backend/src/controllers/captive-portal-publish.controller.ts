import { Request, Response, NextFunction } from 'express';
import { CaptivePortalPublishService } from '../services/captive-portal-publish.service';
import { getExecutionContext } from './context.helper';

export class CaptivePortalPublishController {
  constructor(private readonly publishService: CaptivePortalPublishService) {}

  /**
   * GET /api/v1/admin/captive-portals/routers/:routerId/publications
   * Retourne le statut consolidé brouillon vs version publiée ainsi que l'historique des publications/restaurations.
   */
  getPublicationStatusAndHistory = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const context = getExecutionContext(req);
      const summary = await this.publishService.getPublicationStatusAndHistory(
        routerId,
        context
      );
      res.status(200).json({
        success: true,
        data: summary,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/admin/captive-portals/routers/:routerId/publish/preflight
   * Vérifie l'accessibilité du MikroTik cible, inspecte les fichiers Hotspot et prépare le résumé avant confirmation.
   */
  getPublishPreflight = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const context = getExecutionContext(req);
      const preflight = await this.publishService.getPublishPreflight(routerId, context);
      res.status(200).json({
        success: true,
        data: preflight,
      });
    } catch (error) {
      next(error);
    }
  };

  /** GET .../routers/:routerId/publish/progress — avancement de l'opération en cours (mémoire, sans Firestore). */
  getOperationProgress = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const progress = this.publishService.getOperationProgress(req.params.routerId as string, getExecutionContext(req));
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ success: true, data: progress });
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/v1/admin/captive-portals/routers/:routerId/publish
   * Publie explicitement le portail captif sur le MikroTik cible après sauvegarde préalable et vérification d'intégrité.
   */
  publishDraftToRouter = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const context = getExecutionContext(req);
      const publication = await this.publishService.publishDraftToRouter(
        routerId,
        {
          confirmed: req.body?.confirmed === true,
          expectedPackageHash:
            typeof req.body?.expectedPackageHash === 'string'
              ? req.body.expectedPackageHash
              : undefined,
          notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
          removeRemotePaths: Array.isArray(req.body?.removeRemotePaths)
            ? req.body.removeRemotePaths.filter((x: unknown): x is string => typeof x === 'string')
            : undefined,
        },
        context
      );
      res.status(200).json({
        success: true,
        message: `Portail captif publié et vérifié sur le routeur "${publication.routerName}" (${publication.filesVerifiedCount} fichier(s) vérifié(s)).`,
        data: publication,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/v1/admin/captive-portals/routers/:routerId/backups/:backupId/restore
   * Restaure explicitement une sauvegarde versionnée sur le routeur MikroTik physique.
   */
  restoreBackupToRouter = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const backupId = req.params.backupId as string;
      const context = getExecutionContext(req);
      const restoration = await this.publishService.restoreBackupToRouter(
        routerId,
        backupId,
        {
          confirmed: req.body?.confirmed === true,
          notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
        },
        context
      );
      res.status(200).json({
        success: true,
        message: `Sauvegarde restaurée et vérifiée sur le routeur "${restoration.routerName}" (${restoration.filesVerifiedCount} fichier(s) vérifié(s)).`,
        data: restoration,
      });
    } catch (error) {
      next(error);
    }
  };
}

