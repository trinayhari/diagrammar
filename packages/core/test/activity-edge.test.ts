/**
 * Edge cases and bad input for `kind activity`: odd lane syntax, diagnostics and their hints, lane edits and the
 * formatting they keep, set kind both ways, and round trips through Mermaid, draw.io and Excalidraw.
 */
import { describe, expect, it } from 'vitest';
import {
  EXAMPLES,
  applyEdit,
  applyEdits,
  exportDrawio,
  exportExcalidraw,
  exportMermaid,
  importDot,
  importDrawio,
  importMermaid,
  layoutDiagram,
  parse,
  render,
  toActivity,
  type Box,
  type EditOp,
} from '../src/index.js';
import { generate } from './activity-gen.js';

const REFUND = EXAMPLES['activity-refund'].source;
const ONBOARDING = EXAMPLES['activity-onboarding'].source;
/** Diagnostics, leaving out the "Lane … has no steps" warning (tested in activity.test.ts): many cases here use empty lanes on purpose. */
const real = <T extends { message: string }>(ds: T[]) => ds.filter((d) => !/^Lane "[^"]+" has no steps$/.test(d.message));
const diags = (src: string) => real(parse(src).diagram.diagnostics);
const msgs = (src: string) => diags(src).map((d) => `${d.line} ${d.severity}: ${d.message}`);
const overlap = (a: Box, b: Box) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;

function editError(src: string, op: EditOp): { message: string; hint?: string } {
  try {
    applyEdit(src, op);
  } catch (e) {
    return { message: (e as Error).message, hint: (e as { hint?: string }).hint };
  }
  throw new Error(`expected ${op.op} to fail`);
}

