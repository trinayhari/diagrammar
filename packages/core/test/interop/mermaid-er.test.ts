import { describe, expect, it } from 'vitest';
import { EXAMPLES, exportMermaid, importMermaid, parse } from '../../src/index.js';
import { exportMermaidEr, importMermaidEr } from '../../src/interop/mermaid-er.js';
import type { ArrowHead, Diagram } from '../../src/index.js';
import { parseClean } from './helpers.js';

const SAMPLE = `---
title: Order example
---
%%{init: {"theme": "forest"}}%%
erDiagram
    direction LR
    %% customers place orders
    CUSTOMER["Customer"] {
        string id PK "uuid, generated"
        string email UK
        int address_id FK
        string? phone
        int *legacy_id
        numeric(10,2) credit
        string[] tags
        int org_id PK, FK
    }
    p[Person]
    "Line item" {
      int qty
    }
    ORDER
    CUSTOMER ||--o{ ORDER : places
    ORDER ||--|{ "Line item" : contains
    CUSTOMER }|..|{ DELIVERY-ADDRESS : uses
    ORDER }o--|| CUSTOMER : "billed to"
    ORDER |o--o| ORDER : "replaces"
`;

const head = (d: Diagram, from: string, to: string) => {
  const e = d.edges.find((x) => x.from === from && x.to === to)!;
  return [e.arrowStart, e.arrowEnd, e.style];
};

