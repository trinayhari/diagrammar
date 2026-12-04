/** Fixes to the editor's ER support found in review and dogfooding: canvas row delete and table rename, the layout cache key, typing tables in the code pane, importers, the inspector. */
import { insertNewlineAndIndent } from '@codemirror/commands';
import { getIndentation, indentUnit, StringStream } from '@codemirror/language';
import { EditorSelection, EditorState, type Transaction } from '@codemirror/state';
import { applyEdits, parse } from '@diagrammar/core';
import { describe, expect, it } from 'vitest';
import { deleteOps, renameOps } from '../src/lib/canvasOps';
import { closeBraceOver, diagrammar, diagrammarStreamParser as parser } from '../src/lib/cm/language';
import { layoutSignature } from '../src/lib/engine';
import { FORMATS, detectFileFormat, formatLabel, isInfoNote, isMigrationName, sniffFormat, suggestImportName } from '../src/lib/importers';
import { codeVisible } from '../src/lib/model';

const ER = `kind er
users {
  id: uuid [pk]
  email: text
}
coupons {
  id: uuid [pk]
  user_id: uuid [fk]
  code: text
}
labelled: Promo codes {
  id: uuid [pk]
}
coupons.user_id -> users.id
labelled -> coupons
`;
const d = () => parse(ER).diagram;
const apply = (ops: ReturnType<typeof deleteOps>) => applyEdits(ER, ops).source;

describe('canvas: Delete with a table row active', () => {
  it('removes the row (and its edges), not the table', () => {
    const ops = deleteOps(d(), ['node:coupons'], { table: 'coupons', row: 'user_id' });
    expect(ops).toEqual([{ op: 'remove_row', table: 'coupons', name: 'user_id' }]);
    const out = apply(ops);
    expect(out).toContain('coupons {\n  id: uuid [pk]\n  code: text\n}');
    expect(out).not.toContain('coupons.user_id');
    expect(out).toContain('labelled -> coupons');
  });
  it('removes the table as before without an active row (a header click), or when the row is gone', () => {
    expect(deleteOps(d(), ['node:coupons'], null)).toEqual([{ op: 'remove_node', id: 'coupons' }]);
    expect(deleteOps(d(), ['node:coupons'], { table: 'coupons', row: 'nope' })).toEqual([{ op: 'remove_node', id: 'coupons' }]);
    // A row of a table that isn't selected doesn't count.
    expect(deleteOps(d(), ['node:users'], { table: 'coupons', row: 'user_id' })).toEqual([{ op: 'remove_node', id: 'users' }]);
  });
  it('deletes the rest of a multi-selection alongside the row', () => {
    const ops = deleteOps(d(), ['node:coupons', 'node:labelled'], { table: 'coupons', row: 'code' });
    expect(ops).toEqual([
      { op: 'remove_node', id: 'labelled' },
      { op: 'remove_row', table: 'coupons', name: 'code' },
    ]);
    expect(apply(ops)).not.toContain('labelled');
  });
});

describe('canvas: renaming a table from its header', () => {
  it('renames the id of a table without its own label, rewriting table.row edge ends', () => {
    const r = renameOps(d(), 'node:coupons', 'promo_codes')!;
    expect(r.select).toBe('node:promo_codes');
    const out = applyEdits(ER, r.ops).source;
    expect(out).toContain('promo_codes {\n  id: uuid [pk]');
    expect(out).not.toMatch(/promo_codes: coupons|coupons/);
    expect(out).toContain('promo_codes.user_id -> users.id');
    expect(out).toContain('labelled -> promo_codes');
  });
  it('sets the label when the table has its own, the text is not a valid id, or the id is taken', () => {
    expect(renameOps(d(), 'node:labelled', 'promos')).toEqual({ ops: [{ op: 'update_node', id: 'labelled', label: 'promos' }], select: 'node:labelled' });
    expect(renameOps(d(), 'node:coupons', 'Promo codes')!.ops).toEqual([{ op: 'update_node', id: 'coupons', label: 'Promo codes' }]);
    expect(renameOps(d(), 'node:coupons', 'users')!.ops).toEqual([{ op: 'update_node', id: 'coupons', label: 'users' }]);
    expect(renameOps(d(), 'node:coupons', 'coupons')).toBeNull();
  });
  it('leaves other nodes to labelOp', () => {
    const g = parse('a -> b\n').diagram;
    expect(renameOps(g, 'node:a', 'c')!.ops).toEqual([{ op: 'update_node', id: 'a', label: 'c' }]);
  });
});

describe('layout cache key', () => {
  it('includes the kind (kind er spaces layers wider)', () => {
    const body = 'a { id: int [pk] }\nb { a_id: int [fk] }\nb.a_id -> a.id\n';
    expect(layoutSignature(parse(`kind er\n${body}`).diagram)).not.toBe(layoutSignature(parse(body).diagram));
  });
  it('includes sublabels, group kinds, row ends and declaration order, but not line numbers', () => {
    const base = 'a [sublabel: "x"]\ngroup g [kind: vpc] {\n  b\n}\na -> b\n';
    const sig = layoutSignature(parse(base).diagram);
    expect(layoutSignature(parse(base.replace('"x"', '"a longer sublabel"')).diagram)).not.toBe(sig);
    expect(layoutSignature(parse(base.replace('vpc', 'region')).diagram)).not.toBe(sig);
    expect(layoutSignature(parse(`# a comment\n\n${base}`).diagram)).toBe(sig);
    expect(layoutSignature(parse('b\na\na -> b\n').diagram)).not.toBe(layoutSignature(parse('a\nb\na -> b\n').diagram));
  });
});

