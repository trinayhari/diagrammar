import { describe, expect, it } from 'vitest';
import {
  C4_TYPES,
  EXAMPLES,
  THEMES,
  applyEdit,
  applyEdits,
  c4Element,
  c4TypeLine,
  describe as describeDiagram,
  edgeLabelText,
  exportDrawio,
  exportExcalidraw,
  exportMermaid,
  importMermaid,
  layoutDiagram,
  nodeGeometry,
  parse,
  parseXml,
  render,
} from '../src/index.js';
import { findAll } from '../src/interop/xml.js';

const BANK = `kind c4
title "Internet banking — containers"

customer: Personal Banking Customer [c4: person, description: "A customer of the bank"]
group ibs "Internet Banking System" [kind: system-boundary] {
  spa: Single-Page App [c4: container, tech: "TypeScript, React", description: "Banking UI in the browser"]
  api: API Application [c4: container, tech: "Java, Spring", description: "Banking over a JSON/HTTPS API"]
  db: Database [c4: container-db, tech: PostgreSQL, description: "Accounts, access logs"]
  q: Events [c4: container-queue, tech: Kafka]
}
mainframe: Mainframe Banking System [c4: system, external: true, description: "Core banking records"]
note: A plain note [shape: note]

customer -> spa: Views balances, makes payments
spa -> api: Makes API calls to [tech: JSON/HTTPS]
api -> db: Reads from and writes to [tech: JDBC]
api -> q: Publishes [tech: Kafka]
api -> mainframe: Uses [tech: XML/HTTPS]
`;

const diag = (src: string) => parse(src).diagram;
const node = (src: string, id: string) => diag(src).nodes.find((n) => n.id === id)!;

