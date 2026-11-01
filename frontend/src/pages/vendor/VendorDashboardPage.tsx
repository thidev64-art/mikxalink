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
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erreur lors du chargement des données vendeur';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchVendorData();
  }, [fetchVendorData]);

  // Calculs synthétiques métier
  const totalStockTickets = batches.reduce(
    (sum, b) => sum + ((b.ticketsGeneratedCount || b.quantity) - (b.ticketsSoldKnownCount || 0) - (b.ticketsDisabledCount || 0)),
    0
  );

  const totalSoldTickets = batches.reduce(
    (sum, b) => sum + (b.ticketsSoldKnownCount || 0),
    0
  );

  const totalCollectedXOF = batches.reduce(
    (sum, b) => sum + (b.collectedAmountXOF || 0),
    0
  );

  const totalRemainingDueXOF = batches.reduce(
    (sum, b) => sum + (b.dueAmountXOF || 0),
    0
  );

  const totalCommissionsDueXOF = commissions.reduce(
    (sum, c) => sum + (c.remainingAmountXOF || 0),
    0
  );

  const totalCommissionsPaidXOF = commissions.reduce(
    (sum, c) => sum + (c.paidAmountXOF || 0),
    0
  );

  return (
    <div className="space-y-6">
      {/* En-tête Mobile-First */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              Espace Vendeur
            </h1>
            <Badge variant="yellow" size="sm">Point de Vente</Badge>
          </div>
          <p className="text-sm text-slate-500 mt-1">
            Bienvenue {user?.fullName || 'Partenaire TikWiFi'} — Suivi de vos stocks et commissions.
          </p>
        </div>

        <Button
          onClick={fetchVendorData}
          variant="outline"
          size="sm"
          className="self-start sm:self-auto flex items-center gap-2 font-medium"
          disabled={loading}
        >
          <RefreshIcon className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </Button>
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-sm flex items-center gap-2">
          <WarningIcon className="w-5 h-5 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Cartes Métriques Clés */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {/* Stock Tickets */}
        <Card className="p-4 bg-white border border-slate-200/80 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Tickets en Stock</span>
              <div className="w-8 h-8 rounded-lg bg-yellow-100 text-yellow-800 flex items-center justify-center font-bold">
                <TicketIcon className="w-4 h-4" />
              </div>
            </div>
            <p className="text-2xl font-black text-slate-900 mt-2">
              {totalStockTickets.toLocaleString('fr-FR')}
            </p>
          </div>
          <div className="text-[11px] text-slate-500 mt-2 pt-2 border-t border-slate-100 flex justify-between">
            <span>Vendus : <strong>{totalSoldTickets}</strong></span>
            <span>Total : {batches.reduce((sum, b) => sum + b.quantity, 0)}</span>
          </div>
        </Card>

        {/* Chiffre d'Affaires Encaissé */}
        <Card className="p-4 bg-white border border-slate-200/80 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Espèces Encaissées</span>
              <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold">
                <BatchIcon className="w-4 h-4" />
              </div>
            </div>
            <p className="text-2xl font-black text-emerald-900 mt-2 font-mono">
              {totalCollectedXOF.toLocaleString('fr-FR')} <span className="text-xs font-sans text-emerald-700">FCFA</span>
            </p>
          </div>
          <div className="text-[11px] text-slate-500 mt-2 pt-2 border-t border-slate-100">
            Reste à reverser : <strong className="text-amber-700 font-mono">{totalRemainingDueXOF.toLocaleString('fr-FR')} FCFA</strong>
          </div>
        </Card>

        {/* Commissions à Recevoir */}
        <Card className="p-4 bg-yellow-50/60 border border-yellow-200/80 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-yellow-800 uppercase tracking-wider">Commissions Dues</span>
              <div className="w-8 h-8 rounded-lg bg-yellow-400 text-slate-950 flex items-center justify-center font-bold shadow-sm">
                <CommissionIcon className="w-4 h-4" />
              </div>
            </div>
            <p className="text-2xl font-black text-yellow-950 mt-2 font-mono">
              {totalCommissionsDueXOF.toLocaleString('fr-FR')} <span className="text-xs font-sans text-yellow-800">FCFA</span>
            </p>
          </div>
          <div className="text-[11px] text-yellow-900 mt-2 pt-2 border-t border-yellow-200/60">
            Déjà versé : <strong className="text-emerald-700 font-mono">{totalCommissionsPaidXOF.toLocaleString('fr-FR')} FCFA</strong>
          </div>
        </Card>

        {/* Points de Vente Rattachés */}
        <Card className="p-4 bg-white border border-slate-200/80 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Mes Kiosques</span>
              <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center font-bold">
                <DashboardIcon className="w-4 h-4" />
              </div>
            </div>
            <p className="text-2xl font-black text-slate-900 mt-2">
              {pointsOfSale.length}
            </p>
          </div>
          <div className="text-[11px] text-slate-500 mt-2 pt-2 border-t border-slate-100 truncate">
            {pointsOfSale[0]?.name || 'Aucun point assigné'}
          </div>
        </Card>
      </div>

      {/* Section Lots Actifs & Actions Rapides */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Liste des Lots en Cours */}
        <div className="lg:col-span-2 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <BatchIcon className="w-4 h-4 text-yellow-500" />
              <span>Lots Physiques en Circulation</span>
            </h2>
            <Link
              to="/vendor/batches"
              className="text-xs font-bold text-yellow-800 hover:text-yellow-950 flex items-center gap-1"
            >
              Voir tous les lots
              <ArrowRightIcon className="w-3 h-3" />
            </Link>
          </div>

          {loading ? (
            <Card className="p-8 text-center text-sm text-slate-500">Chargement des lots...</Card>
          ) : batches.length === 0 ? (
            <Card className="p-8 text-center text-sm text-slate-500 bg-white border border-slate-200">
              Aucun lot de tickets ne vous est actuellement assigné.
            </Card>
          ) : (
            <div className="space-y-3">
              {batches.slice(0, 5).map((batch) => {
                const total = batch.ticketsGeneratedCount || batch.quantity;
                const sold = batch.ticketsSoldKnownCount || 0;
                const remaining = total - sold - (batch.ticketsDisabledCount || 0);
                const percentSold = total > 0 ? Math.round((sold / total) * 100) : 0;

                return (
                  <Card key={batch.id} className="p-4 bg-white border border-slate-200/80 shadow-sm hover:border-yellow-400 transition-colors">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-sm text-slate-900">{batch.batchNumber}</span>
                          <Badge variant="outline" size="sm">{batch.planName || 'Forfait'}</Badge>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {batch.pointOfSaleName || 'Point de Vente'} &bull; {batch.unitPriceXOF.toLocaleString('fr-FR')} FCFA / ticket
                        </p>
                      </div>

                      <div className="text-right">
                        <span className="text-xs font-bold text-slate-900 font-mono">
                          {remaining} restants
                        </span>
                        <span className="text-[11px] text-slate-400 block">sur {total} reçus</span>
                      </div>
                    </div>

                    {/* Barre de Progression de Vente */}
                    <div className="mt-2">
                      <div className="flex justify-between text-[11px] text-slate-500 mb-1">
                        <span>Progression des ventes</span>
                        <span className="font-bold text-slate-700">{percentSold}%</span>
                      </div>
                      <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                        <div
                          className="bg-yellow-400 h-2 rounded-full transition-all duration-500"
                          style={{ width: `${percentSold}%` }}
                        />
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>

        {/* Raccourcis Opérationnels Vendeur */}
        <div className="space-y-4">
          <h2 className="text-base font-bold text-slate-900">Raccourcis Terrain</h2>

          <div className="space-y-2.5">
            <Link
              to="/vendor/tickets"
              className="flex items-center justify-between p-3.5 bg-white border border-slate-200 rounded-xl hover:border-yellow-400 hover:shadow-sm transition-all group"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-yellow-100 text-yellow-800 flex items-center justify-center font-bold">
                  <TicketIcon className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900 group-hover:text-black">
                    Consulter mes Tickets
                  </div>
                  <div className="text-xs text-slate-500">Rechercher un code ou vérifier l'état</div>
                </div>
              </div>
              <ArrowRightIcon className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform" />
            </Link>

            <Link
              to="/vendor/discrepancies"
              className="flex items-center justify-between p-3.5 bg-white border border-slate-200 rounded-xl hover:border-yellow-400 hover:shadow-sm transition-all group"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center font-bold">
                  <WarningIcon className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900 group-hover:text-black">
                    Déclarer un Écart
                  </div>
                  <div className="text-xs text-slate-500">Ticket abîmé, perdu ou déficit caisse</div>
                </div>
              </div>
              <ArrowRightIcon className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform" />
            </Link>

            <Link
              to="/vendor/commissions"
              className="flex items-center justify-between p-3.5 bg-white border border-slate-200 rounded-xl hover:border-yellow-400 hover:shadow-sm transition-all group"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold">
                  <CommissionIcon className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900 group-hover:text-black">
                    Mes Commissions
                  </div>
                  <div className="text-xs text-slate-500">Historique des versements reçus</div>
                </div>
              </div>
              <ArrowRightIcon className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform" />
            </Link>
          </div>

          {/* Note d'information terrain */}
          <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl text-xs text-slate-600 space-y-1">
            <span className="font-bold text-slate-800 block">Assistance Gestionnaire :</span>
            <span>
              Besoin de tickets supplémentaires ou d'un versement ? Contactez directement l'administrateur TikWiFi de votre zone.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
export default VendorDashboardPage;
