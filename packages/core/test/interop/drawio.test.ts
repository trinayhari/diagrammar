import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { exportDrawio, importDrawio, layoutDiagram, parse, parseXml } from '../../src/index.js';
import { findAll } from '../../src/interop/xml.js';
import { edgeIds, fixture, icons, parentOf, parseClean, shapeOf } from './helpers.js';

const SAMPLE = `title "Checkout"
user: Customer [shape: person]
group aws "AWS" [color: orange] {
  group vpc "VPC" {
    api: API Gateway [icon: logos:aws-api-gateway]
    svc: Order service [color: blue, note: "Owns orders", link: https://example.com]
    check: Valid? [shape: diamond]
  }
  db: Orders DB [shape: cylinder, color: green]
  q: Jobs [shape: queue]
}
box: Box [shape: rect]
hex: Hex [shape: hexagon]
doc: Doc [shape: document]
cl: Cloud [shape: cloud]
nt: Note [shape: note]
st: Pill [shape: stadium]
pg: Para [shape: parallelogram]
ci: Circle [shape: circle]
el: Oval [shape: ellipse]
tx: Just text [shape: text]
user -> api: HTTPS
api -> svc -> check
check -> db: yes
check ..> q: no
q => box
db <-> svc
svc -- hex
hex -> doc [style: dotted, color: red, arrow: open]
doc -> cl -> nt -> st -> pg -> ci -> el -> tx
user -> aws: signs in
`;

async function exported(src = SAMPLE, withIcons = true) {
  const d = parse(src).diagram;
  const layout = await layoutDiagram(d);
  return { d, layout, xml: exportDrawio(d, layout, withIcons ? { icons } : {}) };
}

const cellsOf = (xml: string) => {
  const doc = parseXml(xml);
  const out = new Map<string, { attrs: Record<string, string>; style: Record<string, string>; geo?: Record<string, string>; points: { x: number; y: number }[] }>();
  for (const el of [...findAll(doc, 'mxCell'), ...findAll(doc, 'UserObject')]) {
    const cell = el.name === 'UserObject' ? el.children.find((c) => c.name === 'mxCell')! : el;
    const id = el.attrs.id ?? cell.attrs.id;
    if (!id || (el.name === 'mxCell' && !el.attrs.id)) continue;
    const style: Record<string, string> = {};
    for (const part of (cell.attrs.style ?? '').split(';').filter(Boolean)) {
      const i = part.indexOf('=');
      style[i < 0 ? part : part.slice(0, i)] = i < 0 ? '1' : part.slice(i + 1);
    }
    const g = cell.children.find((c) => c.name === 'mxGeometry');
    const points = g ? findAll(g, 'mxPoint').map((p) => ({ x: Number(p.attrs.x), y: Number(p.attrs.y) })) : [];
    out.set(id, { attrs: { ...cell.attrs, ...el.attrs }, style, geo: g?.attrs, points });
  }
  return out;
};

