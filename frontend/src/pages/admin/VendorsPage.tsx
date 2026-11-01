import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  VendorIcon,
  AddIcon,
  RefreshIcon,
  SearchIcon,
  EditIcon,
  PosIcon,
    } from '@/components/icons';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import { infrastructureService, VendorItem, PointOfSaleItem } from '@/services/infrastructureService';

export function VendorsPage(): React.JSX.Element {
  const [vendors, setVendors] = useState<VendorItem[]>([]);
  const [posList, setPosList] = useState<PointOfSaleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [selectedVendor, setSelectedVendor] = useState<VendorItem | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [createForm, setCreateForm] = useState({
    businessName: '',
    contactName: '',
    phone: '',
    email: '',
    userId: '',
  });

  const [editForm, setEditForm] = useState({
    businessName: '',
    contactName: '',
    phone: '',
    email: '',
    status: 'active' as 'active' | 'suspended',
    pointOfSaleIds: [] as string[],
  });

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [vendorsData, posData] = await Promise.all([
        infrastructureService.listVendors(),
        infrastructureService.listPointsOfSale().catch(() => []),
      ]);
      setVendors(vendorsData);
      setPosList(posData);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Erreur lors du chargement des données' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleCreateVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createForm.businessName.trim() || !createForm.contactName.trim() || !createForm.phone.trim()) {
      setFeedback({ type: 'error', message: 'Veuillez remplir les informations obligatoires' });
      return;
    }

    setActionLoading(true);
    try {
      const vendorUserId = createForm.userId.trim() || `usr_${Date.now()}`;
      await infrastructureService.createVendor({
        businessName: createForm.businessName.trim(),
        contactName: createForm.contactName.trim(),
        phone: createForm.phone.trim(),
        email: createForm.email.trim() || undefined,
        userId: vendorUserId,
      });
      setFeedback({ type: 'success', message: `Vendeur "${createForm.businessName}" enregistré avec succès !` });
      setIsCreateModalOpen(false);
      setCreateForm({ businessName: '', contactName: '', phone: '', email: '', userId: '' });
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec de création du vendeur' });
    } finally {
      setActionLoading(false);
    }
  };

  const openEditModal = (v: VendorItem) => {
    setSelectedVendor(v);
    setEditForm({
      businessName: v.businessName || '',
      contactName: v.contactName || '',
      phone: v.phone || '',
      email: v.email || '',
      status: v.status === 'suspended' ? 'suspended' : 'active',
      pointOfSaleIds: v.pointOfSaleIds || [],
    });
    setIsEditModalOpen(true);
  };

  const handleUpdateVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedVendor) return;

    setActionLoading(true);
    try {
      await infrastructureService.updateVendor(selectedVendor.id, {
        businessName: editForm.businessName.trim(),
        contactName: editForm.contactName.trim(),
        phone: editForm.phone.trim(),
        email: editForm.email.trim() || null,
        status: editForm.status,
        pointOfSaleIds: editForm.pointOfSaleIds,
      });
      setFeedback({ type: 'success', message: `Profil vendeur "${editForm.businessName}" mis à jour avec succès !` });
      setIsEditModalOpen(false);
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec de mise à jour du vendeur' });
    } finally {
      setActionLoading(false);
    }
  };

  const toggleVendorStatus = async (vendor: VendorItem) => {
    const nextStatus = vendor.status === 'active' ? 'suspended' : 'active';
    setActionLoading(true);
    try {
      await infrastructureService.updateVendor(vendor.id, { status: nextStatus });
      setFeedback({
        type: 'success',
        message: `Vendeur "${vendor.businessName}" ${nextStatus === 'active' ? 'réactivé' : 'suspendu'} avec succès !`,
      });
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec du changement de statut' });
    } finally {
      setActionLoading(false);
    }
  };

  const filteredVendors = useMemo(() => {
    return vendors.filter((v) => {
      const matchesStatus = statusFilter === 'all' || v.status === statusFilter;
      const q = searchQuery.toLowerCase();
      const matchesSearch =
        searchQuery === '' ||
        v.businessName.toLowerCase().includes(q) ||
        v.contactName.toLowerCase().includes(q) ||
        v.phone.includes(q) ||
        (v.email && v.email.toLowerCase().includes(q));
      return matchesStatus && matchesSearch;
    });
  }, [vendors, statusFilter, searchQuery]);

  // Lookup map for Point of Sale names
  const posMap = useMemo(() => {
    const map = new Map<string, string>();
    posList.forEach((p) => map.set(p.id, p.name));
    return map;
  }, [posList]);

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
            <VendorIcon className="w-6 h-6 text-yellow-500" />
            Réseau des Vendeurs Partenaires
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Gestion complète des distributeurs : coordonnées, statuts, points de vente rattachés et droits de commercialisation.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={fetchData} disabled={loading}>
            <RefreshIcon className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </Button>
          <Button size="sm" onClick={() => setIsCreateModalOpen(true)} className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold">
            <AddIcon className="w-4 h-4 mr-1.5" />
            Nouveau Vendeur
          </Button>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200">
        <div className="flex items-center gap-1.5 overflow-x-auto text-xs font-semibold">
          <button
            onClick={() => setStatusFilter('all')}
            className={`px-3 py-1.5 rounded-lg transition-all ${
              statusFilter === 'all'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Tous ({vendors.length})
          </button>
          <button
            onClick={() => setStatusFilter('active')}
            className={`px-3 py-1.5 rounded-lg transition-all ${
              statusFilter === 'active'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Actifs ({vendors.filter((v) => v.status === 'active').length})
          </button>
          <button
            onClick={() => setStatusFilter('suspended')}
            className={`px-3 py-1.5 rounded-lg transition-all ${
              statusFilter === 'suspended'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Suspendus ({vendors.filter((v) => v.status === 'suspended').length})
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <SearchIcon className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher nom, contact, tél..."
            className="pl-9 text-xs h-9"
          />
        </div>
      </div>

      {/* Vendors Table */}
      <Card className="bg-white border border-slate-200 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Établissement / Raison Sociale</th>
                <th className="px-4 py-3">Responsable Contact</th>
                <th className="px-4 py-3">Téléphone</th>
                <th className="px-4 py-3">Points de Vente Rattachés</th>
                <th className="px-4 py-3">Statut</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="text-center py-10 text-slate-400">
                    <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-yellow-500" />
                    Chargement des vendeurs...
                  </td>
                </tr>
              ) : filteredVendors.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-center py-10 text-slate-400">
                    <VendorIcon className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    Aucun vendeur correspondant trouvé.
                  </td>
                </tr>
              ) : (
                filteredVendors.map((vendor) => {
                  const assignedPosNames = (vendor.pointOfSaleIds || [])
                    .map((id) => posMap.get(id) || id)
                    .filter(Boolean);

                  return (
                    <tr key={vendor.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{vendor.businessName}</div>
                        <div className="text-xs text-slate-400 font-mono">ID: {vendor.id.slice(-8)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-slate-800 font-medium">{vendor.contactName}</div>
                        {vendor.email && (
                          <div className="text-xs text-slate-400">
                            {vendor.email}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-slate-700 font-medium font-mono">
                          {vendor.phone}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {assignedPosNames.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {assignedPosNames.map((name, idx) => (
                              <span
                                key={idx}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-xs font-medium"
                              >
                                <PosIcon className="w-3 h-3 text-slate-400" />
                                {name}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400 italic">Aucun POS lié</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={vendor.status === 'active' ? 'success' : 'outline'}>
                          {vendor.status === 'active' ? 'Actif' : 'Suspendu'}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openEditModal(vendor)}
                            className="text-xs h-8"
                          >
                            <EditIcon className="w-3.5 h-3.5 mr-1" />
                            Modifier
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => toggleVendorStatus(vendor)}
                            disabled={actionLoading}
                            className={`text-xs h-8 ${
                              vendor.status === 'active'
                                ? 'text-amber-700 hover:bg-amber-50 border-amber-200'
                                : 'text-emerald-700 hover:bg-emerald-50 border-emerald-200'
                            }`}
                          >
                            {vendor.status === 'active' ? 'Suspendre' : 'Activer'}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Modal Créer Vendeur */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        title="Enregistrer un Nouveau Vendeur"
        description="Créez un profil revendeur pour l'attribution de lots et le calcul des commissions."
      >
        <form onSubmit={handleCreateVendor} className="space-y-4 pt-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Raison Sociale / Nom du Commerce *
            </label>
            <Input
              value={createForm.businessName}
              onChange={(e) => setCreateForm({ ...createForm, businessName: e.target.value })}
              placeholder="Ex: Établissements Bio & Frères"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nom du Responsable *
              </label>
              <Input
                value={createForm.contactName}
                onChange={(e) => setCreateForm({ ...createForm, contactName: e.target.value })}
                placeholder="Ex: Jean Bio"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Téléphone (WhatsApp / SMS) *
              </label>
              <Input
                value={createForm.phone}
                onChange={(e) => setCreateForm({ ...createForm, phone: e.target.value })}
                placeholder="+229 97 00 00 00"
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Adresse Email (Optionnel)
            </label>
            <Input
              type="email"
              value={createForm.email}
              onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })}
              placeholder="vendeur@example.com"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Identifiant Utilisateur Clerk / Local (Optionnel)
            </label>
            <Input
              value={createForm.userId}
              onChange={(e) => setCreateForm({ ...createForm, userId: e.target.value })}
              placeholder="Laisser vide pour génération automatique"
            />
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsCreateModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading} className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold">
              {actionLoading ? 'Enregistrement...' : 'Enregistrer le vendeur'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Modifier Vendeur */}
      <Modal
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        title="Modifier le Profil Vendeur"
        description="Mettez à jour les coordonnées et les points de vente rattachés."
      >
        <form onSubmit={handleUpdateVendor} className="space-y-4 pt-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Raison Sociale / Nom du Commerce *
            </label>
            <Input
              value={editForm.businessName}
              onChange={(e) => setEditForm({ ...editForm, businessName: e.target.value })}
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nom du Responsable *
              </label>
              <Input
                value={editForm.contactName}
                onChange={(e) => setEditForm({ ...editForm, contactName: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Téléphone *
              </label>
              <Input
                value={editForm.phone}
                onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Adresse Email
              </label>
              <Input
                type="email"
                value={editForm.email}
                onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                placeholder="vendeur@example.com"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Statut Opérationnel *
              </label>
              <select
                value={editForm.status}
                onChange={(e) => setEditForm({ ...editForm, status: e.target.value as 'active' | 'suspended' })}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
              >
                <option value="active">Actif</option>
                <option value="suspended">Suspendu</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Points de Vente Rattachés
            </label>
            <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-lg p-2 space-y-1.5 bg-slate-50">
              {posList.length === 0 ? (
                <span className="text-xs text-slate-400">Aucun point de vente disponible</span>
              ) : (
                posList.map((pos) => {
                  const isChecked = editForm.pointOfSaleIds.includes(pos.id);
                  return (
                    <label key={pos.id} className="flex items-center gap-2 p-1.5 hover:bg-white rounded cursor-pointer text-xs">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setEditForm({ ...editForm, pointOfSaleIds: [...editForm.pointOfSaleIds, pos.id] });
                          } else {
                            setEditForm({ ...editForm, pointOfSaleIds: editForm.pointOfSaleIds.filter((id) => id !== pos.id) });
                          }
                        }}
                        className="rounded text-yellow-500 focus:ring-yellow-400"
                      />
                      <span className="font-semibold text-slate-800">{pos.name}</span>
                      <span className="text-slate-400 text-[11px]">({pos.location.city})</span>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsEditModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading} className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold">
              {actionLoading ? 'Mise à jour...' : 'Sauvegarder les modifications'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
export default VendorsPage;
