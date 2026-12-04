import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EXAMPLES, exportDrawio, layoutDiagram, parse, parseXml } from '../../src/index.js';
import type { Layout } from '../../src/index.js';
import { findAll } from '../../src/interop/xml.js';
import { FIXTURES, icons } from './helpers.js';

/** Graph exports captured before sequence support: source, layout and the export, per example (and theme). */
const GRAPH_CASES: [string, string | undefined][] = [
  ['web-app', undefined],
  ['aws-serverless', undefined],
  ['flowchart', undefined],
  ['kubernetes', undefined],
  ['web-app', 'dark'],
  ['event-driven', 'sketch'],
];

interface Cell {
  id: string;
  attrs: Record<string, string>;
  style: Record<string, string>;
  geo?: Record<string, string>;
  /** mxPoints by their `as` (sourcePoint, targetPoint, offset), and the waypoints. */
  pt: Record<string, { x: number; y: number }>;
  waypoints: { x: number; y: number }[];
}

/** Cells in document order (draw order). */
function cellsOf(xml: string): Cell[] {
  const doc = parseXml(xml);
  const out: Cell[] = [];
  for (const el of findAll(doc, 'root')[0].children) {
    const cell = el.name === 'UserObject' ? el.children.find((c) => c.name === 'mxCell')! : el;
    const style: Record<string, string> = {};
    for (const part of (cell.attrs.style ?? '').split(';').filter(Boolean)) {
      const i = part.indexOf('=');
      style[i < 0 ? part : part.slice(0, i)] = i < 0 ? '1' : part.slice(i + 1);
    }
    const g = cell.children.find((c) => c.name === 'mxGeometry');
    const pt: Cell['pt'] = {};
    for (const p of g?.children.filter((c) => c.name === 'mxPoint') ?? []) pt[p.attrs.as] = { x: Number(p.attrs.x ?? 0), y: Number(p.attrs.y ?? 0) };
    const arr = g?.children.find((c) => c.name === 'Array');
    const waypoints = arr ? arr.children.map((p) => ({ x: Number(p.attrs.x), y: Number(p.attrs.y) })) : [];
    out.push({ id: el.attrs.id ?? cell.attrs.id, attrs: { ...cell.attrs, ...el.attrs }, style, geo: g?.attrs, pt, waypoints });
  }
  return out;
}

async function exported(src: string, opts: Parameters<typeof exportDrawio>[2] = { icons }) {
  const d = parse(src).diagram;
  expect(d.diagnostics).toEqual([]);
  const layout = await layoutDiagram(d);
  const xml = exportDrawio(d, layout, opts);
  const cells = cellsOf(xml);
  const byId = new Map(cells.map((c) => [c.id, c]));
  return { d, layout, xml, cells, byId };
}

/** Where a page coordinate of the layout lands in the file: exportDrawio shifts by the bounds' origin. */
const shift = (layout: Layout, d: { nodes: { id: string }[] }, byId: Map<string, Cell>) => {
  // A head without a parent group: its cell's geometry is absolute, and the box is the node's.
  const n = d.nodes.find((m) => byId.get(m.id)?.attrs.parent === '1' && byId.get(m.id)?.style.fdShape !== 'person' && byId.get(m.id)?.style.fdShape !== 'icon')!;
  const g = byId.get(n.id)!.geo!;
  return { dx: Number(g.x) - layout.nodes[n.id].x, dy: Number(g.y) - layout.nodes[n.id].y };
};

const MIRRORED = `kind sequence
title "Jobs"
mirror on
autonumber
a: Client
group srv "Servers" {
  b: Server [color: green]
}
a -> b: open [activate]
b -> w: spawn worker [create]
opt "cache miss" [color: red] {
  w -> w: compute
  note left of b: waiting
  note right of w: busy [color: blue]
}
par "notify" {
  b ..> a: progress
} and "log" {
  b -> w: stop [destroy]
}
b ..> a: done & dusted [deactivate]
`;

describe('exportDrawio: graphs', () => {
  it.each(GRAPH_CASES)('exports %s (theme %s) exactly as before sequence support', (name, theme) => {
    const tag = name + (theme ? '.' + theme : '');
    const input = JSON.parse(readFileSync(`${FIXTURES}graph-exports/${tag}.input.json`, 'utf8')) as { source: string; layout: Layout };
    const d = parse(input.source).diagram;
    expect(input.layout.extras).toBeUndefined();
    expect(exportDrawio(d, input.layout, { icons, theme })).toBe(readFileSync(`${FIXTURES}graph-exports/${tag}.drawio`, 'utf8'));
  });
});

