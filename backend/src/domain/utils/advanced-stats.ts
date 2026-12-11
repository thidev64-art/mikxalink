/**
 * Statistiques avancées des ventes : chiffre d'affaires par forfait, par heure, par vendeur, par routeur
 * et par zone, heures de pointe, comparaison avec la période précédente.
 *
 * Calcul pur, en mémoire : les dimensions (forfait, routeur, zone, vendeur) sont retrouvées par le lot
 * (ventes physiques) ou par la commande (ventes en ligne), sans relire un seul ticket.
 */

export type StatsPeriod = 'today' | '7d' | '30d' | '90d';

export interface StatsSale {
  id: string;
  saleType: 'online_direct' | 'vendor_batch_cash';
  batchId: string | null;
  ticketId: string | null;
  paymentId: string | null;
  nominalAmountXOF: number;
  createdAt: Date;
}
export interface StatsBatch {
  id: string;
  planId: string;
  planName?: string | null;
  zoneId?: string | null;
  targetRouterId?: string | null;
  assignedVendorId: string | null;
  pointOfSaleId?: string | null;
}
export interface StatsOrder {
  id: string;
  planId: string;
  planName?: string | null;
  routerId: string;
  zoneId: string;
  ticketId?: string | null;
  paymentId?: string | null;
}

export interface StatsLookups {
  plans: Map<string, string>;
  routers: Map<string, { name: string; zoneIds: string[] }>;
  zones: Map<string, string>;
  vendors: Map<string, string>;
  pointsOfSale: Map<string, { zoneId: string | null; vendorId: string | null }>;
}

export interface StatsBucket {
  key: string;
  label: string;
  count: number;
  revenueXOF: number;
  /** Part du chiffre d'affaires de la période (0 à 1). */
  share: number;
  /** Chiffre d'affaires de la période précédente, pour comparer. */
  previousRevenueXOF: number;
}

export interface AdvancedStats {
  period: StatsPeriod;
  from: string;
  to: string;
  tzOffsetMinutes: number;
  totals: {
    revenueXOF: number;
    count: number;
    averageBasketXOF: number;
    onlineRevenueXOF: number;
    physicalRevenueXOF: number;
    previousRevenueXOF: number;
    previousCount: number;
    /** Variation du chiffre d'affaires en % (null si la période précédente est vide). */
    revenueChangePct: number | null;
  };
  byPlan: StatsBucket[];
  byVendor: StatsBucket[];
  byRouter: StatsBucket[];
  byZone: StatsBucket[];
  byHour: Array<{ hour: number; count: number; revenueXOF: number }>;
  byWeekday: Array<{ weekday: number; label: string; count: number; revenueXOF: number }>;
  peakHours: Array<{ hour: number; count: number; revenueXOF: number }>;
  daily: Array<{ date: string; count: number; revenueXOF: number }>;
}

const DAY_MS = 86_400_000;
const WEEKDAYS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
const UNKNOWN = '__inconnu';

/** Début (inclus) et fin (exclue) de la période, en heure locale de l'exploitant. */
export function periodWindow(period: StatsPeriod, now: Date, tzOffsetMinutes: number): { from: number; to: number } {
  const offsetMs = tzOffsetMinutes * 60_000;
  const localNow = now.getTime() + offsetMs;
  const startOfLocalDay = Math.floor(localNow / DAY_MS) * DAY_MS - offsetMs;
  const to = now.getTime();
  const days = period === 'today' ? 1 : period === '7d' ? 7 : period === '30d' ? 30 : 90;
  return { from: startOfLocalDay - (days - 1) * DAY_MS, to };
}

interface Dims {
  planId: string;
  routerId: string;
  zoneId: string;
  vendorKey: string;
}

