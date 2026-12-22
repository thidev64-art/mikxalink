import React, { useCallback, useEffect, useState } from 'react';
import {
  ShoppingCart,
  CreditCard,
  AlertTriangle,
  RefreshCw,
  Search,
  Download,
  Eye,
  CheckCircle2,
  XCircle,
  Clock,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import { PageAlert } from '@/components/ui/PageAlert';
import { RefreshButton } from '@/components/ui/RefreshButton';
import {
  adminCommerceService,
  AdminSaleItem,
  AdminSalesResponse,
  AdminTransactionItem,
  AdminTransactionsResponse,
  exportRowsToCsv,
} from '@/services/adminCommerceService';
import { planService, PlanItem } from '@/services/planService';
import { routerService, RouterItem } from '@/services/routerService';
import { infrastructureService, WifiZoneItem } from '@/services/infrastructureService';

const formatXOF = (n?: number | null) => `${(n || 0).toLocaleString('fr-FR')} FCFA`;
const formatDate = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR') : '—');

export function AdminSalesTransactionsPage(): React.JSX.Element {
  const [activeTab, setActiveTab] = useState<'sales' | 'transactions'>('sales');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Référentiels pour filtres
  const [plans, setPlans] = useState<PlanItem[]>([]);
  const [routers, setRouters] = useState<RouterItem[]>([]);
  const [zones, setZones] = useState<WifiZoneItem[]>([]);

  // Données Ventes
  const [salesData, setSalesData] = useState<AdminSalesResponse | null>(null);
  const [salesSearch, setSalesSearch] = useState('');
  const [saleType, setSaleType] = useState('all');
  const [salePlanId, setSalePlanId] = useState('all');
  const [saleRouterId, setSaleRouterId] = useState('all');
  const [saleZoneId, setSaleZoneId] = useState('all');
  const [saleProvider, setSaleProvider] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [salesPage, setSalesPage] = useState(1);

  // Données Transactions
  const [txData, setTxData] = useState<AdminTransactionsResponse | null>(null);
  const [txSearch, setTxSearch] = useState('');
  const [txProvider, setTxProvider] = useState('all');
  const [txStatus, setTxStatus] = useState('all');
  const [txAnomalyOnly, setTxAnomalyOnly] = useState(false);
  const [txPage, setTxPage] = useState(1);

  // Modales Détail
  const [selectedSaleDetail, setSelectedSaleDetail] = useState<any | null>(null);
  const [selectedTxDetail, setSelectedTxDetail] = useState<any | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  useEffect(() => {
    Promise.all([
      planService.listPlans().catch(() => []),
      routerService.listRouters().catch(() => []),
      infrastructureService.listWifiZones().catch(() => []),
    ]).then(([p, r, z]) => {
      setPlans(p);
      setRouters(r);
      setZones(z);
    });
  }, []);

  const fetchSales = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminCommerceService.listSales({
        search: salesSearch || undefined,
        saleType,
        planId: salePlanId,
        routerId: saleRouterId,
        zoneId: saleZoneId,
        provider: saleProvider,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        page: salesPage,
        limit: 50,
      });
      setSalesData(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erreur lors du chargement des ventes.');
    } finally {
      setLoading(false);
    }
  }, [salesSearch, saleType, salePlanId, saleRouterId, saleZoneId, saleProvider, dateFrom, dateTo, salesPage]);

  const fetchTransactions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminCommerceService.listTransactions({
        search: txSearch || undefined,
        provider: txProvider,
        status: txStatus,
        anomalyOnly: txAnomalyOnly || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        page: txPage,
        limit: 50,
      });
      setTxData(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erreur lors du chargement des transactions.');
    } finally {
      setLoading(false);
    }
  }, [txSearch, txProvider, txStatus, txAnomalyOnly, dateFrom, dateTo, txPage]);

  useEffect(() => {
    if (activeTab === 'sales') {
      fetchSales();
    } else {
      fetchTransactions();
    }
  }, [activeTab, fetchSales, fetchTransactions]);

  const openSaleDetail = async (sale: AdminSaleItem) => {
    setDetailLoading(true);
    setSelectedSaleDetail({ loading: true, saleNumber: sale.saleNumber });
    try {
      const detail = await adminCommerceService.getSaleDetail(sale.id);
      setSelectedSaleDetail(detail);
    } catch (err: unknown) {
      setSelectedSaleDetail({
        error: err instanceof Error ? err.message : 'Impossible de charger le détail de la vente.',
      });
    } finally {
      setDetailLoading(false);
    }
  };

  const openTxDetail = async (tx: AdminTransactionItem) => {
    setDetailLoading(true);
    setSelectedTxDetail({ loading: true, ref: tx.paymentReference || tx.orderReference || tx.id });
    try {
      const detail = await adminCommerceService.getTransactionDetail(tx.id);
      setSelectedTxDetail(detail);
    } catch (err: unknown) {
      setSelectedTxDetail({
        error: err instanceof Error ? err.message : 'Impossible de charger le détail de la transaction.',
      });
    } finally {
      setDetailLoading(false);
    }
  };

  const handleExportSalesCsv = () => {
    if (!salesData?.items.length) return;
    exportRowsToCsv(
      `tikwifi-ventes-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'N° Vente',
        'Date',
        'Canal',
        'Forfait',
        'Routeur',
        'Zone',
        'Client / Tél',
        'Prestataire',
        'Réf. Commande',
        'Code Ticket',
        'Brut (FCFA)',
        'Commission (FCFA)',
        'Frais client (FCFA)',
        'Frais MoneyFusion (FCFA)',
        'Net (FCFA)',
      ],
      salesData.items.map((s) => [
        s.saleNumber,
        formatDate(s.createdAt),
        s.originChannel,
        s.planName,
        s.routerName,
        s.zoneName,
        s.buyerPhone,
        s.paymentProvider,
        s.orderReference,
        s.ticketCode,
        s.grossAmountXOF,
        s.commissionAmountXOF,
        s.customerFeeXOF ?? 0,
        s.providerFeeXOF ?? 0,
        s.netAmountXOF,
      ])
    );
  };

  const handleExportTxCsv = () => {
    if (!txData?.items.length) return;
    exportRowsToCsv(
      `tikwifi-transactions-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Date',
        'Réf. Paiement',
        'Réf. Commande',
        'Prestataire',
        'Token Prestataire',
        'Statut Paiement',
        'Statut Commande',
        'Montant (FCFA)',
        'Téléphone',
        'Forfait',
        'Ticket',
        'Anomalies',
      ],
      txData.items.map((t) => [
        formatDate(t.createdAt),
        t.paymentReference,
        t.orderReference,
        t.provider,
        t.providerTransactionId,
        t.paymentStatus,
        t.orderStatus,
        t.amountXOF,
        t.payerPhone,
        t.planName,
        t.ticketCode,
        t.anomalies.map((a) => a.message).join(' | '),
      ])
    );
  };

  return (
    <div className="space-y-6" data-testid="admin-sales-transactions-page">
      {/* En-tête */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-3 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-brand-cobalt text-white shadow-2xs flex items-center justify-center">
              <ShoppingCart className="w-5 h-5" />
            </span>
            <span>Ventes &amp; Transactions</span>
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Historique réel des ventes (MoneyFusion, portail captif &amp; lots physiques), rapprochement
            paiement ↔ ticket et détection automatique d&apos;anomalies.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={activeTab === 'sales' ? handleExportSalesCsv : handleExportTxCsv}
            disabled={activeTab === 'sales' ? !salesData?.items.length : !txData?.items.length}
            leftIcon={<Download className="w-3.5 h-3.5" />}
          >
            Export CSV
          </Button>
          <RefreshButton
            onClick={activeTab === 'sales' ? fetchSales : fetchTransactions}
            loading={loading}
          />
        </div>
      </div>

      {/* Onglets */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('sales')}
          data-testid="tab-sales"
          className={`px-4 py-2 rounded-full text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-1.5 ${
            activeTab === 'sales'
              ? 'bg-brand-navy text-white shadow-navy'
              : 'bg-white text-ink-secondary border border-surface-border hover:bg-surface-subtle'
          }`}
        >
          <ShoppingCart className="w-3.5 h-3.5" />
          <span>Ventes ({salesData?.summary.totalCount ?? '…'})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('transactions')}
          data-testid="tab-transactions"
          className={`px-4 py-2 rounded-full text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-1.5 ${
            activeTab === 'transactions'
              ? 'bg-brand-navy text-white shadow-navy'
              : 'bg-white text-ink-secondary border border-surface-border hover:bg-surface-subtle'
          }`}
        >
          <CreditCard className="w-3.5 h-3.5" />
          <span>Transactions &amp; Paiements ({txData?.summary.totalCount ?? '…'})</span>
          {(txData?.summary.anomaliesCount ?? 0) > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-rose-500 text-white font-black">
              {txData?.summary.anomaliesCount}
            </span>
          )}
        </button>
      </div>

      {error && (
        <PageAlert
          variant="error"
          message={error}
          onRetry={activeTab === 'sales' ? fetchSales : fetchTransactions}
          retrying={loading}
          onClose={() => setError(null)}
        />
      )}

      {/* ==================== ONGLET VENTES ==================== */}
      {activeTab === 'sales' && (
        <div key="tab-sales" className="space-y-4 animate-tab-enter">
          {/* KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="hero-cobalt-card p-5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Chiffre d&apos;affaires brut
              </span>
              <div className="text-2xl font-black text-[#FFC247] mt-1">
                {formatXOF(salesData?.summary.grossAmountXOF)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                {salesData?.summary.totalCount ?? 0} vente(s) • Panier moyen{' '}
                {formatXOF(salesData?.summary.averageBasketXOF)}
              </div>
            </div>

            <Card className="p-4">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Revenu net (après commissions et frais)
              </span>
              <div className="text-2xl font-black text-emerald-700 mt-1">
                {formatXOF(salesData?.summary.netAmountXOF)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Commissions : {formatXOF(salesData?.summary.commissionAmountXOF)}
              </div>
              {(salesData?.summary.providerFeesXOF ?? 0) > 0 && (
                <div className="text-[11px] text-slate-500" data-testid="sales-fees-summary">
                  Frais MoneyFusion : −{formatXOF(salesData?.summary.providerFeesXOF)} • payés par
                  les clients : +{formatXOF(salesData?.summary.customerFeesXOF)}
                </div>
              )}
            </Card>

            <Card className="p-4">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Ventes en ligne (MoneyFusion)
              </span>
              <div className="text-2xl font-black text-slate-900 mt-1">
                {formatXOF(salesData?.summary.onlineRevenueXOF)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {salesData?.summary.onlineCount ?? 0} ticket(s) vendus en ligne
              </div>
            </Card>

            <Card className="p-4">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Ventes points de vente / lots
              </span>
              <div className="text-2xl font-black text-slate-900 mt-1">
                {formatXOF(salesData?.summary.physicalRevenueXOF)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {salesData?.summary.physicalCount ?? 0} vente(s) physique(s)
              </div>
            </Card>

            {(salesData?.summary.mikhmonCount ?? 0) > 0 && (
              <Card className="p-4 border-amber-200 bg-amber-50/40" data-testid="sales-mikhmon-card">
                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
                  Tickets Mikhmon sans vendeur
                </span>
                <div className="text-2xl font-black text-slate-900 mt-1">
                  {formatXOF(salesData?.summary.mikhmonRevenueXOF)}
                </div>
                <div className="text-[11px] text-amber-800 mt-1">
                  {salesData?.summary.mikhmonCount ?? 0} ticket(s) utilisé(s) : argent suivi dans aucune caisse.
                  Remettez les tickets restants à leur vendeur (Lots de tickets → Tickets Mikhmon).
                </div>
              </Card>
            )}
          </div>

          {/* Filtres Ventes */}
          <Card className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <Input
              placeholder="Rechercher N° vente, code ticket, CMD, tél..."
              value={salesSearch}
              onChange={(e) => {
                setSalesSearch(e.target.value);
                setSalesPage(1);
              }}
              leftIcon={<Search className="w-4 h-4" />}
            />
            <select
              value={saleType}
              onChange={(e) => {
                setSaleType(e.target.value);
                setSalesPage(1);
              }}
              className="h-10 px-3 rounded-xl border border-slate-200 text-xs bg-white"
            >
              <option value="all">Tous les canaux</option>
              <option value="online_direct">Vente en ligne / Portail captif</option>
              <option value="vendor_batch_cash">Point de vente / Vendeur</option>
              <option value="mikhmon_unassigned">Tickets Mikhmon sans vendeur</option>
            </select>
            <select
              value={salePlanId}
              onChange={(e) => {
                setSalePlanId(e.target.value);
                setSalesPage(1);
              }}
              className="h-10 px-3 rounded-xl border border-slate-200 text-xs bg-white"
            >
              <option value="all">Tous les forfaits</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.priceAmountXOF} FCFA)
                </option>
              ))}
            </select>
            <select
              value={saleRouterId}
              onChange={(e) => {
                setSaleRouterId(e.target.value);
                setSalesPage(1);
              }}
              className="h-10 px-3 rounded-xl border border-slate-200 text-xs bg-white"
            >
              <option value="all">Tous les routeurs</option>
              {routers.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <select
              value={saleZoneId}
              onChange={(e) => {
                setSaleZoneId(e.target.value);
                setSalesPage(1);
              }}
              className="h-10 px-3 rounded-xl border border-slate-200 text-xs bg-white"
            >
              <option value="all">Toutes les zones</option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
            <select
              value={saleProvider}
              onChange={(e) => {
                setSaleProvider(e.target.value);
                setSalesPage(1);
              }}
              className="h-10 px-3 rounded-xl border border-slate-200 text-xs bg-white"
            >
              <option value="all">Tous les moyens de paiement</option>
              <option value="moneyfusion">MoneyFusion</option>
              <option value="cash">Espèces</option>
              <option value="simulator">Simulateur (test)</option>
            </select>
            <Input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setSalesPage(1);
              }}
            />
            <Input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setSalesPage(1);
              }}
            />
          </Card>

          {/* Table des ventes */}
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-600">
                <thead className="bg-slate-50 uppercase text-[11px] text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3">Vente / Date</th>
                    <th className="px-4 py-3">Origine</th>
                    <th className="px-4 py-3">Forfait &amp; Routeur</th>
                    <th className="px-4 py-3">Ticket / Client</th>
                    <th className="px-4 py-3 text-right">Brut / Net</th>
                    <th className="px-4 py-3 text-right">Détail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">
                        <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-amber-500" />
                        Chargement des ventes réelles...
                      </td>
                    </tr>
                  ) : !salesData?.items.length ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">
                        Aucune vente enregistrée pour ces critères.
                      </td>
                    </tr>
                  ) : (
                    salesData.items.map((sale) => (
                      <tr key={sale.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <div className="font-mono font-bold text-slate-900">{sale.saleNumber}</div>
                          <div className="text-[11px] text-slate-400">{formatDate(sale.createdAt)}</div>
                        </td>
                        <td className="px-4 py-3 space-y-1">
                          <Badge
                            variant={sale.saleType === 'online_direct' ? 'yellow' : 'default'}
                            size="sm"
                          >
                            {sale.originChannel === 'portail_captif'
                              ? 'Portail captif'
                              : sale.originChannel === 'vente_en_ligne'
                                ? 'En ligne'
                                : sale.originChannel === 'mikhmon'
                                  ? 'Mikhmon (sans vendeur)'
                                  : 'Point de vente'}
                          </Badge>
                          <div className="text-[11px] text-slate-500 uppercase">
                            {sale.paymentProvider || '—'}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">{sale.planName || '—'}</div>
                          <div className="text-[11px] text-slate-500">
                            {[sale.routerName, sale.zoneName].filter(Boolean).join(' • ') || '—'}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-mono font-bold text-slate-900">
                            {sale.ticketCode || '—'}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {sale.buyerPhone || sale.vendorName || sale.routerComment || '—'}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="font-extrabold text-slate-900">
                            {formatXOF(sale.grossAmountXOF)}
                          </div>
                          {(sale.providerFeeXOF ?? 0) > 0 && (
                            <div className="text-[11px] text-slate-500">
                              {(sale.customerFeeXOF ?? 0) > 0 && <>+{formatXOF(sale.customerFeeXOF)} frais client • </>}
                              −{formatXOF(sale.providerFeeXOF)} MoneyFusion
                              {sale.providerFeeEstimated ? ' (estimé)' : ''}
                            </div>
                          )}
                          <div className="text-[11px] text-emerald-700">
                            Net : {formatXOF(sale.netAmountXOF)}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {sale.saleType === 'mikhmon_unassigned' ? (
                            <span className="text-[11px] text-slate-400">Pas de fiche de vente</span>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openSaleDetail(sale)}
                              leftIcon={<Eye className="w-3.5 h-3.5" />}
                            >
                              Inspecter
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {salesData && salesData.totalPages > 1 && (
              <div className="p-3 border-t border-slate-100 flex items-center justify-between text-xs">
                <span>
                  Page {salesData.page} / {salesData.totalPages} ({salesData.total} ventes)
                </span>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={salesPage <= 1}
                    onClick={() => setSalesPage((p) => p - 1)}
                  >
                    Précédent
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={salesPage >= salesData.totalPages}
                    onClick={() => setSalesPage((p) => p + 1)}
                  >
                    Suivant
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ==================== ONGLET TRANSACTIONS ==================== */}
      {activeTab === 'transactions' && (
        <div key="tab-transactions" className="space-y-4 animate-tab-enter">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="p-4">
              <span className="text-[11px] font-bold uppercase text-slate-500">Confirmées</span>
              <div className="text-2xl font-black text-emerald-700 mt-1">
                {txData?.summary.confirmedCount ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {formatXOF(txData?.summary.confirmedAmountXOF)}
              </div>
            </Card>
            <Card className="p-4">
              <span className="text-[11px] font-bold uppercase text-slate-500">En attente</span>
              <div className="text-2xl font-black text-amber-600 mt-1">
                {txData?.summary.pendingCount ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Sessions non finalisées</div>
            </Card>
            <Card className="p-4">
              <span className="text-[11px] font-bold uppercase text-slate-500">
                Échouées / Expirées
              </span>
              <div className="text-2xl font-black text-slate-700 mt-1">
                {txData?.summary.failedOrCancelledCount ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Annulées ou abandonnées</div>
            </Card>
            <Card
              className={`p-4 ${
                (txData?.summary.anomaliesCount ?? 0) > 0
                  ? 'border-rose-300 bg-rose-50/60'
                  : 'border-emerald-200 bg-emerald-50/40'
              }`}
            >
              <span className="text-[11px] font-bold uppercase text-slate-600">
                Anomalies rapprochement
              </span>
              <div
                className={`text-2xl font-black mt-1 ${
                  (txData?.summary.anomaliesCount ?? 0) > 0 ? 'text-rose-700' : 'text-emerald-700'
                }`}
              >
                {txData?.summary.anomaliesCount ?? 0}
              </div>
              <div className="text-[11px] text-slate-600 mt-1">
                Paiement ↔ Commande ↔ Ticket
              </div>
            </Card>
          </div>

          {/* Filtres Transactions */}
          <Card className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-center">
            <Input
              placeholder="Réf. PAY, CMD, token MoneyFusion, tél..."
              value={txSearch}
              onChange={(e) => {
                setTxSearch(e.target.value);
                setTxPage(1);
              }}
              leftIcon={<Search className="w-4 h-4" />}
            />
            <select
              value={txProvider}
              onChange={(e) => {
                setTxProvider(e.target.value);
                setTxPage(1);
              }}
              className="h-10 px-3 rounded-xl border border-slate-200 text-xs bg-white"
            >
              <option value="all">Tous prestataires</option>
              <option value="moneyfusion">MoneyFusion</option>
              <option value="simulator">Simulateur</option>
              <option value="cash">Espèces</option>
              <option value="uninitiated">Non initié (commande seule)</option>
            </select>
            <select
              value={txStatus}
              onChange={(e) => {
                setTxStatus(e.target.value);
                setTxPage(1);
              }}
              className="h-10 px-3 rounded-xl border border-slate-200 text-xs bg-white"
            >
              <option value="all">Tous statuts</option>
              <option value="confirmed">Confirmé</option>
              <option value="pending">En attente</option>
              <option value="failed">Échoué</option>
              <option value="cancelled">Annulé</option>
              <option value="expired">Expiré</option>
            </select>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer px-2">
              <input
                type="checkbox"
                checked={txAnomalyOnly}
                onChange={(e) => {
                  setTxAnomalyOnly(e.target.checked);
                  setTxPage(1);
                }}
                className="rounded border-slate-300"
              />
              <span>Anomalies uniquement</span>
            </label>
            <div className="flex gap-2">
              <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
            </div>
          </Card>

          {/* Table Transactions */}
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-600">
                <thead className="bg-slate-50 uppercase text-[11px] text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3">Références &amp; Date</th>
                    <th className="px-4 py-3">Prestataire / Token</th>
                    <th className="px-4 py-3">Statut</th>
                    <th className="px-4 py-3">Traçabilité Ticket</th>
                    <th className="px-4 py-3 text-right">Montant</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">
                        <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-amber-500" />
                        Chargement des transactions...
                      </td>
                    </tr>
                  ) : !txData?.items.length ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">
                        Aucune transaction trouvée.
                      </td>
                    </tr>
                  ) : (
                    txData.items.map((tx) => (
                      <tr
                        key={tx.id}
                        className={`hover:bg-slate-50/70 ${tx.hasAnomaly ? 'bg-rose-50/40' : ''}`}
                      >
                        <td className="px-4 py-3">
                          <div className="font-mono font-bold text-slate-900">
                            {tx.orderReference || tx.paymentReference || tx.id}
                          </div>
                          {tx.paymentReference && tx.orderReference && (
                            <div className="font-mono text-[10px] text-slate-400">
                              {tx.paymentReference}
                            </div>
                          )}
                          <div className="text-[11px] text-slate-400">{formatDate(tx.createdAt)}</div>
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-semibold uppercase text-slate-800">{tx.provider}</span>
                          {tx.providerTransactionId && (
                            <div className="font-mono text-[10px] text-slate-500 truncate max-w-[160px]">
                              {tx.providerTransactionId}
                            </div>
                          )}
                          <div className="text-[11px] text-slate-500">{tx.payerPhone || '—'}</div>
                        </td>
                        <td className="px-4 py-3 space-y-1">
                          <Badge
                            variant={
                              tx.paymentStatus === 'confirmed'
                                ? 'success'
                                : tx.paymentStatus === 'pending'
                                  ? 'warning'
                                  : 'error'
                            }
                            size="sm"
                          >
                            {tx.paymentStatus}
                          </Badge>
                          {tx.orderStatus && (
                            <div className="text-[10px] text-slate-500">
                              Cmd : <span className="font-semibold">{tx.orderStatus}</span>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {tx.ticketCode ? (
                            <div className="font-mono font-bold text-slate-900">{tx.ticketCode}</div>
                          ) : (
                            <span className="text-slate-400">Aucun ticket</span>
                          )}
                          {tx.hasAnomaly && (
                            <div className="mt-1 space-y-0.5">
                              {tx.anomalies.map((a, idx) => (
                                <div
                                  key={idx}
                                  className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-700 bg-rose-100 px-1.5 py-0.5 rounded"
                                >
                                  <AlertTriangle className="w-3 h-3 shrink-0" />
                                  <span>{a.message}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-extrabold text-slate-900">
                          {formatXOF(tx.amountXOF)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openTxDetail(tx)}
                            leftIcon={<Eye className="w-3.5 h-3.5" />}
                          >
                            Détail
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* Modale Détail Vente */}
      <Modal
        isOpen={Boolean(selectedSaleDetail)}
        onClose={() => setSelectedSaleDetail(null)}
        title={`Détail de la vente ${selectedSaleDetail?.sale?.saleNumber || selectedSaleDetail?.saleNumber || ''}`}
      >
        {detailLoading || selectedSaleDetail?.loading ? (
          <div className="py-8 text-center text-xs text-slate-500">Chargement de la traçabilité...</div>
        ) : selectedSaleDetail?.error ? (
          <div className="p-4 text-xs text-rose-700">{selectedSaleDetail.error}</div>
        ) : selectedSaleDetail ? (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <div>
                <span className="text-slate-400 block">Montant brut</span>
                <strong className="text-slate-900">{formatXOF(selectedSaleDetail.sale?.nominalAmountXOF)}</strong>
              </div>
              <div>
                <span className="text-slate-400 block">Montant net</span>
                <strong className="text-emerald-700">{formatXOF(selectedSaleDetail.sale?.netAmountXOF)}</strong>
              </div>
              <div>
                <span className="text-slate-400 block">Commande</span>
                <strong className="font-mono">{selectedSaleDetail.order?.orderReference || '—'}</strong>
              </div>
              <div>
                <span className="text-slate-400 block">Ticket associé</span>
                <strong className="font-mono">{selectedSaleDetail.ticket?.code || '—'}</strong>
              </div>
              <div>
                <span className="text-slate-400 block">Prestataire paiement</span>
                <strong className="uppercase">{selectedSaleDetail.payment?.provider || '—'}</strong>
              </div>
              <div>
                <span className="text-slate-400 block">Token transaction</span>
                <strong className="font-mono break-all">
                  {selectedSaleDetail.payment?.providerTransactionId || '—'}
                </strong>
              </div>
            </div>

            {Array.isArray(selectedSaleDetail.auditTrail) && selectedSaleDetail.auditTrail.length > 0 && (
              <div className="space-y-2">
                <h3 className="font-bold text-slate-800">Journal d&apos;audit de la commande</h3>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {selectedSaleDetail.auditTrail.map((log: any) => (
                    <div key={log.id} className="p-2 rounded-lg bg-slate-50 border border-slate-100 flex justify-between">
                      <span className="font-mono font-semibold text-slate-800">{log.action}</span>
                      <span className="text-slate-400">{formatDate(log.timestamp)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      {/* Modale Détail Transaction */}
      <Modal
        isOpen={Boolean(selectedTxDetail)}
        onClose={() => setSelectedTxDetail(null)}
        title={`Traçabilité Transaction ${selectedTxDetail?.order?.orderReference || selectedTxDetail?.payment?.paymentReference || ''}`}
      >
        {detailLoading || selectedTxDetail?.loading ? (
          <div className="py-8 text-center text-xs text-slate-500">Chargement...</div>
        ) : selectedTxDetail?.error ? (
          <div className="p-4 text-xs text-rose-700">{selectedTxDetail.error}</div>
        ) : selectedTxDetail ? (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <div>
                <span className="text-slate-400 block">Paiement</span>
                <strong className="font-mono">{selectedTxDetail.payment?.paymentReference || 'Non initié'}</strong>
              </div>
              <div>
                <span className="text-slate-400 block">Statut paiement</span>
                <strong>{selectedTxDetail.payment?.status || '—'}</strong>
              </div>
              <div>
                <span className="text-slate-400 block">Commande</span>
                <strong className="font-mono">{selectedTxDetail.order?.orderReference || '—'}</strong>
              </div>
              <div>
                <span className="text-slate-400 block">Statut commande</span>
                <strong>{selectedTxDetail.order?.status || '—'}</strong>
              </div>
              <div>
                <span className="text-slate-400 block">Vente</span>
                <strong className="font-mono">{selectedTxDetail.sale?.saleNumber || '—'}</strong>
              </div>
              <div>
                <span className="text-slate-400 block">Ticket MikroTik</span>
                <strong className="font-mono">
                  {selectedTxDetail.ticket
                    ? `${selectedTxDetail.ticket.code} (${selectedTxDetail.ticket.syncStatus})`
                    : '—'}
                </strong>
              </div>
            </div>

            {Array.isArray(selectedTxDetail.statusHistory) && selectedTxDetail.statusHistory.length > 0 && (
              <div className="space-y-2">
                <h3 className="font-bold text-slate-800">Historique des changements de statut</h3>
                <div className="space-y-1.5 max-h-56 overflow-y-auto">
                  {selectedTxDetail.statusHistory.map((ev: any) => (
                    <div key={ev.id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-100 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {ev.action.includes('confirm') || ev.action.includes('completed') ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        ) : ev.action.includes('fail') || ev.action.includes('reject') || ev.action.includes('cancel') ? (
                          <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                        ) : (
                          <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        )}
                        <span className="font-mono font-semibold text-slate-800">{ev.action}</span>
                      </div>
                      <span className="text-slate-400 shrink-0">{formatDate(ev.timestamp)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

export default AdminSalesTransactionsPage;
