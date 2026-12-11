import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import { PageAlert } from '@/components/ui/PageAlert';
import { RefreshButton } from '@/components/ui/RefreshButton';
import { Activity, Layers, ShoppingCart, CheckCircle2, AlertTriangle, XCircle, ShieldCheck, RefreshCw, Info, Ticket } from 'lucide-react';
import {
  RouterIcon,
  RefreshIcon,
  SearchIcon,
  SecurityValidIcon,
  AddIcon,
  EditIcon,
} from '@/components/icons';
import { EntityLifecycleModal } from '@/components/admin/EntityLifecycleModal';
import { WalledGardenSyncModal } from '@/components/admin/WalledGardenSyncModal';
import { RouterOnboardingWizardModal } from '@/components/admin/RouterOnboardingWizardModal';
import { MikhmonImportModal } from '@/components/admin/MikhmonImportModal';
import { routerService, RouterItem, RouterPurchaseJourneyReadiness } from '@/services/routerService';
import { infrastructureService, WifiZoneItem } from '@/services/infrastructureService';
import { useAuthUser } from '@/hooks/useAuthUser';

export function AdminRoutersPage(): React.JSX.Element {
  const { isSuperAdmin, isAdmin } = useAuthUser();
  const [routers, setRouters] = useState<RouterItem[]>([]);
  const [zones, setZones] = useState<WifiZoneItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active_park' | 'archived'>('all');
  const [isRestrictedForAdmin, setIsRestrictedForAdmin] = useState(false);
  const [testingRouterId, setTestingRouterId] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Modals state
  const [isOnboardingOpen, setIsOnboardingOpen] = useState(false);
  const [onboardingResumeRouter, setOnboardingResumeRouter] = useState<RouterItem | null>(null);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [selectedRouter, setSelectedRouter] = useState<RouterItem | null>(null);
  const [lifecycleRouter, setLifecycleRouter] = useState<RouterItem | null>(null);
  const [walledGardenModalRouter, setWalledGardenModalRouter] = useState<RouterItem | null>(null);
  const [mikhmonRouter, setMikhmonRouter] = useState<RouterItem | null>(null);

  // Purchase Journey Modal State (Mission 05.20-D)
  const [purchaseJourneyModalRouter, setPurchaseJourneyModalRouter] = useState<RouterItem | null>(null);
  const [readinessData, setReadinessData] = useState<RouterPurchaseJourneyReadiness | null>(null);
  const [readinessLoading, setReadinessLoading] = useState(false);
  const [syncingWalledGarden, setSyncingWalledGarden] = useState(false);
  const [readinessMap, setReadinessMap] = useState<Record<string, RouterPurchaseJourneyReadiness>>({});

  const handleCheckReadiness = async (routerId: string) => {
    setReadinessLoading(true);
    try {
      const res = await routerService.checkPurchaseJourneyReadiness(routerId);
      setReadinessData(res);
      setReadinessMap((prev) => ({ ...prev, [routerId]: res }));
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Erreur lors du contrôle du parcours d\'achat',
      });
    } finally {
      setReadinessLoading(false);
    }
  };

  const handleSyncWalledGardenFromModal = async (routerId: string) => {
    setSyncingWalledGarden(true);
    try {
      const res = await routerService.syncWalledGarden(routerId, {
        includeFontsCdn: true,
        includeHttpsIpRules: true,
      });
      setReadinessData(res.readiness);
      setReadinessMap((prev) => ({ ...prev, [routerId]: res.readiness }));
      setFeedback({
        type: 'success',
        message: res.writePerformed
          ? `Walled Garden synchronisé sur ${res.routerName} (${res.rulesCreatedCount} créée(s), ${res.rulesUpdatedCount} actualisée(s)).`
          : `Walled Garden déjà conforme sur ${res.routerName}.`,
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Erreur lors de la synchronisation Walled Garden',
      });
    } finally {
      setSyncingWalledGarden(false);
    }
  };

  const openPurchaseJourneyModal = (router: RouterItem) => {
    setPurchaseJourneyModalRouter(router);
    const existing = readinessMap[router.id];
    if (existing) {
      setReadinessData(existing);
    } else {
      setReadinessData(null);
    }
    handleCheckReadiness(router.id);
  };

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
      status: r.status === 'archived' ? 'maintenance' : r.status,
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
      const matchesStatus =
        statusFilter === 'all' ||
        (statusFilter === 'archived' ? r.status === 'archived' : r.status !== 'archived');
      const q = searchQuery.toLowerCase();
      const matchesQuery =
        searchQuery === '' ||
        r.name.toLowerCase().includes(q) ||
        r.ipAddress.toLowerCase().includes(q) ||
        (r.model && r.model.toLowerCase().includes(q));
      return matchesStatus && matchesQuery;
    });
  }, [routers, searchQuery, statusFilter]);

  const zoneMap = useMemo(() => {
    const map = new Map<string, string>();
    zones.forEach((z) => map.set(z.id, z.name));
    return map;
  }, [zones]);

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
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-2">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#F07824] mb-1">
            <RouterIcon className="w-3.5 h-3.5" />
            <span>Infrastructure MikroTik &amp; Relais mTLS</span>
          </div>
          <h1 className="font-display text-2xl sm:text-[28px] font-bold tracking-tight text-[#171717]">
            Parc des Routeurs MikroTik
          </h1>
          <p className="text-sm text-[#6B7280] mt-1">
            Supervision opérationnelle des équipements Hotspot, état de liaison et couverture des zones Wi-Fi.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/admin/walled-garden">
            <Button variant="outline" size="sm" pill>
              <ShieldCheck className="w-4 h-4 text-[#F07824]" />
              Wallet Garden
            </Button>
          </Link>
          <RefreshButton onClick={fetchRoutersAndZones} loading={loading} />
          <Button
            variant="primary"
            size="sm"
            pill
            data-testid="open-router-onboarding-btn"
            onClick={() => {
              setOnboardingResumeRouter(null);
              setIsOnboardingOpen(true);
            }}
          >
            <AddIcon className="w-4 h-4" />
            Ajouter un routeur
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
          {/* Search bar & status tabs */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3.5 rounded-[20px] border border-surface-border shadow-bento">
            <div className="inline-flex items-center gap-1 rounded-full border border-surface-border bg-surface-subtle p-1 overflow-x-auto text-xs font-semibold">
              {([
                ['all', `Tous (${routers.length})`],
                ['active_park', `Parc actif (${routers.filter((r) => r.status !== 'archived').length})`],
                ['archived', `Archivés (${routers.filter((r) => r.status === 'archived').length})`],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setStatusFilter(key)}
                  className={`px-3.5 py-1.5 rounded-full transition-all cursor-pointer whitespace-nowrap ${
                    statusFilter === key
                      ? 'bg-brand-navy text-white shadow-navy'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-64">
                <SearchIcon className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-muted pointer-events-none" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Rechercher nom, IP, modèle..."
                  className="pl-10 text-xs h-10 rounded-full bg-surface-subtle focus:bg-white"
                />
              </div>
              <Button
                variant="primary"
                size="sm"
                pill
                data-testid="toolbar-router-onboarding-btn"
                onClick={() => {
                  setOnboardingResumeRouter(null);
                  setIsOnboardingOpen(true);
                }}
                className="shrink-0 whitespace-nowrap"
              >
                <AddIcon className="w-3.5 h-3.5" />
                Assistant MikroTik
              </Button>
            </div>
          </div>

          {/* Routers Grid */}
          {loading ? (
            <div className="text-center py-14 rounded-[20px] border border-surface-border bg-white shadow-bento text-ink-secondary">
              <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2.5 text-brand-cobalt" />
              <span className="text-xs font-semibold">Chargement des routeurs MikroTik...</span>
            </div>
          ) : filteredRouters.length === 0 ? (
            <div className="text-center py-14 bg-white border border-surface-border rounded-[20px] shadow-bento">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-brand-cobalt-soft text-brand-cobalt flex items-center justify-center mb-3">
                <RouterIcon className="w-7 h-7" />
              </div>
              <p className="font-display text-base font-bold text-ink-primary">Aucun routeur MikroTik configuré</p>
              <p className="text-xs text-ink-secondary mt-1 max-w-sm mx-auto">
                Ajoutez un premier équipement MikroTik pour démarrer la synchronisation de vos coupons Hotspot.
              </p>
              <div className="mt-5">
                <Button
                  variant="primary"
                  size="sm"
                  pill
                  onClick={() => {
                    setOnboardingResumeRouter(null);
                    setIsOnboardingOpen(true);
                  }}
                >
                  <AddIcon className="w-3.5 h-3.5 mr-1" />
                  Ajouter un routeur
                </Button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {filteredRouters.map((router) => {
                const isOnline = router.status === 'online';
                const assignedZoneNames = (router.zoneIds || []).map((zid) => zoneMap.get(zid) || zid);

                return (
                  <Card
                    key={router.id}
                    interactive
                    className="p-5 flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 border ${
                              isOnline
                                ? 'bg-brand-cobalt-soft text-brand-cobalt border-brand-cobalt-border/60'
                                : 'bg-surface-muted text-ink-secondary border-surface-border'
                            }`}
                          >
                            <RouterIcon className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <h3 className="font-display text-sm font-extrabold text-ink-primary truncate">
                              {router.name}
                            </h3>
                            <span className="inline-flex items-center mt-0.5 rounded-md bg-surface-subtle border border-surface-border px-1.5 py-0.5 text-[11px] font-mono text-ink-secondary">
                              {router.ipAddress}
                              {router.apiPort ? `:${router.apiPort}` : ''}
                            </span>
                          </div>
                        </div>
                        <Badge
                          dot
                          variant={
                            isOnline
                              ? 'success'
                              : router.status === 'archived'
                                ? 'warning'
                                : router.status === 'offline'
                                  ? 'outline'
                                  : 'error'
                          }
                        >
                          {router.status === 'archived' ? 'Archivé' : router.status}
                        </Badge>
                      </div>

                      <div className="mt-4 pt-3.5 border-t border-surface-border/75 space-y-2 text-xs text-ink-secondary">
                        <div className="flex justify-between">
                          <span className="text-ink-muted">RouterOS</span>
                          <span className="font-semibold text-ink-primary">{router.rosVersion.toUpperCase()}</span>
                        </div>
                        {router.model && (
                          <div className="flex justify-between">
                            <span className="text-ink-muted">Modèle</span>
                            <span className="font-semibold text-ink-primary">{router.model}</span>
                          </div>
                        )}
                        <div className="flex justify-between gap-2">
                          <span className="text-ink-muted shrink-0">Zones rattachées</span>
                          <span className="font-semibold text-ink-primary text-right truncate">
                            {assignedZoneNames.length > 0 ? assignedZoneNames.join(', ') : 'Aucune'}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-ink-muted">Dernier contact</span>
                          <span className="font-mono text-[11px] text-ink-secondary">
                            {router.lastSeenAt ? new Date(router.lastSeenAt).toLocaleString('fr-FR') : 'Inconnu'}
                          </span>
                        </div>

                        {/* Section Parcours d'achat (Mission 05.20-D) */}
                        <div className="mt-3 p-3 rounded-2xl bg-surface-subtle border border-surface-border flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-cobalt-soft text-brand-cobalt">
                              <ShoppingCart className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <span className="text-[11px] font-bold text-ink-primary block">Parcours d&apos;achat</span>
                              <span className="text-[10px] text-ink-secondary block truncate">
                                {readinessMap[router.id]
                                  ? `${readinessMap[router.id].summary.presentCount} / ${readinessMap[router.id].summary.totalRequired} règles autorisées`
                                  : 'Non vérifié'}
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {readinessMap[router.id] && (
                              <Badge
                                variant={
                                  readinessMap[router.id].status === 'ready'
                                    ? 'success'
                                    : readinessMap[router.id].status === 'incomplete'
                                      ? 'warning'
                                      : 'error'
                                }
                                size="sm"
                              >
                                {readinessMap[router.id].statusLabel}
                              </Badge>
                            )}
                            <button
                              type="button"
                              disabled={router.status === 'archived'}
                              onClick={() => openPurchaseJourneyModal(router)}
                              className="text-[11px] px-2.5 py-1 rounded-full font-bold text-brand-cobalt bg-white border border-brand-cobalt-border/70 hover:bg-brand-cobalt hover:text-white transition-colors disabled:opacity-50 cursor-pointer"
                            >
                              Contrôler
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 pt-3.5 border-t border-surface-border/75 flex flex-col gap-2">
                      {router.status !== 'archived' &&
                        router.onboardingStatus &&
                        router.onboardingStatus !== 'operational' && (
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() => {
                              setOnboardingResumeRouter(router);
                              setIsOnboardingOpen(true);
                            }}
                            data-testid={`resume-onboarding-btn-${router.id}`}
                            className="w-full justify-center text-xs"
                          >
                            <ShieldCheck className="w-3.5 h-3.5 mr-1.5" />
                            Reprendre l&apos;installation
                          </Button>
                        )}
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={router.status === 'archived'}
                          onClick={() => openEditModal(router)}
                          className="text-xs flex-1 justify-center"
                        >
                          <EditIcon className="w-3.5 h-3.5 mr-1" />
                          Modifier
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => handleTestConnection(router.id)}
                          disabled={testingRouterId === router.id || router.status === 'archived'}
                          className="text-xs flex-1 justify-center"
                        >
                          <RefreshIcon className={`w-3.5 h-3.5 mr-1 ${testingRouterId === router.id ? 'animate-spin' : ''}`} />
                          {testingRouterId === router.id ? 'Test...' : 'Tester liaison'}
                        </Button>
                      </div>

                      <div className="flex items-center gap-2">
                        <Link
                          to={`/admin/routers/${router.id}/monitor`}
                          className="inline-flex items-center justify-center px-3.5 py-2 text-xs font-semibold rounded-xl bg-brand-navy hover:bg-brand-navy-elevated text-white shadow-sm transition-colors flex-1"
                        >
                          <Activity className="w-3.5 h-3.5 mr-1.5 text-[#FFC247]" />
                          Tableau de bord
                        </Link>
                        {isSuperAdmin && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setLifecycleRouter(router)}
                            className="text-xs border-surface-border text-ink-secondary hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 shrink-0"
                            title="Retirer, archiver ou supprimer ce routeur"
                          >
                            <Layers className="w-3.5 h-3.5 mr-1" />
                            Retirer
                          </Button>
                        )}
                      </div>

                      {isAdmin && (
                        <div className="flex flex-col gap-2">
                          <Link
                            to={`/admin/online-tickets/${router.id}`}
                            data-testid={`configure-online-tickets-link-${router.id}`}
                            className="w-full inline-flex items-center justify-between px-3 py-2 text-xs font-semibold rounded-xl border border-brand-cobalt-border/80 bg-brand-cobalt-soft/60 text-brand-navy hover:bg-brand-cobalt-soft transition-colors"
                          >
                            <span className="inline-flex items-center gap-1.5">
                              <Ticket className="w-3.5 h-3.5 text-brand-cobalt" />
                              <span>Tickets en ligne</span>
                            </span>
                            <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-white text-brand-cobalt border border-brand-cobalt-border/60">
                              {router.onlineTicketConfig?.voucherMode === 'up'
                                ? 'User + Pass'
                                : 'Voucher'}
                            </span>
                          </Link>

                          <Button
                            size="sm"
                            variant="outline"
                            disabled={router.status === 'archived'}
                            onClick={() => setWalledGardenModalRouter(router)}
                            data-testid={`configure-walled-garden-btn-${router.id}`}
                            className="w-full justify-center text-xs font-bold border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100/80"
                          >
                            <ShieldCheck className="w-3.5 h-3.5 mr-1.5 text-emerald-600" />
                            Configurer Wallet Garden
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={router.status === 'archived'}
                            onClick={() => setMikhmonRouter(router)}
                            className="w-full justify-center text-xs font-bold border-indigo-200 bg-indigo-50/70 text-indigo-800 hover:bg-indigo-100/80"
                            title="Suivre dans Mikxalink les tickets déjà créés avec Mikhmon"
                          >
                            <Ticket className="w-3.5 h-3.5 mr-1.5 text-indigo-600" />
                            Importer depuis Mikhmon
                          </Button>
                        </div>
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {mikhmonRouter && (
        <MikhmonImportModal
          routerId={mikhmonRouter.id}
          routerName={mikhmonRouter.name}
          onClose={() => setMikhmonRouter(null)}
        />
      )}

      {/* Assistant d'onboarding automatique Mikxalink (6 étapes) */}
      <RouterOnboardingWizardModal
        isOpen={isOnboardingOpen}
        onClose={() => {
          setIsOnboardingOpen(false);
          setOnboardingResumeRouter(null);
        }}
        zones={zones}
        resumeRouter={onboardingResumeRouter}
        onRouterChanged={() => {
          fetchRoutersAndZones();
        }}
        onCompleted={(connectedRouter) => {
          setFeedback({
            type: 'success',
            message: `Votre routeur "${connectedRouter.name}" est connecté à Mikxalink.`,
          });
          fetchRoutersAndZones();
        }}
        onOpenManualModal={() => setIsCreateModalOpen(true)}
      />

      {/* Modal Créer Routeur (Mode manuel avancé) */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        title="Ajouter un Routeur MikroTik (Mode manuel avancé)"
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
                className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30 bg-white"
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
                      className="rounded text-brand-cobalt focus:ring-brand-cobalt/30"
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
            <Button type="submit" disabled={actionLoading} className="bg-brand-cobalt hover:bg-brand-cobalt-hover text-white font-semibold shadow-sm">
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
                className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30 bg-white"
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
                      className="rounded text-brand-cobalt focus:ring-brand-cobalt/30"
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
            <Button type="submit" disabled={actionLoading} className="bg-brand-cobalt hover:bg-brand-cobalt-hover text-white font-semibold shadow-sm">
              {actionLoading ? 'Mise à jour...' : 'Sauvegarder les modifications'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Contrôle Parcours d'Achat (Mission 05.20-D) */}
      <Modal
        isOpen={Boolean(purchaseJourneyModalRouter)}
        onClose={() => setPurchaseJourneyModalRouter(null)}
        size="lg"
        title={`Parcours d'Achat — ${purchaseJourneyModalRouter?.name || 'Routeur MikroTik'}`}
        description="Contrôle en direct de l'accès des clients Wi-Fi non connectés à la vente de forfaits."
        footer={
          <div className="w-full flex flex-wrap items-center justify-between gap-3">
            {purchaseJourneyModalRouter ? (
              <Link
                to={`/admin/walled-garden/${purchaseJourneyModalRouter.id}`}
                onClick={() => setPurchaseJourneyModalRouter(null)}
                className="text-xs font-semibold text-[#F07824] hover:text-[#DC6514] transition-colors"
              >
                Ouvrir la console Walled Garden complète
              </Link>
            ) : (
              <span className="text-[11px] text-[#9CA3AF]">
                Diagnostic sécurisé via relais mTLS
              </span>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                pill
                onClick={() => setPurchaseJourneyModalRouter(null)}
              >
                Fermer
              </Button>
              {purchaseJourneyModalRouter && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  pill
                  onClick={() => handleCheckReadiness(purchaseJourneyModalRouter.id)}
                  disabled={readinessLoading || syncingWalledGarden}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${readinessLoading ? 'animate-spin' : ''}`} />
                  <span>{readinessLoading ? 'Contrôle...' : 'Vérifier'}</span>
                </Button>
              )}
              {purchaseJourneyModalRouter && readinessData?.canSync && (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  pill
                  onClick={() => handleSyncWalledGardenFromModal(purchaseJourneyModalRouter.id)}
                  disabled={syncingWalledGarden || readinessLoading}
                >
                  <ShieldCheck className={`w-3.5 h-3.5 ${syncingWalledGarden ? 'animate-spin' : ''}`} />
                  <span>{syncingWalledGarden ? 'Synchronisation...' : 'Configurer automatiquement'}</span>
                </Button>
              )}
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {readinessLoading && !readinessData ? (
            <div className="py-12 text-center">
              <RefreshCw className="w-8 h-8 text-[#F07824] animate-spin mx-auto mb-3" />
              <p className="font-display text-sm font-semibold text-[#171717]">
                Interrogation du Walled Garden en direct...
              </p>
              <p className="text-xs text-[#6B7280] mt-1">
                Lecture sécurisée des règles du routeur via le Gateway Hub sans modification.
              </p>
            </div>
          ) : readinessData ? (
            <>
              {/* Carte statut principal */}
              <div
                className={`p-4 rounded-[18px] border flex items-start gap-3.5 ${
                  readinessData.status === 'ready'
                    ? 'bg-[#ECFDF3]/85 border-emerald-200 text-emerald-950'
                    : readinessData.status === 'incomplete'
                    ? 'bg-[#FFF9E8] border-[#FDE097] text-[#8A5B00]'
                    : 'bg-rose-50 border-rose-200 text-rose-950'
                }`}
              >
                <div className="mt-0.5 shrink-0">
                  {readinessData.status === 'ready' ? (
                    <CheckCircle2 className="w-5 h-5 text-[#15803D]" />
                  ) : readinessData.status === 'incomplete' ? (
                    <AlertTriangle className="w-5 h-5 text-[#8A5B00]" />
                  ) : (
                    <XCircle className="w-5 h-5 text-rose-600" />
                  )}
                </div>
                <div className="flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-display text-[14px] font-semibold">
                      {readinessData.status === 'ready'
                        ? "Point d'accès prêt pour la vente"
                        : readinessData.status === 'incomplete'
                        ? "Configuration du parcours d'achat à finaliser"
                        : "Accès au parcours d'achat bloqué"}
                    </h4>
                    <Badge
                      variant={
                        readinessData.status === 'ready'
                          ? 'success'
                          : readinessData.status === 'incomplete'
                          ? 'warning'
                          : 'error'
                      }
                      size="sm"
                    >
                      {readinessData.statusLabel}
                    </Badge>
                  </div>
                  <p className="text-xs mt-1 leading-relaxed opacity-90">
                    {readinessData.humanExplanation}
                  </p>
                </div>
              </div>

              {/* Synthèse chiffrée */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
                <div className="p-3 rounded-[16px] bg-[#F5F6F8] border border-[#E8EAED]">
                  <span className="text-[10px] text-[#6B7280] font-semibold block uppercase tracking-wider">Requises</span>
                  <span className="font-display text-lg font-bold text-[#171717] tabular-nums">{readinessData.summary.totalRequired}</span>
                </div>
                <div className="p-3 rounded-[16px] bg-[#ECFDF3]/80 border border-emerald-200/80">
                  <span className="text-[10px] text-[#15803D] font-semibold block uppercase tracking-wider">Autorisées</span>
                  <span className="font-display text-lg font-bold text-[#15803D] tabular-nums">{readinessData.summary.presentCount}</span>
                </div>
                <div className="p-3 rounded-[16px] bg-[#FFF9E8] border border-[#FDE097]">
                  <span className="text-[10px] text-[#8A5B00] font-semibold block uppercase tracking-wider">Manquantes</span>
                  <span className="font-display text-lg font-bold text-[#8A5B00] tabular-nums">{readinessData.summary.missingCount}</span>
                </div>
                <div className="p-3 rounded-[16px] bg-rose-50 border border-rose-200/80">
                  <span className="text-[10px] text-rose-700 font-semibold block uppercase tracking-wider">Conflits</span>
                  <span className="font-display text-lg font-bold text-rose-700 tabular-nums">{readinessData.summary.conflictCount}</span>
                </div>
              </div>

              {/* Détail des destinations */}
              <div>
                <h5 className="text-[11px] font-semibold text-[#52525B] uppercase tracking-[0.07em] mb-2 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#F07824]" />
                  Destinations indispensables au parcours d&apos;achat
                </h5>
                <div className="border border-[#E8EAED] rounded-[18px] divide-y divide-[#F1F2F4] overflow-hidden bg-white text-xs">
                  {readinessData.details.map((item, idx) => (
                    <div key={idx} className="p-3 flex items-center justify-between gap-2 hover:bg-[#FAFAFB] transition-colors">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[#171717]">{item.categoryLabel}</span>
                          <span className="font-mono text-[11px] text-[#52525B] bg-[#F5F6F8] px-2 py-0.5 rounded-full">
                            {item.host}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#6B7280] mt-0.5">{item.description}</p>
                      </div>
                      <Badge
                        variant={
                          item.status === 'allowed'
                            ? 'success'
                            : item.status === 'missing'
                            ? 'warning'
                            : item.status === 'divergent'
                            ? 'outline'
                            : 'error'
                        }
                        size="sm"
                      >
                        {item.statusLabel}
                      </Badge>
                    </div>
                  ))}
                </div>
              </div>

              {/* Incohérences et alertes éventuelles */}
              {readinessData.detectedIssues.length > 0 && (
                <div className="space-y-2">
                  <h5 className="text-[11px] font-semibold text-[#52525B] uppercase tracking-[0.07em] flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5 text-[#F07824]" />
                    Points d&apos;attention détectés
                  </h5>
                  {readinessData.detectedIssues.map((issue, idx) => (
                    <div
                      key={idx}
                      className={`p-3.5 rounded-[14px] border text-xs ${
                        issue.severity === 'error'
                          ? 'bg-rose-50 border-rose-200 text-rose-900'
                          : issue.severity === 'warning'
                          ? 'bg-[#FFF9E8] border-[#FDE097] text-[#8A5B00]'
                          : 'bg-[#FFF4EB] border-[#FBC9A2] text-[#171717]'
                      }`}
                    >
                      <p className="font-semibold">{issue.message}</p>
                      <p className="text-[11px] mt-0.5 opacity-85">{issue.actionableAdvice}</p>
                    </div>
                  ))}
                </div>
              )}

              {/* État de synchronisation */}
              <div className="p-3.5 rounded-[16px] bg-[#F5F6F8] border border-[#E8EAED] text-xs text-[#52525B] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-[#171717] block">
                    {readinessData.canSync
                      ? 'Synchronisation possible'
                      : readinessData.status === 'ready'
                      ? 'Équipement conforme'
                      : 'Synchronisation bloquée'}
                  </span>
                  <span className="text-[11px] text-[#6B7280]">
                    {readinessData.canSync
                      ? 'Les autorisations manquantes pourront être ajoutées sans modifier vos autres règles.'
                      : readinessData.status === 'ready'
                      ? 'Toutes les autorisations requises sont en place.'
                      : 'Résolvez les conflits ou reconnectez le routeur avant de synchroniser.'}
                  </span>
                </div>
                <span className="text-[10.5px] font-mono text-[#9CA3AF]">
                  Contrôlé le {new Date(readinessData.checkedAt).toLocaleTimeString('fr-FR')}
                </span>
              </div>
            </>
          ) : (
            <div className="py-8 text-center text-[#9CA3AF] text-xs">
              Aucune donnée disponible. Cliquez sur &quot;Vérifier&quot;.
            </div>
          )}
        </div>
      </Modal>

      {/* Modale de confirmation et synchronisation Wallet Garden automatique */}
      <WalledGardenSyncModal
        router={walledGardenModalRouter}
        onClose={() => setWalledGardenModalRouter(null)}
        onReadinessUpdated={(routerId, readiness) => {
          setReadinessMap((prev) => ({ ...prev, [routerId]: readiness }));
        }}
      />

      {/* Modale de retrait / archivage / suppression protégée d'un routeur */}
      {lifecycleRouter && (
        <EntityLifecycleModal
          isOpen={Boolean(lifecycleRouter)}
          onClose={() => setLifecycleRouter(null)}
          entityTitle={lifecycleRouter.name}
          entitySubtitle={`${lifecycleRouter.ipAddress}:${lifecycleRouter.apiPort || 8728}`}
          entityTypeLabel="Routeur MikroTik"
          isCurrentlyArchived={lifecycleRouter.status === 'archived'}
          isCurrentlyDisabled={lifecycleRouter.status === 'maintenance'}
          disableLabel="Passer en Maintenance"
          disableDescription="Met le routeur hors service de provisioning de manière réversible sans modifier ses zones ni son historique."
          loadDependencies={() => routerService.getRouterDependencies(lifecycleRouter.id)}
          onDisable={async () => {
            await routerService.updateRouter(lifecycleRouter.id, { status: 'maintenance' });
            setFeedback({
              type: 'success',
              message: `Routeur "${lifecycleRouter.name}" passé en maintenance.`,
            });
            await fetchRoutersAndZones();
          }}
          onArchive={async (reason) => {
            await routerService.archiveRouter(lifecycleRouter.id, reason);
            setFeedback({
              type: 'success',
              message: `Routeur "${lifecycleRouter.name}" retiré et archivé avec conservation de la traçabilité.`,
            });
            await fetchRoutersAndZones();
          }}
          onDelete={async () => {
            await routerService.deleteRouter(lifecycleRouter.id);
            setFeedback({
              type: 'success',
              message: `Routeur "${lifecycleRouter.name}" supprimé définitivement.`,
            });
            await fetchRoutersAndZones();
          }}
        />
      )}
    </div>
  );
}
export default AdminRoutersPage;
