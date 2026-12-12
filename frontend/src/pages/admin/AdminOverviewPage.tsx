import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  CreditCard,
  Wallet,
  Wifi,
  Server,
  Activity,
  ReceiptText,
  ShieldCheck,
  ArrowRightLeft,
  ArrowUpRight,
  Search,
  SlidersHorizontal,
  Ticket,
  MoreHorizontal,
  Store,
  Users,
} from 'lucide-react';
import { BentoBarChart, ErrorState, EmptyState, RefreshButton } from '@/components/ui';
import {
  dashboardService,
  DashboardOverviewData,
  DashboardPeriod,
} from '@/services/dashboardService';
import { infrastructureService, PointOfSaleItem, VendorItem } from '@/services/infrastructureService';
import { batchService, TicketBatchItem } from '@/services/batchService';
import { useAuthUser } from '@/hooks/useAuthUser';
import { GettingStartedCard, GettingStartedReopenLink } from '@/components/admin/GettingStartedCard';
import { cn } from '@/lib/utils';

const PERIOD_OPTIONS: Array<{ id: DashboardPeriod; label: string }> = [
  { id: 'today', label: "Aujourd'hui" },
  { id: '7d', label: '7j' },
  { id: '30d', label: '30j' },
  { id: 'all', label: 'Tout' },
];

type ActivityTab = 'batches' | 'sales' | 'payments' | 'audit';

