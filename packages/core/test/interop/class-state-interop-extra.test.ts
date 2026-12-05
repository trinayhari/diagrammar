// Adversarial tests for the class / state importers and exporters: Mermaid classDiagram and stateDiagram (import
// and export round trips) and AWS Step Functions. Complements mermaid-class, mermaid-state and stepfunctions tests.
import { describe, expect, it } from 'vitest';
import { EXAMPLES, exportMermaid, importMermaid, importStepFunctions, parse } from '../../src/index.js';
import type { Diagram } from '../../src/index.js';
import { importMermaidClass } from '../../src/interop/mermaid-class.js';
import { importMermaidState } from '../../src/interop/mermaid-state.js';

/** Import must not crash (the safely() wrapper turns a throw into a "Could not import" warning). */
function noCrash(r: { source: string; warnings: string[] }, input: string) {
  for (const w of r.warnings) expect(w, `importer crashed on:\n${input}`).not.toMatch(/^Could not import the/);
}

/** Output parses with zero errors (and, when there is output, is of the expected kind). */
function parsesClean(source: string, kind?: string): Diagram {
  const { diagram } = parse(source);
  expect(diagram.diagnostics.filter((d) => d.severity === 'error'), source).toEqual([]);
  if (kind && source.trim()) expect(diagram.kind, source).toBe(kind);
  return diagram;
}

// ---------------------------------------------------------------------------
// Mermaid classDiagram import
// ---------------------------------------------------------------------------

const CLASS_INPUTS: Record<string, string> = {
  comments: `%% leading comment
classDiagram
  %% a comment line
  class A %% trailing comment
  A <|-- B %% another
  %%{init: {"theme": "dark"}}%%
`,
  initDirective: `%%{init: {"theme": "forest", "class": {"hideEmptyMembersBox": true}}}%%
classDiagram
  A --> B
`,
  classDefAndStyles: `classDiagram
  class A:::important
  class B
  A --> B
  classDef important fill:#f96,stroke:#333
  style B fill:#bbf,stroke:#f66,stroke-width:2px
  cssClass "A,B" important
  B:::other
`,
  linksAndCallbacks: `classDiagram
  class Shape
  link Shape "https://example.com" "tooltip"
  callback Shape "callbackFunction" "tooltip"
  click Shape href "https://example.com" "tooltip"
  click Shape call callbackFunction() "tooltip"
`,
  nestedGenerics: `classDiagram
  class Square~Shape~ {
    int id
    List~int~ position
    +setPoints(List~int~ points)
    +getPoints() List~int~
    -Map~String, List~Integer~~ index
    +nested(Map~K, List~Map~A,B~~~ x) Optional~List~T~~
  }
  class Box~List~int~~
  Square~Shape~ <|-- Box
`,
  twoWay: `classDiagram
  A <|--|> B
  C *--* D
  E o--o F
  G <--> H
  I <..> J
  K ..|> L
  M --() N
  O ()-- P
  Q -- R
  S .. T
`,
  labelsWithColons: `classDiagram
  A --> B : uses: sometimes
  C "1" --> "*" D : has :: many
  E <|-- F : extends: really
  G : +field: int
  G : +method(a: int): void
`,
  notes: `classDiagram
  note "A general note"
  note "multi\\nline"
  class A
  note for A "Note for A with \\"quotes\\""
  note for Missing "points at nothing"
`,
  directions: `classDiagram
  direction RL
  A --> B
`,
  annotations: `classDiagram
  class A
  <<interface>> A
  class B {
    <<service>>
    +run()
  }
  class C {
    <<Enumeration>>
    RED
    GREEN
  }
  <<abstract>> D
  class E
  <<entity>> E
`,
  namespaces: `classDiagram
  namespace com.acme {
    class Foo
    class Bar
  }
  namespace Other {
    class Baz~T~
  }
  Foo --> Baz
`,
  nestedNamespace: `classDiagram
  namespace outer {
    namespace inner {
      class X
    }
  }
`,
  labelsAndOddIds: `classDiagram
  class A["Label with spaces"]
  class \`Back tick\`
  class my-class
  class 1Leading
  class _under
  class end
  class class
  A --> my-class
  1Leading --> end
`,
  unicodeNames: `classDiagram
  class Größe {
    +int straße
  }
  class Café
  Café <|-- Größe
  Größe --> Naïve : größer
`,
  memberOddities: `classDiagram
  class X {
    +String name$
    +abstractMethod()*
    +staticMethod()$ int
    -List~Map~K,V~~ entries
    #protected
    ~packagePrivate int
    +method(int a, String b = "x, y") bool
    +field: int
    someMethod(param: List~T~) Map~K, V~
    {static} +old
    +arr int[]
    +emoji 😀
  }
`,
  quotedMember: `classDiagram
  class X {
    +"quoted name"
    +String "display name"
  }
`,
  emptyAndUnclosed: `classDiagram
  class Empty {
  }
  class Open {
    +x int
`,
  bracesOneLine: `classDiagram
  class A { +x int }
  class B{}
`,
  relationsOnUndeclared: `classDiagram
  Animal <|-- Duck
  Duck "1" *-- "many" Egg : lays
  Duck --> "0..1" Pond
  Pond "*" <-- Lake
`,
  garbage: `classDiagram
  ??? !!!
  class
  -->
  A --
  <<>> X
  : field
  }
  {
`,
  accessibility: `classDiagram
  accTitle: My title
  accDescr: My description
  accDescr {
    multi
    line
  }
  A --> B
`,
  frontMatter: `---
title: "Colons: in: title"
config:
  theme: dark
---
classDiagram
  A --> B
`,
  hugeLabel: `classDiagram\n  A --> B : ${'x'.repeat(2000)}\n`,
};

