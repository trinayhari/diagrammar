/**
 * Layout for `kind activity`: swimlanes as full-width bands parallel to the flow, every step inside its lane's
 * band, the flow running across lanes (left to right by default, top to bottom with `direction down`).
 *
 * ELK's layered algorithm can't do this by itself: its partitions order nodes along the flow, and compound lanes
 * get placed side by side as layers. So this is a small Sugiyama-style layout of its own:
 *
 * 1. Cycles are broken by a depth-first search from the start nodes in source order (a retry loop points back).
 * 2. Steps get layers by longest path along the flow; steps nothing leads to move up next to what they lead to,
 *    and notes sit in the layer of the step they annotate.
 * 3. Each lane is a stack of rows; a (lane, layer) cell with several steps spreads them over rows, ordered by
 *    barycenter sweeps so lines cross as little as possible. Rows are shared across layers, so the gaps between
 *    rows and lanes are free of steps along the whole drawing: lines that have to run a long way use them.
 * 4. Edges are routed orthogonally: straight when the ends line up, else one bend in the channel between two
 *    layers, else along a free gap; back edges loop over or under. Vertical stretches sharing a channel (and
 *    horizontal ones sharing a gap) get tracks of their own, and channels widen to fit them and guard labels.
 *
 * Everything is computed along abstract axes (u along the flow, v across it) and mapped to x/y at the end.
 */
import type { Box, Diagram, DiagramNode, EdgeRoute, Layout, Point } from '../types.js';
import { edgeLabelSize, FORK_LENGTH, FORK_THICKNESS, labelsOnLines, layoutBounds, nodeGeometry, simplifyRoute, snapToOutlines } from '../layout.js';
import { textWidth, wrapText } from '../measure.js';

/** Lane titles: 12.5/600, wrapped in a header column (flow across) or header row (flow down). */
export const LANE_TITLE_SIZE = 12.5;
export const LANE_TITLE_LINE = 17;
const HEADER_PAD = 14;
const HEADER_MAX_TEXT = 116;
/** Margin around the drawing, as ELK's root padding. */
const MARGIN = 12;
/** Room between a lane's border and its steps, between rows of a lane, and between layers. */
const LANE_PAD = 28;
const ROW_GAP = 32;
const LAYER_GAP = 56;
/** Distance between parallel lines sharing a channel or a gap. */
const TRACK = 10;
/** Distance between lines leaving or entering the same side of a step. */
const PORT_STEP = 10;
/** How far a line stays from a step it passes. */
const CLEAR = 6;

export interface LaneHeader {
  /** True when the flow runs across (right/left): lanes are rows with their titles in a column at the left. */
  across: boolean;
  /** Flow across (right/left): the header column's width. Flow down/up: the header row's height. */
  size: number;
  /** Each lane's title, wrapped. */
  lines: Record<string, string[]>;
  /** Flow down/up: the narrowest a lane can be to fit its title. */
  minWidth: Record<string, number>;
}

/** The lanes of an activity diagram: its top-level groups, in source order. */
export function lanesOf(d: Diagram) {
  return d.groups.filter((g) => !g.parent);
}

export const isAcross = (d: Diagram) => d.direction === 'right' || d.direction === 'left';

/** Size of the lanes' header column (or row), shared by layout and renderer. */
export function laneHeader(d: Diagram): LaneHeader {
  const lanes = lanesOf(d);
  const lines: Record<string, string[]> = {};
  const minWidth: Record<string, number> = {};
  const across = isAcross(d);
  if (!lanes.length) return { across, size: 0, lines, minWidth };
  let widest = 0;
  let most = 1;
  for (const g of lanes) {
    const l = wrapText(g.label, LANE_TITLE_SIZE, across ? HEADER_MAX_TEXT : 180);
    lines[g.id] = l;
    const w = Math.max(0, ...l.map((x) => textWidth(x, LANE_TITLE_SIZE, true)));
    widest = Math.max(widest, w);
    most = Math.max(most, l.length);
    minWidth[g.id] = Math.ceil(w + 2 * HEADER_PAD);
  }
  const size = across ? Math.ceil(Math.max(64, widest + 2 * HEADER_PAD)) : most * LANE_TITLE_LINE + 20;
  return { across, size, lines, minWidth };
}

interface Item {
  node: DiagramNode;
  lane: number;
  layer: number;
  row: number;
  /** Size along the flow (len) and across it (wid). */
  len: number;
  wid: number;
  /** wid as measured, before a fork bar is stretched (each placement pass starts from it). */
  wid0: number;
  /** Position along (u) and across (v) the flow, top-left. */
  u: number;
  v: number;
}


interface Link {
  id: string;
  from: Item;
  to: Item;
  label?: string;
  pts: Point[];
  /** Index of the vertical segments in channels and horizontal segments in gaps, for track assignment. */
  chans: { seg: number; chan: number }[];
  gaps: { seg: number; gap: number }[];
}

const isMarker = (n: DiagramNode) => n.shape === 'start' || n.shape === 'final';

