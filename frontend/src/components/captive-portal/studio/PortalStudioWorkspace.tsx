import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Code,
  Columns2,
  Download,
  Eye,
  LayoutTemplate,
  Loader2,
  Monitor,
  MousePointer2,
  Play,
  Plus,
  Redo2,
  RotateCw,
  Save,
  Smartphone,
  Tablet,
  Undo2,
  Upload,
  Zap,
} from 'lucide-react';

/** Taille maximale d'une archive envoyée (le serveur décompresse au plus 10 Mo). */
const MAX_IMPORT_ZIP_BYTES = 7 * 1024 * 1024;

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(new Error('Lecture du fichier impossible'));
    reader.readAsDataURL(file);
  });
}
import type { PortalCodeEditorHandle } from '@/components/captive-portal/PortalCodeEditor';
import {
  captivePortalEditorService,
  type HotspotDraftFileRecord,
  type HotspotPortalDraftEntity,
} from '@/services/captivePortalEditorService';
import { publicBuyService, type PublicPlanDto } from '@/services/publicBuyService';
import { PORTAL_COMPONENT_SNIPPETS } from '@/components/captive-portal/portalComponentSnippets';
import { DeviceFrame, type StudioDevice } from './DeviceFrame';
import { StudioExplorer } from './StudioExplorer';
import { StudioInspector, elementLabel, formatPlanPrice, type InspectorEdit, type SelectedInfo } from './StudioInspector';
import {
  annotateForPreview,
  insertAfter,
  insertAtBodyEnd,
  isSelectable,
  moveElementToWithStart,
  canDropOn,
  parsePortalSource,
  setAttributes,
} from './portalSource';
import { EMPTY_HISTORY, forgetPath, recordEdit, takeRedo, takeUndo, type EditHistory } from './editHistory';
import { PORTAL_TEMPLATES, renderTemplate, type PortalTemplate } from './portalTemplates';
import { analyzePortal, planPriceForElement, type PortalSuggestion } from './portalAnalysis';
import { STUDIO_PREVIEW_AGENT } from './previewAgent';
import { prepareAsset, formatBytes } from './assetUpload';

const PortalCodeEditor = lazy(() => import('@/components/captive-portal/PortalCodeEditor'));

const MAIN_PAGE = 'login.html';
type ViewMode = 'visual' | 'code' | 'split';
type Status = { text: string; type: 'success' | 'error' | 'info' };

const SUGGESTION_SNIPPET: Record<PortalSuggestion['id'], string> = {
  recover: 'recuperer',
  error: 'erreur',
  plans_list: 'forfaits',
  buy: 'acheter',
};

function injectAgent(html: string): string {
  const idx = html.search(/<\/body\s*>(?![\s\S]*<\/body\s*>)/i);
  return idx === -1 ? html + STUDIO_PREVIEW_AGENT : html.slice(0, idx) + STUDIO_PREVIEW_AGENT + html.slice(idx);
}

