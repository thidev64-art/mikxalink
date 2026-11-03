import { Request, Response, NextFunction } from 'express';
import { IVendorRepository } from '../repositories/interfaces/repository.interfaces';
import { getExecutionContext } from './context.helper';
import { UserRole } from '../middlewares/auth';

export interface AuthUserProfileResponse {
  id: string;
  email: string | null;
  role: UserRole;
  isSuperAdmin: boolean;
  isAdmin: boolean;
  isVendor: boolean;
  vendor?: {
    id: string;
    fullName: string;
    businessName: string | null;
    phone: string;
    pointOfSaleIds: string[];
    status: string;
    activationStatus: string;
  } | null;
}

export class AuthController {
  constructor(private vendorRepo?: IVendorRepository) {}

  /**
   * GET /api/v1/auth/me
   * Retourne le profil vérifié de l'utilisateur connecté avec son rôle consolidé.
   */
  getMe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const authUser = req.authenticatedUser;

      if (!authUser || !authUser.userId || authUser.userId === 'anonymous') {
        res.status(401).json({
          success: false,
          error: {
            code: 'UNAUTHORIZED',
            message: 'Session utilisateur introuvable ou non authentifiée',
          },
        });
        return;
      }

      let vendorData: AuthUserProfileResponse['vendor'] = null;

      // Si le repository vendor est disponible, chercher si l'utilisateur est un vendeur associé
      if (this.vendorRepo) {
        const vendor = await this.vendorRepo.findByUserId(authUser.userId);
        if (vendor) {
          vendorData = {
            id: vendor.id,
            fullName: vendor.fullName,
            businessName: vendor.businessName || null,
            phone: vendor.phone,
            pointOfSaleIds: vendor.pointOfSaleIds || [],
            status: vendor.status,
            activationStatus: vendor.activationStatus,
          };
        }
      }

      const role = authUser.role;

      const profile: AuthUserProfileResponse = {
        id: authUser.userId,
        email: authUser.email || null,
        role,
        isSuperAdmin: role === 'super_admin',
        isAdmin: role === 'super_admin' || role === 'admin',
        isVendor: role === 'vendor',
        vendor: vendorData,
      };

      res.status(200).json({
        success: true,
        data: profile,
      });
    } catch (error) {
      next(error);
    }
  };
}
