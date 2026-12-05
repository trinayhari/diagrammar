import { layoutSequence, extrasBoxes } from './sequence/layout.js';
import type ELKConstructor from 'elkjs/lib/elk.bundled.js';
import type { Box, Diagram, DiagramGroup, DiagramNode, EdgeRoute, Layout, Point } from './types.js';
import { textWidth, wrapText } from './measure.js';
import { ICON_FIGURE, PERSON_BODY_Y, PERSON_FIGURE, PSEUDO, nodeOutline, rayToOutline } from './outline.js';
import { CLASS_NAME_SIZE, classGeometry, isInheritance } from './class.js';
import { groupHeader } from './style.js';
import { TABLE_HEADER, TABLE_TITLE_SIZE, rowAnchor, tableGeometry } from './table.js';
import { c4EdgeText, c4Geometry } from './c4/model.js';
import { layoutMindmap } from './mindmap/layout.js';
import { topicGeometry } from './mindmap/style.js';
import { layoutActivity } from './activity/layout.js';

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
/** A fork/join bar's thickness, and its length when nothing stretches it (activity diagrams stretch it). */
export const FORK_THICKNESS = 8;
export const FORK_LENGTH = 64;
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

/** A state's activity lines (`entry / start timer`): 11.5/400 on a 16 px line, under a divider 6 px below the label. */
export const ACTIVITY_SIZE = 11.5;
export const ACTIVITY_LINE = 16;
const ACTIVITY_PAD = 6;

/** The height a state's activity lines add under its label (0 without them). */
export function activityHeight(n: DiagramNode): number {
  if (!n.rows?.length || n.shape === 'table' || n.shape === 'class') return 0;
  return ACTIVITY_PAD + n.rows.length * ACTIVITY_LINE + ACTIVITY_PAD;
}

/**
 * A choice pseudo-state: a 30 px diamond in the middle of its box (edges attach at its points), and its label, when
 * it isn't the id, beside the diamond's upper right (flowing up or down) or above it (flowing left or right), the box
 * grown symmetrically so the diamond stays centered.
 */
export function choiceGeometry(n: DiagramNode): { w: number; h: number; lines: string[]; sub: string[]; labelX: number; labelTop: number; anchor: 'start' | 'middle' } {
  const k = PSEUDO.choice;
  const lines = n.label && n.label !== n.id ? labelLines(n.label, ICON_LABEL_SIZE, ICON_LABEL_MAX, false) : [];
  const sub = n.sublabel ? wrapText(n.sublabel, SUB_SIZE, ICON_LABEL_MAX) : [];
  const cw = Math.max(0, ...lines.map((l) => textWidth(l, ICON_LABEL_SIZE)), ...sub.map((l) => textWidth(l, SUB_SIZE)));
  const th = lines.length * ICON_LINE_HEIGHT + (sub.length ? sub.length * SUB_LINE_HEIGHT + 1 : 0);
  if (!th) return { w: n.width ?? k, h: n.height ?? k, lines, sub, labelX: 0, labelTop: 0, anchor: 'start' };
  if (n.labelSide === 'top') {
    const h = k + 2 * (th + 4);
    return { w: Math.ceil(Math.max(k, cw + 8)), h, lines, sub, labelX: Math.ceil(Math.max(k, cw + 8)) / 2, labelTop: h / 2 - k / 2 - 4 - th, anchor: 'middle' };
  }
  const w = Math.ceil(k + 2 * (10 + cw));
  const h = Math.ceil(Math.max(k, 2 * (th + 4)));
  return { w, h, lines, sub, labelX: w / 2 + 12, labelTop: h / 2 - 4 - th, anchor: 'start' };
}

/** Size of a node and its wrapped label lines. Shared by layout and renderer. */
export function nodeGeometry(n: DiagramNode): NodeGeometry {
  if (n.shape === 'table') {
    const t = tableGeometry(n);
    return { w: t.w, h: t.h, lines: [n.label], sub: [], fontSize: TABLE_TITLE_SIZE, lineHeight: LINE_HEIGHT };
  }
  if (n.c4) {
    const g = c4Geometry(n, n.c4);
    return { w: g.w, h: g.h, lines: g.name, sub: [], fontSize: 14, lineHeight: 18 };
  }
  if (n.topic && !n.attrs.shape) {
    const g = topicGeometry(n);
    return { w: g.w, h: g.h, lines: g.lines, sub: [], fontSize: g.fontSize, lineHeight: g.lineHeight };
  }
  if (n.shape === 'class') {
    const c = classGeometry(n);
    return { w: c.w, h: c.h, lines: [n.label], sub: [], fontSize: CLASS_NAME_SIZE, lineHeight: LINE_HEIGHT };
  }
  if (n.shape === 'start' || n.shape === 'final' || n.shape === 'history' || n.shape === 'deep-history') {
    const d = PSEUDO[n.shape === 'deep-history' ? 'history' : n.shape];
    return { w: n.width ?? d, h: n.height ?? d, lines: [], sub: [], fontSize: FONT_SIZE, lineHeight: LINE_HEIGHT };
  }
  if (n.shape === 'bar') return { w: n.width ?? 64, h: n.height ?? 8, lines: [], sub: [], fontSize: FONT_SIZE, lineHeight: LINE_HEIGHT };
  if (n.shape === 'choice') {
    const c = choiceGeometry(n);
    return { w: c.w, h: c.h, lines: c.lines, sub: c.sub, fontSize: ICON_LABEL_SIZE, lineHeight: ICON_LINE_HEIGHT };
  }
  const g = shapeGeometry(n);
  const act = activityHeight(n);
  if (!act) return g;
  const rowsW = Math.max(...n.rows!.map((r) => textWidth(r.name, ACTIVITY_SIZE))) + 2 * PAD_X;
  return { ...g, w: n.width ?? Math.ceil(Math.max(g.w, rowsW)), h: n.height ?? g.h + act };
}

