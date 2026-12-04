import { describe, expect, it } from 'vitest';
import { exportMermaid, importMermaid, parse } from '../../src/index.js';
import type { Diagram } from '../../src/index.js';
import { exportMermaidSequence, importMermaidSequence } from '../../src/interop/mermaid-sequence.js';

/** Import through importMermaid (the dispatcher) and require source that parses without errors. */
function imp(text: string) {
  const r = importMermaid(text);
  const { diagram } = parse(r.source);
  const errors = diagram.diagnostics.filter((d) => d.severity === 'error');
  expect(errors, r.source).toEqual([]);
  expect(diagram.kind).toBe('sequence');
  return { ...r, diagram };
}

/** Import and require no parse diagnostics at all (warnings included). */
function impClean(text: string) {
  const r = imp(text);
  expect(r.diagram.diagnostics, r.source).toEqual([]);
  return r;
}

const dg = (source: string): Diagram => {
  const { diagram } = parse(source);
  expect(diagram.diagnostics, source).toEqual([]);
  return diagram;
};

/** What a sequence diagram says, independent of ids' spelling and line numbers. */
function summary(d: Diagram) {
  const edges = new Map(d.edges.map((e) => [e.id, e]));
  const label = (id: string) => d.nodes.find((n) => n.id === id)?.label ?? id;
  const flags = (a: Record<string, string>) => ['activate', 'deactivate', 'async', 'create', 'destroy'].filter((f) => a[f] !== undefined);
  return {
    participants: d.sequence!.participants.map((id) => {
      const n = d.nodes.find((x) => x.id === id)!;
      return { label: n.label, shape: n.shape, group: n.parent ? d.groups.find((g) => g.id === n.parent)!.label : null };
    }),
    steps: d.sequence!.steps.map((s) => {
      switch (s.type) {
        case 'message': {
          const e = edges.get(s.edge)!;
          return ['msg', label(e.from), label(e.to), e.label ?? '', e.style, e.arrowStart, e.arrowEnd, ...flags(e.attrs)].join(' | ');
        }
        case 'note': {
          const n = d.sequence!.notes.find((x) => x.id === s.note)!;
          return ['note', n.position, n.participants.map(label).join(','), n.text].join(' | ');
        }
        case 'frame': {
          const f = d.sequence!.frames.find((x) => x.id === s.frame)!;
          return ['frame', f.op, f.label ?? ''].join(' | ');
        }
        case 'branch': {
          const f = d.sequence!.frames.find((x) => x.id === s.frame)!;
          return ['branch', f.op, f.branches[s.index - 1].label ?? ''].join(' | ');
        }
        case 'end':
          return 'end';
        default:
          return `${s.type} ${label(s.participant)}`;
      }
    }),
    autonumber: d.sequence!.autonumber,
    title: d.title,
  };
}