describe('importMermaid: erDiagram', () => {
  it('reads entities, attributes, keys, comments and aliases into kind er tables', () => {
    const { source, warnings } = importMermaid(SAMPLE);
    expect(warnings).toEqual([]);
    const d = parseClean(source);
    expect(d.kind).toBe('er');
    expect(d.title).toBe('Order example');
    expect(d.direction).toBe('right');
    const c = d.nodes.find((n) => n.id === 'CUSTOMER')!;
    expect(c.shape).toBe('table');
    expect(c.label).toBe('Customer');
    expect(c.rows!.map(({ line: _, ...r }) => r)).toEqual([
      { name: 'id', type: 'string', pk: true, note: 'uuid, generated' },
      { name: 'email', type: 'string', unique: true },
      { name: 'address_id', type: 'int', fk: true },
      { name: 'phone', type: 'string', nullable: true },
      { name: 'legacy_id', type: 'int', pk: true },
      { name: 'credit', type: 'numeric(10,2)' },
      { name: 'tags', type: 'string[]' },
      { name: 'org_id', type: 'int', pk: true, fk: true },
    ]);
    expect(d.nodes.find((n) => n.id === 'p')!.label).toBe('Person');
    // a quoted name becomes an id, keeping the name as the label
    const li = d.nodes.find((n) => n.label === 'Line item')!;
    expect(li.id).toBe('Line_item');
    expect(li.rows!.map((r) => r.name)).toEqual(['qty']);
    // entities without blocks, and ones only in relationships, are (empty) tables
    for (const id of ['ORDER', 'DELIVERY-ADDRESS']) expect(d.nodes.find((n) => n.id === id)!.shape, id).toBe('table');
  });

  it('turns relationships into table-level edges: left marker at the start, -- solid, .. dashed', () => {
    const d = parseClean(importMermaid(SAMPLE).source);
    expect(head(d, 'CUSTOMER', 'ORDER')).toEqual(['one', 'zero-or-many', 'solid']);
    expect(head(d, 'ORDER', 'Line_item')).toEqual(['one', 'one-or-many', 'solid']);
    expect(head(d, 'CUSTOMER', 'DELIVERY-ADDRESS')).toEqual(['one-or-many', 'one-or-many', 'dashed']);
    expect(head(d, 'ORDER', 'CUSTOMER')).toEqual(['zero-or-many', 'one', 'solid']);
    expect(head(d, 'ORDER', 'ORDER')).toEqual(['zero-or-one', 'zero-or-one', 'solid']);
    expect(d.edges.map((e) => e.label)).toEqual(['places', 'contains', 'uses', 'billed to', 'replaces']);
    expect(d.edges.every((e) => !e.fromRow && !e.toRow)).toBe(true);
    // the er default (many-to-one) needs no card; others say theirs
    const src = importMermaid(SAMPLE).source;
    expect(src).toContain('ORDER -> CUSTOMER: billed to\n');
    expect(src).toMatch(/CUSTOMER -> ORDER: places \[card: "?1:0\.\.n"?\]/);
    expect(src).toContain('CUSTOMER ..> DELIVERY-ADDRESS: uses');
  });

  it('reads every cardinality marker on both sides', () => {
    const left: [string, ArrowHead][] = [['|o', 'zero-or-one'], ['||', 'one'], ['}o', 'zero-or-many'], ['}|', 'one-or-many']];
    const right: [string, ArrowHead][] = [['o|', 'zero-or-one'], ['||', 'one'], ['o{', 'zero-or-many'], ['|{', 'one-or-many']];
    for (const [l, lh] of left)
      for (const [r, rh] of right)
        for (const [line, style] of [['--', 'solid'], ['..', 'dashed']] as const) {
          for (const text of [`erDiagram\n  A ${l}${line}${r} B : x\n`, `erDiagram\nA${l}${line}${r}B:x`]) {
            const { source, warnings } = importMermaid(text);
            expect(warnings, text).toEqual([]);
            expect(head(parseClean(source), 'A', 'B'), text).toEqual([lh, rh, style]);
          }
        }
  });

  it('reads the word forms of cardinalities and lines', () => {
    const cases: [string, ArrowHead, ArrowHead, string][] = [
      ['A one or more to zero or many B : x', 'one-or-many', 'zero-or-many', 'solid'],
      ['A only one optionally to zero or one B : x', 'one', 'zero-or-one', 'dashed'],
      ['A 1 to 1+ B : x', 'one', 'one-or-many', 'solid'],
      ['A 0+ .. many(1) B : x', 'zero-or-many', 'one-or-many', 'dashed'],
      ['A many(0) -. one B : x', 'zero-or-many', 'one', 'dashed'],
      ['A one or zero .- many B : x', 'zero-or-one', 'zero-or-many', 'dashed'],
      ['A zero or more to one or many B : x', 'zero-or-many', 'one-or-many', 'solid'],
    ];
    for (const [line, s, e, style] of cases) {
      const { source, warnings } = importMermaid(`erDiagram\n  ${line}\n`);
      expect(warnings, line).toEqual([]);
      expect(head(parseClean(source), 'A', 'B'), line).toEqual([s, e, style]);
    }
  });

  it('keeps subgraphs as groups and skips styles with a warning that says what to do', () => {
    const { source, warnings } = importMermaid(`erDiagram
  classDef hot fill:#f00
  subgraph Sales [Sales area]
    A:::hot ||--o{ B : has
  end
  C
  style C fill:#0f0
`);
    const d = parseClean(source);
    expect(d.groups.map((g) => [g.id, g.label])).toEqual([['Sales', 'Sales area']]);
    expect(d.nodes.filter((n) => n.parent === 'Sales').map((n) => n.id)).toEqual(['A', 'B']);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/styles .* were not imported\. Color a table with \[color: blue\]/);
  });

  it('warns with a hint and keeps going on lines it cannot read', () => {
    const { source, warnings } = importMermaid(`erDiagram
  ??? what
  A ||-- B : x
  C {
    string
  }
  D ||--o{ E
  F ||--o{ G : ok
`);
    const d = parseClean(source);
    expect(d.edges.map((e) => [e.from, e.to])).toEqual([
      ['D', 'E'],
      ['F', 'G'],
    ]);
    expect(warnings.join('\n')).toMatch(/Skipped a line that could not be read: "\?\?\? what"\. Mermaid ER lines look like/);
    expect(warnings.join('\n')).toMatch(/Could not read the relationship "A \|\|-- B : x".*Write it as A \|\|--o\{ B : label/);
    expect(warnings.join('\n')).toMatch(/The attribute "string" of "C" is a single word/);
  });

  it('never throws, and what it returns always parses without errors', () => {
    const inputs = [
      '',
      'erDiagram',
      'erDiagram\n  A {',
      'erDiagram\n  A { string "unterminated',
      'erDiagram\n  A[',
      'erDiagram\n  A["x"',
      'erDiagram\n  "" ||--|| "" : ""',
      'erDiagram\n  subgraph\n  end\n  end',
      'erDiagram\n  constructor ||--o{ __proto__ : x\n  toString { int valueOf }',
      'erDiagram\n  A }}}}--{{{{ B',
      'erDiagram\n  A { int id PK PK FK , , "c" "d" ? ? }',
      'erDiagram\n' + '  A ||--o{ B : x\n'.repeat(500),
      'erDiagram\n' + '{'.repeat(1000),
      'erDiagram\n  title My "schema"\n  accTitle: t\n  accDescr { multi\nline }\n  A',
    ];
    const alphabet = ['A', 'B', ' ', '\n', '{', '}', '[', ']', '"', ':', '|', 'o', '-', '.', '}o', '||', 'PK', ',', 'string', 'id', '%%', '`', '?', '*', 'to', 'one', ':::'];
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let k = 0; k < 300; k++) inputs.push('erDiagram\n' + Array.from({ length: 40 }, () => alphabet[Math.floor(rnd() * alphabet.length)]).join(''));
    for (const text of inputs) {
      const r = importMermaidEr(text);
      expect(Array.isArray(r.warnings)).toBe(true);
      if (!r.source) continue;
      const errors = parse(r.source).diagram.diagnostics.filter((x) => x.severity === 'error');
      expect(errors, `${JSON.stringify(text)}\n${r.source}`).toEqual([]);
    }
    expect(importMermaidEr('flowchart LR\n A --> B').warnings[0]).toMatch(/should start with "erDiagram"/);
  });
});

