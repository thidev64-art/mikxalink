import { Request, Response, NextFunction } from 'express';
import { CaptivePortalDraftService } from '../services/captive-portal-draft.service';
import { getExecutionContext } from './context.helper';
import { BadRequestError } from '../errors/AppError';

function normalizeRelativePath(raw: string): string {
  try {
    const decoded = decodeURIComponent(raw);
    return decoded.split('\\').join('/').replace(/^\/+/, '').trim();
  } catch {
    return raw.split('\\').join('/').replace(/^\/+/, '').trim();
  }
}

export class CaptivePortalDraftController {
  constructor(private readonly draftService: CaptivePortalDraftService) {}

  /**
   * GET /api/v1/admin/captive-portals/routers/:routerId/draft
   * Obtient ou initialise automatiquement le brouillon de travail du routeur.
   */
  getDraft = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const autoTemplate = req.query.autoTemplate === 'true';
      const context = getExecutionContext(req);
      const draft = await this.draftService.getOrInitDraft(routerId, context, undefined, autoTemplate);
      res.status(200).json({
        success: true,
        data: draft,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/v1/admin/captive-portals/routers/:routerId/draft/init
   * Initialise ou réinitialise explicitement le brouillon depuis une sauvegarde spécifique ou le modèle standard.
   */
  initDraft = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const backupId = req.body?.backupId as string | undefined;
      const useTemplate = req.body?.useTemplate === true;
      const context = getExecutionContext(req);
      const draft = await this.draftService.getOrInitDraft(routerId, context, backupId, useTemplate);
      res.status(200).json({
        success: true,
        data: draft,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * PUT /api/v1/admin/captive-portals/routers/:routerId/draft/visual
   * Met à jour la personnalisation visuelle et synchronise les fichiers du brouillon.
   */
  updateVisualConfig = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const context = getExecutionContext(req);
      const updatedDraft = await this.draftService.updateVisualConfig(
        routerId,
        req.body,
        context
      );
      res.status(200).json({
        success: true,
        data: updatedDraft,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/admin/captive-portals/routers/:routerId/draft/files/content?path=...
   * Lit le contenu textuel d'un fichier pour l'éditeur de code avancé.
   */
  getDraftFileContent = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const rawPath = typeof req.query.path === 'string' ? req.query.path : '';
      const filePath = normalizeRelativePath(rawPath);
      if (!filePath) {
        throw new BadRequestError('Le paramètre "path" est obligatoire');
      }

      const context = getExecutionContext(req);
      const result = await this.draftService.getDraftFileContent(routerId, filePath, context);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  /** POST .../draft/assets — studio : envoi d'une image ou d'une police (base64). */
  uploadDraftAsset = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const filePath = normalizeRelativePath(req.body.path);
      if (!filePath) throw new BadRequestError('Le champ "path" est obligatoire');
      const draft = await this.draftService.uploadDraftAsset(
        routerId,
        filePath,
        req.body.contentBase64,
        getExecutionContext(req)
      );
      res.status(200).json({ success: true, data: draft });
    } catch (error) {
      next(error);
    }
  };

  /** POST .../draft/import — remplace le brouillon par un portail envoyé en ZIP. */
  importDraftZip = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.draftService.importDraftZip(
        req.params.routerId as string,
        req.body.contentBase64,
        getExecutionContext(req)
      );
      res.status(200).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  /** DELETE .../draft/files?path=... — studio : suppression d'un fichier. */
  deleteDraftFile = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const filePath = normalizeRelativePath(String(req.query.path || ''));
      if (!filePath) throw new BadRequestError('Le paramètre "path" est obligatoire');
      const draft = await this.draftService.deleteDraftFileFromStudio(routerId, filePath, getExecutionContext(req));
      res.status(200).json({ success: true, data: draft });
    } catch (error) {
      next(error);
    }
  };

  /** POST .../draft/files/rename — studio : renommage d'un fichier. */
  renameDraftFile = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const from = normalizeRelativePath(req.body.from);
      const to = normalizeRelativePath(req.body.to);
      if (!from || !to) throw new BadRequestError('Les champs "from" et "to" sont obligatoires');
      const draft = await this.draftService.renameDraftFile(routerId, from, to, getExecutionContext(req));
      res.status(200).json({ success: true, data: draft });
    } catch (error) {
      next(error);
    }
  };

