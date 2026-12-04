/**
 * Mermaid sequenceDiagram interop with inputs people actually write (docs, READMEs), and round trips of every
 * sequence example and of generated diagrams: export → import keeps participants, messages, frames and notes.
 */
import { describe, expect, it } from 'vitest';
import { EXAMPLES, exportMermaid, importMermaid, parse, type Diagram } from '../../src/index.js';
import { generate } from '../sequence-gen.js';

/** Import and require source that parses with zero errors (and, unless `warnings` is false, zero warnings). */
function imp(text: string, opts: { cleanParse?: boolean } = {}) {
  const r = importMermaid(text);
  const { diagram } = parse(r.source);
  const errors = diagram.diagnostics.filter((d) => d.severity === 'error');
  expect(errors, `${r.source}\n${JSON.stringify(errors)}`).toEqual([]);
  if (opts.cleanParse !== false) expect(diagram.diagnostics, r.source).toEqual([]);
  expect(diagram.kind, r.source).toBe('sequence');
  return { ...r, diagram };
}

const msgs = (d: Diagram) => d.edges.map((e) => [label(d, e.from), label(d, e.to), e.label ?? '']);
const label = (d: Diagram, id: string) => d.nodes.find((n) => n.id === id)?.label ?? id;

/** Line breaks with the spaces around them are not significant (Mermaid's <br/> trims them). */
const text = (s: string | undefined) => (s ?? '').split('\n').map((l) => l.trim()).join('\n').trim();

/**
 * What survives a trip through Mermaid: participants (labels, left to right), and the flow — messages (from, to,
 * label, line style), notes (position, participants, text) and frames (operator, guard, sections) in order.
 * Mermaid has one section for loop/opt/break, so their further sections become frames of their own; a note over
 * three or more participants spans the outer two.
 */
function summary(d: Diagram) {
  const seq = d.sequence!;
  const col = new Map(seq.participants.map((id, i) => [id, i]));
  const edges = new Map(d.edges.map((e) => [e.id, e]));
  const frames = new Map(seq.frames.map((f) => [f.id, f]));
  const notes = new Map(seq.notes.map((n) => [n.id, n]));
  const flow: string[] = [];
  for (const s of seq.steps) {
    if (s.type === 'message') {
      const e = edges.get(s.edge)!;
      flow.push(['msg', label(d, e.from), label(d, e.to), text(e.label), e.style === 'solid' ? 'solid' : 'dashed'].join(' | '));
    } else if (s.type === 'note') {
      const n = notes.get(s.note)!;
      let who = n.participants;
      if (n.position === 'over' && who.length > 2) {
        const sorted = [...who].sort((a, b) => col.get(a)! - col.get(b)!);
        who = [sorted[0], sorted[sorted.length - 1]];
      }
      flow.push(['note', n.position, who.map((p) => label(d, p)).join(','), text(n.text)].join(' | '));
    } else if (s.type === 'frame') {
      const f = frames.get(s.frame)!;
      flow.push(['frame', f.op, text(f.label)].join(' | '));
    } else if (s.type === 'branch') {
      const f = frames.get(s.frame)!;
      const l = text(f.branches[s.index - 1].label);
      if (f.op === 'alt' || f.op === 'par' || f.op === 'critical') flow.push(['branch', f.op, l].join(' | '));
      else flow.push('end', ['frame', f.op, l].join(' | '));
    } else if (s.type === 'end') flow.push('end');
  }
  return {
    participants: seq.participants.map((id) => label(d, id)),
    title: d.title,
    autonumber: seq.autonumber,
    flow,
  };
}

// ---------------------------------------------------------------------------
// Real-world inputs
// ---------------------------------------------------------------------------

