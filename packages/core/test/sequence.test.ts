import { describe, expect, it } from 'vitest';
import {
  EXAMPLES,
  THEME_DEFS,
  applyEdit,
  applyEdits,
  describe as describeDiagram,
  layoutDiagram,
  parse,
  render,
  sequenceNudge,
  type Box,
  type Layout,
} from '../src/index.js';

const SRC = `kind sequence
title "Checkout"
autonumber
user: Shopper [shape: person]
group aws "AWS" {
  api: API
  db: Orders [shape: cylinder]
}
stripe: Stripe

user -> api: POST /checkout
api -> api: validate cart
api -> db: insert order [activate]
db ..> api: order id [deactivate]
alt "card ok" {
  api -> stripe: charge [async]
  stripe ..> api: paid
} else "declined" {
  api ..> user: 402
}
loop retry "every 5s" {
  api -> stripe: poll
}
note over api, db: in one transaction
note right of user: waits
`;

const clean = (src: string) => {
  const r = parse(src);
  expect(r.diagram.diagnostics, JSON.stringify(r.diagram.diagnostics)).toEqual([]);
  return r.diagram;
};

const inside = (a: Box, b: Box) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.w <= b.x + b.w + 0.5 && a.y + a.h <= b.y + b.h + 0.5;

describe('sequence: parsing', () => {
  it('reads participants, messages in order, frames, notes and flags', () => {
    const d = clean(SRC);
    expect(d.kind).toBe('sequence');
    expect(d.sequence!.participants).toEqual(['user', 'api', 'db', 'stripe']);
    expect(d.sequence!.autonumber).toBe(1);
    expect(d.edges.map((e) => e.id)).toEqual(['user->api', 'api->api', 'api->db', 'db->api', 'api->stripe', 'stripe->api', 'api->user', 'api->stripe#2']);
    expect(d.sequence!.steps.map((s) => s.type)).toEqual([
      'message', 'message', 'message', 'message', 'frame', 'message', 'message', 'branch', 'message', 'end', 'frame', 'message', 'end', 'note', 'note',
    ]);
    expect(d.sequence!.frames).toMatchObject([
      { id: 'alt1', op: 'alt', label: 'card ok', parent: null, branches: [{ label: 'declined' }] },
      { id: 'retry', op: 'loop', label: 'every 5s', parent: null, branches: [] },
    ]);
    expect(d.sequence!.notes).toMatchObject([
      { id: 'note1', position: 'over', participants: ['api', 'db'], text: 'in one transaction' },
      { id: 'note2', position: 'right of', participants: ['user'], text: 'waits' },
    ]);
    const e = (id: string) => d.edges.find((x) => x.id === id)!;
    expect(e('api->db').attrs.activate).toBe('true');
    expect([e('db->api').style, e('db->api').arrowEnd]).toEqual(['dashed', 'open']);
    expect([e('api->stripe').style, e('api->stripe').arrowEnd]).toEqual(['solid', 'open']);
    expect([e('user->api').style, e('user->api').arrowEnd]).toEqual(['solid', 'arrow']);
  });

  it('keeps every other line kind a graph would read (node and edge lines named like keywords)', () => {
    const d = clean('kind sequence\nalt: Alt service\nnote: Notes\nloop -> note: x\nactivate -> alt: y\n');
    expect(d.nodes.map((n) => n.id)).toEqual(['alt', 'note', 'loop', 'activate']);
    expect(d.edges.map((e) => e.id)).toEqual(['loop->note', 'activate->alt']);
  });

  it('accepts flags written with a value, and several at once', () => {
    const d = clean('kind sequence\na -> b: x [activate: true, async, color: red]\nb ..> a: y [deactivate]');
    expect(d.edges[0].attrs).toEqual({ activate: 'true', async: 'true', color: 'red' });
  });

  it('nests frames and names them by operator and count', () => {
    const d = clean('kind sequence\nloop "a" {\n  opt {\n    a -> b\n  }\n  par "x" {\n    a -> c\n  } and "y" {\n    a -> d\n  }\n}\nloop {\n  a -> b\n}');
    expect(d.sequence!.frames.map((f) => [f.id, f.parent, f.label])).toEqual([
      ['loop1', null, 'a'],
      ['opt1', 'loop1', undefined],
      ['par1', 'loop1', 'x'],
      ['loop2', null, undefined],
    ]);
  });

  it('reads unquoted frame labels up to the brace', () => {
    const d = clean('kind sequence\nloop every 5s {\n  a -> b\n}');
    expect(d.sequence!.frames[0].label).toBe('every 5s');
  });

  it('reports mistakes with hints', () => {
    const cases: Array<[string, RegExp, RegExp]> = [
      ['kind sequence\nalt "x" {\n  a -> b\n', /"alt" frame is never closed/, /Add a line with "}"/],
      ['kind sequence\nalt "x" {\n  a -> b\n} and "y" {\n}', /sections are split with "} else"/, /} else "label" {/],
      ['kind sequence\n} else "y" {', /outside a frame/, /alt "ok"/],
      ['kind sequence\nloop "x"\n', /Expected "\{" to open the loop frame/, /Example: loop/],
      ['kind sequence\nnote over: x', /Expected a participant id/, /note over api/],
      ['kind sequence\na -> b\nnote left of a, b: x', /takes one participant/, /note over a, b/],
      ['kind sequence\na -> b\nnote over a', /Expected ":"/, /note over a: text/],
      ['kind sequence\nautonumber x', /Invalid autonumber/, /autonumber 10/],
      ['kind sequence\nmirror sometimes', /Invalid mirror/, /mirror on/],
      ['kind sequence\na -> b [activat]', /Expected ":" after attribute "activat"/, /\[activate\]/],
      ['kind sequence\ngroup g {\n  group h {\n    a\n  }\n}', /inside group "g"/, /don't nest/],
      ['kind sequence\nalt "x" {\n  group g {\n  }\n}', /can't be inside a frame/, /before the messages/],
      ['kind sequence\ngroup g {\n  alt "x" {\n  }\n}', /can't be inside a group/, /close the group/],
      ['kind sequence\ngroup g {\n  a\n}\na -> g', /"g" is a group, not a participant/, /Messages go between participants/],
      ['kind sequence\nloop x "y" {\n}\nx: X', /Duplicate id "x"/, /unique id/],
    ];
    for (const [src, msg, hint] of cases) {
      const errs = parse(src).diagram.diagnostics;
      const e = errs.find((x) => msg.test(x.message));
      expect(e, `${src}\n→ ${JSON.stringify(errs)}`).toBeTruthy();
      expect(e!.hint ?? '', src).toMatch(hint);
    }
  });

  it('warns about what sequence diagrams ignore or what looks wrong, each with a hint', () => {
    const cases: Array<[string, RegExp]> = [
      ['kind sequence\ndirection down\na -> b', /direction is ignored/],
      ['kind sequence\na -> b\nlayout {\n  a: 10, 10\n}', /layout block is ignored/],
      ['kind sequence\na -> b\nnote over c: x', /isn't a participant/],
      ['kind sequence\na -> b\ndeactivate a', /"a" isn't active here/],
      ['kind sequence\na -> b: x [deactivate]', /"a" isn't active here/],
      ['kind sequence\na -> b\na -> b: again [create]', /already in the diagram/],
      ['kind sequence\na -> b: bye [destroy]\nb -> a: ghost', /destroyed on line 2/],
      ['kind sequence\nalt "x" [colour: red] {\n}', /Unknown frame attribute/],
      ['kind sequence\na -> b [shape: box]', /Unknown message attribute "shape"/],
    ];
    for (const [src, msg] of cases) {
      const d = parse(src).diagram;
      const w = d.diagnostics.find((x) => msg.test(x.message));
      expect(w, `${src}\n→ ${JSON.stringify(d.diagnostics)}`).toBeTruthy();
      expect(w!.severity, src).toBe('warning');
      expect(w!.hint, src).toBeTruthy();
    }
    expect(parse('kind sequence\na -> b\nlayout {\n  a: 10, 10\n}').diagram.positions).toEqual({});
  });

  it('starts every section of a frame from the activations it started with', () => {
    const d = parse('kind sequence\na -> b: x [activate]\nalt "ok" {\n  b ..> a: y [deactivate]\n} else "no" {\n  b ..> a: z [deactivate]\n}').diagram;
    expect(d.diagnostics).toEqual([]);
  });

  it('catches the usual slips with a hint: typos, stray braces, note positions, Mermaid arrows, empty frames', () => {
    const first = (src: string, re: RegExp) => {
      const x = parse(src).diagram.diagnostics.find((dd) => re.test(dd.message));
      expect(x, `${src} → ${JSON.stringify(parse(src).diagram.diagnostics)}`).toBeTruthy();
      return x!;
    };
    expect(first('kind sequence\nuser: User\napi\napi ..> usr: hi', /"usr" isn't declared/).hint).toMatch(/Did you mean "user"/);
    expect(parse('kind sequence\na: A\na -> b').diagram.diagnostics).toEqual([]);
    expect(first('kind sequence\nalt "x" {\n  a -> b\n} els "y" {\n}', /Unexpected/).hint).toMatch(/} else "label" {/);
    expect(first('kind sequence\na -> b\nnote above a: x', /Notes go "over"/).hint).toMatch(/note over api/);
    expect(first('kind sequence\na -->> b: x', /./).hint).toMatch(/Mermaid's arrows/);
    expect(first('kind sequence\nalt "x" {\n}', /empty/).severity).toBe('warning');
    expect(first('kind sequence\nactivate', /needs a participant/).hint).toMatch(/activate api/);
    expect(first('kind sequence\nloop', /Expected "\{"/).hint).toMatch(/loop: Loop/);
    expect(first('kind sequence\nalt "x" {\n  a -> b\n} else {\n  autonumber\n}', /top level/).hint).toMatch(/outside every group and frame/);
    expect(first('kind sequence\nloop "x" {\n  a -> b\n} else "y" {\n}', /has one section/).hint).toMatch(/alt/);
    expect(parse('kind sequence\nopt "y" {}\na -> b').diagram.sequence!.frames).toHaveLength(1);
    expect(parse('kind sequence\nopt "y" {}\na -> b').diagram.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
  });

  it('tells a graph that uses sequence statements to set the kind', () => {
    const d = parse('a -> b\nalt "ok" {\n  a -> b\n}').diagram;
    expect(d.diagnostics[0].hint).toMatch(/put "kind sequence" on the first line/);
    const n = parse('a -> b\nnote over a: hi').diagram;
    expect(n.diagnostics[0].hint).toMatch(/kind sequence/);
  });

  it('leaves graphs alone: no sequence model, autonumber is a node there', () => {
    const d = clean('autonumber\na -> b');
    expect(d.sequence).toBeUndefined();
    expect(d.nodes.map((n) => n.id)).toEqual(['autonumber', 'a', 'b']);
    expect(parse('a -> b [activate]').diagram.diagnostics[0].message).toMatch(/Expected ":" after attribute "activate"/);
  });

  it('keeps each box\'s members together, left to right', () => {
    const d = clean('kind sequence\ngroup g {\n  a\n}\nb\nc -> a\ngroup h {\n  d\n}\n');
    expect(d.sequence!.participants).toEqual(['a', 'b', 'd', 'c']);
  });
});

describe('sequence: layout', () => {
  it('puts participants left to right and messages top to bottom in line order', async () => {
    const d = clean(SRC);
    const l = await layoutDiagram(d);
    const cx = (id: string) => l.nodes[id].x + l.nodes[id].w / 2;
    expect(cx('user')).toBeLessThan(cx('api'));
    expect(cx('api')).toBeLessThan(cx('db'));
    expect(cx('db')).toBeLessThan(cx('stripe'));
    const ys = d.edges.map((e) => l.edges[e.id].points[0].y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    // heads share a bottom line; messages start below them
    const bottoms = new Set(['user', 'api', 'db', 'stripe'].map((id) => l.nodes[id].y + l.nodes[id].h));
    expect(bottoms.size).toBe(1);
    expect(Math.min(...ys)).toBeGreaterThan([...bottoms][0]);
    // a horizontal arrow between the two lifelines (bars aside)
    const call = l.edges['user->api'].points;
    expect(call).toHaveLength(2);
    expect(call[0].y).toBe(call[1].y);
    expect(Math.abs(call[0].x - cx('user'))).toBeLessThanOrEqual(6);
    expect(Math.abs(call[1].x - cx('api'))).toBeLessThanOrEqual(6);
    // label above its arrow
    const lab = l.edges['user->api'].label!;
    expect(lab.y + lab.h).toBeLessThanOrEqual(call[0].y);
    // a self message is a loop to the right
    const self = l.edges['api->api'].points;
    expect(self).toHaveLength(4);
    expect(self[1].x).toBeGreaterThan(self[0].x);
  });

  it('draws lifelines, bars, frames around their messages, notes and badges', async () => {
    const d = clean(SRC);
    const l = (await layoutDiagram(d)) as Layout & { extras: NonNullable<Layout['extras']> };
    const x = l.extras;
    expect(x.lines!.map((li) => li.owner)).toEqual(['user', 'api', 'db', 'stripe']);
    expect(x.bars!.map((b) => b.owner)).toEqual(['db']);
    const bar = x.bars![0].box;
    expect(bar.y).toBeCloseTo(l.edges['api->db'].points[0].y, 0);
    expect(bar.y + bar.h).toBeCloseTo(l.edges['db->api'].points[0].y, 0);
    const alt = x.frames!.find((f) => f.id === 'alt1')!;
    for (const id of ['api->stripe', 'stripe->api', 'api->user']) {
      for (const p of l.edges[id].points) expect(inside({ ...p, w: 0, h: 0 }, alt.box), id).toBe(true);
    }
    expect(alt.dividers).toHaveLength(1);
    expect(alt.dividers[0].label).toBe('declined');
    expect(alt.dividers[0].y).toBeGreaterThan(l.edges['stripe->api'].points[0].y);
    expect(alt.dividers[0].y).toBeLessThan(l.edges['api->user'].points[0].y);
    expect(x.notes!.map((n) => n.id)).toEqual(['note1', 'note2']);
    expect(x.badges!.map((b) => b.text)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    // the whole drawing is inside the layout's size
    expect(l.width).toBeGreaterThan(0);
  });

  it('nests frames inside their parents and widens columns for long labels', async () => {
    const d = clean('kind sequence\na\nb\nloop "outer" {\n  opt "inner" {\n    a -> b: a long message label that needs room between the two lifelines\n  }\n}');
    const l = await layoutDiagram(d);
    const [outer, inner] = l.extras!.frames!.sort((p, q) => p.box.w - q.box.w).reverse();
    expect(inside(inner.box, outer.box)).toBe(true);
    expect(inner.box.x).toBeGreaterThan(outer.box.x);
    const label = l.edges['a->b'].label!;
    const ca = l.nodes.a.x + l.nodes.a.w / 2;
    const cb = l.nodes.b.x + l.nodes.b.w / 2;
    expect(label.x).toBeGreaterThan(ca);
    expect(label.x + label.w).toBeLessThan(cb);
  });

  it('starts a bar from an activate line at the message just before it, as the flag does', async () => {
    const line = await layoutDiagram(clean('kind sequence\nAlice -> John: Hello\nactivate John\nJohn ..> Alice: Great\ndeactivate John'));
    const flagged = await layoutDiagram(clean('kind sequence\nAlice -> John: Hello [activate]\nJohn ..> Alice: Great [deactivate]'));
    expect(line.extras!.bars).toEqual(flagged.extras!.bars);
    expect(line.edges['Alice->John'].points).toEqual(flagged.edges['Alice->John'].points);
    expect(line.edges['John->Alice'].points).toEqual(flagged.edges['John->Alice'].points);
  });

  it('stacks nested activations and ends open ones at the bottom', async () => {
    const d = clean('kind sequence\na -> b: 1 [activate]\nb -> b: 2 [activate]\nb ..> b: 3 [deactivate]\nactivate a\na -> b: 4');
    const l = await layoutDiagram(d);
    const bars = l.extras!.bars!;
    expect(bars.filter((b) => b.owner === 'b')).toHaveLength(2);
    const [outer, inner] = bars.filter((b) => b.owner === 'b').sort((p, q) => p.box.x - q.box.x);
    expect(inner.box.x).toBeGreaterThan(outer.box.x);
    const end = l.extras!.lines!.find((li) => li.owner === 'a')!.points[1].y;
    const aBar = bars.find((b) => b.owner === 'a')!;
    expect(aBar.box.y + aBar.box.h).toBeLessThanOrEqual(end);
  });

  it('draws a created participant at its message and ends a destroyed one with a cross', async () => {
    const d = clean('kind sequence\na -> b: hi\na -> w: spawn [create]\na -> w: stop [destroy]\na -> b: bye');
    const l = await layoutDiagram(d);
    const spawn = l.edges['a->w'].points;
    const w = l.nodes.w;
    expect(w.y).toBeGreaterThan(l.nodes.a.y + l.nodes.a.h);
    expect(spawn[1].x).toBeCloseTo(w.x, 0);
    expect(w.y + w.h / 2).toBeCloseTo(spawn[0].y, 0);
    const life = l.extras!.lines!.find((li) => li.owner === 'w')!;
    expect(life.end).toBe('cross');
    expect(life.points[1].y).toBeCloseTo(l.edges['a->w#2'].points[0].y, 0);
    expect(l.extras!.copies!.some((c) => c.owner === 'w')).toBe(false);
  });

  it('mirrors the heads at the bottom when tall, or as told', async () => {
    const many = 'kind sequence\n' + Array.from({ length: 14 }, (_, i) => `a -> b: m${i}`).join('\n');
    expect((await layoutDiagram(clean(many))).extras!.copies!.map((c) => c.owner)).toEqual(['a', 'b']);
    expect((await layoutDiagram(clean(many.replace('kind sequence', 'kind sequence\nmirror off')))).extras!.copies).toEqual([]);
    expect((await layoutDiagram(clean('kind sequence\nmirror on\na -> b'))).extras!.copies!.length).toBe(2);
    expect((await layoutDiagram(clean('kind sequence\na -> b'))).extras!.copies).toEqual([]);
  });

  it('gives boxed heads one height, all heads one bottom, so lifelines start together', async () => {
    const l = await layoutDiagram(clean('kind sequence\nu: User [shape: person]\napi: API\ndb: Orders [shape: cylinder]\nq: Events [shape: queue]\nu -> api -> db -> q'));
    const { u, api, db, q } = l.nodes;
    expect(new Set([api.h, db.h, q.h]).size).toBe(1);
    expect(new Set([api.y, db.y, q.y]).size).toBe(1);
    expect(new Set([u, api, db, q].map((b) => b.y + b.h)).size).toBe(1);
    expect(new Set(l.extras!.lines!.map((li) => li.points[0].y)).size).toBe(1);
  });

  it('wraps a box around its members, heads and lifelines', async () => {
    const d = clean(SRC);
    const l = await layoutDiagram(d);
    const box = l.groups.aws;
    for (const id of ['api', 'db']) expect(inside(l.nodes[id], box), id).toBe(true);
    expect(inside(l.nodes.user, box)).toBe(false);
    const life = l.extras!.lines!.find((li) => li.owner === 'db')!;
    expect(life.points[1].y).toBeLessThan(box.y + box.h);
  });

  it('lays out an empty diagram and one with only participants', async () => {
    for (const src of ['kind sequence', 'kind sequence\na\nb', 'kind sequence\nalt "x" {\n}', 'kind sequence\na -> a']) {
      const l = await layoutDiagram(parse(src).diagram);
      expect(Number.isFinite(l.width) && Number.isFinite(l.height), src).toBe(true);
    }
  });
});

describe('sequence: rendering', () => {
  it('draws participants as nodes and messages as edges the editor can select, in every theme', async () => {
    for (const theme of Object.keys(THEME_DEFS)) {
      const { svg, diagnostics } = await render(SRC, { theme });
      expect(diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
      for (const id of ['user', 'api', 'db', 'stripe']) expect(svg).toContain(`data-fd-kind="node" data-fd-id="${id}"`);
      for (const id of ['user-&gt;api', 'api-&gt;api', 'api-&gt;stripe#2']) expect(svg).toContain(`data-fd-kind="edge" data-fd-id="${id}"`);
      expect(svg).toContain('data-fd-kind="group" data-fd-id="aws"');
      expect(svg).toContain('data-fd-kind="lifeline"');
      expect(svg).toContain('data-fd-kind="activation"');
      expect(svg).toContain('data-fd-kind="frame" data-fd-id="alt1"');
      expect(svg).toContain('data-fd-kind="note" data-fd-id="note1"');
      expect(svg).toContain('>[card ok]<');
      expect(svg).toContain('>[declined]<');
      expect(svg).toContain('data-fd-kind="badge"');
      expect(svg).toContain(`data-fd-theme="${theme}"`);
      expect(svg).not.toContain('NaN');
    }
  });

  it('draws the bottom heads as copies', async () => {
    const { svg } = await render('kind sequence\nmirror on\na -> b');
    expect(svg.match(/data-fd-copy="1"/g)).toHaveLength(2);
  });

  it('renders the examples without errors', async () => {
    for (const name of ['sequence', 'sequence-checkout']) {
      const { diagram, diagnostics } = await render(EXAMPLES[name].source);
      expect(diagram.kind, name).toBe('sequence');
      expect(diagnostics.filter((x) => !/Unknown icon/.test(x.message)), name).toEqual([]);
    }
  });

  it('escapes labels', async () => {
    const { svg } = await render('kind sequence\na -> b: "<script>&"\nnote over a: "<b>"');
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;&amp;');
    expect(svg).toContain('&lt;b&gt;');
  });
});

describe('sequence: describe', () => {
  it('lists participants and the flow with every id an edit needs', () => {
    const text = describeDiagram(clean(SRC));
    expect(text).toContain('Kind: sequence (autonumber), theme: default');
    expect(text).toContain('Participants (4), left to right:');
    expect(text).toContain('  db "Orders" (cylinder, in aws)');
    expect(text).toContain('group aws "AWS": api, db');
    expect(text).toContain('[2] api->db "insert order" [activate]');
    expect(text).toContain('[3] db->api "order id" (reply) [deactivate]');
    expect(text).toContain('alt1: alt "card ok" {');
    expect(text).toContain('} else "declined" {');
    expect(text).toContain('retry: loop "every 5s" {');
    expect(text).toContain('note1: note over api, db "in one transaction"');
  });
});

describe('sequence: edits', () => {
  const src = 'kind sequence\na: A\nb: B\nc: C\n\na -> b: one\nalt "ok" {\n  b -> c: two  # keep me\n} else "no" {\n  b ..> a: err\n}\na -> c: three\n';

  it('adds a message at a place: after, before, index, in a frame section, or at the end', () => {
    expect(applyEdit(src, { op: 'add_edge', from: 'c', to: 'b', label: 'x', after: 'b->c' })).toContain('  b -> c: two  # keep me\n  c -> b: x\n} else');
    expect(applyEdit(src, { op: 'add_edge', from: 'c', to: 'b', label: 'x', before: 'a->b' })).toContain('\nc -> b: x\na -> b: one\n');
    expect(applyEdit(src, { op: 'add_edge', from: 'c', to: 'b', label: 'x', index: 2 })).toContain('} else "no" {\n  c -> b: x\n  b ..> a: err\n');
    expect(applyEdit(src, { op: 'add_edge', from: 'c', to: 'b', label: 'x', index: 99 })).toMatch(/a -> c: three\nc -> b: x\n$/);
    expect(applyEdit(src, { op: 'add_edge', from: 'c', to: 'b', label: 'x', in: 'alt1' })).toContain('  b ..> a: err\n  c -> b: x\n}');
    expect(applyEdit(src, { op: 'add_edge', from: 'c', to: 'b', label: 'x', in: 'alt1', section: 0 })).toContain('  b -> c: two  # keep me\n  c -> b: x\n} else');
    expect(applyEdit(src, { op: 'add_edge', from: 'c', to: 'b', label: 'x' })).toMatch(/a -> c: three\nc -> b: x\n$/);
    expect(applyEdit(src, { op: 'add_edge', from: 'c', to: 'b', after: 'alt1' })).toContain('}\nc -> b\na -> c: three');
  });

  it('refuses unknown places and two places at once, with hints', () => {
    expect(() => applyEdit(src, { op: 'add_edge', from: 'a', to: 'b', after: 'a->x' })).toThrow(/No message, frame or note "a->x"/);
    expect(() => applyEdit(src, { op: 'add_edge', from: 'a', to: 'b', after: 'b->a' })).not.toThrow();
    expect(() => applyEdit(src, { op: 'add_edge', from: 'a', to: 'b', after: 'a->b', index: 1 })).toThrow(/Give one of after, before, index or in/);
    expect(() => applyEdit(src, { op: 'add_edge', from: 'a', to: 'b', in: 'alt9' })).toThrow(/No frame "alt9" — did you mean "alt1"/);
    expect(() => applyEdit(src, { op: 'add_edge', from: 'a', to: 'b', in: 'alt1', section: 2 })).toThrow(/has 2 sections/);
  });

  it('moves a message, keeping its comment, into and out of frames', () => {
    const out = applyEdit(src, { op: 'move_edge', id: 'b->c', after: 'a->c' });
    expect(out).toContain('a -> c: three\nb -> c: two  # keep me\n');
    expect(out).toContain('alt "ok" {\n} else "no" {');
    const back = applyEdit(out, { op: 'move_edge', id: 'b->c', in: 'alt1', section: 0 });
    expect(back).toBe(src);
    expect(applyEdit(src, { op: 'move_edge', id: 'a->c', index: 0 })).toContain('\na -> c: three\na -> b: one\n');
    expect(applyEdit(src, { op: 'move_edge', id: 'a->b', after: 'a->b' })).toBe(src);
    expect(() => applyEdit(src, { op: 'move_edge', id: 'a->b' })).toThrow(/needs a place/);
    expect(() => applyEdit(src, { op: 'move_edge', id: 'x->y', index: 0 })).toThrow(/No message "x->y"/);
  });

  it('moves one message out of a chained line', () => {
    const out = applyEdit('kind sequence\na -> b -> c: hop\nc -> a: back\n', { op: 'move_edge', id: 'b->c', after: 'c->a' });
    expect(out).toBe('kind sequence\na -> b: hop\nc -> a: back\nb -> c: hop\n');
  });

  it('reorders participants, declaring implicit ones, and boxes as a whole', () => {
    expect(applyEdit(src, { op: 'reorder_node', id: 'c', before: 'a' })).toMatch(/^kind sequence\nc: C\na: A\nb: B\n/);
    expect(applyEdit(src, { op: 'reorder_node', id: 'a', after: 'c' })).toMatch(/^kind sequence\nb: B\nc: C\na: A\n/);
    const implicit = applyEdit('kind sequence\na -> b\nb -> c\n', { op: 'reorder_node', id: 'c', before: 'a' });
    expect(parse(implicit).diagram.sequence!.participants).toEqual(['c', 'a', 'b']);
    const boxed = 'kind sequence\nx\ngroup g "G" {\n  y\n  z\n}\nw\n';
    expect(applyEdit(boxed, { op: 'reorder_node', id: 'g', after: 'w' })).toBe('kind sequence\nx\nw\ngroup g "G" {\n  y\n  z\n}\n');
    // boxes stay as they are: beside a participant in a box, an outside one goes beside the whole box
    expect(applyEdit(boxed, { op: 'reorder_node', id: 'x', after: 'y' })).toBe('kind sequence\ngroup g "G" {\n  y\n  z\n}\nx\nw\n');
    expect(applyEdit(boxed, { op: 'reorder_node', id: 'z', before: 'y' })).toBe('kind sequence\nx\ngroup g "G" {\n  z\n  y\n}\nw\n');
    expect(() => applyEdit(boxed, { op: 'reorder_node', id: 'z', before: 'x' })).toThrow(/in box "g" and "x" isn't/);
    expect(applyEdit(boxed, { op: 'reorder_node', id: 'w', before: 'w' })).toBe(boxed);
    expect(applyEdit(boxed, { op: 'reorder_node', id: 'x', before: 'g' })).toBe(boxed);
    expect(() => applyEdit(boxed, { op: 'reorder_node', id: 'x' })).toThrow(/needs one of before or after/);
    expect(() => applyEdit(boxed, { op: 'reorder_node', id: 'g', before: 'y' })).toThrow(/inside "g"/);
  });

  it('wraps messages in a frame, changes and removes it, keeping or dropping its messages', () => {
    const wrapped = applyEdit(src, { op: 'add_frame', frame: 'loop', label: 'retry', around: ['a->b', 'alt1'] });
    expect(wrapped).toContain('loop "retry" {\n  a -> b: one\n  alt "ok" {\n    b -> c: two  # keep me\n  } else "no" {\n    b ..> a: err\n  }\n}\na -> c: three');
    expect(parse(wrapped).diagram.sequence!.frames.map((f) => [f.id, f.parent])).toEqual([
      ['loop1', null],
      ['alt1', 'loop1'],
    ]);
    expect(applyEdit(wrapped, { op: 'remove_frame', id: 'loop1' })).toBe(src);
    const par = applyEdit(src, { op: 'update_frame', id: 'alt1', frame: 'par', label: 'both' });
    expect(par).toContain('par "both" {\n  b -> c: two  # keep me\n} and "no" {');
    expect(parse(par).diagram.diagnostics).toEqual([]);
    const gone = applyEdit(src, { op: 'remove_frame', id: 'alt1', keepMessages: false });
    expect(gone).toBe('kind sequence\na: A\nb: B\nc: C\n\na -> b: one\na -> c: three\n');
    const empty = applyEdit(src, { op: 'add_frame', frame: 'opt', id: 'cache', label: 'cached', after: 'a->b' });
    expect(empty).toContain('a -> b: one\nopt cache "cached" {\n}\nalt');
    expect(() => applyEdit(src, { op: 'add_frame', frame: 'loop', around: ['a->b', 'b->c'] })).toThrow(/different frames/);
    expect(() => applyEdit(src, { op: 'add_frame', frame: 'lop' as never })).toThrow(/Unknown frame "lop" — did you mean "loop"/);
    expect(() => applyEdit(src, { op: 'add_frame', frame: 'opt', id: 'a' })).toThrow(/already used/);
  });

  it('moves a message to the index it ends up at, keeps comments of removed frames, and refuses keyword ids', () => {
    const five = 'kind sequence\na -> b: 0\na -> b: 1\na -> b: 2\na -> b: 3\na -> b: 4\n';
    const labels = (s: string) => parse(s).diagram.edges.map((e) => e.label);
    expect(labels(applyEdit(five, { op: 'move_edge', id: 'a->b', index: 3 }))).toEqual(['1', '2', '3', '0', '4']);
    expect(labels(applyEdit(five, { op: 'move_edge', id: 'a->b#5', index: 1 }))).toEqual(['0', '4', '1', '2', '3']);
    expect(labels(applyEdit(five, { op: 'move_edge', id: 'a->b#2', index: 9 }))).toEqual(['0', '2', '3', '4', '1']);
    const commented = 'kind sequence\nalt "ok" {  # happy path\n  a -> b\n} else "no" {  # sad\n  b -> a\n}  # end\n';
    expect(applyEdit(commented, { op: 'remove_frame', id: 'alt1' })).toBe('kind sequence\n# happy path\na -> b\n# sad\nb -> a\n# end\n');
    for (const id of ['loop', 'alt', 'autonumber', 'mirror'])
      expect(() => applyEdit('kind sequence\na -> b', { op: 'add_node', id }), id).toThrow(/sequence diagram keyword/);
    expect(applyEdit('a -> b', { op: 'add_node', id: 'loop' })).toBe('loop\na -> b\n');
    // an implicit participant named like a keyword is declared with its label
    const declared = applyEdit('kind sequence\nloop -> b\n', { op: 'reorder_node', id: 'b', before: 'loop' });
    expect(parse(declared).diagram.diagnostics).toEqual([]);
    expect(declared).toContain('loop: loop');
  });

  it('adds and removes frame sections', () => {
    const two = 'kind sequence\nalt "ok" {\n  a -> b\n  a -> c\n}\n';
    const split = applyEdit(two, { op: 'add_branch', frame: 'alt1', label: 'no', before: 'a->c' });
    expect(split).toBe('kind sequence\nalt "ok" {\n  a -> b\n} else "no" {\n  a -> c\n}\n');
    expect(applyEdit(split, { op: 'remove_branch', frame: 'alt1', section: 1 })).toBe(two);
    expect(applyEdit(two, { op: 'add_branch', frame: 'alt1', label: 'later' })).toBe('kind sequence\nalt "ok" {\n  a -> b\n  a -> c\n} else "later" {\n}\n');
    expect(() => applyEdit(two, { op: 'remove_branch', frame: 'alt1', section: 1 })).toThrow(/has no section 1/);
    expect(() => applyEdit('kind sequence\nx -> y\n' + two.slice(14), { op: 'add_branch', frame: 'alt1', before: 'x->y' })).toThrow(/isn't directly inside/);
  });

  it('adds, changes and removes notes', () => {
    const n = applyEdit(src, { op: 'add_note', participants: ['a', 'b'], text: 'both', after: 'a->b' });
    expect(n).toContain('a -> b: one\nnote over a, b: both\n');
    const m = applyEdit(n, { op: 'update_note', id: 'note1', position: 'right of', participants: 'c', text: 'moved [x]' });
    expect(m).toContain('note right of c: "moved [x]"');
    expect(parse(m).diagram.sequence!.notes[0]).toMatchObject({ position: 'right of', participants: ['c'], text: 'moved [x]' });
    expect(applyEdit(m, { op: 'remove_note', id: 'note1' })).toBe(src);
    expect(() => applyEdit(src, { op: 'add_note', participants: 'zz', text: 'x' })).toThrow(/No node "zz"/);
    expect(() => applyEdit(src, { op: 'add_note', position: 'left of', participants: ['a', 'b'], text: 'x' })).toThrow(/takes one participant/);
    expect(() => applyEdit(src, { op: 'remove_note', id: 'note3' })).toThrow(/No note "note3"/);
  });

  it('sets flags as bare attributes and numbering with set', () => {
    const out = applyEdit(src, { op: 'update_edge', id: 'a->b', attrs: { activate: 'true' } });
    expect(out).toContain('a -> b: one [activate]');
    expect(applyEdit(out, { op: 'update_edge', id: 'a->b', attrs: { activate: null } })).toBe(src);
    const num = applyEdit(src, { op: 'set', key: 'autonumber', value: 'on' });
    expect(num).toMatch(/^kind sequence\nautonumber\n/);
    expect(parse(num).diagram.sequence!.autonumber).toBe(1);
    expect(applyEdit(num, { op: 'set', key: 'autonumber', value: '10' })).toMatch(/^kind sequence\nautonumber 10\n/);
    expect(applyEdit(num, { op: 'set', key: 'autonumber', value: null })).toBe(src);
    expect(() => applyEdit('a -> b', { op: 'set', key: 'autonumber', value: 'on' })).toThrow(/applies to sequence diagrams/);
  });

  it('renames and removes participants in notes and activation lines too', () => {
    const s = 'kind sequence\na -> b [activate]\nnote over a, b: hi\nactivate a\ndeactivate a\n';
    const renamed = applyEdit(s, { op: 'rename_node', id: 'a', newId: 'client' });
    expect(renamed).toBe('kind sequence\nclient: a\nclient -> b [activate]\nnote over client, b: hi\nactivate client\ndeactivate client\n');
    // an implicit node renamed in a file with no declarations yet (graph too)
    expect(applyEdit('title "T"\na -> b\n', { op: 'rename_node', id: 'a', newId: 'client' })).toBe('title "T"\nclient: a\nclient -> b\n');
    const removed = applyEdit(s, { op: 'remove_node', id: 'a' });
    expect(removed).toBe('kind sequence\nb\nnote over b: hi\n');
    expect(parse(removed).diagram.diagnostics).toEqual([]);
  });

  it('refuses sequence edits on graphs, and names the ops for unknown ones', () => {
    expect(() => applyEdit('a -> b', { op: 'move_edge', id: 'a->b', index: 0 })).toThrow(/works on sequence diagrams/);
    expect(() => applyEdit('a -> b', { op: 'move_edg' } as never)).toThrow(/Unknown operation "move_edg" — did you mean "move_edge"/);
  });

  it('applies a batch an agent would send to build a flow', () => {
    const { source, diagnostics } = applyEdits('kind sequence\nuser: User [shape: person]\napi: API\ndb: DB [shape: cylinder]\n', [
      { op: 'add_edge', from: 'user', to: 'api', label: 'GET /orders', attrs: { activate: 'true' } },
      { op: 'add_edge', from: 'api', to: 'db', label: 'SELECT' },
      { op: 'add_edge', from: 'db', to: 'api', label: 'rows', arrow: '..>' },
      { op: 'add_edge', from: 'api', to: 'user', label: '200', arrow: '..>', attrs: { deactivate: 'true' } },
      { op: 'add_frame', frame: 'opt', label: 'cache miss', around: ['api->db', 'db->api'] },
      { op: 'add_note', participants: 'db', position: 'right of', text: 'read replica', in: 'opt1' },
      { op: 'set', key: 'autonumber', value: 'on' },
    ]);
    expect(diagnostics).toEqual([]);
    expect(source).toBe(
      'kind sequence\nautonumber\nuser: User [shape: person]\napi: API\ndb: DB [shape: cylinder]\nuser -> api: GET /orders [activate]\nopt "cache miss" {\n  api -> db: SELECT\n  db ..> api: rows\n  note right of db: read replica\n}\napi ..> user: 200 [deactivate]\n',
    );
  });
});

describe('sequence: nudge', () => {
  it('suggests kind sequence for graphs of numbered steps, and only those', () => {
    expect(sequenceNudge(parse('a -> b: 1. GET /login\nb -> c: 2. redirect\nc -> b: 3. code\nb -> a: 4. cookie').diagram)).toMatch(/kind sequence/);
    expect(sequenceNudge(parse('a -> b: 1) x\nb -> c: 2) y\nc -> a: Step 3: done').diagram)).toMatch(/kind sequence/);
    expect(sequenceNudge(parse('a -> b: 1. x\nb -> c: 2. y').diagram)).toBeUndefined();
    // cardinalities, address ranges and numbers that don't count up aren't steps
    expect(sequenceNudge(parse('users -> orders: 1:N\norders -> items: 1:N\nusers -> profile: 1:1').diagram)).toBeUndefined();
    expect(sequenceNudge(parse('a -> b: 10.0.1.0/24\nb -> c: 10.0.2.0/24\nc -> a: 10.0.3.0/24').diagram)).toBeUndefined();
    expect(sequenceNudge(parse('a -> b: 3. x\nb -> c: 2. y\nc -> a: 1. z').diagram)).toBeUndefined();
    expect(sequenceNudge(parse('a -> b: reads\nb -> c: writes\nc -> a: 3 retries').diagram)).toBeUndefined();
    expect(sequenceNudge(parse('kind sequence\na -> b: 1. x\nb -> c: 2. y\nc -> a: 3. z').diagram)).toBeUndefined();
  });
});