describe('kind c4: parsing elements', () => {
  it('parses the bank example without diagnostics', () => {
    const d = diag(BANK);
    expect(d.diagnostics).toEqual([]);
    expect(d.kind).toBe('c4');
    expect(node(BANK, 'customer').c4).toEqual({ type: 'person', external: false, description: 'A customer of the bank' });
    expect(node(BANK, 'spa').c4).toEqual({ type: 'container', external: false, tech: 'TypeScript, React', description: 'Banking UI in the browser' });
    expect(node(BANK, 'db').c4?.type).toBe('container-db');
    expect(node(BANK, 'q').c4?.type).toBe('container-queue');
    expect(node(BANK, 'mainframe').c4).toMatchObject({ type: 'system', external: true });
    expect(node(BANK, 'note').c4).toBeUndefined();
    expect(node(BANK, 'note').shape).toBe('note');
  });

  it('reads every C4 type', () => {
    const src = 'kind c4\n' + C4_TYPES.map((t, i) => `n${i}: N${i} [c4: ${t}]`).join('\n');
    const d = diag(src);
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes.map((n) => n.c4?.type)).toEqual(C4_TYPES);
    expect(d.nodes.every((n) => n.c4?.external === false)).toBe(true);
  });

  it('reads aliases, _ and spaces, -ext and external- forms', () => {
    const cases: Array<[string, string, boolean]> = [
      ['system-ext', 'system', true],
      ['System_Ext', 'system', true],
      ['container_db', 'container-db', false],
      ['ContainerDb', 'container-db', false],
      ['Container DB', 'container-db', false],
      ['container-db-ext', 'container-db', true],
      ['external-container', 'container', true],
      ['user', 'person', false],
      ['actor', 'person', false],
      ['person_ext', 'person', true],
      ['db', 'container-db', false],
      ['database', 'container-db', false],
      ['queue', 'container-queue', false],
      ['service', 'container', false],
      ['app', 'container', false],
      ['software-system', 'system', false],
      ['SystemQueue', 'system-queue', false],
      ['component_queue', 'component-queue', false],
      ['ComponentDb_Ext', 'component-db', true],
    ];
    for (const [raw, type, external] of cases) {
      const src = `kind c4\nx: X [c4: ${JSON.stringify(raw)}]`;
      expect(diag(src).diagnostics, raw).toEqual([]);
      expect(node(src, 'x').c4, raw).toMatchObject({ type, external });
    }
  });

  it('reads external true/false in several spellings, and external overrides a -ext type', () => {
    for (const v of ['true', 'yes', '1', 'on', 'TRUE']) expect(node(`kind c4\nx: X [c4: system, external: ${v}]`, 'x').c4?.external, v).toBe(true);
    for (const v of ['false', 'no', '0', 'off']) expect(node(`kind c4\nx: X [c4: system, external: ${v}]`, 'x').c4?.external, v).toBe(false);
    expect(node('kind c4\nx: X [c4: system-ext, external: false]', 'x').c4?.external).toBe(false);
  });

  it('warns about an invalid external value, with a hint, and treats it as internal', () => {
    const d = diag('kind c4\nx: X [c4: system, external: maybe]');
    expect(d.diagnostics).toHaveLength(1);
    expect(d.diagnostics[0]).toMatchObject({ severity: 'warning', line: 2, message: 'Invalid external "maybe"' });
    expect(d.diagnostics[0].hint).toContain('external: true');
    expect(d.nodes[0].c4?.external).toBe(false);
  });

  it('warns about an unknown type with the list of types, and draws it as a system', () => {
    const d = diag('kind c4\nx: X [c4: widget]');
    expect(d.diagnostics).toHaveLength(1);
    const [w] = d.diagnostics;
    expect(w).toMatchObject({ line: 2, message: 'Unknown c4 type "widget"' });
    for (const t of C4_TYPES) expect(w.hint).toContain(t);
    expect(d.nodes[0].c4).toMatchObject({ type: 'system', external: false });
  });

  it('warns when tech, description or external come without a c4 type (once per node)', () => {
    for (const attr of ['tech: Go', 'description: "Does things"', 'external: true']) {
      const d = diag(`kind c4\nx: X [${attr}]`);
      expect(d.diagnostics, attr).toHaveLength(1);
      expect(d.diagnostics[0].message).toMatch(/needs a c4 type on the same node/);
      expect(d.diagnostics[0].hint).toContain('c4:');
      expect(d.nodes[0].c4).toBeUndefined();
    }
    expect(diag('kind c4\nx: X [tech: Go, description: D, external: true]').diagnostics).toHaveLength(1);
  });

  it('treats c4 attributes as unknown in a graph', () => {
    const src = 'a: A [c4: person, tech: X, description: Y, external: true]\na -> b [tech: HTTP]';
    const d = diag(src);
    expect(d.diagnostics.map((x) => x.message)).toEqual([
      'Unknown node attribute "c4"',
      'Unknown node attribute "tech"',
      'Unknown node attribute "description"',
      'Unknown node attribute "external"',
      'Unknown edge attribute "tech"',
    ]);
    for (const x of d.diagnostics) expect(x.hint).toBeTruthy();
    expect(d.nodes[0].c4).toBeUndefined();
    expect(d.edges[0].tech).toBeUndefined();
  });

  it('hints at "kind c4" for C4 attributes in another kind', () => {
    const d = diag('a: A [c4: person, tech: X]\na -> b [tech: HTTP]');
    expect(d.diagnostics).toHaveLength(3);
    for (const x of d.diagnostics) expect(x.hint).toContain('kind c4');
  });

  it('warns that a C4 element does not draw icon, shape or sublabel', () => {
    for (const k of ['icon: lucide:user', 'shape: cylinder', 'sublabel: x']) {
      const d = diag(`kind c4\nx: X [c4: container, ${k}]`);
      expect(d.diagnostics, k).toHaveLength(1);
      expect(d.diagnostics[0]).toMatchObject({ severity: 'warning', line: 2 });
      expect(d.diagnostics[0].message).toContain(k.split(':')[0]);
      expect(d.diagnostics[0].hint).toBeTruthy();
    }
    // A plain node in a C4 diagram still takes them.
    expect(diag('kind c4\nx: X [shape: cylinder, icon: lucide:user, sublabel: y]').diagnostics).toEqual([]);
  });

  it('only a -ext / -external suffix makes an element external (not words that end in "ext")', () => {
    const d = diag('kind c4\nx: X [c4: context]');
    expect(d.diagnostics[0].message).toBe('Unknown c4 type "context"');
    expect(d.nodes[0].c4?.external).toBe(false);
    expect(node('kind c4\nx: X [c4: system-external]', 'x').c4).toMatchObject({ type: 'system', external: true });
    expect(node('kind c4\nx: X [c4: container_ext]', 'x').c4).toMatchObject({ type: 'container', external: true });
  });

  it('reads tech on edges only in a c4 diagram', () => {
    const d = diag('kind c4\na: A [c4: system]\nb: B [c4: system]\na -> b: Uses [tech: HTTPS]\nb -> a [tech: gRPC]');
    expect(d.diagnostics).toEqual([]);
    expect(d.edges.map((e) => [e.label, e.tech])).toEqual([
      ['Uses', 'HTTPS'],
      [undefined, 'gRPC'],
    ]);
    expect(edgeLabelText(d.edges[0])).toBe('Uses\n[HTTPS]');
    expect(edgeLabelText(d.edges[1])).toBe('[gRPC]');
    expect(edgeLabelText({ label: 'x' })).toBe('x');
  });

  it('defaults to direction down, unless a direction line says otherwise (before or after the kind line)', () => {
    expect(diag('kind c4\na').direction).toBe('down');
    expect(diag('kind c4\ndirection right\na').direction).toBe('right');
    expect(diag('direction right\nkind c4\na').direction).toBe('right');
    expect(diag('kind c4\ndirection down\na').direction).toBe('down');
    // A graph keeps its own default.
    expect(diag('a').direction).toBe(diag('kind graph\na').direction);
  });

  it('reads the C4 boundary group kinds', () => {
    const src = 'kind c4\ngroup bank "Bank" [kind: enterprise-boundary] {\n  group sys "Sys" [kind: system-boundary] {\n    group c "C" [kind: container-boundary] {\n      x: X [c4: component]\n    }\n  }\n}';
    const d = diag(src);
    expect(d.diagnostics).toEqual([]);
    expect(d.groups.map((g) => [g.id, g.kind, g.parent])).toEqual([
      ['bank', 'enterprise-boundary', null],
      ['sys', 'system-boundary', 'bank'],
      ['c', 'container-boundary', 'sys'],
    ]);
  });

  it('c4Element reports through its callback and keeps empty tech/description out', () => {
    const warnings: string[] = [];
    expect(c4Element({ c4: 'container', tech: '', description: '' }, (m) => warnings.push(m))).toEqual({ type: 'container', external: false });
    expect(c4Element({}, (m) => warnings.push(m))).toBeUndefined();
    expect(warnings).toEqual([]);
  });

  it('c4TypeLine names the level and its technology', () => {
    expect(c4TypeLine({ type: 'container', external: false, tech: 'Go' })).toBe('[Container: Go]');
    expect(c4TypeLine({ type: 'container-db', external: false })).toBe('[Container]');
    expect(c4TypeLine({ type: 'component', external: false, tech: 'Spring' })).toBe('[Component: Spring]');
    expect(c4TypeLine({ type: 'system', external: false })).toBe('[Software System]');
    expect(c4TypeLine({ type: 'system', external: true })).toBe('[External System]');
    expect(c4TypeLine({ type: 'person', external: false, tech: 'ignored' })).toBe('[Person]');
    expect(c4TypeLine({ type: 'person', external: true })).toBe('[External Person]');
  });
});

