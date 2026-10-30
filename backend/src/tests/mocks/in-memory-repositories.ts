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
  ITransactionRunner,
  PaginatedResult,
} from '../../repositories/interfaces/repository.interfaces';
import {
  PlanEntity,
  TicketBatchEntity,
  BatchAssignmentEntity,
  TicketEntity,
  SaleEntity,
  PaymentEntity,
  CommissionEntity,
  RouterEntity,
  PointOfSaleEntity,
  WifiZoneEntity,
  VendorEntity,
  AuditLogEntity,
  IdempotencyKeyEntity,
  TicketOriginType,
} from '../../domain/types';
import { generateEntityId } from '../../domain/utils/id-generator';
import { sanitizeForAudit } from '../../domain/utils/security.utils';
import { ConflictError } from '../../errors/AppError';

export class InMemoryBaseRepository<T extends { id: string; createdAt: Date; updatedAt: Date }>
  implements IBaseRepository<T>
{
  protected items = new Map<string, T>();

  async findById(id: string, _tx?: any): Promise<T | null> {
    const item = this.items.get(id);
    return item ? { ...item } : null;
  }

  async findAll(limit?: number, _tx?: any): Promise<T[]> {
    if (limit !== undefined && limit > 0) {
      return Array.from(this.items.values()).slice(0, limit);
    }
    return Array.from(this.items.values()).map((item) => ({ ...item }));
  }

  async findPaginated(options: {
    pageSize: number;
    cursor?: string;
    _tx?: any;
  }): Promise<PaginatedResult<T>> {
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

  async create(data: Omit<T, 'id' | 'createdAt' | 'updatedAt'>, customId?: string, _tx?: any): Promise<T> {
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

  async update(id: string, data: Partial<Omit<T, 'id' | 'createdAt'>>, _tx?: any, _currentSnapshot?: T): Promise<T> {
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

  async delete(id: string, _tx?: any): Promise<boolean> {
    return this.items.delete(id);
  }

  clear(): void {
    this.items.clear();
  }

  snapshot(): Map<string, T> {
    const snap = new Map<string, T>();
    for (const [k, v] of this.items.entries()) {
      snap.set(k, JSON.parse(JSON.stringify(v)));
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

  async findByMikrotikProfile(profile: string): Promise<PlanEntity | null> {
    const plan = Array.from(this.items.values()).find((p) => p.mikrotikProfile === profile);
    return plan ? { ...plan } : null;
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
  async findByBatchId(batchId: string, _tx?: any): Promise<BatchAssignmentEntity | null> {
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
  async findByCode(code: string, _tx?: any): Promise<TicketEntity | null> {
    const item = Array.from(this.items.values()).find((t) => t.code === code);
    return item ? { ...item } : null;
  }

  async findByBatchId(batchId: string, limit = 1000, _tx?: any): Promise<TicketEntity[]> {
    return Array.from(this.items.values())
      .filter((t) => t.batchId === batchId)
      .slice(0, limit);
  }

  async findByOriginPointOfSaleId(pointOfSaleId: string, limit = 1000, _tx?: any): Promise<TicketEntity[]> {
    return Array.from(this.items.values())
      .filter((t) => t.originPointOfSaleId === pointOfSaleId)
      .slice(0, limit);
  }

  async countByOriginType(originType: TicketOriginType): Promise<number> {
    return Array.from(this.items.values()).filter((t) => t.originType === originType).length;
  }
}

export class InMemorySaleRepository
  extends InMemoryBaseRepository<SaleEntity>
  implements ISaleRepository
{
  async findBySaleNumber(saleNumber: string): Promise<SaleEntity | null> {
    const item = Array.from(this.items.values()).find((s) => s.saleNumber === saleNumber);
    return item ? { ...item } : null;
  }

  async findByPaymentId(paymentId: string): Promise<SaleEntity | null> {
    const item = Array.from(this.items.values()).find((s) => s.paymentId === paymentId);
    return item ? { ...item } : null;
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
}

export class InMemoryCommissionRepository
  extends InMemoryBaseRepository<CommissionEntity>
  implements ICommissionRepository
{
  async findByVendorId(vendorId: string): Promise<CommissionEntity[]> {
    return Array.from(this.items.values()).filter((c) => c.vendorId === vendorId);
  }

  async findByBatchId(batchId: string, _tx?: any): Promise<CommissionEntity | null> {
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
  async findByZoneId(zoneId: string): Promise<PointOfSaleEntity[]> {
    return Array.from(this.items.values()).filter((p) => p.zoneId === zoneId);
  }

  async findByVendorId(vendorId: string): Promise<PointOfSaleEntity[]> {
    return Array.from(this.items.values()).filter((p) => p.assignedVendorId === vendorId);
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
}

export class InMemoryAuditLogRepository implements IAuditLogRepository {
  private logs: AuditLogEntity[] = [];

  async createLog(
    log: Omit<AuditLogEntity, 'id' | 'timestamp'>,
    _tx?: any
  ): Promise<AuditLogEntity> {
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
    _tx?: any
  ): Promise<boolean> {
    const lockKey = `${entityType}__${value.trim().toUpperCase()}`;
    const existing = this.locks.get(lockKey);
    if (existing) {
      const nonReentrantTypes = [
        'payment_reference',
        'payout_payment_id',
        'returned_tickets_ref',
        'sale_number',
        'batch_generation',
      ];
      if (!nonReentrantTypes.includes(entityType) && existing.entityId === entityId) {
        return true; // Déjà détenu par la même entité pour les ressources modifiables
      }
      return false;
    }
    this.locks.set(lockKey, { entityId, lockedAt: new Date() });
    return true;
  }

  async releaseLock(
    entityType: string,
    value: string,
    entityId?: string,
    _tx?: any
  ): Promise<void> {
    const lockKey = `${entityType}__${value.trim().toUpperCase()}`;
    if (entityId) {
      const existing = this.locks.get(lockKey);
      if (existing && existing.entityId === entityId) {
        this.locks.delete(lockKey);
      }
    } else {
      this.locks.delete(lockKey);
    }
  }

  async getLockOwner(
    entityType: string,
    value: string,
    _tx?: any
  ): Promise<string | null> {
    const lockKey = `${entityType}__${value.trim().toUpperCase()}`;
    const lock = this.locks.get(lockKey);
    return lock ? lock.entityId : null;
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
    this.repos.push(repo);
  }

  async runTransaction<T>(updateFunction: (tx: any) => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue = this.queue.then(async () => {
        const snapshots = this.repos.map((r) => ({ repo: r, data: r.snapshot() }));
        try {
          const tx = { isTransaction: true };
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
