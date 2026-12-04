import { closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, indentOnInput, indentUnit } from '@codemirror/language';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { Annotation, EditorState, Compartment } from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder,
  rectangularSelection,
  crosshairCursor,
} from '@codemirror/view';
import type { Diagnostic } from '@diagrammar/core';
import { Copy, FileCodeCorner, WandSparkles } from 'lucide-react';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { addAgentLines, agentLines, colorChips, completion, flashLines, flashedLines, pushDiagnostics, setAgentLines, setSyncedLines, syncedLines, type CompletionDeps } from '../lib/cm/extensions';
import { diagrammar } from '../lib/cm/language';
import { minimalChange } from '../lib/diff';
import { IconButton } from './ui';

/** Marks transactions that come from outside (canvas edits, undo, remote changes) so they aren't echoed back. */
const External = Annotation.define<boolean>();

export interface CodePaneHandle {
  /** Replace the document with a minimal change (keeps cursor and scroll). */
  setDoc(text: string): void;
  /** Load a new document (new diagram): resets selection and scroll. */
  load(text: string): void;
  /** Highlight declaration lines (canvas selection) and optionally scroll the first into view. */
  syncLines(lines: number[], scroll: boolean): void;
  flash(lines: number[]): void;
  /** Mark lines an agent changed (pink) until clearAgentLines; added to those already marked. */
  markAgentLines(lines: number[]): void;
  clearAgentLines(): void;
  setDiagnostics(d: Diagnostic[]): void;
  goTo(line: number, col?: number): void;
  /** Show a line without taking focus: scrolled into view, the cursor and the synced-line mark on it. */
  show(line: number): void;
  focus(): void;
  hasFocus(): boolean;
}

