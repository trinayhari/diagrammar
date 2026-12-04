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
    // user past idp: after idp
    expect(sequenceReorder(d, l, { kind: 'node', id: 'user' }, cx(l.nodes.idp) + 40)?.op).toEqual({ op: 'reorder_node', id: 'user', after: 'idp' });
    // idp into the box, between web and db
    expect(sequenceReorder(d, l, { kind: 'node', id: 'idp' }, (cx(l.nodes.web) + cx(l.nodes.db)) / 2)?.op).toEqual({ op: 'reorder_node', id: 'idp', before: 'db' });
    // db out of the box, to the far left
    expect(sequenceReorder(d, l, { kind: 'node', id: 'db' }, l.nodes.user.x - 30)?.op).toEqual({ op: 'reorder_node', id: 'db', before: 'user' });
    // the box as a whole, past idp
    expect(sequenceReorder(d, l, { kind: 'group', id: 'app' }, cx(l.nodes.idp) + 40)?.op).toEqual({ op: 'reorder_node', id: 'app', after: 'idp' });
    // dropped where it was: nothing
    expect(sequenceReorder(d, l, { kind: 'node', id: 'user' }, cx(l.nodes.user) + 5)).toBeNull();
    expect(sequenceReorder(d, l, { kind: 'node', id: 'web' }, cx(l.nodes.web) - 5)).toBeNull();
    expect(sequenceReorder(d, l, { kind: 'group', id: 'app' }, cx(l.groups.app))).toBeNull();
    // and the result applies
    const op = sequenceReorder(d, l, { kind: 'node', id: 'user' }, cx(l.nodes.idp) + 40)!.op;
    const r = tryApply(seq, [op]);
    expect('source' in r && parse(r.source).diagram.sequence!.participants).toEqual(['web', 'db', 'idp', 'user']);
  });

  it('dragging a message up or down moves its line', async () => {
    const { d, l } = await view(seq);
    const y = (id: string) => l.edges[id].points[0].y;
    expect(sequenceMove(d, l, 'web->idp', y('user->web') - 5)?.op).toEqual({ op: 'move_edge', id: 'web->idp', before: 'user->web' });
    expect(sequenceMove(d, l, 'user->web', y('idp->user') + 30)?.op).toEqual({ op: 'move_edge', id: 'user->web', index: 5 });
    expect(sequenceMove(d, l, 'db->web', y('db->web') + 3)).toBeNull();
    expect(sequenceMove(d, l, 'idp->user', y('idp->user') + 40)).toBeNull();
    const r = tryApply(seq, [sequenceMove(d, l, 'web->idp', y('user->web') - 5)!.op]);
    expect('source' in r && r.source).toContain('\nweb -> idp: verify\nuser -> web: login\n');
  });

  it('arrow keys step a participant or a message one place', () => {
    const d = parse(seq).diagram;
    expect(sequenceStepOps(d, ['node:web'], -1, 0)).toEqual([{ op: 'reorder_node', id: 'web', before: 'user' }]);
    expect(sequenceStepOps(d, ['node:idp'], 1, 0)).toEqual([]);
    expect(sequenceStepOps(d, ['group:app'], 1, 0)).toEqual([{ op: 'reorder_node', id: 'app', after: 'idp' }]);
    expect(sequenceStepOps(d, ['edge:db->web'], 0, -1)).toEqual([{ op: 'move_edge', id: 'db->web', before: 'web->db' }]);
    expect(sequenceStepOps(d, ['edge:db->web'], 0, 1)).toEqual([{ op: 'move_edge', id: 'db->web', after: 'web->idp' }]);
    expect(sequenceStepOps(d, ['edge:user->web'], 0, -1)).toEqual([]);
    expect(sequenceStepOps(d, ['node:web', 'node:db'], 1, 0)).toEqual([]);
  });

  it('renames and deletes participants and messages through the usual ops', () => {
    const d = parse(seq).diagram;
    const r = tryApply(seq, [labelOp(d, 'edge:web->db', 'SELECT user')!, ...deleteOps(d, ['node:idp'])]);
    expect('source' in r && r.source).toContain('web -> db: SELECT user');
    expect('source' in r && r.source).not.toContain('idp');
    expect('source' in r && parse(r.source).diagram.diagnostics).toEqual([]);
  });
});
