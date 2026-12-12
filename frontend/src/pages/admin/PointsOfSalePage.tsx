import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { GuidedEmptyState } from '@/components/admin/GuidedEmptyState';
import { History, Layers, User, X } from 'lucide-react';
import {
  PosIcon,
  AddIcon,
  RefreshIcon,
  SearchIcon,
  WifiZoneIcon,
  NetworkOnlineIcon,
  EditIcon,
  VendorIcon,
} from '@/components/icons';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import { PageAlert } from '@/components/ui/PageAlert';
import { RefreshButton } from '@/components/ui/RefreshButton';
import { EntityLifecycleModal } from '@/components/admin/EntityLifecycleModal';
import {
  infrastructureService,
  PointOfSaleItem,
  WifiZoneItem,
  VendorItem,
} from '@/services/infrastructureService';

export function PointsOfSalePage(): React.JSX.Element {
  const [pointsOfSale, setPointsOfSale] = useState<PointOfSaleItem[]>([]);
  const [zones, setZones] = useState<WifiZoneItem[]>([]);
  const [vendors, setVendors] = useState<VendorItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended' | 'closed' | 'archived'>('all');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [editingPos, setEditingPos] = useState<PointOfSaleItem | null>(null);
  const [assignmentPos, setAssignmentPos] = useState<PointOfSaleItem | null>(null);
  const [lifecyclePos, setLifecyclePos] = useState<PointOfSaleItem | null>(null);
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

  const [editForm, setEditForm] = useState({
    name: '',
    zoneId: '',
    address: '',
    city: '',
    neighborhood: '',
    notes: '',
    status: 'active' as 'active' | 'suspended' | 'closed',
  });

  const [assignmentVendorId, setAssignmentVendorId] = useState('');
  const [assignmentReason, setAssignmentReason] = useState('');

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

  // Carte de l'affectation actuelle de chaque vendeur (1 vendeur -> au plus 1 POS actif)
  const vendorCurrentPosMap = useMemo(() => {
    const map = new Map<string, PointOfSaleItem>();
    for (const pos of pointsOfSale) {
      if (pos.assignedVendorId && pos.status !== 'archived') {
        map.set(pos.assignedVendorId, pos);
      }
    }
    return map;
  }, [pointsOfSale]);

  const activeZones = useMemo(() => zones.filter((z) => z.status === 'active'), [zones]);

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

  const openEditModal = (pos: PointOfSaleItem) => {
    setEditingPos(pos);
    setEditForm({
      name: pos.name,
      zoneId: pos.zoneId,
      address: pos.location.address,
      city: pos.location.city,
      neighborhood: pos.location.neighborhood || '',
      notes: pos.location.notes || '',
      status: pos.status === 'archived' ? 'suspended' : pos.status,
    });
  };

  const handleUpdatePos = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPos || !editForm.name || !editForm.zoneId || !editForm.address || !editForm.city) {
      return;
    }

    setActionLoading(true);
    try {
      await infrastructureService.updatePointOfSale(editingPos.id, {
        name: editForm.name,
        zoneId: editForm.zoneId,
        location: {
          address: editForm.address,
          city: editForm.city,
          neighborhood: editForm.neighborhood || undefined,
          notes: editForm.notes || undefined,
        },
        status: editForm.status,
      });
      setFeedback({ type: 'success', message: `Point de vente "${editForm.name}" mis à jour.` });
      setEditingPos(null);
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Erreur lors de la mise à jour du point de vente' });
    } finally {
      setActionLoading(false);
    }
  };

  const openAssignmentModal = (pos: PointOfSaleItem) => {
    setAssignmentPos(pos);
    setAssignmentVendorId('');
    setAssignmentReason('');
  };

  const handleAssignOrReplaceVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignmentPos || !assignmentVendorId) return;

    setActionLoading(true);
    try {
      if (assignmentPos.assignedVendorId) {
        await infrastructureService.replaceVendorOnPos(assignmentPos.id, {
          vendorId: assignmentVendorId,
          reason: assignmentReason.trim() || undefined,
        });
        setFeedback({
          type: 'success',
          message: `Vendeur remplacé sur "${assignmentPos.name}" avec conservation de l'historique.`,
        });
      } else {
        await infrastructureService.assignVendorToPos(assignmentPos.id, {
          vendorId: assignmentVendorId,
          reason: assignmentReason.trim() || undefined,
        });
        setFeedback({
          type: 'success',
          message: `Vendeur affecté au point de vente "${assignmentPos.name}".`,
        });
      }
      setAssignmentPos(null);
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Impossible de modifier l’affectation du vendeur' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleUnassignVendor = async () => {
    if (!assignmentPos || !assignmentPos.assignedVendorId) return;

    setActionLoading(true);
    try {
      await infrastructureService.unassignVendorFromPos(assignmentPos.id, {
        reason: assignmentReason.trim() || undefined,
      });
      setFeedback({
        type: 'success',
        message: `Vendeur retiré du point de vente "${assignmentPos.name}". L'historique a été conservé.`,
      });
      setAssignmentPos(null);
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Impossible de retirer le vendeur' });
    } finally {
      setActionLoading(false);
    }
  };

  const filteredPos = pointsOfSale.filter((pos) => {
    const matchesSearch =
      pos.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      pos.location.city.toLowerCase().includes(searchQuery.toLowerCase()) ||
      pos.location.address.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesStatus = statusFilter === 'all' || pos.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const renderVendorOptionLabel = (v: VendorItem, currentPosId?: string) => {
    const currentPos = vendorCurrentPosMap.get(v.id);
    const assignedElsewhere = currentPos && currentPos.id !== currentPosId;
    const isCurrentHere = currentPos && currentPos.id === currentPosId;
    const suffix = isCurrentHere
      ? ' — Déjà en poste ici'
      : assignedElsewhere
      ? ` — Déjà affecté à "${currentPos.name}"`
      : v.status !== 'active'
      ? ` — Statut: ${v.status}`
      : '';
    return {
      disabled: Boolean(assignedElsewhere || isCurrentHere || v.status !== 'active'),
      label: `${v.businessName || v.contactName} (${v.phone})${suffix}`,
    };
  };

  return (
    <div className="space-y-6">
      {/* Alerte flottante discrète */}
      {feedback && (
        <PageAlert
          variant={feedback.type}
          message={feedback.message}
          onClose={() => setFeedback(null)}
        />
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2 border-b border-[#E8EAED]">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#171717] flex items-center gap-2">
            <PosIcon className="w-6 h-6 text-[#F07824]" />
            Points de Vente Physiques
          </h1>
          <p className="text-sm text-[#6B7280] mt-1">
            Boutiques partenaires, kiosques rattachés à une zone Wi-Fi et affectation exclusive 1-à-1 d&apos;un vendeur responsable.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <RefreshButton onClick={fetchData} loading={loading} />
          <Button size="sm" onClick={() => setIsCreateModalOpen(true)}>
            <AddIcon className="w-4 h-4" />
            Nouveau Point de Vente
          </Button>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200">
        <div className="flex items-center gap-1.5 overflow-x-auto text-xs font-semibold">
          {([
            ['all', `Tous (${pointsOfSale.length})`],
            ['active', `Actifs (${pointsOfSale.filter((p) => p.status === 'active').length})`],
            ['suspended', `Suspendus (${pointsOfSale.filter((p) => p.status === 'suspended').length})`],
            ['closed', `Fermés (${pointsOfSale.filter((p) => p.status === 'closed').length})`],
            ['archived', `Archivés (${pointsOfSale.filter((p) => p.status === 'archived').length})`],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setStatusFilter(key)}
              className={`px-3 py-1.5 rounded-lg transition-all ${
                statusFilter === key ? 'bg-brand-navy text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <SearchIcon className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher par nom, ville, quartier..."
            className="pl-9 text-xs h-9"
          />
        </div>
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
                <th className="px-4 py-3">Vendeur Responsable (max 1)</th>
                <th className="px-4 py-3">Statut</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="text-center py-10 text-slate-400">
                    <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-brand-cobalt" />
                    Chargement des points de vente...
                  </td>
                </tr>
              ) : pointsOfSale.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <GuidedEmptyState
                      icon={<PosIcon className="w-7 h-7" />}
                      title="Ajoutez votre premier point de vente"
                      description="Un point de vente, c’est la boutique ou la personne chez qui vos clients achètent les tickets papier. Chaque lot de tickets part d’un point de vente."
                      points={[
                        'Exemple : « Maman Merveille », la boutique du coin qui revend vos tickets.',
                        'Vous pourrez ensuite y rattacher un vendeur et suivre ses ventes.',
                      ]}
                      actionLabel="Ajouter un point de vente"
                      onAction={() => setIsCreateModalOpen(true)}
                      prerequisite={
                        zones.length === 0
                          ? { message: 'Il faut d’abord une zone Wi-Fi : chaque point de vente se trouve dans une zone.', to: '/admin/wifi-zones', label: 'Créer une zone Wi-Fi' }
                          : null
                      }
                    />
                  </td>
                </tr>
              ) : filteredPos.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-center py-10 text-slate-400">
                    <PosIcon className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    Aucun point de vente enregistré.
                  </td>
                </tr>
              ) : (
                filteredPos.map((pos) => {
                  const zone = zones.find((z) => z.id === pos.zoneId);
                  const vendor = vendors.find((v) => v.id === pos.assignedVendorId);
                  const historyCount = pos.assignmentHistory?.length || 0;
                  return (
                    <tr key={pos.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{pos.name}</div>
                        <div className="text-xs text-slate-400 font-mono">ID: {pos.id.slice(-8)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5 text-slate-800 font-medium">
                          <NetworkOnlineIcon className="w-3.5 h-3.5 text-brand-cobalt" />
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
                            <span className="font-medium text-slate-800 flex items-center gap-1">
                              <User className="w-3.5 h-3.5 text-emerald-600" />
                              {vendor.businessName || vendor.contactName}
                            </span>
                            <span className="block text-xs text-slate-400">{vendor.phone}</span>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400 italic">Non assigné</span>
                        )}
                        {historyCount > 0 && (
                          <span className="inline-flex items-center gap-1 text-[10px] text-slate-400 mt-0.5">
                            <History className="w-3 h-3" />
                            {historyCount} mouv. d'historique
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          variant={
                            pos.status === 'active'
                              ? 'success'
                              : pos.status === 'archived'
                              ? 'warning'
                              : 'outline'
                          }
                        >
                          {pos.status === 'active'
                            ? 'Actif'
                            : pos.status === 'suspended'
                            ? 'Suspendu'
                            : pos.status === 'closed'
                            ? 'Fermé'
                            : 'Archivé'}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {pos.status !== 'archived' && (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => openAssignmentModal(pos)}
                                className="text-xs h-7"
                                title="Affecter, remplacer ou retirer le vendeur responsable"
                              >
                                <VendorIcon className="w-3.5 h-3.5 mr-1" />
                                {pos.assignedVendorId ? 'Vendeur' : 'Affecter'}
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => openEditModal(pos)}
                                className="text-xs h-7"
                              >
                                <EditIcon className="w-3.5 h-3.5 mr-1" />
                                Modifier
                              </Button>
                            </>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setLifecyclePos(pos)}
                            className="text-xs h-7 border-amber-300 text-amber-800 hover:bg-amber-50"
                          >
                            <Layers className="w-3.5 h-3.5 mr-1" />
                            Archiver / Suppr.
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

      {/* Modal Créer Point de Vente */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        title="Nouveau Point de Vente"
        description="Enregistrez un point de distribution physique rattaché à une seule zone Wi-Fi."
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
              className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30 bg-white"
              required
            >
              <option value="">Sélectionnez la zone active...</option>
              {activeZones.map((z) => (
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
              Vendeur Responsable (Optionnel — uniquement vendeurs libres et actifs)
            </label>
            <select
              value={form.assignedVendorId}
              onChange={(e) => setForm({ ...form, assignedVendorId: e.target.value })}
              className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30 bg-white"
            >
              <option value="">Aucun vendeur assigné pour l'instant</option>
              {vendors.map((v) => {
                const { disabled, label } = renderVendorOptionLabel(v);
                return (
                  <option key={v.id} value={v.id} disabled={disabled}>
                    {label}
                  </option>
                );
              })}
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

      {/* Modal Modifier Point de Vente */}
      <Modal
        isOpen={Boolean(editingPos)}
        onClose={() => setEditingPos(null)}
        title={`Modifier — ${editingPos?.name || ''}`}
        description="Modifiez les informations générales ou la zone Wi-Fi de ce point de vente."
      >
        <form onSubmit={handleUpdatePos} className="space-y-4 pt-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nom *</label>
            <Input
              value={editForm.name}
              onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Zone Wi-Fi *</label>
              <select
                value={editForm.zoneId}
                onChange={(e) => setEditForm({ ...editForm, zoneId: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30 bg-white"
                required
              >
                {activeZones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Statut *</label>
              <select
                value={editForm.status}
                onChange={(e) =>
                  setEditForm({ ...editForm, status: e.target.value as 'active' | 'suspended' | 'closed' })
                }
                className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30 bg-white"
              >
                <option value="active">Actif</option>
                <option value="suspended">Suspendu</option>
                <option value="closed">Fermé</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Adresse *</label>
              <Input
                value={editForm.address}
                onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Ville *</label>
              <Input
                value={editForm.city}
                onChange={(e) => setEditForm({ ...editForm, city: e.target.value })}
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Quartier</label>
            <Input
              value={editForm.neighborhood}
              onChange={(e) => setEditForm({ ...editForm, neighborhood: e.target.value })}
            />
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setEditingPos(null)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading}>
              {actionLoading ? 'Enregistrement...' : 'Sauvegarder'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Affecter / Remplacer / Retirer Vendeur (relation 1-à-1 + historique) */}
      {assignmentPos && (
        <Modal
          isOpen={Boolean(assignmentPos)}
          onClose={() => setAssignmentPos(null)}
          size="lg"
          title={`Vendeur responsable — ${assignmentPos.name}`}
          description="Un point de vente ne peut avoir qu'un seul vendeur responsable à la fois. Les anciennes affectations restent tracées."
        >
          <div className="space-y-4 pt-2">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div>
                <span className="text-slate-500">Vendeur actuel : </span>
                {assignmentPos.assignedVendorId ? (
                  <span className="font-bold text-slate-900">
                    {(() => {
                      const current = vendors.find((v) => v.id === assignmentPos.assignedVendorId);
                      return current ? `${current.businessName || current.contactName} (${current.phone})` : assignmentPos.assignedVendorId;
                    })()}
                  </span>
                ) : (
                  <span className="italic text-slate-500">Aucun vendeur assigné</span>
                )}
              </div>
              {assignmentPos.assignedVendorId && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleUnassignVendor}
                  disabled={actionLoading}
                  className="text-xs border-rose-300 text-rose-700 hover:bg-rose-50"
                >
                  <X className="w-3.5 h-3.5 mr-1" />
                  Retirer le vendeur actuel
                </Button>
              )}
            </div>

            <form onSubmit={handleAssignOrReplaceVendor} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {assignmentPos.assignedVendorId
                    ? 'Remplacer par un autre vendeur disponible *'
                    : 'Sélectionner le vendeur à affecter *'}
                </label>
                <select
                  value={assignmentVendorId}
                  onChange={(e) => setAssignmentVendorId(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30 bg-white"
                  required
                >
                  <option value="">Choisir un vendeur actif non affecté...</option>
                  {vendors.map((v) => {
                    const { disabled, label } = renderVendorOptionLabel(v, assignmentPos.id);
                    return (
                      <option key={v.id} value={v.id} disabled={disabled}>
                        {label}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Motif de l'affectation / du remplacement (optionnel)
                </label>
                <Input
                  value={assignmentReason}
                  onChange={(e) => setAssignmentReason(e.target.value)}
                  placeholder="Ex: Passation de poste, rotation d'équipe..."
                />
              </div>

              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setAssignmentPos(null)}>
                  Fermer
                </Button>
                <Button type="submit" disabled={actionLoading || !assignmentVendorId}>
                  {actionLoading
                    ? 'Traitement...'
                    : assignmentPos.assignedVendorId
                    ? 'Confirmer le remplacement'
                    : 'Affecter le vendeur'}
                </Button>
              </div>
            </form>

            {assignmentPos.assignmentHistory && assignmentPos.assignmentHistory.length > 0 && (
              <div className="pt-3 border-t border-slate-200">
                <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5 mb-2">
                  <History className="w-3.5 h-3.5 text-slate-500" />
                  Historique des affectations sur ce point de vente
                </div>
                <div className="max-h-40 overflow-y-auto space-y-1.5 bg-slate-50 rounded-lg p-2.5 border border-slate-200">
                  {[...assignmentPos.assignmentHistory].reverse().map((h, i) => (
                    <div key={`${h.changedAt}-${i}`} className="text-[11px] text-slate-600 flex justify-between gap-2">
                      <span>
                        <strong className="text-slate-800">
                          {h.action === 'assigned'
                            ? 'Affectation'
                            : h.action === 'replaced'
                            ? 'Remplacement'
                            : 'Retrait'}
                        </strong>{' '}
                        {h.vendorName || h.vendorId || '—'}
                        {h.previousVendorName ? ` (remplace ${h.previousVendorName})` : ''}
                        {h.reason ? ` — "${h.reason}"` : ''}
                      </span>
                      <span className="text-slate-400 whitespace-nowrap">
                        {new Date(h.changedAt).toLocaleString('fr-FR')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Modale de gestion du cycle de vie & suppression protégée */}
      {lifecyclePos && (
        <EntityLifecycleModal
          isOpen={Boolean(lifecyclePos)}
          onClose={() => setLifecyclePos(null)}
          entityTitle={lifecyclePos.name}
          entitySubtitle={`${lifecyclePos.location.address}, ${lifecyclePos.location.city}`}
          entityTypeLabel="Point de Vente"
          isCurrentlyArchived={lifecyclePos.status === 'archived'}
          isCurrentlyDisabled={lifecyclePos.status === 'suspended' || lifecyclePos.status === 'closed'}
          disableLabel="Suspendre le point de vente"
          disableDescription="Bloque temporairement la création de nouveaux lots sur ce point de vente tout en conservant son vendeur et ses historiques."
          assignmentHistory={lifecyclePos.assignmentHistory || []}
          loadDependencies={() => infrastructureService.getPointOfSaleDependencies(lifecyclePos.id)}
          onDisable={async () => {
            await infrastructureService.updatePointOfSale(lifecyclePos.id, { status: 'suspended' });
            setFeedback({ type: 'success', message: `Point de vente "${lifecyclePos.name}" suspendu.` });
            await fetchData();
          }}
          onArchive={async (reason) => {
            await infrastructureService.archivePointOfSale(lifecyclePos.id, reason);
            setFeedback({
              type: 'success',
              message: `Point de vente "${lifecyclePos.name}" archivé (historique conservé).`,
            });
            await fetchData();
          }}
          onDelete={async () => {
            await infrastructureService.deletePointOfSale(lifecyclePos.id);
            setFeedback({
              type: 'success',
              message: `Point de vente "${lifecyclePos.name}" supprimé définitivement.`,
            });
            await fetchData();
          }}
        />
      )}
    </div>
  );
}
export default PointsOfSalePage;
