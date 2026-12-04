import { describe, expect, it } from 'vitest';
import { EXAMPLES, exportMermaid, importMermaid, parse } from '../../src/index.js';
import { edgeIds, fixture, parentOf, parseClean, shapeOf } from './helpers.js';

const SAMPLE = `title "Checkout"
direction down
user: Customer [shape: person]
group aws "AWS" [color: orange] {
  group vpc "VPC" {
    api: API Gateway
    svc: Order service [color: blue]
    check: Valid? [shape: diamond]
  }
  db: "Orders DB [primary]" [shape: cylinder, color: green]
  q: Jobs [shape: queue]
  doc: Receipt [shape: document]
}
end: The end [shape: stadium]
user -> api: HTTPS
api -> svc -> check
check -> db: yes
check ..> q: no
q => doc
db <-> svc
svc -- end
doc -> end [style: dotted, color: red]
user -> aws: signs in
`;

describe('exportMermaid', () => {
  const d = parse(SAMPLE).diagram;
  const out = exportMermaid(d);

  it('writes a flowchart with title, direction, subgraphs and shapes', () => {
    expect(out).toMatch(/^---\ntitle: "Checkout"\n---\nflowchart TB\n/);
    expect(out).toContain('subgraph aws ["AWS"]');
    expect(out).toContain('    subgraph vpc ["VPC"]');
    expect(out).toContain('db[("Orders DB [primary]")]');
    expect(out).toContain('check{"Valid?"}');
    expect(out).toContain('user@{ shape: person, label: "Customer" }');
    expect(out).toContain('q@{ shape: h-cyl, label: "Jobs" }');
    expect(out).toContain('doc@{ shape: doc, label: "Receipt" }');
  });

  it('maps edge kinds and labels', () => {
    expect(out).toContain('user -->|"HTTPS"| api');
    expect(out).toContain('check -.->|"no"| q');
    expect(out).toContain('q ==> doc');
    expect(out).toContain('db <--> svc');
    expect(out).toContain('user -->|"signs in"| aws');
  });

  it('renames ids Mermaid reserves', () => {
    expect(out).toContain('end_(["The end"])');
    expect(out).toContain('svc --- end_');
    expect(out).not.toMatch(/\send\s*-->/);
  });

  it('emits classDef, class, style and linkStyle for colors', () => {
    expect(out).toContain('classDef blue fill:#eef3fe,stroke:#6d93e8,color:#1a1718');
    expect(out).toContain('class svc blue');
    expect(out).toContain('style aws fill:#fdefe6,stroke:#ee9761');
    const idx = d.edges.findIndex((e) => e.from === 'doc' && e.to === 'end');
    expect(out).toContain(`linkStyle ${idx} stroke:#e0737a,stroke-dasharray:2 4`);
  });

  it('falls back to classic shapes and emits icon shapes on request', () => {
    const legacy = exportMermaid(d, { legacyShapes: true });
    expect(legacy).not.toContain('@{');
    const withIcons = exportMermaid(parse('fn: Lambda [icon: logos:aws-lambda]').diagram, { icons: true });
    expect(withIcons).toContain('fn@{ icon: "logos:aws-lambda", form: "square", label: "Lambda", pos: "b" }');
  });
});

describe('Mermaid round trip', () => {
  // ER examples go through erDiagram, where edges are between tables: mermaid-er.test.ts round-trips them.
  const graphs = Object.entries(EXAMPLES).filter(([, e]) => !/^kind er\b/m.test(e.source));
  const sources: Record<string, string> = { SAMPLE, ...Object.fromEntries(graphs.map(([k, e]) => [`example ${k}`, e.source])) };
  for (const [name, src] of Object.entries(sources)) {
    it(`keeps nodes, edges and groups: ${name}`, () => {
      const a = parse(src as string).diagram;
      const { source, warnings } = importMermaid(exportMermaid(a));
      const b = parseClean(source);
      expect(warnings).toEqual([]);
      expect(b.nodes.map((n) => n.id).sort()).toEqual(a.nodes.map((n) => n.id).sort());
      // Mermaid sequence boxes have no ids (they come back as box1, box2…): compare their labels.
      const groupKey = a.kind === 'sequence' ? (g: { label: string; parent: string | null }) => [g.label, g.parent] : (g: { id: string; label: string; parent: string | null }) => [g.id, g.label, g.parent];
      expect(b.groups.map(groupKey)).toEqual(a.groups.map(groupKey));
      expect(edgeIds(b)).toEqual(edgeIds(a));
      for (const n of a.nodes) {
        const m = b.nodes.find((x) => x.id === n.id)!;
        // Mermaid's choice is a bare diamond: its label doesn't survive.
        if (n.shape !== 'choice') expect(m.label, n.id).toBe(n.label);
        if (a.kind !== 'sequence') expect(m.parent, n.id).toBe(n.parent);
      }
      for (const e of a.edges) {
        const f = b.edges.find((x) => x.id === e.id)!;
        expect([f.label, f.arrowStart === 'none', f.arrowEnd === 'none'], e.id).toEqual([e.label, e.arrowStart === 'none', e.arrowEnd === 'none']);
        expect(f.style === 'solid', e.id).toBe(e.style === 'solid');
      }
      expect(b.direction).toBe(a.direction);
      expect(b.title).toBe(a.title);
    });
  }

  it('keeps shapes and palette colors', () => {
    const a = parse(SAMPLE).diagram;
    const b = parse(importMermaid(exportMermaid(a)).source).diagram;
    for (const id of ['user', 'check', 'db', 'q', 'doc', 'end']) expect(shapeOf(b, id), id).toBe(shapeOf(a, id));
    expect(b.nodes.find((n) => n.id === 'svc')!.color).toBe('blue');
    expect(b.groups.find((g) => g.id === 'aws')!.color).toBe('orange');
    expect(b.edges.find((e) => e.id === 'doc->end')!.color).toBe('red');
  });
});

