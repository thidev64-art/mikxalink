import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { EditorView, basicSetup } from 'codemirror';
import { EditorState, Compartment, Transaction } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { javascript } from '@codemirror/lang-javascript';
import { oneDark } from '@codemirror/theme-one-dark';

/**
 * Éditeur de code du studio de portail captif (CodeMirror 6).
 * Chargé à la demande (React.lazy) pour ne pas alourdir le reste de l'application.
 */
export interface PortalCodeEditorHandle {
  /** Insère du texte à la position du curseur (remplace la sélection). */
  insertAtCursor: (text: string) => void;
  focus: () => void;
  /** Sélectionne une portion du texte et la fait défiler à l'écran. */
  revealRange: (from: number, to: number) => void;
}

interface PortalCodeEditorProps {
  /** Identifie le document : changer de fichier recrée l'état (historique d'annulation séparé). */
  docId: string;
  value: string;
  onChange: (value: string) => void;
  onSave?: () => void;
  className?: string;
}

function languageFor(path: string) {
  const lower = path.toLowerCase();
  if (lower.endsWith('.css')) return css();
  if (lower.endsWith('.js') || lower.endsWith('.json')) return javascript();
  return html();
}

const PortalCodeEditor = forwardRef<PortalCodeEditorHandle, PortalCodeEditorProps>(
  function PortalCodeEditor({ docId, value, onChange, onSave, className }, ref) {
    const hostRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const onChangeRef = useRef(onChange);
    const onSaveRef = useRef(onSave);
    const applyingExternalRef = useRef(false);
    onChangeRef.current = onChange;
    onSaveRef.current = onSave;

    useImperativeHandle(ref, () => ({
      insertAtCursor(text: string) {
        const view = viewRef.current;
        if (!view) return;
        const { from, to } = view.state.selection.main;
        view.dispatch({
          changes: { from, to, insert: text },
          selection: { anchor: from + text.length },
          scrollIntoView: true,
        });
        view.focus();
      },
      focus() {
        viewRef.current?.focus();
      },
      revealRange(from: number, to: number) {
        const view = viewRef.current;
        if (!view) return;
        const len = view.state.doc.length;
        const a = Math.max(0, Math.min(from, len));
        const b = Math.max(a, Math.min(to, len));
        view.dispatch({
          selection: { anchor: a, head: b },
          effects: EditorView.scrollIntoView(a, { y: 'center' }),
        });
      },
    }));

    // Un état par fichier : langage, historique et curseur propres à chaque document
    useEffect(() => {
      if (!hostRef.current) return;
      const language = new Compartment();
      const view = new EditorView({
        parent: hostRef.current,
        state: EditorState.create({
          doc: value,
          extensions: [
            basicSetup,
            keymap.of([
              indentWithTab,
              {
                key: 'Mod-s',
                preventDefault: true,
                run: () => {
                  onSaveRef.current?.();
                  return true;
                },
              },
            ]),
            language.of(languageFor(docId)),
            oneDark,
            EditorView.lineWrapping,
            EditorView.theme({
              '&': { height: '100%', fontSize: '12.5px' },
              '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
            }),
            EditorView.updateListener.of((update) => {
              if (update.docChanged && !applyingExternalRef.current) {
                onChangeRef.current(update.state.doc.toString());
              }
            }),
          ],
        }),
      });
      viewRef.current = view;
      return () => {
        view.destroy();
        viewRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [docId]);

    // Contenu remplacé de l'extérieur (rechargement après enregistrement, réinitialisation)
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const current = view.state.doc.toString();
      if (current !== value) {
        // Remplacement venu de l'extérieur : ni « modifié », ni annulable vers l'ancien fichier
        applyingExternalRef.current = true;
        try {
          view.dispatch({
            changes: { from: 0, to: current.length, insert: value },
            annotations: Transaction.addToHistory.of(false),
          });
        } finally {
          applyingExternalRef.current = false;
        }
      }
    }, [value]);

    return <div ref={hostRef} className={className} />;
  }
);

export default PortalCodeEditor;