const REAL: Record<string, string> = {
  'OAuth 2.0 authorization code + PKCE (README style, init directive)': `%%{init: {'theme': 'forest', 'sequence': {'mirrorActors': false, 'wrap': true}}}%%
sequenceDiagram
    autonumber
    actor U as User
    participant C as Client App
    participant AS as "Authorization Server"
    participant RS as Resource Server (API)
    U->>C: Click "Login"
    C->>AS: GET /authorize?response_type=code&client_id=abc&redirect_uri=https://app/cb
    AS->>U: Login + consent page
    U->>AS: Credentials
    AS-->>C: 302 redirect_uri?code=xyz&state=123
    C->>+AS: POST /token (code, client_secret, code_verifier)
    AS-->>-C: { access_token, refresh_token, expires_in: 3600 }
    C->>RS: GET /api/me<br/>Authorization: Bearer <token>
    RS-->>C: 200 OK
    Note over C,AS: PKCE protects the code exchange
`,
  'OIDC with refresh (GitHub README, %% comments)': `sequenceDiagram
    %% the browser part
    participant B as Browser
    participant App as My App
    participant IdP as Keycloak
    B->>App: GET /dashboard
    App-->>B: 302 to IdP %% not a comment: after the colon
    B->>IdP: /auth?client_id=my-app&scope=openid%20profile
    IdP-->>B: login form
    B->>IdP: POST username/password
    IdP-->>B: 302 /callback?code=...
    B->>App: GET /callback?code=...
    App->>IdP: POST /token
    IdP-->>App: id_token, access_token, refresh_token
    opt access token expired
        App->>IdP: POST /token (grant_type=refresh_token)
        IdP-->>App: new access_token
    end
    App-->>B: 200 dashboard
`,
  'retries with front matter title, hyphenated and dotted ids, crosses': `---
title: Payment "flow"
config:
  mirrorActors: false
---
sequenceDiagram
  participant web-app as Web App
  participant api.gw as API Gateway
  participant pay_svc as Payment Service
  web-app->>api.gw: POST /pay
  api.gw->>+pay_svc: charge(amount)
  loop up to 3 retries
    pay_svc-xapi.gw: timeout
    api.gw->>pay_svc: retry
  end
  alt success
    pay_svc-->>api.gw: 201 Created
  else card declined
    pay_svc-->>api.gw: 402
  else gateway error
    pay_svc--xapi.gw: 502
  end
  deactivate pay_svc
  api.gw-->>web-app: result
`,
  'rect blocks (Mermaid docs), nested, with rgba': `sequenceDiagram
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
    Alice ->>+ John: Did you want to go to the game tonight?
    John -->>- Alice: Yeah! See you there.
    rect rgba(0, 0, 255, .1)
      Alice-)John: bye
    end
`,
  'boxes with colors (Mermaid docs)': `sequenceDiagram
    box Purple Alice & John
    participant A
    participant J
    end
    box rgb(33,66,99) Another Group
    participant B
    participant C
    end
    box transparent Aqua
    participant D
    end
    A->>J: Hello John, how are you?
    J->>A: Great!
    A->>B: Hello Bob, how is Charley?
    B->>C: Hello Charley, how are you?
    C->>D: hi
`,
  'unicode ids, labels and notes, tab-indented': `sequenceDiagram
\tparticipant 用户
\tparticipant Сервер as Сервер 🚀
\tparticipant café
\t用户->>Сервер: Grüße 👋 — “quoted” ‘text’
\tСервер-->>用户: ✅ 完成
\t用户->>café: naïve résumé
\tNote left of 用户: 日本語のメモ
`,
  'the docs tour: actors, types, critical, break, par, create/destroy, entities, links, ";"': `sequenceDiagram
    title: Booking
    accTitle: Booking flow
    accDescr {
        A multi-line
        description
    }
    actor Alice
    participant John
    participant DB@{ "type" : "database" }
    participant Q@{ "type": "queue" } as Jobs
    Alice->>John: Hello John, how are you?
    loop HealthCheck
        John->>John: Fight against hypochondria
    end
    Note right of John: Rational thoughts <br/>prevail!
    John-->>Alice: Great!
    John->>DB: How about you?
    DB-->>John: Jolly good!
    critical Establish a connection to the DB
        John-->DB: connect
    option Network timeout
        John-->Alice: Log error
    option Credentials rejected
        John-->Alice: Log different error
    end
    break when the booking process fails
        John-->Alice: show failure
    end
    par Alice to Bob
        Alice->>Bob: Hello guys!
    and Alice to John
        Alice->>John: Hello guys!
    end
    Alice->>Q: enqueue #35; job #59; now
    create participant Carl
    Alice->>Carl: Hi Carl!
    create actor D as Donald
    Carl->>D: Hi!
    destroy Carl
    Alice-xCarl: We are too many
    link Alice: Dashboard @ https://dashboard.contoso.com/alice
    links John: {"Dashboard": "https://dashboard.contoso.com/john"}
    Alice->>John: Hello; John->>Alice: Hi back
`,
  'aliases with spaces, colons in text, empty text, autonumber with a step': `sequenceDiagram
    autonumber 10 10
    participant FE as Frontend (React SPA)
    participant BE as Backend: Node.js API
    participant Cache as Redis cache, primary
    FE->>BE: GET /items?page=2 at 10:30:00
    BE->>Cache: GET items:page:2
    Cache-->>BE:
    BE->>BE: compute
    BE-->>FE: 200 [{"id":1}]
`,
  'markdown-indented, upper-case keywords, par_over, trailing semicolons': `  sequenceDiagram
    Participant A as Alice;
    PARTICIPANT B as Bob;
    LOOP Every minute
      A->>B: ping;
    END
    par_over both
      A->>B: x
    and
      B->>A: y
    end
    NOTE OVER A,B: done
`,
  'kafka-style async fan-out with activations on both ends': `sequenceDiagram
    participant P as Producer
    participant K as Kafka topic "orders"
    participant C1 as Billing consumer
    participant C2 as Shipping consumer
    P-)K: OrderCreated {id: 42}
    par billing
      K-)+C1: OrderCreated
      C1--)-K: commit offset
    and shipping
      K-)+C2: OrderCreated
      C2--)-K: commit offset
    end
    Note over K,C2: at-least-once delivery
`,
};