describe('importMermaid: sequenceDiagram', () => {
  it('imports participants, actors, aliases and messages (exact source)', () => {
    const r = impClean(`sequenceDiagram
    participant A as Alice
    actor J as John
    participant B
    A->>J: Hello John, how are you?
    J-->>A: Great!
    A-)J: See you later!
    A->B: no head
    B-->A: no head, dashed
`);
    expect(r.source).toBe(`kind sequence

A: Alice
J: John [shape: person]
B

A -> J: Hello John, how are you?
J ..> A: Great!
A -> J: See you later! [async]
A -- B: no head
B .. A: no head, dashed
`);
    expect(r.warnings).toEqual([]);
    const [m1, m2, m3, m4, m5] = r.diagram.edges;
    expect([m1.style, m1.arrowEnd]).toEqual(['solid', 'arrow']);
    expect([m2.style, m2.arrowEnd]).toEqual(['dashed', 'open']);
    expect([m3.style, m3.arrowEnd]).toEqual(['solid', 'open']);
    expect([m4.style, m4.arrowEnd]).toEqual(['solid', 'none']);
    expect([m5.style, m5.arrowEnd]).toEqual(['dashed', 'none']);
  });

  it('imports frames, notes, activations, boxes, autonumber and title (exact source)', () => {
    const r = impClean(`---
title: Checkout
---
sequenceDiagram
  autonumber
  box Aqua Shop
    actor U as Shopper
    participant API
  end
  participant DB@{ "type": "database" } as Orders
  U->>+API: POST /checkout
  alt card ok
    API->>DB: insert
    loop 3 times
      DB-->>API: ack
    end
  else declined
    API-->>U: 402
  end
  Note over API,DB: one transaction
  Note left of U: waits
  API-->>-U: done
`);
    expect(r.source).toBe(`kind sequence
title "Checkout"
autonumber

group box1 "Shop" [color: cyan] {
  U: Shopper [shape: person]
  API
}
DB: Orders [shape: cylinder]

U -> API: POST /checkout [activate]
alt "card ok" {
  API -> DB: insert
  loop "3 times" {
    DB ..> API: ack
  }
} else "declined" {
  API ..> U: 402
}
note over API, DB: one transaction
note left of U: waits
API ..> U: done [deactivate]
`);
    expect(r.warnings).toEqual([]);
  });

  it('maps every arrow', () => {
    const r = imp(`sequenceDiagram
A->>B: sync
A-->>B: reply
A->B: line
A-->B: dashed line
A-xB: cross
A--xB: dashed cross
A-)B: async
A--)B: dashed async
A<<->>B: both
A<<-->>B: both dashed
`);
    const lines = r.source.trim().split('\n').slice(-10);
    expect(lines).toEqual([
      'A -> B: sync',
      'A ..> B: reply',
      'A -- B: line',
      'A .. B: dashed line',
      'A -> B: cross',
      'A ..> B: dashed cross',
      'A -> B: async [async]',
      'A ..> B: dashed async [async]',
      'A <-> B: both',
      'A <..> B: both dashed',
    ]);
    expect(r.warnings.filter((w) => /Cross arrowheads/.test(w))).toHaveLength(1);
    const both = r.diagram.edges[8];
    expect([both.arrowStart, both.arrowEnd]).toEqual(['arrow', 'arrow']);
  });

  it('reads spaces around arrows and activation markers', () => {
    const r = impClean(`sequenceDiagram
Alice ->>+ John: Did you want to go to the game tonight?
John -->>- Alice: Yeah! See you there.
`);
    expect(r.source).toContain('Alice -> John: Did you want to go to the game tonight? [activate]');
    expect(r.source).toContain('John ..> Alice: Yeah! See you there. [deactivate]');
  });

  it('declares implicit participants in first-mention order', () => {
    const r = impClean(`sequenceDiagram
participant C
B->>A: hi
A->>C: hi
Note over D: d
`);
    expect(r.diagram.sequence!.participants).toEqual(['C', 'B', 'A', 'D']);
    expect(r.source.split('\n\n')[1]).toBe('C\nB\nA\nD');
  });

  it('sanitizes ids that are not valid Diagrammar ids and keeps the original as the label', () => {
    const r = impClean(`sequenceDiagram
participant Web App
participant loop
participant 1st
Web App->>loop: a
loop->>1st: b
end-user->>Web App: c
`);
    const decls = r.source.split('\n\n')[1].split('\n');
    expect(decls).toEqual(['Web_App: Web App', 'loop_: loop', 'p1st: 1st', 'end-user']);
    expect(r.source).toContain('Web_App -> loop_: a');
    expect(r.source).toContain('loop_ -> p1st: b');
    expect(r.source).toContain('end-user -> Web_App: c');
  });

  it('reads participant types (@{ "type": … }) and their aliases', () => {
    const r = imp(`sequenceDiagram
participant Q@{ "type": "queue" }
participant DB@{ "type" : "database" } as Orders DB
participant X@{ "type": "actor", "alias": "Visitor" }
participant B@{ "type": "boundary" }
participant C@{ "type": "control" }
Q->>DB: x
`);
    const shapes = Object.fromEntries(r.diagram.nodes.map((n) => [n.id, [n.label, n.shape]]));
    expect(shapes).toEqual({ Q: ['Q', 'queue'], DB: ['Orders DB', 'cylinder'], X: ['Visitor', 'person'], B: ['B', 'rounded'], C: ['C', 'rounded'] });
    expect(r.warnings.filter((w) => /Participant type/.test(w))).toHaveLength(2);
    expect(r.warnings[0]).toMatch(/boundary.*line 5/);
  });

  it('imports activate / deactivate lines', () => {
    const r = impClean(`sequenceDiagram
Alice->>John: Hello John, how are you?
activate John
John-->>Alice: Great!
deactivate John
`);
    expect(r.diagram.sequence!.steps.map((s) => s.type)).toEqual(['message', 'activate', 'message', 'deactivate']);
  });

  it('imports every frame kind with its sections, nested and indented', () => {
    const r = impClean(`sequenceDiagram
par Alice to Bob
    Alice->>Bob: Go help John
and Alice to John
    Alice->>John: I want this done today
    par John to Charlie
        John->>Charlie: Can we do this today?
    and John to Diana
        John->>Diana: Can you help us today?
    end
end
critical Establish a connection to the DB
    Alice-->Bob: connect
option Network timeout
    Alice-->Alice: Log error
end
opt Extra
    Bob->>Alice: Thanks
end
break when it fails
    Bob->>Alice: failure
end
`);
    expect(r.source.split('\n\n')[2].trimEnd()).toBe(`par "Alice to Bob" {
  Alice -> Bob: Go help John
} and "Alice to John" {
  Alice -> John: I want this done today
  par "John to Charlie" {
    John -> Charlie: Can we do this today?
  } and "John to Diana" {
    John -> Diana: Can you help us today?
  }
}
critical "Establish a connection to the DB" {
  Alice .. Bob: connect
} option "Network timeout" {
  Alice .. Alice: Log error
}
opt "Extra" {
  Bob -> Alice: Thanks
}
break "when it fails" {
  Bob -> Alice: failure
}`);
    expect(r.diagram.sequence!.frames.map((f) => [f.op, f.parent, f.branches.length])).toEqual([
      ['par', null, 1],
      ['par', 'par1', 1],
      ['critical', null, 1],
      ['opt', null, 0],
      ['break', null, 0],
    ]);
  });

  it('drops rect but keeps its messages, with one warning', () => {
    const r = impClean(`sequenceDiagram
participant Alice
participant John
rect rgb(191, 223, 255)
note right of Alice: Alice calls John.
Alice->>+John: Hello John, how are you?
rect rgb(200, 150, 255)
Alice->>+John: John, can you hear me?
John-->>-Alice: Hi Alice, I can hear you!
end
John-->>-Alice: I feel great!
end
Alice->>John: bye
`);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toMatch(/rect/);
    expect(r.source).not.toMatch(/rect|^ +/m);
    expect(r.diagram.sequence!.steps).toHaveLength(6);
  });

  it('imports notes in every position, case-insensitively', () => {
    const r = impClean(`sequenceDiagram
participant A
participant B
Note right of A: right
note left of B: left
NOTE over A: one
Note over A,B: two
Note over A, B:wrap: wrapped
`);
    expect(r.diagram.sequence!.notes.map((n) => [n.position, n.participants.join(','), n.text])).toEqual([
      ['right of', 'A', 'right'],
      ['left of', 'B', 'left'],
      ['over', 'A', 'one'],
      ['over', 'A,B', 'two'],
      ['over', 'A,B', 'wrapped'],
    ]);
  });

  it('reads autonumber with a start, warns about steps and off', () => {
    let r = impClean(`sequenceDiagram
autonumber 10 5
A->>B: x
autonumber off
B->>A: y
`);
    expect(r.diagram.sequence!.autonumber).toBe(10);
    expect(r.source).toMatch(/^autonumber 10$/m);
    expect(r.warnings).toHaveLength(2);
    r = impClean('sequenceDiagram\nA->>B: x\nautonumber\n');
    expect(r.diagram.sequence!.autonumber).toBe(1);
  });

  it('imports boxes as groups: colors to the nearest palette name, labels, ids box1, box2…', () => {
    const r = impClean(`sequenceDiagram
box Purple Alice & John
participant A
participant J
end
box Another Group
participant B
participant C
end
box rgb(33,66,99)
participant D
end
box transparent Aqua
participant E
end
A->>J: Hello John, how are you?
B->>C: Hello Charley, how are you?
`);
    expect(r.diagram.groups.map((g) => [g.id, g.label, g.color])).toEqual([
      ['box1', 'Alice & John', 'purple'],
      ['box2', 'Another Group', undefined],
      ['box3', '', 'sky'],
      ['box4', 'Aqua', undefined],
    ]);
    expect(r.diagram.nodes.map((n) => [n.id, n.parent])).toEqual([
      ['A', 'box1'],
      ['J', 'box1'],
      ['B', 'box2'],
      ['C', 'box2'],
      ['D', 'box3'],
      ['E', 'box4'],
    ]);
  });

  it('avoids box ids taken by participants', () => {
    const r = impClean('sequenceDiagram\nbox Team\nparticipant box1\nend\nbox1->>box1: self\n');
    expect(r.diagram.groups[0].id).toBe('box1_');
  });

  it('turns create and destroy into [create] / [destroy] flags', () => {
    const r = imp(`sequenceDiagram
    Alice->>Bob: Hello Bob, how are you ?
    Bob->>Alice: Fine, thank you. And you?
    create participant Carl
    Alice->>Carl: Hi Carl!
    create actor D as Donald
    Carl->>D: Hi!
    destroy Carl
    Alice-xCarl: We are too many
    destroy Bob
    Bob->>Alice: I agree
`);
    expect(r.source).toContain('Alice -> Carl: Hi Carl! [create]');
    expect(r.source).toContain('Carl -> D: Hi! [create]');
    expect(r.source).toContain('Alice -> Carl: We are too many [destroy]');
    expect(r.source).toContain('Bob -> Alice: I agree\n');
    expect(r.source).toContain('D: Donald [shape: person]');
    expect(r.warnings.some((w) => /destroy Bob.*dropped/.test(w))).toBe(true);
    expect(r.warnings.some((w) => /Cross/.test(w))).toBe(true);
    expect(r.diagram.diagnostics).toEqual([]);
  });

  it('decodes <br>, entity codes and keeps ";" inside entities', () => {
    const r = impClean(`sequenceDiagram
participant A as First<br>Second
A->>B: I #9829; you #infin; times#59; really
B->>A: quote #quot;x#quot; and hash #35;1
A->>B: <b>List<String></b>
Note over A: line one<br/>line two
`);
    expect(r.diagram.nodes[0].label).toBe('First\nSecond');
    expect(r.diagram.edges[0].label).toBe('I ♥ you ∞ times; really');
    expect(r.diagram.edges[1].label).toBe('quote "x" and hash #1');
    expect(r.diagram.edges[2].label).toBe('List<String>');
    expect(r.diagram.sequence!.notes[0].text).toBe('line one\nline two');
    expect(r.source).toContain('A: "First\\nSecond"');
  });

  it('splits statements at ";" and drops "#" comments', () => {
    const r = impClean('sequenceDiagram\nparticipant A %% first\nA->>B: one; B->>A: two # a comment\nB->>A: 100%% sure\n');
    expect(r.diagram.edges.map((e) => e.label)).toEqual(['one', 'two', '100%% sure']);
    expect(r.diagram.nodes[0].label).toBe('A');
  });

  it('reads the title line and accessibility lines', () => {
    const r = impClean(`sequenceDiagram
title: Login flow
accTitle: Login
accDescr {
  multi
  line
}
A->>B: x
`);
    expect(r.diagram.title).toBe('Login flow');
    expect(r.warnings).toEqual([]);
  });

  it('skips link/links/properties/details with one warning, and unknown lines with their line number', () => {
    const r = impClean(`sequenceDiagram
participant Alice
link Alice: Dashboard @ https://dashboard.contoso.com/alice
links Alice: {"Dashboard": "https://x", "Wiki": "https://y"}
properties Alice: {"class": "internal"}
this is not mermaid
Alice->>Alice: self
`);
    expect(r.warnings).toHaveLength(2);
    expect(r.warnings[0]).toMatch(/link, links, properties, details/);
    expect(r.warnings[1]).toMatch(/line 6.*this is not mermaid/);
    expect(r.diagram.edges).toHaveLength(1);
  });

  it('survives unbalanced blocks', () => {
    let r = imp('sequenceDiagram\nalt x\nA->>B: y\nelse z\nA->>B: w\n');
    expect(r.source).toMatch(/\}\n$/);
    expect(r.warnings.some((w) => /missing its "end"/.test(w))).toBe(true);
    r = imp('sequenceDiagram\nA->>B: y\nend\nelse q\n');
    expect(r.warnings).toHaveLength(2);
  });

  it('never throws on junk', () => {
    for (const junk of ['sequenceDiagram', 'sequenceDiagram\n', 'sequenceDiagram\n->>\n:::\n@{', 'sequenceDiagram\nparticipant\nbox\nend\nend\nNote over : x\n', 'sequenceDiagram\nparticipant A@{ "type": \nA->>A']) {
      const r = importMermaidSequence(junk);
      const errors = parse(r.source).diagram.diagnostics.filter((d) => d.severity === 'error');
      expect(errors, r.source).toEqual([]);
    }
  });

  describe("the Mermaid docs' examples", () => {
    const docs: Record<string, string> = {
      basic: 'sequenceDiagram\n    Alice->>John: Hello John, how are you?\n    John-->>Alice: Great!\n    Alice-)John: See you later!\n',
      actors: 'sequenceDiagram\n    actor Alice\n    actor Bob\n    Alice->>Bob: Hi Bob\n    Bob->>Alice: Hi Alice\n',
      activations: `sequenceDiagram
    Alice->>+John: Hello John, how are you?
    Alice->>+John: John, can you hear me?
    John-->>-Alice: Hi Alice, I can hear you!
    John-->>-Alice: I feel great!
`,
      loop: `sequenceDiagram
    Alice->John: Hello John, how are you?
    loop Every minute
        John-->Alice: Great!
    end
`,
      alt: `sequenceDiagram
    Alice->>Bob: Hello Bob, how are you?
    alt is sick
        Bob->>Alice: Not so good :(
    else is well
        Bob->>Alice: Feeling fresh like a daisy
    end
    opt Extra response
        Bob->>Alice: Thanks for asking
    end
`,
      par: `sequenceDiagram
    par Alice to Bob
        Alice->>Bob: Hello guys!
    and Alice to John
        Alice->>John: Hello guys!
    end
    Bob-->>Alice: Hi Alice!
    John-->>Alice: Hi Alice!
`,
      critical: `sequenceDiagram
    critical Establish a connection to the DB
        Service-->DB: connect
    option Network timeout
        Service-->Service: Log error
    option Credentials rejected
        Service-->Service: Log different error
    end
`,
      break: `sequenceDiagram
    Consumer-->API: Book something
    API-->BookingService: Start booking process
    break when the booking process fails
        API-->Consumer: show failure
    end
    API-->BillingService: Start billing process
`,
      notes: 'sequenceDiagram\n    participant John\n    Note right of John: Text in note\n    Alice->John: Hello John, how are you?\n    Note over Alice,John: A typical interaction\n',
      autonumber: `sequenceDiagram
    autonumber
    Alice->>John: Hello John, how are you?
    loop HealthCheck
        John->>John: Fight against hypochondria
    end
    Note right of John: Rational thoughts!
    John-->>Alice: Great!
    John->>Bob: How about you?
    Bob-->>John: Jolly good!
`,
      boxes: `sequenceDiagram
    box Purple Alice & John
    participant A
    participant J
    end
    box Another Group
    participant B
    participant C
    end
    A->>J: Hello John, how are you?
    J->>A: Great!
    A->>B: Hello Bob, how is Charley?
    B->>C: Hello Charley, how are you?
`,
      big: `sequenceDiagram
    participant Alice
    participant John
    Alice->>John: Hello John, how are you?
    loop HealthCheck
        John->>John: Fight against hypochondria
    end
    Note right of John: Rational thoughts <br/>prevail!
    John-->>Alice: Great!
    John->>Bob: How about you?
    Bob-->>John: Jolly good!
`,
    };
    for (const [name, text] of Object.entries(docs))
      it(name, () => {
        const r = impClean(text);
        expect(r.warnings).toEqual([]);
        expect(r.diagram.edges.length).toBe(text.split('\n').filter((l) => /-(>|-|x|\))/.test(l) && l.includes(':') && !/^\s*(Note|par|and|alt|else|opt|loop|critical|option|break)\b/i.test(l)).length);
      });

    it('critical keeps all three sections', () => {
      const d = impClean(docs.critical).diagram;
      expect(d.sequence!.frames[0].branches.map((b) => b.label)).toEqual(['Network timeout', 'Credentials rejected']);
    });
    it('activations stack', () => {
      const d = impClean(docs.activations).diagram;
      expect(d.edges.map((e) => Object.keys(e.attrs))).toEqual([['activate'], ['activate'], ['deactivate'], ['deactivate']]);
    });
  });
});

