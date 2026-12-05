import { describe, expect, it } from 'vitest';
import {
  EXAMPLES,
  KIND_GUIDES,
  applyEdit,
  applyEdits,
  describe as describeDiagram,
  exportDrawio,
  exportExcalidraw,
  exportMermaid,
  importMermaid,
  laneHeader,
  layoutDiagram,
  parse,
  render,
  toActivity,
  type Box,
  type Layout,
} from '../src/index.js';

const REFUND = EXAMPLES['activity-refund'].source;
const ONBOARDING = EXAMPLES['activity-onboarding'].source;

const inside = (b: Box, band: Box) => b.x >= band.x - 0.5 && b.y >= band.y - 0.5 && b.x + b.w <= band.x + band.w + 0.5 && b.y + b.h <= band.y + band.h + 0.5;
const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const lay = async (src: string) => {
  const { diagram } = parse(src);
  return { diagram, layout: await layoutDiagram(diagram) };
};

/** Every segment of every route is horizontal or vertical. */
function orthogonal(l: Layout) {
  for (const [id, r] of Object.entries(l.edges))
    for (let i = 1; i < r.points.length; i++) {
      const a = r.points[i - 1];
      const b = r.points[i];
      expect(Math.abs(a.x - b.x) < 0.6 || Math.abs(a.y - b.y) < 0.6, `${id} segment ${i}`).toBe(true);
    }
}

/** No route passes through a node other than its own ends. */
function clearOfNodes(d: ReturnType<typeof parse>['diagram'], l: Layout) {
  for (const e of d.edges) {
    const r = l.edges[e.id];
    if (!r) continue;
    for (const n of d.nodes) {
      if (n.id === e.from || n.id === e.to) continue;
      const b = l.nodes[n.id];
      for (let i = 1; i < r.points.length; i++) {
        const a = r.points[i - 1];
        const c = r.points[i];
        const seg = { x: Math.min(a.x, c.x), y: Math.min(a.y, c.y), w: Math.abs(a.x - c.x) || 0.01, h: Math.abs(a.y - c.y) || 0.01 };
        expect(overlap(seg, { x: b.x + 1, y: b.y + 1, w: b.w - 2, h: b.h - 2 }), `${e.id} crosses ${n.id}`).toBe(false);
      }
    }
  }
}

describe('kind activity: parsing', () => {
  it('reads lanes, steps and the activity shapes', () => {
    const { diagram } = parse(REFUND);
    expect(diagram.kind).toBe('activity');
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.groups.map((g) => [g.id, g.label, g.lane])).toEqual([
      ['customer', 'Customer', true],
      ['support', 'Support', true],
      ['finance', 'Finance', true],
    ]);
    const shape = (id: string) => diagram.nodes.find((n) => n.id === id)!.shape;
    expect([shape('start'), shape('done'), shape('ok'), shape('reject'), shape('notified'), shape('request')]).toEqual(['start', 'final', 'diamond', 'send', 'receive', 'rounded']);
    expect(diagram.nodes.find((n) => n.id === 'review')!.parent).toBe('support');
  });

  it('takes aliases for the markers', () => {
    const { diagram } = parse('kind activity\nlane a "A" {\n  s [shape: initial]\n  j [shape: join]\n  b [shape: bar]\n  e [shape: final]\n  x [shape: stop]\n}\ns -> j -> b -> e\nb -> x');
    expect(diagram.nodes.map((n) => n.shape)).toEqual(['start', 'bar', 'bar', 'final', 'final']);
  });

  it('says lane is for activity diagrams', () => {
    const { diagram } = parse('lane a "A" {\n  x\n}');
    expect(diagram.diagnostics[0]).toMatchObject({ severity: 'error', line: 1, message: '"lane" is for activity diagrams' });
    expect(diagram.diagnostics[0].hint).toContain('kind activity');
  });

  it('keeps lane usable as a node id and in labels', () => {
    const { diagram } = parse('lane: Fast lane\nlane -> b\nx: lane');
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.nodes.find((n) => n.id === 'lane')!.label).toBe('Fast lane');
  });

  it('flags nested lanes, groups for lanes, steps outside lanes, typos in edges and edges to lanes', () => {
    const src = `kind activity
group a "A" {
  x: X
  lane b "B" {
    y: Y
  }
}
z: Z
x -> y -> zz
x -> a`;
    const { diagram } = parse(src);
    const msgs = diagram.diagnostics.map((d) => `${d.line} ${d.severity} ${d.message}`);
    expect(msgs).toContain('2 warning Write "lane" for a swimlane in an activity diagram');
    expect(msgs).toContain('4 error Lanes can\'t be nested ("b" is inside "a")');
    expect(msgs).toContain('8 warning Step "z" is outside every lane');
    expect(msgs).toContain('9 warning "zz" is used in an edge but never declared in a lane');
    expect(msgs).toContain('10 warning Edge "x->a" points at lane "a"; it isn\'t drawn');
    for (const d of diagram.diagnostics) expect(d.hint, d.message).toBeTruthy();
    // A typo gets a did-you-mean.
    const typo = parse('kind activity\nlane a "A" {\n  review: Review\n}\nreview -> reviw').diagram.diagnostics[0];
    expect(typo.hint).toBe('Did you mean "review"?');
  });

  it('asks for guards on unlabelled decision branches', () => {
    const { diagram } = parse('kind activity\nlane a "A" {\n  d: OK? [shape: diamond]\n  x\n  y\n}\nd -> x\nd -> y');
    expect(diagram.diagnostics).toHaveLength(1);
    expect(diagram.diagnostics[0]).toMatchObject({ severity: 'warning', message: 'Decision "d" has 2 branches with no guards' });
    expect(diagram.diagnostics[0].hint).toContain('d -> x: yes');
  });

  it('ignores a layout block, with a warning', () => {
    const { diagram } = parse('kind activity\nlane a "A" {\n  x\n}\nlayout {\n  x: 500, 500\n}');
    expect(diagram.positions).toEqual({});
    expect(diagram.diagnostics[0].message).toContain('layout block is ignored');
  });
});

