import React, { useState, useEffect, useCallback } from 'react';
import {
  TicketIcon,
  RefreshIcon,
  SearchIcon,
} from '@/components/icons';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { batchService, TicketBatchItem, TicketItem } from '@/services/batchService';

export function TicketsPage(): React.JSX.Element {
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
    const matchesCode = searchQuery === '' || t.code.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesStatus && matchesCode;
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <TicketIcon className="w-6 h-6 text-yellow-500" />
            Inventaire des Tickets Physiques
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Consultation des coupons par lot, état d'activation sur routeur et sessions actives.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={fetchBatchesAndTickets} disabled={loading}>
          <RefreshIcon className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </Button>
      </div>

      {/* Selector & Filters */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-white p-3 rounded-xl border border-slate-200">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Lot de tickets sélectionné
          </label>
          <select
            value={selectedBatchId}
            onChange={(e) => handleSelectBatch(e.target.value)}
            className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
          >
            {batches.map((b) => (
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
            className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
          >
            <option value="all">Tous les statuts</option>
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
              placeholder="Code coupon..."
              className="pl-9 text-xs h-9"
            />
          </div>
        </div>
      </div>

      {/* Tickets Table */}
      <Card className="bg-white border border-slate-200 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Code Ticket / Coupon</th>
                <th className="px-4 py-3">Forfait</th>
                <th className="px-4 py-3">Durée / Valeur</th>
                <th className="px-4 py-3">Statut</th>
                <th className="px-4 py-3">Première Connexion</th>
                <th className="px-4 py-3">Date Expiration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono text-xs">
              {loading ? (
                <tr>
                  <td colSpan={6} className="text-center py-10 font-sans text-slate-400">
                    <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-yellow-500" />
                    Chargement des tickets du lot...
                  </td>
                </tr>
              ) : filteredTickets.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-center py-10 font-sans text-slate-400">
                    <TicketIcon className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    Aucun ticket trouvé pour cette sélection.
                  </td>
                </tr>
              ) : (
                filteredTickets.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-3 font-bold text-slate-900 text-sm">
                      {t.code}
                      {t.password && <span className="text-slate-400 text-xs ml-1 font-normal">/ {t.password}</span>}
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
                    <td className="px-4 py-3 font-sans text-slate-500">
                      {t.firstLoginAt ? new Date(t.firstLoginAt).toLocaleString('fr-FR') : 'Non encore connecté'}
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
export default TicketsPage;
