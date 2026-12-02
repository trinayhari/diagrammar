import type ELKConstructor from 'elkjs/lib/elk.bundled.js';
import type { Box, Diagram, DiagramGroup, DiagramNode, EdgeRoute, Layout, Point } from './types.js';
import { textWidth, wrapText } from './measure.js';
import { ICON_FIGURE, PERSON_BODY_Y, PERSON_FIGURE, nodeOutline, rayToOutline } from './outline.js';
import { groupHeader } from './style.js';

/** Node labels: 13/500 on an 18 px line. */
export const FONT_SIZE = 13;
export const LINE_HEIGHT = 18;
/** Labels under an icon or a person: 12.5/500 on a 16 px line, 8 px below the figure. */
export const ICON_LABEL_SIZE = 12.5;
export const ICON_LINE_HEIGHT = 16;
export const ICON_LABEL_GAP = 8;
/** Sublabels: 11/400 on a 14 px line, 1 px under an icon's label (2 px under a box's). */
export const SUB_SIZE = 11;
export const SUB_LINE_HEIGHT = 14;
/** Edge label pills: 11/500 text, 20 px tall, 7 px padding each side. */
export const EDGE_LABEL_SIZE = 11;
export const PILL_HEIGHT = 20;
const PILL_PAD = 7;
export const ICON_SIZE = ICON_FIGURE;
/** Icon drawn beside the label inside a shaped node. */
export const INLINE_ICON = 20;
export const INLINE_ICON_GAP = 8;
/** Padding inside a box (10 × 14), and the smallest box. */
const PAD_X = 14;
const PAD_Y = 10;
const MIN_W = 96;
const MIN_H = 40;
const LABEL_MAX = 180;
const ICON_LABEL_MAX = 140;
export const GROUP_PAD = { top: 44, side: 20, bottom: 20 };
/** Above this many nodes (groups included) or edges, layout trades some polish for speed. */
export const LARGE_GRAPH = { nodes: 60, edges: 90 };

export interface NodeGeometry {
  w: number;
  h: number;
  lines: string[];
  /** The sublabel's lines. */
  sub: string[];
  /** Size and line height of the label (smaller under icons and people). */
  fontSize: number;
  lineHeight: number;
}

/** Whether a node draws a figure (an icon tile, a person) with its label below, rather than a box around it. */
export const figureNode = (n: { shape: string }) => n.shape === 'icon' || n.shape === 'person';

/**
 * Wrap a label to `maxW`. Labels wrap to at most two lines: one that would take more is given more width
 * (up to 1.8×) before it takes a third. A node with a fixed width wraps to that width.
 */
function labelLines(text: string, size: number, maxW: number, fixed: boolean): string[] {
  let lines = wrapText(text, size, maxW);
  if (fixed || lines.length <= 2 || text.split('\n').length > 2) return lines;
  for (let w = maxW + 20; w <= maxW * 1.8 && lines.length > 2; w += 20) lines = wrapText(text, size, w);
  return lines;
}

