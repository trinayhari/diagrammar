import { describe, expect, it } from 'vitest';
import { applyEdit, applyPinned, setNodePositions, EditError, layoutBounds, layoutDiagram, parse } from '../src/index.js';
import { closest, editDistance } from '../src/suggest.js';

const diags = (src: string) => parse(src).diagram.diagnostics;

describe('attributes before an arrow', () => {
  it('says to declare the node on its own line', () => {
    const [d] = diags('user [shape: person] -> api');
    expect(d.severity).toBe('error');
    expect(d.message).toBe('Attributes before "->"');
    expect(d.col).toBe(22);
    expect(d.hint).toBe('Attributes go at the end of an edge line; declare the node on its own line: user [shape: person], then write the edge: user -> api');
  });

  it('keeps the label in the suggested declaration', () => {
    const [d] = diags('user: User [shape: person] -> api: calls');
    expect(d.hint).toContain('declare the node on its own line: user: User [shape: person], then write the edge: user -> api: calls');
    expect(d.hint).not.toMatch(/Quote labels/);
  });

  it('moves attributes to the end of a chain', () => {
    const [d] = diags('a -> b [color: red] -> c');
    expect(d.message).toBe('Attributes before "->"');
    expect(d.hint).toBe('Attributes go at the end of an edge line, e.g. a -> b -> c [color: red]');
  });

  it('still asks to quote labels for other stray text', () => {
    expect(diags('a: A [shape: rect] extra')[0].hint).toMatch(/Quote labels/);
  });
});

describe('did you mean', () => {
  const hint = (src: string) => diags(src).map((d) => d.hint);

  it('measures edits, counting a swap of neighbours as one', () => {
    expect(editDistance('retriver', 'retriever')).toBe(1);
    expect(editDistance('cylindre', 'cylinder')).toBe(1);
    expect(editDistance('abc', 'xyz')).toBe(3);
    expect(closest('retriver', ['retry', 'retriever', 'api'])).toBe('retriever');
    expect(closest('xyz', ['retriever', 'api'])).toBeUndefined();
    expect(closest('cyl', ['circle', 'cylinder'])).toBe('cylinder');
  });

  it('suggests shapes, attribute names, colors, directions, themes, styles and arrow heads', () => {
    expect(hint('a [shape: cylindr]')).toEqual(['Did you mean "cylinder"?']);
    expect(hint('a [shape: databse]')).toEqual(['Did you mean "database"?']);
    expect(hint('a [colr: red]')).toEqual(['Did you mean "color"?']);
    expect(hint('a [color: bleu]')).toEqual(['Did you mean "blue"?']);
    expect(hint('direction dwn')).toEqual(['Did you mean "down"?']);
    expect(hint('theme drak')).toEqual(['Did you mean "dark"?']);
    expect(hint('a -> b [style: dashd]')).toEqual(['Did you mean "dashed"?']);
    expect(hint('a -> b [arrow: diamnd]')).toEqual(['Did you mean "diamond"?']);
  });

  it('falls back to the list when nothing is close', () => {
    expect(hint('a [shape: zzzzzz]')[0]).toMatch(/^Use one of: rect, rounded/);
    expect(hint('a [color: #12]')[0]).toMatch(/^Use a hex color/);
    expect(hint('a [wibble: 1]')[0]).toMatch(/^Known node attributes/);
  });

  const src = 'retriever: Retriever\nranker\ngroup search {\n  index\n}\nretriever -> ranker\n';
  const editError = (op: Parameters<typeof applyEdit>[1]) => {
    try {
      applyEdit(src, op);
    } catch (e) {
      if (e instanceof EditError) return e.message;
      throw e;
    }
    throw new Error('expected an EditError');
  };

  it('suggests node, group and edge ids in edits', () => {
    expect(editError({ op: 'update_node', id: 'retriver', label: 'R' })).toBe('No node "retriver" — did you mean "retriever"?');
    expect(editError({ op: 'remove_group', id: 'serch' })).toBe('No group "serch" — did you mean "search"?');
    expect(editError({ op: 'add_edge', from: 'retriever', to: 'rankr' })).toBe('No node or group "rankr" — did you mean "ranker"?');
    expect(editError({ op: 'remove_edge', id: 'retriever->rankr' })).toBe('No edge "retriever->rankr" — did you mean "retriever->ranker"?');
    expect(editError({ op: 'remove_edge', id: 'retriever -> ranker' })).toBe('No edge "retriever -> ranker" — did you mean "retriever->ranker"?');
    expect(editError({ op: 'remove_edge', id: 'ranker->retriever' })).toBe('No edge "ranker->retriever" — did you mean "retriever->ranker"?');
    expect(editError({ op: 'remove_node', id: 'zzz' })).toBe('No node "zzz"');
  });
});

describe('layout size after pins', () => {
  it('width and height follow pinned nodes, growing and shrinking', async () => {
    const d = parse('a -> b -> c\nlayout {\n  c: 2000, 900\n}\n').diagram;
    const layout = await layoutDiagram(d);
    const b = layoutBounds(layout);
    expect(layout.nodes.c).toMatchObject({ x: 2000, y: 900 });
    expect(layout.width).toBe(b.w + 24);
    expect(layout.height).toBe(b.h + 24);
    expect(layout.width).toBeGreaterThan(2000);
    // dragging it back (the editor passes extra pins) shrinks the size again
    applyPinned(d, layout, { c: { x: 300, y: 12 } });
    const b2 = layoutBounds(layout);
    expect([layout.width, layout.height]).toEqual([b2.w + 24, b2.h + 24]);
    expect(layout.width).toBeLessThan(600);
  });
});

describe('setNodePositions', () => {
  const src = 'group g {\n  a\n}\na -> b\n';
  it('skips ids that are not nodes instead of throwing', () => {
    const out = setNodePositions(src, { a: { x: 10, y: 20 }, gone: { x: 1, y: 2 }, g: { x: 3, y: 4 } });
    expect(out).toBe('group g {\n  a\n}\na -> b\n\nlayout {\n  a: 10, 20\n}\n');
    expect(parse(out).diagram.diagnostics).toEqual([]);
  });
  it('returns the source unchanged when nothing is left to pin', () => {
    expect(setNodePositions(src, { gone: { x: 1, y: 2 }, a: { x: NaN, y: 0 } })).toBe(src);
  });
});

describe('self-loops', () => {
  it('parse without diagnostics, as in a state machine', () => {
    const { diagram } = parse('idle -> running: start\nrunning -> running: tick\nrunning -> idle: stop\n');
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.edges.map((e) => e.id)).toContain('running->running');
  });
});