describe('Mermaid classDiagram import: tricky inputs', () => {
  for (const [name, input] of Object.entries(CLASS_INPUTS))
    it(`${name}: never throws, output parses with zero errors`, () => {
      for (const r of [importMermaid(input), importMermaidClass(input)]) {
        noCrash(r, input);
        parsesClean(r.source, 'class');
      }
    });

  it('reads nested generics into labels and member types', () => {
    const d = parsesClean(importMermaid(CLASS_INPUTS.nestedGenerics).source, 'class');
    const sq = d.nodes.find((n) => n.id === 'Square')!;
    expect(sq.label).toBe('Square<Shape>');
    const idx = sq.rows!.find((r) => r.name === 'index')!;
    expect(idx.type).toBe('Map<String, List<Integer>>');
    expect(d.nodes.find((n) => n.id === 'Box')!.label).toBe('Box<List<int>>');
    expect(d.edges.find((e) => e.from === 'Box' && e.to === 'Square')?.rel).toBe('extends');
  });

  it('keeps two-way relations and every pair', () => {
    const d = parsesClean(importMermaid(CLASS_INPUTS.twoWay).source, 'class');
    for (const [a, b] of [
      ['A', 'B'],
      ['C', 'D'],
      ['E', 'F'],
      ['G', 'H'],
      ['I', 'J'],
      ['K', 'L'],
      ['Q', 'R'],
      ['S', 'T'],
    ])
      expect(d.edges.some((e) => (e.from === a && e.to === b) || (e.from === b && e.to === a)), `${a}-${b}`).toBe(true);
    const ki = d.edges.find((e) => e.from === 'K' && e.to === 'L')!;
    expect(ki.rel).toBe('implements');
  });

  it('keeps colons in relation labels', () => {
    const d = parsesClean(importMermaid(CLASS_INPUTS.labelsWithColons).source, 'class');
    expect(d.edges.find((e) => e.from === 'A' && e.to === 'B')!.label).toBe('uses: sometimes');
    const cd = d.edges.find((e) => e.from === 'C' && e.to === 'D')!;
    expect(cd.label).toBe('has :: many');
    expect([cd.fromLabel, cd.toLabel]).toEqual(['1', '*']);
  });

  it('reads direction and annotations', () => {
    expect(parsesClean(importMermaid(CLASS_INPUTS.directions).source).direction).toBe('left');
    const d = parsesClean(importMermaid(CLASS_INPUTS.annotations).source, 'class');
    const st = Object.fromEntries(d.nodes.map((n) => [n.id, n.stereotype]));
    expect(st).toMatchObject({ A: 'interface', B: 'service', C: 'enum', D: 'abstract', E: 'entity' });
  });

  it('keeps notes, quotes in notes, and a note for an unknown class', () => {
    const d = parsesClean(importMermaid(CLASS_INPUTS.notes).source, 'class');
    const labels = d.nodes.filter((n) => n.shape === 'note').map((n) => n.label);
    expect(labels).toContain('A general note');
    // Mermaid has no backslash escapes: the text is kept as written.
    expect(labels.some((l) => l.startsWith('Note for A with'))).toBe(true);
    expect(labels).toContain('points at nothing');
  });

  it('odd ids come out as valid ids with the name kept as the label', () => {
    const d = parsesClean(importMermaid(CLASS_INPUTS.labelsAndOddIds).source, 'class');
    const labels = d.nodes.map((n) => n.label);
    for (const l of ['Label with spaces', 'my-class', '1Leading', 'end', 'class']) expect(labels, l).toContain(l);
    expect(d.edges).toHaveLength(2);
  });

  it('non-ASCII class names (Größe, Café) are imported, not skipped', () => {
    const r = importMermaid(CLASS_INPUTS.unicodeNames);
    const d = parsesClean(r.source, 'class');
    const labels = d.nodes.map((n) => n.label);
    for (const l of ['Größe', 'Café', 'Naïve']) expect(labels, `${l}\n${r.warnings.join('\n')}`).toContain(l);
    expect(d.edges).toHaveLength(2);
    expect(d.nodes.find((n) => n.label === 'Größe')!.rows![0].name).toBe('straße');
  });

  it('a big model imports quickly', () => {
    const lines = ['classDiagram'];
    for (let i = 0; i < 300; i++) lines.push(`  class C${i} {`, '    +int id', `    +run${i}(List~int~ xs) Map~K,V~`, '  }', `  C${i} <|-- C${i + 1}`);
    const t0 = performance.now();
    const r = importMermaid(lines.join('\n'));
    expect(performance.now() - t0).toBeLessThan(5000);
    noCrash(r, 'big');
    expect(parsesClean(r.source, 'class').nodes.length).toBe(301);
  });
});

