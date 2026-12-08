import { Router } from 'express';
import { VendorController } from '../controllers/vendor.controller';
import { VendorService } from '../services/vendor.service';
import { WithdrawalService } from '../services/withdrawal.service';
import {
  FirestoreVendorRepository,
  FirestorePointOfSaleRepository,
  FirestoreTicketBatchRepository,
  FirestoreBatchAssignmentRepository,
  FirestoreTicketRepository,
  FirestoreCommissionRepository,
  FirestoreWithdrawalRepository,
  FirestoreAuditLogRepository,
  FirestoreUniqueLockRepository,
  FirestoreTransactionRunner,
  FirestoreNotificationRepository,
  FirestoreSaleRepository,
} from '../repositories/firestore';
import { NotificationService } from '../services/notification.service';
import { getDefaultTicketUsageSyncService } from '../services/default-usage-sync';
import { MikrotikTicketUsageSyncService } from '../services/mikrotik-ticket-usage-sync.service';
import {
  IVendorRepository,
  IPointOfSaleRepository,
  ITicketBatchRepository,
  ITicketRepository,
  ICommissionRepository,
  IWithdrawalRepository,
  ISaleRepository,
} from '../repositories/interfaces/repository.interfaces';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import {
  createVendorSchema,
  updateVendorSchema,
  acceptVendorInvitationSchema,
  verifyInvitationQuerySchema,
  updateVendorStatusSchema,
  archiveEntitySchema,
} from '../domain/schemas/infrastructure.schema';
import { requestWithdrawalSchema } from '../domain/schemas/withdrawal.schema';
import { idParamSchema } from '../domain/schemas/common.schema';

