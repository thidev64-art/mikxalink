import { Router } from 'express';
import { z } from 'zod';
import { CaptivePortalController } from '../controllers/captive-portal.controller';
import { CaptivePortalDraftController } from '../controllers/captive-portal-draft.controller';
import { CaptivePortalPublishController } from '../controllers/captive-portal-publish.controller';
import { CaptivePortalFileService } from '../services/captive-portal-file.service';
import { CaptivePortalDraftService } from '../services/captive-portal-draft.service';
import { CaptivePortalPublishService } from '../services/captive-portal-publish.service';
import {
  FirestoreRouterRepository,
  FirestoreWifiZoneRepository,
  FirestoreAuditLogRepository,
  FirestoreUniqueLockRepository,
  FirestoreHotspotPortalBackupRepository,
  FirestoreHotspotPortalDraftRepository,
  FirestoreHotspotPortalPublicationRepository,
  FirestorePlanRepository,
} from '../repositories/firestore';
import { PublicCatalogService } from '../services/public-catalog.service';
import { createPortalRuntimeContextResolver } from '../portal-runtime/portal-runtime-context';
import { MikrotikWalledGardenService } from '../services/mikrotik-walled-garden.service';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import { IMikrotikClientFactory, getDefaultMikrotikClientFactory } from '../network/mikrotik';

const routerIdParamSchema = z.object({
  routerId: z.string().trim().min(1, 'routerId est obligatoire'),
});

const routerBackupParamsSchema = z.object({
  routerId: z.string().trim().min(1, 'routerId est obligatoire'),
  backupId: z.string().trim().min(1, 'backupId est obligatoire'),
});

const filePreviewQuerySchema = z.object({
  path: z.string().trim().min(1, 'Le chemin du fichier "path" est obligatoire'),
});

const LIVE_PREVIEW_PATH_REGEX = /^(?!.*\.\.)(?!\/)[A-Za-z0-9_\-./ ]{1,160}$/;
export const livePreviewBodySchema = z
  .object({
    files: z
      .record(z.string().max(1_000_000, 'Fichier trop volumineux pour l\'aperçu (1 Mo maximum)'))
      .optional()
      .refine((files) => !files || Object.keys(files).length <= 40, {
        message: 'Trop de fichiers envoyés pour l\'aperçu (40 maximum)',
      })
      .refine((files) => !files || Object.keys(files).every((p) => LIVE_PREVIEW_PATH_REGEX.test(p)), {
        message: 'Chemin de fichier invalide pour l\'aperçu',
      }),
    simError: z.boolean().optional(),
  })
  .strict();

const STUDIO_PATH = z
  .string()
  .trim()
  .regex(LIVE_PREVIEW_PATH_REGEX, 'Chemin de fichier invalide (lettres, chiffres, - _ . / uniquement)');
export const studioAssetBodySchema = z
  .object({
    path: STUDIO_PATH,
    // 2 Mo binaires ≈ 2,8 Mo en base64
    contentBase64: z.string().min(1).max(2_900_000, 'Fichier trop volumineux (2 Mo maximum)'),
  })
  .strict();
const studioFileQuerySchema = z.object({ path: STUDIO_PATH });
// ZIP de 7 Mo au plus ≈ 9,4 Mo en base64 (le corps JSON est limité à 10 Mo)
const draftZipImportBodySchema = z
  .object({ contentBase64: z.string().min(1).max(9_400_000, 'Archive trop volumineuse (7 Mo maximum)') })
  .strict();
const studioRenameBodySchema = z.object({ from: STUDIO_PATH, to: STUDIO_PATH }).strict();

const publishConfirmBodySchema = z.object({
  confirmed: z.literal(true, {
    errorMap: () => ({
      message: 'Confirmation explicite obligatoire (`confirmed: true`)',
    }),
  }),
  expectedPackageHash: z.string().trim().min(1).optional(),
  notes: z.string().trim().max(300).optional(),
  removeRemotePaths: z.array(z.string().trim().min(1).max(300)).max(500).optional(),
});

