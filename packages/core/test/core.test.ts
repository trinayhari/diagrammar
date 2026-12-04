import { describe, expect, it } from 'vitest';
import { applyEdit, applyEdits, darkIconVariant, EXAMPLES, parse, render, setNodePositions } from '../src/index.js';

const errors = (src: string) => parse(src).diagram.diagnostics.filter((d) => d.severity === 'error');

describe('parser', () => {
  it('says whether a theme directive set the theme', () => {
    expect(parse('a -> b').diagram).toMatchObject({ theme: 'default' });
    expect(parse('a -> b').diagram.themeSet).toBeUndefined();
    expect(parse('theme default\na -> b').diagram).toMatchObject({ theme: 'default', themeSet: true });
    expect(parse('theme sketch\na').diagram).toMatchObject({ theme: 'sketch', themeSet: true });
    expect(parse('theme neon\na').diagram.themeSet).toBeUndefined();
  });

  it('parses nodes, edges, groups and directives', () => {
    const { diagram } = parse(`title "Shop"
direction down
user: Customer [shape: person]
group be "Backend" [color: blue] {
  api: API
  db: "Orders [primary]" [shape: cylinder]
}
user -> api: HTTPS
api -> db & cache
`);
    expect(diagram.title).toBe('Shop');
    expect(diagram.direction).toBe('down');
    expect(diagram.nodes.map((n) => n.id)).toEqual(['user', 'api', 'db', 'cache']);
    expect(diagram.nodes.find((n) => n.id === 'db')!.label).toBe('Orders [primary]');
    expect(diagram.nodes.find((n) => n.id === 'db')!.parent).toBe('be');
    expect(diagram.nodes.find((n) => n.id === 'cache')!.explicit).toBe(false);
    expect(diagram.edges.map((e) => e.id)).toEqual(['user->api', 'api->db', 'api->cache']);
    expect(diagram.edges[0].label).toBe('HTTPS');
    expect(diagram.diagnostics).toEqual([]);
  });

  it('handles arrow kinds', () => {
    const { diagram } = parse('a <- b\nc <-> d\ne -- f\ng ..> h\ni => j');
    expect(diagram.edges.map((e) => [e.id, e.style, e.arrowStart, e.arrowEnd])).toEqual([
      ['b->a', 'solid', 'none', 'arrow'],
      ['c->d', 'solid', 'arrow', 'arrow'],
      ['e->f', 'solid', 'none', 'none'],
      ['g->h', 'dashed', 'none', 'arrow'],
      ['i->j', 'solid', 'none', 'arrow'],
    ]);
    expect(diagram.edges[4].thickness).toBeGreaterThan(diagram.edges[0].thickness);
  });

  it('chains and numbers repeated edges', () => {
    const { diagram } = parse('a -> b -> c\na -> b: again');
    expect(diagram.edges.map((e) => e.id)).toEqual(['a->b', 'b->c', 'a->b#2']);
  });

  it('keeps hyphenated ids apart from arrows', () => {
    const { diagram } = parse('api-gw->order-svc\nx--y');
    expect(diagram.edges.map((e) => e.id)).toEqual(['api-gw->order-svc', 'x->y']);
  });

  it('allows icons with colons in attribute values', () => {
    const { diagram } = parse('fn: Lambda [icon: logos:aws-lambda]');
    expect(diagram.nodes[0].icon).toBe('logos:aws-lambda');
    expect(diagram.nodes[0].shape).toBe('icon');
  });

  it('reports helpful errors with line numbers', () => {
    const e = errors('a: A\ngroup g {\n  b: B [shape: blob]\n');
    expect(e.map((x) => x.line)).toEqual([2, 3]);
    expect(e[1].message).toContain('Unknown shape');
    expect(e[1].hint).toContain('cylinder');
    expect(parse('a: A { shape: x }').diagram.diagnostics[0].hint).toContain('Use square brackets for attributes');
    expect(errors('a: A\na: B')[0].message).toContain('Duplicate');
  });

  it('reads the layout block', () => {
    const { diagram } = parse('a\nb\nlayout {\n  a: 10, 20\n  b: -5 7.5\n}');
    expect(diagram.positions).toEqual({ a: { x: 10, y: 20 }, b: { x: -5, y: 7.5 } });
  });

  it('parses every bundled example cleanly', () => {
    for (const [name, ex] of Object.entries(EXAMPLES)) expect(errors(ex.source), name).toEqual([]);
  });
});