// ---------------------------------------------------------------------------
// Mermaid stateDiagram import
// ---------------------------------------------------------------------------

const STATE_INPUTS: Record<string, string> = {
  comments: `stateDiagram-v2
  %% comment
  [*] --> A %% trailing
  A --> B
`,
  classDefs: `stateDiagram-v2
  classDef bad fill:#f00,color:white,font-weight:bold
  classDef movement font-style:italic
  [*] --> A:::bad
  A --> B
  class A, B movement
  class B bad
  style A fill:#f9f
`,
  labelsWithColons: `stateDiagram-v2
  A --> B : evt: detail
  B --> C : a : b : c
  C : description: with colon
  C --> D : [guard] / action
  D --> E : "quoted"
  E --> F : # hash
`,
  statesAs: `stateDiagram-v2
  state "Long name with: colon" as long
  state "Quote \\"inside\\"" as q
  long --> q
  s2 : This is a state description
  s2 : and another line
  [*] --> long
`,
  notes: `stateDiagram-v2
  A --> B
  note right of A : one line note
  note left of B
    multi
    line note
  end note
  note right of Missing : unknown target
`,
  directionAndHide: `stateDiagram-v2
  direction LR
  hide empty description
  scale 350 width
  [*] --> A
`,
  nestedComposites: `stateDiagram-v2
  [*] --> First
  state First {
    [*] --> Second
    state Second {
      [*] --> second
      second --> Third
      state Third {
        [*] --> third
        third --> [*]
      }
      Third --> [*]
    }
    Second --> [*]
  }
  First --> [*]
  third --> First
`,
  nestedConcurrency: `stateDiagram-v2
  [*] --> Active
  state Active {
    [*] --> NumLockOff
    NumLockOff --> NumLockOn : EvNumLockPressed
    NumLockOn --> NumLockOff : EvNumLockPressed
    --
    [*] --> CapsLockOff
    CapsLockOff --> CapsLockOn : EvCapsLockPressed
    state CapsLockOn {
      [*] --> x
      --
      [*] --> y
      --
      [*] --> z
    }
    --
    [*] --> ScrollLockOff
  }
`,
  concurrencyTopLevel: `stateDiagram-v2
  [*] --> A
  --
  [*] --> B
`,
  pseudoStates: `stateDiagram-v2
  state if_state <<choice>>
  state fork_state <<fork>>
  state join_state <<join>>
  state h <<history>>
  state weird <<unknown>>
  [*] --> fork_state
  fork_state --> A
  fork_state --> B
  A --> join_state
  B --> join_state
  join_state --> if_state
  if_state --> C : if n < 0
  if_state --> D : if n >= 0
`,
  emptyComposite: `stateDiagram-v2
  state Empty {
  }
  state Inline {}
  [*] --> Empty
  Empty --> Inline
`,
  unicodeNames: `stateDiagram-v2
  [*] --> Größe
  Größe --> Café : prüfen
  état --> [*]
  Café --> état
`,
  oddIds: `stateDiagram-v2
  [*] --> my-state
  my-state --> 1st
  1st --> end
  end --> state
  state --> note
  note --> [*]
`,
  startToEnd: `stateDiagram-v2
  [*] --> [*]
`,
  selfLoops: `stateDiagram-v2
  A --> A : tick
  state C {
    [*] --> c1
  }
  C --> C : reset
`,
  unclosed: `stateDiagram-v2
  state Open {
    [*] --> a
`,
  extraBraces: `stateDiagram-v2
  }
  }
  A --> B
`,
  v1: `stateDiagram
  [*] --> Still
  Still --> [*]
`,
  garbage: `stateDiagram-v2
  ??? !!!
  -->
  A -->
  --> B
  state
  note
  end note
  [*]
`,
  accessibility: `stateDiagram-v2
  accTitle: Title
  accDescr: Description
  [*] --> A
`,
  compositeReferencedFirst: `stateDiagram-v2
  A --> B
  state B {
    [*] --> b1
  }
  state A {
    [*] --> a1
    a1 --> B
  }
`,
  hugeLabel: `stateDiagram-v2\n  A --> B : ${'y'.repeat(2000)}\n`,
};

