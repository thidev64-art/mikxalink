import {
  BaseDomainEntity,
  Currency,
  PlanSnapshot,
  CommissionRuleSnapshot,
  TimeAccountingMode,
  TicketOriginType,
  UserRole,
  PlanExpirationMode,
  VoucherMode,
  TicketCodeCharset,
} from './common';

// -------------------------------------------------------------
// 1. ROUTEURS (routers)
// -------------------------------------------------------------
export type RouterStatus = 'online' | 'offline' | 'unreachable' | 'maintenance' | 'archived';
export type RouterOSVersion = 'v6' | 'v7';
export type RouterConnectionMode = 'mtls-relay' | 'gateway' | 'direct';

export interface RouterOnlineTicketConfig {
  /** Mode de génération des tickets achetés en ligne sur ce MikroTik : 'vc' (Voucher / code unique) ou 'up' (Identifiant + Mot de passe) */
  voucherMode: VoucherMode;
  /** Longueur de la partie aléatoire du code généré (4 à 16 caractères, défaut : 8) */
  codeLength: number;
  /** Jeu de caractères configuré par l'administrateur (défaut effectif : 'alphanumeric_upper') */
  codeCharset?: TicketCodeCharset;
  /** Préfixe optionnel du code (ex: 'ONL-', 'WIFI-' ou '' pour aucun préfixe ; défaut : 'ONL-') */
  ticketPrefix: string;
  /** URL de connexion du portail captif MikroTik pour le bouton de connexion automatique 1-clic (ex: http://10.5.50.1/login) */
  hotspotLoginUrl: string | null;
}

export interface RouterEntity extends BaseDomainEntity {
  name: string;
  ipAddress: string;
  apiPort: number;
  rosVersion: RouterOSVersion;
  status: RouterStatus;
  lastSeenAt: Date | null;
  zoneIds: string[];
  credentialsEncrypted: string;
  connectionMode?: RouterConnectionMode;
  agentId?: string | null;
  allowDirectTcp?: boolean;
  onlineTicketConfig?: RouterOnlineTicketConfig | null;
  vpnUsername?: string | null;
  vpnIp?: string | null;
  onboardingStatus?:
    | 'preparing'
    | 'script_ready'
    | 'awaiting_script'
    | 'connecting'
    | 'rotating_credentials'
    | 'configuring'
    | 'operational'
    | 'failed'
    | 'expired'
    | null;
  onboardingSessionId?: string | null;
  bootstrapRotatedAt?: Date | null;
  macAddress: string | null;
  model: string | null;
  uptimeSeconds: number | null;
  notes: string | null;
  archivedAt?: Date | null;
  archivedBy?: string | null;
  archiveReason?: string | null;
}

// -------------------------------------------------------------
// 2. ZONES WI-FI (wifi_zones)
// -------------------------------------------------------------
export type WifiZoneStatus = 'active' | 'inactive' | 'archived';

export interface WifiZoneEntity extends BaseDomainEntity {
  name: string;
  description: string | null;
  routerIds: string[];
  status: WifiZoneStatus;
  /** Frais MoneyFusion du paiement en ligne ajoutés au prix payé par le client (absent = oui). Non : la zone les absorbe. */
  customerPaysOnlineFees?: boolean;
  archivedAt?: Date | null;
  archivedBy?: string | null;
  archiveReason?: string | null;
}

// -------------------------------------------------------------
// 3. POINTS DE VENTE (points_of_sale)
// -------------------------------------------------------------
export type PointOfSaleStatus = 'active' | 'suspended' | 'closed' | 'archived';

export interface CommercialAssignmentHistoryEntry {
  vendorId: string | null;
  vendorName?: string | null;
  pointOfSaleId: string;
  pointOfSaleName?: string | null;
  action: 'assigned' | 'replaced' | 'unassigned';
  previousVendorId?: string | null;
  previousVendorName?: string | null;
  reason?: string | null;
  actorId: string;
  changedAt: Date | string;
}

export interface PointOfSaleLocation {
  address: string;
  city: string;
  neighborhood?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  notes?: string | null;
}

export interface PointOfSaleEntity extends BaseDomainEntity {
  name: string;
  zoneId: string;
  assignedVendorId: string | null;
  location: PointOfSaleLocation;
  status: PointOfSaleStatus;
  assignmentHistory?: CommercialAssignmentHistoryEntry[];
  archivedAt?: Date | null;
  archivedBy?: string | null;
  archiveReason?: string | null;
}

