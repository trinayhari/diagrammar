// Extra tests for ER tables written by a separate tester: parser fuzz and edge cases, table.row resolution, row edit
// operations in odd places, layout invariants over random ER diagrams, rendering and describe(). Tests marked
// `it.fails` document product bugs (see the `// BUG:` comment above each); they pass while the bug is there.
import { describe, expect, it } from 'vitest';
import {
  applyEdit,
  applyEdits,
  applyPinned,
  describe as describeDiagram,
  layoutBounds,
  layoutDiagram,
  parse,
  parseXml,
  render,
  renderSvg,
} from '../src/index.js';
import type { Diagram, EditOp, Layout } from '../src/index.js';
import { ROW_HEIGHT, TABLE_HEADER, rowAnchor, tableGeometry } from '../src/table.js';

/** A small deterministic PRNG, so fuzz failures reproduce. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  const next = () => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  return { next, pick: <T>(a: readonly T[]): T => a[Math.floor(next() * a.length)], int: (n: number) => Math.floor(next() * n) };
}

const messages = (src: string) => parse(src).diagram.diagnostics.map((d) => `${d.severity}: ${d.message}`);

/** The diagnostics `after` has that `before` didn't (by message), for "the edit made nothing worse". */
function newDiagnostics(before: string, after: string) {
  const old = new Set(messages(before));
  return messages(after).filter((m) => !old.has(m));
}

const rowsOf = (d: Diagram, id: string) => d.nodes.find((n) => n.id === id)?.rows?.map(({ line: _, ...r }) => r);

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

/**
 * Diagnostics from before ER tables that have no hint (see the it.fails below). The fuzz tests let these through so
 * they can check every other diagnostic.
 */
const KNOWN_HINTLESS = [/^The layout block must be at the top level/, /must be at the top level$/, /^Expected "," or "\]" in attribute list$/, /^Attribute ".*" has no value$/, /^Unexpected text after "\}"$/];
const needsHint = (message: string) => !KNOWN_HINTLESS.some((re) => re.test(message));

describe('ER parser: fuzz', () => {
  const FRAGMENTS = [
    'kind er',
    'kind graph',
    'users {',
    'users: Users {',
    'teams { id: uuid [pk]; name: text }',
    't {}',
    '{',
    '}',
    '}}',
    '{ {',
    '  id: uuid [pk]',
    '  email: text [unique, note: "login; lower"]',
    '  "first name": text',
    '  "unterminated: text',
    '  a: int [pk',
    '  b: numeric(10, 2) [fk, null]',
    '  c: text[]',
    '  d: [pk]',
    '  e:',
    '  : int',
    '  名前: text',
    '  é',
    '  x -> y',
    '  group g {',
    '  layout {',
    'group g {',
    'group users {',
    'users.id -> teams.id',
    'users.team_id -> teams.id: places [card: "0..n:1"]',
    'users.nope -> teams.id',
    'a.b.c -> d',
    'users.id -> users.id',
    'users -> users',
    't.x <-> t.y [card: "garbage"]',
    'x [shape: cylinder] { id: int }',
    'layout {',
    '  users: 10, 20',
    'title "ER"',
    'direction down',
    '# a comment {',
    'name: "label {" { id: int }',
    `  t: ${'varchar(255) '.repeat(60)}`,
    '  "\\"": int',
    '  ;;;',
    'u { a: int; b: int } }',
    'v {{ a: int }}',
    'w { a: "x;y"; b: int [note: "}"] }',
  ];

  it('never throws on random lines, and every diagnostic has a hint and a position in the source', () => {
    const r = rng(20261204);
    for (let iter = 0; iter < 600; iter++) {
      const n = 1 + r.int(14);
      const lines = Array.from({ length: n }, () => r.pick(FRAGMENTS));
      if (r.next() < 0.5) lines.unshift('kind er');
      const src = lines.join(r.next() < 0.1 ? '\r\n' : '\n');
      let d: Diagram;
      expect(() => (d = parse(src).diagram), src).not.toThrow();
      for (const diag of d!.diagnostics) {
        if (needsHint(diag.message)) expect(diag.hint, `${diag.message}\n--- in ---\n${src}`).toBeTruthy();
        expect(diag.line, src).toBeGreaterThanOrEqual(1);
        expect(diag.line, src).toBeLessThanOrEqual(n + 1);
        expect(diag.col, src).toBeGreaterThanOrEqual(1);
      }
      // the model's invariant: rows exactly on tables
      for (const node of d!.nodes) expect(!!node.rows, `${node.id}\n${src}`).toBe(node.shape === 'table');
      // an edge's rows belong to its tables
      for (const e of d!.edges) {
        if (e.fromRow) expect(d!.nodes.find((x) => x.id === e.from)!.rows!.some((x) => x.name === e.fromRow), src).toBe(true);
        if (e.toRow) expect(d!.nodes.find((x) => x.id === e.to)!.rows!.some((x) => x.name === e.toRow), src).toBe(true);
      }
    }
  });

  it('never throws on random characters, and still gives every diagnostic a hint', () => {
    const r = rng(7);
    const alphabet = 'ab.:;{}[]"\\# \n\t->_pkfnul,é名';
    for (let iter = 0; iter < 400; iter++) {
      const src = 'kind er\n' + Array.from({ length: r.int(120) }, () => r.pick([...alphabet])).join('');
      let d: Diagram;
      expect(() => (d = parse(src).diagram), JSON.stringify(src)).not.toThrow();
      for (const diag of d!.diagnostics) if (needsHint(diag.message)) expect(diag.hint, `${diag.message} in ${JSON.stringify(src)}`).toBeTruthy();
    }
  });

  // BUG (pre-existing, not ER-specific, but met through table bodies and importer output): five parser diagnostics
  // have no hint, against AGENTS.md's rule. Repros: `group g {\n  layout {\n  }\n}`, `group g {\n  direction down\n}`,
  // `a [color: red blue]`, `a [color: ]`, `group g { } x`.
  it('gives a hint with every diagnostic, including the older ones', () => {
    for (const src of ['group g {\n  layout {\n  }\n}\n', 'group g {\n  direction down\n}\n', 'a [color: ]\n', 'group g { } x\n']) {
      const d = parse(src).diagram;
      expect(d.diagnostics.length, src).toBeGreaterThan(0);
      for (const diag of d.diagnostics) expect(diag.hint, `${diag.message} in ${JSON.stringify(src)}`).toBeTruthy();
    }
  });
});

