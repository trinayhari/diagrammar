import { edgeLabelSize, laneHeader, layoutBounds, type Box, type EditOp, type Layout, type Point } from '@diagrammar/core';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  addNodeOps,
  connectOps,
  connectToNewNodeOps,
  dragParent,
  dragRoots,
  draggedNodes,
  dropTargetGroup,
  dropTargetTopic,
  movedMessageId,
  movedPositions,
  isPseudoState,
  renameOps,
  reparentOps,
  sequenceMove,
  sequenceReorder,
  topicDropOps,
  withParent,
} from '../lib/canvasOps';
import { changedIds, dragLayout, type LayoutPart, type View } from '../lib/engine';
import { ARROW_DIRECTIONS, currentNode, cycleNode, nearestInDirection, nearestTo } from '../lib/keynav';
import { snapDelta, type Guide } from '../lib/snap';
import { Pin, Sparkles } from 'lucide-react';

const KINDS: Array<[LayoutPart, string]> = [
  ['nodes', 'node'],
  ['groups', 'group'],
  ['edges', 'edge'],
];
import { hitKey, hitRow, parseRefKey, refKey, toggleInSelection, type Selection } from '../lib/model';
import { clamp } from '../lib/util';
import { cx } from './ui';

export interface Viewport {
  x: number;
  y: number;
  s: number;
}

export interface CanvasHandle {
  fit(animate?: boolean): void;
  zoomTo(s: number): void;
  zoomBy(f: number): void;
  /** Pan so an element is visible (selection made in the code pane). */
  reveal(key: string): void;
  /** Make sure all these elements are on screen (after someone else's change): pan, or zoom out to fit. */
  revealAll(keys: string[]): void;
  editLabel(key: string): void;
  /** Center of the visible area in diagram coordinates (where toolbar-added nodes go). */
  center(): Point;
  getViewport(): Viewport;
  /** The table row clicked last, while it's the tinted part of the selection (Delete removes it instead of the table). */
  activeRow(): { table: string; row: string } | null;
}

export interface CanvasProps {
  view: View | null;
  svg: string;
  /** Identifies the open diagram; the view is fitted to the screen once per diagram. */
  docKey: string;
  /** Render a layout to SVG (used for live re-routing while dragging, no ELK). */
  renderLayout: (layout: Layout) => string;
  background: string;
  dark: boolean;
  selection: Selection;
  onSelect: (sel: Selection) => void;
  onApply: (ops: EditOp[], opts?: { select?: Selection; editLabel?: string }) => void;
  onMove: (positions: Record<string, Point>) => void;
  flash: { keys: Selection; seq: number };
  readOnly?: boolean;
  onViewport?: (v: Viewport) => void;
  children?: ReactNode;
  emptyHint?: ReactNode;
  /** Width covered by floating UI on the right (the inspector); reveals keep elements out from under it. */
  rightInset?: number;
  /** The toolbar's tool: with "connect", dragging from anywhere on a node draws an edge. */
  tool?: 'select' | 'connect';
  /** Called when a connector tool gesture ends (the tool goes back to select). */
  onToolDone?: () => void;
  /** The row (a table's column, a class's member, a state's activity) a click picked out of its node, or null. */
  onRowSelect?: (row: { table: string; row: string } | null) => void;
  /** Elements an agent just changed: a pink ring and name badge while `fresh`, then a dot until looked at. */
  agent?: { keys: Selection; fresh: boolean; label: string } | null;
  /** Nodes with a problem (unknown icon): node id → message, drawn as a dashed red ring and a pill. */
  problems?: Record<string, string>;
}

type Gesture =
  | { kind: 'pan'; start: Point; vp: Viewport }
  | {
      kind: 'drag';
      startClient: Point;
      starts: Record<string, Point>;
      moved: boolean;
      key: string;
      additive: boolean;
      /** The selected nodes and groups moved as units, and the group they're in now. */
      roots: Array<{ kind: 'node' | 'group'; id: string }>;
      parent: string | null;
      /** The group a drop puts them in (when it differs from `parent`), with where to show the hint. */
      target?: { group: string | null; at: Point };
      /** The delta after alignment snapping, applied on drop. */
      snap?: { dx: number; dy: number };
      /**
       * Sequence diagrams: nothing is placed by hand. A participant or box slides sideways and a drop reorders
       * the declarations; a message slides up or down and a drop moves its line.
       */
      seq?: { axis: 'x' | 'y'; ref: { kind: string; id: string } };
      /** In a mind map, the topic a drop puts the dragged topics under, with where to show the hint. */
      topic?: { id: string; at: Point };
    }
  | { kind: 'connect'; from: string; start: Point; cur: Point; target: string | null; overUi?: boolean }
  | { kind: 'marquee'; start: Point; cur: Point; additive: boolean; base: Selection }
  | null;

/** Shapes too small for the connection handles to sit on their border. */
const SMALL_SHAPES = new Set(['start', 'final', 'choice', 'bar', 'history', 'deep-history']);
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 4;

function parseViewBox(svg: string): Box | null {
  const m = /viewBox="(-?[\d.]+) (-?[\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg);
  return m ? { x: +m[1], y: +m[2], w: +m[3], h: +m[4] } : null;
}

/** Height of a table's header band (core's TABLE_HEADER): double-clicking it renames the table. */
const TABLE_HEADER = 36;
/** Height of a class's name compartment (core's classGeometry): 36, or 50 with a «stereotype» line. */
const classHeader = (n: { stereotype?: string }) => (n.stereotype ? 50 : 36);
/** Corner radius of what's drawn for a node, for the selection ring: tables 6, classes 4, round pseudo-states their own. */
function nodeRadius(n: { shape: string } | undefined, b: { w: number; h: number }, fallback: number): number {
  if (!n) return fallback;
  if (n.shape === 'table') return 6;
  if (n.shape === 'class') return 4;
  if (n.shape === 'bar') return 2;
  if (n.shape === 'start' || n.shape === 'final' || n.shape === 'history' || n.shape === 'deep-history') return Math.min(b.w, b.h) / 2;
  return fallback;
}

/** A table row's band inside its table (y and height from the rendered row's hit rect), for highlighting and editing. */
function rowBand(target: EventTarget | null): { y: number; h: number } | null {
  const g = (target as Element | null)?.closest?.('[data-fd-kind="row"]');
  const rect = g?.querySelector('rect');
  const y = Number(rect?.getAttribute('y'));
  const h = Number(rect?.getAttribute('height'));
  return rect && Number.isFinite(y) && h > 0 ? { y, h } : null;
}

const inside = (b: Box, p: Point, m = 0) => p.x >= b.x - m && p.x <= b.x + b.w + m && p.y >= b.y - m && p.y <= b.y + b.h + m;
const contains = (outer: Box, b: Box) => b.x >= outer.x && b.y >= outer.y && b.x + b.w <= outer.x + outer.w && b.y + b.h <= outer.y + outer.h;