export function AdminOverviewPage(): React.JSX.Element {
  const { user } = useAuthUser();
  const [period, setPeriod] = useState<DashboardPeriod>('all');
  const [activityTab, setActivityTab] = useState<ActivityTab>('batches');
  const [activitySearch, setActivitySearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [overview, setOverview] = useState<DashboardOverviewData | null>(null);
  const [posList, setPosList] = useState<PointOfSaleItem[]>([]);
  const [vendorList, setVendorList] = useState<VendorItem[]>([]);
  const [recentBatches, setRecentBatches] = useState<TicketBatchItem[]>([]);

  const fetchDashboardData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [overviewData, posData, vendorsData, batchesData] = await Promise.all([
        dashboardService.getOverview(period).catch(() => null),
        infrastructureService.listPointsOfSale().catch(() => []),
        infrastructureService.listVendors().catch(() => []),
        batchService.listBatches().catch(() => []),
      ]);

      setOverview(overviewData);
      setPosList(posData);
      setVendorList(vendorsData);
      setRecentBatches(batchesData.slice(0, 8));
    } catch (err: any) {
      setError(err?.message || 'Erreur lors du chargement des indicateurs métier');
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

  const activeBatchesCount =
    (overview?.batches?.byStatus?.in_circulation || 0) +
    (overview?.batches?.byStatus?.generated || 0) +
    (overview?.batches?.byStatus?.assigned || 0);

  const activePosCount = posList.filter((p) => p.status === 'active').length;
  const activeVendorsCount = vendorList.filter((v) => v.status === 'active').length;

  const physicalCollectedXOF = overview?.financials?.totalCollectedAmountXOF || 0;
  const onlineRevenueXOF = overview?.onlineCommerce?.onlineRevenueXOF || 0;
  const totalDueXOF = overview?.financials?.totalDueAmountXOF || 0;
  const totalCombinedRevenueXOF = physicalCollectedXOF + onlineRevenueXOF;

  const totalGeneratedTickets = overview?.tickets?.totalGenerated ?? 0;
  const availableTickets = overview?.tickets?.available ?? 0;
  const usedTickets = overview?.tickets?.used ?? Math.max(0, totalGeneratedTickets - availableTickets);
  const ticketConsumptionPct =
    totalGeneratedTickets > 0
      ? Math.min(100, Math.round((usedTickets / totalGeneratedTickets) * 100))
      : 0;

  const onlineRouters = overview?.network?.onlineRouters ?? 0;
  const totalRouters = overview?.network?.totalRouters ?? 0;
  const offlineRouters = overview?.network?.offlineOrUnreachableRouters ?? 0;
  const pendingWithdrawalsCount = overview?.withdrawals?.pendingCount ?? 0;
  const pendingWithdrawalsAmount = overview?.withdrawals?.pendingAmountXOF ?? 0;
  const pendingDiscrepancies =
    overview?.alerts?.pendingDiscrepanciesCount ?? overview?.discrepancies?.pendingCount ?? 0;

  // Données réelles pour le graphique empilé Finexy (0 donnée fictive)
  const barChartData = useMemo(() => {
    if (recentBatches.length > 0) {
      return recentBatches
        .slice(0, 6)
        .reverse()
        .map((b) => ({
          label: b.batchNumber.length > 7 ? b.batchNumber.slice(-6) : b.batchNumber,
          primaryValue: b.totalNominalValueXOF || 0,
          secondaryValue: Math.max(0, (b.quantity || 0) * 100),
          formattedPrimary: `${(b.totalNominalValueXOF || 0).toLocaleString('fr-FR')} F`,
          formattedSecondary: `${b.quantity} tickets`,
        }));
    }
    if (onlineRevenueXOF > 0 || physicalCollectedXOF > 0 || totalDueXOF > 0) {
      return [
        {
          label: 'En ligne',
          primaryValue: onlineRevenueXOF,
          secondaryValue: 0,
          formattedPrimary: `${onlineRevenueXOF.toLocaleString('fr-FR')} F`,
        },
        {
          label: 'Physique',
          primaryValue: 0,
          secondaryValue: physicalCollectedXOF,
          formattedSecondary: `${physicalCollectedXOF.toLocaleString('fr-FR')} F`,
        },
        {
          label: 'Créances',
          primaryValue: totalDueXOF,
          secondaryValue: 0,
          formattedPrimary: `${totalDueXOF.toLocaleString('fr-FR')} F`,
        },
      ];
    }
    return [];
  }, [recentBatches, onlineRevenueXOF, physicalCollectedXOF, totalDueXOF]);

  const filteredBatches = useMemo(() => {
    const q = activitySearch.trim().toLowerCase();
    if (!q) return recentBatches.slice(0, 5);
    return recentBatches
      .filter(
        (b) =>
          b.batchNumber.toLowerCase().includes(q) ||
          (b.pointOfSaleName || '').toLowerCase().includes(q) ||
          (b.planName || '').toLowerCase().includes(q) ||
          b.status.toLowerCase().includes(q)
      )
      .slice(0, 5);
  }, [recentBatches, activitySearch]);

  const filteredSales = useMemo(() => {
    const list = overview?.recentActivity?.recentSales ?? [];
    const q = activitySearch.trim().toLowerCase();
    if (!q) return list.slice(0, 5);
    return list
      .filter(
        (s) =>
          s.saleNumber.toLowerCase().includes(q) ||
          s.saleType.toLowerCase().includes(q)
      )
      .slice(0, 5);
  }, [overview?.recentActivity?.recentSales, activitySearch]);

  const filteredPayments = useMemo(() => {
    const list = overview?.recentActivity?.recentPayments ?? [];
    const q = activitySearch.trim().toLowerCase();
    if (!q) return list.slice(0, 5);
    return list
      .filter(
        (p) =>
          p.paymentReference.toLowerCase().includes(q) ||
          p.provider.toLowerCase().includes(q) ||
          p.status.toLowerCase().includes(q)
      )
      .slice(0, 5);
  }, [overview?.recentActivity?.recentPayments, activitySearch]);

  const filteredAudit = useMemo(() => {
    const list = overview?.recentActivity?.recentAuditLogs ?? [];
    const q = activitySearch.trim().toLowerCase();
    if (!q) return list.slice(0, 5);
    return list
      .filter(
        (l) =>
          l.action.toLowerCase().includes(q) ||
          l.actorRole.toLowerCase().includes(q) ||
          l.targetEntity.toLowerCase().includes(q)
      )
      .slice(0, 5);
  }, [overview?.recentActivity?.recentAuditLogs, activitySearch]);

  const firstName = user?.firstName || user?.fullName?.split(' ')[0] || 'Administrateur';

  const renderStatusDot = (status: string) => {
    const lower = status.toLowerCase();
    if (lower === 'in_circulation' || lower === 'generated' || lower === 'confirmed' || lower === 'completed' || lower === 'settled') {
      return (
        <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#171717]">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0" />
          <span className="capitalize">{status.replace(/_/g, ' ')}</span>
        </span>
      );
    }
    if (lower === 'assigned' || lower === 'pending' || lower === 'in_progress' || lower === 'processing') {
      return (
        <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#171717]">
          <span className="h-1.5 w-1.5 rounded-full bg-[#FFC247] shrink-0" />
          <span className="capitalize">{status.replace(/_/g, ' ')}</span>
        </span>
      );
    }
    if (lower === 'failed' || lower === 'cancelled' || lower === 'expired') {
      return (
        <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#171717]">
          <span className="h-1.5 w-1.5 rounded-full bg-rose-500 shrink-0" />
          <span className="capitalize">{status.replace(/_/g, ' ')}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#171717]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#F07824] shrink-0" />
        <span className="capitalize">{status.replace(/_/g, ' ')}</span>
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {/* ================================================================= */}
      {/* EN-TÊTE SALUTATION FINEXY (sobre, net, sans surcharge)            */}
      {/* ================================================================= */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-1">
        <div>
          <h1 className="font-display text-[26px] sm:text-[32px] font-semibold tracking-[-0.03em] text-[#171717] leading-[1.15]">
            Bonjour, {firstName}
          </h1>
          <p className="text-[13px] text-[#6B7280] mt-1">
            Suivez vos encaissements, contrôlez vos stocks de tickets et pilotez vos routeurs MikroTik.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <div className="inline-flex items-center rounded-full bg-white p-1 border border-[#E8EAED]">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPeriod(opt.id)}
                className={cn(
                  'px-3 py-1 rounded-full text-[12px] transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.96] cursor-pointer',
                  period === opt.id
                    ? 'bg-[#171717] text-white font-semibold shadow-[0_4px_12px_-4px_rgba(23,23,23,0.4)]'
                    : 'text-[#6B7280] font-medium hover:text-[#171717] hover:bg-[#F5F6F8]'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <RefreshButton
            compact
            onClick={fetchDashboardData}
            loading={loading}
            aria-label="Actualiser les données"
            title="Actualiser"
          />
        </div>
      </div>

      {error && (
        <ErrorState
          title="Chargement partiel des indicateurs"
          message={error}
          onRetry={fetchDashboardData}
        />
      )}

      {/* Parcours d'installation guidé pour les nouveaux administrateurs */}
      <GettingStartedCard
        pointsOfSaleCount={posList.length}
        vendorsCount={vendorList.length}
        batchesCount={recentBatches.length}
        loading={loading}
      />

      {/* ================================================================= */}
      {/* RANGÉE 1 — GRILLE BENTO 3 COLONNES FINEXY (12 COLS)               */}
      {/* ================================================================= */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* COL 1 (4 cols) : Total Balance -> Revenu Total + Dual Pills + 3 Canaux */}
        <section className="xl:col-span-4 bento-card p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-[#6B7280]">Revenu total encaissé</span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E8EAED] bg-[#F7F8FA] px-2.5 py-1 text-[11px] font-semibold text-[#171717]">
                <span className="h-2 w-2 rounded-full bg-[#F07824]" />
                XOF
              </span>
            </div>

            <div className="mt-1.5 font-display text-[28px] sm:text-[32px] font-bold tracking-[-0.035em] text-[#171717] tabular-nums leading-tight">
              {loading ? (
                <span className="inline-block h-9 w-44 rounded-lg bg-[#ECEEF2] animate-pulse" />
              ) : (
                <>
                  {totalCombinedRevenueXOF.toLocaleString('fr-FR')}{' '}
                  <span className="text-[15px] font-semibold text-[#6B7280]">FCFA</span>
                </>
              )}
            </div>

            <div className="mt-2 flex items-center gap-2 text-[12px]">
              <span className="inline-flex items-center rounded-full bg-[#ECFDF3] px-2 py-0.5 text-[11px] font-semibold text-[#15803D] tabular-nums">
                ↑ {overview?.onlineCommerce?.onlineSalesCount ?? 0} en ligne
              </span>
              <span className="text-[#6B7280]">cumul vérifié</span>
            </div>

            {/* Deux boutons pilules Finexy : Noir Solide + Gris Doux */}
            <div className="mt-4 grid grid-cols-2 gap-2.5">
              <Link
                to="/admin/batches"
                className="flex h-[42px] items-center justify-center gap-2 rounded-full bg-[#171717] hover:bg-[#2A2A2A] text-white text-[13px] font-semibold transition-colors"
              >
                <ArrowRightLeft className="h-3.5 w-3.5" />
                <span>Nouveau lot</span>
              </Link>
              <Link
                to="/admin/sales"
                className="flex h-[42px] items-center justify-center gap-2 rounded-full bg-[#F4F5F7] hover:bg-[#E8EAED] text-[#171717] text-[13px] font-semibold transition-colors"
              >
                <ArrowUpRight className="h-3.5 w-3.5" />
                <span>Ventes</span>
              </Link>
            </div>
          </div>

          {/* Plateau interne gris doux : Canaux | 3 postes (exact Finexy Wallets tray) */}
          <div className="rounded-[16px] bg-[#F5F6F8] p-3">
            <div className="flex items-center justify-between text-[11.5px] mb-2.5 px-0.5">
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-[#171717]">Canaux</span>
                <span className="text-[#D1D5DB]">|</span>
                <span className="text-[#6B7280]">3 postes actifs</span>
              </div>
              <Link
                to="/admin/accounting"
                className="text-[11px] font-semibold text-[#F07824] hover:text-[#DC6514]"
              >
                Détails
              </Link>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-[12px] bg-white border border-[#ECEEF2] p-2.5 flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#171717]">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#F07824]" />
                    Web
                  </span>
                </div>
                <div className="mt-2 font-display text-[13px] font-bold text-[#171717] tabular-nums truncate">
                  {onlineRevenueXOF.toLocaleString('fr-FR')} F
                </div>
                <div className="text-[10px] text-[#9CA3AF] truncate">MoneyFusion</div>
                <div className="mt-1.5 text-[10px] font-semibold text-[#16A34A]">Actif</div>
              </div>

              <div className="rounded-[12px] bg-white border border-[#ECEEF2] p-2.5 flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#171717]">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#171717]" />
                    Lots
                  </span>
                </div>
                <div className="mt-2 font-display text-[13px] font-bold text-[#171717] tabular-nums truncate">
                  {physicalCollectedXOF.toLocaleString('fr-FR')} F
                </div>
                <div className="text-[10px] text-[#9CA3AF] truncate">Vendeurs POS</div>
                <div className="mt-1.5 text-[10px] font-semibold text-[#16A34A]">Actif</div>
              </div>

              <div className="rounded-[12px] bg-white border border-[#ECEEF2] p-2.5 flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#171717]">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#FFC247]" />
                    Dû
                  </span>
                </div>
                <div className="mt-2 font-display text-[13px] font-bold text-[#171717] tabular-nums truncate">
                  {totalDueXOF.toLocaleString('fr-FR')} F
                </div>
                <div className="text-[10px] text-[#9CA3AF] truncate">Créances lots</div>
                <div className="mt-1.5 text-[10px] font-semibold text-[#F07824]">
                  {totalDueXOF > 0 ? 'À solder' : 'Soldé'}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* COL 2 (4 cols) : Cadre blanc externe contenant la grille 2x2 Finexy (1 Orange Héro + 3 Gris Doux) */}
        <section className="xl:col-span-4 bento-card p-3.5">
          <div className="grid grid-cols-2 gap-3 h-full">
            {/* Tuile 1 : Carte Héroïque Orange Finexy (#F07824) */}
            <Link
              to="/admin/sales"
              className="hero-orange-card p-4 flex flex-col justify-between min-h-[148px] transition-transform hover:-translate-y-0.5"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[12.5px] font-medium text-white/95 leading-snug">
                  Ventes en ligne
                </span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/20 text-white">
                  <CreditCard className="h-4 w-4" />
                </span>
              </div>

              <div>
                <div className="font-display text-[22px] sm:text-[24px] font-bold tracking-[-0.03em] text-white tabular-nums leading-tight truncate">
                  {loading ? '...' : `${onlineRevenueXOF.toLocaleString('fr-FR')} F`}
                </div>
                <div className="mt-2 flex items-center gap-1.5 text-[10.5px] text-white/90">
                  <span className="rounded-full bg-white/20 px-2 py-0.5 font-semibold tabular-nums">
                    {overview?.onlineCommerce?.confirmedPaymentsCount ?? 0} payés
                  </span>
                  <span className="truncate opacity-85">confirmés</span>
                </div>
              </div>
            </Link>

            {/* Tuile 2 : Parc MikroTik (Gris doux interne Finexy) */}
            <Link
              to="/admin/routers"
              className="bento-inner hover:bg-[#ECEEF2] transition-colors p-4 flex flex-col justify-between min-h-[148px]"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[12.5px] font-medium text-[#52525B] leading-snug">
                  Routeurs MikroTik
                </span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white border border-[#E8EAED] text-[#171717]">
                  <Wifi className="h-4 w-4" />
                </span>
              </div>

              <div>
                <div className="font-display text-[24px] font-bold tracking-[-0.03em] text-[#171717] tabular-nums leading-tight">
                  {loading ? '...' : `${onlineRouters}/${totalRouters}`}
                </div>
                <div className="mt-2 flex items-center gap-1.5 text-[10.5px]">
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 font-semibold',
                      offlineRouters > 0
                        ? 'bg-rose-100 text-rose-700'
                        : 'bg-[#ECFDF3] text-[#15803D]'
                    )}
                  >
                    {offlineRouters > 0 ? `${offlineRouters} HS` : 'Nominal'}
                  </span>
                  <span className="text-[#6B7280] truncate">en ligne</span>
                </div>
              </div>
            </Link>

            {/* Tuile 3 : Tickets Disponibles */}
            <Link
              to="/admin/tickets"
              className="bento-inner hover:bg-[#ECEEF2] transition-colors p-4 flex flex-col justify-between min-h-[148px]"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[12.5px] font-medium text-[#52525B] leading-snug">
                  Tickets dispo.
                </span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white border border-[#E8EAED] text-[#171717]">
                  <Ticket className="h-4 w-4" />
                </span>
              </div>

              <div>
                <div className="font-display text-[24px] font-bold tracking-[-0.03em] text-[#171717] tabular-nums leading-tight">
                  {loading ? '...' : availableTickets.toLocaleString('fr-FR')}
                </div>
                <div className="mt-2 flex items-center gap-1.5 text-[10.5px]">
                  <span className="rounded-full bg-[#ECFDF3] px-2 py-0.5 font-semibold text-[#15803D] tabular-nums">
                    {activeBatchesCount} lots
                  </span>
                  <span className="text-[#6B7280] truncate">actifs</span>
                </div>
              </div>
            </Link>

            {/* Tuile 4 : Retraits & Écarts (accent Jaune #FFC247 maîtrisé) */}
            <Link
              to="/admin/commissions"
              className="bento-inner hover:bg-[#ECEEF2] transition-colors p-4 flex flex-col justify-between min-h-[148px]"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[12.5px] font-medium text-[#52525B] leading-snug">
                  Retraits en attente
                </span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white border border-[#E8EAED] text-[#171717]">
                  <Wallet className="h-4 w-4" />
                </span>
              </div>

              <div>
                <div className="font-display text-[22px] sm:text-[24px] font-bold tracking-[-0.03em] text-[#171717] tabular-nums leading-tight truncate">
                  {loading ? '...' : `${pendingWithdrawalsAmount.toLocaleString('fr-FR')} F`}
                </div>
                <div className="mt-2 flex items-center gap-1.5 text-[10.5px]">
                  <span className="rounded-full bg-[#FFF9E8] border border-[#FDE097] px-2 py-0.5 font-semibold text-[#8A5B00] tabular-nums">
                    {pendingWithdrawalsCount} dem.
                  </span>
                  <span className="text-[#6B7280] truncate">
                    {pendingDiscrepancies} écart(s)
                  </span>
                </div>
              </div>
            </Link>
          </div>
        </section>

        {/* COL 3 (4 cols) : Total Income -> Graphique Empilé Noir + Orange Hachuré Finexy */}
        <section className="xl:col-span-4 bento-card p-5 flex flex-col justify-between">
          <div className="mb-3">
            <h2 className="font-display text-[15px] font-semibold text-[#171717]">
              Revenus &amp; Volumes
            </h2>
            <p className="text-[12px] text-[#6B7280] mt-0.5">
              Vue consolidée des derniers lots et encaissements réels
            </p>
          </div>

          <BentoBarChart
            data={barChartData}
            title="Lots & Flux"
            primaryLabel="Valeur FCFA"
            secondaryLabel={recentBatches.length > 0 ? 'Volume' : undefined}
            height={186}
            emptyText="Aucun lot ni encaissement enregistré pour cette période."
          />
        </section>
      </div>

      {/* ================================================================= */}
      {/* RANGÉE 2 — EXACT FINEXY BOTTOM BENTO (4 COLS + 8 COLS)            */}
      {/* ================================================================= */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Colonne Gauche (4 cols) : Écoulement du stock + Dual Cards Noir/Orange */}
        <div className="xl:col-span-4 flex flex-col gap-4">
          {/* Carte Progression Hachurée (exact Finexy Monthly Spending Limit) */}
          <section className="bento-card p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-[14.5px] font-semibold text-[#171717]">
                Écoulement du stock tickets
              </h2>
              <span className="text-[12px] font-bold text-[#F07824] tabular-nums">
                {ticketConsumptionPct}%
              </span>
            </div>

            <div className="mt-3.5 h-3.5 w-full rounded-full bg-hatched-gray overflow-hidden">
              <div
                className="h-full rounded-full bg-[#F07824] transition-all duration-500"
                style={{ width: `${Math.max(ticketConsumptionPct, ticketConsumptionPct > 0 ? 4 : 0)}%` }}
              />
            </div>

            <div className="mt-2.5 flex items-center justify-between text-[12px] tabular-nums">
              <span className="text-[#6B7280]">
                <strong className="font-semibold text-[#171717]">
                  {usedTickets.toLocaleString('fr-FR')}
                </strong>{' '}
                utilisés sur
              </span>
              <span className="font-semibold text-[#171717]">
                {totalGeneratedTickets.toLocaleString('fr-FR')} générés
              </span>
            </div>
          </section>

          {/* Module Infrastructure MikroTik & Distribution (100% métier Wi-Fi, sans métaphore carte bancaire) */}
          <section className="bento-card p-5 flex-1 flex flex-col justify-between gap-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F5F6F8] border border-[#E8EAED] text-[#171717]">
                  <Server className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="font-display text-[15px] font-semibold text-[#171717] leading-tight">
                    Infrastructure MikroTik
                  </h2>
                  <p className="text-[11px] text-[#6B7280]">Passerelles hotspot &amp; réseau POS</p>
                </div>
              </div>

              <Link
                to="/admin/routers"
                className="inline-flex items-center gap-1 rounded-full bg-[#F4F5F7] hover:bg-[#171717] hover:text-white px-3 py-1.5 text-[11.5px] font-semibold text-[#171717] transition-colors"
              >
                <span>Gérer</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            <div className="space-y-2">
              {/* Ligne 1 : État temps réel du parc MikroTik */}
              <Link
                to="/admin/routers"
                className="group flex items-center justify-between gap-3 rounded-[16px] bg-[#F5F6F8] hover:bg-[#ECEEF2] border border-transparent hover:border-[#E8EAED] p-3 transition-all"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#171717] text-white">
                    <Wifi className="h-4 w-4" />
                    <span
                      className={cn(
                        'absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full border-2 border-[#F5F6F8]',
                        offlineRouters > 0 ? 'bg-rose-500' : 'bg-emerald-500'
                      )}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="font-display text-[13.5px] font-semibold text-[#171717] truncate">
                      Routeurs Hotspot
                    </div>
                    <div className="text-[11.5px] text-[#6B7280] truncate">
                      {offlineRouters > 0
                        ? `${offlineRouters} routeur(s) injoignable(s)`
                        : 'Tunnel SSTP & relais mTLS nominal'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-display text-[15px] font-bold text-[#171717] tabular-nums">
                    {onlineRouters}/{totalRouters}
                  </span>
                  <ArrowUpRight className="h-4 w-4 text-[#9CA3AF] group-hover:text-[#171717] transition-colors" />
                </div>
              </Link>

              {/* Ligne 2 : Wallet Garden & Synchronisation portail */}
              <Link
                to="/admin/walled-garden"
                className="group flex items-center justify-between gap-3 rounded-[16px] bg-[#F5F6F8] hover:bg-[#FFF4EB] border border-transparent hover:border-[#FBC9A2] p-3 transition-all"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F07824] text-white">
                    <ShieldCheck className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-display text-[13.5px] font-semibold text-[#171717] truncate">
                      Wallet Garden
                    </div>
                    <div className="text-[11.5px] text-[#6B7280] truncate">
                      Domaines paiement &amp; portail captif
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="rounded-full bg-white border border-[#E8EAED] px-2.5 py-1 text-[11px] font-semibold text-[#171717] group-hover:border-[#FBC9A2] group-hover:text-[#F07824] transition-colors">
                    Sync mTLS
                  </span>
                  <ArrowUpRight className="h-4 w-4 text-[#9CA3AF] group-hover:text-[#F07824] transition-colors" />
                </div>
              </Link>
            </div>

            {/* Indicateurs terrain POS & Vendeurs */}
            <div className="grid grid-cols-2 gap-2.5 pt-0.5">
              <Link
                to="/admin/points-of-sale"
                className="flex items-center gap-2.5 rounded-[14px] border border-[#E8EAED] bg-white hover:border-[#D5D9E0] px-3 py-2.5 transition-colors"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#FFF4EB] text-[#F07824]">
                  <Store className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0">
                  <div className="font-display text-[14px] font-bold text-[#171717] tabular-nums leading-tight">
                    {activePosCount}
                  </div>
                  <div className="text-[10.5px] text-[#6B7280] truncate">Points de vente</div>
                </div>
              </Link>

              <Link
                to="/admin/vendors"
                className="flex items-center gap-2.5 rounded-[14px] border border-[#E8EAED] bg-white hover:border-[#D5D9E0] px-3 py-2.5 transition-colors"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#FFF9E8] text-[#8A5B00]">
                  <Users className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0">
                  <div className="font-display text-[14px] font-bold text-[#171717] tabular-nums leading-tight">
                    {activeVendorsCount}
                  </div>
                  <div className="text-[10.5px] text-[#6B7280] truncate">Vendeurs actifs</div>
                </div>
              </Link>
            </div>
          </section>
        </div>

        {/* Colonne Droite (8 cols) : Activités récentes (exact Finexy Recent Activities Table) */}
        <section className="xl:col-span-8 bento-card p-5 flex flex-col">
          {/* En-tête de table Finexy : Titre + Search Pill + Onglets Filter */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
            <h2 className="font-display text-[16px] font-semibold text-[#171717]">
              Activités récentes
            </h2>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#9CA3AF]" />
                <input
                  type="text"
                  value={activitySearch}
                  onChange={(e) => setActivitySearch(e.target.value)}
                  placeholder="Rechercher..."
                  className="h-9 w-44 sm:w-52 rounded-full border border-[#E8EAED] bg-white pl-8 pr-3 text-xs text-[#171717] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#171717] transition-colors"
                />
              </div>

              <div className="inline-flex items-center gap-1 rounded-full border border-[#E8EAED] bg-[#F7F8FA] p-1">
                {(
                  [
                    { id: 'batches', label: 'Lots' },
                    { id: 'sales', label: 'Ventes' },
                    { id: 'payments', label: 'Paiements' },
                    { id: 'audit', label: 'Audit' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActivityTab(tab.id)}
                    className={cn(
                      'px-2.5 py-1 rounded-full text-[11.5px] transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.96] cursor-pointer inline-flex items-center gap-1',
                      activityTab === tab.id
                        ? 'bg-[#171717] text-white font-semibold shadow-[0_4px_12px_-4px_rgba(23,23,23,0.4)]'
                        : 'text-[#6B7280] font-medium hover:text-[#171717]'
                    )}
                  >
                    {tab.id === 'batches' && activityTab === tab.id && (
                      <SlidersHorizontal className="h-3 w-3 text-[#FFC247]" />
                    )}
                    <span>{tab.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Tableau Finexy épuré avec fondu doux entre onglets */}
          <div key={activityTab} className="overflow-x-auto flex-1 animate-tab-enter">
            {activityTab === 'batches' && (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F5F6F8] text-[12px] font-medium text-[#6B7280]">
                    <th className="py-2.5 pl-4 pr-3 rounded-l-[12px]">Référence Lot</th>
                    <th className="py-2.5 px-3">Point de Vente</th>
                    <th className="py-2.5 px-3">Montant</th>
                    <th className="py-2.5 px-3">Statut</th>
                    <th className="py-2.5 px-3">Volume</th>
                    <th className="py-2.5 pl-3 pr-4 rounded-r-[12px] text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F2F4] text-[13px]">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-xs text-[#9CA3AF]">
                        Chargement des lots récents...
                      </td>
                    </tr>
                  ) : filteredBatches.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8">
                        <EmptyState
                          title="Aucun lot trouvé"
                          description="Générez votre premier lot de tickets physiques pour alimenter vos points de vente."
                          actionLabel="Créer un lot"
                          onAction={() => (window.location.href = '/admin/batches')}
                        />
                      </td>
                    </tr>
                  ) : (
                    filteredBatches.map((b) => (
                      <tr
                        key={b.id}
                        className="hover:bg-[#FAFAFB] transition-colors group"
                      >
                        <td className="py-3.5 pl-4 pr-3 font-mono text-[12.5px] font-semibold text-[#171717] whitespace-nowrap">
                          {b.batchNumber}
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#FFF4EB] text-[#F07824] text-[11px] font-bold">
                              {(b.pointOfSaleName || 'P').slice(0, 1).toUpperCase()}
                            </span>
                            <div className="min-w-0">
                              <span className="block font-medium text-[#171717] truncate">
                                {b.pointOfSaleName || b.pointOfSaleId}
                              </span>
                              <span className="block text-[11px] text-[#9CA3AF] truncate">
                                {b.planName || 'Forfait Hotspot'}
                              </span>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-3 font-semibold text-[#171717] tabular-nums whitespace-nowrap">
                          {b.totalNominalValueXOF.toLocaleString('fr-FR')} F
                        </td>
                        <td className="py-3.5 px-3 whitespace-nowrap">
                          {renderStatusDot(b.status)}
                        </td>
                        <td className="py-3.5 px-3 text-[12px] text-[#6B7280] tabular-nums whitespace-nowrap">
                          {b.quantity} tickets
                        </td>
                        <td className="py-3.5 pl-3 pr-4 text-right whitespace-nowrap">
                          <Link
                            to={`/admin/tickets?batchId=${b.id}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#9CA3AF] hover:bg-[#F1F2F4] hover:text-[#171717] transition-colors"
                            title="Voir les tickets du lot"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </Link>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

            {activityTab === 'sales' && (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F5F6F8] text-[12px] font-medium text-[#6B7280]">
                    <th className="py-2.5 pl-4 pr-3 rounded-l-[12px]">Référence</th>
                    <th className="py-2.5 px-3">Canal</th>
                    <th className="py-2.5 px-3">Montant</th>
                    <th className="py-2.5 px-3">Statut</th>
                    <th className="py-2.5 pl-3 pr-4 rounded-r-[12px] text-right">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F2F4] text-[13px]">
                  {filteredSales.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-xs text-[#9CA3AF]">
                        Aucune vente enregistrée sur cette période.
                      </td>
                    </tr>
                  ) : (
                    filteredSales.map((s) => (
                      <tr key={s.id} className="hover:bg-[#FAFAFB] transition-colors">
                        <td className="py-3.5 pl-4 pr-3 font-mono text-[12.5px] font-semibold text-[#171717]">
                          {s.saleNumber}
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="flex items-center gap-2">
                            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#FFF4EB] text-[#F07824]">
                              <ReceiptText className="h-3.5 w-3.5" />
                            </span>
                            <span className="font-medium text-[#171717]">
                              {s.saleType === 'online_direct' ? 'Achat en ligne' : 'Point de vente'}
                            </span>
                          </div>
                        </td>
                        <td className="py-3.5 px-3 font-semibold text-[#171717] tabular-nums">
                          {s.grossAmountXOF.toLocaleString('fr-FR')} F
                        </td>
                        <td className="py-3.5 px-3">{renderStatusDot('completed')}</td>
                        <td className="py-3.5 pl-3 pr-4 text-right text-[12px] text-[#6B7280] tabular-nums">
                          {new Date(s.createdAt).toLocaleString('fr-FR')}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

            {activityTab === 'payments' && (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F5F6F8] text-[12px] font-medium text-[#6B7280]">
                    <th className="py-2.5 pl-4 pr-3 rounded-l-[12px]">Référence</th>
                    <th className="py-2.5 px-3">Prestataire</th>
                    <th className="py-2.5 px-3">Montant</th>
                    <th className="py-2.5 px-3">Statut</th>
                    <th className="py-2.5 pl-3 pr-4 rounded-r-[12px] text-right">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F2F4] text-[13px]">
                  {filteredPayments.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-xs text-[#9CA3AF]">
                        Aucun paiement enregistré sur cette période.
                      </td>
                    </tr>
                  ) : (
                    filteredPayments.map((p) => (
                      <tr key={p.id} className="hover:bg-[#FAFAFB] transition-colors">
                        <td className="py-3.5 pl-4 pr-3 font-mono text-[12.5px] font-semibold text-[#171717]">
                          {p.paymentReference}
                        </td>
                        <td className="py-3.5 px-3 uppercase text-[12px] font-medium text-[#171717]">
                          {p.provider}
                        </td>
                        <td className="py-3.5 px-3 font-semibold text-[#171717] tabular-nums">
                          {p.amountXOF.toLocaleString('fr-FR')} F
                        </td>
                        <td className="py-3.5 px-3">{renderStatusDot(p.status)}</td>
                        <td className="py-3.5 pl-3 pr-4 text-right text-[12px] text-[#6B7280] tabular-nums">
                          {new Date(p.createdAt).toLocaleString('fr-FR')}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

            {activityTab === 'audit' && (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F5F6F8] text-[12px] font-medium text-[#6B7280]">
                    <th className="py-2.5 pl-4 pr-3 rounded-l-[12px]">Action</th>
                    <th className="py-2.5 px-3">Acteur</th>
                    <th className="py-2.5 px-3">Cible</th>
                    <th className="py-2.5 pl-3 pr-4 rounded-r-[12px] text-right">Heure</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F2F4] text-[13px]">
                  {filteredAudit.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-12 text-center text-xs text-[#9CA3AF]">
                        Aucun événement d&apos;audit récent.
                      </td>
                    </tr>
                  ) : (
                    filteredAudit.map((l) => (
                      <tr key={l.id} className="hover:bg-[#FAFAFB] transition-colors">
                        <td className="py-3.5 pl-4 pr-3">
                          <div className="flex items-center gap-2">
                            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#F5F6F8] text-[#171717]">
                              <Activity className="h-3.5 w-3.5" />
                            </span>
                            <span className="font-mono text-[12px] font-semibold text-[#171717]">
                              {l.action}
                            </span>
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-[12px] text-[#52525B]">{l.actorRole}</td>
                        <td className="py-3.5 px-3 text-[12px] text-[#6B7280]">{l.targetEntity}</td>
                        <td className="py-3.5 pl-3 pr-4 text-right font-mono text-[11.5px] text-[#9CA3AF]">
                          {new Date(l.createdAt).toLocaleTimeString('fr-FR')}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>

      <GettingStartedReopenLink />
    </div>
  );
}
export default AdminOverviewPage;
