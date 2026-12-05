// Adversarial tests for `kind class` and `kind state`: parser edge cases, diagnostics, edits (fuzzed), describe,
// layout and render. Complements class.test.ts and state.test.ts.
import { describe, expect, it } from 'vitest';
import {
  EXAMPLES,
  EditError,
  applyEdit,
  describe as describeDiagram,
  layoutDiagram,
  parse,
  render,
} from '../src/index.js';
import type { Diagram, EditOp } from '../src/index.js';
import { parseMember, printMember } from '../src/class.js';

const errors = (src: string) => parse(src).diagram.diagnostics.filter((d) => d.severity === 'error');
const diag = (src: string) => parse(src).diagram;
const node = (d: Diagram, id: string) => d.nodes.find((n) => n.id === id);
const edgeById = (d: Diagram, id: string) => d.edges.find((e) => e.id === id);
const THEMES = ['default', 'dark', 'mono', 'sketch'];

function finiteLayout(l: Awaited<ReturnType<typeof layoutDiagram>>) {
  for (const [id, n] of Object.entries(l.nodes)) for (const v of [n.x, n.y, n.w, n.h]) expect(Number.isFinite(v), `node ${id}`).toBe(true);
  for (const [id, e] of Object.entries(l.edges)) for (const p of e.points) expect(Number.isFinite(p.x) && Number.isFinite(p.y), `edge ${id}`).toBe(true);
}

// ---------------------------------------------------------------------------
// kind class: members
// ---------------------------------------------------------------------------

