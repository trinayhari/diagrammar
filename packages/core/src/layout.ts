import ELK from 'elkjs/lib/elk.bundled.js';
import type { Box, Diagram, DiagramNode, EdgeRoute, Layout, Point } from './types.js';
import { textWidth, wrapText } from './measure.js';

export const FONT_SIZE = 14;
export const LINE_HEIGHT = 18;
export const ICON_SIZE = 48;
/** Icon drawn beside the label inside a shaped node. */
export const INLINE_ICON = 20;
export const INLINE_ICON_GAP = 6;
const LABEL_MAX = 180;
const GROUP_PAD = { top: 40, side: 20, bottom: 20 };
/** Above this many nodes (groups included) or edges, layout trades some polish for speed. */
export const LARGE_GRAPH = { nodes: 60, edges: 90 };

export interface NodeGeometry {
  w: number;
  h: number;
  lines: string[];
}

/** Size of a node and its wrapped label lines. Shared by layout and renderer. */
export function nodeGeometry(n: DiagramNode): NodeGeometry {
  const iconW = n.icon && n.shape !== 'icon' && n.shape !== 'person' ? INLINE_ICON + INLINE_ICON_GAP : 0;
  const maxW = n.width ? Math.max(40, n.width - 24 - iconW) : n.shape === 'icon' || n.shape === 'person' ? 140 : LABEL_MAX;
  const lines = n.label ? wrapText(n.label, FONT_SIZE, maxW) : [];
  const tw = Math.max(0, ...lines.map((l) => textWidth(l, FONT_SIZE))) + iconW;
  const th = lines.length * LINE_HEIGHT;
  let w: number;
  let h: number;
  switch (n.shape) {
    case 'icon':
      w = Math.max(ICON_SIZE + 16, tw + 8);
      h = ICON_SIZE + (lines.length ? 8 + th : 0);
      break;
    case 'person':
      w = Math.max(56, tw + 8);
      h = 44 + (lines.length ? 8 + th : 0);
      break;
    case 'text':
      w = tw + 8;
      h = th + 8;
      break;
    case 'circle': {
      const d = Math.max(64, Math.hypot(tw, th) + 20);
      w = h = d;
      break;
    }
    case 'ellipse':
      w = Math.max(100, tw * 1.3 + 24);
      h = Math.max(50, th * 1.4 + 18);
      break;
    case 'diamond':
      w = Math.max(100, tw * 1.5 + 32);
      h = Math.max(64, th * 1.6 + 28);
      break;
    case 'cylinder':
      w = Math.max(88, tw + 32);
      h = Math.max(64, th + 40);
      break;
    case 'queue':
      w = Math.max(110, tw + 52);
      h = Math.max(48, th + 20);
      break;
    case 'cloud':
      w = Math.max(110, tw * 1.25 + 40);
      h = Math.max(64, th * 1.3 + 36);
      break;
    case 'hexagon':
      w = Math.max(100, tw + 52);
      h = Math.max(48, th + 22);
      break;
    case 'parallelogram':
      w = Math.max(100, tw + 56);
      h = Math.max(44, th + 20);
      break;
    case 'document':
      w = Math.max(96, tw + 32);
      h = Math.max(52, th + 30);
      break;
    case 'stadium':
      w = Math.max(96, tw + 40);
      h = Math.max(40, th + 18);
      break;
    default: {
      w = Math.max(96, tw + 32);
      h = Math.max(44, th + 22);
    }
  }
  if (n.width) w = n.width;
  if (n.height) h = n.height;
  return { w: Math.ceil(w), h: Math.ceil(h), lines };
}

export function edgeLabelSize(label: string) {
  const lines = wrapText(label, 12, 160);
  return { w: Math.ceil(Math.max(...lines.map((l) => textWidth(l, 12))) + 10), h: lines.length * 15 + 6, lines };
}

const DIR = { right: 'RIGHT', down: 'DOWN', left: 'LEFT', up: 'UP' } as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ElkNode = any;

let elk: InstanceType<typeof ELK> | null = null;

export async function layoutDiagram(d: Diagram): Promise<Layout> {
  elk ??= new ELK();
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
          'elk.nodeSize.minimum': `(${Math.max(120, textWidth(g.label, 13, true) + 40)},60)`,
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
      'elk.spacing.edgeEdge': String(Math.round(14 * sp)),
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
        points: pts,
        label: lab ? { x: off.x + lab.x, y: off.y + lab.y, w: lab.width, h: lab.height } : undefined,
      };
    }
    for (const c of n.children ?? []) collectEdges(c);
  };
  collectEdges(out);
  labelsOnLines(d, nodes, groups, edges);

  const layout: Layout = { width: out.width ?? 0, height: out.height ?? 0, nodes, groups, edges };
  // Missing routes (rare) get straight lines.
  for (const e of d.edges) if (!layout.edges[e.id]) layout.edges[e.id] = straightRoute(d, layout, e.id);
  applyPinned(d, layout);
  for (const e of d.edges) snapToOutline(d, layout, e.id);
  return layout;
}

