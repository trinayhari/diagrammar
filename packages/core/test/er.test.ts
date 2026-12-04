import { describe, expect, it } from 'vitest';
import {
  EXAMPLES,
  applyEdit,
  applyEdits,
  applyPinned,
  describe as describeDiagram,
  layoutDiagram,
  parse,
  render,
  renderSvg,
} from '../src/index.js';
import { parseCardinality, printCardinality, rowAnchor, tableGeometry } from '../src/table.js';

const BILLING = `kind er
title "Billing"
users: Users {
  id: uuid [pk]
  email: text [unique, note: "login"]  # a comment
  team_id: uuid [fk]
  deleted_at: timestamptz [null]
}
teams { id: uuid [pk]; name: text }
orders {
  id: bigint [pk]
  user_id: uuid [fk]
  coupon_id: uuid [fk, null]
  total: numeric(10, 2)
  tags: text[]
}
coupons { id: uuid [pk] }
users.team_id -> teams.id
orders.user_id -> users.id: places
orders.coupon_id -> coupons.id
`;

describe('tables: parsing', () => {
  it('reads table bodies, one-line bodies and row flags', () => {
    const { diagram } = parse(BILLING);
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.kind).toBe('er');
    const users = diagram.nodes.find((n) => n.id === 'users')!;
    expect(users.shape).toBe('table');
    expect(users.label).toBe('Users');
    expect(users.rows).toEqual([
      { name: 'id', type: 'uuid', pk: true, line: 4 },
      { name: 'email', type: 'text', unique: true, note: 'login', line: 5 },
      { name: 'team_id', type: 'uuid', fk: true, line: 6 },
      { name: 'deleted_at', type: 'timestamptz', nullable: true, line: 7 },
    ]);
    expect(diagram.nodes.find((n) => n.id === 'teams')!.rows!.map((r) => [r.name, r.type])).toEqual([
      ['id', 'uuid'],
      ['name', 'text'],
    ]);
    const orders = diagram.nodes.find((n) => n.id === 'orders')!;
    expect(orders.rows!.map((r) => r.type)).toEqual(['bigint', 'uuid', 'uuid', 'numeric(10, 2)', 'text[]']);
  });

  it('accepts DBML-style rows, quoted names, aliases and empty bodies', () => {
    const { diagram } = parse('t {\n  id int [primary key]\n  "first name": "varchar(20)" [uk, nullable]\n  x\n}\ne {}\n');
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.nodes[0].rows).toEqual([
      { name: 'id', type: 'int', pk: true, line: 2 },
      { name: 'first name', type: 'varchar(20)', unique: true, nullable: true, line: 3 },
      { name: 'x', line: 4 },
    ]);
    expect(diagram.nodes[1]).toMatchObject({ shape: 'table', rows: [] });
    const arr = parse('t {\n  a: text[]\n  b: text []\n  c: int[][] [null]\n}').diagram;
    expect(arr.diagnostics).toEqual([]);
    expect(arr.nodes[0].rows!.map((r) => [r.type, !!r.nullable])).toEqual([['text[]', false], ['text', false], ['int[][]', true]]);
  });

  it('makes a body a table in a graph, and every node a table in kind er', () => {
    const g = parse('t { id: int }\na -> t');
    expect(g.diagram.nodes.map((n) => n.shape)).toEqual(['table', 'rounded']);
    const er = parse('kind er\na -> b\nc: C [shape: cylinder]');
    expect(er.diagram.nodes.map((n) => [n.id, n.shape, n.rows])).toEqual([
      ['c', 'cylinder', undefined],
      ['a', 'table', []],
      ['b', 'table', []],
    ]);
  });

  it('explains a table that is never closed, and edges written inside one', () => {
    const open = parse('users {\n  id: int\nteams {\n  id: int\n}');
    expect(open.diagram.diagnostics[0]).toMatchObject({ severity: 'error', line: 3, message: 'Table "users" is never closed' });
    expect(open.diagram.diagnostics[0].hint).toMatch(/"}"/);
    expect(open.diagram.nodes.map((n) => n.id)).toEqual(['users', 'teams']);
    const edge = parse('users {\n  id: int\n  users.id -> teams.id\n}');
    expect(edge.diagram.diagnostics[0].message).toMatch(/Edges can't go inside a table/);
    const eof = parse('users {\n  id: int');
    expect(eof.diagram.diagnostics[0]).toMatchObject({ line: 1, message: 'Table "users" is never closed' });
  });

  it('warns about unknown flags and duplicate rows, with hints', () => {
    const { diagram } = parse('t {\n  id: int [pkk, default: 1]\n  id: text\n}');
    const msgs = diagram.diagnostics.map((d) => d.message);
    expect(msgs).toEqual(['Unknown row flag "pkk"', 'Unknown row attribute "default"', 'Duplicate row "id" in table "t"']);
    expect(diagram.diagnostics.every((d) => d.hint)).toBe(true);
    expect(diagram.diagnostics[0].hint).toContain('Did you mean "pk"');
  });

  it('reports bad one-line bodies and a shape that conflicts with a body', () => {
    const d1 = parse('t { id: int').diagram.diagnostics[0];
    expect(d1.message).toMatch(/has rows after "\{"/);
    expect(d1.hint).toMatch(/one-line table/);
    const d2 = parse('t [shape: cylinder] { id: int }').diagram.diagnostics[0];
    expect(d2).toMatchObject({ severity: 'warning' });
    expect(d2.message).toMatch(/drawn as a table/);
    expect(parse('a -> b {').diagram.diagnostics[0].hint).toMatch(/Only a single node/);
  });
});

