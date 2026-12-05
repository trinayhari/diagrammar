import { describe, expect, it } from 'vitest';
import { EXAMPLES, applyEdit, applyEdits, describe as describeDiagram, layoutDiagram, parse, render } from '../src/index.js';
import { classGeometry, parseMember, printMember, relHeads } from '../src/class.js';

const SHAPES = `kind class
title "Shapes"
Shape [abstract] {
  #name: string
  +area(): number
  +static count: int
}
Circle {
  -radius: number
  +area(): number
}
Drawable [interface] { +draw(ctx: Canvas): void }
Color [enum] { RED; GREEN; BLUE }
Repo: Repo<T> [interface] {
  +find<K>(id: K): T
}
Canvas
Circle -> Shape [rel: extends]
Circle -> Drawable [rel: implements]
Canvas -> Shape: draws [rel: aggregates, from: "1", to: "0..*"]
Circle -> Color
`;

const errors = (src: string) => parse(src).diagram.diagnostics.filter((d) => d.severity === 'error');

describe('kind class: parsing', () => {
  it('reads classes, stereotypes and members', () => {
    const d = parse(SHAPES).diagram;
    expect(d.diagnostics).toEqual([]);
    expect(d.kind).toBe('class');
    expect(d.direction).toBe('down');
    const byId = Object.fromEntries(d.nodes.map((n) => [n.id, n]));
    expect(byId.Shape.shape).toBe('class');
    expect(byId.Shape.stereotype).toBe('abstract');
    expect(byId.Drawable.stereotype).toBe('interface');
    expect(byId.Color.stereotype).toBe('enum');
    expect(byId.Canvas.shape).toBe('class');
    expect(byId.Canvas.rows).toEqual([]);
    expect(byId.Repo.label).toBe('Repo<T>');
    expect(byId.Shape.rows!.map((r) => r.name)).toEqual(['name', 'area', 'count']);
    expect(byId.Shape.rows![0]).toMatchObject({ visibility: '#', type: 'string' });
    expect(byId.Shape.rows![1]).toMatchObject({ visibility: '+', params: '', type: 'number' });
    expect(byId.Shape.rows![2]).toMatchObject({ static: true, type: 'int' });
    expect(byId.Color.rows!.map((r) => r.name)).toEqual(['RED', 'GREEN', 'BLUE']);
    expect(byId.Repo.rows![0]).toMatchObject({ name: 'find<K>', params: 'id: K', type: 'T' });
  });

  it('draws relationships with UML heads', () => {
    const e = Object.fromEntries(parse(SHAPES).diagram.edges.map((x) => [x.id, x]));
    expect(e['Circle->Shape']).toMatchObject({ rel: 'extends', arrowEnd: 'triangle', arrowStart: 'none', style: 'solid' });
    expect(e['Circle->Drawable']).toMatchObject({ rel: 'implements', arrowEnd: 'triangle', style: 'dashed' });
    expect(e['Canvas->Shape']).toMatchObject({ rel: 'aggregates', arrowStart: 'hollow-diamond', arrowEnd: 'none', fromLabel: '1', toLabel: '0..*', label: 'draws' });
    // No rel: an association, drawn with an open arrow.
    expect(e['Circle->Color']).toMatchObject({ arrowEnd: 'open', style: 'solid' });
    expect(e['Circle->Color'].rel).toBeUndefined();
  });

  it('keeps the operator style for associations and lets attributes override rel', () => {
    const d = parse('kind class\nA .. B\nA -- C\nA -> D [rel: composes, start: none]\nA -> E [rel: depends, style: solid]').diagram;
    const e = Object.fromEntries(d.edges.map((x) => [x.id, x]));
    expect(e['A->B'].style).toBe('dashed');
    expect(e['A->C']).toMatchObject({ arrowStart: 'none', arrowEnd: 'none' });
    expect(e['A->D'].arrowStart).toBe('none');
    expect(e['A->E']).toMatchObject({ style: 'solid', arrowEnd: 'open' });
  });

  it('reads rel aliases and reports unknown ones with a hint', () => {
    expect(parse('kind class\nA -> B [rel: inherits]').diagram.edges[0].rel).toBe('extends');
    const bad = errors('kind class\nA -> B [rel: extend-ish]');
    expect(bad[0].message).toMatch(/Unknown relationship/);
    expect(bad[0].hint).toMatch(/extends/);
  });

  it('accepts keyword declarations', () => {
    const d = parse('kind class\ninterface Drawable {\n  +draw(): void\n}\nabstract class Shape\nenum Color { RED }\nclass Circle').diagram;
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes.map((n) => [n.id, n.stereotype])).toEqual([
      ['Drawable', 'interface'],
      ['Shape', 'abstract'],
      ['Color', 'enum'],
      ['Circle', undefined],
    ]);
  });

  it('keeps `#member` in a class body a member, and `# comment` a comment', () => {
    const d = parse('kind class\nA {\n  #secret: int\n  # just a comment\n}').diagram;
    expect(d.nodes[0].rows!.map((r) => r.name)).toEqual(['secret']);
  });

  it('bare flags stay errors outside their kind', () => {
    const e = errors('A [interface]');
    expect(e[0].message).toMatch(/Expected ":" after attribute "interface"/);
    expect(e[0].hint).toBeTruthy();
    expect(errors('kind state\nA [interface]')[0].message).toMatch(/Expected ":"/);
  });

  it('warns about duplicate members, but not overloads', () => {
    const d = parse('kind class\nA {\n  +f(): void\n  +f(x: int): void\n  +f(): void\n}').diagram;
    const w = d.diagnostics.filter((x) => x.severity === 'warning');
    expect(w).toHaveLength(1);
    expect(w[0].message).toMatch(/Duplicate member "f"/);
    expect(w[0].hint).toBeTruthy();
  });

  it('answers a note statement and a keyword relation with hints', () => {
    const n = errors('kind class\nA\nnote for A: "hello"');
    expect(n[0].message).toMatch(/Notes are nodes/);
    expect(n[0].hint).toMatch(/\[shape: note\]/);
    const k = errors('kind class\nclass A -> B');
    expect(k[0].hint).toMatch(/rel: implements/);
  });

  it('reads member syntax variants', () => {
    expect(parseMember('+String owner', 1).row).toMatchObject({ name: 'owner', type: 'String', visibility: '+' });
    expect(parseMember('List<int> items', 1).row).toMatchObject({ name: 'items', type: 'List<int>' });
    expect(parseMember('+someMethod()$', 1).row).toMatchObject({ name: 'someMethod', params: '', static: true });
    expect(parseMember('+speak()* string', 1).row).toMatchObject({ abstract: true, type: 'string' });
    expect(parseMember('{static} +x: int', 1).error).toBeTruthy();
    expect(parseMember('+abstract area(): number', 1).row).toMatchObject({ abstract: true, params: '' });
    expect(parseMember('+count: int [static, note: "cached"]', 1).row).toMatchObject({ static: true, note: 'cached' });
    expect(parseMember('tags: string[]', 1).row).toMatchObject({ name: 'tags', type: 'string[]' });
    expect(parseMember('RED = "red"', 1).row).toMatchObject({ name: 'RED', type: '= "red"' });
    const bad = parseMember('+f(x: int', 1);
    expect(bad.error?.hint).toBeTruthy();
    const w = parseMember('+x: int [bogus]', 1);
    expect(w.warnings[0].hint).toBeTruthy();
  });

  it('prints members back as they parse', () => {
    for (const text of ['+static create(): Repo<T>', '-radius: number', 'RED', '#name: string', '+find<K>(id: K): T', '~abstract run(a: int, b: int): void', '+x: int [note: "a \\"b\\""]']) {
      const row = parseMember(text, 1).row!;
      expect(printMember(row)).toBe(text);
      expect(parseMember(printMember(row), 1).row).toEqual(row);
    }
  });

  it('relHeads covers every relationship', () => {
    expect(relHeads('composes', 'arrow', 'none')).toMatchObject({ start: 'diamond', end: 'none' });
    expect(relHeads('associates', 'none', 'none')).toEqual({ start: 'none', end: 'none' });
    expect(relHeads('depends', 'arrow', 'none')).toMatchObject({ end: 'open', style: 'dashed' });
  });
});