describe('importMermaid: sequence diagrams people write', () => {
  for (const [name, text] of Object.entries(REAL)) {
    it(`${name}: imports with zero parse diagnostics, LF and CRLF alike`, () => {
      const lf = imp(text);
      const crlf = imp(text.replace(/\n/g, '\r\n'));
      expect(crlf.source).toBe(lf.source);
      expect(lf.diagram.edges.length).toBeGreaterThan(0);
      // what it imported re-exports and re-imports to the same diagram
      const again = imp(exportMermaid(lf.diagram));
      expect(summary(again.diagram)).toEqual(summary(lf.diagram));
    });
  }

  it('keeps the OAuth flow: aliases, quoted alias, activation, <br/>, the note', () => {
    const { diagram: d } = imp(REAL['OAuth 2.0 authorization code + PKCE (README style, init directive)']);
    expect(d.sequence!.participants.map((id) => label(d, id))).toEqual(['User', 'Client App', 'Authorization Server', 'Resource Server (API)']);
    expect(d.nodes[0].shape).toBe('person');
    expect(d.sequence!.autonumber).toBe(1);
    expect(msgs(d)[0]).toEqual(['User', 'Client App', 'Click "Login"']);
    expect(msgs(d)[1][2]).toBe('GET /authorize?response_type=code&client_id=abc&redirect_uri=https://app/cb');
    expect(msgs(d)[6][2]).toBe('{ access_token, refresh_token, expires_in: 3600 }');
    expect(msgs(d)[7][2]).toBe('GET /api/me\nAuthorization: Bearer <token>');
    expect(d.edges[5].attrs.activate).toBeDefined();
    expect(d.edges[6].attrs.deactivate).toBeDefined();
    expect(d.sequence!.notes[0]).toMatchObject({ position: 'over', text: 'PKCE protects the code exchange' });
  });

  it('keeps "%%" inside message text, and drops %% comment lines', () => {
    const { diagram: d } = imp(REAL['OIDC with refresh (GitHub README, %% comments)']);
    expect(msgs(d)[1][2]).toBe('302 to IdP %% not a comment: after the colon');
    expect(msgs(d)[2][2]).toBe('/auth?client_id=my-app&scope=openid%20profile');
    expect(d.sequence!.frames).toMatchObject([{ op: 'opt', label: 'access token expired' }]);
  });

  it('takes the title from front matter, keeps hyphen/dot ids, three alt sections', () => {
    const r = imp(REAL['retries with front matter title, hyphenated and dotted ids, crosses']);
    expect(r.diagram.title).toBe('Payment "flow"');
    expect(r.diagram.sequence!.participants.map((id) => label(r.diagram, id))).toEqual(['Web App', 'API Gateway', 'Payment Service']);
    expect(r.diagram.sequence!.frames.map((f) => [f.op, f.label, f.branches.map((b) => b.label)])).toEqual([
      ['loop', 'up to 3 retries', []],
      ['alt', 'success', ['card declined', 'gateway error']],
    ]);
    expect(r.warnings.join(' ')).toMatch(/Cross arrowheads/);
  });

  it('drops rect (nested too) and keeps every message', () => {
    const r = imp(REAL['rect blocks (Mermaid docs), nested, with rgba']);
    expect(r.diagram.edges).toHaveLength(7);
    expect(r.diagram.sequence!.frames).toEqual([]);
    expect(r.warnings.filter((w) => /rect/.test(w))).toHaveLength(1);
  });

  it('maps box colors and labels', () => {
    const { diagram: d } = imp(REAL['boxes with colors (Mermaid docs)']);
    expect(d.groups.map((g) => [g.label, g.color])).toEqual([
      ['Alice & John', 'purple'],
      ['Another Group', expect.any(String)],
      ['Aqua', undefined],
    ]);
    expect(d.sequence!.participants).toHaveLength(5);
  });

  it('keeps unicode labels when ids have to change', () => {
    const { diagram: d } = imp(REAL['unicode ids, labels and notes, tab-indented']);
    expect(d.sequence!.participants.map((id) => label(d, id))).toEqual(['用户', 'Сервер 🚀', 'café']);
    expect(msgs(d)[0]).toEqual(['用户', 'Сервер 🚀', 'Grüße 👋 — “quoted” ‘text’']);
    expect(d.sequence!.notes[0].text).toBe('日本語のメモ');
  });

  it('reads the docs tour: types, critical options, entities, ";"', () => {
    const { diagram: d } = imp(REAL['the docs tour: actors, types, critical, break, par, create/destroy, entities, links, ";"']);
    expect(d.title).toBe('Booking');
    const shapes = Object.fromEntries(d.nodes.map((n) => [n.label, n.shape]));
    expect(shapes).toMatchObject({ Alice: 'person', DB: 'cylinder', Jobs: 'queue', Donald: 'person' });
    expect(d.sequence!.frames.map((f) => [f.op, f.branches.length])).toEqual([
      ['loop', 0],
      ['critical', 2],
      ['break', 0],
      ['par', 1],
    ]);
    expect(msgs(d).find((m) => m[2].startsWith('enqueue'))![2]).toBe('enqueue # job ; now');
    expect(msgs(d).slice(-2)).toEqual([
      ['Alice', 'John', 'Hello'],
      ['John', 'Alice', 'Hi back'],
    ]);
    const created = d.edges.filter((e) => e.attrs.create !== undefined).map((e) => label(d, e.to));
    expect(created).toEqual(['Carl', 'Donald']);
  });

  it('keeps aliases with spaces, colons and commas, and colons in message text', () => {
    const { diagram: d } = imp(REAL['aliases with spaces, colons in text, empty text, autonumber with a step']);
    expect(d.sequence!.participants.map((id) => label(d, id))).toEqual(['Frontend (React SPA)', 'Backend: Node.js API', 'Redis cache, primary']);
    expect(d.sequence!.autonumber).toBe(10);
    expect(msgs(d)[0][2]).toBe('GET /items?page=2 at 10:30:00');
    expect(msgs(d)[1][2]).toBe('GET items:page:2');
    expect(msgs(d)[2][2]).toBe('');
    expect(msgs(d)[4][2]).toBe('200 [{"id":1}]');
  });

  it('reads upper-case keywords, par_over and trailing semicolons', () => {
    const { diagram: d } = imp(REAL['markdown-indented, upper-case keywords, par_over, trailing semicolons']);
    expect(d.sequence!.participants.map((id) => label(d, id))).toEqual(['Alice', 'Bob']);
    expect(d.sequence!.frames.map((f) => [f.op, f.label])).toEqual([
      ['loop', 'Every minute'],
      ['par', 'both'],
    ]);
    expect(d.sequence!.notes).toHaveLength(1);
  });

  it('keeps async messages and activations on both ends of a par', () => {
    const { diagram: d } = imp(REAL['kafka-style async fan-out with activations on both ends']);
    expect(d.edges.every((e) => e.attrs.async !== undefined)).toBe(true);
    expect(d.edges.filter((e) => e.attrs.activate !== undefined)).toHaveLength(2);
    expect(d.edges.filter((e) => e.attrs.deactivate !== undefined)).toHaveLength(2);
    expect(label(d, d.sequence!.participants[1])).toBe('Kafka topic "orders"');
  });

  it('imports a very long alias, label, note and guard without losing text', () => {
    const long = 'xxxxxxxxxxxxxxxxxxxx ' + Array.from({ length: 150 }, (_, i) => `word${i}`).join(' ');
    const alias = 'Very long participant alias '.repeat(10).trim();
    const r = imp(`sequenceDiagram\n  participant A as ${alias}\n  participant B\n  A->>B: ${long}\n  Note over A,B: ${long}\n  alt ${long}\n  B-->>A: ok\n  end\n`);
    expect(label(r.diagram, 'A')).toBe(alias);
    expect(r.diagram.edges[0].label).toBe(long);
    expect(r.diagram.sequence!.notes[0].text).toBe(long);
    expect(r.diagram.sequence!.frames[0].label).toBe(long);
  });

  it('imports 400 messages fast', () => {
    const lines = ['sequenceDiagram', ...Array.from({ length: 30 }, (_, i) => `participant P${i} as Service ${i}`)];
    for (let i = 0; i < 400; i++) lines.push(`P${i % 30}${i % 2 ? '-->>' : '->>'}P${(i * 7 + 3) % 30}: call ${i}`);
    const t0 = performance.now();
    const r = imp(lines.join('\n'));
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(r.diagram.edges).toHaveLength(400);
  });
});

