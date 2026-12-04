export interface AppErrorDetails {
  [key: string]: unknown;
}

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly errorCode: string;
  public readonly isOperational: boolean;
  public readonly details?: AppErrorDetails | unknown[];

  constructor(
    statusCode: number,
    errorCode: string,
    message: string,
    isOperational = true,
    details?: AppErrorDetails | unknown[]
  ) {
    super(message);
    this.statusCode = statusCode;
    this.errorCode = errorCode;
    this.isOperational = isOperational;
    this.details = details;

    Object.setPrototypeOf(this, new.target.prototype);
    Error.captureStackTrace(this, this.constructor);
  }
}

export class BadRequestError extends AppError {
  constructor(message = 'Requête invalide', details?: AppErrorDetails | unknown[]) {
    super(400, 'BAD_REQUEST', message, true, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Non authentifié', details?: AppErrorDetails | unknown[]) {
    super(401, 'UNAUTHORIZED', message, true, details);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Accès interdit', details?: AppErrorDetails | unknown[]) {
    super(403, 'FORBIDDEN', message, true, details);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Ressource non trouvée', details?: AppErrorDetails | unknown[]) {
    super(404, 'NOT_FOUND', message, true, details);
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Conflit avec la ressource existante', details?: AppErrorDetails | unknown[]) {
    super(409, 'CONFLICT', message, true, details);
  }
}

export class TooManyRequestsError extends AppError {
  constructor(message = 'Trop de requêtes, veuillez réessayer ultérieurement', details?: AppErrorDetails | unknown[]) {
    super(429, 'TOO_MANY_REQUESTS', message, true, details);
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = 'Service temporairement indisponible', details?: AppErrorDetails | unknown[]) {
    super(503, 'SERVICE_UNAVAILABLE', message, true, details);
  }
}

export class InternalServerError extends AppError {
  constructor(message = 'Erreur interne du serveur', details?: AppErrorDetails | unknown[]) {
    super(500, 'INTERNAL_SERVER_ERROR', message, false, details);
  }
}