describe('edits', () => {
  const base = `title "T"

# services
api: API
db: DB [shape: cylinder]

api -> db: SQL
`;

  it('adds a node after the other declarations, keeping comments', () => {
    const out = applyEdit(base, { op: 'add_node', id: 'cache', label: 'Redis', attrs: { shape: 'cylinder' } });
    expect(out).toContain('db: DB [shape: cylinder]\ncache: Redis [shape: cylinder]\n');
    expect(out).toContain('# services');
  });

  it('adds an edge and validates endpoints', () => {
    const out = applyEdit(base, { op: 'add_edge', from: 'db', to: 'api', label: 'rows', arrow: '..>' });
    expect(out).toContain('api -> db: SQL\ndb ..> api: rows');
    expect(() => applyEdit(base, { op: 'add_edge', from: 'api', to: 'nope' })).toThrow(/No node or group "nope"/);
  });

  it('updates node attributes and labels', () => {
    const out = applyEdit(base, { op: 'update_node', id: 'db', label: 'Postgres', attrs: { color: 'green', shape: null } });
    expect(out).toContain('db: Postgres [color: green]');
  });

  it('declares implicit nodes when updating them', () => {
    const out = applyEdit('a -> b', { op: 'update_node', id: 'b', label: 'Bee' });
    expect(parse(out).diagram.nodes.find((n) => n.id === 'b')!.label).toBe('Bee');
  });

  it('removes nodes with their edges, splitting chains', () => {
    const out = applyEdit('a -> b -> c\nc -> a\nlayout {\n  b: 1, 2\n}\n', { op: 'remove_node', id: 'b' });
    const d = parse(out).diagram;
    expect(d.nodes.map((n) => n.id).sort()).toEqual(['a', 'c']);
    expect(d.edges.map((e) => e.id)).toEqual(['c->a']);
    expect(d.positions).toEqual({});
  });

  it('removes one edge out of a fan-out', () => {
    const out = applyEdit('a -> b & c', { op: 'remove_edge', id: 'a->c' });
    expect(parse(out).diagram.edges.map((e) => e.id)).toEqual(['a->b']);
  });

  it('renames a node everywhere', () => {
    const out = applyEdit('a: Alpha\na -> b\nb -> a\nlayout {\n  a: 1, 1\n}', { op: 'rename_node', id: 'a', newId: 'alpha' });
    const d = parse(out).diagram;
    expect(d.edges.map((e) => e.id)).toEqual(['alpha->b', 'b->alpha']);
    expect(d.positions.alpha).toEqual({ x: 1, y: 1 });
    expect(d.nodes.find((n) => n.id === 'alpha')!.label).toBe('Alpha');
  });

  it('groups existing nodes and moves nodes between groups', () => {
    let out = applyEdit(base, { op: 'add_group', id: 'be', label: 'Backend', members: ['api', 'db'] });
    let d = parse(out).diagram;
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes.every((n) => n.parent === 'be')).toBe(true);
    out = applyEdit(out, { op: 'update_node', id: 'db', group: null });
    d = parse(out).diagram;
    expect(d.nodes.find((n) => n.id === 'db')!.parent).toBe(null);
    out = applyEdit(out, { op: 'remove_group', id: 'be' });
    d = parse(out).diagram;
    expect(d.groups).toEqual([]);
    expect(d.nodes.map((n) => n.id).sort()).toEqual(['api', 'db']);
  });

  it('removes a group with its members', () => {
    const out = applyEdit('group g {\n  a\n  b\n}\nc -> a\nc -> g', { op: 'remove_group', id: 'g', keepMembers: false });
    const d = parse(out).diagram;
    expect(d.nodes.map((n) => n.id)).toEqual(['c']);
    expect(d.edges).toEqual([]);
  });

  it('sets directives', () => {
    let out = applyEdit(base, { op: 'set', key: 'direction', value: 'down' });
    expect(out.startsWith('title "T"\ndirection down\n')).toBe(true);
    out = applyEdit(out, { op: 'set', key: 'title', value: 'New' });
    expect(parse(out).diagram.title).toBe('New');
  });

  it('pins and unpins positions', () => {
    let out = setNodePositions(base, { api: { x: 10.4, y: 20.6 } });
    expect(out).toContain('layout {\n  api: 10, 21\n}');
    out = applyEdit(out, { op: 'move', id: 'db', x: 100, y: 0 });
    expect(parse(out).diagram.positions).toEqual({ api: { x: 10, y: 21 }, db: { x: 100, y: 0 } });
    out = applyEdit(out, { op: 'unpin', ids: ['api'] });
    expect(Object.keys(parse(out).diagram.positions)).toEqual(['db']);
    out = applyEdit(out, { op: 'unpin' });
    expect(out).not.toContain('layout');
  });

  it('applies a batch and reports the failing op', () => {
    expect(() =>
      applyEdits(base, [
        { op: 'add_node', id: 'x' },
        { op: 'remove_node', id: 'zzz' },
      ]),
    ).toThrow(/Operation 2 \(remove_node\): No node "zzz"/);
  });
});

