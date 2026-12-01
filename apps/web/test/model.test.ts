import { parse } from '@diagrammar/core';
import { describe, expect, it } from 'vitest';
import { changedElements, diagramTitle, elementsAtLine, elementsAtPos, lineOf, pruneSelection, summarizeChange } from '../src/lib/model';

const src = `title "Shop"
web: Web
group data "Data" {
  db: DB [shape: cylinder]
}
web -> api: REST
api -> db & cache
layout {
  web: 10, 20
}
`;

describe('source ↔ element mapping', () => {
  const res = parse(src);
  it('maps lines to the elements declared there', () => {
    expect(elementsAtLine(res, 2)).toEqual([{ kind: 'node', id: 'web' }]);
    expect(elementsAtLine(res, 3)).toEqual([{ kind: 'group', id: 'data' }]);
    expect(elementsAtLine(res, 5)).toEqual([{ kind: 'group', id: 'data' }]); // closing brace
    expect(elementsAtLine(res, 7)).toEqual([
      { kind: 'edge', id: 'api->db' },
      { kind: 'edge', id: 'api->cache' },
    ]);
    expect(elementsAtLine(res, 9)).toEqual([{ kind: 'node', id: 'web' }]); // layout entry
    expect(elementsAtLine(res, 1)).toEqual([]);
  });
  it('selects the node under the cursor on an edge line', () => {
    expect(elementsAtPos(res, 6, 2)).toEqual([{ kind: 'node', id: 'web' }]);
    expect(elementsAtPos(res, 6, 9)).toEqual([{ kind: 'node', id: 'api' }]);
    // on the arrow or the label: the edge
    expect(elementsAtPos(res, 6, 5)).toEqual([{ kind: 'edge', id: 'web->api' }]);
    expect(elementsAtPos(res, 6, 14)).toEqual([{ kind: 'edge', id: 'web->api' }]);
  });
  it('finds the declaration line of an element', () => {
    expect(lineOf(res.diagram, { kind: 'node', id: 'db' })).toBe(4);
    expect(lineOf(res.diagram, { kind: 'edge', id: 'api->cache' })).toBe(7);
    expect(lineOf(res.diagram, { kind: 'group', id: 'data' })).toBe(3);
  });
  it('prunes selections of deleted elements and keeps identity when nothing changed', () => {
    const sel = ['node:web', 'node:gone'];
    expect(pruneSelection(sel, res.diagram)).toEqual(['node:web']);
    const ok = ['node:web'];
    expect(pruneSelection(ok, res.diagram)).toBe(ok);
  });
});

describe('change detection', () => {
  it('lists new and changed elements', () => {
    const a = parse('a: A\nb: B\na -> b\n').diagram;
    const b = parse('a: A\nb: Bee\nc: C\na -> b\nb -> c\n').diagram;
    expect(changedElements(a, b)).toEqual(['node:b', 'node:c', 'edge:b->c']);
  });
  it('summarizes changes for history entries', () => {
    expect(summarizeChange('a -> b\n', 'a -> b\nb -> c\n')).toBe('Added 1 node, added 1 edge');
    expect(summarizeChange('a: A\n', 'a: Alpha\n')).toBe('Edited 1 element');
    expect(summarizeChange('a\n', 'a\nlayout {\n  a: 1, 2\n}\n')).toBe('Moved 1 node');
  });
  it('reads the title', () => {
    expect(diagramTitle('title "Hi \\"you\\""\n')).toBe('Hi \\"you\\"');
    expect(diagramTitle('# x\ntitle Plain\n')).toBe('Plain');
    expect(diagramTitle('a -> b')).toBeUndefined();
  });
});
