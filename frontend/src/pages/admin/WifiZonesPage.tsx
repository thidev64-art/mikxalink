import React, { useState, useEffect, useCallback } from 'react';
import { GuidedEmptyState } from '@/components/admin/GuidedEmptyState';
import { Layers } from 'lucide-react';
import {
  WifiZoneIcon,
  AddIcon,
  RefreshIcon,
  SearchIcon,
  RouterIcon,
  NetworkOnlineIcon,
  PosIcon,
  EditIcon,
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
} from '@/services/infrastructureService';
import { routerService, RouterItem } from '@/services/routerService';

export function WifiZonesPage(): React.JSX.Element {
  const [zones, setZones] = useState<WifiZoneItem[]>([]);
  const [pointsOfSale, setPointsOfSale] = useState<PointOfSaleItem[]>([]);
  const [routers, setRouters] = useState<RouterItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive' | 'archived'>('all');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [editingZone, setEditingZone] = useState<WifiZoneItem | null>(null);
  const [lifecycleZone, setLifecycleZone] = useState<WifiZoneItem | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [feeSavingId, setFeeSavingId] = useState<string | null>(null);

  /** Qui paie les frais MoneyFusion des achats en ligne de la zone : le client, ou la zone elle-même. */
  const toggleCustomerFees = async (zone: WifiZoneItem) => {
    const next = zone.customerPaysOnlineFees === false;
    setFeeSavingId(zone.id);
    // Affichage immédiat, annulé si le serveur refuse
    setZones((prev) => prev.map((z) => (z.id === zone.id ? { ...z, customerPaysOnlineFees: next } : z)));
    try {
      await infrastructureService.updateWifiZone(zone.id, { customerPaysOnlineFees: next });
      setFeedback({
        type: 'success',
        message: next
          ? `Zone « ${zone.name} » : les clients paient de nouveau les frais de paiement en ligne (+3 %).`
          : `Zone « ${zone.name} » : les clients paient le prix exact, les frais de paiement sont à votre charge.`,
      });
    } catch (err: any) {
      setZones((prev) => prev.map((z) => (z.id === zone.id ? { ...z, customerPaysOnlineFees: zone.customerPaysOnlineFees } : z)));
      setFeedback({ type: 'error', message: err.message || 'Le réglage des frais n’a pas pu être enregistré.' });
    } finally {
      setFeeSavingId(null);
    }
  };

  const [form, setForm] = useState({
    name: '',
    description: '',
  });

  const [editForm, setEditForm] = useState({
    name: '',
    description: '',
    status: 'active' as 'active' | 'inactive',
  });

  const fetchZones = useCallback(async () => {
    setLoading(true);
    try {
      const [zonesData, posData] = await Promise.all([
        infrastructureService.listWifiZones(),
        infrastructureService.listPointsOfSale(),
      ]);
      setZones(zonesData);
      setPointsOfSale(posData);
      // Le rattachement réel est porté par le routeur (router.zoneIds) : la liste zone.routerIds
      // n'est pas maintenue lors de la création / de l'onboarding des routeurs.
      try {
        setRouters(await routerService.listRouters());
      } catch {
        setRouters([]);
      }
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

  const openEditModal = (zone: WifiZoneItem) => {
    setEditingZone(zone);
    setEditForm({
      name: zone.name,
      description: zone.description || '',
      status: zone.status === 'inactive' ? 'inactive' : 'active',
    });
  };

  const handleUpdateZone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingZone || !editForm.name) return;

    setActionLoading(true);
    try {
      await infrastructureService.updateWifiZone(editingZone.id, {
        name: editForm.name,
        description: editForm.description || null,
        status: editForm.status,
      });
      setFeedback({ type: 'success', message: `Zone "${editForm.name}" mise à jour.` });
      setEditingZone(null);
      fetchZones();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec de mise à jour de la zone' });
    } finally {
      setActionLoading(false);
    }
  };

  const filteredZones = zones.filter((z) => {
    const matchesSearch =
      z.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (z.description && z.description.toLowerCase().includes(searchQuery.toLowerCase()));
    const matchesStatus = statusFilter === 'all' || z.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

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
            <WifiZoneIcon className="w-6 h-6 text-[#F07824]" />
            Zones de Couverture Wi-Fi
          </h1>
          <p className="text-sm text-[#6B7280] mt-1">
            Découpage territorial, secteurs Hotspot, regroupement des points de vente et routeurs MikroTik.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <RefreshButton onClick={fetchZones} loading={loading} />
          <Button size="sm" onClick={() => setIsCreateModalOpen(true)}>
            <AddIcon className="w-4 h-4" />
            Nouvelle Zone
          </Button>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200">
        <div className="flex items-center gap-1.5 overflow-x-auto text-xs font-semibold">
          {([
            ['all', `Toutes (${zones.length})`],
            ['active', `Actives (${zones.filter((z) => z.status === 'active').length})`],
            ['inactive', `Inactives (${zones.filter((z) => z.status === 'inactive').length})`],
            ['archived', `Archivées (${zones.filter((z) => z.status === 'archived').length})`],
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
            placeholder="Rechercher une zone Wi-Fi..."
            className="pl-9 text-xs h-9"
          />
        </div>
      </div>

      {/* Zones Grid */}
      {loading ? (
        <div className="text-center py-16 text-slate-400">
          <RefreshIcon className="w-8 h-8 animate-spin mx-auto mb-2 text-brand-cobalt" />
          Chargement des zones...
        </div>
      ) : zones.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl">
          <GuidedEmptyState
            icon={<WifiZoneIcon className="w-7 h-7" />}
            title="Commencez par créer votre première zone Wi-Fi"
            description="Une zone, c’est le lieu où vous vendez votre Wi-Fi. Vos routeurs, forfaits et points de vente y seront rattachés."
            points={[
              'Exemples : « Maison GJPB », « Quartier Bè », « Boutique du marché ».',
              'Une seule zone suffit pour démarrer ; vous en ajouterez d’autres si vous ouvrez de nouveaux lieux.',
            ]}
            actionLabel="Créer ma première zone"
            onAction={() => setIsCreateModalOpen(true)}
          />
        </div>
      ) : filteredZones.length === 0 ? (
        <div className="text-center py-16 bg-white border border-slate-200 rounded-xl">
          <WifiZoneIcon className="w-10 h-10 mx-auto mb-2 text-slate-300" />
          <p className="text-sm font-semibold text-slate-700">Aucune zone Wi-Fi trouvée</p>
          <p className="text-xs text-slate-400 mt-1">Ajustez votre filtre ou créez une nouvelle zone géographique.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredZones.map((zone) => {
            const posInZone = pointsOfSale.filter((p) => p.zoneId === zone.id);
            const activePosInZone = posInZone.filter((p) => p.status !== 'archived');
            const zoneRouterCount = new Set([
              ...(zone.routerIds || []),
              ...routers.filter((r) => (r.zoneIds || []).includes(zone.id)).map((r) => r.id),
            ]).size;

            return (
              <Card
                key={zone.id}
                className={`p-5 bg-white border shadow-sm flex flex-col justify-between hover:shadow-md transition-shadow ${
                  zone.status === 'archived' ? 'border-slate-200 opacity-80' : 'border-slate-200'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="w-9 h-9 rounded-lg bg-brand-cobalt-soft flex items-center justify-center text-brand-cobalt">
                        <NetworkOnlineIcon className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="text-base font-bold text-slate-900">{zone.name}</h3>
                        <span className="text-[11px] font-mono text-slate-400">ID: {zone.id.slice(-8)}</span>
                      </div>
                    </div>
                    <Badge
                      variant={
                        zone.status === 'active'
                          ? 'success'
                          : zone.status === 'archived'
                          ? 'warning'
                          : 'outline'
                      }
                    >
                      {zone.status === 'active'
                        ? 'Active'
                        : zone.status === 'archived'
                        ? 'Archivée'
                        : 'Inactive'}
                    </Badge>
                  </div>

                  <p className="text-xs text-slate-600 mt-3 line-clamp-2">
                    {zone.description || 'Aucune description spécifique renseignée.'}
                  </p>

                  <div className="mt-4 pt-3 border-t border-slate-100 space-y-1.5 text-xs text-slate-500">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1">
                        <PosIcon className="w-3.5 h-3.5 text-slate-400" />
                        Points de vente
                      </span>
                      <span className="font-semibold text-slate-800">
                        {activePosInZone.length} actif(s) / {posInZone.length} total
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1">
                        <RouterIcon className="w-3.5 h-3.5 text-slate-400" />
                        Routeurs rattachés
                      </span>
                      <span className="font-semibold text-slate-800">
                        {zoneRouterCount} routeur{zoneRouterCount > 1 ? 's' : ''}
                      </span>
                    </div>
                  </div>

                  {zone.status !== 'archived' && (() => {
                    const customerPays = zone.customerPaysOnlineFees !== false;
                    const saving = feeSavingId === zone.id;
                    return (
                      <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-800">Frais de paiement payés par le client</p>
                          <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                            {customerPays
                              ? 'Achat en ligne : 200 F → 207 F pour le client.'
                              : 'Le client paie 200 F, les frais (≈ 3 %) sont déduits de vos recettes.'}
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={customerPays}
                          aria-label={`Frais de paiement payés par le client dans la zone ${zone.name}`}
                          data-testid={`zone-fee-switch-${zone.id}`}
                          disabled={saving}
                          onClick={() => toggleCustomerFees(zone)}
                          className={`relative shrink-0 w-11 h-6 rounded-full transition-colors duration-200 cursor-pointer disabled:opacity-60 ${
                            customerPays ? 'bg-emerald-500' : 'bg-slate-300'
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform duration-200 ${
                              customerPays ? 'translate-x-5' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })()}
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                  {zone.status !== 'archived' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openEditModal(zone)}
                      className="text-xs h-8"
                    >
                      <EditIcon className="w-3.5 h-3.5 mr-1" />
                      Modifier
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setLifecycleZone(zone)}
                    className="text-xs h-8 border-amber-300 text-amber-800 hover:bg-amber-50"
                  >
                    <Layers className="w-3.5 h-3.5 mr-1" />
                    Archiver / Supprimer
                  </Button>
                </div>
              </Card>
            );
          })}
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

      {/* Modal Modifier Zone */}
      <Modal
        isOpen={Boolean(editingZone)}
        onClose={() => setEditingZone(null)}
        title={`Modifier la Zone — ${editingZone?.name || ''}`}
        description="Mettez à jour le libellé, la description ou le statut opérationnel de cette zone."
      >
        <form onSubmit={handleUpdateZone} className="space-y-4 pt-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Nom de la Zone *
            </label>
            <Input
              value={editForm.name}
              onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Description
            </label>
            <Input
              value={editForm.description}
              onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Statut Opérationnel
            </label>
            <select
              value={editForm.status}
              onChange={(e) => setEditForm({ ...editForm, status: e.target.value as 'active' | 'inactive' })}
              className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30 bg-white"
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive (désactivée)</option>
            </select>
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setEditingZone(null)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading}>
              {actionLoading ? 'Enregistrement...' : 'Sauvegarder'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modale de gestion du cycle de vie & suppression protégée */}
      {lifecycleZone && (
        <EntityLifecycleModal
          isOpen={Boolean(lifecycleZone)}
          onClose={() => setLifecycleZone(null)}
          entityTitle={lifecycleZone.name}
          entitySubtitle={`ID: ${lifecycleZone.id}`}
          entityTypeLabel="Zone Wi-Fi"
          isCurrentlyArchived={lifecycleZone.status === 'archived'}
          isCurrentlyDisabled={lifecycleZone.status === 'inactive'}
          disableLabel="Désactiver la zone"
          disableDescription="Passe la zone en statut Inactif de façon réversible sans supprimer ses points de vente ni son historique."
          loadDependencies={() => infrastructureService.getWifiZoneDependencies(lifecycleZone.id)}
          onDisable={async () => {
            await infrastructureService.updateWifiZone(lifecycleZone.id, { status: 'inactive' });
            setFeedback({ type: 'success', message: `Zone "${lifecycleZone.name}" désactivée.` });
            await fetchZones();
          }}
          onArchive={async (reason) => {
            await infrastructureService.archiveWifiZone(lifecycleZone.id, reason);
            setFeedback({ type: 'success', message: `Zone "${lifecycleZone.name}" archivée.` });
            await fetchZones();
          }}
          onDelete={async () => {
            await infrastructureService.deleteWifiZone(lifecycleZone.id);
            setFeedback({ type: 'success', message: `Zone "${lifecycleZone.name}" supprimée définitivement.` });
            await fetchZones();
          }}
        />
      )}
    </div>
  );
}
export default WifiZonesPage;