describe('render', () => {
  it('renders every example to SVG with data ids', async () => {
    for (const ex of Object.values(EXAMPLES)) {
      const r = await render(ex.source);
      expect(r.svg.startsWith('<svg')).toBe(true);
      for (const n of r.diagram.nodes) expect(r.svg).toContain(`data-fd-id="${n.id}"`);
    }
  });

  it('respects pinned positions', async () => {
    const r = await render('a -> b\nlayout {\n  b: 500, 400\n}');
    expect(r.layout.nodes.b.x).toBe(500);
    expect(r.layout.nodes.b.y).toBe(400);
  });

  it('lays out edges into groups', async () => {
    const r = await render('u -> g\ngroup g {\n  a -> b\n}');
    expect(r.layout.edges['u->g'].points.length).toBeGreaterThanOrEqual(2);
    expect(r.layout.groups.g.w).toBeGreaterThan(0);
  });

  it('warns about unknown icons', async () => {
    const r = await render('x: X [icon: nope:thing]', { icons: () => undefined });
    expect(r.diagnostics[0].message).toContain('Unknown icon');
  });

  it("draws AWS's dark-background variants in dark themes", async () => {
    const icons = (name: string) =>
      ({
        'aws:user': { body: '<path d="light"/>', width: 48, height: 48 },
        'aws:user-dark': { body: '<path d="dark"/>', width: 48, height: 48 },
        'aws:lambda': { body: '<path d="lambda"/>', width: 48, height: 48 },
        'aws:group-vpc': { body: '<path d="vpc"/>', width: 32, height: 32 },
        'aws:group-vpc-dark': { body: '<path d="vpc-dark"/>', width: 32, height: 32 },
      })[name];
    const src = 'u: User [icon: aws:user]\nf: Fn [icon: aws:lambda]\nb: Box [icon: aws:user]\ngroup v "VPC" [icon: aws:group-vpc] {\n  x\n}\n';
    const light = await render(src, { icons });
    expect(light.svg).toContain('d="light"');
    expect(light.svg).not.toContain('d="dark"');
    expect(light.svg).toContain('d="vpc"');
    const dark = await render(src, { icons, theme: 'dark' });
    expect(dark.svg).not.toContain('d="light"');
    expect(dark.svg.match(/d="dark"/g)).toHaveLength(2); // the icon node and the inline icon
    expect(dark.svg).toContain('d="vpc-dark"');
    expect(dark.svg).toContain('d="lambda"'); // no variant: the icon itself
    expect(dark.diagnostics).toEqual([]);
    expect(darkIconVariant('aws:user')).toBe('aws:user-dark');
    expect(darkIconVariant('logos:aws-lambda')).toBe('logos:aws-lambda-dark');
    expect(darkIconVariant('aws:user-dark')).toBeUndefined();
    expect(darkIconVariant('lucide:user')).toBeUndefined();
  });

  it('escapes labels', async () => {
    const r = await render('a: "<script>&"');
    expect(r.svg).not.toContain('<script>');
    expect(r.svg).toContain('&lt;script&gt;&amp;');
  });
});

