import { ConflictError } from '../../errors/AppError';

export type UniqueLockEntityType =
  | 'ticket_code'
  | 'batch_number'
  | 'batch_generation'
  | 'payment_reference'
  | 'commission_reference'
  | 'payout_payment_id'
  | 'sale_number'
  | 'idempotency_key'
  | 'vendor_phone'
  | 'vendor_user_id'
  | 'mikrotik_profile'
  | 'returned_tickets_ref'
  | 'refund_reference'
  | 'ticket_first_login'
  | 'router_ip'
  | 'router_name'
  | 'order_payment_initiation'
  // Mission 05.13-C2.1 : un identifiant de transaction prestataire ne peut confirmer qu'une seule commande
  | 'payment_provider_txn'
  // Mission 05.13-C2.1 : chaque événement webhook (eventId ou empreinte du corps brut) n'est traité qu'une fois
  | 'payment_webhook_event'
  // Mission 05.13-C3 : une commande publique ne peut générer qu'un seul ticket Hotspot
  | 'order_ticket'
  // Mission 05.13-C3 : verrou d'exclusion mutuelle pendant l'orchestration de provisionnement d'une commande
  | 'order_ticket_provisioning'
  // Mission 05.24-A : un vendeur ne peut être affecté qu'à un seul point de vente actif à la fois
  | 'vendor_pos_assignment';

/**
 * Formatage déterministe d'un identifiant de verrou d'unicité pour Firestore.
 *
 * NOTE ARCHITECTURALE CRUCIALE SUR FIRESTORE :
 * Firestore ne dispose pas de contrainte SQL 'UNIQUE'. Un index Firestore sert uniquement
 * au filtrage et au tri, il n'empêche JAMAIS deux écritures concurrentes d'insérer la même valeur.
 *
 * Pour garantir une unicité stricte sous forte concurrence dans Firestore :
 * 1. Soit la valeur unique sert d'ID de document direct (ex: doc(tickets, code)).
 * 2. Soit on utilise une collection de verrous d'unicité ('unique_locks') dans une transaction
 *    Firestore atomique (transaction.get + transaction.set).
 */
export const buildUniqueLockId = (
  entityType: UniqueLockEntityType,
  rawUniqueValue: string
): string => {
  const normalizedValue = rawUniqueValue.trim().toUpperCase();
  return `${entityType}:${normalizedValue}`;
};

/**
 * Simule et vérifie la logique transactionnelle d'acquisition de verrou d'unicité.
 */
export const verifyUniqueLockAcquisition = (
  existingLockEntityId: string | null,
  newEntityId: string,
  entityType: UniqueLockEntityType,
  value: string
): void => {
  if (existingLockEntityId && existingLockEntityId !== newEntityId) {
    throw new ConflictError(
      `Conflit d'unicité Firestore : la valeur "${value}" pour "${entityType}" est déjà réservée par l'entité "${existingLockEntityId}"`
    );
  }
};
