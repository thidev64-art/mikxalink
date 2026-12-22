import {
  IBaseRepository,
  IPlanRepository,
  ITicketBatchRepository,
  IBatchAssignmentRepository,
  ITicketRepository,
  ISaleRepository,
  IPaymentRepository,
  ICommissionRepository,
  IRouterRepository,
  IPointOfSaleRepository,
  IWifiZoneRepository,
  IVendorRepository,
  IAuditLogRepository,
  IIdempotencyRepository,
  IUniqueLockRepository,
  IIncidentRepository,
  IWithdrawalRepository,
  INotificationRepository,
  IOrderRepository,
  IRouterOnboardingSessionRepository,
  FindNotificationsOptions,
  ITransactionRunner,
  PaginatedResult,
  IVendorCashRepository,
} from '../../repositories/interfaces/repository.interfaces';
import {
  PlanEntity,
  TicketBatchEntity,
  BatchAssignmentEntity,
  TicketEntity,
  SaleEntity,
  PaymentEntity,
  PaymentRelatedEntityType,
  CommissionEntity,
  RouterEntity,
  PointOfSaleEntity,
  WifiZoneEntity,
  VendorEntity,
  AuditLogEntity,
  IdempotencyKeyEntity,
  TicketOriginType,
  IncidentEntity,
  IncidentStatus,
  IncidentCategory,
  WithdrawalEntity,
  WithdrawalStatus,
  RouterOnboardingSessionEntity,
  NotificationEntity,
  UserRole,
  PublicOrderEntity,
  GatewayAgentEntity,
  VendorCashSettings,
  VendorRemittanceEntity,
  DEFAULT_VENDOR_CASH_SETTINGS,
} from '../../domain/types';
import { IGatewayAgentRepository } from '../../repositories/interfaces/gateway-agent.repository.interface';
import {
  IRouterGatewayLeaseRepository,
  RouterGatewayLeaseEntity,
  LeaseAcquisitionResult,
} from '../../repositories/interfaces/router-gateway-lease.repository.interface';
import { generateEntityId } from '../../domain/utils/id-generator';
import { sanitizeForAudit } from '../../domain/utils/security.utils';
import { ConflictError } from '../../errors/AppError';

export class InMemoryBaseRepository<T extends { id: string; createdAt: Date; updatedAt: Date }>
  implements IBaseRepository<T>
{
  protected items = new Map<string, T>();

  async findById(id: string, tx?: any): Promise<T | null> {
    tx?.recordRead?.('findById');
    const item = this.items.get(id);
    return item ? { ...item } : null;
  }

  async findAll(limit?: number, tx?: any): Promise<T[]> {
    tx?.recordRead?.('findAll');
    if (limit !== undefined && limit > 0) {
      return Array.from(this.items.values()).slice(0, limit);
    }
    return Array.from(this.items.values()).map((item) => ({ ...item }));
  }

  async findPaginated(options: {
    pageSize: number;
    cursor?: string;
    tx?: any;
  }): Promise<PaginatedResult<T>> {
    options.tx?.recordRead?.('findPaginated');
    const { pageSize, cursor } = options;
    const all = Array.from(this.items.values()).map((item) => ({ ...item }));
    all.sort((a, b) => a.id.localeCompare(b.id));

    let startIndex = 0;
    if (cursor) {
      const foundIdx = all.findIndex((item) => item.id === cursor);
      if (foundIdx !== -1) {
        startIndex = foundIdx + 1;
      }
    }

    const slice = all.slice(startIndex, startIndex + pageSize + 1);
    const hasMore = slice.length > pageSize;
    const items = hasMore ? slice.slice(0, pageSize) : slice;
    const nextCursor = hasMore && items.length > 0 ? items[items.length - 1].id : null;

    return {
      items,
      nextCursor,
      hasMore,
      total: all.length,
    };
  }

  async create(data: Omit<T, 'id' | 'createdAt' | 'updatedAt'>, customId?: string, tx?: any): Promise<T> {
    tx?.recordWrite?.('create');
    const id = customId || generateEntityId('ITEM');
    const now = new Date();
    const item = {
      ...data,
      id,
      createdAt: now,
      updatedAt: now,
    } as unknown as T;

    this.items.set(id, item);
    return { ...item };
  }

  async update(id: string, data: Partial<Omit<T, 'id' | 'createdAt'>>, tx?: any, _currentSnapshot?: T): Promise<T> {
    tx?.recordWrite?.('update');
    const existing = this.items.get(id);
    if (!existing) {
      throw new Error(`Document avec l'identifiant ${id} introuvable`);
    }

    const updated = {
      ...existing,
      ...data,
      updatedAt: new Date(),
    } as T;

    this.items.set(id, updated);
    return { ...updated };
  }

  async delete(id: string, tx?: any): Promise<boolean> {
    tx?.recordWrite?.('delete');
    return this.items.delete(id);
  }

  clear(): void {
    this.items.clear();
  }

  snapshot(): Map<string, T> {
    const snap = new Map<string, T>();
    for (const [k, v] of this.items.entries()) {
      snap.set(k, structuredClone(v));
    }
    return snap;
  }

  restore(snap: Map<string, T>): void {
    this.items = snap;
  }
}

