import React, { useState, useEffect, useRef } from 'react';
import {
  Save,
  Undo2,
  Palette,
  CheckCircle2,
  ShieldCheck,
  Download,
  Upload,
  History,
  AlertTriangle,
  Loader2,
  X,
  XCircle,
} from 'lucide-react';
import { useAuthUser } from '@/hooks/useAuthUser';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import {
  captivePortalService,
  type CaptivePortalRouterSummary,
  type HotspotPortalBackupItem,
} from '@/services/captivePortalService';
import {
  captivePortalEditorService,
  HotspotPortalDraftEntity,
  VisualPortalConfig,
  CaptivePortalPublicationSummaryDto,
  CaptivePortalPublishPreflightDto,
  HotspotPortalPublicationEntity,
  type PortalOperationProgressDto,
} from '@/services/captivePortalEditorService';

import { PortalStudioWorkspace } from '@/components/captive-portal/studio/PortalStudioWorkspace';

const LAST_ROUTER_STORAGE_KEY = 'mikxalink.captivePortal.lastRouterId';

const PUBLISH_PHASES: Array<{ key: PortalOperationProgressDto['phase']; label: string }> = [
  { key: 'connexion', label: 'Connexion au routeur' },
  { key: 'sauvegarde', label: 'Sauvegarde du portail actuel' },
  { key: 'envoi', label: 'Envoi des fichiers modifiés' },
  { key: 'verification', label: 'Vérification sur le routeur' },
  { key: 'suppression', label: 'Suppression des fichiers retirés' },
  { key: 'finalisation', label: 'Finalisation' },
];
/** Étapes d'une restauration : pas de suppression de fichiers retirés. */
const RESTORE_PHASES = PUBLISH_PHASES.filter((p) => p.key !== 'suppression');

/**
 * Option de publication : supprimer aussi du routeur les fichiers retirés du brouillon.
 * Décochée par défaut ; la liste exacte est visible avant de confirmer, regroupée par dossier.
 */