describe('ER parser: bodies', () => {
  it('explains a body that is never closed, at the end of the file and before a group', () => {
    const end = parse('kind er\nt {\n  a: int\n').diagram;
    expect(end.diagnostics).toMatchObject([{ severity: 'error', message: 'Table "t" is never closed', line: 2 }]);
    expect(rowsOf(end, 't')).toEqual([{ name: 'a', type: 'int' }]);
    const group = parse('kind er\nt {\n  a: int\ngroup g {\n  u\n}\n').diagram;
    expect(group.diagnostics.map((d) => d.message)).toEqual(['Table "t" is never closed']);
    expect(group.diagnostics[0].hint).toMatch(/line 2 opens it/);
    // the group after it is read as a group
    expect(group.groups.map((g) => g.id)).toEqual(['g']);
    expect(group.nodes.find((n) => n.id === 'u')!.parent).toBe('g');
  });

  it('explains a one-line body without its closing brace, and text after it', () => {
    expect(messages('kind er\nt { a: int\n')).toEqual(['error: Table "t" has rows after "{"']);
    expect(messages('kind er\nt { a: int } trailing\n')).toEqual(['error: Unexpected text after "}"']);
  });

  it('reads one-line bodies with empty rows, semicolons in quotes and braces in notes', () => {
    const d = parse('kind er\na { ; id: int ;; }\nb { x: "a;b"; y: int [note: "} and ;"] }\nc {}\nd { }\n').diagram;
    expect(d.diagnostics).toEqual([]);
    expect(rowsOf(d, 'a')).toEqual([{ name: 'id', type: 'int' }]);
    expect(rowsOf(d, 'b')).toEqual([
      { name: 'x', type: 'a;b' },
      { name: 'y', type: 'int', note: '} and ;' },
    ]);
    expect(rowsOf(d, 'c')).toEqual([]);
    expect(rowsOf(d, 'd')).toEqual([]);
  });

  // BUG: a stray second "}" after a one-line body is read into the last row's type ("int }") with no diagnostic.
  it('flags a second closing brace after a one-line body', () => {
    const d = parse('kind er\nt { a: int } }\n').diagram;
    expect(rowsOf(d, 't')).toEqual([{ name: 'a', type: 'int' }]);
  });

  it('reads tables inside (nested) groups, and puts their rows on the table', () => {
    const d = parse('kind er\ngroup outer {\n  group inner {\n    t {\n      id: int [pk]\n    }\n    u { id: int }\n  }\n}\nu.id -> t.id\n').diagram;
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes.map((n) => [n.id, n.parent, n.rows!.length])).toEqual([
      ['t', 'inner', 1],
      ['u', 'inner', 1],
    ]);
    expect(d.edges[0]).toMatchObject({ from: 'u', fromRow: 'id', to: 't', toRow: 'id' });
  });

  it('reports a table with the id of a group as a duplicate, with a hint', () => {
    const d = parse('kind er\ngroup t {\n  t { id: int }\n}\n').diagram;
    expect(d.diagnostics).toHaveLength(1);
    expect(d.diagnostics[0]).toMatchObject({ severity: 'error', message: 'Duplicate id "t"' });
    expect(d.diagnostics[0].hint).toBeTruthy();
  });

  it('needs quotes for names that are not plain words (unicode, spaces, dots), and reads them quoted', () => {
    const bare = parse('kind er\nt { é: text; 名前: text }\n').diagram;
    expect(bare.diagnostics.map((d) => d.message)).toEqual(['Cannot read row "é: text"', 'Cannot read row "名前: text"']);
    for (const d of bare.diagnostics) expect(d.hint).toMatch(/Quote names/);
    const quoted = parse('kind er\nt { "é": text; "名前": text [pk]; "a.b": int; "with space": int; "say \\"hi\\"": int }\n').diagram;
    expect(quoted.diagnostics).toEqual([]);
    expect(quoted.nodes[0].rows!.map((r) => r.name)).toEqual(['é', '名前', 'a.b', 'with space', 'say "hi"']);
  });

  it('keeps very long types and many rows', () => {
    const type = 'varchar(255) '.repeat(400).trim();
    const rows = Array.from({ length: 300 }, (_, i) => `  c${i}: ${i === 7 ? type : 'int'}`);
    const d = parse(`kind er\nt {\n${rows.join('\n')}\n}\n`).diagram;
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes[0].rows).toHaveLength(300);
    expect(d.nodes[0].rows![7].type).toBe(type);
    const g = tableGeometry(d.nodes[0]);
    expect(g.w).toBeGreaterThan(1000);
    expect(Number.isFinite(g.h)).toBe(true);
  });

  it('closes a multi-line body at a row that ends in "{", with an error that says how', () => {
    const d = parse('kind er\nt {\n  meta: jsonb {\n}\n').diagram;
    expect(d.diagnostics[0]).toMatchObject({ severity: 'error', message: 'Table "t" is never closed', line: 3 });
    expect(d.diagnostics.every((x) => x.hint)).toBe(true);
  });

  it('rejects edges and layout blocks inside a table body', () => {
    expect(messages('kind er\nt {\n  a -> b\n}\n')).toEqual(["error: Edges can't go inside a table"]);
    expect(messages('kind er\nt {\n  a.x ..> b\n}\n')).toEqual(["error: Edges can't go inside a table"]);
    const lay = parse('kind er\nt {\n  id: int\nlayout {\n  t: 1, 2\n}\n').diagram;
    expect(lay.diagnostics.map((d) => d.message)).toEqual(['Table "t" is never closed']);
    expect(lay.positions.t).toEqual({ x: 1, y: 2 });
  });
});

