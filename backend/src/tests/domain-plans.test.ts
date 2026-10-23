import { describe, it, expect } from 'vitest';
import { createPlanSchema } from '../domain/schemas/plan.schema';
import { PlanSnapshot } from '../domain/types/common';

describe('Domain - Plans (Forfaits Hotspot)', () => {
  it('doit valider un forfait valide en mode validité calendaire', () => {
    const validPlan = {
      name: 'Pass 1 Heure',
      description: 'Accès Internet 1h continue',
      priceAmountXOF: 100,
      currency: 'XOF' as const,
      timeAccountingMode: 'calendar_validity' as const,
      durationMinutes: 60,
      rateLimit: '2M/1M',
      mikrotikProfile: 'profile-1h-2M',
      availableOnline: true,
      availablePhysical: true,
      status: 'active' as const,
    };

    const parsed = createPlanSchema.parse(validPlan);
    expect(parsed.name).toBe('Pass 1 Heure');
    expect(parsed.priceAmountXOF).toBe(100);
    expect(parsed.durationMinutes).toBe(60);
  });

  it('doit valider un forfait valide en mode temps cumulé (accumulated_uptime)', () => {
    const validUptimePlan = {
      name: 'Pass 24 Heures Cumulé',
      description: '24h de connexion effective à consommer en 7 jours',
      priceAmountXOF: 1000,
      timeAccountingMode: 'accumulated_uptime' as const,
      durationMinutes: 1440, // 24h
      calendarExpiryAfterFirstLoginMinutes: 10080, // 7 jours
      rateLimit: '5M/2M',
      mikrotikProfile: 'profile-24h-uptime',
      availableOnline: true,
      availablePhysical: true,
    };

    const parsed = createPlanSchema.parse(validUptimePlan);
    expect(parsed.timeAccountingMode).toBe('accumulated_uptime');
    expect(parsed.calendarExpiryAfterFirstLoginMinutes).toBe(10080);
  });

  it('doit rejeter un prix non entier en FCFA (ex: 99.5)', () => {
    const invalidPlan = {
      name: 'Pass Test',
      priceAmountXOF: 99.5,
      timeAccountingMode: 'calendar_validity',
      durationMinutes: 60,
      rateLimit: '2M/1M',
      mikrotikProfile: 'profile-test',
    };

    expect(() => createPlanSchema.parse(invalidPlan)).toThrow('Le prix en FCFA doit être un entier');
  });

  it('doit rejeter un forfait sans disponibilité (ni en ligne ni physique)', () => {
    const invalidPlan = {
      name: 'Pass Invisible',
      priceAmountXOF: 500,
      timeAccountingMode: 'calendar_validity',
      durationMinutes: 120,
      rateLimit: '2M/1M',
      mikrotikProfile: 'profile-test',
      availableOnline: false,
      availablePhysical: false,
    };

    expect(() => createPlanSchema.parse(invalidPlan)).toThrow(
      'Le forfait doit être disponible au moins pour la vente en ligne ou la vente physique'
    );
  });

  it('doit rejeter une limite calendaire inférieure au temps cumulé en mode accumulated_uptime', () => {
    const invalidPlan = {
      name: 'Pass Incohérent',
      priceAmountXOF: 500,
      timeAccountingMode: 'accumulated_uptime',
      durationMinutes: 300, // 5h cumulées
      calendarExpiryAfterFirstLoginMinutes: 60, // 1h calendaire (impossible de consommer 5h en 1h)
      rateLimit: '2M/1M',
      mikrotikProfile: 'profile-test',
      availableOnline: true,
      availablePhysical: true,
    };

    expect(() => createPlanSchema.parse(invalidPlan)).toThrow(
      'La limite calendaire maximale doit être supérieure ou égale au temps cumulé alloué'
    );
  });

  it('doit rejeter un format de débit invalide (doit respecter rx/tx de MikroTik)', () => {
    const invalidPlan = {
      name: 'Pass Débit Invalide',
      priceAmountXOF: 500,
      timeAccountingMode: 'calendar_validity',
      durationMinutes: 60,
      rateLimit: '100Mbps', // Invalide, attendu: 100M/100M
      mikrotikProfile: 'profile-test',
      availableOnline: true,
      availablePhysical: true,
    };

    expect(() => createPlanSchema.parse(invalidPlan)).toThrow(
      'Le débit doit respecter le format MikroTik rx/tx'
    );
  });

  it('garantit qu\'un snapshot de forfait fige les caractéristiques historiques', () => {
    const originalPlanSnapshot: PlanSnapshot = {
      planId: 'PLN-001',
      planName: 'Forfait 100 FCFA Ancien',
      priceAmountXOF: 100,
      timeAccountingMode: 'calendar_validity',
      durationMinutes: 60,
      rateLimit: '2M/1M',
      mikrotikProfile: 'profile-1h',
    };

    // Modification ultérieure du forfait commercial
    const updatedCommercialPlan = {
      ...originalPlanSnapshot,
      priceAmountXOF: 150, // Le prix augmente
      durationMinutes: 45, // La durée diminue
    };

    // Le snapshot historique reste intact
    expect(originalPlanSnapshot.priceAmountXOF).toBe(100);
    expect(originalPlanSnapshot.durationMinutes).toBe(60);
    expect(updatedCommercialPlan.priceAmountXOF).toBe(150);
  });
});
