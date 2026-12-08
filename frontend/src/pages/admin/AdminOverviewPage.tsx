import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  CreditCard,
  Wallet,
  Wifi,
  Activity,
  ReceiptText,
  Users,
  ShieldCheck,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  DashboardIcon,
  TicketIcon,
  BatchIcon,
  PlanIcon,
  VendorIcon,
  RouterIcon,
  FinanceIcon,
  RefreshIcon,
  AddIcon,
  ArrowRightIcon,
  WarningIcon,
} from '@/components/icons';
import {
  dashboardService,
  DashboardOverviewData,
  DashboardPeriod,
} from '@/services/dashboardService';
import { infrastructureService, PointOfSaleItem, VendorItem } from '@/services/infrastructureService';
import { batchService, TicketBatchItem } from '@/services/batchService';

const PERIOD_OPTIONS: Array<{ value: DashboardPeriod; label: string }> = [
  { value: 'today', label: "Aujourd'hui" },
  { value: '7d', label: '7 jours' },
  { value: '30d', label: '30 jours' },
  { value: 'all', label: 'Tout' },
];

export function AdminOverviewPage(): React.JSX.Element {
  const [period, setPeriod] = useState<DashboardPeriod>('all');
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
      setRecentBatches(batchesData.slice(0, 5));
    } catch (err: any) {
      setError(err?.message || 'Erreur lors du chargement des indicateurs métier');
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

  // Calculs dynamiques basés sur les données réelles
  const activeBatchesCount =
    (overview?.batches?.byStatus?.in_circulation || 0) +
    (overview?.batches?.byStatus?.generated || 0) +
    (overview?.batches?.byStatus?.assigned || 0);

  const activePosCount = posList.filter((p) => p.status === 'active').length;
  const activeVendorsCount = vendorList.filter((v) => v.status === 'active').length;

  const physicalCollectedXOF = overview?.financials?.totalCollectedAmountXOF || 0;
  const onlineRevenueXOF = overview?.onlineCommerce?.onlineRevenueXOF || 0;
  const totalCombinedRevenueXOF = physicalCollectedXOF + onlineRevenueXOF;

  return (
    <div className="space-y-6">
      {/* En-tête principal, Sélecteur de période & Raccourcis Rapides */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
              <DashboardIcon className="w-6 h-6 text-yellow-500" />
              Tableau de Bord Opérationnel
            </h1>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Pilotage temps réel unifié : ventes en ligne MoneyFusion, distribution physique, retraits vendeurs et parc MikroTik.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-xl border border-slate-200 bg-white p-1 text-xs font-semibold">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                onClick={() => setPeriod(opt.value)}
                className={`px-2.5 py-1 rounded-lg transition-all ${
                  period === opt.value
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={fetchDashboardData}
            disabled={loading}
            className="text-xs"
          >
            <RefreshIcon className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </Button>

          <Link to="/admin/batches">
            <Button size="sm" className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold text-xs">
              <AddIcon className="w-3.5 h-3.5 mr-1" />
              Nouveau Lot
            </Button>
          </Link>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <WarningIcon className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{error}</span>
          </div>
          <Button size="sm" variant="outline" onClick={fetchDashboardData}>
            Réessayer
          </Button>
        </div>
      )}

      {/* Rangée 1 : KPI Financiers & Volume Unifiés (En ligne + Physique) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Carte 1 : Revenu Global Encaissé (En ligne + Physique) */}
        <div className="bg-slate-950 text-white p-5 rounded-2xl shadow-sm border border-slate-900 flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Revenu Encaissé Total
            </span>
            <div className="w-8 h-8 rounded-lg bg-slate-800 text-yellow-400 flex items-center justify-center">
              <FinanceIcon className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl font-black tracking-tight text-yellow-400">
              {loading ? (
                <span className="text-slate-600 text-lg">Chargement...</span>
              ) : (
                `${totalCombinedRevenueXOF.toLocaleString('fr-FR')} FCFA`
              )}
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-400 mt-2 pt-2 border-t border-slate-800">
              <span>En ligne : {onlineRevenueXOF.toLocaleString('fr-FR')} F</span>
              <span>Physique : {physicalCollectedXOF.toLocaleString('fr-FR')} F</span>
            </div>
          </div>
        </div>

        {/* Carte 2 : Ventes en Ligne & Paiements MoneyFusion */}
        <Card className="p-5 bg-white border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Ventes en Ligne (MoneyFusion)
            </span>
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <CreditCard className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl font-black tracking-tight text-emerald-700">
              {loading ? (
                <span className="text-slate-400 text-lg">...</span>
              ) : (
                `${onlineRevenueXOF.toLocaleString('fr-FR')} FCFA`
              )}
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-500 mt-2 pt-2 border-t border-slate-100">
              <span>{overview?.onlineCommerce?.onlineSalesCount ?? 0} vente(s) • {overview?.onlineCommerce?.confirmedPaymentsCount ?? 0} payé(s)</span>
              <Link to="/admin/sales" className="text-emerald-700 font-semibold hover:underline">
                Détails →
              </Link>
            </div>
          </div>
        </Card>

        {/* Carte 3 : Parc Routeurs MikroTik */}
        <Card className="p-5 bg-white border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Parc MikroTik & Réseau
            </span>
            <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <Wifi className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl font-black tracking-tight text-slate-900">
              {loading ? (
                <span className="text-slate-400 text-lg">...</span>
              ) : (
                <>
                  <span className="text-emerald-600">{overview?.network?.onlineRouters ?? 0}</span>
                  <span className="text-base text-slate-400 font-normal">
                    {' '}/ {overview?.network?.totalRouters ?? 0} en ligne
                  </span>
                </>
              )}
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-500 mt-2 pt-2 border-t border-slate-100">
              <span>
                {overview?.network?.offlineOrUnreachableRouters ?? 0} hors ligne • {overview?.network?.openIncidentsCount ?? 0} incident(s)
              </span>
              <Link to="/admin/routers" className="text-blue-700 font-semibold hover:underline">
                Superviser →
              </Link>
            </div>
          </div>
        </Card>

        {/* Carte 4 : Retraits & Commissions en attente */}
        <Card className="p-5 bg-white border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Retraits & Commissions
            </span>
            <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
              <Wallet className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl font-black tracking-tight text-slate-900">
              {loading ? (
                <span className="text-slate-400 text-lg">...</span>
              ) : (
                `${(overview?.withdrawals?.pendingAmountXOF || 0).toLocaleString('fr-FR')} FCFA`
              )}
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-500 mt-2 pt-2 border-t border-slate-100">
              <span>
                {overview?.withdrawals?.pendingCount ?? 0} retrait(s) en attente
              </span>
              <Link to="/admin/commissions" className="text-amber-700 font-semibold hover:underline">
                Traiter →
              </Link>
            </div>
          </div>
        </Card>
      </div>

      {/* Rangée 2 : Indicateurs Opérationnels Complémentaires */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Link to="/admin/tickets" className="p-4 rounded-xl border border-slate-200 bg-white hover:border-yellow-400 transition-all shadow-sm group">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span className="font-semibold">Tickets Disponibles</span>
            <TicketIcon className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-xl font-bold text-slate-900">
            {(overview?.tickets?.available ?? 0).toLocaleString('fr-FR')}{' '}
            <span className="text-xs text-slate-400 font-normal">
              / {(overview?.tickets?.totalGenerated ?? 0).toLocaleString('fr-FR')}
            </span>
          </div>
          <span className="text-[11px] text-yellow-600 font-medium">Gérer les tickets →</span>
        </Link>

        <Link to="/admin/batches" className="p-4 rounded-xl border border-slate-200 bg-white hover:border-yellow-400 transition-all shadow-sm group">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span className="font-semibold">Lots en Activité</span>
            <BatchIcon className="w-4 h-4 text-slate-400 group-hover:text-yellow-600" />
          </div>
          <div className="text-xl font-bold text-slate-900">
            {activeBatchesCount}{' '}
            <span className="text-xs text-slate-400 font-normal">/ {overview?.batches?.total || 0}</span>
          </div>
          <span className="text-[11px] text-slate-500 font-medium">
            Créances : {(overview?.financials?.totalDueAmountXOF || 0).toLocaleString('fr-FR')} F
          </span>
        </Link>

        <Link to="/admin/vendors" className="p-4 rounded-xl border border-slate-200 bg-white hover:border-yellow-400 transition-all shadow-sm group">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span className="font-semibold">Vendeurs & POS</span>
            <VendorIcon className="w-4 h-4 text-slate-400 group-hover:text-yellow-600" />
          </div>
          <div className="text-xl font-bold text-slate-900">
            {activeVendorsCount}{' '}
            <span className="text-xs text-slate-400 font-normal">vendeurs • {activePosCount} POS</span>
          </div>
          <span className="text-[11px] text-slate-500 font-medium">Équipe & portefeuilles →</span>
        </Link>

        <Link to="/admin/discrepancies" className="p-4 rounded-xl border border-slate-200 bg-white hover:border-yellow-400 transition-all shadow-sm group">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span className="font-semibold">Litiges / Écarts</span>
            <WarningIcon className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-xl font-bold text-slate-900">
            {overview?.alerts?.pendingDiscrepanciesCount ?? overview?.discrepancies?.pendingCount ?? 0}{' '}
            <span className="text-xs text-slate-400 font-normal">en attente</span>
          </div>
          <span className="text-[11px] text-amber-600 font-medium">
            {overview?.alerts?.batchesWithAnomaliesCount ?? 0} anomalie(s) lot →
          </span>
        </Link>
      </div>

      {/* Rangée 3 : Activité Récente Réelle (Ventes / Paiements / Audit) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="p-4 bg-white border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-slate-100">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <ReceiptText className="w-3.5 h-3.5 text-yellow-600" />
              Dernières Ventes
            </h3>
            <Link to="/admin/sales" className="text-[11px] font-semibold text-yellow-600 hover:underline">
              Tout voir
            </Link>
          </div>
          {!overview?.recentActivity?.recentSales?.length ? (
            <p className="text-xs text-slate-400 py-4 text-center">Aucune vente enregistrée.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {overview.recentActivity.recentSales.map((s) => (
                <div key={s.id} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono font-bold text-slate-800 truncate">{s.saleNumber}</div>
                    <div className="text-[10px] text-slate-400">
                      {s.saleType === 'online_direct' ? 'En ligne' : 'Point de vente'} •{' '}
                      {new Date(s.createdAt).toLocaleString('fr-FR')}
                    </div>
                  </div>
                  <span className="font-bold text-emerald-700 shrink-0">
                    {s.grossAmountXOF.toLocaleString('fr-FR')} F
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-4 bg-white border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-slate-100">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <CreditCard className="w-3.5 h-3.5 text-emerald-600" />
              Derniers Paiements
            </h3>
            <Link to="/admin/sales" className="text-[11px] font-semibold text-yellow-600 hover:underline">
              Transactions
            </Link>
          </div>
          {!overview?.recentActivity?.recentPayments?.length ? (
            <p className="text-xs text-slate-400 py-4 text-center">Aucun paiement enregistré.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {overview.recentActivity.recentPayments.map((p) => (
                <div key={p.id} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono font-semibold text-slate-800 truncate">
                      {p.paymentReference}
                    </div>
                    <div className="text-[10px] text-slate-400 uppercase">
                      {p.provider} • {new Date(p.createdAt).toLocaleString('fr-FR')}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-bold text-slate-900">
                      {p.amountXOF.toLocaleString('fr-FR')} F
                    </div>
                    <Badge
                      variant={
                        p.status === 'confirmed'
                          ? 'success'
                          : p.status === 'failed'
                            ? 'error'
                            : 'warning'
                      }
                      size="sm"
                    >
                      {p.status}
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-4 bg-white border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-slate-100">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-blue-600" />
              Journal d&apos;Audit Récent
            </h3>
            <Link to="/admin/audit-logs" className="text-[11px] font-semibold text-yellow-600 hover:underline">
              Journal complet
            </Link>
          </div>
          {!overview?.recentActivity?.recentAuditLogs?.length ? (
            <p className="text-xs text-slate-400 py-4 text-center">Aucun événement d&apos;audit.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {overview.recentActivity.recentAuditLogs.slice(0, 5).map((l) => (
                <div key={l.id} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono font-semibold text-slate-800 truncate">{l.action}</div>
                    <div className="text-[10px] text-slate-400 truncate">
                      {l.actorRole} • {l.targetEntity}
                    </div>
                  </div>
                  <span className="text-[10px] font-mono text-slate-400 shrink-0">
                    {new Date(l.createdAt).toLocaleTimeString('fr-FR')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Rangée 4 : Activité Récente des Lots Physiques & Raccourcis */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <Card className="p-5 bg-white border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Derniers Lots Générés & Distribués</h3>
                <p className="text-xs text-slate-500 mt-0.5">Suivi de la consommation des coupons physiques</p>
              </div>
              <Link to="/admin/batches" className="text-xs font-semibold text-yellow-600 hover:text-yellow-700 flex items-center gap-1">
                Tous les lots <ArrowRightIcon className="w-3.5 h-3.5" />
              </Link>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 uppercase font-semibold">
                  <tr>
                    <th className="py-2.5 px-3">Numéro Lot</th>
                    <th className="py-2.5 px-3">Point de Vente</th>
                    <th className="py-2.5 px-3">Forfait</th>
                    <th className="py-2.5 px-3">Tickets</th>
                    <th className="py-2.5 px-3">Statut</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="text-center py-8 text-slate-400">
                        Chargement des lots récents...
                      </td>
                    </tr>
                  ) : recentBatches.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="text-center py-8 text-slate-400">
                        Aucun lot créé pour le moment.
                        <div className="mt-2">
                          <Link to="/admin/batches">
                            <Button size="sm" variant="outline">Créer votre premier lot</Button>
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    recentBatches.map((b) => (
                      <tr key={b.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="py-2.5 px-3 font-mono font-bold text-slate-900">
                          {b.batchNumber}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 font-medium">
                          {b.pointOfSaleName || b.pointOfSaleId}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">
                          {b.planName || 'Forfait standard'}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="font-semibold text-slate-800">{b.quantity}</span> tickets
                          <div className="text-[10px] text-slate-400 font-mono">
                            {b.totalNominalValueXOF} FCFA
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <Badge
                            variant={
                              b.status === 'in_circulation' || b.status === 'generated'
                                ? 'success'
                                : b.status === 'closed' || b.status === 'settled'
                                ? 'outline'
                                : 'yellow'
                            }
                            size="sm"
                          >
                            {b.status}
                          </Badge>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <Link to={`/admin/tickets?batchId=${b.id}`}>
                            <button className="text-[11px] font-semibold text-yellow-600 hover:text-yellow-700 underline">
                              Voir tickets
                            </button>
                          </Link>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>

        {/* Panneau d'Actions & Accès Direct aux Modules */}
        <div className="space-y-4">
          <Card className="p-5 bg-white border border-slate-200 shadow-sm">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Raccourcis de Gestion Rapide</h3>
            <div className="space-y-2">
              <Link
                to="/admin/sales"
                className="flex items-center justify-between p-3 rounded-xl border border-slate-100 bg-slate-50/70 hover:bg-yellow-50/60 hover:border-yellow-200 transition-all text-xs font-semibold text-slate-800"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-yellow-400 text-slate-950 flex items-center justify-center">
                    <ReceiptText className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="block font-bold">Ventes & Transactions</span>
                    <span className="text-[11px] text-slate-500 font-normal">Paiements MoneyFusion & anomalies</span>
                  </div>
                </div>
                <ArrowRightIcon className="w-4 h-4 text-slate-400" />
              </Link>

              <Link
                to="/admin/customers"
                className="flex items-center justify-between p-3 rounded-xl border border-slate-100 bg-slate-50/70 hover:bg-yellow-50/60 hover:border-yellow-200 transition-all text-xs font-semibold text-slate-800"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center">
                    <Users className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="block font-bold">Base Clients & Support</span>
                    <span className="text-[11px] text-slate-500 font-normal">Historique commandes & tickets</span>
                  </div>
                </div>
                <ArrowRightIcon className="w-4 h-4 text-slate-400" />
              </Link>

              <Link
                to="/admin/walled-garden"
                className="flex items-center justify-between p-3 rounded-xl border border-slate-100 bg-slate-50/70 hover:bg-yellow-50/60 hover:border-yellow-200 transition-all text-xs font-semibold text-slate-800"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
                    <ShieldCheck className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="block font-bold">Wallet Garden Automatique</span>
                    <span className="text-[11px] text-slate-500 font-normal">Synchronisation MikroTik via mTLS</span>
                  </div>
                </div>
                <ArrowRightIcon className="w-4 h-4 text-slate-400" />
              </Link>

              <Link
                to="/admin/plans"
                className="flex items-center justify-between p-3 rounded-xl border border-slate-100 bg-slate-50/70 hover:bg-yellow-50/60 hover:border-yellow-200 transition-all text-xs font-semibold text-slate-800"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center">
                    <PlanIcon className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="block font-bold">Tarifs & Forfaits Hotspot</span>
                    <span className="text-[11px] text-slate-500 font-normal">Durées, débits et prix en FCFA</span>
                  </div>
                </div>
                <ArrowRightIcon className="w-4 h-4 text-slate-400" />
              </Link>

              <Link
                to="/admin/routers"
                className="flex items-center justify-between p-3 rounded-xl border border-slate-100 bg-slate-50/70 hover:bg-yellow-50/60 hover:border-yellow-200 transition-all text-xs font-semibold text-slate-800"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center">
                    <RouterIcon className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="block font-bold">Parc Routeurs MikroTik</span>
                    <span className="text-[11px] text-slate-500 font-normal">Supervision live & sessions Hotspot</span>
                  </div>
                </div>
                <ArrowRightIcon className="w-4 h-4 text-slate-400" />
              </Link>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
export default AdminOverviewPage;