describe('ER parser: table.row ends vs dotted ids', () => {
  it('prefers the longest table prefix: a.b.c is row c of table a.b when a.b is a table', () => {
    const d = parse('kind er\na { b: int }\na.b { c: int }\nx { id: int }\nx.id -> a.b.c\nx.id -> a.b\n').diagram;
    expect(d.diagnostics).toEqual([]);
    expect(d.edges.map((e) => [e.to, e.toRow])).toEqual([
      ['a.b', 'c'],
      // a node whose id is exactly the end wins over the row b of table a
      ['a.b', undefined],
    ]);
  });

  it('reads a row whose quoted name has a dot through the shorter table id', () => {
    const d = parse('kind er\nt { "a.b": int }\nu { id: int }\nt.a.b -> u.id\n').diagram;
    expect(d.diagnostics).toEqual([]);
    expect(d.edges[0]).toMatchObject({ from: 't', fromRow: 'a.b' });
  });

  it('leaves a group with a dotted id alone', () => {
    const d = parse('kind er\nt { g: int }\ngroup t.g {\n  x\n}\ny -> t.g\n').diagram;
    expect(d.diagnostics).toEqual([]);
    expect(d.edges[0]).toMatchObject({ to: 't.g' });
    expect(d.edges[0].toRow).toBeUndefined();
  });

  it('suggests the row with other case, and lists the rows of a table with none matching', () => {
    const d = parse('kind er\nusers { id: int }\nteams { id: int }\nusers.ID -> teams.id\nusers.id.x -> teams\n').diagram;
    expect(d.diagnostics.map((x) => [x.message, x.hint])).toEqual([
      ['Table "users" has no row "ID"', expect.stringMatching(/Did you mean "id"\?/)],
      ['Table "users" has no row "id.x"', expect.stringMatching(/Its rows: id\./)],
    ]);
    // the edges still draw, at the table
    expect(d.edges.map((e) => [e.from, e.fromRow])).toEqual([
      ['users', undefined],
      ['users', undefined],
    ]);
  });

  it('resolves rows of a table declared after the edge, and in a group', () => {
    const d = parse('kind er\no.uid -> u.id\ngroup g {\n  u { id: int [pk] }\n}\no { uid: int [fk] }\n').diagram;
    expect(d.diagnostics).toEqual([]);
    expect(d.edges[0]).toMatchObject({ from: 'o', fromRow: 'uid', to: 'u', toRow: 'id', arrowStart: 'zero-or-many', arrowEnd: 'one' });
  });

  it('keeps the written ends in edge ids for chains and fan-outs', () => {
    const d = parse('kind er\na { x: int }\nb { id: int }\nc { id: int }\na.x -> b.id & c.id\nb.id -> a.x -> c\n').diagram;
    expect(d.edges.map((e) => e.id)).toEqual(['a.x->b.id', 'a.x->c.id', 'b.id->a.x', 'a.x->c']);
    expect(d.edges[3]).toMatchObject({ from: 'a', fromRow: 'x', to: 'c' });
  });
});

// ---------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------

const ER = `kind er
# the schema
users: Users {   # people
  id: uuid [pk]
  # keys
  team_id: uuid [fk]  # the team
}
teams { id: uuid [pk]; name: text }  # orgs
users.team_id -> teams.id  # belongs
`;

/** Apply, and require that the result parses with no diagnostics the input didn't have. */
function edit(src: string, op: EditOp) {
  const out = applyEdit(src, op);
  expect(newDiagnostics(src, out), out).toEqual([]);
  return out;
}