export const createVendorRouter = (
  customService?: VendorService,
  customVendorRepo?: IVendorRepository,
  customPosRepo?: IPointOfSaleRepository,
  customBatchRepo?: ITicketBatchRepository,
  customTicketRepo?: ITicketRepository,
  customCommissionRepo?: ICommissionRepository,
  customWithdrawalService?: WithdrawalService,
  customUsageSyncService?: MikrotikTicketUsageSyncService,
  customSaleRepo?: ISaleRepository
): Router => {
  const router = Router();

  const vendorRepo = customVendorRepo || new FirestoreVendorRepository();
  const posRepo = customPosRepo || new FirestorePointOfSaleRepository();
  const batchRepo = customBatchRepo || new FirestoreTicketBatchRepository();
  const ticketRepo = customTicketRepo || new FirestoreTicketRepository();
  const commissionRepo = customCommissionRepo || new FirestoreCommissionRepository();
  const auditRepo = new FirestoreAuditLogRepository();
  const lockRepo = new FirestoreUniqueLockRepository();

  const withdrawalRepo: IWithdrawalRepository = new FirestoreWithdrawalRepository();
  const notifService = new NotificationService(new FirestoreNotificationRepository());
  const withdrawalService =
    customWithdrawalService ||
    new WithdrawalService(withdrawalRepo, commissionRepo, vendorRepo, auditRepo, lockRepo, notifService);

  const vendorService =
    customService ||
    new VendorService(
      vendorRepo,
      posRepo,
      auditRepo,
      lockRepo,
      new FirestoreTransactionRunner(),
      batchRepo,
      commissionRepo,
      withdrawalRepo,
      new FirestoreBatchAssignmentRepository()
    );

  const usageSyncService =
    customUsageSyncService !== undefined
      ? customUsageSyncService
      : customVendorRepo || customBatchRepo || customTicketRepo
        ? undefined
        : getDefaultTicketUsageSyncService();
  const saleRepo =
    customSaleRepo ||
    (customVendorRepo || customBatchRepo || customTicketRepo
      ? undefined
      : new FirestoreSaleRepository());

  const controller = new VendorController(
    vendorService,
    vendorRepo,
    posRepo,
    batchRepo,
    ticketRepo,
    commissionRepo,
    withdrawalService,
    usageSyncService,
    saleRepo
  );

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
    requireAuth(vendorRepo),
    validateRequest({ body: acceptVendorInvitationSchema }),
    controller.acceptInvitation
  );

  // 2. ESPACE VENDEUR MÉTIER (/me/...)
  // GET /api/v1/vendors/me/dashboard (Page 1 — Accueil Vendeur)
  router.get(
    '/me/dashboard',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin', 'vendor']),
    controller.getVendorDashboard
  );

  // GET /api/v1/vendors/me/point-of-sale (Page 2 — Mon Point de Vente)
  router.get(
    '/me/point-of-sale',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin', 'vendor']),
    controller.getMyPointOfSale
  );

  // GET /api/v1/vendors/me/tickets (Page 3 — Mes Tickets)
  router.get(
    '/me/tickets',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin', 'vendor']),
    controller.getMyTickets
  );

  // POST /api/v1/vendors/me/tickets/sync (Synchronisation immédiate d'utilisation MikroTik pour le vendeur)
  router.post(
    '/me/tickets/sync',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin', 'vendor']),
    controller.syncMyTicketsUsage
  );

  // GET /api/v1/vendors/me/tickets/:id (Page 3 Action — Vendre un ticket / Détails sécurisés)
  router.get(
    '/me/tickets/:id',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin', 'vendor']),
    validateRequest({ params: idParamSchema }),
    controller.getTicketForSale
  );

  // POST /api/v1/vendors/me/withdrawals (Page 4 — Demander un retrait)
  router.post(
    '/me/withdrawals',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin', 'vendor']),
    validateRequest({ body: requestWithdrawalSchema }),
    controller.requestWithdrawal
  );

  // GET /api/v1/vendors/me/withdrawals (Page 4 — Historique des retraits)
  router.get(
    '/me/withdrawals',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin', 'vendor']),
    controller.getMyWithdrawals
  );

  // GET /api/v1/vendors/me/balance (Page 4 — Solde détaillé)
  router.get(
    '/me/balance',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin', 'vendor']),
    controller.getMyBalance
  );

  // 3. LISTE & CRÉATION DES VENDEURS
  // GET /api/v1/vendors (Super Admin, Admin & Vendeur cloisonné)
  router.get(
    '/',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin', 'vendor']),
    controller.listVendors
  );

  // POST /api/v1/vendors (Super Admin & Admin)
  router.post(
    '/',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ body: createVendorSchema }),
    controller.createVendor
  );

  // 4. ACTIONS INDIVIDUELLES SUR UN VENDEUR
  // POST /api/v1/vendors/:id/invite (Générer / Renvoyer une invitation)
  router.post(
    '/:id/invite',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    controller.inviteVendor
  );

  // POST /api/v1/vendors/:id/revoke-invitation (Révoquer l'invitation en cours)
  router.post(
    '/:id/revoke-invitation',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    controller.revokeInvitation
  );

  // PATCH /api/v1/vendors/:id/status (Suspendre / Réactiver le compte)
  router.patch(
    '/:id/status',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: updateVendorStatusSchema }),
    controller.updateStatus
  );

  // GET /api/v1/vendors/:id/wallet (Portefeuille et mouvements vendeur - Super Admin, Admin & Vendeur cloisonné)
  router.get(
    '/:id/wallet',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin', 'vendor']),
    validateRequest({ params: idParamSchema }),
    controller.getVendorWallet
  );

  // GET /api/v1/vendors/:id/dependencies (Super Admin & Admin)
  router.get(
    '/:id/dependencies',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    controller.getDependencies
  );

  // POST /api/v1/vendors/:id/archive (Super Admin & Admin)
  router.post(
    '/:id/archive',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: archiveEntitySchema }),
    controller.archiveVendor
  );

  // GET /api/v1/vendors/:id (Super Admin, Admin & Vendeur cloisonné)
  router.get(
    '/:id',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin', 'vendor']),
    validateRequest({ params: idParamSchema }),
    controller.getVendorById
  );

  // PATCH /api/v1/vendors/:id (Super Admin & Admin)
  router.patch(
    '/:id',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: updateVendorSchema }),
    controller.updateVendor
  );

  // DELETE /api/v1/vendors/:id (Super Admin & Admin — suppression protégée)
  router.delete(
    '/:id',
    requireAuth(vendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema }),
    controller.deleteVendor
  );

  return router;
};

export const vendorRoutes = createVendorRouter();
