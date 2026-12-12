import React, { useState, useEffect, useCallback } from 'react';
import { GuidedEmptyState } from '@/components/admin/GuidedEmptyState';
import {
  PlanIcon,
  AddIcon,
  RefreshIcon,
  SearchIcon,
  NetworkOnlineIcon,
} from '@/components/icons';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import { PageAlert } from '@/components/ui/PageAlert';
import { RefreshButton } from '@/components/ui/RefreshButton';
import { planService, PlanItem, CreatePlanPayload } from '@/services/planService';
import { PlanTimeFields, planTimePayload, planValidityMinutes, formatPlanMinutes } from '@/components/admin/PlanTimeFields';
import { infrastructureService, WifiZoneItem } from '@/services/infrastructureService';
import { routerService, RouterItem } from '@/services/routerService';

export function PlansPage(): React.JSX.Element {
  const [plans, setPlans] = useState<PlanItem[]>([]);
  const [zones, setZones] = useState<WifiZoneItem[]>([]);
  const [routers, setRouters] = useState<RouterItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterZoneId, setFilterZoneId] = useState('');
  const [filterRouterId, setFilterRouterId] = useState('');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [syncingPlanId, setSyncingPlanId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [formValidity, setFormValidity] = useState<number | null>(1440);
  const [timeEdit, setTimeEdit] = useState<{ plan: PlanItem; durationMinutes: number; validityMinutes: number | null } | null>(null);

  const [form, setForm] = useState<CreatePlanPayload>({
    name: '',
    description: '',
    priceAmountXOF: 500,
    timeAccountingMode: 'accumulated_uptime',
    durationMinutes: 1440,
    rateLimit: '2M/1M',
    mikrotikProfile: '',
    sharedUsers: 1,
    availableOnline: true,
    availablePhysical: true,
    zoneId: '',
    routerId: '',
  });

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [plansData, zonesData, routersData] = await Promise.all([
        planService.listPlans(),
        infrastructureService.listWifiZones().catch(() => []),
        routerService.listRouters().catch(() => []),
      ]);
      setPlans(plansData);
      setZones(zonesData);
      setRouters(routersData);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Erreur lors du chargement des forfaits' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const getRoutersForZone = (zoneId?: string): RouterItem[] => {
    if (!zoneId) return [];
    const zone = zones.find((z) => z.id === zoneId);
    return routers.filter(
      (r) =>
        (Array.isArray(r.zoneIds) && r.zoneIds.includes(zoneId)) ||
        (zone && Array.isArray(zone.routerIds) && zone.routerIds.includes(r.id))
    );
  };

  const compatibleFormRouters = getRoutersForZone(form.zoneId);

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.zoneId || !form.routerId) {
      setFeedback({
        type: 'error',
        message: 'Veuillez sélectionner explicitement la zone Wi-Fi et le routeur MikroTik cible.',
      });
      return;
    }
    if (!form.name || form.priceAmountXOF <= 0 || form.durationMinutes <= 0 || !form.mikrotikProfile.trim()) {
      setFeedback({ type: 'error', message: 'Veuillez renseigner tous les champs obligatoires du forfait.' });
      return;
    }
    if (formValidity !== null && formValidity < form.durationMinutes) {
      setFeedback({ type: 'error', message: 'La validité doit être au moins égale à la durée de connexion.' });
      return;
    }

    setActionLoading(true);
    try {
      await planService.createPlan({
        ...form,
        mikrotikProfile: form.mikrotikProfile.trim(),
        priceAmountXOF: Number(form.priceAmountXOF),
        ...planTimePayload(Number(form.durationMinutes), formValidity),
        sharedUsers: Number(form.sharedUsers || 1),
      });
      setFeedback({
        type: 'success',
        message: `Forfait "${form.name}" créé et profil Hotspot "${form.mikrotikProfile}" validé sur le MikroTik cible !`,
      });
      setIsCreateModalOpen(false);
      setFormValidity(1440);
      setForm({
        name: '',
        description: '',
        priceAmountXOF: 500,
        timeAccountingMode: 'accumulated_uptime',
        durationMinutes: 1440,
        rateLimit: '2M/1M',
        mikrotikProfile: '',
        sharedUsers: 1,
        availableOnline: true,
        availablePhysical: true,
        zoneId: '',
        routerId: '',
      });
      fetchAll();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec de création ou de validation MikroTik du forfait' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleToggleStatus = async (plan: PlanItem) => {
    const nextStatus = plan.status === 'active' ? 'inactive' : 'active';
    try {
      await planService.updatePlan(plan.id, { status: nextStatus });
      setFeedback({
        type: 'success',
        message: plan.importSource
          ? nextStatus === 'active'
            ? `« ${plan.name} » est actif : vendu en ligne et par lots de tickets. Les tickets sont créés dans le profil Mikhmon « ${plan.mikrotikProfile} », sans le modifier.`
            : `« ${plan.name} » est désactivé. Les tickets déjà vendus restent valables.`
          : `Statut du forfait mis à jour vers "${nextStatus}"`,
      });
      fetchAll();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Erreur lors de la modification' });
    }
  };

  const handleSaveTime = async () => {
    if (!timeEdit) return;
    const { plan, durationMinutes, validityMinutes } = timeEdit;
    if (durationMinutes <= 0) {
      setFeedback({ type: 'error', message: 'Indiquez une durée de connexion.' });
      return;
    }
    if (validityMinutes !== null && validityMinutes < durationMinutes) {
      setFeedback({ type: 'error', message: 'La validité doit être au moins égale à la durée de connexion.' });
      return;
    }
    setActionLoading(true);
    try {
      await planService.updatePlan(plan.id, planTimePayload(durationMinutes, validityMinutes));
      setFeedback({
        type: 'success',
        message: `Forfait "${plan.name}" mis à jour : le routeur applique désormais ${formatPlanMinutes(durationMinutes)} de connexion${
          validityMinutes ? ` et une validité de ${formatPlanMinutes(validityMinutes)}` : ', sans validité'
        }.`,
      });
      setTimeEdit(null);
      fetchAll();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec de la mise à jour du forfait' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleSyncProfile = async (plan: PlanItem) => {
    setSyncingPlanId(plan.id);
    try {
      await planService.syncPlanProfile(plan.id);
      setFeedback({
        type: 'success',
        message: `Profil Hotspot "${plan.mikrotikProfile}" vérifié et synchronisé sur le MikroTik cible.`,
      });
      fetchAll();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err.message || 'Échec de synchronisation du profil sur le routeur MikroTik',
      });
    } finally {
      setSyncingPlanId(null);
    }
  };

  const filteredPlans = plans.filter((p) => {
    if (filterZoneId && p.zoneId !== filterZoneId) return false;
    if (filterRouterId && p.routerId !== filterRouterId) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      p.name.toLowerCase().includes(q) ||
      p.rateLimit.toLowerCase().includes(q) ||
      p.mikrotikProfile.toLowerCase().includes(q)
    );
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
            <PlanIcon className="w-6 h-6 text-[#F07824]" />
            Catalogue des Forfaits Wi-Fi (Multi-MikroTik)
          </h1>
          <p className="text-sm text-[#6B7280] mt-1">
            Chaque forfait est associé à sa zone Wi-Fi, son routeur MikroTik cible et son profil Hotspot RouterOS.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <RefreshButton onClick={fetchAll} loading={loading} />
          <Button size="sm" onClick={() => setIsCreateModalOpen(true)}>
            <AddIcon className="w-4 h-4" />
            Nouveau Forfait
          </Button>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <SearchIcon className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Forfait, profil, débit..."
              className="pl-9 text-xs h-9"
            />
          </div>

          <select
            value={filterZoneId}
            onChange={(e) => {
              setFilterZoneId(e.target.value);
              setFilterRouterId('');
            }}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white text-slate-700"
          >
            <option value="">Toutes les zones Wi-Fi</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                Zone : {z.name}
              </option>
            ))}
          </select>

          <select
            value={filterRouterId}
            onChange={(e) => setFilterRouterId(e.target.value)}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white text-slate-700"
          >
            <option value="">Tous les MikroTik</option>
            {(filterZoneId ? getRoutersForZone(filterZoneId) : routers).map((r) => (
              <option key={r.id} value={r.id}>
                MikroTik : {r.name} ({r.status})
              </option>
            ))}
          </select>
        </div>

        <span className="text-xs text-slate-500 font-medium">
          {filteredPlans.length} forfait{filteredPlans.length > 1 ? 's' : ''} configuré{filteredPlans.length > 1 ? 's' : ''}
        </span>
      </div>

      {/* Plans Grid */}
      {loading ? (
        <div className="text-center py-16 text-slate-400">
          <RefreshIcon className="w-8 h-8 animate-spin mx-auto mb-2 text-brand-cobalt" />
          Chargement du catalogue des forfaits...
        </div>
      ) : plans.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl">
          <GuidedEmptyState
            icon={<PlanIcon className="w-7 h-7" />}
            title="Préparez vos forfaits"
            description="Un forfait, c’est ce que vous vendez : un prix, une durée de connexion, une validité et un débit. Il est créé comme profil Hotspot sur votre routeur."
            points={[
              'Exemple : « Journée » à 200 F, 24 h de connexion, valable 1 jour.',
              'Les tickets papier et la vente en ligne utilisent ces forfaits.',
            ]}
            actionLabel="Créer mon premier forfait"
            onAction={() => setIsCreateModalOpen(true)}
            prerequisite={
              zones.length === 0
                ? { message: 'Il faut d’abord une zone Wi-Fi : chaque forfait appartient à une zone.', to: '/admin/wifi-zones', label: 'Créer une zone Wi-Fi' }
                : routers.length === 0
                  ? { message: 'Il faut d’abord connecter votre routeur MikroTik : c’est lui qui applique les forfaits.', to: '/admin/routers', label: 'Connecter un routeur' }
                  : null
            }
            secondary={{ label: 'Vous utilisez déjà Mikhmon ? Importez vos forfaits et tickets depuis la page Routeurs', to: '/admin/routers' }}
          />
        </div>
      ) : filteredPlans.length === 0 ? (
        <div className="text-center py-16 bg-white border border-slate-200 rounded-xl">
          <PlanIcon className="w-10 h-10 mx-auto mb-2 text-slate-300" />
          <p className="text-sm font-semibold text-slate-700">Aucun forfait trouvé</p>
          <p className="text-xs text-slate-400 mt-1">
            Cliquez sur « Nouveau Forfait » pour associer un forfait à une zone et un routeur MikroTik.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredPlans.map((plan) => {
            const zone = zones.find((z) => z.id === plan.zoneId);
            const router = routers.find((r) => r.id === plan.routerId);
            const isSyncing = syncingPlanId === plan.id;

            return (
              <Card
                key={plan.id}
                className="p-5 bg-white border border-slate-200 shadow-sm flex flex-col justify-between hover:shadow-md transition-shadow"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-slate-900">{plan.name}</h3>
                      <p className="text-xs text-slate-500 mt-0.5">{plan.description || 'Sans description'}</p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <Badge variant={plan.status === 'active' ? 'success' : 'outline'}>
                        {plan.status === 'active' ? 'Actif' : 'Inactif'}
                      </Badge>
                      {plan.importSource && (
                        <Badge
                          variant="outline"
                          title="Profil Mikhmon : Mikxalink le vend en ligne et par lots. Une nouvelle validité est écrite dans le profil au format Mikhmon ; le débit et le prix se changent dans Mikhmon."
                        >
                          Importé de Mikhmon
                        </Badge>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 flex items-baseline gap-1">
                    <span className="text-2xl font-extrabold text-slate-900">
                      {plan.priceAmountXOF.toLocaleString()}
                    </span>
                    <span className="text-xs font-semibold text-slate-500 uppercase">{plan.currency || 'FCFA'}</span>
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-100 space-y-2 text-xs text-slate-600">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Zone Wi-Fi</span>
                      <span className="font-semibold text-slate-800">
                        {zone ? zone.name : plan.zoneId || 'Non assignée'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">MikroTik cible</span>
                      <span className="font-semibold text-slate-800">
                        {router ? `${router.name} (${router.rosVersion})` : plan.routerId || 'Non assigné'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Profil Hotspot RouterOS</span>
                      <span className="font-mono font-semibold text-slate-800 bg-slate-100 px-1.5 py-0.5 rounded">
                        {plan.mikrotikProfile}
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Durée de connexion</span>
                      <span className="font-semibold text-slate-800">{formatPlanMinutes(plan.durationMinutes)}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Validité après 1re connexion</span>
                      <span className="flex items-center gap-2">
                        <span className="font-semibold text-slate-800">
                          {planValidityMinutes(plan) ? formatPlanMinutes(planValidityMinutes(plan)) : 'Aucune'}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setTimeEdit({
                              plan,
                              durationMinutes: plan.durationMinutes,
                              validityMinutes: planValidityMinutes(plan),
                            })
                          }
                          className="text-[11px] font-semibold text-[#B84F0F] hover:underline cursor-pointer"
                        >
                          Modifier
                        </button>
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-slate-500">
                        <NetworkOnlineIcon className="w-3.5 h-3.5 text-brand-cobalt" />
                        Bande passante (rx/tx)
                      </span>
                      <span className="font-mono font-semibold text-slate-800 bg-slate-100 px-1.5 py-0.5 rounded">
                        {plan.rateLimit}
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Validation RouterOS</span>
                      <Badge variant={plan.profileSynced === false ? 'warning' : 'success'}>
                        {plan.profileSynced === false ? 'Non synchronisé' : 'Profil validé'}
                      </Badge>
                    </div>
                  </div>
                </div>

                <div className="mt-5 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400 font-mono">ID: {plan.id.slice(-8)}</span>
                  <div className="flex items-center gap-1.5">
                    {plan.routerId && !plan.importSource && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleSyncProfile(plan)}
                        disabled={isSyncing}
                        className="text-xs h-8"
                      >
                        {isSyncing ? 'Vérif...' : 'Vérifier MikroTik'}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleToggleStatus(plan)}
                      disabled={!!plan.importSource && plan.status !== 'active' && !(plan.priceAmountXOF > 0)}
                      title={
                        plan.importSource && !(plan.priceAmountXOF > 0)
                          ? 'Ce forfait n’a pas de prix : il ne peut pas être vendu.'
                          : undefined
                      }
                      className="text-xs h-8"
                    >
                      {plan.status === 'active' ? 'Désactiver' : 'Activer'}
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Modal Créer Forfait */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        title="Créer un Nouveau Forfait Hotspot Multi-MikroTik"
        description="Sélectionnez la zone Wi-Fi, le routeur MikroTik cible et les paramètres RouterOS du forfait."
      >
        <form onSubmit={handleCreatePlan} className="space-y-4 pt-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                1. Zone Wi-Fi *
              </label>
              <select
                value={form.zoneId || ''}
                onChange={(e) =>
                  setForm({
                    ...form,
                    zoneId: e.target.value,
                    routerId: '',
                  })
                }
                className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30 bg-white"
                required
              >
                <option value="">Sélectionnez une zone...</option>
                {zones
                  .filter((z) => z.status === 'active')
                  .map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.name}
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                2. MikroTik Cible *
              </label>
              <select
                value={form.routerId || ''}
                onChange={(e) => setForm({ ...form, routerId: e.target.value })}
                disabled={!form.zoneId}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30 bg-white disabled:bg-slate-100"
                required
              >
                <option value="">
                  {!form.zoneId
                    ? "Choisissez d'abord une zone"
                    : compatibleFormRouters.length === 0
                    ? 'Aucun routeur dans cette zone'
                    : 'Sélectionnez le MikroTik cible...'}
                </option>
                {compatibleFormRouters.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.rosVersion} — {r.status})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              3. Nom du Forfait *
            </label>
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Ex: Pass 10 Heures 100 FCFA (MikroTik A)"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Prix en FCFA *
              </label>
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                placeholder="Ex: 100, 200, 500..."
                value={form.priceAmountXOF > 0 ? form.priceAmountXOF : ''}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === '') {
                    setForm({ ...form, priceAmountXOF: 0 });
                    return;
                  }
                  const parsed = parseInt(raw, 10);
                  setForm({
                    ...form,
                    priceAmountXOF: Number.isNaN(parsed) ? 0 : Math.max(0, parsed),
                  });
                }}
                required
              />
              <div className="flex flex-wrap gap-1 pt-0.5">
                {[100, 200, 300, 500, 1000, 2000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setForm({ ...form, priceAmountXOF: preset })}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                      form.priceAmountXOF === preset
                        ? 'bg-[#0B0B0E] text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-[#FFF4EC] hover:text-[#B84F0F]'
                    }`}
                  >
                    {preset.toLocaleString('fr-FR')} F
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Débit MikroTik (rx/tx) *
              </label>
              <Input
                value={form.rateLimit}
                onChange={(e) => setForm({ ...form, rateLimit: e.target.value })}
                placeholder="Ex: 2M/1M, 5M/2M..."
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                4. Profil Hotspot RouterOS *
              </label>
              <Input
                value={form.mikrotikProfile}
                onChange={(e) => setForm({ ...form, mikrotikProfile: e.target.value })}
                placeholder="Ex: PROF_100F_10H"
                required
              />
            </div>
          </div>

          <PlanTimeFields
            durationMinutes={form.durationMinutes}
            validityMinutes={formValidity}
            onChange={(v) => {
              setForm({ ...form, durationMinutes: v.durationMinutes });
              setFormValidity(v.validityMinutes);
            }}
          />

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Description commerciale
            </label>
            <Input
              value={form.description || ''}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Ex: Forfait 100 FCFA valable 10h sur ce routeur"
            />
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsCreateModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading || !form.zoneId || !form.routerId}>
              {actionLoading ? 'Vérification MikroTik...' : 'Valider et créer le forfait'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={!!timeEdit}
        onClose={() => !actionLoading && setTimeEdit(null)}
        title={`Durée et validité — ${timeEdit?.plan.name ?? ''}`}
        description={
          timeEdit?.plan.importSource
            ? 'Forfait Mikhmon : la nouvelle validité est écrite dans le profil, au format Mikhmon. Elle s’applique aux tickets dont la 1re connexion a lieu après la modification ; les tickets déjà connectés gardent leur date d’expiration. La durée s’applique aux nouveaux tickets.'
            : 'Le routeur MikroTik applique lui-même ces deux limites. Les tickets déjà vendus gardent leur durée ; la validité s’applique à tous les tickets de ce forfait.'
        }
      >
        {timeEdit && (
          <div className="space-y-4">
            <PlanTimeFields
              durationMinutes={timeEdit.durationMinutes}
              validityMinutes={timeEdit.validityMinutes}
              disabled={actionLoading}
              onChange={(v) => setTimeEdit({ ...timeEdit, ...v })}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setTimeEdit(null)} disabled={actionLoading}>
                Annuler
              </Button>
              <Button type="button" onClick={handleSaveTime} disabled={actionLoading}>
                {actionLoading ? 'Mise à jour du routeur…' : 'Enregistrer et appliquer au routeur'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
export default PlansPage;
