import { Router } from 'express';
import { WithdrawalController } from '../controllers/withdrawal.controller';
import { WithdrawalService } from '../services/withdrawal.service';
import {
  FirestoreWithdrawalRepository,
  FirestoreCommissionRepository,
  FirestoreVendorRepository,
  FirestoreAuditLogRepository,
  FirestoreUniqueLockRepository,
  FirestoreNotificationRepository,
} from '../repositories/firestore';
import { NotificationService } from '../services/notification.service';
import {
  IWithdrawalRepository,
  ICommissionRepository,
  IVendorRepository,
  IAuditLogRepository,
} from '../repositories/interfaces/repository.interfaces';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import {
  approveWithdrawalSchema,
  rejectWithdrawalSchema,
  confirmWithdrawalPayoutSchema,
  listWithdrawalsQuerySchema,
} from '../domain/schemas/withdrawal.schema';
import { idParamSchema } from '../domain/schemas/common.schema';

export const createWithdrawalRouter = (
  customService?: WithdrawalService,
  customVendorRepo?: IVendorRepository
): Router => {
  const router = Router();

  const withdrawalRepo: IWithdrawalRepository = new FirestoreWithdrawalRepository();
  const commissionRepo: ICommissionRepository = new FirestoreCommissionRepository();
  const vendorRepo: IVendorRepository = customVendorRepo || new FirestoreVendorRepository();
  const auditRepo: IAuditLogRepository = new FirestoreAuditLogRepository();
  const lockRepo = new FirestoreUniqueLockRepository();

  const notifService = new NotificationService(new FirestoreNotificationRepository());
  const withdrawalService =
    customService ||
    new WithdrawalService(withdrawalRepo, commissionRepo, vendorRepo, auditRepo, lockRepo, notifService);

  const controller = new WithdrawalController(withdrawalService, vendorRepo);

  // GET /api/v1/admin/withdrawals (Super Admin & Admin)
  router.get(
    '/',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ query: listWithdrawalsQuerySchema }),
    controller.listAllWithdrawals
  );

  // PATCH /api/v1/admin/withdrawals/:id/approve (Super Admin & Admin)
  router.patch(
    '/:id/approve',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: approveWithdrawalSchema }),
    controller.approveWithdrawal
  );

  // PATCH /api/v1/admin/withdrawals/:id/reject (Super Admin & Admin)
  router.patch(
    '/:id/reject',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: rejectWithdrawalSchema }),
    controller.rejectWithdrawal
  );

  // POST /api/v1/admin/withdrawals/:id/payout (Super Admin & Admin)
  router.post(
    '/:id/payout',
    requireAuth(),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: idParamSchema, body: confirmWithdrawalPayoutSchema }),
    controller.confirmPayout
  );

  return router;
};

export const withdrawalRoutes = createWithdrawalRouter();