export class InMemoryPlanRepository
  extends InMemoryBaseRepository<PlanEntity>
  implements IPlanRepository
{
  async findActive(): Promise<PlanEntity[]> {
    return Array.from(this.items.values()).filter((p) => p.status === 'active');
  }

  async findByMikrotikProfile(profile: string, routerId?: string | null): Promise<PlanEntity | null> {
    const plan = Array.from(this.items.values()).find((p) => {
      if (p.mikrotikProfile !== profile) return false;
      if (routerId !== undefined && routerId !== null) {
        return p.routerId === routerId;
      }
      return true;
    });
    return plan ? { ...plan } : null;
  }

  async findByRouterId(routerId: string): Promise<PlanEntity[]> {
    return Array.from(this.items.values()).filter((p) => p.routerId === routerId);
  }

  async findByZoneId(zoneId: string): Promise<PlanEntity[]> {
    return Array.from(this.items.values()).filter((p) => p.zoneId === zoneId);
  }
}

export class InMemoryTicketBatchRepository
  extends InMemoryBaseRepository<TicketBatchEntity>
  implements ITicketBatchRepository
{
  async findByPointOfSaleId(pointOfSaleId: string): Promise<TicketBatchEntity[]> {
    return Array.from(this.items.values()).filter((b) => b.pointOfSaleId === pointOfSaleId);
  }

  async findByBatchNumber(batchNumber: string): Promise<TicketBatchEntity | null> {
    const batch = Array.from(this.items.values()).find((b) => b.batchNumber === batchNumber);
    return batch ? { ...batch } : null;
  }

  async findByVendorId(vendorId: string): Promise<TicketBatchEntity[]> {
    return Array.from(this.items.values()).filter((b) => b.assignedVendorId === vendorId);
  }
}

export class InMemoryBatchAssignmentRepository
  extends InMemoryBaseRepository<BatchAssignmentEntity>
  implements IBatchAssignmentRepository
{
  async findByBatchId(batchId: string, tx?: any): Promise<BatchAssignmentEntity | null> {
    tx?.recordRead?.('findByBatchId');
    const item = Array.from(this.items.values()).find((a) => a.batchId === batchId);
    return item ? { ...item } : null;
  }

  async findByVendorId(vendorId: string): Promise<BatchAssignmentEntity[]> {
    return Array.from(this.items.values()).filter((a) => a.vendorId === vendorId);
  }
}

