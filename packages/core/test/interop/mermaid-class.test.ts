import { describe, expect, it } from 'vitest';
import { exportMermaid, importMermaid, parse } from '../../src/index.js';
import { exportMermaidClass, importMermaidClass, mermaidMember } from '../../src/interop/mermaid-class.js';
import type { Diagram } from '../../src/index.js';

/** Parse importer output and require no error diagnostics. */
function clean(source: string): Diagram {
  const { diagram } = parse(source);
  expect(diagram.diagnostics.filter((d) => d.severity === 'error'), source).toEqual([]);
  expect(diagram.kind).toBe('class');
  return diagram;
}

const edge = (d: Diagram, from: string, to: string) => d.edges.find((e) => e.from === from && e.to === to);
const node = (d: Diagram, id: string) => d.nodes.find((n) => n.id === id)!;

// The example from Mermaid's class diagram docs.
const ANIMALS = `---
title: Animal example
---
classDiagram
    note "From Duck till Zebra"
    Animal <|-- Duck
    note for Duck "can fly\\ncan swim\\ncan dive\\ncan help in debugging"
    Animal <|-- Fish
    Animal <|-- Zebra
    Animal : +int age
    Animal : +String gender
    Animal: +isMammal()
    Animal: +mate()
    class Duck{
        +String beakColor
        +swim()
        +quack()
    }
    class Fish{
        -int sizeInFeet
        -canEat()
    }
    class Zebra{
        +bool is_wild
        +run()
    }
`;

const BANK = `classDiagram
    class BankAccount
    BankAccount : +String owner
    BankAccount : +Bigdecimal balance
    BankAccount : +deposit(amount) bool
    BankAccount : +withdrawal(amount)$ int
    BankAccount : +someAbstractMethod()*
    BankAccount : -List~int~ position
`;