describe('kind c4: geometry', () => {
  const geo = (attrs: string, label = 'Element') => nodeGeometry(node(`kind c4\nx: ${label} [${attrs}]`, 'x'));

  it('sizes elements from their text: a long description makes it wider and taller, but bounded', () => {
    const short = geo('c4: container, description: "Short"');
    const long = geo(`c4: container, description: "${'A very long description that keeps going and going '.repeat(4)}"`);
    expect(long.w).toBeGreaterThanOrEqual(short.w);
    expect(long.h).toBeGreaterThan(short.h);
    // Never wider than the max inner width plus padding (232 + 28), never absurdly tall (6 description lines max).
    expect(long.w).toBeLessThanOrEqual(260);
    expect(long.h).toBeLessThan(250);
    const huge = geo(`c4: container, description: "${'word '.repeat(400)}"`);
    expect(huge.h).toBeLessThan(250);
  });

  it('draws a person taller than a box (the head sits above the body)', () => {
    const person = geo('c4: person');
    const system = geo('c4: system');
    expect(person.h).toBeGreaterThan(system.h);
    expect(person.h - system.h).toBeGreaterThanOrEqual(30);
  });

  it('a queue is wider by its end cap; a long name wraps instead of growing forever', () => {
    expect(geo('c4: container-queue').w).toBeGreaterThan(geo('c4: container').w);
    const longName = geo('c4: system', 'An extraordinarily long software system name that should wrap onto several lines');
    expect(longName.lines.length).toBeGreaterThan(1);
    expect(longName.w).toBeLessThanOrEqual(260);
  });

  it('respects width and height attributes', () => {
    const g = geo('c4: container, width: 300, height: 150');
    expect(g.w).toBe(300);
    expect(g.h).toBe(150);
  });

  it('all sizes are finite positive numbers for every type', () => {
    for (const t of C4_TYPES)
      for (const ext of [false, true]) {
        const g = geo(`c4: ${t}, external: ${ext}, tech: "Go", description: "Does a thing"`);
        expect(Number.isFinite(g.w) && g.w > 0, t).toBe(true);
        expect(Number.isFinite(g.h) && g.h > 0, t).toBe(true);
      }
  });
});

