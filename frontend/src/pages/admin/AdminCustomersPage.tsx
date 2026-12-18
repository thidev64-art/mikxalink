import React, { useCallback, useEffect, useState } from 'react';
import { Users, Search, RefreshCw, Eye, Phone, Ticket, Receipt } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { PageAlert } from '@/components/ui/PageAlert';
import { RefreshButton } from '@/components/ui/RefreshButton';
import {
  adminCommerceService,
  AdminCustomerItem,
  AdminCustomersResponse,
} from '@/services/adminCommerceService';

const formatXOF = (n?: number | null) => `${(n || 0).toLocaleString('fr-FR')} FCFA`;
const formatDate = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR') : '—');

export function AdminCustomersPage(): React.JSX.Element {
  const [data, setData] = useState<AdminCustomersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [selectedHistory, setSelectedHistory] = useState<any | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  const fetchCustomers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminCommerceService.listCustomers({
        search: search || undefined,
        page,
        limit: 50,
      });
      setData(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erreur lors du chargement des clients.');
    } finally {
      setLoading(false);
    }
  }, [search, page]);

  useEffect(() => {
    fetchCustomers();
  }, [fetchCustomers]);

  const handleOpenHistory = async (customer: AdminCustomerItem) => {
    setHistoryLoading(true);
    setSelectedHistory({ loading: true, phoneNumber: customer.phoneNumber });
    try {
      const detail = await adminCommerceService.getCustomerHistory(customer.phoneNumber);
      setSelectedHistory(detail);
    } catch (err: unknown) {
      setSelectedHistory({
        error: err instanceof Error ? err.message : "Impossible de charger l'historique client.",
      });
    } finally {
      setHistoryLoading(false);
    }
  };

  return (
    <div className="space-y-6" data-testid="admin-customers-page">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-3 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-brand-cobalt text-white shadow-2xs flex items-center justify-center">
              <Users className="w-5 h-5" />
            </span>
            <span>Clients Hotspot</span>
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Historique réel des acheteurs par numéro de téléphone (commandes, paiements et tickets délivrés,
            sans collecte de données personnelles superflues).
          </p>
        </div>

        <RefreshButton onClick={fetchCustomers} loading={loading} className="self-start sm:self-auto" />
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-4">
          <span className="text-[11px] font-bold uppercase text-slate-500">Clients identifiés</span>
          <div className="text-2xl font-black text-slate-900 mt-1">
            {data?.summary.totalCustomers ?? 0}
          </div>
        </Card>
        <Card className="p-4">
          <span className="text-[11px] font-bold uppercase text-slate-500">Clients payants</span>
          <div className="text-2xl font-black text-emerald-700 mt-1">
            {data?.summary.payingCustomers ?? 0}
          </div>
        </Card>
        <div className="hero-cobalt-card p-5">
          <span className="text-[11px] font-bold uppercase text-slate-400">Volume cumulé payé</span>
          <div className="text-2xl font-black text-[#FFC247] mt-1">
            {formatXOF(data?.summary.totalRevenueXOF)}
          </div>
        </div>
      </div>

      {/* Recherche */}
      <Card className="p-4">
        <Input
          placeholder="Rechercher par numéro de téléphone ou référence de commande (CMD-...)..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          leftIcon={<Search className="w-4 h-4" />}
        />
      </Card>

      {error && (
        <PageAlert
          variant="error"
          message={error}
          onRetry={fetchCustomers}
          retrying={loading}
          onClose={() => setError(null)}
        />
      )}

      {/* Tableau clients */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600">
            <thead className="bg-slate-50 uppercase text-[11px] text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Numéro client</th>
                <th className="px-4 py-3">Commandes</th>
                <th className="px-4 py-3">Tickets</th>
                <th className="px-4 py-3">Zones / Forfaits</th>
                <th className="px-4 py-3 text-right">Total payé</th>
                <th className="px-4 py-3 text-right">Dernière activité</th>
                <th className="px-4 py-3 text-right">Historique</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-amber-500" />
                    Chargement des clients...
                  </td>
                </tr>
              ) : !data?.items.length ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    Aucun client enregistré pour le moment.
                  </td>
                </tr>
              ) : (
                data.items.map((c) => (
                  <tr key={c.normalizedKey} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="inline-flex items-center gap-1.5 font-mono font-bold text-slate-900">
                        <Phone className="w-3.5 h-3.5 text-amber-600" />
                        <span>{c.phoneNumber}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-bold text-emerald-700">{c.paidOrdersCount} payée(s)</span>
                      <span className="text-slate-400"> / {c.ordersCount} total</span>
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900">{c.ticketsCount}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {c.zonesUsed.slice(0, 2).map((z) => (
                          <Badge key={z} variant="default" size="sm">
                            {z}
                          </Badge>
                        ))}
                        {c.plansUsed.slice(0, 2).map((p) => (
                          <Badge key={p} variant="yellow" size="sm">
                            {p}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-extrabold text-slate-900">
                      {formatXOF(c.totalSpentXOF)}
                      {(c.walletBalanceXOF ?? 0) > 0 && (
                        <span className="block text-[11px] font-semibold text-emerald-700">
                          solde {formatXOF(c.walletBalanceXOF)}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right text-slate-500">
                      {formatDate(c.lastActivityAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleOpenHistory(c)}
                        leftIcon={<Eye className="w-3.5 h-3.5" />}
                      >
                        Voir
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Modale Historique Client */}
      <Modal
        isOpen={Boolean(selectedHistory)}
        onClose={() => setSelectedHistory(null)}
        title={`Historique client — ${selectedHistory?.phoneNumber || ''}`}
      >
        {historyLoading || selectedHistory?.loading ? (
          <div className="py-8 text-center text-xs text-slate-500">Chargement...</div>
        ) : selectedHistory?.error ? (
          <div className="p-4 text-xs text-rose-700">{selectedHistory.error}</div>
        ) : selectedHistory ? (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-3 gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200 text-center">
              <div>
                <span className="text-slate-400 block">Commandes</span>
                <strong className="text-slate-900 text-sm">{selectedHistory.totals?.ordersCount ?? 0}</strong>
              </div>
              <div>
                <span className="text-slate-400 block">Tickets</span>
                <strong className="text-slate-900 text-sm">{selectedHistory.totals?.ticketsCount ?? 0}</strong>
              </div>
              <div>
                <span className="text-slate-400 block">Total payé</span>
                <strong className="text-emerald-700 text-sm">
                  {formatXOF(selectedHistory.totals?.totalSpentXOF)}
                </strong>
              </div>
            </div>

            {selectedHistory.wallet && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-emerald-900">
                    Solde : {formatXOF(selectedHistory.wallet.balanceXOF)}
                    {selectedHistory.wallet.locked && (
                      <span className="ml-2 text-rose-700">(bloqué : trop de codes faux)</span>
                    )}
                  </span>
                  <span className="text-emerald-900">
                    Code solde :{' '}
                    <strong className="font-mono text-sm tracking-widest">
                      {selectedHistory.wallet.pin ?? '—'}
                    </strong>
                  </span>
                </div>
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {(selectedHistory.wallet.movements || []).map((m: any, i: number) => (
                    <div key={i} className="flex items-center justify-between text-[11px] text-emerald-900">
                      <span>
                        {formatDate(m.createdAt)} — {m.description}
                      </span>
                      <strong className={m.type === 'credit' ? 'text-emerald-700' : 'text-rose-700'}>
                        {m.type === 'credit' ? '+' : '−'}
                        {formatXOF(m.amountXOF)}
                      </strong>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <h3 className="font-bold text-slate-800 flex items-center gap-1.5">
                <Ticket className="w-4 h-4 text-amber-600" />
                <span>Tickets délivrés ({selectedHistory.tickets?.length || 0})</span>
              </h3>
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {(selectedHistory.tickets || []).map((t: any) => (
                  <div
                    key={t.id}
                    className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between"
                  >
                    <div>
                      <span className="font-mono font-bold text-slate-900">{t.code}</span>
                      <span className="text-slate-500 ml-2">{t.planName}</span>
                    </div>
                    <Badge variant={t.syncStatus === 'synced' ? 'success' : 'warning'} size="sm">
                      {t.status} • {t.syncStatus}
                    </Badge>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="font-bold text-slate-800 flex items-center gap-1.5">
                <Receipt className="w-4 h-4 text-slate-600" />
                <span>Commandes ({selectedHistory.orders?.length || 0})</span>
              </h3>
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {(selectedHistory.orders || []).map((o: any) => (
                  <div
                    key={o.id}
                    className="p-2.5 rounded-lg bg-white border border-slate-200 flex items-center justify-between"
                  >
                    <div>
                      <span className="font-mono font-bold text-slate-900">{o.orderReference}</span>
                      <div className="text-[11px] text-slate-500">
                        {o.planName} • {formatDate(o.createdAt)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-bold text-slate-900">{formatXOF(o.amountXOF)}</div>
                      <Badge
                        variant={
                          o.status === 'completed' || o.status === 'paid'
                            ? 'success'
                            : o.status === 'payment_processing' || o.status === 'pending_payment'
                              ? 'warning'
                              : 'error'
                        }
                        size="sm"
                      >
                        {o.status}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

export default AdminCustomersPage;
