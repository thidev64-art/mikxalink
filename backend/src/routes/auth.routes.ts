import { Router } from 'express';
import { AuthController } from '../controllers/auth.controller';
import { requireAuth } from '../middlewares/auth';
import { FirestoreVendorRepository } from '../repositories/firestore';
import { IVendorRepository } from '../repositories/interfaces/repository.interfaces';

export const createAuthRouter = (customVendorRepo?: IVendorRepository): Router => {
  const router = Router();
  const vendorRepo = customVendorRepo || new FirestoreVendorRepository();
  const controller = new AuthController(vendorRepo);

  // GET /api/v1/auth/me : Profil utilisateur et rôle vérifié
  router.get('/me', requireAuth(vendorRepo), controller.getMe);

  return router;
};

export const authRoutes = createAuthRouter();

