import { apiClient } from './apiClient';
import type { UserRole } from '@/types/auth';

export interface UserVendorData {
  id: string;
  fullName: string;
  businessName: string | null;
  phone: string;
  pointOfSaleIds: string[];
  status: string;
  activationStatus: string;
}

export interface UserProfileData {
  id: string;
  email: string | null;
  role: UserRole;
  isSuperAdmin: boolean;
  isAdmin: boolean;
  isVendor: boolean;
  vendor?: UserVendorData | null;
}

export const authService = {
  /**
   * Récupère le profil consolidé de l'utilisateur connecté depuis le backend TikWiFi.
   * Valide le jeton Clerk et résout le rôle exact (super_admin, admin, vendor ou client).
   */
  async getMe(): Promise<UserProfileData> {
    return apiClient.get<UserProfileData>('/auth/me');
  },
};

