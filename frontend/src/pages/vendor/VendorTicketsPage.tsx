import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Copy,
  Check,
  Wifi,
  Clock,
  History,
  Info,
  Layers,
  Ban,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import {
  TicketIcon,
  RefreshIcon,
  SearchIcon,
  ViewIcon,
  WarningIcon,
} from '@/components/icons';
import {
  vendorService,
  VendorTicketItem,
  VendorTicketsSummary,
  VendorAttributionItem,
} from '@/services/vendorService';

function formatDurationMinutes(minutes: number): string {
  if (!minutes || minutes <= 0) return '—';
  if (minutes < 60) return `${minutes} min`;
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const remMin = minutes % 60;
  if (days > 0) return hours > 0 ? `${days}j ${hours}h` : `${days}j`;
  return remMin > 0 ? `${hours}h ${remMin}m` : `${hours}h`;
}

function formatConsumedSeconds(seconds?: number): string {
  if (!seconds || seconds <= 0) return '0 min';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function getTicketStatusDisplay(t: VendorTicketItem): {
  label: string;
  variant: 'default' | 'success' | 'warning' | 'error' | 'outline';
} {
  if (t.status === 'disabled') {
    return { label: 'Désactivé', variant: 'error' };
  }
  if (t.status === 'expired') {
    return { label: 'Expiré', variant: 'error' };
  }
  if (t.status === 'exhausted') {
    return { label: 'Épuisé', variant: 'outline' };
  }
  if (t.status === 'active' || t.status === 'sold' || t.firstLoginAt) {
    return t.isSessionActive
      ? { label: 'Utilisé • En ligne', variant: 'warning' }
      : { label: 'Utilisé / Consommé', variant: 'default' };
  }
  return { label: 'Disponible', variant: 'success' };
}

const VALID_FILTERS = new Set(['all', 'available', 'used', 'expired', 'disabled']);

export function VendorTicketsPage(): React.JSX.Element {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialStatusParam = (searchParams.get('status') || 'all').toLowerCase();
  const normalizedInitialStatus =
    initialStatusParam === 'sold' || initialStatusParam === 'consumed'
      ? 'used'
      : VALID_FILTERS.has(initialStatusParam)
        ? initialStatusParam
        : 'all';

  const [activeTab, setActiveTab] = useState<'inventory' | 'attributions'>('inventory');
  const [tickets, setTickets] = useState<VendorTicketItem[]>([]);
  const [summary, setSummary] = useState<VendorTicketsSummary>({
    totalCount: 0,
    availableCount: 0,
    usedCount: 0,
    activeCount: 0,
    onlineNowCount: 0,
    expiredCount: 0,
    disabledCount: 0,
    availableStockValueXOF: 0,
    usedNominalValueXOF: 0,
  });
  const [attributions, setAttributions] = useState<VendorAttributionItem[]>([]);
  const [lastUsageSyncAt, setLastUsageSyncAt] = useState<string | null>(null);
  const [totalTickets, setTotalTickets] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [statusFilter, setStatusFilter] = useState<string>(normalizedInitialStatus);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  // Copie rapide facultative d'un code
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Modale de consultation détaillée (100 % facultative, aucune remise obligatoire)
  const [detailTicket, setDetailTicket] = useState<VendorTicketItem | null>(null);

  const selectedBatchId = searchParams.get('batchId') || '';

  // Synchroniser le filtre avec le paramètre URL (ex: clic sur une notification /vendor/tickets?status=used)
  useEffect(() => {
    const param = (searchParams.get('status') || '').toLowerCase();
    if (!param) return;
    const mapped = param === 'sold' || param === 'consumed' ? 'used' : param;
    if (VALID_FILTERS.has(mapped) && mapped !== statusFilter) {
      setStatusFilter(mapped);
      setPage(1);
      setActiveTab('inventory');
    }
  }, [searchParams]);

  const fetchTickets = useCallback(
    async (options?: { forceSync?: boolean }) => {
      setLoading(true);
      setError(null);
      try {
        const res = await vendorService.getTickets({
          page,
          limit: 30,
          status: statusFilter !== 'all' ? statusFilter : undefined,
          search: searchQuery || undefined,
          batchId: selectedBatchId || undefined,
          sync: options?.forceSync,
        });

        setTickets(res.items || []);
        setTotalTickets(res.total || 0);
        setTotalPages(Math.max(1, res.totalPages || 1));
        if (res.summary) setSummary(res.summary);
        if (res.attributions) setAttributions(res.attributions);
        if (res.lastUsageSyncAt !== undefined) setLastUsageSyncAt(res.lastUsageSyncAt);
      } catch (err: any) {
        setError(err?.message || 'Erreur lors du chargement de votre stock de tickets');
      } finally {
        setLoading(false);
      }
    },
    [page, statusFilter, searchQuery, selectedBatchId]
  );

  useEffect(() => {
    fetchTickets();
  }, [fetchTickets]);

  const handleManualSync = async () => {
    setSyncing(true);
    setSyncNotice(null);
    setError(null);
    try {
      const report = await vendorService.syncMyTicketsUsage();
      if (report.firstLoginsRecorded > 0) {
        setSyncNotice(
          `Synchronisation MikroTik terminée : ${report.firstLoginsRecorded} nouvelle(s) utilisation(s) détectée(s).`
        );
      } else if (report.routersChecked === 0) {
        setSyncNotice('Stock actualisé.');
      } else {
        setSyncNotice(
          `Synchronisation MikroTik à jour (${report.routersReachable}/${report.routersChecked} routeur(s) interrogé(s)).`
        );
      }
      await fetchTickets();
    } catch (err: any) {
      setError(err?.message || 'Impossible de synchroniser les utilisations MikroTik pour le moment.');
    } finally {
      setSyncing(false);
    }
  };

  const handleCopyTicketCode = (ticket: VendorTicketItem) => {
    const isAccountMode =
      ticket.voucherMode === 'up' &&
      ticket.password &&
      ticket.password !== '••••••' &&
      ticket.password !== ticket.code;
    const text = isAccountMode
      ? `Identifiant Wi-Fi : ${ticket.code} | Mot de passe : ${ticket.password} (${ticket.planName} - ${ticket.priceAmountXOF} FCFA)`
      : `Code Wi-Fi TikWiFi : ${ticket.code} (${ticket.planName} - ${ticket.priceAmountXOF} FCFA)`;
    navigator.clipboard?.writeText(text);
    setCopiedId(ticket.id);
    setTimeout(() => setCopiedId((curr) => (curr === ticket.id ? null : curr)), 2000);
  };

  const handleSelectBatchFilter = (batchId: string) => {
    const next = new URLSearchParams(searchParams);
    if (batchId) {
      next.set('batchId', batchId);
    } else {
      next.delete('batchId');
    }
    setSearchParams(next);
    setPage(1);
    setActiveTab('inventory');
  };

  const selectedAttribution = attributions.find((a) => a.batchId === selectedBatchId) || null;

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* En-tête Stock Vendeur */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <TicketIcon className="w-6 h-6 text-yellow-500" />
            Mon Stock de Tickets Wi-Fi
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Suivi automatique de votre stock attribué et des utilisations réelles détectées sur MikroTik.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleManualSync}
            disabled={loading || syncing}
            className="text-xs"
          >
            <RefreshIcon className={`w-3.5 h-3.5 mr-1.5 ${loading || syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Synchronisation...' : 'Actualiser & Synchroniser'}
          </Button>
        </div>
      </div>

      {/* Rappel philosophie commerciale simple (zéro manipulation obligatoire) */}
      <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 text-emerald-950 text-xs flex items-start gap-2.5">
        <Info className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <p className="font-semibold">
            Distribution libre sans manipulation obligatoire à chaque vente
          </p>
          <p className="text-[11px] text-emerald-800 leading-relaxed">
            Communiquez directement vos codes disponibles aux clients. Dès qu&apos;un client se connecte sur le portail captif Wi-Fi, TikWiFi détecte automatiquement l&apos;utilisation, actualise votre stock et vous notifie.
            {lastUsageSyncAt && (
              <span className="ml-1.5 font-mono text-emerald-700">
                (Dernière vérif. : {new Date(lastUsageSyncAt).toLocaleTimeString('fr-FR')})
              </span>
            )}
          </p>
        </div>
      </div>

      {syncNotice && (
        <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-xs flex items-center justify-between">
          <span>{syncNotice}</span>
          <button onClick={() => setSyncNotice(null)} className="font-bold underline ml-3">
            Fermer
          </button>
        </div>
      )}

      {error && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <WarningIcon className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{error}</span>
          </div>
          <Button size="sm" variant="outline" onClick={() => fetchTickets()}>
            Réessayer
          </Button>
        </div>
      )}

      {/* Cartes KPI Stock Réel */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-4 bg-white border border-slate-200 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
            Tickets Disponibles
          </div>
          <div className="text-2xl font-black text-slate-900 mt-1">
            {summary.availableCount.toLocaleString('fr-FR')}
          </div>
          <div className="text-[11px] text-emerald-700 font-semibold mt-1">
            Valeur stock : {summary.availableStockValueXOF.toLocaleString('fr-FR')} FCFA
          </div>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-blue-700 flex items-center justify-between">
            <span>Utilisés / Consommés</span>
            {summary.onlineNowCount > 0 && (
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded-full">
                <Wifi className="w-3 h-3" /> {summary.onlineNowCount} en ligne
              </span>
            )}
          </div>
          <div className="text-2xl font-black text-slate-900 mt-1">
            {summary.usedCount.toLocaleString('fr-FR')}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Valeur faciale : {summary.usedNominalValueXOF.toLocaleString('fr-FR')} FCFA
          </div>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-700 flex items-center gap-1">
            <Clock className="w-3.5 h-3.5" /> Expirés / Épuisés
          </div>
          <div className="text-2xl font-black text-slate-900 mt-1">
            {summary.expiredCount.toLocaleString('fr-FR')}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Forfait arrivé à terme
          </div>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-rose-700 flex items-center gap-1">
            <Ban className="w-3.5 h-3.5" /> Désactivés
          </div>
          <div className="text-2xl font-black text-slate-900 mt-1">
            {summary.disabledCount.toLocaleString('fr-FR')}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Révoqués ou retournés ({summary.totalCount} au total)
          </div>
        </Card>
      </div>

      {/* Sélecteur de Vue : Inventaire des tickets vs Historique des attributions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-1 bg-slate-100 rounded-xl text-xs font-semibold">
          <button
            onClick={() => setActiveTab('inventory')}
            className={`px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all ${
              activeTab === 'inventory'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <TicketIcon className="w-3.5 h-3.5" />
            Inventaire des tickets ({summary.totalCount})
          </button>
          <button
            onClick={() => setActiveTab('attributions')}
            className={`px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all ${
              activeTab === 'attributions'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Historique des attributions ({attributions.length})
          </button>
        </div>

        {selectedAttribution && (
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
            <Layers className="w-3.5 h-3.5 text-amber-700" />
            <span>
              Lot filtré : <strong className="font-mono">{selectedAttribution.batchNumber}</strong>
            </span>
            <button
              onClick={() => handleSelectBatchFilter('')}
              className="font-bold underline text-amber-800 ml-1"
            >
              Tout afficher
            </button>
          </div>
        )}
      </div>

      {activeTab === 'attributions' ? (
        <Card className="bg-white border border-slate-200 shadow-sm overflow-hidden">
          {attributions.length === 0 ? (
            <div className="py-14 text-center text-xs text-slate-500">
              <History className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              Aucun lot de tickets ne vous a encore été attribué.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 uppercase font-semibold border-b border-slate-100">
                  <tr>
                    <th className="py-3 px-4">Lot</th>
                    <th className="py-3 px-4">Forfait & Prix</th>
                    <th className="py-3 px-4">Date d&apos;attribution</th>
                    <th className="py-3 px-4">Stock</th>
                    <th className="py-3 px-4">Valeur Totale</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {attributions.map((attr) => (
                    <tr key={attr.batchId} className="hover:bg-slate-50/50">
                      <td className="py-3 px-4">
                        <div className="font-mono font-bold text-slate-900">{attr.batchNumber}</div>
                        <Badge variant="outline" size="sm">
                          {attr.status}
                        </Badge>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800">{attr.planName}</div>
                        <div className="text-[11px] text-slate-500">
                          {attr.unitPriceXOF.toLocaleString('fr-FR')} FCFA / ticket
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-600 font-mono text-[11px]">
                        {attr.assignedAt
                          ? new Date(attr.assignedAt).toLocaleString('fr-FR')
                          : '—'}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap gap-1.5 text-[11px]">
                          <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 font-semibold">
                            {attr.availableCount} dispo.
                          </span>
                          <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 font-semibold">
                            {attr.usedCount} utilisé(s)
                          </span>
                          {attr.expiredCount > 0 && (
                            <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800">
                              {attr.expiredCount} exp.
                            </span>
                          )}
                          {attr.disabledCount > 0 && (
                            <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-800">
                              {attr.disabledCount} désact.
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-bold text-slate-900 font-mono">
                        {attr.totalNominalValueXOF.toLocaleString('fr-FR')} FCFA
                      </td>
                      <td className="py-3 px-4 text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleSelectBatchFilter(attr.batchId)}
                          className="text-xs"
                        >
                          Voir les {attr.quantity} tickets
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : (
        <>
          {/* Barre de Filtres & Recherche */}
          <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
            <div className="flex overflow-x-auto gap-1 p-1 bg-slate-100 rounded-xl text-xs">
              {[
                { id: 'all', label: `Tous (${summary.totalCount})` },
                { id: 'available', label: `Disponibles (${summary.availableCount})` },
                { id: 'used', label: `Utilisés / Consommés (${summary.usedCount})` },
                { id: 'expired', label: `Expirés (${summary.expiredCount})` },
                { id: 'disabled', label: `Désactivés (${summary.disabledCount})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => {
                    setStatusFilter(tab.id);
                    setPage(1);
                    const next = new URLSearchParams(searchParams);
                    if (tab.id === 'all') next.delete('status');
                    else next.set('status', tab.id);
                    setSearchParams(next);
                  }}
                  className={`px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap transition-colors ${
                    statusFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-72">
              <SearchIcon className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <Input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Rechercher code, forfait ou lot..."
                className="pl-9 text-xs"
              />
            </div>
          </div>

          {/* Tableau Inventaire des Tickets */}
          <Card className="bg-white border border-slate-200 shadow-sm overflow-hidden">
            {loading ? (
              <div className="py-16 text-center text-xs text-slate-400">
                Chargement de votre stock de tickets...
              </div>
            ) : tickets.length === 0 ? (
              <div className="py-16 text-center text-xs text-slate-500">
                <TicketIcon className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                Aucun ticket ne correspond à ce filtre pour le moment.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 uppercase font-semibold border-b border-slate-100">
                    <tr>
                      <th className="py-3 px-4">Code Ticket</th>
                      <th className="py-3 px-4">Forfait & Prix</th>
                      <th className="py-3 px-4">Attribution</th>
                      <th className="py-3 px-4">Utilisation réelle</th>
                      <th className="py-3 px-4">État</th>
                      <th className="py-3 px-4 text-right">Consultation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {tickets.map((t) => {
                      const statusUi = getTicketStatusDisplay(t);
                      const isAvailable =
                        (t.status === 'available' || t.status === 'assigned') && !t.firstLoginAt;
                      return (
                        <tr key={t.id} className="hover:bg-slate-50/50">
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-slate-900">
                                {t.code}
                              </span>
                              {isAvailable && (
                                <button
                                  type="button"
                                  onClick={() => handleCopyTicketCode(t)}
                                  title="Copier le code (optionnel)"
                                  className="p-1 rounded hover:bg-slate-200 text-slate-500 hover:text-slate-900 transition-colors"
                                >
                                  {copiedId === t.id ? (
                                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              )}
                            </div>
                            {isAvailable &&
                              t.voucherMode === 'up' &&
                              t.password &&
                              t.password !== '••••••' &&
                              t.password !== t.code && (
                                <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                                  MDP : {t.password}
                                </div>
                              )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-800">{t.planName}</div>
                            <div className="text-[11px] text-yellow-700 font-bold">
                              {t.priceAmountXOF.toLocaleString('fr-FR')} FCFA •{' '}
                              <span className="font-normal text-slate-500">
                                {formatDurationMinutes(t.durationMinutes)}
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-mono text-[11px] text-slate-700">
                              {t.batchNumber || t.batchId}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {t.assignedAt
                                ? new Date(t.assignedAt).toLocaleDateString('fr-FR')
                                : new Date(t.createdAt).toLocaleDateString('fr-FR')}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            {t.firstLoginAt ? (
                              <div>
                                <div className="font-mono text-[11px] text-slate-800">
                                  {new Date(t.firstLoginAt).toLocaleString('fr-FR')}
                                </div>
                                <div className="text-[10px] text-slate-500">
                                  Conso : {formatConsumedSeconds(t.consumedUptimeSeconds)}
                                  {t.sessionsCount && t.sessionsCount > 1
                                    ? ` • ${t.sessionsCount} sessions`
                                    : ''}
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-400 italic">Jamais utilisé</span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <Badge variant={statusUi.variant} size="sm">
                              {statusUi.label}
                            </Badge>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => setDetailTicket(t)}
                              className="text-slate-600 hover:text-slate-950 inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-lg hover:bg-slate-100"
                            >
                              <ViewIcon className="w-3.5 h-3.5" /> Détails
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="p-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span>
                  Page {page} sur {totalPages} ({totalTickets} ticket(s) affiché(s))
                </span>
                <div className="flex gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Précédent
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    Suivant
                  </Button>
                </div>
              </div>
            )}
          </Card>

          {/* Note commerciale claire (distinction utilisation réseau vs encaissement / commission) */}
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
            <strong>Distinction importante :</strong> L&apos;état « Utilisé / Consommé » indique que le client s&apos;est effectivement authentifié sur le réseau Wi-Fi MikroTik. Vos commissions deviennent disponibles au retrait après réconciliation et clôture du lot avec votre administrateur.
          </div>
        </>
      )}

      {/* Modale de consultation détaillée (lecture seule + copie facultative) */}
      <Modal
        isOpen={Boolean(detailTicket)}
        onClose={() => setDetailTicket(null)}
        title="Fiche Ticket Wi-Fi"
        description="Consultation de l'état réel et des informations autorisées de ce ticket."
      >
        {detailTicket && (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-center space-y-1.5">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block">
                Code du ticket
              </span>
              <div className="text-2xl sm:text-3xl font-black font-mono tracking-wider text-slate-950">
                {detailTicket.code}
              </div>
              {detailTicket.password &&
                detailTicket.password !== '••••••' &&
                detailTicket.password !== detailTicket.code && (
                  <div className="text-xs font-mono text-slate-600">
                    Mot de passe :{' '}
                    <strong className="text-slate-900">{detailTicket.password}</strong>
                  </div>
                )}
              <div className="pt-1">
                <Badge variant={getTicketStatusDisplay(detailTicket).variant} size="sm">
                  {getTicketStatusDisplay(detailTicket).label}
                </Badge>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 p-3.5 bg-white rounded-xl border border-slate-200">
              <div>
                <span className="text-slate-400 text-[11px] block">Forfait</span>
                <span className="font-bold text-slate-900">{detailTicket.planName}</span>
              </div>
              <div className="text-right">
                <span className="text-slate-400 text-[11px] block">Prix unitaire</span>
                <span className="font-extrabold text-yellow-700">
                  {detailTicket.priceAmountXOF.toLocaleString('fr-FR')} FCFA
                </span>
              </div>
              <div>
                <span className="text-slate-400 text-[11px] block">Lot attribué</span>
                <span className="font-mono text-slate-800">
                  {detailTicket.batchNumber || detailTicket.batchId}
                </span>
              </div>
              <div className="text-right">
                <span className="text-slate-400 text-[11px] block">Date d&apos;attribution</span>
                <span className="font-mono text-slate-700">
                  {detailTicket.assignedAt
                    ? new Date(detailTicket.assignedAt).toLocaleDateString('fr-FR')
                    : new Date(detailTicket.createdAt).toLocaleDateString('fr-FR')}
                </span>
              </div>
              <div>
                <span className="text-slate-400 text-[11px] block">Première utilisation</span>
                <span className="font-mono text-slate-800">
                  {detailTicket.firstLoginAt
                    ? new Date(detailTicket.firstLoginAt).toLocaleString('fr-FR')
                    : 'Pas encore utilisé'}
                </span>
              </div>
              <div className="text-right">
                <span className="text-slate-400 text-[11px] block">Expiration</span>
                <span className="font-mono text-slate-700">
                  {detailTicket.expiresAt
                    ? new Date(detailTicket.expiresAt).toLocaleString('fr-FR')
                    : 'Démarre à la 1re connexion'}
                </span>
              </div>
              {detailTicket.firstLoginAt && (
                <>
                  <div>
                    <span className="text-slate-400 text-[11px] block">Temps consommé</span>
                    <span className="font-mono text-slate-800">
                      {formatConsumedSeconds(detailTicket.consumedUptimeSeconds)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-slate-400 text-[11px] block">Sessions observées</span>
                    <span className="font-mono text-slate-800">
                      {detailTicket.sessionsCount || 1}
                      {detailTicket.isSessionActive ? ' (connecté)' : ''}
                    </span>
                  </div>
                </>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <Button variant="outline" size="sm" onClick={() => setDetailTicket(null)}>
                Fermer
              </Button>
              {(detailTicket.status === 'available' || detailTicket.status === 'assigned') &&
                !detailTicket.firstLoginAt && (
                  <Button
                    size="sm"
                    onClick={() => handleCopyTicketCode(detailTicket)}
                    className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold"
                  >
                    {copiedId === detailTicket.id ? 'Code copié !' : 'Copier le code'}
                  </Button>
                )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
export default VendorTicketsPage;