/** Is a point (relative to the node's top-left corner) inside what is drawn for the node? */
function insideNode(n: DiagramNode, w: number, h: number, x: number, y: number, withLabel = true): boolean {
  const dx = x - w / 2;
  const dy = y - h / 2;
  const labelBox = (top: number) => {
    const lines = nodeGeometry(n).lines;
    const tw = Math.max(0, ...lines.map((l) => textWidth(l, FONT_SIZE))) + 6;
    return withLabel && y >= top && y <= h && Math.abs(dx) <= tw / 2;
  };
  switch (n.shape) {
    case 'diamond':
      return Math.abs(dx) / (w / 2) + Math.abs(dy) / (h / 2) <= 1.001;
    case 'circle':
    case 'ellipse':
      return (dx / (w / 2)) ** 2 + (dy / (h / 2)) ** 2 <= 1.002;
    case 'cloud':
      return (dx / (w / 2)) ** 2 + ((dy + h * 0.03) / (h * 0.42)) ** 2 <= 1;
    case 'hexagon': {
      const k = Math.min(20, w / 4);
      return Math.abs(dx) <= w / 2 - k * (Math.abs(dy) / (h / 2)) + 0.5;
    }
    case 'icon': {
      const inIcon = Math.abs(dx) <= ICON_SIZE / 2 && y >= 0 && y <= ICON_SIZE;
      return inIcon || labelBox(ICON_SIZE + 4);
    }
    case 'person': {
      const head = (x - w / 2) ** 2 + (y - 11) ** 2 <= 100;
      const body = Math.abs(dx) <= 20 && y >= 22 && y <= 44;
      return head || body || labelBox(48);
    }
    case 'text':
      return labelBox(0);
    default:
      return true;
  }
}

/**
 * ELK attaches edges to bounding boxes. Move each end onto the outline that is actually drawn
 * (a diamond's edge, an icon, a circle) so arrows touch the shape instead of stopping short of it.
 */
