import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import {
  RouterIcon,
  RefreshIcon,
  SearchIcon,
    SecurityValidIcon,
  AddIcon,
  EditIcon,
    } from '@/components/icons';
import { routerService, RouterItem } from '@/services/routerService';
import { infrastructureService, WifiZoneItem } from '@/services/infrastructureService';
import { useAuthUser } from '@/hooks/useAuthUser';

export function AdminRoutersPage(): React.JSX.Element {
  const { isSuperAdmin } = useAuthUser();
  const [routers, setRouters] = useState<RouterItem[]>([]);
  const [zones, setZones] = useState<WifiZoneItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [isRestrictedForAdmin, setIsRestrictedForAdmin] = useState(false);
  const [testingRouterId, setTestingRouterId] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Modals state
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [selectedRouter, setSelectedRouter] = useState<RouterItem | null>(null);

  // Create form
  const [createForm, setCreateForm] = useState({
    name: '',
    ipAddress: '192.168.88.1',
    apiPort: 8728,
    username: 'admin',
    password: '',
    rosVersion: 'v7' as 'v6' | 'v7',
    model: '',
    zoneIds: [] as string[],
    notes: '',
  });

  // Edit form
  const [editForm, setEditForm] = useState({
    name: '',
    ipAddress: '',
    apiPort: 8728,
    rosVersion: 'v7' as 'v6' | 'v7',
    status: 'online' as 'online' | 'offline' | 'unreachable' | 'maintenance',
    model: '',
    zoneIds: [] as string[],
    notes: '',
  });

  const fetchRoutersAndZones = useCallback(async () => {
    setLoading(true);
    setIsRestrictedForAdmin(false);
    try {
      const [zonesData, routersData] = await Promise.all([
        infrastructureService.listWifiZones().catch(() => []),
        routerService.listRouters().catch((err) => {
          if (err?.status === 403 || err?.statusCode === 403) {
            setIsRestrictedForAdmin(true);
          }
          return [];
        }),
      ]);
      setZones(zonesData);
      setRouters(routersData);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRoutersAndZones();
  }, [fetchRoutersAndZones]);

  const handleTestConnection = async (routerId: string) => {
    setTestingRouterId(routerId);
    setFeedback(null);
    try {
      const res = await routerService.testConnection(routerId);
      setFeedback({
        type: 'success',
        message: res.message || 'Routeur MikroTik joignable avec succès via l\'API',
      });
      fetchRoutersAndZones();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Échec du test de communication avec le routeur',
      });
    } finally {
      setTestingRouterId(null);
    }
  };

  const handleCreateRouter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createForm.name.trim() || !createForm.ipAddress.trim() || !createForm.username.trim() || !createForm.password) {
      setFeedback({ type: 'error', message: 'Nom, IP, identifiant et mot de passe API sont requis' });
      return;
    }

    setActionLoading(true);
    try {
      await routerService.createRouter({
        name: createForm.name.trim(),
        ipAddress: createForm.ipAddress.trim(),
        apiPort: Number(createForm.apiPort) || 8728,
        username: createForm.username.trim(),
        password: createForm.password,
        rosVersion: createForm.rosVersion,
        model: createForm.model.trim() || null,
        zoneIds: createForm.zoneIds,
        notes: createForm.notes.trim() || null,
      });
      setFeedback({ type: 'success', message: `Routeur "${createForm.name}" ajouté avec succès et identifiants chiffrés en AES-256 !` });
      setIsCreateModalOpen(false);
      setCreateForm({
        name: '',
        ipAddress: '192.168.88.1',
        apiPort: 8728,
        username: 'admin',
        password: '',
        rosVersion: 'v7',
        model: '',
        zoneIds: [],
        notes: '',
      });
      fetchRoutersAndZones();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Échec de création du routeur' });
    } finally {
      setActionLoading(false);
    }
  };

  const openEditModal = (r: RouterItem) => {
    setSelectedRouter(r);
    setEditForm({
      name: r.name,
      ipAddress: r.ipAddress,
      apiPort: r.apiPort || 8728,
      rosVersion: r.rosVersion,
      status: r.status,
      model: r.model || '',
      zoneIds: r.zoneIds || [],
      notes: '',
    });
    setIsEditModalOpen(true);
  };

  const handleUpdateRouter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRouter) return;

    setActionLoading(true);
    try {
      await routerService.updateRouter(selectedRouter.id, {
        name: editForm.name.trim(),
        ipAddress: editForm.ipAddress.trim(),
        apiPort: Number(editForm.apiPort) || 8728,
        rosVersion: editForm.rosVersion,
        status: editForm.status,
        model: editForm.model.trim() || null,
        zoneIds: editForm.zoneIds,
      });
      setFeedback({ type: 'success', message: `Routeur "${editForm.name}" mis à jour avec succès !` });
      setIsEditModalOpen(false);
      fetchRoutersAndZones();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Échec de mise à jour du routeur' });
    } finally {
      setActionLoading(false);
    }
  };

  const filteredRouters = useMemo(() => {
    return routers.filter((r) => {
      const q = searchQuery.toLowerCase();
      return (
        searchQuery === '' ||
        r.name.toLowerCase().includes(q) ||
        r.ipAddress.toLowerCase().includes(q) ||
        (r.model && r.model.toLowerCase().includes(q))
      );
    });
  }, [routers, searchQuery]);

  const zoneMap = useMemo(() => {
    const map = new Map<string, string>();
    zones.forEach((z) => map.set(z.id, z.name));
    return map;
  }, [zones]);

  return (
    <div className="space-y-6">
      {/* Toast Feedback */}
      {feedback && (
        <div
          className={`p-4 rounded-xl text-xs font-semibold flex items-center justify-between ${
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
              : 'bg-red-50 text-red-900 border border-red-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button onClick={() => setFeedback(null)} className="text-slate-400 hover:text-slate-600">
            ×
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <RouterIcon className="w-6 h-6 text-yellow-500" />
            Parc des Routeurs MikroTik
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Supervision opérationnelle des équipements Hotspot, état de liaison et couverture des zones Wi-Fi.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={fetchRoutersAndZones} disabled={loading}>
            <RefreshIcon className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </Button>
          <Button
            size="sm"
            onClick={() => setIsCreateModalOpen(true)}
            className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold"
          >
            <AddIcon className="w-4 h-4 mr-1.5" />
            Nouveau Routeur
          </Button>
        </div>
      </div>

      {isRestrictedForAdmin && !isSuperAdmin ? (
        <div className="space-y-6">
          <div className="p-5 rounded-2xl bg-amber-50/80 border border-amber-200 text-slate-800 space-y-2">
            <div className="flex items-center gap-2">
              <SecurityValidIcon className="w-5 h-5 text-amber-600" />
              <h3 className="text-sm font-bold text-slate-900">
                Gouvernance de Sécurité : Chiffrement & Clés Réservées
              </h3>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              La gestion des identifiants sensibles est surveillée. Votre rôle administrateur permet le pilotage des routeurs autorisés.
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Search bar */}
          <div className="flex items-center justify-between bg-white p-3 rounded-xl border border-slate-200">
            <div className="relative w-full sm:w-72">
              <SearchIcon className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Rechercher nom, IP, modèle..."
                className="pl-9 text-xs h-9"
              />
            </div>
            <span className="text-xs text-slate-500 font-medium">
              {filteredRouters.length} routeur{filteredRouters.length > 1 ? 's' : ''} répertorié{filteredRouters.length > 1 ? 's' : ''}
            </span>
          </div>

          {/* Routers Grid */}
          {loading ? (
            <div className="text-center py-12 text-slate-400">
              <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-yellow-500" />
              Chargement des routeurs...
            </div>
          ) : filteredRouters.length === 0 ? (
            <div className="text-center py-12 bg-white border border-slate-200 rounded-xl">
              <RouterIcon className="w-10 h-10 mx-auto mb-2 text-slate-300" />
              <p className="text-sm font-semibold text-slate-700">Aucun routeur MikroTik configuré</p>
              <p className="text-xs text-slate-400 mt-1">
                Ajoutez un premier équipement MikroTik pour démarrer la synchronisation de vos coupons Hotspot.
              </p>
              <div className="mt-4">
                <Button size="sm" onClick={() => setIsCreateModalOpen(true)} className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold">
                  <AddIcon className="w-3.5 h-3.5 mr-1" />
                  Ajouter un routeur
                </Button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredRouters.map((router) => {
                const isOnline = router.status === 'online';
                const assignedZoneNames = (router.zoneIds || []).map((zid) => zoneMap.get(zid) || zid);

                return (
                  <Card key={router.id} className="p-5 bg-white border border-slate-200 shadow-sm flex flex-col justify-between hover:shadow-md transition-shadow">
                    <div>
                      <div className="flex items-start justify-between">
                        <div className="flex items-center gap-2.5">
                          <div className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold ${
                            isOnline ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'
                          }`}>
                            <RouterIcon className="w-5 h-5" />
                          </div>
                          <div>
                            <h3 className="text-sm font-bold text-slate-900">{router.name}</h3>
                            <span className="text-[11px] font-mono text-slate-400">
                              {router.ipAddress} {router.apiPort ? `:${router.apiPort}` : ''}
                            </span>
                          </div>
                        </div>
                        <Badge variant={isOnline ? 'success' : router.status === 'offline' ? 'outline' : 'error'}>
                          {router.status}
                        </Badge>
                      </div>

                      <div className="mt-4 pt-3 border-t border-slate-100 space-y-1.5 text-xs text-slate-600">
                        <div className="flex justify-between">
                          <span className="text-slate-400">RouterOS :</span>
                          <span className="font-semibold text-slate-800">{router.rosVersion.toUpperCase()}</span>
                        </div>
                        {router.model && (
                          <div className="flex justify-between">
                            <span className="text-slate-400">Modèle :</span>
                            <span className="font-semibold text-slate-800">{router.model}</span>
                          </div>
                        )}
                        <div className="flex justify-between">
                          <span className="text-slate-400">Zones rattachées :</span>
                          <span className="font-semibold text-slate-800">
                            {assignedZoneNames.length > 0 ? assignedZoneNames.join(', ') : 'Aucune'}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">Dernier contact :</span>
                          <span className="font-mono text-[11px] text-slate-500">
                            {router.lastSeenAt ? new Date(router.lastSeenAt).toLocaleString('fr-FR') : 'Inconnu'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-100 flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openEditModal(router)}
                        className="text-xs flex-1 justify-center"
                      >
                        <EditIcon className="w-3.5 h-3.5 mr-1" />
                        Modifier
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleTestConnection(router.id)}
                        disabled={testingRouterId === router.id}
                        className="text-xs flex-1 justify-center border-yellow-300 hover:bg-yellow-50"
                      >
                        <RefreshIcon className={`w-3.5 h-3.5 mr-1 ${testingRouterId === router.id ? 'animate-spin' : ''}`} />
                        {testingRouterId === router.id ? 'Test...' : 'Tester liaison'}
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Modal Créer Routeur */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        title="Ajouter un Routeur MikroTik"
        description="Enregistrez un équipement RouterOS pour l'export automatique des profils Hotspot."
      >
        <form onSubmit={handleCreateRouter} className="space-y-4 pt-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Nom du Routeur *
            </label>
            <Input
              value={createForm.name}
              onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })}
              placeholder="Ex: MikroTik-Hotspot-Akpakpa"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Adresse IP ou Hostname *
              </label>
              <Input
                value={createForm.ipAddress}
                onChange={(e) => setCreateForm({ ...createForm, ipAddress: e.target.value })}
                placeholder="192.168.88.1"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Port API RouterOS *
              </label>
              <Input
                type="number"
                value={createForm.apiPort}
                onChange={(e) => setCreateForm({ ...createForm, apiPort: Number(e.target.value) })}
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Identifiant API MikroTik *
              </label>
              <Input
                value={createForm.username}
                onChange={(e) => setCreateForm({ ...createForm, username: e.target.value })}
                placeholder="admin"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Mot de Passe API *
              </label>
              <Input
                type="password"
                value={createForm.password}
                onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })}
                placeholder="••••••••"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Version RouterOS *
              </label>
              <select
                value={createForm.rosVersion}
                onChange={(e) => setCreateForm({ ...createForm, rosVersion: e.target.value as 'v6' | 'v7' })}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
              >
                <option value="v7">RouterOS v7 (Recommandé)</option>
                <option value="v6">RouterOS v6 (Legacy)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Modèle Matériel (Optionnel)
              </label>
              <Input
                value={createForm.model}
                onChange={(e) => setCreateForm({ ...createForm, model: e.target.value })}
                placeholder="Ex: RB750Gr3, hAP ac3"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Zones Wi-Fi Associées
            </label>
            <div className="max-h-32 overflow-y-auto border border-slate-200 rounded-lg p-2 space-y-1 bg-slate-50">
              {zones.length === 0 ? (
                <span className="text-xs text-slate-400">Aucune zone Wi-Fi disponible</span>
              ) : (
                zones.map((zone) => (
                  <label key={zone.id} className="flex items-center gap-2 p-1 hover:bg-white rounded cursor-pointer text-xs">
                    <input
                      type="checkbox"
                      checked={createForm.zoneIds.includes(zone.id)}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setCreateForm({ ...createForm, zoneIds: [...createForm.zoneIds, zone.id] });
                        } else {
                          setCreateForm({ ...createForm, zoneIds: createForm.zoneIds.filter((id) => id !== zone.id) });
                        }
                      }}
                      className="rounded text-yellow-500 focus:ring-yellow-400"
                    />
                    <span className="font-semibold text-slate-800">{zone.name}</span>
                  </label>
                ))
              )}
            </div>
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsCreateModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading} className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold">
              {actionLoading ? 'Enregistrement...' : 'Enregistrer le routeur'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Modifier Routeur */}
      <Modal
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        title="Modifier l'Équipement Routeur"
        description="Mettez à jour les paramètres réseau et l'état opérationnel."
      >
        <form onSubmit={handleUpdateRouter} className="space-y-4 pt-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Nom du Routeur *
            </label>
            <Input
              value={editForm.name}
              onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Adresse IP ou Hostname *
              </label>
              <Input
                value={editForm.ipAddress}
                onChange={(e) => setEditForm({ ...editForm, ipAddress: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Port API *
              </label>
              <Input
                type="number"
                value={editForm.apiPort}
                onChange={(e) => setEditForm({ ...editForm, apiPort: Number(e.target.value) })}
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Statut Opérationnel *
              </label>
              <select
                value={editForm.status}
                onChange={(e) => setEditForm({ ...editForm, status: e.target.value as any })}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
              >
                <option value="online">En ligne (Online)</option>
                <option value="offline">Hors ligne (Offline)</option>
                <option value="maintenance">Maintenance</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Modèle Matériel
              </label>
              <Input
                value={editForm.model}
                onChange={(e) => setEditForm({ ...editForm, model: e.target.value })}
                placeholder="Ex: RB750Gr3"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Zones Wi-Fi Associées
            </label>
            <div className="max-h-32 overflow-y-auto border border-slate-200 rounded-lg p-2 space-y-1 bg-slate-50">
              {zones.length === 0 ? (
                <span className="text-xs text-slate-400">Aucune zone Wi-Fi disponible</span>
              ) : (
                zones.map((zone) => (
                  <label key={zone.id} className="flex items-center gap-2 p-1 hover:bg-white rounded cursor-pointer text-xs">
                    <input
                      type="checkbox"
                      checked={editForm.zoneIds.includes(zone.id)}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setEditForm({ ...editForm, zoneIds: [...editForm.zoneIds, zone.id] });
                        } else {
                          setEditForm({ ...editForm, zoneIds: editForm.zoneIds.filter((id) => id !== zone.id) });
                        }
                      }}
                      className="rounded text-yellow-500 focus:ring-yellow-400"
                    />
                    <span className="font-semibold text-slate-800">{zone.name}</span>
                  </label>
                ))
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
export default AdminRoutersPage;
