import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EXAMPLES, exportExcalidraw, layoutDiagram, parse } from '../../src/index.js';
import type { Layout } from '../../src/index.js';
import { FIXTURES, icons } from './helpers.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type El = Record<string, any>;

/** Graph exports captured before sequence support (see drawio-sequence.test.ts); kubernetes with frames on. */
const GRAPH_CASES: [string, string | undefined][] = [
  ['web-app', undefined],
  ['aws-serverless', undefined],
  ['flowchart', undefined],
  ['kubernetes', undefined],
  ['web-app', 'dark'],
  ['event-driven', 'sketch'],
];

const COMMON = ['id', 'type', 'x', 'y', 'width', 'height', 'angle', 'strokeColor', 'backgroundColor', 'fillStyle', 'strokeWidth', 'strokeStyle', 'roughness', 'opacity', 'groupIds', 'frameId', 'roundness', 'seed', 'version', 'versionNonce', 'isDeleted', 'boundElements', 'updated', 'link', 'locked', 'index'];
const BY_TYPE: Record<string, string[]> = {
  text: ['text', 'originalText', 'fontSize', 'fontFamily', 'textAlign', 'verticalAlign', 'containerId', 'lineHeight', 'autoResize'],
  line: ['points', 'lastCommittedPoint', 'startBinding', 'endBinding', 'startArrowhead', 'endArrowhead'],
  arrow: ['points', 'lastCommittedPoint', 'startBinding', 'endBinding', 'startArrowhead', 'endArrowhead', 'elbowed'],
  image: ['fileId', 'status', 'scale'],
  rectangle: [],
  ellipse: [],
  diamond: [],
};

async function scene(src: string, opts: Parameters<typeof exportExcalidraw>[2] = { icons }) {
  const d = parse(src).diagram;
  expect(d.diagnostics).toEqual([]);
  const layout = await layoutDiagram(d);
  const json = JSON.parse(exportExcalidraw(d, layout, opts));
  const els: El[] = json.elements;
  const byId = new Map(els.map((e) => [e.id, e]));
  /** The element of a kind for an id (`uid(kind, id)` is `kind-id-hash`, with unsafe characters as _). */
  const el = (kind: string, id: string) => els.find((e) => e.id.startsWith(`${kind}-${id.replace(/[^A-Za-z0-9_-]/g, '_')}-`));
  return { d, layout, json, els, byId, el };
}

const MIRRORED = `kind sequence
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
b ..> a: done [deactivate]
`;

describe('exportExcalidraw: graphs', () => {
  it.each(GRAPH_CASES)('exports %s (theme %s) exactly as before sequence support', (name, theme) => {
    const tag = name + (theme ? '.' + theme : '');
    const input = JSON.parse(readFileSync(`${FIXTURES}graph-exports/${tag}.input.json`, 'utf8')) as { source: string; layout: Layout };
    const d = parse(input.source).diagram;
    expect(exportExcalidraw(d, input.layout, { icons, theme, frames: name === 'kubernetes' })).toBe(readFileSync(`${FIXTURES}graph-exports/${tag}.excalidraw`, 'utf8'));
  });
});

