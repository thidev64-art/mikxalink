import { useUser, useAuth, useClerk } from '@clerk/clerk-react';
import type { AppUser, AuthContextState, UserRole } from '@/types/auth';
import { useEffect, useMemo, useState, useCallback } from 'react';
import { apiClient } from '@/services/apiClient';
import { authService, UserProfileData } from '@/services/authService';

export const CLERK_PUBLISHABLE_KEY = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY || '';
export const isClerkConfigured = Boolean(
  CLERK_PUBLISHABLE_KEY &&
  CLERK_PUBLISHABLE_KEY.trim() !== '' &&
  !CLERK_PUBLISHABLE_KEY.includes('pk_test_...')
);

// Adresses officielles des comptes administrateurs TikWiFi
export const SUPER_ADMIN_EMAILS = ['thidev64@gmail.com', 'superadmin@tikwifi.local'];
export const ADMIN_EMAILS = ['passbay42@gmail.com', 'admin@tikwifi.local'];

/**
 * Hook centralisant les informations d'authentification Clerk réelles,
 * la persistance de session et la validation du rôle RBAC avec le backend TikWiFi.
 */
export function useAuthUser(): AuthContextState {
  // 1. Si Clerk n'est pas configuré, renvoyer un état dégradé sécurisé (pas de faux droits)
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

  // 2. Authentification réelle via Clerk SDK
  const { isLoaded: isUserLoaded, isSignedIn, user } = useUser();
  const { getToken, isLoaded: isAuthLoaded } = useAuth();
  const { signOut } = useClerk();

  const [backendProfile, setBackendProfile] = useState<UserProfileData | null>(null);
  const [isVerifyingBackend, setIsVerifyingBackend] = useState(false);
  const [hasVerifiedBackend, setHasVerifiedBackend] = useState(false);

  // Synchronisation du token provider Clerk avec le client API REST
  // Synchronisation du token provider Clerk avec le client API REST et consolidation backend
  useEffect(() => {
    let isMounted = true;
    if (isSignedIn) {
      apiClient.setTokenProvider(async () => {
        return getToken();
      });

      // Interrogation du backend pour consolidation autoritaire du rôle et des données vendeur
      setIsVerifyingBackend(true);
      // Interrogation autoritaire du backend pour consolidation du profil et rôle
      authService
        .getMe()
        .then((profile) => {
          setBackendProfile(profile);
          if (isMounted) {
            setBackendProfile(profile);
            setHasVerifiedBackend(true);
          }
        })
        .catch((err) => {
          // eslint-disable-next-line no-console
          console.warn('[useAuthUser] Vérification backend /auth/me en attente ou échouée:', err?.message);
        })
        .finally(() => {
          setIsVerifyingBackend(false);
          if (isMounted) {
            setHasVerifiedBackend(true);
          }
        });
    } else {
      apiClient.setTokenProvider(async () => null);
      setBackendProfile(null);
      setHasVerifiedBackend(false);
    }

    return () => {
      isMounted = false;
    };
  }, [isSignedIn, getToken]);

  // Résolution sécurisée du rôle utilisateur (Défaut strict : 'client')
  const effectiveRole: UserRole = useMemo(() => {
    if (!isSignedIn || !user) return 'client';

    // Priorité 1 : Le rôle validé par le backend Firestore
    if (backendProfile?.role) {
      return backendProfile.role;
    }

    // Priorité 2 : Les métadonnées Clerk publiques
    const normalizedEmail = user.primaryEmailAddress?.emailAddress?.trim().toLowerCase() || null;
    const isEmailVerified = user.primaryEmailAddress?.verification?.status === 'verified';

    // Priorité 2 : Comptes fondateurs reconnus par adresse e-mail vérifiée
    if (normalizedEmail && isEmailVerified) {
      if (SUPER_ADMIN_EMAILS.includes(normalizedEmail)) {
        return 'super_admin';
      }
      if (ADMIN_EMAILS.includes(normalizedEmail) && !SUPER_ADMIN_EMAILS.includes(normalizedEmail)) {
        return 'admin';
      }
    }

    // Priorité 3 : Les métadonnées Clerk publiques
    const metadataRole = (user.publicMetadata?.role as string) || (user.unsafeMetadata?.role as string);
    if (metadataRole === 'super_admin') return 'super_admin';
    if (metadataRole === 'admin') return 'admin';
    if (metadataRole === 'vendor') return 'vendor';

    // Règle critique : un compte utilisateur fraîchement inscrit sans rôle attribué est strictement 'client'
    return 'client';
  }, [isSignedIn, user, backendProfile]);

  const appUser: AppUser | null = useMemo(() => {
    if (!isSignedIn || !user) return null;

    const primaryEmail = user.primaryEmailAddress?.emailAddress || null;
    const fullName =
      [user.firstName, user.lastName].filter(Boolean).join(' ') ||
      primaryEmail ||
      'Utilisateur TikWiFi';

    return {
      id: user.id,
      email: primaryEmail,
      firstName: user.firstName,
      lastName: user.lastName,
      fullName,
      role: effectiveRole,
      imageUrl: user.imageUrl,
      phone: user.primaryPhoneNumber?.phoneNumber || backendProfile?.vendor?.phone || null,
      vendorId: backendProfile?.vendor?.id || null,
      vendorBusinessName: backendProfile?.vendor?.businessName || null,
    };
  }, [isSignedIn, user, effectiveRole, backendProfile]);

  // L'état est chargé quand Clerk est initialisé et que la vérification backend a répondu
  const isLoaded = isUserLoaded && isAuthLoaded && (!isSignedIn || !isVerifyingBackend);
  // L'état est chargé quand Clerk est initialisé ET que :
  // - l'utilisateur n'est pas connecté, OU
  // - un rôle privilégié est déjà identifié (email fondateur ou metadata), OU
  // - la consolidation backend /auth/me a répondu.
  const isRoleResolved = effectiveRole !== 'client';
  const isLoaded = isUserLoaded && isAuthLoaded && (!isSignedIn || isRoleResolved || hasVerifiedBackend);

  const handleSignOut = useCallback(async () => {
    try {
      apiClient.setTokenProvider(async () => null);
      setBackendProfile(null);
      sessionStorage.removeItem('tikwifi_dev_user');
      await signOut();
      window.location.href = '/login';
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[useAuthUser] Erreur lors de la déconnexion Clerk:', err);
      window.location.href = '/login';
    }
  }, [signOut]);

  return {
    user: appUser,
    role: effectiveRole,
    isLoaded,
    isSignedIn: Boolean(isSignedIn),
    isSuperAdmin: effectiveRole === 'super_admin',
    isAdmin: effectiveRole === 'admin' || effectiveRole === 'super_admin',
    isVendor: effectiveRole === 'vendor',
    getToken,
    signOut: handleSignOut,
  };
}

/**
 * Utilitaire de test local conservé pour scripts d'automatisation headless si requis
 */
export function logoutDev(): void {
  sessionStorage.removeItem('tikwifi_dev_user');
  window.location.href = '/login';
}
