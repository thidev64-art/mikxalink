import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ShieldCheck,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Lock,
  Globe,
  Info,
  ExternalLink,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  routerService,
  RouterItem,
  RouterPurchaseJourneyReadiness,
  RouterWalledGardenState,
  RouterWalledGardenSyncResult,
} from '@/services/routerService';
import { useAuthUser } from '@/hooks/useAuthUser';

export interface WalledGardenSyncModalProps {
  router: RouterItem | null;
  onClose: () => void;
  onReadinessUpdated?: (routerId: string, readiness: RouterPurchaseJourneyReadiness) => void;
}

export function WalledGardenSyncModal({
  router,
  onClose,
  onReadinessUpdated,
}: WalledGardenSyncModalProps): React.JSX.Element {
  const { isAdmin, role } = useAuthUser();

  const [includeMoneyFusion, setIncludeMoneyFusion] = useState<boolean>(true);
  const [includeFontsCdn, setIncludeFontsCdn] = useState<boolean>(true);

  const [loadingState, setLoadingState] = useState<boolean>(false);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [wgState, setWgState] = useState<RouterWalledGardenState | null>(null);
  const [syncResult, setSyncResult] = useState<RouterWalledGardenSyncResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const routerId = router?.id || null;

  const inspectRouterState = useCallback(
    async (
      targetId: string,
      opts: { includeMoneyFusion: boolean; includeFontsCdn: boolean }
    ) => {
      setLoadingState(true);
      setErrorMessage(null);
      try {
        const data = await routerService.getWalledGardenState(targetId, {
          includeMoneyFusion: opts.includeMoneyFusion,
          includeFontsCdn: opts.includeFontsCdn,
          includeHttpsIpRules: true,
        });
        setWgState(data);
        if (onReadinessUpdated) {
          onReadinessUpdated(targetId, data.readiness);
        }
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : "Impossible de consulter l'état actuel du Wallet Garden sur ce routeur.";
        setErrorMessage(msg);
      } finally {
        setLoadingState(false);
      }
    },
    [onReadinessUpdated]
  );

  // Réinitialisation et lecture en direct à l'ouverture ou changement d'options
  useEffect(() => {
    if (!routerId) {
      setWgState(null);
      setSyncResult(null);
      setErrorMessage(null);
      return;
    }
    setSyncResult(null);
    inspectRouterState(routerId, { includeMoneyFusion, includeFontsCdn });
  }, [routerId, includeMoneyFusion, includeFontsCdn, inspectRouterState]);

  const handleConfirmSync = async () => {
    if (!router || !isAdmin || router.status === 'archived') return;

    setSyncing(true);
    setErrorMessage(null);
    setSyncResult(null);

    try {
      const result = await routerService.syncWalledGarden(router.id, {
        includeMoneyFusion,
        includeFontsCdn,
        includeHttpsIpRules: true,
      });
      setSyncResult(result);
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
      if (onReadinessUpdated) {
        onReadinessUpdated(router.id, result.readiness);
      }
    } catch (err: unknown) {
      // Afficher l'erreur RouterOS / backend sans jamais la masquer
      const msg =
        err instanceof Error
          ? err.message
          : 'Échec de la synchronisation Wallet Garden sur le routeur MikroTik.';
      setErrorMessage(msg);
      // Relire l'état réel afin de refléter la vérité du routeur
      await inspectRouterState(router.id, { includeMoneyFusion, includeFontsCdn });
    } finally {
      setSyncing(false);
    }
  };

  const readiness = wgState?.readiness || null;

  const rulesToApply = useMemo(
    () =>
      (readiness?.details || []).filter(
        (d) => d.status === 'missing' || d.status === 'divergent'
      ),
    [readiness]
  );

  const conflictingRules = useMemo(
    () => (readiness?.details || []).filter((d) => d.status === 'conflict'),
    [readiness]
  );

  const canConfirmSync = Boolean(
    router &&
      isAdmin &&
      router.status !== 'archived' &&
      readiness &&
      readiness.isReachable &&
      readiness.status !== 'blocked' &&
      !loadingState &&
      !syncing
  );

  return (
    <Modal
      isOpen={Boolean(router)}
      onClose={() => {
        if (!syncing) onClose();
      }}
      title={router ? `Configurer Wallet Garden — ${router.name}` : 'Configurer Wallet Garden'}
      description="Vérification en direct et synchronisation automatique idempotente via le relais mTLS."
    >
      <div className="space-y-4">
        {/* 1. Identification claire du routeur cible */}
        {router && (
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-900">{router.name}</span>
                <Badge
                  variant={router.status === 'online' ? 'success' : 'warning'}
                  size="sm"
                >
                  {router.status}
                </Badge>
                <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                  {router.rosVersion.toUpperCase()}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 font-mono">
                ID : {router.id} • Hôte : {router.ipAddress}:{router.apiPort || 8728}
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
              <Lock className="w-3.5 h-3.5" />
              <span>{router.connectionMode || 'mtls-relay'}</span>
            </div>
          </div>
        )}

        {/* Garde-fou RBAC côté interface */}
        {!isAdmin && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-start gap-2.5"
          >
            <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Permissions insuffisantes ({role})</p>
              <p className="mt-0.5">
                Seuls les administrateurs autorisés (admin ou super_admin) peuvent synchroniser le Wallet Garden d&apos;un routeur MikroTik.
              </p>
            </div>
          </div>
        )}

        {/* Options serveur sécurisées (aucune destination arbitraire autorisée) */}
        <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
            Domaines officiels dérivés du serveur (aucun hôte libre)
          </span>
          <div className="flex flex-wrap gap-2.5 text-xs text-slate-700">
            <label className="inline-flex items-center gap-2 cursor-pointer bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
              <input
                type="checkbox"
                checked={includeMoneyFusion}
                onChange={(e) => setIncludeMoneyFusion(e.target.checked)}
                disabled={syncing || loadingState}
                className="rounded text-amber-500 focus:ring-amber-400"
              />
              <span className="font-medium">MoneyFusion (pay / payin)</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
              <input
                type="checkbox"
                checked={includeFontsCdn}
                onChange={(e) => setIncludeFontsCdn(e.target.checked)}
                disabled={syncing || loadingState}
                className="rounded text-amber-500 focus:ring-amber-400"
              />
              <span className="font-medium">Google Fonts CDN</span>
            </label>
          </div>
        </div>

        {/* État de progression pendant la synchronisation RouterOS réelle */}
        {syncing && (
          <div
            role="status"
            data-testid="wg-modal-progress"
            className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 flex items-center gap-3 text-xs"
          >
            <RefreshCw className="w-5 h-5 text-amber-600 animate-spin shrink-0" />
            <div>
              <p className="font-bold">Synchronisation RouterOS en cours via relais mTLS...</p>
              <p className="text-[11px] opacity-85 mt-0.5">
                Envoi idempotent des règles TikWiFi puis relecture de vérification sur {router?.name}. Veuillez patienter sans fermer cette fenêtre.
              </p>
            </div>
          </div>
        )}

        {/* Erreur RouterOS / réseau affichée sans masquage */}
        {errorMessage && (
          <div
            role="alert"
            data-testid="wg-modal-error"
            className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-start gap-2.5"
          >
            <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-bold">Erreur retournée lors de l&apos;opération RouterOS</p>
              <p className="mt-0.5 break-words">{errorMessage}</p>
            </div>
          </div>
        )}

        {/* Résultat réel confirmé par le backend après vérification RouterOS */}
        {syncResult && !syncing && (
          <div
            data-testid="wg-modal-sync-result"
            className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
              syncResult.synced
                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                : 'bg-amber-50 border-amber-200 text-amber-950'
            }`}
          >
            {syncResult.synced ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            )}
            <div className="flex-1">
              <p className="font-bold">
                {syncResult.synced
                  ? syncResult.writePerformed
                    ? `Synchronisation confirmée et vérifiée sur ${syncResult.routerName}`
                    : `Routeur déjà conforme — aucune écriture effectuée (idempotent)`
                  : `Vérification post-synchronisation incomplète sur ${syncResult.routerName}`}
              </p>
              <p className="text-[11px] mt-1 opacity-90">
                Règles créées : <strong>{syncResult.rulesCreatedCount}</strong> • Mises à jour :{' '}
                <strong>{syncResult.rulesUpdatedCount}</strong> • Statut vérifié :{' '}
                <strong>{syncResult.readiness.statusLabel}</strong> (
                {syncResult.readiness.summary.presentCount}/{syncResult.readiness.summary.totalRequired})
              </p>
            </div>
          </div>
        )}

        {/* Chargement de l'état en lecture seule */}
        {loadingState && !wgState ? (
          <div className="py-10 text-center">
            <RefreshCw className="w-7 h-7 text-amber-500 animate-spin mx-auto mb-2.5" />
            <p className="text-sm font-bold text-slate-800">
              Inspection du Wallet Garden en cours...
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Lecture sécurisée des règles existantes via le relais mTLS (aucune écriture).
            </p>
          </div>
        ) : readiness ? (
          <>
            {/* Synthèse avant/après confirmation */}
            <div
              className={`p-3.5 rounded-xl border text-xs flex items-start gap-3 ${
                readiness.status === 'ready'
                  ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                  : readiness.status === 'incomplete'
                  ? 'bg-amber-50/70 border-amber-200 text-amber-950'
                  : 'bg-rose-50/70 border-rose-200 text-rose-950'
              }`}
            >
              <div className="mt-0.5 shrink-0">
                {readiness.status === 'ready' ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                ) : readiness.status === 'incomplete' ? (
                  <AlertTriangle className="w-5 h-5 text-amber-600" />
                ) : (
                  <XCircle className="w-5 h-5 text-rose-600" />
                )}
              </div>
              <div className="flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold">
                    {readiness.status === 'ready'
                      ? 'Toutes les règles requises sont déjà actives'
                      : readiness.status === 'incomplete'
                      ? `${rulesToApply.length} règle(s) à créer ou actualiser`
                      : readiness.isReachable
                      ? `${conflictingRules.length} conflit(s) bloquant(s) détecté(s)`
                      : 'Routeur MikroTik inaccessible'}
                  </span>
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
                <p className="mt-1 opacity-90 leading-relaxed">{readiness.humanExplanation}</p>
              </div>
            </div>

            {/* Détail des règles qui seront appliquées / vérifiées */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h5 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-amber-600" />
                  <span>
                    Règles Wallet Garden ({readiness.summary.presentCount}/
                    {readiness.summary.totalRequired} actives)
                  </span>
                </h5>
                <span className="text-[11px] text-slate-400">
                  Web (HTTP) + IP (HTTPS)
                </span>
              </div>

              <div className="max-h-60 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white text-xs">
                {readiness.details.map((item, idx) => (
                  <div
                    key={`${item.targetKey || item.host}-${item.ruleType || idx}`}
                    className="p-2.5 flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-semibold text-slate-900">
                          {item.host}
                        </span>
                        <Badge
                          variant={item.ruleType === 'ip' ? 'yellow' : 'outline'}
                          size="sm"
                        >
                          {item.ruleType === 'ip' ? 'IP/HTTPS' : 'Web/HTTP'}
                        </Badge>
                        <span className="text-[11px] text-slate-500">
                          {item.categoryLabel}
                        </span>
                      </div>
                      {(item.conflictReason || item.note) && (
                        <p
                          className={`text-[11px] mt-0.5 ${
                            item.status === 'conflict' ? 'text-rose-700 font-medium' : 'text-slate-400'
                          }`}
                        >
                          {item.conflictReason || item.note}
                        </p>
                      )}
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
                      className="shrink-0"
                    >
                      {item.status === 'missing'
                        ? 'À créer'
                        : item.status === 'divergent'
                        ? 'À actualiser'
                        : item.statusLabel}
                    </Badge>
                  </div>
                ))}
                {readiness.details.length === 0 && (
                  <div className="p-4 text-center text-slate-400">
                    Aucune règle inspectée (routeur inaccessible).
                  </div>
                )}
              </div>
            </div>

            {/* Rappel garanties de sécurité */}
            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80 text-[11px] text-slate-600 flex items-start gap-2">
              <Info className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
              <span>
                Les règles tierces existantes et les autres paramètres du Hotspot ne sont ni supprimés ni modifiés. Seules les entrées marquées{' '}
                <code className="font-mono">tikwifi:wg:*</code> sont créées ou actualisées de façon idempotente.
              </span>
            </div>
          </>
        ) : null}

        {/* Pied de modale : lien console globale + boutons d'action */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
          {router ? (
            <Link
              to={`/admin/walled-garden/${router.id}`}
              onClick={onClose}
              className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 hover:text-amber-900 underline"
            >
              <span>Console globale</span>
              <ExternalLink className="w-3 h-3" />
            </Link>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
              disabled={syncing}
              className="text-xs"
            >
              Fermer
            </Button>
            {router && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  inspectRouterState(router.id, { includeMoneyFusion, includeFontsCdn })
                }
                disabled={loadingState || syncing}
                className="text-xs"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 mr-1 ${loadingState ? 'animate-spin' : ''}`}
                />
                Revérifier
              </Button>
            )}
            {router && isAdmin && (
              <Button
                type="button"
                size="sm"
                onClick={handleConfirmSync}
                disabled={!canConfirmSync}
                data-testid="confirm-sync-walled-garden-btn"
                className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold text-xs"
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
                  : 'Confirmer et synchroniser'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

export default WalledGardenSyncModal;
