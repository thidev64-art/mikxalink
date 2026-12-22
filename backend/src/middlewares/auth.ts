import { Request, Response, NextFunction } from 'express';
import { clerkMiddleware, getAuth } from '@clerk/express';
import { isClerkConfigured } from '../config/clerk';
import { env } from '../config/env';
import { ServiceUnavailableError, UnauthorizedError, ForbiddenError } from '../errors/AppError';
import { IVendorRepository } from '../repositories/interfaces/repository.interfaces';
import { FirestoreVendorRepository } from '../repositories/firestore/vendor.repository';
import { VendorEntity } from '../domain/types';
import {
  firestoreQuotaGuard,
  isFirestoreQuotaExceededError,
} from '../domain/utils/firestore-quota-guard';
import { resolveStaffRole, StaffRole } from '../services/staff-role.service';

export type UserRole = 'super_admin' | 'admin' | 'vendor' | 'client';

export interface AuthenticatedVendorSummary {
  id: string;
  fullName: string;
  businessName: string | null;
  phone: string;
  pointOfSaleIds: string[];
  status: string;
  activationStatus: string;
}

export interface AuthenticatedUser {
  userId: string;
  sessionId: string;
  role: UserRole;
  email?: string | null;
  isEmailVerified?: boolean;
  vendorId?: string | null;
  vendorProfile?: AuthenticatedVendorSummary | null;
  claims: Record<string, unknown>;
}

// Étend la définition Express Request avec nos informations utilisateur
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authenticatedUser?: AuthenticatedUser;
    }
  }
}

// Cache mémoire des identités Clerk pour optimiser la latence (TTL: 2 minutes)
interface CachedIdentity {
  email: string | null;
  isVerified: boolean;
  metadataRole?: UserRole | null;
  cachedAt: number;
}
const identityCache = new Map<string, CachedIdentity>();

/** Vide le cache d'identité (appelé quand un rôle d'équipe est retiré ou changé). */
export const clearIdentityCache = (): void => identityCache.clear();
const CACHE_TTL_MS = 2 * 60 * 1000;

// Cache mémoire court (60s) pour la fiche vendeur Firestore afin d'éviter une lecture DB à chaque appel HTTP
interface CachedVendorLookup {
  vendor: VendorEntity | null;
  cachedAt: number;
}
const vendorAuthCache = new Map<string, CachedVendorLookup>();
const VENDOR_CACHE_TTL_MS = 60 * 1000;

function toVendorSummary(vendor: VendorEntity | null): AuthenticatedVendorSummary | null {
  if (!vendor) return null;
  return {
    id: vendor.id,
    fullName: vendor.fullName,
    businessName: vendor.businessName || null,
    phone: vendor.phone,
    pointOfSaleIds: vendor.pointOfSaleIds || [],
    status: vendor.status,
    activationStatus: vendor.activationStatus,
  };
}

export function invalidateVendorAuthCache(userId?: string): void {
  if (userId) {
    vendorAuthCache.delete(userId);
  } else {
    vendorAuthCache.clear();
  }
}

export function invalidateIdentityCache(userId?: string): void {
  if (userId) {
    identityCache.delete(userId);
    vendorAuthCache.delete(userId);
  } else {
    identityCache.clear();
    vendorAuthCache.clear();
  }
}

let defaultVendorRepoInstance: IVendorRepository | null = null;
function getDefaultVendorRepo(): IVendorRepository | null {
  if (!defaultVendorRepoInstance) {
    try {
      defaultVendorRepoInstance = new FirestoreVendorRepository();
    } catch {
      return null;
    }
  }
  return defaultVendorRepoInstance;
}

/**
 * Après un retrait ou un changement de rôle d'équipe : oublie le rôle mis en cache et efface un éventuel
 * rôle admin / super admin resté dans les publicMetadata Clerk du compte (sinon il resterait valable).
 */
