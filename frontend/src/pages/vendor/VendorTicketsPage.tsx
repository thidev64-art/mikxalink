import React, { useState, useEffect, useCallback } from 'react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { TicketIcon, RefreshIcon, SearchIcon } from '@/components/icons';
import { batchService, TicketBatchItem, TicketItem } from '@/services/batchService';

export function VendorTicketsPage(): React.JSX.Element {
  const [batches, setBatches] = useState<TicketBatchItem[]>([]);
  const [selectedBatchId, setSelectedBatchId] = useState<string>('');
  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const fetchBatchesAndTickets = useCallback(async () => {
    setLoading(true);
    try {
      const batchList = await batchService.listBatches();
      setBatches(batchList);

      const targetBatch = selectedBatchId ? batchList.find((b) => b.id === selectedBatchId) : batchList[0];
      if (targetBatch) {
        setSelectedBatchId(targetBatch.id);
        const res = await batchService.listBatchTickets(targetBatch.id, { limit: 100 });
        setTickets(res.items || []);
      } else {
        setTickets([]);
      }
    } catch {
      setTickets([]);
    } finally {
      setLoading(false);
    }
  }, [selectedBatchId]);

  useEffect(() => {
    fetchBatchesAndTickets();
  }, [fetchBatchesAndTickets]);

  const handleSelectBatch = async (batchId: string) => {
    setSelectedBatchId(batchId);
    setLoading(true);
    try {
      const res = await batchService.listBatchTickets(batchId, { limit: 100 });
      setTickets(res.items || []);
    } catch {
      setTickets([]);
    } finally {
      setLoading(false);
    }
  };

  const filteredTickets = tickets.filter((t) => {
    const matchesStatus = statusFilter === 'all' || t.status === statusFilter;
    const matchesSearch =
      searchQuery === '' ||
      t.code.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (t.password && t.password.toLowerCase().includes(searchQuery.toLowerCase()));
    return matchesStatus && matchesSearch;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <TicketIcon className="w-5 h-5 sm:w-6 sm:h-6 text-yellow-500" />
            Mes Tickets en Vente
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Consultez les coupons de vos lots, vérifiez l'état d'un code client et les activations.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={fetchBatchesAndTickets}
          disabled={loading}
          className="text-xs self-start sm:self-auto"
        >
          <RefreshIcon className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-white p-3 rounded-xl border border-slate-200">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Lot de tickets
          </label>
          <select
            value={selectedBatchId}
            onChange={(e) => handleSelectBatch(e.target.value)}
            className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
          >
            {batches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.batchNumber} — {b.planName} ({b.quantity} tickets)
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Statut du coupon
          </label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
          >
            <option value="all">Tous ({tickets.length})</option>
            <option value="available">Disponible en rayon</option>
            <option value="active">Actif (en cours)</option>
            <option value="exhausted">Épuisé</option>
            <option value="disabled">Désactivé</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Recherche par code
          </label>
          <div className="relative">
            <SearchIcon className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Code ou passe..."
              className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-400"
            />
          </div>
        </div>
      </div>

      <Card className="bg-white border border-slate-200 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600">
            <thead className="bg-slate-50 uppercase font-semibold text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Code Ticket</th>
                <th className="px-4 py-3">Forfait</th>
                <th className="px-4 py-3">Tarif</th>
                <th className="px-4 py-3">Statut</th>
                <th className="px-4 py-3">Première Connexion</th>
                <th className="px-4 py-3">Expiration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono">
              {loading ? (
                <tr>
                  <td colSpan={6} className="text-center py-10 font-sans text-slate-400">
                    <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-yellow-500" />
                    Chargement des tickets...
                  </td>
                </tr>
              ) : filteredTickets.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-center py-10 font-sans text-slate-400">
                    <TicketIcon className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    Aucun ticket trouvé.
                  </td>
                </tr>
              ) : (
                filteredTickets.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-3 font-bold text-slate-900 text-sm">
                      {t.code}
                      {t.password && (
                        <span className="text-slate-400 font-normal text-xs ml-1">
                          / {t.password}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-sans text-slate-800 font-medium">
                      {t.planName || 'Forfait standard'}
                    </td>
                    <td className="px-4 py-3 font-sans text-slate-700">
                      {t.priceAmountXOF} FCFA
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
                        {t.status === 'available' ? 'Disponible' : t.status === 'active' ? 'En ligne' : t.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 font-sans text-slate-500">
                      {t.firstLoginAt ? new Date(t.firstLoginAt).toLocaleString('fr-FR') : 'Non activé'}
                    </td>
                    <td className="px-4 py-3 font-sans text-slate-500">
                      {t.expiresAt ? new Date(t.expiresAt).toLocaleString('fr-FR') : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
export default VendorTicketsPage;

