import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import { createRateLimiter } from '../middlewares/rateLimiter';
import { getExecutionContext } from '../controllers/context.helper';
import { OnlinePayoutService } from '../services/online-payout.service';
import { MoneyFusionPayoutClient } from '../services/gateways/moneyfusion-payout.client';
import { NotificationService } from '../services/notification.service';
import { ONLINE_PAYOUT_MODES } from '../domain/types';
import {
  FirestoreAuditLogRepository,
  FirestoreNotificationRepository,
  FirestoreOnlinePayoutBeneficiaryRepository,
  FirestoreOnlinePayoutLedgerRepository,
  FirestoreOnlinePayoutRepository,
  FirestorePaymentRepository,
  FirestoreTransactionRunner,
} from '../repositories/firestore';

const addBeneficiarySchema = z.object({
  label: z.string().trim().min(2).max(60),
  phoneNumber: z.string().trim().min(8).max(20),
  withdrawMode: z.enum(ONLINE_PAYOUT_MODES),
});

const requestPayoutSchema = z.object({
  beneficiaryId: z.string().trim().min(3).max(80),
  amountXOF: z.number().int().min(1),
  idempotencyKey: z.string().trim().min(8).max(100),
});

const resolveSchema = z.object({ outcome: z.enum(['success', 'failed']) });
const idParam = z.object({ id: z.string().trim().min(3).max(80) });

let defaultService: OnlinePayoutService | null = null;
const getDefaultService = (): OnlinePayoutService => {
  if (!defaultService) {
    defaultService = new OnlinePayoutService(
      new FirestoreOnlinePayoutBeneficiaryRepository(),
      new FirestoreOnlinePayoutRepository(),
      new FirestoreOnlinePayoutLedgerRepository(),
      new FirestorePaymentRepository(),
      new FirestoreAuditLogRepository(),
      new FirestoreTransactionRunner(),
      new MoneyFusionPayoutClient(),
      new NotificationService(new FirestoreNotificationRepository())
    );
  }
  return defaultService;
};

type Handler = (req: Request, res: Response) => Promise<unknown>;
const wrap =
  (fn: Handler, status = 200) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await fn(req, res);
      res.status(status).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  };

/** /api/v1/admin/online-payouts : retrait des revenus en ligne (admins). */
export const createOnlinePayoutAdminRouter = (customService?: OnlinePayoutService): Router => {
  const router = Router();
  const svc = () => customService || getDefaultService();
  const admins = [requireAuth(), requireRole(['super_admin', 'admin'])];
  const payoutLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 20 });

  router.get('/summary', ...admins, wrap((req) => svc().getSummary(getExecutionContext(req))));
  router.get('/', ...admins, wrap((req) => svc().listPayouts(getExecutionContext(req))));
  router.get('/beneficiaries', ...admins, wrap((req) => svc().listBeneficiaries(getExecutionContext(req))));
  router.post(
    '/beneficiaries',
    ...admins,
    validateRequest({ body: addBeneficiarySchema }),
    wrap((req) => svc().addBeneficiary(req.body, getExecutionContext(req)), 201)
  );
  router.delete(
    '/beneficiaries/:id',
    ...admins,
    validateRequest({ params: idParam }),
    wrap((req) => svc().disableBeneficiary(req.params.id as string, getExecutionContext(req)))
  );
  router.post(
    '/',
    ...admins,
    payoutLimiter,
    validateRequest({ body: requestPayoutSchema }),
    wrap((req) => svc().requestPayout(req.body, getExecutionContext(req)), 201)
  );
  router.post(
    '/:id/refresh',
    ...admins,
    validateRequest({ params: idParam }),
    wrap((req) => svc().refreshPayout(req.params.id as string))
  );
  router.post(
    '/:id/resolve',
    ...admins,
    validateRequest({ params: idParam, body: resolveSchema }),
    wrap((req) => svc().resolveUnknownPayout(req.params.id as string, req.body.outcome, getExecutionContext(req)))
  );
  return router;
};

/**
 * /api/v1/public/payouts/webhook/moneyfusion : notification MoneyFusion d'un retrait.
 * Non signée : elle ne change rien d'elle-même, elle déclenche seulement une revérification du statut.
 */
export const createOnlinePayoutWebhookRouter = (customService?: OnlinePayoutService): Router => {
  const router = Router();
  const limiter = createRateLimiter({ windowMs: 60 * 1000, maxRequests: 60 });
  router.post('/webhook/moneyfusion', limiter, async (req: Request, res: Response) => {
    const token = typeof req.body?.tokenPay === 'string' ? req.body.tokenPay : '';
    try {
      await (customService || getDefaultService()).handleProviderWebhook(token.slice(0, 100));
    } catch {
      // répondre 200 quand même : le statut sera revérifié à la prochaine consultation
    }
    res.status(200).json({ success: true });
  });
  return router;
};

export const onlinePayoutAdminRoutes = createOnlinePayoutAdminRouter();
export const onlinePayoutWebhookRoutes = createOnlinePayoutWebhookRouter();