/** Size of a node and its wrapped label lines. Shared by layout and renderer. */
export function nodeGeometry(n: DiagramNode): NodeGeometry {
  const figure = figureNode(n);
  // Notes are written smaller and lighter, as annotations (12/400).
  const fontSize = figure ? ICON_LABEL_SIZE : n.shape === 'note' ? 12 : FONT_SIZE;
  const lineHeight = figure ? ICON_LINE_HEIGHT : n.shape === 'note' ? 17 : LINE_HEIGHT;
  const iconW = n.icon && !figure ? INLINE_ICON + INLINE_ICON_GAP : 0;
  const maxW = n.width ? Math.max(40, n.width - 2 * PAD_X - iconW) : figure ? ICON_LABEL_MAX : LABEL_MAX;
  const lines = n.label ? labelLines(n.label, fontSize, maxW, !!n.width) : [];
  const sub = n.sublabel ? wrapText(n.sublabel, SUB_SIZE, Math.max(maxW, 140)) : [];
  const subW = Math.max(0, ...sub.map((l) => textWidth(l, SUB_SIZE) * 0.975));
  const tw = Math.max(0, ...lines.map((l) => textWidth(l, fontSize))) + iconW;
  const cw = Math.max(tw, subW);
  const subH = sub.length ? sub.length * SUB_LINE_HEIGHT + (figure ? 1 : 2) : 0;
  const th = lines.length * lineHeight + subH;
  let w: number;
  let h: number;
  switch (n.shape) {
    case 'icon':
      w = Math.max(ICON_SIZE + 16, cw + 8);
      h = ICON_SIZE + (lines.length || sub.length ? ICON_LABEL_GAP + th : 0);
      break;
    case 'person':
      w = Math.max(ICON_SIZE + 16, cw + 8);
      h = PERSON_FIGURE + (lines.length || sub.length ? ICON_LABEL_GAP + th : 0);
      break;
    case 'text':
      w = cw + 8;
      h = th + 8;
      break;
    case 'circle': {
      const d = Math.max(64, Math.hypot(cw, th) + 24);
      w = h = d;
      break;
    }
    case 'ellipse':
      w = Math.max(110, cw * 1.3 + 32);
      h = Math.max(52, th * 1.4 + 24);
      break;
    case 'diamond':
      // The label box × 1.6, with room above and below so the points don't crowd the text.
      w = Math.max(120, cw * 1.6 + 24);
      h = Math.max(80, th * 1.6 + 58);
      break;
    case 'cylinder':
      w = Math.max(MIN_W, cw + 2 * PAD_X + 4);
      h = Math.max(60, th + 2 * PAD_Y + 20);
      break;
    case 'queue':
      w = Math.max(110, cw + 2 * PAD_X + 24);
      h = Math.max(44, th + 2 * PAD_Y + 4);
      break;
    case 'cloud':
      w = Math.max(120, cw * 1.4 + 44);
      h = Math.max(64, th * 1.4 + 40);
      break;
    case 'hexagon':
      w = Math.max(MIN_W, cw + 2 * 22 + 16);
      h = Math.max(MIN_H, th + 2 * PAD_Y + 4);
      break;
    case 'parallelogram':
      w = Math.max(MIN_W, cw + 2 * 16 + 2 * PAD_X);
      h = Math.max(MIN_H, th + 2 * PAD_Y + 2);
      break;
    case 'document':
      w = Math.max(MIN_W, cw + 2 * PAD_X + 4);
      h = Math.max(48, th + 2 * PAD_Y + 10);
      break;
    case 'note':
      w = Math.max(MIN_W, cw + 2 * PAD_X + 6);
      h = Math.max(MIN_H + 4, th + 2 * PAD_Y + 6);
      break;
    default: {
      w = Math.max(MIN_W, cw + 2 * PAD_X);
      h = Math.max(MIN_H, th + 2 * PAD_Y);
    }
  }
  if (n.width) w = n.width;
  if (n.height) h = n.height;
  return { w: Math.ceil(w), h: Math.ceil(h), lines, sub, fontSize, lineHeight };
}

/** Size of an edge label's pill, and its lines (wrapped at 160 px). */
export function edgeLabelSize(label: string) {
  const lines = wrapText(label, EDGE_LABEL_SIZE, 160);
  return {
    w: Math.ceil(Math.max(...lines.map((l) => textWidth(l, EDGE_LABEL_SIZE))) + 2 * PILL_PAD + 2),
    h: PILL_HEIGHT + (lines.length - 1) * 14,
    lines,
  };
}

const DIR = { right: 'RIGHT', down: 'DOWN', left: 'LEFT', up: 'UP' } as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ElkNode = any;

type Elk = InstanceType<typeof ELKConstructor>;
let elkLoading: Promise<Elk> | null = null;

/**
 * ELK (~1.5 MB) is loaded on first use, so code that only parses, edits or renders (the editor's main thread,
 * whose layout runs in a Web Worker) never downloads it.
 */
function loadElk(): Promise<Elk> {
  if (elkLoading) return elkLoading;
  const loading = import('elkjs/lib/elk.bundled.js').then((m) => {
    const Ctor = ((m as { default?: typeof ELKConstructor }).default ?? m) as typeof ELKConstructor;
    return new Ctor();
  });
  // A failed load (a network blip in the browser) can be retried by the next layout. Attached once, not per call.
  loading.catch(() => {
    if (elkLoading === loading) elkLoading = null;
  });
  elkLoading = loading;
  return loading;
}