describe('Mermaid stateDiagram import: tricky inputs', () => {
  for (const [name, input] of Object.entries(STATE_INPUTS))
    it(`${name}: never throws, output parses with zero errors`, () => {
      for (const r of [importMermaid(input), importMermaidState(input)]) {
        noCrash(r, input);
        parsesClean(r.source, 'state');
      }
    });

  it('keeps colons and guards in transition labels', () => {
    const d = parsesClean(importMermaid(STATE_INPUTS.labelsWithColons).source, 'state');
    const lbl = (a: string, b: string) => d.edges.find((e) => e.from === a && e.to === b)?.label;
    expect(lbl('A', 'B')).toBe('evt: detail');
    expect(lbl('B', 'C')).toBe('a : b : c');
    expect(lbl('C', 'D')).toBe('[guard] / action');
  });

  it('nests composites three deep with a [*] per scope', () => {
    const d = parsesClean(importMermaid(STATE_INPUTS.nestedComposites).source, 'state');
    expect(d.groups.find((g) => g.id === 'Third')?.parent).toBe('Second');
    expect(d.groups.find((g) => g.id === 'Second')?.parent).toBe('First');
    for (const g of ['First', 'Second', 'Third']) expect(d.nodes.some((n) => n.id === `${g}._start`), g).toBe(true);
    // Ids may be renamed apart (second_2), labels are kept.
    const third = d.nodes.find((n) => n.label === 'third')!;
    expect(third.parent).toBe('Third');
    expect(d.edges.some((e) => e.from === third.id && e.to === 'First')).toBe(true);
  });

  it('turns nested -- into nested regions', () => {
    const d = parsesClean(importMermaid(STATE_INPUTS.nestedConcurrency).source, 'state');
    const kids = (p: string) => d.groups.filter((g) => g.parent === p);
    expect(kids('Active').length).toBe(3);
    const caps = d.groups.find((g) => g.id === 'CapsLockOn');
    expect(caps).toBeDefined();
    expect(kids('CapsLockOn').length).toBe(3);
    for (const id of ['x', 'y', 'z']) expect(d.nodes.find((n) => n.id === id)?.parent, id).not.toBe('CapsLockOn');
  });

  it('pseudo-states keep their shapes', () => {
    const d = parsesClean(importMermaid(STATE_INPUTS.pseudoStates).source, 'state');
    const sh = Object.fromEntries(d.nodes.map((n) => [n.id, n.shape]));
    expect(sh).toMatchObject({ if_state: 'choice', fork_state: 'bar', join_state: 'bar' });
    expect(d.edges.find((e) => e.from === 'if_state' && e.to === 'C')?.label).toBe('if n < 0');
  });

  it('odd ids come out as valid ids, names kept as labels', () => {
    const d = parsesClean(importMermaid(STATE_INPUTS.oddIds).source, 'state');
    const labels = d.nodes.map((n) => n.label);
    for (const l of ['my-state', '1st', 'end', 'state', 'note']) expect(labels, l).toContain(l);
    expect(d.edges.length).toBe(6);
  });

  it('non-ASCII state names (Größe, Café, état) are imported, not skipped', () => {
    const r = importMermaid(STATE_INPUTS.unicodeNames);
    const d = parsesClean(r.source, 'state');
    const labels = d.nodes.map((n) => n.label);
    for (const l of ['Größe', 'Café', 'état']) expect(labels, `${l}\n${r.warnings.join('\n')}`).toContain(l);
    expect(d.edges).toHaveLength(4);
  });

  it('a composite referenced before its block stays one group', () => {
    const d = parsesClean(importMermaid(STATE_INPUTS.compositeReferencedFirst).source, 'state');
    expect(d.groups.map((g) => g.id).sort()).toEqual(['A', 'B']);
    expect(d.nodes.some((n) => n.id === 'A' || n.id === 'B')).toBe(false);
  });

  it('direction LR', () => {
    expect(parsesClean(importMermaid(STATE_INPUTS.directionAndHide).source).direction).toBe('right');
  });
});

// ---------------------------------------------------------------------------
// Export -> import round trips
// ---------------------------------------------------------------------------

const EXTRA_CLASS = `kind class
title "Tricky: model"
direction left
Repo: Repo<T> [interface] {
  +find<K>(id: K): Optional<T>
  +static create(): Repo<Map<string, List<int>>>
  +abstract all(): T[]
}
Base [abstract] {
  #name: string
  -cache: Map<string, List<int>>
  ~pkg: int
}
Color [enum] { RED; GREEN; BLUE }
Thing [stereotype: entity] { +id: int }
group pkg "com.acme" {
  Impl { +x: int }
}
class
Impl -> Repo [rel: implements]
Impl -> Base [rel: extends]
Thing -> Impl: owns [rel: composes, from: "1", to: "0..*"]
Thing -> Color: colored [rel: aggregates, to: "1"]
Base -> Color [rel: depends]
class -- Thing: "label: with colon" [from: "*", to: "*"]
Thing -> Thing: parent [from: "0..1", to: "*"]
`;

const EXTRA_STATE = `kind state
title "Tricky machine"
direction right
[*] -> idle
idle -> idle: tick / n++
idle -> check: go [ready]
check: "Ready?" [choice]
check -> work: [yes]
check -> idle: [else]
split [fork]
merge [join]
work -> split
split -> a & b
a & b -> merge
merge -> done
done: "Done: all" {
  entry / log
  exit / flush
}
group work_c "Work" {
  [*] -> w1
  w1 -> w2: next: step
  w2 -> [*]
}
group par "Parallel" {
  group r1 "R1" {
    [*] -> p1
  }
  group r2 "R2" {
    [*] -> p2
  }
}
done -> work_c
work_c -> par
par -> [*]
memo: "remember" [shape: note]
memo .. idle
`;

function realNodes(d: Diagram) {
  return d.nodes.filter((n) => n.shape !== 'note' && n.shape !== 'start' && n.shape !== 'final');
}