export function computeAdvancedStats(input: {
  period: StatsPeriod;
  now: Date;
  tzOffsetMinutes: number;
  sales: StatsSale[];
  batches: StatsBatch[];
  orders: StatsOrder[];
  lookups: StatsLookups;
  /** Ne garder que cette zone (filtre facultatif). */
  zoneId?: string | null;
}): AdvancedStats {
  const { period, now, tzOffsetMinutes, lookups } = input;
  const { from, to } = periodWindow(period, now, tzOffsetMinutes);
  const offsetMs = tzOffsetMinutes * 60_000;
  // Période précédente de même longueur, aux mêmes heures (ex. « aujourd'hui » ↔ hier jusqu'à la même heure)
  const spanDays = Math.ceil((to - from) / DAY_MS);
  const prevFrom = from - spanDays * DAY_MS;
  const prevTo = to - spanDays * DAY_MS;

  const batchById = new Map(input.batches.map((b) => [b.id, b]));
  const orderByTicket = new Map<string, StatsOrder>();
  const orderByPayment = new Map<string, StatsOrder>();
  for (const o of input.orders) {
    if (o.ticketId) orderByTicket.set(o.ticketId, o);
    if (o.paymentId) orderByPayment.set(o.paymentId, o);
  }
  const planNames = new Map(lookups.plans);

  const dimsOf = (s: StatsSale): Dims => {
    if (s.saleType === 'online_direct') {
      const o = (s.ticketId && orderByTicket.get(s.ticketId)) || (s.paymentId && orderByPayment.get(s.paymentId)) || null;
      if (o?.planName && !planNames.has(o.planId)) planNames.set(o.planId, o.planName);
      return {
        planId: o?.planId || UNKNOWN,
        routerId: o?.routerId || UNKNOWN,
        zoneId: o?.zoneId || UNKNOWN,
        vendorKey: 'online',
      };
    }
    const b = s.batchId ? batchById.get(s.batchId) : undefined;
    if (b?.planName && !planNames.has(b.planId)) planNames.set(b.planId, b.planName);
    const pos = b?.pointOfSaleId ? lookups.pointsOfSale.get(b.pointOfSaleId) : undefined;
    const routerId = b?.targetRouterId || UNKNOWN;
    const zoneId = b?.zoneId || pos?.zoneId || lookups.routers.get(routerId)?.zoneIds[0] || UNKNOWN;
    return {
      planId: b?.planId || UNKNOWN,
      routerId,
      zoneId,
      vendorKey: b?.assignedVendorId || pos?.vendorId || UNKNOWN,
    };
  };

  type Acc = { count: number; revenue: number; prevRevenue: number };
  const groups = {
    plan: new Map<string, Acc>(),
    vendor: new Map<string, Acc>(),
    router: new Map<string, Acc>(),
    zone: new Map<string, Acc>(),
  };
  const bump = (map: Map<string, Acc>, key: string, amount: number, current: boolean) => {
    const a = map.get(key) || { count: 0, revenue: 0, prevRevenue: 0 };
    if (current) {
      a.count++;
      a.revenue += amount;
    } else {
      a.prevRevenue += amount;
    }
    map.set(key, a);
  };

  const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0, revenueXOF: 0 }));
  const byWeekday = WEEKDAYS.map((label, weekday) => ({ weekday, label, count: 0, revenueXOF: 0 }));
  const dailyMap = new Map<string, { count: number; revenueXOF: number }>();
  for (let t = from; t < to; t += DAY_MS) {
    dailyMap.set(new Date(t + offsetMs).toISOString().slice(0, 10), { count: 0, revenueXOF: 0 });
  }

  let revenue = 0;
  let count = 0;
  let online = 0;
  let physical = 0;
  let prevRevenue = 0;
  let prevCount = 0;

  for (const s of input.sales) {
    const t = new Date(s.createdAt).getTime();
    if (!Number.isFinite(t)) continue;
    const current = t >= from && t < to;
    if (!current && !(t >= prevFrom && t < prevTo)) continue;
    const amount = Math.max(0, Math.round(s.nominalAmountXOF || 0));
    const d = dimsOf(s);
    if (input.zoneId && d.zoneId !== input.zoneId) continue;

    bump(groups.plan, d.planId, amount, current);
    bump(groups.vendor, d.vendorKey, amount, current);
    bump(groups.router, d.routerId, amount, current);
    bump(groups.zone, d.zoneId, amount, current);
    if (!current) {
      prevRevenue += amount;
      prevCount++;
      continue;
    }
    revenue += amount;
    count++;
    if (s.saleType === 'online_direct') online += amount;
    else physical += amount;
    const local = new Date(t + offsetMs);
    byHour[local.getUTCHours()].count++;
    byHour[local.getUTCHours()].revenueXOF += amount;
    byWeekday[local.getUTCDay()].count++;
    byWeekday[local.getUTCDay()].revenueXOF += amount;
    const day = dailyMap.get(local.toISOString().slice(0, 10));
    if (day) {
      day.count++;
      day.revenueXOF += amount;
    }
  }

  const label = (kind: keyof typeof groups, key: string): string => {
    if (key === UNKNOWN) return 'Non renseigné';
    if (kind === 'plan') return planNames.get(key) || 'Forfait supprimé';
    if (kind === 'vendor') return key === 'online' ? 'Achat en ligne' : lookups.vendors.get(key) || 'Vendeur supprimé';
    if (kind === 'router') return lookups.routers.get(key)?.name || 'Routeur supprimé';
    return lookups.zones.get(key) || 'Zone supprimée';
  };
  const buckets = (kind: keyof typeof groups): StatsBucket[] =>
    Array.from(groups[kind].entries())
      .filter(([, a]) => a.count > 0 || a.prevRevenue > 0)
      .map(([key, a]) => ({
        key,
        label: label(kind, key),
        count: a.count,
        revenueXOF: a.revenue,
        share: revenue > 0 ? a.revenue / revenue : 0,
        previousRevenueXOF: a.prevRevenue,
      }))
      .sort((x, y) => y.revenueXOF - x.revenueXOF || y.count - x.count || x.label.localeCompare(y.label));

  const peakHours = byHour
    .filter((h) => h.count > 0)
    .sort((a, b) => b.count - a.count || b.revenueXOF - a.revenueXOF)
    .slice(0, 3);

  return {
    period,
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    tzOffsetMinutes,
    totals: {
      revenueXOF: revenue,
      count,
      averageBasketXOF: count ? Math.round(revenue / count) : 0,
      onlineRevenueXOF: online,
      physicalRevenueXOF: physical,
      previousRevenueXOF: prevRevenue,
      previousCount: prevCount,
      revenueChangePct: prevRevenue > 0 ? Math.round(((revenue - prevRevenue) / prevRevenue) * 1000) / 10 : null,
    },
    byPlan: buckets('plan'),
    byVendor: buckets('vendor'),
    byRouter: buckets('router'),
    byZone: buckets('zone'),
    byHour,
    byWeekday,
    peakHours,
    daily: Array.from(dailyMap.entries())
      .map(([date, v]) => ({ date, ...v })),
  };
}
