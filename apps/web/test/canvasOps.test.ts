import { parse } from '@diagrammar/core';
import { describe, expect, it } from 'vitest';
import {
  addGroupOps,
  addNodeOps,
  commitMove,
  connectOps,
  connectToNewNodeOps,
  deleteOps,
  draggedNodes,
  duplicateOps,
  edgeLookOp,
  freshId,
  groupMembershipOp,
  labelOp,
  movedPositions,
  movedMessageId,
  sequenceMove,
  sequenceReorder,
  sequenceStepOps,
  tryApply,
} from '../src/lib/canvasOps';

const src = `title "Shop"

# the storefront
web: Web frontend
group data "Data" [color: green] {
  db: Postgres [shape: cylinder]
  cache: Redis
}

web -> api: REST
api -> db
api -> db: replica
api ..> cache
`;
const d = () => parse(src).diagram;
const apply = (ops: Parameters<typeof tryApply>[1], s = src) => {
  const r = tryApply(s, ops);
  if ('error' in r) throw new Error(r.error);
  return r.source;
};

describe('delete', () => {
  it('removes edges (repeats from the highest index), nodes with their edges, and groups keeping members', () => {
    const ops = deleteOps(d(), ['edge:api->db', 'edge:api->db#2']);
    expect(ops).toEqual([
      { op: 'remove_edge', id: 'api->db#2' },
      { op: 'remove_edge', id: 'api->db' },
    ]);
    const out = apply(ops);
    expect(out).not.toMatch(/api -> db/);
    expect(out).toContain('# the storefront');
  });
  it("doesn't remove an edge separately when one of its nodes goes too", () => {
    const ops = deleteOps(d(), ['node:web', 'edge:web->api']);
    expect(ops).toEqual([{ op: 'remove_node', id: 'web' }]);
    const out = apply(ops);
    expect(out).not.toMatch(/web/);
    // api was only implicit; it's kept as a declared node
    expect(parse(out).diagram.nodes.some((n) => n.id === 'api')).toBe(true);
  });
  it('ungroups when deleting a group', () => {
    const out = apply(deleteOps(d(), ['group:data']));
    expect(out).not.toMatch(/group data/);
    expect(out).toMatch(/^db: Postgres \[shape: cylinder\]$/m);
  });
});

describe('move', () => {
  it('drags selected nodes and everything inside selected groups', () => {
    expect(draggedNodes(d(), ['group:data', 'node:web']).sort()).toEqual(['cache', 'db', 'web']);
  });
  it('writes rounded pinned positions into the layout block', () => {
    const pos = movedPositions({ web: { x: 10, y: 20 }, db: { x: 100, y: 5 } }, 12.4, -3.6);
    expect(pos).toEqual({ web: { x: 22, y: 16 }, db: { x: 112, y: 1 } });
    const out = commitMove(src, pos);
    expect(out).toMatch(/layout \{\n {2}web: 22, 16\n {2}db: 112, 1\n\}/);
    expect(parse(out).diagram.positions.db).toEqual({ x: 112, y: 1 });
  });
  it('ignores nodes removed during the drag (an agent deleted one)', () => {
    const out = commitMove(src, { web: { x: 1, y: 2 }, gone: { x: 3, y: 4 } });
    expect(parse(out).diagram.positions).toEqual({ web: { x: 1, y: 2 } });
    expect(commitMove(src, { gone: { x: 3, y: 4 } })).toBe(src);
  });
});

