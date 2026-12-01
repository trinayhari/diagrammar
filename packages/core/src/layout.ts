import ELK from 'elkjs/lib/elk.bundled.js';
import type { Box, Diagram, DiagramNode, EdgeRoute, Layout, Point } from './types.js';
import { textWidth, wrapText } from './measure.js';

export const FONT_SIZE = 14;
export const LINE_HEIGHT = 18;
export const ICON_SIZE = 48;
const LABEL_MAX = 180;
const GROUP_PAD = { top: 40, side: 20, bottom: 20 };

export interface NodeGeometry {
  w: number;
  h: number;
  lines: string[];
}

/** Size of a node and its wrapped label lines. Shared by layout and renderer. */
export function nodeGeometry(n: DiagramNode): NodeGeometry {
  const maxW = n.width ? Math.max(40, n.width - 24) : n.shape === 'icon' || n.shape === 'person' ? 140 : LABEL_MAX;
  const lines = n.label ? wrapText(n.label, FONT_SIZE, maxW) : [];
  const iconW = n.icon && n.shape !== 'icon' && n.shape !== 'text' && n.shape !== 'person' ? 26 : 0;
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
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.layered.crossingMinimization.semiInteractive': 'true',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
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
        label: lab ? onLine(pts, lab.width, lab.height) : undefined,
      };
    }
    for (const c of n.children ?? []) collectEdges(c);
  };
  collectEdges(out);

  const layout: Layout = { width: out.width ?? 0, height: out.height ?? 0, nodes, groups, edges };
  // Missing routes (rare) get straight lines.
  for (const e of d.edges) if (!layout.edges[e.id]) layout.edges[e.id] = straightRoute(d, layout, e.id);
  applyPinned(d, layout);
  return layout;
}

/**
 * Edges that close a cycle, found by a depth-first search that starts from source nodes in declaration
 * order. ELK lays these out reversed, so the flow reads in the order the author wrote it (retry loops point
 * back up instead of turning the whole chart upside down).
 */
export function backEdges(d: Diagram): Set<string> {
  const ids = [...d.nodes.map((n) => n.id), ...d.groups.map((g) => g.id)];
  const out = new Map<string, { id: string; to: string }[]>();
  const indeg = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const e of d.edges) {
    if (e.from === e.to) continue;
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from)!.push({ id: e.id, to: e.to });
    indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  }
  const state = new Map<string, 1 | 2>(); // 1 = on stack, 2 = done
  const back = new Set<string>();
  const visit = (start: string) => {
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
  };
  for (const id of ids) if (!state.has(id) && (indeg.get(id) ?? 0) === 0) visit(id);
  for (const id of ids) if (!state.has(id)) visit(id);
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
  for (const e of d.edges) if (moved.has(e.from) || moved.has(e.to)) layout.edges[e.id] = straightRoute(d, layout, e.id);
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

/** Center a label on the middle of the longest segment of a route, so it reads as part of the line. */
function onLine(pts: Point[], w: number, h: number): Box {
  let best = 0;
  let len = -1;
  for (let i = 0; i < pts.length - 1; i++) {
    const l = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    if (l > len + 0.5) {
      len = l;
      best = i;
    }
  }
  const a = pts[best];
  const b = pts[best + 1] ?? a;
  return { x: (a.x + b.x) / 2 - w / 2, y: (a.y + b.y) / 2 - h / 2, w, h };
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