describe('docs', () => {
  it('docs/SYNTAX.md matches the guide served to agents', async () => {
    const { readFileSync } = await import('node:fs');
    const { SYNTAX_GUIDE } = await import('../src/guide.js');
    expect(readFileSync(new URL('../../../docs/SYNTAX.md', import.meta.url), 'utf8')).toBe(SYNTAX_GUIDE);
  });

  it('docs/kinds/<kind>.md matches each kind\'s reference', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { KIND_GUIDES } = await import('../src/guide.js');
    for (const [kind, { guide }] of Object.entries(KIND_GUIDES))
      expect(readFileSync(new URL(`../../../docs/kinds/${kind}.md`, import.meta.url), 'utf8'), `docs/kinds/${kind}.md: run pnpm --filter @diagrammar/core gen-docs`).toBe(guide);
    expect(readdirSync(new URL('../../../docs/kinds/', import.meta.url)).sort()).toEqual(Object.keys(KIND_GUIDES).map((k) => `${k}.md`).sort());
  });
});

describe('layout quality', () => {
  it('keeps the written flow order when there are loops', async () => {
    const { backEdges, parse: p, layoutDiagram } = await import('../src/index.js');
    const d = p('direction down\nstart -> ci -> ok\nok -> fix: no\nfix -> ci: retry\nok -> done').diagram;
    expect([...backEdges(d)]).toEqual(['fix->ci']);
    const l = await layoutDiagram(d);
    expect(l.nodes.start.y).toBeLessThan(l.nodes.ci.y);
    expect(l.nodes.ci.y).toBeLessThan(l.nodes.ok.y);
    // the reversed edge still runs from fix to ci
    const pts = l.edges['fix->ci'].points;
    expect(pts[0].y).toBeGreaterThan(pts[pts.length - 1].y);
  });

  it('puts edge labels on the line', async () => {
    const r = await render('a -> b: hello');
    const lab = r.layout.edges['a->b'].label!;
    const pts = r.layout.edges['a->b'].points;
    expect(Math.abs(lab.y + lab.h / 2 - pts[0].y)).toBeLessThan(1);
  });
});