export async function layoutDiagram(d: Diagram): Promise<Layout> {
  const elk = await loadElk();
  const sp = d.spacing;
  const childrenOf = new Map<string | null, ElkNode[]>();
  const push = (parent: string | null, n: ElkNode) => {
    if (!childrenOf.has(parent)) childrenOf.set(parent, []);
    childrenOf.get(parent)!.push(n);
  };
  for (const n of d.nodes) {
    const g = nodeGeometry(n);
    push(n.parent, { id: n.id, width: g.w, height: g.h });
  }
  const groupIds = new Set(d.groups.map((g) => g.id));
  const build = (parent: string | null): ElkNode[] => {
    const own = childrenOf.get(parent) ?? [];
    const groups = d.groups
      .filter((g) => g.parent === parent)
      .map((g) => ({
        id: g.id,
        layoutOptions: {
          'elk.padding': `[top=${GROUP_PAD.top},left=${GROUP_PAD.side},bottom=${GROUP_PAD.bottom},right=${GROUP_PAD.side}]`,
          'elk.nodeSize.constraints': 'MINIMUM_SIZE',
          'elk.nodeSize.minimum': `(${Math.max(120, Math.ceil(groupTitleWidth(g)) + 20)},60)`,
        },
        children: build(g.id),
      }));
    return [...groups, ...own];
  };

  const reversed = backEdges(d);
  // Network-simplex placement and model-order crossing minimization read best but grow steeply with size
  // (a 300-node graph takes minutes, and the editor lays out on every keystroke); big graphs use the fast ones.
  const big = d.nodes.length + d.groups.length > LARGE_GRAPH.nodes || d.edges.length > LARGE_GRAPH.edges;
  const graph: ElkNode = {
    id: '__root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': DIR[d.direction],
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.layered.spacing.nodeNodeBetweenLayers': String(Math.round(70 * sp)),
      'elk.spacing.nodeNode': String(Math.round(40 * sp)),
      'elk.layered.spacing.edgeNodeBetweenLayers': String(Math.round(24 * sp)),
      'elk.spacing.edgeNode': String(Math.round(20 * sp)),
      'elk.spacing.edgeEdge': String(Math.round(12 * sp)),
      'elk.spacing.edgeLabel': '6',
      'elk.layered.nodePlacement.strategy': big ? 'BRANDES_KOEPF' : 'NETWORK_SIMPLEX',
      'elk.layered.crossingMinimization.semiInteractive': 'true',
      'elk.layered.considerModelOrder.strategy': big ? 'NONE' : 'NODES_AND_EDGES',
      'elk.edgeLabels.placement': 'CENTER',
      'elk.padding': '[top=12,left=12,bottom=12,right=12]',
    },
    children: build(null),
    edges: d.edges.map((e) => ({
      id: e.id,
      sources: [reversed.has(e.id) ? e.to : e.from],
      targets: [reversed.has(e.id) ? e.from : e.to],
      labels: e.label ? [{ text: e.label, ...sizeOf(e.label) }] : [],
    })),
  };

  let out: ElkNode;
  try {
    out = await elk.layout(graph);
  } catch {
    // ELK can reject unusual hierarchies (e.g. edges between a group and its own member); fall back to a flat layout.
    out = await elk.layout({ ...graph, layoutOptions: { ...graph.layoutOptions, 'elk.hierarchyHandling': 'SEPARATE_CHILDREN' } });
  }

  const nodes: Record<string, Box> = {};
  const groups: Record<string, Box> = {};
  const abs = new Map<string, Point>();
  abs.set('__root', { x: 0, y: 0 });
  const visit = (n: ElkNode, ox: number, oy: number) => {
    for (const c of n.children ?? []) {
      const box = { x: ox + (c.x ?? 0), y: oy + (c.y ?? 0), w: c.width ?? 0, h: c.height ?? 0 };
      if (groupIds.has(c.id)) groups[c.id] = box;
      else nodes[c.id] = box;
      abs.set(c.id, { x: box.x, y: box.y });
      visit(c, box.x, box.y);
    }
  };
  visit(out, 0, 0);

  const edges: Record<string, EdgeRoute> = {};
  const collectEdges = (n: ElkNode) => {
    for (const e of n.edges ?? []) {
      const off = abs.get(e.container ?? n.id) ?? { x: 0, y: 0 };
      const sec = e.sections?.[0];
      if (!sec) continue;
      const pts: Point[] = [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint].map((p: Point) => ({ x: p.x + off.x, y: p.y + off.y }));
      if (reversed.has(e.id)) pts.reverse();
      const lab = e.labels?.[0];
      edges[e.id] = {
        points: simplifyRoute(pts),
        label: lab ? { x: off.x + lab.x, y: off.y + lab.y, w: lab.width, h: lab.height } : undefined,
      };
    }
    for (const c of n.children ?? []) collectEdges(c);
  };
  collectEdges(out);

  const layout: Layout = { width: out.width ?? 0, height: out.height ?? 0, nodes, groups, edges };
  // Missing routes (rare) get straight lines.
  for (const e of d.edges) if (!layout.edges[e.id]) layout.edges[e.id] = straightRoute(d, layout, e.id);
  snapToOutlines(d, layout, d.edges.map((e) => e.id));
  // Pills go on the lines as they are finally drawn, ends snapped onto the shapes.
  labelsOnLines(d, nodes, groups, edges);
  applyPinned(d, layout);
  return layout;
}

/**
 * Drop repeated points and points in the middle of a straight run (ELK leaves them where an edge crosses a group's
 * border), so each segment is one straight stretch: snapping then slides whole stretches, and a straight line
 * stays a two-point line.
 */
export function simplifyRoute(pts: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2];
      const cross = (last.x - a.x) * (p.y - a.y) - (last.y - a.y) * (p.x - a.x);
      const dot = (last.x - a.x) * (p.x - last.x) + (last.y - a.y) * (p.y - last.y);
      const len = Math.hypot(p.x - a.x, p.y - a.y);
      if (len > 0 && Math.abs(cross) / len < 0.5 && dot >= 0) out.pop();
    }
    out.push(p);
  }
  if (out.length < 2) return pts;
  // ELK's coordinates can be a fraction of a pixel off square; line them up so segments are truly orthogonal.
  for (let i = 1; i < out.length; i++) {
    const a = out[i - 1];
    const b = out[i];
    if (Math.abs(b.y - a.y) < 1 && Math.abs(b.x - a.x) >= 1) out[i] = { ...b, y: a.y };
    else if (Math.abs(b.x - a.x) < 1 && Math.abs(b.y - a.y) >= 1) out[i] = { ...b, x: a.x };
  }
  return out;
}