describe('kind class: layout and render', () => {
  it('puts superclasses and interfaces above their subclasses', async () => {
    const d = parse(SHAPES).diagram;
    const l = await layoutDiagram(d);
    expect(l.nodes.Shape.y + l.nodes.Shape.h).toBeLessThan(l.nodes.Circle.y);
    expect(l.nodes.Drawable.y + l.nodes.Drawable.h).toBeLessThan(l.nodes.Circle.y);
    // The inheritance edge still runs from the subclass to the superclass, its triangle at Shape.
    const pts = l.edges['Circle->Shape'].points;
    expect(pts[0].y).toBeGreaterThan(pts[pts.length - 1].y);
  });

  it('sizes compartments from the members', () => {
    const d = parse(SHAPES).diagram;
    const shape = classGeometry(d.nodes.find((n) => n.id === 'Shape')!);
    expect(shape.stereotype).toBe('abstract');
    expect(shape.dividers).toHaveLength(2);
    const canvas = classGeometry(d.nodes.find((n) => n.id === 'Canvas')!);
    expect(canvas.dividers).toHaveLength(0);
    expect(canvas.h).toBe(canvas.header);
  });

  it('renders in every theme, members as rows', async () => {
    for (const theme of ['default', 'dark', 'mono', 'sketch']) {
      const { svg, diagnostics } = await render(SHAPES, { theme });
      expect(diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
      expect(svg).toContain('data-fd-shape="class"');
      expect(svg).toContain('«interface»');
      expect(svg).toContain('«enumeration»');
      expect(svg).toContain('data-fd-id="Circle.radius"');
      expect(svg).toContain('text-decoration="underline"');
      expect(svg).toContain('data-fd-kind="end-label"');
      expect(svg).toMatch(/>0\.\.\*</);
    }
  });

  it('renders the class examples without diagnostics', async () => {
    for (const k of ['class-payments', 'class-observer']) {
      const r = await render(EXAMPLES[k].source);
      expect(r.diagnostics).toEqual([]);
    }
  });

  it('describes classes and relationships', () => {
    const text = describeDiagram(parse(SHAPES).diagram);
    expect(text).toContain('Kind: class');
    expect(text).toContain('class Shape "Shape" (abstract):');
    expect(text).toContain('+static count: int');
    expect(text).toContain('Canvas->Shape "draws" (aggregates, from "1", to "0..*")');
    expect(text).toContain('class Canvas "Canvas" (no members)');
  });
});

describe('kind class: edits', () => {
  it('adds, updates and removes members', () => {
    let src = applyEdit(SHAPES, { op: 'add_row', table: 'Circle', name: 'diameter', params: '', type: 'number', visibility: '+' });
    expect(src).toContain('  +diameter(): number');
    src = applyEdit(src, { op: 'add_row', table: 'Circle', name: '-static PI: number' });
    expect(src).toContain('  -static PI: number');
    src = applyEdit(src, { op: 'update_row', table: 'Circle', name: 'radius', visibility: '#', newName: 'r' });
    expect(src).toContain('  #r: number');
    src = applyEdit(src, { op: 'update_row', table: 'Circle', name: 'diameter', params: null });
    expect(src).toContain('  +diameter: number');
    src = applyEdit(src, { op: 'remove_row', table: 'Circle', name: 'r' });
    expect(src).not.toContain('#r: number');
    // One-line bodies stay one line.
    src = applyEdit(src, { op: 'add_row', table: 'Color', name: 'ALPHA' });
    expect(src).toContain('Color [enum] { RED; GREEN; BLUE; ALPHA }');
    expect(parse(src).diagram.diagnostics).toEqual([]);
  });

  it('rejects a bad visibility with a hint', () => {
    expect(() => applyEdit(SHAPES, { op: 'add_row', table: 'Circle', name: 'x', visibility: '*' })).toThrow(/visibility/);
  });

  it('adds relationships and keeps bare flags bare', () => {
    const src = applyEdits(SHAPES, [
      { op: 'add_node', id: 'Square', attrs: {} },
      { op: 'add_edge', from: 'Square', to: 'Shape', attrs: { rel: 'extends' } },
      { op: 'update_node', id: 'Canvas', attrs: { interface: 'true' } },
    ]).source;
    expect(src).toContain('Square -> Shape [rel: extends]');
    expect(src).toContain('Canvas [interface]');
    expect(parse(src).diagram.nodes.find((n) => n.id === 'Canvas')!.stereotype).toBe('interface');
  });

  it('rewrites keyword declarations as flags when the line is edited', () => {
    const src = applyEdit('kind class\ninterface Drawable {\n  +draw(): void\n}', { op: 'update_node', id: 'Drawable', attrs: { color: 'blue' } });
    expect(src).toContain('Drawable [interface, color: blue] {');
    expect(parse(src).diagram.nodes[0].stereotype).toBe('interface');
  });
});

describe('kind class: review fixes', () => {
  it('update_row takes a whole member as its new name', () => {
    const src = applyEdit(SHAPES, { op: 'update_row', table: 'Circle', name: 'area', newName: '+h(y: int): int' });
    expect(src).toContain('  +h(y: int): int');
  });

  it('keeps a name with a space as one name, and refuses members that would read back differently', () => {
    const src = applyEdit(SHAPES, { op: 'add_row', table: 'Circle', name: 'first name', type: 'string' });
    expect(parse(src).diagram.nodes.find((n) => n.id === 'Circle')!.rows!.some((r) => r.name === 'first name')).toBe(true);
    expect(() => applyEdit(SHAPES, { op: 'add_row', table: 'Circle', name: 'x', type: 'int # c' })).toThrow(/wouldn't read back/);
    expect(() => applyEdit(SHAPES, { op: 'add_row', table: 'Color', name: 'x', type: 'Map<K; V>' })).toThrow(/wouldn't read back/);
  });

  it('keeps a C++ pointer type and a TypeScript optional field', () => {
    expect(parseMember('-next: Node*', 1).row).toMatchObject({ name: 'next', type: 'Node*' });
    expect(parseMember('+opt?: string', 1).row).toMatchObject({ name: 'opt?', type: 'string' });
    expect(printMember(parseMember('+opt?: string', 1).row!)).toBe('+opt?: string');
  });

  it('hints for Java/TypeScript-style class lines', () => {
    const g = parse('kind class\nclass Foo<T> {\n}').diagram.diagnostics.find((d) => d.severity === 'error')!;
    expect(g.hint).toMatch(/Foo: Foo<T>/);
    const e = parse('kind class\nclass B extends A').diagram.diagnostics.find((d) => d.severity === 'error')!;
    expect(e.hint).toMatch(/B -> A \[rel: extends\]/);
    expect(parse('kind class\nA [interfac]').diagram.diagnostics[0].hint).toMatch(/Did you mean \[interface\]/);
    expect(parse('kind class\nA {\n  +x: int').diagram.diagnostics[0].message).toMatch(/Class "A" is never closed/);
  });

  it('a body with a shape stays a class; # member comments are cut', () => {
    const d = parse('kind class\nA [shape: cylinder] {\n  #secret: int # note\n  +f(a: int; b: int): void\n}\nB { +g(a; b): void }').diagram;
    expect(d.nodes[0].shape).toBe('class');
    expect(d.nodes[0].rows![0]).toMatchObject({ name: 'secret', type: 'int' });
    expect(d.nodes[0].rows![1].params).toBe('a: int; b: int');
    expect(d.nodes[1].rows).toHaveLength(1);
  });

  it('rel is a class diagram attribute', () => {
    expect(parse('a -> b [rel: extends]').diagram.diagnostics[0].message).toMatch(/Unknown edge attribute "rel"/);
  });
});