/** An editor state with the Diagrammar language, the cursor at `|`. */
function editor(doc: string) {
  const at = doc.indexOf('|');
  return EditorState.create({ doc: doc.replace('|', ''), selection: EditorSelection.cursor(at), extensions: [diagrammar(), indentUnit.of('  '), EditorState.tabSize.of(2)] });
}
/** Press Enter (insertNewlineAndIndent); the document with `|` at the cursor. */
function enter(doc: string): string {
  let st = editor(doc);
  insertNewlineAndIndent({ state: st, dispatch: (tr: Transaction) => (st = tr.state) });
  const head = st.selection.main.head;
  return st.doc.sliceString(0, head) + '|' + st.doc.sliceString(head);
}

describe('code pane: typing a table', () => {
  it('Enter between { and } puts the cursor on an indented line and } on its own', () => {
    expect(enter('kind er\nusers {|}')).toBe('kind er\nusers {\n  |\n}');
    expect(enter('users: Users [icon: lucide:user] {|}')).toBe('users: Users [icon: lucide:user] {\n  |\n}');
  });
  it('indents by the table’s own indent + 2 inside a group', () => {
    expect(enter('group g {\n  users {|}\n}')).toBe('group g {\n  users {\n    |\n  }\n}');
    expect(enter('group g {|}')).toBe('group g {\n  |\n}');
  });
  it('keeps the rows’ indentation on Enter inside a body', () => {
    expect(enter('users {\n  id: uuid [pk]|\n}')).toBe('users {\n  id: uuid [pk]\n  |\n}');
    expect(enter('users {\n    id: uuid [pk]|\n}')).toBe('users {\n    id: uuid [pk]\n    |\n}');
    expect(enter('users {|\n}')).toBe('users {\n  |\n}');
  });
  it('a line after a closed table or group goes back out', () => {
    expect(enter('group g {\n  users {\n    id: int\n  }|\n}')).toBe('group g {\n  users {\n    id: int\n  }\n  |\n}');
    expect(enter('teams { id: uuid; name: text }|')).toBe('teams { id: uuid; name: text }\n|');
  });
  it('dedents a typed } to its opener (indentOnInput)', () => {
    const st = editor('group g {\n  users {\n    id: int\n    }|\n}');
    const line = st.doc.line(4);
    expect(getIndentation(st, line.from)).toBe(2);
    expect(st.languageDataAt<RegExp>('indentOnInput', line.from).some((re) => re.test(line.text))).toBe(true);
    const top = editor('users {\n  id: int\n  }|');
    expect(getIndentation(top, top.doc.line(3).from)).toBe(0);
  });
});

/** Tokenize with the editor's highlighter: per line, [text, style] pairs (whitespace dropped). */
function tokenize(doc: string): Array<Array<[string, string | null]>> {
  const state = parser.startState!(2);
  return doc.split('\n').map((line) => {
    const out: Array<[string, string | null]> = [];
    if (!line) return out;
    const stream = new StringStream(line, 2, 2);
    while (!stream.eol()) {
      const style = parser.token(stream, state);
      if (stream.current().trim()) out.push([stream.current(), style]);
      stream.start = stream.pos;
    }
    return out;
  });
}

describe('highlighter and parser agree on where a table body ends', () => {
  it('only a line that is exactly "}" closes it', () => {
    const src = 'users {\n  id: int\n  } x\n  email: text\n}\nusers -> b\n';
    const toks = tokenize(src);
    expect(parse(src).diagram.nodes.find((n) => n.id === 'users')?.rows?.map((r) => r.name)).toContain('email');
    // "} x" is a (bad) row to both; email is still a row; the lone "}" closes.
    expect(toks[2][0]).toEqual(['}', 'invalid']);
    expect(toks[3][0]).toEqual(['email', 'propertyName']);
    expect(toks[4]).toEqual([['}', 'brace']]);
    expect(toks[5][1]).toEqual(['->', 'operator']);
  });
  it('a line ending in "{" inside a body is a new statement (the table was never closed)', () => {
    const src = 'users {\n  id: int\norders {\n  id: int\n}\n';
    const res = parse(src);
    expect(res.diagram.diagnostics.some((x) => /never closed/.test(x.message))).toBe(true);
    expect(res.diagram.nodes.find((n) => n.id === 'orders')?.rows?.map((r) => r.name)).toEqual(['id']);
    const toks = tokenize(src);
    expect(toks[2][0]).toEqual(['orders', 'variableName.definition']);
    expect(toks[3][0]).toEqual(['id', 'propertyName']);
    expect(toks[4]).toEqual([['}', 'brace']]);
  });
});