describe('kind c4: layout and render', () => {
  it.each(THEMES)('renders the bank example in the %s theme', async (theme) => {
    const { svg, diagram, layout, diagnostics } = await render(BANK, { theme });
    expect(diagnostics).toEqual([]);
    expect(svg).not.toMatch(/NaN|undefined|Infinity/);
    for (const n of diagram.nodes) {
      expect(layout.nodes[n.id], n.id).toBeDefined();
      expect(svg).toContain(`data-fd-id="${n.id}"`);
    }
    // One hit-testable group per element (the plain note too).
    expect(svg.match(/data-fd-kind="node"/g)).toHaveLength(diagram.nodes.length);
    expect(svg).toContain('data-fd-c4="person"');
    expect(svg).toContain('data-fd-c4="container-db"');
    expect(svg).toContain('data-fd-c4="container-queue"');
    expect(svg).toContain('data-fd-c4="system external"');
    expect(svg).not.toContain(`data-fd-id="note" data-fd-c4`);
    // The type lines and the tech in the edge pill.
    expect(svg).toContain('[Container: TypeScript, React]');
    expect(svg).toContain('[External System]');
    expect(svg).toContain('>[JDBC]</text>');
    expect(svg).toContain('>Reads from and writes to</text>');
    // Boundaries are drawn.
    expect(svg).toContain('Internet Banking System');
  });

  it('draws the tech line of an edge lighter than its label', async () => {
    const { svg } = await render('kind c4\na: A [c4: system]\nb: B [c4: system]\na -> b: Uses [tech: HTTPS]');
    const label = /<text[^>]*font-weight="(\d+)"[^>]*>Uses<\/text>/.exec(svg);
    const tech = /<text[^>]*font-weight="(\d+)"[^>]*>\[HTTPS\]<\/text>/.exec(svg);
    expect(label?.[1]).toBe('500');
    expect(tech?.[1]).toBe('400');
  });

  it('lays out top-down by default: a person above the system it uses', async () => {
    const { layout } = await render('kind c4\nu: User [c4: person]\ns: Sys [c4: system]\nu -> s: Uses');
    expect(layout.nodes.u.y + layout.nodes.u.h).toBeLessThanOrEqual(layout.nodes.s.y);
  });

  it('uses the element geometry for layout boxes, and nodes do not overlap', async () => {
    const d = diag(BANK);
    const layout = await layoutDiagram(d);
    for (const n of d.nodes) {
      const g = nodeGeometry(n);
      expect(layout.nodes[n.id].w, n.id).toBeGreaterThanOrEqual(g.w - 1);
      expect(layout.nodes[n.id].h, n.id).toBeGreaterThanOrEqual(g.h - 1);
    }
    const boxes = Object.values(layout.nodes);
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false);
      }
  });

  it('escapes text in names, type lines and descriptions', async () => {
    const { svg } = await render('kind c4\nx: "<b>&" [c4: container, tech: "<i>", description: "a < b & \\"c\\""]');
    expect(svg).not.toContain('<b>');
    expect(svg).not.toContain('<i>');
    expect(svg).toContain('&lt;b&gt;&amp;');
  });

  it('color, fill, stroke and text override the C4 colors', async () => {
    const plain = (await render('kind c4\nx: X [c4: container]')).svg;
    const colored = (await render('kind c4\nx: X [c4: container, fill: "#ff0000", stroke: "#00ff00", text: "#0000ff"]')).svg;
    expect(plain).toContain('#438dd5');
    expect(colored).toContain('fill="#ff0000"');
    expect(colored).toContain('stroke="#00ff00"');
    expect(colored).toContain('fill="#0000ff"');
  });

  it('renders every example that uses c4', async () => {
    for (const name of ['c4-context', 'c4-containers']) {
      const ex = EXAMPLES[name];
      expect(ex, name).toBeDefined();
      const { svg, diagram, diagnostics } = await render(ex.source);
      expect(diagram.kind).toBe('c4');
      expect(diagnostics.filter((x) => x.severity === 'error'), name).toEqual([]);
      expect(svg).not.toMatch(/NaN/);
      expect(svg.match(/data-fd-kind="node"/g)?.length).toBe(diagram.nodes.length);
    }
  });
});