type Part = 'all' | 'figure';
interface EdgeEnd {
  route: EdgeRoute;
  /** The node at this end, and the one at the other. */
  node: DiagramNode;
  other: string;
  endIdx: number;
  nextIdx: number;
}

const iconish = (n: DiagramNode | undefined) => n?.shape === 'icon' || n?.shape === 'person';

/** Where lines from the side (y) or from above (x) meet an icon's or a person's figure best: its middle (a person's body). */
function figureCenter(n: DiagramNode, box: Box, horizontal: boolean): number {
  if (!horizontal) return box.x + box.w / 2;
  return box.y + (n.shape === 'person' ? PERSON_BODY_Y : ICON_FIGURE / 2);
}

/** Range of y (lines from the side) or x (lines from above or below) at which a straight line meets an icon's or person's figure. */
function figureRange(n: DiagramNode, box: Box, horizontal: boolean): [number, number] {
  const inset = 4;
  if (!horizontal) {
    const half = (n.shape === 'person' ? 26 : ICON_FIGURE) / 2 - inset;
    return [box.x + box.w / 2 - half, box.x + box.w / 2 + half];
  }
  return n.shape === 'person' ? [box.y + 10, box.y + 39] : [box.y + inset, box.y + ICON_FIGURE - inset];
}

/** Keep a line from the side off a person's neck, where it would pass between head and shoulders. */
function offNeck(n: DiagramNode, box: Box, horizontal: boolean, v: number, lo = -Infinity, hi = Infinity): number {
  if (n.shape !== 'person' || !horizontal) return v;
  const [a, b] = [box.y + 20, box.y + 29];
  if (v <= a || v >= b) return v;
  const ok = [a, b].filter((x) => x >= lo - 0.01 && x <= hi + 0.01).sort((x, y) => Math.abs(x - v) - Math.abs(y - v));
  return ok[0] ?? v;
}

/**
 * ELK attaches edges to bounding boxes. Move the ends of these edges onto the outline that is actually drawn
 * (a diamond's edge, a cloud, an icon), so arrows touch the shape instead of stopping short of it.
 *
 * Icon and person nodes draw a figure above a label: lines from the side or from above must reach the figure,
 * not stop in the empty space beside it (or at a person's neck). When a line on a side would miss it, the
 * orthogonal lines on that side are slid onto the figure first, as little as possible, keeping their order and
 * moving a label that sits on the slid segment along with it.
 */