describe('kind class: member edge cases', () => {
  const body = (members: string) => {
    const d = diag(`kind class\nA {\n${members
      .split('\n')
      .map((m) => '  ' + m)
      .join('\n')}\n}`);
    return { d, rows: node(d, 'A')!.rows!, errs: d.diagnostics.filter((x) => x.severity === 'error') };
  };

  it('reads nested generics, arrays, unions and defaults as the type', () => {
    const { rows, errs } = body(
      [
        '+cache: Map<string, List<int>>',
        '-matrix: int[][]',
        '#maybe: string | null',
        '+retries: int = 3',
        '+fn: (a: int) => void',
      ].join('\n'),
    );
    expect(errs).toEqual([]);
    expect(rows[0]).toMatchObject({ name: 'cache', type: 'Map<string, List<int>>', visibility: '+' });
    expect(rows[1]).toMatchObject({ name: 'matrix', type: 'int[][]', visibility: '-' });
    expect(rows[2]).toMatchObject({ name: 'maybe', type: 'string | null', visibility: '#' });
    expect(rows[3]).toMatchObject({ name: 'retries', type: 'int = 3' });
    expect(rows[4]).toMatchObject({ name: 'fn', type: '(a: int) => void' });
  });

  it('a TypeScript tuple type after a space reads as the type, or warns (it looks like flags)', () => {
    const { rows, d } = body('+tuple: [string, number]');
    const warned = d.diagnostics.some((x) => x.severity === 'warning' && x.hint);
    expect(rows[0].type === '[string, number]' || warned).toBe(true);
  });

  it('keeps C++ pointer types: a trailing "*" on a type is not Mermaid\'s abstract marker', () => {
    const { rows, errs } = body(['-next: Node*', '+argv: char**', '+get(): Node*'].join('\n'));
    expect(errs).toEqual([]);
    expect(rows.map((r) => [r.name, r.type, r.abstract ?? false])).toEqual([
      ['next', 'Node*', false],
      ['argv', 'char**', false],
      ['get', 'Node*', false],
    ]);
  });

  it('a TypeScript optional field (+opt?: string) reads, or its error hint is valid syntax', () => {
    const { rows, errs } = body('+opt?: string');
    if (!errs.length) expect(rows[0].type).toBe('string');
    // The hint must not suggest "+opt: ?: string", which is itself an error.
    else for (const e of errs) expect(errors(`kind class\nA {\n  ${/Write a field as (.*) \(name/.exec(e.hint ?? '')?.[1] ?? '+opt: string'}\n}`), e.hint).toEqual([]);
  });

  it('reads methods with generic params, nested parens and default arguments', () => {
    const { rows, errs } = body(
      ['+map<T, U>(f: (t: T) => U, xs: List<T>): List<U>', '+pad(s: string, ch: string = " "): string', '+static of(): Optional<Map<K, V>>'].join('\n'),
    );
    expect(errs).toEqual([]);
    expect(rows[0]).toMatchObject({ name: 'map<T, U>', params: 'f: (t: T) => U, xs: List<T>', type: 'List<U>' });
    expect(rows[1]).toMatchObject({ name: 'pad', params: 's: string, ch: string = " "', type: 'string' });
    expect(rows[2]).toMatchObject({ name: 'of', static: true, type: 'Optional<Map<K, V>>' });
  });

  it('reads quoted and unicode member names', () => {
    const { rows, errs } = body(['+"first name": string', '-größe: Zahl', '+名前: 文字列', '"with \\"quote\\"": int'].join('\n'));
    expect(errs).toEqual([]);
    expect(rows.map((r) => r.name)).toEqual(['first name', 'größe', '名前', 'with "quote"']);
    expect(rows[2].type).toBe('文字列');
  });

  it('keeps #member a member and drops trailing comments', () => {
    const { rows, errs } = body(['#secret: int # protected, with a comment', '# a comment line', '// another', '#_hidden: bool', '#"quoted": int'].join('\n'));
    expect(errs).toEqual([]);
    expect(rows.map((r) => [r.name, r.visibility, r.type])).toEqual([
      ['secret', '#', 'int'],
      ['_hidden', '#', 'bool'],
      ['quoted', '#', 'int'],
    ]);
  });

  it('a one-line body splits on ";" but not inside quotes or flags', () => {
    const d = diag('kind class\nA { +sep: string = ";"; +n: int [note: "a; b"]; "x;y": int }');
    expect(d.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    const rows = node(d, 'A')!.rows!;
    expect(rows.map((r) => r.name)).toEqual(['sep', 'n', 'x;y']);
    expect(rows[0].type).toBe('string = ";"');
    expect(rows[1].note).toBe('a; b');
  });

  it('a one-line body does not split on ";" inside a method\'s parentheses (Pascal-style params)', () => {
    const d = diag('kind class\nA { +f(a: int; b: int): void; +g(): void }');
    expect(d.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    expect(node(d, 'A')!.rows!.map((r) => [r.name, r.params])).toEqual([
      ['f', 'a: int; b: int'],
      ['g', ''],
    ]);
  });

  it('empty bodies and bodies with only comments are classes with no members', () => {
    for (const src of ['kind class\nA {}', 'kind class\nA { }', 'kind class\nA {\n}', 'kind class\nA {\n  # nothing yet\n}', 'kind class\nA {\n\n\n}']) {
      const d = diag(src);
      expect(d.diagnostics, src).toEqual([]);
      expect(node(d, 'A')).toMatchObject({ shape: 'class', rows: [] });
    }
  });

  it('an unclosed body is an error with a hint, and the next class still reads', () => {
    const d = diag('kind class\nA {\n  +x: int\nB {\n  +y: int\n}');
    const e = d.diagnostics.filter((x) => x.severity === 'error');
    expect(e.length).toBeGreaterThan(0);
    expect(e[0].message).toMatch(/never closed/);
    expect(e[0].hint).toBeTruthy();
    expect(node(d, 'B')!.rows!.map((r) => r.name)).toEqual(['y']);
    const eof = errors('kind class\nA {\n  +x: int');
    expect(eof[0].message).toMatch(/never closed/);
    expect(eof[0].hint).toBeTruthy();
  });

  it('member flags combine with keywords and suffixes', () => {
    const { rows, errs } = body(['+static abstract make(): A', '+count: int [static, note: "cached, shared"]', '+run()$', '+speak()*', 'static x: int'].join('\n'));
    expect(errs).toEqual([]);
    expect(rows[0]).toMatchObject({ static: true, abstract: true, params: '' });
    expect(rows[1]).toMatchObject({ static: true, note: 'cached, shared' });
    expect(rows[2]).toMatchObject({ static: true });
    expect(rows[3]).toMatchObject({ abstract: true });
    expect(rows[4]).toMatchObject({ name: 'x', static: true, type: 'int' });
  });

  it('enum literals, with and without values', () => {
    const d = diag('kind class\nColor [enum] { RED; GREEN = 2; BLUE = "b" }');
    expect(d.diagnostics).toEqual([]);
    expect(node(d, 'Color')!.rows!.map((r) => [r.name, r.type])).toEqual([
      ['RED', undefined],
      ['GREEN', '= 2'],
      ['BLUE', '= "b"'],
    ]);
  });
});

// ---------------------------------------------------------------------------
// kind class: declarations, keyword sugar, flags
// ---------------------------------------------------------------------------

describe('kind class: declarations', () => {
  it('a node literally called class / interface / enum is a plain class', () => {
    for (const word of ['class', 'interface', 'enum']) {
      const d = diag(`kind class\n${word}`);
      expect(d.diagnostics, word).toEqual([]);
      expect(d.nodes.map((n) => n.id), word).toEqual([word]);
      expect(node(d, word)!.stereotype, word).toBeUndefined();
    }
    const d = diag('kind class\nclass -> interface [rel: implements]\ninterface: "The interface"');
    expect(d.diagnostics).toEqual([]);
    expect(d.edges[0]).toMatchObject({ from: 'class', to: 'interface', rel: 'implements' });
    expect(node(d, 'interface')!.label).toBe('The interface');
  });

  it('keyword sugar can declare a class named like a keyword', () => {
    const d = diag('kind class\nclass class\ninterface enum { +x: int }');
    expect(d.diagnostics).toEqual([]);
    expect(node(d, 'class')!.stereotype).toBeUndefined();
    expect(node(d, 'enum')).toMatchObject({ stereotype: 'interface' });
    expect(node(d, 'enum')!.rows).toHaveLength(1);
  });

  it('keyword sugar takes a label and attributes', () => {
    const d = diag('kind class\ninterface Repo: Repo<T> [color: blue] {\n  +find(id: string): T\n}\nabstract class Base: "Base thing"\nenum Dir [note: "compass"] { N; S }');
    expect(d.diagnostics).toEqual([]);
    expect(node(d, 'Repo')).toMatchObject({ label: 'Repo<T>', stereotype: 'interface', color: 'blue' });
    expect(node(d, 'Base')).toMatchObject({ label: 'Base thing', stereotype: 'abstract' });
    expect(node(d, 'Dir')).toMatchObject({ stereotype: 'enum', note: 'compass' });
  });

  it('bare flags combine with other attributes in any order', () => {
    const d = diag('kind class\nA [abstract, color: blue]\nB [color: red, interface]\nC [enum, width: 200, note: "n"]\nD [interface, abstract]');
    expect(d.diagnostics).toEqual([]);
    expect(node(d, 'A')).toMatchObject({ stereotype: 'abstract', color: 'blue' });
    expect(node(d, 'B')).toMatchObject({ stereotype: 'interface', color: 'red' });
    expect(node(d, 'C')).toMatchObject({ stereotype: 'enum', width: 200 });
    expect(node(d, 'D')!.stereotype).toBeDefined();
  });

  it('stereotype values lose their guillemets / angle brackets', () => {
    const d = diag('kind class\nA [stereotype: "<<entity>>"]\nB [stereotype: «service»]\nC [stereotype: enumeration]\nD [stereotype: "  value  "]');
    expect(d.diagnostics).toEqual([]);
    expect(node(d, 'A')!.stereotype).toBe('entity');
    expect(node(d, 'B')!.stereotype).toBe('service');
    expect(node(d, 'C')!.stereotype).toBe('enum');
    expect(node(d, 'D')!.stereotype).toBe('value');
  });

  it('[interface: false] is not an interface', () => {
    const d = diag('kind class\nA [interface: false]');
    expect(node(d, 'A')!.stereotype).toBeUndefined();
  });

  it('class flags are not flags in a graph or state diagram, and state flags not in a class diagram', () => {
    expect(errors('A [abstract]')[0].message).toMatch(/Expected ":"/);
    expect(errors('kind class\nA [choice]')[0].message).toMatch(/Expected ":"/);
    expect(errors('kind er\nA [enum]')[0].message).toMatch(/Expected ":"/);
  });

  it('a class with a body and a shape warns, and stays a class', () => {
    const d = diag('kind class\nA [shape: cylinder] { +x: int }');
    expect(node(d, 'A')!.shape).toBe('class');
    const w = d.diagnostics.filter((x) => x.severity === 'warning');
    expect(w.length).toBe(1);
    expect(w[0].hint).toBeTruthy();
  });

  it('every class relationship alias resolves', () => {
    const aliases: Record<string, string> = {
      inherits: 'extends',
      generalization: 'extends',
      'is-a': 'extends',
      realizes: 'implements',
      realization: 'implements',
      composition: 'composes',
      contains: 'composes',
      owns: 'composes',
      aggregation: 'aggregates',
      has: 'aggregates',
      'has-a': 'aggregates',
      dependency: 'depends',
      uses: 'depends',
      association: 'associates',
      EXTENDS: 'extends',
    };
    for (const [alias, rel] of Object.entries(aliases)) {
      const d = diag(`kind class\nA -> B [rel: ${alias}]`);
      expect(d.diagnostics, alias).toEqual([]);
      expect(d.edges[0].rel, alias).toBe(rel);
    }
  });

  it('rel works with reversed arrows: B <- A [rel: extends] is A extends B', () => {
    const d = diag('kind class\nShape <- Circle [rel: extends]');
    expect(d.diagnostics).toEqual([]);
    expect(d.edges[0]).toMatchObject({ from: 'Circle', to: 'Shape', arrowEnd: 'triangle' });
  });

  it('chains and & fan-out with rel', () => {
    const d = diag('kind class\nA & B -> Base [rel: extends]\nX -> Y -> Z [rel: composes]');
    expect(d.diagnostics).toEqual([]);
    expect(d.edges.map((e) => [e.id, e.rel])).toEqual([
      ['A->Base', 'extends'],
      ['B->Base', 'extends'],
      ['X->Y', 'composes'],
      ['Y->Z', 'composes'],
    ]);
  });

  it('packages (groups) nest and hold classes', () => {
    const d = diag('kind class\ngroup outer "com.acme" {\n  group inner "billing" {\n    Invoice { +total: Money }\n  }\n  Customer\n}\nInvoice -> Customer');
    expect(d.diagnostics).toEqual([]);
    expect(node(d, 'Invoice')!.parent).toBe('inner');
    expect(node(d, 'Customer')!.parent).toBe('outer');
  });
});

// ---------------------------------------------------------------------------
// kind state: parser edge cases
// ---------------------------------------------------------------------------

describe('kind state: [*] edge cases', () => {
  it('[*] in nested groups belongs to the innermost group', () => {
    const d = diag('kind state\ngroup a "A" {\n  [*] -> x\n  group b "B" {\n    [*] -> y\n    y -> [*]\n  }\n  x -> b\n  b -> [*]\n}\n[*] -> a\na -> [*]');
    expect(d.diagnostics).toEqual([]);
    expect(node(d, 'a._start')).toMatchObject({ parent: 'a', shape: 'start' });
    expect(node(d, 'b._start')).toMatchObject({ parent: 'b', shape: 'start' });
    expect(node(d, 'b._end')).toMatchObject({ parent: 'b', shape: 'final' });
    expect(node(d, 'a._end')).toMatchObject({ parent: 'a', shape: 'final' });
    expect(node(d, '_start')!.parent).toBeNull();
    expect(edgeById(d, '[*]->y')).toMatchObject({ from: 'b._start', to: 'y' });
    expect(edgeById(d, 'b->[*]')).toMatchObject({ from: 'b', to: 'a._end' });
    expect(edgeById(d, 'a->[*]')).toMatchObject({ from: 'a', to: '_end' });
  });

  it('[*] on both ends of a chain', () => {
    const d = diag('kind state\n[*] -> a -> b -> [*]');
    expect(d.diagnostics).toEqual([]);
    expect(d.edges.map((e) => [e.id, e.from, e.to])).toEqual([
      ['[*]->a', '_start', 'a'],
      ['a->b', 'a', 'b'],
      ['b->[*]', 'b', '_end'],
    ]);
  });

  it('[*] with & fans out and in', () => {
    const d = diag('kind state\n[*] -> a & b\na & b -> [*]');
    expect(d.diagnostics).toEqual([]);
    expect(d.edges.map((e) => [e.from, e.to])).toEqual([
      ['_start', 'a'],
      ['_start', 'b'],
      ['a', '_end'],
      ['b', '_end'],
    ]);
    expect(d.nodes.filter((n) => n.shape === 'start')).toHaveLength(1);
  });

  it('[*] -> [*] is an error with a hint, not a transition', () => {
    const d = diag('kind state\n[*] -> [*]');
    expect(d.edges).toHaveLength(0);
    const e = d.diagnostics.find((x) => x.severity === 'error')!;
    expect(e.message).toMatch(/\[\*\] to \[\*\]/);
    expect(e.hint).toBeTruthy();
  });

  it('reversed arrows: a <- [*] is still a start', () => {
    const d = diag('kind state\na <- [*]\n[*] <- b');
    expect(d.diagnostics).toEqual([]);
    expect(d.edges.map((e) => [e.from, e.to])).toEqual([
      ['_start', 'a'],
      ['b', '_end'],
    ]);
  });

  it('[*] declared on its own line or in a group header is an error with a hint, not a crash', () => {
    for (const src of ['kind state\n[*]', 'kind state\n[*]: Start', 'kind state\n[*] [color: red]']) {
      const d = diag(src);
      for (const x of d.diagnostics) expect(x.hint, `${src}: ${x.message}`).toBeTruthy();
    }
  });
});

describe('kind state: transition labels', () => {
  const label = (src: string) => {
    const d = diag(`kind state\n${src}`);
    expect(d.diagnostics.filter((x) => x.severity === 'error'), src).toEqual([]);
    return d.edges[0];
  };

  it('keeps guards in brackets, nested brackets and actions', () => {
    expect(label('a -> b: e [x[0] > 1] / log(x)').label).toBe('e [x[0] > 1] / log(x)');
    expect(label('a -> b: [a] [b]').label).toBe('[a] [b]');
    expect(label('a -> b: [else]').label).toBe('[else]');
    expect(label('a -> b: e [n > 3] [color: red]')).toMatchObject({ label: 'e [n > 3]', color: 'red' });
    expect(label('a -> b: e [style: dashed, color: red]')).toMatchObject({ label: 'e', style: 'dashed', color: 'red' });
    expect(label('a -> b: e [shape: x]').label).toBe('e [shape: x]');
  });

  it('a guard that looks like an attribute key followed by ":" is read as attributes', () => {
    // `[to: x]` starts attributes (to is an edge attribute); the doc says attributes go last.
    const e = label('a -> b: go [to: "1"]');
    expect(e.label).toBe('go');
    expect(e.toLabel).toBe('1');
  });

  it('quoted labels, # and // in labels', () => {
    expect(label('a -> b: "say [hi]" [color: red]')).toMatchObject({ label: 'say [hi]', color: 'red' });
    expect(label('a -> b: issue #42').label).toBe('issue #42');
    expect(label('a -> b: go # a comment').label).toBe('go');
    expect(label('a -> b: http://x.y/z').label).toBe('http://x.y/z');
    expect(label('a -> b: "# not a comment"').label).toBe('# not a comment');
    expect(label('a -> b: tick / count++ // note').label).toBe('tick / count++');
    expect(label('a -> b: e [x == "#"]').label).toBe('e [x == "#"]');
  });

  it('a label with a colon and an arrow-looking text stays a label', () => {
    expect(label('a -> b: error: timeout').label).toBe('error: timeout');
    expect(label('a -> b: x -> y').label).toBe('x -> y');
  });
});

describe('kind state: loops, composites, notes', () => {
  const SRC = `kind state
[*] -> idle
idle -> idle: tick
group active "Active" {
  [*] -> a1
  a1 -> a1: again
  a1 -> a2
  a2 -> [*]
}
active -> active: reset
idle -> active: go
active -> idle: stop
a2 -> idle: escape
idle -> a1: jump in
n1: "watch out" [shape: note]
n1 .. idle
active -> [*]
`;

  it('parses self-loops on states and composites, and edges into and out of groups', () => {
    const d = diag(SRC);
    expect(d.diagnostics).toEqual([]);
    expect(edgeById(d, 'active->active')).toMatchObject({ from: 'active', to: 'active', label: 'reset' });
    expect(edgeById(d, 'a2->idle')).toBeDefined();
    expect(node(d, 'n1')!.shape).toBe('note');
  });

  it('lays out and renders it in every theme with finite coordinates', async () => {
    for (const theme of THEMES) {
      const { svg, layout, diagnostics } = await render(SRC, { theme });
      expect(diagnostics).toEqual([]);
      expect(svg).not.toMatch(/NaN|Infinity/);
      finiteLayout(layout);
      expect(layout.edges['active->active']).toBeDefined();
      expect(layout.edges['idle->idle'].points.length).toBeGreaterThan(2);
    }
  });

  it('a group whose children are 2+ groups is still fine with states mixed in', async () => {
    const src = 'kind state\ngroup p "P" {\n  group r1 "R1" {\n    [*] -> a\n  }\n  group r2 "R2" {\n    [*] -> b\n  }\n  c\n}\n[*] -> p';
    expect(errors(src)).toEqual([]);
    const { svg } = await render(src);
    expect(svg).not.toMatch(/NaN|Infinity/);
  });

  it('empty composite states render', async () => {
    const src = 'kind state\ngroup g "Empty" {}\n[*] -> g\ng -> [*]';
    expect(errors(src)).toEqual([]);
    const { svg, layout } = await render(src);
    expect(svg).not.toMatch(/NaN|Infinity/);
    finiteLayout(layout);
  });

  it('activities with odd text', () => {
    const d = diag('kind state\ns {\n  entry / a; b\n  "quoted # line"\n  do / x [y]\n  exit / {z}\n}\nt { entry / one; exit / two }');
    expect(d.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    expect(node(d, 's')!.rows!.map((r) => r.name)).toEqual(['entry / a; b', 'quoted # line', 'do / x [y]', 'exit / {z}']);
    expect(node(d, 't')!.rows!.map((r) => r.name)).toEqual(['entry / one', 'exit / two']);
  });

  it('pseudo-state flags with labels and attributes', () => {
    const d = diag('kind state\nc: "Credit OK?" [choice, color: blue]\nf [fork, width: 120]\nh [shape: deep-history]\nj [join]');
    expect(d.diagnostics).toEqual([]);
    expect(node(d, 'c')).toMatchObject({ shape: 'choice', label: 'Credit OK?', color: 'blue' });
    expect(node(d, 'f')).toMatchObject({ shape: 'bar', width: 120 });
    expect(node(d, 'h')!.shape).toBe('deep-history');
  });
});

// ---------------------------------------------------------------------------
// Shared additions in a graph
// ---------------------------------------------------------------------------

describe('graph: pseudo shapes, new heads, end labels', () => {
  const SRC = `s [shape: start]
f [shape: final]
c: "ok?" [shape: choice]
b1 [shape: bar]
b2 [shape: fork]
b3 [shape: join]
h [shape: history]
hh [shape: history*]
s -> c
c -> b1 [arrow: triangle, start: hollow-diamond]
b1 -> h [arrow: hollow-diamond]
h -> f [from: "1", to: "0..*"]
b2 -> b3: x [from: "role a", to: "role b", arrow: triangle]
`;

  it('pseudo shapes are state-only, rel class-only; heads and end labels work in a graph', () => {
    const g = diag(`a [shape: start]\nb [shape: final]\nc [shape: fork]\nx -> y [rel: extends]`);
    const errs = g.diagnostics.filter((x) => x.severity === 'error');
    expect(errs).toHaveLength(3);
    for (const e of errs) expect(e.hint).toMatch(/kind state/);
    expect(g.diagnostics.find((x) => /Unknown edge attribute "rel"/.test(x.message))).toBeTruthy();
    expect(diag('a [shape: end]').diagnostics[0].message).toMatch(/Unknown shape "end"/);
    const heads = diag('a -> b [arrow: triangle, start: hollow-diamond, from: "1", to: "0..*"]');
    expect(heads.diagnostics).toEqual([]);
    expect(heads.edges[0]).toMatchObject({ arrowEnd: 'triangle', arrowStart: 'hollow-diamond', fromLabel: '1', toLabel: '0..*' });
    const d = diag('kind state\n' + SRC);
    expect(d.diagnostics).toEqual([]);
    expect(d.kind).toBe('state');
    expect(d.nodes.map((n) => [n.id, n.shape])).toEqual([
      ['s', 'start'],
      ['f', 'final'],
      ['c', 'choice'],
      ['b1', 'bar'],
      ['b2', 'bar'],
      ['b3', 'bar'],
      ['h', 'history'],
      ['hh', 'deep-history'],
    ]);
    expect(edgeById(d, 'c->b1')).toMatchObject({ arrowEnd: 'triangle', arrowStart: 'hollow-diamond' });
    expect(edgeById(d, 'h->f')).toMatchObject({ fromLabel: '1', toLabel: '0..*' });
  });

  it('renders in every theme with no NaN and draws end labels', async () => {
    for (const theme of THEMES) {
      const { svg, layout, diagnostics } = await render('kind state\n' + SRC, { theme });
      expect(diagnostics).toEqual([]);
      expect(svg).not.toMatch(/NaN|Infinity/);
      expect(svg).toContain('data-fd-kind="end-label"');
      expect(svg).toContain('role a');
      finiteLayout(layout);
    }
  });

  it('[*] and pseudo flags stay errors in a graph, with hints', () => {
    for (const src of ['[*] -> a', 'a [choice]', 'a [fork]', 'a -> [*]']) {
      const e = errors(src);
      expect(e.length, src).toBeGreaterThan(0);
      for (const x of e) expect(x.hint, src).toBeTruthy();
    }
  });

  it('a class or state shape in a sequence diagram does not crash', async () => {
    const r = await render('kind sequence\na [shape: start]\nb\na -> b: hi [from: "1", to: "2"]');
    expect(r.svg).not.toMatch(/NaN/);
  });
});

// ---------------------------------------------------------------------------
// Every diagnostic carries a hint
// ---------------------------------------------------------------------------

describe('every diagnostic has a hint', () => {
  const BAD = [
    // class
    'kind class\nA {\n  +x: int',
    'kind class\nA {\n  +f(x: int\n}',
    'kind class\nA {\n  +x: Map<string, int\n}',
    'kind class\nA {\n  +x: int [static\n}',
    'kind class\nA {\n  +x: int [static] extra\n}',
    'kind class\nA {\n  +x: int [bogus, note: "n", color: red]\n}',
    'kind class\nA {\n  "unterminated: int\n}',
    'kind class\nA {\n  +"unterminated\n}',
    'kind class\nA {\n  ???\n}',
    'kind class\nA {\n  +x int string more\n}',
    'kind class\nA {\n  +find<T(x: T): T\n}',
    'kind class\nA {\n  +f(): void\n  +f(): void\n}',
    'kind class\nA { +x: int; +y: Map<a, }',
    'kind class\nA { +x: int } trailing',
    'kind class\nA -> B [rel: bogus]',
    'kind class\nA -> B [rel: extendz]',
    'kind class\nA [stereotype]',
    'kind class\nA [choice]',
    'kind class\nclass A -> B',
    'kind class\ninterface A & B',
    'kind class\nnote for A: "hi"',
    'kind class\nnote "floating"',
    'kind class\nA [shape: diamond] { +x: int }',
    'kind class\nA [shape: blob]',
    'kind class\nA <|-- B',
    'kind class\nA --|> B',
    'kind class\nA *-- B',
    'kind class\nA "1" --> "*" B',
    'kind class\nA : +int age',
    'kind class\nclass A~T~',
    'kind class\n}\n',
    'kind class\ngroup g "G" {\n  A\n',
    'kind class\nA -> B [arrow: bogus, start: wat]',
    'kind class\nA -> B [from: ]',
    // state
    'kind state\n[*]',
    'kind state\n[*] -> ',
    'kind state\nstate Active {\n}',
    'kind state\nstate "Long name" as x',
    'kind state\nstate x <<choice>>',
    'kind state\na --> b',
    'kind state\na -> b: e [color: nope]',
    'kind state\na -> b: x [style: wavy]',
    'kind state\na {\n  a -> b\n}',
    'kind state\na {\n  [*] -> b\n}',
    'kind state\nnote right of a: careful',
    'kind state\nnote left of a',
    'kind state\nnote over a: hi',
    'kind state\na [choice, fork]',
    'kind state\na [interface]',
    'kind state\na [shape: flux]',
    'kind state\na [history: maybe]',
    'kind state\ngroup g "G" {\n  [*] -> a\n',
    'kind state\na -> b [rel: extends, card: 1:n]',
    'kind state\na -> b [card: wat]',
    'kind state\n[*] -> [*] -> a',
    'kind state\na -> [*] & ',
    'kind state\na: "unterminated',
    'kind state\na -> b: "unterminated',
    'kind state\nhide empty description',
    'kind state\nscale 350 width',
    'kind state\ndirection sideways',
    'kind state\nkind class',
    // graph with the shared additions
    'a -> b [arrow: hollowdiamond]',
    'a -> b [start: triangel]',
    'a [shape: chioce]',
    'a [abstract]',
    '[*] -> a',
  ];

  it('for many bad inputs', () => {
    let total = 0;
    for (const src of BAD) {
      const d = diag(src);
      for (const x of d.diagnostics) {
        total++;
        expect(typeof x.hint === 'string' && x.hint.trim().length > 0, `no hint for "${x.message}" in:\n${src}`).toBe(true);
        expect(x.line, src).toBeGreaterThanOrEqual(1);
        expect(x.col, src).toBeGreaterThanOrEqual(1);
      }
    }
    expect(total).toBeGreaterThan(40);
  });

  it('bad inputs never crash layout or render', async () => {
    for (const src of BAD) {
      const r = await render(src);
      expect(r.svg, src).toMatch(/^<svg/);
      expect(r.svg, src).not.toMatch(/NaN/);
    }
  });
});

// ---------------------------------------------------------------------------
// Edits: fuzzed sequences on the examples stay parse-clean
// ---------------------------------------------------------------------------

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MEMBER_FIXTURES: Array<Partial<Extract<EditOp, { op: 'add_row' }>> & { name: string }> = [
  { name: 'cache', type: 'Map<string, List<int>>', visibility: '-' },
  { name: 'tags', type: 'string[]', visibility: '+' },
  { name: 'maybe', type: 'string | null', visibility: '#' },
  { name: 'retries', type: 'int = 3' },
  { name: 'run', params: '', type: 'void', visibility: '+' },
  { name: 'make', params: 'a: int, b: List<int>', type: 'Promise<void>', static: true },
  { name: 'area', params: '', type: 'number', abstract: true, visibility: '+' },
  { name: 'first name', type: 'string' },
  { name: 'größe', type: 'Zahl' },
  { name: 'noted', type: 'int', note: 'has; a "quote" and # hash' },
  { name: 'semi', type: 'a; b' },
  { name: 'hashy', type: 'int # not a comment' },
  { name: 'bracky', type: 'int [static]' },
  { name: 'pascal', params: 'a: int; b: int', type: 'void' },
  { name: 'brace', type: '{ a: int }' },
  { name: '+public: int' },
  { name: '-static PI: number' },
  { name: 'NEW_VALUE' },
];

const ACTIVITY_FIXTURES = ['entry / start timer', 'do / poll; retry', 'exit / x # y', '"quoted"', 'entry / {a}', 'do / a -> b', '  padded  ', 'entry / [guard]', 'a // b'];

function fuzzOps(d: Diagram, r: () => number, kind: 'class' | 'state', step: number): EditOp[] {
  const pick = <T,>(xs: T[]): T | undefined => (xs.length ? xs[Math.floor(r() * xs.length)] : undefined);
  const real = d.nodes.filter((n) => n.shape !== 'start' && n.shape !== 'final');
  const withRows = real.filter((n) => n.rows && n.rows.length);
  const ops: EditOp[] = [];
  const n = pick(real);
  const m = pick(real);
  const rowNode = pick(withRows);
  const row = rowNode ? pick(rowNode.rows!) : undefined;
  const e = pick(d.edges);
  const g = pick(d.groups);
  const fresh = `N${step}`;
  if (kind === 'class') {
    const f = pick(MEMBER_FIXTURES)!;
    if (n) ops.push({ op: 'add_row', table: n.id, ...f, name: f.name } as EditOp);
    if (row && rowNode)
      ops.push(
        pick<EditOp>([
          { op: 'update_row', table: rowNode.id, name: row.name, newName: `${row.name.replace(/\W/g, '')}_${step}` },
          { op: 'update_row', table: rowNode.id, name: row.name, type: 'Map<K, List<V>>' },
          { op: 'update_row', table: rowNode.id, name: row.name, params: row.params === undefined ? 'x: int' : null },
          { op: 'update_row', table: rowNode.id, name: row.name, visibility: pick(['+', '-', '#', '~', null]) as string | null, static: r() > 0.5 },
          { op: 'update_row', table: rowNode.id, name: row.name, note: 'a "note"; with stuff' },
          { op: 'update_row', table: rowNode.id, name: row.name, type: null, abstract: true },
          { op: 'remove_row', table: rowNode.id, name: row.name },
        ])!,
      );
    ops.push(
      pick<EditOp>([
        { op: 'add_node', id: fresh, attrs: { interface: 'true' } },
        { op: 'add_node', id: fresh, label: `${fresh}<T>`, attrs: { stereotype: '<<entity>>' } },
        { op: 'add_node', id: fresh, attrs: { enum: 'true', color: 'blue' }, ...(g ? { group: g.id } : {}) },
      ])!,
    );
    if (n && m) ops.push({ op: 'add_edge', from: n.id, to: m.id, label: pick(['owns', 'has [0..1]', undefined]), attrs: { rel: pick(['extends', 'implements', 'composes', 'aggregates', 'depends', 'associates'])!, from: '1', to: '0..*' } });
    if (n) ops.push({ op: 'update_node', id: n.id, attrs: pick<Record<string, string | null>>([{ abstract: 'true' }, { interface: null, abstract: null }, { stereotype: 'value' }, { color: 'red' }])! });
  } else {
    if (n) ops.push({ op: 'add_row', table: n.id, name: `${pick(ACTIVITY_FIXTURES)!} ${step}` });
    if (row && rowNode) ops.push({ op: 'remove_row', table: rowNode.id, name: row.name });
    ops.push({ op: 'add_node', id: fresh, ...(g && r() > 0.5 ? { group: g.id } : {}), ...(r() > 0.7 ? { attrs: { choice: 'true' } } : {}) });
    if (n) ops.push({ op: 'add_edge', from: '[*]', to: n.id, ...(n.parent ? { group: n.parent } : {}) });
    if (n && m) ops.push({ op: 'add_edge', from: n.id, to: m.id, label: pick(['go', 'e [x > 1] / act', 'tick // c', 'a # b', '[else]', 'x [color: red]']) });
    if (n) ops.push({ op: 'add_edge', from: n.id, to: '[*]' });
    if (n) ops.push({ op: 'update_node', id: n.id, attrs: pick<Record<string, string | null>>([{ choice: 'true' }, { choice: null }, { fork: 'true' }, { color: 'red' }, { history: 'true' }])! });
  }
  if (e)
    ops.push(
      pick<EditOp>([
        { op: 'update_edge', id: e.id, label: 'e [n > 3] / x' },
        { op: 'update_edge', id: e.id, label: null },
        { op: 'update_edge', id: e.id, attrs: { color: 'red', from: '*' } },
        { op: 'remove_edge', id: e.id },
      ])!,
    );
  if (n && r() > 0.6) ops.push({ op: 'rename_node', id: n.id, newId: `${n.id.replace(/\./g, '_')}_r${step}` });
  if (m && r() > 0.8) ops.push({ op: 'remove_node', id: m.id });
  if (r() > 0.85) ops.push({ op: 'add_group', id: `G${step}`, label: 'pkg', ...(m && r() > 0.5 ? { members: [m.id] } : {}) });
  return ops;
}

describe('edits: fuzzed op sequences keep class and state sources parse-clean', () => {
  const cases: Array<[string, 'class' | 'state']> = [
    ['class-payments', 'class'],
    ['class-observer', 'class'],
    ['state-order', 'state'],
  ];
  for (const [ex, kind] of cases)
    for (const seed of [1, 2, 3, 4, 5, 6])
      it(`${ex}, seed ${seed}`, () => {
        const r = rng(seed * 7919);
        let src = EXAMPLES[ex].source;
        const applied: string[] = [];
        for (let step = 0; step < 14; step++) {
          const d = parse(src).diagram;
          for (const op of fuzzOps(d, r, kind, step)) {
            let next: string;
            try {
              next = applyEdit(src, op);
            } catch (e) {
              if (e instanceof EditError) {
                expect(e.hint ?? '', `EditError without a hint for ${JSON.stringify(op)}: ${e.message}`).not.toBe('');
                continue;
              }
              throw new Error(`${JSON.stringify(op)} threw ${(e as Error).stack}\n--- source ---\n${src}`);
            }
            applied.push(JSON.stringify(op));
            const res = parse(next).diagram;
            const errs = res.diagnostics.filter((x) => x.severity === 'error');
            expect(errs, `after ${JSON.stringify(op)}\n--- before ---\n${src}\n--- after ---\n${next}`).toEqual([]);
            expect(res.kind).toBe(kind);
            src = next;
          }
        }
        expect(applied.length).toBeGreaterThan(20);
      });
});

describe('edits: members round-trip through add_row', () => {
  for (const f of MEMBER_FIXTURES)
    it(`add_row ${JSON.stringify(f)} reads back the same member, multi-line and one-line`, () => {
      for (const base of ['kind class\nA {\n  +x: int\n}', 'kind class\nA { +x: int }', 'kind class\nA']) {
        let src: string;
        try {
          src = applyEdit(base, { op: 'add_row', table: 'A', ...f } as EditOp);
        } catch (e) {
          // Refusing a member the syntax can't express is fine; silently changing it is not.
          expect(e).toBeInstanceOf(EditError);
          expect((e as EditError).hint).toBeTruthy();
          continue;
        }
        const d = parse(src).diagram;
        expect(d.diagnostics.filter((x) => x.severity === 'error'), src).toEqual([]);
        const rows = node(d, 'A')!.rows!;
        const want = f.name.startsWith('+') || f.name.startsWith('-') ? parseMember(f.name, 1).row!.name : f.name;
        const got = rows.find((r) => r.name === want);
        expect(got, src).toBeDefined();
        if (!/^[+-]/.test(f.name)) {
          if (f.type !== undefined) expect(got!.type, src).toBe(f.type);
          if (f.params !== undefined) expect(got!.params, src).toBe(f.params);
          if (f.note !== undefined) expect(got!.note, src).toBe(f.note);
          if (f.visibility !== undefined) expect(got!.visibility, src).toBe(f.visibility);
        }
        expect(rows.length, src).toBe(base.includes('+x') ? 2 : 1);
      }
    });
});

describe('edits: states with [*] and composites', () => {
  const SRC = EXAMPLES['state-order'].source;

  it('remove_node on the first state drops its [*] edge and no orphan start remains', () => {
    const src = applyEdit(SRC, { op: 'remove_node', id: 'cart' });
    const d = parse(src).diagram;
    expect(d.diagnostics).toEqual([]);
    expect(src).not.toMatch(/\[\*\] -> cart/);
    expect(node(d, 'cart')).toBeUndefined();
    expect(node(d, '_start')).toBeUndefined();
  });

  it('remove_node on a state inside a composite keeps the composite\'s [*] lines for other states', () => {
    const src = applyEdit(SRC, { op: 'remove_node', id: 'delivered' });
    const d = parse(src).diagram;
    expect(d.diagnostics).toEqual([]);
    expect(src).not.toContain('delivered');
    expect(edgeById(d, '[*]->picking')!.from).toBe('fulfilment._start');
    expect(node(d, 'fulfilment._end')).toBeUndefined();
  });

  it('rename_node inside a composite rewrites its [*] edges in place', () => {
    const src = applyEdit(SRC, { op: 'rename_node', id: 'picking', newId: 'picking_items' });
    const d = parse(src).diagram;
    expect(d.diagnostics).toEqual([]);
    // An implicit state gets a declaration keeping its visible label; the [*] edge follows the new id.
    expect(src).toMatch(/group fulfilment "Fulfilment" \{\n {2}picking_items: picking\n {2}\[\*\] -> picking_items\n/);
    expect(node(d, 'picking_items')!.parent).toBe('fulfilment');
  });

  it('rename_node keeps a choice\'s label and flag', () => {
    const src = applyEdit(SRC, { op: 'rename_node', id: 'payment_check', newId: 'pay_ok' });
    const d = parse(src).diagram;
    expect(d.diagnostics).toEqual([]);
    expect(node(d, 'pay_ok')).toMatchObject({ shape: 'choice', label: 'Payment OK?' });
    expect(edgeById(d, 'pay_ok->paid')!.label).toBe('[authorized]');
  });

  it('remove_group of a composite with [*] inside (keeping members) stays parse-clean', () => {
    const src = applyEdit(SRC, { op: 'remove_group', id: 'fulfilment', keepMembers: true });
    const d = parse(src).diagram;
    expect(d.diagnostics.filter((x) => x.severity === 'error'), src).toEqual([]);
  });

  it('remove_group of a composite (dropping members) stays parse-clean and drops edges to it', () => {
    const src = applyEdit(SRC, { op: 'remove_group', id: 'fulfilment', keepMembers: false });
    const d = parse(src).diagram;
    expect(d.diagnostics.filter((x) => x.severity === 'error'), src).toEqual([]);
    expect(node(d, 'picking')).toBeUndefined();
    expect(d.edges.some((e) => e.from === 'fulfilment' || e.to === 'fulfilment')).toBe(false);
  });

  it('removing or renaming a [*] pseudo-state is refused or leaves clean source', () => {
    for (const op of [
      { op: 'remove_node', id: '_start' },
      { op: 'remove_node', id: 'fulfilment._end' },
      { op: 'rename_node', id: '_start', newId: 'begin' },
      { op: 'update_node', id: '_end', label: 'End' },
    ] as EditOp[]) {
      let src: string;
      try {
        src = applyEdit(SRC, op);
      } catch (e) {
        expect(e, JSON.stringify(op)).toBeInstanceOf(EditError);
        expect((e as EditError).hint, JSON.stringify(op)).toBeTruthy();
        continue;
      }
      expect(errors(src), `${JSON.stringify(op)}\n${src}`).toEqual([]);
      // A pseudo-state must not turn into a plain declared node named _start / _end.
      expect(src, JSON.stringify(op)).not.toMatch(/^\s*_(start|end)\b/m);
      expect(src, JSON.stringify(op)).not.toMatch(/^\s*fulfilment\._end\b/m);
    }
  });

  it('remove_edge of a [*] edge inside a composite', () => {
    const src = applyEdit(SRC, { op: 'remove_edge', id: 'delivered->[*]' });
    expect(src).not.toContain('delivered -> [*]');
    expect(errors(src)).toEqual([]);
  });

  it('update_edge on a [*] edge keeps [*] as written', () => {
    const src = applyEdit(SRC, { op: 'update_edge', id: '[*]->cart', label: 'open', attrs: { color: 'green' } });
    expect(src).toContain('[*] -> cart: open [color: green]');
    expect(errors(src)).toEqual([]);
  });

  it('activity rows round-trip through add_row', () => {
    for (const a of ACTIVITY_FIXTURES) {
      for (const base of ['kind state\ns', 'kind state\ns { entry / x }', 'kind state\ns {\n  entry / x\n}']) {
        const src = applyEdit(base, { op: 'add_row', table: 's', name: a });
        const d = parse(src).diagram;
        expect(d.diagnostics.filter((x) => x.severity === 'error'), src).toEqual([]);
        expect(node(d, 's')!.rows!.map((r) => r.name), src).toContain(a);
      }
    }
  });

  it('update_edge label with brackets, quotes, # and // reads back the same', () => {
    for (const label of ['e [n > 3] / x', 'say "hi"', 'issue # 42', 'a // b', '[else]', 'x [color: red]', 'e: with colon', 'semi; colon']) {
      const src = applyEdit('kind state\na -> b', { op: 'update_edge', id: 'a->b', label });
      const d = parse(src).diagram;
      expect(d.diagnostics, `${label}\n${src}`).toEqual([]);
      expect(d.edges[0].label, src).toBe(label);
    }
  });
});

// ---------------------------------------------------------------------------
// printMember / parseMember round trip
// ---------------------------------------------------------------------------

describe('printMember / parseMember round trip', () => {
  const TEXTS = [
    '+cache: Map<string, List<int>>',
    '-matrix: int[][]',
    '#maybe: string | null',
    '~pkg: int',
    '+retries: int = 3',
    'RED',
    'GREEN = 2',
    'BLUE = "b"',
    '+run(): void',
    '+run()',
    '-static make(a: int, b: List<int>): Promise<void>',
    '+abstract area(): number',
    '+static abstract weird(): void',
    '+map<T, U>(f: (t: T) => U): List<U>',
    '+"first name": string',
    '-größe: Zahl',
    '+名前: 文字列',
    '+x: int [note: "with, comma"]',
    '+x: int [note: "line1\\nline2"]',
    '+x: int [note: "back\\\\slash"]',
    '+pad(s: string, ch: string = " "): string',
    '+fn: (a: int) => void',
    '+tuple: [string, number]',
  ];
  for (const t of TEXTS)
    it(`round-trips ${t}`, () => {
      const res = parseMember(t, 1);
      expect(res.error, t).toBeUndefined();
      const printed = printMember(res.row!);
      const again = parseMember(printed, 1);
      expect(again.error, printed).toBeUndefined();
      expect(again.row, `${t} -> ${printed}`).toEqual(res.row);
    });

  const ROWS = [
    { name: 'a b c', type: 'int' },
    { name: 'quote"inside', type: 'int' },
    { name: 'x', type: 'int # hash' },
    { name: 'x', type: 'line1\nline2' },
    { name: 'x', note: 'n\nm' },
    { name: 'x', params: 'a, b', type: 'T' },
    { name: 'x', params: '' },
    { name: 'x<T>', params: '', type: 'T' },
    { name: '1abc', type: 'int' },
    { name: 'static', type: 'int' },
    { name: 'abstract', params: '' },
    { name: 'next', type: 'Node*' },
  ];
  for (const row of ROWS)
    it(`prints ${JSON.stringify(row)} so it reads back`, () => {
      const printed = printMember(row);
      const back = parseMember(printed, 1);
      expect(back.error, printed).toBeUndefined();
      expect(back.warnings, printed).toEqual([]);
      const flat = (v?: string) => v?.replace(/\s*\n\s*/g, ' ');
      expect(back.row!.name, printed).toBe(flat(row.name));
      expect(back.row!.type, printed).toBe(row.type === undefined ? undefined : flat(row.type));
      expect(back.row!.params, printed).toBe(row.params);
      expect(back.row!.static ?? false, printed).toBe(false);
      expect(back.row!.abstract ?? false, printed).toBe(false);
      if (row.note) expect(back.row!.note, printed).toBe(row.note);
    });
});

// ---------------------------------------------------------------------------
// describe()
// ---------------------------------------------------------------------------

describe('describe() output', () => {
  const SOURCES = [EXAMPLES['class-payments'].source, EXAMPLES['class-observer'].source, EXAMPLES['state-order'].source];

  it('is deterministic and survives a no-op edit', () => {
    for (const src of SOURCES) {
      const a = describeDiagram(parse(src).diagram);
      expect(describeDiagram(parse(src).diagram)).toBe(a);
      const firstReal = parse(src).diagram.nodes.find((n) => n.explicit)!;
      const edited = applyEdit(src, { op: 'update_node', id: firstReal.id, attrs: {} });
      expect(describeDiagram(parse(edited).diagram)).toBe(a);
    }
  });

  it('lists every node, group and edge once', () => {
    for (const src of SOURCES) {
      const d = parse(src).diagram;
      const text = describeDiagram(d);
      for (const e of d.edges) expect(text, e.id).toContain(`  ${e.id}`);
      for (const g of d.groups) expect(text).toContain(`group ${g.id} `);
      expect(text).toContain(`Nodes (${d.nodes.length}) and groups (${d.groups.length})`);
      expect(text).toContain(`Edges (${d.edges.length})`);
    }
  });

  it('class members print as they read back', () => {
    const d = parse(EXAMPLES['class-payments'].source).diagram;
    const text = describeDiagram(d);
    expect(text).toContain('class Money "Money" (value):');
    expect(text).toContain('+static of(amount: Decimal, currency: Currency): Money');
    expect(text).toContain('class PaymentStatus "PaymentStatus" (enum):');
    expect(text).toMatch(/\n {4}PENDING\n/);
  });

  it('state pseudo-states and choices', () => {
    const text = describeDiagram(parse(EXAMPLES['state-order'].source).diagram);
    expect(text).toContain('start fulfilment._start ([*] in fulfilment)');
    expect(text).toContain('node payment_check "Payment OK?" (choice)');
    expect(text).toContain('node payment_failed "Payment failed":');
    expect(text).toContain('[*]->picking');
  });

  it('keeps multi-line labels and notes on one line', () => {
    const d = parse('kind class\nA: "Line1\\nLine2" { +x: int [note: "n1\\nn2"] }').diagram;
    const text = describeDiagram(d);
    for (const line of text.split('\n')) expect(line).not.toBe('Line2');
    expect(text).toContain('"Line1\\nLine2"');
  });
});

// ---------------------------------------------------------------------------
// Layout and render
// ---------------------------------------------------------------------------

describe('layout and render', () => {
  const ALL = ['class-payments', 'class-observer', 'state-order'];

  it('renders the examples in all four themes with no NaN', async () => {
    for (const ex of ALL)
      for (const theme of THEMES) {
        const { svg, layout } = await render(EXAMPLES[ex].source, { theme });
        expect(svg, `${ex} ${theme}`).not.toMatch(/NaN|Infinity/);
        finiteLayout(layout);
      }
  });

  it('renders odd classes (empty, huge member, notes, unicode, icons) with no NaN', async () => {
    const src = `kind class
Empty
Blank {}
Huge { +${'x'.repeat(300)}: ${'Map<string, '.repeat(5)}int${'>'.repeat(5)} }
Noted { +x: int [note: "${'a long note '.repeat(30)}"] }
U: "Größe 名前" [interface] { +größe: Zahl }
Ic [icon: aws:lambda] { +x: int }
Sized [width: 50, height: 10] { +a: int; +b(): void }
Empty -> Blank [rel: extends]
Huge -> Noted [rel: composes, from: "${'1'.repeat(50)}", to: "*"]
U -> U: self [rel: depends]
Sized -> Sized [rel: extends]
`;
    for (const theme of THEMES) {
      const { svg, layout } = await render(src, { theme });
      expect(svg).not.toMatch(/NaN|Infinity/);
      finiteLayout(layout);
      expect(layout.nodes.Sized.h).toBeGreaterThanOrEqual(10);
    }
  });

  const INHERIT = (dir: string) => `kind class\ndirection ${dir}\nBase\nMid\nLeaf\nIface [interface]\nMid -> Base [rel: extends]\nLeaf -> Mid [rel: extends]\nLeaf -> Iface [rel: implements]\nLeaf -> Other: uses\n`;

  it('puts parents before children along the flow in every direction', async () => {
    const center = (n: { x: number; y: number; w: number; h: number }) => ({ x: n.x + n.w / 2, y: n.y + n.h / 2 });
    for (const [dir, before] of [
      ['down', (p: { x: number; y: number }, c: { x: number; y: number }) => p.y < c.y],
      // Flowing up or left, the parent (the edge's target) comes after the child: above / left of it, as UML draws it.
      ['up', (p: { x: number; y: number }, c: { x: number; y: number }) => p.y < c.y],
      ['right', (p: { x: number; y: number }, c: { x: number; y: number }) => p.x < c.x],
      ['left', (p: { x: number; y: number }, c: { x: number; y: number }) => p.x < c.x],
    ] as const) {
      const l = await layoutDiagram(parse(INHERIT(dir)).diagram);
      finiteLayout(l);
      const [base, mid, leaf, iface] = ['Base', 'Mid', 'Leaf', 'Iface'].map((id) => center(l.nodes[id]));
      expect(before(base, mid), `${dir}: Base before Mid`).toBe(true);
      expect(before(mid, leaf), `${dir}: Mid before Leaf`).toBe(true);
      expect(before(iface, leaf), `${dir}: Iface before Leaf`).toBe(true);
    }
  });

  it('a cycle of inheritance does not crash', async () => {
    const src = 'kind class\nA -> B [rel: extends]\nB -> C [rel: extends]\nC -> A [rel: extends]\nA -> A [rel: implements]\nD -> A [rel: composes]\nA -> D [rel: aggregates]';
    expect(errors(src)).toEqual([]);
    for (const theme of THEMES) {
      const { svg, layout } = await render(src, { theme });
      expect(svg).not.toMatch(/NaN|Infinity/);
      finiteLayout(layout);
      expect(Object.keys(layout.edges)).toHaveLength(6);
    }
  });

  it('inheritance into and out of packages lays out', async () => {
    const src = 'kind class\ngroup p "pkg" {\n  Base\n  group q "inner" {\n    Leaf\n  }\n}\nLeaf -> Base [rel: extends]\nOut -> Base [rel: extends]\nOut -> p [rel: depends]\nLeaf -> Out [rel: implements]';
    expect(errors(src)).toEqual([]);
    const { svg, layout } = await render(src);
    expect(svg).not.toMatch(/NaN|Infinity/);
    finiteLayout(layout);
  });

  it('a 60-class diagram lays out in reasonable time', async () => {
    const lines = ['kind class'];
    for (let i = 0; i < 60; i++) {
      lines.push(`C${i}${i % 7 === 0 ? ' [interface]' : ''} {`, `  +id: int`, `  -items: List<C${(i + 1) % 60}>`, `  +run${i}(a: int, b: Map<string, int>): void`, '}');
    }
    for (let i = 1; i < 60; i++) {
      lines.push(`C${i} -> C${Math.floor((i - 1) / 3)} [rel: extends]`);
      if (i % 7 !== 0) lines.push(`C${i} -> C${(i % 8) * 7} [rel: implements]`);
      if (i % 5 === 0) lines.push(`C${i} -> C${(i * 7) % 60}: has [rel: composes, from: "1", to: "0..*"]`);
    }
    const src = lines.join('\n');
    expect(errors(src)).toEqual([]);
    const t0 = performance.now();
    const { svg, layout } = await render(src);
    const ms = performance.now() - t0;
    expect(svg).not.toMatch(/NaN|Infinity/);
    finiteLayout(layout);
    expect(Object.keys(layout.nodes)).toHaveLength(60);
    expect(ms).toBeLessThan(15000);
  }, 30000);

  it('a 60-state machine with composites lays out in reasonable time', async () => {
    const lines = ['kind state', '[*] -> s0'];
    for (let g = 0; g < 6; g++) {
      lines.push(`group g${g} "Phase ${g}" {`, `  [*] -> g${g}s0`);
      for (let i = 0; i < 9; i++) lines.push(`  g${g}s${i} -> g${g}s${i + 1}: e${i} [n > ${i}] / a`);
      lines.push(`  g${g}s9 -> [*]`, '}');
      lines.push(`s0 -> g${g}`, `g${g} -> g${(g + 1) % 6}: next`);
    }
    lines.push('g5 -> [*]');
    const src = lines.join('\n');
    expect(errors(src)).toEqual([]);
    const t0 = performance.now();
    const { svg, layout } = await render(src);
    expect(performance.now() - t0).toBeLessThan(15000);
    expect(svg).not.toMatch(/NaN|Infinity/);
    finiteLayout(layout);
  }, 30000);

  it('state machines in every direction render', async () => {
    for (const dir of ['down', 'up', 'left', 'right'])
      for (const theme of THEMES) {
        const src = EXAMPLES['state-order'].source.replace('kind state\n', `kind state\ndirection ${dir}\nsplit [fork]\njoin1 [join]\nh [history]\npaid -> split\nsplit -> join1\njoin1 -> h\n`);
        const { svg, layout, diagnostics } = await render(src, { theme });
        expect(diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
        expect(svg, `${dir} ${theme}`).not.toMatch(/NaN|Infinity/);
        finiteLayout(layout);
      }
  });
});