function shapeGeometry(n: DiagramNode): NodeGeometry {
  const figure = figureNode(n);
  // Notes are written smaller and lighter, as annotations (12/400).
  const fontSize = figure ? ICON_LABEL_SIZE : n.shape === 'note' ? 12 : FONT_SIZE;
  const lineHeight = figure ? ICON_LINE_HEIGHT : n.shape === 'note' ? 17 : LINE_HEIGHT;
  const iconW = n.icon && !figure ? INLINE_ICON + INLINE_ICON_GAP : 0;
  const maxW = n.width ? Math.max(40, n.width - 2 * PAD_X - iconW) : figure ? ICON_LABEL_MAX : LABEL_MAX;
  // Start and end dots and fork bars draw no label (it's their tooltip).
  const lines = n.label ? labelLines(n.label, fontSize, maxW, !!n.width) : [];
  const sub = n.sublabel ? wrapText(n.sublabel, SUB_SIZE, Math.max(maxW, 140)) : [];
  const subW = Math.max(0, ...sub.map((l) => textWidth(l, SUB_SIZE) * 0.975));
  const tw = Math.max(0, ...lines.map((l) => textWidth(l, fontSize))) + iconW;
  // A sublabel sits beside the inline icon too, so it needs the icon's room as the label does.
  const cw = Math.max(tw, subW + (sub.length ? iconW : 0));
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
    case 'send':
    case 'receive':
      w = Math.max(MIN_W, cw + 2 * PAD_X + 16);
      h = Math.max(MIN_H, th + 2 * PAD_Y);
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

/** The text drawn on an edge: its label, and in a C4 diagram its technology on a line of its own. */
export function edgeLabelText(e: { label?: string; tech?: string }): string | undefined {
  return e.tech ? c4EdgeText(e.label, e.tech) : e.label;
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
  // Sequence diagrams have their own layouter (columns and rows, no ELK); pins don't apply.
  if (d.kind === 'sequence') {
    const layout = layoutSequence(d);
    const b = layoutBounds(layout);
    layout.width = b.w + 2 * ROOT_MARGIN;
    layout.height = b.h + 2 * ROOT_MARGIN;
    return layout;
  }
  if (d.kind === 'mindmap') return layoutMindmap(d);
  // So do activity diagrams (lanes as bands, an orthogonal router of their own).
  if (d.kind === 'activity') return layoutActivity(d);
  const elk = await loadElk();
  const sp = d.spacing;
  const childrenOf = new Map<string | null, ElkNode[]>();
  const push = (parent: string | null, n: ElkNode) => {
    if (!childrenOf.has(parent)) childrenOf.set(parent, []);
    childrenOf.get(parent)!.push(n);
  };
  // Tables get a port on each side of every row (and of the header, for edges to the table itself), so an edge
  // written `orders.user_id -> users.id` leaves and enters at those rows. Edges leave a table on the side facing the
  // flow and enter the next one on the side facing back; top to bottom, both ends use the left side, so a line runs
  // down beside the tables instead of stepping each one further right.
  const tables = new Map(d.nodes.filter((n) => n.shape === 'table').map((n) => [n.id, n]));
  // A class diagram draws superclasses and interfaces above what extends them (left of it, flowing right): those
  // edges are laid out upside down. Flowing up or left, an edge's target already comes first.
  const flip = new Set(d.kind === 'class' && (d.direction === 'down' || d.direction === 'right') ? d.edges.filter((e) => isInheritance(e.rel)).map((e) => e.id) : []);
  const back = backEdges(flip.size ? { ...d, edges: d.edges.map((e) => (flip.has(e.id) ? { ...e, from: e.to, to: e.from } : e)) } : d);
  const reversed = flip.size ? new Set(d.edges.filter((e) => flip.has(e.id) !== back.has(e.id)).map((e) => e.id)) : back;
  const [outSide, inSide] = d.direction === 'left' ? (['W', 'E'] as const) : d.direction === 'right' ? (['E', 'W'] as const) : (['W', 'W'] as const);
  // Where each edge's ends attach: [elk source, elk target] as `table, row key, side` (undefined for a non-table end).
  type End = { node: string; key: string; side: 'W' | 'E' } | undefined;
  const endOf = (node: string, row: string | undefined, side: 'W' | 'E'): End => {
    const t = tables.get(node);
    if (!t) return undefined;
    return { node, key: row && t.rows?.some((r) => r.name === row) ? row : '', side };
  };
  const ends = new Map<string, [End, End]>();
  for (const e of d.edges) {
    const [src, srcRow, dst, dstRow] = reversed.has(e.id) ? [e.to, e.toRow, e.from, e.fromRow] : [e.from, e.fromRow, e.to, e.toRow];
    // A table's edge to itself (a self-referencing key) loops out and back on the same side.
    const loop = src === dst && tables.has(src);
    ends.set(e.id, [endOf(src, srcRow, outSide), endOf(dst, dstRow, loop ? outSide : inSide)]);
  }
  // Several lines at one row's side each get a port of their own, a little apart, so their crow's feet don't stack.
  const sharing = new Map<string, string[]>();
  for (const [id, pair] of ends)
    pair.forEach((end, i) => {
      if (!end) return;
      const k = portId(end.node, end.key, end.side);
      if (!sharing.has(k)) sharing.set(k, []);
      sharing.get(k)!.push(`${id}\u241f${i}`);
    });
  const portOf = new Map<string, string>();
  // A choice's lines meet its diamond's points: one port where the flow comes in, one where it goes on.
  const choiceSides = { down: ['NORTH', 'SOUTH'], up: ['SOUTH', 'NORTH'], right: ['WEST', 'EAST'], left: ['EAST', 'WEST'] }[d.direction];
  for (const e of d.edges) {
    const [src, dst] = reversed.has(e.id) ? [e.to, e.from] : [e.from, e.to];
    if (src !== dst && d.nodes.find((n) => n.id === src)?.shape === 'choice') portOf.set(`${e.id}\u241f0`, `${src}\u241fout`);
    if (src !== dst && d.nodes.find((n) => n.id === dst)?.shape === 'choice') portOf.set(`${e.id}\u241f1`, `${dst}\u241fin`);
  }
  for (const n of d.nodes) {
    const g = nodeGeometry(n);
    if (n.shape === 'choice') {
      const k = PSEUDO.choice / 2;
      const at = (side: string) =>
        side === 'NORTH' ? { x: g.w / 2, y: g.h / 2 - k } : side === 'SOUTH' ? { x: g.w / 2, y: g.h / 2 + k } : side === 'WEST' ? { x: g.w / 2 - k, y: g.h / 2 } : { x: g.w / 2 + k, y: g.h / 2 };
      const ports = (['in', 'out'] as const).map((p, i) => ({ id: `${n.id}\u241f${p}`, ...at(choiceSides[i]), width: 0, height: 0, layoutOptions: { 'elk.port.side': choiceSides[i] } }));
      push(n.parent, { id: n.id, width: g.w, height: g.h, ports, layoutOptions: { 'elk.portConstraints': 'FIXED_POS' } });
      continue;
    }
    if (!tables.has(n.id)) {
      push(n.parent, { id: n.id, width: g.w, height: g.h });
      continue;
    }
    const ports: ElkNode[] = [];
    for (const p of [{ y: TABLE_HEADER / 2, key: '', room: 22 }, ...tableGeometry(n).rows.map((r) => ({ y: r.cy, key: r.row.name, room: 18 }))])
      for (const side of ['W', 'E'] as const) {
        const id = portId(n.id, p.key, side);
        const users = sharing.get(id) ?? [];
        const elkSide = { 'elk.port.side': side === 'W' ? 'WEST' : 'EAST' };
        if (users.length < 2) {
          ports.push({ id, x: side === 'W' ? 0 : g.w, y: p.y, width: 0, height: 0, layoutOptions: elkSide });
          for (const u of users) portOf.set(u, id);
          continue;
        }
        const step = Math.min(10, p.room / (users.length - 1));
        users.forEach((u, i) => {
          const pid = `${id}\u241f${i}`;
          ports.push({ id: pid, x: side === 'W' ? 0 : g.w, y: p.y + (i - (users.length - 1) / 2) * step, width: 0, height: 0, layoutOptions: elkSide });
          portOf.set(u, pid);
        });
      }
    push(n.parent, { id: n.id, width: g.w, height: g.h, ports, layoutOptions: { 'elk.portConstraints': 'FIXED_POS' } });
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
      // ER diagrams leave room between tables for crow's feet at both ends and a label between them.
      'elk.layered.spacing.nodeNodeBetweenLayers': String(Math.round((d.kind === 'er' ? 90 : 70) * sp)),
      'elk.spacing.nodeNode': String(Math.round(40 * sp)),
      'elk.layered.spacing.edgeNodeBetweenLayers': String(Math.round(24 * sp)),
      // Self-transitions and a class's association to itself loop wide enough for their labels.
      ...(d.kind === 'state' || d.kind === 'class' ? { 'elk.spacing.nodeSelfLoop': String(Math.round(22 * sp)) } : {}),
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
    edges: d.edges.map((e) => {
      const text = edgeLabelText(e);
      const [src, dst] = reversed.has(e.id) ? [e.to, e.from] : [e.from, e.to];
      return {
        id: e.id,
        sources: [portOf.get(`${e.id}\u241f0`) ?? src],
        targets: [portOf.get(`${e.id}\u241f1`) ?? dst],
        labels: text ? [{ text, ...sizeOf(text) }] : [],
      };
    }),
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
  // Missing routes (rare) get straight lines. ELK's loops hug the table too tightly for crow's feet: they loop wider.
  for (const e of d.edges)
    if (!layout.edges[e.id] || (e.from === e.to && tables.has(e.from))) layout.edges[e.id] = straightRoute(d, layout, e.id);
  if (d.edges.some((e) => e.from === e.to && tables.has(e.from))) {
    const bounds = layoutBounds(layout);
    layout.width = Math.max(layout.width, bounds.w + 2 * ROOT_MARGIN);
    layout.height = Math.max(layout.height, bounds.h + 2 * ROOT_MARGIN);
  }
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
  /** Index of this end's point and of the point before it (read live: snapping can add a jog to a route). */
  readonly endIdx: number;
  readonly nextIdx: number;
}

function edgeEnd(route: EdgeRoute, node: DiagramNode, other: string, atEnd: boolean): EdgeEnd {
  return {
    route,
    node,
    other,
    get endIdx() {
      return atEnd ? route.points.length - 1 : 0;
    },
    get nextIdx() {
      return atEnd ? route.points.length - 2 : 1;
    },
  };
}

/** How far from a node a line that has to step onto an icon's figure makes its jog. */
const JOG = 16;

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
    const to = nodeById.get(e.to);
    const from = nodeById.get(e.from);
    // A table's ends sit on its rows' ports, on its border already.
    if (to && layout.nodes[to.id] && to.shape !== 'table') ends.push(edgeEnd(route, to, e.from, true));
    if (from && layout.nodes[from.id] && from.shape !== 'table') ends.push(edgeEnd(route, from, e.to, false));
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
  // A straight two-point line is placed by the side it reaches first, within both ends' ranges: the side at its
  // other end keeps it where it is and spaces its own lines around it, rather than moving it back onto another.
  const placedStraight = new Set<EdgeRoute>();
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
      if (end.route.points.length === 2 && placedStraight.has(end.route)) {
        const c = at(end);
        items.push({ end, cur: c, lo: c, hi: c });
        continue;
      }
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
    const gap0 = items.length > 1 ? Math.min(12, (hi - lo) / (items.length - 1)) : 0;
    let gap = gap0;
    const mid = figureCenter(node, box, horizontal);
    const placeWith = (want: (i: number) => number, g: number) => {
      const v = items.map((it, i) => offNeck(node, box, horizontal, Math.min(it.hi, Math.max(it.lo, want(i))), it.lo, it.hi));
      for (let i = 1; i < v.length; i++) v[i] = Math.max(v[i], v[i - 1] + g);
      for (let i = v.length - 1; i >= 0; i--) v[i] = Math.min(v[i], items[i].hi, i + 1 < v.length ? v[i + 1] - g : Infinity);
      for (let i = 0; i < v.length; i++) v[i] = offNeck(node, box, horizontal, Math.max(v[i], items[i].lo), items[i].lo, items[i].hi);
      return v;
    };
    // A line held in place (a straight line placed from its other end) can leave too little room for the full gap
    // on one side of it: close the lines up evenly rather than letting two of them run together.
    const place = (want: (i: number) => number) => {
      let v = placeWith(want, gap0);
      for (gap = gap0; gap > 4; gap -= 1) {
        v = placeWith(want, gap);
        if (v.every((x, i) => i === 0 || x - v[i - 1] >= gap - 0.01)) break;
      }
      return v;
    };
    const centered = place((i) => mid + (i - (items.length - 1) / 2) * gap0);
    // A slid segment must stay clear of other nodes (with a little room, so it doesn't graze a label) and must not
    // run along a group's border, where it would read as part of the border.
    const through = (end: EdgeEnd, seg: Point[]) =>
      d.nodes.some((o) => o.id !== end.node.id && o.id !== end.other && layout.nodes[o.id] && crosses(seg, grow(layout.nodes[o.id], 4))) ||
      Object.values(layout.groups).some((g) => alongBorder(seg, g));
    const slid = (end: EdgeEnd, val: number) => {
      const p = end.route.points[end.endIdx];
      const q = end.route.points[end.nextIdx];
      return horizontal ? [{ ...p, y: val }, { ...q, y: val }] : [{ ...p, x: val }, { ...q, x: val }];
    };
    const blocked = centered.some((val, i) => through(items[i].end, slid(items[i].end, val)) && !through(items[i].end, slid(items[i].end, items[i].cur)));
    const v = blocked ? place((i) => items[i].cur) : centered;
    items.forEach((it, i) => {
      const { route } = it.end;
      if (route.points.length === 2) placedStraight.add(route);
      const delta = v[i] - it.cur;
      if (Math.abs(delta) < 0.01 || v[i] > it.hi + 0.01) return;
      const p = route.points[it.end.endIdx];
      const q = route.points[it.end.nextIdx];
      // Sliding the whole segment would run it through another node (an icon's label beside this one): step onto
      // the figure with a short jog next to the node instead, leaving the rest of the line where ELK routed it.
      const setV = (pt: Point, val: number) => (horizontal ? { ...pt, y: val } : { ...pt, x: val });
      if (route.points.length > 2 && through(it.end, [setV(p, v[i]), setV(q, v[i])]) && !through(it.end, [p, q])) {
        const span = horizontal ? q.x - p.x : q.y - p.y;
        if (Math.abs(span) > JOG + 16) {
          const s = Math.sign(span) * JOG;
          const j = horizontal ? { x: p.x + s, y: p.y } : { x: p.x, y: p.y + s };
          const jog = [setV(p, v[i]), setV(j, v[i]), j];
          if (!through(it.end, [...jog, q])) {
            if (it.end.endIdx === 0) route.points.splice(0, 1, ...jog);
            else route.points.splice(route.points.length - 1, 1, ...jog.reverse());
            return;
          }
        }
      }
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

  // Straighten the small steps ELK leaves in lines (where one crosses a group's border) and the ones sliding left.
  straightenSteps(d, layout, [...new Set(ends.map((e) => e.route))]);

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

/** A step shorter than this between two parallel stretches of a line reads as a kink, not a turn. */
const STEP = 10;

/**
 * Remove S-shaped steps from lines: where a line runs on, steps aside and runs on in the same direction, line the
 * two stretches up by moving one of them, when that keeps the line's ends on their nodes (an icon's figure), off
 * other nodes and group borders, and 6 px off other lines. Small steps (ELK's, where a line crosses a group's
 * border) go either way; bigger ones only by moving the stretch that ends at a node, which makes a line between
 * two nodes side by side straight.
 */
function straightenSteps(d: Diagram, layout: Layout, routes: EdgeRoute[]) {
  const nodeById = new Map(d.nodes.map((n) => [n.id, n]));
  const edgeOf = new Map<EdgeRoute, { from: string; to: string }>();
  for (const e of d.edges) if (layout.edges[e.id]) edgeOf.set(layout.edges[e.id], e);
  const all = Object.values(layout.edges);
  const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
  /** Range a line's end may take across its last segment and still meet the node there. */
  const endRange = (id: string, horizontal: boolean): [number, number] | undefined => {
    const box = layout.nodes[id];
    if (!box) return undefined;
    const n = nodeById.get(id)!;
    // A line at a table stays on the row it attaches to, one at a choice on its diamond's point.
    if (n.shape === 'table' || n.shape === 'choice') return undefined;
    if (iconish(n)) return figureRange(n, box, horizontal);
    return horizontal ? [box.y + 6, box.y + box.h - 6] : [box.x + 6, box.x + box.w - 6];
  };
  for (const route of routes) {
    const e = edgeOf.get(route);
    if (!e) continue;
    for (let pass = 0; pass < 4; pass++) {
      const pts = route.points;
      let changed = false;
      for (let i = 1; i + 2 < pts.length; i++) {
        const [a, b, c, f] = [pts[i - 1], pts[i], pts[i + 1], pts[i + 2]];
        const horizontal = near(a.y, b.y) && near(c.y, f.y) && near(b.x, c.x);
        const vertical = near(a.x, b.x) && near(c.x, f.x) && near(b.y, c.y);
        if (!horizontal && !vertical) continue;
        const step = horizontal ? c.y - b.y : c.x - b.x;
        if (Math.abs(step) < 0.5) continue;
        // A bigger step is taken out only by moving a line's last stretch at a node (onto another point of it).
        const small = Math.abs(step) < STEP;
        // Both stretches must run the same way (an S, not a U).
        const d1 = horizontal ? b.x - a.x : b.y - a.y;
        const d2 = horizontal ? f.x - c.x : f.y - c.y;
        if (d1 * d2 <= 0) continue;
        const coord = (pt: Point) => (horizontal ? pt.y : pt.x);
        const along = (pt: Point) => (horizontal ? pt.x : pt.y);
        const set = (pt: Point, v: number) => (horizontal ? { ...pt, y: v } : { ...pt, x: v });
        // Option 1 moves the stretch a→b onto c's line; option 2 moves c→f onto b's.
        const options: { idx: [number, number]; v: number; end?: string }[] = [
          { idx: [i - 1, i], v: coord(c), end: i - 1 === 0 ? e.from : undefined },
          { idx: [i + 1, i + 2], v: coord(b), end: i + 2 === pts.length - 1 ? e.to : undefined },
        ];
        // Move the shorter stretch first.
        if (Math.abs(d2) < Math.abs(d1)) options.reverse();
        for (const o of options) {
          if (!small && !o.end) continue;
          if (o.end) {
            const range = endRange(o.end, horizontal);
            if (!range || o.v < range[0] - 0.01 || o.v > range[1] + 0.01) continue;
          }
          const moved = [set(pts[o.idx[0]], o.v), set(pts[o.idx[1]], o.v)];
          const skip = new Set([e.from, e.to]);
          if (d.nodes.some((n) => !skip.has(n.id) && layout.nodes[n.id] && crosses(moved, grow(layout.nodes[n.id], 4)))) continue;
          if (Object.values(layout.groups).some((g) => alongBorder(moved, g))) continue;
          const clash = all.some(
            (r) =>
              r !== route &&
              r.points.some((p, k) => {
                const q = r.points[k + 1];
                if (!q) return false;
                const parallel = horizontal ? near(p.y, q.y) : near(p.x, q.x);
                if (!parallel || Math.abs(coord(p) - o.v) >= 6) return false;
                const [lo, hi] = [Math.min(along(moved[0]), along(moved[1])), Math.max(along(moved[0]), along(moved[1]))];
                return Math.min(hi, Math.max(along(p), along(q))) - Math.max(lo, Math.min(along(p), along(q))) > 2;
              }),
          );
          if (clash) continue;
          pts[o.idx[0]] = moved[0];
          pts[o.idx[1]] = moved[1];
          route.points = simplifyRoute(pts);
          changed = true;
          break;
        }
        if (changed) break;
      }
      if (!changed) break;
    }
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
  // Sequence diagrams are ordered, never pinned.
  if (d.kind === 'sequence') return layout;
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
  // Swimlanes are bands across the whole drawing: they stay put while a step is dragged through them.
  if (d.kind === 'activity') dirty.clear();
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
  const text = edgeLabelText(e);
  const a = boxOf(layout, e.from);
  const b = boxOf(layout, e.to);
  if (!a || !b) return { points: [] };
  const na = d.nodes.find((x) => x.id === e.from);
  const nb = d.nodes.find((x) => x.id === e.to);
  if (na?.shape === 'table' || nb?.shape === 'table') {
    // A table's loop to itself goes round the side fewer other lines use (its left, when nothing references it).
    // Several loops on one table take turns, the side fewer lines use first, each further out than the last.
    let left = false;
    let lane = 0;
    if (e.from === e.to) {
      const loops = d.edges.filter((o) => o.from === e.from && o.to === e.from);
      const k = loops.indexOf(e);
      const at = (x: number) =>
        d.edges.filter((o) => o.from !== o.to && (o.from === e.from || o.to === e.from)).flatMap((o) => layout.edges[o.id]?.points ?? []).filter((p) => Math.abs(p.x - x) < 1 && p.y >= a.y && p.y <= a.y + a.h).length;
      const first = at(a.x) < at(a.x + a.w);
      left = k % 2 === 0 ? first : !first;
      lane = Math.floor(k / 2);
    }
    return tableRoute(e, a, b, na, nb, left, lane);
  }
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
      label: text ? labelBox(text, { x: x + 22, y: a.y - 22 }) : undefined,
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
  return { points: [p1, p2], label: text ? labelBox(text, mid) : undefined };
}

function portId(node: string, row: string, side: 'W' | 'E') {
  return `${node}\u241f${row}\u241f${side}`;
}

/**
 * A route for an edge at a table whose ends were moved by hand: out of the side of each table facing the other, at
 * the row's height (the header's for the table itself), with one vertical jog between; around the right side when
 * the two overlap side to side (and for a table's edge to itself).
 */
function tableRoute(e: { label?: string; fromRow?: string; toRow?: string }, a: Box, b: Box, na?: DiagramNode, nb?: DiagramNode, loopLeft = false, lane = 0): EdgeRoute {
  const yOf = (n: DiagramNode | undefined, box: Box, row?: string) =>
    box.y + (n?.shape === 'table' ? (rowAnchor(n, row) ?? TABLE_HEADER / 2) : box.h / 2);
  let ya = yOf(na, a, e.fromRow);
  let yb = yOf(nb, b, e.toRow);
  // A loop from a row (or the header) to itself leaves and comes back a little apart.
  if (a === b && Math.abs(ya - yb) < 1) [ya, yb] = [ya - 7, yb + 7];
  const GAP = 24;
  let pts: Point[];
  if (a.x + a.w + GAP <= b.x) {
    const mx = (a.x + a.w + b.x) / 2;
    pts = [{ x: a.x + a.w, y: ya }, { x: mx, y: ya }, { x: mx, y: yb }, { x: b.x, y: yb }];
  } else if (b.x + b.w + GAP <= a.x) {
    const mx = (b.x + b.w + a.x) / 2;
    pts = [{ x: a.x, y: ya }, { x: mx, y: ya }, { x: mx, y: yb }, { x: b.x + b.w, y: yb }];
  } else if (loopLeft) {
    const mx = Math.min(a.x, b.x) - 2 * GAP - 14 * lane;
    pts = [{ x: a.x, y: ya }, { x: mx, y: ya }, { x: mx, y: yb }, { x: b.x, y: yb }];
  } else {
    const mx = Math.max(a.x + a.w, b.x + b.w) + 2 * GAP + 14 * lane;
    pts = [{ x: a.x + a.w, y: ya }, { x: mx, y: ya }, { x: mx, y: yb }, { x: b.x + b.w, y: yb }];
  }
  const points = simplifyRoute(pts);
  const mid = points.length >= 4 ? { x: points[1].x, y: (points[1].y + points[2].y) / 2 } : { x: (points[0].x + points[points.length - 1].x) / 2, y: points[0].y };
  return { points, label: e.label ? labelBox(e.label, mid) : undefined };
}

const overlaps = (a: Box, b: Box, m = 0) => a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m;

/**
 * Move each label ELK placed beside its edge onto the edge itself, so it reads as part of the line. A label
 * that would cover a node, a group's title or another label (parallel edges close together, short segments),
 * and self loops, keep the spot ELK made for them beside the line.
 */
export function labelsOnLines(d: Diagram, nodes: Record<string, Box>, groups: Record<string, Box>, edges: Record<string, EdgeRoute>) {
  const obstacles: Box[] = [
    ...Object.values(nodes),
    ...d.groups.filter((g) => groups[g.id]).map((g) => ({ x: groups[g.id].x, y: groups[g.id].y, w: groupTitleWidth(g) + 8, h: 32 })),
  ];
  const borders = d.groups.map((g) => groups[g.id]).filter(Boolean);
  const elkBox = new Map<string, Box>();
  for (const e of d.edges) {
    const r = edges[e.id];
    if (r?.label) elkBox.set(e.id, r.label);
  }
  // Labels that can't go on their line keep ELK's spot beside it, which every other pill must then stay off: place
  // the rest again around them until no more are left beside their lines (the set only grows, so this ends).
  const kept = new Set(d.edges.filter((e) => e.from === e.to && elkBox.has(e.id)).map((e) => e.id));
  const clearOfBorders = (c: Box) => !borders.some((g) => straddles(c, g));
  const clearOfLines = (id: string, c: Box) => !d.edges.some((o) => o.id !== id && crosses(edges[o.id]?.points ?? [], c));
  /** The best of a label's spots: clear of borders and other lines, then of borders, then of lines, then any. */
  const best = (id: string, spots: Box[]) =>
    spots.find((c) => clearOfBorders(c) && clearOfLines(id, c)) ?? spots.find(clearOfBorders) ?? spots.find((c) => clearOfLines(id, c)) ?? spots[0];
  for (;;) {
    const placed = new Map<string, Box>([...kept].map((id) => [id, elkBox.get(id)!]));
    const newlyKept: string[] = [];
    // Nodes, group titles and other pills are never covered. Of the spots left, a pill sits best inside one group,
    // clear of every group's border, then clear of other lines (a pill hides what passes under it); a spot over a
    // border or a line still beats one beside the edge. Short segments are tried with less room at their ends only
    // when nothing else fits.
    const clear = (c: Box) => !obstacles.some((o) => overlaps(c, o, 4));
    const onLineSpots = new Map<string, Box[]>();
    const lineSpots = (id: string) => {
      let spots = onLineSpots.get(id);
      if (!spots) {
        const r = edges[id];
        spots = onLine(r.points, elkBox.get(id)!).filter(clear);
        if (!spots.length) spots = onLine(r.points, elkBox.get(id)!, 4).filter(clear);
        onLineSpots.set(id, spots);
      }
      return spots;
    };
    const freeOf = (c: Box, except?: string) => ![...placed].some(([id, o]) => id !== except && overlaps(c, o, 2));
    for (const e of d.edges) {
      const r = edges[e.id];
      if (!elkBox.has(e.id) || kept.has(e.id) || !r) continue;
      const mine = lineSpots(e.id);
      let cand: Box | undefined = best(e.id, mine.filter((c) => freeOf(c)));
      // Every spot on the line is taken by one other pill: move that pill along its own line to make room.
      for (const c of cand ? [] : mine) {
        const blockers = [...placed].filter(([, o]) => overlaps(c, o, 2));
        if (blockers.length !== 1 || kept.has(blockers[0][0])) continue;
        const [other] = blockers[0];
        const alt = best(other, lineSpots(other).filter((o) => freeOf(o, other) && !overlaps(o, c, 2)));
        if (!alt) continue;
        placed.set(other, alt);
        cand = c;
        break;
      }
      // No room on the line (two labelled lines side by side between the same nodes): just beside it, touching it
      // and clear of other lines, reads as its label far better than the spot ELK left, which can be a layer away.
      cand ??= best(e.id, besideLine(r.points, elkBox.get(e.id)!).filter((c) => clear(c) && freeOf(c) && clearOfLines(e.id, c)));
      if (!cand) {
        newlyKept.push(e.id);
        continue;
      }
      placed.set(e.id, cand);
    }
    if (newlyKept.length) {
      for (const id of newlyKept) kept.add(id);
      continue;
    }
    for (const [id, box] of elkBox) edges[id].label = placed.get(id) ?? box;
    return;
  }
}

const grow = (b: Box, m: number): Box => ({ x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m });

/** Whether an orthogonal polyline runs along one of a box's sides (within 5 px of it, for more than 16 px). */
function alongBorder(pts: Point[], g: Box): boolean {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const run = (lo: number, hi: number, s0: number, s1: number) => Math.min(hi, Math.max(s0, s1)) - Math.max(lo, Math.min(s0, s1));
    if (Math.abs(a.y - b.y) < 0.5) {
      for (const y of [g.y, g.y + g.h]) if (Math.abs(a.y - y) < 5 && run(g.x, g.x + g.w, a.x, b.x) > 16) return true;
    } else if (Math.abs(a.x - b.x) < 0.5) {
      for (const x of [g.x, g.x + g.w]) if (Math.abs(a.x - x) < 5 && run(g.y, g.y + g.h, a.y, b.y) > 16) return true;
    }
  }
  return false;
}

/** Whether a label box lies across a group's border (within 3 px of it), rather than wholly inside or outside. */
function straddles(c: Box, g: Box): boolean {
  const m = 3;
  const outside = c.x + c.w < g.x - m || c.x > g.x + g.w + m || c.y + c.h < g.y - m || c.y > g.y + g.h + m;
  const within = c.x >= g.x + m && c.y >= g.y + m && c.x + c.w <= g.x + g.w - m && c.y + c.h <= g.y + g.h - m;
  return !outside && !within;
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
function onLine(pts: Point[], box: Box, clearance = LABEL_CLEARANCE): Box[] {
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
    const half = Math.abs(ux) * (w / 2) + Math.abs(uy) * (h / 2) + clearance;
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

/** Spots for a label just beside its line, its edge 2 px from it: along each segment, longest first, either side. */
function besideLine(pts: Point[], box: Box): Box[] {
  const { w, h } = box;
  const out: { rank: number; box: Box }[] = [];
  const segs: { a: Point; ux: number; uy: number; len: number }[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len >= 24) segs.push({ a, ux: (b.x - a.x) / len, uy: (b.y - a.y) / len, len });
  }
  segs.sort((p, q) => q.len - p.len);
  segs.forEach((sg, i) => {
    // Offset across the segment by half the label's size across it, plus 2.
    const off = Math.abs(sg.uy) * (w / 2) + Math.abs(sg.ux) * (h / 2) + 2;
    const at = (t: number, side: number) => ({
      x: sg.a.x + sg.ux * t - sg.uy * off * side - w / 2,
      y: sg.a.y + sg.uy * t + sg.ux * off * side - h / 2,
      w,
      h,
    });
    for (let k = 0; sg.len / 2 + k * 12 <= sg.len - 12 || k === 0; k++)
      for (const t of k ? [sg.len / 2 + k * 12, sg.len / 2 - k * 12] : [sg.len / 2])
        for (const side of [1, -1]) out.push({ rank: k * segs.length + i, box: at(t, side) });
  });
  return out.sort((p, q) => p.rank - q.rank).map((s) => s.box);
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
  if (layout.extras) boxes.push(...extrasBoxes(layout.extras));
  if (!boxes.length) return { x: 0, y: 0, w: 200, h: 100 };
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
