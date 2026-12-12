import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middlewares/auth';
import { validateRequest } from '../middlewares/validateRequest';
import { getExecutionContext } from '../controllers/context.helper';
import { VendorCashService } from '../services/vendor-cash.service';
import { getDefaultVendorCashService } from '../services/default-vendor-cash';
import { IVendorRepository } from '../repositories/interfaces/repository.interfaces';
import {
  updateVendorCashSettingsSchema,
  recordVendorRemittanceSchema,
} from '../services/vendor-cash.service';

const vendorIdParamSchema = z.object({ vendorId: z.string().min(1).max(64) });

/**
 * Caisse des vendeurs /api/v1/vendor-cash
 * - Administration : dette de chaque vendeur, versements, réglages du plafond.
 * - Vendeur : sa propre caisse en lecture seule (/me).
 */
export const createVendorCashRouter = (
  customService?: VendorCashService,
  customVendorRepo?: IVendorRepository
): Router => {
  const router = Router();
  const service = () => customService || getDefaultVendorCashService();
  const handle =
    (fn: (req: Request) => Promise<unknown>, status = 200) =>
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const data = await fn(req);
        res.status(status).json({ success: true, data });
      } catch (error) {
        next(error);
      }
    };

  // GET /api/v1/vendor-cash/me (Vendeur : sa caisse)
  router.get(
    '/me',
    requireAuth(customVendorRepo),
    requireRole(['vendor']),
    handle((req) => service().getMyCash(getExecutionContext(req)))
  );

  // GET /api/v1/vendor-cash (Administration : tous les vendeurs)
  router.get(
    '/',
    requireAuth(customVendorRepo),
    requireRole(['super_admin', 'admin']),
    handle((req) => service().getOverview(getExecutionContext(req)))
  );

  // PUT /api/v1/vendor-cash/settings
  router.put(
    '/settings',
    requireAuth(customVendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ body: updateVendorCashSettingsSchema }),
    handle((req) => service().updateSettings(req.body, getExecutionContext(req)))
  );

  // GET /api/v1/vendor-cash/:vendorId
  router.get(
    '/:vendorId',
    requireAuth(customVendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: vendorIdParamSchema }),
    handle((req) => service().getVendorDetail(String(req.params.vendorId), getExecutionContext(req)))
  );

  // POST /api/v1/vendor-cash/:vendorId/remittances (Enregistrer un versement)
  router.post(
    '/:vendorId/remittances',
    requireAuth(customVendorRepo),
    requireRole(['super_admin', 'admin']),
    validateRequest({ params: vendorIdParamSchema, body: recordVendorRemittanceSchema }),
    handle(
      (req) => service().recordRemittance(String(req.params.vendorId), req.body, getExecutionContext(req)),
      201
    )
  );

  return router;
};

export const vendorCashRoutes = createVendorCashRouter();