describe('ER edits: rows', () => {
  it('keeps comments when adding, updating and removing rows', () => {
    let s = edit(ER, { op: 'add_row', table: 'users', name: 'email', type: 'text', unique: true });
    s = edit(s, { op: 'update_row', table: 'users', name: 'team_id', type: 'bigint' });
    s = edit(s, { op: 'add_row', table: 'teams', name: 'plan', type: 'text' });
    s = edit(s, { op: 'remove_row', table: 'teams', name: 'name' });
    expect(s).toBe(`kind er
# the schema
users: Users {   # people
  id: uuid [pk]
  # keys
  team_id: bigint [fk]  # the team
  email: text [unique]
}
teams { id: uuid [pk]; plan: text }  # orgs
users.team_id -> teams.id  # belongs
`);
  });

  it('prints names and types that need quoting so they read back as written', () => {
    const cases: Array<{ name: string; type?: string; note?: string }> = [
      { name: 'first name', type: 'text' },
      { name: 'a;b', type: 'text' },
      { name: 'a\\b', type: 'int' },
      { name: '名前', type: 'text' },
      { name: '2fa', type: 'bool' },
      { name: 'x', type: 'char#1' },
      { name: 'y', type: 'http://x' },
      { name: 'z', type: 'a"b' },
      { name: 'n', note: 'a] "b" \\ c\nline two' },
      { name: 'arr', type: 'text[]' },
      { name: 'num', type: 'numeric(10, 2)' },
    ];
    for (const target of ['users', 'teams']) {
      for (const c of cases) {
        const out = edit(ER, { op: 'add_row', table: target, ...c });
        const row = parse(out).diagram.nodes.find((n) => n.id === target)!.rows!.find((r) => r.name === c.name);
        expect(row, `${target} ${JSON.stringify(c)}\n${out}`).toMatchObject(c);
      }
    }
  });

  // BUG: printRow doesn't quote a type with ";", so in a one-line body the row splits in two (silently: no diagnostic).
  // Repro: applyEdit('kind er\nteams { id: int }', {op: 'add_row', table: 'teams', name: 'kind', type: "enum('a;b')"})
  //   → teams { id: int; kind: enum('a;b') } → rows id, kind (type "enum('a"), b (type "')").
  it('adds a row whose type has ";" to a one-line body', () => {
    const out = applyEdit('kind er\nteams { id: int }\n', { op: 'add_row', table: 'teams', name: 'kind', type: "enum('a;b')" });
    expect(rowsOf(parse(out).diagram, 'teams')).toEqual([
      { name: 'id', type: 'int' },
      { name: 'kind', type: "enum('a;b')" },
    ]);
  });

  // BUG: a type ending in "{" isn't quoted, so the row line reads as the start of a block and the table is
  // "never closed". Repro: add_row {table: 'users', name: 'meta', type: 'jsonb {'} on a multi-line body.
  it('adds a row whose type ends with "{" to a multi-line body', () => {
    edit(ER, { op: 'add_row', table: 'users', name: 'meta', type: 'jsonb {' });
  });

  // BUG: add_row/update_row accept a type with a line break and write it raw, splitting the row over two lines (the
  // second becomes a row of its own). Names are checked for line breaks (checkRowName); types and their printing aren't.
  it('refuses (or escapes) a type with a line break', () => {
    let out: string | undefined;
    try {
      out = applyEdit(ER, { op: 'add_row', table: 'users', name: 'kind', type: 'a\nb' });
    } catch {
      return; // an EditError is fine
    }
    expect(rowsOf(parse(out).diagram, 'users')!.map((r) => r.name)).toEqual(['id', 'team_id', 'kind']);
  });

  it('adds rows to implicit tables, tables in groups, empty bodies and bodies with only comments', () => {
    expect(edit('kind er\na -> b\n', { op: 'add_row', table: 'a', name: 'id', type: 'int', pk: true })).toBe('kind er\na {\n  id: int [pk]\n}\na -> b\n');
    expect(edit('kind er\ngroup g {\n  a: A [color: blue]\n}\n', { op: 'add_row', table: 'a', name: 'id', type: 'int' })).toBe(
      'kind er\ngroup g {\n  a: A [color: blue] {\n    id: int\n  }\n}\n',
    );
    expect(edit('kind er\nt {\n}\n', { op: 'add_row', table: 't', name: 'id' })).toBe('kind er\nt {\n  id\n}\n');
    expect(edit('kind er\nt {}\n', { op: 'add_row', table: 't', name: 'id' })).toBe('kind er\nt { id }\n');
    expect(edit('kind er\nt {\n  # nothing yet\n}\n', { op: 'add_row', table: 't', name: 'id' })).toBe('kind er\nt {\n  # nothing yet\n  id\n}\n');
    // a graph node becomes a table
    const graph = edit('a -> b\n', { op: 'add_row', table: 'a', name: 'id' });
    expect(parse(graph).diagram.nodes.find((n) => n.id === 'a')!.shape).toBe('table');
  });

  it('moves a one-line body onto lines of its own when it gets long, inside a group, keeping its comment', () => {
    const out = edit('kind er\ngroup g {\n  t { id: int }  # c\n}\n', { op: 'add_row', table: 't', name: 'x'.repeat(100), type: 'int' });
    expect(out).toBe(`kind er\ngroup g {\n  t {  # c\n    id: int\n    ${'x'.repeat(100)}: int\n  }\n}\n`);
  });

  // BUG: add_row with `after` inserts right before the next row, i.e. after the comment that belongs to that row,
  // so the comment ends up describing the new row. Repro: t { a, # about b, b } + add_row x after a → a, # about b, x, b.
  it('keeps the comment above a row with that row when adding a row after the one before it', () => {
    const out = applyEdit('kind er\nt {\n  a: int\n  # about b\n  b: int\n}\n', { op: 'add_row', table: 't', name: 'x', after: 'a' });
    expect(out).toBe('kind er\nt {\n  a: int\n  x\n  # about b\n  b: int\n}\n');
  });

  it('renames a row in chains, fan-outs and reversed arrows, and leaves a node with the dotted id alone', () => {
    const src = 'kind er\na { id: int; x: int }\nb { id: int }\nc { id: int }\na.x -> b.id & c.id\nb.id -> a.x -> c.id\nc.id <- a.x\n';
    expect(edit(src, { op: 'update_row', table: 'a', name: 'x', newName: 'y' })).toBe(
      'kind er\na { id: int; y: int }\nb { id: int }\nc { id: int }\na.y -> b.id & c.id\nb.id -> a.y -> c.id\nc.id <- a.y\n',
    );
    const dotted = 'kind er\na { x: int }\na.x [shape: rect]\nb -> a.x\n';
    expect(edit(dotted, { op: 'update_row', table: 'a', name: 'x', newName: 'y' })).toBe('kind er\na { y: int }\na.x [shape: rect]\nb -> a.x\n');
  });

  // Was a bug when these tests were written (the edges came back as `users.team id -> teams.id`, which doesn't parse);
  // fixed in the working tree while testing.
  it('does not write unparseable edges when renaming a connected row to a name with a space', () => {
    let out: string;
    try {
      out = applyEdit(ER, { op: 'update_row', table: 'users', name: 'team_id', newName: 'team id' });
    } catch (e) {
      expect((e as { hint?: string }).hint).toBeTruthy();
      return;
    }
    expect(newDiagnostics(ER, out)).toEqual([]);
  });

  // BUG: add_edge accepts an end `table.row name` for a row whose name has a space (requireRowRef finds the row) and
  // writes `a.first name -> b.id`, which doesn't parse.
  it('refuses an edge end at a row whose name has a space', () => {
    const src = 'kind er\na { "first name": text }\nb { id: int }\n';
    expect(() => applyEdit(src, { op: 'add_edge', from: 'a.first name', to: 'b.id' })).toThrow();
  });

  it('removes rows with every edge at them, keeping implicit endpoints declared and other ends of a fan-out', () => {
    expect(edit('kind er\nt { id: int; x: int }  # c\nt.x -> other\n', { op: 'remove_row', table: 't', name: 'x' })).toBe('kind er\nt { id: int }  # c\nother\n');
    expect(edit('kind er\na { id: int; x: int }\nb { id: int }\nc { id: int }\na.x -> b.id & c.id  # keep\n', { op: 'remove_row', table: 'b', name: 'id' })).toBe(
      'kind er\na { id: int; x: int }\nb {}\nc { id: int }\na.x -> c.id  # keep\n',
    );
    expect(edit('kind er\na { id: int; x: int }\nb { id: int }\nc { id: int }\nb.id -> a.x -> c.id\n', { op: 'remove_row', table: 'a', name: 'x' })).toBe(
      'kind er\na { id: int }\nb { id: int }\nc { id: int }\n',
    );
    // a row edge isn't a table-level edge: those stay
    expect(edit('kind er\na { id: int; x: int }\nb { id: int }\na -> b\na.x -> b.id\n', { op: 'remove_row', table: 'a', name: 'x' })).toBe('kind er\na { id: int }\nb { id: int }\na -> b\n');
  });

  it('explains bad row operations with hints', () => {
    const cases: EditOp[] = [
      { op: 'add_row', table: 'users', name: 'x', after: 'nope' },
      { op: 'add_row', table: 'nope', name: 'x' },
      { op: 'add_row', table: 'users', name: '' },
      { op: 'add_row', table: 'users', name: '   ' },
      { op: 'add_row', table: 'users', name: 'a\nb' },
      { op: 'update_row', table: 'users', name: 'id', newName: 'team_id' },
      { op: 'update_row', table: 'users', name: 'id', newName: 'bad"name' },
      { op: 'update_row', table: 'teams', name: 'nope' },
      { op: 'remove_row', table: 'users', name: 'nope' },
      { op: 'remove_row', table: 'nope', name: 'id' },
    ];
    for (const op of cases) {
      let err: unknown;
      try {
        applyEdit(ER, op);
      } catch (e) {
        err = e;
      }
      expect(err, JSON.stringify(op)).toBeInstanceOf(Error);
      expect((err as { hint?: string }).hint, JSON.stringify(op)).toBeTruthy();
    }
    expect(() => applyEdit('kind graph\na [shape: cylinder]\n', { op: 'update_row', table: 'a', name: 'x' })).toThrow(/"a" is not a table/);
  });
});