export function snapToOutlines(d: Diagram, layout: Layout, edgeIds: Iterable<string>) {
  const nodeById = new Map(d.nodes.map((n) => [n.id, n]));
  const edgeById = new Map(d.edges.map((e) => [e.id, e]));
  const cache = new Map<string, Record<Part, Point[][]>>();
  const outline = (n: DiagramNode, part: Part) => {
    let o = cache.get(n.id);
    if (!o) {
      const box = layout.nodes[n.id];
      const geo = nodeGeometry(n);
      const lw = Math.max(0, ...geo.lines.map((l) => textWidth(l, geo.fontSize)), ...geo.sub.map((l) => textWidth(l, SUB_SIZE)));
      const all = nodeOutline(n, box.w, box.h, lw, true);
      o = { all, figure: iconish(n) ? nodeOutline(n, box.w, box.h, lw, false) : all };
      cache.set(n.id, o);
    }
    return o[part];
  };
  const ends: EdgeEnd[] = [];
  for (const id of edgeIds) {
    const e = edgeById.get(id);
    const route = layout.edges[id];
    if (!e || !route || route.points.length < 2) continue;
    const k = route.points.length;
    const to = nodeById.get(e.to);
    const from = nodeById.get(e.from);
    if (to && layout.nodes[to.id]) ends.push({ route, node: to, other: e.from, endIdx: k - 1, nextIdx: k - 2 });
    if (from && layout.nodes[from.id]) ends.push({ route, node: from, other: e.to, endIdx: 0, nextIdx: 1 });
  }
  /** Unit direction in which the line enters the node at this end, or undefined for a degenerate segment. */
  const dir = (end: EdgeEnd) => {
    const p = end.route.points[end.endIdx];
    const q = end.route.points[end.nextIdx];
    const len = Math.hypot(p.x - q.x, p.y - q.y);
    return len < 1 ? undefined : { x: (p.x - q.x) / len, y: (p.y - q.y) / len };
  };
  // Lines arriving from below may stop at an icon's label; from the side or above they must reach the figure.
  const partFor = (n: DiagramNode, u: Point): Part => (iconish(n) && u.y > -0.5 ? 'figure' : 'all');
  const hit = (end: EdgeEnd, u: Point) => {
    const box = layout.nodes[end.node.id];
    const p = end.route.points[end.endIdx];
    return rayToOutline(outline(end.node, partFor(end.node, u)), { x: p.x - box.x, y: p.y - box.y }, u, Math.hypot(box.w, box.h) + 1);
  };

  // 1. Slide orthogonal lines that pass beside an icon's or person's figure onto it.
  const sides = new Map<string, { end: EdgeEnd; horizontal: boolean }[]>();
  for (const end of ends) {
    if (!iconish(end.node)) continue;
    const u = dir(end);
    if (!u) continue;
    const horizontal = Math.abs(u.y) < 1e-6;
    if (!horizontal && Math.abs(u.x) > 1e-6) continue;
    // Lines from below stop at the label, which spans the node's width.
    if (!horizontal && u.y < 0) continue;
    const key = `${end.node.id}:${horizontal ? (u.x > 0 ? 'left' : 'right') : 'top'}`;
    if (!sides.has(key)) sides.set(key, []);
    sides.get(key)!.push({ end, horizontal });
  }
  for (const list of sides.values()) {
    const { node } = list[0].end;
    const box = layout.nodes[node.id];
    const horizontal = list[0].horizontal;
    const [lo, hi] = figureRange(node, box, horizontal);
    const at = (end: EdgeEnd) => (horizontal ? end.route.points[end.endIdx].y : end.route.points[end.endIdx].x);
    // Where each line may go: onto the figure and, for a straight two-point line, still onto the node at its other end.
    const items: { end: EdgeEnd; cur: number; lo: number; hi: number }[] = [];
    for (const { end } of list) {
      let [a, b] = [lo, hi];
      if (end.route.points.length === 2) {
        const o = layout.nodes[end.other] ?? layout.groups[end.other];
        if (!o) continue;
        const on = nodeById.get(end.other);
        const [olo, ohi] = on && iconish(on) ? figureRange(on, o, horizontal) : horizontal ? [o.y + 6, o.y + o.h - 6] : [o.x + 6, o.x + o.w - 6];
        [a, b] = [Math.max(a, olo), Math.min(b, ohi)];
        if (a > b) continue;
      }
      items.push({ end, cur: at(end), lo: a, hi: b });
    }
    // Aim the lines at the figure's middle, 12 px apart, keeping the order ELK gave them; where that would run a
    // line through another node, move them as little as possible instead.
    items.sort((x, y) => x.cur - y.cur);
    const gap = items.length > 1 ? Math.min(12, (hi - lo) / (items.length - 1)) : 0;
    const mid = figureCenter(node, box, horizontal);
    const place = (want: (i: number) => number) => {
      const v = items.map((it, i) => offNeck(node, box, horizontal, Math.min(it.hi, Math.max(it.lo, want(i))), it.lo, it.hi));
      for (let i = 1; i < v.length; i++) v[i] = Math.max(v[i], v[i - 1] + gap);
      for (let i = v.length - 1; i >= 0; i--) v[i] = Math.min(v[i], items[i].hi, i + 1 < v.length ? v[i + 1] - gap : Infinity);
      for (let i = 0; i < v.length; i++) v[i] = offNeck(node, box, horizontal, Math.max(v[i], items[i].lo), items[i].lo, items[i].hi);
      return v;
    };
    const centered = place((i) => mid + (i - (items.length - 1) / 2) * gap);
    const blocked = centered.some((val, i) => {
      const { end } = items[i];
      const p = end.route.points[end.endIdx];
      const q = end.route.points[end.nextIdx];
      const seg = horizontal ? [{ ...p, y: val }, { ...q, y: val }] : [{ ...p, x: val }, { ...q, x: val }];
      return d.nodes.some((o) => o.id !== end.node.id && o.id !== end.other && layout.nodes[o.id] && crosses(seg, layout.nodes[o.id]));
    });
    const v = blocked ? place((i) => items[i].cur) : centered;
    items.forEach((it, i) => {
      const { route } = it.end;
      const delta = v[i] - it.cur;
      if (Math.abs(delta) < 0.01 || v[i] > it.hi + 0.01) return;
      const p = route.points[it.end.endIdx];
      const q = route.points[it.end.nextIdx];
      // Move a label that sits on this segment along with it.
      const lab = route.label;
      if (lab) {
        const c = horizontal ? lab.y + lab.h / 2 : lab.x + lab.w / 2;
        const along = horizontal ? lab.x + lab.w / 2 : lab.y + lab.h / 2;
        const [a, b] = horizontal ? [Math.min(p.x, q.x), Math.max(p.x, q.x)] : [Math.min(p.y, q.y), Math.max(p.y, q.y)];
        if (Math.abs(c - it.cur) < 1 && along >= a && along <= b) route.label = horizontal ? { ...lab, y: lab.y + delta } : { ...lab, x: lab.x + delta };
      }
      const set = (pt: Point) => (horizontal ? { ...pt, y: v[i] } : { ...pt, x: v[i] });
      route.points[it.end.endIdx] = set(p);
      route.points[it.end.nextIdx] = set(q);
    });
  }

  // 2. Move every end along its last segment onto the drawn outline.
  for (const end of ends) {
    const u = dir(end);
    if (!u) continue;
    const t = hit(end, u);
    if (!t) continue;
    const p = end.route.points[end.endIdx];
    end.route.points[end.endIdx] = { x: p.x + u.x * t, y: p.y + u.y * t };
  }
}