describe('kind c4: describe()', () => {
  it('lists types, tech, descriptions, boundaries and edge tech', () => {
    const text = describeDiagram(diag(BANK));
    expect(text).toContain('Kind: c4, direction: down');
    expect(text).toContain('group ibs "Internet Banking System" (system-boundary)');
    expect(text).toContain('node spa "Single-Page App" (c4 container, tech "TypeScript, React", description "Banking UI in the browser")');
    expect(text).toContain('node mainframe "Mainframe Banking System" (c4 system (external), description "Core banking records")');
    expect(text).toContain('node note "A plain note" (note)');
    expect(text).toContain('spa->api "Makes API calls to" [JSON/HTTPS]');
  });

  it('does not show group kinds in a graph description', () => {
    expect(describeDiagram(diag('group v "VPC" [kind: vpc] {\n  a\n}'))).not.toContain('(vpc)');
  });
});

describe('kind c4: edits', () => {
  const base = 'kind c4\nu: User [c4: person]\ns: Sys [c4: system]\nu -> s: Uses\n';

  it('add_node with c4 attributes quotes values with commas', () => {
    const out = applyEdit(base, { op: 'add_node', id: 'api', label: 'API', attrs: { c4: 'container', tech: 'Java, Spring', description: 'Does things, well' } });
    const d = diag(out);
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes.find((n) => n.id === 'api')?.c4).toEqual({ type: 'container', external: false, tech: 'Java, Spring', description: 'Does things, well' });
  });

  it('update_node changes and removes c4 attributes', () => {
    let out = applyEdit(base, { op: 'update_node', id: 's', attrs: { c4: 'container-db', tech: 'PostgreSQL', external: 'true' } });
    expect(diag(out).nodes.find((n) => n.id === 's')?.c4).toEqual({ type: 'container-db', external: true, tech: 'PostgreSQL' });
    out = applyEdit(out, { op: 'update_node', id: 's', attrs: { external: null, tech: null } });
    expect(diag(out).nodes.find((n) => n.id === 's')?.c4).toEqual({ type: 'container-db', external: false });
    out = applyEdit(out, { op: 'update_node', id: 's', attrs: { c4: null } });
    expect(diag(out).nodes.find((n) => n.id === 's')?.c4).toBeUndefined();
    expect(diag(out).diagnostics).toEqual([]);
  });

  it('add_edge / update_edge with tech, add_group with a boundary kind', () => {
    const { source, diagnostics } = applyEdits(base, [
      { op: 'add_edge', from: 's', to: 'u', label: 'Notifies', attrs: { tech: 'SMTP' } },
      { op: 'update_edge', id: 'u->s', attrs: { tech: 'HTTPS' } },
      { op: 'add_group', id: 'b', label: 'Boundary', attrs: { kind: 'system-boundary' }, members: ['s'] },
    ]);
    expect(diagnostics).toEqual([]);
    const d = diag(source);
    expect(d.edges.map((e) => [e.id, e.tech])).toEqual([
      ['u->s', 'HTTPS'],
      ['s->u', 'SMTP'],
    ]);
    expect(d.groups[0]).toMatchObject({ id: 'b', kind: 'system-boundary' });
    expect(d.nodes.find((n) => n.id === 's')?.parent).toBe('b');
  });

  it('refuses parent on a c4 diagram (mind maps only), with a hint', () => {
    expect(() => applyEdit(base, { op: 'add_node', id: 'x', parent: 's' })).toThrow(/mind map/);
    try {
      applyEdit(base, { op: 'update_node', id: 'u', parent: 's' });
    } catch (e) {
      expect((e as { hint?: string }).hint).toBeTruthy();
    }
  });

  it('pins work in a c4 diagram as in graphs (move)', () => {
    const out = applyEdit(base, { op: 'move', id: 'u', x: 10, y: 20 });
    expect(diag(out).positions.u).toEqual({ x: 10, y: 20 });
  });
});

