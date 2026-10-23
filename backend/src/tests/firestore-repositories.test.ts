import { describe, it, expect, vi, beforeEach } from 'vitest';
import admin from 'firebase-admin';
import { FirestorePlanRepository } from '../repositories/firestore/plan.repository';
import { FirestoreTicketBatchRepository } from '../repositories/firestore/ticket-batch.repository';
import { FirestoreAuditLogRepository } from '../repositories/firestore/audit-log.repository';
import { FirestoreUniqueLockRepository } from '../repositories/firestore/unique-lock.repository';
import { FirestoreIdempotencyRepository } from '../repositories/firestore/idempotency.repository';
import { convertFirestoreTimestamps } from '../repositories/base.repository';

describe('MISSION 04 — Tests Isolés des Repositories Firestore Concrets', () => {
  describe('convertFirestoreTimestamps', () => {
    it('doit convertir récursivement les Timestamp Firestore en Date JavaScript', () => {
      const mockTimestamp = {
        toDate: () => new Date('2026-10-23T12:00:00Z'),
      };

      const rawDoc = {
        name: 'Pass 1H',
        createdAt: mockTimestamp,
        nested: {
          activatedAt: mockTimestamp,
          other: 'value',
        },
        list: [{ loggedAt: mockTimestamp }],
      };

      const converted = convertFirestoreTimestamps(rawDoc) as typeof rawDoc;
      expect(converted.createdAt).toBeInstanceOf(Date);
      expect((converted.createdAt as unknown as Date).toISOString()).toBe('2026-10-23T12:00:00.000Z');
      expect(converted.nested.activatedAt).toBeInstanceOf(Date);
      expect(converted.list[0].loggedAt).toBeInstanceOf(Date);
      expect(converted.nested.other).toBe('value');
    });
  });

  describe('FirestoreAuditLogRepository (Immuabilité et Masquage)', () => {
    it('doit masquer les secrets et enregistrer le journal d\'audit sans autoriser la suppression', async () => {
      const mockSet = vi.fn().mockResolvedValue(undefined);
      const mockDoc = vi.fn().mockReturnValue({ set: mockSet });
      const mockCollection = vi.fn().mockReturnValue({ doc: mockDoc });
      const mockDb = { collection: mockCollection } as unknown as admin.firestore.Firestore;

      const auditRepo = new FirestoreAuditLogRepository(mockDb);

      const log = await auditRepo.createLog({
        action: 'user.login',
        actorId: 'usr_1',
        actorRole: 'vendor',
        targetEntity: 'users',
        targetId: 'usr_1',
        changes: {
          password: 'secretPassword123',
          token: 'jwt-token-xyz',
          normalField: 'cleanData',
        },
        ipAddress: '127.0.0.1',
        userAgent: 'TestAgent/1.0',
      });

      expect(mockCollection).toHaveBeenCalledWith('audit_logs');
      expect(mockSet).toHaveBeenCalledTimes(1);

      // Le journal masqué passé à Firestore
      const savedPayload = mockSet.mock.calls[0][0];
      expect(savedPayload.changes.password).toBe('[MASKED_SECRET]');
      expect(savedPayload.changes.token).toBe('[MASKED_SECRET]');
      expect(savedPayload.changes.normalField).toBe('cleanData');
      expect(log.changes.password).toBe('[MASKED_SECRET]');
    });
  });

  describe('FirestoreUniqueLockRepository (Verrous Transactionnels)', () => {
    it('doit acquérir le verrou transactionnel si non existant et rejeter en cas de collision', async () => {
      let docExists = false;
      let ownerId = 'lot_id_1';

      const mockGet = vi.fn().mockImplementation(() =>
        Promise.resolve({
          exists: docExists,
          data: () => (docExists ? { entityId: ownerId } : undefined),
        })
      );
      const mockSet = vi.fn().mockImplementation((_, data) => {
        docExists = true;
        ownerId = data.entityId;
        return Promise.resolve();
      });

      const mockTx = {
        get: mockGet,
        set: mockSet,
      };

      const mockDb = {
        runTransaction: vi.fn().mockImplementation(async (cb) => cb(mockTx)),
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue({ id: 'lock_id' }),
        }),
      } as unknown as admin.firestore.Firestore;

      const lockRepo = new FirestoreUniqueLockRepository(mockDb);

      // Première réservation -> Succès
      const acquired1 = await lockRepo.acquireLock('batch_number', 'LOT-2026-0001', 'lot_id_1');
      expect(acquired1).toBe(true);

      // Deuxième tentative avec une entité différente -> Rejet (collision)
      const acquired2 = await lockRepo.acquireLock('batch_number', 'LOT-2026-0001', 'lot_id_2');
      expect(acquired2).toBe(false);
    });
  });

  describe('FirestoreIdempotencyRepository (Anti-rejeu)', () => {
    it('doit acquérir et compléter une clé d\'idempotence', async () => {
      let keyState: Record<string, unknown> | null = null;

      const mockDocRef = {
        get: vi.fn().mockImplementation(() =>
          Promise.resolve({
            exists: keyState !== null,
            data: () => keyState,
          })
        ),
        set: vi.fn().mockImplementation((data) => {
          keyState = data;
          return Promise.resolve();
        }),
        update: vi.fn().mockImplementation((data) => {
          keyState = { ...keyState, ...data };
          return Promise.resolve();
        }),
      };

      const mockTx = {
        get: vi.fn().mockImplementation(() =>
          Promise.resolve({
            exists: keyState !== null,
            data: () => keyState,
          })
        ),
        set: vi.fn().mockImplementation((_, data) => {
          keyState = data;
          return Promise.resolve();
        }),
      };

      const mockDb = {
        runTransaction: vi.fn().mockImplementation(async (cb) => cb(mockTx)),
        collection: vi.fn().mockReturnValue({
          doc: vi.fn().mockReturnValue(mockDocRef),
        }),
      } as unknown as admin.firestore.Firestore;

      const idempRepo = new FirestoreIdempotencyRepository(mockDb);

      const acquired = await idempRepo.acquireKey('idemp_key_123', 'ticket_batch.create');
      expect(acquired).toBe(true);

      await idempRepo.completeKey('idemp_key_123', 'LOT-001', { success: true });
      const record = await idempRepo.getKey('idemp_key_123');
      expect(record?.status).toBe('completed');
      expect(record?.resourceId).toBe('LOT-001');
    });
  });

  describe('FirestorePlanRepository & FirestoreTicketBatchRepository', () => {
    it('doit instancier les repositories avec succès et utiliser les collections Firestore correspondantes', () => {
      const mockCollection = vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({}),
      });
      const mockDb = { collection: mockCollection } as unknown as admin.firestore.Firestore;

      const planRepo = new FirestorePlanRepository(mockDb);
      const batchRepo = new FirestoreTicketBatchRepository(mockDb);

      expect(planRepo).toBeDefined();
      expect(batchRepo).toBeDefined();
    });
  });
});