/**
 * Edges that close a cycle, found by a depth-first search in the order the flow was written: nodes nothing
 * points at first, then nodes by their first outgoing edge. ELK lays these out reversed, so the flow reads
 * in the order the author wrote it (retry loops point back up instead of turning the whole chart upside down).
 *
 * ELK lays out groups as single nodes in their parent, so an edge that crosses a group boundary is lifted to
 * the children of its endpoints' common ancestor (`db -> users` with db inside `cloud` counts as
 * `cloud -> users`); cycles through groups are found there. Edges between a group and its own member are
 * left alone.
 */
export function backEdges(d: Diagram): Set<string> {
  const parent = new Map<string, string | null>();
  const line = new Map<string, number>();
  for (const n of d.nodes) {
    parent.set(n.id, n.parent);
    line.set(n.id, n.line);
  }
  for (const g of d.groups) {
    parent.set(g.id, g.parent);
    line.set(g.id, g.line);
  }
  const chain = (id: string) => {
    const c: (string | null)[] = [id];
    for (let p = parent.get(id) ?? null; p; p = parent.get(p) ?? null) c.push(p);
    c.push(null);
    return c;
  };
  const out = new Map<string, { id: string; to: string }[]>();
  const indeg = new Map<string, number>();
  const firstOut = new Map<string, number>();
  d.edges.forEach((e, i) => {
    if (e.from === e.to) return;
    const a = chain(e.from);
    const b = chain(e.to);
    const inB = new Set(b);
    const ia = a.findIndex((x) => inB.has(x));
    const ib = b.indexOf(a[ia]);
    if (ia === 0 || ib === 0) return; // a group and its own member
    const from = a[ia - 1]!;
    const to = b[ib - 1]!;
    if (!out.has(from)) out.set(from, []);
    out.get(from)!.push({ id: e.id, to });
    indeg.set(to, (indeg.get(to) ?? 0) + 1);
    if (!firstOut.has(from)) firstOut.set(from, i);
  });
  const roots = [...line.keys()].sort(
    (x, y) =>
      Number(indeg.has(x)) - Number(indeg.has(y)) ||
      (firstOut.get(x) ?? Infinity) - (firstOut.get(y) ?? Infinity) ||
      line.get(x)! - line.get(y)!,
  );
  const state = new Map<string, 1 | 2>(); // 1 = on stack, 2 = done
  const back = new Set<string>();
  for (const start of roots) {
    if (state.has(start)) continue;
    const stack: { id: string; i: number }[] = [{ id: start, i: 0 }];
    state.set(start, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const edges = out.get(top.id) ?? [];
      if (top.i >= edges.length) {
        state.set(top.id, 2);
        stack.pop();
        continue;
      }
      const e = edges[top.i++];
      const st = state.get(e.to);
      if (st === 1) back.add(e.id);
      else if (!st) {
        state.set(e.to, 1);
        stack.push({ id: e.to, i: 0 });
      }
    }
  }
  return back;
}

function sizeOf(label: string) {
  const s = edgeLabelSize(label);
  return { width: s.w, height: s.h };
}

