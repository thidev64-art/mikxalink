import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Info,
  KeyRound,
  Loader2,
  RefreshCw,
  RotateCw,
  Router,
  ShieldCheck,
  Sliders,
  Ticket,
  Wifi,
  XCircle,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import type { WifiZoneItem } from '@/services/infrastructureService';
import type { RouterItem } from '@/services/routerService';
import {
  routerOnboardingService,
  type OnboardingStepKey,
  type OnboardingStepRecord,
  type RouterOnboardingScriptsBundle,
  type RouterOnboardingSession,
} from '@/services/routerOnboardingService';

export interface RouterOnboardingWizardModalProps {
  isOpen: boolean;
  onClose: () => void;
  zones: WifiZoneItem[];
  resumeRouter?: RouterItem | null;
  onCompleted?: (router: RouterItem) => void;
  onRouterChanged?: () => void;
  onOpenManualModal?: () => void;
}

type WizardStep = 1 | 2 | 3 | 4 | 5 | 6;

const WIZARD_STEPS: Array<{ step: WizardStep; title: string; shortLabel: string }> = [
  { step: 1, title: 'Informations', shortLabel: 'Routeur' },
  { step: 2, title: 'Préparation', shortLabel: 'Préparation' },
  { step: 3, title: 'Installation', shortLabel: 'Winbox' },
  { step: 4, title: 'Connexion', shortLabel: 'Connexion' },
  { step: 5, title: 'Configuration', shortLabel: 'Auto-config' },
  { step: 6, title: 'Terminé', shortLabel: 'Prêt' },
];

const FRIENDLY_STEP_LABELS: Record<OnboardingStepKey, string> = {
  router_created: 'Routeur enregistré dans Mikxalink',
  vpn_allocated: 'Canal sécurisé dédié attribué',
  vps_provisioned: 'Passerelle sécurisée préparée et vérifiée',
  script_generated: 'Script d’installation personnalisé prêt',
  script_executed: 'Script exécuté dans Winbox',
  vpn_tunnel_detected: 'Tunnel sécurisé détecté',
  certificate_validated: 'Certificat de sécurité validé',
  mtls_relay_ready: 'Liaison sécurisée opérationnelle',
  router_identified: 'Routeur MikroTik identifié',
  routeros_api_reachable: 'Accès de gestion MikroTik vérifié',
  credentials_rotated: 'Identifiants provisoires remplacés automatiquement',
  ros_version_detected: 'Version RouterOS identifiée',
  hotspot_checked: 'État du serveur Hotspot vérifié',
  profiles_synced: 'Profils de forfaits synchronisés',
  walled_garden_synced: 'Accès portail captif & paiement MoneyFusion synchronisés',
  verification_completed: 'Vérification finale terminée',
};

const PREPARATION_STEP_KEYS: OnboardingStepKey[] = [
  'router_created',
  'vpn_allocated',
  'vps_provisioned',
  'script_generated',
];

const CONNECTION_STEP_KEYS: OnboardingStepKey[] = [
  'script_executed',
  'vpn_tunnel_detected',
  'certificate_validated',
  'mtls_relay_ready',
  'router_identified',
  'routeros_api_reachable',
  'credentials_rotated',
];

const CONFIGURATION_STEP_KEYS: OnboardingStepKey[] = [
  'ros_version_detected',
  'hotspot_checked',
  'profiles_synced',
  'walled_garden_synced',
  'verification_completed',
];

function computeRemainingMinutes(expiresAtIso: string | null): number | null {
  if (!expiresAtIso) return null;
  const diffMs = new Date(expiresAtIso).getTime() - Date.now();
  if (Number.isNaN(diffMs)) return null;
  return Math.max(0, Math.ceil(diffMs / 60_000));
}

function StepStatusIcon({ status }: { status: OnboardingStepRecord['status'] }) {
  switch (status) {
    case 'completed':
      return (
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#ECFDF3] text-[#15803D] border border-emerald-200">
          <Check className="h-3.5 w-3.5" />
        </span>
      );
    case 'running':
      return (
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#FFF4EB] text-[#F07824] border border-[#FBC9A2]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        </span>
      );
    case 'warning':
      return (
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#FFF9E8] text-[#B45309] border border-[#FDE097]">
          <AlertTriangle className="h-3.5 w-3.5" />
        </span>
      );
    case 'failed':
      return (
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-600 border border-rose-200">
          <XCircle className="h-3.5 w-3.5" />
        </span>
      );
    default:
      return (
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#F5F6F8] text-[#9CA3AF] border border-[#E5E7EB]">
          <Clock className="h-3 w-3" />
        </span>
      );
  }
}

