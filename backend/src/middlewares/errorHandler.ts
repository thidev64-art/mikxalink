import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { AppError, NotFoundError } from '../errors/AppError';
import { env } from '../config/env';
import { redactSensitiveText, sanitizeForAudit } from '../domain/utils/security.utils';
import {
  firestoreQuotaGuard,
  isFirestoreQuotaExceededError,
} from '../domain/utils/firestore-quota-guard';

interface ErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
    stack?: string;
  };
}

export const errorHandler = (
  err: Error,
  req: Request,
  res: Response<ErrorResponse>,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _next: NextFunction
): void => {
  const safeUrl = redactSensitiveText(req.originalUrl || req.path);
  const safeMessage = redactSensitiveText(err.message || '');
  console.error(`[API Error]:`, req.method, safeUrl, safeMessage);

  // 0. Erreur d'origine CORS non autorisée
  if (err.message && err.message.includes('non autorisée par la politique CORS')) {
    const response: ErrorResponse = {
      success: false,
      error: {
        code: 'CORS_FORBIDDEN',
        message: safeMessage,
      },
    };
    res.status(403).json(response);
    return;
  }

  // 1. Erreur personnalisée AppError (opérationnelle)
  if (err instanceof AppError) {
    const response: ErrorResponse = {
      success: false,
      error: {
        code: err.errorCode,
        message: safeMessage,
        ...(err.details ? { details: sanitizeForAudit(err.details) } : {}),
        ...(env.NODE_ENV === 'development' && err.stack
          ? { stack: redactSensitiveText(err.stack) }
          : {}),
      },
    };
    res.status(err.statusCode).json(response);
    return;
  }

  // 2. Erreur de validation Zod
  if (err instanceof ZodError) {
    const formattedDetails = err.issues.map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message,
      rule: issue.code,
    }));

    const response: ErrorResponse = {
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Données de requête non valides',
        details: formattedDetails,
        ...(env.NODE_ENV === 'development' && err.stack ? { stack: err.stack } : {}),
      },
    };
    res.status(400).json(response);
    return;
  }

  // 3. Erreur de syntaxe JSON (corps de requête malformé)
  if ('type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
    const response: ErrorResponse = {
      success: false,
      error: {
        code: 'INVALID_JSON',
        message: 'Le corps de la requête contient un format JSON invalide',
        ...(env.NODE_ENV === 'development' && err.stack ? { stack: err.stack } : {}),
      },
    };
    res.status(400).json(response);
    return;
  }

  // 3b. Erreur de quota Firestore (gRPC code 8 / RESOURCE_EXHAUSTED) -> 503 explicite avec Retry-After
  if (isFirestoreQuotaExceededError(err)) {
    firestoreQuotaGuard.recordQuotaError(`${req.method} ${safeUrl}`);
    const retryAfterSeconds = Math.max(30, firestoreQuotaGuard.getRemainingCooldownSeconds());
    res.setHeader('Retry-After', String(retryAfterSeconds));

    const response: ErrorResponse = {
      success: false,
      error: {
        code: 'DATABASE_QUOTA_EXCEEDED',
        message:
          'La base de données Firestore est temporairement saturée (quota dépassé). Veuillez réessayer dans quelques instants.',
        details: { retryAfterSeconds },
      },
    };
    res.status(503).json(response);
    return;
  }

  // 4. Erreur inattendue non gérée (500)
  // eslint-disable-next-line no-console
  console.error('[Unhandled Error]:', safeMessage);

  const response: ErrorResponse = {
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message:
        env.NODE_ENV === 'production'
          ? 'Une erreur interne est survenue sur le serveur'
          : safeMessage || 'Une erreur inattendue est survenue',
      ...(env.NODE_ENV === 'development' && err.stack
        ? { stack: redactSensitiveText(err.stack) }
        : {}),
    },
  };

  res.status(500).json(response);
};

export const notFoundHandler = (req: Request, _res: Response, next: NextFunction): void => {
  const safeUrl = redactSensitiveText(req.originalUrl || req.path);
  next(new NotFoundError(`La route ${req.method} ${safeUrl} n'existe pas.`));
};