const SAMPLE = `kind sequence
title "Checkout"
autonumber

user: Shopper [shape: person]
group aws "AWS" [color: blue] {
  api: API
  db: Orders [shape: cylinder]
  q: Jobs [shape: queue]
}
stripe: Stripe
worker: Worker

user -> api: POST /checkout [activate]
api -> db: insert [activate]
db ..> api: "rows; #1" [deactivate]
alt "card ok" {
  api -> stripe: charge [async]
  par "fan out" {
    api -- q: log
  } and "audit" {
    api .. q: audit
  }
} else "declined" {
  api ..> user: 402
}
critical "commit" {
  api -> db: commit
} option "timeout" {
  api -> db: rollback
}
note over api, db: "one\\ntransaction"
note left of user: waits
note right of stripe: async
activate api
deactivate api
api -> worker: spawn [create]
api ..> worker: stop [destroy, async]
api ..> user: done [deactivate]
`;

describe('exportMermaid: sequence', () => {
  it('exports a sequence diagram (exact text)', () => {
    const out = exportMermaid(dg(SAMPLE));
    expect(out).toBe(`sequenceDiagram
  title Checkout
  autonumber
  actor user as Shopper
  box rgb(238,243,254) AWS
    participant api as API
    participant db@{ "type": "database" } as Orders
    participant q@{ "type": "queue" } as Jobs
  end
  participant stripe as Stripe
  user->>+api: POST /checkout
  api->>+db: insert
  db-->>-api: rows#59; #35;1
  alt card ok
    api-)stripe: charge
    par fan out
      api->q: log
    and audit
      api-->q: audit
    end
  else declined
    api-->>user: 402
  end
  critical commit
    api->>db: commit
  option timeout
    api->>db: rollback
  end
  Note over api,db: one<br/>transaction
  Note left of user: waits
  Note right of stripe: async
  activate api
  deactivate api
  create participant worker as Worker
  api->>worker: spawn
  destroy worker
  api--)worker: stop
  api-->>-user: done
`);
  });

  it('is what exportMermaid dispatches to for kind sequence', () => {
    const d = dg(SAMPLE);
    expect(exportMermaid(d)).toBe(exportMermaidSequence(d, {}));
  });

  it('round trips Diagrammar → Mermaid → Diagrammar', () => {
    const d = dg(SAMPLE);
    const back = impClean(exportMermaid(d));
    expect(summary(back.diagram)).toEqual(summary(d));
    expect(back.warnings).toEqual([]);
  });

  it('round trips export → import → export stably', () => {
    const once = exportMermaid(dg(SAMPLE));
    const twice = exportMermaid(impClean(once).diagram);
    expect(twice).toBe(once);
    const thrice = exportMermaid(impClean(twice).diagram);
    expect(thrice).toBe(twice);
  });

  it('round trips the Mermaid docs examples (import → export → import)', () => {
    const text = `sequenceDiagram
    autonumber
    box Purple Alice & John
    participant A as Alice
    actor J as John
    end
    A->>+J: Hello John, how are you?
    loop Every minute
        J-->>A: Great!
    end
    par A to J
        A-)J: hi
    and back
        J--)A: hi
    end
    Note over A,J: done
    J-->>-A: bye
`;
    const first = impClean(text);
    const again = impClean(exportMermaid(first.diagram));
    expect(again.source).toBe(first.source);
  });

  it('writes both activation flags as separate lines', () => {
    const out = exportMermaid(dg('kind sequence\na -> b: x [activate]\nb -> c: y [activate, deactivate]\n'));
    expect(out).toContain('  b->>c: y\n  deactivate b\n  activate c\n');
  });

  it('writes sections of loop/opt/break as consecutive frames', () => {
    const d = dg('kind sequence\nloop "retry" {\n  a -> b: try\n} else "give up" {\n  a -> b: fail\n}\n');
    const out = exportMermaid(d);
    expect(out).toContain('  loop retry\n    a->>b: try\n  end\n  loop give up\n    a->>b: fail\n  end\n');
    const back = impClean(out).diagram;
    expect(back.sequence!.frames.map((f) => [f.op, f.label])).toEqual([
      ['loop', 'retry'],
      ['loop', 'give up'],
    ]);
  });

  it('makes ids Mermaid-safe and keeps labels', () => {
    const d = dg('kind sequence\nend: End\napi-gw\nbox.one: Box\nend -> api-gw: x\napi-gw -> box.one: y\n');
    const out = exportMermaid(d);
    expect(out).toContain('participant end_ as End');
    expect(out).toContain('participant api_gw as api-gw');
    expect(out).toContain('participant box_one as Box');
    expect(out).toContain('end_->>api_gw: x');
    const back = impClean(out).diagram;
    expect(back.nodes.map((n) => n.label)).toEqual(['End', 'api-gw', 'Box']);
  });

  it('writes an empty label as ": " and notes over 3+ participants as a span', () => {
    const out = exportMermaid(dg('kind sequence\na\nb\nc\na -> b\nnote over c, a, b: all\n'));
    expect(out).toContain('  a->>b: \n');
    expect(out).toContain('  Note over a,c: all\n');
  });

  it('boxes without colors whose label starts with a color word get "transparent"', () => {
    const out = exportMermaid(dg('kind sequence\ngroup g "Red team" {\n  a\n}\ngroup h {\n  b\n}\na -> b: x\n'));
    expect(out).toContain('  box transparent Red team\n');
    expect(out).toContain('  box h\n');
    expect(impClean(out).diagram.groups.map((g) => [g.label, g.color])).toEqual([
      ['Red team', undefined],
      ['h', undefined],
    ]);
  });

  it('writes a start number on autonumber and plain participants with legacyShapes', () => {
    const d = dg('kind sequence\nautonumber 10\ndb: DB [shape: cylinder]\na -> db: x\n');
    const out = exportMermaid(d, { legacyShapes: true });
    expect(out).toContain('  autonumber 10\n');
    expect(out).toContain('  participant db as DB\n');
    expect(impClean(out).diagram.sequence!.autonumber).toBe(10);
  });
});