export interface CodePaneProps {
  onChange: (text: string) => void;
  onCursor: (line: number, col: number) => void;
  /** Every caret move (Ln / Col in the problems strip), from typing, clicks or goTo. */
  onCaret?: (line: number, col: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  completion: CompletionDeps;
  readOnly?: boolean;
}

export const CodePane = forwardRef<CodePaneHandle, CodePaneProps>(function CodePane(props, ref) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const readOnly = useRef(new Compartment());

  useEffect(() => {
    const p = () => propsRef.current;
    const state = EditorState.create({
      doc: '',
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        drawSelection(),
        rectangularSelection(),
        crosshairCursor(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        highlightSelectionMatches(),
        indentUnit.of('  '),
        EditorState.tabSize.of(2),
        diagrammar(),
        EditorView.lineWrapping,
        completion(p().completion),
        syncedLines,
        agentLines,
        flashedLines,
        colorChips,
        placeholder('Start typing… e.g.  api: API server  then  web -> api'),
        EditorView.contentAttributes.of({ 'aria-label': 'Diagram source' }),
        readOnly.current.of(EditorState.readOnly.of(!!p().readOnly)),
        keymap.of([
          { key: 'Mod-z', run: () => (p().onUndo(), true), preventDefault: true },
          { key: 'Mod-Shift-z', run: () => (p().onRedo(), true), preventDefault: true },
          { key: 'Mod-y', run: () => (p().onRedo(), true), preventDefault: true },
          { key: 'Mod-s', run: () => (p().onSave(), true), preventDefault: true },
          ...closeBracketsKeymap,
          ...completionKeymap,
          ...searchKeymap,
          indentWithTab,
          ...defaultKeymap,
        ]),
        EditorView.updateListener.of((u) => {
          const external = u.transactions.some((tr) => tr.annotation(External));
          if (u.selectionSet || u.docChanged) {
            const h = u.state.selection.main.head;
            const ln = u.state.doc.lineAt(h);
            p().onCaret?.(ln.number, h - ln.from + 1);
          }
          if (u.docChanged && !external) p().onChange(u.state.doc.toString());
          if (u.selectionSet && !external && (u.docChanged || u.transactions.some((tr) => tr.isUserEvent('select') || tr.isUserEvent('input') || tr.isUserEvent('delete')) || u.focusChanged)) {
            const head = u.state.selection.main.head;
            const line = u.state.doc.lineAt(head);
            p().onCursor(line.number, head - line.from + 1);
          }
        }),
        EditorView.domEventHandlers({
          mouseup: (_e, view) => {
            const head = view.state.selection.main.head;
            const line = view.state.doc.lineAt(head);
            p().onCursor(line.number, head - line.from + 1);
            return false;
          },
        }),
      ],
    });
    const view = new EditorView({ state, parent: host.current! });
    viewRef.current = view;
    return () => view.destroy();
  }, []);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: readOnly.current.reconfigure(EditorState.readOnly.of(!!props.readOnly)) });
  }, [props.readOnly]);

  useImperativeHandle(
    ref,
    () => ({
      setDoc(text) {
        const v = viewRef.current;
        if (!v) return;
        const ch = minimalChange(v.state.doc.toString(), text);
        if (ch) v.dispatch({ changes: ch, annotations: External.of(true) });
      },
      load(text) {
        const v = viewRef.current;
        if (!v) return;
        v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text }, selection: { anchor: 0 }, annotations: External.of(true), scrollIntoView: true });
      },
      syncLines(lines, scroll) {
        const v = viewRef.current;
        if (!v) return;
        const valid = lines.filter((l) => l >= 1 && l <= v.state.doc.lines);
        const effects = [setSyncedLines.of(valid)];
        if (scroll && valid.length) {
          const pos = v.state.doc.line(Math.min(...valid)).from;
          v.dispatch({ effects: [...effects, EditorView.scrollIntoView(pos, { y: 'center' })] });
        } else v.dispatch({ effects });
      },
      flash(lines) {
        const v = viewRef.current;
        if (!v) return;
        v.dispatch({ effects: flashLines.of(lines) });
        setTimeout(() => viewRef.current?.dispatch({ effects: flashLines.of([]) }), 1600);
      },
      markAgentLines(lines) {
        viewRef.current?.dispatch({ effects: addAgentLines.of(lines) });
      },
      clearAgentLines() {
        viewRef.current?.dispatch({ effects: setAgentLines.of([]) });
      },
      setDiagnostics(d) {
        if (viewRef.current) pushDiagnostics(viewRef.current, d);
      },
      goTo(line, col = 1) {
        const v = viewRef.current;
        if (!v) return;
        const l = v.state.doc.line(Math.min(Math.max(1, line), v.state.doc.lines));
        const pos = Math.min(l.to, l.from + col - 1);
        v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
        v.focus();
      },
      show(line) {
        const v = viewRef.current;
        if (!v) return;
        const l = v.state.doc.line(Math.min(Math.max(1, line), v.state.doc.lines));
        // Not a user event and no focus change: the selection (the row's table) stays as it is.
        v.dispatch({ selection: { anchor: l.from }, effects: [setSyncedLines.of([l.number]), EditorView.scrollIntoView(l.from, { y: 'center' })] });
      },
      focus() {
        viewRef.current?.focus();
      },
      hasFocus() {
        return !!viewRef.current?.hasFocus;
      },
    }),
    [],
  );

  return <div className="code-host" ref={host} data-testid="code" />;
});

/** The code pane's header: the file, its length, Format and Copy. */
export function CodeHeader(props: { name: string | null; lines: number; onFormat: () => void; onCopy: () => void; readOnly?: boolean }) {
  const base = props.name ? props.name.slice(props.name.lastIndexOf('/') + 1) : '';
  return (
    <div className="code-head">
      <div className="code-tab" title={props.name ? `${props.name}.dg` : undefined}>
        <FileCodeCorner size={14} />
        <span className="ellipsis">{base ? `${base}.dg` : '—'}</span>
      </div>
      <span className="code-lines">
        {props.lines} line{props.lines === 1 ? '' : 's'}
      </span>
      <IconButton label="Format" tip="Format (re-indent)" size="sm" onClick={props.onFormat} disabled={props.readOnly}>
        <WandSparkles size={14} />
      </IconButton>
      <IconButton label="Copy source" size="sm" onClick={props.onCopy}>
        <Copy size={14} />
      </IconButton>
    </div>
  );
}
