import React, { useState, useEffect, useCallback } from 'react';
import {
  WifiZoneIcon,
  AddIcon,
  RefreshIcon,
  SearchIcon,
  RouterIcon,
  NetworkOnlineIcon,
} from '@/components/icons';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import { infrastructureService, WifiZoneItem } from '@/services/infrastructureService';

export function WifiZonesPage(): React.JSX.Element {
  const [zones, setZones] = useState<WifiZoneItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [form, setForm] = useState({
    name: '',
    description: '',
  });

  const fetchZones = useCallback(async () => {
    setLoading(true);
    try {
      const data = await infrastructureService.listWifiZones();
      setZones(data);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Erreur lors du chargement des zones Wi-Fi' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchZones();
  }, [fetchZones]);

  const handleCreateZone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name) return;

    setActionLoading(true);
    try {
      await infrastructureService.createWifiZone({
        name: form.name,
        description: form.description || undefined,
        routerIds: [],
      });
      setFeedback({ type: 'success', message: `Zone Wi-Fi "${form.name}" créée avec succès !` });
      setIsCreateModalOpen(false);
      setForm({ name: '', description: '' });
      fetchZones();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec de création de la zone' });
    } finally {
      setActionLoading(false);
    }
  };

  const filteredZones = zones.filter((z) =>
    z.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    (z.description && z.description.toLowerCase().includes(searchQuery.toLowerCase()))
  );

  return (
    <div className="space-y-6">
      {/* Toast Feedback */}
      {feedback && (
        <div
          className={`flex items-center justify-between p-4 rounded-xl text-sm font-medium ${
            feedback.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-red-50 text-red-800 border border-red-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button onClick={() => setFeedback(null)} className="text-slate-400 hover:text-slate-600 font-bold ml-4">
            ×
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <WifiZoneIcon className="w-6 h-6 text-yellow-500" />
            Zones de Couverture Wi-Fi
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Découpage territorial, secteurs Hotspot et regroupement logique des routeurs MikroTik.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={fetchZones} disabled={loading}>
            <RefreshIcon className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </Button>
          <Button size="sm" onClick={() => setIsCreateModalOpen(true)}>
            <AddIcon className="w-4 h-4 mr-1.5" />
            Nouvelle Zone
          </Button>
        </div>
      </div>

      {/* Search & Counter */}
      <div className="flex items-center justify-between bg-white p-3 rounded-xl border border-slate-200">
        <div className="relative w-full sm:w-72">
          <SearchIcon className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher une zone Wi-Fi..."
            className="pl-9 text-xs h-9"
          />
        </div>
        <span className="text-xs text-slate-500 font-medium">
          {filteredZones.length} zone{filteredZones.length > 1 ? 's' : ''} active{filteredZones.length > 1 ? 's' : ''}
        </span>
      </div>

      {/* Zones Grid */}
      {loading ? (
        <div className="text-center py-16 text-slate-400">
          <RefreshIcon className="w-8 h-8 animate-spin mx-auto mb-2 text-yellow-500" />
          Chargement des zones...
        </div>
      ) : filteredZones.length === 0 ? (
        <div className="text-center py-16 bg-white border border-slate-200 rounded-xl">
          <WifiZoneIcon className="w-10 h-10 mx-auto mb-2 text-slate-300" />
          <p className="text-sm font-semibold text-slate-700">Aucune zone Wi-Fi trouvée</p>
          <p className="text-xs text-slate-400 mt-1">Ajoutez votre première zone géographique de diffusion Hotspot.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredZones.map((zone) => (
            <Card key={zone.id} className="p-5 bg-white border border-slate-200 shadow-sm flex flex-col justify-between hover:shadow-md transition-shadow">
              <div>
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-9 h-9 rounded-lg bg-yellow-100 flex items-center justify-center text-yellow-600">
                      <NetworkOnlineIcon className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-slate-900">{zone.name}</h3>
                      <span className="text-[11px] font-mono text-slate-400">ID: {zone.id.slice(-8)}</span>
                    </div>
                  </div>
                  <Badge variant={zone.status === 'active' ? 'success' : 'outline'}>
                    {zone.status === 'active' ? 'Active' : 'Inactive'}
                  </Badge>
                </div>

                <p className="text-xs text-slate-600 mt-3 line-clamp-2">
                  {zone.description || 'Aucune description spécifique renseignée.'}
                </p>

                <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                  <span className="flex items-center gap-1">
                    <RouterIcon className="w-3.5 h-3.5 text-slate-400" />
                    Routeurs rattachés
                  </span>
                  <span className="font-semibold text-slate-800">
                    {zone.routerIds?.length || 0} routeur{zone.routerIds?.length > 1 ? 's' : ''}
                  </span>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Modal Créer Zone */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        title="Créer une Zone Wi-Fi"
        description="Définissez un nouveau secteur de couverture pour vos points de vente et routeurs."
      >
        <form onSubmit={handleCreateZone} className="space-y-4 pt-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Nom de la Zone *
            </label>
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Ex: Zone Université, Grand Marché, Quartier Résidentiel..."
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Description géographique / Couverture
            </label>
            <Input
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Ex: Rayon de 300 mètres autour de la place publique"
            />
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsCreateModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading}>
              {actionLoading ? 'Création...' : 'Créer la zone'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
export default WifiZonesPage;
