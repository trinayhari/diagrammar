import { THEME_DEFS, parse, renderSvg, type EditOp, type Layout, type Point, type Shape, type SourceFile } from '@diagrammar/core';
import { Import, MousePointerClick } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, type CanvasHandle } from './components/Canvas';
import { CodePane, type CodePaneHandle } from './components/CodePane';
import { ConfirmDialog, ConnectDialog, DiffDialog, NewDiagramDialog, ShortcutsDialog } from './components/dialogs';
import { iconMarkup } from './components/glyphs';
import { HistoryPanel, type HistoryPreview } from './components/HistoryPanel';
import { ImportDialog } from './components/ImportDialog';
import { Inspector } from './components/Inspector';
import { Banners, PreviewBanner, ProblemsStrip } from './components/Banners';
import { Sidebar } from './components/Sidebar';
import { Toolbar, ZoomControls } from './components/Toolbar';
import { TopBar, type Appearance, type LayoutMode } from './components/TopBar';
import { Button, cx, useCopy, useToast } from './components/ui';
import { detectBackend, NotFoundError, type Backend, type DiagramMeta } from './lib/backend';
import { addGroupOps, addNodeOps, commitMove, deleteOps, draggedNodes, duplicateOps, tryApply } from './lib/canvasOps';
import { diffLines, merge3 } from './lib/diff';
import { IconCache, LayoutEngine, parseCached, displayTheme, svgFor, viewDiagnostics, type View } from './lib/engine';
import { INTEROP_EXPORTS, download, exportFileName, exportInterop, svgToPng } from './lib/exporters';
import { changedElements, elementsAtPos, lineOf, parseRefKey, pruneSelection, refKey, sameSelection, type Selection } from './lib/model';
import { dragHasFiles, filesFromDrop } from './lib/importers';
import { focusedControlOwnsKey } from './lib/keynav';
import { DiagramSession, type SessionSnapshot } from './lib/session';
import { UndoStack } from './lib/undo';
import { clamp, kbd, modKey, sleep, timeAgo } from './lib/util';
import { WELCOME_SOURCE } from './lib/welcome';

const rebaseMerge = (base: string, mine: string, theirs: string) => {
  const m = merge3(base, mine, theirs);
  return m.ok ? m.source : null;
};

type DialogState = null | { kind: 'new' } | { kind: 'import'; files?: SourceFile[] } | { kind: 'connect' } | { kind: 'delete'; name: string } | { kind: 'diff' } | { kind: 'shortcuts' };
type Origin = 'code' | 'canvas' | 'undo' | 'remote' | 'load' | 'restore';

function useLocalState<T>(key: string, initial: T): [T, (v: T | ((p: T) => T)) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (next: T | ((p: T) => T)) =>
      setV((prev) => {
        const val = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        try {
          localStorage.setItem(key, JSON.stringify(val));
        } catch {
          /* private mode */
        }
        return val;
      }),
    [key],
  );
  return [v, set];
}

/** `/d/<name>` → name */
function nameFromPath(path = location.pathname): string | null {
  const m = /^\/d\/(.+)$/.exec(path);
  if (!m) return null;
  return m[1]
    .split('/')
    .map((s) => decodeURIComponent(s))
    .join('/')
    .replace(/\.(dg|fd)$/, '');
}
const pathFor = (name: string) => `/d/${name.split('/').map(encodeURIComponent).join('/')}${location.search}`;

