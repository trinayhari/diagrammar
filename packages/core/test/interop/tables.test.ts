// Tables (kind er) in the draw.io and Excalidraw exports, and draw.io tables imported back.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { exportDrawio, exportExcalidraw, importDrawio, layoutDiagram, parse, parseXml } from '../../src/index.js';
import type { Layout } from '../../src/index.js';
import { findAll } from '../../src/interop/xml.js';
import { tableGeometry } from '../../src/table.js';
import { FIXTURES, parseClean } from './helpers.js';

const BILLING = `kind er
title "Billing"
users: Users {
  id: uuid [pk]
  email: text [unique, note: "login, lower-cased"]
  team_id: uuid [fk]
  deleted_at: timestamptz [null]
}
teams [color: blue] { id: uuid [pk]; name: text }
orders {
  id: bigint [pk]
  user_id: uuid [fk]
  coupon_id: uuid [fk, null]
  total: numeric(10, 2)
}
coupons { id: uuid [pk] }
employees {
  id: int [pk]
  manager_id: int [fk, null]
}
users.team_id -> teams.id
orders.user_id -> users.id: places
orders.coupon_id .. coupons.id
employees.manager_id -> employees.id
orders -> teams
`;

async function laidOut(src = BILLING) {
  const d = parse(src).diagram;
  expect(d.diagnostics).toEqual([]);
  return { d, layout: await layoutDiagram(d) };
}

interface XCell {
  id: string;
  attrs: Record<string, string>;
  style: Record<string, string>;
  geo?: Record<string, string>;
}
function cellsOf(xml: string): Map<string, XCell> {
  const out = new Map<string, XCell>();
  for (const el of [...findAll(parseXml(xml), 'mxCell'), ...findAll(parseXml(xml), 'UserObject')]) {
    const cell = el.name === 'UserObject' ? el.children.find((c) => c.name === 'mxCell')! : el;
    const id = el.attrs.id ?? cell.attrs.id;
    if (!id) continue;
    const style: Record<string, string> = {};
    for (const part of (cell.attrs.style ?? '').split(';').filter(Boolean)) {
      const i = part.indexOf('=');
      style[i < 0 ? part : part.slice(0, i)] = i < 0 ? '1' : part.slice(i + 1);
    }
    out.set(id, { id, attrs: { ...cell.attrs, ...el.attrs }, style, geo: cell.children.find((c) => c.name === 'mxGeometry')?.attrs });
  }
  return out;
}

