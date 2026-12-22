import { apiClient } from './apiClient';

export type StaffRole = 'admin' | 'super_admin';

export interface StaffMember {
  email: string;
  role: StaffRole;
  /** Compte fondateur défini dans la configuration du serveur : non modifiable ici. */
  locked: boolean;
  grantedByEmail: string | null;
  updatedAt: string | null;
}

/** Équipe d'administration (réservé au super admin). */
export const staffRoleService = {
  async list(): Promise<StaffMember[]> {
    return apiClient.get<StaffMember[]>('/staff-roles');
  },
  async grant(email: string, role: StaffRole): Promise<StaffMember> {
    return apiClient.put<StaffMember>('/staff-roles', { email, role });
  },
  async revoke(email: string): Promise<{ email: string; revoked: true }> {
    return apiClient.delete<{ email: string; revoked: true }>(`/staff-roles/${encodeURIComponent(email)}`);
  },
};
