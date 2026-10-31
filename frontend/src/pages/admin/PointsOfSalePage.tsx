import React, { useState, useEffect, useCallback } from 'react';
import {
  PosIcon,
  AddIcon,
  RefreshIcon,
  SearchIcon,
  WifiZoneIcon,
  NetworkOnlineIcon,
} from '@/components/icons';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import { infrastructureService, PointOfSaleItem, WifiZoneItem, VendorItem } from '@/services/infrastructureService';

export function PointsOfSalePage(): React.JSX.Element {
  const [pointsOfSale, setPointsOfSale] = useState<PointOfSaleItem[]>([]);
  const [zones, setZones] = useState<WifiZoneItem[]>([]);
  const [vendors, setVendors] = useState<VendorItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [form, setForm] = useState({
    name: '',
    zoneId: '',
    assignedVendorId: '',
    address: '',
    city: 'Cotonou',
    neighborhood: '',
    notes: '',
  });

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [posData, zonesData, vendorsData] = await Promise.all([
        infrastructureService.listPointsOfSale(),
        infrastructureService.listWifiZones(),
        infrastructureService.listVendors(),
      ]);
      setPointsOfSale(posData);
      setZones(zonesData);
      setVendors(vendorsData);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Erreur lors du chargement des points de vente' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleCreatePos = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name || !form.zoneId || !form.address || !form.city) {
      setFeedback({ type: 'error', message: 'Veuillez remplir tous les champs obligatoires' });
      return;
    }

    setActionLoading(true);
    try {
      await infrastructureService.createPointOfSale({
        name: form.name,
        zoneId: form.zoneId,
        assignedVendorId: form.assignedVendorId || null,
        location: {
          address: form.address,
          city: form.city,
          neighborhood: form.neighborhood || undefined,
          notes: form.notes || undefined,
        },
      });
      setFeedback({ type: 'success', message: `Point de vente "${form.name}" créé avec succès !` });
      setIsCreateModalOpen(false);
      setForm({
        name: '',
        zoneId: '',
        assignedVendorId: '',
        address: '',
        city: 'Cotonou',
        neighborhood: '',
        notes: '',
      });
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec de création du point de vente' });
    } finally {
      setActionLoading(false);
    }
  };

  const filteredPos = pointsOfSale.filter((pos) =>
    pos.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    pos.location.city.toLowerCase().includes(searchQuery.toLowerCase()) ||
    pos.location.address.toLowerCase().includes(searchQuery.toLowerCase())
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
            <PosIcon className="w-6 h-6 text-yellow-500" />
            Points de Vente Physiques
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Boutiques partenaires, kiosques de distribution et affectation aux zones de couverture Wi-Fi.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={fetchData} disabled={loading}>
            <RefreshIcon className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </Button>
          <Button size="sm" onClick={() => setIsCreateModalOpen(true)}>
            <AddIcon className="w-4 h-4 mr-1.5" />
            Nouveau Point de Vente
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
            placeholder="Rechercher par nom, ville, quartier..."
            className="pl-9 text-xs h-9"
          />
        </div>
        <span className="text-xs text-slate-500 font-medium">
          {filteredPos.length} point{filteredPos.length > 1 ? 's' : ''} de vente
        </span>
      </div>

      {/* POS Table */}
      <Card className="bg-white border border-slate-200 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Point de Vente</th>
                <th className="px-4 py-3">Zone Wi-Fi</th>
                <th className="px-4 py-3">Localisation</th>
                <th className="px-4 py-3">Vendeur Assigné</th>
                <th className="px-4 py-3">Statut</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={5} className="text-center py-10 text-slate-400">
                    <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-yellow-500" />
                    Chargement des points de vente...
                  </td>
                </tr>
              ) : filteredPos.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-center py-10 text-slate-400">
                    <PosIcon className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    Aucun point de vente enregistré.
                  </td>
                </tr>
              ) : (
                filteredPos.map((pos) => {
                  const zone = zones.find((z) => z.id === pos.zoneId);
                  const vendor = vendors.find((v) => v.id === pos.assignedVendorId);
                  return (
                    <tr key={pos.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{pos.name}</div>
                        <div className="text-xs text-slate-400 font-mono">ID: {pos.id.slice(-8)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5 text-slate-800 font-medium">
                          <NetworkOnlineIcon className="w-3.5 h-3.5 text-yellow-500" />
                          {zone?.name || pos.zoneId}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5 text-slate-700">
                          <WifiZoneIcon className="w-3.5 h-3.5 text-slate-400" />
                          <span>{pos.location.address}, {pos.location.city}</span>
                        </div>
                        {pos.location.neighborhood && (
                          <div className="text-xs text-slate-400 ml-5">{pos.location.neighborhood}</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {vendor ? (
                          <div>
                            <span className="font-medium text-slate-800">{vendor.businessName || vendor.contactName}</span>
                            <span className="block text-xs text-slate-400">{vendor.phone}</span>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400 italic">Non assigné</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={pos.status === 'active' ? 'success' : 'outline'}>
                          {pos.status === 'active' ? 'Actif' : pos.status}
                        </Badge>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Modal Créer Point de Vente */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        title="Nouveau Point de Vente"
        description="Enregistrez un nouveau point de distribution physique rattaché à une zone Wi-Fi."
      >
        <form onSubmit={handleCreatePos} className="space-y-4 pt-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Nom de l'Établissement / Kiosque *
            </label>
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Ex: Kiosque Marché Dantokpa, Boutique Télécoms..."
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Zone Wi-Fi de Couverture *
            </label>
            <select
              value={form.zoneId}
              onChange={(e) => setForm({ ...form, zoneId: e.target.value })}
              className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
              required
            >
              <option value="">Sélectionnez la zone...</option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Adresse physique *
              </label>
              <Input
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                placeholder="Ex: Allée 4, Porte 12"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Ville *
              </label>
              <Input
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Quartier / Repère
            </label>
            <Input
              value={form.neighborhood}
              onChange={(e) => setForm({ ...form, neighborhood: e.target.value })}
              placeholder="Ex: À côté de la pharmacie..."
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Vendeur Gérant (Optionnel)
            </label>
            <select
              value={form.assignedVendorId}
              onChange={(e) => setForm({ ...form, assignedVendorId: e.target.value })}
              className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
            >
              <option value="">Aucun vendeur assigné pour l'instant</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.businessName || v.contactName} ({v.phone})
                </option>
              ))}
            </select>
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsCreateModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading}>
              {actionLoading ? 'Création...' : 'Créer le point de vente'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
export default PointsOfSalePage;
