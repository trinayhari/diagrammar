import { parse } from '@diagrammar/core';
import { describe, expect, it } from 'vitest';
import { IconCache, LayoutEngine, changedIds, displayTheme, dragLayout, layoutSignature, parseCached, svgFor, viewDiagnostics } from '../src/lib/engine';

const src = 'a: A\nb: B [color: red]\na -> b\n';

describe('LayoutEngine', () => {
  it('ignores colors and pins in the layout signature', () => {
    const s1 = layoutSignature(parse(src).diagram);
    expect(layoutSignature(parse(src.replace('red', 'blue')).diagram)).toBe(s1);
    expect(layoutSignature(parse(src + 'layout {\n  a: 5, 5\n}\n').diagram)).toBe(s1);
    expect(layoutSignature(parse(src.replace('B', 'Bee')).diagram)).not.toBe(s1);
  });
  it('re-uses the ELK result for position-only edits (sync, no ELK)', async () => {
    const eng = new LayoutEngine(false);
    const v = await eng.view(src);
    expect(eng.viewSync(src + 'layout {\n  a: 500, 400\n}\n')!.layout.nodes.a).toMatchObject({ x: 500, y: 400 });
    expect(eng.viewSync(src + 'c\n')).toBeNull();
    // pins don't leak into the cached base
    expect(v.base.nodes.a.x).not.toBe(500);
  });
  it('re-routes edges for an in-progress drag without touching the view', async () => {
    const v = await new LayoutEngine(false).view(src);
    const before = JSON.stringify(v.layout.edges['a->b']);
    const l = dragLayout(v, { b: { x: 400, y: 300 } });
    expect(l.nodes.b).toMatchObject({ x: 400, y: 300 });
    expect(JSON.stringify(l.edges['a->b'])).not.toBe(before);
    expect(JSON.stringify(v.layout.edges['a->b'])).toBe(before);
  });
});

describe('IconCache', () => {
  it("asks for a group kind's corner icon too", () => {
    const icons = new IconCache(async () => ({}));
    const d = parse('group aws "AWS" [kind: aws-cloud] {\n  group v "VPC" [kind: vpc] {\n    a\n  }\n}\n').diagram;
    const names = icons.needed(d);
    expect(names.length).toBe(2);
    expect(names.every((n) => n.startsWith('aws:'))).toBe(true);
  });
  it('loads each icon once and reports unknown icons as diagnostics', async () => {
    let calls = 0;
    const icons = new IconCache(async (names) => {
      calls++;
      return Object.fromEntries(names.map((n) => [n, n === 'lucide:db' ? { body: '<path/>', width: 24, height: 24 } : null]));
    });
    const d = parse('x [icon: lucide:db]\ny [icon: nope:zzz]\nz [icon: bad]\n').diagram;
    expect(icons.needed(d).sort()).toEqual(['lucide:db', 'nope:zzz']);
    await Promise.all([icons.ensure(icons.needed(d)), icons.ensure(icons.needed(d))]);
    expect(calls).toBe(1);
    expect(icons.needed(d)).toEqual([]);
    expect(viewDiagnostics(d, icons).map((x) => x.message)).toEqual(['Unknown icon "nope:zzz"', 'Unknown icon "bad"']);
    const v = await new LayoutEngine(false).view('x [icon: lucide:db]\n');
    expect(svgFor(v, icons)).toContain('<path/>');
  });
});

describe('drag frames', () => {
  it('changedIds lists only what a drag moves: the node, its edges, its group', async () => {
    const eng = new LayoutEngine(false);
    const v = await eng.view('group g "G" {\n  a: A\n  b: B\n}\nc: C\na -> b\nb -> c\nc -> d\n');
    const frame = dragLayout(v, { a: { x: v.layout.nodes.a.x - 80, y: v.layout.nodes.a.y - 80 } });
    const ch = changedIds(v.layout, frame);
    expect([...ch.nodes]).toEqual(['a']);
    expect([...ch.edges].sort()).toEqual(['a->b']);
    expect([...ch.groups]).toEqual(['g']);
    expect(changedIds(v.layout, dragLayout(v, {}))).toEqual({ nodes: new Set(), groups: new Set(), edges: new Set() });
  });
  it('parseCached returns the same result for the same source', () => {
    expect(parseCached(src)).toBe(parseCached(src));
    expect(parseCached(src + 'c\n')).not.toBe(parseCached(src));
  });
});

describe('welcome diagram', () => {
  it('parses cleanly and pins every node (a hand-placed layout)', async () => {
    const { WELCOME_SOURCE } = await import('../src/lib/welcome');
    const d = parse(WELCOME_SOURCE).diagram;
    expect(d.diagnostics).toEqual([]);
    expect(Object.keys(d.positions).sort()).toEqual(d.nodes.map((n) => n.id).sort());
    const v = await new LayoutEngine(false).view(WELCOME_SOURCE);
    // compact enough to show at ~100% in the preview pane (layout.width/height stay ELK's after pins; the SVG's viewBox is the truth)
    const [, , w, h] = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svgFor(v, new IconCache(async () => ({}))))!.slice(1).map(Number);
    expect(w).toBeLessThan(720);
    expect(h).toBeLessThan(420);
  });
});

describe('displayTheme', () => {
  it('follows the app appearance only when the diagram sets no theme', () => {
    expect(displayTheme(parse('a -> b').diagram, false)).toBe('default');
    expect(displayTheme(parse('a -> b').diagram, true)).toBe('dark');
    expect(displayTheme(parse('theme default\na -> b').diagram, true)).toBe('default');
    expect(displayTheme(parse('theme sketch\na -> b').diagram, true)).toBe('sketch');
    expect(displayTheme(parse('theme dark\na -> b').diagram, false)).toBe('dark');
  });
});