describe('importers', () => {
  const name = (path: string, format: Parameters<typeof suggestImportName>[3], source = '') => suggestImportName([{ path, content: 'x' }], source, [], format);
  it('names files that start with digits after the file in every format but SQL', () => {
    expect(name('2024-roadmap.mmd', 'mermaid')).toBe('2024-roadmap');
    expect(name('3tier.dot', 'dot')).toBe('3tier');
    expect(name('schema.mmd', 'mermaid')).toBe('schema');
  });
  it('treats numbered migration names as generic for SQL only', () => {
    for (const f of ['001_create_users.up.sql', 'V1__init.sql', 'V2_1__add_orders.sql', '20240101120000_x.sql', 'migration.sql', 'init.sql'])
      expect(name(f, 'sql', 'kind er\n'), f).toBe('schema');
    expect(name('001_create_users.up.sql', 'sql', 'title "Billing"\n')).toBe('billing');
    expect(name('billing.sql', 'sql')).toBe('billing');
    expect(name('2024-schema-dump.sql', 'sql')).toBe('2024-schema-dump');
    expect(isMigrationName('001_create_users.down')).toBe(true);
    expect(isMigrationName('2024-roadmap')).toBe(false);
  });
  it('finds CREATE TABLE after a long pg_dump preamble', () => {
    const preamble = Array.from({ length: 400 }, (_, i) => `SET statement_timeout = ${i}; -- pg_dump preamble line`).join('\n');
    expect(preamble.length).toBeGreaterThan(4000);
    expect(sniffFormat(`${preamble}\n\nCREATE TABLE public.users (\n  id uuid PRIMARY KEY\n);\n`)).toBe('sql');
    expect(sniffFormat(`${preamble}\nALTER TABLE ONLY public.users ADD CONSTRAINT x PRIMARY KEY (id);\n`)).toBe('sql');
    // Line-anchored: a mention inside a comment's text isn't DDL.
    expect(sniffFormat(`${preamble}\n-- see create table docs\n`)).toBeNull();
  });
  it('recognises a pasted Diagrammar ER source by its kind line', () => {
    expect(sniffFormat('kind er\ntitle "Billing"\nusers {\n  id: uuid [pk]\n}\n')).toBe('diagrammar');
    expect(sniffFormat('kind er\nusers { id: uuid [pk] }\norders { user_id: uuid [fk] }\norders.user_id -> users.id\n')).toBe('diagrammar');
    expect(detectFileFormat({ path: 'pasted', content: 'kind er\nusers {\n  id: uuid [pk]\n}\n' })).toBe('diagrammar');
    // Kubernetes YAML's `kind:` is not a kind line.
    expect(sniffFormat('apiVersion: v1\nkind: Service\nmetadata:\n  name: x\n')).toBe('kubernetes');
  });
  it('says Mermaid import takes erDiagram too', () => {
    expect(formatLabel('mermaid')).toMatch(/erDiagram/);
    expect(FORMATS.some((f) => /Mermaid flowchart$/.test(f.label))).toBe(false);
  });
  it('tells informational "Skipped …" notes from warnings', () => {
    expect(isInfoNote("Skipped statements that don't define tables: CREATE INDEX (2)")).toBe(true);
    expect(isInfoNote('Skipped 1 down migration (001_create_users.down.sql).')).toBe(true);
    expect(isInfoNote('Line 6: edge not connected at both ends')).toBe(false);
  });
});

describe('inspector: a row in the Rows list', () => {
  it('only shows its line when the code pane is on screen (no switch to split)', () => {
    expect(codeVisible('split')).toBe(true);
    expect(codeVisible('code')).toBe(true);
    expect(codeVisible('diagram')).toBe(false);
  });
});

describe('code pane: typing "}" above the auto-inserted one', () => {
  /** Type "}" at `|` through closeBraceOver (or plainly, when it declines): the document with `|` at the cursor. */
  function typeBrace(doc: string): string {
    const st = editor(doc);
    const pos = st.selection.main.head;
    const spec = closeBraceOver(st, pos);
    const next = st.update(spec ?? { changes: { from: pos, insert: '}' }, selection: { anchor: pos + 1 } }).state;
    const head = next.selection.main.head;
    return next.doc.sliceString(0, head) + '|' + next.doc.sliceString(head);
  }
  it('moves onto the closing brace below instead of adding a stray one', () => {
    expect(typeBrace('users {\n  id: int\n  |\n}\n')).toBe('users {\n  id: int\n}|\n');
    expect(typeBrace('group g {\n  users {\n    id: int\n    |\n  }\n}')).toBe('group g {\n  users {\n    id: int\n  }|\n}');
  });
  it('adds a brace when the one below closes an outer block (the inner one is still open)', () => {
    expect(typeBrace('group g {\n  users {\n    id: int\n    |\n}')).toBe('group g {\n  users {\n    id: int\n    }|\n}');
    expect(typeBrace('users {\n  id: int |\n}')).toBe('users {\n  id: int }|\n}');
  });
});
