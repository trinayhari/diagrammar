import { closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, indentOnInput, indentUnit } from '@codemirror/language';
import { lintGutter } from '@codemirror/lint';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { Annotation, EditorState, Compartment } from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder,
  rectangularSelection,
  crosshairCursor,
} from '@codemirror/view';
import type { Diagnostic } from '@diagrammar/core';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { colorChips, completion, flashLines, flashedLines, pushDiagnostics, setSyncedLines, syncedLines, type CompletionDeps } from '../lib/cm/extensions';
import { diagrammar } from '../lib/cm/language';
import { minimalChange } from '../lib/diff';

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
  setDiagnostics(d: Diagnostic[]): void;
  goTo(line: number, col?: number): void;
  focus(): void;
  hasFocus(): boolean;
}

export interface CodePaneProps {
  onChange: (text: string) => void;
  onCursor: (line: number, col: number) => void;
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
        highlightActiveLine(),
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
        lintGutter(),
        syncedLines,
        flashedLines,
        colorChips,
        placeholder('Start typing… e.g.  api: API server  then  web -> api'),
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