describe('Mermaid classDiagram import', () => {
  it('imports the Animal example: inheritance, members, notes, title', () => {
    const r = importMermaid(ANIMALS);
    const d = clean(r.source);
    expect(d.title).toBe('Animal example');
    expect(edge(d, 'Duck', 'Animal')?.rel).toBe('extends');
    expect(edge(d, 'Duck', 'Animal')?.arrowEnd).toBe('triangle');
    expect(edge(d, 'Fish', 'Animal')?.rel).toBe('extends');
    expect(node(d, 'Animal').rows!.map((r) => r.name)).toEqual(['age', 'gender', 'isMammal', 'mate']);
    expect(node(d, 'Animal').rows![0]).toMatchObject({ name: 'age', type: 'int', visibility: '+' });
    expect(node(d, 'Animal').rows![2]).toMatchObject({ name: 'isMammal', params: '', visibility: '+' });
    expect(node(d, 'Fish').rows![0]).toMatchObject({ name: 'sizeInFeet', type: 'int', visibility: '-' });
    const notes = d.nodes.filter((n) => n.shape === 'note');
    expect(notes).toHaveLength(2);
    const duckNote = notes.find((n) => n.label.includes('can fly'))!;
    expect(duckNote.label).toBe('can fly\ncan swim\ncan dive\ncan help in debugging');
    expect(d.edges.some((e) => e.from === duckNote.id && e.to === 'Duck' && e.style === 'dashed')).toBe(true);
  });

  it('reads members: type-first fields, return types, static and abstract markers, generics', () => {
    const d = clean(importMermaid(BANK).source);
    const rows = node(d, 'BankAccount').rows!;
    expect(rows).toHaveLength(6);
    expect(rows[0]).toMatchObject({ name: 'owner', type: 'String', visibility: '+' });
    expect(rows[2]).toMatchObject({ name: 'deposit', params: 'amount', type: 'bool' });
    expect(rows[3]).toMatchObject({ name: 'withdrawal', params: 'amount', type: 'int', static: true });
    expect(rows[4]).toMatchObject({ name: 'someAbstractMethod', params: '', abstract: true });
    expect(rows[5]).toMatchObject({ name: 'position', type: 'List<int>', visibility: '-' });
  });

  it('mermaidMember handles the notations', () => {
    expect(mermaidMember('+getMessages() List~List~string~~')).toMatchObject({ name: 'getMessages', params: '', type: 'List<List<string>>' });
    expect(mermaidMember('someField$')).toMatchObject({ name: 'someField', static: true });
    expect(mermaidMember('+name: string')).toMatchObject({ name: 'name', type: 'string', visibility: '+' });
    expect(mermaidMember('~int pkg')).toMatchObject({ name: 'pkg', type: 'int', visibility: '~' });
    expect(mermaidMember('#setMap(Map~K, V~ m)$ void')).toMatchObject({ name: 'setMap', params: 'Map<K, V> m', type: 'void', static: true, visibility: '#' });
    expect(mermaidMember('RED')).toEqual({ name: 'RED' });
    expect(mermaidMember('')).toBeUndefined();
  });

  it('reads generics, annotations (in bodies and on their own line), labels', () => {
    const src = `classDiagram
  class Square~Shape~{
    int id
    List~int~ position
    setPoints(List~int~ points)
    getPoints() List~int~
  }
  class Shape {
    <<interface>>
    noOfVertices
    draw()
  }
  <<enumeration>> Color
  class Color {
    RED
    GREEN
  }
  class Base
  <<abstract>> Base
  class Repo
  <<Service>> Repo
  class Animal["Animal with a label"]
  Square ..|> Shape
`;
    const d = clean(importMermaidClass(src).source);
    expect(node(d, 'Square').label).toBe('Square<Shape>');
    expect(node(d, 'Square').rows![3]).toMatchObject({ name: 'getPoints', type: 'List<int>' });
    expect(node(d, 'Shape').stereotype).toBe('interface');
    expect(node(d, 'Color').stereotype).toBe('enum');
    expect(node(d, 'Color').rows!.map((r) => r.name)).toEqual(['RED', 'GREEN']);
    expect(node(d, 'Base').stereotype).toBe('abstract');
    expect(node(d, 'Repo').stereotype).toBe('Service');
    expect(node(d, 'Animal').label).toBe('Animal with a label');
    expect(edge(d, 'Square', 'Shape')).toMatchObject({ rel: 'implements', style: 'dashed', arrowEnd: 'triangle' });
  });

  it('maps every relation, both ways, with cardinalities and labels', () => {
    const src = `classDiagram
classA <|-- classB
classC *-- classD
classE o-- classF
classG <-- classH
classI -- classJ
classK <.. classL
classM <|.. classN
classO .. classP
Customer "1" --> "*" Ticket : buys
Student "1" --o "1..*" Course : attends
Galaxy --* "many" Star
X --|> Y
Z ..> W : uses
`;
    const r = importMermaidClass(src);
    expect(r.warnings).toEqual([]);
    const d = clean(r.source);
    expect(edge(d, 'classB', 'classA')?.rel).toBe('extends');
    expect(edge(d, 'classC', 'classD')).toMatchObject({ rel: 'composes', arrowStart: 'diamond' });
    expect(edge(d, 'classE', 'classF')).toMatchObject({ rel: 'aggregates', arrowStart: 'hollow-diamond' });
    expect(edge(d, 'classH', 'classG')).toMatchObject({ arrowEnd: 'open', style: 'solid' });
    expect(edge(d, 'classI', 'classJ')).toMatchObject({ arrowStart: 'none', arrowEnd: 'none', style: 'solid' });
    expect(edge(d, 'classL', 'classK')).toMatchObject({ rel: 'depends', style: 'dashed', arrowEnd: 'open' });
    expect(edge(d, 'classN', 'classM')?.rel).toBe('implements');
    expect(edge(d, 'classO', 'classP')).toMatchObject({ style: 'dashed', arrowEnd: 'none' });
    expect(edge(d, 'Customer', 'Ticket')).toMatchObject({ fromLabel: '1', toLabel: '*', label: 'buys' });
    // `--o` puts the diamond at Course: Course aggregates Student.
    expect(edge(d, 'Course', 'Student')).toMatchObject({ rel: 'aggregates', fromLabel: '1..*', toLabel: '1', label: 'attends' });
    expect(edge(d, 'Star', 'Galaxy')).toMatchObject({ rel: 'composes', fromLabel: 'many' });
    expect(edge(d, 'X', 'Y')?.rel).toBe('extends');
    expect(edge(d, 'Z', 'W')).toMatchObject({ rel: 'depends', label: 'uses' });
  });

  it('keeps two-headed relations as they are', () => {
    const d = clean(importMermaidClass('classDiagram\n  A <|--|> B\n  C *--o D').source);
    expect(edge(d, 'A', 'B')).toMatchObject({ arrowStart: 'triangle', arrowEnd: 'triangle' });
    expect(edge(d, 'C', 'D')).toMatchObject({ arrowStart: 'diamond', arrowEnd: 'hollow-diamond' });
  });

  it('turns namespaces into groups and reads direction', () => {
    const src = `classDiagram
direction RL
namespace BaseShapes {
    class Triangle
    class Rectangle {
      double width
      double height
    }
}
Triangle --|> Shape
`;
    const d = clean(importMermaidClass(src).source);
    expect(d.direction).toBe('left');
    expect(d.groups.map((g) => g.id)).toEqual(['BaseShapes']);
    expect(node(d, 'Triangle').parent).toBe('BaseShapes');
    expect(node(d, 'Rectangle').parent).toBe('BaseShapes');
    expect(node(d, 'Shape').parent).toBeNull();
  });

  it('warns about lines it skips and never throws', () => {
    const r = importMermaidClass(`classDiagram
  class A
  style A fill:#f9f
  classDef foo fill:#f00
  click A call cb()
  this is nonsense !!!
  class B {
`);
    expect(r.warnings.some((w) => /styling/.test(w))).toBe(true);
    expect(r.warnings.some((w) => /nonsense/.test(w))).toBe(true);
    expect(r.warnings.some((w) => /never closed/.test(w))).toBe(true);
    clean(r.source);
    expect(importMermaidClass('flowchart LR').warnings[0]).toMatch(/Not a Mermaid class diagram/);
  });

  it('imports an empty class diagram and an empty class', () => {
    const d = clean(importMermaidClass('classDiagram\n  class Empty {\n  }\n').source);
    expect(node(d, 'Empty').rows).toEqual([]);
    expect(importMermaidClass('classDiagram').source).toBe('kind class\n');
  });
});

