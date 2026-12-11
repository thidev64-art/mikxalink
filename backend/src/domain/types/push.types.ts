import { UserRole } from './common';

/** Abonnement Web Push d'un appareil (un par navigateur / téléphone). */
export interface PushSubscriptionEntity {
  /** Empreinte SHA-256 de l'endpoint : un appareil = un document. */
  id: string;
  userId: string;
  role: UserRole;
  vendorId: string | null;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userAgent: string | null;
  createdAt: Date;
  lastSuccessAt: Date | null;
}