describe('labels', () => {
  it('maps inline edits to update ops', () => {
    expect(labelOp(d(), 'node:web', 'Storefront')).toEqual({ op: 'update_node', id: 'web', label: 'Storefront' });
    expect(labelOp(d(), 'node:web', 'Web frontend')).toBeNull();
    expect(labelOp(d(), 'edge:web->api', '')).toEqual({ op: 'update_edge', id: 'web->api', label: null });
    expect(labelOp(d(), 'group:data', 'Storage')).toEqual({ op: 'update_group', id: 'data', label: 'Storage' });
    const out = apply([labelOp(d(), 'edge:api->db#2', 'read replica')!]);
    expect(out).toContain('api -> db: "read replica"'.replace(/"/g, '')); // plain label, no quotes needed
  });
});

describe('connect and add', () => {
  it('connects two nodes', () => {
    expect(connectOps(d(), 'web', 'web')).toEqual([]);
    const out = apply(connectOps(d(), 'web', 'db'));
    expect(out).toMatch(/^web -> db$/m);
  });
  it('dropping a connection on empty canvas makes a pinned, connected node in the same group', () => {
    const { ops, id } = connectToNewNodeOps(d(), 'db', { x: 300, y: 200 });
    expect(id).toBe('node1');
    const out = apply(ops);
    const diag = parse(out).diagram;
    expect(diag.nodes.find((n) => n.id === 'node1')).toMatchObject({ parent: 'data', label: 'New node', shape: 'cylinder' });
    expect(diag.edges.some((e) => e.from === 'db' && e.to === 'node1')).toBe(true);
    expect(diag.positions.node1).toEqual({ x: 240, y: 178 });
  });
  it('adds nodes by shape with fresh ids', () => {
    const { ops, id } = addNodeOps(d(), { shape: 'cylinder' });
    expect(id).toBe('cylinder');
    expect(apply(ops)).toMatch(/^cylinder: Cylinder \[shape: cylinder\]$/m);
    expect(freshId(d(), 'db')).toBe('db2');
    expect(freshId(d(), 'Payment Service')).toBe('payment_service');
  });
  it('groups the selected nodes', () => {
    const { ops, id } = addGroupOps(d(), ['node:web', 'node:api']);
    expect(id).toBe('group1');
    const diag = parse(apply(ops)).diagram;
    expect(diag.nodes.filter((n) => n.parent === 'group1').map((n) => n.id).sort()).toEqual(['api', 'web']);
  });
  it('duplicates nodes with their attributes next to the originals', () => {
    const { ops, ids } = duplicateOps(d(), ['node:db'], { db: { x: 50, y: 60 } });
    expect(ids).toEqual(['db2']);
    const diag = parse(apply(ops)).diagram;
    expect(diag.nodes.find((n) => n.id === 'db2')).toMatchObject({ shape: 'cylinder', parent: 'data' });
    expect(diag.positions.db2).toEqual({ x: 82, y: 92 });
  });
  it('moves nodes between groups', () => {
    const out = apply([groupMembershipOp('node', 'web', 'data')]);
    expect(parse(out).diagram.nodes.find((n) => n.id === 'web')!.parent).toBe('data');
  });
});

describe('edge look', () => {
  const edge = (id: string) => parse(src).diagram.edges.find((e) => e.id === id)!;
  const line = (out: string, re: RegExp) => out.split('\n').find((l) => re.test(l));
  it('prefers arrow operators', () => {
    expect(line(apply([edgeLookOp(edge('web->api'), { style: 'dashed' })]), /^web .*api/)).toBe('web ..> api: REST');
    expect(line(apply([edgeLookOp(edge('web->api'), { thickness: 2.5 })]), /^web .*api/)).toBe('web => api: REST');
    expect(line(apply([edgeLookOp(edge('web->api'), { arrowStart: 'arrow' })]), /^web .*api/)).toBe('web <-> api: REST');
    expect(line(apply([edgeLookOp(edge('web->api'), { arrowEnd: 'none' })]), /^web .*api/)).toBe('web -- api: REST');
    expect(line(apply([edgeLookOp(edge('api->cache'), { style: 'solid' })]), /^api.*cache/)).toBe('api -> cache');
  });
  it('falls back to attributes for what operators cannot say', () => {
    expect(line(apply([edgeLookOp(edge('web->api'), { style: 'dotted' })]), /^web .*api/)).toBe('web -> api: REST [style: dotted]');
    expect(line(apply([edgeLookOp(edge('web->api'), { arrowEnd: 'diamond' })]), /^web .*api/)).toBe('web -> api: REST [arrow: diamond]');
    expect(line(apply([edgeLookOp(edge('web->api'), { thickness: 4 })]), /^web .*api/)).toBe('web -> api: REST [thickness: 4]');
  });
  it('round-trips: the parsed edge has the requested look', () => {
    const out = apply([edgeLookOp(edge('web->api'), { style: 'dotted', arrowStart: 'circle', arrowEnd: 'open' })]);
    expect(parse(out).diagram.edges.find((e) => e.id === 'web->api')).toMatchObject({ style: 'dotted', arrowStart: 'circle', arrowEnd: 'open' });
  });
});

describe('tryApply', () => {
  it('returns the error and hint instead of throwing', () => {
    const r = tryApply(src, [{ op: 'remove_node', id: 'nope' }]);
    expect(r).toMatchObject({ error: 'No node "nope"' });
    expect((r as { hint: string }).hint).toMatch(/Known nodes/);
  });
});

describe('sequence diagrams on the canvas', () => {
  const seq = `kind sequence
user: User [shape: person]
group app "App" {
  web: Web
  db: DB [shape: cylinder]
}
idp: IdP

user -> web: login
web -> db: find user
db ..> web: row
web -> idp: verify
idp ..> user: ok
`;
  const view = async (source: string) => {
    const { layoutDiagram } = await import('@diagrammar/core');
    const d = parse(source).diagram;
    return { d, l: await layoutDiagram(d) };
  };
  const cx = (b: { x: number; w: number }) => b.x + b.w / 2;

  it('never pins: move ops are dropped from canvas edits', () => {
    const r = tryApply(seq, [{ op: 'add_node', id: 'cache', label: 'Cache' }, { op: 'move', id: 'cache', x: 10, y: 20 }]);
    expect('source' in r && r.source).toContain('cache: Cache');
    expect('source' in r && r.source).not.toContain('layout');
    const { ops } = addNodeOps(parse(seq).diagram, { at: { x: 5, y: 5 } });
    const r2 = tryApply(seq, ops);
    expect('source' in r2 && r2.source).not.toContain('layout {');
  });

  it('dragging a participant sideways reorders it, into or out of a box', async () => {
    const { d, l } = await view(seq);
    const ops = (ref: { kind: string; id: string }, x: number) => sequenceReorder(d, l, ref, x)?.ops;
    // user past idp: after idp
    expect(ops({ kind: 'node', id: 'user' }, cx(l.nodes.idp) + 40)).toEqual([{ op: 'reorder_node', id: 'user', after: 'idp' }]);
    // idp into the box, between web and db: into the box first
    expect(ops({ kind: 'node', id: 'idp' }, (cx(l.nodes.web) + cx(l.nodes.db)) / 2)).toEqual([
      { op: 'update_node', id: 'idp', group: 'app' },
      { op: 'reorder_node', id: 'idp', before: 'db' },
    ]);
    // db out of the box, to the far left
    expect(ops({ kind: 'node', id: 'db' }, l.nodes.user.x - 30)).toEqual([
      { op: 'update_node', id: 'db', group: null },
      { op: 'reorder_node', id: 'db', before: 'user' },
    ]);
    // within the box
    expect(ops({ kind: 'node', id: 'web' }, cx(l.nodes.db) + 20)).toEqual([{ op: 'reorder_node', id: 'web', after: 'db' }]);
    // the box as a whole, past idp
    expect(ops({ kind: 'group', id: 'app' }, cx(l.nodes.idp) + 40)).toEqual([{ op: 'reorder_node', id: 'app', after: 'idp' }]);
    // dropped where it was: nothing
    expect(sequenceReorder(d, l, { kind: 'node', id: 'user' }, cx(l.nodes.user) + 5)).toBeNull();
    expect(sequenceReorder(d, l, { kind: 'node', id: 'web' }, cx(l.nodes.web) - 5)).toBeNull();
    expect(sequenceReorder(d, l, { kind: 'group', id: 'app' }, cx(l.groups.app))).toBeNull();
    // and the results apply
    const order = (o: ReturnType<typeof ops>) => {
      const r = tryApply(seq, o!);
      return 'source' in r ? parse(r.source).diagram.sequence!.participants : r.error;
    };
    expect(order(ops({ kind: 'node', id: 'user' }, cx(l.nodes.idp) + 40))).toEqual(['web', 'db', 'idp', 'user']);
    expect(order(ops({ kind: 'node', id: 'idp' }, (cx(l.nodes.web) + cx(l.nodes.db)) / 2))).toEqual(['user', 'web', 'idp', 'db']);
    expect(order(ops({ kind: 'node', id: 'db' }, l.nodes.user.x - 30))).toEqual(['db', 'user', 'web', 'idp']);
  });

  it('dragging a message up or down moves its line, also past notes and into or out of frames', async () => {
    const src = `kind sequence
a
b
a -> b: one
alt "ok" {
  b ..> a: two
} else "no" {
  b ..> a: three
}
note over a: hi
a -> b: four
`;
    const { d, l } = await view(src);
    const y = (id: string) => l.edges[id].points[0].y;
    const fr = l.extras!.frames![0];
    const note = l.extras!.notes![0];
    const op = (id: string, at: number) => sequenceMove(d, l, id, at)?.op;
    expect(op('a->b#2', y('a->b') - 30)).toEqual({ op: 'move_edge', id: 'a->b#2', before: 'a->b' });
    expect(op('a->b#2', fr.box.y - 6)).toEqual({ op: 'move_edge', id: 'a->b#2', before: 'alt1' });
    expect(op('a->b#2', fr.box.y + 10)).toEqual({ op: 'move_edge', id: 'a->b#2', before: 'b->a' });
    expect(op('a->b#2', fr.dividers[0].y - 6)).toEqual({ op: 'move_edge', id: 'a->b#2', in: 'alt1', section: 0 });
    expect(op('a->b#2', fr.box.y + fr.box.h - 6)).toEqual({ op: 'move_edge', id: 'a->b#2', in: 'alt1' });
    expect(op('a->b#2', note.box.y - 4)).toEqual({ op: 'move_edge', id: 'a->b#2', before: 'note1' });
    expect(op('a->b', y('a->b#2') + 40)).toEqual({ op: 'move_edge', id: 'a->b', index: 3 });
    // where it is: nothing
    expect(sequenceMove(d, l, 'a->b#2', y('a->b#2') + 3)).toBeNull();
    expect(sequenceMove(d, l, 'a->b#2', note.box.y + note.box.h + 2)).toBeNull();
    const r = tryApply(src, [op('a->b#2', fr.dividers[0].y - 6)!]);
    expect('source' in r && r.source).toContain('  b ..> a: two\n  a -> b: four\n} else');
  });

  it('arrow keys step a participant or a message one place', () => {
    const d = parse(seq).diagram;
    // next to a box, a participant steps into it at the near end; its members step out of it at its ends
    expect(sequenceStepOps(d, ['node:user'], 1, 0)).toEqual([
      { op: 'update_node', id: 'user', group: 'app' },
      { op: 'reorder_node', id: 'user', before: 'web' },
    ]);
    expect(sequenceStepOps(d, ['node:web'], 1, 0)).toEqual([{ op: 'reorder_node', id: 'web', after: 'db' }]);
    expect(sequenceStepOps(d, ['node:web'], -1, 0)).toEqual([
      { op: 'update_node', id: 'web', group: null },
      { op: 'reorder_node', id: 'web', before: 'app' },
    ]);
    expect(sequenceStepOps(d, ['node:idp'], -1, 0)).toEqual([
      { op: 'update_node', id: 'idp', group: 'app' },
      { op: 'reorder_node', id: 'idp', after: 'db' },
    ]);
    const into = tryApply(seq, sequenceStepOps(d, ['node:idp'], -1, 0));
    const inside = 'source' in into ? parse(into.source).diagram : d;
    expect(inside.sequence!.participants).toEqual(['user', 'web', 'db', 'idp']);
    expect(inside.nodes.find((n) => n.id === 'idp')!.parent).toBe('app');
    expect(sequenceStepOps(d, ['node:idp'], 1, 0)).toEqual([]);
    expect(sequenceStepOps(d, ['group:app'], 1, 0)).toEqual([{ op: 'reorder_node', id: 'app', after: 'idp' }]);
    expect(sequenceStepOps(d, ['edge:db->web'], 0, -1)).toEqual([{ op: 'move_edge', id: 'db->web', before: 'web->db' }]);
    expect(sequenceStepOps(d, ['edge:db->web'], 0, 1)).toEqual([{ op: 'move_edge', id: 'db->web', before: 'idp->user' }]);
    expect(sequenceStepOps(d, ['edge:idp->user'], 0, 1)).toEqual([]);
    expect(sequenceStepOps(d, ['edge:user->web'], 0, -1)).toEqual([]);
    expect(sequenceStepOps(d, ['node:web', 'node:db'], 1, 0)).toEqual([]);
    const r = tryApply(seq, sequenceStepOps(d, ['node:web'], -1, 0));
    const after = 'source' in r ? parse(r.source).diagram : d;
    expect(after.sequence!.participants).toEqual(['user', 'web', 'db', 'idp']);
    expect(after.nodes.find((n) => n.id === 'web')!.parent).toBeNull();
  });

  it('knows the id a message has after a move, for repeats of a pair', () => {
    const src = 'kind sequence\na -> b: one\nb ..> a: x\na -> b: two\n';
    const d = parse(src).diagram;
    const op = sequenceStepOps(d, ['edge:a->b#2'], 0, -1)[0];
    expect(movedMessageId(d, op)).toBe('a->b#2');
    const r = tryApply(src, [op]);
    const d2 = parse('source' in r ? r.source : '').diagram;
    expect(d2.edges.find((e) => e.id === 'a->b#2')?.label).toBe('two');
    const op2 = sequenceStepOps(d2, ['edge:a->b#2'], 0, -1)[0];
    expect(movedMessageId(d2, op2)).toBe('a->b');
    const r2 = tryApply('source' in r ? r.source : '', [op2]);
    expect(parse('source' in r2 ? r2.source : '').diagram.edges.find((e) => e.id === 'a->b')?.label).toBe('two');
    expect(movedMessageId(d, { op: 'move_edge', id: 'a->b', index: 9 })).toBe('a->b#2');
    expect(movedMessageId(d, { op: 'add_node', id: 'x' })).toBeUndefined();
  });

  it('renames and deletes participants and messages through the usual ops', () => {
    const d = parse(seq).diagram;
    const r = tryApply(seq, [labelOp(d, 'edge:web->db', 'SELECT user')!, ...deleteOps(d, ['node:idp'])]);
    expect('source' in r && r.source).toContain('web -> db: SELECT user');
    expect('source' in r && r.source).not.toContain('idp');
    expect('source' in r && parse(r.source).diagram.diagnostics).toEqual([]);
  });
});