function RemovableFilesOption({
  files,
  checked,
  onChange,
  disabled,
}: {
  files: Array<{ relativePath: string; fullRouterPath: string; sizeBytes: number }>;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const totalKb = files.reduce((a, f) => a + f.sizeBytes, 0) / 1024;
  const groups = new Map<string, { count: number; bytes: number }>();
  for (const f of files) {
    const slash = f.relativePath.indexOf('/');
    const key = slash === -1 ? '(racine du portail)' : f.relativePath.slice(0, slash) + '/';
    const g = groups.get(key) ?? { count: 0, bytes: 0 };
    g.count++;
    g.bytes += f.sizeBytes;
    groups.set(key, g);
  }
  return (
    <div className="p-3.5 rounded-[16px] bg-[#F7F8FA] border border-[#E8EAED] space-y-2">
      <label className="flex items-start gap-2.5 cursor-pointer">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          disabled={disabled}
          className="mt-0.5 rounded accent-[#F07824] h-3.5 w-3.5"
        />
        <span className="text-[#171717] leading-relaxed">
          <strong>Supprimer aussi du routeur les fichiers retirés du brouillon</strong> ({files.length} fichier(s),{' '}
          {totalKb >= 1024 ? `${(totalKb / 1024).toFixed(1)} Mo` : `${totalKb.toFixed(1)} Ko`}).
          <span className="block text-[11px] text-[#6B7280] mt-0.5">
            Ils ne servent plus au portail mais restent sur le routeur et ralentissent chaque sauvegarde. Ils seront gardés
            dans la sauvegarde faite juste avant : « Restaurer » les remet si besoin. Les fichiers ajoutés sur le routeur par
            quelqu’un d’autre ne sont jamais touchés.
          </span>
        </span>
      </label>
      <div className="pl-6 space-y-1 text-[11px]">
        {[...groups.entries()].map(([dir, g]) => (
          <div key={dir} className="flex justify-between gap-3 font-mono text-[#374151]">
            <span className="truncate">{dir}</span>
            <span className="shrink-0 text-[#6B7280]">
              {g.count} fichier(s) · {(g.bytes / 1024).toFixed(1)} Ko
            </span>
          </div>
        ))}
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="text-[#C2550E] font-semibold hover:underline"
        >
          {open ? 'Masquer la liste' : 'Voir la liste des fichiers'}
        </button>
        {open && (
          <div className="max-h-40 overflow-y-auto no-scrollbar border border-[#E8EAED] rounded-[12px] bg-white divide-y divide-[#F1F2F4]">
            {files.map((f) => (
              <div key={f.relativePath} className="flex justify-between gap-3 px-3 py-1.5 font-mono">
                <span className="truncate text-[#171717]">{f.fullRouterPath}</span>
                <span className="shrink-0 text-[#6B7280]">{(f.sizeBytes / 1024).toFixed(1)} Ko</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Avancement de la publication : étape en cours, fichier X sur Y, et rappel de ne pas fermer la page. */
function PublishProgressPanel({
  progress,
  phases = PUBLISH_PHASES,
}: {
  progress: PortalOperationProgressDto | null;
  phases?: typeof PUBLISH_PHASES;
}) {
  const PUBLISH_PHASES = phases;
  const phase = progress?.phase ?? 'connexion';
  if (phase === 'annulation') {
    return (
      <div className="p-4 rounded-[16px] bg-amber-50 border border-amber-200 text-amber-900 text-xs">
        Un problème est survenu : remise en place du portail d’avant sur le routeur…
      </div>
    );
  }
  const phaseIndex = PUBLISH_PHASES.findIndex((p) => p.key === phase);
  const hasCount = !!progress && progress.total > 0 && (phase === 'sauvegarde' || phase === 'envoi' || phase === 'verification' || phase === 'suppression');
  const pct = hasCount ? Math.min(100, Math.round((progress!.done / progress!.total) * 100)) : null;
  return (
    <div className="p-4 rounded-[18px] bg-[#F7F8FA] border border-[#E8EAED] text-xs space-y-3" aria-live="polite">
      <div className="flex items-center gap-2 font-semibold text-[#171717] text-[13px]">
        <Loader2 className="w-4 h-4 animate-spin text-[#F07824]" />
        <span>{PUBLISH_PHASES[Math.max(0, phaseIndex)].label}…</span>
      </div>
      <ol className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
        {PUBLISH_PHASES.map((p, i) => (
          <li
            key={p.key}
            className={
              i < phaseIndex ? 'text-[#15803D]' : i === phaseIndex ? 'text-[#171717] font-semibold' : 'text-[#9CA3AF]'
            }
          >
            {i < phaseIndex ? '✓ ' : ''}
            {p.label}
          </li>
        ))}
      </ol>
      {hasCount && (
        <div className="space-y-1.5">
          <div className="h-2 rounded-full bg-[#E8EAED] overflow-hidden">
            <div className="h-full bg-[#F07824] transition-all duration-500" style={{ width: `${pct}%` }} />
          </div>
          <div className="flex justify-between gap-3 text-[11px] text-[#6B7280]">
            <span className="truncate font-mono">{progress!.currentFile ?? ''}</span>
            <span className="shrink-0 tabular-nums">
              fichier {Math.min(progress!.done + 1, progress!.total)} sur {progress!.total}
            </span>
          </div>
        </div>
      )}
      {!!progress?.skippedUnchanged && (
        <p className="text-[11px] text-[#15803D]">
          {progress.skippedUnchanged} fichier(s) déjà identique(s) sur le routeur : pas besoin de les renvoyer.
        </p>
      )}
      <p className="text-[11px] text-[#6B7280]">
        Vous pouvez laisser cette fenêtre ouverte : la publication continue sur le serveur même si la liaison avec le routeur est lente.
      </p>
    </div>
  );
}

export function AdminCaptivePortalEditorPage(): React.JSX.Element {
  const { isAdmin } = useAuthUser();

  // 1. Routeurs & Sélection
  const [routers, setRouters] = useState<CaptivePortalRouterSummary[]>([]);
  const [selectedRouterId, setSelectedRouterId] = useState<string>('');
  const [selectedRouter, setSelectedRouter] = useState<CaptivePortalRouterSummary | null>(null);

  // 2. Brouillon & Configuration
  const [draft, setDraft] = useState<HotspotPortalDraftEntity | null>(null);
  const [, setVisualConfig] = useState<VisualPortalConfig | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);

  const pendingVisualPatchRef = useRef<{ routerId: string; patch: Partial<VisualPortalConfig> } | null>(null);
  const visualSaveTimerRef = useRef<number | null>(null);
  const visualSavePromiseRef = useRef<Promise<void>>(Promise.resolve());

  // 2b. Publication réelle & Restauration (Mission 05.24-B)
  const [publicationSummary, setPublicationSummary] =
    useState<CaptivePortalPublicationSummaryDto | null>(null);
  const [backups, setBackups] = useState<HotspotPortalBackupItem[]>([]);
  const [showPublishModal, setShowPublishModal] = useState<boolean>(false);
  const [isPreflightLoading, setIsPreflightLoading] = useState<boolean>(false);
  const [preflight, setPreflight] = useState<CaptivePortalPublishPreflightDto | null>(null);
  const [preflightError, setPreflightError] = useState<string | null>(null);
  const [publishConfirmedCheckbox, setPublishConfirmedCheckbox] = useState<boolean>(false);
  const [publishNotes, setPublishNotes] = useState<string>('');
  const [isPublishing, setIsPublishing] = useState<boolean>(false);
  const [removeDeletedFiles, setRemoveDeletedFiles] = useState<boolean>(false);
  const [publishProgress, setPublishProgress] = useState<PortalOperationProgressDto | null>(null);
  const [isRestoring, setIsRestoring] = useState<boolean>(false);

  // Pendant la publication : interroger l'avancement toutes les 2 s (lecture mémoire côté serveur, sans Firestore)
  useEffect(() => {
    if (!(isPublishing || isRestoring) || !selectedRouterId) {
      setPublishProgress(null);
      return;
    }
    let stopped = false;
    const tick = async () => {
      try {
        const p = await captivePortalEditorService.getPublishProgress(selectedRouterId);
        if (!stopped && p) setPublishProgress(p);
      } catch {
        // avancement indicatif seulement : on réessaiera au prochain tour
      }
    };
    void tick();
    const timer = window.setInterval(tick, 2000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [isPublishing, isRestoring, selectedRouterId]);
  const [publishResult, setPublishResult] = useState<HotspotPortalPublicationEntity | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);

  const [showHistoryModal, setShowHistoryModal] = useState<boolean>(false);
  const [restoreTargetBackup, setRestoreTargetBackup] =
    useState<HotspotPortalBackupItem | null>(null);
  const [restoreConfirmedCheckbox, setRestoreConfirmedCheckbox] = useState<boolean>(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  // 3. Modes & Onglets
  // Fichiers modifiés et non enregistrés (aperçu en direct, aucun contenu perdu en changeant de fichier)
  const [editedBuffers, setEditedBuffers] = useState<Record<string, string>>({});
  const editedBuffersRef = useRef<Record<string, string>>({});
  editedBuffersRef.current = editedBuffers;

  // 4. Éditeur de code
  const [newFileName, setNewFileName] = useState<string>('');
  const [showNewFileModal, setShowNewFileModal] = useState<boolean>(false);


  // Charger la liste des routeurs au montage
  useEffect(() => {
    async function loadRouters() {
      try {
        const list = await captivePortalService.listRouters();
        setRouters(list);
        if (list.length > 0 && !selectedRouterId) {
          // Rouvrir le dernier routeur choisi ; sinon un routeur en ligne plutôt qu'un routeur en maintenance
          let remembered: string | null = null;
          try {
            remembered = window.localStorage.getItem(LAST_ROUTER_STORAGE_KEY);
          } catch {
            remembered = null;
          }
          const initial =
            list.find((r) => r.id === remembered) || list.find((r) => r.status === 'online') || list[0];
          setSelectedRouterId(initial.id);
          setSelectedRouter(initial);
        }
      } catch (err: any) {
        setStatusMessage({
          text: err?.message || 'Erreur lors du chargement des routeurs MikroTik',
          type: 'error',
        });
      }
    }
    loadRouters();
  }, []);

  const selectedRouterIdRef = useRef<string>('');
  selectedRouterIdRef.current = selectedRouterId;

  const refreshPublicationMetadata = async (routerId: string) => {
    try {
      const [summary, backupsList] = await Promise.all([
        captivePortalEditorService.getPublicationStatus(routerId),
        captivePortalService.listRouterBackups(routerId),
      ]);
      // Réponse d'un routeur qu'on a quitté entre-temps : l'ignorer
      if (routerId !== selectedRouterIdRef.current) return;
      setPublicationSummary(summary);
      setBackups(backupsList);
    } catch {
      // Non bloquant
    }
  };

  // Charger ou initialiser le brouillon lors du changement de routeur
  useEffect(() => {
    if (!selectedRouterId) return;

    const current = routers.find((r) => r.id === selectedRouterId) || null;
    setSelectedRouter(current);

    // Une réponse arrivée après un changement de routeur ne doit rien afficher
    let stale = false;
    async function loadDraft() {
      setIsLoading(true);
      setStatusMessage(null);
      setDraft(null);
      try {
        const [d] = await Promise.all([
          captivePortalEditorService.getDraft(selectedRouterId),
          refreshPublicationMetadata(selectedRouterId),
        ]);
        if (stale) return;
        setDraft(d);
        setVisualConfig(d.visualConfig);
        setEditedBuffers({});
        if (d.warnings && d.warnings.length > 0) {
          setStatusMessage({
            text: d.warnings[0],
            type: 'info',
          });
        }
      } catch (err: any) {
        if (stale) return;
        setStatusMessage({
          text:
            err?.message ||
            'Impossible de charger le portail captif réel depuis le MikroTik. Vérifiez que le routeur est en ligne ou cliquez sur "Récupérer depuis le MikroTik".',
          type: 'error',
        });
        setDraft(null);
        setVisualConfig(null);
        await refreshPublicationMetadata(selectedRouterId);
      } finally {
        if (!stale) setIsLoading(false);
      }
    }

    loadDraft();
    return () => {
      stale = true;
    };
  }, [selectedRouterId, routers]);

  // Synchroniser le statut publication après modification locale du brouillon
  useEffect(() => {
    if (!selectedRouterId || !draft?.updatedAt) return;
    void refreshPublicationMetadata(selectedRouterId);
  }, [selectedRouterId, draft?.updatedAt, draft?.isDirty]);




  // Prévenir avant de quitter la page avec des fichiers non enregistrés
  useEffect(() => {
    if (Object.keys(editedBuffers).length === 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [editedBuffers]);

  useEffect(() => {
    return () => {
      if (visualSaveTimerRef.current !== null) {
        window.clearTimeout(visualSaveTimerRef.current);
        visualSaveTimerRef.current = null;
      }
      pendingVisualPatchRef.current = null;
    };
  }, [selectedRouterId]);

  const flushPendingVisualSave = async (): Promise<void> => {
    if (visualSaveTimerRef.current !== null) {
      window.clearTimeout(visualSaveTimerRef.current);
      visualSaveTimerRef.current = null;
    }

    const pending = pendingVisualPatchRef.current;
    if (pending) {
      pendingVisualPatchRef.current = null;
      const runSave = visualSavePromiseRef.current.then(async () => {
        try {
          const updated = await captivePortalEditorService.updateVisualConfig(
            pending.routerId,
            pending.patch
          );
          setDraft(updated);
          if (!pendingVisualPatchRef.current) {
            setVisualConfig(updated.visualConfig);
          }
          setStatusMessage({
            text:
              updated.warnings && updated.warnings.length > 0
                ? updated.warnings[0]
                : 'Aperçu et fichiers actualisés',
            type: 'info',
          });
        } catch (err: any) {
          setStatusMessage({
            text: err?.message || 'Erreur de mise à jour visuelle',
            type: 'error',
          });
        }
      });
      visualSavePromiseRef.current = runSave;
    }

    await visualSavePromiseRef.current;
  };



  // Créer un nouveau fichier dans le brouillon
  const handleCreateFile = async () => {
    if (!selectedRouterId || !newFileName.trim()) return;
    const trimmed = newFileName.trim();
    try {
      const updated = await captivePortalEditorService.createDraftFile(
        selectedRouterId,
        trimmed,
        '/* Nouveau fichier créé dans MIKXALINK */\n'
      );
      setDraft(updated);
      setShowNewFileModal(false);
      setNewFileName('');
      setStatusMessage({ text: `Fichier "${trimmed}" créé avec succès`, type: 'success' });
    } catch (err: any) {
      setStatusMessage({
        text: err?.message || 'Erreur lors de la création du fichier',
        type: 'error',
      });
    }
  };

  // Sauvegarder l'état global du brouillon
  const handleSaveDraft = async () => {
    if (!selectedRouterId) return;
    setIsSaving(true);
    try {
      await flushPendingVisualSave();
      // Fichiers modifiés dans le studio et pas encore enregistrés
      for (const [path, content] of Object.entries(editedBuffersRef.current)) {
        await captivePortalEditorService.saveDraftFileContent(selectedRouterId, path, content);
        setEditedBuffers((prev) => {
          if (prev[path] !== content) return prev;
          const next = { ...prev };
          delete next[path];
          return next;
        });
      }
      const updated = await captivePortalEditorService.saveDraftState(selectedRouterId);
      setDraft(updated);
      setStatusMessage({ text: 'Brouillon de portail captif sauvegardé avec succès', type: 'success' });
    } catch (err: any) {
      setStatusMessage({
        text: err?.message || 'Erreur lors de la sauvegarde du brouillon',
        type: 'error',
      });
    } finally {
      setIsSaving(false);
    }
  };

  // Réinitialiser depuis la sauvegarde d'origine
  const handleResetDraft = async () => {
    if (!selectedRouterId) return;
    if (!window.confirm('Voulez-vous vraiment réinitialiser ce brouillon avec les fichiers d’origine du MikroTik ? Toutes les modifications non publiées seront perdues.')) {
      return;
    }
    setIsLoading(true);
    try {
      const resetted = await captivePortalEditorService.resetDraft(selectedRouterId);
      setDraft(resetted);
      setVisualConfig(resetted.visualConfig);
      setEditedBuffers({});
      setStatusMessage({ text: 'Brouillon réinitialisé avec succès depuis la sauvegarde', type: 'success' });
    } catch (err: any) {
      setStatusMessage({
        text: err?.message || 'Erreur de réinitialisation',
        type: 'error',
      });
    } finally {
      setIsLoading(false);
    }
  };

  // Initialiser avec le modèle de démarrage MIKXALINK
  const handleInitTemplate = async () => {
    if (!selectedRouterId) return;
    setIsLoading(true);
    setStatusMessage(null);
    try {
      const d = await captivePortalEditorService.initDraft(selectedRouterId, undefined, true);
      setDraft(d);
      setVisualConfig(d.visualConfig);
      setEditedBuffers({});
      setStatusMessage({
        text: 'Modèle standard MIKXALINK initialisé avec succès ! Vous pouvez maintenant le personnaliser.',
        type: 'success',
      });
    } catch (err: any) {
      setStatusMessage({
        text: err?.message || "Erreur d'initialisation du modèle",
        type: 'error',
      });
    } finally {
      setIsLoading(false);
    }
  };

  // Récupérer les fichiers depuis le MikroTik
  const handleFetchFromMikrotik = async () => {
    if (!selectedRouterId) return;
    setIsLoading(true);
    setStatusMessage({
      text: 'Récupération des fichiers du portail depuis le routeur MikroTik en cours...',
      type: 'info',
    });
    try {
      await captivePortalService.retrieveAndBackupPortal(selectedRouterId);
      const d = await captivePortalEditorService.getDraft(selectedRouterId);
      setDraft(d);
      setVisualConfig(d.visualConfig);
      setEditedBuffers({});
      setStatusMessage({
        text: 'Fichiers récupérés du MikroTik et chargés dans l’éditeur !',
        type: 'success',
      });
    } catch (err: any) {
      setStatusMessage({
        text:
          err?.message ||
          "Impossible de récupérer les fichiers du routeur MikroTik (vérifiez qu'il est en ligne et accessible)",
        type: 'error',
      });
    } finally {
      setIsLoading(false);
    }
  };







  // Ouvrir le parcours de publication réelle sur MikroTik (étape 1-4 : vérification routeur + inspection fichiers)
  const handleOpenPublishModal = async () => {
    if (Object.keys(editedBuffersRef.current).length > 0) {
      setStatusMessage({
        text: 'Vous avez des modifications non enregistrées : cliquez sur « Enregistrer » dans le studio avant de publier.',
        type: 'error',
      });
      return;
    }
    if (!selectedRouterId) return;
    setShowPublishModal(true);
    setPreflight(null);
    setPreflightError(null);
    setPublishResult(null);
    setPublishError(null);
    setPublishConfirmedCheckbox(false);
    setPublishNotes('');
    setRemoveDeletedFiles(false);
    setIsPreflightLoading(true);
    try {
      await flushPendingVisualSave();
      const check = await captivePortalEditorService.getPublishPreflight(selectedRouterId);
      setPreflight(check);
    } catch (err: any) {
      setPreflightError(
        err?.message ||
          'Impossible de vérifier le routeur MikroTik ou le paquet du portail.'
      );
    } finally {
      setIsPreflightLoading(false);
    }
  };

  // Étapes 5-9 : Confirmer et exécuter la publication réelle sur le routeur MikroTik
  const handleConfirmPublish = async () => {
    if (!selectedRouterId || !publishConfirmedCheckbox || isPublishing) return;
    setIsPublishing(true);
    setPublishError(null);
    try {
      const result = await captivePortalEditorService.publishToRouter(selectedRouterId, {
        confirmed: true,
        expectedPackageHash: preflight?.draft.packageHash,
        notes: publishNotes.trim() || undefined,
        removeRemotePaths:
          removeDeletedFiles && preflight?.diff.removableFiles?.length
            ? preflight.diff.removableFiles.map((f) => f.relativePath)
            : undefined,
      });
      setPublishResult(result);
      const [updatedDraft] = await Promise.all([
        captivePortalEditorService.getDraft(selectedRouterId),
        refreshPublicationMetadata(selectedRouterId),
      ]);
      setDraft(updatedDraft);
      setStatusMessage({
        text: `Portail publié avec succès sur "${result.routerName}" (${result.filesVerifiedCount} fichier(s) vérifié(s)).`,
        type: 'success',
      });
    } catch (err: any) {
      const msg =
        err?.message ||
        'La publication sur le MikroTik a échoué.';
      setPublishError(msg);
      setStatusMessage({ text: msg, type: 'error' });
      await refreshPublicationMetadata(selectedRouterId);
    } finally {
      setIsPublishing(false);
    }
  };

  // Confirmer et exécuter la restauration explicite d'une sauvegarde versionnée
  const handleConfirmRestore = async () => {
    if (!selectedRouterId || !restoreTargetBackup || !restoreConfirmedCheckbox || isRestoring) {
      return;
    }
    setIsRestoring(true);
    setRestoreError(null);
    try {
      const restored = await captivePortalEditorService.restoreBackup(
        selectedRouterId,
        restoreTargetBackup.id,
        {
          confirmed: true,
          notes: `Restauration de la sauvegarde v${restoreTargetBackup.version}`,
        }
      );
      setRestoreTargetBackup(null);
      setRestoreConfirmedCheckbox(false);
      await refreshPublicationMetadata(selectedRouterId);
      setStatusMessage({
        text: `Version v${restoreTargetBackup.version} restaurée et vérifiée sur "${restored.routerName}" (${restored.filesVerifiedCount} fichier(s)).`,
        type: 'success',
      });
    } catch (err: any) {
      const msg =
        err?.message || 'Erreur lors de la restauration de la sauvegarde sur le MikroTik.';
      setRestoreError(msg);
      setStatusMessage({ text: msg, type: 'error' });
      await refreshPublicationMetadata(selectedRouterId);
    } finally {
      setIsRestoring(false);
    }
  };

  const formatDateTimeFr = (value?: string | null) => {
    if (!value) return '—';
    try {
      return new Intl.DateTimeFormat('fr-FR', {
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(new Date(value));
    } catch {
      return value;
    }
  };

  const renderStateBadge = () => {
    if (isPublishing || publicationSummary?.effectiveState === 'publishing') {
      return (
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-[#F5F6F8] border border-[#E8EAED] text-[#171717]">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>Publication en cours…</span>
        </div>
      );
    }
    if (publicationSummary?.effectiveState === 'failed') {
      return (
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-red-50 border border-red-200 text-red-700">
          <XCircle className="w-3.5 h-3.5" />
          <span>Dernière publication échouée</span>
        </div>
      );
    }
    if (publicationSummary?.effectiveState === 'published' && !draft?.isDirty) {
      return (
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 border border-emerald-200 text-emerald-700">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Version publiée (à jour sur MikroTik)</span>
        </div>
      );
    }
    if (draft?.isDirty || publicationSummary?.effectiveState === 'draft_unsaved') {
      return (
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-brand-cobalt-soft border border-brand-cobalt-border text-brand-navy">
          <span className="w-2 h-2 rounded-full bg-brand-cobalt animate-pulse" />
          <span>Modifications non enregistrées (brouillon)</span>
        </div>
      );
    }
    if (draft) {
      return (
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-[#FFF4EB] border border-[#FBC9A2] text-[#C2550E]">
          <Save className="w-3.5 h-3.5" />
          <span>Brouillon enregistré (non publié)</span>
        </div>
      );
    }
    return null;
  };

  return (
    <div className="space-y-4">
      {/* 1. En-tête et barre d'outils principale */}
      <div className="bg-white rounded-xl shadow-sm border border-neutral-200 p-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="p-2 rounded-lg bg-brand-cobalt-soft text-brand-cobalt">
                <Palette className="w-5 h-5" />
              </span>
              <div>
                <h1 className="text-lg font-bold text-neutral-900">
                  Portails captifs — Éditeur visuel & avancé
                </h1>
                <p className="text-xs text-neutral-500">
                  Personnalisez l’apparence et le code du portail captif dans un environnement de travail isolé.
                </p>
              </div>
            </div>
          </div>

          {/* Sélecteur de routeur et statut de synchronisation */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label htmlFor="router-select" className="text-xs font-semibold text-neutral-600">
                MikroTik :
              </label>
              <select
                id="router-select"
                value={selectedRouterId}
                onChange={(e) => {
                  setSelectedRouterId(e.target.value);
                  try {
                    window.localStorage.setItem(LAST_ROUTER_STORAGE_KEY, e.target.value);
                  } catch {
                    // stockage indisponible : sans conséquence
                  }
                }}
                className="text-xs font-medium bg-neutral-50 border border-neutral-300 rounded-lg px-3 py-1.5 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30"
              >
                {routers.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({(r as any).identity || r.id}) — ROS {r.rosVersion}
                  </option>
                ))}
              </select>
            </div>

            {/* Indicateur d'état brouillon vs version publiée */}
            {renderStateBadge()}

            {/* Actions de sauvegarde, réinitialisation, historique et publication réelle */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleSaveDraft}
                disabled={isSaving || !draft?.isDirty}
                className={`inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors ${
                  draft?.isDirty
                    ? 'bg-brand-cobalt hover:bg-brand-cobalt-hover text-white shadow-sm'
                    : 'bg-neutral-100 text-neutral-400 cursor-not-allowed'
                }`}
              >
                <Save className="w-3.5 h-3.5" />
                <span>Sauvegarder le brouillon</span>
              </button>

              <button
                onClick={handleResetDraft}
                disabled={isLoading || !draft}
                title="Réinitialiser depuis la sauvegarde source"
                className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-lg border border-neutral-200 hover:bg-neutral-50 text-neutral-700 transition-colors disabled:opacity-50"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>Réinitialiser</span>
              </button>

              <button
                type="button"
                onClick={() => setShowHistoryModal(true)}
                disabled={!selectedRouterId}
                className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-lg border border-neutral-200 hover:bg-neutral-50 text-neutral-700 transition-colors disabled:opacity-50"
                title="Consulter l'historique des publications et restaurer une version précédente"
              >
                <History className="w-3.5 h-3.5" />
                <span>Historique ({backups.length})</span>
              </button>

              <button
                type="button"
                onClick={handleOpenPublishModal}
                disabled={!draft || isLoading || isPublishing || !isAdmin}
                title={
                  !isAdmin
                    ? 'Action réservée aux administrateurs'
                    : 'Vérifier le routeur cible et publier les fichiers sur MikroTik'
                }
                className={`inline-flex items-center gap-1.5 text-xs font-bold px-3.5 py-1.5 rounded-lg shadow-xs transition-colors ${
                  !draft || isLoading || isPublishing || !isAdmin
                    ? 'bg-neutral-200 text-neutral-500 cursor-not-allowed'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Publier sur MikroTik</span>
              </button>
            </div>
          </div>
        </div>

        {/* Message d'état temporaire */}
        {statusMessage && (
          <div
            className={`mt-3 p-3 rounded-lg text-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 ${
              statusMessage.type === 'error'
                ? 'bg-red-50 text-red-800 border border-red-200'
                : statusMessage.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-[#FFF4EB] text-[#C2550E] border border-[#FBC9A2]'
            }`}
          >
            <div className="flex-1">
              <span>{statusMessage.text}</span>
            </div>
            {!draft && selectedRouterId && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleFetchFromMikrotik}
                  disabled={isLoading}
                  className="px-3 py-1.5 rounded-lg bg-brand-navy hover:bg-brand-navy-elevated font-semibold text-white inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{isLoading ? 'Récupération...' : 'Récupérer depuis le MikroTik'}</span>
                </button>
              </div>
            )}
            <button
              onClick={() => setStatusMessage(null)}
              aria-label="Fermer le message"
              className="text-neutral-400 hover:text-neutral-700 p-1 rounded-md hover:bg-neutral-100 transition-colors self-start sm:self-auto"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Bandeau de sécurité et résumé de la dernière publication réelle */}
        <div className="mt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-800 text-xs">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              <strong>Brouillon isolé & publication contrôlée :</strong> « Sauvegarder le brouillon » modifie uniquement la copie locale. Seule l’action explicite <strong>Publier sur MikroTik</strong> transfère les fichiers vers le routeur (avec sauvegarde préalable automatique et vérification SHA-256).
            </span>
          </div>
          {publicationSummary?.lastPublication && (
            <div className="shrink-0 text-[11px] font-medium px-2.5 py-1 rounded bg-white border border-slate-200 text-slate-700">
              Dernière op. :{' '}
              <span
                className={
                  publicationSummary.lastPublication.status === 'succeeded'
                    ? 'text-emerald-700 font-bold'
                    : publicationSummary.lastPublication.status === 'failed'
                    ? 'text-red-700 font-bold'
                    : 'text-[#171717] font-bold'
                }
              >
                {publicationSummary.lastPublication.operation === 'restore'
                  ? 'Restauration'
                  : 'Publication'}{' '}
                {publicationSummary.lastPublication.status === 'succeeded'
                  ? 'réussie'
                  : publicationSummary.lastPublication.status === 'failed'
                  ? 'échouée'
                  : 'en cours'}
              </span>{' '}
              le {formatDateTimeFr(publicationSummary.lastPublication.completedAt || publicationSummary.lastPublication.startedAt)}{' '}
              sur <strong>{publicationSummary.lastPublication.routerName}</strong>
            </div>
          )}
        </div>
      </div>

      {/* 2. Studio du portail : fichiers, aperçu cliquable, inspecteur et code */}
      {selectedRouterId && draft ? (
        <PortalStudioWorkspace
          routerId={selectedRouterId}
          networkName={draft.routerIdentity || selectedRouter?.name || 'Wi-Fi'}
          draft={draft}
          onDraftChange={(updated) => {
            setDraft(updated);
            setVisualConfig(updated.visualConfig);
          }}
          onStatus={setStatusMessage}
          buffers={editedBuffers}
          setBuffers={setEditedBuffers}
          onNewFile={() => setShowNewFileModal(true)}
        />
      ) : (
        <div className="bg-white rounded-xl border border-neutral-200 p-10 text-center text-[13px] text-neutral-500">
          {isLoading ? (
            'Chargement du portail…'
          ) : selectedRouterId ? (
            <div className="space-y-3">
              <p>Ce routeur n’a pas encore de portail dans Mikxalink.</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={handleFetchFromMikrotik}
                  className="px-3 py-1.5 rounded-lg bg-brand-navy text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" /> Récupérer le portail actuel du routeur
                </button>
                <button
                  type="button"
                  onClick={handleInitTemplate}
                  className="px-3 py-1.5 rounded-lg bg-neutral-100 hover:bg-neutral-200 text-neutral-800 text-xs font-semibold"
                >
                  Partir d’un modèle Mikxalink
                </button>
              </div>
            </div>
          ) : (
            'Sélectionnez un routeur pour ouvrir son portail captif.'
          )}
        </div>
      )}

      {/* Modal unifiée de création d'un nouveau fichier */}
      <Modal
        isOpen={showNewFileModal}
        onClose={() => setShowNewFileModal(false)}
        size="sm"
        title="Créer un fichier dans le portail"
        description="Spécifiez le chemin relatif du fichier à ajouter (ex: css/custom.css ou alogin.html)."
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              pill
              onClick={() => setShowNewFileModal(false)}
            >
              Annuler
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              pill
              onClick={handleCreateFile}
              disabled={!newFileName.trim()}
            >
              Créer le fichier
            </Button>
          </>
        }
      >
        <div className="space-y-1.5">
          <label className="block text-[12.5px] font-semibold text-[#171717]">
            Chemin relatif du fichier <span className="text-[#F07824] font-bold">*</span>
          </label>
          <input
            type="text"
            value={newFileName}
            onChange={(e) => setNewFileName(e.target.value)}
            placeholder="ex: css/custom-theme.css"
            className="w-full text-[13px] font-mono px-3.5 py-2.5 bg-[#F7F8FA] border border-[#E8EAED] rounded-[14px] text-[#171717] placeholder:text-[#9CA3AF] focus:bg-white focus:outline-none focus:border-[#171717] focus:ring-2 focus:ring-[#171717]/10 transition-all"
          />
        </div>
      </Modal>

      {/* Modal unifiée de publication réelle sur MikroTik */}
      <Modal
        isOpen={showPublishModal}
        onClose={() => !isPublishing && setShowPublishModal(false)}
        size="lg"
        title="Publier le portail captif sur MikroTik"
        description={`Routeur cible : ${selectedRouter?.name || selectedRouterId}`}
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              pill
              onClick={() => setShowPublishModal(false)}
              disabled={isPublishing}
            >
              {publishResult ? 'Fermer' : 'Annuler'}
            </Button>

            {preflight && !publishResult && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                pill
                onClick={handleConfirmPublish}
                disabled={!publishConfirmedCheckbox || isPublishing || preflight.concurrency.isLocked}
              >
                {isPublishing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Publication &amp; vérification en cours…</span>
                  </>
                ) : (
                  <>
                    <Upload className="w-3.5 h-3.5" />
                    <span>Confirmer et publier sur MikroTik</span>
                  </>
                )}
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-4">
          {isPreflightLoading && (
            <div className="py-10 flex flex-col items-center justify-center gap-3 text-[#6B7280]">
              <Loader2 className="w-7 h-7 animate-spin text-[#F07824]" />
              <p className="text-xs font-medium text-[#171717]">
                Vérification de l’accessibilité du routeur et inspection des fichiers Hotspot…
              </p>
            </div>
          )}

          {preflightError && !isPreflightLoading && (
            <div className="p-4 rounded-[16px] bg-rose-50 border border-rose-200 text-rose-900 text-xs space-y-1.5">
              <div className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-rose-600" />
                <span>Impossible de préparer la publication</span>
              </div>
              <p>{preflightError}</p>
            </div>
          )}

          {isPublishing && (
            <PublishProgressPanel progress={publishProgress} />
          )}

          {publishResult && (
            <div className="p-4 rounded-[18px] bg-[#ECFDF3] border border-emerald-200 text-emerald-950 text-xs space-y-2">
              <div className="font-display font-semibold flex items-center gap-1.5 text-sm">
                <CheckCircle2 className="w-4 h-4 text-[#15803D]" />
                <span>Publication réussie et vérifiée sur {publishResult.routerName}</span>
              </div>
              <p>
                {publishResult.filesVerifiedCount}/{publishResult.filesPlannedCount} fichier(s) transféré(s) et vérifié(s) par empreinte SHA-256 dans{' '}
                <code className="font-mono bg-white border border-emerald-200 px-1.5 py-0.5 rounded-md">{publishResult.hotspotDirectory}</code>.
              </p>
              {(() => {
                const unchanged = publishResult.files?.filter((f) => f.action === 'unchanged').length ?? 0;
                const removed = publishResult.files?.filter((f) => f.action === 'removed').length ?? 0;
                return unchanged > 0 || removed > 0 ? (
                  <p className="text-[#15803D]">
                    {publishResult.filesPlannedCount - unchanged} fichier(s) envoyé(s)
                    {unchanged > 0 ? ` ; ${unchanged} déjà identique(s) sur le routeur, non renvoyé(s)` : ''}
                    {removed > 0 ? ` ; ${removed} fichier(s) retiré(s) du brouillon supprimé(s) du routeur (récupérables avec la sauvegarde ci-dessous)` : ''}.
                  </p>
                ) : null;
              })()}
              {publishResult.preOperationBackupVersion && (
                <p className="text-[#15803D]">
                  Sauvegarde préalable de sécurité créée : <strong>version v{publishResult.preOperationBackupVersion}</strong> ({publishResult.preOperationBackupId}).
                </p>
              )}
            </div>
          )}

          {publishError && (
            <div className="p-4 rounded-[16px] bg-rose-50 border border-rose-200 text-rose-900 text-xs space-y-1.5">
              <div className="font-semibold flex items-center gap-1.5">
                <XCircle className="w-4 h-4 text-rose-600" />
                <span>Publication échouée</span>
              </div>
              <p>{publishError}</p>
            </div>
          )}

          {preflight && !isPreflightLoading && !publishResult && (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-[#F5F6F8] border border-[#E8EAED] rounded-[18px] p-4">
                <div>
                  <div className="text-[10.5px] font-medium text-[#6B7280]">Identité MikroTik</div>
                  <div className="font-semibold text-[#171717] mt-0.5">{preflight.router.identity}</div>
                </div>
                <div>
                  <div className="text-[10.5px] font-medium text-[#6B7280]">Version RouterOS</div>
                  <div className="font-semibold text-[#171717] mt-0.5">
                    {preflight.router.rosVersion.toUpperCase()} ({preflight.router.rawVersion})
                  </div>
                </div>
                <div>
                  <div className="text-[10.5px] font-medium text-[#6B7280]">Dossier Hotspot</div>
                  <div className="font-mono font-semibold text-[#171717] mt-0.5">
                    {preflight.hotspot.directory}
                  </div>
                </div>
                <div>
                  <div className="text-[10.5px] font-medium text-[#6B7280]">Latence API</div>
                  <div className="font-semibold text-[#15803D] mt-0.5 tabular-nums">{preflight.router.latencyMs} ms</div>
                </div>
              </div>

              {preflight.validation.warnings.length > 0 && (
                <div className="p-3.5 rounded-[16px] bg-[#FFF9E8] border border-[#FDE097] text-[#8A5B00] space-y-1.5">
                  {preflight.validation.warnings.map((w, i) => (
                    <div key={i} className="flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1 font-semibold text-[#171717]">
                  <span>
                    Fichiers à transférer ({preflight.validation.totalFiles} fichier(s),{' '}
                    {(preflight.validation.totalBytes / 1024).toFixed(1)} Ko)
                  </span>
                  <span className="text-[11px] font-normal text-[#6B7280]">
                    +{preflight.diff.toCreateCount} créé(s) &bull; ~{preflight.diff.toUpdateCount} mis à jour &bull;{' '}
                    {preflight.diff.preservedRemoteFilesCount} fichier(s) tiers préservé(s)
                  </span>
                </div>
                <p className="text-[11px] text-[#6B7280]">
                  Les fichiers déjà identiques sur le routeur ne seront pas renvoyés : seuls vos changements partent.
                </p>
                <div className="max-h-44 overflow-y-auto no-scrollbar border border-[#E8EAED] rounded-[16px] divide-y divide-[#F1F2F4]">
                  {preflight.diff.files.map((f) => (
                    <div
                      key={f.relativePath}
                      className="flex items-center justify-between px-3.5 py-2 font-mono text-[11px]"
                    >
                      <span className="truncate text-[#171717]">{f.fullRouterPath}</span>
                      <span className="flex items-center gap-2 shrink-0">
                        <span className="text-[#6B7280]">
                          {(f.localSizeBytes / 1024).toFixed(1)} Ko
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-sans font-semibold ${
                            f.action === 'create'
                              ? 'bg-[#ECFDF3] text-[#15803D]'
                              : 'bg-[#FFF4EB] text-[#C2550E]'
                          }`}
                        >
                          {f.action === 'create' ? 'Nouveau' : 'Remplacer'}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {!!preflight.diff.removableFiles?.length && (
                <RemovableFilesOption
                  files={preflight.diff.removableFiles}
                  checked={removeDeletedFiles}
                  onChange={setRemoveDeletedFiles}
                  disabled={isPublishing}
                />
              )}

              <div className="space-y-1.5">
                <label className="block text-[12px] font-semibold text-[#171717]">
                  Note de publication (optionnelle)
                </label>
                <input
                  type="text"
                  value={publishNotes}
                  onChange={(e) => setPublishNotes(e.target.value)}
                  placeholder="Ex: Mise à jour tarifs & logo zone Nord"
                  disabled={isPublishing}
                  className="w-full text-[13px] px-3.5 py-2.5 bg-[#F7F8FA] border border-[#E8EAED] rounded-[14px] text-[#171717] placeholder:text-[#9CA3AF] focus:bg-white focus:outline-none focus:border-[#171717] focus:ring-2 focus:ring-[#171717]/10 transition-all"
                />
              </div>

              <label className="flex items-start gap-2.5 p-3.5 rounded-[16px] bg-[#FFF4EB]/70 border border-[#FBC9A2] cursor-pointer">
                <input
                  type="checkbox"
                  checked={publishConfirmedCheckbox}
                  onChange={(e) => setPublishConfirmedCheckbox(e.target.checked)}
                  disabled={isPublishing}
                  className="mt-0.5 rounded accent-[#F07824] h-3.5 w-3.5"
                />
                <span className="text-[#171717] leading-relaxed">
                  Je confirme vouloir publier ces fichiers sur le routeur MikroTik{' '}
                  <strong>{preflight.router.name}</strong> ({preflight.hotspot.directory}). Une sauvegarde complète du portail actuel sera réalisée automatiquement avant le transfert.
                </span>
              </label>
            </div>
          )}
        </div>
      </Modal>

      {/* Modal unifiée Historique des publications & Restauration de sauvegardes */}
      <Modal
        isOpen={showHistoryModal}
        onClose={() => {
          setShowHistoryModal(false);
          setRestoreTargetBackup(null);
          setRestoreError(null);
        }}
        size="xl"
        title={`Historique & Sauvegardes — ${selectedRouter?.name || selectedRouterId}`}
        description="Restaurez à tout moment une sauvegarde vérifiée sur le MikroTik cible."
        footer={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            pill
            onClick={() => {
              setShowHistoryModal(false);
              setRestoreTargetBackup(null);
              setRestoreError(null);
            }}
          >
            Fermer
          </Button>
        }
      >
        <div className="space-y-5">
          {restoreTargetBackup && (
            <div className="p-4 rounded-[18px] bg-[#FFF9E8] border border-[#FDE097] space-y-3 text-xs">
              <div className="font-display font-semibold text-[#171717] flex items-center gap-2 text-[13.5px]">
                <AlertTriangle className="w-4 h-4 text-[#8A5B00]" />
                <span>
                  Confirmer la restauration de la sauvegarde v{restoreTargetBackup.version} sur {selectedRouter?.name}
                </span>
              </div>
              <p className="text-[#8A5B00] leading-relaxed">
                Cette action remettra les {restoreTargetBackup.filesSavedCount} fichier(s) de cette version dans{' '}
                <code className="font-mono bg-white border border-[#FDE097] px-1.5 py-0.5 rounded-md text-[#171717]">
                  {restoreTargetBackup.hotspotDirectory}
                </code>{' '}
                après sauvegarde de l’état courant. Seuls les fichiers différents sont renvoyés.
              </p>
              {isRestoring && <PublishProgressPanel progress={publishProgress} phases={RESTORE_PHASES} />}
              {restoreError && (
                <div className="p-3 rounded-[12px] bg-rose-50 text-rose-800 border border-rose-200">
                  {restoreError}
                </div>
              )}
              <label className="flex items-center gap-2.5 cursor-pointer text-[#171717]">
                <input
                  type="checkbox"
                  checked={restoreConfirmedCheckbox}
                  onChange={(e) => setRestoreConfirmedCheckbox(e.target.checked)}
                  disabled={isRestoring}
                  className="rounded accent-[#F07824] h-3.5 w-3.5"
                />
                <span>Je confirme vouloir restaurer cette sauvegarde sur le routeur MikroTik.</span>
              </label>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  pill
                  onClick={() => {
                    setRestoreTargetBackup(null);
                    setRestoreConfirmedCheckbox(false);
                    setRestoreError(null);
                  }}
                  disabled={isRestoring}
                >
                  Annuler
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  pill
                  onClick={handleConfirmRestore}
                  disabled={!restoreConfirmedCheckbox || isRestoring}
                >
                  {isRestoring ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Restauration en cours…</span>
                    </>
                  ) : (
                    <>
                      <Undo2 className="w-3.5 h-3.5" />
                      <span>Confirmer la restauration</span>
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}

          {/* Section 1 : Journal des publications & restaurations */}
          <div className="space-y-2.5">
            <h4 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6B7280] flex items-center gap-1.5">
              <History className="w-3.5 h-3.5 text-[#F07824]" />
              <span>Journal des publications &amp; restaurations</span>
            </h4>
            {!publicationSummary || publicationSummary.history.length === 0 ? (
              <p className="text-xs text-[#6B7280] italic p-4 bg-[#F5F6F8] rounded-[16px] border border-[#E8EAED]">
                Aucune publication ou restauration enregistrée pour ce routeur.
              </p>
            ) : (
              <div className="border border-[#E8EAED] rounded-[18px] divide-y divide-[#F1F2F4] text-xs overflow-hidden bg-white">
                {publicationSummary.history.map((pub) => (
                  <div key={pub.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-[#FAFAFB] transition-colors">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 font-semibold text-[#171717]">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${
                            pub.status === 'succeeded'
                              ? 'bg-[#ECFDF3] text-[#15803D]'
                              : pub.status === 'failed'
                              ? 'bg-rose-50 text-rose-700'
                              : 'bg-[#F5F6F8] text-[#171717]'
                          }`}
                        >
                          {pub.operation === 'restore' ? 'Restauration' : 'Publication'}{' '}
                          {pub.status === 'succeeded'
                            ? 'réussie'
                            : pub.status === 'failed'
                            ? 'échouée'
                            : 'en cours'}
                        </span>
                        <span>{pub.routerName}</span>
                        <span className="font-mono text-[11px] text-[#6B7280]">
                          ({pub.hotspotDirectory})
                        </span>
                      </div>
                      <div className="text-[11px] text-[#6B7280]">
                        {formatDateTimeFr(pub.completedAt || pub.startedAt)} &bull;{' '}
                        {pub.filesVerifiedCount}/{pub.filesPlannedCount} fichier(s) vérifié(s)
                        {pub.preOperationBackupVersion
                          ? ` • Backup préalable v${pub.preOperationBackupVersion}`
                          : ''}
                        {pub.notes ? ` • « ${pub.notes} »` : ''}
                      </div>
                      {pub.errorMessage && (
                        <div className="text-[11px] text-rose-700">
                          Erreur : {pub.errorMessage}
                          {pub.rollbackMessage ? ` — ${pub.rollbackMessage}` : ''}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Section 2 : Sauvegardes versionnées restaurables */}
          <div className="space-y-2.5">
            <h4 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6B7280]">
              Sauvegardes disponibles ({backups.length})
            </h4>
            {backups.length === 0 ? (
              <p className="text-xs text-[#6B7280] italic p-4 bg-[#F5F6F8] rounded-[16px] border border-[#E8EAED]">
                Aucune sauvegarde enregistrée pour ce routeur.
              </p>
            ) : (
              <div className="border border-[#E8EAED] rounded-[18px] divide-y divide-[#F1F2F4] text-xs overflow-hidden bg-white">
                {backups.map((b) => {
                  const canRestore =
                    isAdmin &&
                    (b.status === 'completed' || b.status === 'completed_with_warnings') &&
                    b.filesSavedCount > 0;
                  return (
                    <div key={b.id} className="p-3.5 flex items-center justify-between gap-3 hover:bg-[#FAFAFB] transition-colors">
                      <div className="space-y-1">
                        <div className="font-semibold text-[#171717] flex flex-wrap items-center gap-2">
                          <span>Version v{b.version}</span>
                          <span className="font-mono text-[11px] text-[#6B7280]">{b.id}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              b.status === 'completed'
                                ? 'bg-[#ECFDF3] text-[#15803D]'
                                : b.status === 'failed'
                                ? 'bg-rose-50 text-rose-700'
                                : 'bg-[#FFF9E8] text-[#8A5B00]'
                            }`}
                          >
                            {b.status}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#6B7280]">
                          Récupérée le {formatDateTimeFr(b.retrievedAt)} &bull;{' '}
                          {b.filesSavedCount} fichier(s) sauvegardé(s) ({(b.totalBytesSaved / 1024).toFixed(1)} Ko) &bull;{' '}
                          <code className="font-mono">{b.hotspotDirectory}</code>
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        pill
                        disabled={!canRestore || isRestoring}
                        onClick={() => {
                          setRestoreTargetBackup(b);
                          setRestoreConfirmedCheckbox(false);
                          setRestoreError(null);
                        }}
                        title={
                          !isAdmin
                            ? 'Restauration réservée aux administrateurs'
                            : 'Restaurer cette version sur le routeur MikroTik'
                        }
                        className="shrink-0"
                      >
                        <Undo2 className="w-3.5 h-3.5" />
                        <span>Restaurer</span>
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default AdminCaptivePortalEditorPage;