/** Apply pinned positions from the layout block, then fix group bounds and affected edges. */
export function applyPinned(d: Diagram, layout: Layout, extra: Record<string, Point> = {}) {
  const pins = { ...d.positions, ...extra };
  const moved = new Set<string>();
  for (const [id, p] of Object.entries(pins)) {
    const b = layout.nodes[id];
    if (!b) continue;
    if (b.x !== p.x || b.y !== p.y) {
      layout.nodes[id] = { ...b, x: p.x, y: p.y };
      moved.add(id);
    }
  }
  if (!moved.size) return layout;
  // Recompute bounds of groups that contain moved nodes, innermost first.
  const parentOf = new Map<string, string | null>();
  for (const n of d.nodes) parentOf.set(n.id, n.parent);
  for (const g of d.groups) parentOf.set(g.id, g.parent);
  const dirty = new Set<string>();
  for (const id of moved) {
    let p = parentOf.get(id) ?? null;
    while (p) {
      dirty.add(p);
      p = parentOf.get(p) ?? null;
    }
  }
  const depth = (id: string) => {
    let k = 0;
    let p = parentOf.get(id) ?? null;
    while (p) {
      k++;
      p = parentOf.get(p) ?? null;
    }
    return k;
  };
  for (const gid of [...dirty].sort((a, b) => depth(b) - depth(a))) {
    const kids = [
      ...d.nodes.filter((n) => n.parent === gid).map((n) => layout.nodes[n.id]),
      ...d.groups.filter((g) => g.parent === gid).map((g) => layout.groups[g.id]),
    ].filter(Boolean);
    if (!kids.length) continue;
    const x0 = Math.min(...kids.map((k) => k.x)) - GROUP_PAD.side;
    const y0 = Math.min(...kids.map((k) => k.y)) - GROUP_PAD.top;
    const x1 = Math.max(...kids.map((k) => k.x + k.w)) + GROUP_PAD.side;
    const y1 = Math.max(...kids.map((k) => k.y + k.h)) + GROUP_PAD.bottom;
    layout.groups[gid] = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    moved.add(gid);
  }
  const rerouted = d.edges.filter((e) => moved.has(e.from) || moved.has(e.to)).map((e) => e.id);
  for (const id of rerouted) layout.edges[id] = straightRoute(d, layout, id);
  snapToOutlines(d, layout, rerouted);
  // Pins can move nodes past ELK's canvas (or shrink it): keep width/height in step with what is drawn.
  const bounds = layoutBounds(layout);
  layout.width = bounds.w + 2 * ROOT_MARGIN;
  layout.height = bounds.h + 2 * ROOT_MARGIN;
  return layout;
}

/** Width of a group's header from its left edge: its icon, chip or tile, and the title. */
function groupTitleWidth(g: DiagramGroup): number {
  const h = groupHeader(g);
  return h.titleX + h.titleWidth;
}

/** The margin ELK leaves around the drawing (the root graph's elk.padding). */
const ROOT_MARGIN = 12;

function boxOf(layout: Layout, id: string): Box | undefined {
  return layout.nodes[id] ?? layout.groups[id];
}

/** A simple route for edges whose endpoints were moved by hand: center to center, clipped at the borders. */
export function straightRoute(d: Diagram, layout: Layout, edgeId: string): EdgeRoute {
  const e = d.edges.find((x) => x.id === edgeId)!;
  const a = boxOf(layout, e.from);
  const b = boxOf(layout, e.to);
  if (!a || !b) return { points: [] };
  if (e.from === e.to) {
    const x = a.x + a.w;
    const y = a.y + a.h / 2;
    return {
      points: [
        { x: x - 10, y: a.y },
        { x: x - 10, y: a.y - 22 },
        { x: x + 22, y: a.y - 22 },
        { x: x + 22, y },
        { x, y },
      ],
      label: e.label ? labelBox(e.label, { x: x + 22, y: a.y - 22 }) : undefined,
    };
  }
  // Aim at what is drawn: an icon's figure sits above its label, and a person's body below its head.
  const anchor = (id: string, box: Box) => {
    const n = d.nodes.find((x) => x.id === id);
    const y = n?.shape === 'icon' ? ICON_FIGURE / 2 : n?.shape === 'person' ? PERSON_BODY_Y : box.h / 2;
    return { x: box.x + box.w / 2, y: box.y + y };
  };
  const ca = anchor(e.from, a);
  const cb = anchor(e.to, b);
  const p1 = clip(a, ca, cb);
  const p2 = clip(b, cb, ca);
  const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  return { points: [p1, p2], label: e.label ? labelBox(e.label, mid) : undefined };
}

const overlaps = (a: Box, b: Box, m = 0) => a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m;

/**
 * Move each label ELK placed beside its edge onto the edge itself, so it reads as part of the line. A label
 * that would cover a node, a group's title or another label (parallel edges close together, short segments),
 * and self loops, keep the spot ELK made for them beside the line.
 */