describe('exportExcalidraw: sequence diagrams', () => {
  it('is a valid scene: every element has the fields Excalidraw needs, unique ids, increasing indexes, live references', async () => {
    for (const src of [EXAMPLES.sequence.source, EXAMPLES['sequence-checkout'].source, MIRRORED]) {
      const { json, els, byId } = await scene(src);
      expect(json.type).toBe('excalidraw');
      expect(byId.size).toBe(els.length);
      for (const e of els) {
        expect(BY_TYPE[e.type], e.type).toBeDefined();
        for (const k of [...COMMON, ...BY_TYPE[e.type]]) expect(e, `${e.id}.${k}`).toHaveProperty(k);
        for (const k of ['x', 'y', 'width', 'height']) expect(Number.isFinite(e[k]), `${e.id}.${k}`).toBe(true);
        if (e.type === 'line' || e.type === 'arrow') {
          expect(e.points.length).toBeGreaterThanOrEqual(2);
          expect(e.points[0]).toEqual([0, 0]);
        }
        if (e.type === 'text' && e.containerId) expect(byId.get(e.containerId)!.boundElements).toContainEqual({ type: 'text', id: e.id });
        for (const b of e.boundElements) expect(byId.has(b.id), `${e.id} -> ${b.id}`).toBe(true);
        if (e.type === 'image') expect(json.files[e.fileId]).toBeDefined();
      }
      const idx = els.map((e) => e.index);
      expect([...idx].sort()).toEqual(idx);
    }
  });

  it('draws a dashed lifeline per participant', async () => {
    const { d, layout, el } = await scene(EXAMPLES['sequence-checkout'].source);
    for (const n of d.nodes) {
      const life = el('life', n.id)!;
      expect(life, n.id).toBeDefined();
      expect(life).toMatchObject({ type: 'line', strokeStyle: 'dashed', strokeColor: '#b4afb0' });
      const line = layout.extras!.lines!.find((l) => l.owner === n.id)!;
      expect(life.points[1]).toEqual([0, line.points[1].y - line.points[0].y]);
    }
  });

  it('draws messages as unbound arrows along their rows, with the text above the arrow', async () => {
    const { d, layout, el, byId } = await scene(EXAMPLES['sequence-checkout'].source);
    for (const e of d.edges) {
      const arrow = el('edge', e.id)!;
      expect(arrow, e.id).toBeDefined();
      expect(arrow.type).toBe('arrow');
      expect(arrow.startBinding).toBeNull();
      expect(arrow.endBinding).toBeNull();
      const pts = layout.edges[e.id].points;
      expect(arrow.points).toEqual(pts.map((p) => [p.x - pts[0].x, p.y - pts[0].y]));
      const label = el('edgelabel', e.id)!;
      expect(label.text).toBe(e.label);
      expect(label.containerId).toBeNull();
      if (pts.length === 2) {
        expect(label.y + label.height).toBeLessThanOrEqual(arrow.y);
        expect(label.textAlign).toBe('center');
      } else {
        expect(label.textAlign).toBe('left');
        expect(label.x).toBeGreaterThan(arrow.x);
      }
    }
    // no participant has an arrow bound to it
    for (const n of d.nodes) expect(byId.get(el('node', n.id)!.id)!.boundElements.filter((b: El) => b.type === 'arrow')).toEqual([]);
    expect(el('edge', 'shopper->api')!.endArrowhead).toBe('triangle');
    expect(el('edge', 'orders->api')).toMatchObject({ endArrowhead: 'arrow', strokeStyle: 'dashed' });
  });

  it('draws frames as a box with a tab holding the operator, guards and dashed dividers, grouped', async () => {
    const { layout, el } = await scene(EXAMPLES['sequence-checkout'].source);
    for (const f of layout.extras!.frames!) {
      const box = el('fragment', f.id)!;
      expect(box).toMatchObject({ type: 'rectangle', width: f.box.w, height: f.box.h, backgroundColor: 'transparent' });
      const tab = el('fragmenttab', f.id)!;
      expect(tab).toMatchObject({ type: 'rectangle', width: f.tab.w, height: f.tab.h, x: box.x, y: box.y });
      expect(el('fragmentop', f.id)!.text).toBe(f.op);
      expect(el('guard', f.id)!.text).toBe(`[${f.label}]`);
      for (const part of [tab, el('fragmentop', f.id)!, el('guard', f.id)!]) expect(part.groupIds).toEqual(box.groupIds);
    }
    const divider = el('divider', 'alt1~1')!;
    expect(divider).toMatchObject({ type: 'line', strokeStyle: 'dashed' });
    expect(divider.points[1][1]).toBe(0);
    expect(el('dividerguard', 'alt1~1')!.text).toBe('[card declined]');
  });

  it('draws notes, activation bars, number badges and the heads again at the foot', async () => {
    const { d, layout, el, els } = await scene(EXAMPLES.sequence.source);
    const note = el('note', 'note1')!;
    expect(note).toMatchObject({ type: 'rectangle', backgroundColor: '#ffffe0' });
    expect(el('notetext', 'note1')!).toMatchObject({ containerId: note.id });
    expect(el('notetext', 'note1')!.text).toContain('back channel');
    for (const b of layout.extras!.bars!) expect(el('bar', `${b.owner}~${b.id}`)).toMatchObject({ type: 'rectangle', width: b.box.w, height: b.box.h });
    expect(el('badge', 'user->browser')!.type).toBe('ellipse');
    expect(el('badgetext', 'user->browser')!.text).toBe('1');
    expect(els.filter((e) => e.id.startsWith('badgetext-'))).toHaveLength(d.edges.length);
    for (const c of layout.extras!.copies!) {
      const head = el('node', c.owner)!;
      const copy = el('node', c.id)!;
      expect(copy, c.id).toBeDefined();
      expect(copy.type).toBe(head.type);
      expect(copy.y - head.y).toBeCloseTo(c.box.y - layout.nodes[c.owner].y, 0);
    }
  });

  it('draws in order: boxes, lifelines, bars, frames, messages, notes, heads', async () => {
    const { els } = await scene(EXAMPLES.sequence.source);
    const at = (re: RegExp) => els.map((e, i) => (re.test(e.id) ? i : -1)).filter((i) => i >= 0);
    const order = [/^group-/, /^life-/, /^bar-/, /^fragment/, /^(edge|edgelabel|badge)-/, /^note/, /^(node|label|head|icon)-/].map(at);
    for (const group of order) expect(group.length).toBeGreaterThan(0);
    for (let i = 1; i < order.length; i++) expect(Math.max(...order[i - 1])).toBeLessThan(Math.min(...order[i]));
  });

  it('handles created and destroyed participants, colors, and mirrored heads; dark theme colors', async () => {
    const { el } = await scene(MIRRORED, {});
    expect(el('destroy', 'w')!.type).toBe('line');
    expect(el('destroy2', 'w')!.groupIds).toEqual(el('destroy', 'w')!.groupIds);
    expect(el('node', 'w~foot')).toBeUndefined();
    expect(el('node', 'a~foot')).toBeDefined();
    expect(el('fragment', 'opt1')!.strokeColor).not.toBe(el('fragment', 'par1')!.strokeColor);
    expect(el('note', 'note2')!.backgroundColor).not.toBe(el('note', 'note1')!.backgroundColor);
    const dark = await scene(EXAMPLES['sequence-checkout'].source, { theme: 'dark' });
    expect(dark.el('life', 'api')!.strokeColor).toBe('#5c5758');
    expect(dark.el('fragmenttab', 'loop1')!.backgroundColor).toBe('#262324');
    expect(dark.json.appState.viewBackgroundColor).not.toBe('#fafafa');
  });
});