describe('kind activity: layout', () => {
  for (const [name, src] of Object.entries({ refund: REFUND, onboarding: ONBOARDING })) {
    for (const direction of ['right', 'down', 'left', 'up']) {
      it(`${name}, direction ${direction}: lanes are full bands, each step inside its lane, no overlaps, orthogonal routes clear of steps`, async () => {
        const { diagram, layout } = await lay(src.replace('kind activity', `kind activity\ndirection ${direction}`));
        const across = direction === 'right' || direction === 'left';
        const bands = diagram.groups.map((g) => layout.groups[g.id]);
        // Bands are as long as each other, abut, and stack across the flow in source order.
        for (const b of bands) expect(across ? b.w : b.h).toBe(across ? bands[0].w : bands[0].h);
        for (let i = 1; i < bands.length; i++) {
          if (across) expect(bands[i].y).toBeCloseTo(bands[i - 1].y + bands[i - 1].h, 5);
          else expect(bands[i].x).toBeCloseTo(bands[i - 1].x + bands[i - 1].w, 5);
        }
        const header = laneHeader(diagram).size;
        // Fork and join bars reach across the lanes of the steps they connect.
        for (const n of diagram.nodes.filter((x) => x.shape !== 'bar')) {
          const band = layout.groups[n.parent!];
          const body = across ? { ...band, x: band.x + header, w: band.w - header } : { ...band, y: band.y + header, h: band.h - header };
          expect(inside(layout.nodes[n.id], body), `${n.id} in ${n.parent}`).toBe(true);
        }
        const ids = diagram.nodes.map((n) => n.id);
        for (let i = 0; i < ids.length; i++)
          for (let j = i + 1; j < ids.length; j++) expect(overlap(layout.nodes[ids[i]], layout.nodes[ids[j]]), `${ids[i]} / ${ids[j]}`).toBe(false);
        orthogonal(layout);
        clearOfNodes(diagram, layout);
        // The flow goes the right way: start first, the end last.
        const c = (id: string) => (across ? layout.nodes[id].x : layout.nodes[id].y);
        const sign = direction === 'left' || direction === 'up' ? -1 : 1;
        expect(sign * (c('done') - c('start'))).toBeGreaterThan(0);
        for (const e of diagram.edges) expect(layout.edges[e.id]?.points.length, e.id).toBeGreaterThanOrEqual(2);
        expect(layout.width).toBeGreaterThan(0);
      });
    }
  }

  it('lines up a straight hand-off: a chain in one lane is one straight line', async () => {
    const { layout } = await lay(REFUND);
    expect(layout.edges['start->request'].points).toHaveLength(2);
    expect(layout.edges['review->ok'].points).toHaveLength(2);
  });

  it('stretches a fork bar across the steps it splits to', async () => {
    const { layout } = await lay(ONBOARDING);
    const bar = layout.nodes.split;
    expect(bar.w).toBe(8);
    for (const id of ['laptop', 'accounts', 'buddy']) {
      const n = layout.nodes[id];
      expect(n.y + n.h / 2).toBeGreaterThan(bar.y);
      expect(n.y + n.h / 2).toBeLessThan(bar.y + bar.h);
      // straight from the bar
      expect(layout.edges[`split->${id}`].points).toHaveLength(2);
    }
    const down = (await lay(ONBOARDING.replace('kind activity', 'kind activity\ndirection down'))).layout.nodes.split;
    expect(down.h).toBe(8);
    expect(down.w).toBeGreaterThan(64);
  });

  it('puts a note in the layer of the step it annotates', async () => {
    const { layout } = await lay(ONBOARDING);
    const note = layout.nodes.n1;
    const acc = layout.nodes.accounts;
    expect(Math.abs(note.x + note.w / 2 - (acc.x + acc.w / 2))).toBeLessThan(1);
  });

  it('draws steps outside every lane in a band of their own, and a diagram with no lanes', async () => {
    const loose = await lay('kind activity\nlane a "A" {\n  x\n}\ny\ny -> x');
    expect(loose.layout.nodes.y.y + loose.layout.nodes.y.h).toBeLessThanOrEqual(loose.layout.groups.a.y);
    const plain = await lay('kind activity\ns [shape: start]\ns -> a -> b');
    expect(Object.keys(plain.layout.groups)).toEqual([]);
    expect(plain.layout.nodes.a.x).toBeGreaterThan(plain.layout.nodes.s.x);
    const empty = await lay('kind activity');
    expect(empty.layout.nodes).toEqual({});
    const lanesOnly = await lay('kind activity\nlane a "A" {\n}\nlane b "B" {\n}');
    expect(lanesOnly.layout.groups.a.h).toBeGreaterThan(20);
  });

  it('handles self-loops, back edges and same-layer steps', async () => {
    const { diagram, layout } = await lay('kind activity\nlane a "A" {\n  x\n  y\n  z\n}\nx -> y -> z\nz -> x: retry\ny -> y: poll\nx -> z');
    expect(diagram.diagnostics).toEqual([]);
    for (const e of diagram.edges) expect(layout.edges[e.id].points.length).toBeGreaterThanOrEqual(2);
    orthogonal(layout);
    expect(layout.edges['z->x'].label).toBeTruthy();
  });

  it('is deterministic', async () => {
    const a = await lay(REFUND);
    const b = await lay(REFUND);
    expect(JSON.stringify(a.layout)).toBe(JSON.stringify(b.layout));
  });
});

