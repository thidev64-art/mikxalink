export type UserRole = 'super_admin' | 'admin' | 'vendor' | 'client';

export interface AppUser {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  fullName: string;
  role: UserRole;
  imageUrl?: string | null;
  phone?: string | null;
  vendorId?: string | null;
  vendorBusinessName?: string | null;
}

export interface AuthContextState {
  user: AppUser | null;
  role: UserRole;
  isLoaded: boolean;
  isSignedIn: boolean;
  isSuperAdmin: boolean;
  isAdmin: boolean;
  isVendor: boolean;
  getToken: () => Promise<string | null>;
  signOut: () => Promise<void>;
}
