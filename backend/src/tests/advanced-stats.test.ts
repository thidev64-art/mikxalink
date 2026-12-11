import { describe, it, expect } from 'vitest';
import { computeAdvancedStats, periodWindow } from '../domain/utils/advanced-stats';

const lookups = {
  plans: new Map([['P1', '24h 200'], ['P2', '1h 100']]),
  routers: new Map([['R1', { name: 'MAISON', zoneIds: ['Z1'] }], ['R2', { name: 'MARCHÉ', zoneIds: ['Z2'] }]]),
  zones: new Map([['Z1', 'Quartier'], ['Z2', 'Marché']]),
  vendors: new Map([['V1', 'Awa']]),
  pointsOfSale: new Map([['POS1', { zoneId: 'Z1', vendorId: 'V1' }]]),
};
const batches = [{ id: 'B1', planId: 'P2', zoneId: 'Z1', targetRouterId: 'R1', assignedVendorId: 'V1', pointOfSaleId: 'POS1' }];
const orders = [
  { id: 'O1', planId: 'P1', routerId: 'R2', zoneId: 'Z2', ticketId: 'T-ONLINE-1' },
  { id: 'O2', planId: 'P1', routerId: 'R2', zoneId: 'Z2', ticketId: 'T-ONLINE-2' },
];
const sale = (id: string, type: 'online_direct' | 'vendor_batch_cash', amount: number, iso: string, extra: any = {}) => ({
  id,
  saleType: type,
  batchId: type === 'vendor_batch_cash' ? 'B1' : null,
  ticketId: null,
  paymentId: null,
  nominalAmountXOF: amount,
  createdAt: new Date(iso),
  ...extra,
});
const now = new Date('2026-12-11T12:30:00Z');

describe('Statistiques avancées', () => {
  it('fenêtre « aujourd’hui » en heure locale de l’exploitant', () => {
    const w = periodWindow('today', now, 60);
    expect(new Date(w.from).toISOString()).toBe('2026-12-10T23:00:00.000Z'); // minuit à UTC+1
  });

  it('répartit par forfait, vendeur, routeur et zone ; heures de pointe en heure locale', () => {
    const sales = [
      sale('s1', 'online_direct', 200, '2026-12-11T08:10:00Z', { ticketId: 'T-ONLINE-1' }),
      sale('s2', 'online_direct', 200, '2026-12-11T08:40:00Z', { ticketId: 'T-ONLINE-2' }),
      sale('s3', 'vendor_batch_cash', 100, '2026-12-11T19:05:00Z'.replace('12-11', '12-10')),
      sale('s4', 'vendor_batch_cash', 100, '2026-12-11T11:00:00Z'),
      // période précédente (7 jours avant) : 200 FCFA
      sale('old', 'vendor_batch_cash', 200, '2026-12-03T10:00:00Z'),
      // hors fenêtres
      sale('vieux', 'vendor_batch_cash', 999, '2026-10-01T10:00:00Z'),
    ];
    const st = computeAdvancedStats({ period: '7d', now, tzOffsetMinutes: 60, sales: sales as any, batches, orders, lookups });
    expect(st.totals).toMatchObject({ revenueXOF: 600, count: 4, averageBasketXOF: 150, onlineRevenueXOF: 400, physicalRevenueXOF: 200, previousRevenueXOF: 200, revenueChangePct: 200 });
    expect(st.byPlan.map((b) => [b.label, b.revenueXOF, b.count])).toEqual([['24h 200', 400, 2], ['1h 100', 200, 2]]);
    expect(st.byVendor.map((b) => [b.label, b.revenueXOF])).toEqual([['Achat en ligne', 400], ['Awa', 200]]);
    expect(st.byVendor.find((b) => b.label === 'Awa')!.previousRevenueXOF).toBe(200);
    expect(st.byRouter.map((b) => b.label)).toEqual(['MARCHÉ', 'MAISON']);
    expect(st.byZone.map((b) => [b.label, b.share])).toEqual([['Marché', 400 / 600], ['Quartier', 200 / 600]]);
    // 08:10Z et 08:40Z → 9 h à UTC+1 : heure de pointe
    expect(st.peakHours[0]).toEqual({ hour: 9, count: 2, revenueXOF: 400 });
    expect(st.byHour[20].count).toBe(1); // 19:05Z → 20 h locale
    expect(st.daily).toHaveLength(7);
    expect(st.daily[st.daily.length - 1]).toEqual({ date: '2026-12-11', count: 3, revenueXOF: 500 });
    expect(st.byWeekday[4]).toMatchObject({ label: 'Jeudi', count: 1 }); // 10 déc. 2026 = jeudi
  });

  it('filtre par zone et signale les ventes dont l’origine est inconnue', () => {
    const sales = [
      sale('s1', 'online_direct', 200, '2026-12-11T08:10:00Z', { ticketId: 'T-ONLINE-1' }),
      sale('s5', 'online_direct', 300, '2026-12-11T09:00:00Z', { ticketId: 'INCONNU' }),
      sale('s4', 'vendor_batch_cash', 100, '2026-12-11T11:00:00Z'),
    ];
    const zone = computeAdvancedStats({ period: 'today', now, tzOffsetMinutes: 0, sales: sales as any, batches, orders, lookups, zoneId: 'Z1' });
    expect(zone.totals).toMatchObject({ revenueXOF: 100, count: 1, revenueChangePct: null });
    const all = computeAdvancedStats({ period: 'today', now, tzOffsetMinutes: 0, sales: sales as any, batches, orders, lookups });
    expect(all.byPlan.find((b) => b.key === '__inconnu')!.label).toBe('Non renseigné');
  });
});
