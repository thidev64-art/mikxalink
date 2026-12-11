import React, { useEffect, useMemo, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { PageAlert } from '@/components/ui/PageAlert';
import { RefreshButton } from '@/components/ui/RefreshButton';
import { dashboardService, type AdvancedStatsData, type StatsBucket, type StatsPeriod } from '@/services/dashboardService';

const BAR = '#F07824';
const BAR_SOFT = '#FCD9BD';
const PERIODS: Array<{ key: StatsPeriod; label: string }> = [
  { key: 'today', label: "Aujourd'hui" },
  { key: '7d', label: '7 jours' },
  { key: '30d', label: '30 jours' },
  { key: '90d', label: '90 jours' },
];
const PREVIOUS_LABEL: Record<StatsPeriod, string> = {
  today: 'hier à la même heure',
  '7d': 'les 7 jours d’avant',
  '30d': 'les 30 jours d’avant',
  '90d': 'les 90 jours d’avant',
};

const fcfa = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} FCFA`;
const hourLabel = (h: number) => `${String(h).padStart(2, '0')} h`;

function Change({ current, previous }: { current: number; previous: number }) {
  if (previous <= 0) return current > 0 ? <span className="text-[11px] text-ink-secondary">nouveau</span> : null;
  const pct = Math.round(((current - previous) / previous) * 100);
  const up = pct >= 0;
  return (
    <span className={`text-[11px] font-semibold ${up ? 'text-emerald-700' : 'text-rose-700'}`}>
      {up ? '▲' : '▼'} {Math.abs(pct)} %
    </span>
  );
}

/** Classement en barres horizontales ; chaque valeur est écrite en clair (pas de lecture par la couleur seule). */
function Ranking({ title, rows, empty }: { title: string; rows: StatsBucket[]; empty: string }) {
  const max = Math.max(1, ...rows.map((r) => r.revenueXOF));
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? rows : rows.slice(0, 8);
  return (
    <Card className="p-4">
      <h3 className="text-sm font-semibold text-ink-primary mb-3">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-xs text-ink-secondary">{empty}</p>
      ) : (
        <table className="w-full text-xs">
          <thead className="sr-only">
            <tr>
              <th>Nom</th>
              <th>Chiffre d’affaires</th>
              <th>Ventes</th>
              <th>Évolution</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.key} className="align-top" title={`${r.label} : ${fcfa(r.revenueXOF)}, ${r.count} vente(s), ${Math.round(r.share * 100)} % du total`}>
                <td className="py-1.5 pr-2 w-[42%]">
                  <div className="font-medium text-ink-primary truncate">{r.label}</div>
                  <div className="mt-1 h-2 rounded-full bg-slate-100">
                    <div className="h-2 rounded-full" style={{ width: `${(r.revenueXOF / max) * 100}%`, background: BAR, minWidth: r.revenueXOF > 0 ? 4 : 0 }} />
                  </div>
                </td>
                <td className="py-1.5 pr-2 text-right font-semibold text-ink-primary whitespace-nowrap">{fcfa(r.revenueXOF)}</td>
                <td className="py-1.5 pr-2 text-right text-ink-secondary whitespace-nowrap">
                  {r.count} vente{r.count > 1 ? 's' : ''} · {Math.round(r.share * 100)} %
                </td>
                <td className="py-1.5 text-right whitespace-nowrap">
                  <Change current={r.revenueXOF} previous={r.previousRevenueXOF} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows.length > 8 && (
        <button type="button" className="mt-2 text-xs font-semibold text-[#C2410C] hover:underline" onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Voir moins' : `Voir les ${rows.length}`}
        </button>
      )}
    </Card>
  );
}

/** Colonnes verticales avec info-bulle au survol ; les étiquettes d’axe restent en texte neutre. */
function Columns({
  items,
  height = 120,
  highlight,
  axisEvery = 1,
}: {
  items: Array<{ key: string; axis: string; value: number; tooltip: string }>;
  height?: number;
  highlight?: Set<string>;
  axisEvery?: number;
}) {
  const max = Math.max(1, ...items.map((i) => i.value));
  const [hover, setHover] = useState<number | null>(null);
  return (
    <div className="relative">
      <div className="flex items-end gap-[2px]" style={{ height }} onMouseLeave={() => setHover(null)}>
        {items.map((it, i) => (
          <div
            key={it.key}
            className="flex-1 h-full flex items-end cursor-default"
            onMouseEnter={() => setHover(i)}
            aria-label={it.tooltip}
            role="img"
          >
            <div
              className="w-full rounded-t-[4px]"
              style={{
                height: `${(it.value / max) * 100}%`,
                minHeight: it.value > 0 ? 3 : 0,
                background: !highlight || highlight.has(it.key) ? BAR : BAR_SOFT,
                opacity: hover === null || hover === i ? 1 : 0.55,
              }}
            />
          </div>
        ))}
      </div>
      <div className="flex gap-[2px] mt-1">
        {items.map((it, i) => (
          <div key={it.key} className="flex-1 text-center text-[9px] text-ink-secondary overflow-hidden whitespace-nowrap">
            {i % axisEvery === 0 ? it.axis : ''}
          </div>
        ))}
      </div>
      {hover !== null && (
        <div
          className="absolute -top-2 -translate-y-full px-2 py-1 rounded-md bg-[#171717] text-white text-[11px] whitespace-nowrap pointer-events-none z-10"
          style={{ left: `${((hover + 0.5) / items.length) * 100}%`, transform: 'translate(-50%, -100%)' }}
        >
          {items[hover].tooltip}
        </div>
      )}
    </div>
  );
}

export function AdminStatisticsPage(): React.JSX.Element {
  const [period, setPeriod] = useState<StatsPeriod>('30d');
  const [zoneId, setZoneId] = useState<string>('');
  const [data, setData] = useState<AdvancedStatsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await dashboardService.getAdvancedStats(period, zoneId || null));
    } catch (e: any) {
      setError(e?.message || 'Statistiques indisponibles');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, zoneId]);

  const peakSet = useMemo(() => new Set((data?.peakHours ?? []).map((h) => String(h.hour))), [data]);
  const t = data?.totals;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink-primary">Statistiques</h1>
          <p className="text-xs text-ink-secondary">
            Ce qui se vend, où, quand et par qui. Données actualisées toutes les 15 minutes au plus.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-surface-border bg-white p-0.5">
            {PERIODS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => setPeriod(p.key)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${period === p.key ? 'bg-[#171717] text-white' : 'text-ink-secondary hover:text-ink-primary'}`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <select
            value={zoneId}
            onChange={(e) => setZoneId(e.target.value)}
            className="h-9 px-3 rounded-xl border border-surface-border bg-white text-xs"
          >
            <option value="">Toutes les zones</option>
            {(data?.zones ?? []).map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </select>
          <RefreshButton onClick={() => void load()} loading={loading} />
        </div>
      </div>

      {error && <PageAlert variant="error" message={error} onRetry={() => void load()} />}

      {t && data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Card className="p-4">
              <div className="text-[11px] text-ink-secondary">Chiffre d’affaires</div>
              <div className="text-2xl font-extrabold text-ink-primary">{fcfa(t.revenueXOF)}</div>
              <div className="text-[11px] text-ink-secondary mt-1">
                {t.revenueChangePct === null ? (
                  'Pas de ventes sur la période précédente'
                ) : (
                  <>
                    <Change current={t.revenueXOF} previous={t.previousRevenueXOF} /> par rapport à {PREVIOUS_LABEL[period]} ({fcfa(t.previousRevenueXOF)})
                  </>
                )}
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-[11px] text-ink-secondary">Tickets vendus</div>
              <div className="text-2xl font-extrabold text-ink-primary">{t.count.toLocaleString('fr-FR')}</div>
              <div className="text-[11px] text-ink-secondary mt-1">
                {t.previousCount.toLocaleString('fr-FR')} sur {PREVIOUS_LABEL[period]}
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-[11px] text-ink-secondary">Panier moyen</div>
              <div className="text-2xl font-extrabold text-ink-primary">{fcfa(t.averageBasketXOF)}</div>
            </Card>
            <Card className="p-4">
              <div className="text-[11px] text-ink-secondary">En ligne / chez les vendeurs</div>
              <div className="text-lg font-extrabold text-ink-primary">
                {t.revenueXOF ? Math.round((t.onlineRevenueXOF / t.revenueXOF) * 100) : 0} % / {t.revenueXOF ? Math.round((t.physicalRevenueXOF / t.revenueXOF) * 100) : 0} %
              </div>
              <div className="text-[11px] text-ink-secondary mt-1">
                {fcfa(t.onlineRevenueXOF)} en ligne · {fcfa(t.physicalRevenueXOF)} en espèces
              </div>
            </Card>
          </div>

          <div className="grid lg:grid-cols-2 gap-3">
            <Card className="p-4">
              <h3 className="text-sm font-semibold text-ink-primary">Heures de pointe</h3>
              <p className="text-xs text-ink-secondary mb-6">
                {data.peakHours.length
                  ? `Les ventes se concentrent vers ${data.peakHours.map((h) => hourLabel(h.hour)).join(', ')} (heure de cet appareil).`
                  : 'Aucune vente sur la période.'}
              </p>
              <Columns
                items={data.byHour.map((h) => ({
                  key: String(h.hour),
                  axis: String(h.hour),
                  value: h.count,
                  tooltip: `${hourLabel(h.hour)} – ${hourLabel((h.hour + 1) % 24)} : ${h.count} vente(s), ${fcfa(h.revenueXOF)}`,
                }))}
                highlight={peakSet.size ? peakSet : undefined}
                axisEvery={3}
              />
            </Card>
            <Card className="p-4">
              <h3 className="text-sm font-semibold text-ink-primary">Chiffre d’affaires par jour</h3>
              <p className="text-xs text-ink-secondary mb-6">Survolez une colonne pour le détail du jour.</p>
              <Columns
                items={data.daily.map((d) => {
                  const dt = new Date(`${d.date}T12:00:00Z`);
                  return {
                    key: d.date,
                    axis: dt.toLocaleDateString('fr-FR', { day: 'numeric', month: data.daily.length > 31 ? 'numeric' : 'short', timeZone: 'UTC' }),
                    value: d.revenueXOF,
                    tooltip: `${dt.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })} : ${fcfa(d.revenueXOF)} (${d.count} vente(s))`,
                  };
                })}
                axisEvery={data.daily.length > 31 ? 15 : data.daily.length > 10 ? 5 : 1}
              />
            </Card>
          </div>

          <div className="grid lg:grid-cols-2 gap-3">
            <Ranking title="Par forfait" rows={data.byPlan} empty="Aucune vente sur la période." />
            <Ranking title="Par vendeur" rows={data.byVendor} empty="Aucune vente sur la période." />
            <Ranking title="Par routeur" rows={data.byRouter} empty="Aucune vente sur la période." />
            <Ranking title="Par zone" rows={data.byZone} empty="Aucune vente sur la période." />
          </div>

          <Card className="p-4">
            <h3 className="text-sm font-semibold text-ink-primary mb-3">Par jour de la semaine</h3>
            <table className="w-full text-xs">
              <tbody>
                {[1, 2, 3, 4, 5, 6, 0].map((d) => {
                  const w = data.byWeekday[d];
                  const max = Math.max(1, ...data.byWeekday.map((x) => x.revenueXOF));
                  return (
                    <tr key={d}>
                      <td className="py-1 w-24 text-ink-primary">{w.label}</td>
                      <td className="py-1 pr-3">
                        <div className="h-2 rounded-full bg-slate-100">
                          <div className="h-2 rounded-full" style={{ width: `${(w.revenueXOF / max) * 100}%`, background: BAR, minWidth: w.revenueXOF > 0 ? 4 : 0 }} />
                        </div>
                      </td>
                      <td className="py-1 text-right font-semibold whitespace-nowrap">{fcfa(w.revenueXOF)}</td>
                      <td className="py-1 pl-3 text-right text-ink-secondary whitespace-nowrap">{w.count} vente(s)</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        </>
      )}
      {loading && !data && <p className="text-sm text-ink-secondary">Calcul des statistiques…</p>}
    </div>
  );
}

export default AdminStatisticsPage;
