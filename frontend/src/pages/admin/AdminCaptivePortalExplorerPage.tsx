import React, { useEffect, useMemo, useState } from 'react';
import {
  Folder,
  FolderOpen,
  FileCode,
  FileText,
  Image as ImageIcon,
  File,
  Download,
  History,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Eye,
  Server,
  ShieldCheck,
  ChevronRight,
  ChevronDown,
  HardDrive,
} from 'lucide-react';
import {
  captivePortalService,
  type CaptivePortalRouterSummary,
  type ExploreHotspotFilesResult,
  type HotspotFileCategory,
  type HotspotFileTextPreview,
  type HotspotPortalBackupItem,
  type HotspotTreeNode,
} from '@/services/captivePortalService';
import { RefreshButton } from '@/components/ui/RefreshButton';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} Ko`;
  return `${(kb / 1024).toFixed(2)} Mo`;
}

function getCategoryBadge(category: HotspotFileCategory): {
  label: string;
  className: string;
} {
  switch (category) {
    case 'directory':
      return {
        label: 'Dossier',
        className: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'html':
      return {
        label: 'HTML',
        className: 'bg-orange-50 text-orange-800 border-orange-200',
      };
    case 'css':
      return {
        label: 'CSS',
        className: 'bg-[#FFF4EB] text-[#C2550E] border-[#FBC9A2]',
      };
    case 'javascript':
      return {
        label: 'JavaScript',
        className: 'bg-brand-cobalt-soft text-brand-navy border-brand-cobalt-border',
      };
    case 'image':
      return {
        label: 'Image',
        className: 'bg-purple-50 text-purple-800 border-purple-200',
      };
    case 'font':
      return {
        label: 'Police',
        className: 'bg-[#F5F6F8] text-[#171717] border-[#E8EAED]',
      };
    case 'text':
      return {
        label: 'Texte / Config',
        className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
    default:
      return {
        label: 'Ressource',
        className: 'bg-neutral-100 text-neutral-700 border-neutral-200',
      };
  }
}

function FileCategoryIcon({
  category,
  isOpen,
}: {
  category: HotspotFileCategory;
  isOpen?: boolean;
}): React.JSX.Element {
  switch (category) {
    case 'directory':
      return isOpen ? (
        <FolderOpen className="w-4 h-4 text-amber-500 shrink-0" />
      ) : (
        <Folder className="w-4 h-4 text-amber-500 shrink-0" />
      );
    case 'html':
    case 'css':
    case 'javascript':
      return <FileCode className="w-4 h-4 text-[#F07824] shrink-0" />;
    case 'image':
      return <ImageIcon className="w-4 h-4 text-purple-600 shrink-0" />;
    case 'text':
      return <FileText className="w-4 h-4 text-emerald-600 shrink-0" />;
    default:
      return <File className="w-4 h-4 text-neutral-400 shrink-0" />;
  }
}

interface TreeItemProps {
  node: HotspotTreeNode;
  selectedFolder: string;
  selectedFilePath: string | null;
  onSelectFolder: (folderPath: string) => void;
  onSelectFile: (relativePath: string, isPreviewable: boolean) => void;
  depth?: number;
}

function TreeNodeItem({
  node,
  selectedFolder,
  selectedFilePath,
  onSelectFolder,
  onSelectFile,
  depth = 0,
}: TreeItemProps): React.JSX.Element {
  const [expanded, setExpanded] = useState(depth < 1);
  const isDir = node.type === 'directory';

  if (isDir) {
    const isFolderActive = selectedFolder === node.relativePath;
    return (
      <div>
        <button
          type="button"
          onClick={() => {
            setExpanded((prev) => !prev);
            onSelectFolder(node.relativePath);
          }}
          style={{ paddingLeft: `${depth * 14 + 8}px` }}
          className={`w-full flex items-center gap-1.5 py-1.5 pr-2 rounded-lg text-xs text-left transition-colors cursor-pointer ${
            isFolderActive
              ? 'bg-amber-100/80 text-neutral-950 font-bold'
              : 'text-neutral-700 hover:bg-neutral-100'
          }`}
        >
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
          )}
          <FileCategoryIcon category="directory" isOpen={expanded} />
          <span className="truncate">{node.name}</span>
          {node.children && (
            <span className="ml-auto text-[10px] text-neutral-400 font-normal">
              {node.children.length}
            </span>
          )}
        </button>

        {expanded && node.children && node.children.length > 0 && (
          <div className="mt-0.5 space-y-0.5">
            {node.children.map((child) => (
              <TreeNodeItem
                key={child.relativePath}
                node={child}
                selectedFolder={selectedFolder}
                selectedFilePath={selectedFilePath}
                onSelectFolder={onSelectFolder}
                onSelectFile={onSelectFile}
                depth={depth + 1}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  const isFileActive = selectedFilePath === node.relativePath;
  return (
    <button
      type="button"
      onClick={() => onSelectFile(node.relativePath, node.isTextPreviewable && node.apiRetrievable)}
      style={{ paddingLeft: `${depth * 14 + 22}px` }}
      className={`w-full flex items-center gap-2 py-1.5 pr-2 rounded-lg text-xs text-left transition-colors cursor-pointer ${
        isFileActive
          ? 'bg-brand-navy text-[#FFC247] font-bold'
          : 'text-neutral-600 hover:bg-neutral-100'
      }`}
    >
      <FileCategoryIcon category={node.category} />
      <span className="truncate">{node.name}</span>
      {node.isMainLoginFile && (
        <span className="ml-auto px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9px] font-black uppercase">
          LOGIN
        </span>
      )}
    </button>
  );
}

export function AdminCaptivePortalExplorerPage(): React.JSX.Element {
  const [routers, setRouters] = useState<CaptivePortalRouterSummary[]>([]);
  const [loadingRouters, setLoadingRouters] = useState(true);
  const [selectedRouterId, setSelectedRouterId] = useState<string>('');

  const [exploration, setExploration] = useState<ExploreHotspotFilesResult | null>(null);
  const [exploring, setExploring] = useState(false);
  const [exploreError, setExploreError] = useState<string | null>(null);

  const [selectedFolder, setSelectedFolder] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');

  const [preview, setPreview] = useState<HotspotFileTextPreview | null>(null);
  const [previewSourceLabel, setPreviewSourceLabel] = useState<string>('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [downloadingPath, setDownloadingPath] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const [retrieving, setRetrieving] = useState(false);
  const [retrieveMessage, setRetrieveMessage] = useState<string | null>(null);
  const [retrieveError, setRetrieveError] = useState<string | null>(null);

  const [backups, setBackups] = useState<HotspotPortalBackupItem[]>([]);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [selectedBackup, setSelectedBackup] = useState<HotspotPortalBackupItem | null>(null);

  useEffect(() => {
    const fetchRouters = async () => {
      setLoadingRouters(true);
      try {
        const list = await captivePortalService.listRouters();
        setRouters(list);
      } catch (err: any) {
        setExploreError(
          err?.message || 'Impossible de charger la liste des routeurs MikroTik.'
        );
      } finally {
        setLoadingRouters(false);
      }
    };
    void fetchRouters();
  }, []);

  const loadRouterFilesAndBackups = async (routerId: string) => {
    if (!routerId) return;
    setExploring(true);
    setExploreError(null);
    setPreview(null);
    setPreviewError(null);
    setRetrieveMessage(null);
    setRetrieveError(null);
    setSelectedFolder('');
    setSelectedBackup(null);

    try {
      const [exploreRes, backupsList] = await Promise.all([
        captivePortalService.exploreRouterFiles(routerId),
        captivePortalService.listRouterBackups(routerId),
      ]);
      setExploration(exploreRes);
      setBackups(backupsList);
    } catch (err: any) {
      setExploration(null);
      setExploreError(
        err?.message ||
          'Impossible d’explorer le répertoire Hotspot sur ce routeur MikroTik.'
      );
      // Même si le MikroTik est hors-ligne, essayer de charger l'historique des sauvegardes locales
      try {
        const backupsList = await captivePortalService.listRouterBackups(routerId);
        setBackups(backupsList);
      } catch {
        setBackups([]);
      }
    } finally {
      setExploring(false);
    }
  };

  const handleSelectRouter = (routerId: string) => {
    setSelectedRouterId(routerId);
    if (!routerId) {
      setExploration(null);
      setBackups([]);
      setPreview(null);
      setExploreError(null);
      return;
    }
    void loadRouterFilesAndBackups(routerId);
  };

  const handlePreviewLiveFile = async (relativePath: string) => {
    if (!selectedRouterId) return;
    setLoadingPreview(true);
    setPreviewError(null);
    try {
      const data = await captivePortalService.previewLiveRouterFile(
        selectedRouterId,
        relativePath
      );
      setPreview(data);
      setPreviewSourceLabel('Lecture directe MikroTik (Temps réel)');
    } catch (err: any) {
      setPreview(null);
      setPreviewError(
        err?.message || 'Impossible de prévisualiser ce fichier depuis le MikroTik.'
      );
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleDownloadLiveFile = async (relativePath: string, fallbackName?: string) => {
    if (!selectedRouterId) return;
    setDownloadingPath(relativePath);
    setDownloadError(null);
    try {
      await captivePortalService.downloadLiveRouterFile(
        selectedRouterId,
        relativePath,
        fallbackName
      );
    } catch (err: any) {
      setDownloadError(
        err?.message || `Échec du téléchargement de "${relativePath}" depuis le MikroTik.`
      );
    } finally {
      setDownloadingPath(null);
    }
  };

  const handlePreviewBackupFile = async (backup: HotspotPortalBackupItem, relativePath: string) => {
    setLoadingPreview(true);
    setPreviewError(null);
    try {
      const data = await captivePortalService.previewBackupFile(
        backup.routerId,
        backup.id,
        relativePath
      );
      setPreview(data);
      setPreviewSourceLabel(`Sauvegarde locale v${backup.version} (${backup.id})`);
    } catch (err: any) {
      setPreview(null);
      setPreviewError(
        err?.message || 'Impossible de prévisualiser ce fichier depuis la sauvegarde.'
      );
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleRetrievePortal = async () => {
    if (!selectedRouterId) return;
    setRetrieving(true);
    setRetrieveError(null);
    setRetrieveMessage(null);

    try {
      const backup = await captivePortalService.retrieveAndBackupPortal(selectedRouterId);
      setRetrieveMessage(
        `Portail captif récupéré avec succès : Version v${backup.version} (${backup.filesSavedCount} fichier(s) sauvegardé(s), ${formatBytes(backup.totalBytesSaved)}).`
      );
      setLoadingBackups(true);
      const updatedBackups = await captivePortalService.listRouterBackups(selectedRouterId);
      setBackups(updatedBackups);
      setSelectedBackup(backup);
    } catch (err: any) {
      setRetrieveError(
        err?.message ||
          'Échec de la récupération du portail captif depuis le MikroTik.'
      );
      if (selectedRouterId) {
        try {
          const updatedBackups = await captivePortalService.listRouterBackups(selectedRouterId);
          setBackups(updatedBackups);
        } catch {
          // ignore
        }
      }
    } finally {
      setRetrieving(false);
      setLoadingBackups(false);
    }
  };

  const filteredEntries = useMemo(() => {
    if (!exploration) return [];
    return exploration.entries.filter((entry) => {
      if (selectedFolder !== '') {
        if (
          entry.parentPath !== selectedFolder &&
          !entry.relativePath.startsWith(`${selectedFolder}/`)
        ) {
          return false;
        }
      }
      if (categoryFilter !== 'ALL' && entry.category !== categoryFilter) {
        return false;
      }
      return true;
    });
  }, [exploration, selectedFolder, categoryFilter]);

  return (
    <div className="space-y-6">
      {/* En-tête de la page */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 text-[11px] font-bold uppercase tracking-wider mb-2">
            <ShieldCheck className="w-3.5 h-3.5" />
            Lecture seule sur MikroTik • Zéro modification
          </div>
          <h1 className="text-2xl font-black text-neutral-900 tracking-tight">
            Portails captifs — Explorateur de fichiers Hotspot
          </h1>
          <p className="text-sm text-neutral-500 mt-1">
            Explorez le répertoire Hotspot actif d’un routeur MikroTik, prévisualisez ses ressources et récupérez une sauvegarde versionnée dans MIKXALINK.
          </p>
        </div>

        {selectedRouterId && exploration && (
          <div className="flex items-center gap-2.5">
            <RefreshButton
              onClick={() => void loadRouterFilesAndBackups(selectedRouterId)}
              loading={exploring}
              disabled={exploring || retrieving}
            />

            <button
              type="button"
              onClick={() => void handleRetrievePortal()}
              disabled={retrieving || exploring || !exploration.hotspot.exists}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-brand-navy text-[#FFC247] text-xs font-bold hover:bg-neutral-800 disabled:opacity-50 shadow-xs cursor-pointer"
            >
              <Download className={`w-4 h-4 ${retrieving ? 'animate-bounce' : ''}`} />
              {retrieving ? 'Récupération en cours...' : 'Récupérer le portail'}
            </button>
          </div>
        )}
      </div>

      {/* 1. Sélecteur explicite de MikroTik */}
      <div className="bg-white rounded-2xl border border-neutral-200 p-5 shadow-2xs">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          <div className="lg:col-span-6">
            <label className="block text-xs font-bold uppercase tracking-wider text-neutral-600 mb-1.5">
              1. Sélectionner explicitement un routeur MikroTik *
            </label>
            <select
              value={selectedRouterId}
              onChange={(e) => handleSelectRouter(e.target.value)}
              disabled={loadingRouters || exploring}
              className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 bg-white text-sm font-medium text-neutral-900 focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              <option value="">
                {loadingRouters
                  ? 'Chargement des routeurs MikroTik...'
                  : '— Choisir un routeur MikroTik à inspecter —'}
              </option>
              {routers.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} • Zones : {r.zoneNames.join(', ') || 'Aucune'} • RouterOS {r.rosVersion} ({r.status})
                </option>
              ))}
            </select>
          </div>

          {/* 2. Informations de connexion et répertoire Hotspot */}
          <div className="lg:col-span-6">
            {exploration ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-2.5 rounded-xl bg-neutral-50 border border-neutral-200">
                  <span className="text-[10px] font-bold uppercase text-neutral-400 block">
                    Identité & OS
                  </span>
                  <span className="text-xs font-black text-neutral-900 truncate block mt-0.5">
                    {exploration.router.identity}
                  </span>
                  <span className="text-[11px] text-emerald-700 font-semibold">
                    RouterOS {exploration.router.rosVersion}
                  </span>
                </div>

                <div className="p-2.5 rounded-xl bg-neutral-50 border border-neutral-200">
                  <span className="text-[10px] font-bold uppercase text-neutral-400 block">
                    Dossier Hotspot actif
                  </span>
                  <span className="text-xs font-mono font-bold text-amber-900 truncate block mt-0.5">
                    /{exploration.hotspot.directory}
                  </span>
                  <span className="text-[10px] text-neutral-500 truncate block">
                    Profil : {exploration.hotspot.serverProfileName}
                  </span>
                </div>

                <div className="p-2.5 rounded-xl bg-neutral-50 border border-neutral-200">
                  <span className="text-[10px] font-bold uppercase text-neutral-400 block">
                    Fichier login.html
                  </span>
                  {exploration.hotspot.hasMainLoginFile ? (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 mt-0.5">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Présent
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-red-600 mt-0.5">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Absent
                    </span>
                  )}
                  <span className="text-[10px] text-neutral-500 block">
                    {exploration.summary.totalFiles} fichier(s), {exploration.summary.totalDirectories} dossier(s)
                  </span>
                </div>

                <div className="p-2.5 rounded-xl bg-neutral-50 border border-neutral-200">
                  <span className="text-[10px] font-bold uppercase text-neutral-400 block">
                    Volume & État
                  </span>
                  <span className="text-xs font-black text-neutral-900 block mt-0.5">
                    {formatBytes(exploration.summary.totalSizeBytes)}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    En ligne
                  </span>
                </div>
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-neutral-50 border border-dashed border-neutral-200 text-xs text-neutral-500 flex items-center gap-2">
                <Server className="w-4 h-4 text-neutral-400 shrink-0" />
                <span>
                  Aucun routeur n’est sélectionné automatiquement. Choisissez un MikroTik pour lire son répertoire Hotspot actif.
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* États d'erreur ou de confirmation */}
      {exploreError && (
        <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-red-900 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <p className="font-bold text-sm">Erreur de connexion ou d’exploration MikroTik</p>
            <p>{exploreError}</p>
          </div>
        </div>
      )}

      {retrieveMessage && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-start gap-3">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          <div className="text-xs">
            <p className="font-bold text-sm">Sauvegarde du portail captif terminée</p>
            <p className="mt-0.5">{retrieveMessage}</p>
          </div>
        </div>
      )}

      {retrieveError && (
        <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-red-900 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div className="text-xs">
            <p className="font-bold text-sm">Échec de la récupération du portail captif</p>
            <p className="mt-0.5">{retrieveError}</p>
          </div>
        </div>
      )}

      {downloadError && (
        <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-red-900 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <p className="font-bold text-sm">Erreur de téléchargement du fichier</p>
            <p>{downloadError}</p>
          </div>
        </div>
      )}

      {/* Avertissement si le répertoire Hotspot configuré n'existe pas sur le routeur */}
      {exploration && !exploration.hotspot.exists && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-xs">
            <p className="font-bold text-sm">
              Répertoire Hotspot « /{exploration.hotspot.directory} » introuvable sur ce MikroTik
            </p>
            <p className="mt-0.5">
              Le profil serveur Hotspot « {exploration.hotspot.serverProfileName} » pointe vers « {exploration.hotspot.directory} », mais aucun fichier n’y est présent.
            </p>
          </div>
        </div>
      )}

      {/* 3, 4 & 5. Arborescence, Liste des fichiers et Aperçu sécurisé */}
      {exploration && exploration.hotspot.exists && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* 3. Arborescence des dossiers */}
          <div className="lg:col-span-3 bg-white rounded-2xl border border-neutral-200 p-4 shadow-2xs flex flex-col max-h-[600px]">
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-neutral-100">
              <div className="flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-amber-500" />
                <h2 className="text-xs font-black uppercase tracking-wider text-neutral-800">
                  Arborescence
                </h2>
              </div>
              {selectedFolder && (
                <button
                  type="button"
                  onClick={() => setSelectedFolder('')}
                  className="text-[11px] font-bold text-amber-800 hover:underline cursor-pointer"
                >
                  Tout voir
                </button>
              )}
            </div>

            <div className="overflow-y-auto flex-1 space-y-0.5 pr-1">
              <button
                type="button"
                onClick={() => setSelectedFolder('')}
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-left transition-colors cursor-pointer ${
                  selectedFolder === ''
                    ? 'bg-amber-100 text-neutral-950 font-bold'
                    : 'text-neutral-700 hover:bg-neutral-100'
                }`}
              >
                <HardDrive className="w-4 h-4 text-amber-600 shrink-0" />
                <span className="font-mono truncate">
                  /{exploration.hotspot.directory}
                </span>
              </button>

              {exploration.tree.map((node) => (
                <TreeNodeItem
                  key={node.relativePath}
                  node={node}
                  selectedFolder={selectedFolder}
                  selectedFilePath={preview?.relativePath || null}
                  onSelectFolder={(folder) => setSelectedFolder(folder)}
                  onSelectFile={(filePath, canPreview) => {
                    if (canPreview) {
                      void handlePreviewLiveFile(filePath);
                    }
                  }}
                />
              ))}
            </div>
          </div>

          {/* 4. Liste détaillée des fichiers */}
          <div className="lg:col-span-5 bg-white rounded-2xl border border-neutral-200 p-4 shadow-2xs flex flex-col max-h-[600px]">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-neutral-100">
              <div>
                <h2 className="text-xs font-black uppercase tracking-wider text-neutral-800">
                  Fichiers Hotspot ({filteredEntries.length})
                </h2>
                <p className="text-[11px] text-neutral-400 font-mono">
                  /{exploration.hotspot.directory}
                  {selectedFolder ? `/${selectedFolder}` : ''}
                </p>
              </div>

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-2.5 py-1 rounded-lg border border-neutral-200 text-xs font-semibold text-neutral-700 bg-neutral-50"
              >
                <option value="ALL">Tous les types</option>
                <option value="html">HTML</option>
                <option value="css">CSS</option>
                <option value="javascript">JavaScript</option>
                <option value="image">Images</option>
                <option value="text">Texte / Config</option>
                <option value="directory">Dossiers</option>
              </select>
            </div>

            <div className="overflow-y-auto flex-1 divide-y divide-neutral-100">
              {filteredEntries.map((entry) => {
                const badge = getCategoryBadge(entry.category);
                const isDir = entry.type === 'directory';
                return (
                  <div
                    key={entry.relativePath}
                    className="py-2.5 px-2 flex items-center justify-between gap-3 hover:bg-neutral-50 rounded-lg transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <FileCategoryIcon category={entry.category} />
                        <span className="text-xs font-bold text-neutral-900 truncate font-mono">
                          {entry.relativePath}
                        </span>
                        {entry.isMainLoginFile && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300 text-[10px] font-black uppercase">
                            Portail principal (login.html)
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 mt-1 pl-6">
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        {!isDir && (
                          <span className="text-[11px] text-neutral-500 font-medium">
                            {formatBytes(entry.sizeBytes)}
                          </span>
                        )}
                        {!entry.apiRetrievable && entry.apiLimitationReason && (
                          <span
                            title={entry.apiLimitationReason}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold"
                          >
                            <AlertTriangle className="w-3 h-3" />
                            Limite API RouterOS v6 (&gt; 4095 B)
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 flex items-center gap-1.5">
                      {isDir ? (
                        <button
                          type="button"
                          onClick={() => setSelectedFolder(entry.relativePath)}
                          className="px-2.5 py-1 rounded-lg border border-neutral-200 text-[11px] font-bold text-neutral-700 hover:bg-neutral-100 cursor-pointer"
                        >
                          Ouvrir
                        </button>
                      ) : (
                        <>
                          {(entry.isTextPreviewable || entry.category === 'image') && (
                            <button
                              type="button"
                              onClick={() => void handlePreviewLiveFile(entry.relativePath)}
                              disabled={loadingPreview && preview?.relativePath === entry.relativePath}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-100/80 text-amber-950 hover:bg-amber-200 text-[11px] font-bold cursor-pointer transition-colors"
                              title="Prévisualiser ce fichier en lecture seule"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Aperçu
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDownloadLiveFile(entry.relativePath, entry.baseName)}
                            disabled={downloadingPath === entry.relativePath}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand-navy text-white hover:bg-brand-navy-elevated disabled:opacity-50 text-[11px] font-bold cursor-pointer transition-colors"
                            title="Télécharger le fichier réel depuis le MikroTik sur votre PC"
                          >
                            <Download className="w-3.5 h-3.5" />
                            {downloadingPath === entry.relativePath ? '...' : 'Télécharger'}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}

              {filteredEntries.length === 0 && (
                <div className="py-10 text-center text-xs text-neutral-400">
                  Aucun fichier ne correspond à ce filtre.
                </div>
              )}
            </div>
          </div>

          {/* 5. Aperçu sécurisé des fichiers texte et images compatibles */}
          <div className="lg:col-span-4 bg-neutral-950 text-neutral-100 rounded-2xl border border-neutral-800 p-4 shadow-2xs flex flex-col max-h-[600px]">
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-neutral-800">
              <div>
                <h2 className="text-xs font-black uppercase tracking-wider text-[#FFC247]">
                  Aperçu sécurisé (Lecture seule)
                </h2>
                <p className="text-[11px] text-neutral-400">
                  {preview
                    ? `${preview.relativePath} • ${formatBytes(preview.sizeBytes)}`
                    : 'Sélectionnez un fichier HTML, CSS, JS, image ou texte'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {preview && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleDownloadLiveFile(preview.relativePath, preview.name.split('/').pop())}
                      disabled={downloadingPath === preview.relativePath}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-brand-cobalt text-white hover:bg-brand-cobalt-hover text-[10px] font-bold cursor-pointer transition-colors"
                      title="Télécharger ce fichier sur votre ordinateur"
                    >
                      <Download className="w-3 h-3" />
                      {downloadingPath === preview.relativePath ? '...' : 'Télécharger'}
                    </button>
                    <span className="px-2 py-0.5 rounded bg-neutral-800 text-neutral-300 text-[10px] font-mono">
                      SHA-256 : {preview.sha256.slice(0, 10)}…
                    </span>
                  </>
                )}
              </div>
            </div>

            {loadingPreview && (
              <div className="flex-1 flex items-center justify-center text-xs text-neutral-400">
                Chargement sécurisé du contenu...
              </div>
            )}

            {previewError && (
              <div className="p-3 rounded-xl bg-red-950/60 border border-red-800 text-red-200 text-xs">
                {previewError}
              </div>
            )}

            {!loadingPreview && !previewError && preview && (
              <div className="flex-1 flex flex-col min-h-0">
                <div className="mb-2 flex items-center justify-between text-[10px] text-neutral-400 bg-neutral-900 px-2.5 py-1.5 rounded-lg">
                  <span>Source : {previewSourceLabel}</span>
                  <span>{preview.base64Content ? 'Aperçu image' : 'Rendu inerte (aucun script exécuté)'}</span>
                </div>
                {preview.base64Content ? (
                  <div className="flex-1 overflow-auto p-4 rounded-xl bg-neutral-900 flex items-center justify-center">
                    <img
                      src={`data:${preview.mimeType};base64,${preview.base64Content}`}
                      alt={preview.relativePath}
                      className="max-h-[420px] max-w-full object-contain rounded border border-neutral-800 shadow"
                    />
                  </div>
                ) : (
                  <pre className="flex-1 overflow-auto p-3 rounded-xl bg-neutral-900 text-[11px] font-mono text-neutral-200 leading-relaxed whitespace-pre-wrap break-all">
                    <code>{preview.contentText}</code>
                  </pre>
                )}
              </div>
            )}

            {!loadingPreview && !previewError && !preview && (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-6 text-xs text-neutral-500">
                <FileCode className="w-8 h-8 text-neutral-700 mb-2" />
                <p>
                  Cliquez sur « Aperçu » à côté d’un fichier compatible (HTML, CSS, JS, TXT, JSON, XML, SVG) pour inspecter son code source sans l’exécuter.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 7. Historique des récupérations / sauvegardes versionnées */}
      {selectedRouterId && (
        <div className="bg-white rounded-2xl border border-neutral-200 p-5 shadow-2xs space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <History className="w-5 h-5 text-amber-600" />
              <div>
                <h2 className="text-sm font-black text-neutral-900 uppercase tracking-wider">
                  Historique des récupérations dans MIKXALINK ({backups.length})
                </h2>
                <p className="text-xs text-neutral-500">
                  Chaque récupération crée une nouvelle version horodatée sans écraser les versions précédentes.
                </p>
              </div>
            </div>
          </div>

          {loadingBackups ? (
            <div className="text-xs text-neutral-400 py-4">
              Chargement de l’historique des sauvegardes...
            </div>
          ) : backups.length === 0 ? (
            <div className="p-4 rounded-xl bg-neutral-50 border border-dashed border-neutral-200 text-xs text-neutral-500">
              Aucune sauvegarde enregistrée pour ce routeur. Cliquez sur « Récupérer le portail » pour créer la version v1.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-6 space-y-2">
                {backups.map((b) => {
                  const isSelected = selectedBackup?.id === b.id;
                  return (
                    <div
                      key={b.id}
                      onClick={() => setSelectedBackup(b)}
                      className={`p-3.5 rounded-xl border transition-all cursor-pointer ${
                        isSelected
                          ? 'border-brand-cobalt bg-brand-cobalt-soft/60 shadow-2xs'
                          : 'border-neutral-200 hover:bg-neutral-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded-md bg-brand-navy text-[#FFC247] text-xs font-black">
                            v{b.version}
                          </span>
                          <span className="text-xs font-bold text-neutral-900">
                            {new Date(b.retrievedAt).toLocaleString('fr-FR')}
                          </span>
                        </div>

                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            b.status === 'completed'
                              ? 'bg-emerald-100 text-emerald-800'
                              : b.status === 'completed_with_warnings'
                                ? 'bg-amber-100 text-amber-900'
                                : b.status === 'in_progress'
                                  ? 'bg-sky-100 text-sky-800'
                                  : 'bg-red-100 text-red-800'
                          }`}
                        >
                          {b.status === 'completed'
                            ? 'Complet & Intègre'
                            : b.status === 'completed_with_warnings'
                              ? 'Complet (avec limites API v6)'
                              : b.status === 'in_progress'
                                ? 'En cours…'
                                : 'Échoué / Annulé'}
                        </span>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-neutral-600">
                        <span>Dossier : /{b.hotspotDirectory}</span>
                        <span>•</span>
                        <span>
                          {b.filesSavedCount}/{b.totalFilesDiscovered} fichier(s) récupéré(s)
                        </span>
                        <span>•</span>
                        <span>{formatBytes(b.totalBytesSaved)}</span>
                        {b.hasMainLoginFile && (
                          <span className="text-emerald-700 font-bold">• login.html inclus</span>
                        )}
                      </div>

                      {b.errorMessage && (
                        <p className="mt-1.5 text-[11px] text-red-600 font-medium whitespace-pre-line break-words">
                          Erreur : {b.errorMessage}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Détail des fichiers d'une sauvegarde sélectionnée */}
              <div className="lg:col-span-6 bg-neutral-50 rounded-xl border border-neutral-200 p-4 max-h-80 overflow-y-auto">
                {selectedBackup ? (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between border-b border-neutral-200 pb-2">
                      <div>
                        <h3 className="text-xs font-black text-neutral-900 uppercase">
                          Fichiers de la sauvegarde v{selectedBackup.version} ({selectedBackup.id})
                        </h3>
                        <p className="text-[11px] text-neutral-500 font-mono">
                          Stockage : {selectedBackup.storagePath || 'N/A'}
                        </p>
                      </div>
                    </div>

                    <div className="divide-y divide-neutral-200/70">
                      {selectedBackup.files.map((file) => (
                        <div
                          key={file.relativePath}
                          className="py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-mono font-bold text-neutral-800 truncate block">
                              {file.relativePath}
                            </span>
                            <span className="text-[10px] text-neutral-500">
                              {formatBytes(file.sizeBytes)} • Statut : {file.status}
                              {file.sha256 ? ` • SHA-256 : ${file.sha256.slice(0, 8)}…` : ''}
                            </span>
                          </div>

                          {file.status === 'saved' && (
                            <button
                              type="button"
                              onClick={() =>
                                void handlePreviewBackupFile(
                                  selectedBackup,
                                  file.relativePath
                                )
                              }
                              className="px-2.5 py-1 rounded-lg bg-white border border-neutral-300 text-[11px] font-bold text-neutral-800 hover:bg-neutral-100 shrink-0 cursor-pointer"
                            >
                              Prévisualiser v{selectedBackup.version}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-neutral-400 py-12">
                    Cliquez sur une version dans l’historique pour inspecter les fichiers sauvegardés.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