describe('kind activity: rendering', () => {
  it('draws lanes as bands with a header, markers without labels, in every theme', async () => {
    for (const theme of ['default', 'dark', 'mono', 'sketch']) {
      const { svg, diagnostics } = await render(REFUND, { theme });
      expect(diagnostics).toEqual([]);
      expect(svg.match(/data-fd-lane="1"/g)).toHaveLength(3);
      expect(svg).toContain('>Customer</text>');
      // The start dot and end bullseye have no text of their own.
      const start = /<g data-fd-kind="node" data-fd-id="start"[^]*?<\/g>/.exec(svg)![0];
      expect(start).not.toContain('<text');
      expect(start).toContain('<circle');
    }
  });


});

describe('kind activity: describe and edits', () => {
  it('describes steps by lane', () => {
    const text = describeDiagram(parse(REFUND).diagram);
    expect(text).toContain('Kind: activity');
    expect(text).toContain('Steps (9) by lane (3):');
    expect(text).toContain('  lane support "Support"');
    expect(text).toContain('    node ok "Within policy?" (diamond)');
  });

  it('adds, renames and removes lanes, and moves steps between them', () => {
    let src = applyEdit(REFUND, { op: 'add_lane', id: 'legal', label: 'Legal', members: ['reject'] });
    expect(src).toContain('lane legal "Legal" {\n  reject: Send rejection [shape: send]\n}');
    src = applyEdit(src, { op: 'add_node', id: 'audit', label: 'Audit', lane: 'legal' });
    expect(parse(src).diagram.nodes.find((n) => n.id === 'audit')!.parent).toBe('legal');
    src = applyEdit(src, { op: 'update_node', id: 'refund', lane: 'support' });
    expect(parse(src).diagram.nodes.find((n) => n.id === 'refund')!.parent).toBe('support');
    src = applyEdit(src, { op: 'update_lane', id: 'legal', label: 'Legal team', attrs: { color: 'purple' } });
    expect(src).toContain('lane legal "Legal team" [color: purple] {');
    src = applyEdit(src, { op: 'remove_lane', id: 'finance' });
    const d = parse(src).diagram;
    expect(d.groups.map((g) => g.id)).toEqual(['customer', 'support', 'legal']);
    expect(d.nodes.find((n) => n.id === 'done')!.parent).toBeNull();
    // The group ops write lanes in an activity diagram.
    expect(applyEdit(REFUND, { op: 'add_group', id: 'ops', label: 'Ops' })).toContain('lane ops "Ops" {');
    expect(applyEdit(REFUND, { op: 'update_group', id: 'support', label: 'Help desk' })).toContain('lane support "Help desk" {');
  });

  it('refuses what activity diagrams don\'t have, with hints', () => {
    const tries: [Parameters<typeof applyEdit>[1], string, string?][] = [
      [{ op: 'move', id: 'review', x: 1, y: 2 }, 'laid out automatically', 'update_node'],
      [{ op: 'add_group', id: 'sub', parent: 'support' }, "Lanes can't be nested"],
      [{ op: 'update_node', id: 'review', lane: 'support', group: 'finance' }, 'Pass lane or group, not both'],
    ];
    for (const [op, msg, hint] of tries) {
      try {
        applyEdit(REFUND, op);
        expect.unreachable(op.op);
      } catch (e) {
        expect((e as Error).message).toContain(msg);
        expect((e as { hint?: string }).hint).toBeTruthy();
        if (hint) expect((e as { hint?: string }).hint).toContain(hint);
      }
    }
    expect(() => applyEdit('a -> b', { op: 'add_lane', id: 'x' })).toThrow(/for activity diagrams/);
  });

  it('turns a graph into an activity diagram with set kind', () => {
    const src = applyEdits('group a "A" {\n  x\n}', [{ op: 'set', key: 'kind', value: 'activity' }]).source;
    expect(src.startsWith('kind activity\n')).toBe(true);
    // Its group is drawn as a lane; the parser suggests writing lane.
    expect(parse(src).diagram.groups[0].lane).toBe(true);
  });
});

