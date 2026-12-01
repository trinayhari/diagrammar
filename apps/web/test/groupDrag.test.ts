import { applyEdits, parse } from '@diagrammar/core';
import { describe, expect, it } from 'vitest';
import { dragParent, dragRoots, dropTargetGroup, reparentOps, withParent } from '../src/lib/canvasOps';

const src = `a: A
group outer "Outer" {
  b: B
  group inner "Inner" {
    c: C
  }
}
group other "Other" {
  d: D
}
a -> b
`;
const d = parse(src).diagram;
const boxes = {
  outer: { x: 0, y: 0, w: 400, h: 300 },
  inner: { x: 200, y: 100, w: 150, h: 150 },
  other: { x: 500, y: 0, w: 200, h: 200 },
};

describe('drag into / out of groups', () => {
  it('finds the innermost group under the pointer, never a dragged group or its contents', () => {
    expect(dropTargetGroup(d, boxes, { x: 250, y: 150 }, [{ kind: 'node', id: 'a' }])).toBe('inner');
    expect(dropTargetGroup(d, boxes, { x: 50, y: 50 }, [{ kind: 'node', id: 'a' }])).toBe('outer');
    expect(dropTargetGroup(d, boxes, { x: 450, y: 50 }, [{ kind: 'node', id: 'b' }])).toBeNull();
    // Dragging "outer": neither it nor "inner" (inside it) can take the drop.
    expect(dropTargetGroup(d, boxes, { x: 250, y: 150 }, [{ kind: 'group', id: 'outer' }])).toBeNull();
    expect(dropTargetGroup(d, boxes, { x: 550, y: 50 }, [{ kind: 'group', id: 'outer' }])).toBe('other');
  });
  it('moves selected units: a group and its own selected members move as the group', () => {
    expect(dragRoots(d, ['group:outer', 'node:c', 'node:a', 'edge:a->b'])).toEqual([
      { kind: 'group', id: 'outer' },
      { kind: 'node', id: 'a' },
    ]);
    const roots = dragRoots(d, ['group:inner']);
    expect(dragParent(d, roots, { kind: 'node', id: 'c' })).toBe('outer');
    expect(dragParent(d, [{ kind: 'node', id: 'a' }], { kind: 'node', id: 'a' })).toBeNull();
  });
  it('writes update_node {group} / update_group {parent}; positions only in a hand-placed layout', () => {
    // Auto-layout: ELK re-runs for the new structure, so the dragged node is left to it (and unpinned if it was pinned).
    const auto = reparentOps(d, [{ kind: 'node', id: 'a' }, { kind: 'node', id: 'd' }], 'other', { a: { x: 520, y: 40 }, d: { x: 600, y: 40 } });
    expect(auto).toEqual([{ op: 'update_node', id: 'a', group: 'other' }]);
    const next = parse(applyEdits(src, auto).source).diagram;
    expect(next.nodes.find((n) => n.id === 'a')!.parent).toBe('other');
    const pinnedSrc = src + 'layout {\n  a: 5, 5\n}\n';
    expect(reparentOps(parse(pinnedSrc).diagram, [{ kind: 'node', id: 'a' }], 'other', { a: { x: 520, y: 40 } })).toEqual([
      { op: 'update_node', id: 'a', group: 'other' },
      { op: 'unpin', ids: ['a'] },
    ]);
    // Every node placed by hand: the drop position is kept.
    const manualSrc = src + 'layout {\n  b: 10, 10\n  c: 210, 110\n  d: 510, 10\n}\n';
    const ops = reparentOps(parse(manualSrc).diagram, [{ kind: 'node', id: 'a' }], 'other', { a: { x: 520, y: 40 } });
    expect(ops).toEqual([
      { op: 'update_node', id: 'a', group: 'other' },
      { op: 'move', id: 'a', x: 520, y: 40 },
    ]);
    expect(parse(applyEdits(manualSrc, ops).source).diagram.positions.a).toEqual({ x: 520, y: 40 });
    // Nothing to change: no ops.
    expect(reparentOps(d, [{ kind: 'node', id: 'd' }], 'other', { d: { x: 1, y: 1 } })).toEqual([]);
  });
  it('moves a node out to the top level, and a group into another group', () => {
    const out = parse(applyEdits(src, reparentOps(d, [{ kind: 'node', id: 'c' }], null, { c: { x: 10, y: 400 } })).source).diagram;
    expect(out.nodes.find((n) => n.id === 'c')!.parent).toBeNull();
    const g = parse(applyEdits(src, reparentOps(d, [{ kind: 'group', id: 'inner' }], 'other', { c: { x: 520, y: 60 } })).source).diagram;
    expect(g.groups.find((x) => x.id === 'inner')!.parent).toBe('other');
    expect(g.nodes.find((n) => n.id === 'c')!.parent).toBe('inner');
  });
  it('previews the new membership without touching the diagram', () => {
    const p = withParent(d, [{ kind: 'node', id: 'a' }], 'inner');
    expect(p.nodes.find((n) => n.id === 'a')!.parent).toBe('inner');
    expect(d.nodes.find((n) => n.id === 'a')!.parent).toBeNull();
  });
});