export function layoutActivity(d: Diagram): Layout {
  const across = isAcross(d);
  const sp = d.spacing;
  const header = laneHeader(d);
  /** A fork bar without a length of its own (across the flow) stretches across what it connects. */
  const stretchy = (it: { node: DiagramNode }) => it.node.shape === 'bar' && !(across ? it.node.height : it.node.width);
  const lanes = lanesOf(d);
  const laneIndex = new Map(lanes.map((g, i) => [g.id, i]));
  const parentOf = new Map(d.groups.map((g) => [g.id, g.parent]));
  const topLane = (p: string | null): string | null => {
    let cur = p;
    for (let guard = 0; cur && parentOf.get(cur) && guard < 100; guard++) cur = parentOf.get(cur)!;
    return cur;
  };
  // Each step's lane; a note attached to a step goes in that step's lane, next to it.
  const laneOf = new Map<string, string | null>();
  for (const n of d.nodes) {
    const l = topLane(n.parent);
    laneOf.set(n.id, l !== null && laneIndex.has(l) ? l : null);
  }
  const shapeOf = new Map(d.nodes.map((n) => [n.id, n.shape]));
  for (const n of d.nodes) {
    if (n.shape !== 'note') continue;
    const e = d.edges.find((x) => (x.from === n.id && shapeOf.has(x.to) && shapeOf.get(x.to) !== 'note') || (x.to === n.id && shapeOf.has(x.from) && shapeOf.get(x.from) !== 'note'));
    if (e) laneOf.set(n.id, laneOf.get(e.from === n.id ? e.to : e.from)!);
  }
  // Steps outside every lane get a band of their own, above the lanes.
  const loose = !lanes.length || [...laneOf.values()].some((l) => l === null);
  const bandCount = lanes.length + (loose ? 1 : 0);
  const bandOf = (n: DiagramNode) => {
    const l = laneOf.get(n.id);
    return l ? laneIndex.get(l)! + (loose ? 1 : 0) : 0;
  };

  // --- Items -----------------------------------------------------------------------------------------------
  const items = new Map<string, Item>();
  for (const n of d.nodes) {
    const g = nodeGeometry(n);
    const fork = n.shape === 'bar';
    const len = fork ? (across ? (n.width ?? FORK_THICKNESS) : (n.height ?? FORK_THICKNESS)) : across ? g.w : g.h;
    const wid = fork ? (across ? (n.height ?? FORK_LENGTH) : (n.width ?? FORK_LENGTH)) : across ? g.h : g.w;
    items.set(n.id, { node: n, lane: bandOf(n), layer: 0, row: 0, len, wid, wid0: wid, u: 0, v: 0 });
  }
  const links = d.edges.filter((e) => items.has(e.from) && items.has(e.to));
  const isNote = (id: string) => items.get(id)!.node.shape === 'note';

  // --- 1. Cycle breaking -------------------------------------------------------------------------------------
  const flow = links.filter((e) => e.from !== e.to && !isNote(e.from) && !isNote(e.to));
  const outs = new Map<string, typeof flow>();
  const indeg = new Map<string, number>();
  for (const e of flow) {
    if (!outs.has(e.from)) outs.set(e.from, []);
    outs.get(e.from)!.push(e);
    indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  }
  const order = [...d.nodes].sort(
    (a, b) => Number(b.shape === 'start') - Number(a.shape === 'start') || Number(indeg.has(a.id)) - Number(indeg.has(b.id)) || a.line - b.line,
  );
  const back = new Set<string>();
  const state = new Map<string, 1 | 2>();
  for (const root of order) {
    if (state.has(root.id)) continue;
    const stack: { id: string; i: number }[] = [{ id: root.id, i: 0 }];
    state.set(root.id, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const es = outs.get(top.id) ?? [];
      if (top.i >= es.length) {
        state.set(top.id, 2);
        stack.pop();
        continue;
      }
      const e = es[top.i++];
      const st = state.get(e.to);
      if (st === 1) back.add(e.id);
      else if (!st) {
        state.set(e.to, 1);
        stack.push({ id: e.to, i: 0 });
      }
    }
  }
  const dag = flow.filter((e) => !back.has(e.id));

  // --- 2. Layers ---------------------------------------------------------------------------------------------
  const preds = new Map<string, string[]>();
  const succs = new Map<string, string[]>();
  for (const e of dag) {
    if (!preds.has(e.to)) preds.set(e.to, []);
    preds.get(e.to)!.push(e.from);
    if (!succs.has(e.from)) succs.set(e.from, []);
    succs.get(e.from)!.push(e.to);
  }
  const topo: string[] = [];
  {
    const left = new Map<string, number>();
    for (const n of d.nodes) left.set(n.id, preds.get(n.id)?.length ?? 0);
    const ready = d.nodes.filter((n) => !left.get(n.id)).map((n) => n.id);
    while (ready.length) {
      const id = ready.shift()!;
      topo.push(id);
      for (const s of succs.get(id) ?? []) {
        left.set(s, left.get(s)! - 1);
        if (!left.get(s)) ready.push(s);
      }
    }
  }
  const layer = new Map<string, number>();
  for (const id of topo) layer.set(id, Math.max(0, ...(preds.get(id) ?? []).map((p) => layer.get(p)! + 1)));
  // Steps nothing leads to (other than the start) sit just before what they lead to.
  for (const id of [...topo].reverse()) {
    const n = items.get(id)!.node;
    if (preds.get(id)?.length || n.shape === 'start' || !succs.get(id)?.length) continue;
    layer.set(id, Math.max(layer.get(id)!, Math.min(...succs.get(id)!.map((s) => layer.get(s)!)) - 1));
  }
  // Notes go in the layer of the step they annotate (and its lane, above).
  for (const n of d.nodes) {
    if (n.shape !== 'note') continue;
    const other = links.find((e) => (e.from === n.id && !isNote(e.to)) || (e.to === n.id && !isNote(e.from)));
    const step = other ? (other.from === n.id ? other.to : other.from) : undefined;
    layer.set(n.id, step ? (layer.get(step) ?? 0) : 0);
  }
  for (const [id, it] of items) it.layer = layer.get(id) ?? 0;
  const layerCount = Math.max(1, ...[...items.values()].map((it) => it.layer + 1));

  // --- 3. Rows -----------------------------------------------------------------------------------------------
  const cells = new Map<string, Item[]>();
  const cellKey = (lane: number, l: number) => `${lane}:${l}`;
  for (const it of [...items.values()].sort((a, b) => a.node.line - b.node.line)) {
    const k = cellKey(it.lane, it.layer);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k)!.push(it);
  }
  const rowsIn = new Array(bandCount).fill(1);
  for (const c of cells.values()) rowsIn[c[0].lane] = Math.max(rowsIn[c[0].lane], c.length);
  const rowBase: number[] = [];
  rowsIn.reduce((acc, r, i) => ((rowBase[i] = acc), acc + r), 0);
  const neighbours = new Map<string, string[]>();
  for (const e of links) {
    if (e.from === e.to) continue;
    if (!neighbours.has(e.from)) neighbours.set(e.from, []);
    if (!neighbours.has(e.to)) neighbours.set(e.to, []);
    neighbours.get(e.from)!.push(e.to);
    neighbours.get(e.to)!.push(e.from);
  }
  // Start: rows in source order, centred in the lane.
  for (const c of cells.values()) {
    const off = Math.floor((rowsIn[c[0].lane] - c.length) / 2);
    c.forEach((it, i) => (it.row = off + i));
  }
  const globalRow = (it: Item) => rowBase[it.lane] + it.row;
  for (let sweep = 0; sweep < 6; sweep++) {
    const layers = [...Array(layerCount).keys()];
    if (sweep % 2) layers.reverse();
    for (const l of layers) {
      for (let lane = 0; lane < bandCount; lane++) {
        const c = cells.get(cellKey(lane, l));
        if (!c) continue;
        const R = rowsIn[lane];
        const want = c.map((it) => {
          const ns = (neighbours.get(it.node.id) ?? []).map((id) => items.get(id)!).filter((o) => o.layer !== l || o.lane !== lane);
          return ns.length ? ns.reduce((s, o) => s + globalRow(o), 0) / ns.length - rowBase[lane] : it.row;
        });
        const sorted = c.map((it, i) => ({ it, w: want[i] })).sort((a, b) => a.w - b.w || a.it.row - b.it.row);
        const rows = bestRows(sorted.map((x) => x.w), R);
        sorted.forEach((x, i) => (x.it.row = rows[i]));
      }
    }
  }

  // A note shares its step's column: put it in the row right next to the step, so its line is short and straight.
  for (const c of cells.values()) {
    const byRow = [...c].sort((a, b) => a.row - b.row);
    const rows = byRow.map((it) => it.row);
    for (const note of c.filter((it) => it.node.shape === 'note')) {
      const step = c.find((it) => it !== note && it.node.shape !== 'note' && (neighbours.get(note.node.id) ?? []).includes(it.node.id));
      if (!step) continue;
      byRow.splice(byRow.indexOf(note), 1);
      byRow.splice(byRow.indexOf(step) + 1, 0, note);
    }
    byRow.forEach((it, i) => (it.row = rows[i]));
  }

  // --- 4. Coordinates and routes, twice: the first pass finds how many tracks each channel and gap needs -----
  /** The least width each channel needs (for its tracks and labels), and the extra room each gap needs for tracks. */
  const chanNeed = new Array(layerCount + 1).fill(0);
  const gapExtra = new Map<number, number>();
  // Guards and other labels sit on the line just after the step they leave: the channel after it is made wide enough.
  for (const e of links) {
    if (!e.label) continue;
    const c = items.get(e.from)!.layer + 1;
    // The label sits on a stretch along the flow: its width matters flowing across, its height flowing down.
    const s = edgeLabelSize(e.label);
    chanNeed[c] = Math.max(chanNeed[c], (across ? s.w : s.h) + 28);
  }
  let result: ReturnType<typeof place> | undefined;
  for (let pass = 0; pass < 2; pass++) {
    result = place();
    const { chanTracks, gapTracks } = result;
    let grew = false;
    chanTracks.forEach((n, c) => {
      const need = (n + 1) * TRACK;
      if (need > chanNeed[c]) {
        chanNeed[c] = need;
        grew = true;
      }
    });
    for (const [g, n] of gapTracks) {
      const need = (n + 1) * TRACK;
      if (need > (gapExtra.get(g) ?? 0)) {
        gapExtra.set(g, need);
        grew = true;
      }
    }
    if (!grew) break;
  }
  return finishActivityLayout(d, result!.layout);

  function place() {
    // Along the flow: layers and the channels between them.
    const layerLen = new Array(layerCount).fill(0);
    for (const it of items.values()) layerLen[it.layer] = Math.max(layerLen[it.layer], it.len);
    const chanW = chanNeed.map((x, c) => Math.max((c === 0 || c === layerCount ? 28 : LAYER_GAP) * sp, x));
    const layerU: number[] = [];
    let u = MARGIN + header.size + chanW[0];
    for (let l = 0; l < layerCount; l++) {
      layerU[l] = u;
      u += layerLen[l] + chanW[l + 1];
    }
    const contentEnd = u;
    const chanSpan = (c: number): [number, number] => (c === 0 ? [layerU[0] - chanW[0], layerU[0]] : [layerU[c - 1] + layerLen[c - 1], c < layerCount ? layerU[c] : contentEnd]);

    // Across the flow: bands, rows and the gaps between them. A gap's `pos` is how many rows (counted over all
    // bands) are above it: between two lanes there are two, the upper lane's bottom pad and the lower's top pad.
    const rowWid = rowBase.map((_, b) => new Array(rowsIn[b]).fill(0));
    for (const it of items.values()) rowWid[it.lane][it.row] = Math.max(rowWid[it.lane][it.row], stretchy(it) ? 24 : it.wid);
    const rowSize = (b: number, r: number) => Math.max(rowWid[b][r], 24);
    const bandStart: number[] = [];
    const bandSize: number[] = [];
    const rowV: number[][] = [];
    const gaps: { pos: number; lo: number; hi: number }[] = [];
    let v = MARGIN;
    const minBand = (b: number) => {
      const lane = loose ? (b === 0 ? null : lanes[b - 1]) : lanes[b];
      if (!lane) return 0;
      return across ? (header.lines[lane.id]?.length ?? 1) * LANE_TITLE_LINE + 24 : (header.minWidth[lane.id] ?? 0);
    };
    const gapAt = (pos: number, size: number) => {
      const g = gaps.length;
      const s = size + (gapExtra.get(g) ?? 0);
      gaps.push({ pos, lo: v, hi: v + s });
      v += s;
    };
    for (let b = 0; b < bandCount; b++) {
      bandStart[b] = v;
      rowV[b] = [];
      const first = gaps.length;
      for (let r = 0; r < rowsIn[b]; r++) {
        gapAt(rowBase[b] + r, (r === 0 ? LANE_PAD : ROW_GAP) * sp);
        rowV[b][r] = v;
        v += rowSize(b, r);
      }
      gapAt(rowBase[b] + rowsIn[b], LANE_PAD * sp);
      if (v - bandStart[b] < minBand(b)) {
        // A lane whose title needs more room than its steps: the steps go in the middle.
        const extra = minBand(b) - (v - bandStart[b]);
        for (let r = 0; r < rowsIn[b]; r++) rowV[b][r] += extra / 2;
        gaps[first].hi += extra / 2;
        for (let g = first + 1; g < gaps.length; g++) {
          gaps[g].lo += extra / 2;
          gaps[g].hi += g === gaps.length - 1 ? extra : extra / 2;
        }
        v += extra;
      }
      bandSize[b] = v - bandStart[b];
    }
    const totalRows = rowBase[bandCount - 1] + rowsIn[bandCount - 1];

    for (const it of items.values()) {
      it.wid = it.wid0;
      it.u = layerU[it.layer] + (layerLen[it.layer] - it.len) / 2;
      it.v = rowV[it.lane][it.row] + (rowSize(it.lane, it.row) - it.wid) / 2;
    }
    stretchForks();

    // --- Routing -------------------------------------------------------------------------------------------
    const boxes = [...items.values()];
    const box = (it: Item) => ({ u0: it.u, u1: it.u + it.len, v0: it.v, v1: it.v + it.wid, cu: it.u + it.len / 2, cv: it.v + it.wid / 2 });
    const free = (a: Point, b: Point, skip: Item[]) => {
      const u0 = Math.min(a.x, b.x);
      const u1 = Math.max(a.x, b.x);
      const v0 = Math.min(a.y, b.y);
      const v1 = Math.max(a.y, b.y);
      return !boxes.some((it) => {
        if (skip.includes(it)) return false;
        const bx = box(it);
        return u0 < bx.u1 + CLEAR && u1 > bx.u0 - CLEAR && v0 < bx.v1 + CLEAR && v1 > bx.v0 - CLEAR;
      });
    };
    const pathFree = (pts: Point[], skip: Item[]) => pts.every((p, i) => i === 0 || free(pts[i - 1], p, skip));
    const chanMid = (c: number) => {
      const [a, b] = chanSpan(Math.max(0, Math.min(layerCount, c)));
      return (a + b) / 2;
    };
    const gapMid = (g: number) => (gaps[g].lo + gaps[g].hi) / 2;
    /** Gaps whose pos is within [lo, hi], nearest to `prefer` first. */
    const gapsIn = (lo: number, hi: number, prefer: number) =>
      gaps
        .map((_, i) => i)
        .filter((i) => gaps[i].pos >= lo && gaps[i].pos <= hi)
        .sort((a, b) => Math.abs(gapMid(a) - prefer) - Math.abs(gapMid(b) - prefer));
    const rowOf = (it: Item) => rowBase[it.lane] + it.row;

    // Ports: lines leaving (or entering) the same side of an action are spread along it, in the order of where they go.
    const outOff = new Map<string, number>();
    const inOff = new Map<string, number>();
    const spread = (list: Link[], key: (l: Link) => Item, self: Item, into: Map<string, number>) => {
      if (list.length < 2 || self.node.shape === 'diamond' || isMarker(self.node) || self.node.shape === 'bar') return;
      const sorted = [...list].sort((a, b) => box(key(a)).cv - box(key(b)).cv);
      const max = Math.max(0, self.wid / 2 - 12);
      const mid = (sorted.length - 1) / 2;
      sorted.forEach((l, i) => into.set(l.id, Math.max(-max, Math.min(max, (i - mid) * PORT_STEP))));
    };
    const all: Link[] = links.map((e) => ({ id: e.id, from: items.get(e.from)!, to: items.get(e.to)!, label: e.label, pts: [], chans: [], gaps: [] }));
    const fwd = (l: Link) => l.to.layer > l.from.layer;
    for (const it of items.values()) {
      spread(all.filter((l) => l.from === it && fwd(l)), (l) => l.to, it, outOff);
      spread(all.filter((l) => l.to === it && fwd(l)), (l) => l.from, it, inOff);
    }

    const chanTracks: number[] = new Array(layerCount + 1).fill(0);
    const gapTracks = new Map<number, number>();
    const P = (x: number, y: number): Point => ({ x, y });
    /**
     * Each edge gets the cheapest of its candidate routes that pass no step: crossings with lines already routed
     * cost most, then sharing a port (a decision's corner, the middle of a step's top) with another line, then a
     * route's own bias (detours and loops around both ends cost a little more), bends and length. Forward edges
     * go first, so loops back route around the main flow instead of through it.
     */
    interface Cand {
      pts: Point[];
      chans?: { seg: number; chan: number }[];
      gaps?: { seg: number; gap: number }[];
      ports: string[];
      bias: number;
    }
    const placed: { a: Point; b: Point }[] = [];
    /** How many lines leave (out) and enter (in) through each port so far. */
    const usedPorts = new Map<string, { out: number; in: number }>();
    const crossings = (pts: Point[]) => {
      let n = 0;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        const hz = Math.abs(a.y - b.y) < 0.5;
        for (const s of placed) {
          const shz = Math.abs(s.a.y - s.b.y) < 0.5;
          if (hz === shz) continue;
          const [h0, h1, v0, v1] = hz ? [a, b, s.a, s.b] : [s.a, s.b, a, b];
          const x = v0.x;
          const y = h0.y;
          if (x > Math.min(h0.x, h1.x) + 1 && x < Math.max(h0.x, h1.x) - 1 && y > Math.min(v0.y, v1.y) + 1 && y < Math.max(v0.y, v1.y) - 1) n++;
        }
      }
      return n;
    };
    const length = (pts: Point[]) => pts.reduce((sum, p, i) => (i ? sum + Math.abs(p.x - pts[i - 1].x) + Math.abs(p.y - pts[i - 1].y) : 0), 0);
    // A candidate's ports: the first is where it leaves, the second where it enters. Lines entering one point read as a
    // merge (cheap); a line leaving where another enters or leaves is ambiguous (dear).
    const portCost = (c: Cand) =>
      c.ports.reduce((n, k, i) => {
        const u = usedPorts.get(k);
        if (!u) return n;
        return n + (i === 0 ? 400 * (u.out + u.in) : 400 * u.out + 60 * u.in);
      }, 0);
    const cost = (c: Cand) => crossings(c.pts) * 100 + portCost(c) + c.bias + (c.pts.length - 2) * 8 + length(c.pts) * 0.02;
    const choose = (l: Link, cands: Cand[], fallback: Cand) => {
      const ok = cands.filter((c) => pathFree(c.pts, [l.from, l.to]));
      let best = fallback;
      let bestCost = Infinity;
      for (const c of ok) {
        const k = cost(c);
        if (k < bestCost) {
          best = c;
          bestCost = k;
        }
      }
      l.pts = best.pts;
      l.chans = best.chans ?? [];
      l.gaps = best.gaps ?? [];
      best.ports.forEach((k, i) => {
        const u = usedPorts.get(k) ?? { out: 0, in: 0 };
        if (i === 0) u.out++;
        else u.in++;
        usedPorts.set(k, u);
      });
      for (let i = 1; i < best.pts.length; i++) placed.push({ a: best.pts[i - 1], b: best.pts[i] });
    };
    const nearGaps = (y0: number, y1: number) => {
      const lo = Math.min(y0, y1);
      const hi = Math.max(y0, y1);
      const dist = (g: number) => {
        const m = gapMid(g);
        return m < lo ? lo - m : m > hi ? m - hi : 0;
      };
      const near = gaps
        .map((_, g) => g)
        .sort((a, b) => dist(a) - dist(b) || a - b)
        .slice(0, 6);
      // The outermost gaps always clear everything (around the whole drawing): keep them as the last resort.
      for (const g of [0, gaps.length - 1]) if (!near.includes(g)) near.push(g);
      return near;
    };
    const forkClamp = (it: Item, want: number) => {
      const bx = box(it);
      return Math.max(bx.v0 + 4, Math.min(bx.v1 - 4, want));
    };
    /** Routes from p (leaving to the right) to q (entering from the left) through channels c1 and c2 and any free gap. */
    const viaGaps = (p: Point, q: Point, c1: number, c2: number, ports: string[], bias: number): Cand[] =>
      // The gaps nearest the two ends (all of them would make big diagrams slow, and far ones never win).
      nearGaps(p.y, q.y).map((g) => {
        const t = gapMid(g);
        return {
          pts: [p, P(chanMid(c1), p.y), P(chanMid(c1), t), P(chanMid(c2), t), P(chanMid(c2), q.y), q],
          chans: [
            { seg: 1, chan: c1 },
            { seg: 3, chan: c2 },
          ],
          gaps: [{ seg: 2, gap: g }],
          ports,
          bias: bias + Math.abs(t - (p.y + q.y) / 2) * 0.05,
        };
      });

    const order = [...all].sort((x, y) => Number(!fwd(x)) - Number(!fwd(y)));
    for (const l of order) {
      const a = box(l.from);
      const b = box(l.to);
      const la = l.from.layer;
      const lb = l.to.layer;
      const id = (it: Item) => it.node.id;
      if (l.from === l.to) {
        const y0 = a.cv - Math.min(8, l.from.wid / 4);
        const top = a.v0 - 16;
        choose(l, [], { pts: [P(a.u1, y0), P(a.u1 + 18, y0), P(a.u1 + 18, top), P(a.cu, top), P(a.cu, a.v0)], ports: [`${id(l.from)}:top`], bias: 0 });
        continue;
      }
      const cands: Cand[] = [];
      if (lb > la) {
        // Forward.
        let pv = a.cv + (outOff.get(l.id) ?? 0);
        let qv = b.cv + (inOff.get(l.id) ?? 0);
        if (l.from.node.shape === 'bar') pv = forkClamp(l.from, qv);
        if (l.to.node.shape === 'bar') qv = forkClamp(l.to, pv);
        const p = P(a.u1, pv);
        const q = P(b.u0, qv);
        const ends = [`${id(l.from)}:out:${Math.round(pv)}`, `${id(l.to)}:in:${Math.round(qv)}`];
        if (Math.abs(pv - qv) < 0.5) cands.push({ pts: [p, q], ports: ends, bias: 0 });
        // A decision sends a branch to a step above or below from its top or bottom point.
        if (l.from.node.shape === 'diamond' && (b.cv < a.v0 || b.cv > a.v1)) {
          const side = b.cv < a.v0 ? 'top' : 'bottom';
          cands.push({ pts: [P(a.cu, side === 'top' ? a.v0 : a.v1), P(a.cu, qv), q], ports: [`${id(l.from)}:${side}`, ends[1]], bias: 0 });
        }
        const c1 = la + 1;
        const c2 = lb;
        cands.push({ pts: [p, P(chanMid(c1), pv), P(chanMid(c1), qv), q], chans: [{ seg: 1, chan: c1 }], ports: ends, bias: 1 });
        if (c2 !== c1) cands.push({ pts: [p, P(chanMid(c2), pv), P(chanMid(c2), qv), q], chans: [{ seg: 1, chan: c2 }], ports: ends, bias: 3 });
        cands.push(...viaGaps(p, q, c1, c2, ends, 30));
        const detours = viaGaps(p, q, c1, c2, ends, 30);
        choose(l, cands, detours[detours.length - 1]);
        continue;
      }
      // Same layer, one above the other: straight down (or up) when nothing is between them.
      if (lb === la && Math.abs(a.cu - b.cu) < 0.5) {
        const down = b.cv > a.cv;
        cands.push({ pts: [P(a.cu, down ? a.v1 : a.v0), P(b.cu, down ? b.v0 : b.v1)], ports: [`${id(l.from)}:${down ? 'bottom' : 'top'}`, `${id(l.to)}:${down ? 'top' : 'bottom'}`], bias: 0 });
      }
      // Backward (or sideways): over or under, through a gap between the two, or around both.
      const ra = rowOf(l.from);
      const rb = rowOf(l.to);
      const loops: { from: 'top' | 'bottom'; to: 'top' | 'bottom'; lo: number; hi: number; bias: number }[] = [];
      if (rb < ra) loops.push({ from: 'top', to: 'bottom', lo: rb + 1, hi: ra, bias: 0 });
      else if (rb > ra) loops.push({ from: 'bottom', to: 'top', lo: ra + 1, hi: rb, bias: 0 });
      loops.push({ from: 'bottom', to: 'bottom', lo: Math.max(ra, rb) + 1, hi: Math.max(ra, rb) + 1, bias: 6 });
      loops.push({ from: 'top', to: 'top', lo: Math.min(ra, rb), hi: Math.min(ra, rb), bias: 9 });
      for (const t of loops) {
        const s = P(a.cu, t.from === 'top' ? a.v0 : a.v1);
        const e = P(b.cu, t.to === 'top' ? b.v0 : b.v1);
        for (const g of gapsIn(t.lo, t.hi, s.y)) {
          const y = gapMid(g);
          cands.push({ pts: [s, P(a.cu, y), P(b.cu, y), e], gaps: [{ seg: 1, gap: g }], ports: [`${id(l.from)}:${t.from}`, `${id(l.to)}:${t.to}`], bias: t.bias + Math.abs(y - s.y) * 0.02 });
        }
      }
      const p = P(a.u1, a.cv);
      const q = P(b.u0, b.cv);
      const around = viaGaps(p, q, la + 1, lb, [`${id(l.from)}:out:${Math.round(a.cv)}`, `${id(l.to)}:in:${Math.round(b.cv)}`], 40);
      cands.push(...around);
      // Out of the side, back along a gap, and into the target's top or bottom (a decision's free corner).
      for (const g of nearGaps(a.cv, b.cv)) {
        const y = gapMid(g);
        const side = y < b.cv ? 'top' : 'bottom';
        cands.push({
          pts: [p, P(chanMid(la + 1), p.y), P(chanMid(la + 1), y), P(b.cu, y), P(b.cu, side === 'top' ? b.v0 : b.v1)],
          chans: [{ seg: 1, chan: la + 1 }],
          gaps: [{ seg: 2, gap: g }],
          ports: [`${id(l.from)}:out:${Math.round(a.cv)}`, `${id(l.to)}:${side}`],
          bias: 20 + Math.abs(y - b.cv) * 0.02,
        });
      }
      choose(l, cands, around[around.length - 1]);
    }

    // --- Tracks: parallel stretches in one channel (or gap) get positions of their own --------------------
    const assign = <K>(groups: Map<K, { l: Link; seg: number }[]>, vertical: boolean, span: (k: K) => [number, number], count: (k: K, n: number) => void) => {
      for (const [k, list] of groups) {
        const ivs = list.map((x) => {
          const p0 = x.l.pts[x.seg];
          const p1 = x.l.pts[x.seg + 1];
          const [lo, hi] = vertical ? [Math.min(p0.y, p1.y), Math.max(p0.y, p1.y)] : [Math.min(p0.x, p1.x), Math.max(p0.x, p1.x)];
          return { ...x, lo, hi };
        });
        // Interval colouring: stretches that overlap get different tracks.
        ivs.sort((x, y) => x.lo - y.lo || x.hi - y.hi);
        const ends: number[] = [];
        const track = new Map<(typeof ivs)[number], number>();
        for (const iv of ivs) {
          let t = ends.findIndex((end) => end < iv.lo - 2);
          if (t < 0) t = ends.push(0) - 1;
          ends[t] = iv.hi;
          track.set(iv, t);
        }
        count(k, ends.length);
        const [s0, s1] = span(k);
        const n = ends.length;
        for (const iv of ivs) {
          const t = track.get(iv)!;
          const at = n === 1 ? (s0 + s1) / 2 : (s0 + s1) / 2 + (t - (n - 1) / 2) * Math.min(TRACK, (s1 - s0) / (n + 1));
          const p0 = iv.l.pts[iv.seg];
          const p1 = iv.l.pts[iv.seg + 1];
          if (vertical) p0.x = p1.x = at;
          else p0.y = p1.y = at;
        }
      }
    };
    const byChan = new Map<number, { l: Link; seg: number }[]>();
    const byGap = new Map<number, { l: Link; seg: number }[]>();
    for (const l of all) {
      for (const c of l.chans) {
        if (!byChan.has(c.chan)) byChan.set(c.chan, []);
        byChan.get(c.chan)!.push({ l, seg: c.seg });
      }
      for (const g of l.gaps) {
        if (!byGap.has(g.gap)) byGap.set(g.gap, []);
        byGap.get(g.gap)!.push({ l, seg: g.seg });
      }
    }
    assign(byChan, true, (c) => chanSpan(Math.max(0, Math.min(layerCount, c))), (c, n) => (chanTracks[c] = Math.max(chanTracks[c] ?? 0, n)));
    assign(byGap, false, (g) => [gaps[g].lo + 6, gaps[g].hi - 6], (g, n) => gapTracks.set(g, n));

    // --- Map to x/y ----------------------------------------------------------------------------------------
    const totalU = contentEnd + MARGIN;
    const totalV = (bandCount ? bandStart[bandCount - 1] + bandSize[bandCount - 1] : v) + MARGIN;
    const headerEnd = MARGIN + header.size;
    const mirror = d.direction === 'left' || d.direction === 'up';
    // Flowing left (or up), the steps are mirrored; the lane titles stay at the left (or top).
    const flipU = (u: number) => (mirror ? headerEnd + contentEnd - u : u);
    const toXY = (p: Point): Point => {
      const u = flipU(p.x);
      return across ? { x: u, y: p.y } : { x: p.y, y: u };
    };
    const toBox = (u: number, v: number, len: number, wid: number): Box => {
      const u0 = mirror ? flipU(u + len) : u;
      return across ? { x: u0, y: v, w: len, h: wid } : { x: v, y: u0, w: wid, h: len };
    };
    const nodes: Record<string, Box> = {};
    for (const [id, it] of items) nodes[id] = toBox(it.u, it.v, it.len, it.wid);
    const groups: Record<string, Box> = {};
    lanes.forEach((g, i) => {
      const b = i + (loose ? 1 : 0);
      const u0 = MARGIN;
      const len = contentEnd - MARGIN;
      groups[g.id] = across ? { x: u0, y: bandStart[b], w: len, h: bandSize[b] } : { x: bandStart[b], y: u0, w: bandSize[b], h: len };
    });
    // Nested groups (reported by the parser) get the box of their members.
    for (const g of d.groups) {
      if (groups[g.id]) continue;
      const kids = d.nodes.filter((n) => n.parent === g.id).map((n) => nodes[n.id]);
      if (!kids.length) continue;
      const x0 = Math.min(...kids.map((k) => k.x)) - 8;
      const y0 = Math.min(...kids.map((k) => k.y)) - 8;
      groups[g.id] = { x: x0, y: y0, w: Math.max(...kids.map((k) => k.x + k.w)) - x0 + 8, h: Math.max(...kids.map((k) => k.y + k.h)) - y0 + 8 };
    }
    const edges: Record<string, EdgeRoute> = {};
    for (const l of all) {
      // Tracks can line up the stretches of a route: drop the points that no longer turn.
      const pts = simplifyRoute(l.pts.map(toXY));
      const route: EdgeRoute = { points: pts };
      if (l.label) {
        const s = edgeLabelSize(l.label);
        const a = pts[0];
        const b = pts[1];
        route.label = { x: (a.x + b.x) / 2 - s.w / 2, y: (a.y + b.y) / 2 - s.h / 2, w: s.w, h: s.h };
      }
      edges[l.id] = route;
    }
    const width = across ? totalU : totalV;
    const height = across ? totalV : totalU;
    const layout: Layout = { width, height, nodes, groups, edges };
    return { layout, chanTracks, gapTracks };

    /** A fork or join bar reaches across the steps it splits to (or joins from), clear of other steps in its layer. */
    function stretchForks() {
      // Every bar is fitted against the others as they were before any stretched, so two bars can't grow over each other.
      const before = new Map([...items.values()].map((o) => [o, { v: o.v, wid: o.wid }]));
      const fitted: [Item, number, number][] = [];
      for (const it of items.values()) {
        if (!stretchy(it)) continue;
        const ns = (neighbours.get(it.node.id) ?? []).map((id) => items.get(id)!).filter((o) => o !== it);
        if (!ns.length) {
          // Unconnected (mid-edit): as long as its row is tall.
          fitted.push([it, it.v + it.wid / 2 - 12, it.v + it.wid / 2 + 12]);
          continue;
        }
        const centers = ns.map((o) => o.v + o.wid / 2);
        let lo = Math.min(...centers, it.v + it.wid / 2) - 14;
        let hi = Math.max(...centers, it.v + it.wid / 2) + 14;
        if (hi - lo < FORK_LENGTH) {
          const mid = (lo + hi) / 2;
          lo = mid - FORK_LENGTH / 2;
          hi = mid + FORK_LENGTH / 2;
        }
        const mid = it.v + it.wid / 2;
        for (const o of items.values()) {
          if (o === it || o.layer !== it.layer) continue;
          const { v, wid } = before.get(o)!;
          if (stretchy(o)) {
            // Two bars in one layer share the room between them.
            const half = (mid + v + wid / 2) / 2;
            if (v + wid / 2 > mid) hi = Math.min(hi, half - 6);
            else lo = Math.max(lo, half + 6);
          } else if (v + wid <= mid) lo = Math.max(lo, v + wid + 12);
          else if (v >= mid) hi = Math.min(hi, v - 12);
        }
        // Never past the first lane's top or the last lane's bottom.
        lo = Math.max(lo, bandStart[0] + 4);
        hi = Math.min(hi, bandStart[bandCount - 1] + bandSize[bandCount - 1] - 4);
        if (hi - lo < 24) [lo, hi] = [mid - 12, mid + 12];
        fitted.push([it, lo, hi]);
      }
      for (const [it, lo, hi] of fitted) {
        it.v = lo;
        it.wid = hi - lo;
      }
    }
  }
}

