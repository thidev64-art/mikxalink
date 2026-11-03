import { Request, Response, NextFunction } from 'express';
import { clerkMiddleware, getAuth } from '@clerk/express';
import { isClerkConfigured } from '../config/clerk';
import { env } from '../config/env';
import { ServiceUnavailableError, UnauthorizedError, ForbiddenError } from '../errors/AppError';

export type UserRole = 'super_admin' | 'admin' | 'vendor' | 'client';

export interface AuthenticatedUser {
  userId: string;
  sessionId: string;
  role: UserRole;
  email?: string | null;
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

/**
 * Middleware vérifiant l'authentification Clerk sur les routes protégées.
 * - Si Clerk n'est pas configuré : renvoie 503 Service Unavailable (aucun faux succès).
 * - Si le jeton est absent ou invalide : renvoie 401 Unauthorized.
 */
export const requireAuth = () => {
  return (req: Request, res: Response, next: NextFunction): void => {
    // 0. Dérogation locale contrôlée (développement uniquement) pour les sessions d'intégration locale UI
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

    middleware(req, res, (err) => {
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
        const role = (claims.role as UserRole) ||
          ((claims.metadata as Record<string, unknown>)?.role as UserRole) ||
          'client';

        const email =
          (claims.email as string) ||
          (claims.email_address as string) ||
          (claims.primary_email as string) ||
          ((claims.email_addresses as Array<{ email_address: string }>)?.[0]?.email_address) ||
          null;

        req.authenticatedUser = {
          userId: auth.userId,
          sessionId: auth.sessionId || '',
          role,
          email,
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
