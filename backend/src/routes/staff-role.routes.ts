import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth, requireRole, forgetAdminRoleForEmail } from '../middlewares/auth';
import { FirestoreAuditLogRepository } from '../repositories/firestore';
import { getExecutionContext } from '../controllers/context.helper';
import { FirestoreStaffRoleRepository, StaffRoleService } from '../services/staff-role.service';

/** Équipe d'administration : nommer / retirer des admins (super admin uniquement). */
export const createStaffRoleRouter = (customService?: StaffRoleService): Router => {
  const router = Router();
  const service =
    customService || new StaffRoleService(
      new FirestoreStaffRoleRepository(),
      new FirestoreAuditLogRepository(),
      forgetAdminRoleForEmail
    );

  // GET /api/v1/staff-roles
  router.get('/', requireAuth(), requireRole(['super_admin']), async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ success: true, data: await service.list(getExecutionContext(req)) });
    } catch (err) {
      next(err);
    }
  });

  // PUT /api/v1/staff-roles  { email, role: 'admin' | 'super_admin' }
  router.put('/', requireAuth(), requireRole(['super_admin']), async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.status(200).json({ success: true, data: await service.grant(req.body, getExecutionContext(req)) });
    } catch (err) {
      next(err);
    }
  });

  // DELETE /api/v1/staff-roles/:email
  router.delete(
    '/:email',
    requireAuth(),
    requireRole(['super_admin']),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        res
          .status(200)
          .json({ success: true, data: await service.revoke(String(req.params.email), getExecutionContext(req)) });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
};

export const staffRoleRoutes = createStaffRoleRouter();