describe('kind activity: interop', () => {
  it('exports a Mermaid flowchart with a subgraph per lane, and activity shapes', () => {
    const mmd = exportMermaid(parse(REFUND).diagram);
    expect(mmd).toContain('flowchart LR');
    expect(mmd).toContain('subgraph customer ["Customer"]');
    expect(mmd).toContain('start@{ shape: sm-circ }');
    expect(mmd).toContain('done@{ shape: fr-circ }');
    expect(mmd).toContain('notified@{ shape: odd, label: "Refund notice" }');
    const fork = exportMermaid(parse(ONBOARDING).diagram);
    expect(fork).toContain('split@{ shape: fork }');
    // and back: the shapes survive
    const back = parse(importMermaid(mmd).source).diagram;
    expect(back.nodes.find((n) => n.id === 'start')!.shape).toBe('start');
    expect(back.nodes.find((n) => n.id === 'done')!.shape).toBe('final');
    expect(back.nodes.find((n) => n.id === 'notified')!.shape).toBe('receive');
    expect(parse(importMermaid(fork).source).diagram.nodes.find((n) => n.id === 'split')!.shape).toBe('bar');
    expect(exportMermaid(parse(REFUND).diagram, { legacyShapes: true })).toContain('start((" "))'.replace('" "', '"start"'));
  });

  it('round-trips through Mermaid back to the same activity diagram with toActivity', () => {
    const a = parse(REFUND).diagram;
    const res = toActivity(importMermaid(exportMermaid(a)));
    const b = parse(res.source).diagram;
    expect(b.kind).toBe('activity');
    expect(b.diagnostics).toEqual([]);
    expect(b.groups.map((g) => [g.id, g.label, g.lane])).toEqual(a.groups.map((g) => [g.id, g.label, true]));
    for (const n of a.nodes) expect(b.nodes.find((x) => x.id === n.id)!.parent, n.id).toBe(n.parent);
    expect(b.edges.map((e) => e.id).sort()).toEqual(a.edges.map((e) => e.id).sort());
  });

  it('turns a flowchart\'s subgraphs into lanes only when asked, unwrapping nested ones and marking start/end', () => {
    const mmd = `flowchart LR
  subgraph cust [Customer]
    s((Start)) --> req[Request]
    subgraph inner [Inner]
      x[X]
    end
  end
  subgraph fin [Finance]
    pay[Pay] --> e((End))
  end
  req --> pay
  x --> pay`;
    const plain = parse(importMermaid(mmd).source).diagram;
    expect(plain.kind).toBe('graph');
    const res = toActivity(importMermaid(mmd));
    const d = parse(res.source).diagram;
    expect(d.kind).toBe('activity');
    expect(d.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    expect(d.groups.map((g) => g.id)).toEqual(['cust', 'fin']);
    expect(d.nodes.find((n) => n.id === 'x')!.parent).toBe('cust');
    expect(d.nodes.find((n) => n.id === 's')!.shape).toBe('start');
    expect(d.nodes.find((n) => n.id === 'e')!.shape).toBe('final');
    expect(res.warnings.join(' ')).toMatch(/unwrapped/);
    expect(toActivity(importMermaid('flowchart LR\n  a --> b')).warnings.join(' ')).toMatch(/no subgraphs/);
    expect(toActivity({ source: '', warnings: ['x'] })).toEqual({ source: '', warnings: ['x'] });
  });

  it('exports draw.io swimlanes and UML markers', async () => {
    const { diagram, layout } = await lay(REFUND);
    const xml = exportDrawio(diagram, layout);
    expect(xml.match(/swimlane;/g)).toHaveLength(3);
    expect(xml).toContain('horizontal=0');
    expect(xml).toMatch(/id="done"[^>]*style="[^"]*shape=endState/);
    expect(xml).toMatch(/id="reject"[^>]*style="[^"]*mxgraph\.sysml\.sendSigAct/);
    const down = await lay(REFUND.replace('kind activity', 'kind activity\ndirection down'));
    expect(exportDrawio(down.diagram, down.layout)).toContain('horizontal=1');
  });

  it('exports Excalidraw bands with a header and solid markers', async () => {
    const { diagram, layout } = await lay(ONBOARDING);
    const scene = JSON.parse(exportExcalidraw(diagram, layout));
    const heads = scene.elements.filter((e: { id: string }) => e.id.startsWith('lanehead-'));
    expect(heads).toHaveLength(3);
    const bar = scene.elements.find((e: { id: string }) => e.id.startsWith('node-split-'));
    expect(bar.type).toBe('rectangle');
    expect(bar.backgroundColor).toBe(bar.strokeColor);
    const labels = scene.elements.filter((e: { type: string; text?: string }) => e.type === 'text').map((e: { text: string }) => e.text);
    expect(labels).toContain('Hiring manager');
  });
});