describe('kind c4: Mermaid import', () => {
  const imp = (text: string) => {
    const r = importMermaid(text);
    return { ...r, d: diag(r.source) };
  };

  it('imports every element macro and its _Ext form', () => {
    const macros: Array<[string, string, boolean]> = [
      ['Person', 'person', false],
      ['System', 'system', false],
      ['SystemDb', 'system-db', false],
      ['SystemQueue', 'system-queue', false],
      ['Container', 'container', true],
      ['ContainerDb', 'container-db', true],
      ['ContainerQueue', 'container-queue', true],
      ['Component', 'component', true],
      ['ComponentDb', 'component-db', true],
      ['ComponentQueue', 'component-queue', true],
    ];
    const lines = ['C4Component'];
    macros.forEach(([m, , techn], i) => {
      lines.push(techn ? `  ${m}(e${i}, "E ${i}", "Tech ${i}", "Desc ${i}")` : `  ${m}(e${i}, "E ${i}", "Desc ${i}")`);
      lines.push(techn ? `  ${m}_Ext(x${i}, "X ${i}", "Tech ${i}", "Desc ${i}")` : `  ${m}_Ext(x${i}, "X ${i}", "Desc ${i}")`);
    });
    const { d, warnings } = imp(lines.join('\n'));
    expect(warnings).toEqual([]);
    expect(d.diagnostics).toEqual([]);
    expect(d.kind).toBe('c4');
    macros.forEach(([m, type, techn], i) => {
      const e = d.nodes.find((n) => n.id === `e${i}`)!;
      const x = d.nodes.find((n) => n.id === `x${i}`)!;
      expect(e.label, m).toBe(`E ${i}`);
      expect(e.c4, m).toEqual({ type, external: false, description: `Desc ${i}`, ...(techn ? { tech: `Tech ${i}` } : {}) });
      expect(x.c4, `${m}_Ext`).toEqual({ type, external: true, description: `Desc ${i}`, ...(techn ? { tech: `Tech ${i}` } : {}) });
    });
  });

  it('imports nested boundaries with their kinds, and generic Boundary types', () => {
    const { d, warnings } = imp(`C4Container
title Bank
Enterprise_Boundary(bank, "Big Bank") {
  System_Boundary(ibs, "Internet Banking") {
    Container(spa, "SPA", "React")
    Container_Boundary(apic, "API") {
      Component(ctl, "Controller")
    }
  }
  Boundary(b2, "Other", "system") {
    System(s2, "S2")
  }
  Boundary(b3, "Plain") {
    System(s3, "S3")
  }
}`);
    expect(warnings).toEqual([]);
    expect(d.diagnostics).toEqual([]);
    expect(d.title).toBe('Bank');
    expect(d.groups.map((g) => [g.id, g.label, g.kind, g.parent])).toEqual([
      ['bank', 'Big Bank', 'enterprise-boundary', null],
      ['ibs', 'Internet Banking', 'system-boundary', 'bank'],
      ['apic', 'API', 'container-boundary', 'ibs'],
      ['b2', 'Other', 'system-boundary', 'bank'],
      ['b3', 'Plain', undefined, 'bank'],
    ]);
    expect(d.nodes.find((n) => n.id === 'ctl')?.parent).toBe('apic');
    expect(d.nodes.find((n) => n.id === 's3')?.parent).toBe('b3');
  });

  it('imports Rel variants: directions, Rel_Back, BiRel, RelIndex and $techn', () => {
    const { d, warnings } = imp(`C4Context
Person(a, "A")
System(b, "B")
System(c, "C")
Rel(a, b, "Uses", "HTTPS")
Rel_D(a, c, "Down")
Rel_Up(c, b, "Up")
Rel_L(b, c, "Left")
Rel_R(c, a, "Right")
Rel_Back(a, b, "Calls back")
BiRel(b, c, "Syncs", "gRPC")
RelIndex(1, c, a, "Indexed", "JDBC")
Rel(a, c, "Named", $techn="AMQP")
Rel_Neighbor(b, a, "Neighbor")
`);
    expect(warnings).toEqual([]);
    expect(d.diagnostics).toEqual([]);
    const edges = d.edges.map((e) => `${e.from}>${e.to}|${e.label}|${e.tech ?? ''}|${e.arrowStart}`);
    expect(edges).toEqual([
      'a>b|Uses|HTTPS|none',
      'a>c|Down||none',
      'c>b|Up||none',
      'b>c|Left||none',
      'c>a|Right||none',
      'b>a|Calls back||none',
      'b>c|Syncs|gRPC|arrow',
      'c>a|Indexed|JDBC|none',
      'a>c|Named|AMQP|none',
      'b>a|Neighbor||none',
    ]);
  });

  it('reads $techn and $descr named arguments on elements, and $link', () => {
    const { d } = imp('C4Container\nContainer(api, "API", $techn="Go", $descr="Serves, things", $link="https://x.dev")\nSystem(s, "S", $descr="Named")');
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes[0].c4).toEqual({ type: 'container', external: false, tech: 'Go', description: 'Serves, things' });
    expect(d.nodes[0].link).toBe('https://x.dev');
    expect(d.nodes[1].c4?.description).toBe('Named');
  });

  it('keeps commas inside quotes and turns <br> into spaces in descriptions', () => {
    const { d } = imp('C4Context\nSystem(s, "Sys, Inc.", "Does a, b and c<br/>and more")');
    expect(d.nodes[0].label).toBe('Sys, Inc.');
    expect(d.nodes[0].c4?.description).toBe('Does a, b and c and more');
  });

  it('skips Update*/style lines with a note, and counts them', () => {
    const { warnings, d } = imp(`C4Context
Person(a, "A")
System(b, "B")
Rel(a, b, "Uses")
UpdateElementStyle(a, $fontColor="red")
UpdateElementStyle(b, $fontColor="red")
UpdateRelStyle(a, b, $textColor="blue")
UpdateLayoutConfig($c4ShapeInRow="3")
`);
    expect(d.diagnostics).toEqual([]);
    expect(warnings).toContain('Skipped 2 UpdateElementStyle() lines (styling and layout hints; Diagrammar lays C4 diagrams out itself).');
    expect(warnings.some((w) => w.includes('UpdateRelStyle'))).toBe(true);
    expect(warnings.some((w) => w.includes('UpdateLayoutConfig'))).toBe(true);
  });

  it('imports C4Dynamic and C4Deployment headers', () => {
    const dyn = imp('C4Dynamic\nContainer(a, "A")\nContainer(b, "B")\nRelIndex(1, a, b, "calls")');
    expect(dyn.d.kind).toBe('c4');
    expect(dyn.d.edges[0]).toMatchObject({ from: 'a', to: 'b', label: 'calls' });
    const dep = imp('C4Deployment\nDeployment_Node(aws, "AWS", "Cloud") {\n  Node(k8s, "Cluster", "EKS") {\n    Container(api, "API", "Go")\n  }\n}');
    expect(dep.d.diagnostics).toEqual([]);
    expect(dep.d.groups.map((g) => [g.id, g.label])).toEqual([
      ['aws', 'AWS · Cloud'],
      ['k8s', 'Cluster · EKS'],
    ]);
    expect(dep.d.nodes[0].parent).toBe('k8s');
  });

  it('makes valid, unique ids from odd aliases', () => {
    const { d } = imp('C4Context\nSystem(1st-sys, "First")\nSystem(sys.two, "Second")\nRel(1st-sys, sys.two, "x")');
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes).toHaveLength(2);
    expect(d.edges).toHaveLength(1);
  });

  it('reports an empty C4 diagram', () => {
    const r = importMermaid('C4Context\n  title Nothing');
    expect(r.source).toBe('');
    expect(r.warnings.join(' ')).toMatch(/no elements/);
  });

  // Mermaid's grammar accepts a boundary's "{" on the line after it.
  it('puts elements in a boundary whose brace is on the next line', () => {
    const { d } = imp('C4Context\nEnterprise_Boundary(b0, "Bank")\n{\n  Person(a, "A")\n}\nSystem(s, "S")');
    expect(d.nodes.find((n) => n.id === 'a')?.parent).toBe('b0');
    expect(d.nodes.find((n) => n.id === 's')?.parent).toBeNull();
  });

  // Relationships may come before the elements they connect.
  it('does not warn about elements declared after the relationship that uses them', () => {
    const { warnings, d } = imp('C4Context\nRel(a, s, "uses")\nPerson(a, "A")\nSystem(s, "S")');
    expect(d.nodes.map((n) => n.c4?.type)).toEqual(['person', 'system']);
    expect(warnings).toEqual([]);
  });

  it('warns about relationships to undeclared elements', () => {
    const { warnings } = imp('C4Context\nPerson(a, "A")\nRel(a, ghost, "uses")');
    expect(warnings.some((w) => w.includes('"ghost"'))).toBe(true);
  });
});

