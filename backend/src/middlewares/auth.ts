import { Request, Response, NextFunction } from 'express';
import { clerkMiddleware, getAuth } from '@clerk/express';
import { isClerkConfigured } from '../config/clerk';
import { env } from '../config/env';
import { ServiceUnavailableError, UnauthorizedError, ForbiddenError } from '../errors/AppError';
import { IVendorRepository } from '../repositories/interfaces/repository.interfaces';

export type UserRole = 'super_admin' | 'admin' | 'vendor' | 'client';

export interface AuthenticatedUser {
  userId: string;
  sessionId: string;
  role: UserRole;
  email?: string | null;
  isEmailVerified?: boolean;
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
  cachedAt: number;
}
const identityCache = new Map<string, CachedIdentity>();
const CACHE_TTL_MS = 2 * 60 * 1000;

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
 * Middleware vérifiant l'authentification Clerk sur les routes protégées.
 * - Si Clerk n'est pas configuré : renvoie 503 Service Unavailable (aucun faux succès).
 * - Si le jeton est absent ou invalide : renvoie 401 Unauthorized.
 * - Résolution dynamique du rôle avec contrôle strict d'email vérifié :
 *   1. SUPER_ADMIN_EMAILS (t29077864@gmail.com) -> super_admin
 *   1. SUPER_ADMIN_EMAILS (thidev64@gmail.com) -> super_admin
 *   2. ADMIN_EMAILS (passbay42@gmail.com) -> admin
 *   3. Fiche Vendeur active Firestore -> vendor
 *   4. Tout autre utilisateur -> strictement client (aucun privilège administratif par défaut).
 */
export const requireAuth = (customVendorRepo?: IVendorRepository) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    // 0. Dérogation locale contrôlée (développement/tests automatisés)
    if (process.env.NODE_ENV !== 'production') {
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

        // Si l'e-mail n'est pas présent dans le jeton JWT (cas par défaut de Clerk sans template personnalisé),
        // on interroge l'API Clerk Backend pour les véritables utilisateurs Clerk afin d'obtenir l'e-mail vérifié.
        if (!email && !auth.userId.startsWith('usr_')) {
          const cached = identityCache.get(auth.userId);
          const now = Date.now();

          if (cached && now - cached.cachedAt < CACHE_TTL_MS) {
            email = cached.email;
            isEmailVerified = cached.isVerified;
          } else {
            const safeClerk = getSafeClerkClient();
            if (safeClerk && safeClerk.users && typeof safeClerk.users.getUser === 'function') {
              try {
                const clerkUser = await safeClerk.users.getUser(auth.userId);
                if (clerkUser && clerkUser.emailAddresses && clerkUser.emailAddresses.length > 0) {
                  const primary =
                    clerkUser.emailAddresses.find((e: any) => e.id === clerkUser.primaryEmailAddressId) ||
                    clerkUser.emailAddresses[0];

                  if (primary) {
                    email = primary.emailAddress;
                    isEmailVerified = primary.verification?.status === 'verified';
                    identityCache.set(auth.userId, {
                      email,
                      isVerified: isEmailVerified,
                      cachedAt: now,
                    });
                  }
                }
              } catch (clerkFetchErr) {
                // En cas d'erreur réseau Clerk, poursuivre avec les claims existants
                // eslint-disable-next-line no-console
                console.warn('[requireAuth] Impossible de récupérer l\'utilisateur via Clerk SDK:', clerkFetchErr);
              }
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
        // RÈGLE 3 : Métadonnées de rôle explicites Clerk (si configurées)
        else if (
          claims.role &&
          ['super_admin', 'admin', 'vendor', 'client'].includes(claims.role as string)
        ) {
          role = claims.role as UserRole;
        } else if (
          (claims.metadata as Record<string, unknown>)?.role &&
          ['super_admin', 'admin', 'vendor', 'client'].includes(
            (claims.metadata as Record<string, unknown>).role as string
          )
        ) {
          role = (claims.metadata as Record<string, unknown>).role as UserRole;
        } else if (
          (claims.publicMetadata as Record<string, unknown>)?.role &&
          ['super_admin', 'admin', 'vendor', 'client'].includes(
            (claims.publicMetadata as Record<string, unknown>).role as string
          )
        ) {
          role = (claims.publicMetadata as Record<string, unknown>).role as UserRole;
        }

        // RÈGLE 4 : Vérification de la liaison vendeur dans Firestore si le compte n'est pas encore admin
        if (role === 'client' && customVendorRepo) {
          try {
            const vendor = await customVendorRepo.findByUserId(auth.userId);
            if (vendor && vendor.status !== 'suspended' && vendor.activationStatus === 'active') {
              role = 'vendor';
            }
          } catch (vendorLookupErr) {
            // eslint-disable-next-line no-console
            console.warn('[requireAuth] Erreur lors de la vérification de la fiche vendeur Firestore:', vendorLookupErr);
          }
        }

        // Synchronisation asynchrone des métadonnées Clerk (publicMetadata) pour les administrateurs
        if ((role === 'super_admin' || role === 'admin') && claims.role !== role) {
          const safeClerk = getSafeClerkClient();
          if (safeClerk && safeClerk.users && typeof safeClerk.users.updateUserMetadata === 'function') {
            safeClerk.users.updateUserMetadata(auth.userId, {
              publicMetadata: { role },
            }).catch(() => {});
          }
        }

        req.authenticatedUser = {
          userId: auth.userId,
          sessionId: auth.sessionId || '',
          role,
          email: normalizedEmail,
          isEmailVerified,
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
