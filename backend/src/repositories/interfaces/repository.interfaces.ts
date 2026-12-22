import {
  RouterEntity,
  WifiZoneEntity,
  PointOfSaleEntity,
  VendorEntity,
  PlanEntity,
  TicketBatchEntity,
  BatchAssignmentEntity,
  TicketEntity,
  TicketStatus,
  SaleEntity,
  PaymentEntity,
  PaymentRelatedEntityType,
  CommissionEntity,
  AuditLogEntity,
  IdempotencyKeyEntity,
  TicketOriginType,
  IncidentEntity,
  IncidentStatus,
  IncidentCategory,
  WithdrawalEntity,
  WithdrawalStatus,
  NotificationEntity,
  UserRole,
  PublicOrderEntity,
  RouterOnboardingSessionEntity,
  VendorCashSettings,
  VendorRemittanceEntity,
} from '../../domain/types';

export type TransactionContext = any;

export interface PaginatedResult<T> {
  items: T[];
  nextCursor?: string | null;
  hasMore: boolean;
  total?: number;
}

export interface ITransactionRunner {
  runTransaction<T>(updateFunction: (tx: TransactionContext) => Promise<T>): Promise<T>;
}

export interface IBaseRepository<T> {
  findById(id: string, tx?: TransactionContext): Promise<T | null>;
  findAll(limit?: number, tx?: TransactionContext): Promise<T[]>;
  findPaginated?(options: { pageSize: number; cursor?: string; tx?: TransactionContext }): Promise<PaginatedResult<T>>;
  create(data: Omit<T, 'id' | 'createdAt' | 'updatedAt'>, customId?: string, tx?: TransactionContext): Promise<T>;
  update(id: string, data: Partial<Omit<T, 'id' | 'createdAt'>>, tx?: TransactionContext, currentSnapshot?: T): Promise<T>;
  delete(id: string, tx?: TransactionContext): Promise<boolean>;
}

export interface IPlanRepository extends IBaseRepository<PlanEntity> {
  findActive(): Promise<PlanEntity[]>;
  findByMikrotikProfile(profile: string, routerId?: string | null): Promise<PlanEntity | null>;
  findByRouterId?(routerId: string): Promise<PlanEntity[]>;
  findByZoneId?(zoneId: string): Promise<PlanEntity[]>;
}

export interface ITicketBatchRepository extends IBaseRepository<TicketBatchEntity> {
  findByPointOfSaleId(pointOfSaleId: string): Promise<TicketBatchEntity[]>;
  findByBatchNumber(batchNumber: string): Promise<TicketBatchEntity | null>;
  findByVendorId(vendorId: string): Promise<TicketBatchEntity[]>;
}

export interface IBatchAssignmentRepository extends IBaseRepository<BatchAssignmentEntity> {
  findByBatchId(batchId: string, tx?: TransactionContext): Promise<BatchAssignmentEntity | null>;
  findByVendorId(vendorId: string): Promise<BatchAssignmentEntity[]>;
}

export interface ITicketRepository extends IBaseRepository<TicketEntity> {
  findByCode(code: string, tx?: TransactionContext): Promise<TicketEntity | null>;
  findByCodes?(codes: string[], tx?: TransactionContext): Promise<TicketEntity[]>;
  findByOrderId?(orderId: string, tx?: TransactionContext): Promise<TicketEntity | null>;
  findByBatchId(batchId: string, limit?: number, tx?: TransactionContext): Promise<TicketEntity[]>;
  /** Tickets déjà utilisés par un appareil (MAC en majuscules, relevée par la synchronisation). */
  findByMacAddress?(macAddress: string, limit?: number): Promise<TicketEntity[]>;
  findByOriginPointOfSaleId(pointOfSaleId: string, limit?: number, tx?: TransactionContext): Promise<TicketEntity[]>;
  /** Tickets créés sur un routeur donné (provisionedRouterId). */
  findByProvisionedRouterId?(routerId: string, limit?: number): Promise<TicketEntity[]>;
  findByStatuses?(statuses: TicketStatus[], limit?: number, tx?: TransactionContext): Promise<TicketEntity[]>;
  countByOriginType?(originType: TicketOriginType, tx?: TransactionContext): Promise<number>;
  /** Nombre de tickets d'un lot dans l'un des statuts donnés (requête de comptage, une lecture facturée). */
  countByBatchIdAndStatuses?(batchId: string, statuses: TicketStatus[]): Promise<number>;
}

