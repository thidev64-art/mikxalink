import { useUser, useAuth, useClerk } from '@clerk/clerk-react';
import type { AppUser, AuthContextState, UserRole } from '@/types/auth';
import { useEffect, useMemo, useState, useCallback } from 'react';
import { apiClient } from '@/services/apiClient';

export const CLERK_PUBLISHABLE_KEY = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY || '';
export const isClerkConfigured = Boolean(
  CLERK_PUBLISHABLE_KEY &&
  CLERK_PUBLISHABLE_KEY.trim() !== '' &&
  !CLERK_PUBLISHABLE_KEY.includes('pk_test_...')
);

export function loginAsDev(role: UserRole = 'super_admin'): void {
  sessionStorage.setItem('tikwifi_dev_user', role);
  if (role === 'super_admin') {
    window.location.href = '/super-admin/dashboard';
  } else if (role === 'admin') {
    window.location.href = '/admin/dashboard';
  } else {
    window.location.href = '/vendor/dashboard';
  }
}

export function logoutDev(): void {
  sessionStorage.removeItem('tikwifi_dev_user');
  window.location.href = '/login';
}

/**
 * Hook centralisant les informations d'authentification utilisateur et le contrôle de rôle RBAC.
 */
export function useAuthUser(): AuthContextState {
  const [devRole, setDevRole] = useState<UserRole | null>(() => {
    return (sessionStorage.getItem('tikwifi_dev_user') as UserRole) || null;
  });

  const handleDevSignOut = useCallback(async () => {
    sessionStorage.removeItem('tikwifi_dev_user');
    setDevRole(null);
    window.location.href = '/login';
  }, []);

  // 1. Session de développement locale (Bypass pour tests visuels rapides des 3 rôles)
  if (devRole) {
    apiClient.setTokenProvider(async () => `dev_${devRole}`);

    const isSuper = devRole === 'super_admin';
    const isAdmin = devRole === 'admin';
    const isVendor = devRole === 'vendor';

    const mockUser: AppUser = {
      id: isSuper ? 'usr_super_admin' : isAdmin ? 'usr_admin_ops' : 'usr_vendor_demo',
      email: isSuper ? 'superadmin@tikwifi.local' : isAdmin ? 'admin@tikwifi.local' : 'vendeur@tikwifi.local',
      firstName: isSuper ? 'Super' : isAdmin ? 'Admin' : 'Vendeur',
      lastName: isSuper ? 'Admin' : isAdmin ? 'Opérationnel' : 'TikWiFi',
      fullName: isSuper
        ? 'Super Admin (Technique)'
        : isAdmin
        ? 'Admin Opérationnel'
        : 'Vendeur (Démo)',
      role: devRole,
      imageUrl: null,
      phone: null,
    };

    return {
      user: mockUser,
      role: devRole,
      isLoaded: true,
      isSignedIn: true,
      isSuperAdmin: isSuper,
      isAdmin: isSuper || isAdmin,
      isVendor: isVendor,
      getToken: async () => `dev_${devRole}`,
      signOut: handleDevSignOut,
    };
  }

  // 2. Si Clerk n'est pas configuré, renvoyer un état dégradé sécurisé
  if (!isClerkConfigured) {
    return {
      user: null,
      role: 'client',
      isLoaded: true,
      isSignedIn: false,
      isSuperAdmin: false,
      isAdmin: false,
      isVendor: false,
      getToken: async () => null,
      signOut: async () => {},
    };
  }

  // 3. Authentification réelle via Clerk SDK
  const { isLoaded: isUserLoaded, isSignedIn, user } = useUser();
  const { getToken, isLoaded: isAuthLoaded } = useAuth();
  const { signOut } = useClerk();

  // Brancher le fournisseur de jeton Clerk sur apiClient dès que le hook est actif
  useEffect(() => {
    if (isSignedIn) {
      apiClient.setTokenProvider(async () => {
        return getToken();
      });
    } else {
      apiClient.setTokenProvider(async () => null);
    }
  }, [isSignedIn, getToken]);

  const appUser: AppUser | null = useMemo(() => {
    if (!isSignedIn || !user) return null;

    // Détermination du rôle à partir des métadonnées publiques Clerk (ex: publicMetadata.role)
    const metadataRole = (user.publicMetadata?.role as string) || (user.unsafeMetadata?.role as string);
    const role: UserRole =
      metadataRole === 'super_admin'
        ? 'super_admin'
        : metadataRole === 'admin'
        ? 'admin'
        : metadataRole === 'vendor'
        ? 'vendor'
        : 'admin'; // Défaut admin pour les utilisateurs connectés sans métadonnées explicites

    const primaryEmail = user.primaryEmailAddress?.emailAddress || null;
    const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ') || primaryEmail || 'Utilisateur';

    return {
      id: user.id,
      email: primaryEmail,
      firstName: user.firstName,
      lastName: user.lastName,
      fullName,
      role,
      imageUrl: user.imageUrl,
      phone: user.primaryPhoneNumber?.phoneNumber || null,
    };
  }, [isSignedIn, user]);

  const isLoaded = isUserLoaded && isAuthLoaded;
  const currentRole = appUser?.role || 'client';

  return {
    user: appUser,
    role: currentRole,
    isLoaded,
    isSignedIn: Boolean(isSignedIn),
    isSuperAdmin: currentRole === 'super_admin',
    isAdmin: currentRole === 'admin' || currentRole === 'super_admin',
    isVendor: currentRole === 'vendor',
    getToken,
    signOut: async () => {
      await signOut();
    },
  };
}