describe('kind c4: Mermaid export and round trip', () => {
  it('picks the header from the deepest level', () => {
    expect(exportMermaid(diag('kind c4\na: A [c4: person]\nb: B [c4: system]')).split('\n')[0]).toBe('C4Context');
    expect(exportMermaid(diag('kind c4\na: A [c4: container]')).split('\n')[0]).toBe('C4Container');
    expect(exportMermaid(diag('kind c4\na: A [c4: container]\nb: B [c4: component-db]')).split('\n')[0]).toBe('C4Component');
  });

  it('round-trips the bank diagram through Mermaid', () => {
    const d1 = diag(BANK);
    const mm = exportMermaid(d1);
    expect(mm).toContain('C4Container');
    expect(mm).toContain('System_Boundary(ibs, "Internet Banking System") {');
    expect(mm).toContain('System_Ext(mainframe');
    expect(mm).toContain('Rel(api, db, "Reads from and writes to", "JDBC")');
    const r = importMermaid(mm);
    expect(r.warnings).toEqual([]);
    const d2 = diag(r.source);
    expect(d2.diagnostics).toEqual([]);
    expect(d2.title).toBe(d1.title);
    // The plain note is exported as a System (Mermaid C4 has no plain nodes).
    expect(d2.nodes.find((n) => n.id === 'note')?.c4).toEqual({ type: 'system', external: false });
    const shape = (d: typeof d1) =>
      d.nodes
        .filter((n) => n.id !== 'note')
        .map((n) => [n.id, n.label, n.parent, n.c4])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(shape(d2)).toEqual(shape(d1));
    expect(d2.groups.map((g) => [g.id, g.kind])).toEqual(d1.groups.map((g) => [g.id, g.kind]));
    expect(d2.edges.map((e) => [e.id, e.label, e.tech])).toEqual(d1.edges.map((e) => [e.id, e.label, e.tech]));
  });

  it('round-trips both-way edges, quotes in labels, and leaves out edges to boundaries with a note', () => {
    const src = 'kind c4\na: The "A" [c4: system]\nb: B [c4: system]\ngroup g "G" [kind: system-boundary] {\n  c: C [c4: container]\n}\na <-> b: Syncs [tech: gRPC]\na -> g: Uses';
    const mm = exportMermaid(diag(src));
    expect(mm).toContain('BiRel(a, b, "Syncs", "gRPC")');
    expect(mm).toContain('%% 1 relationship to a boundary left out');
    const d = diag(importMermaid(mm).source);
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes.find((n) => n.id === 'a')?.label).toBe("The 'A'");
    expect(d.edges[0]).toMatchObject({ from: 'a', to: 'b', arrowStart: 'arrow', arrowEnd: 'arrow', tech: 'gRPC' });
  });

  it('round-trips both c4 examples', () => {
    for (const name of ['c4-context', 'c4-containers']) {
      const d1 = diag(EXAMPLES[name].source);
      const r = importMermaid(exportMermaid(d1));
      const d2 = diag(r.source);
      expect(d2.diagnostics, name).toEqual([]);
      expect(d2.nodes.map((n) => n.id).sort(), name).toEqual(d1.nodes.map((n) => n.id).sort());
      expect(d2.edges.map((e) => e.id).sort(), name).toEqual(d1.edges.map((e) => e.id).sort());
    }
  });
});