describe('tables: row references and cardinality', () => {
  it('resolves table.row ends, keeping the written ends in the edge id', () => {
    const { diagram } = parse(BILLING);
    expect(diagram.edges.map((e) => [e.id, e.from, e.fromRow, e.to, e.toRow])).toEqual([
      ['users.team_id->teams.id', 'users', 'team_id', 'teams', 'id'],
      ['orders.user_id->users.id', 'orders', 'user_id', 'users', 'id'],
      ['orders.coupon_id->coupons.id', 'orders', 'coupon_id', 'coupons', 'id'],
    ]);
    expect(diagram.nodes).toHaveLength(4);
  });

  it('prefers a node whose id has the dots, and leaves dotted ids of non-tables alone', () => {
    const { diagram } = parse('t { id: int }\n"t.id": x\nt.id -> api.v2');
    // `"t.id": x` isn't a node line (quoted id), so use a real dotted node instead:
    const d2 = parse('t { id: int }\nt.id\nt.id -> api.v2').diagram;
    expect(d2.edges[0]).toMatchObject({ from: 't.id', to: 'api.v2' });
    expect(d2.edges[0].fromRow).toBeUndefined();
    expect(diagram.nodes.some((n) => n.id === 'api.v2')).toBe(true);
    // Graphs with dotted ids are unchanged.
    expect(parse('api.v1 -> api.v2').diagram.edges[0]).toMatchObject({ from: 'api.v1', to: 'api.v2' });
  });

  it('resolves rows of tables whose ids have dots', () => {
    const { diagram } = parse('public.users { id: int }\nx { uid: int }\nx.uid -> public.users.id');
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.edges[0]).toMatchObject({ from: 'x', fromRow: 'uid', to: 'public.users', toRow: 'id' });
  });

  it('reports an unknown row with a suggestion, and still draws the edge to the table', () => {
    const { diagram } = parse('kind er\nusers { id: int; team_id: int }\nteams { id: int }\nusers.team -> teams.id');
    const [d] = diagram.diagnostics;
    expect(d).toMatchObject({ severity: 'error', line: 4, col: 1, message: 'Table "users" has no row "team"' });
    expect(d.hint).toContain('Did you mean "team_id"?');
    expect(diagram.edges[0]).toMatchObject({ from: 'users', to: 'teams', toRow: 'id' });
    expect(diagram.edges[0].fromRow).toBeUndefined();
  });

  it('defaults to crow\'s feet in kind er, from the rows', () => {
    const { diagram } = parse(`kind er
users { id: int [pk]; team_id: int [fk]; boss_id: int [fk, null]; badge_id: int [fk, unique] }
profiles { user_id: int [pk, fk] }
items { order_id: int [pk, fk]; product_id: int [pk, fk] }
teams { id: int [pk] }
users.team_id -> teams.id
users.boss_id -> users.id
users.badge_id -> teams.id
profiles.user_id -> users.id
items.order_id -> teams.id
teams.id -> users.team_id
users <-> teams
users -- teams
users.team_id <- teams.id`);
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.edges.map((e) => `${e.arrowStart}:${e.arrowEnd}`)).toEqual([
      'zero-or-many:one',
      'zero-or-many:zero-or-one',
      'zero-or-one:one',
      'zero-or-one:one',
      'zero-or-many:one', // part of a composite key: not one-to-one
      'one:zero-or-many', // written parent -> child
      'zero-or-many:zero-or-many',
      'zero-or-many:one',
      'one:zero-or-many', // `<-` reverses: from teams.id to users.team_id
    ]);
  });

  it('takes card, arrow and start on any edge, and keeps graph arrows otherwise', () => {
    const { diagram } = parse('a -> b [card: "1..n:0..1"]\na -> b [card: many-to-many, arrow: one]\na -> b\na -> b [start: zero-or-one]');
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.edges.map((e) => `${e.arrowStart}:${e.arrowEnd}`)).toEqual(['one-or-many:zero-or-one', 'zero-or-many:one', 'none:arrow', 'zero-or-one:arrow']);
    const bad = parse('a -> b [card: lots]').diagram.diagnostics[0];
    expect(bad).toMatchObject({ severity: 'error', message: 'Unknown cardinality "lots"' });
    expect(bad.hint).toMatch(/0\.\.n:1/);
    expect(parse('a -> b [arrow: crow]').diagram.diagnostics[0].hint).toMatch(/zero-or-many/);
  });

  it('reads and prints cardinalities', () => {
    expect(parseCardinality('0..n:1')).toEqual({ start: 'zero-or-many', end: 'one' });
    expect(parseCardinality(' * : 0..1 ')).toEqual({ start: 'zero-or-many', end: 'zero-or-one' });
    expect(parseCardinality('one-to-many')).toEqual({ start: 'one', end: 'zero-or-many' });
    expect(parseCardinality('1:2')).toBeUndefined();
    expect(parseCardinality('1')).toBeUndefined();
    expect(printCardinality('one-or-many', 'zero-or-one')).toBe('1..n:0..1');
    expect(printCardinality('arrow', 'one')).toBeUndefined();
  });
});