export function App() {
  const toast = useToast();
  const copy = useCopy();
  const [backend, setBackend] = useState<Backend | null>(null);
  const [diagrams, setDiagrams] = useState<DiagramMeta[]>([]);
  const [connected, setConnected] = useState(true);
  const sessionRef = useRef<DiagramSession | null>(null);
  const [snap, setSnap] = useState<SessionSnapshot | null>(null);
  const [source, setSource] = useState('');
  const sourceRef = useRef('');
  const [view, setView] = useState<View | null>(null);
  const viewRef = useRef<View | null>(null);
  const [iconTick, setIconTick] = useState(0);
  const [selection, setSelection] = useState<Selection>([]);
  const selRef = useRef<Selection>([]);
  const [flash, setFlash] = useState<{ keys: Selection; seq: number }>({ keys: [], seq: 0 });
  const [mode, setMode] = useLocalState<LayoutMode>('diagrammar:mode', 'split');
  const [sidebarOpen, setSidebarOpen] = useLocalState('diagrammar:sidebar', true);
  const [split, setSplit] = useLocalState('diagrammar:split', 0.42);
  const [appearance, setAppearance] = useLocalState<Appearance>('diagrammar:appearance', 'system');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [preview, setPreview] = useState<HistoryPreview | null>(null);
  const [previewView, setPreviewView] = useState<View | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [zoom, setZoom] = useState(1);
  const [inspectorHidden, setInspectorHidden] = useState(false);
  const [undoFlags, setUndoFlags] = useState({ canUndo: false, canRedo: false });
  const [booting, setBooting] = useState(true);
  const [fileDrag, setFileDrag] = useState(false);
  const engine = useMemo(() => new LayoutEngine(), []);
  const icons = useMemo(() => new IconCache((names) => (backendRef.current ? backendRef.current.icons.load(names) : Promise.resolve({}))), []);
  const backendRef = useRef<Backend | null>(null);
  const undo = useRef(new UndoStack({ source: '' }));
  const code = useRef<CodePaneHandle>(null);
  const canvas = useRef<CanvasHandle>(null);
  const mainRef = useRef<HTMLElement>(null);
  const renderSeq = useRef(0);
  const openSeq = useRef(0);
  const renderTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingEdit = useRef<string | null>(null);
  const revealOnRender = useRef<string | null>(null);
  const revealChanged = useRef<Selection | null>(null);
  const scrollCodeOnSelect = useRef(false);

  viewRef.current = view;
  selRef.current = selection;
  const name = snap?.name ?? null;

  // --- Appearance -----------------------------------------------------------------------------
  // The canvas follows it: diagrams without a `theme` directive are drawn dark in dark mode (see displayTheme).
  const [appDark, setAppDark] = useState(() => document.documentElement.dataset.appearance === 'dark');
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const resolved = appearance === 'system' ? (mq.matches ? 'dark' : 'light') : appearance;
      document.documentElement.dataset.appearance = resolved;
      setAppDark(resolved === 'dark');
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [appearance]);

  // --- Rendering ------------------------------------------------------------------------------
  const commitView = useCallback(
    (v: View) => {
      setView(v);
      const pruned = pruneSelection(selRef.current, v.diagram);
      if (pruned !== selRef.current) setSelection(pruned);
      const need = icons.needed(v.diagram);
      if (need.length) void icons.ensure(need).then((changed) => changed && setIconTick((t) => t + 1));
    },
    [icons],
  );

  const scheduleRender = useCallback(
    (src: string, delay: number) => {
      clearTimeout(renderTimer.current);
      const sync = engine.viewSync(src);
      if (sync) {
        renderSeq.current++;
        commitView(sync);
        return;
      }
      renderTimer.current = setTimeout(async () => {
        const seq = ++renderSeq.current;
        const v = await engine.view(src);
        if (seq === renderSeq.current) commitView(v);
      }, delay);
    },
    [engine, commitView],
  );

  const svg = useMemo(() => (view ? svgFor(view, icons, { background: false, theme: displayTheme(view.diagram, appDark) }) : ''), [view, icons, iconTick, appDark]);
  const diagnostics = useMemo(() => (view ? viewDiagnostics(view.diagram, icons) : []), [view, icons, iconTick]);
  useEffect(() => code.current?.setDiagnostics(diagnostics), [diagnostics]);

  const renderLayout = useCallback((layout: Layout) => {
    const v = viewRef.current;
    return v ? renderSvg(v.diagram, layout, { icons: icons.resolver, background: false, theme: displayTheme(v.diagram, appDark) }) : '';
  }, [icons, appDark]);

  // History preview renders separately (read-only).
  useEffect(() => {
    if (!preview) return setPreviewView(null);
    let alive = true;
    void engine.view(preview.source).then(async (v) => {
      await Promise.race([icons.ensure(icons.needed(v.diagram)), sleep(1000)]);
      if (alive) setPreviewView(v);
    });
    return () => {
      alive = false;
    };
  }, [preview, engine, icons]);
  const previewSvg = useMemo(
    () => (previewView ? svgFor(previewView, icons, { background: false, theme: displayTheme(previewView.diagram, appDark) }) : ''),
    [previewView, icons, iconTick, appDark],
  );

  // --- Source changes -------------------------------------------------------------------------
  const refreshUndo = () => setUndoFlags({ canUndo: undo.current.canUndo, canRedo: undo.current.canRedo });

  const applySource = useCallback(
    (next: string, origin: Origin, opts: { coalesce?: string; selection?: Selection } = {}) => {
      if (next === sourceRef.current && origin !== 'load') return;
      const prev = sourceRef.current;
      sourceRef.current = next;
      setSource(next);
      if (origin === 'load') code.current?.load(next);
      else if (origin !== 'code') code.current?.setDoc(next);
      if (origin === 'code') undo.current.push({ source: next }, { coalesce: 'typing' });
      else if (origin === 'load') undo.current.reset(next);
      // Someone else's change isn't an undo step: rebase our history onto it so Cmd+Z never reverts their work.
      else if (origin === 'remote') undo.current.rebase(prev, next, rebaseMerge);
      else if (origin !== 'undo') undo.current.push({ source: next, selection: opts.selection }, { coalesce: opts.coalesce });
      refreshUndo();
      if (origin !== 'remote' && origin !== 'load') sessionRef.current?.edit(next);
      scheduleRender(next, origin === 'code' ? 100 : 0);
    },
    [scheduleRender],
  );

  const applyOps = useCallback(
    (ops: EditOp[], opts: { select?: Selection; editLabel?: string; coalesce?: string } = {}) => {
      if (!ops.length) return;
      const r = tryApply(sourceRef.current, ops);
      if ('error' in r) {
        toast({ message: r.error, hint: r.hint, kind: 'error' });
        return;
      }
      applySource(r.source, 'canvas', { coalesce: opts.coalesce, selection: opts.select });
      if (opts.select) {
        scrollCodeOnSelect.current = true;
        setSelection(opts.select);
      }
      if (opts.editLabel) pendingEdit.current = opts.editLabel;
    },
    [applySource, toast],
  );

  const doUndo = useCallback(() => {
    const e = undo.current.undo();
    if (e) applySource(e.source, 'undo');
    refreshUndo();
  }, [applySource]);
  const doRedo = useCallback(() => {
    const e = undo.current.redo();
    if (e) applySource(e.source, 'undo');
    refreshUndo();
  }, [applySource]);

  // After a render, start a pending inline edit (new node) or reveal a selection.
  useEffect(() => {
    if (!view) return;
    const k = pendingEdit.current;
    if (k && (view.diagram.nodes.some((n) => `node:${n.id}` === k) || view.diagram.groups.some((g) => `group:${g.id}` === k))) {
      pendingEdit.current = null;
      requestAnimationFrame(() => {
        canvas.current?.reveal(k);
        canvas.current?.editLabel(k);
      });
    }
    const rc = revealChanged.current;
    if (rc) {
      revealChanged.current = null;
      requestAnimationFrame(() => canvas.current?.revealAll(rc));
    }
    const r = revealOnRender.current;
    if (r) {
      revealOnRender.current = null;
      canvas.current?.reveal(r);
    }
  }, [view]);

  // Canvas selection → highlight (and scroll to) declaration lines.
  useEffect(() => {
    if (!view) return;
    const lines = selection.map((k) => lineOf(view.diagram, parseRefKey(k))).filter((l): l is number => !!l);
    code.current?.syncLines(lines, scrollCodeOnSelect.current);
    scrollCodeOnSelect.current = false;
  }, [selection, view]);

  const selectFromCanvas = useCallback((sel: Selection) => {
    scrollCodeOnSelect.current = true;
    setInspectorHidden(false);
    setSelection(sel);
  }, []);

  // Code cursor → canvas selection (SyncTeX-style).
  const onCursor = useCallback((line: number, col: number) => {
    const res = parseCached(sourceRef.current);
    const refs = elementsAtPos(res, line, col).map(refKey);
    if (!sameSelection(refs, selRef.current)) {
      setSelection(refs);
      if (refs[0]) {
        if (viewRef.current && pruneSelection([refs[0]], viewRef.current.diagram).length) canvas.current?.reveal(refs[0]);
        else revealOnRender.current = refs[0];
      }
    }
  }, []);

  // --- Sessions -------------------------------------------------------------------------------
  const refreshList = useCallback(async () => {
    const b = backendRef.current;
    if (!b) return;
    try {
      setDiagrams(await b.list());
    } catch {
      /* keep the old list */
    }
  }, []);

  const openDiagram = useCallback(
    async (target: string, opts: { replace?: boolean; push?: boolean } = {}) => {
      const b = backendRef.current;
      if (!b) return false;
      // Only the latest open wins: clicking through the file tree quickly must never pair one diagram's
      // buffer with another's session (which would save it under the wrong name).
      const seq = ++openSeq.current;
      let doc;
      try {
        doc = await b.get(target);
      } catch (e) {
        if (seq !== openSeq.current) return false;
        if (!(e instanceof NotFoundError)) {
          toast({ message: (e as Error).message, kind: 'error' });
          return false;
        }
        // A deleted diagram keeps its history on the server: offer to bring back its last version.
        const past = b.info.kind === 'api' ? await b.history(target).catch(() => []) : [];
        toast({
          message: past.length ? `“${target}” was deleted` : `No diagram named “${target}”`,
          hint: past.length ? `Its history is kept. Last saved ${timeAgo(past[0].at)}.` : undefined,
          kind: past.length ? 'info' : 'error',
          action: past.length ? { label: 'Restore', run: () => void restoreFromHistory(target, past[0].id) } : undefined,
        });
        return false;
      }
      if (seq !== openSeq.current) return false;
      // Fetch icons first so the first paint has them (bounded, so a slow network doesn't block).
      await Promise.race([icons.ensure(icons.needed(parse(doc.source).diagram)), sleep(1200)]);
      if (seq !== openSeq.current) return false;
      // From here on everything is synchronous: the old session stops receiving edits in the same tick the
      // new buffer is loaded, and saves what it had in the background.
      const prev = sessionRef.current;
      if (prev) {
        void prev
          .flush()
          .catch(() => {})
          .then(() => {
            if (prev.dirty) toast({ message: `Unsaved changes in ${prev.name} could not be saved`, hint: prev.error ?? 'Someone else changed it meanwhile; open it again to compare.', kind: 'error' });
            prev.dispose();
          });
      }
      const s = new DiagramSession(b, doc);
      sessionRef.current = s;
      s.on((ev) => {
        if (sessionRef.current !== s) return;
        if (ev.type === 'applied') {
          applySource(ev.source, 'remote');
          const before = parse(ev.before).diagram;
          const after = parse(ev.source).diagram;
          const changed = changedElements(before, after);
          setFlash((f) => ({ keys: changed, seq: f.seq + 1 }));
          revealChanged.current = changed;
          setTimeout(() => setFlash((f) => ({ ...f, keys: [] })), 1800);
          const lines = diffLines(ev.before, ev.source)
            .filter((o) => o.type === 'add')
            .map((o) => o.b!);
          code.current?.flash(lines);
        }
        if (ev.type === 'renamed') {
          history.replaceState(null, '', pathFor(ev.to));
          void refreshList();
        }
        setSnap(s.snapshot());
      });
      setSnap(s.snapshot());
      setSelection([]);
      setPreview(null);
      setView(null);
      try {
        localStorage.setItem('diagrammar:last', doc.name);
      } catch {
        /* ignore */
      }
      if (opts.push !== false) {
        const url = pathFor(doc.name);
        if (location.pathname + location.search !== url) (opts.replace ? history.replaceState : history.pushState).call(history, null, '', url);
      }
      applySource(doc.source, 'load');
      document.title = `${doc.name} · Diagrammar`;
      // Changes made while the icons loaded went to no session; catch up on them.
      void s.resync();
      return true;
    },
    [applySource, icons, refreshList, toast],
  );

  const openFallback = useCallback(
    async (list: DiagramMeta[], replace = true) => {
      const b = backendRef.current!;
      const last = localStorage.getItem('diagrammar:last');
      if (last && list.some((d) => d.name === last)) return openDiagram(last, { replace });
      if (list.length) {
        const recent = [...list].sort((a, c) => new Date(c.updatedAt).getTime() - new Date(a.updatedAt).getTime())[0];
        return openDiagram(recent.name, { replace });
      }
      const doc = await b.create({ name: 'welcome', source: WELCOME_SOURCE }).catch(() => b.get('welcome'));
      await refreshList();
      return openDiagram(doc.name, { replace });
    },
    [openDiagram, refreshList],
  );

  // Boot: pick the backend, open the diagram in the URL (or the last / most recent / welcome).
  useEffect(() => {
    let unsub = () => {};
    let cancelled = false;
    void (async () => {
      const b = await detectBackend();
      // Unmounted meanwhile (StrictMode's double mount, HMR): don't leave an SSE connection behind.
      if (cancelled) return;
      backendRef.current = b;
      setBackend(b);
      let refreshTimer: ReturnType<typeof setTimeout> | undefined;
      let wasConnected = true;
      unsub = b.subscribe((ev) => {
        if (ev.type === 'status') {
          setConnected(ev.connected);
          // Back after a drop: events sent meanwhile are lost, so catch up on the list and the open diagram.
          if (ev.connected && !wasConnected) {
            void refreshList();
            void sessionRef.current?.resync();
          }
          wasConnected = ev.connected;
          return;
        }
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => void refreshList(), 150);
        void sessionRef.current?.handleEvent(ev);
      });
      const list = await b.list().catch(() => [] as DiagramMeta[]);
      setDiagrams(list);
      const wanted = nameFromPath();
      const ok = wanted ? await openDiagram(wanted, { replace: true }) : false;
      if (!ok) await openFallback(list);
      setBooting(false);
    })();
    const onPop = () => {
      const n = nameFromPath();
      if (n && n !== sessionRef.current?.name) void openDiagram(n, { push: false });
    };
    window.addEventListener('popstate', onPop);
    const beforeUnload = (e: BeforeUnloadEvent) => {
      const s = sessionRef.current;
      if (s?.dirty) {
        void s.save({ keepalive: true });
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      cancelled = true;
      unsub();
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, []);

  // --- Workspace actions ----------------------------------------------------------------------
  const createDiagram = async (newName: string, src: string) => {
    const b = backendRef.current!;
    const doc = await b.create({ name: newName, source: src });
    await refreshList();
    await openDiagram(doc.name);
  };

  const renameDiagram = async (from: string, to: string) => {
    const b = backendRef.current!;
    const s = sessionRef.current;
    try {
      if (s && s.name === from) await s.flush();
      const finalName = await b.rename(from, to);
      if (s && s.name === from) {
        s.name = finalName;
        setSnap(s.snapshot());
        history.replaceState(null, '', pathFor(finalName));
        localStorage.setItem('diagrammar:last', finalName);
        document.title = `${finalName} · Diagrammar`;
      }
      await refreshList();
      toast({ message: `Renamed to ${finalName}`, kind: 'success' });
    } catch (e) {
      const err = e as Error & { hint?: string };
      toast({ message: err.message, hint: err.hint, kind: 'error' });
    }
  };

  /** Bring back a deleted diagram from a history snapshot (server mode keeps history after a delete). */
  const restoreFromHistory = async (target: string, id: string) => {
    const b = backendRef.current!;
    try {
      const src = await b.historySource(target, id);
      await createDiagram(target, src);
      toast({ message: `Restored ${target}`, kind: 'success' });
    } catch (e) {
      toast({ message: (e as Error).message, hint: (e as { hint?: string }).hint, kind: 'error' });
    }
  };

  const deleteDiagram = async (target: string) => {
    const b = backendRef.current!;
    const current = sessionRef.current?.name === target ? sessionRef.current : null;
    // Keep the source so the toast can undo the delete (in either mode).
    const kept = current ? current.source : await b.get(target).then((d) => d.source).catch(() => null);
    const isCurrent = !!current;
    // Detach first so its own delete event doesn't raise the "deleted elsewhere" banner; reattach on failure.
    if (current) sessionRef.current = null;
    try {
      await b.remove(target);
    } catch (e) {
      if (current && !sessionRef.current) sessionRef.current = current;
      toast({ message: (e as Error).message, hint: (e as { hint?: string }).hint, kind: 'error' });
      return;
    }
    current?.dispose();
    try {
      const list = await b.list();
      setDiagrams(list);
      if (isCurrent) await openFallback(list);
      toast({
        message: `Deleted ${target}`,
        hint: b.info.kind === 'api' ? 'Its history is kept in .diagrammar/history.' : undefined,
        kind: 'info',
        action: kept !== null ? { label: 'Undo', run: () => void createDiagram(target, kept).catch((e) => toast({ message: (e as Error).message, kind: 'error' })) } : undefined,
      });
    } catch (e) {
      toast({ message: (e as Error).message, kind: 'error' });
    }
  };

  const save = useCallback(() => {
    const s = sessionRef.current;
    if (!s) return;
    if (!s.dirty && s.state === 'saved') {
      toast({ message: 'All changes saved', kind: 'success' });
      return;
    }
    void s.save();
  }, [toast]);

  // --- Canvas actions -------------------------------------------------------------------------
  const deleteSelection = useCallback(() => {
    const v = viewRef.current;
    if (!v || !selRef.current.length) return;
    applyOps(deleteOps(v.diagram, selRef.current), { select: [] });
  }, [applyOps]);

  const onMove = useCallback(
    (positions: Record<string, Point>, coalesce?: string) => {
      const next = commitMove(sourceRef.current, positions);
      applySource(next, 'canvas', { coalesce, selection: selRef.current });
    },
    [applySource],
  );

  const nudge = useCallback(
    (dx: number, dy: number) => {
      const v = viewRef.current;
      if (!v) return;
      const ids = draggedNodes(v.diagram, selRef.current);
      if (!ids.length) return;
      const pos: Record<string, Point> = {};
      for (const id of ids) {
        const b = v.layout.nodes[id];
        if (b) pos[id] = { x: Math.round(b.x + dx), y: Math.round(b.y + dy) };
      }
      onMove(pos, 'nudge');
    },
    [onMove],
  );

  const addNode = (shape: Shape) => {
    const v = viewRef.current;
    if (!v) return;
    const { ops, id } = addNodeOps(v.diagram, { shape });
    applyOps(ops, { select: [`node:${id}`], editLabel: `node:${id}` });
  };

  const addGroup = () => {
    const v = viewRef.current;
    if (!v) return;
    const { ops, id } = addGroupOps(v.diagram, selRef.current);
    applyOps(ops, { select: [`group:${id}`], editLabel: `group:${id}` });
  };

  const setDirective = (key: 'theme' | 'direction', value: string) => {
    if (!viewRef.current) return;
    // The default value is written by leaving the directive out, which keeps the source minimal. A theme of
    // "auto" is no directive (drawn in the app's appearance); "default" is written out, so it stays light.
    const isDefault = (key === 'theme' && value === 'auto') || (key === 'direction' && value === 'right');
    applyOps([{ op: 'set', key, value: isDefault ? null : value }]);
  };

  const doExport = async (f: 'svg' | 'png' | 'drawio' | 'excalidraw' | 'mermaid' | 'copy-source' | 'copy-svg') => {
    const v = viewRef.current;
    if (!v || !name) return;
    try {
      if (f === 'copy-source') return void copy(sourceRef.current, 'Source copied');
      await icons.ensure(icons.needed(v.diagram));
      const full = svgFor(v, icons, { background: true });
      if (f === 'copy-svg') return void copy(full, 'SVG copied');
      if (f === 'svg') download(exportFileName(name, 'svg'), full, 'image/svg+xml');
      else if (f === 'png') download(exportFileName(name, 'png'), await svgToPng(full, 2));
      else {
        const fmt = INTEROP_EXPORTS[f];
        download(exportFileName(name, fmt.ext), exportInterop(f, v, icons.resolver), fmt.mime);
      }
    } catch (e) {
      toast({ message: `Export failed: ${(e as Error).message}`, kind: 'error' });
    }
  };

  const resolveIncoming = (choice: 'mine' | 'theirs' | 'merge') => {
    const s = sessionRef.current;
    if (!s) return;
    const next = s.resolve(choice);
    if (next !== sourceRef.current) applySource(next, 'canvas');
    setSnap(s.snapshot());
    setDialog(null);
  };

  // --- Keyboard -------------------------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const t = e.target as HTMLElement;
      const inText = !!t.closest?.('input, textarea, select, [contenteditable="true"], .cm-editor');
      const k = e.key.toLowerCase();
      if (mod && k === 's') {
        e.preventDefault();
        save();
        return;
      }
      if (mod && e.key === '\\') {
        e.preventDefault();
        setSidebarOpen((o) => !o);
        return;
      }
      if (inText || dialog) return;
      // A focused button, menu or radio group handles Enter, Space and arrows itself (keyboard-only use).
      if (focusedControlOwnsKey(t, e.key)) return;
      if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) doRedo();
        else doUndo();
        return;
      }
      if (mod && k === 'y') {
        e.preventDefault();
        doRedo();
        return;
      }
      if (e.altKey && k === 'n') {
        e.preventDefault();
        setDialog({ kind: 'new' });
        return;
      }
      const v = viewRef.current;
      if (!v || preview) {
        if (e.key === 'Escape' && preview) setPreview(null);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selRef.current.length) {
          e.preventDefault();
          deleteSelection();
        }
      } else if (e.key === 'Escape') {
        setSelection([]);
      } else if (mod && k === 'a') {
        e.preventDefault();
        selectFromCanvas([...v.diagram.nodes.map((n) => `node:${n.id}`), ...v.diagram.groups.map((g) => `group:${g.id}`)]);
      } else if (mod && k === 'd') {
        e.preventDefault();
        const { ops, ids } = duplicateOps(v.diagram, selRef.current, v.layout.nodes);
        applyOps(ops, { select: ids.map((id) => `node:${id}`) });
      } else if (mod && k === 'g') {
        e.preventDefault();
        addGroup();
      } else if (e.key.startsWith('Arrow') && !e.altKey && selRef.current.length) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]!;
        nudge(d[0], d[1]);
      } else if (e.shiftKey && e.code === 'Digit1') {
        canvas.current?.fit();
      } else if (e.shiftKey && e.code === 'Digit0') {
        canvas.current?.zoomTo(1);
      } else if (!mod && (e.key === '+' || e.key === '=')) {
        canvas.current?.zoomBy(1.25);
      } else if (!mod && (e.key === '-' || e.key === '_')) {
        canvas.current?.zoomBy(0.8);
      } else if (e.key === '?') {
        setDialog({ kind: 'shortcuts' });
      } else if (e.key === 'Enter' && selRef.current.length === 1) {
        e.preventDefault();
        canvas.current?.editLabel(selRef.current[0]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // --- Dropping files anywhere opens the import dialog ---------------------------------------
  const dialogRef = useRef<DialogState>(null);
  dialogRef.current = dialog;
  useEffect(() => {
    let depth = 0;
    const over = (e: DragEvent) => {
      if (!dragHasFiles(e.dataTransfer)) return;
      // Always claim file drags, so a drop never navigates the tab to the file.
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const enter = (e: DragEvent) => {
      if (!dragHasFiles(e.dataTransfer)) return;
      depth++;
      if (dialogRef.current?.kind !== 'import') setFileDrag(true);
    };
    const leave = (e: DragEvent) => {
      if (!dragHasFiles(e.dataTransfer)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setFileDrag(false);
    };
    const drop = async (e: DragEvent) => {
      depth = 0;
      setFileDrag(false);
      if (!dragHasFiles(e.dataTransfer) || !e.dataTransfer) return;
      e.preventDefault();
      // The import dialog handles drops on itself; elsewhere (or with another dialog up) start an import.
      if (dialogRef.current?.kind === 'import') return;
      // Captured before it reaches the code editor, which would otherwise paste the file's text into the source.
      e.stopPropagation();
      const files = await filesFromDrop(e.dataTransfer);
      if (files.length) setDialog({ kind: 'import', files });
    };
    window.addEventListener('dragover', over);
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop, true);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop, true);
    };
  }, []);

  // --- Splitter -------------------------------------------------------------------------------
  const startSplit = (e: React.PointerEvent) => {
    const main = mainRef.current;
    if (!main) return;
    e.preventDefault();
    const rect = main.getBoundingClientRect();
    const move = (ev: PointerEvent) => setSplit(clamp((ev.clientX - rect.left) / rect.width, 0.18, 0.82));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('resizing');
    };
    document.body.classList.add('resizing');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // --- Render ---------------------------------------------------------------------------------
  const shownView = preview ? previewView : view;
  const theme = THEME_DEFS[shownView ? displayTheme(shownView.diagram, appDark) : appDark ? 'dark' : 'default'] ?? THEME_DEFS.default;
  const searchIcons = useCallback((q: string) => backendRef.current?.icons.search(q, 60) ?? Promise.resolve([]), []);
  const completionDeps = useMemo(
    () => ({
      searchIcons: async (q: string) => {
        const names = await searchIcons(q);
        void icons.ensure(names.slice(0, 30));
        return names;
      },
      iconPreview: (n: string) => iconMarkup(icons.resolver(n)),
    }),
    [icons, searchIcons],
  );
  const isEmpty = !!view && view.diagram.nodes.length === 0 && view.diagram.groups.length === 0;
  const hasPins = !!view && Object.keys(view.diagram.positions).length > 0;

  return (
    <div className={cx('app', `mode-${mode}`, !sidebarOpen && 'no-sidebar')}>
      <TopBar
        name={name}
        onRename={(n) => name && renameDiagram(name, n)}
        saveState={snap?.state ?? 'saved'}
        saveError={snap?.error}
        lastRemote={snap?.lastRemote}
        onSave={save}
        mode={mode}
        onMode={(m) => {
          setMode(m);
          if (m !== 'code') setTimeout(() => canvas.current?.fit(), 30);
        }}
        theme={view?.diagram.themeSet ? view.diagram.theme : 'auto'}
        onTheme={(t) => setDirective('theme', t)}
        onExport={doExport}
        historyOpen={historyOpen}
        onHistory={() => {
          setHistoryOpen((o) => !o);
          setPreview(null);
        }}
        onConnect={() => setDialog({ kind: 'connect' })}
        onImport={() => setDialog({ kind: 'import' })}
        appearance={appearance}
        onAppearance={setAppearance}
        sidebarOpen={sidebarOpen}
        onSidebar={() => setSidebarOpen((o) => !o)}
        onShortcuts={() => setDialog({ kind: 'shortcuts' })}
        readOnly={!!preview}
      />
      <Banners
        snap={snap}
        onResolve={resolveIncoming}
        onDiff={() => setDialog({ kind: 'diff' })}
        onRestoreDeleted={async () => {
          await sessionRef.current?.restoreDeleted();
          setSnap(sessionRef.current?.snapshot() ?? null);
          void refreshList();
        }}
        onCloseDeleted={() => {
          sessionRef.current?.dispose();
          sessionRef.current = null;
          void openFallback(diagrams.filter((d) => d.name !== name));
        }}
      />
      <div className="body">
        {sidebarOpen && (
          <Sidebar
            diagrams={diagrams}
            current={name}
            info={backend?.info ?? null}
            connected={connected}
            onOpen={(n) => n !== name && void openDiagram(n)}
            onNew={() => setDialog({ kind: 'new' })}
            onImport={() => setDialog({ kind: 'import' })}
            onRename={renameDiagram}
            onDelete={(n) => setDialog({ kind: 'delete', name: n })}
          />
        )}
        <main className="workspace" ref={mainRef}>
          <section className="pane code-pane" style={{ flexBasis: mode === 'split' ? `${split * 100}%` : undefined }}>
            <CodePane ref={code} onChange={(t) => applySource(t, 'code')} onCursor={onCursor} onUndo={doUndo} onRedo={doRedo} onSave={save} completion={completionDeps} readOnly={booting} />
            <ProblemsStrip diagnostics={diagnostics} onJump={(l, c) => code.current?.goTo(l, c)} />
          </section>
          <div className="splitter" onPointerDown={startSplit} onDoubleClick={() => setSplit(0.42)} role="separator" aria-orientation="vertical" aria-label="Resize panes" />
          <section className="pane preview-pane">
            <Canvas
              ref={canvas}
              docKey={name ?? ''}
              view={shownView}
              svg={preview ? previewSvg : svg}
              renderLayout={renderLayout}
              background={theme.background}
              dark={theme.dark}
              selection={preview ? [] : selection}
              onSelect={selectFromCanvas}
              onApply={applyOps}
              onMove={(p) => onMove(p)}
              flash={flash}
              readOnly={!!preview}
              onViewport={(vp) => setZoom(vp.s)}
              rightInset={!preview && selection.length > 0 && !inspectorHidden ? 292 : 0}
              emptyHint={
                isEmpty && !preview ? (
                  <div className="empty-hint">
                    <MousePointerClick size={22} strokeWidth={1.5} />
                    <div>
                      <strong>Double-click</strong> anywhere to add a node,
                      <br />
                      or type <code>web -&gt; api</code> in the code.
                    </div>
                  </div>
                ) : null
              }
            >
              {preview && (
                <PreviewBanner
                  preview={preview}
                  onClose={() => setPreview(null)}
                  onRestore={() => {
                    applySource(preview.source, 'restore');
                    setPreview(null);
                    toast({ message: 'Version restored', hint: `${kbd('Z')} to undo`, kind: 'success' });
                  }}
                />
              )}
              {!preview && view && selection.length > 0 && !inspectorHidden && (
                <Inspector
                  diagram={view.diagram}
                  selection={selection}
                  icons={icons}
                  searchIcons={searchIcons}
                  onApply={applyOps}
                  onDelete={deleteSelection}
                  onClose={() => setSelection([])}
                  onRenameId={(id, newId) => applyOps([{ op: 'rename_node', id, newId }], { select: [`node:${newId}`] })}
                />
              )}
              {!preview && <Toolbar
                onAddNode={addNode}
                onAddGroup={addGroup}
                onAutoLayout={() => applyOps([{ op: 'unpin' }])}
                hasPins={hasPins}
                direction={view?.diagram.direction ?? 'right'}
                onDirection={(d) => setDirective('direction', d)}
                onUndo={doUndo}
                onRedo={doRedo}
                canUndo={undoFlags.canUndo}
                canRedo={undoFlags.canRedo}
                readOnly={!!preview}
              />}
              <ZoomControls zoom={zoom} onZoomIn={() => canvas.current?.zoomBy(1.25)} onZoomOut={() => canvas.current?.zoomBy(0.8)} onFit={() => canvas.current?.fit()} onReset={() => canvas.current?.zoomTo(1)} />
            </Canvas>
          </section>
        </main>
        {historyOpen && backend && name && (
          <HistoryPanel
            backend={backend}
            name={name}
            refreshKey={snap?.version}
            preview={preview}
            onPreview={setPreview}
            onRestore={(p) => {
              applySource(p.source, 'restore');
              setPreview(null);
              toast({ message: 'Version restored', hint: `${kbd('Z')} to undo`, kind: 'success' });
            }}
            onClose={() => {
              setHistoryOpen(false);
              setPreview(null);
            }}
          />
        )}
      </div>

      {dialog?.kind === 'new' && (
        <NewDiagramDialog
          existing={diagrams.map((d) => d.name)}
          folder={name?.includes('/') ? name.slice(0, name.lastIndexOf('/')) : undefined}
          renderPreview={async (src) => {
            const v = await engine.view(src);
            await Promise.race([icons.ensure(icons.needed(v.diagram)), sleep(1500)]);
            return svgFor(v, icons, { background: true, padding: 12, theme: displayTheme(v.diagram, appDark) });
          }}
          onCreate={createDiagram}
          onImport={() => setDialog({ kind: 'import' })}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'import' && (
        <ImportDialog
          existing={diagrams.map((d) => d.name)}
          folder={name?.includes('/') ? name.slice(0, name.lastIndexOf('/')) : undefined}
          initialFiles={dialog.files}
          renderPreview={async (src) => {
            const v = await engine.view(src);
            await Promise.race([icons.ensure(icons.needed(v.diagram)), sleep(1500)]);
            return svgFor(v, icons, { background: true, padding: 12, theme: displayTheme(v.diagram, appDark) });
          }}
          onCreate={async (n, src) => {
            await createDiagram(n, src);
            toast({ message: `Imported as ${n}`, kind: 'success' });
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {fileDrag && (
        <div className="drop-overlay" aria-hidden="true">
          <div>
            <Import size={26} />
            Drop to import
            <span>Mermaid, draw.io, DOT, Kubernetes, Compose, Terraform or .dg</span>
          </div>
        </div>
      )}
      {dialog?.kind === 'connect' && <ConnectDialog info={backend?.info ?? null} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'shortcuts' && <ShortcutsDialog mod={modKey} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          title="Delete diagram?"
          message={
            <>
              {backend?.info.kind === 'api' ? (
                <>
                  <code>{dialog.name}.dg</code> will be deleted from the workspace folder. You can restore it from history: its snapshots stay in{' '}
                  <code>.diagrammar/history</code>.
                </>
              ) : (
                <>
                  <code>{dialog.name}</code> and its history will be deleted from this browser. You can undo it right after, but not later.
                </>
              )}
            </>
          }
          confirm="Delete"
          danger
          onConfirm={() => void deleteDiagram(dialog.name)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'diff' && snap?.incoming && (
        <DiffDialog
          mine={source}
          theirs={snap.incoming.source}
          theirsLabel="theirs"
          onClose={() => setDialog(null)}
          actions={
            <>
              {snap.incoming.merged !== undefined && (
                <Button variant="primary" onClick={() => resolveIncoming('merge')}>
                  Merge both
                </Button>
              )}
              <Button onClick={() => resolveIncoming('mine')}>Keep mine</Button>
              <Button onClick={() => resolveIncoming('theirs')}>Take theirs</Button>
            </>
          }
        />
      )}
    </div>
  );
}
