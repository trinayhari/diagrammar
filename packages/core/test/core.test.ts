import { describe, expect, it } from 'vitest';
import { applyEdit, applyEdits, EXAMPLES, parse, render, setNodePositions } from '../src/index.js';

const errors = (src: string) => parse(src).diagram.diagnostics.filter((d) => d.severity === 'error');

describe('parser', () => {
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
    expect(errors('a: A { shape: x }')[0].hint).toContain('square brackets');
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
