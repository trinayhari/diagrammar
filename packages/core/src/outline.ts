// Outlines of what the renderer draws for each node shape, as polygons (curves flattened), so edge ends can be
// moved from a node's bounding box onto the drawn shape. Must match shapePath/renderNode in render.ts.
import type { DiagramNode, Point } from './types.js';
import { C4_BODY_TOP, C4_HEAD_R } from './c4/model.js';

/** Size of the tile of an icon node, and the box of a person node's figure. */
export const ICON_FIGURE = 48;
export const PERSON_FIGURE = 48;
/** A person's figure (lucide's user-round at 40 px in its 48 px box): head and shoulders. */
export const PERSON_HEAD = { cy: 17.33, r: 8.33 };
export const PERSON_BODY = { cy: 39, r: 13.33 };
/** Height where lines from the side meet a person best: across the shoulders. */
export const PERSON_BODY_Y = 32;
/** Corner radius of an icon tile, and how far a hexagon's points stick out, a parallelogram leans, a note folds. */
export const TILE_RADIUS = 10;
/** Corner radius of the default rounded node. */
export const NODE_RADIUS = 12;
export const HEX_INSET = 22;
/** State machine pseudo-states: the start dot, the final bullseye, a history circle, a choice diamond. */
export const PSEUDO = { start: 22, final: 26, history: 30, choice: 30 };
/** Corner radius of a UML class box. */
export const CLASS_RADIUS = 4;
export const SKEW = 16;
export const NOTE_FOLD = 12;
/** A fork/join bar's corner radius, and how far a send signal's point (or an accept event's notch) reaches in. */
export const FORK_RADIUS = 2;
export const signalPoint = (w: number, h: number) => Math.min(h / 2, w / 4, 18);
/** A cylinder's lid and a queue's end cap. */
export const cylinderLid = (h: number) => Math.min(10, h / 6);
export const queueCap = (w: number) => Math.min(12, w / 8);
/** A document's wavy bottom edge: two cubic humps around a baseline 5 px above the bottom. */
export function documentWave(w: number, h: number): { start: Point; segs: [Point, Point, Point][] } {
  const b = h - 5;
  return {
    start: { x: w, y: b },
    segs: [
      [{ x: w * 0.83, y: b + 10 }, { x: w * 0.67, y: b - 10 }, { x: w / 2, y: b }],
      [{ x: w * 0.33, y: b + 10 }, { x: w * 0.17, y: b - 10 }, { x: 0, y: b }],
    ],
  };
}

type Poly = Point[];

/** Points along an elliptical arc (angles in radians, y down). */
function arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, steps = 12): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    out.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
  }
  return out;
}

/** Points along a quadratic Bézier, without its start point. */
function quad(p0: Point, c: Point, p1: Point, steps = 12): Point[] {
  const out: Point[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    out.push({ x: u * u * p0.x + 2 * u * t * c.x + t * t * p1.x, y: u * u * p0.y + 2 * u * t * c.y + t * t * p1.y });
  }
  return out;
}

/** Points along a cubic Bézier, without its start point. */
function cubic(p0: Point, c0: Point, c1: Point, p1: Point, steps = 16): Point[] {
  const out: Point[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const [a, b, c, d] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    out.push({ x: a * p0.x + b * c0.x + c * c1.x + d * p1.x, y: a * p0.y + b * c0.y + c * c1.y + d * p1.y });
  }
  return out;
}

function roundedRect(x: number, y: number, w: number, h: number, rx: number): Poly {
  const k = Math.min(rx, w / 2, h / 2);
  if (k < 0.5) return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
  const H = Math.PI / 2;
  return [
    ...arc(x + w - k, y + k, k, k, -H, 0, 6),
    ...arc(x + w - k, y + h - k, k, k, 0, H, 6),
    ...arc(x + k, y + h - k, k, k, H, 2 * H, 6),
    ...arc(x + k, y + k, k, k, 2 * H, 3 * H, 6),
  ];
}

/**
 * Closed outlines (relative to the node's top-left corner) of what is drawn for a node. `labelWidth` is the
 * width of its widest label line. With `withLabel` false, icon and person nodes give only their figure, not
 * the label under it.
 */