export function RouterOnboardingWizardModal({
  isOpen,
  onClose,
  zones,
  resumeRouter = null,
  onCompleted,
  onRouterChanged,
  onOpenManualModal,
}: RouterOnboardingWizardModalProps): React.JSX.Element | null {
  const [step, setStep] = useState<WizardStep>(1);
  const [formName, setFormName] = useState('');
  const [formZoneIds, setFormZoneIds] = useState<string[]>([]);
  const [formRosVersion, setFormRosVersion] = useState<'auto' | 'v6' | 'v7'>('auto');
  const [formModel, setFormModel] = useState('');
  const [formNotes, setFormNotes] = useState('');

  const [activeRouter, setActiveRouter] = useState<RouterItem | null>(null);
  const [session, setSession] = useState<RouterOnboardingSession | null>(null);
  const [scripts, setScripts] = useState<RouterOnboardingScriptsBundle | null>(null);
  const [rollbackScript, setRollbackScript] = useState<string | null>(null);

  const [scriptMode, setScriptMode] = useState<'full' | 'quick'>('full');
  const [showRollback, setShowRollback] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<'script' | 'rollback' | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [autoPolling, setAutoPolling] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [remainingMin, setRemainingMin] = useState<number | null>(null);

  const pollTimerRef = useRef<number | null>(null);
  const inFlightCheckRef = useRef(false);
  const completedNotifiedRef = useRef(false);

  const stopPolling = useCallback(() => {
    setAutoPolling(false);
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const resetState = useCallback(() => {
    stopPolling();
    setStep(1);
    setFormName('');
    setFormZoneIds([]);
    setFormRosVersion('auto');
    setFormModel('');
    setFormNotes('');
    setActiveRouter(null);
    setSession(null);
    setScripts(null);
    setRollbackScript(null);
    setScriptMode('full');
    setShowRollback(false);
    setCopiedTarget(null);
    setSubmitting(false);
    setChecking(false);
    setRegenerating(false);
    setErrorMessage(null);
    setRemainingMin(null);
    inFlightCheckRef.current = false;
    completedNotifiedRef.current = false;
  }, [stopPolling]);

  // Réinitialisation ou reprise d'une session existante à l'ouverture
  useEffect(() => {
    if (!isOpen) {
      stopPolling();
      return;
    }

    if (!resumeRouter) {
      resetState();
      return;
    }

    let cancelled = false;
    resetState();
    setActiveRouter(resumeRouter);
    setFormName(resumeRouter.name);
    setFormZoneIds(resumeRouter.zoneIds || []);
    setFormModel(resumeRouter.model || '');
    setStep(2);
    setSubmitting(true);

    (async () => {
      try {
        const res = await routerOnboardingService.getOnboardingStatus(resumeRouter.id);
        if (cancelled) return;
        setActiveRouter(res.router);
        setSession(res.session);
        setFormRosVersion(res.session.declaredRosVersion);

        if (res.session.status === 'operational') {
          setStep(6);
        } else if (!res.session.vpsProvisionedAt) {
          setStep(2);
          setErrorMessage(res.session.lastError);
        } else if (
          res.session.credentialsRotatedAt &&
          res.session.failedStepKey &&
          CONFIGURATION_STEP_KEYS.includes(res.session.failedStepKey)
        ) {
          setStep(5);
          setErrorMessage(res.session.lastError);
        } else if (res.session.status === 'awaiting_script' || res.session.status === 'connecting') {
          setStep(4);
        } else {
          setStep(3);
        }

        // Précharger le script de retour arrière sans bloquer
        routerOnboardingService
          .getRollbackScript(resumeRouter.id)
          .then((rb) => {
            if (!cancelled) setRollbackScript(rb.rollbackScript);
          })
          .catch(() => {});
      } catch (err: unknown) {
        if (cancelled) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'Impossible de charger la session d’installation de ce routeur.';
        setErrorMessage(msg);
      } finally {
        if (!cancelled) setSubmitting(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isOpen, resumeRouter, resetState, stopPolling]);

  // Compteur de validité du jeton temporaire
  useEffect(() => {
    const expiresAt = scripts?.expiresAt || session?.enrollmentExpiresAt || null;
    setRemainingMin(computeRemainingMinutes(expiresAt));
    if (!expiresAt || !isOpen) return;
    const id = window.setInterval(() => {
      setRemainingMin(computeRemainingMinutes(expiresAt));
    }, 15_000);
    return () => window.clearInterval(id);
  }, [scripts?.expiresAt, session?.enrollmentExpiresAt, isOpen]);

  // Exécution réelle d'une vérification côté backend
  const runRealCheck = useCallback(
    async (routerId: string) => {
      if (inFlightCheckRef.current) return;
      inFlightCheckRef.current = true;
      setChecking(true);
      setErrorMessage(null);

      try {
        const res = await routerOnboardingService.checkOnboarding(routerId);
        setActiveRouter(res.router);
        setSession(res.session);

        if (res.session.status === 'operational') {
          stopPolling();
          setStep(6);
          if (!completedNotifiedRef.current) {
            completedNotifiedRef.current = true;
            onCompleted?.(res.router);
          }
          return;
        }

        if (res.session.status === 'failed' || res.session.status === 'expired') {
          stopPolling();
          setErrorMessage(res.session.lastError);
          if (
            res.session.failedStepKey &&
            CONFIGURATION_STEP_KEYS.includes(res.session.failedStepKey)
          ) {
            setStep(5);
          } else if (
            res.session.failedStepKey &&
            PREPARATION_STEP_KEYS.includes(res.session.failedStepKey)
          ) {
            setStep(2);
          } else {
            setStep(4);
          }
          return;
        }

        if (res.session.credentialsRotatedAt || res.session.status === 'configuring') {
          setStep(5);
        } else {
          setStep(4);
        }
      } catch (err: unknown) {
        stopPolling();
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Erreur lors de la vérification en direct avec la plateforme.'
        );
      } finally {
        inFlightCheckRef.current = false;
        setChecking(false);
      }
    },
    [onCompleted, stopPolling]
  );

  // Pendant une vérification (qui peut durer plus d'une minute à travers le tunnel), relire l'état
  // enregistré pour cocher les étapes déjà validées au lieu de laisser toute la liste en attente.
  useEffect(() => {
    if (!isOpen || !checking || !activeRouter?.id) return;
    const routerId = activeRouter.id;
    const id = window.setInterval(async () => {
      if (!inFlightCheckRef.current) return;
      try {
        const res = await routerOnboardingService.getOnboardingStatus(routerId);
        if (inFlightCheckRef.current && res?.session?.steps) {
          setSession((prev) => (prev ? { ...prev, steps: res.session.steps } : res.session));
        }
      } catch {
        // Lecture de progression seulement : ignorer
      }
    }, 4000);
    return () => window.clearInterval(id);
  }, [isOpen, checking, activeRouter?.id]);

  // Polling réel toutes les 5 secondes tant que l'utilisateur attend la connexion sur l'étape 4
  useEffect(() => {
    if (!isOpen || !autoPolling || !activeRouter?.id) return;
    if (step !== 4 && step !== 5) return;

    pollTimerRef.current = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      runRealCheck(activeRouter.id);
    }, 5000);

    return () => {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [isOpen, autoPolling, activeRouter?.id, step, runRealCheck]);

  // Étape 1 -> Étape 2 : Création + Provisionnement VPS + Script
  const handleStartOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = formName.trim();
    if (trimmedName.length < 2) {
      setErrorMessage('Veuillez indiquer un nom d’au moins 2 caractères pour le routeur.');
      return;
    }

    setErrorMessage(null);
    setSubmitting(true);
    setStep(2);

    try {
      const res = await routerOnboardingService.startOnboarding({
        name: trimmedName,
        zoneIds: formZoneIds,
        rosVersion: formRosVersion,
        model: formModel.trim() || null,
        notes: formNotes.trim() || null,
      });

      setActiveRouter(res.router);
      setSession(res.session);
      setScripts(res.scripts);
      onRouterChanged?.();
      if (res.scripts?.rollbackScript) {
        setRollbackScript(res.scripts.rollbackScript);
      }

      if (res.session.status === 'script_ready' && res.scripts) {
        setStep(3);
      } else {
        setErrorMessage(
          res.session.lastError ||
            'La préparation de la passerelle sécurisée n’a pas pu aboutir. Vous pouvez réessayer.'
        );
        setStep(2);
      }
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Impossible de démarrer la préparation du routeur.'
      );
      setStep(1);
    } finally {
      setSubmitting(false);
    }
  };

  // Relancer la préparation ou régénérer un nouveau script (changement ROS ou renouvellement jeton)
  const handleRetryOrRegenerate = async (rosOverride?: 'auto' | 'v6' | 'v7') => {
    if (!activeRouter) return;
    stopPolling();
    setErrorMessage(null);
    setRegenerating(true);

    try {
      const targetRos = rosOverride || formRosVersion;
      const res = await routerOnboardingService.retryOnboarding(activeRouter.id, {
        rosVersion: targetRos,
      });
      setActiveRouter(res.router);
      setSession(res.session);
      setScripts(res.scripts);
      onRouterChanged?.();
      setFormRosVersion(targetRos);
      if (res.scripts?.rollbackScript) {
        setRollbackScript(res.scripts.rollbackScript);
      }

      if (res.session.status === 'script_ready' && res.scripts) {
        setStep(3);
      } else {
        setErrorMessage(res.session.lastError || 'La préparation a de nouveau échoué.');
        setStep(2);
      }
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Impossible de régénérer le script d’installation.'
      );
    } finally {
      setRegenerating(false);
    }
  };

  const handleLaunchConnectionCheck = async () => {
    if (!activeRouter) return;
    setStep(4);
    setAutoPolling(true);
    await runRealCheck(activeRouter.id);
  };

  const handleCopy = async (text: string, target: 'script' | 'rollback') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTarget(target);
      window.setTimeout(() => {
        setCopiedTarget((prev) => (prev === target ? null : prev));
      }, 2200);
    } catch {
      // Fallback silencieux si clipboard refusé
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand('copy');
        setCopiedTarget(target);
        window.setTimeout(() => {
          setCopiedTarget((prev) => (prev === target ? null : prev));
        }, 2200);
      } finally {
        document.body.removeChild(textarea);
      }
    }
  };

  const stepRecordsByKey = useMemo(() => {
    const map = new Map<OnboardingStepKey, OnboardingStepRecord>();
    (session?.steps || []).forEach((rec) => map.set(rec.key, rec));
    return map;
  }, [session?.steps]);

  const getStepRecord = (key: OnboardingStepKey): OnboardingStepRecord => {
    const existing = stepRecordsByKey.get(key);
    if (existing) {
      return {
        ...existing,
        label: FRIENDLY_STEP_LABELS[key] || existing.label,
      };
    }
    return {
      key,
      label: FRIENDLY_STEP_LABELS[key],
      phase: PREPARATION_STEP_KEYS.includes(key)
        ? 'preparation'
        : CONNECTION_STEP_KEYS.includes(key)
          ? 'connection'
          : 'configuration',
      status: submitting && key === 'vps_provisioned' ? 'running' : 'pending',
      detail: null,
      error: null,
      manualActionRequired: null,
      updatedAt: null,
    };
  };

  const displayedScriptText = useMemo(() => {
    if (!scripts) return '';
    return scriptMode === 'quick' ? scripts.quickFetchCommand : scripts.fullScript;
  }, [scripts, scriptMode]);

  const toggleZone = (zoneId: string) => {
    setFormZoneIds((prev) =>
      prev.includes(zoneId) ? prev.filter((id) => id !== zoneId) : [...prev, zoneId]
    );
  };

  const handleCloseModal = () => {
    stopPolling();
    onClose();
  };

  const canNavigateToStep = (target: WizardStep): boolean => {
    if (target === step) return true;
    if (!session) return target === 1;
    if (target === 6) return session.status === 'operational';
    if (target === 5) return Boolean(session.credentialsRotatedAt) || session.status === 'operational';
    if (target === 4) return Boolean(session.vpsProvisionedAt);
    if (target === 3) return Boolean(session.vpsProvisionedAt) && !session.credentialsRotatedAt;
    if (target === 2) return true;
    return false;
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleCloseModal}
      size="xl"
      closeOnBackdrop={step === 1 || step === 6}
      title={
        step === 6
          ? 'Installation terminée'
          : resumeRouter
            ? `Installation de ${resumeRouter.name}`
            : 'Connecter un routeur MikroTik'
      }
      description={
        step === 6
          ? 'Votre équipement est désormais relié à Mikxalink et prêt à fonctionner.'
          : 'Assistant d’intégration automatique — aucune configuration VPN ou certificat manuel requis.'
      }
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-3">
          <div>
            {step === 1 && onOpenManualModal && (
              <button
                type="button"
                onClick={() => {
                  handleCloseModal();
                  onOpenManualModal();
                }}
                className="text-xs font-medium text-[#6B7280] hover:text-[#171717] transition-colors cursor-pointer"
              >
                Passer en ajout manuel avancé
              </button>
            )}
            {step === 3 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                pill
                onClick={() => handleRetryOrRegenerate()}
                disabled={regenerating}
              >
                <RotateCw className={`h-3.5 w-3.5 ${regenerating ? 'animate-spin' : ''}`} />
                <span>{regenerating ? 'Régénération...' : 'Régénérer le script'}</span>
              </Button>
            )}
            {step === 4 && !session?.credentialsRotatedAt && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                pill
                onClick={() => {
                  stopPolling();
                  if (scripts) {
                    setStep(3);
                  } else {
                    handleRetryOrRegenerate();
                  }
                }}
                disabled={regenerating}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>{scripts ? 'Revenir au script' : 'Générer un nouveau script'}</span>
              </Button>
            )}
            {step === 6 && activeRouter && (
              <span className="text-xs text-[#6B7280]">
                Identifiant Mikxalink :{' '}
                <span className="font-mono font-semibold text-[#171717]">{activeRouter.id}</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {step !== 6 && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                pill
                onClick={handleCloseModal}
              >
                Fermer
              </Button>
            )}

            {step === 1 && (
              <Button
                type="submit"
                form="miksalink-onboarding-step1-form"
                variant="primary"
                size="sm"
                pill
                disabled={submitting || formName.trim().length < 2}
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Préparation...</span>
                  </>
                ) : (
                  <>
                    <span>Lancer la préparation</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </>
                )}
              </Button>
            )}

            {step === 2 && session?.status === 'failed' && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                pill
                onClick={() => handleRetryOrRegenerate()}
                disabled={regenerating}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${regenerating ? 'animate-spin' : ''}`} />
                <span>{regenerating ? 'Nouvelle tentative...' : 'Réessayer la préparation'}</span>
              </Button>
            )}

            {step === 3 && scripts && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                pill
                onClick={handleLaunchConnectionCheck}
              >
                <span>J&apos;ai exécuté le script — Vérifier la connexion</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            )}

            {(step === 4 || step === 5) && activeRouter && (
              <>
                {session?.status === 'expired' && !session.credentialsRotatedAt && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    pill
                    onClick={() => handleRetryOrRegenerate()}
                    disabled={regenerating}
                  >
                    <RotateCw className={`h-3.5 w-3.5 ${regenerating ? 'animate-spin' : ''}`} />
                    <span>Nouveau script</span>
                  </Button>
                )}
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  pill
                  onClick={() => {
                    if (step === 4 && session?.status !== 'expired') {
                      setAutoPolling(true);
                    }
                    runRealCheck(activeRouter.id);
                  }}
                  disabled={checking}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
                  <span>
                    {checking
                      ? 'Vérification...'
                      : step === 5
                        ? 'Relancer la configuration'
                        : 'Vérifier maintenant'}
                  </span>
                </Button>
              </>
            )}

            {step === 6 && (
              <Button type="button" variant="primary" size="sm" pill onClick={handleCloseModal}>
                Terminer
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Barre de progression 6 étapes */}
        <nav aria-label="Étapes d'installation" className="grid grid-cols-3 sm:grid-cols-6 gap-2">
          {WIZARD_STEPS.map((item) => {
            const isActive = step === item.step;
            const isPast =
              item.step < step || (session?.status === 'operational' && item.step <= 6);
            const clickable = canNavigateToStep(item.step);
            return (
              <button
                key={item.step}
                type="button"
                disabled={!clickable}
                onClick={() => {
                  if (!clickable) return;
                  if (item.step !== 4) stopPolling();
                  setStep(item.step);
                }}
                className={`flex items-center gap-2 rounded-2xl border px-2.5 py-2 text-left transition-all ${
                  isActive
                    ? 'border-[#171717] bg-[#171717] text-white shadow-sm'
                    : isPast
                      ? 'border-emerald-200 bg-[#ECFDF3]/80 text-[#15803D] hover:bg-[#ECFDF3]'
                      : 'border-[#ECEEF2] bg-[#F8F9FB] text-[#9CA3AF]'
                } ${clickable ? 'cursor-pointer' : 'cursor-default'}`}
              >
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                    isActive
                      ? 'bg-[#F07824] text-white'
                      : isPast
                        ? 'bg-[#15803D] text-white'
                        : 'bg-white text-[#9CA3AF] border border-[#E5E7EB]'
                  }`}
                >
                  {isPast && !isActive ? <Check className="h-3 w-3" /> : item.step}
                </span>
                <span className="text-[11.5px] font-semibold truncate">{item.shortLabel}</span>
              </button>
            );
          })}
        </nav>

        {/* Bandeau d'erreur réel (jamais masqué) */}
        {errorMessage && (
          <div className="rounded-[16px] border border-rose-200 bg-rose-50/90 p-3.5 text-xs text-rose-900 flex items-start gap-2.5">
            <XCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5 min-w-0">
              <p className="font-semibold">Action requise</p>
              <p className="leading-relaxed text-rose-800 break-words">{errorMessage}</p>
            </div>
          </div>
        )}

        {/* ================================================================ */}
        {/* ÉTAPE 1 — INFORMATIONS DU ROUTEUR                                */}
        {/* ================================================================ */}
        {step === 1 && (
          <form
            id="miksalink-onboarding-step1-form"
            onSubmit={handleStartOnboarding}
            className="space-y-5"
          >
            <div className="rounded-[18px] border border-[#ECEEF2] bg-[#F8F9FB] p-4 flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FFF4EB] text-[#F07824] border border-[#FBC9A2]">
                <ShieldCheck className="h-4.5 w-4.5" />
              </div>
              <div className="text-xs text-[#52525B] space-y-1">
                <p className="font-semibold text-[#171717]">
                  Connexion sortante sécurisée sans exposition de votre routeur
                </p>
                <p className="leading-relaxed">
                  Vous n&apos;avez pas besoin de communiquer votre mot de passe administrateur ni votre adresse IP locale. Mikxalink génère un script personnalisé prêt à coller dans Winbox en préservant votre accès local et votre connexion Internet existante.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Nom du routeur <span className="text-[#F07824]">*</span>
                </label>
                <Input
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="Ex: THIBDEV ou MikroTik-Agence-Centre"
                  maxLength={100}
                  required
                  data-testid="onboarding-router-name-input"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Version RouterOS (si connue)
                </label>
                <select
                  value={formRosVersion}
                  onChange={(e) => setFormRosVersion(e.target.value as 'auto' | 'v6' | 'v7')}
                  data-testid="onboarding-ros-version-select"
                  className="w-full h-11 px-3.5 rounded-xl border border-[#E5E7EB] text-xs font-medium text-[#171717] bg-white focus:outline-none focus:ring-2 focus:ring-[#F07824]/25 focus:border-[#F07824]"
                >
                  <option value="auto">Détection automatique (Recommandé — v6 &amp; v7)</option>
                  <option value="v7">RouterOS v7</option>
                  <option value="v6">RouterOS v6 (ex: 6.49.6)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                  Modèle MikroTik (facultatif)
                </label>
                <Input
                  value={formModel}
                  onChange={(e) => setFormModel(e.target.value)}
                  placeholder="Ex: hEX RB750Gr3, hAP ac2, RB4011"
                  maxLength={64}
                  data-testid="onboarding-router-model-input"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-semibold text-[#171717]">
                  Zone Wi-Fi ou établissement associé
                </label>
                <span className="text-[11px] text-[#6B7280]">
                  {formZoneIds.length > 0
                    ? `${formZoneIds.length} sélectionnée(s)`
                    : 'Facultatif — modifiable plus tard'}
                </span>
              </div>
              {zones.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#D1D5DB] bg-[#FAFAFB] px-4 py-3 text-xs text-[#6B7280]">
                  Aucune zone Wi-Fi n&apos;est encore créée. Vous pourrez rattacher ce routeur à une zone dès qu&apos;elle sera configurée.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto pr-1">
                  {zones.map((zone) => {
                    const selected = formZoneIds.includes(zone.id);
                    return (
                      <button
                        key={zone.id}
                        type="button"
                        onClick={() => toggleZone(zone.id)}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left text-xs transition-all cursor-pointer ${
                          selected
                            ? 'border-[#F07824] bg-[#FFF4EB] text-[#171717]'
                            : 'border-[#E8EAED] bg-white text-[#52525B] hover:border-[#D1D5DB]'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Wifi
                            className={`h-3.5 w-3.5 shrink-0 ${
                              selected ? 'text-[#F07824]' : 'text-[#9CA3AF]'
                            }`}
                          />
                          <span className="font-semibold truncate">{zone.name}</span>
                        </span>
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                            selected
                              ? 'border-[#F07824] bg-[#F07824] text-white'
                              : 'border-[#D1D5DB] bg-white'
                          }`}
                        >
                          {selected && <Check className="h-2.5 w-2.5" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </form>
        )}

        {/* ================================================================ */}
        {/* ÉTAPE 2 — PRÉPARATION                                            */}
        {/* ================================================================ */}
        {step === 2 && (
          <div className="space-y-4">
            <div className="rounded-[20px] border border-[#E8EAED] bg-white p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#FFF4EB] text-[#F07824]">
                    {submitting || regenerating ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : session?.status === 'failed' ? (
                      <AlertTriangle className="h-5 w-5 text-rose-600" />
                    ) : (
                      <ShieldCheck className="h-5 w-5" />
                    )}
                  </div>
                  <div>
                    <h3 className="font-display text-sm font-bold text-[#171717]">
                      {submitting || regenerating
                        ? 'Préparation de votre liaison sécurisée...'
                        : session?.status === 'failed'
                          ? 'La préparation nécessite une nouvelle tentative'
                          : 'Préparation terminée'}
                    </h3>
                    <p className="text-xs text-[#6B7280]">
                      Allocation de l&apos;identité dédiée, configuration de la passerelle et génération du script.
                    </p>
                  </div>
                </div>
                {session?.vpnIp && (
                  <Badge variant="outline" size="sm">
                    {session.vpnIp}
                  </Badge>
                )}
              </div>

              <div className="divide-y divide-[#F1F2F4] border border-[#ECEEF2] rounded-2xl overflow-hidden">
                {PREPARATION_STEP_KEYS.map((key) => {
                  const rec = getStepRecord(key);
                  return (
                    <div key={key} className="p-3.5 flex items-start gap-3 bg-white">
                      <StepStatusIcon status={rec.status} />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-[#171717]">{rec.label}</p>
                        {rec.detail && (
                          <p className="text-[11.5px] text-[#6B7280] mt-0.5">{rec.detail}</p>
                        )}
                        {rec.error && (
                          <p className="text-[11.5px] text-rose-700 mt-1 font-medium">{rec.error}</p>
                        )}
                        {rec.manualActionRequired && (
                          <p className="text-[11.5px] text-[#92400E] bg-[#FFF9E8] border border-[#FDE097] rounded-xl px-2.5 py-1.5 mt-2">
                            {rec.manualActionRequired}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* ================================================================ */}
        {/* ÉTAPE 3 — INSTALLATION DANS WINBOX                               */}
        {/* ================================================================ */}
        {step === 3 && (
          <div className="space-y-4">
            {/* Guide visuel 3 étapes Winbox */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {[
                {
                  num: '1',
                  title: 'Ouvrez Winbox',
                  desc: 'Connectez-vous localement à votre routeur MikroTik comme d’habitude.',
                },
                {
                  num: '2',
                  title: 'Ouvrez New Terminal',
                  desc: 'Dans le menu latéral gauche de Winbox, cliquez sur « New Terminal ».',
                },
                {
                  num: '3',
                  title: 'Collez et validez',
                  desc: 'Collez le script ci-dessous (clic droit → Paste) puis appuyez sur Entrée.',
                },
              ].map((card) => (
                <div
                  key={card.num}
                  className="rounded-[16px] border border-[#ECEEF2] bg-[#F8F9FB] p-3.5 flex items-start gap-2.5"
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#171717] text-white text-xs font-bold">
                    {card.num}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#171717]">{card.title}</p>
                    <p className="text-[11px] text-[#6B7280] leading-relaxed mt-0.5">{card.desc}</p>
                  </div>
                </div>
              ))}
            </div>

            {!scripts ? (
              <div className="rounded-[18px] border border-[#FDE097] bg-[#FFF9E8] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 text-xs text-[#8A5B00]">
                  <KeyRound className="h-4.5 w-4.5 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      Pour votre sécurité, le script provisoire n&apos;est jamais stocké en clair.
                    </p>
                    <p className="mt-0.5 opacity-90">
                      Cliquez sur « Régénérer le script » pour obtenir un nouveau script prêt à coller dans Winbox.
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  pill
                  onClick={() => handleRetryOrRegenerate()}
                  disabled={regenerating}
                >
                  <RotateCw className={`h-3.5 w-3.5 ${regenerating ? 'animate-spin' : ''}`} />
                  <span>Générer le script</span>
                </Button>
              </div>
            ) : (
              <>
                {/* Barre d'outils script : format + version ROS + expiration */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center rounded-full border border-[#E8EAED] bg-[#F5F6F8] p-1 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => setScriptMode('full')}
                      className={`px-3 py-1 rounded-full transition-all cursor-pointer ${
                        scriptMode === 'full'
                          ? 'bg-[#171717] text-white shadow-xs'
                          : 'text-[#52525B] hover:text-[#171717]'
                      }`}
                    >
                      Script complet (Recommandé)
                    </button>
                    <button
                      type="button"
                      onClick={() => setScriptMode('quick')}
                      className={`px-3 py-1 rounded-full transition-all cursor-pointer ${
                        scriptMode === 'quick'
                          ? 'bg-[#171717] text-white shadow-xs'
                          : 'text-[#52525B] hover:text-[#171717]'
                      }`}
                    >
                      Commande rapide
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Version RouterOS du script"
                      value={formRosVersion}
                      disabled={regenerating}
                      onChange={(e) => {
                        const nextRos = e.target.value as 'auto' | 'v6' | 'v7';
                        handleRetryOrRegenerate(nextRos);
                      }}
                      className="h-8 px-2.5 rounded-full border border-[#E5E7EB] bg-white text-[11.5px] font-semibold text-[#171717] focus:outline-none focus:border-[#F07824]"
                    >
                      <option value="auto">Auto (v6 &amp; v7)</option>
                      <option value="v6">RouterOS v6 (6.49.6)</option>
                      <option value="v7">RouterOS v7</option>
                    </select>

                    {remainingMin !== null && (
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold border ${
                          remainingMin <= 3
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-[#FFF4EB] text-[#C25912] border-[#FBC9A2]'
                        }`}
                      >
                        <Clock className="h-3 w-3" />
                        {remainingMin > 0
                          ? `Valide ${remainingMin} min`
                          : 'Expiré — régénérez le script'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Bloc de code sombre avec bouton Copier */}
                <div className="rounded-[18px] overflow-hidden border border-[#262626] bg-[#141416] text-zinc-100 shadow-sm">
                  <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-[#1D1D20] border-b border-white/10">
                    <div className="flex items-center gap-2 text-[11.5px] text-zinc-300 font-medium">
                      <Sliders className="h-3.5 w-3.5 text-[#F07824]" />
                      <span>
                        {scriptMode === 'quick'
                          ? 'Winbox → New Terminal (commande courte)'
                          : `Script RouterOS personnalisé — ${session?.routerName || formName}`}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(displayedScriptText, 'script')}
                      data-testid="copy-onboarding-script-btn"
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#F07824] hover:bg-[#DC6514] text-white px-3 py-1 text-[11.5px] font-semibold transition-colors cursor-pointer"
                    >
                      {copiedTarget === 'script' ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          <span>Copié</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copier le script</span>
                        </>
                      )}
                    </button>
                  </div>
                  <pre
                    data-testid="onboarding-script-preview"
                    className="p-4 text-[11.5px] leading-relaxed font-mono text-zinc-100 overflow-x-auto max-h-64 overflow-y-auto whitespace-pre select-all"
                  >
                    {displayedScriptText}
                  </pre>
                </div>

                {/* Précautions avant exécution */}
                <div className="rounded-[16px] border border-[#ECEEF2] bg-[#F8F9FB] p-3.5 space-y-2">
                  <p className="text-[11.5px] font-bold text-[#171717] flex items-center gap-1.5">
                    <Info className="h-3.5 w-3.5 text-[#F07824]" />
                    Précautions &amp; garanties avant exécution
                  </p>
                  <ul className="space-y-1 text-[11.5px] text-[#52525B]">
                    {scripts.precautions.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-[#F07824] shrink-0" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Accordéon script de retour arrière */}
                {(rollbackScript || scripts.rollbackScript) && (
                  <div className="rounded-[16px] border border-[#ECEEF2] bg-white overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowRollback((prev) => !prev)}
                      className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-semibold text-[#52525B] hover:text-[#171717] hover:bg-[#FAFAFB] transition-colors cursor-pointer"
                    >
                      <span>Script de désinstallation / retour arrière (ressources Mikxalink uniquement)</span>
                      {showRollback ? (
                        <ChevronUp className="h-4 w-4" />
                      ) : (
                        <ChevronDown className="h-4 w-4" />
                      )}
                    </button>
                    {showRollback && (
                      <div className="border-t border-[#ECEEF2] bg-[#141416] p-3.5 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] text-zinc-400">
                            Supprime uniquement les éléments créés par Mikxalink sans toucher à votre réseau local.
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopy(rollbackScript || scripts.rollbackScript, 'rollback')
                            }
                            className="inline-flex items-center gap-1 rounded-full bg-white/10 hover:bg-white/20 text-white px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                          >
                            {copiedTarget === 'rollback' ? (
                              <>
                                <Check className="h-3 w-3" />
                                <span>Copié</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                <span>Copier</span>
                              </>
                            )}
                          </button>
                        </div>
                        <pre className="text-[11px] font-mono text-zinc-200 overflow-x-auto max-h-40 overflow-y-auto whitespace-pre">
                          {rollbackScript || scripts.rollbackScript}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ================================================================ */}
        {/* ÉTAPE 4 — CONNEXION ET VÉRIFICATIONS RÉELLES                     */}
        {/* ================================================================ */}
        {step === 4 && (
          <div className="space-y-4">
            <div className="rounded-[18px] border border-[#ECEEF2] bg-[#F8F9FB] p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-white border border-[#E8EAED] text-[#F07824]">
                  {checking || autoPolling ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : session?.status === 'failed' || session?.status === 'expired' ? (
                    <AlertTriangle className="h-5 w-5 text-rose-600" />
                  ) : (
                    <Router className="h-5 w-5" />
                  )}
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold text-[#171717]">
                    {checking
                      ? 'Vérification en direct de votre routeur...'
                      : autoPolling
                        ? 'En attente de détection automatique...'
                        : session?.status === 'failed'
                          ? 'Connexion interrompue — vérifiez l’étape signalée'
                          : session?.status === 'expired'
                            ? 'Le script temporaire a expiré'
                            : 'Vérification de la liaison'}
                  </h3>
                  <p className="text-xs text-[#6B7280]">
                    Chaque étape ci-dessous reflète un contrôle réel effectué par Mikxalink.
                  </p>
                </div>
              </div>
              {autoPolling && (
                <Badge variant="warning" dot size="sm">
                  Contrôle automatique actif
                </Badge>
              )}
            </div>

            <div className="divide-y divide-[#F1F2F4] border border-[#ECEEF2] rounded-[20px] overflow-hidden bg-white">
              {CONNECTION_STEP_KEYS.map((key) => {
                const rec = getStepRecord(key);
                return (
                  <div key={key} className="p-3.5 flex items-start gap-3">
                    <StepStatusIcon status={rec.status} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-[#171717]">{rec.label}</p>
                        {rec.status === 'completed' && (
                          <span className="text-[10.5px] font-semibold text-[#15803D]">Validé</span>
                        )}
                        {rec.status === 'running' && (
                          <span className="text-[10.5px] font-semibold text-[#F07824]">
                            En attente...
                          </span>
                        )}
                      </div>
                      {rec.detail && (
                        <p className="text-[11.5px] text-[#6B7280] mt-0.5">{rec.detail}</p>
                      )}
                      {rec.error && (
                        <p className="text-[11.5px] text-rose-700 mt-1 font-medium">{rec.error}</p>
                      )}
                      {rec.manualActionRequired && (
                        <p className="text-[11.5px] text-[#92400E] bg-[#FFF9E8] border border-[#FDE097] rounded-xl px-2.5 py-1.5 mt-2">
                          {rec.manualActionRequired}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ================================================================ */}
        {/* ÉTAPE 5 — CONFIGURATION AUTOMATIQUE                              */}
        {/* ================================================================ */}
        {step === 5 && (
          <div className="space-y-4">
            <div className="rounded-[18px] border border-[#ECEEF2] bg-[#F8F9FB] p-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#FFF4EB] text-[#F07824]">
                  {checking ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <ShieldCheck className="h-5 w-5" />
                  )}
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold text-[#171717]">
                    Configuration automatique du routeur
                  </h3>
                  <p className="text-xs text-[#6B7280]">
                    Mikxalink vérifie RouterOS, le Hotspot, vos profils et les autorisations MoneyFusion sans altérer vos interfaces réseau existantes.
                  </p>
                </div>
              </div>
              {session?.detectedInfo.rawVersion && (
                <Badge variant="outline" size="sm">
                  ROS {session.detectedInfo.rawVersion}
                </Badge>
              )}
            </div>

            <div className="divide-y divide-[#F1F2F4] border border-[#ECEEF2] rounded-[20px] overflow-hidden bg-white">
              {CONFIGURATION_STEP_KEYS.map((key) => {
                const rec = getStepRecord(key);
                return (
                  <div key={key} className="p-3.5 flex items-start gap-3">
                    <StepStatusIcon status={rec.status} />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#171717]">{rec.label}</p>
                      {rec.detail && (
                        <p className="text-[11.5px] text-[#6B7280] mt-0.5">{rec.detail}</p>
                      )}
                      {rec.error && (
                        <p className="text-[11.5px] text-rose-700 mt-1 font-medium">{rec.error}</p>
                      )}
                      {rec.manualActionRequired && (
                        <p className="text-[11.5px] text-[#92400E] bg-[#FFF9E8] border border-[#FDE097] rounded-xl px-2.5 py-1.5 mt-2">
                          {rec.manualActionRequired}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {session && session.manualNotices.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-bold text-[#171717]">
                  Éléments nécessitant une action manuelle dans Winbox
                </p>
                {session.manualNotices.map((notice) => (
                  <div
                    key={notice.code}
                    className="rounded-[16px] border border-[#FDE097] bg-[#FFF9E8] p-3.5 text-xs text-[#8A5B00] flex items-start gap-2.5"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">{notice.title}</p>
                      <p className="mt-0.5 leading-relaxed opacity-90">{notice.description}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ================================================================ */}
        {/* ÉTAPE 6 — TERMINÉ                                                */}
        {/* ================================================================ */}
        {step === 6 && session && activeRouter && (
          <div className="space-y-5">
            <div className="rounded-[22px] border border-emerald-200 bg-[#ECFDF3]/85 p-5 flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#15803D] text-white shadow-sm">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div className="space-y-1">
                <h3 className="font-display text-lg font-bold text-emerald-950">
                  Votre routeur est connecté à Mikxalink.
                </h3>
                <p className="text-xs text-emerald-900/90 leading-relaxed">
                  Les identifiants temporaires ont été automatiquement remplacés par des clés sécurisées uniques, et la configuration autorisée a été vérifiée en direct.
                </p>
              </div>
            </div>

            {/* Synthèse réelle de l'équipement */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-[16px] border border-[#ECEEF2] bg-[#F8F9FB] p-3.5">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#6B7280] block">
                  Identité MikroTik
                </span>
                <span className="font-display text-sm font-bold text-[#171717] mt-0.5 block truncate">
                  {session.detectedInfo.identity || activeRouter.name}
                </span>
              </div>
              <div className="rounded-[16px] border border-[#ECEEF2] bg-[#F8F9FB] p-3.5">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#6B7280] block">
                  RouterOS
                </span>
                <span className="font-display text-sm font-bold text-[#171717] mt-0.5 block truncate">
                  {session.detectedInfo.rawVersion || activeRouter.rosVersion.toUpperCase()}
                </span>
              </div>
              <div className="rounded-[16px] border border-[#ECEEF2] bg-[#F8F9FB] p-3.5">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#6B7280] block">
                  Serveur Hotspot
                </span>
                <span
                  className={`font-display text-sm font-bold mt-0.5 block truncate ${
                    session.detectedInfo.hotspotActive ? 'text-[#15803D]' : 'text-[#B45309]'
                  }`}
                >
                  {session.detectedInfo.hotspotActive
                    ? session.detectedInfo.hotspotServerName || 'Actif'
                    : 'À activer'}
                </span>
              </div>
              <div className="rounded-[16px] border border-[#ECEEF2] bg-[#F8F9FB] p-3.5">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#6B7280] block">
                  Walled Garden
                </span>
                <span className="font-display text-sm font-bold text-[#171717] mt-0.5 block truncate">
                  {session.detectedInfo.walledGardenRulesCount} règle(s) vérifiée(s)
                </span>
              </div>
            </div>

            {session.manualNotices.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-bold text-[#171717]">
                  Actions complémentaires recommandées
                </p>
                {session.manualNotices.map((notice) => (
                  <div
                    key={notice.code}
                    className="rounded-[16px] border border-[#FDE097] bg-[#FFF9E8] p-3.5 text-xs text-[#8A5B00] flex items-start gap-2.5"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">{notice.title}</p>
                      <p className="mt-0.5 leading-relaxed opacity-90">{notice.description}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Liens directs de gestion */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <Link
                to={`/admin/routers/${activeRouter.id}/monitor`}
                onClick={handleCloseModal}
                className="flex items-center justify-center gap-2 rounded-2xl bg-[#171717] hover:bg-[#27272A] text-white px-4 py-3 text-xs font-semibold transition-colors"
              >
                <Activity className="h-4 w-4 text-[#FFC247]" />
                <span>Ouvrir la supervision</span>
              </Link>
              <Link
                to={`/admin/online-tickets/${activeRouter.id}`}
                onClick={handleCloseModal}
                className="flex items-center justify-center gap-2 rounded-2xl border border-[#E8EAED] bg-white hover:bg-[#F8F9FB] text-[#171717] px-4 py-3 text-xs font-semibold transition-colors"
              >
                <Ticket className="h-4 w-4 text-[#F07824]" />
                <span>Tickets en ligne</span>
              </Link>
              <Link
                to={`/admin/walled-garden/${activeRouter.id}`}
                onClick={handleCloseModal}
                className="flex items-center justify-center gap-2 rounded-2xl border border-[#E8EAED] bg-white hover:bg-[#F8F9FB] text-[#171717] px-4 py-3 text-xs font-semibold transition-colors"
              >
                <ShieldCheck className="h-4 w-4 text-[#15803D]" />
                <span>Gérer le Walled Garden</span>
              </Link>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

export default RouterOnboardingWizardModal;