function snapToOutline(d: Diagram, layout: Layout, edgeId: string) {
  const e = d.edges.find((x) => x.id === edgeId);
  const route = layout.edges[edgeId];
  if (!e || !route || route.points.length < 2 || e.from === e.to) return;
  const snap = (nodeId: string, endIdx: number, nextIdx: number) => {
    const n = d.nodes.find((x) => x.id === nodeId);
    const box = layout.nodes[nodeId];
    if (!n || !box || n.shape === 'rect' || n.shape === 'rounded' || n.shape === 'stadium' || n.shape === 'cylinder' || n.shape === 'queue' || n.shape === 'document' || n.shape === 'note' || n.shape === 'parallelogram') return;
    const march = () => {
      const p = route.points[endIdx];
      const q = route.points[nextIdx];
      const len = Math.hypot(p.x - q.x, p.y - q.y);
      if (len < 1) return true;
      const ux = (p.x - q.x) / len;
      const uy = (p.y - q.y) / len;
      const max = Math.max(box.w, box.h);
      for (let t = 0; t <= max; t += 1) {
        const x = p.x + ux * t;
        const y = p.y + uy * t;
        // Lines arriving from the side attach to the icon itself, not to the label under it.
        if (insideNode(n, box.w, box.h, x - box.x, y - box.y, Math.abs(uy) > 0.5)) {
          if (t > 0) route.points[endIdx] = { x, y };
          return true;
        }
      }
      return false;
    };
    if (march()) return;
    // The line passes beside the drawing (e.g. between an icon and its label): slide the last
    // orthogonal segment onto the icon, keeping the route orthogonal.
    if (n.shape !== 'icon' && n.shape !== 'person') return;
    const p = route.points[endIdx];
    const q = route.points[nextIdx];
    const horizontal = Math.abs(p.y - q.y) < 0.5;
    if (!horizontal && Math.abs(p.x - q.x) >= 0.5) return;
    // Range the shared coordinate may take so the segment hits this icon...
    let [lo, hi] = horizontal ? [box.y + 6, box.y + (n.shape === 'icon' ? ICON_SIZE : 44) - 6] : [box.x + box.w / 2 - 16, box.x + box.w / 2 + 16];
    // ...and, for a straight two-point edge, still hits the node at the other end.
    if (route.points.length === 2) {
      const otherId = endIdx === 0 ? e.to : e.from;
      const o = layout.nodes[otherId] ?? layout.groups[otherId];
      const on = d.nodes.find((x) => x.id === otherId);
      if (!o) return;
      const iconish = on && (on.shape === 'icon' || on.shape === 'person');
      const [olo, ohi] = horizontal
        ? iconish ? [o.y + 6, o.y + (on!.shape === 'icon' ? ICON_SIZE : 44) - 6] : [o.y + 6, o.y + o.h - 6]
        : iconish ? [o.x + o.w / 2 - 16, o.x + o.w / 2 + 16] : [o.x + 6, o.x + o.w - 6];
      lo = Math.max(lo, olo);
      hi = Math.min(hi, ohi);
      if (lo > hi) return;
    }
    const cur = horizontal ? p.y : p.x;
    const v = Math.min(hi, Math.max(lo, cur));
    if (v === cur) return;
    const delta = v - cur;
    const set = (pt: Point) => (horizontal ? { ...pt, y: v } : { ...pt, x: v });
    // Move a label that sits on this segment along with it.
    const lab = route.label;
    if (lab) {
      const c = horizontal ? lab.y + lab.h / 2 : lab.x + lab.w / 2;
      const [a, b] = horizontal ? [Math.min(p.x, q.x), Math.max(p.x, q.x)] : [Math.min(p.y, q.y), Math.max(p.y, q.y)];
      const along = horizontal ? lab.x + lab.w / 2 : lab.y + lab.h / 2;
      if (Math.abs(c - cur) < 1 && along >= a && along <= b) route.label = horizontal ? { ...lab, y: lab.y + delta } : { ...lab, x: lab.x + delta };
    }
    route.points[endIdx] = set(p);
    route.points[nextIdx] = set(q);
    march();
  };
  snap(e.to, route.points.length - 1, route.points.length - 2);
  snap(e.from, 0, 1);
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
  for (const e of d.edges)
    if (moved.has(e.from) || moved.has(e.to)) {
      layout.edges[e.id] = straightRoute(d, layout, e.id);
      snapToOutline(d, layout, e.id);
    }
  return layout;
}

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
  const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
  const cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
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
    ...d.groups.filter((g) => groups[g.id]).map((g) => ({ x: groups[g.id].x, y: groups[g.id].y, w: textWidth(g.label, 13, true) + 28, h: 32 })),
  ];
  const elkBox = new Map<string, Box>();
  for (const e of d.edges) {
    const r = edges[e.id];
    if (r?.label) elkBox.set(e.id, r.label);
  }
  const moved = new Set<string>();
  const placed: Box[] = [];
  for (const e of d.edges) {
    const r = edges[e.id];
    if (!r?.label || e.from === e.to) continue;
    const cand = onLine(r.points, r.label);
    if (!cand || obstacles.some((o) => overlaps(cand, o, 4)) || placed.some((o) => overlaps(cand, o, 2))) continue;
    if (d.edges.some((o) => o.id !== e.id && crosses(edges[o.id]?.points ?? [], cand))) continue;
    r.label = cand;
    placed.push(cand);
    moved.add(e.id);
  }
  // A label left beside its line must not end up under one that moved onto its own line; ELK keeps its own
  // spots apart, so moving such a neighbour back is enough.
  for (let changed = true; changed; ) {
    changed = false;
    for (const [id, box] of elkBox) {
      if (moved.has(id)) continue;
      for (const m of moved)
        if (overlaps(box, edges[m].label!, 2)) {
          edges[m].label = elkBox.get(m)!;
          moved.delete(m);
          changed = true;
        }
    }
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

/**
 * The label's box centered on the segment nearest to where ELK placed it (the one ELK made room for), kept
 * clear of the segment's ends; undefined when no segment is long enough to carry it.
 */
function onLine(pts: Point[], box: Box): Box | undefined {
  const { w, h } = box;
  const c = { x: box.x + w / 2, y: box.y + h / 2 };
  let best: { d: number; x: number; y: number } | undefined;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-6) continue;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    // Half the label's extent along the segment, plus room for an arrow head or a bend at either end.
    const half = Math.abs(ux) * (w / 2) + Math.abs(uy) * (h / 2) + 6;
    if (len < 2 * half) continue;
    const t = Math.min(len - half, Math.max(half, (c.x - a.x) * ux + (c.y - a.y) * uy));
    const p = { x: a.x + ux * t, y: a.y + uy * t };
    const dist = Math.hypot(p.x - c.x, p.y - c.y);
    if (!best || dist < best.d - 0.5) best = { d: dist, ...p };
  }
  return best && { x: best.x - w / 2, y: best.y - h / 2, w, h };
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
  const hw = box.w / 2;
  const hh = box.h / 2;
  const t = Math.min(dx !== 0 ? hw / Math.abs(dx) : Infinity, dy !== 0 ? hh / Math.abs(dy) : Infinity);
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