// ---------------------------------------------------------------------------
// Export → import round trips
// ---------------------------------------------------------------------------

const sequenceExamples = Object.entries(EXAMPLES).filter(([, ex]) => /^kind sequence\b/m.test(ex.source));

describe('exportMermaid: sequence round trips', () => {
  it('has sequence examples to try', () => {
    expect(sequenceExamples.map(([name]) => name)).toEqual(expect.arrayContaining(['sequence', 'sequence-checkout']));
  });

  for (const [name, ex] of sequenceExamples) {
    it(`example "${name}" re-imports to the same participants, messages, frames and notes`, () => {
      const d = parse(ex.source).diagram;
      expect(d.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
      const back = imp(exportMermaid(d));
      expect(summary(back.diagram)).toEqual(summary(d));
      // and the shapes Mermaid has a type for
      for (const n of d.nodes.filter((x) => ['person', 'cylinder', 'queue'].includes(x.shape)))
        expect(back.diagram.nodes.find((m) => m.label === n.label)?.shape, n.id).toBe(n.shape);
    });
  }

  it('generated diagrams re-import to the same participants, messages, frames and notes', () => {
    for (let seed = 1; seed <= 150; seed++) {
      const src = generate(seed);
      const d = parse(src).diagram;
      expect(d.diagnostics.filter((x) => x.severity === 'error'), src).toEqual([]);
      const mmd = exportMermaid(d);
      const r = importMermaid(mmd);
      const back = parse(r.source).diagram;
      expect(back.diagnostics.filter((x) => x.severity === 'error'), `seed ${seed}\n${src}\n--- mermaid ---\n${mmd}\n--- back ---\n${r.source}`).toEqual([]);
      expect(summary(back), `seed ${seed}\n${src}\n--- mermaid ---\n${mmd}`).toEqual(summary(d));
    }
  });

  it('exports stably: export → import → export gives the same Mermaid for generated diagrams', () => {
    // (one trip first: the import trims spaces around <br/>, which a Diagrammar label may have)
    const trip = (mmd: string) => exportMermaid(parse(importMermaid(mmd).source).diagram);
    for (let seed = 1; seed <= 80; seed++) {
      const once = trip(exportMermaid(parse(generate(seed)).diagram));
      const twice = exportMermaid(parse(importMermaid(once).source).diagram);
      expect(twice, `seed ${seed}`).toBe(once);
    }
  });

  it('round trips labels with Mermaid-special characters: ; # %% : , <br> entities, quotes, unicode', () => {
    const labels = ['a; b', 'issue #42', '100%% sure', 'key: value, more', 'a < b > c', '#59; literal', 'say "hi"', 'Grüße 👋', 'end', 'loop', 'Note over A: x', '->> arrow', '-x cross', 'a\nb'];
    const src = ['kind sequence', 'a: Alpha', 'b: "Beta; #1"', ...labels.map((l, i) => `${i % 2 ? 'a -> b' : 'b ..> a'}: "${l.replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`), `note over a, b: "${labels.slice(0, 6).join(' | ').replace(/"/g, '\\"')}"`, `alt "${labels[0]} ${labels[1]}" {`, '  a -> b', `} else "${labels[3]}" {`, '}'].join('\n');
    const d = parse(src).diagram;
    expect(d.diagnostics).toEqual([]);
    const back = imp(exportMermaid(d), { cleanParse: false });
    expect(summary(back.diagram)).toEqual(summary(d));
  });

  // Bug: text that looks like HTML is exported as is, so Mermaid (and importMermaid) read "<br>" as a line break
  // and drop "<b>" tags; the exporter should write "<" as an entity code (#lt;) as it does for "#" and ";".
  it('round trips labels and notes that contain HTML-like text such as <br> and <b>', () => {
    const src = 'kind sequence\na -> b: "use <br> for a break"\nb ..> a: "<b>not bold</b>"\nnote over a: "x <br/> y"\n';
    const d = parse(src).diagram;
    expect(d.diagnostics).toEqual([]);
    const back = imp(exportMermaid(d));
    expect(back.diagram.edges.map((e) => e.label)).toEqual(['use <br> for a break', '<b>not bold</b>']);
    expect(back.diagram.sequence!.notes[0].text).toBe('x <br/> y');
  });

  // Bug: each section of a Diagrammar frame starts from the frame's activations, so export writes "activate b" at
  // "else" to restore them for Mermaid; import keeps that line, so the next export restores twice and every trip
  // nests the bar one deeper.
  it('round trips a reply that deactivates in every alt section without adding activations', () => {
    const src = 'kind sequence\na -> b: x [activate]\nalt "ok" {\n  b ..> a: y [deactivate]\n} else "no" {\n  b ..> a: z [deactivate]\n}\n';
    const d = parse(src).diagram;
    expect(d.diagnostics).toEqual([]);
    const once = exportMermaid(d);
    const back = imp(once).diagram;
    expect(back.sequence!.steps.map((st) => st.type)).toEqual(d.sequence!.steps.map((st) => st.type));
    expect(exportMermaid(back)).toBe(once);
  });

  it('round trips participants named like Mermaid keywords and with odd ids', () => {
    const src = 'kind sequence\nend: End\nloop: Loop\nopt: Opt\nnote: Note\nbox: Box\nover: Over\nparticipant: P\nactor: A\nx-y.z: Dotted\nend -> loop: 1\nloop -> opt: 2\nopt -> note: 3\nnote -> box: 4\nbox -> over: 5\nover -> participant: 6\nparticipant -> actor: 7\nactor -> x-y.z: 8\nnote over end, loop: n\n';
    const d = parse(src).diagram;
    expect(d.diagnostics).toEqual([]);
    const mmd = exportMermaid(d);
    const back = imp(mmd);
    expect(summary(back.diagram), mmd).toEqual(summary(d));
  });

  it('round trips an empty diagram, participants only, and a diagram with only frames', () => {
    for (const src of ['kind sequence\n', 'kind sequence\na: A\nb: B\n', 'kind sequence\na -> b\nalt "x" {\n} else "y" {\n}\nloop {\n}\n']) {
      const d = parse(src).diagram;
      const r = importMermaid(exportMermaid(d));
      const back = parse(r.source).diagram;
      expect(back.diagnostics.filter((x) => x.severity === 'error'), r.source).toEqual([]);
      expect(summary(back), `${src}\n${r.source}`).toEqual(summary(d));
    }
  });
});