describe('tables: layout and drawing', () => {
  it('attaches row edges at their rows, on the facing sides', async () => {
    const { diagram } = parse(BILLING);
    const layout = await layoutDiagram(diagram);
    for (const e of diagram.edges) {
      const pts = layout.edges[e.id].points;
      const a = layout.nodes[e.from];
      const b = layout.nodes[e.to];
      const from = diagram.nodes.find((n) => n.id === e.from)!;
      const to = diagram.nodes.find((n) => n.id === e.to)!;
      expect(pts[0].y).toBeCloseTo(a.y + rowAnchor(from, e.fromRow)!, 0);
      expect(pts[pts.length - 1].y).toBeCloseTo(b.y + rowAnchor(to, e.toRow)!, 0);
      // Referencing tables sit left of what they reference: out of the right side, into the left.
      expect(pts[0].x).toBeCloseTo(a.x + a.w, 0);
      expect(pts[pts.length - 1].x).toBeCloseTo(b.x, 0);
    }
  });

  it('sizes tables from their rows, and attaches table-level edges at the header', async () => {
    const { diagram } = parse('kind er\na { id: int [pk] }\nb {\n  id: int\n  description_of_the_thing: varchar(255) [unique, null]\n}\na -> b');
    const [a, b] = diagram.nodes;
    expect(tableGeometry(a).h).toBe(36 + 26 + 4);
    expect(tableGeometry(b).w).toBeGreaterThan(tableGeometry(a).w);
    const layout = await layoutDiagram(diagram);
    expect(layout.nodes.b.h).toBe(36 + 2 * 26 + 4);
    const pts = layout.edges['a->b'].points;
    expect(pts[0].y).toBeCloseTo(layout.nodes.a.y + 18, 0);
    expect(pts[pts.length - 1].y).toBeCloseTo(layout.nodes.b.y + 18, 0);
  });

  it('loops a self reference out and back on the right side', async () => {
    const { diagram } = parse('kind er\nemployees {\n  id: int [pk]\n  manager_id: int [fk, null]\n}\nemployees.manager_id -> employees.id');
    const layout = await layoutDiagram(diagram);
    const box = layout.nodes.employees;
    const pts = layout.edges['employees.manager_id->employees.id'].points;
    expect(pts).toHaveLength(4);
    expect(pts[0].x).toBeCloseTo(box.x + box.w, 0);
    expect(pts[1].x).toBeGreaterThanOrEqual(box.x + box.w + 40);
    expect(pts[3].y).toBeCloseTo(box.y + 36 + 13, 0);
    expect(layout.width).toBeGreaterThanOrEqual(pts[1].x);
  });

  it('reroutes pinned tables from their rows', async () => {
    const { diagram } = parse(BILLING);
    const layout = await layoutDiagram(diagram);
    applyPinned(diagram, layout, { teams: { x: -400, y: 500 } });
    const pts = layout.edges['users.team_id->teams.id'].points;
    const users = layout.nodes.users;
    expect(pts[0]).toEqual({ x: users.x, y: users.y + rowAnchor(diagram.nodes[0], 'team_id')! });
    expect(pts[pts.length - 1]).toEqual({ x: -400 + layout.nodes.teams.w, y: 500 + 36 + 13 });
  });

  it('draws rows the editor can hit-test, keys as badges, nullable types with "?"', async () => {
    const r = await render(BILLING);
    expect(r.diagnostics).toEqual([]);
    expect(r.svg).toContain('data-fd-kind="node" data-fd-id="users" data-fd-shape="table"');
    expect(r.svg).toContain('data-fd-kind="row" data-fd-id="users.email" data-fd-table="users" data-fd-row="email"');
    expect(r.svg).toMatch(/>PK<\/text>/);
    expect(r.svg).toMatch(/>UK<\/text>/);
    expect(r.svg).toMatch(/timestamptz<tspan[^>]*>\?<\/tspan>/);
    expect(r.svg).toContain('<title>login</title>');
    expect(r.svg).toContain('>login</text>');
    expect(r.svg).toContain('text[]');
    expect(r.svg).toContain('numeric(10, 2)');
  });

  it('draws in every theme, with crow\'s feet', async () => {
    const { diagram } = parse(BILLING);
    const layout = await layoutDiagram(diagram);
    for (const theme of ['default', 'dark', 'mono', 'sketch']) {
      const svg = renderSvg(diagram, layout, { theme });
      expect(svg, theme).toContain('data-fd-shape="table"');
      // zero-or-many draws a circle; one draws bars only.
      expect(svg.match(/<circle /g)?.length, theme).toBeGreaterThanOrEqual(3);
    }
    expect(renderSvg(diagram, layout, { theme: 'dark' })).toContain('#3b2f12');
    expect(renderSvg(diagram, layout, { theme: 'mono' })).not.toContain('#fdf0c8');
  });

  it('escapes table, row and type text', async () => {
    const r = await render('t: "<T>" {\n  "<b>": "a<b>" [note: "x & y"]\n}');
    expect(r.svg).not.toContain('<b>');
    expect(r.svg).toContain('&lt;b&gt;');
    expect(r.svg).toContain('x &amp; y');
  });

  it('renders the er examples without diagnostics', async () => {
    for (const [name, ex] of Object.entries(EXAMPLES).filter(([k]) => k.startsWith('er-'))) {
      const r = await render(ex.source);
      expect(r.diagnostics, name).toEqual([]);
      expect(r.diagram.kind, name).toBe('er');
    }
  });

  it('summarizes tables and cardinalities in describe()', () => {
    const text = describeDiagram(parse(BILLING).diagram);
    expect(text).toContain('Kind: er');
    expect(text).toContain('table users "Users":\n    id: uuid [pk]\n    email: text [unique, note: "login"]');
    expect(text).toContain('orders.coupon_id->coupons.id (card 0..n:0..1)');
  });
});

