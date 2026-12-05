import { describe, expect, it } from 'vitest';
import { exportMermaid, importMermaid, parse } from '../../src/index.js';
import { exportMermaidState, importMermaidState } from '../../src/interop/mermaid-state.js';
import type { Diagram } from '../../src/index.js';

function clean(source: string): Diagram {
  const { diagram } = parse(source);
  expect(diagram.diagnostics.filter((d) => d.severity === 'error'), source).toEqual([]);
  expect(diagram.kind).toBe('state');
  return diagram;
}

const node = (d: Diagram, id: string) => d.nodes.find((n) => n.id === id);
const edge = (d: Diagram, from: string, to: string) => d.edges.find((e) => e.from === from && e.to === to);

const BASIC = `---
title: Simple sample
---
stateDiagram-v2
    [*] --> Still
    Still --> [*]

    Still --> Moving
    Moving --> Still
    Moving --> Crash
    Crash --> [*]
`;

const COMPOSITE = `stateDiagram-v2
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
        }
    }
`;

describe('Mermaid stateDiagram import', () => {
  it('imports the basic example: [*] start and final, transitions, title', () => {
    const r = importMermaid(BASIC);
    expect(r.warnings).toEqual([]);
    const d = clean(r.source);
    expect(d.title).toBe('Simple sample');
    expect(edge(d, '_start', 'Still')).toBeDefined();
    expect(edge(d, 'Still', '_end')).toBeDefined();
    expect(edge(d, 'Crash', '_end')).toBeDefined();
    expect(edge(d, 'Moving', 'Still')).toBeDefined();
    expect(node(d, '_start')?.shape).toBe('start');
    expect(node(d, '_end')?.shape).toBe('final');
  });

  it('reads stateDiagram (v1) and labels from descriptions and "as"', () => {
    const d = clean(
      importMermaid(`stateDiagram
    state "This is a state description" as s2
    s1 : This is another description
    s1 --> s2: A transition
    s2 --> s3 : with: colons in it
`).source,
    );
    expect(node(d, 's2')?.label).toBe('This is a state description');
    expect(node(d, 's1')?.label).toBe('This is another description');
    expect(edge(d, 's1', 's2')?.label).toBe('A transition');
    expect(edge(d, 's2', 's3')?.label).toBe('with: colons in it');
  });

  it('turns composite states into groups, each with its own [*]', () => {
    const d = clean(importMermaidState(COMPOSITE).source);
    expect(d.groups.map((g) => [g.id, g.parent])).toEqual([
      ['First', null],
      ['Second', 'First'],
      ['Third', 'Second'],
    ]);
    expect(edge(d, '_start', 'First')).toBeDefined();
    expect(edge(d, 'First._start', 'Second')).toBeDefined();
    // Ids are unique regardless of case: the states "second" and "third" keep their names as labels.
    expect(edge(d, 'Second._start', 'second_2')).toBeDefined();
    expect(edge(d, 'Third._start', 'third_2')).toBeDefined();
    expect(edge(d, 'third_2', 'Third._end')).toBeDefined();
    expect(edge(d, 'second_2', 'Third')).toBeDefined();
    expect(node(d, 'second_2')).toMatchObject({ parent: 'Second', label: 'second' });
    expect(node(d, 'third_2')?.parent).toBe('Third');
  });

  it('reads choice, fork and join', () => {
    const d = clean(
      importMermaidState(`stateDiagram-v2
    state if_state <<choice>>
    [*] --> IsPositive
    IsPositive --> if_state
    if_state --> False: if n < 0
    if_state --> True : if n >= 0
    state fork_state <<fork>>
      [*] --> fork_state
      fork_state --> State2
      fork_state --> State3
      state join_state <<join>>
      State2 --> join_state
      State3 --> join_state
      join_state --> State4
      State4 --> [*]
`).source,
    );
    expect(node(d, 'if_state')?.shape).toBe('choice');
    expect(node(d, 'fork_state')?.shape).toBe('bar');
    expect(node(d, 'join_state')?.shape).toBe('bar');
    expect(edge(d, 'if_state', 'False')?.label).toBe('if n < 0');
  });

  it('turns -- concurrency into region groups', () => {
    const d = clean(
      importMermaidState(`stateDiagram-v2
    [*] --> Active

    state Active {
        [*] --> NumLockOff
        NumLockOff --> NumLockOn : EvNumLockPressed
        NumLockOn --> NumLockOff : EvNumLockPressed
        --
        [*] --> CapsLockOff
        CapsLockOff --> CapsLockOn : EvCapsLockPressed
        CapsLockOn --> CapsLockOff : EvCapsLockPressed
        --
        [*] --> ScrollLockOff
        ScrollLockOff --> ScrollLockOn : EvScrollLockPressed
        ScrollLockOn --> ScrollLockOff : EvScrollLockPressed
    }
`).source,
    );
    expect(d.groups.map((g) => [g.id, g.parent])).toEqual([
      ['Active', null],
      ['Active_r1', 'Active'],
      ['Active_r2', 'Active'],
      ['Active_r3', 'Active'],
    ]);
    expect(node(d, 'NumLockOff')?.parent).toBe('Active_r1');
    expect(node(d, 'CapsLockOn')?.parent).toBe('Active_r2');
    expect(edge(d, 'Active_r1._start', 'NumLockOff')).toBeDefined();
    expect(edge(d, 'Active_r3._start', 'ScrollLockOff')).toBeDefined();
    expect(edge(d, '_start', 'Active')).toBeDefined();
  });

  it('turns notes (one-line and multi-line) into note nodes on a dotted line', () => {
    const d = clean(
      importMermaidState(`stateDiagram-v2
    State1: The state with a note
    note right of State1
        Important information! You can write
        notes.
    end note
    State1 --> State2
    note left of State2 : This is the note to the left.
`).source,
    );
    const notes = d.nodes.filter((n) => n.shape === 'note');
    expect(notes.map((n) => n.label)).toEqual(['Important information! You can write\nnotes.', 'This is the note to the left.']);
    expect(d.edges.filter((e) => e.style === 'dashed').map((e) => e.to).sort()).toEqual(['State1', 'State2']);
  });

  it('reads direction, skips styling with one warning, warns on unreadable lines', () => {
    const r = importMermaidState(`stateDiagram-v2
    direction LR
    classDef badBadEvent fill:#f00,color:white
    class Crash badBadEvent
    [*] --> Still
    Still --> Crash:::badBadEvent
    ??? what
`);
    expect(r.warnings.filter((w) => /styling/.test(w))).toHaveLength(1);
    expect(r.warnings.some((w) => /what/.test(w))).toBe(true);
    const d = clean(r.source);
    expect(d.direction).toBe('right');
    expect(edge(d, 'Still', 'Crash')).toBeDefined();
    expect(importMermaidState('graph TD').warnings[0]).toMatch(/Not a Mermaid state diagram/);
  });

  it('turns extra descriptions into activity lines', () => {
    const d = clean(importMermaidState('stateDiagram-v2\n  state "Fetching" as f\n  f : entry / start timer\n  f : exit / stop timer\n').source);
    expect(node(d, 'f')?.label).toBe('Fetching');
    expect(node(d, 'f')?.rows?.map((r) => r.name)).toEqual(['entry / start timer', 'exit / stop timer']);
  });
});