describe('kind activity: guide', () => {
  it('has a reference with examples that parse cleanly', () => {
    expect(KIND_GUIDES.activity.guide).toContain('lane id "Title"');
    for (const name of KIND_GUIDES.activity.examples) expect(parse(EXAMPLES[name].source).diagram.diagnostics, name).toEqual([]);
  });
});

describe('kind activity: review and dogfood fixes', () => {
  /** Crossings between perpendicular stretches of different edges' routes. */
  const crossings = (l: Layout) => {
    const segs = Object.entries(l.edges).flatMap(([id, r]) => r.points.slice(1).map((p, i) => ({ id, a: r.points[i], b: p })));
    let n = 0;
    for (const s of segs)
      for (const t of segs) {
        if (s.id >= t.id) continue;
        const sh = Math.abs(s.a.y - s.b.y) < 0.5;
        const th = Math.abs(t.a.y - t.b.y) < 0.5;
        if (sh === th) continue;
        const [h, v] = sh ? [s, t] : [t, s];
        const x = v.a.x;
        const y = h.a.y;
        if (x > Math.min(h.a.x, h.b.x) + 1 && x < Math.max(h.a.x, h.b.x) - 1 && y > Math.min(v.a.y, v.b.y) + 1 && y < Math.max(v.a.y, v.b.y) - 1) n++;
      }
    return n;
  };

  it('keeps lane usable as a node id with every arrow in a graph', () => {
    for (const op of ['->', '<-', '<->', '--', '..>', '<..', '<..>', '..', '=>', '<=>', '==']) {
      const { diagram } = parse(`lane ${op} b`);
      expect(diagram.diagnostics, op).toEqual([]);
      expect(diagram.edges, op).toHaveLength(1);
    }
  });

  it('warns about an empty lane', () => {
    const { diagram } = parse('kind activity\nlane a "A" {\n  x\n}\nlane b "B" {}');
    expect(diagram.diagnostics).toHaveLength(1);
    expect(diagram.diagnostics[0]).toMatchObject({ severity: 'warning', line: 5, message: 'Lane "b" has no steps' });
    expect(diagram.diagnostics[0].hint).toBeTruthy();
  });

  it('keeps a fork bar with a size of its own inside its lane', async () => {
    const { diagram, layout } = await lay('kind activity\nlane a "A" {\n  s [shape: start]\n  f [shape: fork, height: 200]\n  x\n  y\n}\nlane b "B" {\n  z\n}\ns -> f -> x & y');
    const f = layout.nodes.f;
    expect(f.h).toBe(200);
    expect(f.y).toBeGreaterThanOrEqual(layout.groups.a.y);
    expect(f.y + f.h).toBeLessThanOrEqual(layout.groups.a.y + layout.groups.a.h);
    expect(diagram.diagnostics).toEqual([]);
  });

  it('routes a loop back around the forward flow instead of across it', async () => {
    const { layout } = await lay('kind activity\nlane dev "Dev" {\n  a: Write code\n  b: Open PR\n}\nlane ci "CI" {\n  c: Run tests\n}\na -> b -> c\nc -> a: fail');
    expect(crossings(layout)).toBe(0);
    expect((await lay(REFUND)).layout).toBeTruthy();
  });

  it('gives each branch of a decision its own corner', async () => {
    // "yes" goes up to a later step and "no" back up to an earlier one: both would leave the top corner.
    const { layout } = await lay(
      'kind activity\nlane c "Customer" {\n  s [shape: start]\n  order: Place order\n  pay: Pay\n}\nlane w "Shop" {\n  check: Validate\n  ok: Valid? [shape: diamond]\n}\ns -> order -> check -> ok\nok -> pay: yes\nok -> order: no',
    );
    const ok = layout.nodes.ok;
    const top = (id: string) => {
      const p = layout.edges[id].points[0];
      return Math.abs(p.y - ok.y) < 1 && Math.abs(p.x - (ok.x + ok.w / 2)) < 1;
    };
    expect(top('ok->pay') && top('ok->order')).toBe(false);
  });

  it('puts a guard next to its decision', async () => {
    const { layout } = await lay(EXAMPLES['activity-refund'].source);
    const ok = layout.nodes.ok;
    for (const id of ['ok->refund', 'ok->details', 'ok->reject']) {
      const lab = layout.edges[id].label!;
      const cx = lab.x + lab.w / 2;
      const cy = lab.y + lab.h / 2;
      // within a label's length of the diamond
      expect(Math.min(Math.abs(cx - ok.x), Math.abs(cx - (ok.x + ok.w)), Math.abs(cy - ok.y), Math.abs(cy - (ok.y + ok.h))), id).toBeLessThan(lab.w + 24);
    }
  });

  it('draws a note next to its step, in the step\'s lane', async () => {
    const { layout } = await lay('kind activity\nlane a "A" {\n  x: Do it\n  n: About x [shape: note]\n}\nlane b "B" {\n  y: Then this\n}\nx -> y\nn .. y');
    const band = layout.groups.b;
    expect(inside(layout.nodes.n, band)).toBe(true);
  });

  it('sizes the gap between layers for a guard by its height when the flow runs down', async () => {
    const long = 'a guard that is long enough to be about fifty chars';
    const right = await lay(`kind activity\nlane a "A" {\n  x\n  d [shape: diamond]\n  y\n}\nx -> d\nd -> y: ${long}`);
    const down = await lay(`kind activity\ndirection down\nlane a "A" {\n  x\n  d [shape: diamond]\n  y\n}\nx -> d\nd -> y: ${long}`);
    const gapRight = right.layout.nodes.y.x - (right.layout.nodes.d.x + right.layout.nodes.d.w);
    const gapDown = down.layout.nodes.y.y - (down.layout.nodes.d.y + down.layout.nodes.d.h);
    expect(gapRight).toBeGreaterThan(180);
    expect(gapDown).toBeLessThan(80);
  });

  it('switches block keywords with set kind', () => {
    const graph = applyEdit(REFUND, { op: 'set', key: 'kind', value: null });
    expect(graph).toContain('group support "Support" {');
    expect(parse(graph).diagram.diagnostics).toEqual([]);
    const back = applyEdit(graph, { op: 'set', key: 'kind', value: 'activity' });
    expect(back).toContain('lane support "Support" {');
    expect(parse(back).diagram.diagnostics).toEqual([]);
  });

  it('opens an inline lane to add a step to it', () => {
    const src = applyEdit('kind activity\nlane a "A" {\n  x\n}\nlane b "B" {}  # empty', { op: 'add_node', id: 'y', lane: 'b' });
    expect(src).toBe('kind activity\nlane a "A" {\n  x\n}\nlane b "B" {  # empty\n  y\n}\n');
  });

  it('reads Mermaid\'s start, stop, fork and odd shapes, and an activity export comes back as one', () => {
    const mmd = 'flowchart LR\n  a@{ shape: sm-circ } --> b@{ shape: fork }\n  b --> c@{ shape: odd, label: "Wait" }\n  c --> z@{ shape: fr-circ }';
    // Imported as an activity diagram they're its markers; in a graph, circles (graphs have no markers).
    const d = parse(importMermaid(mmd, { activity: true }).source).diagram;
    expect(d.kind).toBe('activity');
    expect(d.nodes.map((n) => [n.id, n.shape])).toEqual([
      ['a', 'start'],
      ['b', 'bar'],
      ['c', 'receive'],
      ['z', 'final'],
    ]);
    const g = parse(importMermaid(mmd).source).diagram;
    expect(g.kind).toBe('graph');
    expect(g.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    expect(g.nodes.find((n) => n.id === 'a')!.shape).toBe('circle');
    const back = parse(importMermaid(exportMermaid(parse(REFUND).diagram)).source).diagram;
    expect(back.kind).toBe('activity');
    expect(back.groups.every((g) => g.lane)).toBe(true);
    // A graph export carries no such marker.
    expect(exportMermaid(parse('a -> b').diagram)).not.toContain('diagrammar:');
  });

  it('brings a draw.io export back as an activity diagram, without baking in the markers\' default ink', async () => {
    const { importDrawio } = await import('../src/index.js');
    const { diagram, layout } = await lay(REFUND);
    const res = await importDrawio(exportDrawio(diagram, layout));
    const d = parse(res.source).diagram;
    expect(d.kind).toBe('activity');
    expect(d.groups.map((g) => g.id)).toEqual(['customer', 'support', 'finance']);
    expect(d.nodes.find((n) => n.id === 'start')!.shape).toBe('start');
    expect(d.nodes.find((n) => n.id === 'start')!.fill).toBeUndefined();
    expect(Object.keys(d.positions)).toEqual([]);
  });

  it('marks start/end in an import without breaking the attributes or a trailing comment', () => {
    const res = toActivity({ source: 'lane a "A" {\n  s: Start [fill: red]  # entry\n  x\n}\ns -> x', warnings: [] });
    expect(res.source).toContain('s: Start [fill: red, shape: start]  # entry');
    expect(parse(res.source).diagram.diagnostics).toEqual([]);
    // A step whose label only begins with "Start" stays a step.
    const step = toActivity({ source: 'lane a "A" {\n  start: Start onboarding\n  x\n}\nstart -> x', warnings: [] });
    expect(parse(step.source).diagram.nodes.find((n) => n.id === 'start')!.shape).toBe('rounded');
  });
});

describe('kind activity: second review', () => {
  const pillsOverlap = (l: Layout) => {
    const labels = Object.values(l.edges).map((r) => r.label).filter((b): b is Box => !!b);
    let n = 0;
    for (let i = 0; i < labels.length; i++)
      for (let j = i + 1; j < labels.length; j++) {
        const a = labels[i];
        const b = labels[j];
        if (a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1) n++;
      }
    return n;
  };

  it('keeps guard labels apart in every direction', async () => {
    const src = 'kind activity\nlane s "Support" {\n  s [shape: start]\n  ok [shape: diamond]\n  x\n}\nlane f "Finance" {\n  r\n  q\n}\ns -> ok\nok -> r: yes\nok -> q: partly\nok -> x: no';
    for (const dir of ['right', 'down', 'left', 'up']) {
      const { layout } = await lay(src.replace('kind activity', `kind activity\ndirection ${dir}`));
      expect(pillsOverlap(layout), dir).toBe(0);
    }
  });

  it('lays out a 300-step diagram quickly', async () => {
    const lanes = 6;
    const lines = ['kind activity'];
    for (let l = 0; l < lanes; l++) {
      lines.push(`lane l${l} "Lane ${l}" {`);
      for (let i = l; i < 300; i += lanes) lines.push(`  s${i}: Step ${i}${i % 7 === 0 ? ' [shape: diamond]' : ''}`);
      lines.push('}');
    }
    for (let i = 1; i < 300; i++) lines.push(`s${i - 1} -> s${i}${i % 7 === 1 ? ': yes' : ''}`);
    for (let i = 14; i < 300; i += 14) lines.push(`s${i} -> s${i - 9}: retry`);
    const t = performance.now();
    await lay(lines.join('\n'));
    expect(performance.now() - t).toBeLessThan(1500);
  });

  it('draws a marker filled with a palette color in its strong color', async () => {
    const { svg } = await render('kind activity\nlane a "A" {\n  s [shape: start, fill: blue]\n  x\n}\ns -> x');
    const start = /<g data-fd-kind="node" data-fd-id="s"[^]*?<\/g>/.exec(svg)![0];
    const fill = /<circle[^>]*fill="([^"]+)"/.exec(start)![1];
    expect(fill).not.toBe('#eef3fe');
    expect(parseInt(fill.slice(1, 3), 16)).toBeLessThan(0xa0);
  });

  it('puts a note outside every lane next to its step without an empty band', async () => {
    const { layout } = await lay('kind activity\nn: About x [shape: note]\nlane a "A" {\n  x\n  y\n}\nx -> y\nn .. x');
    expect(layout.groups.a.y).toBeLessThan(20);
    expect(inside(layout.nodes.n, layout.groups.a)).toBe(true);
  });
});

