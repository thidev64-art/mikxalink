import { Request } from 'express';
import { ExecutionContext } from '../services/interfaces/context.interface';
import { UserRole } from '../domain/types';

/**
 * Extrait le contexte d'exécution à partir de la requête Express et de l'utilisateur authentifié par Clerk.
 */
export const getExecutionContext = (req: Request): ExecutionContext => {
  return {
    actorId: req.authenticatedUser?.userId || 'anonymous',
    actorRole: (req.authenticatedUser?.role as UserRole) || 'client',
    ipAddress: req.ip || (req.socket?.remoteAddress as string) || null,
    userAgent: req.get('user-agent') || null,
  };
};