describe('activity parser: lane syntax', () => {
  it('takes a lane with no label (titled by its id), and with a colon label', () => {
    const a = parse('kind activity\nlane ops {\n  x\n}').diagram;
    expect(real(a.diagnostics)).toEqual([]);
    expect(a.groups).toMatchObject([{ id: 'ops', label: 'ops', lane: true, parent: null }]);
    expect(a.nodes[0].parent).toBe('ops');
    const b = parse('kind activity\nlane ops: Operations team {\n  x\n}').diagram;
    expect(real(b.diagnostics)).toEqual([]);
    expect(b.groups[0].label).toBe('Operations team');
  });

  it('takes inline empty lanes, and lays each out as a band', async () => {
    const { diagram } = parse('kind activity\nlane a "A" {}\nlane b "B" {  }\nlane c "C" {\n  x\n}');
    expect(real(diagram.diagnostics)).toEqual([]);
    expect(diagram.groups.map((g) => g.id)).toEqual(['a', 'b', 'c']);
    const l = await layoutDiagram(diagram);
    expect(l.groups.a.h).toBeGreaterThan(20);
    expect(l.groups.b.y).toBeCloseTo(l.groups.a.y + l.groups.a.h, 5);
    expect(l.groups.c.y).toBeCloseTo(l.groups.b.y + l.groups.b.h, 5);
  });

  it('keeps braces, hashes and escaped quotes inside a quoted lane title', () => {
    const { diagram } = parse('kind activity\nlane x "A {weird} } # not a comment" {\n  a\n}\nlane y "Say \\"hi\\"" {\n  b\n}');
    expect(real(diagram.diagnostics)).toEqual([]);
    expect(diagram.groups.map((g) => g.label)).toEqual(['A {weird} } # not a comment', 'Say "hi"']);
    expect(diagram.nodes.map((n) => n.parent)).toEqual(['x', 'y']);
  });

  it('allows comments after a lane\'s opening and closing braces', () => {
    const { diagram } = parse('kind activity\nlane x "X" [color: amber] { # who asks\n  a // the first step\n} # end of x\nlane y "Y" { // second\n  b\n}\na -> b');
    expect(real(diagram.diagnostics)).toEqual([]);
    expect(diagram.groups.map((g) => [g.id, g.attrs.color])).toEqual([
      ['x', 'amber'],
      ['y', undefined],
    ]);
    expect(diagram.nodes.map((n) => [n.id, n.parent])).toEqual([
      ['a', 'x'],
      ['b', 'y'],
    ]);
  });

  it('reports an unclosed lane at its line, with a hint', () => {
    const [d] = diags('kind activity\nlane x "X" {\n  a\nlane y "Y" {\n  b\n}');
    expect(d.severity).toBe('error');
    expect(d.line).toBe(2);
    expect(d.hint).toContain('}');
  });

  it('reports a lane with no id, or no brace, with lane examples', () => {
    const [noId] = diags('kind activity\nlane "X" {\n}');
    expect(noId.message).toBe('Expected a lane id after "lane"');
    expect(noId.hint).toBe('Example: lane support "Support" {');
    const [noBrace] = diags('kind activity\nlane x "X"\n  a');
    expect(noBrace.message).toBe('Expected "{" to open lane "x"');
    expect(noBrace.hint).toBe('Example: lane x "Label" {');
  });

  it('reports a lane id that collides with a step id, either way round', () => {
    const inside = diags('kind activity\nlane review "Review" {\n  review: Review it\n}');
    expect(inside).toHaveLength(1);
    expect(inside[0]).toMatchObject({ severity: 'error', line: 3, message: 'Duplicate id "review"' });
    expect(inside[0].hint).toBeTruthy();
    const before = diags('kind activity\nlane a "A" {\n  ops: Do it\n}\nlane ops "Ops" {\n  x\n}');
    expect(before.some((d) => d.severity === 'error' && d.message === 'Duplicate id "ops"')).toBe(true);
    const twice = diags('kind activity\nlane a "A" {\n  x\n}\nlane a "Again" {\n  y\n}');
    expect(twice.some((d) => d.severity === 'error' && d.line === 5 && /Duplicate id "a"/.test(d.message))).toBe(true);
  });

  it('reads `lane` as a node id where it is not a lane block, in activity diagrams too', () => {
    const d = parse('kind activity\nlane x "X" {\n  lane: Fast lane\n  lane2\n}\nlane -> lane2').diagram;
    expect(real(d.diagnostics)).toEqual([]);
    expect(d.nodes.find((n) => n.id === 'lane')).toMatchObject({ label: 'Fast lane', parent: 'x' });
    expect(d.edges.map((e) => e.id)).toEqual(['lane->lane2']);
    expect(parse('kind activity\nlane [shape: start]\nlane -> b').diagram.nodes.find((n) => n.id === 'lane')!.shape).toBe('start');
  });

  it('errors on every lane block in a graph, and on lanes in an explicit `kind graph`', () => {
    const src = 'a -> b\nlane x "X" {\n  c\n}\ngroup g {\n  lane y {\n    d\n  }\n}';
    const errs = diags(src).filter((d) => d.severity === 'error');
    expect(errs.map((d) => d.line)).toEqual([2, 6]);
    for (const e of errs) expect(e.hint).toContain('kind activity');
    expect(diags('kind graph\nlane x {\n  a\n}')[0].message).toBe('"lane" is for activity diagrams');
  });

  it('takes `kind activity` written after the lanes', () => {
    const d = parse('# a comment first\nlane x "X" {\n  a\n}\nlane y "Y" {\n  b\n}\na -> b\nkind activity').diagram;
    expect(d.kind).toBe('activity');
    expect(d.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    expect(d.groups.every((g) => g.lane)).toBe(true);
  });

  it('warns about edges from a lane as well as to one, and still draws the rest', async () => {
    const src = 'kind activity\nlane a "A" {\n  x\n}\nlane b "B" {\n  y\n}\na -> y\nx -> b\nx -> y';
    expect(msgs(src)).toEqual(['8 warning: Edge "a->y" points at lane "a"; it isn\'t drawn', '9 warning: Edge "x->b" points at lane "b"; it isn\'t drawn']);
    const { svg } = await render(src);
    expect(svg).toContain('data-fd-id="x-&gt;y"');
    expect(svg).not.toContain('data-fd-id="a-&gt;y"');
    expect(svg).not.toContain('data-fd-id="x-&gt;b"');
  });

  it('does not ask for guards when a decision has one branch, or one guarded branch among several', () => {
    expect(diags('kind activity\nlane a {\n  d [shape: diamond]\n  x\n}\nd -> x')).toEqual([]);
    expect(diags('kind activity\nlane a {\n  d [shape: diamond]\n  x\n  y\n}\nd -> x: yes\nd -> y')).toEqual([]);
  });

  it('suggests a lane line that parses when the group title has quotes', () => {
    const [d] = diags('kind activity\ngroup a "Say \\"hi\\"" {\n  x\n}');
    expect(d.message).toBe('Write "lane" for a swimlane in an activity diagram');
    expect(real(parse(`kind activity\n${d.hint}\n  x\n}`).diagram.diagnostics)).toEqual([]);
  });

  it('gives a hint for text after an inline lane\'s closing brace', () => {
    const [d] = diags('kind activity\nlane a "A" {} extra');
    expect(d.message).toBe('Unexpected text after "}"');
    expect(d.hint).toBeTruthy();
  });

  it('gives every diagnostic a hint: hand-written bad input and 200 generated diagrams', () => {
    const bad = [
      'kind activity\nlane x {\n  a',
      'kind activity\nlane "X" {\n}',
      'kind activity\nlane x "X"\n  a',
      'kind activity\nlane x "X" {\n  a\n}\n}',
      'kind activity\nlane x "X" {\n  lane y "Y" {\n    b\n  }\n}',
      'kind activity\ngroup g {\n  a\n}\nstray\na -> missing\na -> g',
      'kind activity\nlane a {\n  d [shape: diamond]\n  x\n  y\n}\nd -> x\nd -> y',
      'kind activity\nlane a {\n  x\n}\nlayout {\n  x: 1, 2\n  nope: 3, 4\n}',
      'kind activity\nlane a {\n  x\n}\nlane a {\n  y\n}',
      'kind activity\nlane a [colour: red] {\n  x [shape: nope]\n}',
      'lane a "A" {\n  x\n}',
      'kind activity\nlane a "A" { x }',
    ];
    const sources = [...bad, ...Array.from({ length: 200 }, (_, i) => generate(i + 1))];
    let seen = 0;
    for (const src of sources)
      for (const d of diags(src)) {
        seen++;
        expect(d.hint?.trim(), `${d.message} in\n${src}`).toBeTruthy();
      }
    expect(seen).toBeGreaterThan(50);
  });
});

describe('activity layout: fork bars', () => {
  it('lays out a nested group in a lane (an error) without throwing, with a box around its steps', async () => {
    const { diagram } = parse('kind activity\nlane a "A" {\n  x\n  group inner "I" {\n    y\n  }\n}\nx -> y');
    const l = await layoutDiagram(diagram);
    const b = l.groups.inner;
    const y = l.nodes.y;
    expect(b.x <= y.x && b.y <= y.y && b.x + b.w >= y.x + y.w && b.y + b.h >= y.y + y.h).toBe(true);
  });

  it('keeps a fork bar inside its lane when nothing stretches it', async () => {
    const l = await layoutDiagram(parse('kind activity\nlane a "A" {\n  f [shape: fork]\n}').diagram);
    const f = l.nodes.f;
    const a = l.groups.a;
    expect(f.y).toBeGreaterThanOrEqual(a.y);
    expect(f.y + f.h).toBeLessThanOrEqual(a.y + a.h);
  });

  it('keeps unconnected fork bars in one lane apart', async () => {
    for (const src of ['kind activity\nlane a "A" {\n  f [shape: fork]\n  g [shape: fork]\n}', 'kind activity\nspacing 0.5\nlane a "A" {\n  f [shape: fork]\n  x\n}']) {
      const l = await layoutDiagram(parse(src).diagram);
      const [p, q] = Object.values(l.nodes);
      expect(overlap(p, q), src).toBe(false);
    }
  });

  it('keeps two fork bars that lead to one step apart', async () => {
    const l = await layoutDiagram(parse('kind activity\nlane l0 {\n  n0 [shape: fork]\n  n2 [shape: fork]\n}\nlane l1 {\n  n1\n}\nn2 -> n1\nn0 -> n1').diagram);
    expect(overlap(l.nodes.n0, l.nodes.n2)).toBe(false);
  });
});

describe('activity edits: lanes', () => {
  const SRC = `# Leading comment
kind activity
title "T"   # the title

# lanes
lane cust "Customer" [color: blue] {   # who asks
  # first
  start [shape: start]
  ask: Ask   // inline
}
lane ops "Ops" {}
lane fin: Finance {
    pay: Pay
}

start -> ask -> pay   # main flow
`;

  it('update_lane keeps the trailing comment and other lines, and patches attributes', () => {
    const out = applyEdit(SRC, { op: 'update_lane', id: 'cust', label: 'Client', attrs: { color: null, fill: 'red' } });
    expect(out.split('\n')[5]).toBe('lane cust "Client" [fill: red] {   # who asks');
    const rest = (s: string) => s.split('\n').filter((_, i) => i !== 5);
    expect(rest(out)).toEqual(rest(SRC));
  });

  it('update_lane keeps an inline lane inline, and rewrites a colon title as a quoted one', () => {
    expect(applyEdit(SRC, { op: 'update_lane', id: 'ops', label: 'Operations' })).toContain('\nlane ops "Operations" {}\n');
    const fin = applyEdit(SRC, { op: 'update_lane', id: 'fin', label: 'Money' });
    expect(fin).toContain('\nlane fin "Money" {\n    pay: Pay\n}');
    expect(real(parse(fin).diagram.diagnostics)).toEqual([]);
  });

  it('add_node into a lane follows the lane\'s own indentation', () => {
    const out = applyEdit(SRC, { op: 'add_node', id: 'y', label: 'Y', lane: 'fin' });
    expect(out).toContain('lane fin: Finance {\n    pay: Pay\n    y: Y\n}');
    expect(parse(out).diagram.nodes.find((n) => n.id === 'y')!.parent).toBe('fin');
  });

  it('add_node / update_node into an inline empty lane put the step in that lane', () => {
    const added = parse(applyEdit(SRC, { op: 'add_node', id: 'x', label: 'X', lane: 'ops' })).diagram;
    expect(added.nodes.find((n) => n.id === 'x')!.parent).toBe('ops');
    const moved = parse(applyEdit(SRC, { op: 'update_node', id: 'ask', lane: 'ops' })).diagram;
    expect(moved.nodes.find((n) => n.id === 'ask')!.parent).toBe('ops');
  });

  it('add_lane with a title full of quotes and braces writes it so it reads back the same', () => {
    const label = 'Legal "team" {x} # y';
    const out = applyEdit(SRC, { op: 'add_lane', id: 'legal', label, members: ['pay'] });
    const d = parse(out).diagram;
    expect(real(d.diagnostics)).toEqual([]);
    expect(d.groups.find((g) => g.id === 'legal')!.label).toBe(label);
    expect(d.nodes.find((n) => n.id === 'pay')!.parent).toBe('legal');
    // the other lanes and comments are untouched
    expect(out).toContain('lane cust "Customer" [color: blue] {   # who asks\n  # first');
    expect(out).toContain('start -> ask -> pay   # main flow');
  });

  it('add_lane ignores a parent (lanes are top level), and writes attrs', () => {
    const out = applyEdit('kind activity\nlane a {\n  x\n}', { op: 'add_lane', id: 'b', label: 'B', attrs: { color: 'amber' }, parent: 'a' } as EditOp);
    expect(out).toBe('kind activity\nlane a {\n  x\n}\nlane b "B" [color: amber] {\n}\n');
  });

  it('remove_lane keeps its steps (out of lanes, with warnings) and comments; keepMembers false drops steps and their edges', () => {
    const kept = applyEdit(SRC, { op: 'remove_lane', id: 'cust' });
    expect(kept).toContain('# first\nstart [shape: start]\nask: Ask   // inline\n');
    expect(msgs(kept)).toEqual([expect.stringMatching(/Step "start" is outside every lane/), expect.stringMatching(/Step "ask" is outside every lane/)]);
    const dropped = applyEdit(SRC, { op: 'remove_lane', id: 'cust', keepMembers: false });
    const d = parse(dropped).diagram;
    expect(d.nodes.map((n) => n.id)).toEqual(['pay']);
    expect(d.edges).toEqual([]);
    expect(real(d.diagnostics)).toEqual([]);
    expect(dropped).toContain('# Leading comment\nkind activity\ntitle "T"   # the title');
  });

  it('remove_group on a lane works as remove_lane', () => {
    expect(applyEdit(REFUND, { op: 'remove_group', id: 'finance' })).toBe(applyEdit(REFUND, { op: 'remove_lane', id: 'finance' }));
    expect(applyEdit(REFUND, { op: 'remove_group', id: 'finance', keepMembers: false })).toBe(applyEdit(REFUND, { op: 'remove_lane', id: 'finance', keepMembers: false }));
  });

  it('rename_node of a step renames its edges and keeps it in its lane', () => {
    const out = applyEdit(REFUND, { op: 'rename_node', id: 'review', newId: 'triage' });
    const d = parse(out).diagram;
    expect(real(d.diagnostics)).toEqual([]);
    expect(d.nodes.find((n) => n.id === 'triage')).toMatchObject({ parent: 'support', label: 'Review request' });
    expect(d.edges.map((e) => e.id)).toEqual(expect.arrayContaining(['request->triage', 'triage->ok', 'details->triage']));
    expect(out).not.toMatch(/\breview\b/);
    const e = editError(REFUND, { op: 'rename_node', id: 'review', newId: 'finance' });
    expect(e.message).toMatch(/already used/);
    expect(e.hint).toBeTruthy();
  });

  it('update_node with lane null takes a step out of every lane (with a warning), as group null does', () => {
    const a = applyEdit(REFUND, { op: 'update_node', id: 'review', lane: null });
    expect(a).toBe(applyEdit(REFUND, { op: 'update_node', id: 'review', group: null }));
    expect(msgs(a)).toEqual([expect.stringMatching(/Step "review" is outside every lane/)]);
    // lane and group may both be given when they agree
    expect(parse(applyEdit(REFUND, { op: 'update_node', id: 'review', lane: 'finance', group: 'finance' })).diagram.nodes.find((n) => n.id === 'review')!.parent).toBe('finance');
  });

  it('applies a batch: a new lane, steps in it, a guarded edge; and fails whole when one op is bad', () => {
    const res = applyEdits(REFUND, [
      { op: 'add_lane', id: 'legal', label: 'Legal' },
      { op: 'add_node', id: 'check', label: 'Legal check', lane: 'legal' },
      { op: 'add_edge', from: 'ok', to: 'check', label: 'disputed' },
      { op: 'update_node', id: 'reject', lane: 'legal' },
    ]);
    expect(real(res.diagnostics)).toEqual([]);
    const d = parse(res.source).diagram;
    expect(d.nodes.filter((n) => n.parent === 'legal').map((n) => n.id).sort()).toEqual(['check', 'reject']);
    expect(() => applyEdits(REFUND, [{ op: 'add_lane', id: 'legal' }, { op: 'remove_lane', id: 'nope' }])).toThrow(/Operation 2 \(remove_lane\)/);
  });

  it('refuses lane ops on a graph, with a hint to set the kind', () => {
    const g = 'a -> b\ngroup g {\n  c\n}';
    for (const op of [
      { op: 'add_lane', id: 'l' },
      { op: 'update_lane', id: 'g', label: 'x' },
      { op: 'remove_lane', id: 'g' },
    ] as EditOp[]) {
      const e = editError(g, op);
      expect(e.message).toBe(`${op.op} is for activity diagrams`);
      expect(e.hint).toContain('"set", key: "kind", value: "activity"');
    }
  });

  it('lane on add_node in a graph works as group, or its error leads to setting the kind', () => {
    const g = 'a -> b\ngroup g {\n  c\n}';
    let out: string | undefined;
    let hint: string | undefined;
    try {
      out = applyEdit(g, { op: 'add_node', id: 'z', lane: 'g' });
    } catch (e) {
      hint = (e as { hint?: string }).hint;
    }
    if (out !== undefined) expect(out).toBe(applyEdit(g, { op: 'add_node', id: 'z', group: 'g' }));
    else expect(hint).toMatch(/kind/);
  });

  it('refuses update_lane / remove_lane on a group inside a lane', () => {
    const src = 'kind activity\nlane a {\n  x\n  group inner "I" {\n    y\n  }\n}';
    for (const op of [{ op: 'update_lane', id: 'inner', label: 'Z' }, { op: 'remove_lane', id: 'inner' }] as EditOp[]) {
      const e = editError(src, op);
      expect(e.message).toBe('"inner" is a group inside lane "a", not a lane');
      expect(e.hint).toContain('update_group');
    }
  });

  // Regression: update_group {parent} nested a lane, leaving an error.
  it('refuses to nest a lane with update_group, as add_group does', () => {
    const e = editError('kind activity\nlane a {\n  x\n}\nlane b {\n  y\n}', { op: 'update_group', id: 'b', parent: 'a' });
    expect(e.message).toMatch(/can't be nested/);
    expect(e.hint).toBeTruthy();
  });

  // Regression: moving a lane into itself failed with no hint.
  it('gives a hint when a lane is moved into itself', () => {
    const e = editError('kind activity\nlane a {\n  x\n}', { op: 'update_group', id: 'a', parent: 'a' });
    expect(e.hint).toBeTruthy();
  });
});

describe('activity edits: set kind', () => {
  it('set kind activity on a graph puts the kind first (after leading comments) and its groups become lanes', () => {
    const out = applyEdit('# Process\ntitle "P"\ngroup a "A" {\n  x\n}\ngroup b "B" {\n  y\n}\nx -> y', { op: 'set', key: 'kind', value: 'activity' });
    expect(out.split('\n').slice(0, 3)).toEqual(['# Process', 'kind activity', 'title "P"']);
    // Only the block keywords may change (`group` becomes `lane`).
    expect(out.replace(/^lane /gm, 'group ')).toBe('# Process\nkind activity\ntitle "P"\ngroup a "A" {\n  x\n}\ngroup b "B" {\n  y\n}\nx -> y\n');
    const d = parse(out).diagram;
    expect(d.groups.every((g) => g.lane)).toBe(true);
    expect(d.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
  });

  it('set kind activity on an activity diagram changes nothing; an unknown kind is refused with a hint', () => {
    expect(applyEdit(REFUND, { op: 'set', key: 'kind', value: 'activity' })).toBe(REFUND);
    const e = editError(REFUND, { op: 'set', key: 'kind', value: 'activty' });
    expect(e.message).toMatch(/Unknown diagram kind "activty"/);
    expect(e.hint).toContain('activity');
  });

  // Regression: set kind graph / null left the `lane` lines, each an error in a graph.
  it('set kind graph / null on an activity diagram leaves a valid graph', () => {
    for (const value of ['graph', null]) {
      const out = applyEdit(REFUND, { op: 'set', key: 'kind', value });
      expect(diags(out).filter((d) => d.severity === 'error'), String(value)).toEqual([]);
    }
  });

  it('refuses move only in activity diagrams: after set kind graph it is a pin again', () => {
    expect(editError(REFUND, { op: 'move', id: 'review', x: 1, y: 1 }).message).toMatch(/laid out automatically/);
    const g = applyEdit('kind activity\na -> b', { op: 'set', key: 'kind', value: 'graph' });
    expect(applyEdit(g, { op: 'move', id: 'a', x: 1, y: 1 })).toContain('layout {');
  });
});

describe('activity interop: round trips', () => {
  const sameDiagram = (src: string, back: string) => {
    const a = parse(src).diagram;
    const b = parse(back).diagram;
    expect(b.kind).toBe('activity');
    expect(b.direction).toBe(a.direction);
    expect(b.title).toBe(a.title);
    expect(b.groups.map((g) => [g.id, g.label, true])).toEqual(a.groups.map((g) => [g.id, g.label, g.lane]));
    for (const n of a.nodes) {
      const m = b.nodes.find((x) => x.id === n.id);
      expect(m, n.id).toBeTruthy();
      expect([m!.parent, m!.shape], n.id).toEqual([n.parent, n.shape]);
      if (!['start', 'final', 'bar'].includes(n.shape)) expect(m!.label, n.id).toBe(n.label);
    }
    expect(b.edges.map((e) => [e.id, e.label ?? null, e.style]).sort()).toEqual(a.edges.map((e) => [e.id, e.label ?? null, e.style]).sort());
  };

  it('Mermaid: onboarding (forks, a note on a dotted line) comes back the same through exportMermaid → importMermaid → toActivity', () => {
    const res = toActivity(importMermaid(exportMermaid(parse(ONBOARDING).diagram)));
    expect(diags(res.source)).toEqual([]);
    sameDiagram(ONBOARDING, res.source);
  });

  it('Mermaid: direction down and up survive the round trip', () => {
    for (const dir of ['down', 'up', 'left']) {
      const src = REFUND.replace('kind activity', `kind activity\ndirection ${dir}`);
      const back = parse(toActivity(importMermaid(exportMermaid(parse(src).diagram))).source).diagram;
      expect(back.direction, dir).toBe(dir);
    }
  });

  it('draw.io: an exported activity diagram imports back with its groups and exact shapes; toActivity makes them lanes', async () => {
    for (const src of [REFUND, ONBOARDING, REFUND.replace('kind activity', 'kind activity\ndirection down')]) {
      const { diagram } = parse(src);
      const xml = exportDrawio(diagram, await layoutDiagram(diagram));
      const imp = await importDrawio(xml);
      const g = parse(imp.source).diagram;
      expect(g.groups.map((x) => x.id)).toEqual(diagram.groups.map((x) => x.id));
      for (const n of diagram.nodes) expect([g.nodes.find((m) => m.id === n.id)?.shape, g.nodes.find((m) => m.id === n.id)?.parent], n.id).toEqual([n.shape, n.parent]);
      const act = toActivity(imp);
      const d = parse(act.source).diagram;
      expect(d.kind).toBe('activity');
      expect(d.positions).toEqual({});
      expect(act.source).not.toContain('layout {');
      expect(d.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
      expect(d.groups.every((x) => x.lane)).toBe(true);
    }
  });

  it('draw.io: lanes are swimlane cells with the drawing\'s own geometry, steps inside them', async () => {
    const { diagram } = parse(REFUND);
    const layout = await layoutDiagram(diagram);
    const xml = exportDrawio(diagram, layout);
    for (const g of diagram.groups) {
      const cell = new RegExp(`<mxCell id="${g.id}"[^>]*style="([^"]*)"[^>]*>\\s*<mxGeometry x="([-\\d.]+)" y="([-\\d.]+)" width="([\\d.]+)" height="([\\d.]+)"`).exec(xml);
      expect(cell, g.id).toBeTruthy();
      expect(cell![1]).toContain('swimlane;');
      expect(cell![1]).toContain('fdLane=1');
      expect(Number(cell![4])).toBeCloseTo(layout.groups[g.id].w, 0);
      expect(Number(cell![5])).toBeCloseTo(layout.groups[g.id].h, 0);
    }
    for (const n of diagram.nodes) expect(xml, n.id).toMatch(new RegExp(`<mxCell id="${n.id}"[^>]*parent="${n.parent}"`));
  });

  it('Excalidraw: the scene is valid JSON with unique ids, finite numbers and bindings that point at real elements', async () => {
    const sources = [REFUND, ONBOARDING, ...['down', 'left', 'up'].map((d) => ONBOARDING.replace('kind activity', `kind activity\ndirection ${d}`)), ...[3, 17, 42, 99].map((s) => generate(s))];
    for (const src of sources) {
      const { diagram } = parse(src);
      const scene = JSON.parse(exportExcalidraw(diagram, await layoutDiagram(diagram)));
      expect(scene.type).toBe('excalidraw');
      const els: Record<string, unknown>[] = scene.elements;
      const byId = new Map(els.map((e) => [e.id as string, e]));
      expect(byId.size, 'unique ids').toBe(els.length);
      for (const e of els) {
        for (const k of ['x', 'y', 'width', 'height', 'angle']) expect(Number.isFinite(e[k]), `${e.id}.${k}`).toBe(true);
        if (e.points) for (const p of e.points as number[][]) expect(p.every(Number.isFinite), `${e.id} points`).toBe(true);
        if (e.containerId) {
          const c = byId.get(e.containerId as string) as { boundElements: { id: string }[] } | undefined;
          expect(c, `${e.id} container`).toBeTruthy();
          expect(c!.boundElements.some((b) => b.id === e.id), `${e.id} bound in its container`).toBe(true);
        }
        for (const k of ['startBinding', 'endBinding']) {
          const b = e[k] as { elementId: string } | null;
          if (!b) continue;
          const t = byId.get(b.elementId) as { boundElements: { id: string }[] } | undefined;
          expect(t, `${e.id}.${k}`).toBeTruthy();
          expect(t!.boundElements.some((x) => x.id === e.id)).toBe(true);
        }
      }
      // Fractional indexes in paint order.
      const idx = els.map((e) => e.index as string);
      expect([...idx].sort()).toEqual(idx);
      // One band and one header per lane, and an arrow per drawn edge.
      const lanes = diagram.groups.filter((g) => !g.parent);
      expect(els.filter((e) => String(e.id).startsWith('lanehead-'))).toHaveLength(lanes.length);
      const ids = new Set(diagram.nodes.map((n) => n.id));
      expect(els.filter((e) => e.type === 'arrow')).toHaveLength(diagram.edges.filter((e) => ids.has(e.from) && ids.has(e.to)).length);
    }
  });
});

describe('activity interop: toActivity', () => {
  it('leaves an activity diagram as it is (idempotent), and a twice-converted import too', () => {
    expect(toActivity({ source: REFUND, warnings: [] })).toEqual({ source: REFUND, warnings: [] });
    const once = toActivity(importMermaid('flowchart LR\n  subgraph a [A]\n    s((Start)) --> x\n  end\n  x --> e((End))'));
    const twice = toActivity(once);
    expect(twice.source).toBe(once.source);
  });

  it('returns empty and blank input unchanged, and gives an activity diagram for a DOT file with no clusters', () => {
    expect(toActivity({ source: '', warnings: [] })).toEqual({ source: '', warnings: [] });
    expect(toActivity({ source: '  \n\n', warnings: ['w'] })).toEqual({ source: '  \n\n', warnings: ['w'] });
    const r = toActivity(importDot('digraph { a -> b -> c }'));
    expect(r.source.startsWith('kind activity\n')).toBe(true);
    expect(r.warnings.join(' ')).toMatch(/no subgraphs/);
    expect(real(parse(r.source).diagram.diagnostics)).toEqual([]);
  });

  it('replaces an existing kind line rather than adding a second', () => {
    const r = toActivity({ source: '# c\nkind graph\ntitle "T"\ngroup a "A" {\n  x\n}', warnings: [] });
    expect(r.source.match(/^kind /gm)).toHaveLength(1);
    expect(parse(r.source).diagram.kind).toBe('activity');
    expect(real(parse(r.source).diagram.diagnostics)).toEqual([]);
  });

  it('turns DOT clusters into lanes, unwrapping nested ones, and marks start/end circles', () => {
    const dot = 'digraph G {\n  subgraph cluster_a { label="A"; start [shape=circle]; x; subgraph cluster_in { label="In"; y; } }\n  subgraph cluster_b { label="B"; fin [shape=doublecircle, label="end"]; }\n  start -> x -> y -> fin;\n}';
    const r = toActivity(importDot(dot));
    const d = parse(r.source).diagram;
    expect(real(d.diagnostics)).toEqual([]);
    expect(d.groups.map((g) => g.id)).toEqual(['a', 'b']);
    expect(d.nodes.map((n) => [n.id, n.parent, n.shape])).toEqual([
      ['start', 'a', 'start'],
      ['x', 'a', 'rounded'],
      ['y', 'a', 'rounded'],
      ['fin', 'b', 'final'],
    ]);
  });

  it('does not mark a step named start that something leads to, or an end that leads on', () => {
    const r = toActivity({ source: 'group a {\n  start: Start [shape: circle]\n  end: End [shape: circle]\n}\nend -> start\nstart -> x', warnings: [] });
    const d = parse(r.source).diagram;
    expect(d.nodes.find((n) => n.id === 'start')!.shape).toBe('circle');
    expect(d.nodes.find((n) => n.id === 'end')!.shape).toBe('circle');
  });

  it('marks start/end on a node line whose attributes do not start with shape', () => {
    for (const src of [importMermaid('flowchart LR\n  subgraph a [A]\n    s[Start] --> x[Ask]\n  end\n  style s fill:#f9f').source, 'group a {\n  s: Start [color: red, shape: circle]\n}\ns -> x']) {
      const d = parse(toActivity({ source: src, warnings: [] }).source).diagram;
      expect(d.diagnostics.filter((x) => x.severity === 'error'), src).toEqual([]);
      expect(d.nodes.find((n) => n.id === 's')).toMatchObject({ shape: 'start', parent: 'a' });
    }
  });

  it('marks start/end on a node line with a trailing comment', () => {
    const r = toActivity({ source: 'group a {\n  s: Start # entry point\n}\ns -> x', warnings: [] });
    expect(r.warnings.join(' ')).toMatch(/Drew s/);
    expect(parse(r.source).diagram.nodes.find((n) => n.id === 's')!.shape).toBe('start');
  });
});