export class InMemoryTicketRepository
  extends InMemoryBaseRepository<TicketEntity>
  implements ITicketRepository
{
  async findByCode(code: string, tx?: any): Promise<TicketEntity | null> {
    tx?.recordRead?.('findByCode');
    const trimmed = code.trim();
    const upper = trimmed.toUpperCase();
    const item = Array.from(this.items.values()).find(
      (t) => t.code === trimmed || t.code.toUpperCase() === upper
    );
    return item ? { ...item } : null;
  }

  async findByMacAddress(macAddress: string, limit = 20): Promise<TicketEntity[]> {
    return Array.from(this.items.values())
      .filter((t) => t.macAddress === macAddress)
      .slice(0, limit)
      .map((t) => ({ ...t }));
  }

  async findByCodes(codes: string[], tx?: any): Promise<TicketEntity[]> {
    tx?.recordRead?.('findByCodes');
    const upperSet = new Set(codes.map((c) => (c || '').trim().toUpperCase()).filter(Boolean));
    if (upperSet.size === 0) return [];
    return Array.from(this.items.values())
      .filter((t) => upperSet.has(t.code.toUpperCase()))
      .map((t) => ({ ...t }));
  }

  async findByOrderId(orderId: string, tx?: any): Promise<TicketEntity | null> {
    tx?.recordRead?.('findByOrderId');
    const item = Array.from(this.items.values()).find((t) => t.orderId === orderId);
    return item ? { ...item } : null;
  }

  async findByBatchId(batchId: string, limit = 1000, tx?: any): Promise<TicketEntity[]> {
    tx?.recordRead?.('findByBatchId');
    return Array.from(this.items.values())
      .filter((t) => t.batchId === batchId)
      .slice(0, limit);
  }

  async findByProvisionedRouterId(routerId: string, limit = 5000): Promise<TicketEntity[]> {
    return Array.from(this.items.values())
      .filter((t) => t.provisionedRouterId === routerId)
      .slice(0, limit);
  }

  async findByOriginPointOfSaleId(pointOfSaleId: string, limit = 1000, tx?: any): Promise<TicketEntity[]> {
    tx?.recordRead?.('findByOriginPointOfSaleId');
    return Array.from(this.items.values())
      .filter((t) => t.originPointOfSaleId === pointOfSaleId)
      .slice(0, limit);
  }

  async findByStatuses(statuses: string[], limit = 500, tx?: any): Promise<TicketEntity[]> {
    tx?.recordRead?.('findByStatuses');
    const set = new Set(statuses);
    return Array.from(this.items.values())
      .filter((t) => set.has(t.status))
      .slice(0, limit);
  }

  async countByBatchIdAndStatuses(batchId: string, statuses: string[]): Promise<number> {
    const set = new Set(statuses);
    return Array.from(this.items.values()).filter((t) => t.batchId === batchId && set.has(t.status)).length;
  }

  async countByOriginType(originType: TicketOriginType, tx?: any): Promise<number> {
    tx?.recordRead?.('countByOriginType');
    return Array.from(this.items.values()).filter((t) => t.originType === originType).length;
  }
}

export class InMemorySaleRepository
  extends InMemoryBaseRepository<SaleEntity>
  implements ISaleRepository
{
  async findBySaleNumber(saleNumber: string, tx?: any): Promise<SaleEntity | null> {
    tx?.recordRead?.('findBySaleNumber');
    const item = Array.from(this.items.values()).find((s) => s.saleNumber === saleNumber);
    return item ? { ...item } : null;
  }

  async findByPaymentId(paymentId: string, tx?: any): Promise<SaleEntity | null> {
    tx?.recordRead?.('findByPaymentId');
    const item = Array.from(this.items.values()).find((s) => s.paymentId === paymentId);
    return item ? { ...item } : null;
  }

  async findByTicketId(ticketId: string, tx?: any): Promise<SaleEntity | null> {
    tx?.recordRead?.('findByTicketId');
    const item = Array.from(this.items.values()).find((s) => s.ticketId === ticketId);
    return item ? { ...item } : null;
  }

  async findByBatchId(batchId: string, tx?: any): Promise<SaleEntity[]> {
    tx?.recordRead?.('findByBatchId');
    return Array.from(this.items.values())
      .filter((s) => s.batchId === batchId)
      .map((s) => ({ ...s }));
  }
}

export class InMemoryPaymentRepository
  extends InMemoryBaseRepository<PaymentEntity>
  implements IPaymentRepository
{
  async findByIdempotencyKey(key: string): Promise<PaymentEntity | null> {
    const item = Array.from(this.items.values()).find((p) => p.idempotencyKey === key);
    return item ? { ...item } : null;
  }

  async findByPaymentReference(reference: string): Promise<PaymentEntity | null> {
    const item = Array.from(this.items.values()).find((p) => p.paymentReference === reference);
    return item ? { ...item } : null;
  }

  async findByProviderTransactionId(providerTxId: string): Promise<PaymentEntity | null> {
    const item = Array.from(this.items.values()).find((p) => p.providerTransactionId === providerTxId);
    return item ? { ...item } : null;
  }

  async findByRelatedEntity(
    relatedEntityType: PaymentRelatedEntityType,
    relatedEntityId: string
  ): Promise<PaymentEntity[]> {
    return Array.from(this.items.values()).filter(
      (p) => p.relatedEntityType === relatedEntityType && p.relatedEntityId === relatedEntityId
    );
  }
}

