import { describe, it, expect } from 'vitest';
import {
  buildUniqueLockId,
  verifyUniqueLockAcquisition,
} from '../domain/utils/uniqueness.utils';
import {
  sanitizeForAudit,
  sanitizeRouterForApi,
  maskTicketPassword,
} from '../domain/utils/security.utils';
import { RouterEntity } from '../domain/types';

describe('Domain - Security & Firestore Uniqueness Guarantees (Sécurité et Unicité Firestore)', () => {
  describe('Mécanisme de verrouillage d\'unicité Firestore', () => {
    it('doit formater des identifiants de verrous déterministes et insensibles à la casse', () => {
      const lock1 = buildUniqueLockId('ticket_code', 'abc89xyz');
      const lock2 = buildUniqueLockId('ticket_code', 'ABC89XYZ');
      expect(lock1).toBe('ticket_code:ABC89XYZ');
      expect(lock2).toBe('ticket_code:ABC89XYZ');

      const batchLock = buildUniqueLockId('batch_number', 'lot-2026-0001');
      expect(batchLock).toBe('batch_number:LOT-2026-0001');

      const paymentLock = buildUniqueLockId('payment_reference', 'pay-2026-00001');
      expect(paymentLock).toBe('payment_reference:PAY-2026-00001');
    });

    it('doit accepter l\'acquisition si aucun verrou concurrent n\'est présent', () => {
      expect(() =>
        verifyUniqueLockAcquisition(null, 'TKT-100', 'ticket_code', 'ABC89XYZ')
      ).not.toThrow();
    });

    it('doit rejeter l\'acquisition avec une erreur 409 Conflict si la valeur est déjà détenue par une autre entité', () => {
      expect(() =>
        verifyUniqueLockAcquisition('TKT-OLD-999', 'TKT-NEW-100', 'ticket_code', 'ABC89XYZ')
      ).toThrow('Conflit d\'unicité Firestore');
    });
  });

  describe('Assainissement des données sensibles (Sanitization & Anti-Leak)', () => {
    it('doit masquer récursivement tous les secrets et mots de passe dans les objets d\'audit', () => {
      const rawAuditData = {
        action: 'user.login',
        metadata: {
          username: 'admin',
          password: 'SuperSecretPassword123!',
          credentialsEncrypted: 'AES256_ENCRYPTED_BLOB',
          privateKey: 'MIICXAIBAAKCAQEA...',
          token: 'clerk_jwt_token_here',
          normalField: 'Public Info',
        },
      };

      const sanitized = sanitizeForAudit(rawAuditData) as any;
      expect(sanitized.metadata.normalField).toBe('Public Info');
      expect(sanitized.metadata.password).toBe('[MASKED_SECRET]');
      expect(sanitized.metadata.credentialsEncrypted).toBe('[MASKED_SECRET]');
      expect(sanitized.metadata.privateKey).toBe('[MASKED_SECRET]');
      expect(sanitized.metadata.token).toBe('[MASKED_SECRET]');
    });

    it('doit exclure formellement credentialsEncrypted lors de la préparation d\'un routeur pour l\'API', () => {
      const router: RouterEntity = {
        id: 'RTR-001',
        name: 'MikroTik Principal',
        ipAddress: '10.0.0.1',
        apiPort: 8728,
        rosVersion: 'v7',
        status: 'online',
        lastSeenAt: new Date(),
        zoneIds: ['ZON-001'],
        credentialsEncrypted: 'VERY_SECRET_ROUTER_PASSWORD_HASH',
        macAddress: 'CC:2D:E0:11:22:33',
        model: 'RB750Gr3',
        uptimeSeconds: 3600,
        notes: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const safeRouter = sanitizeRouterForApi(router);
      expect(safeRouter).not.toHaveProperty('credentialsEncrypted');
      expect(safeRouter.name).toBe('MikroTik Principal');
      expect((safeRouter as any).credentialsEncrypted).toBeUndefined();
    });

    it('doit masquer les mots de passe de tickets pour l\'affichage partiel', () => {
      expect(maskTicketPassword('123456')).toBe('123***');
      expect(maskTicketPassword('ABC')).toBe('***');
    });
  });
});