export interface IVendorCashRepository {
  getSettings(): Promise<VendorCashSettings>;
  saveSettings(settings: VendorCashSettings): Promise<VendorCashSettings>;
  createRemittance(
    data: Omit<VendorRemittanceEntity, 'id' | 'createdAt' | 'updatedAt'>,
    id: string,
    tx?: TransactionContext
  ): Promise<VendorRemittanceEntity>;
  findRemittanceById(id: string, tx?: TransactionContext): Promise<VendorRemittanceEntity | null>;
  listRemittancesByVendor(vendorId: string, limit?: number): Promise<VendorRemittanceEntity[]>;
}

export interface ISaleRepository extends IBaseRepository<SaleEntity> {
  findBySaleNumber(saleNumber: string, tx?: TransactionContext): Promise<SaleEntity | null>;
  findByPaymentId(paymentId: string, tx?: TransactionContext): Promise<SaleEntity | null>;
  findByTicketId?(ticketId: string, tx?: TransactionContext): Promise<SaleEntity | null>;
  findByBatchId?(batchId: string, tx?: TransactionContext): Promise<SaleEntity[]>;
}

export interface IPaymentRepository extends IBaseRepository<PaymentEntity> {
  findByIdempotencyKey(key: string): Promise<PaymentEntity | null>;
  findByPaymentReference(reference: string): Promise<PaymentEntity | null>;
  findByProviderTransactionId(providerTxId: string): Promise<PaymentEntity | null>;
  findByRelatedEntity(relatedEntityType: PaymentRelatedEntityType, relatedEntityId: string): Promise<PaymentEntity[]>;
  /** Paiements d'un prestataire (calcul des revenus en ligne disponibles au retrait). */
  findByProvider?(provider: string, limit?: number): Promise<PaymentEntity[]>;
}

export interface IOrderRepository extends IBaseRepository<PublicOrderEntity> {
  findByReference(reference: string, tx?: TransactionContext): Promise<PublicOrderEntity | null>;
  findByIdempotencyKey(key: string, tx?: TransactionContext): Promise<PublicOrderEntity | null>;
  findPendingExpired(cutoffDate: Date, limit?: number): Promise<PublicOrderEntity[]>;
  findPendingFulfillment?(limit?: number): Promise<PublicOrderEntity[]>;
}

export interface ICommissionRepository extends IBaseRepository<CommissionEntity> {
  findByVendorId(vendorId: string): Promise<CommissionEntity[]>;
  findByBatchId(batchId: string, tx?: TransactionContext): Promise<CommissionEntity | null>;
}

export interface IRouterRepository extends IBaseRepository<RouterEntity> {
  findByIpAddress(ipAddress: string): Promise<RouterEntity | null>;
  findOnline(): Promise<RouterEntity[]>;
}

export interface IPointOfSaleRepository extends IBaseRepository<PointOfSaleEntity> {
  findByZoneId(zoneId: string, tx?: TransactionContext): Promise<PointOfSaleEntity[]>;
  findByVendorId(vendorId: string, tx?: TransactionContext): Promise<PointOfSaleEntity[]>;
}

export interface IWifiZoneRepository extends IBaseRepository<WifiZoneEntity> {
  findActive(): Promise<WifiZoneEntity[]>;
}

export interface IVendorRepository extends IBaseRepository<VendorEntity> {
  findByUserId(userId: string): Promise<VendorEntity | null>;
  findByPhone(phone: string): Promise<VendorEntity | null>;
  findByEmail(email: string): Promise<VendorEntity | null>;
  findByInvitationToken(token: string): Promise<VendorEntity | null>;
}

export interface IAuditLogRepository {
  createLog(log: Omit<AuditLogEntity, 'id' | 'timestamp'>, tx?: TransactionContext): Promise<AuditLogEntity>;
  findByTarget(targetEntity: string, targetId: string, limit?: number): Promise<AuditLogEntity[]>;
  findByActor(actorId: string, limit?: number): Promise<AuditLogEntity[]>;
  findRecent(limit?: number): Promise<AuditLogEntity[]>;
}