describe('kind c4: draw.io and Excalidraw export', () => {
  for (const name of ['c4-context', 'c4-containers']) {
    it(`exports ${name} to draw.io as valid XML with the element text`, async () => {
      const d = diag(EXAMPLES[name].source);
      const layout = await layoutDiagram(d);
      const xml = exportDrawio(d, layout);
      const doc = parseXml(xml);
      const cells = findAll(doc, 'mxCell');
      for (const n of d.nodes) {
        const cell = cells.find((c) => c.attrs.id === n.id);
        expect(cell, n.id).toBeDefined();
        if (n.c4) {
          expect(cell!.attrs.style).toContain(`fdC4=${n.c4.type}${n.c4.external ? '-ext' : ''}`);
          expect(cell!.attrs.value).toContain(n.label.split(' ')[0]);
          if (n.c4.description) expect(cell!.attrs.value).toContain(n.c4.description.split(' ')[0]);
        }
      }
      for (const e of d.edges.filter((x) => x.tech)) {
        const cell = cells.find((c) => c.attrs.id === e.id)!;
        expect(cell.attrs.value).toContain(`[${e.tech}]`);
      }
      expect(xml).not.toMatch(/NaN/);
    });

    it(`exports ${name} to Excalidraw as valid JSON with the element text`, async () => {
      const d = diag(EXAMPLES[name].source);
      const layout = await layoutDiagram(d);
      const json = JSON.parse(exportExcalidraw(d, layout));
      expect(json).toMatchObject({ type: 'excalidraw', version: 2 });
      const els = json.elements as Array<{ id: string; type: string; text?: string; x: number; y: number }>;
      expect(new Set(els.map((e) => e.id)).size).toBe(els.length);
      const texts = els.filter((e) => e.type === 'text').map((e) => e.text ?? '').join('\n');
      for (const n of d.nodes.filter((x) => x.c4)) expect(texts, n.id).toContain(n.label.split(' ')[0]);
      for (const e of d.edges.filter((x) => x.tech)) expect(texts).toContain(`[${e.tech}]`);
      for (const e of els) expect(Number.isFinite(e.x) && Number.isFinite(e.y)).toBe(true);
    });
  }

  it('draws a person with a head ellipse in Excalidraw', async () => {
    const d = diag('kind c4\nu: User [c4: person]');
    const json = JSON.parse(exportExcalidraw(d, await layoutDiagram(d)));
    expect(json.elements.filter((e: { type: string }) => e.type === 'ellipse')).toHaveLength(1);
  });
});