describe('ER edits: tables', () => {
  it('renames a table in edges and the layout block, without touching ids that only start with it', () => {
    const src = 'kind er\nt { id: int }\ntt { id: int }\ntt.id -> t.id\nlayout {\n  tt: 3, 4\n  t: 1, 2\n}\n';
    expect(edit(src, { op: 'rename_node', id: 't', newId: 'x' })).toBe('kind er\nx: t { id: int }\ntt { id: int }\ntt.id -> x.id\nlayout {\n  tt: 3, 4\n  x: 1, 2\n}\n');
  });

  it('renames a table with a dotted id, carrying its rows\' edges', () => {
    const src = 'kind er\na.b { id: int }\nc { id: int }\nc.id -> a.b.id\nc.id -> a.b\n';
    expect(edit(src, { op: 'rename_node', id: 'a.b', newId: 'ab' })).toBe('kind er\nab: a.b { id: int }\nc { id: int }\nc.id -> ab.id\nc.id -> ab\n');
  });

  // BUG: rename_node allows a new id that equals another table's row reference ("a.id" while table a has a row id).
  // Ids win over rows, so the other edges silently change meaning: `b.id -> a.id` (row id of a) becomes
  // `a.id.id -> a.id`, now pointing at the renamed table itself instead of a's row.
  it('refuses a new id that shadows a table.row reference', () => {
    const src = 'kind er\na { id: int }\nb { id: int }\nb.id -> a.id\n';
    let out: string;
    try {
      out = applyEdit(src, { op: 'rename_node', id: 'b', newId: 'a.id' });
    } catch {
      return;
    }
    const e = parse(out).diagram.edges[0];
    expect([e.to, e.toRow]).toEqual(['a', 'id']);
  });

  it('removes a table with its body, its row edges and its layout entry, keeping group comments', () => {
    const src = 'kind er\ngroup g {\n  # tables\n  t {\n    id: int\n  }\n  u { id: int }\n}\nu.id -> t.id\nx -> t & u\nlayout {\n  t: 1, 2\n}\n';
    // x was implicit: it gets a declaration of its own, as when its last edge goes
    expect(edit(src, { op: 'remove_node', id: 't' })).toBe('kind er\ngroup g {\n  # tables\n  u { id: int }\n}\nx\nx -> u\nlayout {\n}\n');
  });

  it('removes a group of tables with keepMembers false, with every edge at their rows', () => {
    const src = 'kind er\ngroup g {\n  t {\n    id: int\n  }\n  u { id: int }\n}\nv { id: int; t_id: int }\nv.t_id -> t.id\nu.id -> v.id\nv -> g\n';
    expect(edit(src, { op: 'remove_group', id: 'g', keepMembers: false })).toBe('kind er\nv { id: int; t_id: int }\n');
  });

  it('unwraps a group of tables, re-indenting multi-line bodies and their comments', () => {
    const src = 'kind er\ngroup g {\n    t {\n      id: int  # pk\n      # more\n    }\n}\n';
    expect(edit(src, { op: 'remove_group', id: 'g' })).toBe('kind er\nt {\n  id: int  # pk\n  # more\n}\n');
  });

  it('moves tables into, between and out of groups whole', () => {
    let s = edit(ER, { op: 'add_group', id: 'core', label: 'Core', members: ['users', 'teams'] });
    expect(parse(s).diagram.nodes.map((n) => [n.id, n.parent, n.rows!.length])).toEqual([
      ['users', 'core', 2],
      ['teams', 'core', 2],
    ]);
    s = edit(s, { op: 'add_group', id: 'other' });
    s = edit(s, { op: 'update_node', id: 'users', group: 'other' });
    s = edit(s, { op: 'update_node', id: 'teams', group: null });
    const d = parse(s).diagram;
    expect(d.nodes.map((n) => [n.id, n.parent, n.rows!.length])).toEqual([
      ['users', 'other', 2],
      ['teams', null, 2],
    ]);
    expect(s).toContain('  users: Users {   # people\n    id: uuid [pk]\n    # keys\n    team_id: uuid [fk]  # the team\n  }');
    expect(s).toContain('teams { id: uuid [pk]; name: text }  # orgs');
  });

  it('updates a table\'s label and attributes keeping its body, quoting labels with braces', () => {
    const s = edit(ER, { op: 'update_node', id: 'teams', label: 'Teams {x}', attrs: { color: 'blue' } });
    expect(s).toContain('teams: "Teams {x}" [color: blue] { id: uuid [pk]; name: text }  # orgs');
    expect(parse(s).diagram.nodes.find((n) => n.id === 'teams')!.label).toBe('Teams {x}');
  });

  // BUG: printAttrs (edits.ts) doesn't quote values with a line break, so update_node with attrs {note: "a\nb"}
  // writes `t [note: a` / `b] { … }` over two lines, which doesn't parse. The SQL importer hits the same with
  // multi-line table comments (see er-interop-extra.test.ts).
  it('writes a note with a line break that parses back', () => {
    const out = applyEdit('kind er\nt { id: int }\n', { op: 'update_node', id: 't', attrs: { note: 'line one\nline two' } });
    expect(parse(out).diagram.diagnostics).toEqual([]);
    expect(parse(out).diagram.nodes[0].note).toBe('line one\nline two');
  });
});