/**
 * Rows for a cell's steps (wanted rows, sorted), within a lane of R rows: increasing rows, each as close to what it
 * wants as the others allow (a small dynamic programme: lanes have few rows).
 */
function bestRows(want: number[], R: number): number[] {
  const k = want.length;
  if (k >= R) return want.map((_, i) => i);
  // cost[i][r]: best cost placing the first i+1 steps with step i in row r.
  const INF = Number.POSITIVE_INFINITY;
  const cost: number[][] = [];
  const from: number[][] = [];
  for (let i = 0; i < k; i++) {
    cost.push(new Array(R).fill(INF));
    from.push(new Array(R).fill(-1));
    for (let r = i; r <= R - k + i; r++) {
      const here = Math.abs(r - want[i]);
      if (i === 0) cost[i][r] = here;
      else
        for (let p = i - 1; p < r; p++) {
          const c = cost[i - 1][p] + here;
          if (c < cost[i][r]) {
            cost[i][r] = c;
            from[i][r] = p;
          }
        }
    }
  }
  let r = 0;
  for (let x = 0; x < R; x++) if (cost[k - 1][x] < cost[k - 1][r]) r = x;
  const out = new Array(k).fill(0);
  for (let i = k - 1; i >= 0; i--) {
    out[i] = r;
    r = from[i][r];
  }
  return out;
}