export class InMemoryCommissionRepository
  extends InMemoryBaseRepository<CommissionEntity>
  implements ICommissionRepository
{
  async findByVendorId(vendorId: string): Promise<CommissionEntity[]> {
    return Array.from(this.items.values()).filter((c) => c.vendorId === vendorId);
  }

  async findByBatchId(batchId: string, tx?: any): Promise<CommissionEntity | null> {
    tx?.recordRead?.('findByBatchId');
    const item = Array.from(this.items.values()).find((c) => c.batchId === batchId);
    return item ? { ...item } : null;
  }
}

export class InMemoryRouterRepository
  extends InMemoryBaseRepository<RouterEntity>
  implements IRouterRepository
{
  async findByIpAddress(ipAddress: string): Promise<RouterEntity | null> {
    const item = Array.from(this.items.values()).find((r) => r.ipAddress === ipAddress);
    return item ? { ...item } : null;
  }

  async findOnline(): Promise<RouterEntity[]> {
    return Array.from(this.items.values()).filter((r) => r.status === 'online');
  }
}

export class InMemoryPointOfSaleRepository
  extends InMemoryBaseRepository<PointOfSaleEntity>
  implements IPointOfSaleRepository
{
  async findByZoneId(zoneId: string, tx?: any): Promise<PointOfSaleEntity[]> {
    tx?.recordRead?.('findByZoneId');
    return Array.from(this.items.values())
      .filter((p) => p.zoneId === zoneId)
      .map((p) => ({ ...p }));
  }

  async findByVendorId(vendorId: string, tx?: any): Promise<PointOfSaleEntity[]> {
    tx?.recordRead?.('findByVendorId');
    return Array.from(this.items.values())
      .filter((p) => p.assignedVendorId === vendorId)
      .map((p) => ({ ...p }));
  }
}

export class InMemoryWifiZoneRepository
  extends InMemoryBaseRepository<WifiZoneEntity>
  implements IWifiZoneRepository
{
  async findActive(): Promise<WifiZoneEntity[]> {
    return Array.from(this.items.values()).filter((z) => z.status === 'active');
  }
}

export class InMemoryVendorRepository
  extends InMemoryBaseRepository<VendorEntity>
  implements IVendorRepository
{
  async findByUserId(userId: string): Promise<VendorEntity | null> {
    const item = Array.from(this.items.values()).find((v) => v.userId === userId);
    return item ? { ...item } : null;
  }

  async findByPhone(phone: string): Promise<VendorEntity | null> {
    const item = Array.from(this.items.values()).find((v) => v.phone === phone);
    return item ? { ...item } : null;
  }

  async findByEmail(email: string): Promise<VendorEntity | null> {
    const item = Array.from(this.items.values()).find(
      (v) => v.email?.toLowerCase() === email.toLowerCase()
    );
    return item ? { ...item } : null;
  }

  async findByInvitationToken(token: string): Promise<VendorEntity | null> {
    const item = Array.from(this.items.values()).find(
      (v) => v.invitation && v.invitation.token === token
    );
    return item ? { ...item } : null;
  }
}

export class InMemoryAuditLogRepository implements IAuditLogRepository {
  private logs: AuditLogEntity[] = [];

  async createLog(
    log: Omit<AuditLogEntity, 'id' | 'timestamp'>,
    tx?: any
  ): Promise<AuditLogEntity> {
    tx?.recordWrite?.('createLog');
    const entry: AuditLogEntity = {
      ...log,
      id: generateEntityId('AUD'),
      timestamp: new Date(),
      changes: sanitizeForAudit(log.changes) as Record<string, unknown>,
    };
    this.logs.push(entry);
    return { ...entry };
  }

  snapshot(): AuditLogEntity[] {
    return [...this.logs];
  }

  restore(snap: AuditLogEntity[]): void {
    this.logs = snap;
  }

  async findByTarget(targetEntity: string, targetId: string, limit = 50): Promise<AuditLogEntity[]> {
    return this.logs
      .filter((l) => l.targetEntity === targetEntity && l.targetId === targetId)
      .slice(0, limit);
  }

  async findByActor(actorId: string, limit = 50): Promise<AuditLogEntity[]> {
    return this.logs.filter((l) => l.actorId === actorId).slice(0, limit);
  }

  async findRecent(limit = 100): Promise<AuditLogEntity[]> {
    return this.logs
      .slice()
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())
      .slice(0, limit);
  }

  getAll(): AuditLogEntity[] {
    return [...this.logs];
  }

  clear(): void {
    this.logs = [];
  }
}