function rectFrom(a: Point, b: Point): Box {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

export const Canvas = forwardRef<CanvasHandle, CanvasProps>(function Canvas(props, ref) {
  const { view, readOnly } = props;
  const el = useRef<HTMLDivElement>(null);
  const [vp, setVp] = useState<Viewport>({ x: 40, y: 40, s: 1 });
  const vpRef = useRef(vp);
  vpRef.current = vp;
  const [animate, setAnimate] = useState(false);
  const [gesture, setGesture] = useState<Gesture>(null);
  const gRef = useRef<Gesture>(null);
  const [drag, setDrag] = useState<{ layout: Layout } | null>(null);
  const svgHost = useRef<HTMLDivElement>(null);
  /** Elements of the rendered SVG replaced in place during a drag (React's innerHTML is restored after). */
  const patched = useRef<Record<LayoutPart, Set<string>>>({ nodes: new Set(), groups: new Set(), edges: new Set() });
  const [hover, setHover] = useState<string | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [space, setSpace] = useState(false);
  const [editing, setEditing] = useState<{ key: string; value: string; box: Box; row?: { table: string; name: string } } | null>(null);
  /** The table row last clicked (its table is what's selected): highlighted while the table stays selected. */
  const [rowSel, setRowSel] = useState<{ table: string; row: string; y: number; h: number; source: string } | null>(null);
  const rowSelRef = useRef(rowSel);
  rowSelRef.current = rowSel;
  // The row stops being active once its table leaves the selection (so selecting the table again some other way
  // doesn't bring the tint, and Delete, back to that row).
  useEffect(() => {
    if (rowSel && !props.selection.includes(`node:${rowSel.table}`)) {
      setRowSel(null);
      propsRef.current.onRowSelect?.(null);
    }
  }, [props.selection, rowSel]);
  const raf = useRef(0);
  /** Puts the original SVG back if a group drop's edit never re-renders (refused); cleared by the next drag. */
  const restoreTimer = useRef(0);
  useEffect(() => () => clearTimeout(restoreTimer.current), []);
  const fitted = useRef<string | null>(null);
  const pendingFit = useRef(true);
  const autoFit = useRef(true);
  const propsRef = useRef(props);
  propsRef.current = props;
  const revealRef = useRef<((key: string) => void) | null>(null);

  const layout = drag?.layout ?? view?.layout ?? null;
  const svg = props.svg;
  const vb = useMemo(() => parseViewBox(svg), [svg]);

  const setGestureBoth = (g: Gesture) => {
    gRef.current = g;
    setGesture(g);
  };

  const toWorld = useCallback((clientX: number, clientY: number): Point => {
    const r = el.current!.getBoundingClientRect();
    const v = vpRef.current;
    return { x: (clientX - r.left - v.x) / v.s, y: (clientY - r.top - v.y) / v.s };
  }, []);

  const applyVp = useCallback((next: Viewport, anim = false) => {
    if (anim) {
      setAnimate(true);
      setTimeout(() => setAnimate(false), 220);
    }
    setVp(next);
    propsRef.current.onViewport?.(next);
  }, []);

  const fit = useCallback(
    (anim = true) => {
      autoFit.current = true;
      const box = parseViewBox(propsRef.current.svg);
      const host = el.current;
      if (!box || !host) return;
      const W = host.clientWidth;
      const H = host.clientHeight;
      // Leave room for the floating toolbar and zoom controls at the bottom (and the agent toast on top).
      const m = { l: 32, r: 32 + (propsRef.current.rightInset ?? 0), t: 60, b: 76 };
      const aw = Math.max(80, W - m.l - m.r);
      const ah = Math.max(80, H - m.t - m.b);
      const s = clamp(Math.min(aw / box.w, ah / box.h), MIN_ZOOM, 1.25);
      applyVp({ s, x: m.l + (aw - box.w * s) / 2 - box.x * s, y: m.t + (ah - box.h * s) / 2 - box.y * s }, anim);
    },
    [applyVp],
  );

  const zoomAt = useCallback(
    (s: number, sx?: number, sy?: number, anim = false) => {
      const host = el.current;
      if (!host) return;
      const v = vpRef.current;
      const ns = clamp(s, MIN_ZOOM, MAX_ZOOM);
      const cxp = sx ?? host.clientWidth / 2;
      const cyp = sy ?? host.clientHeight / 2;
      const wx = (cxp - v.x) / v.s;
      const wy = (cyp - v.y) / v.s;
      applyVp({ s: ns, x: cxp - wx * ns, y: cyp - wy * ns }, anim);
    },
    [applyVp],
  );

  const boxOf = useCallback(
    (key: string, l: Layout | null = layout): Box | null => {
      if (!l) return null;
      const r = parseRefKey(key);
      if (r.kind === 'node') return l.nodes[r.id] ?? null;
      if (r.kind === 'group') return l.groups[r.id] ?? null;
      const route = l.edges[r.id];
      if (!route?.points.length) return null;
      if (route.label) return route.label;
      const xs = route.points.map((p) => p.x);
      const ys = route.points.map((p) => p.y);
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    },
    [layout],
  );

  const startEdit = useCallback(
    (key: string) => {
      const v = propsRef.current.view;
      if (!v || propsRef.current.readOnly) return;
      const r = parseRefKey(key);
      let value = '';
      let box: Box | null = null;
      if (r.kind === 'node') {
        const n = v.diagram.nodes.find((x) => x.id === r.id);
        // A state machine's `[*]` start or end has no label to edit.
        if (isPseudoState(n)) return;
        value = n?.label ?? '';
        box = v.layout.nodes[r.id] ?? null;
        // A table's name is in its header band, as a class's is in its name compartment.
        if (box && n?.shape === 'table') box = { ...box, h: Math.min(box.h, TABLE_HEADER) };
        if (box && n?.shape === 'class') box = { ...box, h: Math.min(box.h, classHeader(n)) };
      } else if (r.kind === 'group') {
        value = v.diagram.groups.find((g) => g.id === r.id)?.label ?? '';
        const gb = v.layout.groups[r.id];
        box = gb ? { x: gb.x + 6, y: gb.y + 4, w: Math.min(gb.w - 12, 260), h: 30 } : null;
      } else {
        value = v.diagram.edges.find((e) => e.id === r.id)?.label ?? '';
        const route = v.layout.edges[r.id];
        if (route?.label) box = { ...route.label, x: route.label.x - 20, w: route.label.w + 40 };
        else if (route?.points.length) {
          const pts = route.points;
          const mid = pts[Math.floor((pts.length - 1) / 2)];
          const nxt = pts[Math.floor((pts.length - 1) / 2) + 1] ?? mid;
          const c = { x: (mid.x + nxt.x) / 2, y: (mid.y + nxt.y) / 2 };
          box = { x: c.x - 60, y: c.y - 14, w: 120, h: 28 };
        }
      }
      if (!box) return;
      if (r.kind === 'node') box = { ...box, w: Math.max(box.w, 120), x: box.x - Math.max(0, 120 - box.w) / 2 };
      setEditing({ key, value, box });
    },
    [],
  );

  const revealImpl = useCallback(
    (key: string) => {
        const b = boxOf(key, propsRef.current.view?.layout ?? null);
        const host = el.current;
        if (!b || !host) return;
        const v = vpRef.current;
        const sx = b.x * v.s + v.x;
        const sy = b.y * v.s + v.y;
        const m = 40;
        const W = host.clientWidth - (propsRef.current.rightInset ?? 0);
        if (sx >= m && sy >= m && sx + b.w * v.s <= W - m && sy + b.h * v.s <= host.clientHeight - m) return;
        // Pan as little as needed to bring it into the uncovered area (centering when it doesn't fit).
        const H = host.clientHeight;
        const w = b.w * v.s;
        const h = b.h * v.s;
        let dx = 0;
        let dy = 0;
        if (w > W - 2 * m) dx = W / 2 - (sx + w / 2);
        else if (sx + w > W - m) dx = W - m - (sx + w);
        else if (sx < m) dx = m - sx;
        if (h > H - 2 * m) dy = H / 2 - (sy + h / 2);
        else if (sy + h > H - m) dy = H - m - (sy + h);
        else if (sy < m) dy = m - sy;
        applyVp({ s: v.s, x: v.x + dx, y: v.y + dy }, true);
      },
    [boxOf, applyVp],
  );
  revealRef.current = revealImpl;

  useImperativeHandle(
    ref,
    () => ({
      fit,
      zoomTo: (s) => {
        autoFit.current = false;
        zoomAt(s, undefined, undefined, true);
      },
      zoomBy: (f) => {
        autoFit.current = false;
        zoomAt(vpRef.current.s * f, undefined, undefined, true);
      },
      reveal(key) {
        revealImpl(key);
      },
      revealAll(keys) {
        const l = propsRef.current.view?.layout ?? null;
        const host = el.current;
        const boxes = keys.map((k) => boxOf(k, l)).filter((b): b is Box => !!b);
        if (!host || !boxes.length) return;
        const x0 = Math.min(...boxes.map((b) => b.x));
        const y0 = Math.min(...boxes.map((b) => b.y));
        const x1 = Math.max(...boxes.map((b) => b.x + b.w));
        const y1 = Math.max(...boxes.map((b) => b.y + b.h));
        const v = vpRef.current;
        const m = 40;
        const W = host.clientWidth;
        const H = host.clientHeight;
        const sx0 = x0 * v.s + v.x;
        const sy0 = y0 * v.s + v.y;
        if (sx0 >= m && sy0 >= m && x1 * v.s + v.x <= W - m && y1 * v.s + v.y <= H - m) return;
        if ((x1 - x0) * v.s < W - 2 * m - 80 && (y1 - y0) * v.s < H - 2 * m - 80)
          applyVp({ s: v.s, x: W / 2 - ((x0 + x1) / 2) * v.s, y: H / 2 - ((y0 + y1) / 2) * v.s }, true);
        else fit(true);
      },
      editLabel: (key) => startEdit(key),
      center() {
        const host = el.current!;
        const v = vpRef.current;
        return { x: (host.clientWidth / 2 - v.x) / v.s, y: (host.clientHeight / 2 - v.y) / v.s };
      },
      getViewport: () => vpRef.current,
      activeRow() {
        const r = rowSelRef.current;
        const p = propsRef.current;
        return r && r.source === p.view?.source && p.selection.includes(`node:${r.table}`) ? { table: r.table, row: r.row } : null;
      },
    }),
    [fit, zoomAt, boxOf, applyVp, startEdit, revealImpl],
  );

  // Fit when a diagram opens, once the pane has a real size; keep it fitted on resize until the user pans or zooms.
  useLayoutEffect(() => {
    if (fitted.current !== props.docKey) {
      fitted.current = props.docKey;
      autoFit.current = true;
      pendingFit.current = true;
    }
    if (pendingFit.current && view && props.svg && (el.current?.clientWidth ?? 0) > 120) {
      pendingFit.current = false;
      fit(false);
    }
  }, [view, props.svg, fit, props.docKey]);
  useEffect(() => {
    const host = el.current;
    if (!host || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (host.clientWidth <= 120 || !propsRef.current.view) return;
      if (pendingFit.current || autoFit.current) {
        pendingFit.current = false;
        fit(false);
      }
    });
    ro.observe(host);
    return () => ro.disconnect();
  }, [fit]);

  // Space to pan; Escape cancels a drag, connection or box selection in progress.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === 'Escape' && gRef.current) {
        e.preventDefault();
        e.stopImmediatePropagation();
        cancelAnimationFrame(raf.current);
        gRef.current = null;
        setGesture(null);
        setDrag(null);
        setGuides([]);
        restoreRef.current();
        return;
      }
      if (e.code === 'Space' && !e.repeat && !t.closest('.cm-editor, input, textarea, [contenteditable]')) {
        setSpace(true);
        e.preventDefault();
      }
    };
    const up = (e: KeyboardEvent) => e.code === 'Space' && setSpace(false);
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up);
    };
  }, []);

  // Wheel: ctrl/⌘ (and trackpad pinch) zooms around the pointer, otherwise pans.
  useEffect(() => {
    const host = el.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      autoFit.current = false;
      const r = host.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        const f = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0022));
        zoomAt(vpRef.current.s * f, e.clientX - r.left, e.clientY - r.top);
      } else {
        const v = vpRef.current;
        const k = e.deltaMode === 1 ? 16 : 1;
        applyVp({ ...v, x: v.x - e.deltaX * k, y: v.y - e.deltaY * k });
      }
    };
    host.addEventListener('wheel', wheel, { passive: false });
    return () => host.removeEventListener('wheel', wheel);
  }, [zoomAt, applyVp]);

  const nodeAt = useCallback(
    (p: Point, margin: number): string | null => {
      const l = propsRef.current.view?.layout;
      const d = propsRef.current.view?.diagram;
      if (!l || !d) return null;
      for (let i = d.nodes.length - 1; i >= 0; i--) {
        const b = l.nodes[d.nodes[i].id];
        if (b && inside(b, p, margin)) return d.nodes[i].id;
      }
      return null;
    },
    [],
  );

  /**
   * Show a drag frame by replacing only the elements it moves (the dragged nodes, their edges, the groups
   * that grow) in the rendered SVG. Re-rendering and re-parsing the whole SVG on every frame took
   * 50–550 ms per frame on a 150-node diagram.
   */
  const patchDrag = useCallback((l: Layout) => {
    const v = propsRef.current.view;
    const root = svgHost.current?.querySelector('svg');
    if (!v || !root) return;
    const changed = changedIds(v.layout, l);
    // Elements patched in an earlier frame but back in place now are re-rendered too (to their original look).
    const ids: Record<LayoutPart, Set<string>> = { nodes: new Set(), groups: new Set(), edges: new Set() };
    for (const [k] of KINDS) for (const id of [...changed[k], ...patched.current[k]]) ids[k].add(id);
    if (!ids.nodes.size && !ids.groups.size && !ids.edges.size) return;
    const pick = <T,>(rec: Record<string, T>, keep: Set<string>) => Object.fromEntries([...keep].filter((id) => rec[id]).map((id) => [id, rec[id]]));
    const partial: Layout = { ...l, nodes: pick(l.nodes, ids.nodes), groups: pick(l.groups, ids.groups), edges: pick(l.edges, ids.edges) };
    const tpl = document.createElement('template');
    tpl.innerHTML = propsRef.current.renderLayout(partial);
    for (const [k, kind] of KINDS) {
      for (const el of Array.from(tpl.content.querySelectorAll(`[data-fd-kind="${kind}"][data-fd-id]`))) {
        const id = el.getAttribute('data-fd-id')!;
        root.querySelector(`[data-fd-kind="${kind}"][data-fd-id="${CSS.escape(id)}"]`)?.replaceWith(el);
      }
      patched.current[k] = changed[k];
    }
  }, []);

  /** Put back what React rendered (a drag that ended without changing the source). */
  const restoreSvg = useCallback(() => {
    const p = patched.current;
    if (!p.nodes.size && !p.groups.size && !p.edges.size) return;
    patched.current = { nodes: new Set(), groups: new Set(), edges: new Set() };
    if (svgHost.current) svgHost.current.innerHTML = propsRef.current.svg;
  }, []);

  const restoreRef = useRef(restoreSvg);
  restoreRef.current = restoreSvg;

  // A new SVG from React replaces the whole content, patched elements included.
  useLayoutEffect(() => {
    patched.current = { nodes: new Set(), groups: new Set(), edges: new Set() };
  }, [props.svg]);

  const renderDrag = useCallback(
    (positions: Record<string, Point>, intoGroup?: string | null, roots: Array<{ kind: string; id: string }> = []) => {
      cancelAnimationFrame(raf.current);
      raf.current = requestAnimationFrame(() => {
        const v = propsRef.current.view;
        if (!v) return;
        const l = dragLayout(v, positions, intoGroup === undefined ? v.diagram : withParent(v.diagram, roots, intoGroup));
        patchDrag(l);
        // The moved nodes lift while they're dragged.
        const root = svgHost.current?.querySelector('svg');
        for (const id of Object.keys(positions)) root?.querySelector(`[data-fd-kind="node"][data-fd-id="${CSS.escape(id)}"]`)?.classList.add('fd-lift');
        setDrag({ layout: l });
      });
    },
    [patchDrag],
  );

  /** Sequence drags: slide what's dragged (a participant with its lifeline and bars, a box with its members, a message). */
  const seqSlide = (seq: { ref: { kind: string; id: string } }, dx: number, dy: number) => {
    const root = svgHost.current?.querySelector('svg');
    const v = propsRef.current.view;
    if (!root || !v) return;
    const { kind, id } = seq.ref;
    const ids = kind === 'group' ? v.diagram.nodes.filter((n) => n.parent === id).map((n) => n.id) : kind === 'node' ? [id] : [];
    const els: Element[] = [];
    if (kind === 'edge') els.push(...Array.from(root.querySelectorAll(`[data-fd-kind="edge"][data-fd-id="${CSS.escape(id)}"]`)));
    if (kind === 'group') els.push(...Array.from(root.querySelectorAll(`[data-fd-kind="group"][data-fd-id="${CSS.escape(id)}"]`)));
    for (const n of ids) els.push(...Array.from(root.querySelectorAll(`[data-fd-kind="node"][data-fd-id="${CSS.escape(n)}"], [data-fd-owner="${CSS.escape(n)}"]`)));
    for (const x of els as Array<SVGElement | HTMLElement>) {
      x.style.translate = dx || dy ? `${dx}px ${dy}px` : '';
      x.classList.toggle('fd-lift', !!(dx || dy));
    }
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (editing) return;
    if ((e.target as Element).closest('.canvas-ui')) return;
    el.current!.focus({ preventScroll: true });
    const world = toWorld(e.clientX, e.clientY);
    if (e.button === 1 || space || (e.button === 0 && e.altKey && !hitKey(e.target))) {
      (e.target as Element).setPointerCapture?.(e.pointerId);
      setGestureBoth({ kind: 'pan', start: { x: e.clientX, y: e.clientY }, vp: vpRef.current });
      return;
    }
    if (e.button !== 0) return;
    const handle = (e.target as Element).closest('[data-handle]');
    if (handle && !readOnly) {
      el.current!.setPointerCapture(e.pointerId);
      const from = handle.getAttribute('data-handle')!;
      const start = { x: Number(handle.getAttribute('data-x')), y: Number(handle.getAttribute('data-y')) };
      setGestureBoth({ kind: 'connect', from, start, cur: world, target: null });
      return;
    }
    const key = hitKey(e.target);
    const sel = propsRef.current.selection;
    const row = hitRow(e.target);
    const band = row && rowBand(e.target);
    setRowSel(row && band && view ? { ...row, ...band, source: view.source } : null);
    props.onRowSelect?.(row && band && view ? row : null);
    // Connector tool: a drag from anywhere on a node draws an edge from it.
    if (key && props.tool === 'connect' && !readOnly && key.startsWith('node:') && view?.layout.nodes[parseRefKey(key).id]) {
      const b = view.layout.nodes[parseRefKey(key).id];
      el.current!.setPointerCapture(e.pointerId);
      setGestureBoth({ kind: 'connect', from: parseRefKey(key).id, start: { x: b.x + b.w / 2, y: b.y + b.h / 2 }, cur: world, target: null });
      return;
    }
    if (key) {
      const additive = e.shiftKey || e.metaKey || e.ctrlKey;
      let next = sel;
      if (additive) next = toggleInSelection(sel, key);
      else if (!sel.includes(key)) next = [key];
      if (next !== sel) props.onSelect(next);
      const kind = parseRefKey(key).kind;
      if (!readOnly && view?.diagram.kind === 'sequence') {
        if (!additive) {
          el.current!.setPointerCapture(e.pointerId);
          const ref = parseRefKey(key);
          setGestureBoth({ kind: 'drag', startClient: { x: e.clientX, y: e.clientY }, starts: {}, moved: false, key, additive, roots: [], parent: null, seq: { axis: ref.kind === 'edge' ? 'y' : 'x', ref } });
        }
        return;
      }
      // Swimlanes span the whole drawing: they're selected, not dragged (steps are dragged between them).
      const laneGrab = kind === 'group' && !!view && view.diagram.kind === 'activity';
      if (!readOnly && kind !== 'edge' && !laneGrab && view && (next.includes(key) || !additive)) {
        const ids = draggedNodes(view.diagram, next.includes(key) ? next : [key]);
        const starts: Record<string, Point> = {};
        for (const id of ids) {
          const b = view.layout.nodes[id];
          if (b) starts[id] = { x: b.x, y: b.y };
        }
        el.current!.setPointerCapture(e.pointerId);
        // A pending restore from the last group drop must not wipe this drag's frame halfway through.
        clearTimeout(restoreTimer.current);
        const roots = dragRoots(view.diagram, next.includes(key) ? next : [key]);
        const parent = dragParent(view.diagram, roots, parseRefKey(key));
        setGestureBoth({ kind: 'drag', startClient: { x: e.clientX, y: e.clientY }, starts, moved: false, key, additive, roots, parent });
      }
      return;
    }
    el.current!.setPointerCapture(e.pointerId);
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    setGestureBoth({ kind: 'marquee', start: world, cur: world, additive, base: additive ? sel : [] });
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const g = gRef.current;
    const world = toWorld(e.clientX, e.clientY);
    if (!g) {
      if (readOnly || editing) return;
      const id = nodeAt(world, 16 / vpRef.current.s);
      if (id !== hover) setHover(id);
      return;
    }
    if (g.kind === 'pan') {
      autoFit.current = false;
      applyVp({ ...g.vp, x: g.vp.x + e.clientX - g.start.x, y: g.vp.y + e.clientY - g.start.y });
    } else if (g.kind === 'drag') {
      // A mouse move without the button down isn't part of this drag (a second pointer device, synthetic input).
      if (e.pointerType === 'mouse' && e.buttons === 0) return;
      // Deltas in screen space, so a viewport change mid-gesture can't turn a click into a move.
      const dx = (e.clientX - g.startClient.x) / vpRef.current.s;
      const dy = (e.clientY - g.startClient.y) / vpRef.current.s;
      if (!g.moved && Math.hypot(dx, dy) * vpRef.current.s < 4) return;
      if (!g.moved) {
        g.moved = true;
        setHover(null);
      }
      if (g.seq) {
        const v = propsRef.current.view;
        if (!v) return;
        seqSlide(g.seq, g.seq.axis === 'x' ? dx : 0, g.seq.axis === 'y' ? dy : 0);
        const drop = g.seq.axis === 'x' ? sequenceReorder(v.diagram, v.layout, g.seq.ref, world.x) : sequenceMove(v.diagram, v.layout, g.seq.ref.id, world.y);
        const b = layoutBounds(v.layout);
        setGuides(drop ? [g.seq.axis === 'x' ? { axis: 'x', at: drop.guide, from: b.y, to: b.y + b.h } : { axis: 'y', at: drop.guide, from: b.x, to: b.x + b.w }] : []);
        return;
      }
      const v = propsRef.current.view;
      // A mind map is laid out from its outline: a drop on another topic moves the dragged topics under it.
      if (v?.diagram.kind === 'mindmap') {
        const id = dropTargetTopic(v.diagram, v.layout.nodes, world, Object.keys(g.starts));
        const r = el.current!.getBoundingClientRect();
        const topic = id ? { id, at: { x: e.clientX - r.left, y: e.clientY - r.top } } : undefined;
        if (topic || g.topic) setGestureBoth({ ...g, topic });
        g.snap = { dx, dy };
        renderDrag(movedPositions(g.starts, dx, dy, 0));
        return;
      }
      // Over another group (or out of this one), the drop changes membership: preview it and say so.
      let over = v ? dropTargetGroup(v.diagram, v.layout.groups, world, g.roots) : g.parent;
      // Steps of an activity diagram always belong to a lane: off the lanes, a drop leaves them where they were.
      if (v?.diagram.kind === 'activity' && over === null) over = g.parent;
      const r = el.current!.getBoundingClientRect();
      const target = over !== g.parent ? { group: over, at: { x: e.clientX - r.left, y: e.clientY - r.top } } : undefined;
      if (target || g.target) setGestureBoth({ ...g, target });
      // Align with other nodes (Alt drags freely): snap the delta and show pink guides.
      const snapped = e.altKey || !v ? { dx, dy, guides: [] } : snapToOthers(v, g, dx, dy, 6 / vpRef.current.s);
      g.snap = { dx: snapped.dx, dy: snapped.dy };
      setGuides(snapped.guides);
      renderDrag(movedPositions(g.starts, snapped.dx, snapped.dy, e.altKey ? 0 : 1), target ? target.group : undefined, g.roots);
    } else if (g.kind === 'connect') {
      const under = document.elementFromPoint(e.clientX, e.clientY);
      // Over the inspector or the toolbars, a drop means nothing (it must not add a node hidden under them).
      const overUi = !!under?.closest('.canvas-ui');
      let target = overUi ? null : hitKey(under);
      if (target && (target.startsWith('edge:') || target === `node:${g.from}`)) target = null;
      const next = { ...g, cur: world, target, overUi };
      setGestureBoth(next);
    } else if (g.kind === 'marquee') {
      setGestureBoth({ ...g, cur: world });
      const r = rectFrom(g.start, world);
      if (r.w * vpRef.current.s > 3 || r.h * vpRef.current.s > 3) {
        const l = propsRef.current.view?.layout;
        if (!l) return;
        const keys = [
          ...Object.entries(l.nodes).filter(([, b]) => contains(r, b)).map(([id]) => `node:${id}`),
          ...Object.entries(l.groups).filter(([, b]) => contains(r, b)).map(([id]) => `group:${id}`),
        ];
        const next = [...g.base, ...keys.filter((k) => !g.base.includes(k))];
        const cur = propsRef.current.selection;
        if (next.length !== cur.length || next.some((k, i) => k !== cur[i])) props.onSelect(next);
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const g = gRef.current;
    setGestureBoth(null);
    if (!g) return;
    const world = toWorld(e.clientX, e.clientY);
    if (g.kind === 'drag') {
      cancelAnimationFrame(raf.current);
      setGuides([]);
      if (g.seq) {
        seqSlide(g.seq, 0, 0);
        const v = propsRef.current.view;
        if (g.moved && v) {
          const drop = g.seq.axis === 'x' ? sequenceReorder(v.diagram, v.layout, g.seq.ref, world.x) : sequenceMove(v.diagram, v.layout, g.seq.ref.id, world.y);
          const ops = !drop ? [] : 'ops' in drop ? drop.ops : [drop.op];
          const moved = ops[0] && movedMessageId(v.diagram, ops[0]);
          if (ops.length) props.onApply(ops, { select: [moved ? `edge:${moved}` : g.key] });
        } else if (!g.moved) setTimeout(() => revealRef.current?.(g.key), 30);
        setDrag(null);
        return;
      }
      if (g.moved) {
        const dx = g.snap?.dx ?? (e.clientX - g.startClient.x) / vpRef.current.s;
        const dy = g.snap?.dy ?? (e.clientY - g.startClient.y) / vpRef.current.s;
        const positions = movedPositions(g.starts, dx, dy, e.altKey ? 0 : 1);
        if (view?.diagram.kind === 'mindmap') {
          // Topics have no pins: a drop on a topic moves the dragged ones under it, anywhere else puts them back.
          const ops = g.topic ? topicDropOps(view.diagram, Object.keys(g.starts), g.topic.id) : [];
          if (ops.length) {
            props.onApply(ops, { select: propsRef.current.selection });
            clearTimeout(restoreTimer.current);
            restoreTimer.current = window.setTimeout(restoreSvg, 2000);
          } else requestAnimationFrame(restoreSvg);
        } else if (g.target && view) {
          // A membership change re-runs ELK (async): keep the drag frame on screen until its SVG replaces it.
          props.onApply(reparentOps(view.diagram, g.roots, g.target.group, positions), { select: propsRef.current.selection });
          // If the edit was refused (a toast says why), nothing re-renders: put the original back. A no-op once the new SVG is in.
          clearTimeout(restoreTimer.current);
          restoreTimer.current = window.setTimeout(restoreSvg, 2000);
        } else {
          props.onMove(positions);
          // The move re-renders synchronously; if it changed nothing (dropped where it was), undo the patches.
          requestAnimationFrame(restoreSvg);
        }
      } else {
        if (!g.additive && propsRef.current.selection.length > 1) props.onSelect([g.key]);
        // A click: once the inspector is up, keep the element out from under it.
        const key = g.key;
        setTimeout(() => revealRef.current?.(key), 30);
      }
      setDrag(null);
    } else if (g.kind === 'connect' && view) {
      if (props.tool === 'connect') props.onToolDone?.();
      if (g.target) {
        const to = parseRefKey(g.target).id;
        const ops = connectOps(view.diagram, g.from, to);
        const n = view.diagram.edges.filter((x) => x.from === g.from && x.to === to).length;
        if (ops.length) props.onApply(ops, { select: [`edge:${g.from}->${to}${n ? `#${n + 1}` : ''}`] });
      } else if (!g.overUi && Math.hypot(world.x - g.start.x, world.y - g.start.y) * vpRef.current.s > 40) {
        const { ops, id } = connectToNewNodeOps(view.diagram, g.from, world);
        props.onApply(ops, { select: [`node:${id}`], editLabel: `node:${id}` });
      }
    } else if (g.kind === 'marquee') {
      const r = rectFrom(g.start, world);
      if (r.w * vpRef.current.s <= 3 && r.h * vpRef.current.s <= 3 && !g.additive) props.onSelect([]);
    }
  };

  /**
   * Keyboard selection while the canvas itself has focus: Tab / Shift+Tab step through nodes, Alt+arrows go to
   * the nearest node that way. (Enter renames and Escape clears, app-wide.)
   */
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== el.current || readOnly || editing || gRef.current || !view) return;
    const select = (id: string | null) => {
      if (!id) return;
      props.onSelect([`node:${id}`]);
      // Pan once the selection (and the inspector it opens) is on screen.
      setTimeout(() => revealRef.current?.(`node:${id}`), 30);
    };
    if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const id = cycleNode(view.diagram, props.selection, e.shiftKey ? -1 : 1);
      if (!id) return; // past the last (or first) node: let focus leave the canvas
      e.preventDefault();
      select(id);
    } else if (e.altKey && !e.ctrlKey && !e.metaKey && ARROW_DIRECTIONS[e.key]) {
      e.preventDefault();
      const from = currentNode(props.selection);
      if (!from || !view.layout.nodes[from]) {
        const host = el.current!;
        const v = vpRef.current;
        select(nearestTo(view.layout.nodes, { x: (host.clientWidth / 2 - v.x) / v.s, y: (host.clientHeight / 2 - v.y) / v.s }));
      } else select(nearestInDirection(view.layout.nodes, from, ARROW_DIRECTIONS[e.key]));
    }
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (readOnly || (e.target as Element).closest('.canvas-ui, .label-editor')) return;
    // Pointer capture from the first click retargets this event to the canvas, so hit-test the point itself, under
    // the connect handles the first click put on the node (one sits on the middle of a table's header).
    const under = document.elementsFromPoint(e.clientX, e.clientY).find((x) => !x.closest('[data-handle]')) ?? null;
    const key = hitKey(under);
    // A table's row: rename the row (its name, in the row's band); the header renames the table.
    const row = hitRow(under);
    const band = row && rowBand(under);
    const tb = row ? view?.layout.nodes[row.table] : undefined;
    if (row && band && tb && view?.diagram.nodes.find((n) => n.id === row.table)?.rows?.some((r) => r.name === row.row)) {
      setEditing({ key: `node:${row.table}`, value: row.row, box: { x: tb.x, y: tb.y + band.y, w: tb.w, h: band.h }, row: { table: row.table, name: row.row } });
      return;
    }
    if (key && !key.startsWith('group:')) {
      startEdit(key);
      return;
    }
    if (!view) return;
    const at = toWorld(e.clientX, e.clientY);
    if (key) {
      // On a group: its title bar edits the label; empty space inside adds a node to the group.
      const gb = view.layout.groups[parseRefKey(key).id];
      const lane = view.diagram.groups.find((g) => g.id === parseRefKey(key).id)?.lane && view.diagram.kind === 'activity' ? laneHeader(view.diagram) : null;
      const onTitle = gb && (lane ? (lane.across ? at.x - gb.x < lane.size : at.y - gb.y < lane.size) : at.y - gb.y < 34);
      if (onTitle) {
        startEdit(key);
        return;
      }
    }
    const { ops, id } = addNodeOps(view.diagram, { at, group: key ? parseRefKey(key).id : null });
    props.onApply(ops, { select: [`node:${id}`], editLabel: `node:${id}` });
  };

  const commitEdit = (value: string | null) => {
    const ed = editing;
    setEditing(null);
    el.current?.focus({ preventScroll: true });
    if (!ed || value === null || !view) return;
    if (ed.row) {
      const name = value.trim();
      if (name && name !== ed.row.name) props.onApply([{ op: 'update_row', table: ed.row.table, name: ed.row.name, newName: name }], { select: [ed.key] });
      return;
    }
    const r = renameOps(view.diagram, ed.key, value.trim());
    if (r) props.onApply(r.ops, { select: [r.select] });
  };

  // Overlay (editor-only states, docs/DESIGN.md section E; never exported) ---------------------
  const s = vp.s;
  const overlay: ReactNode[] = [];
  const badges: ReactNode[] = [];
  const toScreen = (p: Point) => ({ x: vp.x + p.x * s, y: vp.y + p.y * s });
  if (layout) {
    // Rings sit 5 px outside what they mark (screen pixels), with the node's 12 px corners grown to match.
    const RING = 5 / s;
    const NODE_R = 12;
    const edgePath = (id: string) => {
      const route = layout.edges[id];
      return route?.points.length ? route.points.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join('') : null;
    };
    const outline = (key: string, cls: string, pad = RING) => {
      const r = parseRefKey(key);
      if (r.kind === 'edge') {
        const d = edgePath(r.id);
        const label = layout.edges[r.id]?.label;
        if (!d) return null;
        return (
          <g key={cls + key} className={cls}>
            <path d={d} className="ov-edge" />
            {label && <rect x={label.x - 3} y={label.y - 2} width={label.w + 6} height={label.h + 4} rx={(label.h + 4) / 2} className="ov-edge-label" />}
          </g>
        );
      }
      const b = r.kind === 'node' ? layout.nodes[r.id] : layout.groups[r.id];
      if (!b) return null;
      // Tables (6 px) and classes (4 px) have tighter corners than other nodes; pseudo-states are round.
      const radius = r.kind === 'group' ? 12 : nodeRadius(props.view?.diagram.nodes.find((n) => n.id === r.id), b, NODE_R);
      return <rect key={cls + key} className={cx(cls, r.kind === 'group' && 'group')} x={b.x - pad} y={b.y - pad} width={b.w + pad * 2} height={b.h + pad * 2} rx={radius + pad} />;
    };
    const ports = (id: string, out: number, key: string) => {
      const b = layout.nodes[id];
      if (!b) return null;
      // A pseudo-state (a 22 px start dot, a bar) is smaller than the handles' hit circles: they sit further out,
      // so a click on the node itself selects it instead of starting a connection.
      const shape = props.view?.diagram.nodes.find((n) => n.id === id)?.shape;
      if (shape && SMALL_SHAPES.has(shape)) out = Math.max(out, 15 / s - Math.min(b.w, b.h) / 2);
      const pts = [
        { x: b.x + b.w + out, y: b.y + b.h / 2, side: 'r' },
        { x: b.x + b.w / 2, y: b.y + b.h + out, side: 'b' },
        { x: b.x - out, y: b.y + b.h / 2, side: 'l' },
        { x: b.x + b.w / 2, y: b.y - out, side: 't' },
      ];
      return (
        <g key={key} className="ov-handles">
          {pts.map((p) => (
            <g key={p.side} data-handle={id} data-x={p.x} data-y={p.y} className="ov-handle">
              <circle cx={p.x} cy={p.y} r={11 / s} className="ov-handle-hit" />
              <circle cx={p.x} cy={p.y} r={4 / s} className="ov-handle-dot" />
            </g>
          ))}
        </g>
      );
    };

    // Problems: a dashed red ring and the message below the node.
    for (const [id, msg] of Object.entries(props.problems ?? {})) {
      const b = layout.nodes[id];
      if (!b) continue;
      overlay.push(<rect key={`problem-${id}`} className="ov-problem" x={b.x - RING} y={b.y - RING} width={b.w + RING * 2} height={b.h + RING * 2} rx={NODE_R + RING} />);
      const p = toScreen({ x: b.x + b.w / 2, y: b.y + b.h });
      badges.push(
        <span key={`pp-${id}`} className="problem-pill" style={{ left: p.x, top: p.y + 8 }}>
          {msg}
        </span>,
      );
    }
    // Changed by an agent: a pink ring and halo with a name badge while fresh, then a dot until looked at.
    const ag = props.agent;
    if (ag?.keys.length) {
      for (const k of ag.keys) {
        const r = parseRefKey(k);
        if (r.kind === 'edge') {
          const d = edgePath(r.id);
          const label = layout.edges[r.id]?.label;
          const text = props.view?.diagram.edges.find((e) => e.id === r.id)?.label;
          if (d && ag.fresh)
            overlay.push(
              <g key={`agent-${k}`}>
                <path d={d} className="ov-agent-edge" />
                {label && text && <AgentPill text={text} label={label} />}
              </g>,
            );
          continue;
        }
        const b = r.kind === 'node' ? layout.nodes[r.id] : layout.groups[r.id];
        if (!b) continue;
        if (ag.fresh) {
          if (r.kind === 'node') overlay.push(outline(k, 'ov-agent-halo', RING / 2));
          overlay.push(outline(k, 'ov-agent'));
          if (r.kind === 'node') {
            // The name badge sits under the node, centred, just outside the ring.
            const p = toScreen({ x: b.x + b.w / 2, y: b.y + b.h + RING });
            badges.push(
              <span key={`ab-${k}`} className="agent-badge" style={{ left: p.x, top: p.y + 4 }} data-testid="agent-badge">
                <Sparkles size={11} strokeWidth={2} />
                {ag.label}
              </span>,
            );
          }
        } else if (r.kind === 'node') overlay.push(<circle key={`ad-${k}`} className="ov-agent-dot" cx={b.x + b.w} cy={b.y} r={4 / s} />);
      }
    }
    if (hover && !gesture && !props.selection.includes(`node:${hover}`)) overlay.push(outline(`node:${hover}`, 'ov-hover', 0));
    for (const k of props.selection) overlay.push(outline(k, 'ov-sel'));
    // The clicked row of a selected table, tinted (until the source changes and rows may have moved).
    const rb = rowSel && rowSel.source === props.view?.source && props.selection.includes(`node:${rowSel.table}`) ? layout.nodes[rowSel.table] : undefined;
    if (rowSel && rb)
      overlay.push(<rect key="row-sel" className="ov-row" data-testid="row-highlight" x={rb.x} y={rb.y + rowSel.y} width={rb.w} height={rowSel.h} style={{ fill: 'color-mix(in srgb, var(--accent-sel) 12%, transparent)', stroke: 'none' }} />);
    for (const k of props.flash.keys) if (!ag?.keys.includes(k)) overlay.push(<g key={`flash-${props.flash.seq}-${k}`}>{outline(k, 'ov-agent')}</g>);
    if (gesture?.kind === 'connect') {
      if (gesture.target) {
        const tr = parseRefKey(gesture.target);
        const b = tr.kind === 'node' ? layout.nodes[tr.id] : layout.groups[tr.id];
        if (b) {
          overlay.push(<rect key="target-halo" className="ov-target-halo" x={b.x - 1.5 / s} y={b.y - 1.5 / s} width={b.w + 3 / s} height={b.h + 3 / s} rx={NODE_R} />);
          overlay.push(<rect key="target" className="ov-target" x={b.x} y={b.y} width={b.w} height={b.h} rx={NODE_R} />);
        }
      }
      overlay.push(<line key="connect" className="ov-connect" x1={gesture.start.x} y1={gesture.start.y} x2={gesture.cur.x} y2={gesture.cur.y} />);
      overlay.push(<circle key="connect-end" className="ov-connect-end" cx={gesture.cur.x} cy={gesture.cur.y} r={3 / s} />);
    }
    if (gesture?.kind === 'drag' && gesture.target?.group) overlay.push(outline(`group:${gesture.target.group}`, 'ov-drop'));
    if (gesture?.kind === 'drag' && gesture.topic) overlay.push(outline(`node:${gesture.topic.id}`, 'ov-drop'));
    if (gesture?.kind === 'marquee') {
      const r = rectFrom(gesture.start, gesture.cur);
      overlay.push(<rect key="marquee" className="ov-marquee" x={r.x} y={r.y} width={r.w} height={r.h} rx={4 / s} />);
    }
    for (const g of guides)
      overlay.push(
        g.axis === 'x' ? (
          <line key={`guide-x-${g.at}`} className="ov-snap" x1={g.at} x2={g.at} y1={g.from - 12 / s} y2={g.to + 12 / s} />
        ) : (
          <line key={`guide-y-${g.at}`} className="ov-snap" y1={g.at} y2={g.at} x1={g.from - 12 / s} x2={g.to + 12 / s} />
        ),
      );
    // Connect ports: on the hovered node's sides, or on the single selected node's ring.
    if (!readOnly && !gesture && !editing) {
      const sel1 = props.selection.length === 1 && props.selection[0].startsWith('node:') ? props.selection[0].slice(5) : null;
      if (sel1 && layout.nodes[sel1]) overlay.push(ports(sel1, RING, 'ports-sel'));
      if (hover && hover !== sel1 && layout.nodes[hover]) overlay.push(ports(hover, 0, 'ports-hover'));
    }
    // Pinned nodes (placed by hand) show a pin while hovered, selected or dragged.
    const pinned = view?.diagram.positions ?? {};
    const pinFor = new Set<string>([...(hover ? [hover] : []), ...props.selection.filter((k) => k.startsWith('node:')).map((k) => k.slice(5)), ...(gesture?.kind === 'drag' ? Object.keys(gesture.starts) : [])]);
    for (const id of pinFor) {
      const b = layout.nodes[id];
      if (!b || !pinned[id]) continue;
      const p = toScreen({ x: b.x, y: b.y });
      badges.push(
        <span key={`pin-${id}`} className="pin-badge" style={{ left: p.x - 2, top: p.y - 2 }} title="Position pinned">
          <Pin size={13} />
        </span>,
      );
    }
  }

  const cursor = gesture?.kind === 'pan' || space ? (gesture?.kind === 'pan' ? 'grabbing' : 'grab') : gesture?.kind === 'connect' ? 'crosshair' : gesture?.kind === 'drag' && gesture.moved ? 'grabbing' : undefined;
  const grid = 24 * s;

  return (
    <div
      className={cx('canvas', readOnly && 'read-only', hover && 'hovering', props.tool === 'connect' && 'tool-connect')}
      ref={el}
      tabIndex={0}
      role="application"
      aria-roledescription="diagram canvas"
      aria-label="Diagram. Tab and Shift+Tab step through nodes, Alt+arrow keys go to the nearest node in that direction, Enter renames, Escape clears the selection, arrow keys nudge, Delete removes. Click to select, drag to move, double-click to rename or add. Moving the cursor in the code selects its element here."
      data-testid="canvas"
      style={{
        backgroundColor: props.background,
        // The square grid: 1 px lines every 24 px (the spacing scales with the zoom, the lines stay 1 px).
        backgroundImage: 'linear-gradient(var(--grid) 1px, transparent 1px), linear-gradient(90deg, var(--grid) 1px, transparent 1px)',
        backgroundSize: `${grid}px ${grid}px`,
        backgroundPosition: `${vp.x % grid}px ${vp.y % grid}px`,
        cursor,
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        cancelAnimationFrame(raf.current);
        setGuides([]);
        setGestureBoth(null);
        setDrag(null);
        restoreSvg();
      }}
      onPointerLeave={() => !gRef.current && setHover(null)}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className={cx('world', animate && 'animate')} style={{ transform: `translate(${vp.x}px, ${vp.y}px) scale(${s})` }}>
        {vb && <div className="diagram-svg" ref={svgHost} style={{ left: vb.x, top: vb.y, width: vb.w, height: vb.h }} dangerouslySetInnerHTML={{ __html: svg }} />}
        <svg className="overlay" width="1" height="1" style={{ ['--s' as string]: s }}>
          {overlay}
        </svg>
        {editing && (
          <LabelEditor
            box={editing.box}
            initial={editing.value}
            multiline={editing.key.startsWith('node:') && !editing.row}
            kind={editing.row || ['table', 'class'].includes(view?.diagram.nodes.find((n) => `node:${n.id}` === editing.key)?.shape ?? '') ? 'group' : parseRefKey(editing.key).kind}
            onDone={commitEdit}
          />
        )}
      </div>
      <div className="canvas-badges" aria-hidden="true">
        {badges}
      </div>
      {gesture?.kind === 'drag' && gesture.topic && view && (
        <div className="drop-hint" style={{ left: gesture.topic.at.x + 14, top: gesture.topic.at.y + 18 }} data-testid="drop-hint">
          Move under <strong>{view.diagram.nodes.find((x) => x.id === gesture.topic!.id)?.label ?? gesture.topic.id}</strong>
        </div>
      )}
      {gesture?.kind === 'drag' && gesture.target && view && (
        <div className="drop-hint" style={{ left: gesture.target.at.x + 14, top: gesture.target.at.y + 18 }} data-testid="drop-hint">
          {gesture.target.group
            ? <>Move into <strong>{view.diagram.groups.find((x) => x.id === gesture.target!.group)?.label ?? gesture.target.group}</strong></>
            : <>Move out of <strong>{view.diagram.groups.find((x) => x.id === gesture.parent)?.label ?? gesture.parent}</strong></>}
        </div>
      )}
      <div className="sr-only" aria-live="polite">
        {view && props.selection.length === 1 ? selectionLabel(view, props.selection[0]) : props.selection.length > 1 ? `${props.selection.length} selected` : ''}
      </div>
      {props.emptyHint}
      {props.children}
    </div>
  );
});

