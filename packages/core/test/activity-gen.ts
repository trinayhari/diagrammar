/** Generated activity diagrams and the layout invariants they must keep, shared by the activity fuzz and edge tests. */
import { laneHeader, type Box, type Diagram, type Layout } from '../src/index.js';

/** mulberry32: a small seeded PRNG, so failures reproduce. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = ['Review', 'request', 'Approve', 'the', 'refund', 'Check', 'stock', 'Ship', 'order', 'Notify', 'customer', 'a', 'very long label that needs wrapping over several lines', 'Escalate', 'to', 'manager'];
const SHAPES = ['', '', '', '', 'diamond', 'fork', 'note', 'start', 'final', 'send', 'receive', 'rect', 'document', 'cylinder'];
const DIRS = ['right', 'down', 'left', 'up'];

export function generate(seed: number, opts: { lanes?: number; steps?: number } = {}): string {
  const r = rng(seed);
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const laneCount = opts.lanes ?? int(1, 6);
  const stepCount = opts.steps ?? int(0, 30);
  const lines: string[] = ['kind activity'];
  if (r() < 0.8) lines.push(`direction ${pick(DIRS)}`);
  if (r() < 0.7) lines.push(`spacing ${(0.5 + r() * 1.5).toFixed(2)}`);
  if (r() < 0.3) lines.push(`title "Fuzz ${seed}"`);
  const lanes = Array.from({ length: laneCount }, (_, i) => `l${i}`);
  const steps = Array.from({ length: stepCount }, (_, i) => `s${i}`);
  const home = new Map<string, string | null>();
  for (const s of steps) home.set(s, r() < 0.1 ? null : pick(lanes));
  const label = () => Array.from({ length: int(1, 4) }, () => pick(WORDS)).join(' ');
  const decl = (s: string) => {
    const shape = pick(SHAPES);
    const lbl = r() < 0.8 ? `: ${label()}` : '';
    return `${s}${lbl}${shape ? ` [shape: ${shape}]` : ''}`;
  };
  for (const l of lanes) {
    const title = r() < 0.2 ? 'A lane with a really rather long title that wraps' : `Lane ${l}`;
    const members = steps.filter((s) => home.get(s) === l);
    if (!members.length && r() < 0.5) lines.push(`lane ${l} "${title}" {}`);
    else lines.push(`lane ${l} "${title}" {`, ...members.map((s) => '  ' + decl(s)), '}');
  }
  for (const s of steps) if (home.get(s) === null) lines.push(decl(s));
  const edgeCount = stepCount ? int(0, stepCount * 2) : 0;
  for (let i = 0; i < edgeCount; i++) {
    const a = pick(steps);
    const roll = r();
    let b = pick(steps);
    if (roll < 0.05) b = a; // self loop
    if (roll > 0.95 && lanes.length) b = pick(lanes); // edge to a lane
    const op = r() < 0.08 ? '..' : '->';
    const guard = r() < 0.3 ? `: ${pick(WORDS)}` : '';
    lines.push(`${a} ${op} ${b}${guard}`);
    if (r() < 0.05) lines.push(`${a} ${op} ${b}`); // duplicate
  }
  // A few undeclared (implicit) steps, as typos are.
  if (stepCount && r() < 0.2) lines.push(`${pick(steps)} -> typo${seed}`);
  return lines.join('\n');
}

const finite = (b: Box) => [b.x, b.y, b.w, b.h].every(Number.isFinite);
export const overlap = (a: Box, b: Box) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
const inside = (b: Box, band: Box) => b.x >= band.x - 0.5 && b.y >= band.y - 0.5 && b.x + b.w <= band.x + band.w + 0.5 && b.y + b.h <= band.y + band.h + 0.5;

/** Violations of the layout's invariants, as messages (empty when it's fine). */
export function check(d: Diagram, l: Layout, opts: { forks?: boolean } = {}): string[] {
  const bad: string[] = [];
  const across = d.direction === 'right' || d.direction === 'left';
  if (!Number.isFinite(l.width) || !Number.isFinite(l.height) || l.width <= 0 || l.height <= 0) bad.push(`size ${l.width}x${l.height}`);
  for (const n of d.nodes) {
    const b = l.nodes[n.id];
    if (!b) {
      bad.push(`no box for ${n.id}`);
      continue;
    }
    if (!finite(b) || b.w <= 0 || b.h <= 0) bad.push(`box of ${n.id}: ${JSON.stringify(b)}`);
  }
  for (const [id, b] of Object.entries(l.groups)) if (!finite(b)) bad.push(`group ${id}: ${JSON.stringify(b)}`);
  const header = laneHeader(d).size;
  const lanes = d.groups.filter((g) => !g.parent);
  // A note attached to a step is drawn next to it, in the step's lane (checked in activity-edge); fork bars reach across lanes.
  const attached = (id: string) => d.nodes.find((x) => x.id === id)?.shape === 'note' && d.edges.some((e) => (e.from === id || e.to === id) && e.from !== e.to);
  for (const n of d.nodes) {
    if (n.shape === 'bar' || !n.parent || attached(n.id)) continue;
    const band = l.groups[n.parent];
    if (!band) {
      bad.push(`no band for ${n.parent}`);
      continue;
    }
    const body = across ? { ...band, x: band.x + header, w: band.w - header } : { ...band, y: band.y + header, h: band.h - header };
    if (!inside(l.nodes[n.id], body)) bad.push(`${n.id} outside lane ${n.parent}: ${JSON.stringify(l.nodes[n.id])} vs ${JSON.stringify(body)}`);
  }
  // Steps outside every lane sit in a band before the first lane.
  if (lanes.length) {
    const first = l.groups[lanes[0].id];
    for (const n of d.nodes)
      if (!n.parent && n.shape !== 'bar' && !attached(n.id)) {
        const b = l.nodes[n.id];
        if (across ? b.y + b.h > first.y + 0.5 : b.x + b.w > first.x + 0.5) bad.push(`loose ${n.id} not before the lanes`);
      }
  }
  // Fork bars are checked separately ("keeps fork bars clear of other steps too").
  const ids = d.nodes.filter((n) => l.nodes[n.id] && (opts.forks || n.shape !== 'bar')).map((n) => n.id);
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++) if (overlap(l.nodes[ids[i]], l.nodes[ids[j]])) bad.push(`${ids[i]} overlaps ${ids[j]}`);
  for (const [id, r] of Object.entries(l.edges)) {
    if (r.points.length < 2) bad.push(`${id} has ${r.points.length} points`);
    for (const p of r.points) if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) bad.push(`${id} point ${JSON.stringify(p)}`);
    if (r.label && !finite(r.label)) bad.push(`${id} label ${JSON.stringify(r.label)}`);
    for (let i = 1; i < r.points.length; i++) {
      const a = r.points[i - 1];
      const b = r.points[i];
      if (Math.abs(a.x - b.x) >= 0.6 && Math.abs(a.y - b.y) >= 0.6) bad.push(`${id} segment ${i} diagonal`);
    }
  }
  // Every edge between two steps gets a route; edges to a lane don't.
  const nodeIds = new Set(d.nodes.map((n) => n.id));
  for (const e of d.edges) if (nodeIds.has(e.from) && nodeIds.has(e.to) && !l.edges[e.id]) bad.push(`no route for ${e.id}`);
  return bad;
}