describe('tables: edit operations', () => {
  const src = 'kind er\nusers: Users {\n  id: uuid [pk]\n  team_id: uuid [fk]  # the team\n}\nteams { id: uuid [pk]; name: text }\nusers.team_id -> teams.id\norders -> users\n';

  it('renames a table, carrying its table.row edges', () => {
    const out = applyEdit(src, { op: 'rename_node', id: 'users', newId: 'accounts' });
    expect(out).toBe('kind er\naccounts: Users {\n  id: uuid [pk]\n  team_id: uuid [fk]  # the team\n}\nteams { id: uuid [pk]; name: text }\naccounts.team_id -> teams.id\norders -> accounts\n');
    expect(applyEdit(src, { op: 'rename_node', id: 'teams', newId: 'orgs' })).toContain('orgs: teams { id: uuid [pk]; name: text }\nusers.team_id -> orgs.id');
  });

  it('removes a table with its body and its row edges', () => {
    expect(applyEdit(src, { op: 'remove_node', id: 'users' })).toBe('kind er\nteams { id: uuid [pk]; name: text }\norders\n');
    expect(applyEdit(src, { op: 'remove_node', id: 'teams' })).toBe('kind er\nusers: Users {\n  id: uuid [pk]\n  team_id: uuid [fk]  # the team\n}\norders -> users\n');
  });

  it('updates a table keeping its body', () => {
    expect(applyEdit(src, { op: 'update_node', id: 'teams', label: 'Teams', attrs: { color: 'blue' } })).toContain('teams: Teams [color: blue] { id: uuid [pk]; name: text }');
    expect(applyEdit(src, { op: 'update_node', id: 'users', label: 'All users' })).toContain('users: All users {\n  id: uuid [pk]\n');
  });

  it('moves tables into groups whole', () => {
    const out = applyEdit(src, { op: 'add_group', id: 'core', members: ['users', 'teams'] });
    expect(out).toContain('group core {\n  users: Users {\n    id: uuid [pk]\n    team_id: uuid [fk]  # the team\n  }\n  teams { id: uuid [pk]; name: text }\n}');
    expect(parse(out).diagram.diagnostics).toEqual([]);
    const back = applyEdit(out, { op: 'update_node', id: 'users', group: null });
    expect(parse(back).diagram.nodes.find((n) => n.id === 'users')).toMatchObject({ parent: null, rows: expect.any(Array) });
    expect(parse(back).diagram.diagnostics).toEqual([]);
  });

  it('adds rows: in a body, after a row, to a one-line body, and to a table without one', () => {
    expect(applyEdit(src, { op: 'add_row', table: 'users', name: 'email', type: 'text', unique: true, after: 'id' })).toContain(
      '  id: uuid [pk]\n  email: text [unique]\n  team_id: uuid [fk]  # the team\n',
    );
    expect(applyEdit(src, { op: 'add_row', table: 'users', name: 'bio', note: 'a "short" one' })).toContain('  team_id: uuid [fk]  # the team\n  bio [note: "a \\"short\\" one"]\n}');
    expect(applyEdit(src, { op: 'add_row', table: 'teams', name: 'plan', type: 'text', nullable: true })).toContain('teams { id: uuid [pk]; name: text; plan: text [null] }');
    const orders = applyEdit(src, { op: 'add_row', table: 'orders', name: 'id', type: 'bigint', pk: true });
    expect(orders).toContain('orders {\n  id: bigint [pk]\n}');
    expect(parse(orders).diagram.diagnostics).toEqual([]);
    const long = applyEdit(src, { op: 'add_row', table: 'teams', name: 'a_rather_long_column_name', type: 'timestamp with time zone', note: 'when it was made, in UTC' });
    expect(long).toContain('teams {\n  id: uuid [pk]\n  name: text\n  a_rather_long_column_name: timestamp with time zone [note: "when it was made, in UTC"]\n}');
  });

  it('updates rows, renaming their edges', () => {
    const out = applyEdit(src, { op: 'update_row', table: 'users', name: 'team_id', newName: 'org_id', nullable: true });
    expect(out).toContain('  org_id: uuid [fk, null]  # the team\n');
    expect(out).toContain('users.org_id -> teams.id');
    expect(parse(out).diagram.diagnostics).toEqual([]);
    const one = applyEdit(src, { op: 'update_row', table: 'teams', name: 'id', newName: 'team_id', type: 'bigint', pk: false });
    expect(one).toContain('teams { team_id: bigint; name: text }\nusers.team_id -> teams.team_id');
    expect(applyEdit(src, { op: 'update_row', table: 'users', name: 'id', type: null })).toContain('  id [pk]\n');
  });

  it('removes rows with their edges', () => {
    expect(applyEdit(src, { op: 'remove_row', table: 'users', name: 'team_id' })).toBe('kind er\nusers: Users {\n  id: uuid [pk]\n}\nteams { id: uuid [pk]; name: text }\norders -> users\n');
    expect(applyEdit(src, { op: 'remove_row', table: 'teams', name: 'name' })).toContain('teams { id: uuid [pk] }');
  });

  it('adds edges between rows, and explains unknown ones', () => {
    expect(applyEdit(src, { op: 'add_edge', from: 'orders', to: 'teams.id' })).toContain('orders -> teams.id\n');
    expect(() => applyEdit(src, { op: 'add_edge', from: 'users.team', to: 'teams.id' })).toThrow(/Table "users" has no row "team" — did you mean "team_id"\?/);
    expect(() => applyEdit(src, { op: 'add_row', table: 'users', name: 'id' })).toThrow(/already has a row "id"/);
    expect(() => applyEdit(src, { op: 'update_row', table: 'users', name: 'nope' })).toThrow(/has no row "nope"/);
    expect(() => applyEdit('a -> b', { op: 'remove_row', table: 'a', name: 'x' })).toThrow(/"a" is not a table/);
    expect(() => applyEdit(src, { op: 'add_row', table: 'users', name: 'bad"name' })).toThrow(/not a valid row name/);
  });

  it('removes and updates row edges by their ids', () => {
    const out = applyEdits(src, [
      { op: 'update_edge', id: 'users.team_id->teams.id', label: 'belongs to', attrs: { card: '1:1' } },
      { op: 'remove_edge', id: 'orders->users' },
    ]);
    expect(out.source).toContain('users.team_id -> teams.id: belongs to [card: 1:1]\n');
    expect(out.source).not.toContain('orders -> users');
    expect(out.diagnostics).toEqual([]);
  });
});