describe('ER edits: random sequences', () => {
  it('keep the source parsing with no new diagnostics, and the model in step with the operations', () => {
    const r = rng(42);
    const NAMES = ['id', 'user_id', 'team_id', 'email', 'created_at', 'first name', 'kind', 'n2'];
    const TYPES = [undefined, 'int', 'uuid', 'text[]', 'numeric(10, 2)', 'timestamp with time zone', 'a"b'];
    for (let run = 0; run < 25; run++) {
      let src = 'kind er\n# schema\nusers {\n  id: uuid [pk]\n}\nteams { id: uuid [pk] }  # one line\ngroup g {\n  orders {\n    id: int [pk]  # key\n  }\n}\n';
      for (let step = 0; step < 30; step++) {
        const d = parse(src).diagram;
        const tables = d.nodes.filter((n) => n.rows);
        const t = r.pick(tables);
        const rows = t.rows!.map((x) => x.name);
        const plainRows = (n: (typeof tables)[number]) => n.rows!.map((x) => x.name).filter((x) => /^[A-Za-z_]\w*$/.test(x));
        const choice = r.int(9);
        let op: EditOp;
        if (choice < 3) {
          op = { op: 'add_row', table: t.id, name: r.pick(NAMES) + (r.next() < 0.5 ? '' : String(r.int(50))), type: r.pick(TYPES), pk: r.next() < 0.2, fk: r.next() < 0.3, nullable: r.next() < 0.3, ...(rows.length && r.next() < 0.5 ? { after: r.pick(rows) } : {}) };
        } else if (choice < 5 && rows.length) {
          op = { op: 'update_row', table: t.id, name: r.pick(rows), ...(r.next() < 0.5 ? { newName: `r${step}_${run}` } : {}), type: r.pick([...TYPES, null]), unique: r.next() < 0.5, note: r.next() < 0.3 ? 'a note; with "quotes"' : undefined };
        } else if (choice < 6 && rows.length) {
          op = { op: 'remove_row', table: t.id, name: r.pick(rows) };
        } else if (choice < 8) {
          const u = r.pick(tables);
          const a = plainRows(t);
          const b = plainRows(u);
          op = { op: 'add_edge', from: a.length && r.next() < 0.8 ? `${t.id}.${r.pick(a)}` : t.id, to: b.length && r.next() < 0.8 ? `${u.id}.${r.pick(b)}` : u.id, ...(r.next() < 0.3 ? { arrow: '..>' as const } : {}) };
        } else if (r.next() < 0.5) {
          op = { op: 'update_node', id: t.id, group: t.parent ? null : 'g' };
        } else {
          const fresh = `t${run}_${step}`;
          op = r.next() < 0.5 ? { op: 'rename_node', id: t.id, newId: fresh } : { op: 'add_node', id: fresh, group: r.next() < 0.5 ? 'g' : null };
        }
        let out: string;
        try {
          out = applyEdit(src, op);
        } catch (e) {
          // a refusal must explain itself
          expect((e as { hint?: string }).hint, `${JSON.stringify(op)}\n${src}`).toBeTruthy();
          continue;
        }
        // A row made both pk and nullable by the operation is warned about, rightly.
        expect(newDiagnostics(src, out).filter((m) => !/is a primary key and nullable/.test(String(m))), `${JSON.stringify(op)}\n--- before ---\n${src}\n--- after ---\n${out}`).toEqual([]);
        const after = parse(out).diagram;
        if (op.op === 'add_row') expect(after.nodes.find((n) => n.id === op.table)!.rows!.some((x) => x.name === op.name)).toBe(true);
        if (op.op === 'remove_row') expect(after.nodes.find((n) => n.id === op.table)!.rows!.some((x) => x.name === op.name)).toBe(false);
        if (op.op === 'update_row' && op.newName) expect(after.nodes.find((n) => n.id === op.table)!.rows!.some((x) => x.name === op.newName)).toBe(true);
        // every row edge still has its row
        for (const e of after.edges) {
          if (e.fromRow) expect(after.nodes.find((n) => n.id === e.from)!.rows!.some((x) => x.name === e.fromRow)).toBe(true);
          if (e.toRow) expect(after.nodes.find((n) => n.id === e.to)!.rows!.some((x) => x.name === e.toRow)).toBe(true);
        }
        // comments survive
        expect(out).toContain('# schema');
        src = out;
      }
    }
  });

  it('applyEdits names the failing operation and returns the final diagnostics', () => {
    const ok = applyEdits(ER, [
      { op: 'add_node', id: 'orders' },
      { op: 'add_row', table: 'orders', name: 'id', type: 'bigint', pk: true },
      { op: 'add_row', table: 'orders', name: 'user_id', type: 'uuid', fk: true },
      { op: 'add_edge', from: 'orders.user_id', to: 'users.id' },
      { op: 'update_row', table: 'users', name: 'id', newName: 'user_id' },
      { op: 'remove_row', table: 'teams', name: 'name' },
    ]);
    expect(ok.diagnostics).toEqual([]);
    expect(ok.source).toContain('orders.user_id -> users.user_id');
    expect(() =>
      applyEdits(ER, [
        { op: 'add_row', table: 'users', name: 'x' },
        { op: 'add_row', table: 'users', name: 'x' },
      ]),
    ).toThrow(/^Operation 2 \(add_row\): Table "users" already has a row "x"/);
  });
});

// ---------------------------------------------------------------------------
// Layout and rendering
// ---------------------------------------------------------------------------

