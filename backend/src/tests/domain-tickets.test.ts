import { describe, it, expect } from 'vitest';
import { createTicketSchema } from '../domain/schemas/ticket.schema';
import {
  computeTicketExpiration,
  isTicketExpired,
} from '../domain/utils/accounting.utils';
import { PlanSnapshot } from '../domain/types/common';

describe('Domain - Tickets Hotspot & Expiration Rules (Règles des tickets)', () => {
  const samplePlanSnapshot: PlanSnapshot = {
    planId: 'PLN-001',
    planName: 'Pass 1 Heure',
    priceAmountXOF: 100,
    timeAccountingMode: 'calendar_validity',
    durationMinutes: 60,
    rateLimit: '2M/1M',
    mikrotikProfile: 'profile-1h',
  };

  it('doit valider la création d\'un ticket physique issu d\'un lot avec batchId et originPointOfSaleId', () => {
    const validPhysicalTicket = {
      code: 'ABC89XYZ',
      password: 'PIN-123456',
      planId: 'PLN-001',
      planSnapshot: samplePlanSnapshot,
      originType: 'physical_batch' as const,
      batchId: 'LOT-2026-0001',
      originPointOfSaleId: 'POS-001',
      status: 'available' as const,
    };

    const parsed = createTicketSchema.parse(validPhysicalTicket);
    expect(parsed.code).toBe('ABC89XYZ');
    expect(parsed.originPointOfSaleId).toBe('POS-001');
    expect(parsed.batchId).toBe('LOT-2026-0001');
  });

  it('doit rejeter un ticket physique auquel il manque le point de vente d\'origine ou le batchId', () => {
    const invalidPhysicalTicket = {
      code: 'ABC89XYZ',
      password: 'PIN-123456',
      planId: 'PLN-001',
      planSnapshot: samplePlanSnapshot,
      originType: 'physical_batch' as const,
      batchId: 'LOT-2026-0001',
      originPointOfSaleId: null, // Manquant
    };

    expect(() => createTicketSchema.parse(invalidPhysicalTicket)).toThrow(
      'Un ticket physique issu d\'un lot doit obligatoirement avoir un batchId et un originPointOfSaleId'
    );
  });

  it('doit accepter un ticket acheté en ligne directe (Mode A) sans batchId', () => {
    const onlineTicket = {
      code: 'ONL777XYZ',
      password: 'PIN-654321',
      planId: 'PLN-001',
      planSnapshot: samplePlanSnapshot,
      originType: 'online_direct' as const,
      status: 'available' as const,
    };

    const parsed = createTicketSchema.parse(onlineTicket);
    expect(parsed.originType).toBe('online_direct');
    expect(parsed.batchId).toBeUndefined();
  });

  describe('Expiration des tickets physiques (Règle non-négociable Mission 03)', () => {
    it('Règle fondamentale : aucun ticket physique n\'expire avant sa première connexion', () => {
      // firstLoginAt = null (le ticket est imprimé et stocké au point de vente depuis des semaines)
      const expirationDate = computeTicketExpiration(samplePlanSnapshot, null);
      expect(expirationDate).toBeNull();

      const expired = isTicketExpired(samplePlanSnapshot, null, 0, new Date());
      expect(expired).toBe(false);
    });

    it('Mode calendar_validity : expire exactement durationMinutes après la première connexion', () => {
      const firstLogin = new Date('2026-10-23T10:00:00.000Z');
      const expectedExpiry = new Date('2026-10-23T11:00:00.000Z'); // 60 minutes plus tard

      const expirationDate = computeTicketExpiration(samplePlanSnapshot, firstLogin);
      expect(expirationDate?.toISOString()).toBe(expectedExpiry.toISOString());

      // À 10h45 : non expiré
      const at1045 = new Date('2026-10-23T10:45:00.000Z');
      expect(isTicketExpired(samplePlanSnapshot, firstLogin, 0, at1045)).toBe(false);

      // À 11h01 : expiré
      const at1101 = new Date('2026-10-23T11:01:00.000Z');
      expect(isTicketExpired(samplePlanSnapshot, firstLogin, 0, at1101)).toBe(true);
    });

    it('Mode accumulated_uptime : reste valide tant que le temps effectif cumulé n\'a pas atteint la limite', () => {
      const uptimePlanSnapshot: PlanSnapshot = {
        planId: 'PLN-002',
        planName: 'Pass 10 Heures Cumulé',
        priceAmountXOF: 1000,
        timeAccountingMode: 'accumulated_uptime',
        durationMinutes: 600, // 10h = 36 000 secondes
        calendarExpiryAfterFirstLoginMinutes: 10080, // 7 jours max
        rateLimit: '2M/1M',
        mikrotikProfile: 'profile-10h',
      };

      const firstLogin = new Date('2026-10-20T10:00:00.000Z');
      const nowThreeDaysLater = new Date('2026-10-23T10:00:00.000Z');

      // 3 jours plus tard, mais seulement 5 heures (18 000 secondes) consommées
      const notExpired = isTicketExpired(
        uptimePlanSnapshot,
        firstLogin,
        18000,
        nowThreeDaysLater
      );
      expect(notExpired).toBe(false);

      // Consommation complète des 10 heures (36 000 secondes)
      const fullyConsumed = isTicketExpired(
        uptimePlanSnapshot,
        firstLogin,
        36000,
        nowThreeDaysLater
      );
      expect(fullyConsumed).toBe(true);

      // Limite calendaire maximale de 7 jours dépassée (ex: 8 jours plus tard)
      const nowEightDaysLater = new Date('2026-10-28T11:00:00.000Z');
      const calendarLimitExceeded = isTicketExpired(
        uptimePlanSnapshot,
        firstLogin,
        5000, // seulement un peu consommé mais trop vieux
        nowEightDaysLater
      );
      expect(calendarLimitExceeded).toBe(true);
    });
  });
});