const MODEL = `kind class
title "Payments"
direction right
Shape [abstract] {
  +area(): number
  #name: string
  +static count: int
}
Circle {
  -radius: number
  +area(): number
}
Drawable [interface] { +draw(ctx: Canvas): void }
Color [enum] { RED; GREEN; BLUE }
Repo: Repo<T> [interface] {
  +find(id: string): T
  +static create(): Repo<T>
}
Order [stereotype: entity] {
  +total: Money
}
group billing "billing" {
  Invoice { -total: Money }
}
Canvas
memo: "Shapes are immutable" [shape: note]
memo .. Shape
Circle -> Shape [rel: extends]
Circle -> Drawable [rel: implements]
Canvas -> Shape: draws [rel: aggregates, from: "1", to: "0..*"]
Order -> Invoice [rel: composes, from: "1", to: "1..*"]
Invoice -> Repo [rel: depends]
Order -> Color
`;

describe('Mermaid classDiagram export', () => {
  const d = parse(MODEL).diagram;
  const text = exportMermaid(d);

  it('writes a classDiagram with members, stereotypes, generics, namespaces, relations and notes', () => {
    expect(d.diagnostics).toEqual([]);
    expect(text).toMatch(/^---\ntitle: "Payments"\n---\nclassDiagram\n {2}direction LR\n/);
    expect(text).toContain('class Shape {\n    <<abstract>>\n    +area() number\n    #string name\n    +int count$\n  }');
    expect(text).toContain('class Repo~T~ {');
    expect(text).toContain('+create()$ Repo~T~');
    expect(text).toContain('<<enumeration>>');
    expect(text).toContain('<<entity>>');
    expect(text).toContain('namespace billing {');
    expect(text).toContain('Circle --|> Shape');
    expect(text).toContain('Circle ..|> Drawable');
    expect(text).toContain('Canvas "1" o-- "0..*" Shape : draws');
    expect(text).toContain('Order "1" *-- "1..*" Invoice');
    expect(text).toContain('Invoice ..> Repo');
    expect(text).toContain('Order --> Color');
    expect(text).toContain('note for Shape "Shapes are immutable"');
    expect(exportMermaidClass(d)).toBe(text);
  });

  it('round-trips through import', () => {
    const back = clean(importMermaid(text).source);
    expect(back.title).toBe('Payments');
    expect(back.direction).toBe('right');
    const ids = (x: Diagram) => x.nodes.filter((n) => n.shape !== 'note').map((n) => n.id).sort();
    expect(ids(back)).toEqual(ids(d));
    for (const n of d.nodes.filter((x) => x.shape === 'class')) {
      const m = node(back, n.id);
      expect(m.stereotype, n.id).toBe(n.stereotype);
      expect(m.label, n.id).toBe(n.label);
      const strip = (rows: typeof n.rows) => rows!.map(({ line: _l, note: _n, ...r }) => r);
      expect(strip(m.rows), n.id).toEqual(strip(n.rows));
    }
    for (const e of d.edges.filter((x) => node(d, x.from).shape !== 'note')) {
      const f = edge(back, e.from, e.to)!;
      expect(f, e.id).toBeDefined();
      expect([f.rel ?? 'associates', f.arrowStart, f.arrowEnd, f.style, f.fromLabel, f.toLabel, f.label], e.id).toEqual([e.rel ?? 'associates', e.arrowStart, e.arrowEnd, e.style, e.fromLabel, e.toLabel, e.label]);
    }
    expect(node(back, 'Invoice').parent).toBe('billing');
    expect(back.nodes.find((n) => n.shape === 'note')?.label).toBe('Shapes are immutable');
  });

  it('renames ids Mermaid would read as keywords', () => {
    const t = exportMermaidClass(parse('kind class\nnote_x\nclass_y\nend { +x: int }\nnamespace -> end').diagram);
    expect(t).toContain('class end_["end"] {');
    expect(t).toContain('namespace_ --> end_');
    const back = clean(importMermaid(t).source);
    expect(node(back, 'end').rows).toHaveLength(1);
    expect(back.edges.map((e) => e.id)).toEqual(['namespace->end']);
  });
});

describe('Mermaid classDiagram import: review fixes', () => {
  it('keeps a member with braces inside the class body', () => {
    const r = importMermaid('classDiagram\nclass A {\n  +data: {a: int}\n  +id: int\n}\nclass B { +x: int }');
    const d = parse(r.source).diagram;
    expect(d.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    expect(d.nodes.find((n) => n.id === 'A')!.rows!.map((x) => x.name)).toEqual(['data', 'id']);
    expect(d.nodes.find((n) => n.id === 'B')!.rows!.map((x) => x.name)).toEqual(['x']);
  });

  it('reads a class named title in a relation as a class, not the title', () => {
    const r = importMermaid('classDiagram\ntitle <|-- direction');
    const d = parse(r.source).diagram;
    expect(d.title).toBeUndefined();
    expect(d.edges).toHaveLength(1);
  });
});