export async function forgetAdminRoleForEmail(email: string): Promise<void> {
  identityCache.clear();
  const clerk = getSafeClerkClient();
  if (!clerk?.users?.getUserList || !clerk.users.updateUserMetadata) return;
  try {
    const list = await clerk.users.getUserList({ emailAddress: [email] });
    const users: any[] = Array.isArray(list) ? list : list?.data ?? [];
    for (const u of users) {
      const r = u?.publicMetadata?.role;
      if (r === 'admin' || r === 'super_admin') {
        await clerk.users.updateUserMetadata(u.id, { publicMetadata: { role: null } });
      }
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn('[forgetAdminRoleForEmail] Nettoyage Clerk impossible:', (err as Error)?.message);
  }
}

function getSafeClerkClient() {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const clerkPkg = require('@clerk/express');
    if (clerkPkg && typeof clerkPkg.createClerkClient === 'function' && env.CLERK_SECRET_KEY && env.CLERK_PUBLISHABLE_KEY) {
      return clerkPkg.createClerkClient({
        secretKey: env.CLERK_SECRET_KEY,
        publishableKey: env.CLERK_PUBLISHABLE_KEY,
      });
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Détermine si le contournement d'authentification `Bearer dev_<role>` est autorisé.
 *
 * Règles strictes de sécurité (Mission 06.02 — Correctif P0) :
 * - FORMELLEMENT INTERDIT en production (`NODE_ENV=production` ou `APP_ENV=production`).
 * - FORMELLEMENT INTERDIT en staging (`NODE_ENV=staging` ou `APP_ENV=staging`).
 * - Autorisé automatiquement UNIQUEMENT dans la suite de tests automatisés (`NODE_ENV === 'test'` et `APP_ENV` absent ou `'test'`).
 * - En développement local (`NODE_ENV === 'development'` et `APP_ENV` absent ou `'development'`),
 *   désactivé par défaut et activable uniquement sur opt-in explicite (`ALLOW_LOCAL_DEV_AUTH_BYPASS === 'true'`).
 */
export function isDevAuthBypassAllowed(): boolean {
  const nodeEnv = (process.env.NODE_ENV ?? env.NODE_ENV ?? '').trim().toLowerCase();
  const appEnv = (process.env.APP_ENV ?? env.APP_ENV ?? '').trim().toLowerCase();

  // Blocage inconditionnel en production et en staging (quel que soit tout autre drapeau)
  if (
    nodeEnv === 'production' ||
    nodeEnv === 'staging' ||
    appEnv === 'production' ||
    appEnv === 'staging'
  ) {
    return false;
  }

  // Autorisé uniquement pour la suite de tests automatisés (hors staging/production)
  if (nodeEnv === 'test' && (appEnv === '' || appEnv === 'test')) {
    return true;
  }

  // En développement local : strictement opt-in explicite (désactivé par défaut)
  if (
    nodeEnv === 'development' &&
    (appEnv === '' || appEnv === 'development') &&
    process.env.ALLOW_LOCAL_DEV_AUTH_BYPASS === 'true'
  ) {
    return true;
  }

  return false;
}

/**
 * Middleware vérifiant l'authentification Clerk sur les routes protégées.
 * - Si Clerk n'est pas configuré : renvoie 503 Service Unavailable (aucun faux succès).
 * - Si le jeton est absent ou invalide : renvoie 401 Unauthorized.
 * - Résolution dynamique du rôle avec contrôle strict d'email vérifié :
 *   1. SUPER_ADMIN_EMAILS (thidev64@gmail.com) -> super_admin
 *   2. ADMIN_EMAILS (passbay42@gmail.com) -> admin
 *   3. Fiche Vendeur active Firestore -> vendor
 *   4. Tout autre utilisateur -> strictement client (aucun privilège administratif par défaut).
 */
export const requireAuth = (customVendorRepo?: IVendorRepository) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    // Autoriser le passage du jeton Bearer dans le paramètre query auth_token (ex: tags <img>, <link>, <script>)
    if (!req.headers['authorization'] && typeof req.query.auth_token === 'string' && req.query.auth_token.trim()) {
      req.headers['authorization'] = `Bearer ${req.query.auth_token.trim()}`;
    }

    const vendorRepo = customVendorRepo || getDefaultVendorRepo();
    // 0. Dérogation locale strictement contrôlée (tests automatisés ou opt-in local explicite ; INTERDITE en staging/production)
    if (isDevAuthBypassAllowed()) {
      const authHeader = req.headers['authorization'];
      if (authHeader && authHeader.startsWith('Bearer dev_')) {
        const raw = authHeader.replace('Bearer dev_', '').trim();
        const [requestedRole, customEmail] = raw.split(':');
        if (['super_admin', 'admin', 'vendor', 'client'].includes(requestedRole as UserRole)) {
          const role = requestedRole as UserRole;
          const email = customEmail || (req.headers['x-actor-email'] as string) || null;
          req.authenticatedUser = {
            userId: `usr_dev_${role}`,
            sessionId: `sess_dev_${role}`,
            role,
            email,
            isEmailVerified: true,
            claims: { role, ...(email ? { email } : {}) },
          };
          return next();
        }
      }
    }

    // 1. Vérifier si les identifiants Clerk sont configurés
    if (!isClerkConfigured()) {
      return next(
        new ServiceUnavailableError(
          'Service d\'authentification non configuré. Les identifiants Clerk (CLERK_SECRET_KEY, CLERK_PUBLISHABLE_KEY) sont requis dans .env.'
        )
      );
    }

    // 2. Exécution du middleware officiel @clerk/express
    const middleware = clerkMiddleware({
      publishableKey: env.CLERK_PUBLISHABLE_KEY,
      secretKey: env.CLERK_SECRET_KEY,
    });

    middleware(req, res, async (err) => {
      if (err) {
        return next(
          new UnauthorizedError('Accès non autorisé : jeton Clerk invalide ou expiré', {
            message: err instanceof Error ? err.message : String(err),
          })
        );
      }

      try {
        const auth = getAuth(req);
        if (!auth || !auth.userId) {
          return next(new UnauthorizedError('Accès non autorisé : jeton Clerk absent ou session invalide'));
        }

        const claims = (auth.sessionClaims as Record<string, unknown>) || {};

        // Extraction de l'email depuis les claims JWT
        let email =
          (claims.email as string) ||
          (claims.email_address as string) ||
          (claims.primary_email as string) ||
          ((claims.email_addresses as Array<{ email_address: string }>)?.[0]?.email_address) ||
          null;

        let isEmailVerified = claims.email_verified !== false;

        // Consultation du cache d'identité en mémoire (pour éviter les appels réseau répétés à Clerk/Firestore)
        let cachedMetadataRole: UserRole | null = null;
        const now = Date.now();
        const cached = !auth.userId.startsWith('usr_') ? identityCache.get(auth.userId) : null;

        if (cached && now - cached.cachedAt < CACHE_TTL_MS && cached.metadataRole && cached.metadataRole !== 'client') {
          if (!email && cached.email) {
            email = cached.email;
            isEmailVerified = cached.isVerified;
          }
          cachedMetadataRole = cached.metadataRole;
        } else if (!auth.userId.startsWith('usr_')) {
          // Si l'e-mail ou les rôles manquent dans le jeton JWT, interroger l'API Clerk Backend
          const safeClerk = getSafeClerkClient();
          if (safeClerk && safeClerk.users && typeof safeClerk.users.getUser === 'function') {
            try {
              const clerkUser = await safeClerk.users.getUser(auth.userId);
              // Seul publicMetadata (écrit par le serveur) est lu : unsafeMetadata est modifiable par l'utilisateur
              const metadataRole = (clerkUser.publicMetadata?.role as UserRole) || null;

              let fetchedEmail = email;
              let fetchedVerified = isEmailVerified;

              if (clerkUser && clerkUser.emailAddresses && clerkUser.emailAddresses.length > 0) {
                const primary =
                  clerkUser.emailAddresses.find((e: any) => e.id === clerkUser.primaryEmailAddressId) ||
                  clerkUser.emailAddresses[0];

                if (primary) {
                  fetchedEmail = primary.emailAddress;
                  fetchedVerified = primary.verification?.status === 'verified';
                  email = fetchedEmail;
                  isEmailVerified = fetchedVerified;
                }
              }

              cachedMetadataRole = metadataRole;
              if (metadataRole && metadataRole !== 'client') {
                identityCache.set(auth.userId, {
                  email: fetchedEmail,
                  isVerified: fetchedVerified,
                  metadataRole,
                  cachedAt: now,
                });
              }
            } catch (clerkFetchErr) {
              // En cas d'erreur réseau Clerk, poursuivre avec les claims existants
              // eslint-disable-next-line no-console
              console.warn('[requireAuth] Impossible de récupérer l\'utilisateur via Clerk SDK:', clerkFetchErr);
            }
          }
        }

        const normalizedEmail = email ? email.trim().toLowerCase() : null;

        // Whitelist Super Admin
        const superAdminList = (env.SUPER_ADMIN_EMAILS || '')
          .split(',')
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean);

        // Whitelist Admin Opérateur (exclusion stricte de toute adresse super admin pour éviter les doublons/conflits)
        const adminList = (env.ADMIN_EMAILS || '')
          .split(',')
          .map((e) => e.trim().toLowerCase())
          .filter((e) => !superAdminList.includes(e));

        let role: UserRole = 'client';
        let staffRole: StaffRole | null = null;

        // RÈGLE 1 : SUPER ADMIN (uniquement si e-mail vérifié)
        if (normalizedEmail && superAdminList.includes(normalizedEmail)) {
          if (isEmailVerified) {
            role = 'super_admin';
          } else {
            // eslint-disable-next-line no-console
            console.warn(`[requireAuth] Adresse Super Admin détectée mais e-mail non vérifié (${normalizedEmail})`);
            role = 'client';
          }
        }
        // RÈGLE 2 : ADMIN OPÉRATEUR (uniquement si e-mail vérifié et distinct du Super Admin)
        else if (normalizedEmail && adminList.includes(normalizedEmail)) {
          if (isEmailVerified) {
            role = 'admin';
          } else {
            // eslint-disable-next-line no-console
            console.warn(`[requireAuth] Adresse Admin Opérateur détectée mais e-mail non vérifié (${normalizedEmail})`);
            role = 'client';
          }
        }
        // RÈGLE 3 : Équipe nommée par un super admin (registre staff_roles, e-mail vérifié obligatoire)
        else if (normalizedEmail && isEmailVerified && (staffRole = await resolveStaffRole(normalizedEmail))) {
          role = staffRole;
        }
        // RÈGLE 3 bis : Rôle porté par le jeton Clerk ou ses publicMetadata (écrits par le serveur ou le
        // tableau de bord Clerk, jamais par l'utilisateur). unsafeMetadata n'est plus jamais lu.
        else if (
          claims.role &&
          ['super_admin', 'admin', 'vendor', 'client'].includes(claims.role as string)
        ) {
          role = claims.role as UserRole;
        } else if (
          (claims.publicMetadata as Record<string, unknown>)?.role &&
          ['super_admin', 'admin', 'vendor', 'client'].includes(
            (claims.publicMetadata as Record<string, unknown>).role as string
          )
        ) {
          role = (claims.publicMetadata as Record<string, unknown>).role as UserRole;
        } else if (
          cachedMetadataRole &&
          ['super_admin', 'admin', 'vendor'].includes(cachedMetadataRole)
        ) {
          role = cachedMetadataRole;
        }

        // RÈGLE 4 : Vérification de la liaison vendeur dans Firestore (avec cache court 60s sécurisé hors mode test)
        let resolvedVendor: VendorEntity | null | undefined = undefined;
        if ((role === 'client' || role === 'vendor') && vendorRepo) {
          const useVendorCache = !customVendorRepo && env.NODE_ENV !== 'test';
          const cachedVendorEntry = useVendorCache ? vendorAuthCache.get(auth.userId) : undefined;
          const isVendorCacheValid = Boolean(
            cachedVendorEntry && now - cachedVendorEntry.cachedAt < VENDOR_CACHE_TTL_MS
          );

          try {
            let vendor: VendorEntity | null = isVendorCacheValid
              ? cachedVendorEntry!.vendor
              : await vendorRepo.findByUserId(auth.userId);

            // Si Clerk portait encore le rôle 'vendor' mais que le vendeur a été suspendu/archivé en base, révoquer l'accès vendeur
            if (role === 'vendor') {
              if (vendor && vendor.status !== 'active') {
                role = 'client';
                identityCache.delete(auth.userId);
              }
            } else {
              // Auto-réconciliation par adresse e-mail vérifiée si le compte n'était pas encore rattaché par userId
              if (!vendor && !isVendorCacheValid && normalizedEmail && isEmailVerified) {
                const vendorByEmail = await vendorRepo.findByEmail(normalizedEmail);
                if (vendorByEmail && vendorByEmail.status === 'active') {
                  vendor = vendorByEmail;
                  if (!vendorByEmail.userId || vendorByEmail.userId !== auth.userId) {
                    await vendorRepo.update(vendorByEmail.id, {
                      userId: auth.userId,
                      activationStatus: 'active',
                    });
                  }
                  const safeClerk = getSafeClerkClient();
                  if (safeClerk && safeClerk.users && typeof safeClerk.users.updateUserMetadata === 'function') {
                    safeClerk.users.updateUserMetadata(auth.userId, {
                      publicMetadata: { role: 'vendor', vendorId: vendorByEmail.id },
                    }).catch(() => {});
                  }
                }
              }

              if (vendor && vendor.status === 'active' && (vendor.activationStatus === 'active' || vendor.userId === auth.userId)) {
                role = 'vendor';
                // Mettre en cache pour accélérer les requêtes suivantes
                identityCache.set(auth.userId, {
                  email: normalizedEmail || email,
                  isVerified: isEmailVerified,
                  metadataRole: 'vendor',
                  cachedAt: Date.now(),
                });
              }
            }

            resolvedVendor = vendor;
            if (useVendorCache && !isVendorCacheValid) {
              vendorAuthCache.set(auth.userId, { vendor, cachedAt: Date.now() });
            }
          } catch (vendorLookupErr) {
            if (isFirestoreQuotaExceededError(vendorLookupErr)) {
              firestoreQuotaGuard.recordQuotaError('requireAuth:vendorLookup');
            } else {
              // eslint-disable-next-line no-console
              console.warn('[requireAuth] Erreur lors de la vérification de la fiche vendeur Firestore:', vendorLookupErr);
            }
          }
        }

        req.authenticatedUser = {
          userId: auth.userId,
          sessionId: auth.sessionId || '',
          role,
          email: normalizedEmail,
          isEmailVerified,
          ...(resolvedVendor !== undefined
            ? {
                vendorId: resolvedVendor ? resolvedVendor.id : null,
                vendorProfile: toVendorSummary(resolvedVendor),
              }
            : {}),
          claims,
        };

        next();
      } catch (authError) {
        next(
          new UnauthorizedError(
            'Échec de la validation de session Clerk',
            authError instanceof Error ? { message: authError.message } : undefined
          )
        );
      }
    });
  };
};

/**
 * Middleware de contrôle d'accès basé sur les rôles (RBAC).
 * Vérifie que l'utilisateur dispose d'un des rôles autorisés.
 * Rejette avec une erreur 403 Forbidden dans le cas contraire.
 */
export const requireRole = (allowedRoles: UserRole[]) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.authenticatedUser) {
      return next(new UnauthorizedError('Authentification requise'));
    }

    if (!allowedRoles.includes(req.authenticatedUser.role)) {
      const rolesDisplay =
        allowedRoles.length === 1
          ? `(${allowedRoles[0]})`
          : `(${allowedRoles[0]}) ou (${allowedRoles.slice(1).join(', ')})`;

      return next(
        new ForbiddenError(
          `Accès interdit : rôle requis ${rolesDisplay}, rôle actuel (${req.authenticatedUser.role})`
        )
      );
    }

    next();
  };
};