export class InMemoryIdempotencyRepository implements IIdempotencyRepository {
  private keys = new Map<string, IdempotencyKeyEntity>();

  async acquireKey(
    key: string,
    operationType: string,
    expiresInSeconds = 300,
    requestHash?: string
  ): Promise<boolean> {
    const now = new Date();
    const existing = this.keys.get(key);
    if (existing) {
      if (
        requestHash &&
        existing.requestHash &&
        existing.requestHash !== requestHash
      ) {
        throw new ConflictError(
          `Conflit d'idempotence : la clé "${key}" a déjà été utilisée avec un contenu de requête différent`
        );
      }
      if (existing.status === 'completed') {
        return false; // Clé complétée : jamais ré-acquise
      }
      if (existing.expiresAt > now) {
        return false;
      }
    }

    const expiresAt = new Date(now.getTime() + expiresInSeconds * 1000);
    this.keys.set(key, {
      id: key,
      operationType: operationType as any,
      status: 'in_progress',
      requestHash: requestHash || null,
      resourceId: null,
      responsePayload: null,
      expiresAt,
      createdAt: now,
      updatedAt: now,
    });
    return true;
  }

  async completeKey(
    key: string,
    resourceId: string,
    responsePayload?: Record<string, unknown>
  ): Promise<void> {
    const existing = this.keys.get(key);
    if (!existing) {
      throw new Error(`Clé d'idempotence introuvable: ${key}`);
    }
    this.keys.set(key, {
      ...existing,
      status: 'completed',
      resourceId,
      responsePayload: responsePayload || null,
      updatedAt: new Date(),
    });
  }

  async failKey(key: string): Promise<void> {
    const existing = this.keys.get(key);
    if (existing) {
      this.keys.set(key, {
        ...existing,
        status: 'failed',
        updatedAt: new Date(),
      });
    }
  }

  async getKey(key: string): Promise<IdempotencyKeyEntity | null> {
    const item = this.keys.get(key);
    return item ? { ...item } : null;
  }
}

export class InMemoryUniqueLockRepository implements IUniqueLockRepository {
  private locks = new Map<string, { entityId: string; lockedAt: Date }>();

  async acquireLock(
    entityType: string,
    value: string,
    entityId: string,
    tx?: any
  ): Promise<boolean> {
    tx?.recordRead?.(`acquireLock:get:${entityType}`);
    const lockKey = `${entityType}__${value.trim().toUpperCase()}`;
    const existing = this.locks.get(lockKey);
    if (existing) {
      const nonReentrantTypes = [
        'payment_reference',
        'payout_payment_id',
        'returned_tickets_ref',
        'refund_reference',
        'sale_number',
        'batch_generation',
        'batch_sync',
        'ticket_first_login',
        'order_payment_initiation',
        'order_ticket',
        'order_ticket_provisioning',
      ];
      if (!nonReentrantTypes.includes(entityType) && existing.entityId === entityId) {
        return true; // Déjà détenu par la même entité pour les ressources modifiables
      }
      return false;
    }
    tx?.recordWrite?.(`acquireLock:set:${entityType}`);
    this.locks.set(lockKey, { entityId, lockedAt: new Date() });
    return true;
  }

  async releaseLock(
    entityType: string,
    value: string,
    entityId?: string,
    tx?: any
  ): Promise<void> {
    const lockKey = `${entityType}__${value.trim().toUpperCase()}`;
    if (entityId) {
      tx?.recordRead?.(`releaseLock:get:${entityType}`);
      const existing = this.locks.get(lockKey);
      if (existing && existing.entityId === entityId) {
        tx?.recordWrite?.(`releaseLock:delete:${entityType}`);
        this.locks.delete(lockKey);
      }
    } else {
      tx?.recordWrite?.(`releaseLock:delete:${entityType}`);
      this.locks.delete(lockKey);
    }
  }

  async getLockOwner(
    entityType: string,
    value: string,
    tx?: any
  ): Promise<string | null> {
    tx?.recordRead?.(`getLockOwner:${entityType}`);
    const lockKey = `${entityType}__${value.trim().toUpperCase()}`;
    const lock = this.locks.get(lockKey);
    return lock ? lock.entityId : null;
  }

  async writeLock(entityType: string, value: string, entityId: string, tx?: any): Promise<void> {
    tx?.recordWrite?.(`writeLock:set:${entityType}`);
    const lockKey = `${entityType}__${value.trim().toUpperCase()}`;
    this.locks.set(lockKey, { entityId, lockedAt: new Date() });
  }