describe('kind activity: third review', () => {
  it('never routes a loop back through a stretched fork bar', async () => {
    const { diagram, layout } = await lay("kind activity\ndirection up\nlane l0 \"Lane 0\" {\n  s0 [shape: start]\n  s2: Step s2\n  s4: Step s4\n  s10: Step s10\n}\nlane l1 \"Lane 1\" {\n  s3: Step s3 [shape: send]\n  s9: Step s9\n}\nlane l2 \"Lane 2\" {\n  s7: Step s7 [shape: diamond]\n  s8: Step s8\n}\nlane l3 \"Lane 3\" {\n  s1: Step s1 [shape: fork]\n  s5: Step s5 [shape: fork]\n  s6: Step s6 [shape: fork]\n}\ns0 -> s1\ns1 -> s2: yes\ns1 -> s3: yes\ns1 -> s4\ns1 -> s5: yes\ns5 -> s6: needs approval\ns2 -> s7: no\ns3 -> s8\ns7 -> s9\ns7 -> s10\ns6 -> s0: back\ns6 -> s10: back\n");
    clearOfNodes(diagram, layout);
  });

  it('does not count a note as a lane\'s step', () => {
    const { diagram } = parse('kind activity\nlane a "A" {\n  x\n}\nlane b "B" {\n  n: About x [shape: note]\n}\nn .. x');
    expect(diagram.diagnostics.map((d) => d.message)).toEqual(['Lane "b" has no steps']);
  });
});


