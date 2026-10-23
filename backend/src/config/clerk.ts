import { env } from './env';

export interface ClerkHealthStatus {
  status: 'ready' | 'not_configured' | 'error';
  message: string;
  provider: 'clerk';
}

export const isClerkConfigured = (): boolean => {
  return Boolean(env.CLERK_SECRET_KEY && env.CLERK_PUBLISHABLE_KEY);
};

export const getClerkHealth = (): ClerkHealthStatus => {
  if (isClerkConfigured()) {
    return {
      status: 'ready',
      message: 'Identifiants Clerk configurés.',
      provider: 'clerk',
    };
  }

  return {
    status: 'not_configured',
    message: 'Identifiants Clerk non configurés. Renseignez CLERK_PUBLISHABLE_KEY et CLERK_SECRET_KEY dans .env.',
    provider: 'clerk',
  };
};
