import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ShieldCheck,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Globe,
  Lock,
  History,
  Info,
  Activity,
  Palette,
  Layers,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  routerService,
  RouterItem,
  RouterWalledGardenState,
  RouterWalledGardenSyncResult,
} from '@/services/routerService';
import { infrastructureService, WifiZoneItem } from '@/services/infrastructureService';
import { useAuthUser } from '@/hooks/useAuthUser';

type RulesTab = 'web_static' | 'ip' | 'web_dynamic';

export function AdminWalledGardenPage(): React.JSX.Element {
  const { routerId: routeRouterId } = useParams<{ routerId?: string }>();
  const navigate = useNavigate();
  const { isAdmin, role } = useAuthUser();

  const [routers, setRouters] = useState<RouterItem[]>([]);
  const [zones, setZones] = useState<WifiZoneItem[]>([]);
  const [selectedRouterId, setSelectedRouterId] = useState<string>(routeRouterId || '');

  const [loadingRouters, setLoadingRouters] = useState<boolean>(true);
  const [loadingState, setLoadingState] = useState<boolean>(false);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [awaitingSyncConfirmation, setAwaitingSyncConfirmation] = useState<boolean>(false);

  const [wgState, setWgState] = useState<RouterWalledGardenState | null>(null);
  const [lastSyncResult, setLastSyncResult] = useState<RouterWalledGardenSyncResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Options strictement booléennes (aucune destination arbitraire autorisée)
  const [includeMoneyFusion, setIncludeMoneyFusion] = useState<boolean>(true);
  const [includeFontsCdn, setIncludeFontsCdn] = useState<boolean>(true);
  const [activeRulesTab, setActiveRulesTab] = useState<RulesTab>('web_static');

  const activeRouters = useMemo(
    () => routers.filter((r) => r.status !== 'archived'),
    [routers]
  );

  const selectedRouter = useMemo(
    () => routers.find((r) => r.id === selectedRouterId) || null,
    [routers, selectedRouterId]
  );

  const zoneNameById = useMemo(() => {
    const map = new Map<string, string>();
    zones.forEach((z) => map.set(z.id, z.name));
    return map;
  }, [zones]);

  const loadRouters = useCallback(async () => {
    setLoadingRouters(true);
    try {
      const [fetchedRouters, fetchedZones] = await Promise.all([
        routerService.listRouters(),
        infrastructureService.listWifiZones().catch(() => [] as WifiZoneItem[]),
      ]);
      setRouters(fetchedRouters);
      setZones(fetchedZones);

      const nonArchived = fetchedRouters.filter((r) => r.status !== 'archived');
      if (routeRouterId && fetchedRouters.some((r) => r.id === routeRouterId)) {
        setSelectedRouterId(routeRouterId);
      } else if (!selectedRouterId && nonArchived.length > 0) {
        setSelectedRouterId(nonArchived[0].id);
      }
    } catch (err: any) {
      setError(err?.message || 'Impossible de charger la liste des routeurs MikroTik.');
    } finally {
      setLoadingRouters(false);
    }
  }, [routeRouterId, selectedRouterId]);

  const fetchWalledGardenState = useCallback(
    async (targetRouterId: string, opts?: { includeMoneyFusion: boolean; includeFontsCdn: boolean }) => {
      if (!targetRouterId) return;
      setLoadingState(true);
      setError(null);
      try {
        const effectiveMoneyFusion = opts?.includeMoneyFusion ?? includeMoneyFusion;
        const effectiveFonts = opts?.includeFontsCdn ?? includeFontsCdn;
        const data = await routerService.getWalledGardenState(targetRouterId, {
          includeMoneyFusion: effectiveMoneyFusion,
          includeFontsCdn: effectiveFonts,
          includeHttpsIpRules: true,
        });
        setWgState(data);
      } catch (err: any) {
        setError(
          err?.message ||
            "Impossible de lire l'état actuel du Walled Garden sur le routeur sélectionné."
        );
      } finally {
        setLoadingState(false);
      }
    },
    [includeMoneyFusion, includeFontsCdn]
  );

  useEffect(() => {
    loadRouters();
  }, [loadRouters]);

  useEffect(() => {
    if (selectedRouterId) {
      setLastSyncResult(null);
      fetchWalledGardenState(selectedRouterId);
    }
  }, [selectedRouterId, fetchWalledGardenState]);

  const handleSelectRouter = (nextId: string) => {
    setSelectedRouterId(nextId);
    setWgState(null);
    setLastSyncResult(null);
    setAwaitingSyncConfirmation(false);
    setError(null);
    if (nextId) {
      navigate(`/admin/walled-garden/${encodeURIComponent(nextId)}`, { replace: true });
    }
  };

  const handleSync = async () => {
    if (!selectedRouterId || !isAdmin || selectedRouter?.status === 'archived') return;
    setAwaitingSyncConfirmation(false);
    setSyncing(true);
    setLastSyncResult(null);
    setError(null);
    try {
      const result = await routerService.syncWalledGarden(selectedRouterId, {
        includeMoneyFusion,
        includeFontsCdn,
        includeHttpsIpRules: true,
      });
      setLastSyncResult(result);
      setWgState((prev) =>
        prev
          ? {
              ...prev,
              readiness: result.readiness,
              rules: result.rules,
              paymentConfig: result.paymentConfig,
              syncHistory: result.syncHistory,
            }
          : prev
      );
    } catch (err: any) {
      setError(
        err?.message || 'Échec de la synchronisation automatique du Walled Garden.'
      );
      // Rafraîchir l'historique et l'état réel après échec pour afficher la trace d'erreur
      await fetchWalledGardenState(selectedRouterId);
    } finally {
      setSyncing(false);
    }
  };

  const readiness = wgState?.readiness || null;
  const staticWebRules = useMemo(
    () => (wgState?.rules.webRules || []).filter((r) => !r.dynamic),
    [wgState]
  );
  const dynamicWebRules = useMemo(
    () => (wgState?.rules.webRules || []).filter((r) => Boolean(r.dynamic)),
    [wgState]
  );
  const ipRules = useMemo(() => wgState?.rules.ipRules || [], [wgState]);

  const canTriggerSync = Boolean(
    isAdmin &&
      selectedRouterId &&
      selectedRouter?.status !== 'archived' &&
      readiness &&
      readiness.isReachable &&
      readiness.status !== 'blocked' &&
      !syncing &&
      !loadingState
  );

  return (
    <div className="space-y-6 pb-10">
      {/* En-tête de page */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-brand-cobalt text-white shadow-2xs flex items-center justify-center shrink-0 shadow-xs">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-black text-slate-900 tracking-tight">
              Walled Garden Automatique
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Configuration idempotente et vérification en direct des domaines autorisés sur vos routeurs MikroTik via le relais mTLS.
            </p>
          </div>
        </div>

        {selectedRouter && (
          <div className="flex items-center gap-2">
            <Link to={`/admin/captive-portals/editor/${selectedRouter.id}`}>
              <Button variant="outline" size="sm" className="text-xs">
                <Palette className="w-3.5 h-3.5 mr-1.5" />
                Éditeur portail
              </Button>
            </Link>
            <Link to={`/admin/routers/${selectedRouter.id}/monitor`}>
              <Button variant="outline" size="sm" className="text-xs">
                <Activity className="w-3.5 h-3.5 mr-1.5" />
                Supervision
              </Button>
            </Link>
          </div>
        )}
      </div>

      {/* Barre de sélection routeur + options sûres + actions */}
      <Card className="p-5 bg-white border border-slate-200 shadow-xs space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          <div className="lg:col-span-5">
            <label
              htmlFor="wg-router-select"
              className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5"
            >
              Routeur MikroTik cible
            </label>
            <select
              id="wg-router-select"
              data-testid="wg-router-select"
              value={selectedRouterId}
              onChange={(e) => handleSelectRouter(e.target.value)}
              disabled={loadingRouters || syncing}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              {activeRouters.length === 0 && (
                <option value="">Aucun routeur MikroTik actif enregistré</option>
              )}
              {activeRouters.map((router) => (
                <option key={router.id} value={router.id}>
                  {router.name} ({router.ipAddress}) — {router.rosVersion.toUpperCase()} •{' '}
                  {router.status}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-4 space-y-2">
            <span className="block text-xs font-bold uppercase tracking-wider text-slate-500">
              Profil de domaines MIKXALINK (serveur)
            </span>
            <div className="flex flex-wrap gap-3 text-xs text-slate-700">
              <label className="inline-flex items-center gap-2 cursor-pointer bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                <input
                  type="checkbox"
                  checked={includeMoneyFusion}
                  onChange={(e) => setIncludeMoneyFusion(e.target.checked)}
                  disabled={syncing}
                  className="rounded text-amber-500 focus:ring-amber-400"
                />
                <span className="font-medium">MoneyFusion (pay / payin)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                <input
                  type="checkbox"
                  checked={includeFontsCdn}
                  onChange={(e) => setIncludeFontsCdn(e.target.checked)}
                  disabled={syncing}
                  className="rounded text-amber-500 focus:ring-amber-400"
                />
                <span className="font-medium">Google Fonts CDN</span>
              </label>
            </div>
          </div>

          <div className="lg:col-span-3 flex flex-wrap sm:flex-nowrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="md"
              onClick={() => fetchWalledGardenState(selectedRouterId)}
              disabled={!selectedRouterId || loadingState || syncing}
              className="text-xs flex-1 sm:flex-none"
              data-testid="wg-verify-btn"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 mr-1.5 ${loadingState ? 'animate-spin' : ''}`}
              />
              Vérifier
            </Button>
            <Button
              type="button"
              variant="primary"
              size="md"
              onClick={() => setAwaitingSyncConfirmation(true)}
              disabled={!canTriggerSync}
              className="text-xs font-bold flex-1 sm:flex-none"
              data-testid="wg-sync-btn"
            >
              {syncing ? (
                <RefreshCw className="w-3.5 h-3.5 mr-1.5 animate-spin" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 mr-1.5" />
              )}
              {syncing
                ? 'Synchronisation...'
                : readiness?.status === 'ready'
                ? 'Relancer la sync'
                : 'Configurer Wallet Garden'}
            </Button>
          </div>
        </div>

        {selectedRouter && (
          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-emerald-600" />
              Transport :{' '}
              <strong className="text-slate-800 font-mono">
                {selectedRouter.connectionMode || 'mtls-relay'}
              </strong>
            </span>
            <span>
              ID : <strong className="font-mono text-slate-700">{selectedRouter.id}</strong>
            </span>
            <span>
              Zones :{' '}
              <strong className="text-slate-700">
                {selectedRouter.zoneIds && selectedRouter.zoneIds.length > 0
                  ? selectedRouter.zoneIds
                      .map((zId) => zoneNameById.get(zId) || zId)
                      .join(', ')
                  : 'Aucune zone associée'}
              </strong>
            </span>
            <span className="ml-auto text-[11px] text-slate-400">
              Préservation stricte des règles tierces et des autres règles Hotspot.
            </span>
          </div>
        )}
      </Card>

      {/* Garde-fou RBAC côté interface */}
      {!isAdmin && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 flex items-start gap-3 text-xs"
        >
          <XCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Accès en écriture restreint ({role})</p>
            <p className="mt-0.5">
              Seuls les comptes administrateurs (admin / super_admin) sont autorisés à synchroniser le Wallet Garden sur un routeur MikroTik.
            </p>
          </div>
        </div>
      )}

      {/* Confirmation explicite avant écriture sur le routeur */}
      {awaitingSyncConfirmation && selectedRouter && readiness && !syncing && (
        <Card
          data-testid="wg-confirm-panel"
          className="p-4 bg-amber-50/90 border border-amber-300 text-amber-950 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs"
        >
          <div className="space-y-1">
            <p className="font-bold">
              Confirmer la synchronisation Wallet Garden sur « {selectedRouter.name} » ({selectedRouter.id}) ?
            </p>
            <p className="opacity-90">
              {readiness.summary.missingCount} règle(s) à créer, {readiness.summary.needsUpdateCount}{' '}
              règle(s) MIKXALINK à actualiser via relais mTLS ({selectedRouter.connectionMode || 'mtls-relay'}).
              Les règles tierces et les autres paramètres Hotspot ne seront pas modifiés.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAwaitingSyncConfirmation(false)}
              className="text-xs bg-white"
            >
              Annuler
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleSync}
              data-testid="wg-confirm-sync-btn"
              className="text-xs font-bold"
            >
              <ShieldCheck className="w-3.5 h-3.5 mr-1.5" />
              Confirmer et synchroniser
            </Button>
          </div>
        </Card>
      )}

      {/* Progression en direct pendant l'exécution RouterOS */}
      {syncing && selectedRouter && (
        <div
          role="status"
          data-testid="wg-sync-progress"
          className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 flex items-center gap-3 text-xs"
        >
          <RefreshCw className="w-5 h-5 text-amber-600 animate-spin shrink-0" />
          <div>
            <p className="font-bold">
              Envoi des règles et vérification RouterOS en cours sur {selectedRouter.name}...
            </p>
            <p className="opacity-85 mt-0.5">
              Opération idempotente via le relais mTLS. Le résultat ne sera confirmé qu&apos;après relecture réelle du routeur.
            </p>
          </div>
        </div>
      )}

      {/* Erreur globale éventuelle */}
      {error && (
        <div
          role="alert"
          data-testid="wg-error-banner"
          className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 flex items-start gap-3 text-xs"
        >
          <XCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-bold">Erreur Walled Garden</p>
            <p className="mt-0.5 text-rose-800">{error}</p>
          </div>
        </div>
      )}

      {/* Confirmation post-synchronisation */}
      {lastSyncResult && (
        <div
          data-testid="wg-sync-result-banner"
          className={`p-4 rounded-xl border flex items-start gap-3 text-xs ${
            lastSyncResult.synced
              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
              : 'bg-amber-50 border-amber-200 text-amber-950'
          }`}
        >
          <CheckCircle2
            className={`w-5 h-5 shrink-0 mt-0.5 ${
              lastSyncResult.synced ? 'text-emerald-600' : 'text-amber-600'
            }`}
          />
          <div className="flex-1">
            <p className="font-bold">
              {lastSyncResult.synced
                ? lastSyncResult.writePerformed
                  ? `Configuration Walled Garden appliquée et vérifiée sur ${lastSyncResult.routerName}`
                  : `Aucune écriture nécessaire — ${lastSyncResult.routerName} était déjà conforme (idempotent)`
                : `Synchronisation incomplète sur ${lastSyncResult.routerName}`}
            </p>
            <p className="mt-1 opacity-90">
              Créées : <strong>{lastSyncResult.rulesCreatedCount}</strong> • Mises à jour :{' '}
              <strong>{lastSyncResult.rulesUpdatedCount}</strong> • Vérifié le{' '}
              <span className="font-mono">
                {new Date(lastSyncResult.syncedAt).toLocaleString('fr-FR')}
              </span>
            </p>
          </div>
        </div>
      )}

      {/* Chargement initial */}
      {loadingState && !wgState && (
        <Card className="p-10 text-center bg-white border border-slate-200">
          <RefreshCw className="w-8 h-8 text-amber-500 animate-spin mx-auto mb-3" />
          <p className="text-sm font-bold text-slate-800">
            Lecture du Walled Garden en direct sur le MikroTik...
          </p>
          <p className="text-xs text-slate-400 mt-1">
            Interrogation sécurisée en lecture seule via le relais mTLS.
          </p>
        </Card>
      )}

      {/* Contenu principal quand l'état est chargé */}
      {wgState && readiness && (
        <>
          {/* Statut global + KPIs */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <Card
              className={`lg:col-span-7 p-5 border flex items-start gap-3.5 ${
                readiness.status === 'ready'
                  ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                  : readiness.status === 'incomplete'
                  ? 'bg-amber-50/70 border-amber-200 text-amber-950'
                  : 'bg-rose-50/70 border-rose-200 text-rose-950'
              }`}
            >
              <div className="mt-0.5 shrink-0">
                {readiness.status === 'ready' ? (
                  <CheckCircle2 className="w-6 h-6 text-emerald-600" />
                ) : readiness.status === 'incomplete' ? (
                  <AlertTriangle className="w-6 h-6 text-amber-600" />
                ) : (
                  <XCircle className="w-6 h-6 text-rose-600" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold">
                    {readiness.status === 'ready'
                      ? 'Walled Garden conforme pour l’achat et le paiement en ligne'
                      : readiness.status === 'incomplete'
                      ? 'Règles Walled Garden incomplètes ou à actualiser'
                      : readiness.isReachable
                      ? 'Configuration bloquée par un conflit de règle tierce'
                      : 'Routeur MikroTik inaccessible'}
                  </h2>
                  <Badge
                    variant={
                      readiness.status === 'ready'
                        ? 'success'
                        : readiness.status === 'incomplete'
                        ? 'warning'
                        : 'error'
                    }
                    size="sm"
                  >
                    {readiness.statusLabel}
                  </Badge>
                </div>
                <p className="text-xs mt-1.5 leading-relaxed opacity-90">
                  {readiness.humanExplanation}
                </p>
                <p className="text-[11px] font-mono opacity-75 mt-2">
                  Dernier contrôle : {new Date(readiness.checkedAt).toLocaleString('fr-FR')}
                </p>
              </div>
            </Card>

            <Card className="lg:col-span-5 p-4 bg-white border border-slate-200 grid grid-cols-5 gap-2 text-center items-center">
              <div className="p-2 rounded-lg bg-slate-50 border border-slate-200/70">
                <span className="text-[10px] font-semibold uppercase text-slate-400 block">
                  Requises
                </span>
                <span className="text-lg font-black text-slate-900">
                  {readiness.summary.totalRequired}
                </span>
              </div>
              <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200/70">
                <span className="text-[10px] font-semibold uppercase text-emerald-700 block">
                  OK
                </span>
                <span className="text-lg font-black text-emerald-700">
                  {readiness.summary.presentCount}
                </span>
              </div>
              <div className="p-2 rounded-lg bg-amber-50 border border-amber-200/70">
                <span className="text-[10px] font-semibold uppercase text-amber-700 block">
                  Manquantes
                </span>
                <span className="text-lg font-black text-amber-700">
                  {readiness.summary.missingCount}
                </span>
              </div>
              <div className="p-2 rounded-lg bg-[#FFF4EB] border border-[#FBC9A2]">
                <span className="text-[10px] font-semibold uppercase text-[#C2550E] block">
                  À MÀJ
                </span>
                <span className="text-lg font-black text-[#C2550E]">
                  {readiness.summary.needsUpdateCount}
                </span>
              </div>
              <div className="p-2 rounded-lg bg-rose-50 border border-rose-200/70">
                <span className="text-[10px] font-semibold uppercase text-rose-700 block">
                  Conflits
                </span>
                <span className="text-lg font-black text-rose-700">
                  {readiness.summary.conflictCount}
                </span>
              </div>
            </Card>
          </div>

          {/* Alertes / points d'attention détectés */}
          {readiness.detectedIssues.length > 0 && (
            <div className="space-y-2">
              {readiness.detectedIssues.map((issue, idx) => (
                <div
                  key={idx}
                  className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                    issue.severity === 'error'
                      ? 'bg-rose-50 border-rose-200 text-rose-900'
                      : issue.severity === 'warning'
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-[#FFF4EB] border-[#FBC9A2] text-[#171717]'
                  }`}
                >
                  <Info className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">{issue.message}</p>
                    <p className="opacity-85 mt-0.5">{issue.actionableAdvice}</p>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Section 1 : Domaines nécessaires au parcours d'achat et de paiement */}
          <Card className="p-5 bg-white border border-slate-200 shadow-xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-amber-600" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Domaines requis pour le parcours d&apos;achat et de paiement
                  </h3>
                  <p className="text-xs text-slate-400">
                    Chaque hôte requiert une règle Web (HTTP) et une règle IP (HTTPS 443 sur RouterOS v6/v7).
                  </p>
                </div>
              </div>
              <Badge variant="outline" size="sm">
                Prestataire actif : {wgState.paymentConfig.provider}
              </Badge>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3">Catégorie</th>
                    <th className="py-2.5 px-3">Domaine cible</th>
                    <th className="py-2.5 px-3">Couche</th>
                    <th className="py-2.5 px-3">Origine règle</th>
                    <th className="py-2.5 px-3">Statut</th>
                    <th className="py-2.5 px-3">Diagnostic</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {readiness.details.map((item, idx) => (
                    <tr key={`${item.targetKey || item.host}-${item.ruleType || idx}`} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-semibold text-slate-800">
                        {item.categoryLabel}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-900 font-semibold">
                        {item.host}
                      </td>
                      <td className="py-2.5 px-3">
                        <Badge variant={item.ruleType === 'ip' ? 'yellow' : 'outline'} size="sm">
                          {item.ruleType === 'ip' ? 'IP (HTTPS)' : 'Web (HTTP)'}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">
                        {item.isTikWiFiOwned ? (
                          <span className="font-mono text-[11px] text-emerald-700 font-semibold">
                            MIKXALINK ({item.currentRuleId || 'géré'})
                          </span>
                        ) : item.currentRuleId ? (
                          <span className="font-mono text-[11px] text-slate-500">
                            Tiers ({item.currentRuleId})
                          </span>
                        ) : (
                          <span className="text-slate-400">Absente</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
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
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-500 max-w-xs">
                        {item.conflictReason || item.note || item.description}
                      </td>
                    </tr>
                  ))}
                  {readiness.details.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-400">
                        Aucune donnée de diagnostic disponible (vérifiez la connectivité du routeur).
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Section 2 : Règles réellement présentes sur le MikroTik */}
          <Card className="p-5 bg-white border border-slate-200 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-slate-600" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    État actuel du Walled Garden sur {wgState.router.name}
                  </h3>
                  <p className="text-xs text-slate-400">
                    Lecture en direct de /ip/hotspot/walled-garden et /ip/hotspot/walled-garden/ip (les règles tierces ne sont jamais supprimées).
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-xs">
                <button
                  type="button"
                  onClick={() => setActiveRulesTab('web_static')}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
                    activeRulesTab === 'web_static'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Web statiques ({wgState.rules.staticWebCount})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveRulesTab('ip')}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
                    activeRulesTab === 'ip'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  IP / HTTPS ({wgState.rules.ipCount})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveRulesTab('web_dynamic')}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
                    activeRulesTab === 'web_dynamic'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Dynamiques ({wgState.rules.dynamicWebCount})
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              {activeRulesTab === 'ip' ? (
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">ID</th>
                      <th className="py-2 px-3">dst-host / dst-address</th>
                      <th className="py-2 px-3">Action</th>
                      <th className="py-2 px-3">Commentaire</th>
                      <th className="py-2 px-3">Propriété</th>
                      <th className="py-2 px-3">État</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ipRules.map((rule) => (
                      <tr key={rule.id} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3 font-mono text-slate-500">{rule.id}</td>
                        <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                          {rule.dstHost || rule.dstAddress || '—'}
                        </td>
                        <td className="py-2 px-3">
                          <Badge
                            variant={rule.action === 'accept' ? 'success' : 'error'}
                            size="sm"
                          >
                            {rule.action}
                          </Badge>
                        </td>
                        <td className="py-2 px-3 font-mono text-[11px] text-slate-600">
                          {rule.comment || '—'}
                        </td>
                        <td className="py-2 px-3">
                          {rule.isTikWiFiOwned ? (
                            <Badge variant="yellow" size="sm">
                              MIKXALINK
                            </Badge>
                          ) : (
                            <Badge variant="outline" size="sm">
                              Tiers préservé
                            </Badge>
                          )}
                        </td>
                        <td className="py-2 px-3">
                          {rule.invalid ? (
                            <Badge variant="error" size="sm">
                              Invalide
                            </Badge>
                          ) : rule.disabled ? (
                            <Badge variant="warning" size="sm">
                              Désactivée
                            </Badge>
                          ) : (
                            <Badge variant="success" size="sm">
                              Active
                            </Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                    {ipRules.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-slate-400">
                          Aucune règle Walled Garden IP détectée sur ce routeur.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">ID</th>
                      <th className="py-2 px-3">dst-host / dst-address</th>
                      <th className="py-2 px-3">Action</th>
                      <th className="py-2 px-3">Commentaire</th>
                      <th className="py-2 px-3">Propriété</th>
                      <th className="py-2 px-3">État</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(activeRulesTab === 'web_static' ? staticWebRules : dynamicWebRules).map(
                      (rule) => (
                        <tr key={rule.id} className="hover:bg-slate-50/70">
                          <td className="py-2 px-3 font-mono text-slate-500">{rule.id}</td>
                          <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                            {rule.dstHost || rule.dstAddress || '—'}
                          </td>
                          <td className="py-2 px-3">
                            <Badge
                              variant={rule.action === 'allow' ? 'success' : 'error'}
                              size="sm"
                            >
                              {rule.action}
                            </Badge>
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-600">
                            {rule.comment || '—'}
                          </td>
                          <td className="py-2 px-3">
                            {rule.dynamic ? (
                              <Badge variant="outline" size="sm">
                                Dynamique ROS
                              </Badge>
                            ) : rule.isTikWiFiOwned ? (
                              <Badge variant="yellow" size="sm">
                                MIKXALINK
                              </Badge>
                            ) : (
                              <Badge variant="outline" size="sm">
                                Tiers préservé
                              </Badge>
                            )}
                          </td>
                          <td className="py-2 px-3">
                            {rule.invalid ? (
                              <Badge variant="error" size="sm">
                                Invalide
                              </Badge>
                            ) : rule.disabled ? (
                              <Badge variant="warning" size="sm">
                                Désactivée
                              </Badge>
                            ) : (
                              <Badge variant="success" size="sm">
                                Active
                              </Badge>
                            )}
                          </td>
                        </tr>
                      )
                    )}
                    {(activeRulesTab === 'web_static' ? staticWebRules : dynamicWebRules)
                      .length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-slate-400">
                          Aucune règle dans cette catégorie.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </Card>

          {/* Section 3 : Historique et erreurs de synchronisation */}
          <Card className="p-5 bg-white border border-slate-200 shadow-xs space-y-3">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <History className="w-4 h-4 text-slate-600" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Historique et état des synchronisations
                </h3>
                <p className="text-xs text-slate-400">
                  Journal d&apos;audit des configurations Walled Garden exécutées sur ce routeur.
                </p>
              </div>
            </div>

            {wgState.syncHistory.length === 0 ? (
              <p className="text-xs text-slate-400 py-4 text-center">
                Aucune synchronisation automatique enregistrée pour ce routeur.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {wgState.syncHistory.map((entry) => (
                  <div
                    key={entry.id}
                    className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <Badge
                          variant={
                            entry.outcome === 'synced' || entry.outcome === 'already_ready'
                              ? 'success'
                              : entry.outcome === 'blocked'
                              ? 'warning'
                              : 'error'
                          }
                          size="sm"
                        >
                          {entry.outcome === 'synced'
                            ? 'Synchronisé'
                            : entry.outcome === 'already_ready'
                            ? 'Déjà conforme'
                            : entry.outcome === 'blocked'
                            ? 'Bloqué'
                            : 'Échec'}
                        </Badge>
                        <span className="font-mono text-slate-500">
                          {new Date(entry.timestamp).toLocaleString('fr-FR')}
                        </span>
                        <span className="text-slate-400">• {entry.actorRole}</span>
                      </div>
                      {entry.error ? (
                        <p className="text-rose-700 font-medium">{entry.error}</p>
                      ) : (
                        <p className="text-slate-600">
                          Créées : <strong>{entry.rulesCreatedCount}</strong> • Mises à jour :{' '}
                          <strong>{entry.rulesUpdatedCount}</strong>
                          {entry.includeMoneyFusion ? ' • MoneyFusion inclus' : ''}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

export default AdminWalledGardenPage;
