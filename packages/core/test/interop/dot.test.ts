import { describe, expect, it } from 'vitest';
import { importDot } from '../../src/index.js';
import { edgeIds, fixture, parentOf, parseClean } from './helpers.js';

describe('importDot', () => {
  it('imports a realistic digraph: rankdir, defaults, clusters, chains, subgraph endpoints, ports', () => {
    const { source, warnings } = importDot(fixture('dot/pipeline.dot'));
    const d = parseClean(source);
    expect(d.title).toBe('CI pipeline');
    expect(d.direction).toBe('right');
    expect(d.groups.map((g) => [g.id, g.label, g.parent, g.color])).toEqual([
      ['build', 'Build', null, 'green'],
      ['artifacts', 'Artifacts', 'build', undefined],
      ['deploy', 'Deploy', null, undefined],
    ]);
    expect(parentOf(d, 'image')).toBe('artifacts');
    expect(parentOf(d, 'prod')).toBe('deploy');
    expect(parentOf(d, 'notify')).toBe(null); // a plain { rank=same } subgraph is not a group
    const n = (id: string) => d.nodes.find((x) => x.id === id)!;
    expect(n('checkout').label).toBe('Checkout\nsource');
    expect(n('image').label).toBe('Image\nregistry');
    expect(n('image').shape).toBe('cylinder');
    expect(n('test').shape).toBe('diamond');
    expect(n('compile').shape).toBe('rounded'); // box + rounded style
    expect(n('compile').color).toBe('blue'); // node defaults apply
    expect(n('rec').label).toBe('in | out');
    expect(d.nodes.some((x) => x.id === 'ghost')).toBe(false);
    expect(edgeIds(d)).toEqual(
      ['checkout->compile', 'compile->test', 'test->image', 'test->notify', 'image->staging', 'staging->prod', 'prod->notify', 'prod->audit', 'checkout->audit', 'prod->rec'].sort(),
    );
    const e = (id: string) => d.edges.find((x) => x.id === id)!;
    expect(e('staging->prod')).toMatchObject({ label: 'promote', color: 'red' });
    expect(e('staging->prod').thickness).toBeGreaterThan(e('checkout->compile').thickness);
    expect(e('test->notify').style).toBe('dashed');
    expect(e('checkout->compile').color).toBe('gray');
    expect([e('prod->audit').arrowStart, e('prod->audit').arrowEnd]).toEqual(['circle', 'open']);
    expect([e('checkout->audit').style, e('checkout->audit').arrowEnd]).toEqual(['dotted', 'arrow']); // dir=back flipped
    expect(warnings.join(' ')).toMatch(/Invisible nodes/);
  });

  it('imports undirected graphs', () => {
    const { source } = importDot('graph G { a -- b -- c; b -- d [style=bold] }');
    const d = parseClean(source);
    expect(d.direction).toBe('down');
    expect(d.edges.map((e) => [e.id, e.arrowEnd])).toEqual([
      ['a->b', 'none'],
      ['b->c', 'none'],
      ['b->d', 'none'],
    ]);
    expect(source).toContain('b == d');
  });

  it('handles quoted ids, HTML labels, escapes and graph attributes as statements', () => {
    const { source } = importDot(`strict digraph { rankdir = "BT"; "my node" [label=<Hello <i>world</i>>]; "my node" -> "other" [label="say \\"hi\\""]; 42 -> other }`);
    const d = parseClean(source);
    expect(d.direction).toBe('up');
    expect(d.nodes.find((n) => n.label === 'Hello world')!.id).toBe('my_node');
    expect(d.edges.find((e) => e.from === 'my_node')!.label).toBe('say "hi"');
    expect(d.nodes.find((n) => n.id === 'n42')!.label).toBe('42');
  });

  it('reports parse errors and keeps what it read', () => {
    const r = importDot('digraph { a -> b; c -> }');
    expect(r.warnings[0]).toMatch(/DOT parse error/);
    expect(parseClean(r.source).edges.map((e) => e.id)).toEqual(['a->b']);
    expect(importDot('not dot').warnings[0]).toMatch(/digraph/);
  });
});