export const createCaptivePortalRouter = (
  customService?: CaptivePortalFileService,
  customMikrotikFactory?: IMikrotikClientFactory,
  customStorageRootDir?: string,
  customDraftService?: CaptivePortalDraftService,
  customPublishService?: CaptivePortalPublishService
): Router => {
  const router = Router();

  const mikrotikFactory = customMikrotikFactory || getDefaultMikrotikClientFactory();
  const routerRepo = new FirestoreRouterRepository();
  const zoneRepo = new FirestoreWifiZoneRepository();
  const auditLogRepo = new FirestoreAuditLogRepository();
  const uniqueLockRepo = new FirestoreUniqueLockRepository();
  const backupRepo = new FirestoreHotspotPortalBackupRepository();
  const draftRepo = new FirestoreHotspotPortalDraftRepository();
  const publicationRepo = new FirestoreHotspotPortalPublicationRepository();

  const service =
    customService ||
    new CaptivePortalFileService(
      routerRepo,
      zoneRepo,
      backupRepo,
      auditLogRepo,
      mikrotikFactory,
      undefined,
      customStorageRootDir
    );

  const draftService =
    customDraftService ||
    new CaptivePortalDraftService(
      routerRepo,
      backupRepo,
      draftRepo,
      auditLogRepo,
      customStorageRootDir,
      service
    );

  const publishService =
    customPublishService ||
    new CaptivePortalPublishService(
      routerRepo,
      backupRepo,
      draftRepo,
      publicationRepo,
      auditLogRepo,
      mikrotikFactory,
      service,
      uniqueLockRepo,
      undefined,
      customStorageRootDir
    );

  // Composants fonctionnels Mikxalink (data-mx) ajoutés automatiquement aux portails publiés
  if (!customPublishService) {
    const portalRuntimeResolver = createPortalRuntimeContextResolver({
      catalogService: new PublicCatalogService(new FirestorePlanRepository(), routerRepo, zoneRepo),
      routerRepo,
    });
    publishService.setPortalRuntimeContextResolver(portalRuntimeResolver);
    if (!customDraftService) draftService.setPortalRuntimeContextResolver(portalRuntimeResolver);
    const walledGardenService = new MikrotikWalledGardenService({
      routerRepo,
      clientFactory: mikrotikFactory,
    });
    publishService.setPurchaseJourneyWalledGardenEnsurer(async (routerId) => {
      const sync = await walledGardenService.syncPurchaseJourneyRules(routerId, {
        includeFontsCdn: true,
        includeHttpsIpRules: true,
        includeMoneyFusion: true,
      });
      if (sync.status === 'ready') {
        return null;
      }
      const details =
        sync.report.syncPlan.unresolvableConflicts.join(' ; ') ||
        "certaines autorisations n'ont pas pu être ajoutées";
      return `Walled Garden du parcours d'achat incomplet (${details}). Les clients risquent de ne pas pouvoir payer avant d'être connectés : vérifiez le Walled Garden depuis la fiche du routeur.`;
    });
  }

  const controller = new CaptivePortalController(service);
  const draftController = new CaptivePortalDraftController(draftService);
  const publishController = new CaptivePortalPublishController(publishService);

  // =========================================================================
  // ROUTES MISSION 05.15-A (EXPLORATION & SAUVEGARDE LECTURE SEULE)
  // =========================================================================

  // GET /api/v1/admin/captive-portals/routers
  router.get(
    '/routers',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    controller.listRouters
  );

  // GET /api/v1/admin/captive-portals/routers/:routerId/files
  router.get(
    '/routers/:routerId/files',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema }),
    controller.exploreRouterHotspotFiles
  );

  // GET /api/v1/admin/captive-portals/routers/:routerId/files/preview?path=...
  router.get(
    '/routers/:routerId/files/preview',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema, query: filePreviewQuerySchema }),
    controller.previewRouterHotspotFile
  );

  // GET /api/v1/admin/captive-portals/routers/:routerId/files/download?path=...
  router.get(
    '/routers/:routerId/files/download',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema, query: filePreviewQuerySchema }),
    controller.downloadRouterHotspotFile
  );

  // POST /api/v1/admin/captive-portals/routers/:routerId/retrieve
  router.post(
    '/routers/:routerId/retrieve',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema }),
    controller.retrieveAndBackupHotspotPortal
  );

  // GET /api/v1/admin/captive-portals/routers/:routerId/backups
  router.get(
    '/routers/:routerId/backups',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema }),
    controller.listRouterBackups
  );

  // GET /api/v1/admin/captive-portals/routers/:routerId/backups/:backupId
  router.get(
    '/routers/:routerId/backups/:backupId',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerBackupParamsSchema }),
    controller.getBackupDetails
  );

  // GET /api/v1/admin/captive-portals/routers/:routerId/backups/:backupId/files/preview?path=...
  router.get(
    '/routers/:routerId/backups/:backupId/files/preview',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerBackupParamsSchema, query: filePreviewQuerySchema }),
    controller.previewBackupFile
  );

  // =========================================================================
  // ROUTES MISSION 05.15-B (ÉDITEUR VISUEL, ÉDITEUR DE CODE & PRÉVISUALISATION)
  // =========================================================================

  // GET /api/v1/admin/captive-portals/routers/:routerId/draft
  router.get(
    '/routers/:routerId/draft',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema }),
    draftController.getDraft
  );

  // POST /api/v1/admin/captive-portals/routers/:routerId/draft/init
  router.post(
    '/routers/:routerId/draft/init',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema }),
    draftController.initDraft
  );

  // PUT /api/v1/admin/captive-portals/routers/:routerId/draft/visual
  router.put(
    '/routers/:routerId/draft/visual',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema }),
    draftController.updateVisualConfig
  );

  // GET /api/v1/admin/captive-portals/routers/:routerId/draft/files/content?path=...
  router.get(
    '/routers/:routerId/draft/files/content',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema }),
    draftController.getDraftFileContent
  );

  // PUT /api/v1/admin/captive-portals/routers/:routerId/draft/files/content
  router.put(
    '/routers/:routerId/draft/files/content',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema }),
    draftController.saveDraftFileContent
  );

  // POST /api/v1/admin/captive-portals/routers/:routerId/draft/files
  router.post(
    '/routers/:routerId/draft/files',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema }),
    draftController.createDraftFile
  );

  // Studio : images et polices, suppression, renommage
  router.post(
    '/routers/:routerId/draft/assets',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema, body: studioAssetBodySchema }),
    draftController.uploadDraftAsset
  );
  router.post(
    '/routers/:routerId/draft/import',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema, body: draftZipImportBodySchema }),
    draftController.importDraftZip
  );
  router.delete(
    '/routers/:routerId/draft/files',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema, query: studioFileQuerySchema }),
    draftController.deleteDraftFile
  );
  router.post(
    '/routers/:routerId/draft/files/rename',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema, body: studioRenameBodySchema }),
    draftController.renameDraftFile
  );

  // POST /api/v1/admin/captive-portals/routers/:routerId/draft/save
  router.post(
    '/routers/:routerId/draft/save',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema }),
    draftController.saveDraftState
  );

  // POST /api/v1/admin/captive-portals/routers/:routerId/draft/reset
  router.post(
    '/routers/:routerId/draft/reset',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema }),
    draftController.resetDraft
  );

  // GET /api/v1/admin/captive-portals/routers/:routerId/draft/preview
  router.get(
    '/routers/:routerId/draft/preview',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema }),
    draftController.previewPortal
  );

  // POST /api/v1/admin/captive-portals/routers/:routerId/draft/preview (aperçu en direct du studio)
  router.post(
    '/routers/:routerId/draft/preview',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema, body: livePreviewBodySchema }),
    draftController.previewPortalLive
  );

  // GET /api/v1/admin/captive-portals/routers/:routerId/draft/export (archive ZIP du brouillon)
  router.get(
    '/routers/:routerId/draft/export',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema }),
    draftController.exportDraft
  );

  // GET /api/v1/admin/captive-portals/routers/:routerId/draft/files/raw?path=...
  router.get(
    '/routers/:routerId/draft/files/raw',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema }),
    draftController.serveRawDraftAsset
  );

  // =========================================================================
  // ROUTES MISSION 05.24-B (PUBLICATION RÉELLE & RESTAURATION SUR MIKROTIK)
  // =========================================================================

  // GET /api/v1/admin/captive-portals/routers/:routerId/publications
  router.get(
    '/routers/:routerId/publications',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema }),
    publishController.getPublicationStatusAndHistory
  );

  // GET /api/v1/admin/captive-portals/routers/:routerId/publish/preflight
  router.get(
    '/routers/:routerId/publish/progress',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema }),
    publishController.getOperationProgress
  );

  router.get(
    '/routers/:routerId/publish/preflight',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema }),
    publishController.getPublishPreflight
  );

  // POST /api/v1/admin/captive-portals/routers/:routerId/publish
  router.post(
    '/routers/:routerId/publish',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerIdParamSchema, body: publishConfirmBodySchema }),
    publishController.publishDraftToRouter
  );

  // POST /api/v1/admin/captive-portals/routers/:routerId/backups/:backupId/restore
  router.post(
    '/routers/:routerId/backups/:backupId/restore',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: routerBackupParamsSchema, body: publishConfirmBodySchema }),
    publishController.restoreBackupToRouter
  );

  return router;
};

export const captivePortalRoutes = createCaptivePortalRouter();