describe('exportDrawio: tables', () => {
  it('draws each table as a draw.io ER table at the layout box, with a row cell per row', async () => {
    const { d, layout } = await laidOut();
    const cells = cellsOf(exportDrawio(d, layout));
    for (const n of d.nodes) {
      const t = cells.get(n.id)!;
      expect(t.style).toMatchObject({ shape: 'table', childLayout: 'tableLayout', container: '1', startSize: '36', fdShape: 'table' });
      const box = layout.nodes[n.id];
      expect([Number(t.geo!.width), Number(t.geo!.height)]).toEqual([box.w, box.h]);
      const rows = [...cells.values()].filter((c) => c.attrs.parent === n.id);
      expect(rows.map((r) => r.id)).toEqual(n.rows!.map((r) => `${n.id}.${r.name}`));
      const geo = tableGeometry(n);
      rows.forEach((r, i) => {
        expect(r.style).toMatchObject({ shape: 'tableRow', portConstraint: 'eastwest' });
        expect(Number(r.geo!.y)).toBe(geo.rows[i].y);
        expect(Number(r.geo!.width)).toBe(box.w);
      });
      // the rows fill the body
      const last = rows[rows.length - 1];
      expect(Number(last.geo!.y) + Number(last.geo!.height)).toBeCloseTo(box.h, 5);
    }
    const parts = (row: string) => [...cells.values()].filter((c) => c.attrs.parent === row);
    expect(parts('users.id').map((c) => c.attrs.value)).toEqual(['PK', 'id', 'uuid']);
    expect(parts('users.id')[1].style.fontStyle).toBe('1'); // a primary key's name is bold
    expect(parts('users.email').map((c) => c.attrs.value)).toEqual(['UK', 'email<br><font style="font-size: 11px;" color="#6b6768">login, lower-cased</font>', 'text']);
    expect(parts('users.deleted_at').map((c) => c.attrs.value)).toEqual(['', 'deleted_at', 'timestamptz?']);
    expect(parts('orders.coupon_id')[0].attrs.value).toBe('FK');
    for (const c of parts('users.id')) expect(c.style).toMatchObject({ shape: 'partialRectangle', connectable: '0' });
    // a row without keys has an empty key cell; a table without keys has no key column
    expect(parts('teams.name').map((c) => c.attrs.value)).toEqual(['', 'name', 'text']);
    const plain = await laidOut('kind er\nt { a: int; b }');
    const pc = cellsOf(exportDrawio(plain.d, plain.layout));
    expect([...pc.values()].filter((c) => c.attrs.parent === 't.a').map((c) => c.attrs.value)).toEqual(['a', 'int']);
    expect([...pc.values()].filter((c) => c.attrs.parent === 't.b').map((c) => c.attrs.value)).toEqual(['b', '']);
    // colors: a colored table's header is its color
    expect(cells.get('teams')!.style.fillColor).not.toBe(cells.get('users')!.style.fillColor);
  });

  it('attaches row edges to the row cells, with crow-foot ends', async () => {
    const { d, layout } = await laidOut();
    const cells = cellsOf(exportDrawio(d, layout));
    const edge = (id: string) => cells.get(id)!;
    expect(edge('users.team_id->teams.id').attrs).toMatchObject({ source: 'users.team_id', target: 'teams.id' });
    expect(edge('users.team_id->teams.id').style).toMatchObject({ startArrow: 'ERzeroToMany', endArrow: 'ERmandOne', startSize: '10', endSize: '10' });
    expect(edge('orders.coupon_id->coupons.id').style).toMatchObject({ endArrow: 'ERzeroToOne', dashed: '1' });
    // a self reference between two rows of one table still attaches at both rows
    expect(edge('employees.manager_id->employees.id').attrs).toMatchObject({ source: 'employees.manager_id', target: 'employees.id' });
    // a table-level edge attaches to the table
    expect(edge('orders->teams').attrs).toMatchObject({ source: 'orders', target: 'teams' });
    // exit/entry points are on the row: at its side, at the row's middle line
    const s = edge('users.team_id->teams.id').style;
    expect(['0', '1']).toContain(s.exitX);
    expect(Number(s.exitY)).toBeCloseTo(0.5, 2);
    for (const c of cells.values()) if (c.attrs.edge === '1') expect(cells.has(c.attrs.source) && cells.has(c.attrs.target), c.id).toBe(true);
  });

  it('is valid XML with unique ids, and imports back as tables with their rows and row edges', async () => {
    const { d, layout } = await laidOut();
    const xml = exportDrawio(d, layout);
    const ids = [...xml.matchAll(/ id="([^"]*)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    const { source, warnings } = await importDrawio(xml);
    expect(warnings).toEqual([]);
    const b = parseClean(source);
    for (const n of d.nodes) {
      const m = b.nodes.find((x) => x.id === n.id)!;
      expect(m.shape, n.id).toBe('table');
      expect(m.label).toBe(n.label);
      expect(m.rows!.map(({ line: _, ...r }) => r)).toEqual(n.rows!.map(({ line: _, ...r }) => r));
    }
    expect(b.nodes.find((n) => n.id === 'teams')!.color).toBe('blue');
    expect(b.edges.map((e) => [e.from, e.fromRow, e.to, e.toRow, e.arrowStart, e.arrowEnd, e.style])).toEqual(d.edges.map((e) => [e.from, e.fromRow, e.to, e.toRow, e.arrowStart, e.arrowEnd, e.style]));
  });

  it("imports draw.io's own ER tables (key column, name, type)", async () => {
    const xml = `<mxfile><diagram name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="t1" value="Customer" style="shape=table;startSize=30;container=1;collapsible=1;childLayout=tableLayout;fixedRows=1;rowLines=0;fontStyle=1;align=center;resizeLast=1;html=1;" vertex="1" parent="1"><mxGeometry x="40" y="40" width="180" height="90" as="geometry"/></mxCell>
<mxCell id="r1" value="" style="shape=tableRow;horizontal=0;startSize=0;swimlaneHead=0;swimlaneBody=0;fillColor=none;collapsible=0;dropTarget=0;points=[[0,0.5],[1,0.5]];portConstraint=eastwest;top=0;left=0;right=0;bottom=1;" vertex="1" parent="t1"><mxGeometry y="30" width="180" height="30" as="geometry"/></mxCell>
<mxCell id="c1" value="PK" style="shape=partialRectangle;connectable=0;fillColor=none;top=0;left=0;bottom=0;right=0;fontStyle=1;overflow=hidden;whiteSpace=wrap;html=1;" vertex="1" parent="r1"><mxGeometry width="30" height="30" as="geometry"/></mxCell>
<mxCell id="c2" value="CustomerID int" style="shape=partialRectangle;connectable=0;fillColor=none;top=0;left=0;bottom=0;right=0;align=left;spacingLeft=6;fontStyle=5;overflow=hidden;whiteSpace=wrap;html=1;" vertex="1" parent="r1"><mxGeometry x="30" width="150" height="30" as="geometry"/></mxCell>
<mxCell id="r2" value="" style="shape=tableRow;horizontal=0;startSize=0;fillColor=none;collapsible=0;dropTarget=0;points=[[0,0.5],[1,0.5]];portConstraint=eastwest;top=0;left=0;right=0;bottom=0;" vertex="1" parent="t1"><mxGeometry y="60" width="180" height="30" as="geometry"/></mxCell>
<mxCell id="c3" value="" style="shape=partialRectangle;connectable=0;fillColor=none;top=0;left=0;bottom=0;right=0;overflow=hidden;whiteSpace=wrap;html=1;" vertex="1" parent="r2"><mxGeometry width="30" height="30" as="geometry"/></mxCell>
<mxCell id="c4" value="Name" style="shape=partialRectangle;connectable=0;fillColor=none;top=0;left=0;bottom=0;right=0;align=left;spacingLeft=6;overflow=hidden;whiteSpace=wrap;html=1;" vertex="1" parent="r2"><mxGeometry x="30" width="150" height="30" as="geometry"/></mxCell>
<mxCell id="t2" value="Order" style="shape=table;startSize=30;container=1;childLayout=tableLayout;html=1;" vertex="1" parent="1"><mxGeometry x="300" y="40" width="180" height="60" as="geometry"/></mxCell>
<mxCell id="r3" value="" style="shape=tableRow;horizontal=0;startSize=0;points=[[0,0.5],[1,0.5]];" vertex="1" parent="t2"><mxGeometry y="30" width="180" height="30" as="geometry"/></mxCell>
<mxCell id="c5" value="FK1" style="shape=partialRectangle;connectable=0;" vertex="1" parent="r3"><mxGeometry width="30" height="30" as="geometry"/></mxCell>
<mxCell id="c6" value="CustomerID" style="shape=partialRectangle;connectable=0;" vertex="1" parent="r3"><mxGeometry x="30" width="90" height="30" as="geometry"/></mxCell>
<mxCell id="c7" value="int" style="shape=partialRectangle;connectable=0;" vertex="1" parent="r3"><mxGeometry x="120" width="60" height="30" as="geometry"/></mxCell>
<mxCell id="e1" style="edgeStyle=entityRelationEdgeStyle;endArrow=ERmandOne;startArrow=ERmany;endFill=0;startFill=0;" edge="1" parent="1" source="r3" target="r1"><mxGeometry relative="1" as="geometry"/></mxCell>
</root></mxGraphModel></diagram></mxfile>`;
    const { source, warnings } = await importDrawio(xml);
    expect(warnings).toEqual([]);
    const b = parseClean(source);
    const rows = (id: string) => b.nodes.find((n) => n.label === id)!.rows!.map(({ line: _, ...r }) => r);
    expect(rows('Customer')).toEqual([{ name: 'CustomerID', type: 'int', pk: true }, { name: 'Name' }]);
    expect(rows('Order')).toEqual([{ name: 'CustomerID', type: 'int', fk: true }]);
    const e = b.edges[0];
    expect([e.fromRow, e.toRow, e.arrowStart, e.arrowEnd]).toEqual(['CustomerID', 'CustomerID', 'many', 'one']);
  });
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type El = Record<string, any>;

describe('exportExcalidraw: tables', () => {
  it('draws a table as a grouped rectangle, header, title and a text per row part', async () => {
    const { d, layout } = await laidOut();
    const els: El[] = JSON.parse(exportExcalidraw(d, layout)).elements;
    const ids = els.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    const of = (table: string) => {
      const rect = els.find((e) => e.id.startsWith(`node-${table}-`))!;
      return { rect, group: els.filter((e) => e.groupIds.includes(rect.groupIds[0])) };
    };
    const { rect, group } = of('users');
    const box = layout.nodes.users;
    expect(rect.type).toBe('rectangle');
    expect([rect.width, rect.height]).toEqual([box.w, box.h]);
    expect(rect.groupIds).toHaveLength(1);
    const header = group.find((e) => e.id.startsWith('header-users-'))!;
    expect([header.type, header.width, header.height]).toEqual(['rectangle', box.w, 36]);
    const texts = group.filter((e) => e.type === 'text').map((e) => e.text);
    expect(texts).toEqual(['Users', 'id', 'uuid', 'PK', 'email', 'text', 'UK', 'login, lower-cased', 'team_id', 'uuid', 'FK', 'deleted_at', 'timestamptz?']);
    // types right-aligned at the type column in the mono font
    const type = group.find((e) => e.type === 'text' && e.text === 'uuid')!;
    expect(type.textAlign).toBe('right');
    expect(type.fontFamily).toBe(3);
    expect(type.x + type.width).toBeCloseTo(rect.x + tableGeometry(d.nodes[0]).typeRight, 1);
    // everything of the table is in one group, drawn above the rectangle
    const order = new Map(els.map((e, i) => [e.id, i]));
    for (const e of group) if (e !== rect) expect(order.get(e.id)!).toBeGreaterThan(order.get(rect.id)!);
  });

  it('binds edges to the tables, with crow-foot arrowheads', async () => {
    const { d, layout } = await laidOut();
    const els: El[] = JSON.parse(exportExcalidraw(d, layout)).elements;
    const byId = new Map(els.map((e) => [e.id, e]));
    const arrow = els.find((e) => e.type === 'arrow' && e.id.startsWith('edge-users_team_id-'))!;
    expect(arrow.startBinding.elementId).toMatch(/^node-users-/);
    expect(arrow.endBinding.elementId).toMatch(/^node-teams-/);
    expect([arrow.startArrowhead, arrow.endArrowhead]).toEqual(['crowfoot_many', 'crowfoot_one']);
    expect(byId.get(arrow.startBinding.elementId)!.boundElements).toContainEqual({ type: 'arrow', id: arrow.id });
    const dashed = els.find((e) => e.type === 'arrow' && e.id.startsWith('edge-orders_coupon_id-'))!;
    expect(dashed.strokeStyle).toBe('dashed');
  });
});

describe('graph exports are unchanged by tables', () => {
  // Golden files written by the exporters before tables existed; the layout is fixed, so only the exporters count.
  const dir = join(FIXTURES, 'tables');
  const d = parse(readFileSync(join(dir, 'graph.dg'), 'utf8')).diagram;
  const layout = JSON.parse(readFileSync(join(dir, 'graph.layout.json'), 'utf8')) as Layout;
  it('draw.io', () => {
    expect(exportDrawio(d, layout)).toBe(readFileSync(join(dir, 'graph.drawio'), 'utf8'));
  });
  it('Excalidraw', () => {
    expect(exportExcalidraw(d, layout) + '\n').toBe(readFileSync(join(dir, 'graph.excalidraw'), 'utf8'));
  });
});
