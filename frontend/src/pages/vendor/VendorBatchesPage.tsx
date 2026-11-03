import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import {
  BatchIcon,
  TicketIcon,
  RefreshIcon,
  SearchIcon,
  ViewIcon,
  WarningIcon,
} from '@/components/icons';
import { batchService, TicketBatchItem, TicketItem } from '@/services/batchService';

export function VendorBatchesPage(): React.JSX.Element {
  const [batches, setBatches] = useState<TicketBatchItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Ticket preview drawer
  const [selectedBatch, setSelectedBatch] = useState<TicketBatchItem | null>(null);
  const [batchTickets, setBatchTickets] = useState<TicketItem[]>([]);
  const [isTicketsDrawerOpen, setIsTicketsDrawerOpen] = useState(false);
  const [loadingTickets, setLoadingTickets] = useState(false);

  // Return unsold modal
  const [isReturnModalOpen, setIsReturnModalOpen] = useState(false);
  const [returnBatch, setReturnBatch] = useState<TicketBatchItem | null>(null);
  const [returnTickets, setReturnTickets] = useState<TicketItem[]>([]);
  const [selectedTicketIds, setSelectedTicketIds] = useState<string[]>([]);
  const [returnReason, setReturnReason] = useState('Fin de période / Invendus retournés au responsable');
  const [returnLoading, setReturnLoading] = useState(false);

  const fetchBatches = useCallback(async () => {
    setLoading(true);
    try {
      const data = await batchService.listBatches();
      setBatches(data);
    } catch {
      setBatches([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchBatches();
  }, [fetchBatches]);

  const openTicketsView = async (batch: TicketBatchItem) => {
    setSelectedBatch(batch);
    setIsTicketsDrawerOpen(true);
    setLoadingTickets(true);
    try {
      const res = await batchService.listBatchTickets(batch.id, { limit: 100 });
      setBatchTickets(res.items || []);
    } catch {
      setBatchTickets([]);
    } finally {
      setLoadingTickets(false);
    }
  };

  const openReturnModal = async (batch: TicketBatchItem) => {
    setReturnBatch(batch);
    setIsReturnModalOpen(true);
    setReturnLoading(true);
    try {
      const res = await batchService.listBatchTickets(batch.id, { limit: 100 });
      const availableOnly = (res.items || []).filter((t) => t.status === 'available');
      setReturnTickets(availableOnly);
      setSelectedTicketIds(availableOnly.map((t) => t.id));
    } catch {
      setReturnTickets([]);
      setSelectedTicketIds([]);
    } finally {
      setReturnLoading(false);
    }
  };

  const handleReturnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnBatch || selectedTicketIds.length === 0) {
      setFeedback({ type: 'error', message: 'Veuillez sélectionner au moins un ticket disponible à retourner' });
      return;
    }

    setReturnLoading(true);
    try {
      const unitPrice = returnBatch.quantity > 0 ? Math.round(returnBatch.totalNominalValueXOF / returnBatch.quantity) : 100;
      const dueAmount = returnBatch.dueAmountXOF ?? returnBatch.totalNominalValueXOF ?? 5000;
      const returnAmount = Math.max(Math.min(selectedTicketIds.length * unitPrice, dueAmount), 1);
      const userReason = returnReason.trim() || 'Retour tickets invendus';

      await batchService.declareDiscrepancy(returnBatch.id, {
        amountXOF: returnAmount,
        reason: `Demande de retour : ${selectedTicketIds.length} ticket(s) invendu(s) (${userReason})`,
        justification: `Identifiants tickets : ${selectedTicketIds.slice(0, 5).join(', ')}${selectedTicketIds.length > 5 ? ` (+${selectedTicketIds.length - 5} autres)` : ''}`,
      });

      setFeedback({
        type: 'success',
        message: `Demande de retour enregistrée (${selectedTicketIds.length} ticket(s), valeur ${returnAmount.toLocaleString('fr-FR')} FCFA). En attente de validation par l'administrateur.`,
      });
      setIsReturnModalOpen(false);
      fetchBatches();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Échec de transmission de la demande de retour' });
    } finally {
      setReturnLoading(false);
    }
  };

  const filteredBatches = useMemo(() => {
    return batches.filter((b) => {
      const matchesStatus = statusFilter === 'all' || b.status === statusFilter;
      const matchesSearch =
        searchQuery === '' ||
        b.batchNumber.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (b.planName && b.planName.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (b.pointOfSaleName && b.pointOfSaleName.toLowerCase().includes(searchQuery.toLowerCase()));
      return matchesStatus && matchesSearch;
    });
  }, [batches, statusFilter, searchQuery]);

  return (
    <div className="space-y-5">
      {/* Toast Feedback */}
      {feedback && (
        <div
          className={`p-4 rounded-xl text-xs font-semibold flex items-center justify-between ${
            feedback.type === 'success' ? 'bg-emerald-50 text-emerald-900 border border-emerald-200' : 'bg-red-50 text-red-900 border border-red-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button onClick={() => setFeedback(null)} className="text-slate-400 hover:text-slate-600">×</button>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <BatchIcon className="w-5 h-5 sm:w-6 sm:h-6 text-yellow-500" />
            Mes Lots de Tickets
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Suivi des carnets de tickets physiques remis pour distribution, ventes et retours d'invendus.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={fetchBatches}
          disabled={loading}
          className="text-xs self-start sm:self-auto"
        >
          <RefreshIcon className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-white p-3 rounded-xl border border-slate-200">
        <div className="relative">
          <SearchIcon className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher lot, forfait, point de vente..."
            className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-400"
          />
        </div>

        <div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
          >
            <option value="all">Tous les statuts ({batches.length})</option>
            <option value="in_circulation">En circulation</option>
            <option value="generated">Généré / Prêt</option>
            <option value="assigned">Assigné</option>
            <option value="in_reconciliation">En réconciliation</option>
            <option value="closed">Clôturé / Soldé</option>
          </select>
        </div>
      </div>

      {/* Batches List */}
      {loading ? (
        <div className="text-center py-12 text-slate-400 text-xs">
          <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-yellow-500" />
          Chargement de vos lots...
        </div>
      ) : filteredBatches.length === 0 ? (
        <div className="text-center py-12 bg-white border border-slate-200 rounded-xl">
          <BatchIcon className="w-10 h-10 mx-auto mb-2 text-slate-300" />
          <p className="text-sm font-semibold text-slate-700">Aucun lot de tickets trouvé</p>
          <p className="text-xs text-slate-400 mt-1">
            Les lots assignés par l'administrateur apparaîtront ici pour distribution.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredBatches.map((batch) => {
            const sold = batch.ticketsSoldKnownCount || 0;
            const total = batch.quantity || 1;
            const remaining = Math.max(0, total - sold);
            const percent = Math.min(100, Math.round((sold / total) * 100));

            return (
              <Card key={batch.id} className="p-4 sm:p-5 bg-white border border-slate-200 shadow-sm hover:border-slate-300 transition-all">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-yellow-100 text-yellow-800 flex items-center justify-center font-bold shrink-0">
                      <BatchIcon className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm sm:text-base font-bold text-slate-900 font-mono">
                          {batch.batchNumber}
                        </h3>
                        <Badge variant="yellow" size="sm">{batch.planName || 'Forfait'}</Badge>
                        <Badge variant="outline" size="sm">{batch.status}</Badge>
                      </div>
                      <span className="text-xs text-slate-500">
                        Point de Vente : <strong>{batch.pointOfSaleName || batch.pointOfSaleId}</strong>
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openTicketsView(batch)}
                      className="text-xs"
                    >
                      <ViewIcon className="w-3.5 h-3.5 mr-1" />
                      Voir coupons
                    </Button>

                    {remaining > 0 && batch.status !== 'closed' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openReturnModal(batch)}
                        className="text-xs text-slate-700 hover:bg-slate-100"
                      >
                        Retourner invendus
                      </Button>
                    )}

                    <Link to={`/vendor/discrepancies?batchId=${batch.id}`}>
                      <Button size="sm" variant="ghost" className="text-xs text-amber-700 hover:bg-amber-50">
                        <WarningIcon className="w-3.5 h-3.5 mr-1" />
                        Signaler écart
                      </Button>
                    </Link>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-2.5 bg-slate-50 rounded-lg">
                    <span className="text-slate-400 block text-[11px]">Total Reçu</span>
                    <span className="font-bold text-slate-900">{batch.quantity} tickets</span>
                  </div>
                  <div className="p-2.5 bg-emerald-50 rounded-lg text-emerald-900">
                    <span className="text-emerald-600 block text-[11px]">Vendus (Actifs)</span>
                    <span className="font-bold">{sold} tickets</span>
                  </div>
                  <div className="p-2.5 bg-yellow-50 rounded-lg text-yellow-900">
                    <span className="text-yellow-700 block text-[11px]">Stock Restant</span>
                    <span className="font-bold">{remaining} tickets</span>
                  </div>
                  <div className="p-2.5 bg-slate-50 rounded-lg">
                    <span className="text-slate-400 block text-[11px]">Valeur Totale</span>
                    <span className="font-bold text-slate-900 font-mono">{batch.totalNominalValueXOF.toLocaleString('fr-FR')} FCFA</span>
                  </div>
                </div>

                <div className="mt-3 pt-2">
                  <div className="flex justify-between text-[11px] text-slate-500 mb-1">
                    <span>Progression des ventes</span>
                    <span className="font-semibold text-slate-800">{percent}%</span>
                  </div>
                  <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                    <div
                      className="bg-yellow-400 h-full rounded-full transition-all"
                      style={{ width: `${percent}%` }}
                    ></div>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Modal Consultation des Tickets du Lot */}
      <Modal
        isOpen={isTicketsDrawerOpen}
        onClose={() => setIsTicketsDrawerOpen(false)}
        size="lg"
        title={`Tickets du Lot ${selectedBatch?.batchNumber || ''}`}
        description={`Liste des codes coupons (${batchTickets.length} tickets chargés)`}
      >
        <div className="pt-2 text-xs">
          {loadingTickets ? (
            <div className="text-center py-8 text-slate-400">
              <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-yellow-500" />
              Chargement des tickets...
            </div>
          ) : batchTickets.length === 0 ? (
            <div className="text-center py-8 text-slate-400">
              <TicketIcon className="w-8 h-8 mx-auto mb-2 text-slate-300" />
              Aucun ticket disponible pour ce lot.
            </div>
          ) : (
            <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {batchTickets.map((t) => (
                <div key={t.id} className="p-3 flex items-center justify-between hover:bg-slate-50">
                  <div>
                    <span className="font-mono font-bold text-slate-900 text-sm tracking-wide mr-2">
                      {t.code}
                    </span>
                    {t.password && (
                      <span className="text-slate-400 font-mono">/ {t.password}</span>
                    )}
                    <span className="block text-slate-400 text-[11px] mt-0.5">
                      {t.durationMinutes} min • {t.priceAmountXOF} FCFA
                    </span>
                  </div>
                  <Badge
                    variant={
                      t.status === 'available'
                        ? 'success'
                        : t.status === 'active'
                        ? 'default'
                        : 'outline'
                    }
                    size="sm"
                  >
                    {t.status}
                  </Badge>
                </div>
              ))}
            </div>
          )}
          <div className="pt-4 flex justify-end">
            <Button variant="outline" size="sm" onClick={() => setIsTicketsDrawerOpen(false)}>
              Fermer
            </Button>
          </div>
        </div>
      </Modal>

      {/* Modal Retour d'Invendus */}
      <Modal
        isOpen={isReturnModalOpen}
        onClose={() => setIsReturnModalOpen(false)}
        title={`Retour d'Invendus — Lot ${returnBatch?.batchNumber || ''}`}
        description="Identifiez les tickets physiques non commercialisés à restituer à l'administrateur."
      >
        <form onSubmit={handleReturnSubmit} className="space-y-4 pt-2 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Tickets disponibles à retourner ({selectedTicketIds.length} sélectionné{selectedTicketIds.length > 1 ? 's' : ''})
            </label>
            {returnLoading ? (
              <div className="text-center py-6 text-slate-400">
                <RefreshIcon className="w-5 h-5 animate-spin mx-auto mb-1 text-yellow-500" />
                Chargement des tickets disponibles...
              </div>
            ) : returnTickets.length === 0 ? (
              <p className="text-slate-400 p-3 bg-slate-50 rounded-lg border border-slate-200">
                Aucun ticket disponible avec le statut "available" dans ce lot.
              </p>
            ) : (
              <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-lg p-2 space-y-1 bg-slate-50">
                <div className="flex justify-between items-center pb-1.5 border-b border-slate-200 mb-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSelectedTicketIds(returnTickets.map((t) => t.id))}
                    className="text-yellow-700 font-bold hover:underline"
                  >
                    Tout sélectionner ({returnTickets.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedTicketIds([])}
                    className="text-slate-500 hover:underline"
                  >
                    Tout désélectionner
                  </button>
                </div>
                {returnTickets.map((t) => {
                  const checked = selectedTicketIds.includes(t.id);
                  return (
                    <label key={t.id} className="flex items-center gap-2 p-1 hover:bg-white rounded cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedTicketIds([...selectedTicketIds, t.id]);
                          } else {
                            setSelectedTicketIds(selectedTicketIds.filter((id) => id !== t.id));
                          }
                        }}
                        className="rounded text-yellow-500 focus:ring-yellow-400"
                      />
                      <span className="font-mono font-bold text-slate-800">{t.code}</span>
                      <span className="text-slate-400 text-[11px]">({t.priceAmountXOF} FCFA)</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Motif du retour physique *
            </label>
            <Input
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
              placeholder="Ex: Fin de semaine, carnet non vendu"
              required
            />
          </div>

          <div className="pt-3 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsReturnModalOpen(false)}>
              Annuler
            </Button>
            <Button
              type="submit"
              disabled={returnLoading || selectedTicketIds.length === 0}
              className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold"
            >
              {returnLoading ? 'Traitement...' : `Confirmer le retour (${selectedTicketIds.length})`}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
export default VendorBatchesPage;