describe('exportDrawio: sequence diagrams', () => {
  it('is well-formed, with unique ids and every parent defined before its children', async () => {
    for (const name of ['sequence', 'sequence-checkout']) {
      const { cells } = await exported(EXAMPLES[name].source);
      const seen = new Set<string>();
      for (const c of cells) {
        expect(c.id, name).toBeTruthy();
        expect(seen.has(c.id), `${name}: duplicate id ${c.id}`).toBe(false);
        if (c.id !== '0') expect(seen.has(c.attrs.parent), `${name}: ${c.id}'s parent ${c.attrs.parent}`).toBe(true);
        seen.add(c.id);
      }
    }
  });

  it('draws a dashed lifeline per participant, running down from its head', async () => {
    const { d, layout, byId } = await exported(EXAMPLES['sequence-checkout'].source);
    const { dx, dy } = shift(layout, d, byId);
    for (const n of d.nodes) {
      const life = byId.get(`${n.id}~life`)!;
      expect(life, n.id).toBeDefined();
      expect(life.attrs.edge).toBe('1');
      expect(life.attrs.source).toBeUndefined();
      expect(life.style).toMatchObject({ endArrow: 'none', dashed: '1', strokeColor: '#b4afb0' });
      const line = layout.extras!.lines!.find((l) => l.owner === n.id)!;
      expect(life.pt.sourcePoint).toEqual({ x: line.points[0].x + dx, y: line.points[0].y + dy });
      expect(life.pt.targetPoint.y).toBeGreaterThan(life.pt.sourcePoint.y);
    }
  });

  it('draws messages as free edges along their rows, labelled above the arrow', async () => {
    const { d, layout, byId } = await exported(EXAMPLES['sequence-checkout'].source);
    const { dx, dy } = shift(layout, d, byId);
    for (const e of d.edges) {
      const c = byId.get(e.id)!;
      expect(c, e.id).toBeDefined();
      expect(c.attrs.edge).toBe('1');
      // Not attached to the participants (that would route them head to head).
      expect(c.attrs.source).toBeUndefined();
      expect(c.attrs.target).toBeUndefined();
      expect(c.attrs.parent).toBe('1');
      expect(c.attrs.value).toBe(e.label);
      const pts = layout.edges[e.id].points;
      expect(c.pt.sourcePoint).toEqual({ x: pts[0].x + dx, y: pts[0].y + dy });
      expect(c.pt.targetPoint).toEqual({ x: pts[pts.length - 1].x + dx, y: pts[pts.length - 1].y + dy });
      expect(c.waypoints).toEqual(pts.slice(1, -1).map((p) => ({ x: p.x + dx, y: p.y + dy })));
      expect(c.style.edgeStyle).toBeUndefined();
      if (pts.length === 2) {
        // The label sits at the midpoint plus its offset: centred over the arrow, above it.
        expect(c.pt.offset.y).toBeLessThan(-6);
        const label = layout.edges[e.id].label!;
        expect((pts[0].x + pts[1].x) / 2 + c.pt.offset.x).toBeCloseTo(label.x + label.w / 2, 0);
        expect(c.style).toMatchObject({ align: 'center', verticalAlign: 'middle', labelBackgroundColor: 'none' });
      } else expect(c.style.align).toBe('left');
    }
    // Calls are filled arrows, replies dashed and open.
    expect(byId.get('shopper->api')!.style).toMatchObject({ endArrow: 'block', endFill: '1' });
    expect(byId.get('orders->api')!.style).toMatchObject({ endArrow: 'open', endFill: '0', dashed: '1' });
  });

  it('draws frames as UML fragments with the operator in the tab, guards and dashed dividers', async () => {
    const { layout, byId } = await exported(EXAMPLES['sequence-checkout'].source);
    for (const f of layout.extras!.frames!) {
      const c = byId.get(`${f.id}~frame`)!;
      expect(c.attrs.value).toBe(f.op);
      expect(c.style).toMatchObject({ shape: 'umlFrame', swimlaneFillColor: 'none', pointerEvents: '0' });
      expect(Number(c.style.width)).toBeCloseTo(f.tab.w, 0);
      expect(Number(c.geo!.width)).toBeCloseTo(f.box.w, 0);
      expect(Number(c.geo!.height)).toBeCloseTo(f.box.h, 0);
      expect(byId.get(`${f.id}~guard`)!.attrs.value).toBe(`[${f.label}]`);
    }
    const alt = byId.get('alt1~else1')!;
    expect(alt.attrs.edge).toBe('1');
    expect(alt.style).toMatchObject({ endArrow: 'none', dashed: '1' });
    expect(alt.pt.sourcePoint.y).toBe(alt.pt.targetPoint.y);
    expect(byId.get('alt1~else1~guard')!.attrs.value).toBe('[card declined]');
  });

  it('draws notes, activation bars, number badges and the heads again at the foot', async () => {
    const { d, layout, byId, cells } = await exported(EXAMPLES.sequence.source);
    const note = byId.get('note1~note')!;
    expect(note.style).toMatchObject({ shape: 'note', fillColor: '#ffffe0' });
    expect(note.attrs.value).toContain('back channel');
    const bars = layout.extras!.bars!;
    expect(bars.length).toBeGreaterThan(0);
    for (const b of bars) expect(byId.get(`${b.owner}~${b.id}`)!.geo!.height).toBe(String(Math.round(b.box.h * 10) / 10));
    // autonumber: a badge per message, numbered from 1
    expect(byId.get('user->browser~number')!.attrs.value).toBe('1');
    expect(byId.get('user->browser~number')!.style).toMatchObject({ ellipse: '1' });
    expect(cells.filter((c) => c.id.endsWith('~number'))).toHaveLength(d.edges.length);
    // copies: drawn as the head is, at the copy's box
    expect(layout.extras!.copies!.length).toBe(d.nodes.length);
    for (const c of layout.extras!.copies!) {
      const head = byId.get(c.owner)!;
      const copy = byId.get(c.id)!;
      expect(copy.style).toEqual(head.style);
      expect(copy.attrs.value).toBe(head.attrs.value);
      expect(copy.attrs.parent).toBe(head.attrs.parent);
      expect(Number(copy.geo!.y) - Number(head.geo!.y)).toBeCloseTo(c.box.y - layout.nodes[c.owner].y, 0);
    }
  });

  it('draws in order: boxes, lifelines, bars, frames, messages, notes, heads', async () => {
    const { d, cells } = await exported(EXAMPLES.sequence.source);
    const at = (pred: (c: Cell) => boolean) => cells.map((c, i) => (pred(c) ? i : -1)).filter((i) => i >= 0);
    const edges = new Set(d.edges.map((e) => e.id));
    const heads = new Set(d.nodes.map((n) => n.id));
    const order = [
      at((c) => c.id === 'app'),
      at((c) => c.id.endsWith('~life')),
      at((c) => /~bar\d+$/.test(c.id)),
      at((c) => c.id.endsWith('~frame')),
      at((c) => edges.has(c.id)),
      at((c) => c.id.endsWith('~note')),
      at((c) => heads.has(c.id) || c.id.endsWith('~foot')),
    ];
    for (const group of order) expect(group.length).toBeGreaterThan(0);
    for (let i = 1; i < order.length; i++) expect(Math.max(...order[i - 1])).toBeLessThan(Math.min(...order[i]));
  });

  it('handles created and destroyed participants, colored frames and notes, and mirrored heads in a box', async () => {
    const { d, layout, byId } = await exported(MIRRORED, {});
    expect(byId.get('w~destroy')!.style.shape).toBe('umlDestroy');
    expect(byId.get('w~foot')).toBeUndefined(); // destroyed: no head at the foot
    expect(byId.get('a~foot')).toBeDefined();
    expect(byId.get('b~foot')!.attrs.parent).toBe('srv');
    // a red frame, a blue note, a green participant's bar
    expect(byId.get('opt1~frame')!.style.strokeColor).not.toBe(byId.get('par1~frame')!.style.strokeColor);
    expect(byId.get('note2~note')!.style.fillColor).not.toBe(byId.get('note1~note')!.style.fillColor);
    expect(byId.get('b~bar1')!.style.fillColor).not.toBe('#f5f4f4');
    expect(byId.get('par1~else1~guard')!.attrs.value).toBe('[log]');
    expect(byId.get('b->a#2')!.attrs.value).toBe('done &amp; dusted'); // HTML in the value, as for graph edges
    // The self message: a loop through two waypoints, its text left-aligned beside it.
    const self = byId.get('w->w')!;
    expect(self.waypoints).toHaveLength(2);
    expect(self.style.align).toBe('left');
    expect(d.edges.every((e) => byId.get(e.id)!.attrs.source === undefined)).toBe(true);
    expect(layout.extras!.badges!.length).toBe(d.edges.length);
  });

  it('takes the colors of the dark theme', async () => {
    const { xml, byId } = await exported(EXAMPLES['sequence-checkout'].source, { theme: 'dark' });
    expect(xml).toMatch(/background="#[0-9a-f]{6}"/);
    expect(byId.get('api~life')!.style.strokeColor).toBe('#5c5758');
    expect(byId.get('loop1~frame')!.style.fillColor).toBe('#262324');
    expect(byId.get('api~bar1')!.style.fillColor).toBe('#2a2728');
  });
});