const BILLING = `kind er
title "Billing"
users: Users {
  id: uuid [pk]
  email: text [unique, note: "login, \\"lower-cased\\""]
  team_id: uuid [fk]
  deleted_at: timestamptz [null]
  "display name": "character varying"
  pk: int
}
teams { id: uuid [pk]; name: text }
orders {
  id: bigint [pk]
  user_id: uuid [fk]
  total: numeric(10, 2)
  tags: text[]
  misc
}
token { id: int }
users.team_id -> teams.id
orders.user_id -> users.id: places
orders .. users [card: "1..n:0..1"]
orders -> teams [arrow: arrow, start: none]
`;

describe('exportMermaid: erDiagram', () => {
  const d = parse(BILLING).diagram;
  const out = exportMermaid(d);

  it('writes entities with attributes, keys, notes and aliases', () => {
    expect(out.startsWith('---\ntitle: "Billing"\n---\nerDiagram\n  direction LR\n')).toBe(true);
    expect(out).toContain(
      ['  users["Users"] {', '    uuid id PK', `    text email UK "login, 'lower-cased'"`, '    uuid team_id FK', '    timestamptz? deleted_at', '    character_varying display_name', '    int pk_', '  }'].join('\n'),
    );
    expect(out).toContain('  teams {\n    uuid id PK\n    text name\n  }');
    // types and names Mermaid can't read are made readable; a column without a type gets "_"
    expect(out).toContain('    numeric(10,2) total\n    text[] tags\n    _ misc\n');
    // names Mermaid's lexer would read as keywords ("to…") are quoted
    expect(out).toContain('  "token" {');
  });

  it('writes relationships with crow-foot markers, -- or .., and a label', () => {
    expect(out).toContain('  users }o--|| teams : "team_id"\n'); // a row edge without a label: its column
    expect(out).toContain('  orders }o--|| users : "places"\n');
    expect(out).toContain('  orders }|..o| users : ""\n');
    expect(out).toContain('  orders ||--|| teams : ""\n'); // non-ER heads read as exactly one
  });

  it('leaves out newer syntax with legacyShapes', () => {
    const legacy = exportMermaidEr(d, { legacyShapes: true });
    expect(legacy).not.toContain('direction');
    expect(legacy).toContain('    timestamptz deleted_at\n');
  });

  it('exports a graph-kind diagram of tables as an erDiagram, and other graphs as flowcharts', () => {
    expect(exportMermaid(parse('a { id: int }\nb { a_id: int [fk] }\nb.a_id -> a.id').diagram)).toMatch(/^erDiagram\n/);
    expect(exportMermaid(parse('a { id: int }\nb\nb -> a').diagram)).toMatch(/^flowchart/);
  });
});

describe('Mermaid erDiagram round trip', () => {
  it('import → export → import is stable', () => {
    const first = importMermaid(SAMPLE).source;
    const again = importMermaid(exportMermaid(parse(first).diagram));
    expect(again.warnings).toEqual([]);
    expect(again.source).toBe(first);
  });

  const ers = Object.entries(EXAMPLES).filter(([, e]) => /^kind er\b/m.test(e.source));
  for (const [name, src] of [['billing', BILLING], ...ers.map(([k, e]) => [`example ${k}`, e.source])]) {
    it(`keeps tables, rows and relationships: ${name}`, () => {
      const a = parse(src).diagram;
      const { source, warnings } = importMermaid(exportMermaid(a));
      expect(warnings).toEqual([]);
      const b = parseClean(source);
      expect(b.kind).toBe('er');
      expect(b.title).toBe(a.title);
      expect(b.nodes.map((n) => [n.id, n.label])).toEqual(a.nodes.map((n) => [n.id, n.label]));
      for (const n of a.nodes) {
        const m = b.nodes.find((x) => x.id === n.id)!;
        expect(m.rows!.map((r) => [r.pk, r.fk, r.unique && !r.pk, r.nullable, r.note?.replace(/"/g, "'")]), n.id).toEqual(n.rows!.map((r) => [r.pk, r.fk, r.unique && !r.pk, r.nullable, r.note?.replace(/"/g, "'")]));
        // names and types survive when Mermaid can write them as they are
        n.rows!.forEach((r, i) => {
          if (/^[A-Za-z_][\w-]*$/.test(r.name) && !/^(pk|fk|uk)$/i.test(r.name)) expect(m.rows![i].name).toBe(r.name);
          if (r.type && /^[A-Za-z_][\w[\]()-]*$/.test(r.type)) expect(m.rows![i].type).toBe(r.type);
        });
      }
      expect(b.edges.map((e) => [e.from, e.to, e.arrowStart, e.arrowEnd, e.style === 'solid', e.label])).toEqual(
        a.edges.map((e) => {
          const crow = (h: ArrowHead, side: 'start' | 'end'): ArrowHead => (h === 'many' ? 'zero-or-many' : h === 'circle' ? 'zero-or-one' : ['none', 'arrow', 'open', 'diamond'].includes(h) ? 'one' : h);
          return [e.from, e.to, crow(e.arrowStart, 'start'), crow(e.arrowEnd, 'end'), e.style === 'solid', e.label ?? e.fromRow ?? e.toRow ?? undefined];
        }),
      );
    });
  }
});