  clear(): void {
    this.locks.clear();
  }

  snapshot(): Map<string, { entityId: string; lockedAt: Date }> {
    return new Map(this.locks);
  }

  restore(snap: Map<string, { entityId: string; lockedAt: Date }>): void {
    this.locks = snap;
  }
}

export interface IInMemoryTransactable {
  snapshot(): any;
  restore(snap: any): void;
}

export class InMemoryTransactionRunner implements ITransactionRunner {
  private repos: IInMemoryTransactable[] = [];
  private queue: Promise<void> = Promise.resolve();

  constructor(repos: IInMemoryTransactable[] = []) {
    this.repos = repos;
  }

  register(repo: IInMemoryTransactable): void {
    if (!this.repos.includes(repo)) {
      this.repos.push(repo);
    }
  }

  async runTransaction<T>(updateFunction: (tx: any) => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue = this.queue.then(async () => {
        const snapshots = this.repos.map((r) => ({ repo: r, data: r.snapshot() }));
        try {
          const ops: Array<{ type: 'read' | 'write'; op: string }> = [];
          let hasWritten = false;
          const tx = {
            isTransaction: true,
            ops,
            recordRead(op: string) {
              if (hasWritten) {
                throw new Error(
                  `Firestore transaction violation: read operation "${op}" executed after write operation`
                );
              }
              ops.push({ type: 'read', op });
            },
            recordWrite(op: string) {
              hasWritten = true;
              ops.push({ type: 'write', op });
            },
          };
          const result = await updateFunction(tx);
          resolve(result);
        } catch (err) {
          for (const { repo, data } of snapshots) {
            repo.restore(data);
          }
          reject(err);
        }
      });
    });
  }
}

export class InMemoryIncidentRepository
  extends InMemoryBaseRepository<IncidentEntity>
  implements IIncidentRepository
{
  async findByStatus(status: IncidentStatus): Promise<IncidentEntity[]> {
    return Array.from(this.items.values()).filter((i) => i.status === status);
  }

  async findByCategory(category: IncidentCategory): Promise<IncidentEntity[]> {
    return Array.from(this.items.values()).filter((i) => i.category === category);
  }
}

export class InMemoryWithdrawalRepository
  extends InMemoryBaseRepository<WithdrawalEntity>
  implements IWithdrawalRepository
{
  async findByVendorId(vendorId: string): Promise<WithdrawalEntity[]> {
    return Array.from(this.items.values()).filter((w) => w.vendorId === vendorId);
  }

  async findByStatus(status: WithdrawalStatus): Promise<WithdrawalEntity[]> {
    return Array.from(this.items.values()).filter((w) => w.status === status);
  }

  async findByReference(reference: string): Promise<WithdrawalEntity | null> {
    return Array.from(this.items.values()).find((w) => w.reference === reference) || null;
  }
}

export class InMemoryNotificationRepository
  extends InMemoryBaseRepository<NotificationEntity>
  implements INotificationRepository
{
  async findForUser(options: FindNotificationsOptions): Promise<NotificationEntity[]> {
    const { userId, vendorId, role, unreadOnly = false, limit = 50 } = options;
    const all = Array.from(this.items.values());

    const filtered = all.filter((n) => {
      if (role === 'vendor') {
        const matchesUser = Boolean(userId && n.recipientUserId === userId);
        const matchesVendor = Boolean(
          vendorId &&
            n.recipientRole === 'vendor' &&
            n.metadata &&
            n.metadata.vendorId === vendorId
        );
        if (!matchesUser && !matchesVendor) {
          return false;
        }
      } else if (role === 'super_admin' || role === 'admin') {
        const isTargetedToAdmin =
          n.recipientRole === 'admin' ||
          n.recipientRole === 'all_admins' ||
          n.recipientRole === 'super_admin' ||
          (userId && n.recipientUserId === userId);
        if (!isTargetedToAdmin) {
          return false;
        }
      } else {
        return false;
      }

      if (unreadOnly && n.isRead) {
        return false;
      }

      return true;
    });

    filtered.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return filtered.slice(0, limit);
  }

  async findByEventKey(eventKey: string): Promise<NotificationEntity | null> {
    return Array.from(this.items.values()).find((n) => n.eventKey === eventKey) || null;
  }

  async markAsRead(id: string, _userId?: string): Promise<NotificationEntity | null> {
    const notif = this.items.get(id);
    if (!notif) return null;

    if (notif.isRead) return notif;

    const updated: NotificationEntity = {
      ...notif,
      isRead: true,
      readAt: new Date(),
      updatedAt: new Date(),
    };
    this.items.set(id, updated);
    return updated;
  }

  async markAllAsRead(options: { userId?: string; vendorId?: string | null; role?: UserRole }): Promise<number> {
    const unread = await this.findForUser({
      userId: options.userId,
      vendorId: options.vendorId,
      role: options.role,
      unreadOnly: true,
      limit: 200,
    });

    if (unread.length === 0) return 0;

    const now = new Date();
    unread.forEach((n) => {
      this.items.set(n.id, {
        ...n,
        isRead: true,
        readAt: now,
        updatedAt: now,
      });
    });

    return unread.length;
  }

  async countUnread(options: { userId?: string; vendorId?: string | null; role?: UserRole }): Promise<number> {
    const unread = await this.findForUser({
      userId: options.userId,
      vendorId: options.vendorId,
      role: options.role,
      unreadOnly: true,
      limit: 200,
    });
    return unread.length;
  }
}