// -------------------------------------------------------------
// 4. VENDEURS (vendors)
// -------------------------------------------------------------
export type VendorStatus = 'active' | 'suspended' | 'inactive' | 'archived';
export type VendorActivationStatus = 'pending_activation' | 'active' | 'suspended';

export interface VendorInvitation {
  token: string;
  expiresAt: string;
  sentAt: string;
  usedAt: string | null;
  revokedAt?: string | null;
}

export interface VendorEntity extends BaseDomainEntity {
  userId: string | null; // Identifiant Clerk (null avant activation)
  fullName: string;
  businessName?: string | null;
  contactName?: string | null;
  phone: string;
  email: string | null;
  /** Conservé pour compatibilité ; limité à au plus 1 point de vente actif ([posId] ou []) */
  pointOfSaleIds: string[];
  assignedPointOfSaleId?: string | null;
  assignmentHistory?: CommercialAssignmentHistoryEntry[];
  status: VendorStatus;
  activationStatus: VendorActivationStatus;
  invitation?: VendorInvitation | null;
  archivedAt?: Date | null;
  archivedBy?: string | null;
  archiveReason?: string | null;
}

// -------------------------------------------------------------
// 5. FORFAITS (plans)
// -------------------------------------------------------------
export type PlanStatus = 'active' | 'inactive' | 'archived';

export interface PlanEntity extends BaseDomainEntity {
  name: string;
  description: string | null;
  priceAmountXOF: number; // Entier positif en FCFA (ex: 100, 500, 2000)
  currency: Currency;
  timeAccountingMode: TimeAccountingMode; // 'calendar_validity' vs 'accumulated_uptime'
  durationMinutes: number; // Durée principale
  calendarExpiryAfterFirstLoginMinutes: number | null; // Limite calendaire max optionnelle pour accumulated_uptime
  rateLimit: string; // Format MikroTik: "rx/tx" (ex: "2M/1M")
  mikrotikProfile: string; // Nom du profil Hotspot RouterOS
  dataLimitBytes: number | null; // Quota total de données optionnel en octets
  expirationMode: PlanExpirationMode; // Mode d'expiration compatible MikroTik / RouterOS
  lockToMacOnFirstLogin: boolean; // Verrouillage à la première adresse MAC observée
  sharedUsers: number; // Nombre de connexions simultanées autorisées (défaut: 1 pour vouchers)
  availableOnline: boolean; // Vente directe en ligne (Mode A)
  availablePhysical: boolean; // Vente par lot physique (Mode B)
  zoneId?: string | null; // Périmètre technique : Zone Wi-Fi associée (Mission 05.14-B)
  routerId?: string | null; // Périmètre technique : Routeur MikroTik cible associé (Mission 05.14-B)
  profileSynced?: boolean; // Indique si le profil Hotspot RouterOS est vérifié/créé sur le MikroTik cible
  lastProfileSyncedAt?: Date | null;
  lastProfileSyncError?: string | null;
  status: PlanStatus;
  /** Forfait recréé depuis un profil existant du routeur (ex. Mikhmon) : suivi seulement, le profil n'est jamais modifié. */
  importSource?: 'mikhmon' | null;
}

// -------------------------------------------------------------
// 6. LOTS DE TICKETS (ticket_batches)
// -------------------------------------------------------------
export type TicketBatchStatus =
  | 'draft'
  | 'generated'
  | 'assigned'
  | 'in_reconciliation'
  | 'closed'
  | 'settled'
  | 'cancelled';

export interface BatchGenerationOptions {
  codeLength: number; // Longueur du code (3 à 16, défaut: 6)
  codeCharset?: TicketCodeCharset; // Jeu de caractères (chiffres, minuscules, majuscules, combinaisons)
  ticketPrefix: string | null; // Préfixe optionnel (ex: "TIK-")
  voucherMode: VoucherMode; // 'vc' (Username = Password) ou 'up' (Username + Password)
}

export interface BatchCollectionRecord {
  collectionId: string;
  paymentReference: string;
  amountXOF: number;
  collectedAt: Date;
  collectedByUserId: string;
  notes?: string | null;
}

export interface BatchReturnRecord {
  returnId: string;
  returnReference?: string | null;
  returnedCount: number;
  returnedValueXOF: number;
  returnedTicketIds?: string[];
  returnedTicketCodes?: string[];
  reason: string;
  returnedAt: Date;
  returnedByUserId: string;
}