describe('layout around loops and labels', () => {
  const near = (p: { x: number; y: number }, b: { x: number; y: number; w: number; h: number }) =>
    p.x >= b.x - 2 && p.x <= b.x + b.w + 2 && p.y >= b.y - 2 && p.y <= b.y + b.h + 2;
  const overlap = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const pipeline = `direction down
group build "Build" {
  checkout -> compile -> unit
}
group deploy "Deploy" {
  stage: Staging
  smoke: Smoke tests [shape: diamond]
  prod: Production
}
unit -> stage -> smoke
smoke -> prod: pass
smoke -> compile: fail, rebuild
prod -> checkout: next release
compile -> compile: incremental`;

  it('finds loops that close through groups, keeping the written order of groups', async () => {
    const { backEdges, parse: p, layoutDiagram } = await import('../src/index.js');
    const d = p(pipeline).diagram;
    // The build nodes are only created by edges (after the declared deploy nodes), yet the flow starts there.
    // ELK sees build -> deploy and deploy -> build at the top level: the edges back up are the ones to reverse.
    expect([...backEdges(d)].sort()).toEqual(['prod->checkout', 'smoke->compile']);
    const l = await layoutDiagram(d);
    expect(l.groups.build.y + l.groups.build.h).toBeLessThan(l.groups.deploy.y);
  });

  it('lifts edges to and from groups, and ignores self loops and edges to a group of its own member', async () => {
    const { backEdges, parse: p } = await import('../src/index.js');
    expect([...backEdges(p('users -> be\ngroup be "B" {\n  api -> db\n}\ndb -> users\napi -> api').diagram)]).toEqual(['db->users']);
    expect([...backEdges(p('group g "G" {\n  a -> b\n}\ng -> a\nb -> g').diagram)]).toEqual([]);
  });

  it('keeps every edge running from its source to its target, in every direction', async () => {
    for (const dir of ['down', 'up', 'left', 'right']) {
      const src = `direction ${dir}\n${pipeline}\nclient <-> unit: ws\nprod <- smoke: back`;
      const r = await render(src);
      for (const e of r.diagram.edges) {
        if (e.from === e.to) continue;
        const pts = r.layout.edges[e.id].points;
        const box = (id: string) => r.layout.nodes[id] ?? r.layout.groups[id];
        expect(near(pts[0], box(e.from)), `${dir} ${e.id} starts at ${e.from}`).toBe(true);
        expect(near(pts[pts.length - 1], box(e.to)), `${dir} ${e.id} ends at ${e.to}`).toBe(true);
      }
    }
  });

  it('keeps labels off nodes and each other', async () => {
    const src = `direction up
group svc "Service with a fairly long name" {
  front: Frontend with a really long label that wraps onto several lines
  back: Backend
}
user -> front: clicks the big shiny button to start the checkout process
front -> back: POST /api/v1/checkout/sessions with cart payload
back -> front: 201 Created with session id and redirect url
back -> user: sends a confirmation email after a while`;
    for (const s of [src, pipeline, EXAMPLES.flowchart.source]) {
      const r = await render(s);
      const labels = Object.values(r.layout.edges).flatMap((e) => (e.label ? [e.label] : []));
      expect(labels.length).toBeGreaterThan(0);
      for (const [i, l] of labels.entries()) {
        for (const n of Object.values(r.layout.nodes)) expect(overlap(l, n)).toBe(false);
        for (const o of labels.slice(i + 1)) expect(overlap(l, o)).toBe(false);
      }
    }
  });

  it('centers labels of pinned edges on their straight line', async () => {
    const r = await render('a -> b: hello\nlayout {\n  b: 400, 300\n}');
    const { points, label } = r.layout.edges['a->b'];
    const mid = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
    expect(Math.abs(label!.x + label!.w / 2 - mid.x)).toBeLessThan(1);
    expect(Math.abs(label!.y + label!.h / 2 - mid.y)).toBeLessThan(1);
  });

  it('lays out a 300-node graph in seconds', async () => {
    let seed = 7;
    const rnd = (n: number) => Math.floor((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31 * n);
    const lines = ['direction down'];
    for (let i = 0; i < 450; i++) lines.push(`n${rnd(300)} -> n${rnd(300)}${i % 3 ? '' : ': label'}`);
    const t = Date.now();
    const r = await render(lines.join('\n'));
    expect(Object.keys(r.layout.nodes).length).toBeGreaterThan(250);
    expect(Date.now() - t).toBeLessThan(20000);
  }, 60000);
});

describe('edge endpoints', () => {
  const icons = () => ({ body: '<rect width="24" height="24"/>', width: 24, height: 24 });
  it('arrows touch a diamond instead of its bounding box', async () => {
    const r = await render('direction down\na -> d\nd: Ok? [shape: diamond]', { icons });
    const pts = r.layout.edges['a->d'].points;
    const end = pts[pts.length - 1];
    const b = r.layout.nodes.d;
    // on the diamond's outline: |dx|/(w/2) + |dy|/(h/2) == 1
    const k = Math.abs(end.x - (b.x + b.w / 2)) / (b.w / 2) + Math.abs(end.y - (b.y + b.h / 2)) / (b.h / 2);
    expect(k).toBeGreaterThan(0.95);
    expect(k).toBeLessThan(1.05);
  });

  it('side arrows attach to the icon, not the gap beside its label', async () => {
    const r = await render('a: A [icon: x:y]\nb: Bee with a long label [icon: x:y]\na -> b', { icons });
    const pts = r.layout.edges['a->b'].points;
    const end = pts[pts.length - 1];
    const b = r.layout.nodes.b;
    expect(end.y).toBeLessThanOrEqual(b.y + 48);
    expect(end.x).toBeGreaterThan(b.x + b.w / 2 - 26);
  });

  it('shaped nodes leave room for an inline icon', async () => {
    const { nodeGeometry, parse: p } = await import('../src/index.js');
    const [plain, withIcon] = p('a: Pull request opened [shape: stadium]\nb: Pull request opened [shape: stadium, icon: x:y]').diagram.nodes;
    expect(nodeGeometry(withIcon).w - nodeGeometry(plain).w).toBeGreaterThanOrEqual(26);
  });

  const SHAPES = 'rect rounded circle ellipse diamond cylinder person cloud hexagon document queue note parallelogram stadium text icon'.split(' ');
  /** Ends of every edge that are more than half a pixel off the outline drawn for their node. */
  const offOutline = async (src: string) => {
    const { nodeGeometry, textWidth } = await import('../src/index.js');
    const { nodeOutline, distanceToOutline } = await import('../src/outline.js');
    const r = await render(src, { icons });
    const off: string[] = [];
    for (const e of r.diagram.edges) {
      const pts = r.layout.edges[e.id].points;
      for (const [id, p] of [[e.to, pts[pts.length - 1]], [e.from, pts[0]]] as const) {
        const n = r.diagram.nodes.find((x) => x.id === id);
        const b = r.layout.nodes[id];
        if (!n || !b) continue;
        const geo = nodeGeometry(n);
        const lw = Math.max(0, ...geo.lines.map((l) => textWidth(l, geo.fontSize)), ...geo.sub.map((l) => textWidth(l, 11)));
        const dist = distanceToOutline(nodeOutline(n, b.w, b.h, lw), { x: p.x - b.x, y: p.y - b.y });
        if (dist > 0.5) off.push(`${e.id} at ${id} (${n.shape}): ${dist.toFixed(1)}px`);
      }
    }
    return { r, off };
  };

  it('every shape, from every side and direction, self loops included, ends on its outline', async () => {
    for (const dir of ['right', 'down', 'left', 'up']) {
      let src = `direction ${dir}\n`;
      for (const sh of SHAPES)
        src += `s_${sh}: ${sh} [shape: ${sh}${sh === 'icon' ? ', icon: x:y' : ''}]\n${sh}1 -> s_${sh}\n${sh}2 -> s_${sh}\n${sh}3 -> s_${sh}\ns_${sh} -> ${sh}4\ns_${sh} -> ${sh}5\ns_${sh} -> s_${sh}\n${sh}5 -> s_${sh}\n`;
      expect((await offOutline(src)).off, dir).toEqual([]);
    }
  }, 30000);

  it('matches the drawn curves, not an approximation of them', async () => {
    const { nodeOutline, rayToOutline } = await import('../src/outline.js');
    const node = (shape: string) => parse(`a [shape: ${shape}]`).diagram.nodes[0];
    const hit = (shape: string, w: number, h: number, p: { x: number; y: number }, u: { x: number; y: number }) =>
      rayToOutline(nodeOutline(node(shape), w, h, 0), p, u, 1000)!;
    // A parallelogram's left side is slanted (skew 16): at mid height it is 8 in.
    expect(hit('parallelogram', 100, 44, { x: 0, y: 22 }, { x: 1, y: 0 })).toBeCloseTo(8, 1);
    // A document's wavy bottom crosses its 5 px baseline in the middle and dips below it near the corners.
    expect(hit('document', 96, 52, { x: 48, y: 52 }, { x: 0, y: -1 })).toBeCloseTo(5, 1);
    expect(hit('document', 96, 52, { x: 86, y: 52 }, { x: 0, y: -1 })).toBeLessThan(5);
    // A cloud dips between its two top bumps, at a quarter of its height.
    expect(hit('cloud', 110, 64, { x: 55, y: 0 }, { x: 0, y: 1 })).toBeCloseTo(16, 0);
    // A cylinder's top is an arc: off center, the outline starts lower.
    expect(hit('cylinder', 88, 64, { x: 10, y: 0 }, { x: 0, y: 1 })).toBeGreaterThan(3);
  });

  it('straight lines between icons, and from shapes to icons, meet both figures', async () => {
    for (const dir of ['right', 'down']) {
      const src = `direction ${dir}\na: Lambda [icon: x:y]\nb: A much longer label under the icon\nwith two lines [icon: x:y]\nd: Ok? [shape: diamond]\nc: C [shape: circle]\np: User [shape: person]\na -> b\nd -> b\nc -> a\np -> a\nb -> p`;
      const { r, off } = await offOutline(src);
      expect(off, dir).toEqual([]);
      for (const e of r.diagram.edges)
        for (const [id, pt] of [[e.to, r.layout.edges[e.id].points.at(-1)!], [e.from, r.layout.edges[e.id].points[0]]] as const) {
          const n = r.diagram.nodes.find((x) => x.id === id)!;
          const b = r.layout.nodes[id];
          // Lines from the side end on the figure, never in the empty space beside the label.
          if (dir === 'right' && (n.shape === 'icon' || n.shape === 'person')) expect(pt.y - b.y, `${e.id} at ${id}`).toBeLessThanOrEqual(48);
        }
    }
  });

  it("lines from the side meet a person's body or head, not the gap at the neck", async () => {
    const src = 'p: Somebody with a long name [shape: person]\na -> p\nb -> p\nc -> p\nd -> p';
    const { r, off } = await offOutline(src);
    expect(off).toEqual([]);
    for (const id of ['a->p', 'b->p', 'c->p', 'd->p']) {
      const y = r.layout.edges[id].points.at(-1)!.y - r.layout.nodes.p.y;
      expect(y <= 20 || (y >= 29 && y <= 40), `${id} at y=${y}`).toBe(true);
    }
  });

  it('moves a label with the segment it sits on', async () => {
    const r = await render('a: A\nb: Bee with a much longer label [icon: x:y]\na -> b: calls', { icons });
    const route = r.layout.edges['a->b'];
    const lab = route.label!;
    const y = route.points.at(-1)!.y;
    expect(y - r.layout.nodes.b.y).toBeLessThanOrEqual(48);
    expect(Math.abs(lab.y + lab.h / 2 - y)).toBeLessThan(1);
  });

  it('pinned nodes re-route onto drawn outlines too', async () => {
    const src = 'a: Lambda with a label\nthat wraps on lines [icon: x:y]\nd: Decide [shape: diamond]\nc: Cloud [shape: cloud]\np: Person [shape: person]\nd -> a\na -> c\nc -> p\np -> d\na -> a\nlayout {\n  a: 300, 200\n  d: 40, 40\n  c: 560, 300\n  p: 20, 260\n}';
    const { r, off } = await offOutline(src);
    expect(off).toEqual([]);
    // The line from the diamond aims at the icon, not at the middle of its label.
    expect(r.layout.edges['d->a'].points.at(-1)!.y - r.layout.nodes.a.y).toBeLessThanOrEqual(48);
  });
});

describe('text metrics', () => {
  it("are Geist's, including common non-ASCII characters", async () => {
    const { textWidth } = await import('../src/index.js');
    // Advance widths read from the bundled Geist-Medium.ttf, in 1/1000 em.
    expect(textWidth('API Gateway', 1000)).toBe(689 + 657 + 280 + 243 + 713 + 565 + 410 + 576 + 829 + 565 + 553);
    expect(textWidth('→', 1000)).toBe(798);
    expect(textWidth('—', 1000)).toBe(908);
    expect(textWidth('é', 1000)).toBe(textWidth('e', 1000));
    expect(textWidth('Zürich', 1000)).toBe(textWidth('Zurich', 1000));
  });
});

describe('trailing comments', () => {
  it('ends a line at " # " or " // " outside quotes', () => {
    const { diagram } = parse('a: A [shape: person]  # the user\nb: Issue #42 // note\nc: "x # y"\nd: C# service\ne: E [link: https://x.dev/a]\na -> b: calls # sync');
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.nodes.map((n) => n.label)).toEqual(['A', 'Issue #42', 'x # y', 'C# service', 'E']);
    expect(diagram.nodes[0].shape).toBe('person');
    expect(diagram.nodes[4].link).toBe('https://x.dev/a');
    expect(diagram.edges[0].label).toBe('calls');
  });
});