export class InMemoryOrderRepository
  extends InMemoryBaseRepository<PublicOrderEntity>
  implements IOrderRepository
{
  async findByReference(reference: string, tx?: any): Promise<PublicOrderEntity | null> {
    tx?.recordRead?.('findByReference');
    for (const order of this.items.values()) {
      if (order.orderReference === reference) {
        return { ...order };
      }
    }
    return null;
  }

  async findByIdempotencyKey(key: string): Promise<PublicOrderEntity | null> {
    for (const order of this.items.values()) {
      if (order.idempotencyKey === key) {
        return { ...order };
      }
    }
    return null;
  }

  async findPendingExpired(cutoffDate: Date, limit = 50): Promise<PublicOrderEntity[]> {
    const results: PublicOrderEntity[] = [];
    for (const order of this.items.values()) {
      if (order.status === 'pending_payment' && order.expiresAt <= cutoffDate) {
        results.push({ ...order });
        if (results.length >= limit) break;
      }
    }
    return results;
  }

  async findPendingFulfillment(limit = 50): Promise<PublicOrderEntity[]> {
    const results: PublicOrderEntity[] = [];
    for (const order of this.items.values()) {
      if (order.status === 'paid' || order.status === 'ticket_provisioning') {
        results.push({ ...order });
        if (results.length >= limit) break;
      }
    }
    return results;
  }
}

export class InMemoryGatewayAgentRepository implements IGatewayAgentRepository {
  private agents = new Map<string, GatewayAgentEntity>();

  async findById(id: string): Promise<GatewayAgentEntity | null> {
    const a = this.agents.get(id);
    return a ? { ...a } : null;
  }

  async findByRouterId(routerId: string): Promise<GatewayAgentEntity | null> {
    for (const agent of this.agents.values()) {
      if (agent.assignedRouterIds.includes(routerId)) {
        return { ...agent };
      }
    }
    return null;
  }

  async create(agent: GatewayAgentEntity): Promise<GatewayAgentEntity> {
    this.agents.set(agent.id, { ...agent });
    return { ...agent };
  }

  async update(id: string, patch: Partial<GatewayAgentEntity>): Promise<GatewayAgentEntity> {
    const existing = this.agents.get(id);
    if (!existing) throw new Error(`Agent introuvable: ${id}`);
    const updated = { ...existing, ...patch, updatedAt: new Date() };
    this.agents.set(id, updated);
    return { ...updated };
  }

  async list(): Promise<GatewayAgentEntity[]> {
    return Array.from(this.agents.values()).map(a => ({ ...a }));
  }

  async delete(id: string): Promise<void> {
    this.agents.delete(id);
  }
}

export class InMemoryRouterGatewayLeaseRepository implements IRouterGatewayLeaseRepository {
  private leases = new Map<string, RouterGatewayLeaseEntity>();