export type DiscrepancyDeclarationStatus = 'pending' | 'in_review' | 'approved' | 'resolved' | 'rejected';

export interface BatchDiscrepancyRecord {
  declarationId: string;
  amountXOF: number;
  reason: string;
  category?: string | null;
  justification?: string | null;
  vendorId?: string | null;
  pointOfSaleId?: string | null;
  declaredByUserId: string;
  declaredByRole: UserRole;
  declaredAt: Date;
  status: DiscrepancyDeclarationStatus;
  reviewedByUserId?: string | null;
  reviewedAt?: Date | null;
  reviewNotes?: string | null;
  updatedAt?: Date | null;
}

export interface BatchRefundRecord {
  refundId: string;
  refundReference: string;
  amountXOF: number;
  reason: string;
  refundedAt: Date;
  refundedByUserId: string;
  notes?: string | null;
}

export interface TicketBatchEntity extends BaseDomainEntity {
  batchNumber: string; // Ex: LOT-2026-0001
  planId: string;
  planSnapshot: PlanSnapshot; // Fige les caractéristiques du forfait à la génération
  pointOfSaleId: string; // Point de vente d'origine obligatoire dès la création du lot (Mission 04.3C-2)
  zoneId?: string | null; // Zone Wi-Fi associée au lot (Mission 05.14-B)
  quantity: number; // Nombre de tickets (ex: 100)

  // Options de génération mémorisées avec le lot
  batchGenerationOptions?: BatchGenerationOptions;

  // Comptabilité financière séparée (Règle non-négociable Mission 03 & 03.1)
  totalNominalValueXOF: number; // Valeur nominale totale (ex: 10 000 FCFA)
  commissionRuleSnapshot: CommissionRuleSnapshot; // Règle figée au moment du lot (ex: 2 000 FCFA)
  collectedAmountXOF: number; // Montant réellement remis par la vendeuse à la plateforme
  dueAmountXOF: number; // Montant restant dû par la vendeuse (totalNominal - collected - discrepancy)
  commissionEarnedXOF: number; // Commission devenue exigible après validation de la clôture
  commissionPaidXOF: number; // Commission effectivement versée à la vendeuse
  discrepancyAmountXOF: number; // Écarts, pertes de tickets ou régularisations approuvées

  // Compteurs d'état des tickets
  ticketsGeneratedCount: number;
  ticketsSoldKnownCount: number;
  ticketsActiveCount: number;
  ticketsExhaustedCount: number;
  ticketsDisabledCount: number;

  // Synchronisation MikroTik (Mission 04.6-D & 05.12-D)
  targetRouterId?: string | null;
  syncedTicketsCount?: number;
  pendingTicketsCount?: number;
  errorTicketsCount?: number;
  lastSyncedAt?: Date | null;

  status: TicketBatchStatus;
  generatedByUserId: string;
  assignedVendorId: string | null;
  assignedAt: Date | null;

  // Validation de réconciliation et clôture par le Super Admin (Décision Mission 03.1)
  reconciledByUserId: string | null;
  reconciledAt: Date | null;
  closedByUserId: string | null;
  closedAt: Date | null;
  settledByUserId: string | null;
  settledAt: Date | null;

  // Historique financier et traçabilité durable (Mission 04.2 & 04.4-E & 04.4-E.2)
  refundDueAmountXOF: number; // Somme à restituer ou avoir dû au vendeur (suite aux retours après paiement)
  refundPaidAmountXOF: number; // Somme effectivement restituée ou soldée au vendeur
  collectionHistory: BatchCollectionRecord[];
  returnHistory: BatchReturnRecord[];
  refundHistory: BatchRefundRecord[];
  discrepancyDeclarations?: BatchDiscrepancyRecord[];

  // Suppression d'un lot créé par erreur (aucun ticket utilisé, rien encaissé)
  cancelledAt?: Date | null;
  cancelledByUserId?: string | null;
  cancelReason?: string | null;
}

// -------------------------------------------------------------
// 7. ATTRIBUTIONS DE LOTS (batch_assignments)
// -------------------------------------------------------------
export type BatchAssignmentStatus = 'active' | 'settled' | 'revoked';

export interface BatchAssignmentEntity extends BaseDomainEntity {
  batchId: string;
  pointOfSaleId: string;
  vendorId: string;
  assignedByUserId: string;
  handoverDate: Date;
  initialDueAmountXOF: number; // Valeur nominale initiale due par la vendeuse
  status: BatchAssignmentStatus;
  notes: string | null;
}