export interface IIdempotencyRepository {
  acquireKey(key: string, operationType: string, expiresInSeconds?: number, requestHash?: string): Promise<boolean>;
  completeKey(key: string, resourceId: string, responsePayload?: Record<string, unknown>): Promise<void>;
  failKey(key: string): Promise<void>;
  getKey(key: string): Promise<IdempotencyKeyEntity | null>;
}

export interface IUniqueLockRepository {
  acquireLock(entityType: string, value: string, entityId: string, tx?: TransactionContext): Promise<boolean>;
  releaseLock(entityType: string, value: string, entityId?: string, tx?: TransactionContext): Promise<void>;
  getLockOwner(entityType: string, value: string, tx?: TransactionContext): Promise<string | null>;
  /** Écriture seule d'un verrou dans une transaction (lectures préalables obligatoires via getLockOwner) */
  writeLock(entityType: string, value: string, entityId: string, tx?: TransactionContext): Promise<void>;
  /** Libère un verrou uniquement s'il dépasse l'âge maximal autorisé (récupération après crash) */
  releaseStaleLock?(entityType: string, value: string, maxAgeMs: number): Promise<boolean>;
}

export interface IIncidentRepository extends IBaseRepository<IncidentEntity> {
  findByStatus(status: IncidentStatus): Promise<IncidentEntity[]>;
  findByCategory(category: IncidentCategory): Promise<IncidentEntity[]>;
}

export interface IWithdrawalRepository extends IBaseRepository<WithdrawalEntity> {
  findByVendorId(vendorId: string): Promise<WithdrawalEntity[]>;
  findByStatus(status: WithdrawalStatus): Promise<WithdrawalEntity[]>;
  findByReference(reference: string): Promise<WithdrawalEntity | null>;
}

export interface FindNotificationsOptions {
  userId?: string;
  vendorId?: string | null;
  role?: UserRole;
  unreadOnly?: boolean;
  limit?: number;
}

export interface INotificationRepository extends IBaseRepository<NotificationEntity> {
  findForUser(options: FindNotificationsOptions): Promise<NotificationEntity[]>;
  findByEventKey(eventKey: string): Promise<NotificationEntity | null>;
  markAsRead(id: string, userId?: string): Promise<NotificationEntity | null>;
  markAllAsRead(options: { userId?: string; vendorId?: string | null; role?: UserRole }): Promise<number>;
  countUnread(options: { userId?: string; vendorId?: string | null; role?: UserRole }): Promise<number>;
}

export interface IRouterOnboardingSessionRepository
  extends IBaseRepository<RouterOnboardingSessionEntity> {
  findByRouterId(routerId: string): Promise<RouterOnboardingSessionEntity | null>;
  findByEnrollmentTokenHash(tokenHash: string): Promise<RouterOnboardingSessionEntity | null>;
}


/** Abonnements Web Push (un document par appareil). */
export interface IPushSubscriptionRepository {
  upsert(entity: import('../../domain/types').PushSubscriptionEntity): Promise<void>;
  deleteById(id: string): Promise<void>;
  markSuccess(id: string, at: Date): Promise<void>;
  findAll(limit: number): Promise<import('../../domain/types').PushSubscriptionEntity[]>;
}

/** Soldes des clients (identifiant du document = numéro normalisé). */
export interface ICustomerWalletRepository
  extends IBaseRepository<import('../../domain/types').CustomerWalletEntity> {}

/** Journal des mouvements de solde des clients. */
export interface ICustomerWalletMovementRepository
  extends IBaseRepository<import('../../domain/types').CustomerWalletMovementEntity> {
  findByWalletId(walletId: string, limit?: number): Promise<import('../../domain/types').CustomerWalletMovementEntity[]>;
}

export interface IOnlinePayoutBeneficiaryRepository
  extends IBaseRepository<import('../../domain/types').OnlinePayoutBeneficiaryEntity> {}

export interface IOnlinePayoutRepository extends IBaseRepository<import('../../domain/types').OnlinePayoutEntity> {
  findByProviderToken(token: string): Promise<import('../../domain/types').OnlinePayoutEntity | null>;
}

export interface IOnlinePayoutLedgerRepository
  extends IBaseRepository<import('../../domain/types').OnlinePayoutLedgerEntity> {}
