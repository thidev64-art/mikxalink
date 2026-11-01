import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { BatchIcon, TicketIcon, RefreshIcon, SearchIcon, ViewIcon, WarningIcon } from '@/components/icons';
import { batchService, TicketBatchItem, TicketItem } from '@/services/batchService';

export function VendorBatchesPage(): React.JSX.Element {
  const [batches, setBatches] = useState<TicketBatchItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  // Ticket preview drawer
  const [selectedBatch, setSelectedBatch] = useState<TicketBatchItem | null>(null);
  const [batchTickets, setBatchTickets] = useState<TicketItem[]>([]);
  const [isTicketsDrawerOpen, setIsTicketsDrawerOpen] = useState(false);
  const [loadingTickets, setLoadingTickets] = useState(false);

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

  const filteredBatches = batches.filter((b) => {
    const matchesStatus = statusFilter === 'all' || b.status === statusFilter;
    const matchesSearch =
      searchQuery === '' ||
      b.batchNumber.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (b.planName && b.planName.toLowerCase().includes(searchQuery.toLowerCase())) ||
      (b.pointOfSaleName && b.pointOfSaleName.toLowerCase().includes(searchQuery.toLowerCase()));
    return matchesStatus && matchesSearch;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <BatchIcon className="w-5 h-5 sm:w-6 sm:h-6 text-yellow-500" />
            Mes Lots de Tickets
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Suivi des carnets de tickets physiques remis pour distribution et état des stocks.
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
            <option value="assigned">Attribué (assigned)</option>
            <option value="in_circulation">En circulation (in_circulation)</option>
            <option value="in_reconciliation">En réconciliation</option>
            <option value="closed">Clôturé (closed)</option>
          </select>
        </div>
      </div>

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
            Les lots générés par l'administrateur et qui vous sont attribués apparaîtront ici.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredBatches.map((batch) => {
            const sold = batch.ticketsSoldKnownCount || (batch.ticketsActiveCount || 0) + (batch.ticketsExhaustedCount || 0);
            const remaining = Math.max(0, batch.quantity - sold - (batch.ticketsDisabledCount || 0));
            const percent = Math.min(100, Math.round((sold / batch.quantity) * 100));

            return (
              <Card key={batch.id} className="p-4 sm:p-5 bg-white border border-slate-200 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-yellow-400 text-slate-950 flex items-center justify-center font-bold text-sm">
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

                  <div className="flex items-center gap-2 self-start sm:self-auto">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openTicketsView(batch)}
                      className="text-xs"
                    >
                      <ViewIcon className="w-3.5 h-3.5 mr-1" />
                      Voir les tickets
                    </Button>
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
                    <span className="font-bold text-slate-900 font-mono">{batch.totalNominalValueXOF} FCFA</span>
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
    </div>
  );
}
export default VendorBatchesPage;

