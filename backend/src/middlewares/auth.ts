import { Request, Response, NextFunction } from 'express';
import { requireAuth as clerkRequireAuth, getAuth } from '@clerk/express';
import { isClerkConfigured } from '../config/clerk';
import { ServiceUnavailableError, UnauthorizedError } from '../errors/AppError';

export interface AuthenticatedUser {
  userId: string;
  sessionId: string;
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
 * Si Clerk n'est pas configuré, rejette explicitement avec une erreur 503 sans simuler l'accès.
 */
export const requireAuth = () => {
  return (req: Request, res: Response, next: NextFunction): void => {
    // 1. Vérifier si les identifiants Clerk sont configurés
    if (!isClerkConfigured()) {
      return next(
        new ServiceUnavailableError(
          'Service d\'authentification non configuré. Les identifiants Clerk (CLERK_SECRET_KEY, CLERK_PUBLISHABLE_KEY) sont requis dans .env.'
        )
      );
    }

    // 2. Utiliser la vérification officielle du SDK @clerk/express
    const middleware = clerkRequireAuth({
      signInUrl: undefined,
    });

    middleware(req, res, (err) => {
      if (err) {
        return next(err);
      }

      try {
        const auth = getAuth(req);
        if (!auth.userId) {
          return next(new UnauthorizedError('Accès non autorisé : jeton Clerk absent ou invalide'));
        }

        req.authenticatedUser = {
          userId: auth.userId,
          sessionId: auth.sessionId || '',
          claims: (auth.sessionClaims as Record<string, unknown>) || {},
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