describe('exportDrawio', () => {
  it('writes mxfile > diagram > mxGraphModel with the two root cells', async () => {
    const { xml } = await exported();
    const doc = parseXml(xml);
    expect(doc.children[0].name).toBe('mxfile');
    expect(doc.children[0].children[0].name).toBe('diagram');
    expect(doc.children[0].children[0].attrs.name).toBe('Checkout');
    expect(doc.children[0].children[0].children[0].name).toBe('mxGraphModel');
    const cells = cellsOf(xml);
    expect(cells.get('0')).toBeDefined();
    expect(cells.get('1')!.attrs.parent).toBe('0');
  });

  it('makes groups containers with members parented and positioned relative to them', async () => {
    const { xml, layout } = await exported();
    const cells = cellsOf(xml);
    const aws = cells.get('aws')!;
    const vpc = cells.get('vpc')!;
    expect(aws.style.container).toBe('1');
    expect(aws.attrs.parent).toBe('1');
    expect(vpc.attrs.parent).toBe('aws');
    expect(cells.get('svc')!.attrs.parent).toBe('vpc');
    expect(cells.get('db')!.attrs.parent).toBe('aws');
    // relative coordinates: child offset == layout difference
    const svcGeo = cells.get('svc')!.geo!;
    expect(Number(svcGeo.x)).toBeCloseTo(layout.nodes.svc.x - layout.groups.vpc.x, 0);
    expect(Number(svcGeo.y)).toBeCloseTo(layout.nodes.svc.y - layout.groups.vpc.y, 0);
    expect(Number(vpc.geo!.x)).toBeCloseTo(layout.groups.vpc.x - layout.groups.aws.x, 0);
  });

  it('maps shapes to draw.io styles', async () => {
    const cells = cellsOf((await exported()).xml);
    expect(cells.get('db')!.style.shape).toBe('cylinder3');
    expect(cells.get('user')!.style.shape).toBe('umlActor');
    expect(cells.get('check')!.style.rhombus).toBe('1');
    expect(cells.get('cl')!.style.shape).toBe('cloud');
    expect(cells.get('hex')!.style.shape).toBe('hexagon');
    expect(cells.get('doc')!.style.shape).toBe('document');
    expect(cells.get('nt')!.style.shape).toBe('note');
    expect(cells.get('pg')!.style.shape).toBe('parallelogram');
    expect(cells.get('st')!.style.arcSize).toBe('50');
    expect(cells.get('ci')!.style.ellipse).toBe('1');
    expect(cells.get('ci')!.style.aspect).toBe('fixed');
    expect(cells.get('tx')!.style.text).toBe('1');
    expect(cells.get('q')!.style.direction).toBe('south');
    expect(cells.get('box')!.style.rounded).toBe('0');
  });

  it('writes colors, edge styles, arrows, labels and waypoints', async () => {
    const { xml, layout } = await exported();
    const cells = cellsOf(xml);
    expect(cells.get('svc')!.style.fillColor).toBe('#eef3fe');
    expect(cells.get('svc')!.style.strokeColor).toBe('#6d93e8');
    expect(cells.get('aws')!.style.strokeColor).toBe('#ee9761');
    expect(cells.get('aws')!.style.fillColor).toBe('#fdefe6');
    const dotted = cells.get('hex->doc')!;
    expect(dotted.style).toMatchObject({ dashed: '1', dashPattern: '1 3', strokeColor: '#e0737a', endArrow: 'open', edgeStyle: 'orthogonalEdgeStyle' });
    expect(cells.get('check->q')!.style.dashed).toBe('1');
    expect(cells.get('check->db')!.attrs.value).toBe('yes');
    expect(cells.get('db->svc')!.style).toMatchObject({ startArrow: 'block', endArrow: 'block' });
    expect(cells.get('svc->hex')!.style.endArrow).toBe('none');
    expect(cells.get('q->box')!.style.strokeWidth).toBe('2.5');
    // waypoints are the route's bend points (relative to the edge's container)
    const id = Object.keys(layout.edges).find((e) => layout.edges[e].points.length > 2 && !parse(SAMPLE).diagram.edges.find((x) => x.id === e)!.label)!;
    expect(cells.get(id)!.points.length).toBe(layout.edges[id].points.length - 2);
    expect(cells.get('user->aws')!.attrs.target).toBe('aws');
  });

  it('embeds icons as SVG data URIs when given a resolver, and keeps the icon name', async () => {
    const cells = cellsOf((await exported()).xml);
    const api = cells.get('api')!;
    expect(api.style.shape).toBe('image');
    expect(api.style.image).toMatch(/^data:image\/svg\+xml,[A-Za-z0-9+/=]+$/);
    expect(atob(api.style.image.split(',')[1])).toContain('<svg');
    expect(api.style.fdIcon).toBe('logos:aws-api-gateway');
    const noIcons = cellsOf((await exported(SAMPLE, false)).xml);
    expect(noIcons.get('api')!.style.shape).toBeUndefined();
  });

  it('wraps nodes with a note or link in a UserObject', async () => {
    const { xml } = await exported();
    expect(xml).toMatch(/<UserObject label="Order service" tooltip="Owns orders" link="https:\/\/example.com" id="svc">/);
  });

  it('escapes XML and HTML in labels', async () => {
    const { xml } = await exported('a: "x < y & \\"z\\""\nb: "two\\nlines"\na -> b: "1 > 0"');
    const cells = cellsOf(xml);
    expect(cells.get('a')!.attrs.value).toBe('x &lt; y &amp; "z"');
    expect(cells.get('b')!.attrs.value).toBe('two<br>lines');
    expect(cells.get('a->b')!.attrs.value).toBe('1 &gt; 0');
  });
});

