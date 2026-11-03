import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  PosIcon,
  RefreshIcon,
  WifiZoneIcon,
  TicketIcon,
  BatchIcon,
  ArrowRightIcon,
  WarningIcon,
} from '@/components/icons';
import { vendorService, VendorPointOfSaleData } from '@/services/vendorService';

export function VendorPointsOfSalePage(): React.JSX.Element {
  const [pointsOfSale, setPointsOfSale] = useState<VendorPointOfSaleData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchPointsOfSale = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await vendorService.getPointsOfSale();
      setPointsOfSale(data);
    } catch (err: any) {
      setError(err?.message || 'Erreur lors du chargement de votre point de vente');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPointsOfSale();
  }, [fetchPointsOfSale]);

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* En-tête */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <PosIcon className="w-6 h-6 text-yellow-500" />
            Mon Point de Vente
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Informations sur votre kiosque de vente, zone de couverture Wi-Fi et stock de lots assignés.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={fetchPointsOfSale}
          disabled={loading}
          className="self-start sm:self-auto text-xs"
        >
          <RefreshIcon className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </Button>
      </div>

      {/* Note d'information rôle */}
      <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-xs flex items-center gap-2.5">
        <WifiZoneIcon className="w-4 h-4 text-blue-600 shrink-0" />
        <span>
          Les modifications structurelles (adresse, affectation de zone ou statut) sont gérées par votre administrateur TikWiFi.
        </span>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <WarningIcon className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{error}</span>
          </div>
          <Button size="sm" variant="outline" onClick={fetchPointsOfSale}>
            Réessayer
          </Button>
        </div>
      )}

      {loading ? (
        <div className="py-12 text-center text-xs text-slate-400">
          Chargement des informations du point de vente...
        </div>
      ) : pointsOfSale.length === 0 ? (
        <Card className="p-8 text-center bg-white border border-slate-200">
          <PosIcon className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <h3 className="text-sm font-bold text-slate-800">Aucun point de vente rattaché</h3>
          <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
            Votre compte vendeur n'est actuellement associé à aucun kiosque ou point de distribution. Veuillez contacter votre administrateur pour l'attribution.
          </p>
        </Card>
      ) : (
        <div className="space-y-6">
          {pointsOfSale.map((pos) => (
            <div key={pos.id} className="space-y-4">
              {/* Carte Principale du Point de Vente */}
              <Card className="p-6 bg-white border border-slate-200 shadow-sm">
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 pb-4 border-b border-slate-100">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-lg font-bold text-slate-900">{pos.name}</h2>
                      <Badge variant={pos.status === 'active' ? 'success' : 'warning'} size="sm">
                        {pos.status === 'active' ? 'Opérationnel' : pos.status}
                      </Badge>
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      {pos.location.address} • <span className="font-semibold text-slate-700">{pos.location.city}</span>
                      {pos.location.neighborhood ? ` (${pos.location.neighborhood})` : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <Link to="/vendor/tickets">
                      <Button size="sm" className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold text-xs">
                        <TicketIcon className="w-3.5 h-3.5 mr-1" />
                        Gérer les Tickets
                      </Button>
                    </Link>
                  </div>
                </div>

                {/* Métriques Commerciales du Point de Vente */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-4">
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
                    <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">
                      Lots en Vente
                    </span>
                    <span className="text-xl font-black text-slate-900 mt-1 block">
                      {pos.batchesCount}
                    </span>
                    <span className="text-[10px] text-slate-400">approvisionnés</span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-100">
                    <span className="text-[11px] font-semibold text-emerald-700 uppercase tracking-wider block">
                      Tickets Disponibles
                    </span>
                    <span className="text-xl font-black text-emerald-700 mt-1 block">
                      {pos.ticketsAvailableCount.toLocaleString('fr-FR')}
                    </span>
                    <span className="text-[10px] text-emerald-600">prêts à la remise client</span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-100 col-span-2 sm:col-span-1">
                    <span className="text-[11px] font-semibold text-blue-700 uppercase tracking-wider block">
                      Tickets Consommés
                    </span>
                    <span className="text-xl font-black text-blue-700 mt-1 block">
                      {pos.ticketsSoldCount.toLocaleString('fr-FR')}
                    </span>
                    <span className="text-[10px] text-blue-600">activés sur Hotspot</span>
                  </div>
                </div>
              </Card>

              {/* Récapitulatif des Lots Assignés */}
              <Card className="p-5 bg-white border border-slate-200 shadow-sm">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-3">
                  <div className="flex items-center gap-2">
                    <BatchIcon className="w-4 h-4 text-yellow-600" />
                    <h3 className="text-sm font-bold text-slate-900">Lots de Tickets Attribués</h3>
                  </div>
                  <span className="text-xs text-slate-400 font-medium">{pos.batches.length} lot(s)</span>
                </div>

                {pos.batches.length === 0 ? (
                  <div className="py-6 text-center text-xs text-slate-400">
                    Aucun lot attribué à ce point de vente.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-500 uppercase font-semibold">
                        <tr>
                          <th className="py-2.5 px-3">Numéro du Lot</th>
                          <th className="py-2.5 px-3">Forfait</th>
                          <th className="py-2.5 px-3">Quantité</th>
                          <th className="py-2.5 px-3">Prix Unitaire</th>
                          <th className="py-2.5 px-3">Statut</th>
                          <th className="py-2.5 px-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {pos.batches.map((b) => (
                          <tr key={b.id} className="hover:bg-slate-50/50">
                            <td className="py-3 px-3 font-mono font-bold text-slate-900">
                              {b.batchNumber}
                            </td>
                            <td className="py-3 px-3 font-medium text-slate-700">{b.planName}</td>
                            <td className="py-3 px-3 font-semibold text-slate-900">{b.quantity} coupons</td>
                            <td className="py-3 px-3 font-bold text-yellow-700">
                              {b.unitPriceXOF.toLocaleString('fr-FR')} FCFA
                            </td>
                            <td className="py-3 px-3">
                              <Badge
                                variant={
                                  b.status === 'assigned'
                                    ? 'success'
                                    : b.status === 'closed'
                                    ? 'outline'
                                    : 'warning'
                                }
                                size="sm"
                              >
                                {b.status === 'assigned' ? 'En Vente' : b.status}
                              </Badge>
                            </td>
                            <td className="py-3 px-3 text-right">
                              <Link
                                to={`/vendor/tickets?batchId=${b.id}`}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-yellow-600 hover:text-yellow-700"
                              >
                                Voir tickets <ArrowRightIcon className="w-3 h-3" />
                              </Link>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