  async acquireLease(
    routerId: string,
    agentId: string,
    instanceId: string,
    leaseTtlMs: number
  ): Promise<LeaseAcquisitionResult> {
    const now = new Date();
    const existing = this.leases.get(routerId);

    if (existing && existing.expiresAt > now && existing.agentId !== agentId) {
      return {
        acquired: false,
        currentOwner: existing.agentId,
        expiresAt: existing.expiresAt,
      };
    }

    const expiresAt = new Date(now.getTime() + leaseTtlMs);
    const lease: RouterGatewayLeaseEntity = {
      routerId,
      agentId,
      instanceId,
      acquiredAt: existing && existing.agentId === agentId ? existing.acquiredAt : now,
      heartbeatAt: now,
      expiresAt,
    };
    this.leases.set(routerId, lease);

    return {
      acquired: true,
      currentOwner: agentId,
      expiresAt,
    };
  }

  async renewLeases(agentId: string, routerIds: string[], leaseTtlMs: number): Promise<void> {
    const now = new Date();
    for (const rId of routerIds) {
      const existing = this.leases.get(rId);
      if (existing && existing.agentId === agentId) {
        existing.heartbeatAt = now;
        existing.expiresAt = new Date(now.getTime() + leaseTtlMs);
      }
    }
  }

  async releaseLeases(agentId: string, routerIds: string[]): Promise<void> {
    for (const rId of routerIds) {
      const existing = this.leases.get(rId);
      if (existing && existing.agentId === agentId) {
        this.leases.delete(rId);
      }
    }
  }

  async getLease(routerId: string): Promise<RouterGatewayLeaseEntity | null> {
    const existing = this.leases.get(routerId);
    return existing ? { ...existing } : null;
  }
}

export class InMemoryRouterOnboardingSessionRepository
  extends InMemoryBaseRepository<RouterOnboardingSessionEntity>
  implements IRouterOnboardingSessionRepository
{
  async findByRouterId(routerId: string): Promise<RouterOnboardingSessionEntity | null> {
    const matches = Array.from(this.items.values())
      .filter((s) => s.routerId === routerId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return matches.length > 0 ? { ...matches[0] } : null;
  }

  async findByEnrollmentTokenHash(
    tokenHash: string
  ): Promise<RouterOnboardingSessionEntity | null> {
    const found = Array.from(this.items.values()).find(
      (s) => s.enrollmentTokenHash === tokenHash
    );
    return found ? { ...found } : null;
  }
}






export class InMemoryVendorCashRepository
  extends InMemoryBaseRepository<VendorRemittanceEntity>
  implements IVendorCashRepository
{
  private settings: VendorCashSettings = { ...DEFAULT_VENDOR_CASH_SETTINGS };

  async getSettings(): Promise<VendorCashSettings> {
    return { ...this.settings };
  }

  async saveSettings(settings: VendorCashSettings): Promise<VendorCashSettings> {
    this.settings = { ...this.settings, ...settings };
    return { ...this.settings };
  }

  async createRemittance(
    data: Omit<VendorRemittanceEntity, 'id' | 'createdAt' | 'updatedAt'>,
    id: string,
    tx?: any
  ): Promise<VendorRemittanceEntity> {
    return this.create(data, id, tx);
  }

  async findRemittanceById(id: string, tx?: any): Promise<VendorRemittanceEntity | null> {
    return this.findById(id, tx);
  }

  async listRemittancesByVendor(vendorId: string, limit = 50): Promise<VendorRemittanceEntity[]> {
    return Array.from(this.items.values())
      .filter((r) => r.vendorId === vendorId)
      .sort((a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime())
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }
}

export class InMemoryCustomerWalletRepository extends InMemoryBaseRepository<
  import('../../domain/types').CustomerWalletEntity
> {}

export class InMemoryCustomerWalletMovementRepository extends InMemoryBaseRepository<
  import('../../domain/types').CustomerWalletMovementEntity
> {
  async findByWalletId(walletId: string, limit = 50) {
    return Array.from(this.items.values())
      .filter((m) => m.walletId === walletId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit)
      .map((m) => ({ ...m }));
  }
}

export class InMemoryOnlinePayoutBeneficiaryRepository extends InMemoryBaseRepository<
  import('../../domain/types').OnlinePayoutBeneficiaryEntity
> {}

export class InMemoryOnlinePayoutRepository extends InMemoryBaseRepository<
  import('../../domain/types').OnlinePayoutEntity
> {
  async findByProviderToken(token: string) {
    const found = Array.from(this.items.values()).find((p) => p.providerToken === token);
    return found ? { ...found } : null;
  }
}

export class InMemoryOnlinePayoutLedgerRepository extends InMemoryBaseRepository<
  import('../../domain/types').OnlinePayoutLedgerEntity
> {}
