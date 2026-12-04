/** The editor and `kind er`: table bodies in the code pane (highlighting, completion), on the canvas and in the inspector's ops. */
import { CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { StringStream } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { parse } from '@diagrammar/core';
import { describe, expect, it } from 'vitest';
import { CARD_PRESETS, addNodeOps, cardinalityOf, connectToNewNodeOps, deleteOps, duplicateOps, edgeLookOp, labelOp, tryApply } from '../src/lib/canvasOps';
import { completionContext as ctx, tableAt } from '../src/lib/cm/context';
import { diagrammarCompletion } from '../src/lib/cm/extensions';
import { diagrammarStreamParser as parser } from '../src/lib/cm/language';
import { layoutSignature } from '../src/lib/engine';
import { highlightSource } from '../src/lib/highlight';
import { elementsAtLine, elementsAtPos, hitKey, hitRow, type HitElement } from '../src/lib/model';

const SRC = `kind er
title "Billing"
users: Users [icon: lucide:user] {
  id: uuid [pk]
  email: text [unique, note: "login, lower-cased"]
  team_id: uuid [fk]   # the team
  deleted_at: timestamptz [null]
}
teams { id: uuid [pk]; name: text }
orders {
  id: uuid [pk]
  user_id: uuid [fk]
  total: numeric(10, 2)
  tags: text[]
}
users.team_id -> teams.id
orders.user_id -> users.id: places [card: "0..n:1"]
orders -> users
`;
const lines = SRC.split('\n');

/** Tokenize a whole document with the editor's highlighter: per line, [text, style] pairs (whitespace dropped). */
function tokenize(doc: string): Array<Array<[string, string | null]>> {
  const state = parser.startState!(2);
  return doc.split('\n').map((line) => {
    const out: Array<[string, string | null]> = [];
    if (!line) {
      parser.blankLine?.(state, 2);
      return out;
    }
    const stream = new StringStream(line, 4, 2);
    while (!stream.eol()) {
      const style = parser.token(stream, state);
      if (stream.current().trim()) out.push([stream.current(), style]);
      stream.start = stream.pos;
    }
    return out;
  });
}

describe('highlighting table bodies', () => {
  const toks = tokenize(SRC);
  it('colours a row: name as a property, type as a type, flags as modifiers', () => {
    expect(toks[3]).toEqual([
      ['id', 'propertyName'],
      [':', 'punctuation'],
      ['uuid', 'typeName'],
      ['[', 'squareBracket'],
      ['pk', 'modifier'],
      [']', 'squareBracket'],
    ]);
    expect(toks[4]).toContainEqual(['unique', 'modifier']);
    expect(toks[4]).toContainEqual(['note', 'propertyName']);
    expect(toks[4]).toContainEqual(['"login, lower-cased"', 'string']);
    expect(toks[5]).toContainEqual(['# the team', 'comment']);
    expect(toks[6]).toContainEqual(['null', 'modifier']);
  });
  it('keeps types with spaces, parens and [] whole', () => {
    expect(toks[12]).toContainEqual(['numeric(10, 2)', 'typeName']);
    expect(toks[13]).toContainEqual(['text[]', 'typeName']);
    expect(toks[13].some(([, s]) => s === 'squareBracket')).toBe(false);
  });
  it('opens the body at "{" and closes it at "}"', () => {
    expect(toks[2]).toContainEqual(['{', 'brace']);
    expect(toks[2][0]).toEqual(['users', 'variableName.definition']);
    expect(toks[7]).toEqual([['}', 'brace']]);
    // After the table, lines are nodes and edges again.
    expect(toks[15][0]).toEqual(['users.team_id', 'variableName']);
    expect(toks[15]).toContainEqual(['->', 'operator']);
    expect(toks[17][0]).toEqual(['orders', 'variableName']);
  });
  it('colours a one-line body: rows split by ";", closed by "}"', () => {
    expect(toks[8]).toEqual([
      ['teams', 'variableName.definition'],
      ['{', 'brace'],
      ['id', 'propertyName'],
      [':', 'punctuation'],
      ['uuid', 'typeName'],
      ['[', 'squareBracket'],
      ['pk', 'modifier'],
      [']', 'squareBracket'],
      [';', 'punctuation'],
      ['name', 'propertyName'],
      [':', 'punctuation'],
      ['text', 'typeName'],
      ['}', 'brace'],
    ]);
    // The next line isn't in a body.
    expect(toks[9][0]).toEqual(['orders', 'variableName.definition']);
  });
  it('reads rows without a colon and quoted names', () => {
    const t = tokenize('t {\n  "first name" text\n  flag\n}\nx: X');
    expect(t[1]).toEqual([
      ['"first name"', 'propertyName'],
      ['text', 'typeName'],
    ]);
    expect(t[2]).toEqual([['flag', 'propertyName']]);
    expect(t[4][0]).toEqual(['x', 'variableName.definition']);
  });
  it("doesn't open a body for groups or layout", () => {
    const t = tokenize('group g "G" {\n  a: A\n}\nlayout {\n  a: 1, 2\n}');
    expect(t[1][0]).toEqual(['a', 'variableName.definition']);
    expect(t[1]).toContainEqual(['A', 'labelName']);
  });
  it('the kind line is a keyword', () => {
    expect(toks[0]).toEqual([
      ['kind', 'keyword'],
      ['er', 'atom'],
    ]);
  });
});

describe('tableAt', () => {
  const at = (n: number) => tableAt((l) => lines[l - 1], n);
  it('knows the lines of a multi-line table body', () => {
    expect(at(4)).toBe('users');
    expect(at(7)).toBe('users');
    expect(at(11)).toBe('orders');
    expect(at(14)).toBe('orders');
  });
  it('is null outside bodies (after "}", one-line bodies, groups)', () => {
    expect(at(2)).toBeNull();
    expect(at(9)).toBeNull();
    expect(at(10)).toBeNull();
    expect(at(16)).toBeNull();
    const g = ['group g "G" {', '  a: A', '}'];
    expect(tableAt((l) => g[l - 1], 2)).toBeNull();
  });
});

describe('completion context in tables', () => {
  it('offers types after "name:" and while typing one', () => {
    expect(ctx('  email: ', false, true)).toMatchObject({ kind: 'rowType', prefix: '', from: 9 });
    expect(ctx('  email: te', false, true)).toMatchObject({ kind: 'rowType', prefix: 'te', from: 9 });
    expect(ctx('  email te', false, true)).toMatchObject({ kind: 'rowType', prefix: 'te' });
    expect(ctx('  email ', false, true)).toBeNull();
    expect(ctx('  ema', false, true)).toBeNull();
  });
  it('offers flags after "["', () => {
    expect(ctx('  id: uuid [', false, true)).toMatchObject({ kind: 'rowFlag', prefix: '', from: 12, used: [] });
    expect(ctx('  id: uuid [pk, u', false, true)).toMatchObject({ kind: 'rowFlag', prefix: 'u', used: ['pk'] });
    expect(ctx('  email: text [note: "lo', false, true)).toBeNull();
    expect(ctx('  id: uuid [pk] ', false, true)).toBeNull();
    // `text[]` is a type, not flags
    expect(ctx('  tags: text[]', false, true)).toMatchObject({ kind: 'rowType', prefix: 'text[]' });
  });
  it('reads a row line as a row, not a node', () => {
    expect(ctx('  id: uuid [sh', false, true)).toMatchObject({ kind: 'rowFlag' });
    expect(ctx('  id: uuid [sh')).toMatchObject({ kind: 'attrKey', target: 'node' });
    expect(ctx('}', false, true)).toBeNull();
  });
  it('completes rows in a one-line body', () => {
    expect(ctx('teams { id: uuid [')).toMatchObject({ kind: 'rowFlag', from: 18 });
    expect(ctx('teams { id: uuid [pk]; name: t')).toMatchObject({ kind: 'rowType', prefix: 't', from: 29 });
    expect(ctx('users: Users [icon: x] { id: ')).toMatchObject({ kind: 'rowType', prefix: '' });
    expect(ctx('teams { id: uuid } ')).toBeNull();
    expect(ctx('group g "G" { ')).toBeNull();
  });
  it('completes a quoted card value', () => {
    expect(ctx('a -> b [card: "0.')).toMatchObject({ kind: 'attrValue', key: 'card', prefix: '"0.', target: 'edge' });
    expect(ctx('a -> b [card: ')).toMatchObject({ kind: 'attrValue', key: 'card', prefix: '' });
  });
});

async function complete(doc: string, explicit = false): Promise<CompletionResult | null> {
  const pos = doc.indexOf('|');
  const text = doc.replace('|', '');
  const state = EditorState.create({ doc: text, selection: { anchor: pos } });
  const source = diagrammarCompletion({ searchIcons: async () => [] });
  return (await source(new CompletionContext(state, pos, explicit))) as CompletionResult | null;
}
const labels = (r: CompletionResult | null) => r?.options.map((o) => o.label) ?? [];

describe('completion in tables and ER edges', () => {
  it('row flags after "["', async () => {
    const r = await complete('t {\n  id: uuid [|\n}');
    expect(labels(r)).toEqual(['pk', 'fk', 'unique', 'null', 'note']);
    expect(labels(await complete('t {\n  id: uuid [pk, |\n}'))).not.toContain('pk');
  });
  it('SQL types after ":"', async () => {
    const r = await complete('t {\n  id: |\n}');
    expect(labels(r)).toEqual(expect.arrayContaining(['uuid', 'text', 'int', 'bigint', 'boolean', 'timestamptz', 'date', 'numeric', 'jsonb', 'varchar(255)']));
    expect(labels(await complete('t { id: uuid; name: |}'))).toContain('text');
  });
  it('"users." completes users\' rows, in edges and at line start', async () => {
    const doc = SRC + 'orders.user_id -> users.|';
    const r = await complete(doc);
    expect(labels(r)).toEqual(['id', 'email', 'team_id', 'deleted_at']);
    expect(r!.from).toBe(doc.indexOf('|'));
    expect(labels(await complete(SRC + 'orders.|'))).toEqual(['id', 'user_id', 'total', 'tags']);
    expect(labels(await complete(SRC + 'teams.n|'))).toEqual(['id', 'name']);
    // not a table: ids as before
    expect(labels(await complete(SRC + 'a -> nope.|'))).toContain('users');
  });
  it('card values and crow\'s-foot heads on edges', async () => {
    const card = labels(await complete('a -> b [card: |]'));
    expect(card).toEqual(expect.arrayContaining(['"0..n:1"', '"1:1"', '"0..1:1"', '"1..n:1"', 'many-to-many']));
    const heads = labels(await complete('a -> b [arrow: |]'));
    expect(heads).toEqual(expect.arrayContaining(['arrow', 'none', 'one', 'zero-or-one', 'many', 'one-or-many', 'zero-or-many']));
    expect(labels(await complete('a -> b [start: |]'))).toContain('zero-or-many');
    expect(labels(await complete('a -> b [|]'))).toContain('card');
  });
  it('"er" after kind, "table" as a shape', async () => {
    expect(labels(await complete('kind |'))).toContain('er');
    expect(labels(await complete('a [shape: |]'))).toContain('table');
  });
});

/** A fake element: closest() walks up a chain of attribute maps. */
function el(chain: Array<Record<string, string>>): HitElement {
  return {
    closest: (sel: string) => {
      const m = /^\[data-fd-kind\]$/.exec(sel);
      if (!m) return null;
      const hit = chain.find((a) => 'data-fd-kind' in a);
      return hit ? { getAttribute: (n: string) => hit[n] ?? null } : null;
    },
  };
}

describe('hit-testing tables', () => {
  const row = { 'data-fd-kind': 'row', 'data-fd-id': 'users.email', 'data-fd-table': 'users', 'data-fd-row': 'email' };
  const table = { 'data-fd-kind': 'node', 'data-fd-id': 'users' };
  it('a row selects its table', () => {
    expect(hitKey(el([{}, row, table]))).toBe('node:users');
    expect(hitRow(el([{}, row, table]))).toEqual({ table: 'users', row: 'email' });
  });
  it('the header is the table; edges with row ends keep their ids', () => {
    expect(hitKey(el([{}, table]))).toBe('node:users');
    expect(hitRow(el([{}, table]))).toBeNull();
    expect(hitKey(el([{ 'data-fd-kind': 'edge', 'data-fd-id': 'orders.user_id->users.id' }]))).toBe('edge:orders.user_id->users.id');
    expect(hitKey(el([{}]))).toBeNull();
    expect(hitKey(null)).toBeNull();
  });
});

describe('source lines and tables', () => {
  const res = parse(SRC);
  it('a row line or the closing brace selects the table', () => {
    expect(elementsAtLine(res, 3)).toEqual([{ kind: 'node', id: 'users' }]);
    expect(elementsAtLine(res, 5)).toEqual([{ kind: 'node', id: 'users' }]);
    expect(elementsAtLine(res, 8)).toEqual([{ kind: 'node', id: 'users' }]);
    expect(elementsAtLine(res, 9)).toEqual([{ kind: 'node', id: 'teams' }]);
  });
  it('a `table.row` end on an edge line selects the table', () => {
    expect(elementsAtPos(res, 17, 3)).toEqual([{ kind: 'node', id: 'orders' }]);
    expect(elementsAtPos(res, 17, 21)).toEqual([{ kind: 'node', id: 'users' }]);
    expect(elementsAtPos(res, 17, 16)).toEqual([{ kind: 'edge', id: 'orders.user_id->users.id' }]);
  });
  it("rows are part of the layout's structure", () => {
    const sig = layoutSignature(res.diagram);
    expect(layoutSignature(parse(SRC.replace('  tags: text[]\n', '  tags: text[]\n  extra: int\n')).diagram)).not.toBe(sig);
    expect(layoutSignature(parse(SRC.replace('"Billing"', '"Other"')).diagram)).toBe(sig);
  });
});

describe('canvas ops on tables', () => {
  const d = () => parse(SRC).diagram;
  const apply = (ops: Parameters<typeof tryApply>[1]) => {
    const r = tryApply(SRC, ops);
    if ('error' in r) throw new Error(`${r.error} (${r.hint})`);
    return r.source;
  };
  const edge = (id: string) => d().edges.find((e) => e.id === id)!;
  it('deletes edges with row ends, and tables with their edges', () => {
    const out = apply(deleteOps(d(), ['edge:orders.user_id->users.id']));
    expect(out).not.toContain('orders.user_id -> users.id');
    expect(parse(out).diagram.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    const ops = deleteOps(d(), ['node:users', 'edge:orders.user_id->users.id']);
    expect(ops).toEqual([{ op: 'remove_node', id: 'users' }]);
  });
  it('labels and renames tables and edges between rows', () => {
    const out = apply([labelOp(d(), 'edge:orders.user_id->users.id', 'buys')!]);
    // (core reprints the attributes, quotes only where needed)
    expect(out).toMatch(/^orders\.user_id -> users\.id: buys \[card: "?0\.\.n:1"?\]$/m);
    expect(apply([labelOp(d(), 'node:teams', 'Teams')!])).toContain('teams: Teams { id: uuid [pk]; name: text }');
  });
  it('adds tables with a key row (toolbar "table", any new node in kind er, connecting from a table)', () => {
    const t = apply(addNodeOps(d(), { shape: 'table' }).ops);
    const added = parse(t).diagram.nodes.find((n) => n.id === 'table')!;
    expect(added).toMatchObject({ shape: 'table', rows: [expect.objectContaining({ name: 'id', type: 'uuid', pk: true })] });
    expect(addNodeOps(d(), {}).ops).toContainEqual({ op: 'add_row', table: 'table', name: 'id', type: 'uuid', pk: true });
    expect(addNodeOps(parse('a').diagram, {}).ops.some((o) => o.op === 'add_row')).toBe(false);
    const c = connectToNewNodeOps(d(), 'users', { x: 0, y: 0 });
    expect(parse(apply(c.ops)).diagram.nodes.find((n) => n.id === c.id)?.rows?.map((r) => r.name)).toEqual(['id']);
  });
  it('duplicates a table with its rows', () => {
    const { ops, ids } = duplicateOps(d(), ['node:users'], {});
    const copy = parse(apply(ops)).diagram.nodes.find((n) => n.id === ids[0])!;
    expect(copy.rows?.map((r) => [r.name, r.type, !!r.pk, !!r.unique, r.note])).toEqual(d().nodes[0].rows!.map((r) => [r.name, r.type, !!r.pk, !!r.unique, r.note]));
  });
});

describe("edge look with crow's feet", () => {
  const er = `kind er\nusers { id: uuid [pk] }\norders { id: uuid [pk]; user_id: uuid [fk] }\norders.user_id -> users.id\n`;
  const d = () => parse(er).diagram;
  const apply = (ops: Parameters<typeof tryApply>[1], s = er) => {
    const r = tryApply(s, ops);
    if ('error' in r) throw new Error(r.error);
    return r.source;
  };
  const e = () => d().edges[0];
  const last = (s: string) => s.trim().split('\n').pop();
  it("keeps the kind's own heads implicit when only the line changes", () => {
    expect(last(apply([edgeLookOp(e(), { style: 'dashed' }, { er: true })]))).toBe('orders.user_id ..> users.id');
    expect(last(apply([edgeLookOp(e(), { thickness: 4 }, { er: true })]))).toBe('orders.user_id -> users.id [thickness: 4]');
  });
  it('writes a changed cardinality as card, other heads as start/arrow', () => {
    const out = apply([edgeLookOp(e(), { arrowEnd: 'zero-or-one' }, { er: true })]);
    expect(last(out)).toBe('orders.user_id -> users.id [card: 0..n:0..1]');
    expect(parse(out).diagram.edges[0]).toMatchObject({ arrowStart: 'zero-or-many', arrowEnd: 'zero-or-one' });
    const plain = apply([edgeLookOp(e(), { arrowEnd: 'arrow' }, { er: true })]);
    expect(parse(plain).diagram.edges[0]).toMatchObject({ arrowStart: 'zero-or-many', arrowEnd: 'arrow' });
    // `many` has no card form
    const many = apply([edgeLookOp(e(), { arrowStart: 'many', arrowEnd: 'one' }, { er: true })]);
    expect(parse(many).diagram.edges[0]).toMatchObject({ arrowStart: 'many', arrowEnd: 'one' });
  });
  it("round-trips every cardinality preset, and crow's feet outside kind er", () => {
    for (const p of CARD_PRESETS) {
      const out = apply([edgeLookOp(e(), { arrowStart: p.start, arrowEnd: p.end }, { er: true })]);
      expect(parse(out).diagram.edges[0], p.card).toMatchObject({ arrowStart: p.start, arrowEnd: p.end });
      expect(cardinalityOf(p.start, p.end)).toBe(p.card);
    }
    const g = 'a -> b\n';
    const ga = parse(g).diagram.edges[0];
    const out = apply([edgeLookOp(ga, { arrowEnd: 'one-or-many' })], g);
    expect(parse(out).diagram.edges[0]).toMatchObject({ arrowStart: 'none', arrowEnd: 'one-or-many' });
  });
  it('drops a card when the heads go back to plain arrows', () => {
    const s = 'a -> b [card: "1:1"]\n';
    const out = apply([edgeLookOp(parse(s).diagram.edges[0], { arrowStart: 'none', arrowEnd: 'arrow' })], s);
    expect(out.trim()).toBe('a -> b');
  });
});

describe('import highlighting for schemas', () => {
  const strip = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  it('colours SQL DDL keywords, types and comments', () => {
    const sql = 'CREATE TABLE users (\n  id uuid PRIMARY KEY, -- the key\n  email varchar(255) NOT NULL\n);';
    const h = highlightSource(sql);
    expect(strip(h)).toBe(sql);
    expect(h).toContain('<span class="tok-kw">CREATE</span> <span class="tok-kw">TABLE</span>');
    expect(h).toContain('<span class="tok-val">uuid</span>');
    expect(h).toContain('<span class="tok-comment">-- the key</span>');
  });
  it('colours a Mermaid erDiagram and its relationships', () => {
    const m = 'erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER }|..|{ LINE : has';
    const h = highlightSource(m);
    expect(strip(h)).toBe(m);
    expect(h).toContain('<span class="tok-kw">erDiagram</span>');
    expect(h).toContain('<span class="tok-op">||--o{</span>');
    expect(h).toContain('<span class="tok-op">}|..|{</span>');
  });
});