// -------------------------------------------------------------
// 8. TICKETS HOTSPOT (tickets)
// -------------------------------------------------------------
export type TicketStatus =
  | 'available'
  | 'assigned'
  | 'sold'
  | 'active'
  | 'exhausted'
  | 'expired'
  | 'disabled';

/**
 * État technique de synchronisation réseau sur MikroTik (Mission 04.6-D).
 * Strictement distinct du statut métier TicketStatus :
 * un ticket provisionné ('synced') reste 'available' tant qu'il n'a pas été connecté.
 */
export type TicketSyncStatus =
  | 'pending_create'
  | 'synced'
  | 'pending_disable'
  | 'disabled_on_router'
  | 'sync_error';

export type TicketSyncOperationType =
  | 'sync_profile'
  | 'create_user'
  | 'disable_user';

export interface TicketSyncAttemptRecord {
  attemptId: string;
  routerId: string;
  ticketId: string;
  operation: TicketSyncOperationType;
  attemptedAt: Date;
  status: 'success' | 'failed';
  attemptNumber: number;
  errorCode?: string | null;
  errorMessage?: string | null;
}

export interface TicketEntity extends BaseDomainEntity {
  code: string; // Identifiant de connexion unique (login)
  password: string; // Mot de passe Hotspot
  voucherMode?: VoucherMode; // 'vc' (code unique) ou 'up' (identifiant + mot de passe distincts)
  planId: string;
  planSnapshot: PlanSnapshot; // Caractéristiques historiques protégées contre modifications futures

  // Origine et rattachement immuables
  originType: TicketOriginType; // 'physical_batch' | 'online_direct'
  /** Note (commentaire) du compte sur le routeur au moment de l'import Mikhmon, ex. « vc-123-12.20.26-Ali ». */
  routerComment?: string | null;
  /** Vrai si le ticket vient d'un import Mikhmon (reste vrai après rattachement à un lot vendeur). */
  importedFromRouter?: boolean;
  batchId: string | null; // Rattaché au lot (null si Mode A en ligne)
  originPointOfSaleId: string | null; // Point de vente d'origine STRICTEMENT IMMUABLE
  orderId?: string | null; // Commande publique associée (Mission 05.13-C3, null si lot physique)
  isTest?: boolean; // Marqueur léger d'isolation pour les tickets de test/sandbox (Mission 05.13-C3.1)

  status: TicketStatus;

  // Suivi de synchronisation MikroTik (Mission 04.6-D)
  syncStatus?: TicketSyncStatus;
  targetRouterId?: string | null;
  provisionedRouterId?: string | null;
  lastSyncedAt?: Date | null;
  syncAttempts?: number;
  lastSyncError?: string | null;
  syncHistory?: TicketSyncAttemptRecord[];

  // Suivi de consommation et expiration
  firstLoginAt: Date | null; // Première connexion observée
  firstLoginRouterId: string | null; // Routeur de première connexion (ne modifie pas originPointOfSaleId)
  lastSeenAt: Date | null;
  expiresAt: Date | null; // Date d'expiration calculée (un ticket physique n'expire PAS avant 1ère connexion)
  consumedUptimeSeconds: number; // Pour le mode temps cumulé (accumulated_uptime)
  macAddress: string | null;
  // Télémétrie de session réelle observée sur MikroTik (optionnelle, rétrocompatible)
  lastClientIp?: string | null;
  lastActiveSessionId?: string | null;
  lastBytesIn?: number;
  lastBytesOut?: number;
  sessionsCount?: number;
  isSessionActive?: boolean;
}

// -------------------------------------------------------------
// 9. VENTES (sales)
// -------------------------------------------------------------
export type SaleType = 'online_direct' | 'vendor_batch_cash';
export type BuyerType = 'client' | 'vendor';

export interface SaleEntity extends BaseDomainEntity {
  saleNumber: string; // Ex: VNT-2026-0001
  saleType: SaleType;
  buyerType: BuyerType;
  buyerUserId: string | null;
  buyerPhone: string | null;
  pointOfSaleId: string | null;
  batchId: string | null;
  ticketId: string | null; // Obligatoire en Mode A (online_direct) et Mode B (vendor_batch_cash par ticket)
  nominalAmountXOF: number; // Valeur faciale
  netAmountXOF: number; // Montant réellement perçu par la plateforme
  currency: Currency;
  paymentId: string | null; // Obligatoire en Mode A (online_direct), nullable en Mode B (règlement tracé sur le lot)
}

