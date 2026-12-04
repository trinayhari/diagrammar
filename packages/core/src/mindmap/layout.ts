// Mind map layout: the classic two-sided map. The central topic sits in the middle; its branches are shared out
// between the right and the left side (the first half on the right, clockwise: right side top to bottom, then the
// left side bottom to top, so a branch keeps its side as topics are added under any branch); each branch is a tidy tree growing outward, every topic centered on its subtopics.
// Connectors are cubic curves from a topic's outer side to each subtopic's inner side.
import type { Box, Diagram, DiagramNode, EdgeRoute, Layout, Point } from '../types.js';
import { nodeGeometry } from '../layout.js';
import { topicStyle } from './style.js';

/** The margin around the drawing, as ELK leaves for graphs. */
const MARGIN = 12;

interface T {
  n: DiagramNode;
  w: number;
  h: number;
  kids: T[];
  /** Height of the subtree, the topic and everything under it. */
  sub: number;
  x: number;
  y: number;
}

/** Where a connector meets a topic on its side facing `side`: the middle of a box, or the end of an underline. */
export function topicAnchor(n: DiagramNode, box: Box, side: 'left' | 'right'): Point {
  const x = side === 'right' ? box.x + box.w : box.x;
  return { x, y: topicStyle(n) === 'leaf' ? box.y + box.h - 1 : box.y + box.h / 2 };
}

/** The control points of the curve from `a` to `b`: leaving and arriving horizontally. */
export function branchCurve(a: Point, b: Point): [Point, Point, Point, Point] {
  const dx = (b.x - a.x) * 0.55;
  return [a, { x: a.x + dx, y: a.y }, { x: b.x - dx, y: b.y }, b];
}

function sample([p0, c0, c1, p1]: [Point, Point, Point, Point], steps = 10): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    out.push({
      x: u * u * u * p0.x + 3 * u * u * t * c0.x + 3 * u * t * t * c1.x + t * t * t * p1.x,
      y: u * u * u * p0.y + 3 * u * u * t * c0.y + 3 * u * t * t * c1.y + t * t * t * p1.y,
    });
  }
  return out;
}

export function layoutMindmap(d: Diagram): Layout {
  const sp = d.spacing;
  const topics = d.nodes.filter((n) => n.topic);
  const byId = new Map<string, T>();
  for (const n of topics) {
    const g = nodeGeometry(n);
    byId.set(n.id, { n, w: g.w, h: g.h, kids: [], sub: 0, x: 0, y: 0 });
  }
  let root: T | undefined;
  for (const t of byId.values()) {
    const p = t.n.topic!.parent;
    if (p === null) root ??= t;
    else byId.get(p)?.kids.push(t);
  }
  const nodes: Record<string, Box> = {};
  const edges: Record<string, EdgeRoute> = {};
  if (!root) return { width: 0, height: 0, nodes, groups: {}, edges };

  const gapFor = (depth: number) => (depth <= 1 ? 22 : 8) * sp;
  const levelGap = (depth: number) => (depth === 0 ? 64 : 44) * sp;
  const measure = (t: T, depth: number): number => {
    let block = 0;
    t.kids.forEach((k, i) => (block += measure(k, depth + 1) + (i ? gapFor(depth + 1) : 0)));
    t.sub = Math.max(t.h, block);
    return t.sub;
  };
  measure(root, 0);

  /** Place `t` (its top-left x on the side's inner edge) with its subtree in [top, top + sub]. */
  const place = (t: T, innerX: number, top: number, side: 'left' | 'right', depth: number) => {
    t.x = side === 'right' ? innerX : innerX - t.w;
    t.y = top + t.sub / 2 - t.h / 2;
    const block = t.kids.reduce((s, k, i) => s + k.sub + (i ? gapFor(depth + 1) : 0), 0);
    let y = top + (t.sub - block) / 2;
    const next = side === 'right' ? t.x + t.w + levelGap(depth) : t.x - levelGap(depth);
    for (const k of t.kids) {
      place(k, next, y, side, depth + 1);
      y += k.sub + gapFor(depth + 1);
    }
  };

  // Share the branches out by count, not height: a subtopic added anywhere must not send a branch to the other side.
  const branches = root.kids;
  const split = Math.ceil(branches.length / 2);
  const right = branches.slice(0, split);
  // Clockwise: the left side's branches run bottom to top.
  const left = branches.slice(split).reverse();
  root.x = -root.w / 2;
  root.y = -root.h / 2;
  const side = (list: T[], s: 'left' | 'right') => {
    const block = list.reduce((sum, k, i) => sum + k.sub + (i ? gapFor(1) : 0), 0);
    let y = -block / 2;
    const inner = s === 'right' ? root!.x + root!.w + levelGap(0) : root!.x - levelGap(0);
    for (const k of list) {
      place(k, inner, y, s, 1);
      y += k.sub + gapFor(1);
    }
  };
  side(right, 'right');
  side(left, 'left');

  const sideOf = new Map<string, 'left' | 'right'>();
  const mark = (t: T, s: 'left' | 'right') => {
    sideOf.set(t.n.id, s);
    t.kids.forEach((k) => mark(k, s));
  };
  right.forEach((k) => mark(k, 'right'));
  left.forEach((k) => mark(k, 'left'));

  // Shift so the drawing starts at the margin, as graph layouts do.
  const all = [...byId.values()].filter((t) => t === root || sideOf.has(t.n.id));
  const x0 = Math.min(...all.map((t) => t.x));
  const y0 = Math.min(...all.map((t) => t.y));
  const x1 = Math.max(...all.map((t) => t.x + t.w));
  const y1 = Math.max(...all.map((t) => t.y + t.h));
  for (const t of all) nodes[t.n.id] = { x: Math.round((t.x - x0 + MARGIN) * 10) / 10, y: Math.round((t.y - y0 + MARGIN) * 10) / 10, w: t.w, h: t.h };

  for (const e of d.edges) {
    const a = nodes[e.from];
    const b = nodes[e.to];
    const s = sideOf.get(e.to);
    const from = byId.get(e.from)?.n;
    const to = byId.get(e.to)?.n;
    if (!a || !b || !s || !from || !to) continue;
    const start = from.topic?.depth === 0 ? { x: s === 'right' ? a.x + a.w - 2 : a.x + 2, y: a.y + a.h / 2 } : topicAnchor(from, a, s);
    const end = topicAnchor(to, b, s === 'right' ? 'left' : 'right');
    edges[e.id] = { points: sample(branchCurve(start, end)) };
  }
  return { width: x1 - x0 + 2 * MARGIN, height: y1 - y0 + 2 * MARGIN, nodes, groups: {}, edges };
}