describe('kind activity: shapes shared with state machines', () => {
  it('draws start, final and fork/join bars as the state machine\'s pseudo-states, and keeps send/receive its own', async () => {
    const act = parse('kind activity\nlane a "A" {\n  s [shape: start]\n  f [shape: fork]\n  x [shape: send]\n  e [shape: end]\n}\ns -> f -> x -> e').diagram;
    expect(act.diagnostics).toEqual([]);
    expect(act.nodes.map((n) => n.shape)).toEqual(['start', 'bar', 'send', 'final']);
    const { svg } = await render('kind activity\nlane a "A" {\n  s [shape: start]\n  e [shape: final]\n}\ns -> e');
    expect(svg).toContain('data-fd-shape="start"');
    expect(svg).toContain('data-fd-shape="final"');
    // The same marks in a state machine; its own choice and history aren't an activity diagram's.
    expect(parse('kind state\ns [shape: start]\nb [shape: fork]\ne [shape: final]\ns -> b -> e').diagram.diagnostics).toEqual([]);
    const choice = parse('kind activity\nlane a "A" {\n  c [shape: choice]\n}').diagram.diagnostics.find((d) => d.severity === 'error')!;
    expect(choice.hint).toMatch(/shape of state machines: put "kind state"/);
  });

  it('names the kinds a shape belongs to when it is used elsewhere', () => {
    const graph = parse('a [shape: start]\nb [shape: receive]\nc [shape: history]').diagram.diagnostics;
    expect(graph.map((d) => d.message)).toEqual(['Unknown shape "start"', 'Unknown shape "receive"', 'Unknown shape "history"']);
    expect(graph[0].hint).toMatch(/state machines and activity diagrams: put "kind state" or "kind activity"/);
    expect(graph[1].hint).toMatch(/shape of activity diagrams: put "kind activity"/);
    expect(graph[2].hint).toMatch(/shape of state machines: put "kind state"/);
    const state = parse('kind state\nx [shape: send]').diagram.diagnostics[0];
    expect(state.hint).toMatch(/put "kind activity" on the first line to draw one; in kind state use one of/);
  });

  it('keeps a diagram valid when set kind leaves activity', () => {
    const src = 'kind activity\nlane a "A" {\n  s [shape: start]\n  b [shape: fork]\n  x: Notify [shape: send]\n  e [shape: end]\n}\ns -> b -> x -> e';
    const graph = applyEdit(src, { op: 'set', key: 'kind', value: null });
    expect(parse(graph).diagram.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(graph).toContain('s [shape: circle]');
    expect(graph).toContain('x: Notify [shape: rect]');
    const state = applyEdit(src, { op: 'set', key: 'kind', value: 'state' });
    expect(state).toContain('s [shape: start]');
    expect(state).toContain('x: Notify [shape: rect]');
  });
});