describe('Mermaid export -> import round trips', () => {
  const classSources: Record<string, string> = {
    'class-payments': EXAMPLES['class-payments'].source,
    'class-observer': EXAMPLES['class-observer'].source,
    extra: EXTRA_CLASS,
  };
  for (const [name, src] of Object.entries(classSources))
    it(`class: ${name}`, () => {
      const d = parse(src).diagram;
      expect(d.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
      const text = exportMermaid(d);
      expect(text).toMatch(/classDiagram/);
      const r = importMermaid(text);
      noCrash(r, text);
      const back = parsesClean(r.source, 'class');
      expect(back.title).toBe(d.title);
      expect(back.direction).toBe(d.direction);
      const byLabel = (x: Diagram) => realNodes(x).map((n) => [n.label, n.stereotype ?? '', (n.rows ?? []).length].join('|')).sort();
      expect(byLabel(back), text).toEqual(byLabel(d));
      // Same relationships between the same labels.
      const lbl = (x: Diagram, id: string) => x.nodes.find((n) => n.id === id)?.label ?? id;
      const rels = (x: Diagram) =>
        x.edges
          .filter((e) => x.nodes.find((n) => n.id === e.from)?.shape !== 'note')
          .map((e) => [lbl(x, e.from), lbl(x, e.to), e.rel ?? 'associates', e.label ?? '', e.fromLabel ?? '', e.toLabel ?? ''].join('|'))
          .sort();
      expect(rels(back), text).toEqual(rels(d));
      // Members survive with their visibility, params, types and flags.
      for (const n of realNodes(d)) {
        const m = realNodes(back).find((x) => x.label === n.label)!;
        const strip = (rows: typeof n.rows) => (rows ?? []).map(({ line: _l, note: _n, ...r }) => r);
        expect(strip(m.rows), n.id).toEqual(strip(n.rows));
      }
      // And the second export is the same as the first.
      expect(exportMermaid(back)).toBe(text);
    });

  const stateSources: Record<string, string> = {
    'state-order': EXAMPLES['state-order'].source,
    extra: EXTRA_STATE,
  };
  for (const [name, src] of Object.entries(stateSources))
    it(`state: ${name}`, async () => {
      const d = parse(src).diagram;
      expect(d.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
      const text = exportMermaid(d);
      expect(text).toMatch(/stateDiagram-v2/);
      const r = importMermaid(text);
      noCrash(r, text);
      const back = parsesClean(r.source, 'state');
      expect(back.title).toBe(d.title);
      expect(back.direction).toBe(d.direction);
      // Mermaid's choice is a bare diamond: its label isn't exported.
      const shapes = (x: Diagram) => realNodes(x).map((n) => `${n.shape === 'choice' ? n.id : n.label}|${n.shape}|${(n.rows ?? []).map((r) => r.name).join(';')}`).sort();
      expect(shapes(back), text).toEqual(shapes(d));
      // Mermaid's `--` regions have no names: compare composites by label, regions by count.
      const { isRegion } = await import('../../src/render.js');
      const comp = (x: Diagram) => x.groups.filter((g) => !isRegion(x, g)).map((g) => g.label).sort();
      expect(comp(back)).toEqual(comp(d));
      expect(back.groups.length).toBe(d.groups.length);
      const name2 = (x: Diagram, id: string) => {
        const n = x.nodes.find((k) => k.id === id);
        if (n && (n.shape === 'start' || n.shape === 'final')) {
          const g = n.parent ? x.groups.find((k) => k.id === n.parent)! : undefined;
          return `${n.shape}@${g ? (isRegion(x, g) ? `region of ${x.groups.find((k) => k.id === g.parent)!.label}` : g.label) : ''}`;
        }
        if (n?.shape === 'choice') return n.id;
        return n?.label ?? x.groups.find((g) => g.id === id)?.label ?? id;
      };
      const trans = (x: Diagram) =>
        x.edges
          .filter((e) => x.nodes.find((n) => n.id === e.from)?.shape !== 'note')
          .map((e) => `${name2(x, e.from)} -> ${name2(x, e.to)} : ${e.label ?? ''}`)
          .sort();
      expect(trans(back), text).toEqual(trans(d));
      expect(exportMermaid(back)).toBe(text);
    });
});

// ---------------------------------------------------------------------------
// Step Functions
// ---------------------------------------------------------------------------

const j = (v: unknown) => JSON.stringify(v, null, 2);
const LAMBDA = 'arn:aws:states:::lambda:invoke';

const SFN_INPUTS: Record<string, string> = {
  malformedJson: '{"StartAt": "A", "States": {',
  trailingComma: '{"StartAt": "A", "States": {"A": {"Type": "Succeed"},}}',
  notObject: '[1, 2, 3]',
  jsonString: '"just a string"',
  jsonNull: 'null',
  jsonNumber: '42',
  statesMissing: j({ StartAt: 'A' }),
  statesEmpty: j({ StartAt: 'A', States: {} }),
  statesArray: j({ StartAt: 'A', States: [] }),
  statesNull: j({ StartAt: 'A', States: null }),
  startAtMissing: j({ StartAt: 'Nope', States: { A: { Type: 'Succeed' } } }),
  nextNowhere: j({ StartAt: 'A', States: { A: { Type: 'Pass', Next: 'Ghost' } } }),
  nextNotString: j({ StartAt: 'A', States: { A: { Type: 'Pass', Next: 42 }, B: { Type: 'Task', Resource: LAMBDA, Next: null } } }),
  stateNotObject: j({ StartAt: 'A', States: { A: 'oops', B: null, C: [1], D: { Type: 'Succeed' } } }),
  noType: j({ StartAt: 'A', States: { A: { Next: 'B' }, B: { End: true } } }),
  choiceLoop: j({
    StartAt: 'Poll',
    States: {
      Poll: { Type: 'Task', Resource: LAMBDA, Next: 'Done?' },
      'Done?': {
        Type: 'Choice',
        Choices: [
          { Variable: '$.status', StringEquals: 'DONE', Next: 'Finish' },
          { Variable: '$.status', StringEquals: 'a "quoted" [bracket] # hash, comma', Next: 'Wait' },
          { Not: { Variable: '$.n', NumericGreaterThan: 3 }, Next: 'Poll' },
          { And: [{ Variable: '$.a', IsPresent: true }, { Or: [{ Variable: '$.b', BooleanEquals: false }, { Variable: '$.c', StringMatches: '*[x]*' }] }], Next: 'Poll' },
        ],
        Default: 'Wait',
      },
      Wait: { Type: 'Wait', Seconds: 5, Next: 'Poll' },
      Finish: { Type: 'Succeed' },
    },
  }),
  choiceNoChoices: j({ StartAt: 'C', States: { C: { Type: 'Choice' }, D: { Type: 'Choice', Choices: 'nope', Default: 'C' } } }),
  selfLoop: j({ StartAt: 'A', States: { A: { Type: 'Pass', Next: 'A' } } }),
  deeplyNested: j({
    StartAt: 'P1',
    States: {
      P1: {
        Type: 'Parallel',
        Branches: [
          {
            StartAt: 'M1',
            States: {
              M1: {
                Type: 'Map',
                ItemProcessor: {
                  ProcessorConfig: { Mode: 'INLINE' },
                  StartAt: 'P2',
                  States: {
                    P2: {
                      Type: 'Parallel',
                      Branches: [
                        { StartAt: 'Leaf', States: { Leaf: { Type: 'Task', Resource: LAMBDA, End: true } } },
                        { StartAt: 'M2', States: { M2: { Type: 'Map', Iterator: { StartAt: 'X', States: { X: { Type: 'Pass', End: true } } }, End: true } } },
                      ],
                      End: true,
                    },
                  },
                },
                End: true,
              },
            },
          },
          { StartAt: 'Other', States: { Other: { Type: 'Succeed' } } },
          { StartAt: 'Empty', States: {} },
        ],
        Catch: [{ ErrorEquals: ['States.ALL'], Next: 'Oops' }],
        Next: 'Done',
      },
      Oops: { Type: 'Fail', Error: 'Boom', Cause: 'it "broke" [badly]' },
      Done: { Type: 'Succeed' },
    },
  }),
  jsonata: j({
    QueryLanguage: 'JSONata',
    Comment: 'JSONata machine',
    StartAt: 'Check',
    States: {
      Check: {
        Type: 'Choice',
        Choices: [
          { Condition: '{% $states.input.total > 100 and $states.input.tier = "gold" %}', Next: 'Big' },
          { Condition: "{% $contains($states.input.name, /[a-z]+/) %}", Next: 'Small' },
        ],
        Default: 'Small',
      },
      Big: { Type: 'Task', Resource: LAMBDA, Arguments: { FunctionName: '{% $states.input.fn %}', Payload: '{% $states.input %}' }, Output: '{% $states.result.Payload %}', Next: 'Small' },
      Small: { Type: 'Pass', Output: { x: '{% 1 + 1 %}' }, Assign: { y: 1 }, End: true },
    },
  }),
  distributedMap: j({
    StartAt: 'Process',
    States: {
      Process: {
        Type: 'Map',
        Label: 'Process',
        MaxConcurrency: 1000,
        ToleratedFailurePercentage: 5,
        ItemReader: { Resource: 'arn:aws:states:::s3:getObject', ReaderConfig: { InputType: 'CSV', CSVHeaderLocation: 'FIRST_ROW' }, Parameters: { Bucket: 'b', Key: 'k.csv' } },
        ItemBatcher: { MaxItemsPerBatch: 100 },
        ResultWriter: { Resource: 'arn:aws:states:::s3:putObject', Parameters: { Bucket: 'out', Prefix: 'res' } },
        ItemProcessor: {
          ProcessorConfig: { Mode: 'DISTRIBUTED', ExecutionType: 'EXPRESS' },
          StartAt: 'Handle',
          States: { Handle: { Type: 'Task', Resource: LAMBDA, Parameters: { 'FunctionName': 'arn:aws:lambda:us-east-1:123:function:handle:$LATEST', 'Payload.$': '$' }, End: true } },
        },
        End: true,
      },
    },
  }),
  definitionSubstitutions: `AWSTemplateFormatVersion: '2010-09-09'
Transform: AWS::Serverless-2016-10-31
Resources:
  Machine:
    Type: AWS::Serverless::StateMachine
    Properties:
      DefinitionSubstitutions:
        ChargeFunctionArn: !GetAtt ChargeFunction.Arn
        TableName: !Ref Table
      Definition:
        StartAt: Charge
        States:
          Charge:
            Type: Task
            Resource: \${ChargeFunctionArn}
            Next: Save
          Save:
            Type: Task
            Resource: arn:aws:states:::dynamodb:putItem
            Parameters:
              TableName: \${TableName}
            End: true
`,
  twoMachines: j({
    Resources: {
      First: { Type: 'AWS::StepFunctions::StateMachine', Properties: { StateMachineName: 'first', Definition: { StartAt: 'A', States: { A: { Type: 'Pass', Next: 'B' }, B: { Type: 'Succeed' } } } } },
      Second: {
        Type: 'AWS::StepFunctions::StateMachine',
        Properties: { DefinitionString: { 'Fn::Sub': j({ StartAt: 'A', States: { A: { Type: 'Task', Resource: '${Fn}', Next: 'B' }, B: { Type: 'Fail' } } }) } },
      },
      Third: { Type: 'AWS::StepFunctions::StateMachine', Properties: { DefinitionString: 'not json' } },
      Fourth: { Type: 'AWS::StepFunctions::StateMachine', Properties: { DefinitionString: { 'Fn::GetAtt': ['x', 'y'] } } },
      Fifth: { Type: 'AWS::StepFunctions::StateMachine' },
    },
  }),
  yamlTabs: 'StartAt: A\nStates:\n\tA:\n\t\tType: Succeed\n',
  yamlAnchors: `StartAt: A
States:
  A: &task
    Type: Task
    Resource: arn:aws:states:::lambda:invoke
    Retry: &retry
      - ErrorEquals: [States.ALL]
        MaxAttempts: 4
    Next: B
  B:
    <<: *task
    Next: C
  C:
    Type: Pass
    Retry: *retry
    End: true
`,
  yamlCycleAlias: `StartAt: A
States: &s
  A:
    Type: Parallel
    Branches:
      - StartAt: A
        States: *s
    End: true
`,
  yamlGarbage: 'key: [unclosed\n  - : :\n',
  sameSlug: j({ StartAt: 'Do It', States: { 'Do It': { Type: 'Pass', Next: 'do-it' }, 'do-it': { Type: 'Pass', Next: 'DO_IT' }, DO_IT: { Type: 'Pass', Next: '_start' }, _start: { Type: 'Pass', Next: 'end' }, end: { Type: 'Pass', Next: '[*]' }, '[*]': { Type: 'Succeed' } } }),
  oddNames: j({
    StartAt: 'Größe prüfen',
    States: {
      'Größe prüfen': { Type: 'Pass', Next: '名前' },
      名前: { Type: 'Pass', Next: '"Quoted" [x] # y // z' },
      '"Quoted" [x] # y // z': { Type: 'Pass', Next: '123' },
      '123': { Type: 'Pass', Next: '   ' },
      '   ': { Type: 'Pass', Next: 'group' },
      group: { Type: 'Pass', Next: 'kind' },
      kind: { Type: 'Succeed' },
    },
  }),
  catchToNowhere: j({ StartAt: 'A', States: { A: { Type: 'Task', Resource: LAMBDA, Catch: [{ ErrorEquals: ['X', 'Y'], Next: 'Ghost' }, { Next: 'B' }, 'bad'], Retry: 'nope', End: true }, B: { Type: 'Succeed' } } }),
  waitVariants: j({ StartAt: 'W', States: { W: { Type: 'Wait', TimestampPath: '$.t', Next: 'W2' }, W2: { Type: 'Wait', Seconds: '{% $x %}', Next: 'W3' }, W3: { Type: 'Wait', End: true } } }),
  describeOutput: j({ name: 'my-machine', definition: 'not json either', roleArn: 'x' }),
};

describe('Step Functions import: bad and tricky input', () => {
  for (const [name, input] of Object.entries(SFN_INPUTS))
    it(`${name}: never throws, output (if any) parses with zero errors`, () => {
      let r!: ReturnType<typeof importStepFunctions>;
      expect(() => (r = importStepFunctions(input))).not.toThrow();
      // A self-referencing YAML alias is absurd input: a caught stack overflow (a warning) is acceptable there.
      if (name !== 'yamlCycleAlias') noCrash(r, input);
      if (r.source) parsesClean(r.source, 'state');
      else expect(r.warnings.length, `${name}: empty output with no warning`).toBeGreaterThan(0);
    });

  it('malformed JSON and empty States say why', () => {
    expect(importStepFunctions(SFN_INPUTS.malformedJson).warnings[0]).toMatch(/JSON/);
    expect(importStepFunctions(SFN_INPUTS.statesMissing).warnings.join(' ')).toMatch(/No Step Functions state machine/);
    const empty = importStepFunctions(SFN_INPUTS.statesEmpty);
    expect(empty.warnings.join(' ')).toMatch(/no states/);
  });

  it('Next pointing nowhere and StartAt pointing nowhere warn', () => {
    expect(importStepFunctions(SFN_INPUTS.nextNowhere).warnings.join(' ')).toMatch(/Ghost/);
    expect(importStepFunctions(SFN_INPUTS.startAtMissing).warnings.join(' ')).toMatch(/Nope/);
  });

  it('a Choice looping back keeps both lines and readable guards', () => {
    const d = parsesClean(importStepFunctions(SFN_INPUTS.choiceLoop).source, 'state');
    const choice = d.nodes.find((n) => n.shape === 'choice')!;
    expect(choice.label).toBe('Done?');
    const out = d.edges.filter((e) => e.from === choice.id);
    expect(out.length).toBeGreaterThanOrEqual(4);
    expect(out.some((e) => e.label?.includes('a \\"quoted\\" [bracket] # hash, comma') || e.label?.includes('a "quoted" [bracket] # hash, comma'))).toBe(true);
    expect(out.some((e) => e.label === 'default')).toBe(true);
    const poll = d.nodes.find((n) => n.label === 'Poll')!;
    expect(d.edges.some((e) => e.from === choice.id && e.to === poll.id)).toBe(true);
  });

  it('deeply nested Parallel in Map in Parallel nests groups and finishes', () => {
    const d = parsesClean(importStepFunctions(SFN_INPUTS.deeplyNested).source, 'state');
    const depth = (id: string | null): number => (id ? 1 + depth(d.groups.find((g) => g.id === id)?.parent ?? null) : 0);
    const leaf = d.nodes.find((n) => n.label === 'Leaf')!;
    expect(depth(leaf.parent)).toBeGreaterThanOrEqual(4);
    const x = d.nodes.find((n) => n.label === 'X')!;
    expect(depth(x.parent)).toBeGreaterThanOrEqual(5);
    expect(d.edges.some((e) => e.style === 'dashed' && d.nodes.find((n) => n.id === e.to)?.label === 'Oops')).toBe(true);
  });

  it('JSONata conditions become guard labels', () => {
    const r = importStepFunctions(SFN_INPUTS.jsonata);
    const d = parsesClean(r.source, 'state');
    expect(d.title).toBe('JSONata machine');
    const labels = d.edges.map((e) => e.label ?? '');
    expect(labels.some((l) => l.includes('$states.input.total > 100'))).toBe(true);
    expect(labels).toContain('default');
  });

  it('Distributed Map holds its processor', () => {
    const d = parsesClean(importStepFunctions(SFN_INPUTS.distributedMap).source, 'state');
    const handle = d.nodes.find((n) => n.label === 'Handle')!;
    expect(handle.parent).toBeTruthy();
    expect(handle.icon).toBe('aws:lambda');
  });

  it('DefinitionSubstitutions: a ${…Arn} resource is read as a Lambda', () => {
    const d = parsesClean(importStepFunctions(SFN_INPUTS.definitionSubstitutions).source, 'state');
    const charge = d.nodes.find((n) => n.label === 'Charge')!;
    expect(charge.icon).toBe('aws:lambda');
    expect(charge.sublabel).toMatch(/ChargeFunction/);
  });

  it('a template with two machines draws both and skips the broken ones with warnings', () => {
    const r = importStepFunctions(SFN_INPUTS.twoMachines);
    const d = parsesClean(r.source, 'state');
    expect(d.nodes.filter((n) => n.label === 'A')).toHaveLength(2);
    expect(r.warnings.join('\n')).toMatch(/Third/);
    expect(r.warnings.join('\n')).toMatch(/Fourth/);
    expect(r.warnings.join('\n')).toMatch(/Fifth/);
  });

  it('YAML anchors and merge keys are resolved', () => {
    const d = parsesClean(importStepFunctions(SFN_INPUTS.yamlAnchors).source, 'state');
    const b = d.nodes.find((n) => n.label === 'B')!;
    expect(b).toBeDefined();
    expect(d.edges.some((e) => e.from === b.id && d.nodes.find((n) => n.id === e.to)?.label === 'C')).toBe(true);
  });

  it('names that collide or look like syntax stay distinct and keep their labels', () => {
    const d = parsesClean(importStepFunctions(SFN_INPUTS.sameSlug).source, 'state');
    for (const l of ['Do It', 'do-it', 'DO_IT', '_start', 'end', '[*]']) expect(d.nodes.filter((n) => n.label === l), l).toHaveLength(1);
    const o = parsesClean(importStepFunctions(SFN_INPUTS.oddNames).source, 'state');
    for (const l of ['Größe prüfen', '名前', '"Quoted" [x] # y // z', '123', 'group', 'kind']) expect(o.nodes.filter((n) => n.label === l), l).toHaveLength(1);
  });

  it('a 300-state machine imports and parses quickly', () => {
    const states: Record<string, unknown> = {};
    for (let i = 0; i < 300; i++) states[`S${i}`] = i % 10 === 5 ? { Type: 'Choice', Choices: [{ Variable: '$.x', NumericEquals: i, Next: `S${(i * 7) % 300}` }], Default: `S${i + 1}` } : i === 299 ? { Type: 'Succeed' } : { Type: 'Task', Resource: LAMBDA, Next: `S${i + 1}` };
    const t0 = performance.now();
    const r = importStepFunctions(j({ StartAt: 'S0', States: states }));
    const d = parsesClean(r.source, 'state');
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(d.nodes.filter((n) => n.shape !== 'start' && n.shape !== 'final')).toHaveLength(300);
  });
});