// -------------------------------------------------------------
// 10. PAIEMENTS (payments)
// -------------------------------------------------------------
export type PaymentProvider = 'moneyfusion' | 'cash' | 'manual_admin' | 'simulator' | 'wallet';
export type PaymentStatus = 'pending' | 'confirmed' | 'failed' | 'cancelled' | 'refunded';
export type PaymentVerifiedBy = 'server_webhook' | 'admin_manual' | 'system';
export type PaymentPayerType = 'client' | 'vendor' | 'system';
export type PaymentRelatedEntityType = 'sale' | 'batch' | 'commission' | 'order';

export interface PaymentEntity extends BaseDomainEntity {
  paymentReference: string; // Ex: PAY-2026-0001
  provider: PaymentProvider;
  providerTransactionId: string | null;
  /** Frais prélevés par le prestataire (MoneyFusion), quand il les communique. */
  providerFeeXOF?: number | null;
  /** Montant réellement reçu après ces frais. */
  netReceivedXOF?: number | null;
  amountXOF: number; // Entier positif
  currency: Currency;
  idempotencyKey: string; // Clé d'idempotence anti-doublon serveur
  status: PaymentStatus;
  payerType: PaymentPayerType;
  payerPhone: string | null;
  payerUserId: string | null;
  confirmedAt: Date | null;
  verifiedBy: PaymentVerifiedBy;
  relatedEntityType: PaymentRelatedEntityType;
  relatedEntityId: string;
  metadata: Record<string, unknown>;
}

// -------------------------------------------------------------
// 11. COMMISSIONS (commissions)
// -------------------------------------------------------------
export type CommissionStatus =
  | 'pending_closure' // En attente de la clôture et validation de réconciliation par le Super Admin
  | 'payable' // Clôture validée par le Super Admin, commission débloquée et exigible
  | 'partially_paid' // Versement partiel effectué
  | 'paid_out' // Intégralité de la commission versée
  | 'cancelled'; // Lot annulé

export interface CommissionPayoutRecord {
  payoutId: string;
  amountXOF: number;
  paymentId: string; // Référence de la transaction de versement
  paidAt: Date;
  paidByUserId: string;
}

export type CommissionTrigger = 'batch_closure' | 'tickets_consumed' | 'manual_approval';

export interface CommissionEntity extends BaseDomainEntity {
  commissionReference: string; // Ex: COM-2026-0001
  vendorId: string;
  pointOfSaleId: string;
  batchId: string;
  nominalBatchValueXOF: number;
  amountXOF: number; // Montant total de commission exigible en FCFA
  paidAmountXOF: number; // Cumul des versements effectués
  remainingAmountXOF: number; // Solde restant à verser (amountXOF - paidAmountXOF)
  ruleSnapshot: CommissionRuleSnapshot;
  status: CommissionStatus;
  triggerEvent: CommissionTrigger;
  approvedByUserId: string | null; // Super Admin ayant validé la clôture du lot
  approvedAt: Date | null;
  payoutHistory: CommissionPayoutRecord[]; // Historique inaltérable de tous les versements
  notes: string | null;
}

// -------------------------------------------------------------
// 12. JOURNAL DES OPÉRATIONS (audit_logs)
// -------------------------------------------------------------
export interface AuditLogEntity {
  id: string;
  action: string; // Ex: 'batch.create', 'ticket.disable', 'payment.confirm'
  actorId: string;
  actorRole: UserRole;
  targetEntity: string;
  targetId: string;
  changes: {
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
  };
  ipAddress: string | null;
  userAgent: string | null;
  timestamp: Date; // Immuable serveur
}

// -------------------------------------------------------------
// 13. CLÉS D'IDEMPOTENCE (idempotency_keys)
// Collection complémentaire pour la stricte idempotence financière et technique
// -------------------------------------------------------------
export type IdempotencyOperationType =
  | 'payment_confirmation'
  | 'ticket_generation'
  | 'batch_creation'
  | 'commission_payout'
  | 'public_order_creation'
  | 'payment_webhook'
  | 'order_payment_initiation'
  | 'order_ticket_provisioning';

export type IdempotencyStatus = 'in_progress' | 'completed' | 'failed';

export interface IdempotencyKeyEntity extends BaseDomainEntity {
  operationType: IdempotencyOperationType;
  status: IdempotencyStatus;
  requestHash?: string | null;
  responsePayload: Record<string, unknown> | null;
  resourceId: string | null;
  expiresAt: Date;
}