/** Snap a drag of these nodes to the other nodes' edges and centres. */
function snapToOthers(v: View, g: { starts: Record<string, Point> }, dx: number, dy: number, threshold: number) {
  const ids = Object.keys(g.starts);
  const boxes = ids.map((id) => v.layout.nodes[id]).filter((b): b is Box => !!b);
  if (!boxes.length) return { dx, dy, guides: [] as Guide[] };
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const box = { x: x0, y: y0, w: Math.max(...boxes.map((b) => b.x + b.w)) - x0, h: Math.max(...boxes.map((b) => b.y + b.h)) - y0 };
  const moving = new Set(ids);
  const others = v.diagram.nodes
    .filter((n) => !moving.has(n.id))
    .map((n) => v.layout.nodes[n.id])
    .filter((b): b is Box => !!b)
    .slice(0, 500);
  return snapDelta(box, others, dx, dy, threshold);
}

/** What a screen reader hears for a selected element. */
function selectionLabel(view: View, key: string): string {
  const r = parseRefKey(key);
  if (r.kind === 'node') return `Node ${view.diagram.nodes.find((n) => n.id === r.id)?.label ?? r.id}`;
  if (r.kind === 'group') return `Group ${view.diagram.groups.find((g) => g.id === r.id)?.label ?? r.id}`;
  const e = view.diagram.edges.find((x) => x.id === r.id);
  return e ? `Edge from ${e.from} to ${e.to}${e.label ? `, ${e.label}` : ''}` : '';
}

