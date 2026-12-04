// Extra editor tests for ER tables written by a separate tester: canvas ops on tables with unusual rows and in groups,
// and tableAt around comments, quoted labels and nested groups.
import { parse } from '@diagrammar/core';
import { describe, expect, it } from 'vitest';
import { deleteOps, duplicateOps, labelOp, tryApply } from '../src/lib/canvasOps';
import { tableAt } from '../src/lib/cm/context';

const SRC = `kind er
group core "Core" {
  # people
  users: "Users {all}" {   # the people
    id: uuid [pk]
    "first name": text [note: "given; may be \\"empty\\""]
    "名前": text [unique, null]
    amount: numeric(10, 2) [fk]
    gen: "Map<string, int>"
    x: "char#1"
  }
  a.b { id: int [pk]; t: text[] }
}
users.amount -> a.b.id
users -> a.b
`;

function apply(source: string, ops: Parameters<typeof tryApply>[1]) {
  const r = tryApply(source, ops);
  if ('error' in r) throw new Error(`${r.error} (${r.hint})`);
  return r.source;
}

const strip = (rows: { line: number }[] | undefined) => rows?.map(({ line: _, ...r }) => r);

describe('canvas ops on unusual tables', () => {
  it('duplicates tables with quoted, non-ASCII and noted rows into their group, rows intact', () => {
    const d = parse(SRC).diagram;
    expect(d.diagnostics).toEqual([]);
    const { ops, ids } = duplicateOps(d, ['node:users', 'node:a.b'], { users: { x: 10, y: 20 } });
    const out = apply(SRC, ops);
    const after = parse(out).diagram;
    expect(after.diagnostics).toEqual([]);
    expect(ids).toHaveLength(2);
    ids.forEach((id, i) => {
      const copy = after.nodes.find((n) => n.id === id)!;
      const orig = d.nodes[i];
      expect(copy.parent, id).toBe('core');
      expect(copy.label).toBe(orig.label);
      expect(strip(copy.rows)).toEqual(strip(orig.rows));
    });
    expect(after.positions[ids[0]]).toEqual({ x: 42, y: 52 });
  });

  it('deletes a table with a dotted id and every edge at its rows', () => {
    const d = parse(SRC).diagram;
    const out = apply(SRC, deleteOps(d, ['node:a.b']));
    const after = parse(out).diagram;
    expect(after.diagnostics).toEqual([]);
    expect(after.nodes.map((n) => n.id)).toEqual(['users']);
    expect(after.edges).toEqual([]);
    expect(out).toContain('  # people\n  users: "Users {all}" {   # the people\n');
  });

  it('relabels a table whose label has braces, keeping its body and comment', () => {
    const d = parse(SRC).diagram;
    const out = apply(SRC, [labelOp(d, 'node:users', 'People {v2}')!]);
    expect(out).toContain('  users: "People {v2}" {   # the people\n    id: uuid [pk]\n');
    expect(parse(out).diagram.diagnostics).toEqual([]);
  });
});

describe('tableAt around comments, labels and groups', () => {
  const lines = SRC.split('\n');
  const at = (n: number) => tableAt((l) => lines[l - 1], n);
  it('finds the table from any row, past a header with a quoted label and a trailing comment', () => {
    for (let l = 5; l <= 10; l++) expect(at(l), String(l)).toBe('users');
  });
  it('is null on the group\'s own lines, after the body, and on one-line tables and edges', () => {
    expect(at(3)).toBeNull(); // the comment in the group
    expect(at(12)).toBeNull(); // a.b { … } on one line
    expect(at(13)).toBeNull(); // the group's "}"
    expect(at(14)).toBeNull(); // edges
  });
  it('skips comment lines inside a body, even ones ending in "{"', () => {
    const src = ['kind er', 't {', '  # see {', '  a: int', '  // and {', '  b: int', '}'];
    const f = (n: number) => tableAt((l) => src[l - 1], n);
    expect(f(4)).toBe('t');
    expect(f(6)).toBe('t');
  });
});
