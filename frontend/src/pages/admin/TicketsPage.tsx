import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Wifi, CheckCircle2, AlertTriangle, Ban, Clock } from 'lucide-react';
import {
  TicketIcon,
  RefreshIcon,
  SearchIcon,
  ViewIcon,
} from '@/components/icons';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { PageAlert } from '@/components/ui/PageAlert';
import { RefreshButton } from '@/components/ui/RefreshButton';
import { batchService, TicketBatchItem, TicketItem } from '@/services/batchService';
import { infrastructureService, PointOfSaleItem } from '@/services/infrastructureService';
import { PrintableTicketsSheet } from '@/components/common/PrintableTicketsSheet';
import { GlobalTicketsTab } from '@/components/admin/GlobalTicketsTab';

export function TicketsPage(): React.JSX.Element {
  const [searchParams] = useSearchParams();
  const urlBatchId = searchParams.get('batchId') || '';
  const [viewMode, setViewMode] = useState<'global' | 'batch'>(urlBatchId ? 'batch' : 'global');

  const [batches, setBatches] = useState<TicketBatchItem[]>([]);
  const [pointsOfSale, setPointsOfSale] = useState<PointOfSaleItem[]>([]);
  const [selectedBatchId, setSelectedBatchId] = useState<string>(urlBatchId);
  const [selectedPosFilter, setSelectedPosFilter] = useState<string>('all');
  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  // Detail Modal & Print
  const [selectedTicket, setSelectedTicket] = useState<TicketItem | null>(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [isPrintSheetOpen, setIsPrintSheetOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const fetchBatchesAndTickets = useCallback(async () => {
    setLoading(true);
    try {
      const [batchList, posList] = await Promise.all([
        batchService.listBatches().catch(() => []),
        infrastructureService.listPointsOfSale().catch(() => []),
      ]);

      setBatches(batchList);
      setPointsOfSale(posList);

      const targetBatch = selectedBatchId
        ? batchList.find((b) => b.id === selectedBatchId)
        : urlBatchId
        ? batchList.find((b) => b.id === urlBatchId)
        : batchList[0];

      if (targetBatch) {
        setSelectedBatchId(targetBatch.id);
        const res = await batchService.listBatchTickets(targetBatch.id, { limit: 200 });
        setTickets(res.items || []);
      } else {
        setTickets([]);
      }
    } catch {
      setTickets([]);
    } finally {
      setLoading(false);
    }
  }, [selectedBatchId, urlBatchId]);

  useEffect(() => {
    fetchBatchesAndTickets();
  }, [fetchBatchesAndTickets]);

  const handleSelectBatch = async (batchId: string) => {
    setSelectedBatchId(batchId);
    setLoading(true);
    try {
      const res = await batchService.listBatchTickets(batchId, { limit: 200 });
      setTickets(res.items || []);
    } catch {
      setTickets([]);
    } finally {
      setLoading(false);
    }
  };

  const handleSyncBatch = async () => {
    if (!selectedBatchId) return;
    setSyncing(true);
    setSyncFeedback(null);
    try {
      const res = await batchService.syncBatchTickets(selectedBatchId);
      setSyncFeedback({
        type: 'success',
        message: `Synchronisation MikroTik réussie : ${res.syncedCount} ticket(s) actif(s) sur le routeur.`,
      });
      // Recharger les tickets du lot avec leurs statuts de synchro actualisés
      const ticketsRes = await batchService.listBatchTickets(selectedBatchId, { limit: 200 });
      setTickets(ticketsRes.items || []);
    } catch (err: any) {
      setSyncFeedback({
        type: 'error',
        message: err.message || 'Erreur lors de la synchronisation MikroTik',
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleOpenDetail = (ticket: TicketItem) => {
    setSelectedTicket(ticket);
    setIsDetailModalOpen(true);
  };

  // Filtrage des lots selon le POS sélectionné
  const visibleBatches = batches.filter(
    (b) => selectedPosFilter === 'all' || b.pointOfSaleId === selectedPosFilter
  );

  // Filtrage des tickets
  const filteredTickets = tickets.filter((t) => {
    const matchesStatus = statusFilter === 'all' || t.status === statusFilter;
    const matchesCode =
      searchQuery === '' ||
      t.code.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (t.password && t.password.toLowerCase().includes(searchQuery.toLowerCase()));
    return matchesStatus && matchesCode;
  });

  const activeBatch = batches.find((b) => b.id === selectedBatchId);
  const activePos = pointsOfSale.find((p) => p.id === activeBatch?.pointOfSaleId);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <TicketIcon className="w-6 h-6 text-brand-cobalt" />
            Inventaire des Tickets Hotspot
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Vue globale (achats en ligne MoneyFusion + lots physiques), vérification MikroTik en direct, désactivation et impression par lots.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {viewMode === 'batch' && activeBatch && tickets.length > 0 && (
            <Button
              variant="primary"
              size="sm"
              pill
              onClick={() => setIsPrintSheetOpen(true)}
            >
              Imprimer la Planche
            </Button>
          )}
          {viewMode === 'batch' && (
            <RefreshButton onClick={fetchBatchesAndTickets} loading={loading} />
          )}
        </div>
      </div>

      {/* Onglets Global vs Lot Imprimable */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setViewMode('global')}
          className={`px-4 py-2 rounded-full text-xs font-bold cursor-pointer transition-all ${
            viewMode === 'global'
              ? 'bg-brand-navy text-white shadow-navy'
              : 'bg-white text-ink-secondary border border-surface-border hover:bg-surface-subtle'
          }`}
        >
          Tous les tickets (En ligne + Physiques)
        </button>
        <button
          type="button"
          onClick={() => setViewMode('batch')}
          className={`px-4 py-2 rounded-full text-xs font-bold cursor-pointer transition-all ${
            viewMode === 'batch'
              ? 'bg-brand-navy text-white shadow-navy'
              : 'bg-white text-ink-secondary border border-surface-border hover:bg-surface-subtle'
          }`}
        >
          Par lot &amp; Planche imprimable
        </button>
      </div>

      <div key={viewMode} className="animate-tab-enter space-y-5">
      {viewMode === 'global' ? (
        <GlobalTicketsTab />
      ) : (
        <>

      {/* Selector & Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Filtrer par Point de Vente
          </label>
          <select
            value={selectedPosFilter}
            onChange={(e) => setSelectedPosFilter(e.target.value)}
            className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30 bg-white"
          >
            <option value="all">Tous les points de vente</option>
            {pointsOfSale.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.location.city})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Lot de tickets sélectionné
          </label>
          <select
            value={selectedBatchId}
            onChange={(e) => handleSelectBatch(e.target.value)}
            className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30 bg-white"
          >
            {visibleBatches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.batchNumber} — {b.planName} ({b.pointOfSaleName || b.pointOfSaleId})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Filtrer par statut
          </label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30 bg-white"
          >
            <option value="all">Tous les statuts ({tickets.length})</option>
            <option value="available">Disponible (available)</option>
            <option value="active">En cours d'utilisation (active)</option>
            <option value="exhausted">Épuisé (exhausted)</option>
            <option value="disabled">Désactivé (disabled)</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Recherche par code
          </label>
          <div className="relative">
            <SearchIcon className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Code coupon ou passe..."
              className="pl-9 text-xs h-9"
            />
          </div>
        </div>
      </div>

      {/* Synthèse du lot sélectionné */}
      {activeBatch && (
        <div className="p-3.5 bg-brand-cobalt-soft/60 border border-brand-cobalt-border/80 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-bold text-slate-900">
              Lot {activeBatch.batchNumber}
            </span>
            <span className="text-slate-600">
              Forfait : <strong>{activeBatch.planName}</strong>
            </span>
            <span className="text-slate-600">
              Point de Vente : <strong>{activePos?.name || activeBatch.pointOfSaleName || activeBatch.pointOfSaleId}</strong>
            </span>
            {activeBatch.targetRouterId && (
              <span className="text-slate-500 font-mono text-[11px] bg-white px-2 py-0.5 rounded border border-slate-200">
                Routeur : {activeBatch.targetRouterId}
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 font-semibold text-slate-800">
            <span>{filteredTickets.length} / {tickets.length} tickets affichés</span>
            <Badge variant="yellow" size="sm">{activeBatch.status}</Badge>
            <Button
              size="sm"
              variant="outline"
              onClick={handleSyncBatch}
              disabled={syncing || tickets.length === 0}
              className="border-brand-cobalt text-brand-navy bg-brand-cobalt-soft hover:bg-brand-cobalt-muted font-bold text-xs shadow-xs"
            >
              {syncing ? (
                <>
                  <RefreshIcon className="w-3.5 h-3.5 animate-spin mr-1 text-brand-cobalt" />
                  Synchronisation MikroTik...
                </>
              ) : (
                <>
                  <Wifi className="w-3.5 h-3.5" />
                  <span>Synchroniser avec MikroTik</span>
                </>
              )}
            </Button>
          </div>
        </div>
      )}

      {/* Alerte flottante de synchronisation */}
      {syncFeedback && (
        <PageAlert
          variant={syncFeedback.type === 'success' ? 'success' : 'error'}
          message={syncFeedback.message}
          onClose={() => setSyncFeedback(null)}
        />
      )}

      {/* Tickets Table */}
      <Card className="bg-white border border-slate-200 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Code Ticket / Identifiants</th>
                <th className="px-4 py-3">Forfait</th>
                <th className="px-4 py-3">Durée / Tarif</th>
                <th className="px-4 py-3">Statut Commercial</th>
                <th className="px-4 py-3">Synchro RouterOS</th>
                <th className="px-4 py-3">Première Connexion</th>
                <th className="px-4 py-3">Expiration</th>
                <th className="px-4 py-3 text-right">Détails</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono text-xs">
              {loading ? (
                <tr>
                  <td colSpan={8} className="text-center py-10 font-sans text-slate-400">
                    <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-brand-cobalt" />
                    Chargement des tickets du lot...
                  </td>
                </tr>
              ) : filteredTickets.length === 0 ? (
                <tr>
                  <td colSpan={8} className="text-center py-10 font-sans text-slate-400">
                    <TicketIcon className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    Aucun ticket trouvé pour cette sélection.
                  </td>
                </tr>
              ) : (
                filteredTickets.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-3 font-bold text-slate-900 text-sm">
                      {t.code}
                      {t.password && (
                        <span className="text-slate-400 text-xs ml-1 font-normal">
                          / {t.password}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-sans text-slate-800 font-medium">
                      {t.planName || 'Forfait Hotspot'}
                    </td>
                    <td className="px-4 py-3 font-sans text-slate-700">
                      {t.durationMinutes} min • {t.priceAmountXOF} FCFA
                    </td>
                    <td className="px-4 py-3 font-sans">
                      <Badge
                        variant={
                          t.status === 'available'
                            ? 'success'
                            : t.status === 'active'
                            ? 'default'
                            : t.status === 'exhausted'
                            ? 'outline'
                            : 'error'
                        }
                      >
                        {t.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 font-sans">
                      {t.syncStatus === 'synced' ? (
                        <Badge variant="success" size="sm" title={`Provisionné sur ${t.provisionedRouterId || t.targetRouterId || 'MikroTik'}`}>
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Synchro</span>
                        </Badge>
                      ) : t.syncStatus === 'sync_error' ? (
                        <Badge variant="error" size="sm" title={t.lastSyncError || 'Erreur lors du push MikroTik'}>
                          <AlertTriangle className="w-3 h-3" />
                          <span>Erreur</span>
                        </Badge>
                      ) : t.syncStatus === 'disabled_on_router' || t.syncStatus === 'pending_disable' ? (
                        <Badge variant="outline" size="sm" title="Révoqué ou désactivé sur le routeur">
                          <Ban className="w-3 h-3" />
                          <span>Révoqué</span>
                        </Badge>
                      ) : (
                        <Badge variant="yellow" size="sm" title="En attente de transmission au routeur">
                          <Clock className="w-3 h-3" />
                          <span>En attente</span>
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 font-sans text-slate-500">
                      {t.firstLoginAt ? new Date(t.firstLoginAt).toLocaleString('fr-FR') : 'Non encore connecté'}
                    </td>
                    <td className="px-4 py-3 font-sans text-slate-500">
                      {t.expiresAt ? new Date(t.expiresAt).toLocaleString('fr-FR') : '—'}
                    </td>
                    <td className="px-4 py-3 font-sans text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleOpenDetail(t)}
                        className="text-xs text-brand-cobalt hover:text-brand-cobalt-hover"
                      >
                        <ViewIcon className="w-3.5 h-3.5 mr-1" />
                        Fiche
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Modal Fiche Détaillée d'un Ticket */}
      <Modal
        isOpen={isDetailModalOpen}
        onClose={() => setIsDetailModalOpen(false)}
        title={`Détail du Ticket ${selectedTicket?.code || ''}`}
        description="Fiche technique et historique d'activation sur les routeurs MikroTik."
      >
        {selectedTicket && (
          <div className="space-y-4 pt-2 text-xs">
            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 text-center">
              <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
                Code de Connexion
              </span>
              <span className="font-mono text-xl font-bold text-slate-900 tracking-wider block my-1">
                {selectedTicket.code}
              </span>
              {selectedTicket.password && (
                <span className="text-xs font-mono text-slate-600">
                  Mot de passe : <strong>{selectedTicket.password}</strong>
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 bg-white border border-slate-100 rounded-lg">
                <span className="text-slate-400 block text-[11px]">Forfait Associé</span>
                <span className="font-semibold text-slate-800">{selectedTicket.planName}</span>
              </div>
              <div className="p-3 bg-white border border-slate-100 rounded-lg">
                <span className="text-slate-400 block text-[11px]">Tarif & Durée</span>
                <span className="font-semibold text-slate-800">
                  {selectedTicket.priceAmountXOF} FCFA ({selectedTicket.durationMinutes} min)
                </span>
              </div>
            </div>

            <div className="p-3 bg-white border border-slate-100 rounded-lg space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-slate-500">Statut du ticket</span>
                <Badge variant="yellow" size="sm">{selectedTicket.status}</Badge>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-500">Première connexion</span>
                <span className="font-mono text-slate-800">
                  {selectedTicket.firstLoginAt ? new Date(selectedTicket.firstLoginAt).toLocaleString('fr-FR') : 'Jamais utilisé'}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-500">Date d'expiration</span>
                <span className="font-mono text-slate-800">
                  {selectedTicket.expiresAt ? new Date(selectedTicket.expiresAt).toLocaleString('fr-FR') : 'Non activé'}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-500">Temps consommé</span>
                <span className="font-mono text-slate-800">
                  {selectedTicket.consumedUptimeSeconds ? `${Math.round(selectedTicket.consumedUptimeSeconds / 60)} min` : '0 min'}
                </span>
              </div>
            </div>

            {/* Section Synchronisation MikroTik */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
              <div className="text-[11px] font-bold text-slate-700 uppercase tracking-wider border-b border-slate-200 pb-1 mb-2">
                Liaison & État RouterOS (MikroTik)
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-600">Statut de synchronisation</span>
                <div>
                  {selectedTicket.syncStatus === 'synced' ? (
                    <Badge variant="success" size="sm">
                      <CheckCircle2 className="w-3 h-3" />
                      <span>Actif sur routeur (synced)</span>
                    </Badge>
                  ) : selectedTicket.syncStatus === 'sync_error' ? (
                    <Badge variant="error" size="sm">
                      <AlertTriangle className="w-3 h-3" />
                      <span>En échec (sync_error)</span>
                    </Badge>
                  ) : selectedTicket.syncStatus === 'disabled_on_router' || selectedTicket.syncStatus === 'pending_disable' ? (
                    <Badge variant="outline" size="sm">
                      <Ban className="w-3 h-3" />
                      <span>Désactivé sur routeur</span>
                    </Badge>
                  ) : (
                    <Badge variant="yellow" size="sm">
                      <Clock className="w-3 h-3" />
                      <span>En attente (pending_create)</span>
                    </Badge>
                  )}
                </div>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-600">Routeur cible assigné</span>
                <span className="font-mono text-slate-800">{selectedTicket.targetRouterId || 'Non assigné'}</span>
              </div>
              {selectedTicket.provisionedRouterId && (
                <div className="flex justify-between items-center">
                  <span className="text-slate-600">Routeur provisionné</span>
                  <span className="font-mono text-slate-800">{selectedTicket.provisionedRouterId}</span>
                </div>
              )}
              <div className="flex justify-between items-center">
                <span className="text-slate-600">Dernière synchronisation</span>
                <span className="font-mono text-slate-800">
                  {selectedTicket.lastSyncedAt ? new Date(selectedTicket.lastSyncedAt).toLocaleString('fr-FR') : 'Aucune'}
                </span>
              </div>
              {selectedTicket.syncAttempts !== undefined && selectedTicket.syncAttempts > 0 && (
                <div className="flex justify-between items-center">
                  <span className="text-slate-600">Tentatives de synchro</span>
                  <span className="font-mono text-slate-800">{selectedTicket.syncAttempts}</span>
                </div>
              )}
              {selectedTicket.lastSyncError && (
                <div className="p-2 bg-rose-50 border border-rose-200 rounded text-rose-800 text-[11px] font-mono break-all mt-1">
                  <strong>Dernière erreur :</strong> {selectedTicket.lastSyncError}
                </div>
              )}
            </div>

            <div className="pt-2 flex justify-end">
              <Button variant="outline" size="sm" onClick={() => setIsDetailModalOpen(false)}>
                Fermer
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Planche de Coupons Imprimable */}
      {isPrintSheetOpen && activeBatch && (
        <PrintableTicketsSheet
          batch={activeBatch}
          tickets={filteredTickets}
          pointOfSaleName={activePos?.name}
          planName={activeBatch.planName}
          onClose={() => setIsPrintSheetOpen(false)}
        />
      )}
        </>
      )}
      </div>
    </div>
  );
}
export default TicketsPage;