describe('importDrawio', () => {
  it('round-trips its own export: nodes, shapes, groups, edges, positions', async () => {
    const { d, layout, xml } = await exported();
    const { source, warnings } = await importDrawio(xml);
    expect(warnings).toEqual([]);
    const b = parseClean(source);
    expect(b.title).toBe('Checkout');
    expect(b.nodes.map((n) => n.id).sort()).toEqual(d.nodes.map((n) => n.id).sort());
    expect(b.groups.map((g) => [g.id, g.label, g.parent])).toEqual(d.groups.map((g) => [g.id, g.label, g.parent]));
    expect(edgeIds(b)).toEqual(edgeIds(d));
    for (const n of d.nodes) {
      const m = b.nodes.find((x) => x.id === n.id)!;
      expect([m.label, m.shape, m.parent, m.icon, m.color], n.id).toEqual([n.label, n.shape, n.parent, n.icon, n.color]);
      // positions survive (Diagrammar and draw.io boxes are the same size here)
      expect(b.positions[n.id].x - b.positions.user.x, n.id).toBeCloseTo(layout.nodes[n.id].x - layout.nodes.user.x, -1);
      expect(b.positions[n.id].y - b.positions.user.y, n.id).toBeCloseTo(layout.nodes[n.id].y - layout.nodes.user.y, -1);
    }
    for (const e of d.edges) {
      const f = b.edges.find((x) => x.id === e.id)!;
      expect([f.label, f.style, f.arrowStart, f.arrowEnd, f.color], e.id).toEqual([e.label, e.style, e.arrowStart, e.arrowEnd, e.color]);
    }
    expect(b.groups.find((g) => g.id === 'aws')!.color).toBe('orange');
    expect(b.nodes.find((n) => n.id === 'svc')!.note).toBe('Owns orders');
  });

  it('reads a hand-made draw.io file: html labels, swimlanes, UserObjects, edge-label cells, aws4 icons, groups', async () => {
    const { source, warnings } = await importDrawio(fixture('drawio/handmade.drawio'));
    const d = parseClean(source);
    expect(d.title).toBe('Order flow');
    expect(d.groups.map((g) => [g.id, g.label])).toEqual([['backend_services', 'Backend services']]);
    const byLabel = (l: string) => d.nodes.find((n) => n.label === l)!;
    expect(byLabel('Customer').shape).toBe('person');
    expect(byLabel('Order\nAPI').parent).toBe('backend_services');
    expect(byLabel('Order\nAPI').color).toBe('blue');
    expect(byLabel('Order\nAPI').note).toBe('Handles checkout');
    expect(byLabel('Order\nAPI').link).toBe('https://example.com/api');
    expect(byLabel('Valid?').shape).toBe('diamond');
    expect(shapeOf(d, 'db')).toBe('cylinder');
    expect(byLabel('Notify').shape).toBe('circle');
    expect(byLabel('A free note').shape).toBe('text');
    const lambda = d.nodes.find((n) => n.icon === 'aws:lambda')!;
    expect(lambda.parent).toBe(null); // the invisible draw.io group was flattened
    expect(parentOf(d, 'db')).toBe('backend_services');
    const e = (from: string, to: string) => d.edges.find((x) => x.from === from && x.to === to)!;
    expect(e('customer', 'order').label).toBe('HTTPS'); // from the edgeLabel child cell
    expect(e('order', 'valid').label).toBe('check');
    expect(e('valid', 'db')).toMatchObject({ style: 'dashed', color: 'green', label: 'yes' });
    expect(e(lambda.id, 'valid')).toMatchObject({ style: 'dotted', arrowEnd: 'circle', arrowStart: 'none' }); // lone start head flipped
    expect(e(lambda.id, 'notify')).toMatchObject({ arrowStart: 'arrow', arrowEnd: 'arrow' });
    expect(Object.keys(d.positions).sort()).toEqual(d.nodes.map((n) => n.id).sort());
    // absolute positions: the Order API (x=30 inside a swimlane at x=160) is centered at 160+30+60
    const order = d.positions.order;
    expect(order.x + 48).toBeGreaterThan(240);
    expect(order.x + 48).toBeLessThan(260);
    expect(warnings).toEqual(expect.arrayContaining([expect.stringMatching(/2 pages/), expect.stringMatching(/Skipped 1 edge/)]));
  });

  it('reads architecture diagrams: boxes drawn behind members, vendor glyphs, placeholders, opacity', async () => {
    const { source, warnings } = await importDrawio(fixture('drawio/siblings.drawio'));
    expect(warnings).toEqual([]);
    const d = parseClean(source);
    // the VPC and subnet are siblings of their members in the file, but contain them on the page
    expect(d.groups.map((g) => [g.id, g.parent])).toEqual([
      ['vpc', null],
      ['subnet', 'vpc'],
    ]);
    expect(parentOf(d, 'web')).toBe('subnet');
    expect(parentOf(d, 'db')).toBe('subnet'); // not the dashed "Databases" row that crosses the subnet
    expect(parentOf(d, 'queue')).toBe('vpc');
    expect(parentOf(d, 'users')).toBe(null);
    // the empty AWS availability-zone box and the empty unlabeled frame are dropped, not drawn as nodes
    expect(d.nodes.map((n) => n.id)).not.toContain('empty_az');
    expect(d.nodes.map((n) => n.id)).not.toContain('frame');
    // glyphs: a known logo, else the shape their name says, labelled from the stencil name when unlabeled;
    // their fillColor paints the glyph, so it's kept as the border only
    const n = (id: string) => d.nodes.find((x) => x.id === id)!;
    expect(n('web').icon).toBe('aws:ec2');
    expect(n('db')).toMatchObject({ shape: 'cylinder', stroke: '#3334b9', fill: undefined, textColor: undefined });
    expect(n('users')).toMatchObject({ shape: 'person', label: 'Users' });
    expect(n('queue')).toMatchObject({ icon: 'azure:service-bus', shape: 'icon' }); // an Azure icon image: its official icon
    // placeholders: %c4Name% comes from the object; unknown ones stay; <div> blocks are lines
    expect(n('billing').label).toBe('Billing\n[Software System]\n\n%missing%');
    // opacity=50 on #E6F2F8 is the lighter color it looks like
    expect(d.groups.find((g) => g.id === 'subnet')!.fill).toBe('#f3f9fc');
  });

  it('spreads pinned icons apart when Diagrammar draws them wider than draw.io did', async () => {
    const cells = ['Application Load Balancer', 'Amazon Elastic Container Service', 'Amazon Simple Queue Service']
      .map((l, i) => `<mxCell id="c${i}" value="${l}" style="rounded=1;" vertex="1" parent="1"><mxGeometry x="${i * 90}" y="0" width="48" height="48" as="geometry"/></mxCell>`)
      .join('');
    const { source } = await importDrawio(`<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells}</root></mxGraphModel>`);
    const d = parseClean(source);
    const layout = await layoutDiagram(d);
    const boxes = d.nodes.map((x) => layout.nodes[x.id]);
    for (let i = 1; i < boxes.length; i++) expect(boxes[i].x).toBeGreaterThanOrEqual(boxes[i - 1].x + boxes[i - 1].w);
  });

  it('imports another page by index or name', async () => {
    const byIndex = await importDrawio(fixture('drawio/handmade.drawio'), { page: 1 });
    expect(byIndex.source).toContain('Only on page 2');
    const byName = await importDrawio(fixture('drawio/handmade.drawio'), { page: 'Second page' });
    expect(byName.source).toBe(byIndex.source);
  });

  it('decompresses compressed pages (deflate + base64)', async () => {
    const { xml } = await exported();
    const model = /<mxGraphModel[\s\S]*<\/mxGraphModel>/.exec(xml)![0];
    const compressed = deflateRawSync(Buffer.from(encodeURIComponent(model))).toString('base64');
    const file = `<mxfile host="app.diagrams.net"><diagram id="x" name="Checkout">${compressed}</diagram></mxfile>`;
    const a = await importDrawio(xml);
    const b = await importDrawio(file);
    expect(b.warnings).toEqual([]);
    expect(b.source).toBe(a.source);
  });

  it('warns when a compressed page cannot be decompressed here', async () => {
    const DS = globalThis.DecompressionStream;
    // @ts-expect-error simulate an environment without DecompressionStream
    delete globalThis.DecompressionStream;
    try {
      const r = await importDrawio('<mxfile><diagram name="p">7ZVNb4MwDIZ/DVeL</diagram></mxfile>');
      expect(r.source).toBe('');
      expect(r.warnings[0]).toMatch(/compressed/);
    } finally {
      globalThis.DecompressionStream = DS;
    }
  });

  it('accepts a bare mxGraphModel, guesses direction, and skips positions on request', async () => {
    const xml = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="2" value="Top" vertex="1" parent="1"><mxGeometry x="100" y="0" width="120" height="60" as="geometry"/></mxCell>
      <mxCell id="3" value="Bottom" vertex="1" parent="1"><mxGeometry x="100" y="200" width="120" height="60" as="geometry"/></mxCell>
      <mxCell id="4" edge="1" parent="1" source="2" target="3"><mxGeometry relative="1" as="geometry"/></mxCell>
    </root></mxGraphModel>`;
    const r = await importDrawio(xml, { positions: false });
    expect(r.source).toBe('direction down\n\ntop: Top\nbottom: Bottom\n\ntop -> bottom\n');
  });

  it('reports malformed XML instead of throwing', async () => {
    const r = await importDrawio('<mxfile><diagram><mxGraphModel><root><mxCell id="2" value="x');
    expect(r.source).toBe('');
    expect(r.warnings[0]).toMatch(/Could not parse/);
    expect((await importDrawio('<svg/>')).warnings[0]).toMatch(/No mxGraphModel/);
  });
});