/**
 * A guard reads with its decision: move each label to just after where its line leaves the step, on the first or
 * second stretch of the line, when it fits there clear of steps, lane titles and the labels placed before it.
 * Otherwise it keeps the spot labelsOnLines found.
 */
function guardsNearSource(d: Diagram, layout: Layout, obstacles: Box[]) {
  // Every label's spot as it stands: a moved label must keep clear of all the others, moved or not.
  const spots = new Map(d.edges.filter((e) => e.label && layout.edges[e.id]?.label).map((e) => [e.id, layout.edges[e.id].label!]));
  const bands = Object.values(layout.groups);
  // A pill reads as part of one lane: never across a lane's border.
  const straddles = (b: Box) =>
    bands.some(
      (g) =>
        b.x < g.x + g.w && g.x < b.x + b.w && b.y < g.y + g.h && g.y < b.y + b.h && !(b.x >= g.x + 2 && b.y >= g.y + 2 && b.x + b.w <= g.x + g.w - 2 && b.y + b.h <= g.y + g.h - 2),
    );
  const hits = (b: Box, o: Box, m: number) => b.x < o.x + o.w + m && o.x < b.x + b.w + m && b.y < o.y + o.h + m && o.y < b.y + b.h + m;
  for (const e of d.edges) {
    const r = layout.edges[e.id];
    if (!e.label || !r?.label) continue;
    const { w, h } = edgeLabelSize(e.label);
    let placed: Box | undefined;
    // A label sitting on a step (no room was found for it) may go anywhere along its line; others stay near the start.
    const stuck = obstacles.some((o) => hits(r.label!, o, 0));
    for (let i = 1; i < (stuck ? r.points.length : Math.min(3, r.points.length)) && !placed; i++) {
      const a = r.points[i - 1];
      const b = r.points[i];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const along = Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? w : h;
      // From just past the start of the stretch, sliding along it until the pill fits.
      for (let gap = i === 1 ? 10 : 8; gap + along + 8 <= len && (stuck || gap <= 90) && !placed; gap += 8) {
        const t = (gap + along / 2) / len;
        const c = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        const box = { x: c.x - w / 2, y: c.y - h / 2, w, h };
        if (obstacles.some((o) => hits(box, o, 3)) || [...spots].some(([id, o]) => id !== e.id && hits(box, o, 2)) || straddles(box)) continue;
        placed = box;
      }
    }
    if (placed) {
      r.label = placed;
      spots.set(e.id, placed);
    }
  }
}

/** Final touches shared with the graph layout: ends onto drawn outlines, pills onto their lines. */
export function finishActivityLayout(d: Diagram, layout: Layout) {
  snapToOutlines(d, layout, d.edges.filter((e) => layout.edges[e.id]).map((e) => e.id));
  const header = laneHeader(d);
  const across = isAcross(d);
  // Lane headers are obstacles for pills, like nodes.
  const obstacles: Record<string, Box> = { ...layout.nodes };
  for (const g of lanesOf(d)) {
    const b = layout.groups[g.id];
    if (!b) continue;
    obstacles[`\u0000lane:${g.id}`] = across ? { x: b.x, y: b.y, w: header.size, h: b.h } : { x: b.x, y: b.y, w: b.w, h: header.size };
  }
  labelsOnLines(d, obstacles, layout.groups, layout.edges);
  guardsNearSource(d, layout, Object.values(obstacles));
  const bounds = layoutBounds(layout);
  layout.width = Math.max(layout.width, bounds.x + bounds.w + MARGIN);
  layout.height = Math.max(layout.height, bounds.y + bounds.h + MARGIN);
  return layout;
}