export function PortalStudioWorkspace({
  routerId,
  networkName,
  draft,
  onDraftChange,
  onStatus,
  buffers,
  setBuffers,
  onNewFile,
}: {
  routerId: string;
  networkName: string;
  draft: HotspotPortalDraftEntity;
  onDraftChange: (draft: HotspotPortalDraftEntity) => void;
  onStatus: (status: Status) => void;
  buffers: Record<string, string>;
  setBuffers: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  onNewFile: () => void;
}): React.JSX.Element {
  const [saved, setSaved] = useState<Record<string, string>>({});
  const [activeFile, setActiveFile] = useState<string>(MAIN_PAGE);
  const [view, setView] = useState<ViewMode>('visual');
  const [device, setDevice] = useState<StudioDevice>('mobile');
  const [interaction, setInteraction] = useState<'select' | 'test'>('select');
  const [simError, setSimError] = useState(false);
  const [previewHtml, setPreviewHtml] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [selectedStart, setSelectedStart] = useState<number | null>(null);
  const [selectedInfo, setSelectedInfo] = useState<SelectedInfo | null>(null);
  const [plans, setPlans] = useState<PublicPlanDto[]>([]);
  const [plansLoaded, setPlansLoaded] = useState(false);
  const [isSavingFiles, setIsSavingFiles] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [history, setHistory] = useState<EditHistory>(EMPTY_HISTORY);
  const [showTemplates, setShowTemplates] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isImportingZip, setIsImportingZip] = useState(false);
  const zipInputRef = useRef<HTMLInputElement>(null);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const editorRef = useRef<PortalCodeEditorHandle>(null);
  const scrollYRef = useRef(0);
  const ownUpdateRef = useRef<string | null>(null);
  const interactionRef = useRef(interaction);
  interactionRef.current = interaction;

  // ---------------------------------------------------------------- Sources
  const contentOf = useCallback((path: string) => buffers[path] ?? saved[path], [buffers, saved]);
  const mainSource = contentOf(MAIN_PAGE);
  const elements = useMemo(() => (mainSource === undefined ? [] : parsePortalSource(mainSource)), [mainSource]);
  const analysis = useMemo(
    () => (mainSource === undefined ? null : analyzePortal(mainSource, elements)),
    [mainSource, elements]
  );
  const selected = useMemo(
    () => (selectedStart === null ? null : elements.find((e) => e.start === selectedStart && isSelectable(e)) ?? null),
    [elements, selectedStart]
  );
  const imagePaths = useMemo(
    () => draft.files.filter((f) => f.category === 'image').map((f) => f.relativePath).sort(),
    [draft.files]
  );
  const dirtyPaths = useMemo(() => new Set(Object.keys(buffers)), [buffers]);

  const loadFile = useCallback(
    async (path: string, force = false) => {
      if (!force && (saved[path] !== undefined || buffers[path] !== undefined)) return;
      try {
        const res = await captivePortalEditorService.getDraftFileContent(routerId, path);
        setSaved((prev) => ({ ...prev, [path]: res.content }));
        setLoadError(null);
      } catch (err: any) {
        if (path === MAIN_PAGE) setLoadError(err?.message || 'Impossible de lire login.html');
        else onStatus({ text: err?.message || `Impossible d’ouvrir ${path}`, type: 'error' });
      }
    },
    [routerId, saved, buffers, onStatus]
  );

  // Changement de routeur : tout repartir de zéro
  useEffect(() => {
    setSaved({});
    setHistory(EMPTY_HISTORY);
    setSelectedStart(null);
    setActiveFile(MAIN_PAGE);
    setPlans([]);
    setPlansLoaded(false);
    scrollYRef.current = 0;
    publicBuyService
      .listPublicPlans({ routerId })
      .then((list) => setPlans([...list].sort((a, b) => a.priceAmountXOF - b.priceAmountXOF)))
      .catch(() => setPlans([]))
      .finally(() => setPlansLoaded(true));
  }, [routerId]);

  // Le brouillon a changé ailleurs (récupération depuis le routeur, restauration…) : relire les fichiers
  const draftStamp = String(draft.updatedAt);
  useEffect(() => {
    if (ownUpdateRef.current === draftStamp) return;
    setSaved({});
    setHistory(EMPTY_HISTORY);
  }, [draftStamp]);

  useEffect(() => {
    if (mainSource === undefined) void loadFile(MAIN_PAGE);
  }, [mainSource, loadFile]);

  useEffect(() => {
    if (activeFile && contentOf(activeFile) === undefined) void loadFile(activeFile);
  }, [activeFile, contentOf, loadFile]);

  // ---------------------------------------------------------------- Aperçu
  const previewKey = useMemo(() => {
    if (mainSource === undefined) return null;
    const others = Object.entries(buffers).filter(([p]) => p !== MAIN_PAGE);
    return JSON.stringify([mainSource.length, others.length]) + mainSource + JSON.stringify(others);
  }, [mainSource, buffers]);

  useEffect(() => {
    if (previewKey === null || mainSource === undefined) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setIsRefreshing(true);
      try {
        const files: Record<string, string> = { ...buffers };
        files[MAIN_PAGE] = injectAgent(annotateForPreview(mainSource, elements));
        const html = await captivePortalEditorService.getLivePreviewHtml(routerId, files, { simError });
        if (!cancelled) setPreviewHtml(html);
      } catch (err: any) {
        if (!cancelled) onStatus({ text: err?.message || 'Aperçu indisponible', type: 'error' });
      } finally {
        if (!cancelled) setIsRefreshing(false);
      }
    }, 450);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // buffers/elements sont résumés par previewKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey, simError, refreshNonce, routerId]);

  const post = useCallback((message: Record<string, unknown>) => {
    iframeRef.current?.contentWindow?.postMessage(message, '*');
  }, []);

  const elementsRef = useRef(elements);
  elementsRef.current = elements;
  const selectedSid = selected ? selected.index : null;
  const selectedSidRef = useRef<number | null>(selectedSid);
  selectedSidRef.current = selectedSid;

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data || {};
      if (data.type === 'mx-studio-ready') {
        post({
          type: 'mx-studio-init',
          mode: interactionRef.current,
          id: selectedSidRef.current,
          scrollY: scrollYRef.current,
        });
      } else if (data.type === 'mx-studio-drop') {
        dropRef.current(Number(data.id), Number(data.targetId), data.position === 'before' ? 'before' : 'after');
      } else if (data.type === 'mx-studio-key') {
        stepHistoryRef.current(data.action === 'redo' ? 'redo' : 'undo');
      } else if (data.type === 'mx-studio-scroll') {
        scrollYRef.current = Number(data.y) || 0;
      } else if (data.type === 'mx-studio-select') {
        const idx = Number(data.id);
        const el = elementsRef.current[idx];
        if (!el) return;
        setSelectedStart(el.start);
        setSelectedInfo({ color: String(data.color || ''), background: String(data.background || '') });
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [post]);

  useEffect(() => {
    post({ type: 'mx-studio-mode', mode: interaction });
  }, [interaction, post]);

  const selectIndex = (index: number) => {
    const el = elements[index];
    if (!el) return;
    setSelectedStart(el.start);
    setInteraction('select');
    if (view === 'code') setView('split');
    post({ type: 'mx-studio-highlight', id: index });
  };

  // ---------------------------------------------------------------- Modifications
  /** Écrit le contenu d'un fichier (sans l'enregistrer) et ajoute l'étape à l'historique. */
  const setFileContent = (path: string, value: string, meta: { label?: string; group?: string } = {}) => {
    const before = contentOf(path);
    if (before !== undefined && before !== value) {
      setHistory((h) => recordEdit(h, { path, before, after: value, ...meta }));
    }
    writeFile(path, value);
  };

  const writeFile = (path: string, value: string) => {
    setBuffers((prev) => {
      if (saved[path] === value) {
        const next = { ...prev };
        delete next[path];
        return next;
      }
      return { ...prev, [path]: value };
    });
  };

  const applyEdit = (edit: InspectorEdit) => {
    setFileContent(MAIN_PAGE, edit.html, { group: edit.group });
    if (edit.selectStart === null) {
      setSelectedStart(null);
      post({ type: 'mx-studio-highlight', id: null });
    } else if (edit.selectStart !== undefined) {
      setSelectedStart(edit.selectStart);
    }
  };

  const livePatch = (patch: { text?: string; style?: Record<string, string> }) => {
    if (selected) post({ type: 'mx-studio-patch', id: selected.index, ...patch });
  };

  // ---------------------------------------------------------------- Annuler / rétablir
  const stepHistory = (direction: 'undo' | 'redo') => {
    const step = direction === 'undo' ? takeUndo(history) : takeRedo(history);
    if (!step) return;
    setHistory(step.history);
    writeFile(step.entry.path, direction === 'undo' ? step.entry.before : step.entry.after);
    if (step.entry.path !== MAIN_PAGE && step.entry.path !== activeFile) setActiveFile(step.entry.path);
    onStatus({
      text: `${direction === 'undo' ? 'Annulé' : 'Rétabli'}${step.entry.label ? ` : ${step.entry.label}` : ''} (${step.entry.path}).`,
      type: 'info',
    });
  };
  const stepHistoryRef = useRef(stepHistory);
  stepHistoryRef.current = stepHistory;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const target = e.target as HTMLElement | null;
      // L'éditeur de code et les champs gardent leur propre annulation
      if (target && (target.closest?.('.cm-editor') || /^(input|textarea|select)$/i.test(target.tagName) || target.isContentEditable)) return;
      const k = e.key.toLowerCase();
      const action = k === 'z' ? (e.shiftKey ? 'redo' : 'undo') : k === 'y' ? 'redo' : null;
      if (!action) return;
      e.preventDefault();
      stepHistoryRef.current(action);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ---------------------------------------------------------------- Glisser-déposer (depuis l'aperçu)
  const dropElement = (id: number, targetId: number, position: 'before' | 'after') => {
    if (mainSource === undefined) return;
    const el = elements[id];
    const target = elements[targetId];
    if (!el || !target) return;
    if (!canDropOn(elements, el, target)) {
      onStatus({ text: 'Impossible de déposer cet élément ici (dans lui-même, ou élément non fermé dans le code).', type: 'error' });
      return;
    }
    const moved = moveElementToWithStart(mainSource, elements, el, target, position);
    if (moved.html === mainSource) return;
    setFileContent(MAIN_PAGE, moved.html, { label: `déplacer ${elementLabel(mainSource, el)}` });
    setSelectedStart(moved.start);
    onStatus({ text: 'Élément déplacé. Ctrl+Z pour annuler.', type: 'success' });
  };
  const dropRef = useRef(dropElement);
  dropRef.current = dropElement;

  // ---------------------------------------------------------------- Modèles et export
  const applyTemplate = (template: PortalTemplate) => {
    const html = renderTemplate(template, networkName);
    setFileContent(MAIN_PAGE, html, { label: `modèle « ${template.name} »` });
    setSelectedStart(null);
    setShowTemplates(false);
    setActiveFile(MAIN_PAGE);
    onStatus({
      text: `Modèle « ${template.name} » appliqué à login.html. Les autres fichiers ne changent pas. Ctrl+Z pour revenir à l’ancienne page ; enregistrez pour le garder.`,
      type: 'success',
    });
  };

  const exportPortal = async () => {
    setIsExporting(true);
    try {
      await captivePortalEditorService.exportDraftZip(routerId);
      onStatus({
        text: Object.keys(buffers).length
          ? 'Archive téléchargée. Attention : elle contient la dernière version enregistrée, pas les modifications en cours.'
          : 'Archive ZIP du portail téléchargée.',
        type: Object.keys(buffers).length ? 'info' : 'success',
      });
    } catch (err: any) {
      onStatus({ text: err?.message || 'Export impossible', type: 'error' });
    } finally {
      setIsExporting(false);
    }
  };

  const importZip = async (file: File) => {
    if (!/\.zip$/i.test(file.name)) {
      onStatus({ text: 'Choisissez une archive .zip contenant le portail (avec login.html).', type: 'error' });
      return;
    }
    if (file.size > MAX_IMPORT_ZIP_BYTES) {
      onStatus({ text: `Archive trop volumineuse (${formatBytes(file.size)}) : 7 Mo maximum.`, type: 'error' });
      return;
    }
    const pending = Object.keys(buffers).length;
    const ok = window.confirm(
      `Remplacer tout le brouillon de ce portail par le contenu de « ${file.name} » ?\n\n` +
        (pending ? `Vos ${pending} modification(s) non enregistrée(s) seront perdues.\n` : '') +
        'Le routeur ne change pas tant que vous ne publiez pas. Pensez à « Exporter » d’abord pour garder une copie.'
    );
    if (!ok) return;
    setIsImportingZip(true);
    try {
      const result = await captivePortalEditorService.importDraftZip(routerId, await fileToBase64(file));
      setBuffers({});
      setSaved({});
      setHistory(EMPTY_HISTORY);
      setSelectedStart(null);
      setActiveFile(MAIN_PAGE);
      onDraftChange(result.draft);
      const skipped = result.skipped.length
        ? ` Non repris (${result.skipped.length}) : ${result.skipped.slice(0, 4).join(' ; ')}${result.skipped.length > 4 ? '…' : ''}.`
        : '';
      onStatus({
        text: `Portail importé : ${result.importedCount} fichier(s) dans le brouillon.${skipped} Vérifiez l’aperçu, puis publiez pour l’envoyer au routeur.`,
        type: result.skipped.length ? 'info' : 'success',
      });
    } catch (err: any) {
      onStatus({ text: err?.message || 'Import du ZIP impossible', type: 'error' });
    } finally {
      setIsImportingZip(false);
    }
  };

  const revealInCode = (start: number, end: number | null) => {
    setActiveFile(MAIN_PAGE);
    if (view === 'visual') setView('split');
    // L'éditeur peut être encore en cours de chargement (premier affichage) : réessayer brièvement
    const attempt = (n: number) => {
      if (editorRef.current) editorRef.current.revealRange(start, end ?? start);
      else if (n < 30) window.setTimeout(() => attempt(n + 1), 100);
    };
    window.setTimeout(() => attempt(0), 50);
  };

  const addSuggestion = (s: PortalSuggestion) => {
    if (mainSource === undefined) return;
    const snippet = PORTAL_COMPONENT_SNIPPETS.find((c) => c.id === SUGGESTION_SNIPPET[s.id]);
    if (!snippet) return;
    const target = selected && selected.end !== null && selected.tag !== 'body' ? selected : null;
    const next = target ? insertAfter(mainSource, target, snippet.code) : insertAtBodyEnd(mainSource, snippet.code);
    setFileContent(MAIN_PAGE, next);
    onStatus({
      text: target
        ? `« ${s.label} » ajouté sous l’élément sélectionné. Vous pouvez le déplacer et le styliser.`
        : `« ${s.label} » ajouté en bas de la page. Sélectionnez-le pour le déplacer.`,
      type: 'success',
    });
  };

  const planButtons = analysis?.features.find((f) => f.kind === 'plan_buttons');
  const unlinkedPlanButtons = (planButtons?.elementIndexes ?? [])
    .map((i) => elements[i])
    .filter((e) => e && !e.attrs['data-mx']);

  const linkPlanButtons = () => {
    if (mainSource === undefined) return;
    let next = mainSource;
    let linked = 0;
    const missing = new Set<number>();
    // De la fin vers le début : les positions des éléments précédents restent valables
    for (const el of [...unlinkedPlanButtons].sort((a, b) => b.start - a.start)) {
      const price = planPriceForElement(mainSource, elements, el);
      const matches = price === null ? [] : plans.filter((p) => p.priceAmountXOF === price);
      if (matches.length === 1) {
        next = setAttributes(next, el, { 'data-mx': 'acheter', 'data-mx-forfait': matches[0].id });
        linked++;
      } else if (price !== null) missing.add(price);
    }
    if (linked) setFileContent(MAIN_PAGE, next);
    const missingText = missing.size
      ? ` Sans forfait Mikxalink au même prix : ${[...missing].sort((a, b) => a - b).map(formatPlanPrice).join(', ')}. Créez-les dans Forfaits pour les vendre en ligne.`
      : '';
    onStatus({
      text: linked
        ? `${linked} bouton${linked > 1 ? 's' : ''} relié${linked > 1 ? 's' : ''} au paiement Mikxalink.${missingText}`
        : `Aucun bouton relié.${missingText}`,
      type: linked ? 'success' : 'info',
    });
  };

  // ---------------------------------------------------------------- Fichiers
  const saveAll = async () => {
    const entries = Object.entries(buffers);
    if (!entries.length) return;
    setIsSavingFiles(true);
    try {
      let last: HotspotPortalDraftEntity | null = null;
      for (const [path, content] of entries) {
        last = await captivePortalEditorService.saveDraftFileContent(routerId, path, content);
        setSaved((prev) => ({ ...prev, [path]: content }));
        setBuffers((prev) => {
          if (prev[path] !== content) return prev;
          const next = { ...prev };
          delete next[path];
          return next;
        });
      }
      if (last) {
        ownUpdateRef.current = String(last.updatedAt);
        onDraftChange(last);
      }
      onStatus({
        text: `${entries.length} fichier${entries.length > 1 ? 's' : ''} enregistré${entries.length > 1 ? 's' : ''} dans le brouillon. Rien n’est encore envoyé au routeur.`,
        type: 'success',
      });
    } catch (err: any) {
      onStatus({ text: err?.message || 'Enregistrement impossible', type: 'error' });
    } finally {
      setIsSavingFiles(false);
    }
  };

  const commitDraft = (updated: HotspotPortalDraftEntity) => {
    ownUpdateRef.current = String(updated.updatedAt);
    onDraftChange(updated);
  };

  const uploadFiles = async (files: File[]) => {
    setIsUploading(true);
    const done: string[] = [];
    try {
      for (const file of files) {
        const prepared = await prepareAsset(file);
        const folder = /\.(woff2?|ttf)$/i.test(prepared.fileName) ? 'fonts' : 'img';
        let target = `${folder}/${prepared.fileName}`;
        const existing = new Set(draft.files.map((f) => f.relativePath.toLowerCase()));
        for (let n = 2; existing.has(target.toLowerCase()); n++) {
          target = `${folder}/${prepared.fileName.replace(/(\.[a-z0-9]+)$/, `-${n}$1`)}`;
        }
        const updated = await captivePortalEditorService.uploadDraftAsset(routerId, target, prepared.contentBase64);
        commitDraft(updated);
        done.push(
          prepared.resized
            ? `${target} (${formatBytes(prepared.originalBytes)} → ${formatBytes(prepared.sizeBytes)})`
            : target
        );
      }
      onStatus({
        text: `Importé : ${done.join(', ')}. ${selected?.tag === 'img' ? 'Choisissez-la dans le panneau Image.' : 'Sélectionnez une image ou un élément pour l’utiliser.'}`,
        type: 'success',
      });
    } catch (err: any) {
      onStatus({
        text: `${done.length ? `Importé : ${done.join(', ')}. ` : ''}${err?.message || 'Import impossible'}`,
        type: 'error',
      });
    } finally {
      setIsUploading(false);
    }
  };

  const renameFile = async (from: string, to: string) => {
    try {
      commitDraft(await captivePortalEditorService.renameDraftFile(routerId, from, to));
      setHistory((h) => forgetPath(h, from, to));
      setSaved((prev) => {
        const next = { ...prev };
        if (next[from] !== undefined) next[to] = next[from];
        delete next[from];
        return next;
      });
      if (activeFile === from) setActiveFile(to);
      onStatus({ text: `« ${from} » renommé en « ${to} ». Pensez à mettre à jour les liens qui l’utilisent.`, type: 'info' });
    } catch (err: any) {
      onStatus({ text: err?.message || 'Renommage impossible', type: 'error' });
    }
  };

  const deleteFile = async (path: string) => {
    try {
      commitDraft(await captivePortalEditorService.deleteDraftFile(routerId, path));
      setHistory((h) => forgetPath(h, path));
      setBuffers((prev) => {
        const next = { ...prev };
        delete next[path];
        return next;
      });
      if (activeFile === path) setActiveFile(MAIN_PAGE);
      onStatus({ text: `« ${path} » supprimé du brouillon.`, type: 'info' });
    } catch (err: any) {
      onStatus({ text: err?.message || 'Suppression impossible', type: 'error' });
    }
  };

  const openFile = (file: HotspotDraftFileRecord) => {
    if (!file.isText) {
      onStatus({
        text: `${file.relativePath} (${formatBytes(file.sizeBytes)}) : sélectionnez une image dans l’aperçu, ou un élément, pour l’utiliser.`,
        type: 'info',
      });
      return;
    }
    setActiveFile(file.relativePath);
    if (view === 'visual') setView('split');
  };

  // ---------------------------------------------------------------- Rendu
  const dirtyCount = dirtyPaths.size;
  const activeContent = contentOf(activeFile);

  const previewPane = (
    <div className="h-full flex flex-col min-h-0 bg-[#eef0f3]">
      <div className="flex-1 min-h-0 p-3">
        {previewHtml ? (
          <DeviceFrame device={device} networkName={networkName}>
            <iframe
              ref={iframeRef}
              srcDoc={previewHtml}
              title="Aperçu du portail captif"
              // Isolé : sans allow-same-origin, le code du portail ne peut pas lire la session Mikxalink
              sandbox="allow-scripts allow-forms"
              className="w-full h-full border-0 bg-white"
            />
          </DeviceFrame>
        ) : (
          <div className="h-full flex items-center justify-center text-[13px] text-neutral-500 gap-2">
            {loadError ? loadError : <><Loader2 className="w-4 h-4 animate-spin" /> Préparation de l’aperçu…</>}
          </div>
        )}
      </div>
    </div>
  );

  const codePane = (
    <div className="h-full flex flex-col min-h-0 bg-[#282c34]">
      <div className="flex items-center gap-2 px-3 h-8 shrink-0 bg-[#21252b] text-[12px] text-neutral-300 border-b border-black/30">
        <span className="truncate">{activeFile}</span>
        {dirtyPaths.has(activeFile) && <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />}
        {activeFile !== MAIN_PAGE && (
          <button type="button" className="ml-auto text-neutral-400 hover:text-white" onClick={() => setActiveFile(MAIN_PAGE)}>
            Revenir à login.html
          </button>
        )}
      </div>
      <div className="flex-1 min-h-0">
        {activeContent === undefined ? (
          <div className="h-full flex items-center justify-center text-neutral-400 text-[12px] gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Ouverture…
          </div>
        ) : (
          <Suspense fallback={<div className="p-4 text-neutral-400 text-[12px]">Chargement de l’éditeur…</div>}>
            <PortalCodeEditor
              ref={editorRef}
              docId={`${routerId}:${activeFile}`}
              value={activeContent}
              onChange={(v: string) => setFileContent(activeFile, v, { group: 'code' })}
              onSave={() => void saveAll()}
              className="h-full"
            />
          </Suspense>
        )}
      </div>
    </div>
  );

  const seg = (active: boolean) =>
    `inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors ${
      active ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-600 hover:text-neutral-900'
    }`;

  return (
    <div className="bg-white rounded-xl border border-neutral-200 shadow-sm overflow-hidden flex flex-col h-[calc(100vh-150px)] min-h-[640px]">
      {/* Barre d'outils */}
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-neutral-200 bg-neutral-50">
        <div className="flex items-center bg-neutral-200/70 p-0.5 rounded-lg">
          <button type="button" className={seg(view === 'visual')} onClick={() => setView('visual')}>
            <Eye className="w-3.5 h-3.5" /> Visuel
          </button>
          <button type="button" className={seg(view === 'split')} onClick={() => setView('split')}>
            <Columns2 className="w-3.5 h-3.5" /> Les deux
          </button>
          <button type="button" className={seg(view === 'code')} onClick={() => setView('code')}>
            <Code className="w-3.5 h-3.5" /> Code
          </button>
        </div>
        <div className="flex items-center">
          <button
            type="button"
            onClick={() => stepHistory('undo')}
            disabled={!history.undo.length}
            className="p-1.5 rounded hover:bg-neutral-200 text-neutral-700 disabled:text-neutral-300 disabled:hover:bg-transparent"
            title={history.undo.length ? `Annuler${history.undo[history.undo.length - 1].label ? ` : ${history.undo[history.undo.length - 1].label}` : ''} (Ctrl+Z)` : 'Rien à annuler'}
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => stepHistory('redo')}
            disabled={!history.redo.length}
            className="p-1.5 rounded hover:bg-neutral-200 text-neutral-700 disabled:text-neutral-300 disabled:hover:bg-transparent"
            title={history.redo.length ? 'Rétablir (Ctrl+Y)' : 'Rien à rétablir'}
          >
            <Redo2 className="w-4 h-4" />
          </button>
        </div>
        {view !== 'code' && (
          <>
            <div className="flex items-center bg-neutral-200/70 p-0.5 rounded-lg">
              <button type="button" className={seg(device === 'mobile')} onClick={() => setDevice('mobile')} title="Téléphone">
                <Smartphone className="w-3.5 h-3.5" />
              </button>
              <button type="button" className={seg(device === 'tablet')} onClick={() => setDevice('tablet')} title="Tablette">
                <Tablet className="w-3.5 h-3.5" />
              </button>
              <button type="button" className={seg(device === 'desktop')} onClick={() => setDevice('desktop')} title="Ordinateur">
                <Monitor className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex items-center bg-neutral-200/70 p-0.5 rounded-lg">
              <button
                type="button"
                className={seg(interaction === 'select')}
                onClick={() => setInteraction('select')}
                title="Cliquez dans l’aperçu pour sélectionner un élément"
              >
                <MousePointer2 className="w-3.5 h-3.5" /> Modifier
              </button>
              <button
                type="button"
                className={seg(interaction === 'test')}
                onClick={() => setInteraction('test')}
                title="Utilisez le portail comme un client (rien n’est envoyé au routeur)"
              >
                <Play className="w-3.5 h-3.5" /> Tester
              </button>
            </div>
            <label className="flex items-center gap-1.5 text-[12px] text-neutral-600 cursor-pointer ml-1">
              <input type="checkbox" checked={simError} onChange={(e) => setSimError(e.target.checked)} />
              Afficher une erreur de connexion
            </label>
            <button
              type="button"
              onClick={() => setRefreshNonce((n) => n + 1)}
              className="p-1.5 rounded hover:bg-neutral-200 text-neutral-600"
              title="Recharger l’aperçu"
            >
              {isRefreshing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCw className="w-3.5 h-3.5" />}
            </button>
          </>
        )}
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowTemplates(true)}
            className="inline-flex items-center gap-1.5 text-[12px] font-medium px-2.5 py-1.5 rounded-md text-neutral-700 hover:bg-neutral-200"
            title="Repartir d’un modèle de portail prêt à vendre"
          >
            <LayoutTemplate className="w-3.5 h-3.5" /> Modèles
          </button>
          <button
            type="button"
            onClick={() => void exportPortal()}
            disabled={isExporting}
            className="inline-flex items-center gap-1.5 text-[12px] font-medium px-2.5 py-1.5 rounded-md text-neutral-700 hover:bg-neutral-200 disabled:opacity-50"
            title="Télécharger tous les fichiers du brouillon enregistré (archive ZIP)"
          >
            {isExporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />} Exporter
          </button>
          <button
            type="button"
            onClick={() => zipInputRef.current?.click()}
            disabled={isImportingZip}
            className="inline-flex items-center gap-1.5 text-[12px] font-medium px-2.5 py-1.5 rounded-md text-neutral-700 hover:bg-neutral-200 disabled:opacity-50"
            title="Remplacer le brouillon par un portail en archive ZIP (portail Mikhmon, modèle, export Mikxalink)"
          >
            {isImportingZip ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />} Importer un ZIP
          </button>
          <input
            ref={zipInputRef}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void importZip(f);
            }}
          />
          {dirtyCount > 0 && (
            <span className="text-[12px] text-amber-700">
              {dirtyCount} fichier{dirtyCount > 1 ? 's' : ''} modifié{dirtyCount > 1 ? 's' : ''}
            </span>
          )}
          <button
            type="button"
            onClick={() => void saveAll()}
            disabled={!dirtyCount || isSavingFiles}
            className="inline-flex items-center gap-1.5 text-[12px] font-semibold px-3 py-1.5 rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:bg-neutral-300 disabled:text-neutral-600"
            title="Ctrl+S dans l’éditeur"
          >
            {isSavingFiles ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            Enregistrer
          </button>
        </div>
      </div>

      {showTemplates && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={(e) => e.target === e.currentTarget && setShowTemplates(false)}
        >
          <div className="bg-white rounded-xl shadow-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-neutral-200">
              <h3 className="text-[15px] font-semibold text-neutral-900">Modèles de portail</h3>
              <p className="text-[12px] text-neutral-600 mt-1">
                Le modèle remplace la page login.html du brouillon (les autres fichiers ne changent pas). Il est déjà
                relié aux forfaits de ce routeur, au paiement en ligne, à la connexion par code et à « Retrouver mon
                ticket ». Vous pouvez annuler avec Ctrl+Z, puis rien n’est envoyé au routeur avant la publication.
              </p>
            </div>
            <div className="p-5 grid gap-4 sm:grid-cols-3">
              {PORTAL_TEMPLATES.map((t) => (
                <div key={t.id} className="border border-neutral-200 rounded-lg overflow-hidden flex flex-col">
                  <div className="h-28 relative" style={{ background: t.swatch[0] }}>
                    <div
                      className="absolute left-1/2 top-4 -translate-x-1/2 w-20 h-20 rounded-lg shadow"
                      style={{ background: t.swatch[1] }}
                    >
                      <div className="mx-2 mt-3 h-2 rounded" style={{ background: t.swatch[2] }} />
                      <div className="mx-2 mt-2 h-1.5 rounded bg-black/10" />
                      <div className="mx-2 mt-1.5 h-1.5 rounded bg-black/10" />
                      <div className="mx-2 mt-2 h-3 rounded" style={{ background: t.swatch[2] }} />
                    </div>
                  </div>
                  <div className="p-3 flex-1 flex flex-col">
                    <div className="text-[13px] font-semibold text-neutral-900">{t.name}</div>
                    <div className="text-[12px] text-neutral-600 flex-1 mt-0.5">{t.description}</div>
                    <button
                      type="button"
                      onClick={() => applyTemplate(t)}
                      disabled={mainSource === undefined}
                      className="mt-3 text-[12px] font-semibold px-3 py-1.5 rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:bg-neutral-300"
                    >
                      Utiliser ce modèle
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <div className="px-5 py-3 border-t border-neutral-200 flex justify-end">
              <button
                type="button"
                onClick={() => setShowTemplates(false)}
                className="text-[12px] font-medium px-3 py-1.5 rounded-md hover:bg-neutral-100 text-neutral-700"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 flex">
        {/* Gauche : fichiers + analyse */}
        <aside className="w-64 shrink-0 border-r border-neutral-200 flex flex-col min-h-0">
          <div className="flex-1 min-h-0 flex flex-col">
            <StudioExplorer
              files={draft.files}
              activeFile={activeFile}
              dirtyPaths={dirtyPaths}
              onOpen={openFile}
              onUpload={(f) => void uploadFiles(f)}
              onRename={renameFile}
              onDelete={deleteFile}
              isUploading={isUploading}
              onNewFile={onNewFile}
            />
          </div>
          {analysis && (
            <div className="max-h-[45%] overflow-y-auto border-t border-neutral-200">
              <div className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                Dans ce portail
              </div>
              {analysis.features.length === 0 && (
                <p className="px-3 pb-2 text-[11px] text-neutral-500">Aucun composant de connexion ou de vente repéré.</p>
              )}
              {analysis.features.map((f) => (
                <button
                  key={f.kind}
                  type="button"
                  disabled={!f.elementIndexes.length}
                  onClick={() => f.elementIndexes.length && selectIndex(f.elementIndexes[0])}
                  className="w-full flex items-center gap-2 px-3 py-1 text-left text-[12px] text-neutral-700 hover:bg-neutral-100 disabled:hover:bg-transparent"
                  title={f.elementIndexes.length ? 'Sélectionner dans l’aperçu' : undefined}
                >
                  <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${f.connected ? 'text-emerald-500' : 'text-neutral-400'}`} />
                  <span className="flex-1 truncate">{f.label}</span>
                  {f.connected && <Zap className="w-3 h-3 text-emerald-600 shrink-0" />}
                </button>
              ))}
              {unlinkedPlanButtons.length > 0 && plansLoaded && (
                <div className="mx-3 my-2 p-2 rounded-md bg-amber-50 border border-amber-200 text-[11px] text-amber-900 leading-snug">
                  {unlinkedPlanButtons.length} bouton{unlinkedPlanButtons.length > 1 ? 's' : ''} de forfait ne vend
                  {unlinkedPlanButtons.length > 1 ? 'ent' : ''} pas encore en ligne.
                  <button type="button" onClick={linkPlanButtons} className="block mt-1 font-semibold underline">
                    Les relier au paiement Mikxalink (selon le prix)
                  </button>
                </div>
              )}
              {analysis.suggestions.length > 0 && (
                <>
                  <div className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                    À ajouter
                  </div>
                  {analysis.suggestions.map((s) => (
                    <div key={s.id} className="flex items-start gap-2 px-3 py-1.5">
                      <div className="flex-1 min-w-0">
                        <div className="text-[12px] text-neutral-800">{s.label}</div>
                        <div className="text-[10px] text-neutral-500 leading-snug">{s.description}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => addSuggestion(s)}
                        className="shrink-0 inline-flex items-center gap-0.5 text-[11px] font-medium px-1.5 py-0.5 rounded bg-neutral-100 hover:bg-neutral-200"
                        title={selected ? `Ajouter sous ${elementLabel(mainSource ?? '', selected)}` : 'Ajouter en bas de la page'}
                      >
                        <Plus className="w-3 h-3" /> Ajouter
                      </button>
                    </div>
                  ))}
                </>
              )}
              <div className="h-2" />
            </div>
          )}
        </aside>

        {/* Centre */}
        <main className="flex-1 min-w-0 flex">
          {view !== 'code' && <div className={view === 'split' ? 'w-1/2 min-w-0' : 'flex-1 min-w-0'}>{previewPane}</div>}
          {view !== 'visual' && (
            <div className={`${view === 'split' ? 'w-1/2 border-l border-neutral-200' : 'flex-1'} min-w-0`}>{codePane}</div>
          )}
        </main>

        {/* Droite : inspecteur */}
        {view !== 'code' && (
          <aside className="w-72 shrink-0 border-l border-neutral-200 min-h-0">
            {mainSource !== undefined && (
              <StudioInspector
                html={mainSource}
                elements={elements}
                selected={interaction === 'select' ? selected : null}
                info={selectedInfo}
                plans={plans}
                plansLoaded={plansLoaded}
                imagePaths={imagePaths}
                onEdit={applyEdit}
                onLivePatch={livePatch}
                onSelect={selectIndex}
                onRevealInCode={(el) => revealInCode(el.start, el.end)}
              />
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

export default PortalStudioWorkspace;
