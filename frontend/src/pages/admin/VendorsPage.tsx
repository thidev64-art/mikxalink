import React, { useState, useEffect, useCallback } from 'react';
import {
  VendorIcon,
  AddIcon,
  RefreshIcon,
  SearchIcon,
} from '@/components/icons';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import { infrastructureService, VendorItem } from '@/services/infrastructureService';

export function VendorsPage(): React.JSX.Element {
  const [vendors, setVendors] = useState<VendorItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [form, setForm] = useState({
    businessName: '',
    contactName: '',
    phone: '',
    email: '',
    userId: '',
  });

  const fetchVendors = useCallback(async () => {
    setLoading(true);
    try {
      const data = await infrastructureService.listVendors();
      setVendors(data);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Erreur lors du chargement des vendeurs' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchVendors();
  }, [fetchVendors]);

  const handleCreateVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.businessName || !form.contactName || !form.phone) {
      setFeedback({ type: 'error', message: 'Veuillez remplir les informations obligatoires' });
      return;
    }

    setActionLoading(true);
    try {
      const vendorUserId = form.userId || `usr_${Date.now()}`;
      await infrastructureService.createVendor({
        businessName: form.businessName,
        contactName: form.contactName,
        phone: form.phone,
        email: form.email || undefined,
        userId: vendorUserId,
      });
      setFeedback({ type: 'success', message: `Vendeur "${form.businessName}" enregistré avec succès !` });
      setIsCreateModalOpen(false);
      setForm({ businessName: '', contactName: '', phone: '', email: '', userId: '' });
      fetchVendors();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec de création du vendeur' });
    } finally {
      setActionLoading(false);
    }
  };

  const filteredVendors = vendors.filter((v) =>
    v.businessName.toLowerCase().includes(searchQuery.toLowerCase()) ||
    v.contactName.toLowerCase().includes(searchQuery.toLowerCase()) ||
    v.phone.includes(searchQuery)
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
            <VendorIcon className="w-6 h-6 text-yellow-500" />
            Réseau des Vendeurs Partenaires
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Gestion des comptes de distribution, coordonnées et commissions associées aux points de vente.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={fetchVendors} disabled={loading}>
            <RefreshIcon className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </Button>
          <Button size="sm" onClick={() => setIsCreateModalOpen(true)}>
            <AddIcon className="w-4 h-4 mr-1.5" />
            Nouveau Vendeur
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
            placeholder="Rechercher par nom, contact, tél..."
            className="pl-9 text-xs h-9"
          />
        </div>
        <span className="text-xs text-slate-500 font-medium">
          {filteredVendors.length} vendeur{filteredVendors.length > 1 ? 's' : ''} enregistré{filteredVendors.length > 1 ? 's' : ''}
        </span>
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
                <th className="px-4 py-3">Points de Vente</th>
                <th className="px-4 py-3">Statut</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={5} className="text-center py-10 text-slate-400">
                    <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-yellow-500" />
                    Chargement des vendeurs...
                  </td>
                </tr>
              ) : filteredVendors.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-center py-10 text-slate-400">
                    <VendorIcon className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    Aucun vendeur enregistré pour le moment.
                  </td>
                </tr>
              ) : (
                filteredVendors.map((vendor) => (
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
                      <div className="text-slate-700 font-medium">
                        {vendor.phone}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-slate-800">
                        {vendor.pointOfSaleIds?.length || 0} point{vendor.pointOfSaleIds?.length && vendor.pointOfSaleIds.length > 1 ? 's' : ''} associé{vendor.pointOfSaleIds?.length && vendor.pointOfSaleIds.length > 1 ? 's' : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={vendor.status === 'active' ? 'success' : 'outline'}>
                        {vendor.status === 'active' ? 'Actif' : vendor.status}
                      </Badge>
                    </td>
                  </tr>
                ))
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
              value={form.businessName}
              onChange={(e) => setForm({ ...form, businessName: e.target.value })}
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
                value={form.contactName}
                onChange={(e) => setForm({ ...form, contactName: e.target.value })}
                placeholder="Ex: Jean Bio"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Téléphone (WhatsApp / SMS) *
              </label>
              <Input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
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
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="vendeur@example.com"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Identifiant Utilisateur Clerk / Local (Optionnel)
            </label>
            <Input
              value={form.userId}
              onChange={(e) => setForm({ ...form, userId: e.target.value })}
              placeholder="Laisser vide pour génération automatique"
            />
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsCreateModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading}>
              {actionLoading ? 'Enregistrement...' : 'Enregistrer le vendeur'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
export default VendorsPage;