export function nodeOutline(n: DiagramNode, w: number, h: number, labelWidth: number, withLabel = true): Poly[] {
  const label = (top: number): Poly[] => {
    if (!withLabel || labelWidth <= 0 || top >= h) return [];
    const half = (labelWidth + 6) / 2;
    return [[{ x: w / 2 - half, y: top }, { x: w / 2 + half, y: top }, { x: w / 2 + half, y: h }, { x: w / 2 - half, y: h }]];
  };
  const P = Math.PI;
  // A C4 person: a head over a body that starts below the head's middle.
  if (n.c4?.type === 'person') return [arc(w / 2, C4_HEAD_R, C4_HEAD_R, C4_HEAD_R, 0, 2 * P, 36), roundedRect(0, C4_BODY_TOP, w, h - C4_BODY_TOP, 10)];
  switch (n.shape) {
    case 'rect':
      return [roundedRect(0, 0, w, h, 2)];
    case 'stadium':
      return [roundedRect(0, 0, w, h, h / 2)];
    case 'circle':
    case 'ellipse':
      return [arc(w / 2, h / 2, w / 2, h / 2, 0, 2 * P, 72)];
    case 'diamond':
      return [[{ x: w / 2, y: 0 }, { x: w, y: h / 2 }, { x: w / 2, y: h }, { x: 0, y: h / 2 }]];
    case 'hexagon': {
      const k = Math.min(HEX_INSET, w / 4);
      return [[{ x: k, y: 0 }, { x: w - k, y: 0 }, { x: w, y: h / 2 }, { x: w - k, y: h }, { x: k, y: h }, { x: 0, y: h / 2 }]];
    }
    case 'parallelogram': {
      const k = Math.min(SKEW, w / 5);
      return [[{ x: k, y: 0 }, { x: w, y: 0 }, { x: w - k, y: h }, { x: 0, y: h }]];
    }
    case 'cylinder': {
      const ry = cylinderLid(h);
      return [[...arc(w / 2, ry, w / 2, ry, P, 2 * P, 24), ...arc(w / 2, h - ry, w / 2, ry, 0, P, 24)]];
    }
    case 'queue': {
      const rx = queueCap(w);
      return [[...arc(w - rx, h / 2, rx, h / 2, -P / 2, P / 2, 16), ...arc(rx, h / 2, rx, h / 2, P / 2, (3 * P) / 2, 16)]];
    }
    case 'document': {
      const wave = documentWave(w, h);
      const pts: Point[] = [{ x: 0, y: 0 }, { x: w, y: 0 }, wave.start];
      let cur = wave.start;
      for (const [c0, c1, e] of wave.segs) {
        pts.push(...cubic(cur, c0, c1, e));
        cur = e;
      }
      return [pts];
    }
    case 'note': {
      const k = NOTE_FOLD;
      return [[{ x: 0, y: 0 }, { x: w - k, y: 0 }, { x: w, y: k }, { x: w, y: h }, { x: 0, y: h }]];
    }
    case 'cloud': {
      const p = (x: number, y: number) => ({ x: x * w, y: y * h });
      const start = p(0.25, 0.85);
      const segs: [number, number][][] = [
        [[0.05, 0.85], [0.02, 0.55], [0.18, 0.48]],
        [[0.12, 0.22], [0.38, 0.08], [0.5, 0.25]],
        [[0.6, 0.05], [0.88, 0.12], [0.84, 0.4]],
        [[1.02, 0.45], [1.0, 0.85], [0.78, 0.85]],
      ];
      const pts: Point[] = [start];
      let cur = start;
      for (const [c0, c1, e] of segs) {
        const end = p(...e);
        pts.push(...cubic(cur, p(...c0), p(...c1), end));
        cur = end;
      }
      return [pts]; // closes back to the start along the flat bottom
    }
    case 'icon': {
      const s = ICON_FIGURE;
      return [roundedRect(w / 2 - s / 2, 0, s, s, TILE_RADIUS), ...label(s + 4)];
    }
    case 'person': {
      const cx = w / 2;
      const head = arc(cx, PERSON_HEAD.cy, PERSON_HEAD.r + 1.5, PERSON_HEAD.r + 1.5, 0, 2 * P, 36);
      const body = arc(cx, PERSON_BODY.cy, PERSON_BODY.r + 1.5, PERSON_BODY.r + 1.5, P, 2 * P, 24);
      return [head, body, ...label(PERSON_FIGURE + 4)];
    }
    case 'text':
      return label(0);
    case 'start':
    case 'final':
    case 'history':
    case 'deep-history':
      return [arc(w / 2, h / 2, w / 2, h / 2, 0, 2 * P, 48)];
    case 'choice': {
      // The diamond, centered in the box; the label beside or above it isn't what lines reach.
      const s = PSEUDO.choice / 2;
      return [[{ x: w / 2, y: h / 2 - s }, { x: w / 2 + s, y: h / 2 }, { x: w / 2, y: h / 2 + s }, { x: w / 2 - s, y: h / 2 }]];
    }
    case 'bar':
      return [roundedRect(0, 0, w, h, 2)];
    case 'class':
      return [roundedRect(0, 0, w, h, CLASS_RADIUS)];
    case 'send': {
      const k = signalPoint(w, h);
      return [[{ x: 0, y: 0 }, { x: w - k, y: 0 }, { x: w, y: h / 2 }, { x: w - k, y: h }, { x: 0, y: h }]];
    }
    case 'receive': {
      const k = signalPoint(w, h);
      return [[{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }, { x: k, y: h / 2 }]];
    }
    default:
      return [roundedRect(0, 0, w, h, NODE_RADIUS)];
  }
}

function insidePoly(poly: Poly, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * Distance along the ray from p in direction u (unit) to where it first meets one of the outlines: 0 when p is
 * already inside one, undefined when the ray misses them all within maxT.
 */
export function rayToOutline(polys: Poly[], p: Point, u: Point, maxT: number): number | undefined {
  let best: number | undefined;
  for (const poly of polys) {
    if (insidePoly(poly, p.x, p.y)) return 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const ex = b.x - a.x;
      const ey = b.y - a.y;
      const den = u.x * ey - u.y * ex;
      if (Math.abs(den) < 1e-12) continue;
      const wx = a.x - p.x;
      const wy = a.y - p.y;
      const t = (wx * ey - wy * ex) / den;
      const s = (wx * u.y - wy * u.x) / den;
      if (t >= -1e-6 && t <= maxT && s >= -1e-9 && s <= 1 + 1e-9 && (best === undefined || t < best)) best = Math.max(0, t);
    }
  }
  return best;
}

/** Distance from a point to the nearest outline edge (for tests and checks). */
export function distanceToOutline(polys: Poly[], p: Point): number {
  let best = Infinity;
  for (const poly of polys)
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const ex = b.x - a.x;
      const ey = b.y - a.y;
      const len2 = ex * ex + ey * ey;
      const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / len2)) : 0;
      best = Math.min(best, Math.hypot(p.x - a.x - t * ex, p.y - a.y - t * ey));
    }
  return best;
}
