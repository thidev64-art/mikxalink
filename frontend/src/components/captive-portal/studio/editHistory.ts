/**
 * Historique annuler / rétablir du studio : chaque entrée garde le contenu d'un fichier avant et après
 * une modification. Les frappes rapprochées d'une même source (code, texte de l'inspecteur) sont
 * regroupées en une seule étape pour qu'un « Annuler » ne retire pas une lettre à la fois.
 */
export interface HistoryEntry {
  path: string;
  before: string;
  after: string;
  /** Libellé court affiché dans l'infobulle des boutons (« Déplacer », « Modèle »…). */
  label?: string;
  /** Source regroupable (ex. « code ») ; absente = jamais fusionnée. */
  group?: string;
  at: number;
}

export interface EditHistory {
  undo: HistoryEntry[];
  redo: HistoryEntry[];
}

export const EMPTY_HISTORY: EditHistory = { undo: [], redo: [] };
export const MAX_HISTORY = 100;
export const MERGE_WINDOW_MS = 1000;

export function recordEdit(
  history: EditHistory,
  edit: Omit<HistoryEntry, 'at'>,
  now: number = Date.now()
): EditHistory {
  if (edit.before === edit.after) return history;
  const last = history.undo[history.undo.length - 1];
  if (last && edit.group && last.group === edit.group && last.path === edit.path && now - last.at < MERGE_WINDOW_MS) {
    const merged: HistoryEntry = { ...last, after: edit.after, at: now };
    // Retour exact au point de départ : l'étape disparaît
    const undo = merged.before === merged.after ? history.undo.slice(0, -1) : [...history.undo.slice(0, -1), merged];
    return { undo, redo: [] };
  }
  const undo = [...history.undo, { ...edit, at: now }];
  return { undo: undo.length > MAX_HISTORY ? undo.slice(undo.length - MAX_HISTORY) : undo, redo: [] };
}

/** Étape à annuler : appliquer entry.before au fichier entry.path. */
export function takeUndo(history: EditHistory): { history: EditHistory; entry: HistoryEntry } | null {
  const entry = history.undo[history.undo.length - 1];
  if (!entry) return null;
  return { entry, history: { undo: history.undo.slice(0, -1), redo: [...history.redo, entry] } };
}

/** Étape à rétablir : appliquer entry.after au fichier entry.path. */
export function takeRedo(history: EditHistory): { history: EditHistory; entry: HistoryEntry } | null {
  const entry = history.redo[history.redo.length - 1];
  if (!entry) return null;
  return { entry, history: { undo: [...history.undo, entry], redo: history.redo.slice(0, -1) } };
}

/** Un fichier supprimé ou renommé : retirer ou renommer ses étapes. */
export function forgetPath(history: EditHistory, path: string, renamedTo?: string): EditHistory {
  const fix = (list: HistoryEntry[]) =>
    renamedTo
      ? list.map((e) => (e.path === path ? { ...e, path: renamedTo } : e))
      : list.filter((e) => e.path !== path);
  return { undo: fix(history.undo), redo: fix(history.redo) };
}