const ORDER = `kind state
title "Order lifecycle"
[*] -> pending
pending -> paid: pay [amount ok] / send receipt
pending -> cancelled: cancel
group fulfilment "Fulfilment" {
  [*] -> picking
  picking -> packed
  packed -> [*]
}
paid -> fulfilment
fulfilment -> shipped
check [choice]
shipped -> check: delivered
check -> done: [signed]
check -> returned: [refused]
split [fork]
merge [join]
done -> split
split -> archive
split -> invoice
archive -> merge
invoice -> merge
merge -> [*]
cancelled -> [*]
returned: Returned to sender { entry / refund }
memo: "pages on-call" [shape: note]
memo .. returned
group active "Active" {
  group active_a "" {
    [*] -> a1
  }
  group active_b "" {
    [*] -> b1
  }
}
`;

describe('Mermaid stateDiagram export', () => {
  const d = parse(ORDER).diagram;
  const text = exportMermaid(d);

  it('writes [*], composites, regions, choice/fork/join, notes and descriptions', () => {
    expect(d.diagnostics).toEqual([]);
    // kind state draws top down by default, as Mermaid does: no direction line.
    expect(text).toMatch(/^---\ntitle: "Order lifecycle"\n---\nstateDiagram-v2\n {2}state check <<choice>>\n/);
    expect(exportMermaidState(parse('kind state\ndirection right\na -> b').diagram)).toContain('  direction LR\n');
    expect(text).toContain('[*] --> pending');
    expect(text).toContain('pending --> paid : pay [amount ok] / send receipt');
    expect(text).toContain('state "Fulfilment" as fulfilment {\n    picking\n    packed\n    [*] --> picking');
    expect(text).toContain('packed --> [*]');
    expect(text).toContain('state check <<choice>>');
    expect(text).toContain('state split <<fork>>');
    expect(text).toContain('state merge <<join>>');
    expect(text).toContain('state "Returned to sender" as returned\n  returned : entry / refund');
    expect(text).toContain('note right of returned : pages on-call');
    expect(text).toContain('state "Active" as active {\n    a1\n    [*] --> a1\n    --\n    b1\n    [*] --> b1\n  }');
    expect(exportMermaidState(d)).toBe(text);
  });

  it('round-trips through import', () => {
    const back = clean(importMermaid(text).source);
    expect(back.title).toBe('Order lifecycle');
    const plain = (x: Diagram) =>
      x.nodes
        .filter((n) => n.shape !== 'note')
        .map((n) => `${n.id}:${n.shape}:${n.parent}:${n.label}`)
        .sort();
    // Regions come back with ids of their own; everything else as it was.
    const regionless = (s: string) => s.replace(/active_[ab]|active_r[12]/g, 'R');
    expect(plain(back).map(regionless)).toEqual(plain(d).map(regionless));
    const es = (x: Diagram) =>
      x.edges
        .filter((e) => !x.nodes.find((n) => n.id === e.from)?.shape.startsWith('note'))
        .map((e) => `${e.from}->${e.to}:${e.label ?? ''}`)
        .map(regionless)
        .sort();
    expect(es(back)).toEqual(es(d));
    expect(node(back, 'returned')?.rows?.map((r) => r.name)).toEqual(['entry / refund']);
    expect(back.nodes.find((n) => n.shape === 'note')?.label).toBe('pages on-call');
  });

  it('round-trips the Mermaid docs examples', () => {
    for (const src of [BASIC, COMPOSITE]) {
      const a = clean(importMermaid(src).source);
      const b = clean(importMermaid(exportMermaid(a)).source);
      expect(b.edges.map((e) => e.id).sort()).toEqual(a.edges.map((e) => e.id).sort());
      expect(b.nodes.map((n) => `${n.id}:${n.parent}`).sort()).toEqual(a.nodes.map((n) => `${n.id}:${n.parent}`).sort());
    }
  });
});

describe('Mermaid stateDiagram import: review fixes', () => {
  it('skips a choice flag on a composite with a warning instead of crashing', () => {
    const r = importMermaid('stateDiagram-v2\nstate Second {\n  [*] --> a\n}\nstate Second <<choice>>\n[*] --> Second');
    expect(r.source).toContain('group Second');
    expect(r.warnings.join('\n')).toMatch(/composite/);
    expect(parse(r.source).diagram.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
  });

  it('keeps a composite\'s name as its label when its id had to change', () => {
    const r = importMermaid('stateDiagram-v2\nsecond --> Second\nstate Second {\n  [*] --> x\n}');
    const d = parse(r.source).diagram;
    const g = d.groups.find((x) => x.id !== 'Second' && /second/i.test(x.id)) ?? d.groups[0];
    expect(g.label).toBe('Second');
  });

  it('reads a state named title as a state', () => {
    const d = parse(importMermaid('stateDiagram-v2\ntitle --> done').source).diagram;
    expect(d.title).toBeUndefined();
    expect(d.edges).toHaveLength(1);
  });
});
