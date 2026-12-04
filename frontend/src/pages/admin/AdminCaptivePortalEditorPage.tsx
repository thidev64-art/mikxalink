import React, { useState, useEffect, useRef } from 'react';
import {
  Smartphone,
  Monitor,
  RotateCw,
  Save,
  Undo2,
  FileCode,
  Palette,
  CheckCircle2,
  Plus,
  ArrowUp,
  ArrowDown,
  Trash2,
  Eye,
  Sliders,
  Type,
  Link,
  ShieldCheck,
  FolderOpen,
  Sparkles,
  Download,
  Upload,
  History,
  AlertTriangle,
  Loader2,
  XCircle,
} from 'lucide-react';
import { useAuthUser } from '@/hooks/useAuthUser';
import {
  captivePortalService,
  type CaptivePortalRouterSummary,
  type HotspotPortalBackupItem,
} from '@/services/captivePortalService';
import {
  captivePortalEditorService,
  HotspotPortalDraftEntity,
  VisualPortalConfig,
  PortalActionButton,
  CaptivePortalPublicationSummaryDto,
  CaptivePortalPublishPreflightDto,
  HotspotPortalPublicationEntity,
} from '@/services/captivePortalEditorService';

export function AdminCaptivePortalEditorPage(): React.JSX.Element {
  const { isAdmin } = useAuthUser();

  // 1. Routeurs & Sélection
  const [routers, setRouters] = useState<CaptivePortalRouterSummary[]>([]);
  const [selectedRouterId, setSelectedRouterId] = useState<string>('');
  const [selectedRouter, setSelectedRouter] = useState<CaptivePortalRouterSummary | null>(null);

  // 2. Brouillon & Configuration
  const [draft, setDraft] = useState<HotspotPortalDraftEntity | null>(null);
  const [visualConfig, setVisualConfig] = useState<VisualPortalConfig | null>(null);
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
  const [publishResult, setPublishResult] = useState<HotspotPortalPublicationEntity | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);

  const [showHistoryModal, setShowHistoryModal] = useState<boolean>(false);
  const [restoreTargetBackup, setRestoreTargetBackup] =
    useState<HotspotPortalBackupItem | null>(null);
  const [restoreConfirmedCheckbox, setRestoreConfirmedCheckbox] = useState<boolean>(false);
  const [isRestoring, setIsRestoring] = useState<boolean>(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  // 3. Modes & Onglets
  const [activeTab, setActiveTab] = useState<'visual' | 'code'>('visual');
  const [deviceMode, setDeviceMode] = useState<'desktop' | 'mobile'>('desktop');
  const [simError, setSimError] = useState<boolean>(false);
  const [previewKey, setPreviewKey] = useState<number>(Date.now());
  const [previewHtml, setPreviewHtml] = useState<string>('');

  // 4. Éditeur de code
  const [activeFile, setActiveFile] = useState<string>('login.html');
  const [codeContent, setCodeContent] = useState<string>('');
  const [isCodeDirty, setIsCodeDirty] = useState<boolean>(false);
  const [isCodeLoading, setIsCodeLoading] = useState<boolean>(false);
  const [newFileName, setNewFileName] = useState<string>('');
  const [showNewFileModal, setShowNewFileModal] = useState<boolean>(false);

  const iframeRef = useRef<HTMLIFrameElement>(null);

  // Charger la liste des routeurs au montage
  useEffect(() => {
    async function loadRouters() {
      try {
        const list = await captivePortalService.listRouters();
        setRouters(list);
        if (list.length > 0 && !selectedRouterId) {
          setSelectedRouterId(list[0].id);
          setSelectedRouter(list[0]);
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

  const refreshPublicationMetadata = async (routerId: string) => {
    try {
      const [summary, backupsList] = await Promise.all([
        captivePortalEditorService.getPublicationStatus(routerId),
        captivePortalService.listRouterBackups(routerId),
      ]);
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

    async function loadDraft() {
      setIsLoading(true);
      setStatusMessage(null);
      try {
        const [d] = await Promise.all([
          captivePortalEditorService.getDraft(selectedRouterId),
          refreshPublicationMetadata(selectedRouterId),
        ]);
        setDraft(d);
        setVisualConfig(d.visualConfig);
        setActiveFile('login.html');
        setPreviewKey(Date.now());
        if (d.warnings && d.warnings.length > 0) {
          setStatusMessage({
            text: d.warnings[0],
            type: 'info',
          });
        }
      } catch (err: any) {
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
        setIsLoading(false);
      }
    }

    loadDraft();
  }, [selectedRouterId, routers]);

  // Synchroniser le statut publication après modification locale du brouillon
  useEffect(() => {
    if (!selectedRouterId || !draft?.updatedAt) return;
    void refreshPublicationMetadata(selectedRouterId);
  }, [selectedRouterId, draft?.updatedAt, draft?.isDirty]);

  // Charger le contenu du fichier sélectionné dans l'éditeur de code
  useEffect(() => {
    if (!selectedRouterId || !draft || !activeFile || activeTab !== 'code') return;

    async function loadFile() {
      setIsCodeLoading(true);
      try {
        const res = await captivePortalEditorService.getDraftFileContent(selectedRouterId, activeFile);
        setCodeContent(res.content);
        setIsCodeDirty(false);
      } catch (err: any) {
        setStatusMessage({
          text: err?.message || `Impossible de lire le fichier ${activeFile}`,
          type: 'error',
        });
      } finally {
        setIsCodeLoading(false);
      }
    }

    loadFile();
  }, [selectedRouterId, activeFile, activeTab, draft?.updatedAt]);

  // Charger le rendu HTML simulé pour le cadre de prévisualisation (srcDoc)
  useEffect(() => {
    if (!selectedRouterId || !draft) {
      setPreviewHtml('');
      return;
    }

    let isMounted = true;
    async function loadPreview() {
      try {
        const html = await captivePortalEditorService.getPreviewHtml(selectedRouterId, {
          simError,
          simUser: 'client-test-tikwifi',
        });
        if (isMounted) {
          setPreviewHtml(html);
        }
      } catch (err) {
        console.warn('Erreur chargement aperçu:', err);
      }
    }

    loadPreview();
    return () => {
      isMounted = false;
    };
  }, [selectedRouterId, draft?.updatedAt, previewKey, simError]);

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
          setPreviewKey(Date.now());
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

  // Mise à jour de la configuration visuelle avec debounce et sérialisation
  const handleVisualConfigChange = (newConfig: Partial<VisualPortalConfig>) => {
    if (!visualConfig || !selectedRouterId) return;
    const merged: VisualPortalConfig = {
      ...visualConfig,
      ...newConfig,
      colors: newConfig.colors
        ? { ...visualConfig.colors, ...newConfig.colors }
        : visualConfig.colors,
      typography: newConfig.typography
        ? { ...visualConfig.typography, ...newConfig.typography }
        : visualConfig.typography,
      layout: newConfig.layout
        ? { ...visualConfig.layout, ...newConfig.layout }
        : visualConfig.layout,
    };
    setVisualConfig(merged);

    const prev = pendingVisualPatchRef.current;
    const basePatch = prev && prev.routerId === selectedRouterId ? prev.patch : {};
    pendingVisualPatchRef.current = {
      routerId: selectedRouterId,
      patch: {
        ...basePatch,
        ...newConfig,
        ...(basePatch.colors || newConfig.colors
          ? { colors: { ...basePatch.colors, ...newConfig.colors } as VisualPortalConfig['colors'] }
          : {}),
        ...(basePatch.typography || newConfig.typography
          ? {
              typography: {
                ...basePatch.typography,
                ...newConfig.typography,
              } as VisualPortalConfig['typography'],
            }
          : {}),
        ...(basePatch.layout || newConfig.layout
          ? { layout: { ...basePatch.layout, ...newConfig.layout } as VisualPortalConfig['layout'] }
          : {}),
      },
    };

    if (visualSaveTimerRef.current !== null) {
      window.clearTimeout(visualSaveTimerRef.current);
    }
    visualSaveTimerRef.current = window.setTimeout(() => {
      visualSaveTimerRef.current = null;
      void flushPendingVisualSave();
    }, 550);
  };

  // Enregistrer le fichier de code courant
  const handleSaveCodeFile = async () => {
    if (!selectedRouterId || !activeFile) return;
    setIsSaving(true);
    try {
      const updated = await captivePortalEditorService.saveDraftFileContent(
        selectedRouterId,
        activeFile,
        codeContent
      );
      setDraft(updated);
      setVisualConfig(updated.visualConfig);
      setIsCodeDirty(false);
      setPreviewKey(Date.now());
      setStatusMessage({ text: `Fichier "${activeFile}" enregistré avec succès`, type: 'success' });
    } catch (err: any) {
      setStatusMessage({
        text: err?.message || 'Erreur lors de la sauvegarde du fichier',
        type: 'error',
      });
    } finally {
      setIsSaving(false);
    }
  };

  // Créer un nouveau fichier dans le brouillon
  const handleCreateFile = async () => {
    if (!selectedRouterId || !newFileName.trim()) return;
    const trimmed = newFileName.trim();
    try {
      const updated = await captivePortalEditorService.createDraftFile(
        selectedRouterId,
        trimmed,
        '/* Nouveau fichier créé dans TikWiFi */\n'
      );
      setDraft(updated);
      setActiveFile(trimmed);
      setShowNewFileModal(false);
      setNewFileName('');
      setPreviewKey(Date.now());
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
      setPreviewKey(Date.now());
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

  // Initialiser avec le modèle de démarrage TikWiFi
  const handleInitTemplate = async () => {
    if (!selectedRouterId) return;
    setIsLoading(true);
    setStatusMessage(null);
    try {
      const d = await captivePortalEditorService.initDraft(selectedRouterId, undefined, true);
      setDraft(d);
      setVisualConfig(d.visualConfig);
      setActiveFile('login.html');
      setPreviewKey(Date.now());
      setStatusMessage({
        text: 'Modèle standard TikWiFi initialisé avec succès ! Vous pouvez maintenant le personnaliser.',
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
      setActiveFile('login.html');
      setPreviewKey(Date.now());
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

  // Insérer une variable RouterOS dans l'éditeur de code
  const handleInsertMacro = (macro: string) => {
    setCodeContent((prev) => prev + macro);
    setIsCodeDirty(true);
  };

  // Manipulation des boutons d'action
  const handleUpdateButton = (index: number, updates: Partial<PortalActionButton>) => {
    if (!visualConfig) return;
    const newButtons = [...visualConfig.buttons];
    newButtons[index] = { ...newButtons[index], ...updates };
    handleVisualConfigChange({ buttons: newButtons });
  };

  const handleMoveButton = (index: number, direction: 'up' | 'down') => {
    if (!visualConfig) return;
    const newButtons = [...visualConfig.buttons];
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= newButtons.length) return;

    const temp = newButtons[index];
    newButtons[index] = newButtons[targetIndex];
    newButtons[targetIndex] = temp;

    // Réassigner l'ordre
    newButtons.forEach((b, i) => (b.order = i + 1));
    handleVisualConfigChange({ buttons: newButtons });
  };

  const handleAddCustomButton = () => {
    if (!visualConfig) return;
    const newBtn: PortalActionButton = {
      id: `btn-custom-${Date.now()}`,
      type: 'custom',
      label: 'Nouveau bouton',
      enabled: true,
      order: visualConfig.buttons.length + 1,
      destination: '/buy',
      style: 'primary',
    };
    handleVisualConfigChange({ buttons: [...visualConfig.buttons, newBtn] });
  };

  const handleRemoveCustomButton = (id: string) => {
    if (!visualConfig) return;
    const filtered = visualConfig.buttons.filter((b) => b.id !== id);
    filtered.forEach((b, i) => (b.order = i + 1));
    handleVisualConfigChange({ buttons: filtered });
  };

  // Ouvrir le parcours de publication réelle sur MikroTik (étape 1-4 : vérification routeur + inspection fichiers)
  const handleOpenPublishModal = async () => {
    if (!selectedRouterId) return;
    setShowPublishModal(true);
    setPreflight(null);
    setPreflightError(null);
    setPublishResult(null);
    setPublishError(null);
    setPublishConfirmedCheckbox(false);
    setPublishNotes('');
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
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-indigo-50 border border-indigo-200 text-indigo-700">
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
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-yellow-50 border border-yellow-200 text-yellow-800">
          <span className="w-2 h-2 rounded-full bg-yellow-500 animate-pulse" />
          <span>Modifications non enregistrées (brouillon)</span>
        </div>
      );
    }
    if (draft) {
      return (
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-blue-50 border border-blue-200 text-blue-700">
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
              <span className="p-2 rounded-lg bg-yellow-50 text-yellow-700">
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
                onChange={(e) => setSelectedRouterId(e.target.value)}
                className="text-xs font-medium bg-neutral-50 border border-neutral-300 rounded-lg px-3 py-1.5 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-yellow-400"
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
                    ? 'bg-yellow-400 hover:bg-yellow-500 text-neutral-900'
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
                : 'bg-blue-50 text-blue-800 border border-blue-200'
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
                  className="px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 font-semibold text-yellow-400 inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{isLoading ? 'Récupération...' : 'Récupérer depuis le MikroTik'}</span>
                </button>
              </div>
            )}
            <button
              onClick={() => setStatusMessage(null)}
              className="text-neutral-400 hover:text-neutral-700 font-bold self-start sm:self-auto"
            >
              ✕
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
                    : 'text-indigo-700 font-bold'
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

      {/* 2. Espace de travail divisé en 2 panneaux principaux */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* ================================================================= */}
        {/* PANNEAU GAUCHE : APERÇU DU PORTAIL EN DIRECT                      */}
        {/* ================================================================= */}
        <div className="lg:col-span-6 bg-white rounded-xl shadow-sm border border-neutral-200 flex flex-col h-[780px] overflow-hidden">
          {/* Barre d'outils de prévisualisation */}
          <div className="flex items-center justify-between px-4 py-2.5 bg-neutral-50 border-b border-neutral-200">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-neutral-700 flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5 text-neutral-500" />
                Aperçu en direct
              </span>

              {/* Sélecteur Ordinateur / Mobile */}
              <div className="flex items-center bg-neutral-200/80 p-0.5 rounded-lg ml-2">
                <button
                  type="button"
                  onClick={() => setDeviceMode('desktop')}
                  className={`p-1.5 rounded-md transition-colors ${
                    deviceMode === 'desktop' ? 'bg-white text-neutral-900 shadow-xs' : 'text-neutral-600 hover:text-neutral-900'
                  }`}
                  title="Aperçu Ordinateur"
                >
                  <Monitor className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setDeviceMode('mobile')}
                  className={`p-1.5 rounded-md transition-colors ${
                    deviceMode === 'mobile' ? 'bg-white text-neutral-900 shadow-xs' : 'text-neutral-600 hover:text-neutral-900'
                  }`}
                  title="Aperçu Mobile (iPhone)"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-3">
              {/* Bascule de simulation d'erreur RouterOS $(error) */}
              <label className="flex items-center gap-1.5 text-xs text-neutral-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={simError}
                  onChange={(e) => {
                    setSimError(e.target.checked);
                    setPreviewKey(Date.now());
                  }}
                  className="rounded text-yellow-500 focus:ring-yellow-400"
                />
                <span>Simuler $(error)</span>
              </label>

              {/* Bouton d'actualisation de la prévisualisation */}
              <button
                type="button"
                onClick={() => setPreviewKey(Date.now())}
                className="p-1 rounded hover:bg-neutral-200 text-neutral-600 transition-colors"
                title="Recharger l'aperçu"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Zone du cadre de prévisualisation sécurisé */}
          <div className="flex-1 bg-neutral-900/5 p-4 flex items-center justify-center overflow-auto">
            {selectedRouterId && draft ? (
              <div
                className={`transition-all duration-200 overflow-hidden ${
                  deviceMode === 'mobile'
                    ? 'w-[375px] h-[667px] rounded-3xl border-8 border-neutral-800 shadow-2xl bg-white relative'
                    : 'w-full h-full rounded-lg border border-neutral-200 shadow-sm bg-white'
                }`}
              >
                <iframe
                  ref={iframeRef}
                  key={`${selectedRouterId}-${previewKey}`}
                  srcDoc={previewHtml}
                  title="Aperçu du portail captif"
                  sandbox="allow-scripts allow-forms"
                  className="w-full h-full border-0"
                />
              </div>
            ) : (
              <div className="text-center p-6 text-neutral-400">
                <p className="text-xs">Sélectionnez un routeur pour charger l’aperçu du portail captif.</p>
              </div>
            )}
          </div>
        </div>

        {/* ================================================================= */}
        {/* PANNEAU DROIT : MODE VISUEL & MODE AVANCÉ (CODE)                  */}
        {/* ================================================================= */}
        <div className="lg:col-span-6 bg-white rounded-xl shadow-sm border border-neutral-200 flex flex-col h-[780px] overflow-hidden">
          {/* Onglets Visuel / Code */}
          <div className="flex items-center justify-between px-4 py-2 bg-neutral-50 border-b border-neutral-200">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setActiveTab('visual')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  activeTab === 'visual'
                    ? 'bg-yellow-400 text-neutral-900'
                    : 'text-neutral-600 hover:bg-neutral-200/60'
                }`}
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>Personnalisation visuelle</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('code')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  activeTab === 'code'
                    ? 'bg-yellow-400 text-neutral-900'
                    : 'text-neutral-600 hover:bg-neutral-200/60'
                }`}
              >
                <FileCode className="w-3.5 h-3.5" />
                <span>Éditeur avancé (Code)</span>
              </button>
            </div>

            {activeTab === 'code' && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewFileModal(true)}
                  className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded bg-neutral-100 hover:bg-neutral-200 text-neutral-700 font-medium"
                >
                  <Plus className="w-3 h-3" />
                  <span>Nouveau fichier</span>
                </button>

                <button
                  type="button"
                  onClick={handleSaveCodeFile}
                  disabled={!isCodeDirty || isSaving}
                  className={`inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded font-semibold transition-colors ${
                    isCodeDirty
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-neutral-100 text-neutral-400 cursor-not-allowed'
                  }`}
                >
                  <Save className="w-3 h-3" />
                  <span>Enregistrer le fichier</span>
                </button>
              </div>
            )}
          </div>

          {/* Contenu de l'onglet actif */}
          <div className="flex-1 overflow-y-auto p-4 space-y-6">
            {!draft && selectedRouterId && (
              <div className="h-full flex flex-col items-center justify-center p-8 text-center space-y-4 my-auto">
                <div className="w-14 h-14 rounded-2xl bg-yellow-100 text-yellow-800 flex items-center justify-center shadow-xs">
                  <Palette className="w-7 h-7" />
                </div>
                <h3 className="text-sm font-bold text-neutral-900">
                  Aucun portail captif chargé pour {selectedRouter?.name || 'ce routeur'}
                </h3>
                <p className="text-xs text-neutral-500 max-w-sm leading-relaxed">
                  Vous pouvez démarrer immédiatement avec le modèle de portail TikWiFi standard ou récupérer les fichiers existants directement depuis ce MikroTik.
                </p>
                <div className="flex flex-col sm:flex-row items-center gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={handleInitTemplate}
                    disabled={isLoading}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 text-xs font-semibold px-4 py-2 rounded-lg bg-yellow-400 hover:bg-yellow-500 text-neutral-900 shadow-xs transition-colors"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>Démarrer avec le modèle TikWiFi</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleFetchFromMikrotik}
                    disabled={isLoading}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 text-xs font-medium px-4 py-2 rounded-lg border border-neutral-300 hover:bg-neutral-50 text-neutral-800 transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    <span>Récupérer depuis le MikroTik</span>
                  </button>
                </div>
              </div>
            )}
            {/* ------------------------------------------------------------- */}
            {/* ONGLET 1 : PERSONNALISATION VISUELLE                          */}
            {/* ------------------------------------------------------------- */}
            {activeTab === 'visual' && visualConfig && (
              <div className="space-y-6">
                {/* A. Identité & Textes d'accueil */}
                <div className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5">
                    <Type className="w-3.5 h-3.5" />
                    Identité & Textes d'accueil
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-neutral-700 mb-1">
                        Nom de la marque / Réseau
                      </label>
                      <input
                        type="text"
                        value={visualConfig.brandName}
                        onChange={(e) => handleVisualConfigChange({ brandName: e.target.value })}
                        className="w-full text-xs px-3 py-1.5 border border-neutral-300 rounded-lg focus:ring-1 focus:ring-yellow-400 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-neutral-700 mb-1">
                        SSID Wi-Fi affiché
                      </label>
                      <input
                        type="text"
                        value={visualConfig.networkSsid}
                        onChange={(e) => handleVisualConfigChange({ networkSsid: e.target.value })}
                        className="w-full text-xs px-3 py-1.5 border border-neutral-300 rounded-lg focus:ring-1 focus:ring-yellow-400 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Titre principal du portail
                    </label>
                    <input
                      type="text"
                      value={visualConfig.title}
                      onChange={(e) => handleVisualConfigChange({ title: e.target.value })}
                      className="w-full text-xs px-3 py-1.5 border border-neutral-300 rounded-lg focus:ring-1 focus:ring-yellow-400 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Sous-titre
                    </label>
                    <input
                      type="text"
                      value={visualConfig.subtitle}
                      onChange={(e) => handleVisualConfigChange({ subtitle: e.target.value })}
                      className="w-full text-xs px-3 py-1.5 border border-neutral-300 rounded-lg focus:ring-1 focus:ring-yellow-400 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Message d'accueil et instructions
                    </label>
                    <textarea
                      rows={2}
                      value={visualConfig.welcomeText}
                      onChange={(e) => handleVisualConfigChange({ welcomeText: e.target.value })}
                      className="w-full text-xs px-3 py-1.5 border border-neutral-300 rounded-lg focus:ring-1 focus:ring-yellow-400 focus:outline-none"
                    />
                  </div>

                  {/* Sélecteur de Zone Wi-Fi associée (Mission 05.16-A) */}
                  {selectedRouter && (
                    <div className="pt-2">
                      <label className="block text-xs font-semibold text-neutral-700 mb-1 flex items-center justify-between">
                        <span>Zone Wi-Fi commerciale associée :</span>
                        {visualConfig.selectedZoneId && (
                          <span className="text-[10px] font-mono text-emerald-700 font-normal bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                            Transmise à /buy
                          </span>
                        )}
                      </label>
                      {selectedRouter.zoneIds && selectedRouter.zoneIds.length > 0 ? (
                        <div className="space-y-1">
                          <select
                            value={visualConfig.selectedZoneId || ''}
                            onChange={(e) =>
                              handleVisualConfigChange({ selectedZoneId: e.target.value || null })
                            }
                            className="w-full text-xs font-medium bg-neutral-50 border border-neutral-300 rounded-lg px-2.5 py-1.5 text-neutral-900 focus:outline-none focus:ring-1 focus:ring-yellow-400"
                          >
                            {selectedRouter.zoneIds.length > 1 && (
                              <option value="">— Sélectionner une zone spécifique (contexte ambigu) —</option>
                            )}
                            {selectedRouter.zoneIds.map((zId, i) => (
                              <option key={zId} value={zId}>
                                {selectedRouter.zoneNames?.[i] || zId} ({zId})
                              </option>
                            ))}
                          </select>
                          {selectedRouter.zoneIds.length > 1 && !visualConfig.selectedZoneId && (
                            <p className="text-[11px] text-amber-700 font-medium">
                              ⚠️ Attention : Ce routeur est rattaché à plusieurs zones. Veuillez choisir la zone spécifique pour ce portail afin d'éviter toute ambiguïté.
                            </p>
                          )}
                        </div>
                      ) : (
                        <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[11px]">
                          ⚠️ Aucune zone Wi-Fi commerciale n'est rattachée à ce routeur MikroTik. Le bouton d'achat indiquera une absence de zone.
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* B. Couleurs & Thème */}
                <div className="space-y-3 pt-3 border-t border-neutral-200">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5">
                    <Palette className="w-3.5 h-3.5" />
                    Couleurs & Thème visuel
                  </h3>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                        Couleur principale
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={visualConfig.colors.primary}
                          onChange={(e) =>
                            handleVisualConfigChange({
                              colors: { ...visualConfig.colors, primary: e.target.value, buttonPrimaryBg: e.target.value },
                            })
                          }
                          className="w-7 h-7 rounded border border-neutral-300 cursor-pointer p-0"
                        />
                        <span className="text-xs font-mono text-neutral-600">{visualConfig.colors.primary}</span>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                        Fond de page
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={visualConfig.colors.background}
                          onChange={(e) =>
                            handleVisualConfigChange({
                              colors: { ...visualConfig.colors, background: e.target.value },
                            })
                          }
                          className="w-7 h-7 rounded border border-neutral-300 cursor-pointer p-0"
                        />
                        <span className="text-xs font-mono text-neutral-600">{visualConfig.colors.background}</span>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                        Fond de la carte
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={visualConfig.colors.cardBackground}
                          onChange={(e) =>
                            handleVisualConfigChange({
                              colors: { ...visualConfig.colors, cardBackground: e.target.value },
                            })
                          }
                          className="w-7 h-7 rounded border border-neutral-300 cursor-pointer p-0"
                        />
                        <span className="text-xs font-mono text-neutral-600">{visualConfig.colors.cardBackground}</span>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                        Couleur du texte
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={visualConfig.colors.textColor}
                          onChange={(e) =>
                            handleVisualConfigChange({
                              colors: { ...visualConfig.colors, textColor: e.target.value },
                            })
                          }
                          className="w-7 h-7 rounded border border-neutral-300 cursor-pointer p-0"
                        />
                        <span className="text-xs font-mono text-neutral-600">{visualConfig.colors.textColor}</span>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                        Bouton principal
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={visualConfig.colors.buttonPrimaryBg}
                          onChange={(e) =>
                            handleVisualConfigChange({
                              colors: { ...visualConfig.colors, buttonPrimaryBg: e.target.value },
                            })
                          }
                          className="w-7 h-7 rounded border border-neutral-300 cursor-pointer p-0"
                        />
                        <span className="text-xs font-mono text-neutral-600">{visualConfig.colors.buttonPrimaryBg}</span>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                        Texte du bouton
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={visualConfig.colors.buttonPrimaryText}
                          onChange={(e) =>
                            handleVisualConfigChange({
                              colors: { ...visualConfig.colors, buttonPrimaryText: e.target.value },
                            })
                          }
                          className="w-7 h-7 rounded border border-neutral-300 cursor-pointer p-0"
                        />
                        <span className="text-xs font-mono text-neutral-600">{visualConfig.colors.buttonPrimaryText}</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* C. Mise en page & Typographie */}
                <div className="space-y-3 pt-3 border-t border-neutral-200">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5">
                    <Sliders className="w-3.5 h-3.5" />
                    Mise en page & Typographie
                  </h3>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-neutral-700 mb-1">
                        Arrondi des bordures
                      </label>
                      <select
                        value={visualConfig.layout.borderRadius}
                        onChange={(e) =>
                          handleVisualConfigChange({
                            layout: { ...visualConfig.layout, borderRadius: e.target.value },
                          })
                        }
                        className="w-full text-xs px-2.5 py-1.5 border border-neutral-300 rounded-lg focus:outline-none"
                      >
                        <option value="0px">Carré (0px)</option>
                        <option value="6px">Léger (6px)</option>
                        <option value="12px">Moyen (12px)</option>
                        <option value="20px">Prononcé (20px)</option>
                        <option value="9999px">Pilule (Complet)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-neutral-700 mb-1">
                        Alignement du contenu
                      </label>
                      <select
                        value={visualConfig.layout.alignment}
                        onChange={(e) =>
                          handleVisualConfigChange({
                            layout: { ...visualConfig.layout, alignment: e.target.value as any },
                          })
                        }
                        className="w-full text-xs px-2.5 py-1.5 border border-neutral-300 rounded-lg focus:outline-none"
                      >
                        <option value="center">Centré</option>
                        <option value="left">Aligné à gauche</option>
                        <option value="right">Aligné à droite</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* D. Gestion des Boutons Commerciaux & Personnalisés */}
                <div className="space-y-3 pt-3 border-t border-neutral-200">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5">
                      <Link className="w-3.5 h-3.5" />
                      Boutons d'action du portail
                    </h3>
                    <button
                      type="button"
                      onClick={handleAddCustomButton}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-yellow-800 bg-yellow-100 hover:bg-yellow-200 px-2 py-1 rounded"
                    >
                      <Plus className="w-3 h-3" />
                      Ajouter un bouton
                    </button>
                  </div>

                  <p className="text-[11px] text-neutral-500">
                    Modifiez le texte, l'ordre et la destination des boutons. Vous pouvez désactiver tout bouton commercial non souhaité.
                  </p>

                  {draft?.warnings?.some((w) => w.toLowerCase().includes('public_app_url')) && (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <p className="font-semibold">
                          Boutons commerciaux bloqués par sécurité (PUBLIC_APP_URL manquant ou non HTTPS)
                        </p>
                        <p className="text-amber-800">
                          Les boutons « Acheter un ticket » et « Trouver un vendeur » sont automatiquement désactivés tant que <code className="font-mono bg-amber-100 px-1 rounded">PUBLIC_APP_URL</code> (<code className="font-mono bg-amber-100 px-1 rounded">https://...</code>) n'est pas défini dans le backend. Seul « J'ai déjà un ticket » reste affiché dans l'aperçu.
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2">
                    {visualConfig.buttons.map((btn, idx) => (
                      <div
                        key={btn.id}
                        className={`p-2.5 rounded-lg border text-xs space-y-2 transition-colors ${
                          btn.enabled ? 'bg-neutral-50 border-neutral-200' : 'bg-neutral-100/50 border-neutral-200 opacity-60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-1">
                            <input
                              type="checkbox"
                              checked={btn.enabled}
                              onChange={(e) => handleUpdateButton(idx, { enabled: e.target.checked })}
                              className="rounded text-yellow-500 focus:ring-yellow-400"
                              title="Activer / Désactiver ce bouton"
                            />
                            <input
                              type="text"
                              value={btn.label}
                              onChange={(e) => handleUpdateButton(idx, { label: e.target.value })}
                              placeholder="Libellé du bouton"
                              className="font-semibold bg-white border border-neutral-300 rounded px-2 py-0.5 text-xs flex-1"
                            />
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleMoveButton(idx, 'up')}
                              disabled={idx === 0}
                              className="p-1 text-neutral-500 hover:text-neutral-900 disabled:opacity-30"
                              title="Monter"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveButton(idx, 'down')}
                              disabled={idx === visualConfig.buttons.length - 1}
                              className="p-1 text-neutral-500 hover:text-neutral-900 disabled:opacity-30"
                              title="Descendre"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                            {btn.type === 'custom' && (
                              <button
                                type="button"
                                onClick={() => handleRemoveCustomButton(btn.id)}
                                className="p-1 text-red-500 hover:text-red-700 ml-1"
                                title="Supprimer ce bouton"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 pt-1">
                          <div>
                            <label className="block text-[10px] text-neutral-500 mb-0.5">Destination</label>
                            <input
                              type="text"
                              value={btn.destination}
                              onChange={(e) => handleUpdateButton(idx, { destination: e.target.value })}
                              className="w-full text-[11px] bg-white border border-neutral-300 rounded px-2 py-0.5 font-mono"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-neutral-500 mb-0.5">Style</label>
                            <select
                              value={btn.style}
                              onChange={(e) => handleUpdateButton(idx, { style: e.target.value as any })}
                              className="w-full text-[11px] bg-white border border-neutral-300 rounded px-2 py-0.5"
                            >
                              <option value="primary">Primaire (Plein)</option>
                              <option value="secondary">Secondaire</option>
                              <option value="outline">Contour (Transparent)</option>
                            </select>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* ------------------------------------------------------------- */}
            {/* ONGLET 2 : ÉDITEUR AVANCÉ (CODE HTML / CSS)                  */}
            {/* ------------------------------------------------------------- */}
            {activeTab === 'code' && draft && (
              <div className="space-y-4">
                {/* Sélecteur de fichiers du portail */}
                <div className="flex items-center gap-2 overflow-x-auto pb-1 border-b border-neutral-200">
                  <span className="text-xs font-semibold text-neutral-500 flex items-center gap-1 shrink-0">
                    <FolderOpen className="w-3.5 h-3.5" />
                    Fichiers :
                  </span>
                  {draft.files
                    .filter((f) => f.isText)
                    .map((file) => (
                      <button
                        key={file.relativePath}
                        type="button"
                        onClick={() => setActiveFile(file.relativePath)}
                        className={`text-xs px-2.5 py-1 rounded-md font-mono shrink-0 transition-colors ${
                          activeFile === file.relativePath
                            ? 'bg-neutral-900 text-white font-semibold'
                            : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                        }`}
                      >
                        {file.relativePath}
                      </button>
                    ))}
                </div>

                {/* Barre d'outils des macros RouterOS */}
                <div className="p-2.5 rounded-lg bg-neutral-50 border border-neutral-200 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-neutral-600">
                      Variables RouterOS préservées (cliquer pour insérer) :
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      '$(link-login-only)',
                      '$(link-orig)',
                      '$(username)',
                      '$(password)',
                      '$(error)',
                      '$(identity)',
                      '$(hostname)',
                      '$(ip)',
                      '$(mac)',
                    ].map((macro) => (
                      <button
                        key={macro}
                        type="button"
                        onClick={() => handleInsertMacro(macro)}
                        className="text-[10px] font-mono px-2 py-0.5 rounded bg-white border border-neutral-300 hover:border-yellow-400 text-neutral-800 transition-colors"
                        title={`Insérer ${macro}`}
                      >
                        {macro}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Zone de code source */}
                <div className="relative">
                  {isCodeLoading ? (
                    <div className="h-[420px] flex items-center justify-center bg-neutral-950 text-neutral-400 font-mono text-xs rounded-lg">
                      Chargement du fichier...
                    </div>
                  ) : (
                    <textarea
                      value={codeContent}
                      onChange={(e) => {
                        setCodeContent(e.target.value);
                        setIsCodeDirty(true);
                      }}
                      rows={20}
                      className="w-full font-mono text-xs p-3.5 bg-neutral-950 text-neutral-100 rounded-lg border border-neutral-800 focus:outline-none focus:ring-1 focus:ring-yellow-400 leading-relaxed resize-y"
                      placeholder="Contenu du fichier source..."
                    />
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Modal de création d'un nouveau fichier */}
      {showNewFileModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-neutral-200 max-w-md w-full p-5 space-y-4">
            <h3 className="text-sm font-bold text-neutral-900">
              Créer un nouveau fichier dans le portail captif
            </h3>
            <p className="text-xs text-neutral-500">
              Spécifiez le chemin relatif du fichier (ex: <code>css/custom.css</code> ou <code>alogin.html</code>).
            </p>
            <input
              type="text"
              value={newFileName}
              onChange={(e) => setNewFileName(e.target.value)}
              placeholder="ex: css/custom-theme.css"
              className="w-full text-xs font-mono px-3 py-2 border border-neutral-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-yellow-400"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewFileModal(false)}
                className="text-xs px-3 py-1.5 rounded-lg border border-neutral-300 text-neutral-700 hover:bg-neutral-50"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleCreateFile}
                disabled={!newFileName.trim()}
                className="text-xs px-3 py-1.5 rounded-lg bg-yellow-400 hover:bg-yellow-500 font-semibold text-neutral-900 disabled:opacity-50"
              >
                Créer le fichier
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de publication réelle sur MikroTik (vérification -> diff -> confirmation -> résultat) */}
      {showPublishModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl border border-neutral-200 max-w-2xl w-full p-5 space-y-4 my-auto">
            <div className="flex items-start justify-between gap-3 border-b border-neutral-200 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="p-2 rounded-lg bg-emerald-50 text-emerald-700">
                  <Upload className="w-5 h-5" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-neutral-900">
                    Publier le portail captif sur MikroTik
                  </h3>
                  <p className="text-xs text-neutral-500">
                    Routeur cible : {selectedRouter?.name || selectedRouterId}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !isPublishing && setShowPublishModal(false)}
                disabled={isPublishing}
                className="text-neutral-400 hover:text-neutral-700 text-sm font-bold"
              >
                ✕
              </button>
            </div>

            {isPreflightLoading && (
              <div className="py-10 flex flex-col items-center justify-center gap-3 text-neutral-600">
                <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
                <p className="text-xs font-medium">
                  Vérification de l’accessibilité du routeur et inspection des fichiers Hotspot…
                </p>
              </div>
            )}

            {preflightError && !isPreflightLoading && (
              <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs space-y-2">
                <div className="font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" />
                  <span>Impossible de préparer la publication</span>
                </div>
                <p>{preflightError}</p>
              </div>
            )}

            {publishResult && (
              <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs space-y-2">
                <div className="font-bold flex items-center gap-1.5 text-sm">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>Publication réussie et vérifiée sur {publishResult.routerName}</span>
                </div>
                <p>
                  {publishResult.filesVerifiedCount}/{publishResult.filesPlannedCount} fichier(s) transféré(s) et vérifié(s) par empreinte SHA-256 dans{' '}
                  <code className="font-mono bg-white px-1 py-0.5 rounded">{publishResult.hotspotDirectory}</code>.
                </p>
                {publishResult.preOperationBackupVersion && (
                  <p className="text-emerald-800">
                    Sauvegarde préalable de sécurité créée : <strong>version v{publishResult.preOperationBackupVersion}</strong> ({publishResult.preOperationBackupId}).
                  </p>
                )}
              </div>
            )}

            {publishError && (
              <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs space-y-1.5">
                <div className="font-bold flex items-center gap-1.5">
                  <XCircle className="w-4 h-4" />
                  <span>Publication échouée</span>
                </div>
                <p>{publishError}</p>
              </div>
            )}

            {preflight && !isPreflightLoading && !publishResult && (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-neutral-50 border border-neutral-200 rounded-lg p-3">
                  <div>
                    <div className="text-[10px] text-neutral-500">Identité MikroTik</div>
                    <div className="font-semibold text-neutral-900">{preflight.router.identity}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-neutral-500">Version RouterOS</div>
                    <div className="font-semibold text-neutral-900">
                      {preflight.router.rosVersion.toUpperCase()} ({preflight.router.rawVersion})
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-neutral-500">Dossier Hotspot</div>
                    <div className="font-mono font-semibold text-neutral-900">
                      {preflight.hotspot.directory}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-neutral-500">Latence API</div>
                    <div className="font-semibold text-emerald-700">{preflight.router.latencyMs} ms</div>
                  </div>
                </div>

                {preflight.validation.warnings.length > 0 && (
                  <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 space-y-1">
                    {preflight.validation.warnings.map((w, i) => (
                      <div key={i} className="flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
                        <span>{w}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between font-semibold text-neutral-700">
                    <span>
                      Fichiers à transférer ({preflight.validation.totalFiles} fichier(s),{' '}
                      {(preflight.validation.totalBytes / 1024).toFixed(1)} Ko)
                    </span>
                    <span className="text-[11px] font-normal text-neutral-500">
                      +{preflight.diff.toCreateCount} créé(s) &bull; ~{preflight.diff.toUpdateCount} mis à jour &bull;{' '}
                      {preflight.diff.preservedRemoteFilesCount} fichier(s) tiers préservé(s)
                    </span>
                  </div>
                  <div className="max-h-44 overflow-y-auto border border-neutral-200 rounded-lg divide-y divide-neutral-100">
                    {preflight.diff.files.map((f) => (
                      <div
                        key={f.relativePath}
                        className="flex items-center justify-between px-3 py-1.5 font-mono text-[11px]"
                      >
                        <span className="truncate">{f.fullRouterPath}</span>
                        <span className="flex items-center gap-2 shrink-0">
                          <span className="text-neutral-500">
                            {(f.localSizeBytes / 1024).toFixed(1)} Ko
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-sans font-semibold ${
                              f.action === 'create'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-blue-100 text-blue-800'
                            }`}
                          >
                            {f.action === 'create' ? 'Nouveau' : 'Remplacer'}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-neutral-600 mb-1">
                    Note de publication (optionnelle)
                  </label>
                  <input
                    type="text"
                    value={publishNotes}
                    onChange={(e) => setPublishNotes(e.target.value)}
                    placeholder="Ex: Mise à jour tarifs & logo zone Nord"
                    disabled={isPublishing}
                    className="w-full text-xs px-3 py-1.5 border border-neutral-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>

                <label className="flex items-start gap-2 p-2.5 rounded-lg bg-emerald-50/70 border border-emerald-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={publishConfirmedCheckbox}
                    onChange={(e) => setPublishConfirmedCheckbox(e.target.checked)}
                    disabled={isPublishing}
                    className="mt-0.5 rounded text-emerald-600 focus:ring-emerald-500"
                  />
                  <span className="text-emerald-950">
                    Je confirme vouloir publier ces fichiers sur le routeur MikroTik{' '}
                    <strong>{preflight.router.name}</strong> ({preflight.hotspot.directory}). Une sauvegarde complète du portail actuel sera réalisée automatiquement avant le transfert.
                  </span>
                </label>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-neutral-200">
              <button
                type="button"
                onClick={() => setShowPublishModal(false)}
                disabled={isPublishing}
                className="text-xs px-3 py-1.5 rounded-lg border border-neutral-300 text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
              >
                {publishResult ? 'Fermer' : 'Annuler'}
              </button>

              {preflight && !publishResult && (
                <button
                  type="button"
                  onClick={handleConfirmPublish}
                  disabled={!publishConfirmedCheckbox || isPublishing || preflight.concurrency.isLocked}
                  className="inline-flex items-center gap-1.5 text-xs px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 font-semibold text-white disabled:opacity-50 cursor-pointer"
                >
                  {isPublishing ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Publication & vérification en cours…</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-3.5 h-3.5" />
                      <span>Confirmer et publier sur MikroTik</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal Historique des publications & Restauration de sauvegardes */}
      {showHistoryModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl border border-neutral-200 max-w-3xl w-full p-5 space-y-5 my-auto max-h-[88vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-neutral-200 pb-3">
              <div className="flex items-center gap-2">
                <History className="w-5 h-5 text-neutral-700" />
                <div>
                  <h3 className="text-sm font-bold text-neutral-900">
                    Historique des publications & Sauvegardes ({selectedRouter?.name || selectedRouterId})
                  </h3>
                  <p className="text-xs text-neutral-500">
                    Restaurez à tout moment une sauvegarde vérifiée sur le MikroTik cible.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowHistoryModal(false);
                  setRestoreTargetBackup(null);
                  setRestoreError(null);
                }}
                className="text-neutral-400 hover:text-neutral-700 text-sm font-bold"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-5 pr-1">
              {restoreTargetBackup && (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-3 text-xs">
                  <div className="font-bold text-amber-950 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    <span>
                      Confirmer la restauration de la sauvegarde v{restoreTargetBackup.version} sur {selectedRouter?.name}
                    </span>
                  </div>
                  <p className="text-amber-900">
                    Cette action retransférera {restoreTargetBackup.filesSavedCount} fichier(s) vers{' '}
                    <code className="font-mono bg-white px-1 rounded">{restoreTargetBackup.hotspotDirectory}</code> après sauvegarde de l’état courant.
                  </p>
                  {restoreError && (
                    <div className="p-2 rounded bg-red-100 text-red-800 border border-red-200">
                      {restoreError}
                    </div>
                  )}
                  <label className="flex items-center gap-2 cursor-pointer text-amber-950">
                    <input
                      type="checkbox"
                      checked={restoreConfirmedCheckbox}
                      onChange={(e) => setRestoreConfirmedCheckbox(e.target.checked)}
                      disabled={isRestoring}
                      className="rounded text-amber-600"
                    />
                    <span>Je confirme vouloir restaurer cette sauvegarde sur le routeur MikroTik.</span>
                  </label>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRestoreTargetBackup(null);
                        setRestoreConfirmedCheckbox(false);
                        setRestoreError(null);
                      }}
                      disabled={isRestoring}
                      className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-neutral-700 hover:bg-neutral-50"
                    >
                      Annuler
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmRestore}
                      disabled={!restoreConfirmedCheckbox || isRestoring}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 font-semibold text-white disabled:opacity-50"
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
                    </button>
                  </div>
                </div>
              )}

              {/* Section 1 : Journal des publications & restaurations */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                  Journal des publications & restaurations
                </h4>
                {!publicationSummary || publicationSummary.history.length === 0 ? (
                  <p className="text-xs text-neutral-500 italic p-3 bg-neutral-50 rounded-lg border border-neutral-200">
                    Aucune publication ou restauration enregistrée pour ce routeur.
                  </p>
                ) : (
                  <div className="border border-neutral-200 rounded-lg divide-y divide-neutral-100 text-xs">
                    {publicationSummary.history.map((pub) => (
                      <div key={pub.id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2 font-semibold text-neutral-900">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                pub.status === 'succeeded'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : pub.status === 'failed'
                                  ? 'bg-red-100 text-red-800'
                                  : 'bg-indigo-100 text-indigo-800'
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
                            <span className="font-mono text-[11px] text-neutral-500">
                              ({pub.hotspotDirectory})
                            </span>
                          </div>
                          <div className="text-[11px] text-neutral-500">
                            {formatDateTimeFr(pub.completedAt || pub.startedAt)} &bull;{' '}
                            {pub.filesVerifiedCount}/{pub.filesPlannedCount} fichier(s) vérifié(s)
                            {pub.preOperationBackupVersion
                              ? ` • Backup préalable v${pub.preOperationBackupVersion}`
                              : ''}
                            {pub.notes ? ` • « ${pub.notes} »` : ''}
                          </div>
                          {pub.errorMessage && (
                            <div className="text-[11px] text-red-700">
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
              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                  Sauvegardes disponibles ({backups.length})
                </h4>
                {backups.length === 0 ? (
                  <p className="text-xs text-neutral-500 italic p-3 bg-neutral-50 rounded-lg border border-neutral-200">
                    Aucune sauvegarde enregistrée pour ce routeur.
                  </p>
                ) : (
                  <div className="border border-neutral-200 rounded-lg divide-y divide-neutral-100 text-xs">
                    {backups.map((b) => {
                      const canRestore =
                        isAdmin &&
                        (b.status === 'completed' || b.status === 'completed_with_warnings') &&
                        b.filesSavedCount > 0;
                      return (
                        <div key={b.id} className="p-3 flex items-center justify-between gap-3">
                          <div className="space-y-0.5">
                            <div className="font-semibold text-neutral-900 flex items-center gap-2">
                              <span>Version v{b.version}</span>
                              <span className="font-mono text-[11px] text-neutral-500">{b.id}</span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] ${
                                  b.status === 'completed'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : b.status === 'failed'
                                    ? 'bg-red-100 text-red-800'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {b.status}
                              </span>
                            </div>
                            <div className="text-[11px] text-neutral-500">
                              Récupérée le {formatDateTimeFr(b.retrievedAt)} &bull;{' '}
                              {b.filesSavedCount} fichier(s) sauvegardé(s) ({(b.totalBytesSaved / 1024).toFixed(1)} Ko) &bull;{' '}
                              <code className="font-mono">{b.hotspotDirectory}</code>
                            </div>
                          </div>
                          <button
                            type="button"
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
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 hover:bg-neutral-50 font-semibold text-neutral-800 disabled:opacity-40 shrink-0"
                          >
                            <Undo2 className="w-3.5 h-3.5" />
                            <span>Restaurer</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default AdminCaptivePortalEditorPage;

