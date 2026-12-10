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
      size="lg"
      title={router ? `Configurer Wallet Garden — ${router.name}` : 'Configurer Wallet Garden'}
      description="Vérification en direct et synchronisation automatique idempotente via le relais mTLS."
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-3">
          {router ? (
            <Link
              to={`/admin/walled-garden/${router.id}`}
              onClick={onClose}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F07824] hover:text-[#DC6514] transition-colors"
            >
              <span>Ouvrir la console globale</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </Link>
          ) : (
            <span />
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              pill
              onClick={onClose}
              disabled={syncing}
            >
              Fermer
            </Button>
            {router && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                pill
                onClick={() =>
                  inspectRouterState(router.id, { includeMoneyFusion, includeFontsCdn })
                }
                disabled={loadingState || syncing}
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loadingState ? 'animate-spin' : ''}`}
                />
                <span>Revérifier</span>
              </Button>
            )}
            {router && isAdmin && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                pill
                onClick={handleConfirmSync}
                disabled={!canConfirmSync}
                data-testid="confirm-sync-walled-garden-btn"
              >
                {syncing ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" />
                )}
                <span>
                  {syncing
                    ? 'Synchronisation...'
                    : readiness?.status === 'ready'
                    ? 'Relancer la sync'
                    : 'Confirmer et synchroniser'}
                </span>
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* 1. Identification claire du routeur cible */}
        {router && (
          <div className="p-4 rounded-[18px] bg-[#F5F6F8] border border-[#E8EAED] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-display text-[14px] font-semibold text-[#171717]">
                  {router.name}
                </span>
                <Badge
                  variant={router.status === 'online' ? 'success' : 'warning'}
                  size="sm"
                >
                  {router.status}
                </Badge>
                <span className="font-mono text-[11px] px-2 py-0.5 rounded-full bg-white border border-[#E8EAED] text-[#52525B]">
                  {router.rosVersion.toUpperCase()}
                </span>
              </div>
              <p className="text-[11px] text-[#6B7280] font-mono">
                ID : {router.id} • Hôte : {router.ipAddress}:{router.apiPort || 8728}
              </p>
            </div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#15803D] bg-[#ECFDF3] border border-emerald-200/80 px-3 py-1 rounded-full">
              <Lock className="w-3.5 h-3.5" />
              <span>{router.connectionMode || 'mtls-relay'}</span>
            </div>
          </div>
        )}

        {/* Garde-fou RBAC côté interface */}
        {!isAdmin && (
          <div
            role="alert"
            className="p-3.5 rounded-[16px] bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-start gap-2.5"
          >
            <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Permissions insuffisantes ({role})</p>
              <p className="mt-0.5 leading-relaxed">
                Seuls les administrateurs autorisés (admin ou super_admin) peuvent synchroniser le Wallet Garden d&apos;un routeur MikroTik.
              </p>
            </div>
          </div>
        )}

        {/* Options serveur sécurisées (aucune destination arbitraire autorisée) */}
        <div className="p-4 rounded-[18px] bg-white border border-[#E8EAED] space-y-2.5">
          <span className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[#6B7280] block">
            Domaines officiels dérivés du serveur (aucun hôte libre)
          </span>
          <div className="flex flex-wrap gap-2.5 text-xs text-[#171717]">
            <label className="inline-flex items-center gap-2.5 cursor-pointer bg-[#F5F6F8] hover:bg-[#ECEEF2] border border-[#E8EAED] rounded-full px-3.5 py-1.5 transition-colors">
              <input
                type="checkbox"
                checked={includeMoneyFusion}
                onChange={(e) => setIncludeMoneyFusion(e.target.checked)}
                disabled={syncing || loadingState}
                className="rounded accent-[#F07824] h-3.5 w-3.5"
              />
              <span className="font-medium">MoneyFusion (pay / payin)</span>
            </label>
            <label className="inline-flex items-center gap-2.5 cursor-pointer bg-[#F5F6F8] hover:bg-[#ECEEF2] border border-[#E8EAED] rounded-full px-3.5 py-1.5 transition-colors">
              <input
                type="checkbox"
                checked={includeFontsCdn}
                onChange={(e) => setIncludeFontsCdn(e.target.checked)}
                disabled={syncing || loadingState}
                className="rounded accent-[#F07824] h-3.5 w-3.5"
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
            className="p-4 rounded-[18px] bg-[#FFF4EB] border border-[#FBC9A2] text-[#171717] flex items-center gap-3 text-xs"
          >
            <RefreshCw className="w-5 h-5 text-[#F07824] animate-spin shrink-0" />
            <div>
              <p className="font-semibold">Synchronisation RouterOS en cours via relais mTLS...</p>
              <p className="text-[11.5px] text-[#6B7280] mt-0.5">
                Envoi idempotent des règles MIKXALINK puis relecture de vérification sur {router?.name}. Veuillez patienter sans fermer cette fenêtre.
              </p>
            </div>
          </div>
        )}

        {/* Erreur RouterOS / réseau affichée sans masquage */}
        {errorMessage && (
          <div
            role="alert"
            data-testid="wg-modal-error"
            className="p-3.5 rounded-[16px] bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-start gap-2.5"
          >
            <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-semibold">Erreur retournée lors de l&apos;opération RouterOS</p>
              <p className="mt-0.5 break-words">{errorMessage}</p>
            </div>
          </div>
        )}

        {/* Résultat réel confirmé par le backend après vérification RouterOS */}
        {syncResult && !syncing && (
          <div
            data-testid="wg-modal-sync-result"
            className={`p-3.5 rounded-[16px] border text-xs flex items-start gap-2.5 ${
              syncResult.synced
                ? 'bg-[#ECFDF3] border-emerald-200 text-emerald-950'
                : 'bg-[#FFF9E8] border-[#FDE097] text-[#8A5B00]'
            }`}
          >
            {syncResult.synced ? (
              <CheckCircle2 className="w-5 h-5 text-[#15803D] shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-[#8A5B00] shrink-0 mt-0.5" />
            )}
            <div className="flex-1">
              <p className="font-semibold">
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
            <RefreshCw className="w-7 h-7 text-[#F07824] animate-spin mx-auto mb-2.5" />
            <p className="font-display text-sm font-semibold text-[#171717]">
              Inspection du Wallet Garden en cours...
            </p>
            <p className="text-xs text-[#6B7280] mt-1">
              Lecture sécurisée des règles existantes via le relais mTLS (aucune écriture).
            </p>
          </div>
        ) : readiness ? (
          <>
            {/* Synthèse avant/après confirmation */}
            <div
              className={`p-4 rounded-[18px] border text-xs flex items-start gap-3 ${
                readiness.status === 'ready'
                  ? 'bg-[#ECFDF3]/80 border-emerald-200 text-emerald-950'
                  : readiness.status === 'incomplete'
                  ? 'bg-[#FFF9E8] border-[#FDE097] text-[#8A5B00]'
                  : 'bg-rose-50 border-rose-200 text-rose-950'
              }`}
            >
              <div className="mt-0.5 shrink-0">
                {readiness.status === 'ready' ? (
                  <CheckCircle2 className="w-5 h-5 text-[#15803D]" />
                ) : readiness.status === 'incomplete' ? (
                  <AlertTriangle className="w-5 h-5 text-[#8A5B00]" />
                ) : (
                  <XCircle className="w-5 h-5 text-rose-600" />
                )}
              </div>
              <div className="flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[13px]">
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
                <h5 className="text-[11px] font-semibold text-[#52525B] uppercase tracking-[0.07em] flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-[#F07824]" />
                  <span>
                    Règles Wallet Garden ({readiness.summary.presentCount}/
                    {readiness.summary.totalRequired} actives)
                  </span>
                </h5>
                <span className="text-[11px] text-[#9CA3AF]">
                  Web (HTTP) + IP (HTTPS)
                </span>
              </div>

              <div className="max-h-60 overflow-y-auto no-scrollbar border border-[#E8EAED] rounded-[18px] divide-y divide-[#F1F2F4] bg-white text-xs">
                {readiness.details.map((item, idx) => (
                  <div
                    key={`${item.targetKey || item.host}-${item.ruleType || idx}`}
                    className="p-3 flex items-start justify-between gap-2 hover:bg-[#FAFAFB] transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-semibold text-[#171717]">
                          {item.host}
                        </span>
                        <Badge
                          variant={item.ruleType === 'ip' ? 'yellow' : 'outline'}
                          size="sm"
                        >
                          {item.ruleType === 'ip' ? 'IP/HTTPS' : 'Web/HTTP'}
                        </Badge>
                        <span className="text-[11px] text-[#6B7280]">
                          {item.categoryLabel}
                        </span>
                      </div>
                      {(item.conflictReason || item.note) && (
                        <p
                          className={`text-[11px] mt-0.5 ${
                            item.status === 'conflict' ? 'text-rose-700 font-medium' : 'text-[#9CA3AF]'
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
                  <div className="p-4 text-center text-[#9CA3AF]">
                    Aucune règle inspectée (routeur inaccessible).
                  </div>
                )}
              </div>
            </div>

            {/* Rappel garanties de sécurité */}
            <div className="p-3 rounded-[14px] bg-[#F5F6F8] border border-[#E8EAED] text-[11.5px] text-[#52525B] flex items-start gap-2">
              <Info className="w-4 h-4 text-[#6B7280] shrink-0 mt-0.5" />
              <span>
                Les règles tierces existantes et les autres paramètres du Hotspot ne sont ni supprimés ni modifiés. Seules les entrées marquées{' '}
                <code className="font-mono font-semibold text-[#171717]">tikwifi:wg:*</code> sont créées ou actualisées de façon idempotente.
              </span>
            </div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}

export default WalledGardenSyncModal;
