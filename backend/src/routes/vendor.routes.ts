import { Router } from 'express';
import { VendorController } from '../controllers/vendor.controller';
import { VendorService } from '../services/vendor.service';
import {
  FirestoreVendorRepository,
  FirestorePointOfSaleRepository,
  FirestoreAuditLogRepository,
  FirestoreUniqueLockRepository,
} from '../repositories/firestore';
import { IVendorRepository } from '../repositories/interfaces/repository.interfaces';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import {
  createVendorSchema,
  updateVendorSchema,
  acceptVendorInvitationSchema,
  verifyInvitationQuerySchema,
  updateVendorStatusSchema,
} from '../domain/schemas/infrastructure.schema';
import { idParamSchema } from '../domain/schemas/common.schema';

export const createVendorRouter = (
  customService?: VendorService,
  customVendorRepo?: IVendorRepository
): Router => {
  const router = Router();

  const vendorRepo = customVendorRepo || new FirestoreVendorRepository();
  const posRepo = new FirestorePointOfSaleRepository();

  const vendorService =
    customService ||
    new VendorService(
      vendorRepo,
      posRepo,
      new FirestoreAuditLogRepository(),
      new FirestoreUniqueLockRepository()
    );

  const controller = new VendorController(vendorService, vendorRepo);

  // 1. INVITATIONS (Doivent être déclarées AVANT /:id)
  // GET /api/v1/vendors/invitations/verify (Public : vérifie un token sans authentification)
  router.get(
    '/invitations/verify',
    validateRequest({ query: verifyInvitationQuerySchema }),
    controller.verifyInvitation
  );

  // POST /api/v1/vendors/invitations/accept (Requiert authentification Clerk)
  router.post(
    '/invitations/accept',
    requireAuth(),
    validateRequest({ body: acceptVendorInvitationSchema }),
    controller.acceptInvitation
  );

  // 2. LISTE & CRÉATION DES VENDEURS
  // GET /api/v1/vendors (Super Admin, Admin & Vendeur cloisonné)
  router.get(
    '/',
    requireAuth(),
    requireRole(['super_admin', 'admin', 'vendor']),
    controller.listVendors
  );

  // POST /api/v1/vendors (Super Admin & Admin)
  router.post(
    '/',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ body: createVendorSchema }),
    controller.createVendor
  );

  // 3. ACTIONS INDIVIDUELLES SUR UN VENDEUR
  // POST /api/v1/vendors/:id/invite (Générer / Renvoyer une invitation)
  router.post(
    '/:id/invite',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    controller.inviteVendor
  );

  // POST /api/v1/vendors/:id/revoke-invitation (Révoquer l'invitation en cours)
  router.post(
    '/:id/revoke-invitation',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    controller.revokeInvitation
  );

  // PATCH /api/v1/vendors/:id/status (Suspendre / Réactiver le compte)
  router.patch(
    '/:id/status',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: updateVendorStatusSchema }),
    controller.updateStatus
  );

  // GET /api/v1/vendors/:id (Super Admin, Admin & Vendeur cloisonné)
  router.get(
    '/:id',
    requireAuth(),
    requireRole(['super_admin', 'admin', 'vendor']),
    validateRequest({ params: idParamSchema }),
    controller.getVendorById
  );

  // PATCH /api/v1/vendors/:id (Super Admin & Admin)
  router.patch(
    '/:id',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: updateVendorSchema }),
    controller.updateVendor
  );

  return router;
};

export const vendorRoutes = createVendorRouter();
