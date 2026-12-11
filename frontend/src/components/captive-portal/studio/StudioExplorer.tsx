import React, { useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileCode,
  FileText,
  Folder,
  FolderOpen,
  Image,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import type { HotspotDraftFileRecord } from '@/services/captivePortalEditorService';
import { formatBytes } from './assetUpload';

/** Au-delà, le portail devient lent à charger sur les petits routeurs. */
const RECOMMENDED_PORTAL_BYTES = 1024 * 1024;

interface TreeNode {
  name: string;
  path: string;
  file?: HotspotDraftFileRecord;
  children: TreeNode[];
}

function buildTree(files: HotspotDraftFileRecord[]): TreeNode {
  const root: TreeNode = { name: '', path: '', children: [] };
  for (const file of files) {
    const parts = file.relativePath.split('/');
    let node = root;
    parts.forEach((part, i) => {
      const path = parts.slice(0, i + 1).join('/');
      let child = node.children.find((c) => c.name === part && Boolean(c.file) === (i === parts.length - 1));
      if (!child) {
        child = { name: part, path, children: [], file: i === parts.length - 1 ? file : undefined };
        node.children.push(child);
      }
      node = child;
    });
  }
  const sort = (n: TreeNode) => {
    n.children.sort((a, b) => {
      if (!a.file !== !b.file) return a.file ? 1 : -1;
      if (a.name.toLowerCase() === 'login.html') return -1;
      if (b.name.toLowerCase() === 'login.html') return 1;
      return a.name.localeCompare(b.name);
    });
    n.children.forEach(sort);
  };
  sort(root);
  return root;
}

function folderSize(node: TreeNode): number {
  return node.file ? node.file.sizeBytes : node.children.reduce((s, c) => s + folderSize(c), 0);
}

function FileIcon({ file }: { file: HotspotDraftFileRecord }): React.JSX.Element {
  if (file.category === 'image') return <Image className="w-3.5 h-3.5 text-emerald-500 shrink-0" />;
  if (file.category === 'html') return <FileCode className="w-3.5 h-3.5 text-orange-500 shrink-0" />;
  if (file.category === 'css') return <FileCode className="w-3.5 h-3.5 text-sky-500 shrink-0" />;
  if (file.category === 'javascript') return <FileCode className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
  return <FileText className="w-3.5 h-3.5 text-neutral-400 shrink-0" />;
}

export function StudioExplorer({
  files,
  activeFile,
  dirtyPaths,
  onOpen,
  onUpload,
  onRename,
  onDelete,
  isUploading,
  onNewFile,
}: {
  files: HotspotDraftFileRecord[];
  activeFile: string;
  dirtyPaths: Set<string>;
  onOpen: (file: HotspotDraftFileRecord) => void;
  onUpload: (files: File[]) => void;
  onRename: (from: string, to: string) => Promise<void>;
  onDelete: (path: string) => Promise<void>;
  isUploading: boolean;
  onNewFile: () => void;
}): React.JSX.Element {
  const tree = useMemo(() => buildTree(files), [files]);
  const total = useMemo(() => files.reduce((s, f) => s + f.sizeBytes, 0), [files]);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [renaming, setRenaming] = useState<{ path: string; value: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const toggle = (path: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const submitRename = async () => {
    if (!renaming) return;
    const from = renaming.path;
    const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
    const to = dir + renaming.value.trim();
    setRenaming(null);
    if (to !== from && renaming.value.trim()) await onRename(from, to);
  };

  const renderNode = (node: TreeNode, depth: number): React.ReactNode => {
    const pad = { paddingLeft: 8 + depth * 12 };
    if (!node.file) {
      const isOpen = open.has(node.path);
      return (
        <div key={`d:${node.path}`}>
          <button
            type="button"
            onClick={() => toggle(node.path)}
            style={pad}
            className="w-full flex items-center gap-1 pr-2 py-1 text-[12px] text-neutral-700 hover:bg-neutral-100 rounded"
          >
            {isOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            {isOpen ? <FolderOpen className="w-3.5 h-3.5 text-neutral-500" /> : <Folder className="w-3.5 h-3.5 text-neutral-500" />}
            <span className="truncate flex-1 text-left">{node.name}</span>
            <span className="text-[10px] text-neutral-400">{formatBytes(folderSize(node))}</span>
          </button>
          {isOpen && node.children.map((c) => renderNode(c, depth + 1))}
        </div>
      );
    }
    const file = node.file;
    const isMain = file.relativePath.toLowerCase() === 'login.html';
    const isActive = file.relativePath === activeFile;
    if (renaming?.path === file.relativePath) {
      return (
        <div key={`f:${node.path}`} style={pad} className="pr-2 py-0.5">
          <input
            autoFocus
            value={renaming.value}
            onChange={(e) => setRenaming({ path: renaming.path, value: e.target.value })}
            onBlur={() => void submitRename()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submitRename();
              if (e.key === 'Escape') setRenaming(null);
            }}
            className="w-full text-[12px] px-1.5 py-0.5 border border-blue-400 rounded outline-none"
          />
        </div>
      );
    }
    if (confirmDelete === file.relativePath) {
      return (
        <div key={`f:${node.path}`} style={pad} className="pr-2 py-1 text-[11px] bg-red-50 rounded flex items-center gap-2">
          <span className="flex-1 truncate text-red-700">Supprimer {node.name} ?</span>
          <button
            type="button"
            className="text-red-700 font-semibold"
            onClick={() => {
              setConfirmDelete(null);
              void onDelete(file.relativePath);
            }}
          >
            Oui
          </button>
          <button type="button" className="text-neutral-600" onClick={() => setConfirmDelete(null)}>
            Non
          </button>
        </div>
      );
    }
    return (
      <div
        key={`f:${node.path}`}
        style={pad}
        className={`group flex items-center gap-1.5 pr-1 py-1 rounded cursor-pointer text-[12px] ${
          isActive ? 'bg-blue-50 text-blue-800' : 'text-neutral-700 hover:bg-neutral-100'
        }`}
        onClick={() => onOpen(file)}
        title={`${file.relativePath} — ${formatBytes(file.sizeBytes)}`}
      >
        <span className="w-3" />
        <FileIcon file={file} />
        <span className={`truncate flex-1 ${isMain ? 'font-semibold' : ''}`}>{node.name}</span>
        {dirtyPaths.has(file.relativePath) && <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" title="Modifié, non enregistré" />}
        {!isMain && (
          <span className="hidden group-hover:flex items-center gap-0.5">
            <button
              type="button"
              title="Renommer"
              className="p-0.5 rounded hover:bg-neutral-200"
              onClick={(e) => {
                e.stopPropagation();
                setRenaming({ path: file.relativePath, value: node.name });
              }}
            >
              <Pencil className="w-3 h-3" />
            </button>
            <button
              type="button"
              title="Supprimer"
              className="p-0.5 rounded hover:bg-red-100 text-red-600"
              onClick={(e) => {
                e.stopPropagation();
                setConfirmDelete(file.relativePath);
              }}
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </span>
        )}
      </div>
    );
  };

  const pct = Math.min(100, Math.round((total / RECOMMENDED_PORTAL_BYTES) * 100));
  const tooHeavy = total > RECOMMENDED_PORTAL_BYTES;

  return (
    <div
      className={`flex flex-col min-h-0 ${isDragOver ? 'ring-2 ring-inset ring-blue-400 bg-blue-50/40' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setIsDragOver(true);
        }
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        const dropped = Array.from(e.dataTransfer.files || []);
        if (dropped.length) onUpload(dropped);
      }}
    >
      <div className="flex items-center justify-between px-3 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">Fichiers</span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={onNewFile}
          className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded bg-neutral-100 hover:bg-neutral-200 text-neutral-700"
          title="Créer un fichier HTML, CSS ou JS"
        >
          <Plus className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={isUploading}
          className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded bg-neutral-100 hover:bg-neutral-200 text-neutral-700 disabled:opacity-60"
          title="Ajouter des images ou des polices (vous pouvez aussi les glisser ici)"
        >
          {isUploading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Upload className="w-3 h-3" />}
          Importer
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/*,.woff,.woff2,.ttf,.ico,.svg"
          className="hidden"
          onChange={(e) => {
            const picked = Array.from(e.target.files || []);
            e.target.value = '';
            if (picked.length) onUpload(picked);
          }}
        />
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto px-1 pb-2">{tree.children.map((c) => renderNode(c, 0))}</div>
      <div className="px-3 py-2 border-t border-neutral-200 text-[11px] text-neutral-600">
        <div className="flex justify-between mb-1">
          <span>Poids du portail</span>
          <span className={tooHeavy ? 'text-amber-700 font-semibold' : ''}>{formatBytes(total)}</span>
        </div>
        <div className="h-1.5 rounded bg-neutral-200 overflow-hidden">
          <div className={`h-full ${tooHeavy ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-1 text-[10px] text-neutral-500 leading-snug">
          {tooHeavy
            ? 'Plus de 1 Mo : le portail sera lent à s’afficher chez vos clients. Supprimez les dossiers et images inutiles.'
            : 'Glissez vos images ici : les photos sont allégées automatiquement.'}
        </p>
      </div>
    </div>
  );
}