  /**
   * PUT /api/v1/admin/captive-portals/routers/:routerId/draft/files/content
   * Sauvegarde le contenu d'un fichier édité dans l'éditeur de code avancé.
   */
  saveDraftFileContent = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const { path: rawPath, content } = req.body;
      const filePath = typeof rawPath === 'string' ? normalizeRelativePath(rawPath) : '';
      if (!filePath) {
        throw new BadRequestError('Le champ "path" est obligatoire');
      }
      if (typeof content !== 'string') {
        throw new BadRequestError('Le champ "content" doit être une chaîne de caractères');
      }

      const context = getExecutionContext(req);
      const updatedDraft = await this.draftService.saveDraftFileContent(
        routerId,
        filePath,
        content,
        context
      );
      res.status(200).json({
        success: true,
        data: updatedDraft,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/v1/admin/captive-portals/routers/:routerId/draft/files
   * Crée un nouveau fichier dans le répertoire de travail du brouillon.
   */
  createDraftFile = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const { path: rawPath, initialContent } = req.body;
      const filePath = typeof rawPath === 'string' ? normalizeRelativePath(rawPath) : '';
      if (!filePath) {
        throw new BadRequestError('Le champ "path" est obligatoire');
      }

      const context = getExecutionContext(req);
      const updatedDraft = await this.draftService.createNewDraftFile(
        routerId,
        filePath,
        initialContent || '',
        context
      );
      res.status(201).json({
        success: true,
        data: updatedDraft,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/v1/admin/captive-portals/routers/:routerId/draft/save
   * Enregistre l'état du brouillon.
   */
  saveDraftState = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const context = getExecutionContext(req);
      const draft = await this.draftService.saveDraftState(routerId, context);
      res.status(200).json({
        success: true,
        data: draft,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/v1/admin/captive-portals/routers/:routerId/draft/reset
   * Réinitialise le brouillon depuis la sauvegarde d'origine.
   */
  resetDraft = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const context = getExecutionContext(req);
      const draft = await this.draftService.resetDraftToBackup(routerId, context);
      res.status(200).json({
        success: true,
        data: draft,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/admin/captive-portals/routers/:routerId/draft/preview
   * Génère le HTML isolé complet avec substitution des variables RouterOS.
   */
  previewPortal = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const simError = req.query.simError === 'true' || req.query.simError === '1';
      const simUser = typeof req.query.simUser === 'string' ? req.query.simUser : undefined;

      const context = getExecutionContext(req);
      const previewHtml = await this.draftService.generateSimulatedPreview(
        routerId,
        context,
        { simulateError: simError, simulateUser: simUser }
      );

      // En-têtes de sécurité renforcés pour isoler l'iframe
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self' data: blob: 'unsafe-inline'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; frame-ancestors 'self'"
      );
      res.status(200).send(previewHtml);
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/v1/admin/captive-portals/routers/:routerId/draft/preview
   * Aperçu en direct du studio : rend le portail avec les fichiers non enregistrés de l'éditeur.
   */
  previewPortalLive = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const body = req.body as { files?: Record<string, string>; simError?: boolean };
      const context = getExecutionContext(req);
      const previewHtml = await this.draftService.generateSimulatedPreview(routerId, context, {
        simulateError: body.simError === true,
        overrides: body.files || {},
      });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(previewHtml);
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/admin/captive-portals/routers/:routerId/draft/files/raw?path=...
   * Sert une ressource statique brute du brouillon (CSS, images, etc.) pour la prévisualisation.
   */
  exportDraft = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const { buffer } = await this.draftService.exportDraftZip(routerId, getExecutionContext(req));
      const safeId = routerId.replace(/[^A-Za-z0-9_-]/g, '');
      const day = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="portail-${safeId}-${day}.zip"`);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(buffer);
    } catch (error) {
      next(error);
    }
  };

  serveRawDraftAsset = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const routerId = req.params.routerId as string;
      const rawPath = typeof req.query.path === 'string' ? req.query.path : '';
      const filePath = normalizeRelativePath(rawPath);
      if (!filePath) {
        throw new BadRequestError('Paramètre "path" requis');
      }

      const context = getExecutionContext(req);
      const { buffer, mimeType } = await this.draftService.getRawDraftFile(
        routerId,
        filePath,
        context
      );

      res.setHeader('Content-Type', mimeType);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.status(200).send(buffer);
    } catch (error) {
      next(error);
    }
  };
}

