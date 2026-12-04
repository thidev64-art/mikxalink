import { AppError, AppErrorDetails } from '../../errors/AppError';

export type MikrotikErrorCode =
  | 'MIKROTIK_AUTH_ERROR'
  | 'MIKROTIK_UNREACHABLE'
  | 'MIKROTIK_TIMEOUT'
  | 'MIKROTIK_COMMAND_REJECTED'
  | 'MIKROTIK_INVALID_RESPONSE'
  | 'MIKROTIK_UNSUPPORTED_VERSION'
  | 'GATEWAY_AGENT_DISCONNECTED';

export class MikrotikError extends AppError {
  public readonly mikrotikCode: MikrotikErrorCode;

  constructor(
    statusCode: number,
    mikrotikCode: MikrotikErrorCode,
    message: string,
    details?: AppErrorDetails
  ) {
    super(statusCode, mikrotikCode, message, true, details);
    this.mikrotikCode = mikrotikCode;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class MikrotikAuthenticationError extends MikrotikError {
  constructor(
    message = 'Échec d\'authentification sur le routeur MikroTik : identifiants invalides ou privilèges insuffisants',
    details?: AppErrorDetails
  ) {
    super(502, 'MIKROTIK_AUTH_ERROR', message, details);
  }
}

export class MikrotikUnreachableError extends MikrotikError {
  constructor(
    message = 'Routeur MikroTik inaccessible sur le réseau ou tunnel VPN hors ligne',
    details?: AppErrorDetails
  ) {
    super(503, 'MIKROTIK_UNREACHABLE', message, details);
  }
}

export class MikrotikTimeoutError extends MikrotikError {
  constructor(
    message = 'Délai d\'attente dépassé lors de la communication avec le routeur MikroTik',
    details?: AppErrorDetails
  ) {
    super(504, 'MIKROTIK_TIMEOUT', message, details);
  }
}

export class MikrotikCommandRejectedError extends MikrotikError {
  constructor(
    message = 'Commande refusée par RouterOS (!trap)',
    details?: AppErrorDetails
  ) {
    super(422, 'MIKROTIK_COMMAND_REJECTED', message, details);
  }
}

export class MikrotikInvalidResponseError extends MikrotikError {
  constructor(
    message = 'Réponse malformée ou invalide reçue du routeur MikroTik',
    details?: AppErrorDetails
  ) {
    super(502, 'MIKROTIK_INVALID_RESPONSE', message, details);
  }
}

export class MikrotikUnsupportedVersionError extends MikrotikError {
  constructor(
    message = 'Version de RouterOS non prise en charge (seules les versions v6 et v7 sont supportées)',
    details?: AppErrorDetails
  ) {
    super(422, 'MIKROTIK_UNSUPPORTED_VERSION', message, details);
  }
}

export class GatewayAgentDisconnectedError extends MikrotikUnreachableError {
  constructor(
    message = 'L\'agent passerelle s\'est déconnecté pendant l\'exécution de la commande',
    details?: AppErrorDetails
  ) {
    super(message, details);
    (this as any).statusCode = 502;
    (this as any).errorCode = 'GATEWAY_AGENT_DISCONNECTED';
    (this as any).mikrotikCode = 'GATEWAY_AGENT_DISCONNECTED';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

