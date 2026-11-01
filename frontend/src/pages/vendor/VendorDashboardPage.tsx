import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  DashboardIcon,
  TicketIcon,
  BatchIcon,
  CommissionIcon,
  RefreshIcon,
  ArrowRightIcon,
  WarningIcon,
} from '@/components/icons';
import { batchService, TicketBatchItem } from '@/services/batchService';
import { infrastructureService, PointOfSaleItem } from '@/services/infrastructureService';
import { commissionService, CommissionItem } from '@/services/commissionService';
import { useAuthUser } from '@/hooks/useAuthUser';

export function VendorDashboardPage(): React.JSX.Element {
  const { user } = useAuthUser();
  const [batches, setBatches] = useState<TicketBatchItem[]>([]);
  const [pointsOfSale, setPointsOfSale] = useState<PointOfSaleItem[]>([]);
  const [commissions, setCommissions] = useState<CommissionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchVendorData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [fetchedBatches, fetchedPos, fetchedCommissions] = await Promise.all([
        batchService.listBatches().catch(() => []),
        infrastructureService.listPointsOfSale().catch(() => []),
        commissionService.listCommissions().catch(() => []),
      ]);

      setBatches(fetchedBatches);
      setPointsOfSale(fetchedPos);
      setCommissions(fetchedCommissions);
    } catch (err: any) {
      setError(err?.message || 'Erreur lors du chargement des données vendeur');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchVendorData();
  }, [fetchVendorData]);

  // Calculs en temps réel
  const totalStockTickets = batches.reduce((sum, b) => {
    const sold = b.ticketsSoldKnownCount || (b.ticketsActiveCount || 0) + (b.ticketsExhaustedCount || 0);
    const disabled = b.ticketsDisabledCount || 0;
    const available = Math.max(0, b.quantity - sold - disabled);
    return sum + (b.status !== 'closed' && b.status !== 'settled' ? available : 0);
  }, 0);

  const totalSoldTickets = batches.reduce((sum, b) => {
    const sold = b.ticketsSoldKnownCount || (b.ticketsActiveCount || 0) + (b.ticketsExhaustedCount || 0);
    return sum + sold;
  }, 0);

  const totalCommissionsEarned = commissions.reduce((sum, c) => sum + (c.amountXOF || 0), 0);
  const totalCommissionsRemaining = commissions.reduce((sum, c) => sum + (c.remainingAmountXOF || 0), 0);
  const totalCommissionsPaid = commissions.reduce((sum, c) => sum + (c.paidAmountXOF || 0), 0);

  return (
    <div className="space-y-5">
      {/* En-tête Mobile-First */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
              <DashboardIcon className="w-5 h-5 sm:w-6 sm:h-6 text-yellow-500" />
              Espace Vendeur
            </h1>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Bienvenue, <strong>{user?.fullName || 'Vendeur Partenaire'}</strong>. Suivez vos ventes et coupons disponibles.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={fetchVendorData}
          disabled={loading}
          className="text-xs self-start sm:self-auto"
        >
          <RefreshIcon className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </Button>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <WarningIcon className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{error}</span>
          </div>
          <Button size="sm" variant="outline" onClick={fetchVendorData}>
            Réessayer
          </Button>
        </div>
      )}

      {/* Cartes d'indicateurs clés Vendeur */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {/* Carte 1 : Stock disponible en rayon */}
        <div className="bg-slate-950 text-white p-5 rounded-2xl shadow-sm border border-slate-900 flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Tickets en Rayon
            </span>
            <div className="w-8 h-8 rounded-lg bg-slate-800 text-yellow-400 flex items-center justify-center">
              <TicketIcon className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl sm:text-3xl font-black text-yellow-400 tracking-tight">
              {loading ? '...' : totalStockTickets.toLocaleString('fr-FR')}
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              Coupons physiques prêts à être remis
            </div>
          </div>
        </div>

        {/* Carte 2 : Tickets activés / vendus */}
        <Card className="p-5 bg-white border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Ventes Confirmées
            </span>
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <TicketIcon className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl sm:text-3xl font-black text-emerald-600 tracking-tight">
              {loading ? '...' : totalSoldTickets.toLocaleString('fr-FR')}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              Activés par première connexion client
            </div>
          </div>
        </Card>

        {/* Carte 3 : Solde Commissions à percevoir */}
        <Card className="p-5 bg-white border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Commissions à Percevoir
            </span>
            <div className="w-8 h-8 rounded-lg bg-yellow-50 text-yellow-600 flex items-center justify-center">
              <CommissionIcon className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              {loading ? '...' : `${totalCommissionsRemaining.toLocaleString('fr-FR')} FCFA`}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              Gains cumulés : {totalCommissionsEarned.toLocaleString('fr-FR')} FCFA
            </div>
          </div>
        </Card>

        {/* Carte 4 : Commissions déjà payées */}
        <Card className="p-5 bg-white border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Commissions Déjà Reçues
            </span>
            <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <CommissionIcon className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              {loading ? '...' : `${totalCommissionsPaid.toLocaleString('fr-FR')} FCFA`}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              {pointsOfSale.length} point{pointsOfSale.length > 1 ? 's' : ''} de vente rattaché{pointsOfSale.length > 1 ? 's' : ''}
            </div>
          </div>
        </Card>
      </div>

      {/* Raccourcis d'action Mobile */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Link
          to="/vendor/tickets"
          className="p-4 rounded-xl border border-slate-200 bg-white hover:border-yellow-400 hover:shadow-sm transition-all flex items-center justify-between"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-yellow-400 text-slate-950 flex items-center justify-center font-bold">
              <TicketIcon className="w-5 h-5" />
            </div>
            <div>
              <span className="font-bold text-sm text-slate-900 block">Consulter mes Tickets</span>
              <span className="text-xs text-slate-500">Vérifier un code coupon client</span>
            </div>
          </div>
          <ArrowRightIcon className="w-4 h-4 text-slate-400" />
        </Link>

        <Link
          to="/vendor/batches"
          className="p-4 rounded-xl border border-slate-200 bg-white hover:border-yellow-400 hover:shadow-sm transition-all flex items-center justify-between"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center font-bold">
              <BatchIcon className="w-5 h-5" />
            </div>
            <div>
              <span className="font-bold text-sm text-slate-900 block">Mes Lots Attribués</span>
              <span className="text-xs text-slate-500">Suivre les stocks et remises</span>
            </div>
          </div>
          <ArrowRightIcon className="w-4 h-4 text-slate-400" />
        </Link>

        <Link
          to="/vendor/discrepancies"
          className="p-4 rounded-xl border border-slate-200 bg-white hover:border-amber-400 hover:shadow-sm transition-all flex items-center justify-between"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center font-bold">
              <WarningIcon className="w-5 h-5" />
            </div>
            <div>
              <span className="font-bold text-sm text-slate-900 block">Signaler un Incident</span>
              <span className="text-xs text-slate-500">Coupon perdu ou abîmé</span>
            </div>
          </div>
          <ArrowRightIcon className="w-4 h-4 text-slate-400" />
        </Link>
      </div>

      {/* Tableau des lots en cours */}
      <Card className="p-4 sm:p-5 bg-white border border-slate-200 shadow-sm">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Mes Lots en Cours de Vente</h3>
            <p className="text-xs text-slate-500">Progression des ventes par carnet de tickets</p>
          </div>
          <Link to="/vendor/batches" className="text-xs font-semibold text-yellow-600 hover:text-yellow-700">
            Voir tous →
          </Link>
        </div>

        {loading ? (
          <div className="text-center py-8 text-slate-400 text-xs">
            <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-yellow-500" />
            Chargement de vos lots...
          </div>
        ) : batches.length === 0 ? (
          <div className="text-center py-8 text-slate-400 text-xs">
            <BatchIcon className="w-8 h-8 mx-auto mb-2 text-slate-300" />
            Aucun lot ne vous est attribué pour l'instant.
          </div>
        ) : (
          <div className="space-y-3">
            {batches.slice(0, 5).map((batch) => {
              const sold = batch.ticketsSoldKnownCount || (batch.ticketsActiveCount || 0) + (batch.ticketsExhaustedCount || 0);
              const percent = Math.min(100, Math.round((sold / batch.quantity) * 100));

              return (
                <div key={batch.id} className="p-3 rounded-xl border border-slate-100 bg-slate-50/60 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-slate-900">
                        {batch.batchNumber}
                      </span>
                      <Badge variant="yellow" size="sm">{batch.planName || 'Forfait'}</Badge>
                      <Badge variant="outline" size="sm">{batch.status}</Badge>
                    </div>
                    <div className="text-slate-500 mt-1">
                      Point de vente : <strong>{batch.pointOfSaleName || batch.pointOfSaleId}</strong> • Valeur : {batch.totalNominalValueXOF} FCFA
                    </div>
                  </div>

                  <div className="sm:text-right min-w-[140px]">
                    <div className="font-semibold text-slate-800">
                      {sold} / {batch.quantity} tickets vendus ({percent}%)
                    </div>
                    <div className="w-full bg-slate-200 h-2 rounded-full mt-1.5 overflow-hidden">
                      <div
                        className="bg-yellow-400 h-full rounded-full transition-all"
                        style={{ width: `${percent}%` }}
                      ></div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
export default VendorDashboardPage;