describe('tables: review fixes', () => {
  it('reads parent-to-child relationships the right way round', () => {
    const { diagram } = parse(`kind er
users { id: int [pk]; email: text [unique] }
profiles { user_id: int [pk, fk] }
orders { user_email: text [fk, null] }
users.id -> profiles.user_id
users.email -> orders.user_email`);
    expect(diagram.edges.map((e) => `${e.arrowStart}:${e.arrowEnd}`)).toEqual(['one:zero-or-one', 'zero-or-one:zero-or-many']);
  });

  it('keeps a bare "kind" line a node, as before kind lines existed', () => {
    const { diagram } = parse('kind\nkind -> b');
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.kind).toBe('graph');
    expect(diagram.nodes.map((n) => n.id)).toEqual(['kind', 'b']);
    expect(parse(applyEdit('kind -> b', { op: 'remove_edge', id: 'kind->b' })).diagram.diagnostics).toEqual([]);
  });

  it('warns about an edge end naming a table that does not exist', () => {
    const { diagram } = parse('kind er\nusers { id: int [pk] }\norders { user_id: int [fk] }\norders.user_id -> user.id');
    const [w] = diagram.diagnostics;
    expect(w).toMatchObject({ severity: 'warning', line: 4, col: 19, message: 'No table "user": "user.id" is drawn as a new table' });
    expect(w.hint).toContain('Did you mean users.id?');
    // Graphs keep dotted ids without a word.
    expect(parse('users { id: int }\na -> api.v2').diagram.diagnostics).toEqual([]);
  });

  it('warns about a nullable primary key', () => {
    const [w] = parse('t { id: int [pk, null] }').diagram.diagnostics;
    expect(w).toMatchObject({ severity: 'warning', message: 'Row "id" is a primary key and nullable' });
    expect(w.hint).toMatch(/drop "null"/);
  });

  it('reads "type?" as nullable, and keeps "$" out of row names', () => {
    expect(parse('t { a: text?; b: int }').diagram.nodes[0].rows!.map((r) => [r.type, !!r.nullable])).toEqual([
      ['text', true],
      ['int', false],
    ]);
    expect(parse('t { id$: int }').diagram.diagnostics[0].hint).toMatch(/Quote a column name/);
    expect(applyEdit('t { a: int }', { op: 'add_row', table: 't', name: 'x$' })).toContain('"x$"');
  });

  it('refuses to rename a connected row to a name an edge cannot reach', () => {
    const src = 'kind er\nusers { id: int [pk] }\norders { user_id: int [fk] }\norders.user_id -> users.id\n';
    expect(() => applyEdit(src, { op: 'update_row', table: 'orders', name: 'user_id', newName: 'user id' })).toThrow(/can't be written as an edge end/);
    expect(() => applyEdit(src, { op: 'update_row', table: 'users', name: 'id', newName: 'user id' })).toThrow(/can't be written as an edge end/);
    // A row without edges can take any name; it's written quoted.
    expect(applyEdit(src, { op: 'add_row', table: 'users', name: 'nick' }).includes('nick')).toBe(true);
    expect(applyEdit(applyEdit(src, { op: 'add_row', table: 'users', name: 'nick' }), { op: 'update_row', table: 'users', name: 'nick', newName: 'nick name' })).toContain('"nick name"');
  });

  it('runs lines down the left side top to bottom', async () => {
    const { diagram } = parse('kind er\ndirection down\na { id: int [pk]; b_id: int [fk] }\nb { id: int [pk]; c_id: int [fk] }\nc { id: int [pk] }\na.b_id -> b.id\nb.c_id -> c.id');
    const layout = await layoutDiagram(diagram);
    for (const e of diagram.edges) {
      const pts = layout.edges[e.id].points;
      expect(pts[0].x).toBeCloseTo(layout.nodes[e.from].x, 0);
      expect(pts[pts.length - 1].x).toBeCloseTo(layout.nodes[e.to].x, 0);
    }
    // Stacked, not a staircase.
    expect(Math.abs(layout.nodes.a.x - layout.nodes.c.x)).toBeLessThan(60);
  });

  it('gives lines that meet at one row ends of their own, within the row', async () => {
    const { diagram } = parse('kind er\nusers { id: int [pk] }\nposts { author_id: int [fk] }\ncomments { author_id: int [fk, null] }\nposts.author_id -> users.id\ncomments.author_id -> users.id');
    const layout = await layoutDiagram(diagram);
    const ys = diagram.edges.map((e) => layout.edges[e.id].points.at(-1)!.y);
    expect(Math.abs(ys[0] - ys[1])).toBeGreaterThanOrEqual(8);
    const row = layout.nodes.users.y + 36;
    for (const y of ys) expect(y > row && y < row + 26).toBe(true);
    const svg = renderSvg(diagram, layout);
    expect(svg).toContain('r="3.8"');
  });

  it('loops a table-level self reference out of the header and back', async () => {
    const { diagram } = parse('kind er\nemployees { id: int [pk] }\nemployees -> employees: manages');
    const layout = await layoutDiagram(diagram);
    const pts = layout.edges['employees->employees'].points;
    expect(pts).toHaveLength(4);
    expect(pts[3].y - pts[0].y).toBe(14);
  });
});
