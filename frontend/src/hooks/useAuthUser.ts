import { useUser, useAuth, useClerk } from '@clerk/clerk-react';
import type { AppUser, AuthContextState, UserRole } from '@/types/auth';
import { useEffect, useMemo } from 'react';
import { apiClient } from '@/services/apiClient';

export const CLERK_PUBLISHABLE_KEY = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY || '';
export const isClerkConfigured = Boolean(
  CLERK_PUBLISHABLE_KEY &&
  CLERK_PUBLISHABLE_KEY.trim() !== '' &&
  !CLERK_PUBLISHABLE_KEY.includes('pk_test_...')
);

/**
 * Hook centralisant les informations d'authentification utilisateur et le contrôle de rôle RBAC.
 */
export function useAuthUser(): AuthContextState {
  // Si Clerk n'est pas configuré, renvoyer un état dégradé sécurisé (aucun faux succès)
  if (!isClerkConfigured) {
    return {
      user: null,
      role: 'client',
      isLoaded: true,
      isSignedIn: false,
      isSuperAdmin: false,
      isVendor: false,
      getToken: async () => null,
      signOut: async () => {},
    };
  }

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

    // Détermination du rôle à partir des métadonnées publiques ou des claims de session Clerk
    const metadataRole = (user.publicMetadata?.role as string) || (user.unsafeMetadata?.role as string);
    const role: UserRole =
      metadataRole === 'super_admin' ? 'super_admin' : metadataRole === 'vendor' ? 'vendor' : 'client';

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
    isVendor: currentRole === 'vendor',
    getToken,
    signOut: async () => {
      await signOut();
    },
  };
}