/** A random ER diagram: tables in and out of a group, row and table edges of every arrow, notes, a direction. */
function randomEr(seed: number) {
  const r = rng(seed);
  const n = 1 + r.int(7);
  const tables = Array.from({ length: n }, (_, i) => ({ id: `t${i}`, rows: Array.from({ length: r.int(6) }, (_, j) => `c${j}`) }));
  const dir = r.pick(['right', 'down', 'left', 'up'] as const);
  const lines = ['kind er', `direction ${dir}`];
  const grouped = r.next() < 0.5;
  const body = (t: (typeof tables)[number], ind: string) => [
    `${ind}${t.id} {`,
    ...t.rows.map((c, j) => `${ind}  ${c}: int${j === 0 ? ' [pk]' : r.next() < 0.3 ? ' [fk, null, note: "a fairly long note that wraps onto more than one line in the table"]' : ''}`),
    `${ind}}`,
  ];
  if (grouped) lines.push('group g {', ...tables.filter((_, k) => k % 2 === 0).flatMap((t) => body(t, '  ')), '}');
  lines.push(...tables.filter((_, k) => !grouped || k % 2 === 1).flatMap((t) => body(t, '')));
  for (let i = r.int(10); i > 0; i--) {
    const a = r.pick(tables);
    const b = r.pick(tables);
    const end = (t: typeof a) => (t.rows.length && r.next() < 0.8 ? `${t.id}.${r.pick(t.rows)}` : t.id);
    lines.push(`${end(a)} ${r.pick(['->', '..>', '--', '<->', '<-'])} ${end(b)}`);
  }
  if (grouped && r.next() < 0.3) lines.push('t1 -> g');
  return { src: lines.join('\n') + '\n', pin: r.next() < 0.4 ? { t0: { x: Math.round(r.next() * 600 - 300), y: Math.round(r.next() * 600 - 300) } } : undefined };
}

function checkRoutes(d: Diagram, layout: Layout, src: string) {
  expect(JSON.stringify(layout), src).not.toMatch(/null|NaN/);
  for (const e of d.edges) {
    const pts = layout.edges[e.id]?.points;
    expect(pts, `${e.id}\n${src}`).toBeDefined();
    expect(pts.length, `${e.id}\n${src}`).toBeGreaterThanOrEqual(2);
    const ends = [
      [pts[0], e.from, e.fromRow],
      [pts[pts.length - 1], e.to, e.toRow],
    ] as const;
    for (const [p, id, row] of ends) {
      const box = layout.nodes[id] ?? layout.groups[id];
      const node = d.nodes.find((x) => x.id === id);
      if (row && node) {
        // a row edge ends at its row (at the middle, or a few px off it when several lines share the row's side), on
        // the left or right border
        expect(Math.abs(p.y - (box.y + rowAnchor(node, row)!)), `${e.id} at ${id}.${row}\n${src}`).toBeLessThanOrEqual(ROW_HEIGHT / 2);
        expect(Math.min(Math.abs(p.x - box.x), Math.abs(p.x - box.x - box.w)), `${e.id} at ${id}.${row}\n${src}`).toBeLessThan(1);
      } else {
        // a table-level end at a table is on its header's side; others anywhere on the border
        if (node?.shape === 'table') {
          expect(p.y - box.y, `${e.id} at ${id}\n${src}`).toBeGreaterThanOrEqual(-0.5);
          expect(p.y - box.y, `${e.id} at ${id}\n${src}`).toBeLessThanOrEqual(TABLE_HEADER + 0.5);
        }
        const onX = Math.min(Math.abs(p.x - box.x), Math.abs(p.x - box.x - box.w)) < 1.5 && p.y > box.y - 1.5 && p.y < box.y + box.h + 1.5;
        const onY = Math.min(Math.abs(p.y - box.y), Math.abs(p.y - box.y - box.h)) < 1.5 && p.x > box.x - 1.5 && p.x < box.x + box.w + 1.5;
        expect(onX || onY, `${e.id} at ${id}: ${JSON.stringify(p)} not on ${JSON.stringify(box)}\n${src}`).toBe(true);
      }
    }
  }
  // the drawing covers every route
  const b = layoutBounds(layout);
  for (const e of Object.values(layout.edges))
    for (const p of e.points) {
      expect(p.x).toBeGreaterThanOrEqual(b.x - 0.5);
      expect(p.x).toBeLessThanOrEqual(b.x + b.w + 0.5);
      expect(p.y).toBeGreaterThanOrEqual(b.y - 0.5);
      expect(p.y).toBeLessThanOrEqual(b.y + b.h + 0.5);
    }
}

