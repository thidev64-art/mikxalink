import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { GuidedEmptyState } from '@/components/admin/GuidedEmptyState';
import { History, Layers, Wallet, ArrowDownRight, ArrowUpRight, Clock } from 'lucide-react';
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
import { PageAlert } from '@/components/ui/PageAlert';
import { RefreshButton } from '@/components/ui/RefreshButton';
import { EntityLifecycleModal } from '@/components/admin/EntityLifecycleModal';
import {
  infrastructureService,
  VendorItem,
  PointOfSaleItem,
} from '@/services/infrastructureService';
import { vendorService, VendorWalletDetail } from '@/services/vendorService';

export function VendorsPage(): React.JSX.Element {
  const [vendors, setVendors] = useState<VendorItem[]>([]);
  const [posList, setPosList] = useState<PointOfSaleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended' | 'archived'>('all');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [selectedVendor, setSelectedVendor] = useState<VendorItem | null>(null);
  const [lifecycleVendor, setLifecycleVendor] = useState<VendorItem | null>(null);
  const [walletVendor, setWalletVendor] = useState<VendorItem | null>(null);
  const [walletDetail, setWalletDetail] = useState<VendorWalletDetail | null>(null);
  const [walletLoading, setWalletLoading] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [createForm, setCreateForm] = useState({
    businessName: '',
    contactName: '',
    phone: '',
    email: '',
    userId: '',
    assignedPointOfSaleId: '',
  });

  const [editForm, setEditForm] = useState({
    businessName: '',
    contactName: '',
    phone: '',
    email: '',
    status: 'active' as 'active' | 'suspended',
    activationStatus: 'active' as 'pending_activation' | 'active' | 'suspended',
    assignedPointOfSaleId: '',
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
      const created = await infrastructureService.createVendor({
        businessName: createForm.businessName.trim(),
        contactName: createForm.contactName.trim(),
        phone: createForm.phone.trim(),
        email: createForm.email.trim() || null,
        userId: createForm.userId.trim() || null,
        assignedPointOfSaleId: createForm.assignedPointOfSaleId || null,
        pointOfSaleIds: createForm.assignedPointOfSaleId ? [createForm.assignedPointOfSaleId] : [],
      });

      setFeedback({
        type: 'success',
        message: `Fiche vendeur "${created.businessName}" créée ! Vous pouvez lui transmettre son lien d'activation.`,
      });
      setIsCreateModalOpen(false);
      setCreateForm({
        businessName: '',
        contactName: '',
        phone: '',
        email: '',
        userId: '',
        assignedPointOfSaleId: '',
      });
      await fetchData();

      // Si le vendeur a une invitation générée, ouvrir directement la modale d'invitation
      if (created.invitation?.token) {
        setSelectedVendor(created);
        setIsInviteModalOpen(true);
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec de création du vendeur' });
    } finally {
      setActionLoading(false);
    }
  };

  const openEditModal = (v: VendorItem) => {
    setSelectedVendor(v);
    const resolvedPosId =
      v.assignedPointOfSaleId ?? (v.pointOfSaleIds && v.pointOfSaleIds.length > 0 ? v.pointOfSaleIds[0] : '');
    setEditForm({
      businessName: v.businessName || '',
      contactName: v.contactName || '',
      phone: v.phone || '',
      email: v.email || '',
      status: v.status === 'suspended' ? 'suspended' : 'active',
      activationStatus: (v.activationStatus as any) || 'pending_activation',
      assignedPointOfSaleId: resolvedPosId || '',
    });
    setIsEditModalOpen(true);
  };

  const openInviteModal = (v: VendorItem) => {
    setSelectedVendor(v);
    setCopied(false);
    setIsInviteModalOpen(true);
  };

  const openWalletModal = async (v: VendorItem) => {
    setWalletVendor(v);
    setWalletDetail(null);
    setWalletError(null);
    setWalletLoading(true);
    try {
      const data = await vendorService.getVendorWallet(v.id);
      setWalletDetail(data);
    } catch (err: any) {
      setWalletError(err?.message || 'Impossible de charger le portefeuille vendeur.');
    } finally {
      setWalletLoading(false);
    }
  };

  const handleSendOrResendInvite = async () => {
    if (!selectedVendor) return;
    setActionLoading(true);
    try {
      const updated = await infrastructureService.inviteVendor(selectedVendor.id);
      setSelectedVendor(updated);
      setFeedback({ type: 'success', message: 'Nouvelle invitation générée avec succès !' });
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || "Échec de génération de l'invitation" });
    } finally {
      setActionLoading(false);
    }
  };

  const handleRevokeInvite = async () => {
    if (!selectedVendor) return;
    setActionLoading(true);
    try {
      const updated = await infrastructureService.revokeVendorInvitation(selectedVendor.id);
      setSelectedVendor(updated);
      setFeedback({ type: 'success', message: "L'invitation a été révoquée." });
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || "Échec de révocation de l'invitation" });
    } finally {
      setActionLoading(false);
    }
  };

  const handleCopyInviteLink = () => {
    if (!selectedVendor?.invitation?.token) return;
    const url = `${window.location.origin}/accept-invitation?token=${selectedVendor.invitation.token}`;
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 3000);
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
        assignedPointOfSaleId: editForm.assignedPointOfSaleId || null,
        pointOfSaleIds: editForm.assignedPointOfSaleId ? [editForm.assignedPointOfSaleId] : [],
      });

      // Synchroniser également le statut d'activation si modifié
      if (editForm.activationStatus !== selectedVendor.activationStatus) {
        await infrastructureService.updateVendorStatus(selectedVendor.id, {
          activationStatus: editForm.activationStatus,
        });
      }

      setFeedback({ type: 'success', message: `Profil de "${editForm.businessName}" mis à jour !` });
      setIsEditModalOpen(false);
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec de mise à jour' });
    } finally {
      setActionLoading(false);
    }
  };

  const toggleVendorStatus = async (vendor: VendorItem) => {
    const newStatus = vendor.status === 'active' ? 'suspended' : 'active';
    setActionLoading(true);
    try {
      await infrastructureService.updateVendorStatus(vendor.id, {
        status: newStatus,
        activationStatus: newStatus === 'suspended' ? 'suspended' : vendor.activationStatus,
      });
      setFeedback({
        type: 'success',
        message: `Vendeur "${vendor.businessName}" ${newStatus === 'active' ? 'réactivé' : 'suspendu'} avec succès !`,
      });
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Action impossible' });
    } finally {
      setActionLoading(false);
    }
  };

  const posMap = useMemo(() => {
    const map = new Map<string, string>();
    posList.forEach((pos) => map.set(pos.id, pos.name));
    return map;
  }, [posList]);

  const filteredVendors = useMemo(() => {
    return vendors.filter((v) => {
      const matchesStatus = statusFilter === 'all' || v.status === statusFilter;
      const q = searchQuery.toLowerCase();
      const matchesSearch =
        !q ||
        v.businessName.toLowerCase().includes(q) ||
        v.contactName.toLowerCase().includes(q) ||
        v.phone.includes(q) ||
        (v.email && v.email.toLowerCase().includes(q)) ||
        (v.userId && v.userId.toLowerCase().includes(q));
      return matchesStatus && matchesSearch;
    });
  }, [vendors, statusFilter, searchQuery]);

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
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-[#E8EAED]">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#171717] flex items-center gap-2">
            <VendorIcon className="w-6 h-6 text-[#F07824]" />
            Équipe de Vente &amp; Partenaires
          </h1>
          <p className="text-xs text-[#6B7280] mt-1">
            Gestion des fiches vendeurs, invitations sécurisées, liaisons de compte Clerk et affectations de points de vente.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <RefreshButton onClick={fetchData} loading={loading} />
          <Button
            variant="primary"
            size="sm"
            onClick={() => setIsCreateModalOpen(true)}
          >
            <AddIcon className="w-4 h-4" />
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
                ? 'bg-brand-navy text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Tous ({vendors.length})
          </button>
          <button
            onClick={() => setStatusFilter('active')}
            className={`px-3 py-1.5 rounded-lg transition-all ${
              statusFilter === 'active'
                ? 'bg-brand-navy text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Actifs ({vendors.filter((v) => v.status === 'active').length})
          </button>
          <button
            onClick={() => setStatusFilter('suspended')}
            className={`px-3 py-1.5 rounded-lg transition-all ${
              statusFilter === 'suspended'
                ? 'bg-brand-navy text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Suspendus ({vendors.filter((v) => v.status === 'suspended').length})
          </button>
          <button
            onClick={() => setStatusFilter('archived')}
            className={`px-3 py-1.5 rounded-lg transition-all ${
              statusFilter === 'archived'
                ? 'bg-brand-navy text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Archivés ({vendors.filter((v) => v.status === 'archived').length})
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
          <table className="w-full text-left text-xs text-slate-600">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Établissement / Vendeur</th>
                <th className="px-4 py-3">Responsable Contact</th>
                <th className="px-4 py-3">Téléphone</th>
                <th className="px-4 py-3">Point de Vente (max 1)</th>
                <th className="px-4 py-3">Statut Métier</th>
                <th className="px-4 py-3">Compte Utilisateur</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="text-center py-10 text-slate-400">
                    <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-brand-cobalt" />
                    Chargement des vendeurs...
                  </td>
                </tr>
              ) : vendors.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <GuidedEmptyState
                      icon={<VendorIcon className="w-7 h-7" />}
                      title="Invitez votre premier vendeur"
                      description="Le vendeur est la personne qui vend vos tickets. Il reçoit un lien d’invitation et suit depuis son téléphone ses lots, ses ventes et sa commission."
                      points={[
                        'Enregistrez son nom et son numéro, puis envoyez-lui le lien d’invitation (WhatsApp, SMS…).',
                        'Vous pourrez le rattacher à un point de vente.',
                      ]}
                      actionLabel="Ajouter un vendeur"
                      onAction={() => setIsCreateModalOpen(true)}
                    />
                  </td>
                </tr>
              ) : filteredVendors.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center py-10 text-slate-400">
                    <VendorIcon className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    Aucun vendeur correspondant trouvé.
                  </td>
                </tr>
              ) : (
                filteredVendors.map((vendor) => {
                  const assignedPosNames = (vendor.pointOfSaleIds || [])
                    .map((id) => posMap.get(id) || id)
                    .filter(Boolean);

                  const isPendingActivation =
                    vendor.activationStatus === 'pending_activation' || (!vendor.userId && vendor.invitation);
                  const isAccountActive =
                    vendor.activationStatus === 'active' && Boolean(vendor.userId);

                  return (
                    <tr key={vendor.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{vendor.businessName}</div>
                        <div className="text-[10px] text-slate-400 font-mono">ID: {vendor.id}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-slate-800 font-medium">{vendor.contactName}</div>
                        {vendor.email && (
                          <div className="text-[11px] text-slate-400">
                            {vendor.email}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-700">
                        {vendor.phone}
                      </td>
                      <td className="px-4 py-3">
                        {assignedPosNames.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {assignedPosNames.map((name, idx) => (
                              <span
                                key={idx}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-medium"
                              >
                                <PosIcon className="w-3 h-3 text-slate-400" />
                                {name}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400 italic">Aucun POS lié</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          variant={
                            vendor.status === 'active'
                              ? 'success'
                              : vendor.status === 'archived'
                              ? 'warning'
                              : 'outline'
                          }
                        >
                          {vendor.status === 'active'
                            ? 'Actif'
                            : vendor.status === 'archived'
                            ? 'Archivé'
                            : 'Suspendu'}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        <div className="space-y-1">
                          {isAccountActive ? (
                            <Badge variant="success" size="sm">
                              Compte Lié
                            </Badge>
                          ) : isPendingActivation ? (
                            <Badge variant="yellow" size="sm">
                              En attente d'activation
                            </Badge>
                          ) : (
                            <Badge variant="outline" size="sm">
                              Non lié
                            </Badge>
                          )}
                          {vendor.userId ? (
                            <div className="text-[10px] text-slate-400 font-mono truncate max-w-[120px]" title={vendor.userId}>
                              {vendor.userId}
                            </div>
                          ) : (
                            <div className="text-[10px] text-amber-600 font-semibold">
                              Invitation disponible
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openWalletModal(vendor)}
                            className="text-xs h-7 text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                          >
                            <Wallet className="w-3 h-3 mr-1" />
                            Portefeuille
                          </Button>
                          {vendor.status !== 'archived' && (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => openInviteModal(vendor)}
                                className="text-xs h-7 text-brand-cobalt border-brand-cobalt-border hover:bg-brand-cobalt-soft"
                              >
                                <span>Invitation</span>
                              </Button>

                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => openEditModal(vendor)}
                                className="text-xs h-7"
                              >
                                <EditIcon className="w-3 h-3 mr-1" />
                                Modifier
                              </Button>

                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => toggleVendorStatus(vendor)}
                                disabled={actionLoading}
                                className={`text-xs h-7 ${
                                  vendor.status === 'active'
                                    ? 'text-amber-700 hover:bg-amber-50 border-amber-200'
                                    : 'text-emerald-700 hover:bg-emerald-50 border-emerald-200'
                                }`}
                              >
                                {vendor.status === 'active' ? 'Suspendre' : 'Activer'}
                              </Button>
                            </>
                          )}

                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setLifecycleVendor(vendor)}
                            className="text-xs h-7 border-amber-300 text-amber-800 hover:bg-amber-50"
                          >
                            <Layers className="w-3 h-3 mr-1" />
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

      {/* Modal Inviter Vendeur */}
      <Modal
        isOpen={isInviteModalOpen}
        onClose={() => setIsInviteModalOpen(false)}
        title="Liaison & Invitation du Vendeur"
        description={`Transmettez le lien sécurisé pour permettre à ${selectedVendor?.fullName || selectedVendor?.contactName} d'activer son compte.`}
        footer={
          selectedVendor ? (
            <div className="w-full flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  pill
                  onClick={handleSendOrResendInvite}
                  disabled={actionLoading}
                >
                  <RefreshIcon className={`w-3.5 h-3.5 ${actionLoading ? 'animate-spin' : ''}`} />
                  <span>Régénérer</span>
                </Button>

                {selectedVendor.invitation?.token && (
                  <Button
                    size="sm"
                    variant="danger"
                    pill
                    onClick={handleRevokeInvite}
                    disabled={actionLoading}
                  >
                    Révoquer
                  </Button>
                )}
              </div>

              <Button size="sm" variant="secondary" pill onClick={() => setIsInviteModalOpen(false)}>
                Fermer
              </Button>
            </div>
          ) : undefined
        }
      >
        {selectedVendor && (
          <div className="space-y-4">
            <div className="p-4 rounded-[18px] bg-[#F5F6F8] border border-[#E8EAED] space-y-1 text-xs">
              <div className="font-display text-[14px] font-semibold text-[#171717]">
                {selectedVendor.businessName}
              </div>
              <div className="text-[#52525B]">
                Contact : {selectedVendor.contactName} ({selectedVendor.phone})
              </div>
              {selectedVendor.email && (
                <div className="text-[#6B7280] font-mono">Email : {selectedVendor.email}</div>
              )}
              <div className="text-[#6B7280] font-mono">
                Statut : <strong className="text-[#171717]">{selectedVendor.activationStatus || 'En attente'}</strong>
              </div>
            </div>

            {selectedVendor.invitation?.token ? (
              <div className="space-y-2">
                <label className="block text-[12.5px] font-semibold text-[#171717]">
                  Lien d&apos;activation sécurisé (à usage unique)
                </label>
                <div className="flex items-center gap-2">
                  <Input
                    readOnly
                    value={`${window.location.origin}/accept-invitation?token=${selectedVendor.invitation.token}`}
                    className="text-xs font-mono"
                  />
                  <Button
                    size="sm"
                    variant="primary"
                    pill
                    onClick={handleCopyInviteLink}
                    className="shrink-0"
                  >
                    {copied ? 'Copié !' : 'Copier'}
                  </Button>
                </div>
                <p className="text-[11.5px] text-[#6B7280]">
                  Ce lien permet au vendeur de créer son compte ou de se connecter pour lier sa fiche vendeur. Expire le{' '}
                  <strong className="text-[#171717]">
                    {new Date(selectedVendor.invitation.expiresAt).toLocaleDateString('fr-FR')}
                  </strong>
                  .
                </p>
              </div>
            ) : (
              <div className="p-3.5 rounded-[16px] bg-[#FFF9E8] border border-[#FDE097] text-[#8A5B00] text-xs">
                Aucune invitation active. Cliquez sur « Régénérer » pour créer un nouveau lien.
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Modal Créer Vendeur */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        title="Enregistrer un Nouveau Vendeur"
        description="Créez un profil revendeur. Un lien d'invitation sécurisé sera automatiquement généré."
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
              Adresse Email (Recommandée pour l'invitation)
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
              Identifiant Utilisateur Clerk existant (Optionnel)
            </label>
            <Input
              value={createForm.userId}
              onChange={(e) => setCreateForm({ ...createForm, userId: e.target.value })}
              placeholder="Laisser vide pour envoyer un lien d'activation"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Point de Vente Affecté (Optionnel — max 1 par vendeur)
            </label>
            <select
              value={createForm.assignedPointOfSaleId}
              onChange={(e) => setCreateForm({ ...createForm, assignedPointOfSaleId: e.target.value })}
              className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30 bg-white"
            >
              <option value="">Aucun point de vente pour l'instant</option>
              {posList.map((pos) => {
                const taken = Boolean(pos.assignedVendorId) || pos.status === 'archived';
                return (
                  <option key={pos.id} value={pos.id} disabled={taken}>
                    {pos.name} ({pos.location.city})
                    {pos.assignedVendorId
                      ? ' — Déjà géré par un autre vendeur'
                      : pos.status === 'archived'
                      ? ' — Archivé'
                      : ''}
                  </option>
                );
              })}
            </select>
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsCreateModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading} className="bg-brand-cobalt hover:bg-brand-cobalt-hover text-white font-semibold shadow-sm">
              {actionLoading ? 'Enregistrement...' : 'Enregistrer et Générer l\'invitation'}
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
                className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30 bg-white"
              >
                <option value="active">Actif</option>
                <option value="suspended">Suspendu</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Point de Vente Affecté (1 maximum à la fois)
            </label>
            <select
              value={editForm.assignedPointOfSaleId}
              onChange={(e) => setEditForm({ ...editForm, assignedPointOfSaleId: e.target.value })}
              className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30 bg-white"
            >
              <option value="">Aucun point de vente rattaché</option>
              {posList.map((pos) => {
                const takenByOther =
                  Boolean(pos.assignedVendorId) && pos.assignedVendorId !== selectedVendor?.id;
                const isArchived = pos.status === 'archived';
                return (
                  <option key={pos.id} value={pos.id} disabled={takenByOther || isArchived}>
                    {pos.name} ({pos.location.city})
                    {takenByOther
                      ? ' — Déjà géré par un autre vendeur'
                      : isArchived
                      ? ' — Archivé'
                      : ''}
                  </option>
                );
              })}
            </select>
            <p className="text-[11px] text-slate-500 mt-1">
              Un vendeur ne peut gérer qu’un seul point de vente actif simultanément.
            </p>
          </div>

          {selectedVendor?.assignmentHistory && selectedVendor.assignmentHistory.length > 0 && (
            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1 max-h-28 overflow-y-auto">
              <div className="text-[11px] font-bold text-slate-700 flex items-center gap-1">
                <History className="w-3 h-3" /> Historique récent des affectations
              </div>
              {[...selectedVendor.assignmentHistory].reverse().slice(0, 4).map((h, i) => (
                <div key={`${h.changedAt}-${i}`} className="text-[11px] text-slate-600 flex justify-between">
                  <span>
                    {h.action} — {h.pointOfSaleName || h.pointOfSaleId}
                  </span>
                  <span className="text-slate-400">
                    {new Date(h.changedAt).toLocaleDateString('fr-FR')}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsEditModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading} className="bg-brand-cobalt hover:bg-brand-cobalt-hover text-white font-semibold shadow-sm">
              {actionLoading ? 'Mise à jour...' : 'Sauvegarder les modifications'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modale Portefeuille & Journal des Mouvements Vendeur */}
      <Modal
        isOpen={Boolean(walletVendor)}
        onClose={() => {
          setWalletVendor(null);
          setWalletDetail(null);
          setWalletError(null);
        }}
        title={walletVendor ? `Portefeuille — ${walletVendor.businessName}` : 'Portefeuille Vendeur'}
        description="Soldes réels des commissions, retraits en cours et journal chronologique des mouvements financiers."
        size="lg"
      >
        <div className="space-y-4 pt-2">
          {walletLoading ? (
            <div className="py-10 text-center text-xs text-slate-500">
              <RefreshIcon className="w-5 h-5 animate-spin mx-auto mb-2 text-brand-cobalt" />
              Chargement du portefeuille réel...
            </div>
          ) : walletError ? (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              {walletError}
            </div>
          ) : walletDetail ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-[16px] bg-[#F5F6F8] border border-[#E8EAED]">
                  <div className="text-[11px] font-medium text-[#6B7280]">Total gagné</div>
                  <div className="font-display text-base font-bold text-[#171717] mt-0.5 tabular-nums">
                    {walletDetail.balance.totalEarnedXOF.toLocaleString('fr-FR')} F
                  </div>
                </div>
                <div className="p-3.5 rounded-[16px] bg-[#ECFDF3] border border-emerald-200/80">
                  <div className="text-[11px] font-medium text-[#15803D]">Disponible</div>
                  <div className="font-display text-base font-bold text-[#15803D] mt-0.5 tabular-nums">
                    {walletDetail.balance.availableToWithdrawXOF.toLocaleString('fr-FR')} F
                  </div>
                </div>
                <div className="p-3.5 rounded-[16px] bg-[#FFF9E8] border border-[#FDE097]">
                  <div className="text-[11px] font-medium text-[#8A5B00]">En attente</div>
                  <div className="font-display text-base font-bold text-[#8A5B00] mt-0.5 tabular-nums">
                    {walletDetail.balance.activeWithdrawalsXOF.toLocaleString('fr-FR')} F
                  </div>
                </div>
                <div className="p-3.5 rounded-[16px] bg-[#FFF4EB] border border-[#FBC9A2]">
                  <div className="text-[11px] font-medium text-[#C2550E]">Déjà versé</div>
                  <div className="font-display text-base font-bold text-[#171717] mt-0.5 tabular-nums">
                    {walletDetail.balance.totalPaidXOF.toLocaleString('fr-FR')} F
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>
                  {walletDetail.commissionsCount} commission(s) • {walletDetail.withdrawalsCount} retrait(s)
                </span>
                <span>Devise : XOF (FCFA)</span>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="bg-slate-50 px-3 py-2 text-[11px] font-semibold uppercase text-slate-500 border-b border-slate-200">
                  Journal des mouvements ({walletDetail.movements.length})
                </div>
                {walletDetail.movements.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-400">
                    Aucun mouvement financier enregistré pour ce vendeur.
                  </div>
                ) : (
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                    {walletDetail.movements.map((m) => (
                      <div key={m.id} className="px-3 py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="flex items-start gap-2 min-w-0">
                          {m.direction === 'credit' ? (
                            <ArrowDownRight className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                          ) : m.direction === 'debit' ? (
                            <ArrowUpRight className="w-4 h-4 text-[#F07824] shrink-0 mt-0.5" />
                          ) : (
                            <Clock className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0">
                            <div className="font-medium text-slate-800 truncate">{m.label}</div>
                            <div className="text-[11px] text-slate-400 font-mono">
                              {m.reference} • {new Date(m.date).toLocaleString('fr-FR')}
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div
                            className={`font-bold ${
                              m.direction === 'credit'
                                ? 'text-emerald-700'
                                : m.direction === 'debit'
                                ? 'text-[#C2550E]'
                                : 'text-amber-700'
                            }`}
                          >
                            {m.direction === 'credit' ? '+' : m.direction === 'debit' ? '-' : ''}
                            {m.amountXOF.toLocaleString('fr-FR')} F
                          </div>
                          <div className="text-[10px] uppercase text-slate-400">{m.status}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex justify-end pt-2 border-t border-slate-100">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setWalletVendor(null);
                    setWalletDetail(null);
                  }}
                >
                  Fermer
                </Button>
              </div>
            </>
          ) : null}
        </div>
      </Modal>

      {/* Modale de cycle de vie (Désactivation / Archivage / Suppression protégée) */}
      {lifecycleVendor && (
        <EntityLifecycleModal
          isOpen={Boolean(lifecycleVendor)}
          onClose={() => setLifecycleVendor(null)}
          entityTitle={lifecycleVendor.businessName}
          entitySubtitle={`${lifecycleVendor.contactName} • ${lifecycleVendor.phone}`}
          entityTypeLabel="Vendeur"
          isCurrentlyArchived={lifecycleVendor.status === 'archived'}
          isCurrentlyDisabled={lifecycleVendor.status === 'suspended'}
          disableLabel="Suspendre le vendeur"
          disableDescription="Bloque temporairement l'accès vendeur sans détacher son point de vente ni altérer ses soldes."
          assignmentHistory={lifecycleVendor.assignmentHistory || []}
          loadDependencies={() => infrastructureService.getVendorDependencies(lifecycleVendor.id)}
          onDisable={async () => {
            await infrastructureService.updateVendorStatus(lifecycleVendor.id, {
              status: 'suspended',
              activationStatus: 'suspended',
            });
            setFeedback({
              type: 'success',
              message: `Vendeur "${lifecycleVendor.businessName}" suspendu.`,
            });
            await fetchData();
          }}
          onArchive={async (reason) => {
            await infrastructureService.archiveVendor(lifecycleVendor.id, reason);
            setFeedback({
              type: 'success',
              message: `Vendeur "${lifecycleVendor.businessName}" archivé. Son historique financier et commercial est préservé.`,
            });
            await fetchData();
          }}
          onDelete={async () => {
            await infrastructureService.deleteVendor(lifecycleVendor.id);
            setFeedback({
              type: 'success',
              message: `Vendeur "${lifecycleVendor.businessName}" supprimé définitivement.`,
            });
            await fetchData();
          }}
        />
      )}
    </div>
  );
}

export default VendorsPage;
