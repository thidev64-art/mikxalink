import { useUser, useAuth, useClerk } from '@clerk/clerk-react';
import type { AppUser, AuthContextState, UserRole } from '@/types/auth';
import { useEffect, useMemo, useState, useCallback } from 'react';
import { apiClient } from '@/services/apiClient';
import { authService, UserProfileData } from '@/services/authService';
import { extractRetryAfterSeconds, isServerOrQuotaError } from '@/services/pollingBackoff';

export const CLERK_PUBLISHABLE_KEY = (import.meta.env.VITE_CLERK_PUBLISHABLE_KEY || '')
  .trim()
  .replace(/^[\uFEFF\u200B\u200C\u200D\u00A0]+/, '');

export const isClerkConfigured = Boolean(
  CLERK_PUBLISHABLE_KEY &&
  (CLERK_PUBLISHABLE_KEY.startsWith('pk_test_') || CLERK_PUBLISHABLE_KEY.startsWith('pk_live_')) &&
  !CLERK_PUBLISHABLE_KEY.includes('pk_test_...')
);

// Adresses officielles des comptes administrateurs TikWiFi
export const SUPER_ADMIN_EMAILS = ['thidev64@gmail.com', 'superadmin@tikwifi.local'];
export const ADMIN_EMAILS = ['passbay42@gmail.com', 'admin@tikwifi.local'];

// Déduplication globale (single-flight + cache 60s) de GET /api/v1/auth/me
// Évite d'émettre 4-5 appels simultanés lorsque ProtectedRoute, AppNavbar, AppSidebar, useNotifications et la page montent ensemble.
interface SharedAuthProfileEntry {
  userId: string;
  profile: UserProfileData | null;
  fetchedAtMs: number;
  cooldownUntilMs: number;
  inFlight: Promise<UserProfileData | null> | null;
}

const AUTH_PROFILE_TTL_MS = 60_000;
const AUTH_ERROR_COOLDOWN_MS = 30_000;
let sharedAuthProfile: SharedAuthProfileEntry | null = null;

export function clearSharedAuthProfileCache(): void {
  sharedAuthProfile = null;
}

function fetchSharedAuthProfile(userId: string): Promise<UserProfileData | null> {
  const now = Date.now();
  if (sharedAuthProfile && sharedAuthProfile.userId === userId) {
    if (sharedAuthProfile.inFlight) {
      return sharedAuthProfile.inFlight;
    }
    if (sharedAuthProfile.profile && now - sharedAuthProfile.fetchedAtMs < AUTH_PROFILE_TTL_MS) {
      return Promise.resolve(sharedAuthProfile.profile);
    }
    if (now < sharedAuthProfile.cooldownUntilMs) {
      return Promise.resolve(sharedAuthProfile.profile);
    }
  }

  const entry: SharedAuthProfileEntry = {
    userId,
    profile:
      sharedAuthProfile && sharedAuthProfile.userId === userId
        ? sharedAuthProfile.profile
        : null,
    fetchedAtMs:
      sharedAuthProfile && sharedAuthProfile.userId === userId
        ? sharedAuthProfile.fetchedAtMs
        : 0,
    cooldownUntilMs: 0,
    inFlight: null,
  };

  const requestPromise = authService
    .getMe()
    .then((profile) => {
      entry.profile = profile;
      entry.fetchedAtMs = Date.now();
      entry.cooldownUntilMs = 0;
      entry.inFlight = null;
      return profile;
    })
    .catch((err) => {
      const retryAfterSec = extractRetryAfterSeconds(err);
      const cooldownMs = isServerOrQuotaError(err)
        ? Math.max(AUTH_ERROR_COOLDOWN_MS, (retryAfterSec || 0) * 1000)
        : 10_000;
      entry.cooldownUntilMs = Date.now() + cooldownMs;
      entry.inFlight = null;
      // eslint-disable-next-line no-console
      console.warn('[useAuthUser] Vérification backend /auth/me en attente ou échouée:', err?.message);
      return entry.profile;
    });

  entry.inFlight = requestPromise;
  sharedAuthProfile = entry;
  return requestPromise;
}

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

  const currentUserId = user?.id || null;

  const [backendProfile, setBackendProfile] = useState<UserProfileData | null>(() => {
    if (
      currentUserId &&
      sharedAuthProfile &&
      sharedAuthProfile.userId === currentUserId &&
      sharedAuthProfile.profile
    ) {
      return sharedAuthProfile.profile;
    }
    return null;
  });
  const [hasVerifiedBackend, setHasVerifiedBackend] = useState<boolean>(() => {
    return Boolean(
      currentUserId &&
        sharedAuthProfile &&
        sharedAuthProfile.userId === currentUserId &&
        sharedAuthProfile.fetchedAtMs > 0
    );
  });

  // Synchronisation dédiée du token provider Clerk (ne redéclenche jamais /auth/me)
  useEffect(() => {
    if (isSignedIn) {
      apiClient.setTokenProvider(async () => getToken());
    } else {
      apiClient.setTokenProvider(async () => null);
    }
  }, [isSignedIn, getToken]);

  // Interrogation autoritaire et dédupliquée de /auth/me (1 seule requête partagée par utilisateur)
  useEffect(() => {
    let isMounted = true;
    if (isSignedIn && currentUserId) {
      fetchSharedAuthProfile(currentUserId).then((profile) => {
        if (isMounted) {
          if (profile) {
            setBackendProfile(profile);
          }
          setHasVerifiedBackend(true);
        }
      });
    } else if (!isSignedIn) {
      clearSharedAuthProfileCache();
      setBackendProfile(null);
      setHasVerifiedBackend(false);
    }

    return () => {
      isMounted = false;
    };
  }, [isSignedIn, currentUserId]);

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
    // Seules les publicMetadata (écrites par le serveur) comptent : unsafeMetadata est modifiable par l'utilisateur
    const metadataRole = user.publicMetadata?.role as string;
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
      'Utilisateur MIKXALINK';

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

  // L'état est chargé quand Clerk est initialisé ET que :
  // - l'utilisateur n'est pas connecté, OU
  // - un rôle privilégié est déjà identifié (email fondateur ou metadata), OU
  // - la consolidation backend /auth/me a répondu.
  const isRoleResolved = effectiveRole !== 'client';
  const isLoaded = isUserLoaded && isAuthLoaded && (!isSignedIn || isRoleResolved || hasVerifiedBackend);

  const handleSignOut = useCallback(async () => {
    try {
      clearSharedAuthProfileCache();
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
  clearSharedAuthProfileCache();
  sessionStorage.removeItem('tikwifi_dev_user');
  window.location.href = '/login';
}