function LabelEditor(props: { box: Box; initial: string; multiline: boolean; kind: string; onDone: (v: string | null) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  const [value, setValue] = useState(props.initial);
  useLayoutEffect(() => {
    const t = ref.current!;
    t.focus();
    t.select();
  }, []);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    props.onDone(v);
  };
  const lines = Math.max(1, value.split('\n').length);
  const h = Math.max(props.box.h, lines * 18 + 12);
  return (
    <textarea
      ref={ref}
      className={cx('label-editor', props.kind)}
      style={{ left: props.box.x, top: props.box.y + (props.box.h - h) / 2, width: props.box.w, height: h }}
      value={value}
      spellCheck={false}
      onChange={(e) => setValue(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') finish(null);
        else if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          finish(value);
        }
      }}
      onBlur={() => finish(value)}
    />
  );
}

export { refKey };

/** An agent's edge label: the renderer's pill (same size and lines) in agent-soft, with the agent's text colour. */
function AgentPill({ text, label }: { text: string; label: Box }) {
  const ls = edgeLabelSize(text);
  const cx = label.x + label.w / 2;
  const cy = label.y + label.h / 2;
  const y0 = cy - ((ls.lines.length - 1) * 14) / 2;
  return (
    <>
      <rect x={cx - ls.w / 2 + 0.5} y={cy - ls.h / 2 + 0.5} width={ls.w - 1} height={ls.h - 1} rx={Math.min(10, (ls.h - 1) / 2)} className="ov-agent-pill" />
      {ls.lines.map((line, i) => (
        <text key={i} x={cx} y={y0 + i * 14} fontSize={11} className="ov-agent-pill-text">
          {line}
        </text>
      ))}
    </>
  );
}