describe('importMermaid corpus', () => {
  it('reads every classic and expanded node shape', () => {
    const { source, warnings } = importMermaid(fixture('mermaid/shapes.mmd'));
    const d = parseClean(source);
    expect(d.direction).toBe('down');
    const shapes = Object.fromEntries(d.nodes.map((n) => [n.id, n.shape]));
    expect(shapes).toMatchObject({
      plain: 'rounded',
      a: 'rounded',
      b: 'rounded',
      c: 'stadium',
      d: 'rect',
      e: 'cylinder',
      f: 'circle',
      g: 'rect',
      h: 'diamond',
      i: 'hexagon',
      j: 'parallelogram',
      k: 'parallelogram',
      l: 'parallelogram',
      m: 'parallelogram',
      n: 'circle',
      p: 'document',
      q: 'cylinder',
      r: 'queue',
      s: 'cloud',
      t: 'person',
      u: 'icon',
    });
    expect(d.nodes.find((n) => n.id === 'o')!.label).toBe('Quoted [with] (brackets) {braces}');
    expect(d.nodes.find((n) => n.id === 'u')!.icon).toBe('logos:aws-lambda');
    expect(d.nodes.find((n) => n.id === 'p')!.label).toBe('Expanded doc');
    expect(warnings.join(' ')).toMatch(/asymmetric/);
    expect(warnings.join(' ')).toMatch(/Trapezoids/);
  });

  it('reads every link kind, text links, & and chains', () => {
    const { source, warnings } = importMermaid(fixture('mermaid/links.mmd'));
    const d = parseClean(source);
    const e = (id: string) => d.edges.find((x) => x.id === id)!;
    expect([e('A->B').arrowEnd, e('A->C').arrowEnd, e('A->D').style, e('A->E').arrowEnd]).toEqual(['arrow', 'none', 'dashed', 'none']);
    expect(e('A->F').thickness).toBeGreaterThan(e('A->B').thickness);
    expect(e('A->G').arrowEnd).toBe('none');
    expect([e('A->H').label, e('A->I').label, e('A->J').label, e('A->K').label]).toEqual(['text', 'pipe text', 'dotted text', 'thick text']);
    expect(e('A->J').style).toBe('dashed');
    expect([e('A->L').arrowStart, e('A->L').arrowEnd]).toEqual(['arrow', 'arrow']);
    expect(e('A->M').arrowEnd).toBe('circle');
    expect([e('A->O').arrowStart, e('A->O').arrowEnd]).toEqual(['circle', 'circle']);
    expect(e('A->P').arrowEnd).toBe('arrow');
    expect(edgeIds(d)).toEqual(expect.arrayContaining(['A->Q', 'A->R', 'S->U', 'S->V', 'T->U', 'T->V', 'W->X', 'X->Y', 'Y->Z', 'A->B2']));
    expect(e('A->B3').label).toBe('quoted "pipe" text');
    expect(d.edges.some((x) => x.id === 'A->Z')).toBe(false); // invisible link
    expect(warnings.join(' ')).toMatch(/Invisible links/);
    expect(warnings.join(' ')).toMatch(/Cross arrowheads/);
  });

  it('reads nested and titled subgraphs, edges to subgraphs and front matter', () => {
    const { source } = importMermaid(fixture('mermaid/subgraphs.mmd'));
    const d = parseClean(source);
    expect(d.title).toBe('Platform overview');
    expect(d.direction).toBe('left');
    expect(d.groups.map((g) => [g.id, g.label, g.parent])).toEqual([
      ['cloud', 'AWS cloud', null],
      ['vpc', 'VPC', 'cloud'],
      ['Third_parties', 'Third parties', null],
      ['one', 'one', null],
    ]);
    expect(parentOf(d, 'api')).toBe('vpc');
    expect(parentOf(d, 'cdn')).toBe('cloud');
    expect(parentOf(d, 'stripe')).toBe('Third_parties');
    expect(parentOf(d, 'user')).toBe(null);
    expect(edgeIds(d)).toEqual(expect.arrayContaining(['user->cloud', 'one->vpc', 'user->cdn', 'cdn->api']));
    expect(d.nodes.some((n) => n.id === 'cloud')).toBe(false);
  });

  it('maps classDef, class, :::, style and linkStyle to colors', () => {
    const { source } = importMermaid(fixture('mermaid/styles.mmd'));
    const d = parseClean(source);
    const n = (id: string) => d.nodes.find((x) => x.id === id)!;
    expect(n('a').color).toBe('green');
    expect(n('a').textColor).toBe('#14532d');
    expect([n('b').fill, n('b').stroke]).toEqual(['#fee2e2', '#b91c1c']);
    expect(n('c').color).toBe('green');
    expect([n('d').fill, n('d').stroke, n('d').textColor]).toEqual(['#fef9c3', '#ca8a04', '#713f12']);
    expect([n('e').fill, n('e').stroke]).toEqual(['#ffffff', '#334155']); // classDef default
    expect(d.groups[0].color).toBe('blue');
    expect([d.edges[0].color, d.edges[0].thickness]).toEqual(['#ff0000', 4]);
    expect([d.edges[1].color, d.edges[1].style]).toEqual(['blue', 'dashed']);
  });

  it('handles markdown strings, <br>, entities, ;, reserved and numeric ids, comments and directives', () => {
    const { source, warnings } = importMermaid(fixture('mermaid/misc.mmd'));
    const d = parseClean(source);
    expect(d.direction).toBe('up');
    expect(d.title).toBe('Accessible title');
    const label = (id: string) => d.nodes.find((x) => x.id === id)!.label;
    expect(label('A')).toBe('Bold and italic\non two lines');
    expect(label('B')).toBe('Line one\nline two');
    expect(label('C')).toBe('Entities # ♥ & <tag>');
    expect(edgeIds(d)).toEqual(expect.arrayContaining(['C->D', 'D->end_node', 'n1st->group_']));
    expect(label('n1st')).toBe('Starts with a digit');
    expect(d.nodes.find((x) => x.id === 'A')).toMatchObject({ link: 'https://example.com', note: 'tooltip' }); // click A "url" "tooltip"
    expect(warnings).toEqual([]);
  });

  it('reads labels that run onto the next lines, and click callbacks warn', () => {
    const src = 'flowchart TD\n  BPB(OpenSSF\n    Best Practices Badge)\n  X[unclosed\n  BPB --> Y\n  click Y callback "Tip"\n';
    const { source, warnings } = importMermaid(src);
    const d = parseClean(source);
    expect(d.nodes.find((n) => n.id === 'BPB')!.label).toBe('OpenSSF\nBest Practices Badge');
    expect(edgeIds(d)).toEqual(['BPB->Y']);
    expect(warnings.join(' ')).toMatch(/missing "\]"/);
    expect(warnings.join(' ')).toMatch(/callbacks/);
  });

  it('declares bare nodes only when needed and prints directives, groups, then edges', () => {
    const { source } = importMermaid('flowchart LR\n  a --> b\n  subgraph g\n    c\n  end\n  b --> c');
    expect(source).toBe('direction right\n\ngroup g {\n  c\n}\n\na -> b\nb -> c\n');
  });

  it('warns clearly for other diagram types and non-Mermaid text', () => {
    const gantt = importMermaid('gantt\n  title Plan');
    expect(gantt.source).toBe('');
    expect(gantt.warnings[0]).toMatch(/"gantt" diagrams aren't supported yet; Diagrammar imports: flowchart, erDiagram, sequenceDiagram, classDiagram, stateDiagram/);
    expect(importMermaid('pie\n  "a": 1').warnings[0]).toMatch(/"pie" diagrams/);
    expect(importMermaid('hello world').warnings[0]).toMatch(/Not a Mermaid flowchart/);
  });

  it('skips a broken line with a warning and keeps the rest', () => {
    const { source, warnings } = importMermaid('flowchart LR\n  a --> b\n  c[unclosed --> d\n  e --> f');
    const d = parseClean(source);
    expect(edgeIds(d)).toEqual(['a->b', 'e->f']);
    expect(warnings[0]).toMatch(/Skipped a line/);
  });
});
