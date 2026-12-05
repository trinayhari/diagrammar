// Class diagrams and state machines in the draw.io and Excalidraw exports, and UML classes imported back from draw.io.
import { describe, expect, it } from 'vitest';
import { exportDrawio, exportExcalidraw, importDrawio, layoutDiagram, parse, parseXml } from '../../src/index.js';
import { findAll } from '../../src/interop/xml.js';
import { classGeometry } from '../../src/class.js';

const SHAPES = `kind class
title "Shapes"
Shape [abstract] {
  #name: string
  +static count: int
  +abstract area(): number
}
Circle {
  -radius: number [note: "in px"]
  +area(): number
}
Drawable [interface] { +draw(ctx: Canvas): void }
Color [enum] { RED; GREEN }
Repo: Repo<T> [stereotype: repository] { +find(id: string): T }
Canvas
Circle -> Shape [rel: extends]
Circle -> Drawable [rel: implements]
Canvas -> Shape: draws [rel: aggregates, from: "1", to: "0..*"]
Canvas -> Color [rel: composes]
Shape -> Color [rel: depends]
Canvas -> Repo: loads [from: "1", to: "*"]
`;

const JOB = `kind state
[*] -> idle
idle -> running: start
running -> check: done
check [choice]
check -> ok: [valid]
check -> failed: [else]
split [fork]
merge [join]
hist [history]
deep [deep-history]
ok -> split
split -> a
split -> b
a -> merge
b -> merge
merge -> [*]
failed: Failed {
  entry / page on-call
}
failed -> [*]
group running "Running" {
  group r1 "Fetch" {
    [*] -> fetching
  }
  group r2 "Parse" {
    [*] -> parsing
  }
}
`;

