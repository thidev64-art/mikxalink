import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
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
  TicketSalePreview,
} from '@/services/vendorService';

const statusBadgeMap: Record<string, { label: string; variant: 'default' | 'success' | 'warning' | 'error' | 'outline' }> = {
  available: { label: 'Disponible', variant: 'success' },
  assigned: { label: 'En Stock', variant: 'default' },
  active: { label: 'En Cours (Actif)', variant: 'warning' },
  sold: { label: 'Vendu / Consommé', variant: 'outline' },
  exhausted: { label: 'Épuisé', variant: 'outline' },
  expired: { label: 'Expiré', variant: 'error' },
  disabled: { label: 'Désactivé', variant: 'error' },
};

export function VendorTicketsPage(): React.JSX.Element {
  const [searchParams] = useSearchParams();
  const [tickets, setTickets] = useState<VendorTicketItem[]>([]);
  const [totalTickets, setTotalTickets] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modal Vente / Remise de ticket
  const [saleModalOpen, setSaleModalOpen] = useState(false);
  const [saleTicket, setSaleTicket] = useState<TicketSalePreview | null>(null);
  const [saleLoading, setSaleLoading] = useState(false);
  const [copySuccess, setCopySuccess] = useState(false);

  // Récupération des tickets
  const fetchTickets = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const batchId = searchParams.get('batchId') || undefined;
      const res = await vendorService.getTickets({
        page,
        limit: 30,
        status: statusFilter !== 'all' ? statusFilter : undefined,
        search: searchQuery || undefined,
        batchId,
      });

      setTickets(res.items);
      setTotalTickets(res.total);
      setTotalPages(res.totalPages);
    } catch (err: any) {
      setError(err?.message || 'Erreur lors du chargement des tickets');
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, searchQuery, searchParams]);

  useEffect(() => {
    fetchTickets();
  }, [fetchTickets]);

  // Déclencheur action vente rapide depuis URL query ?action=sell
  useEffect(() => {
    if (searchParams.get('action') === 'sell' && tickets.length > 0 && !saleModalOpen) {
      const firstAvailable = tickets.find((t) => t.status === 'available');
      if (firstAvailable) {
        handleOpenSaleModal(firstAvailable.id);
      }
    }
  }, [searchParams, tickets]);

  const handleOpenSaleModal = async (ticketIdOrCode: string) => {
    setSaleLoading(true);
    setSaleModalOpen(true);
    setCopySuccess(false);
    try {
      const preview = await vendorService.getTicketForSale(ticketIdOrCode);
      setSaleTicket(preview);
    } catch (err: any) {
      setError(err?.message || 'Impossible de charger le ticket pour la vente');
      setSaleModalOpen(false);
    } finally {
      setSaleLoading(false);
    }
  };

  const handleCopyCode = () => {
    if (!saleTicket) return;
    const textToCopy = `Code Wi-Fi TikWiFi: ${saleTicket.code}${
      saleTicket.password ? ` | MDP: ${saleTicket.password}` : ''
    } (${saleTicket.planName} - ${saleTicket.priceAmountXOF} FCFA)`;

    navigator.clipboard.writeText(textToCopy);
    setCopySuccess(true);
    setTimeout(() => setCopySuccess(false), 2500);
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* En-tête */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <TicketIcon className="w-6 h-6 text-yellow-500" />
            Mes Tickets Wi-Fi
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Inventaire de vos coupons physiques : remise directe aux clients et suivi des consommations.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={fetchTickets}
            disabled={loading}
            className="text-xs"
          >
            <RefreshIcon className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </Button>

          {tickets.some((t) => t.status === 'available') && (
            <Button
              size="sm"
              onClick={() => {
                const firstAvailable = tickets.find((t) => t.status === 'available');
                if (firstAvailable) handleOpenSaleModal(firstAvailable.id);
              }}
              className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold text-xs"
            >
              Vendre un Ticket
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <WarningIcon className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{error}</span>
          </div>
          <Button size="sm" variant="outline" onClick={fetchTickets}>
            Réessayer
          </Button>
        </div>
      )}

      {/* Barre de Recherche et Filtres par Statut */}
      <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        {/* Onglets Filtres */}
        <div className="flex overflow-x-auto gap-1 p-1 bg-slate-100 rounded-xl text-xs">
          {[
            { id: 'all', label: 'Tous' },
            { id: 'available', label: 'Disponibles' },
            { id: 'active', label: 'En Cours' },
            { id: 'sold', label: 'Consommés' },
            { id: 'expired', label: 'Expirés' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => {
                setStatusFilter(tab.id);
                setPage(1);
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

        {/* Champ de recherche */}
        <div className="relative w-full md:w-72">
          <SearchIcon className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <Input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Rechercher par code..."
            className="pl-9 text-xs"
          />
        </div>
      </div>

      {/* Tableau / Cartes des tickets */}
      <Card className="bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-16 text-center text-xs text-slate-400">Chargement de vos tickets...</div>
        ) : tickets.length === 0 ? (
          <div className="py-16 text-center text-xs text-slate-500">
            <TicketIcon className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            Aucun ticket trouvé pour ces critères de recherche.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase font-semibold border-b border-slate-100">
                <tr>
                  <th className="py-3 px-4">Code Ticket</th>
                  <th className="py-3 px-4">Forfait</th>
                  <th className="py-3 px-4">Prix Client</th>
                  <th className="py-3 px-4">Durée</th>
                  <th className="py-3 px-4">Statut</th>
                  <th className="py-3 px-4 text-right">Action Vente</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tickets.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/50">
                    <td className="py-3 px-4 font-mono font-bold text-slate-900">
                      {t.code}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-700">{t.planName}</td>
                    <td className="py-3 px-4 font-bold text-yellow-700">
                      {t.priceAmountXOF.toLocaleString('fr-FR')} FCFA
                    </td>
                    <td className="py-3 px-4 text-slate-600">{t.durationMinutes} min</td>
                    <td className="py-3 px-4">
                      <Badge
                        variant={statusBadgeMap[t.status]?.variant || 'outline'}
                        size="sm"
                      >
                        {statusBadgeMap[t.status]?.label || t.status}
                      </Badge>
                    </td>
                    <td className="py-3 px-4 text-right">
                      {t.status === 'available' ? (
                        <Button
                          size="sm"
                          onClick={() => handleOpenSaleModal(t.id)}
                          className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold text-[11px] py-1 px-2.5"
                        >
                          Remettre au client
                        </Button>
                      ) : (
                        <button
                          onClick={() => handleOpenSaleModal(t.id)}
                          className="text-slate-400 hover:text-slate-700 inline-flex items-center gap-1 text-[11px] font-medium"
                        >
                          <ViewIcon className="w-3.5 h-3.5" /> Voir détail
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="p-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <span>
              Page {page} sur {totalPages} ({totalTickets} tickets au total)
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

      {/* MODAL VENTE / REMISE SÉCURISÉE DU TICKET */}
      <Modal
        isOpen={saleModalOpen}
        onClose={() => setSaleModalOpen(false)}
        title="Détails du Ticket pour le Client"
      >
        {saleLoading ? (
          <div className="py-8 text-center text-xs text-slate-400">Chargement du ticket...</div>
        ) : !saleTicket ? (
          <div className="py-8 text-center text-xs text-red-500">Ticket indisponible</div>
        ) : (
          <div className="space-y-4 text-xs">
            {/* Encadré Grand Format Code & Mot de passe */}
            <div className="p-5 rounded-2xl bg-yellow-50 border-2 border-yellow-300 text-center space-y-2">
              <span className="text-[11px] font-bold text-yellow-800 uppercase tracking-widest block">
                CODE DE CONNEXION HOTSPOT
              </span>
              <div className="text-3xl sm:text-4xl font-black font-mono tracking-wider text-slate-950">
                {saleTicket.code}
              </div>
              {saleTicket.password && saleTicket.password !== saleTicket.code && (
                <div className="text-sm font-mono text-slate-600">
                  Mot de passe : <span className="font-bold text-slate-900">{saleTicket.password}</span>
                </div>
              )}
            </div>

            {/* Récapitulatif Commercial & Encaissement */}
            <div className="grid grid-cols-2 gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-100">
              <div>
                <span className="text-slate-500 text-[11px] block">Forfait :</span>
                <span className="font-bold text-slate-900">{saleTicket.planName}</span>
              </div>
              <div className="text-right">
                <span className="text-slate-500 text-[11px] block">Prix à encaisser :</span>
                <span className="font-extrabold text-emerald-700 text-sm">
                  {saleTicket.priceAmountXOF.toLocaleString('fr-FR')} FCFA
                </span>
              </div>
            </div>

            {/* Instructions de connexion simples */}
            <div className="p-3.5 rounded-xl bg-slate-100 text-slate-700 text-[11px] space-y-1">
              <span className="font-bold text-slate-900 block">Instructions pour le client :</span>
              <p className="whitespace-pre-line leading-relaxed">{saleTicket.instructions}</p>
            </div>

            {/* Note métier stricte */}
            <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[10px]">
              <strong>Règle métier TikWiFi :</strong> La vente est automatiquement validée et votre commission comptabilisée dès la 1ère connexion réussie du client sur le réseau Wi-Fi.
            </div>

            {/* Actions */}
            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSaleModalOpen(false)}
              >
                Fermer
              </Button>
              <Button
                size="sm"
                onClick={handleCopyCode}
                className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold"
              >
                {copySuccess ? 'Copié dans le presse-papiers !' : 'Copier le code'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