describe('ER layout invariants', () => {
  it('attaches row edges at their rows, and table edges on the border, for random diagrams (pinned too)', async () => {
    for (let seed = 1; seed <= 60; seed++) {
      const { src, pin } = randomEr(seed);
      const d = parse(src).diagram;
      expect(d.diagnostics, src).toEqual([]);
      const layout = await layoutDiagram(d);
      checkRoutes(d, layout, src);
      if (pin) {
        applyPinned(d, layout, pin);
        checkRoutes(d, layout, src);
      }
    }
  }, 60_000);

  it('sizes tables from their geometry, with every row inside the box', async () => {
    const { src } = randomEr(3);
    const d = parse(src).diagram;
    const layout = await layoutDiagram(d);
    for (const n of d.nodes) {
      const g = tableGeometry(n);
      expect([layout.nodes[n.id].w, layout.nodes[n.id].h]).toEqual([g.w, g.h]);
      for (const r of g.rows) expect(r.y + r.h).toBeLessThanOrEqual(g.h);
    }
  });

  it('keeps self references inside the drawing, on both sides when there are several', async () => {
    const src = `kind er\nt {\n${Array.from({ length: 10 }, (_, i) => `  c${i}: int`).join('\n')}\n}\nt.c9 -> t.c0\nt.c0 -> t.c9\n`;
    const d = parse(src).diagram;
    const layout = await layoutDiagram(d);
    checkRoutes(d, layout, src);
    const svg = renderSvg(d, layout);
    const [x, y, w, h] = svg.match(/viewBox="([^"]*)"/)![1].split(' ').map(Number);
    for (const e of Object.values(layout.edges))
      for (const p of e.points) {
        expect(p.x).toBeGreaterThan(x);
        expect(p.x).toBeLessThan(x + w);
        expect(p.y).toBeGreaterThan(y);
        expect(p.y).toBeLessThan(y + h);
      }
  });

  // Was a bug when these tests were written: a table-level self reference (`emp -> emp`, what Mermaid's
  // `EMPLOYEE ||--o{ EMPLOYEE` imports as) and a row referencing itself were routed out and straight back along one
  // line, [(162,30), (210,30), (162,30)], with both crow's feet on top of each other. Fixed in the working tree while
  // testing.
  it('draws a table-level self reference as a loop, not a line out and back', async () => {
    for (const src of ['kind er\nemp { id: int [pk]; boss: int }\nemp -> emp: manages\n', 'kind er\nt { c: int }\nt.c -> t.c\n']) {
      const d = parse(src).diagram;
      const layout = await layoutDiagram(d);
      const pts = layout.edges[d.edges[0].id].points;
      const distinct = new Set(pts.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`));
      expect(distinct.size, `${src}\n${JSON.stringify(pts)}`).toBeGreaterThanOrEqual(4);
    }
  });

  // BUG (minor): self references alternate sides, but a third one shares the lane of the first: with
  // t.c9 -> t.c0 (left), t.c0 -> t.c9 (right) and t.c1 -> t.c8 (right), the last two both run down x = 210, so their
  // vertical lines lie on top of each other and can't be told apart.
  it('gives self references on the same side their own lanes', async () => {
    const src = `kind er\nt {\n${Array.from({ length: 10 }, (_, i) => `  c${i}: int`).join('\n')}\n}\nt.c9 -> t.c0\nt.c0 -> t.c9\nt.c1 -> t.c8\n`;
    const d = parse(src).diagram;
    const layout = await layoutDiagram(d);
    const lanes = d.edges.map((e) => layout.edges[e.id].points[1].x);
    expect(new Set(lanes).size, JSON.stringify(lanes)).toBe(3);
  });
});

describe('ER rendering', () => {
  const WEIRD = `kind er
title "Weird & <names>"
group core "Core <&>" {
  users: "Users <admin> & co" [icon: lucide:user] {
    id: uuid [pk]
    "first name": text [note: "a <b> & \\"c\\""]
    "a.b": int
    "名前": text [unique]
    team_id: uuid [fk, null]
    tags: text[]
    amount: numeric(10, 2) [note: "line1\\nline2"]
    gen: "Map<string, int>"
  }
  teams { id: uuid [pk]; name: text }
}
a.b { id: int [pk] }
empty {}
users.team_id -> teams.id: "belongs <to>"
users.team_id -> a.b.id [card: "1..n:0..1"]
users.id -> users.team_id
users.a.b ..> teams.id
empty -> core
empty -> empty
`;

  it('renders valid XML in every theme, with every row hit-testable and text escaped', async () => {
    const d = parse(WEIRD).diagram;
    expect(d.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    const layout = await layoutDiagram(d);
    for (const theme of ['default', 'dark', 'mono', 'sketch']) {
      const svg = renderSvg(d, layout, { theme });
      expect(() => parseXml(svg), theme).not.toThrow();
      expect(svg, theme).not.toMatch(/NaN|undefined/);
      expect(svg).not.toContain('<admin>');
      expect(svg).toContain('Users &lt;admin&gt; &amp; co');
      for (const n of d.nodes)
        for (const r of n.rows!) {
          const id = `${n.id}.${r.name}`.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
          expect(svg, `${theme} ${n.id}.${r.name}`).toContain(`data-fd-kind="row" data-fd-id="${id}"`);
        }
    }
  });

  it('renders random ER diagrams in every theme as valid XML', async () => {
    for (let seed = 100; seed < 115; seed++) {
      const { src } = randomEr(seed);
      const r = await render(src);
      expect(r.diagnostics).toEqual([]);
      for (const theme of ['default', 'dark', 'mono', 'sketch']) {
        const svg = renderSvg(r.diagram, r.layout, { theme });
        expect(() => parseXml(svg), `${theme}\n${src}`).not.toThrow();
        expect(svg).not.toMatch(/NaN/);
      }
    }
  });

  it('draws a table narrower than its text when width is set, and taller when height is', async () => {
    const r = await render('kind er\nt [width: 60, height: 300] { id: int [pk]; a_very_long_column_name: varchar(255) [unique, fk] }\n');
    expect(r.diagnostics).toEqual([]);
    expect([r.layout.nodes.t.w, r.layout.nodes.t.h]).toEqual([60, 300]);
    expect(() => parseXml(r.svg)).not.toThrow();
  });
});

describe('ER describe()', () => {
  it('lists nested tables, quoted rows, escaped notes, empty tables and every edge', () => {
    const text = describeDiagram(parse('kind er\ngroup g "G" {\n  t: T { "a b": int [pk]; n: text [note: "x\\ny \\"q\\""] }\n}\ne {}\nt.n -> e\ne .. t\n').diagram);
    expect(text).toContain('Kind: er');
    expect(text).toContain('group g "G"\n    table t "T":\n      "a b": int [pk]\n      n: text [note: "x\\ny \\"q\\""]');
    expect(text).toContain('table e "e" (no rows)');
    expect(text).toContain('t.n->e (card 0..n:1)');
    expect(text).toContain('e->t (dashed, card 0..n:1)');
  });

  it('describes what it reads back: the rows it prints parse to the same rows', () => {
    const d = parse(WEIRD_ROWS).diagram;
    const text = describeDiagram(d);
    const body = text
      .split('\n')
      .filter((l) => /^ {4}\S/.test(l))
      .map((l) => l.trim());
    const again = parse(`kind er\nt {\n${body.map((l) => '  ' + l).join('\n')}\n}\n`).diagram;
    expect(again.diagnostics).toEqual([]);
    expect(rowsOf(again, 't')).toEqual(rowsOf(d, 't'));
  });
});

const WEIRD_ROWS = `kind er
t {
  id: uuid [pk]
  "first name": text [note: "a <b> & \\"c\\""]
  "a.b": int [fk, null]
  "名前": text [unique]
  tags: text[]
  amount: numeric(10, 2) [note: "line1\\nline2"]
  gen: "Map<string, int>"
  "x#y": "a # b"
}
`;