function labelsOnLines(d: Diagram, nodes: Record<string, Box>, groups: Record<string, Box>, edges: Record<string, EdgeRoute>) {
  const obstacles: Box[] = [
    ...Object.values(nodes),
    ...d.groups.filter((g) => groups[g.id]).map((g) => ({ x: groups[g.id].x, y: groups[g.id].y, w: groupTitleWidth(g) + 8, h: 32 })),
  ];
  const elkBox = new Map<string, Box>();
  for (const e of d.edges) {
    const r = edges[e.id];
    if (r?.label) elkBox.set(e.id, r.label);
  }
  // Labels that can't go on their line keep ELK's spot beside it, which every other pill must then stay off: place
  // the rest again around them until no more are left beside their lines (the set only grows, so this ends).
  const kept = new Set(d.edges.filter((e) => e.from === e.to && elkBox.has(e.id)).map((e) => e.id));
  for (;;) {
    const placed: Box[] = [...kept].map((id) => elkBox.get(id)!);
    const newlyKept: string[] = [];
    const spot = new Map<string, Box>();
    for (const e of d.edges) {
      const r = edges[e.id];
      if (!elkBox.has(e.id) || kept.has(e.id) || !r) continue;
      // A pill hides what passes under it, so a spot clear of other lines is best, but one over a line beats one
      // beside the edge; nodes, group titles and other pills are never covered.
      const spots = onLine(r.points, elkBox.get(e.id)!).filter((c) => !obstacles.some((o) => overlaps(c, o, 4)) && !placed.some((o) => overlaps(c, o, 2)));
      const cand = spots.find((c) => !d.edges.some((o) => o.id !== e.id && crosses(edges[o.id]?.points ?? [], c))) ?? spots[0];
      if (!cand) {
        newlyKept.push(e.id);
        continue;
      }
      spot.set(e.id, cand);
      placed.push(cand);
    }
    if (newlyKept.length) {
      for (const id of newlyKept) kept.add(id);
      continue;
    }
    for (const [id, box] of elkBox) edges[id].label = spot.get(id) ?? box;
    return;
  }
}

/** Whether a polyline passes through a box (shrunk by a pixel, so lines along its border don't count). */
function crosses(pts: Point[], box: Box): boolean {
  const [x0, y0, x1, y1] = [box.x + 1, box.y + 1, box.x + box.w - 1, box.y + box.h - 1];
  for (let i = 0; i < pts.length - 1; i++) {
    // Liang-Barsky clipping of the segment against the box.
    const a = pts[i];
    const dx = pts[i + 1].x - a.x;
    const dy = pts[i + 1].y - a.y;
    let t0 = 0;
    let t1 = 1;
    let hit = true;
    for (const [p, q] of [[-dx, a.x - x0], [dx, x1 - a.x], [-dy, a.y - y0], [dy, y1 - a.y]]) {
      if (p === 0) {
        if (q < 0) hit = false;
      } else {
        const t = q / p;
        if (p < 0) t0 = Math.max(t0, t);
        else t1 = Math.min(t1, t);
      }
    }
    if (hit && t0 <= t1) return true;
  }
  return false;
}

/** Room a label keeps from a bend or an end of its segment. */
const LABEL_CLEARANCE = 12;

/**
 * Spots for a label on its line, best first: centered on each segment long enough to carry it with 12 px to
 * spare at both ends (a bend, a node or an arrow head), longest segment first; then the same segments with the
 * label slid toward either end in 12 px steps, for when the middle is taken (a parallel edge's pill).
 */
function onLine(pts: Point[], box: Box): Box[] {
  const { w, h } = box;
  const spots: { rank: number; box: Box }[] = [];
  const segs: { a: Point; ux: number; uy: number; len: number; half: number }[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-6) continue;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    const half = Math.abs(ux) * (w / 2) + Math.abs(uy) * (h / 2) + LABEL_CLEARANCE;
    if (len >= 2 * half) segs.push({ a, ux, uy, len, half });
  }
  segs.sort((p, q) => q.len - p.len);
  segs.forEach((sg, i) => {
    const at = (t: number) => ({ x: sg.a.x + sg.ux * t - w / 2, y: sg.a.y + sg.uy * t - h / 2, w, h });
    spots.push({ rank: i, box: at(sg.len / 2) });
    for (let k = 1; sg.len / 2 + k * 12 <= sg.len - sg.half; k++) {
      spots.push({ rank: segs.length + k * segs.length + i, box: at(sg.len / 2 + k * 12) });
      spots.push({ rank: segs.length + k * segs.length + i, box: at(sg.len / 2 - k * 12) });
    }
  });
  return spots.sort((p, q) => p.rank - q.rank).map((s) => s.box);
}

function labelBox(label: string, center: Point): Box {
  const s = edgeLabelSize(label);
  return { x: center.x - s.w / 2, y: center.y - s.h / 2, w: s.w, h: s.h };
}

/** Point where the segment from `from` (inside box) towards `to` leaves the box. */
function clip(box: Box, from: Point, to: Point): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === 0) return from;
  const t = Math.min(
    dx > 0 ? (box.x + box.w - from.x) / dx : dx < 0 ? (box.x - from.x) / dx : Infinity,
    dy > 0 ? (box.y + box.h - from.y) / dy : dy < 0 ? (box.y - from.y) / dy : Infinity,
  );
  return { x: from.x + dx * t, y: from.y + dy * t };
}

/** Bounding box of everything drawn. */
export function layoutBounds(layout: Layout): Box {
  const boxes: Box[] = [...Object.values(layout.nodes), ...Object.values(layout.groups)];
  for (const e of Object.values(layout.edges)) {
    for (const p of e.points) boxes.push({ x: p.x, y: p.y, w: 0, h: 0 });
    if (e.label) boxes.push(e.label);
  }
  if (!boxes.length) return { x: 0, y: 0, w: 200, h: 100 };
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
