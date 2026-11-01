import React, { useState, useEffect, useCallback } from 'react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { PosIcon, RefreshIcon, WifiZoneIcon, SearchIcon } from '@/components/icons';
import { infrastructureService, PointOfSaleItem } from '@/services/infrastructureService';

export function VendorPointsOfSalePage(): React.JSX.Element {
  const [pointsOfSale, setPointsOfSale] = useState<PointOfSaleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  const fetchPointsOfSale = useCallback(async () => {
    setLoading(true);
    try {
      const data = await infrastructureService.listPointsOfSale();
      setPointsOfSale(data);
    } catch {
      setPointsOfSale([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPointsOfSale();
  }, [fetchPointsOfSale]);

  const filteredPOS = pointsOfSale.filter((pos) => {
    const q = searchQuery.toLowerCase();
    return (
      searchQuery === '' ||
      pos.name.toLowerCase().includes(q) ||
      pos.location.city.toLowerCase().includes(q) ||
      pos.location.address.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <PosIcon className="w-5 h-5 sm:w-6 sm:h-6 text-yellow-500" />
            Mes Points de Vente Assignés
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Lieux physiques où vous êtes autorisé à commercialiser et distribuer des tickets Wi-Fi.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={fetchPointsOfSale}
          disabled={loading}
          className="text-xs self-start sm:self-auto"
        >
          <RefreshIcon className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </Button>
      </div>

      <div className="flex items-center justify-between bg-white p-3 rounded-xl border border-slate-200">
        <div className="relative w-full sm:w-72">
          <SearchIcon className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher nom, ville, adresse..."
            className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-400"
          />
        </div>
        <span className="text-xs text-slate-500 font-medium">
          {filteredPOS.length} point{filteredPOS.length > 1 ? 's' : ''} de vente
        </span>
      </div>

      {loading ? (
        <div className="text-center py-12 text-slate-400 text-xs">
          <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-yellow-500" />
          Chargement de vos points de vente...
        </div>
      ) : filteredPOS.length === 0 ? (
        <div className="text-center py-12 bg-white border border-slate-200 rounded-xl">
          <PosIcon className="w-10 h-10 mx-auto mb-2 text-slate-300" />
          <p className="text-sm font-semibold text-slate-700">Aucun point de vente assigné</p>
          <p className="text-xs text-slate-400 mt-1">
            Contactez votre administrateur pour l'affectation à un point de distribution.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredPOS.map((pos) => (
            <Card key={pos.id} className="p-5 bg-white border border-slate-200 shadow-sm flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-yellow-100 text-yellow-700 flex items-center justify-center font-bold">
                      <PosIcon className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-slate-900">{pos.name}</h3>
                      <span className="text-xs text-slate-400 font-mono">ID: {pos.id.slice(-8)}</span>
                    </div>
                  </div>
                  <Badge variant={pos.status === 'active' ? 'success' : 'outline'}>
                    {pos.status === 'active' ? 'Actif' : 'Inactif'}
                  </Badge>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 space-y-2 text-xs text-slate-600">
                  <div className="flex items-center gap-2">
                    <WifiZoneIcon className="w-4 h-4 text-slate-400 shrink-0" />
                    <span>Zone Wi-Fi : <strong className="text-slate-800">{pos.zoneId}</strong></span>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="text-slate-400 shrink-0">📍</span>
                    <span>{pos.location.address}, <strong>{pos.location.city}</strong></span>
                  </div>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
export default VendorPointsOfSalePage;