async function laidOut(src: string) {
  const { diagram } = parse(src);
  expect(diagram.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return { diagram, layout: await layoutDiagram(diagram) };
}

const cellsOf = (xml: string) => findAll(parseXml(xml), 'mxCell');

describe('draw.io export of class diagrams', () => {
  it('draws each class as a UML class swimlane with a cell per member and a line between compartments', async () => {
    const { diagram, layout } = await laidOut(SHAPES);
    const xml = exportDrawio(diagram, layout);
    const cells = cellsOf(xml);
    const byId = new Map(cells.map((c) => [c.attrs.id, c]));
    const shape = byId.get('Shape')!;
    expect(shape.attrs.style).toMatch(/^swimlane;/);
    expect(shape.attrs.style).toContain('childLayout=stackLayout');
    expect(shape.attrs.style).toContain('fdShape=class');
    expect(shape.attrs.style).toContain(`startSize=${classGeometry(diagram.nodes.find((n) => n.id === 'Shape')!).header}`);
    expect(shape.attrs.value).toContain('«abstract»');
    expect(shape.attrs.value).toContain('<i>Shape</i>');
    const members = cells.filter((c) => c.attrs.parent === 'Shape' && c.attrs.style?.includes('fdMember=1'));
    expect(members.map((c) => c.attrs.value)).toEqual(['# name: string', '+ count: int', '+ area(): number']);
    expect(members[1].attrs.style).toContain('fontStyle=4'); // static: underlined
    expect(members[2].attrs.style).toContain('fontStyle=2'); // abstract: italic
    expect(cells.filter((c) => c.attrs.parent === 'Shape' && /^line;/.test(c.attrs.style ?? ''))).toHaveLength(1);
    // Members stack edge to edge inside the class (stackLayout leaves no gaps), within its box.
    const geo = (c: (typeof cells)[number]) => c.children.find((x) => x.name === 'mxGeometry')!.attrs;
    const shapeH = Number(geo(shape).height);
    for (const m of members) expect(Number(geo(m).y) + Number(geo(m).height)).toBeLessThanOrEqual(shapeH + 0.01);
    // A class with no members is just its name compartment; an enum lists its values.
    expect(cells.filter((c) => c.attrs.parent === 'Canvas')).toHaveLength(0);
    expect(cells.filter((c) => c.attrs.parent === 'Color').map((c) => c.attrs.value)).toEqual(['RED', 'GREEN']);
    expect(byId.get('Circle.radius')!.attrs.value).toContain('in px');
  });

  it('draws UML heads and end labels on relationships', async () => {
    const { diagram, layout } = await laidOut(SHAPES);
    const cells = cellsOf(exportDrawio(diagram, layout));
    const style = (id: string) => cells.find((c) => c.attrs.id === id)!.attrs.style!;
    expect(style('Circle->Shape')).toMatch(/endArrow=block;endFill=0/);
    expect(style('Circle->Shape')).toContain('fdRel=extends');
    expect(style('Circle->Drawable')).toMatch(/dashed=1/);
    expect(style('Canvas->Shape')).toMatch(/startArrow=diamond;startFill=0/);
    expect(style('Canvas->Color')).toMatch(/startArrow=diamond;startFill=1/);
    expect(style('Shape->Color')).toMatch(/endArrow=open/);
    const ends = cells.filter((c) => c.attrs.parent === 'Canvas->Shape');
    expect(ends.map((c) => [c.attrs.value, c.children[0].attrs.x])).toEqual([
      ['1', '-1'],
      ['0..*', '1'],
    ]);
  });

  it('round-trips a class diagram through draw.io', async () => {
    const { diagram, layout } = await laidOut(SHAPES);
    const back = await importDrawio(exportDrawio(diagram, layout), { positions: false });
    const d2 = parse(back.source).diagram;
    expect(d2.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    expect(d2.kind).toBe('class');
    const members = (d: typeof d2, id: string) => d.nodes.find((n) => n.id === id)!.rows!.map(({ line: _, ...r }) => r);
    for (const n of diagram.nodes) {
      const m = d2.nodes.find((x) => x.id === n.id)!;
      expect(m, n.id).toBeDefined();
      expect(m.shape).toBe('class');
      expect(m.label).toBe(n.label);
      expect(m.stereotype).toBe(n.stereotype);
      expect(members(d2, n.id)).toEqual(members(diagram, n.id));
    }
    const sig = (d: typeof d2) => d.edges.map((e) => [e.from, e.to, e.rel ?? '', e.label ?? '', e.fromLabel ?? '', e.toLabel ?? '', e.arrowStart, e.arrowEnd, e.style]).sort();
    expect(sig(d2)).toEqual(sig(diagram));
  });

  it("imports draw.io's own UML palette classes", async () => {
    const xml = `<mxfile><diagram name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="a" value="&lt;p&gt;&amp;lt;&amp;lt;interface&amp;gt;&amp;gt;&lt;br&gt;&lt;b&gt;Account&lt;/b&gt;&lt;/p&gt;" style="swimlane;fontStyle=1;align=center;verticalAlign=top;childLayout=stackLayout;horizontal=1;startSize=40;html=1;" vertex="1" parent="1"><mxGeometry x="40" y="40" width="160" height="100" as="geometry"/></mxCell>
<mxCell id="a1" value="+ balance: Money" style="text;strokeColor=none;fillColor=none;align=left;verticalAlign=top;html=1;" vertex="1" parent="a"><mxGeometry y="40" width="160" height="26" as="geometry"/></mxCell>
<mxCell id="a2" value="" style="line;strokeWidth=1;fillColor=none;html=1;" vertex="1" parent="a"><mxGeometry y="66" width="160" height="8" as="geometry"/></mxCell>
<mxCell id="a3" value="+ deposit(amount: Money): void&lt;br&gt;+ withdraw(amount: Money): void" style="text;strokeColor=none;fillColor=none;align=left;verticalAlign=top;html=1;" vertex="1" parent="a"><mxGeometry y="74" width="160" height="26" as="geometry"/></mxCell>
<mxCell id="b" value="Savings" style="swimlane;fontStyle=1;childLayout=stackLayout;horizontal=1;startSize=26;html=1;" vertex="1" parent="1"><mxGeometry x="40" y="220" width="160" height="60" as="geometry"/></mxCell>
<mxCell id="b1" value="- rate: number" style="text;html=1;" vertex="1" parent="b"><mxGeometry y="26" width="160" height="26" as="geometry"/></mxCell>
<mxCell id="b2" value="" style="line;strokeWidth=1;fillColor=none;html=1;" vertex="1" parent="b"><mxGeometry y="52" width="160" height="8" as="geometry"/></mxCell>
<mxCell id="e" style="endArrow=block;endFill=0;html=1;" edge="1" parent="1" source="b" target="a"><mxGeometry relative="1" as="geometry"/></mxCell>
<mxCell id="e2" value="1" style="edgeLabel;html=1;" vertex="1" connectable="0" parent="e"><mxGeometry x="-1" relative="1" as="geometry"/></mxCell>
</root></mxGraphModel></diagram></mxfile>`;
    const res = await importDrawio(xml, { positions: false });
    const d = parse(res.source).diagram;
    expect(d.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    expect(d.kind).toBe('class');
    const acct = d.nodes.find((n) => n.label === 'Account')!;
    expect(acct.stereotype).toBe('interface');
    expect(acct.rows!.map((r) => [r.visibility, r.name, r.params, r.type])).toEqual([
      ['+', 'balance', undefined, 'Money'],
      ['+', 'deposit', 'amount: Money', 'void'],
      ['+', 'withdraw', 'amount: Money', 'void'],
    ]);
    const e = d.edges[0];
    expect([d.nodes.find((n) => n.id === e.from)!.label, e.rel, e.fromLabel]).toEqual(['Savings', 'extends', '1']);
  });

  it('keeps an ordinary draw.io List shape a list, whatever its items look like', async () => {
    const xml = `<mxfile><diagram name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="l" value="Todo" style="swimlane;fontStyle=0;childLayout=stackLayout;horizontal=1;startSize=30;html=1;" vertex="1" parent="1"><mxGeometry x="40" y="40" width="160" height="90" as="geometry"/></mxCell>
<mxCell id="l1" value="- buy milk" style="text;strokeColor=none;fillColor=none;align=left;html=1;" vertex="1" parent="l"><mxGeometry y="30" width="160" height="30" as="geometry"/></mxCell>
<mxCell id="l2" value="+ call mom (tomorrow)" style="text;strokeColor=none;fillColor=none;align=left;html=1;" vertex="1" parent="l"><mxGeometry y="60" width="160" height="30" as="geometry"/></mxCell>
<mxCell id="x" value="Other" style="rounded=1;" vertex="1" parent="1"><mxGeometry x="300" y="40" width="80" height="40" as="geometry"/></mxCell>
</root></mxGraphModel></diagram></mxfile>`;
    const res = await importDrawio(xml, { positions: false });
    const d = parse(res.source).diagram;
    expect(d.kind).toBe('graph');
    expect(d.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    expect(d.nodes.some((n) => n.shape === 'class')).toBe(false);
    expect(res.source).toContain('buy milk');
    expect(res.source).toContain('call mom (tomorrow)');
  });

  it('keeps hollow draw.io arrows in other diagrams as triangle heads, not relationships', async () => {
    const xml = `<mxfile><diagram name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="a" value="A" style="rounded=1;" vertex="1" parent="1"><mxGeometry x="0" y="0" width="80" height="40" as="geometry"/></mxCell>
<mxCell id="b" value="B" style="rounded=1;" vertex="1" parent="1"><mxGeometry x="200" y="0" width="80" height="40" as="geometry"/></mxCell>
<mxCell id="e" style="endArrow=block;endFill=0;" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell>
</root></mxGraphModel></diagram></mxfile>`;
    const d = parse((await importDrawio(xml, { positions: false })).source).diagram;
    expect(d.kind).toBe('graph');
    expect(d.edges[0].rel).toBeUndefined();
    expect(d.edges[0].arrowEnd).toBe('triangle');
  });
});

describe('draw.io export of state machines', () => {
  it('draws pseudo-states as UML shapes, activities under the name and regions dashed', async () => {
    const { diagram, layout } = await laidOut(JOB);
    const xml = exportDrawio(diagram, layout);
    expect(() => parseXml(xml)).not.toThrow();
    const cells = cellsOf(xml);
    const style = (id: string) => cells.find((c) => c.attrs.id === id)!.attrs.style!;
    expect(style('_start')).toMatch(/^ellipse;/);
    expect(style('_end')).toContain('shape=endState');
    expect(style('check')).toMatch(/^rhombus;/);
    expect(style('split')).toContain('fillColor=#');
    expect(cells.find((c) => c.attrs.id === 'hist')!.attrs.value).toBe('H');
    expect(cells.find((c) => c.attrs.id === 'deep')!.attrs.value).toBe('H*');
    expect(cells.find((c) => c.attrs.id === 'failed')!.attrs.value).toContain('entry / page on-call');
    expect(style('r1')).toContain('dashed=1');
    expect(style('running')).not.toContain('dashed=1');
    // Choice's label is its id: drawn bare.
    expect(cells.find((c) => c.attrs.id === 'check')!.attrs.value).toBe('');
  });
});

describe('Excalidraw export', () => {
  it('draws classes as grouped boxes with a text per member and divider lines', async () => {
    const { diagram, layout } = await laidOut(SHAPES);
    const scene = JSON.parse(exportExcalidraw(diagram, layout));
    const els = scene.elements as { id: string; type: string; text?: string; groupIds: string[]; strokeStyle?: string }[];
    const texts = els.filter((e) => e.type === 'text').map((e) => e.text);
    expect(texts).toContain('«abstract»');
    expect(texts).toContain('Shape');
    expect(texts).toContain('# name: string');
    expect(texts).toContain('+ count: int $');
    expect(texts).toContain('+ area(): number *');
    expect(texts).toContain('+ draw(ctx: Canvas): void');
    expect(texts).toContain('RED');
    expect(texts).toContain('0..*');
    const shapeText = els.find((e) => e.text === '# name: string')!;
    expect(shapeText.groupIds).toHaveLength(1);
    expect(els.filter((e) => e.type === 'line' && e.groupIds[0] === shapeText.groupIds[0]).length).toBeGreaterThanOrEqual(1);
    const arrow = els.find((e) => e.type === 'arrow' && e.id.startsWith('edge-Circle-_Shape')) as unknown as { endArrowhead: string };
    expect(arrow.endArrowhead).toBe('triangle_outline');
  });

  it('draws pseudo-states and dashed regions', async () => {
    const { diagram, layout } = await laidOut(JOB);
    const els = JSON.parse(exportExcalidraw(diagram, layout)).elements as { id: string; type: string; text?: string; strokeStyle: string; backgroundColor: string }[];
    expect(els.filter((e) => e.type === 'ellipse' && e.id.startsWith('node-_start')).length).toBe(1);
    expect(els.find((e) => e.id.startsWith('node-check'))!.type).toBe('diamond');
    expect(els.find((e) => e.id.startsWith('node-split'))!.type).toBe('rectangle');
    expect(els.filter((e) => e.type === 'text').map((e) => e.text)).toEqual(expect.arrayContaining(['H', 'H*']));
    expect(els.find((e) => e.id.startsWith('group-r1'))!.strokeStyle).toBe('dashed');
    expect(els.find((e) => e.id.startsWith('group-running'))!.strokeStyle).toBe('solid');
  });
});
