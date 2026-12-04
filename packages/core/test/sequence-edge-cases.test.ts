/**
 * Sequence diagrams, trying hard to break them: parser edge cases, layout invariants on many seeded random
 * diagrams, and every edit op with odd inputs.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  EditError,
  applyEdit,
  applyEdits,
  describe as describeDiagram,
  layoutBounds,
  layoutDiagram,
  parse,
  render,
  renderSvg,
  type Box,
  type Diagram,
  type Layout,
  type Point,
} from '../src/index.js';
import { WORDS, generate, rng } from './sequence-gen.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const errorsOf = (d: Diagram) => d.diagnostics.filter((x) => x.severity === 'error');

const clean = (src: string) => {
  const d = parse(src).diagram;
  expect(d.diagnostics, `${src}\n→ ${JSON.stringify(d.diagnostics)}`).toEqual([]);
  return d;
};

const noErrors = (src: string) => {
  const d = parse(src).diagram;
  expect(errorsOf(d), `${src}\n→ ${JSON.stringify(errorsOf(d))}`).toEqual([]);
  return d;
};

/** Every number anywhere in a value (layouts are plain objects). */
function numbers(v: unknown, path = '$', out: Array<[string, number]> = []): Array<[string, number]> {
  if (typeof v === 'number') out.push([path, v]);
  else if (Array.isArray(v)) v.forEach((x, i) => numbers(x, `${path}[${i}]`, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) numbers(x, `${path}.${k}`, out);
  return out;
}

function expectFinite(layout: Layout, what: string) {
  const bad = numbers(layout).filter(([, n]) => !Number.isFinite(n));
  expect(bad, what).toEqual([]);
}

const EPS = 0.51;
const pt = (p: Point): Box => ({ x: p.x, y: p.y, w: 0, h: 0 });
const inside = (a: Box, b: Box) => a.x >= b.x - EPS && a.y >= b.y - EPS && a.x + a.w <= b.x + b.w + EPS && a.y + a.h <= b.y + b.h + EPS;
const overlap = (a: Box, b: Box) => a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS && a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS;

/** Throws an EditError that has a hint. */
function refuses(src: string, op: Parameters<typeof applyEdit>[1], message?: RegExp) {
  let err: unknown;
  try {
    applyEdit(src, op);
  } catch (e) {
    err = e;
  }
  expect(err, `${JSON.stringify(op)} should be refused`).toBeInstanceOf(EditError);
  const e = err as EditError;
  expect(e.hint, `${JSON.stringify(op)}: ${e.message}`).toBeTruthy();
  expect(e.hint!.length).toBeGreaterThan(10);
  if (message) expect(e.message).toMatch(message);
  return e;
}

/** Applies and requires a result with zero parse errors. */
function edits(src: string, op: Parameters<typeof applyEdit>[1]) {
  const out = applyEdit(src, op);
  const d = parse(out).diagram;
  expect(errorsOf(d), `${JSON.stringify(op)}\n${out}`).toEqual([]);
  return out;
}

// ---------------------------------------------------------------------------
// Parser edge cases
// ---------------------------------------------------------------------------

describe('sequence edge cases: parser', () => {
  it('reads trailing comments on frame, branch, closing, note and activation lines', () => {
    const d = clean(
      'kind sequence # the kind\nalt "ok" { # first\n  a -> b: x # msg\n} else "no" { // second\n  b -> a\n} # done\nloop retry "3x" {  // named\n  a -> b\n}\nnote over a, b: hi # trailing\nactivate a # on\ndeactivate a // off\n',
    );
    expect(d.sequence!.frames.map((f) => [f.id, f.label, f.branches.map((b) => b.label)])).toEqual([
      ['alt1', 'ok', ['no']],
      ['retry', '3x', []],
    ]);
    expect(d.sequence!.notes[0].text).toBe('hi');
    expect(d.edges[0].label).toBe('x');
    expect(d.sequence!.steps.map((s) => s.type)).toEqual(['frame', 'message', 'branch', 'message', 'end', 'frame', 'message', 'end', 'note', 'activate', 'deactivate']);
  });

  it('keeps comment-only lines inside frames and between sections', () => {
    const d = clean('kind sequence\nalt "ok" {\n  # why\n  a -> b\n  // more\n} else "no" {\n  # nothing here\n}\n');
    expect(d.sequence!.frames[0].branches).toHaveLength(1);
    expect(d.edges).toHaveLength(1);
  });

  it('keeps "{", "[" and "#" inside quoted labels, guards and notes', () => {
    const d = clean('kind sequence\na -> b: "x { y [z] # w // v"\nalt "a { b" {\n  a -> b\n} else "c [d] # e" {\n  b -> a\n}\nloop "[x] // y" {\n  a -> b\n}\nnote over a: "{[#]}"\nnote right of b: "50% # of users"\n');
    expect(d.edges[0].label).toBe('x { y [z] # w // v');
    expect(d.sequence!.frames.map((f) => f.label)).toEqual(['a { b', '[x] // y']);
    expect(d.sequence!.frames[0].branches[0].label).toBe('c [d] # e');
    expect(d.sequence!.notes.map((n) => n.text)).toEqual(['{[#]}', '50% # of users']);
  });

  it('turns \\n into line breaks in messages, notes, guards and section labels', () => {
    const d = clean('kind sequence\na -> b: one\\ntwo\nnote over a: x\\ny\nalt "p\\nq" {\n  a -> b: "quoted\\nbreak"\n} else "r\\ns" {\n}\n');
    expect(d.edges.map((e) => e.label)).toEqual(['one\ntwo', 'quoted\nbreak']);
    expect(d.sequence!.notes[0].text).toBe('x\ny');
    expect(d.sequence!.frames[0].label).toBe('p\nq');
    expect(d.sequence!.frames[0].branches[0].label).toBe('r\ns');
  });

  it('reads CRLF line endings exactly like LF', () => {
    const lf = 'kind sequence\ntitle "T"\nautonumber 5\nalt "ok" {\n  a -> b: x [activate]\n  b ..> a: y [deactivate]\n} else "no" {\n  b ..> a: z\n}\nnote over a, b: hi\nactivate a\ndeactivate a\n';
    const a = clean(lf);
    const b = clean(lf.replace(/\n/g, '\r\n'));
    expect(b.sequence).toEqual(a.sequence);
    // the same warnings, at the same places
    const warned = 'kind sequence\na -> b\nalt "ok" {\n  b ..> a: y [deactivate]\n}\nnote over zz: x\n';
    expect(parse(warned.replace(/\n/g, '\r\n')).diagram.diagnostics).toEqual(parse(warned).diagram.diagnostics);
    expect(b.edges.map((e) => [e.id, e.label])).toEqual(a.edges.map((e) => [e.id, e.label]));
    expect(b.sequence!.notes[0].text).toBe('hi');
    expect(b.sequence!.frames[0].label).toBe('ok');
  });

  it('reads tabs as whitespace everywhere', () => {
    const d = clean('kind sequence\n\talt\t"ok"\t{\n\t\ta\t->\tb:\tx\n\t}\telse\t"no"\t{\n\t}\nnote\tover\ta,\tb:\thi\nactivate\ta\ndeactivate\ta\n');
    expect(d.sequence!.frames[0].branches[0].label).toBe('no');
    expect(d.sequence!.notes[0]).toMatchObject({ participants: ['a', 'b'], text: 'hi' });
    expect(d.edges[0].label).toBe('x');
  });

  it('nests frames 30 deep and lays them out inside each other', async () => {
    const depth = 30;
    const ops = ['alt', 'opt', 'loop', 'par', 'break', 'critical'];
    let src = 'kind sequence\n';
    for (let i = 0; i < depth; i++) src += '  '.repeat(i) + `${ops[i % ops.length]} "level ${i}" {\n`;
    src += '  '.repeat(depth) + 'a -> b: deep\n';
    for (let i = depth - 1; i >= 0; i--) src += '  '.repeat(i) + '}\n';
    const d = clean(src);
    expect(d.sequence!.frames).toHaveLength(depth);
    for (let i = 1; i < depth; i++) expect(d.sequence!.frames[i].parent).toBe(d.sequence!.frames[i - 1].id);
    const l = await layoutDiagram(d);
    expectFinite(l, 'deep');
    const boxes = new Map(l.extras!.frames!.map((f) => [f.id, f.box]));
    for (let i = 1; i < depth; i++) {
      const f = d.sequence!.frames[i];
      expect(inside(boxes.get(f.id)!, boxes.get(f.parent!)!), f.id).toBe(true);
    }
    for (const p of l.edges['a->b'].points) expect(inside(pt(p), boxes.get(d.sequence!.frames[depth - 1].id)!)).toBe(true);
  });

  it('accepts empty frames and empty sections (warnings with hints at most), and lays them out', async () => {
    const d = noErrors('kind sequence\na -> b\nalt {\n}\nloop "x" {\n}\npar "a" {\n} and {\n} and "c" {\n}\ncritical {\n  a -> b\n} option "t" {\n}\n');
    for (const w of d.diagnostics) expect(w.hint, w.message).toBeTruthy();
    expect(d.sequence!.frames.map((f) => [f.id, f.branches.length])).toEqual([
      ['alt1', 0],
      ['loop1', 0],
      ['par1', 2],
      ['critical1', 1],
    ]);
    const l = await layoutDiagram(d);
    expectFinite(l, 'empty frames');
    for (const f of l.extras!.frames!) {
      expect(f.box.w, f.id).toBeGreaterThan(0);
      expect(f.box.h, f.id).toBeGreaterThan(0);
      for (const dv of f.dividers) expect(dv.y > f.box.y && dv.y < f.box.y + f.box.h, f.id).toBe(true);
    }
  });

  // Bug: `opt "y" {}` (an empty frame on one line) is an error, while `group g {}` is fine; the hint ("Put each
  // message on its own line") doesn't fit either.
  it('accepts an empty frame written on one line, like an empty group', () => {
    noErrors('kind sequence\ngroup g {}\nopt "y" {}\nloop {}\na -> b\n');
  });

  it('says a frame can\'t be inside a group, and recovers at the closing braces', () => {
    const d = parse('kind sequence\ngroup g {\n  a\n  alt "x" {\n    a -> b\n  }\n}\nb -> a\n').diagram;
    const errs = errorsOf(d);
    expect(errs[0].message).toMatch(/can't be inside a group/);
    expect(errs[0].hint).toMatch(/close the group/);
    // the next lines still parse: the message after the group is read
    expect(d.edges.map((e) => e.id)).toContain('b->a');
  });

  it('closes a frame with the "}" that ends its last section, then a group "}" is unexpected', () => {
    const d = parse('kind sequence\ngroup g {\n  a\n}\nalt "x" {\n  a -> b\n}\n}\n').diagram;
    expect(errorsOf(d)).toHaveLength(1);
    expect(errorsOf(d)[0]).toMatchObject({ line: 8, message: 'Unexpected "}"' });
    expect(errorsOf(d)[0].hint).toMatch(/no open group or frame/);
  });

  it('reports a frame left open inside another one, naming the inner frame', () => {
    const d = parse('kind sequence\nloop "outer" {\n  alt "inner" {\n    a -> b\n}\n').diagram;
    const errs = errorsOf(d);
    expect(errs).toHaveLength(1);
    expect(errs[0].message).toMatch(/"loop" frame is never closed/);
    expect(errs[0].line).toBe(2);
  });

  it('reads keywords as participant ids in every position of a message, note and activation', () => {
    const kws = ['alt', 'opt', 'loop', 'par', 'break', 'critical', 'note', 'over', 'left', 'right', 'of', 'activate', 'deactivate', 'else', 'and', 'option', 'autonumber', 'mirror', 'title', 'group', 'end'];
    const lines = ['kind sequence'];
    for (let i = 0; i < kws.length; i++) lines.push(`${kws[i]} -> ${kws[(i + 1) % kws.length]}: m${i}`);
    for (let i = 0; i < kws.length; i++) lines.push(`${kws[i]} ..> ${kws[i]}: self${i}`);
    for (const k of kws) lines.push(`note over ${k}: on ${k}`, `note left of ${k}: l`, `note right of ${k}: r`, `activate ${k}`, `deactivate ${k}`);
    lines.push(`note over ${kws.join(', ')}: all`);
    const d = clean(lines.join('\n'));
    expect(d.sequence!.participants).toEqual(kws);
    expect(d.edges).toHaveLength(2 * kws.length);
    expect(d.sequence!.notes).toHaveLength(3 * kws.length + 1);
    expect(d.sequence!.notes[d.sequence!.notes.length - 1].participants).toEqual(kws);
    expect(d.sequence!.frames).toEqual([]);
  });

  it('reads keywords as participant ids in declarations with a label or attributes', () => {
    const d = clean('kind sequence\nalt: Alt\nnote: Note [shape: cylinder]\nloop: "Loop"\nactivate: Act\nend: End\nover: Over\nalt -> note: x\n');
    expect(d.sequence!.participants).toEqual(['alt', 'note', 'loop', 'activate', 'end', 'over']);
    expect(d.nodes.find((n) => n.id === 'note')!.shape).toBe('cylinder');
  });

  // Bug: a bare declaration line of a participant named like a frame operator (`alt`) is read as a frame without
  // "{" (a graph reads it as a node). Either declare it, or say how to (alt: Label) in the hint.
  it('reads a bare "loop" or "alt" line as a participant declaration (or hints to write "loop: Label")', () => {
    const d = parse('kind sequence\nloop\nalt\nloop -> alt: x\n').diagram;
    const errs = errorsOf(d);
    if (errs.length) expect(errs[0].hint).toMatch(/loop: /);
    else expect(d.sequence!.participants).toEqual(['loop', 'alt']);
  });

  it('reads Note / NOTE / note Right Of in any case', () => {
    const d = clean('kind sequence\na -> b\nNote over a: x\nNOTE left of a: y\nnote Right Of b: z\nNote OVER a, b: w\n');
    expect(d.sequence!.notes.map((n) => [n.position, n.participants, n.text])).toEqual([
      ['over', ['a'], 'x'],
      ['left of', ['a'], 'y'],
      ['right of', ['b'], 'z'],
      ['over', ['a', 'b'], 'w'],
    ]);
  });

  it('draws a note over 3+ participants (in any order) across all of them', async () => {
    const d = clean('kind sequence\na\nb\nc\nd\na -> b\nnote over a, b, c, d: four\nnote over d, b: reversed\nnote over c, a, d: unordered\n');
    expect(d.sequence!.notes.map((n) => n.participants)).toEqual([
      ['a', 'b', 'c', 'd'],
      ['d', 'b'],
      ['c', 'a', 'd'],
    ]);
    const l = await layoutDiagram(d);
    const cx = (id: string) => l.nodes[id].x + l.nodes[id].w / 2;
    const notes = new Map(l.extras!.notes!.map((n) => [n.id, n.box]));
    const spans = (id: string, ids: string[]) => {
      const b = notes.get(id)!;
      for (const p of ids) expect(b.x <= cx(p) && b.x + b.w >= cx(p), `${id} over ${p}`).toBe(true);
    };
    spans('note1', ['a', 'b', 'c', 'd']);
    spans('note2', ['b', 'c', 'd']);
    spans('note3', ['a', 'b', 'c', 'd']);
  });

  it('warns about unknown participants in notes and activation lines, keeping the rest, with hints', async () => {
    const d = parse('kind sequence\napi -> db\nnote over zz: x\nnote over api, zz: y\nactivate qq\ndeactivate qq\nnote left of dbb: z\n').diagram;
    expect(errorsOf(d)).toEqual([]);
    const warns = d.diagnostics.filter((x) => x.severity === 'warning');
    expect(warns).toHaveLength(5);
    for (const w of warns) expect(w.hint, w.message).toBeTruthy();
    expect(warns.find((w) => w.line === 7)!.hint).toMatch(/Did you mean "db"/);
    // ids count note lines: the kept one is still note2
    expect(d.sequence!.notes.map((n) => [n.id, n.participants])).toEqual([['note2', ['api']]]);
    const l = await layoutDiagram(d);
    expectFinite(l, 'unknown participants');
    expect(l.extras!.bars).toEqual([]);
  });

  it('accepts the kind line after a title and comments; frames before it are a graph error with a hint', () => {
    const d = clean('# my flow\ntitle "Login"\n\nkind sequence\na -> b\nalt "ok" {\n  b -> a\n}\n');
    expect(d.kind).toBe('sequence');
    expect(d.sequence!.frames).toHaveLength(1);
    const early = parse('alt "ok" {\n  a -> b\n}\nkind sequence\n').diagram;
    expect(errorsOf(early).length).toBeGreaterThan(0);
    expect(errorsOf(early)[0].hint).toMatch(/kind sequence/);
  });

  it('refuses a second kind line, with a hint, and stays a sequence diagram', () => {
    for (const second of ['kind sequence', 'kind graph', 'kind Sequence']) {
      const d = parse(`kind sequence\n${second}\na -> b\nalt "x" {\n  a -> b\n}\n`).diagram;
      const errs = errorsOf(d);
      expect(errs, second).toHaveLength(1);
      expect(errs[0].message).toMatch(/already has a kind/);
      expect(errs[0].hint).toBeTruthy();
      expect(d.kind).toBe('sequence');
      expect(d.sequence!.frames).toHaveLength(1);
    }
  });

  it('reads "kind SEQUENCE" in any case', () => {
    const d = clean('kind SEQUENCE\nalt "x" {\n  a -> b\n}\n');
    expect(d.kind).toBe('sequence');
    expect(d.sequence!.frames).toHaveLength(1);
  });

  it('handles a source with only comments, blank lines and the kind', async () => {
    for (const src of ['kind sequence\n', 'kind sequence\n\n\n# nothing\n', 'kind sequence\r\n', 'kind sequence\nautonumber\nmirror on\n']) {
      const d = clean(src);
      const l = await layoutDiagram(d);
      expectFinite(l, JSON.stringify(src));
      const { svg } = await render(src);
      expect(svg).not.toMatch(/NaN|Infinity/);
    }
  });

  it('lays out 300 messages between 40 participants fast, with no NaN or Infinity', async () => {
    const P = 40;
    const lines = ['kind sequence', 'autonumber', 'mirror on'];
    for (let i = 0; i < P; i++) lines.push(`p${i}: Participant ${i}${i % 7 === 0 ? ' [shape: cylinder]' : ''}`);
    let open = 0;
    for (let i = 0; i < 300; i++) {
      if (i % 25 === 0) {
        lines.push(`loop "batch ${i}" {`);
        open++;
      }
      const a = (i * 7) % P;
      const b = (i * 13 + 5) % P;
      lines.push(`${'  '.repeat(open)}p${a} ${i % 3 ? '->' : '..>'} p${b}: message number ${i} with a fairly long label${i % 11 === 0 ? ' [activate]' : ''}`);
      if (i % 25 === 24) {
        lines.push('}');
        open--;
      }
      if (i % 30 === 0) lines.push(`${'  '.repeat(open)}note over p${a}, p${(a + 3) % P}: note ${i}`);
    }
    const src = lines.join('\n');
    const t0 = performance.now();
    const d = parse(src).diagram;
    expect(errorsOf(d)).toEqual([]);
    const l = await layoutDiagram(d);
    const svg = renderSvg(d, l);
    const ms = performance.now() - t0;
    expect(ms, `parse + layout + render took ${ms.toFixed(0)} ms`).toBeLessThan(1000);
    expect(d.edges).toHaveLength(300);
    expect(Object.keys(l.edges)).toHaveLength(300);
    expectFinite(l, 'huge');
    expect(svg).not.toMatch(/NaN|Infinity/);
    expect(describeDiagram(d)).toMatch(/(\[299\]|300\.) p\d+->p\d+/);
  });

  it('lays out 40 participants with no messages, and 300 self messages on one participant', async () => {
    const many = clean('kind sequence\n' + Array.from({ length: 40 }, (_, i) => `p${i}`).join('\n'));
    const l = await layoutDiagram(many);
    expectFinite(l, 'no messages');
    const xs = many.sequence!.participants.map((id) => l.nodes[id].x);
    for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1]);
    const selfs = clean('kind sequence\n' + Array.from({ length: 300 }, (_, i) => `a -> a: tick ${i}`).join('\n'));
    const t0 = performance.now();
    const l2 = await layoutDiagram(selfs);
    expect(performance.now() - t0).toBeLessThan(1000);
    expectFinite(l2, 'self messages');
  });

  it('survives junk and half-typed lines without throwing', async () => {
    const junk = [
      'kind sequence\nalt',
      'kind sequence\nalt "',
      'kind sequence\nalt "x" {\n} else',
      'kind sequence\n} and {',
      'kind sequence\nnote',
      'kind sequence\nnote over',
      'kind sequence\nnote over a,',
      'kind sequence\nnote over a, : x',
      'kind sequence\nactivate',
      'kind sequence\nactivate a b',
      'kind sequence\na -> b: x [activate',
      'kind sequence\na ->',
      'kind sequence\n{\n}\n}',
      'kind sequence\nloop {{\n}',
      'kind sequence\nautonumber -1',
      'kind sequence\nmirror',
      'kind sequence\n' + 'alt {\n'.repeat(50),
      'kind sequence\n' + '}\n'.repeat(50),
    ];
    for (const src of junk) {
      const d = parse(src).diagram;
      for (const e of errorsOf(d)) expect(e.hint, `${JSON.stringify(src)}: ${e.message}`).toBeTruthy();
      const l = await layoutDiagram(d);
      expectFinite(l, src);
      expect(renderSvg(d, l)).not.toMatch(/NaN|Infinity/);
    }
  });
});

// ---------------------------------------------------------------------------
// Layout invariants on generated diagrams
// ---------------------------------------------------------------------------

interface Checked {
  src: string;
  d: Diagram;
  l: Layout;
}

/** Every invariant a sequence layout must keep. Throws (expect) with the source on failure. */
function checkLayout({ src, d, l }: Checked) {
  const seq = d.sequence!;
  const x = l.extras!;
  const ctx = (what: string) => `${what}\n--- source ---\n${src}`;

  // Nothing is NaN or infinite, and the SVG says so too.
  expectFinite(l, ctx('finite'));

  // Participants left to right in model order, heads not overlapping.
  const cx = (id: string) => l.nodes[id].x + l.nodes[id].w / 2;
  for (let i = 1; i < seq.participants.length; i++) {
    const [p, q] = [seq.participants[i - 1], seq.participants[i]];
    expect(cx(q), ctx(`${p} left of ${q}`)).toBeGreaterThan(cx(p));
    expect(l.nodes[p].x + l.nodes[p].w, ctx(`heads ${p} and ${q} overlap`)).toBeLessThanOrEqual(l.nodes[q].x + EPS);
  }

  // Rows: every step's drawing starts below where the previous one ended.
  const edges = new Map(d.edges.map((e) => [e.id, e]));
  const notes = new Map(x.notes!.map((n) => [n.id, n]));
  let lastBottom = -Infinity;
  let lastWhat = '';
  for (const st of seq.steps) {
    let top: number;
    let bottom: number;
    let what: string;
    if (st.type === 'message') {
      const route = l.edges[st.edge];
      if (!route) continue;
      const ys = route.points.map((p) => p.y);
      top = Math.min(...ys, route.label?.y ?? Infinity);
      bottom = Math.max(...ys);
      what = st.edge;
    } else if (st.type === 'note') {
      const n = notes.get(st.note);
      if (!n) continue;
      top = n.box.y;
      bottom = n.box.y + n.box.h;
      what = st.note;
    } else continue;
    expect(top, ctx(`${what} starts above the end of ${lastWhat}`)).toBeGreaterThan(lastBottom);
    lastBottom = bottom;
    lastWhat = what;
  }

  // Messages: horizontal arrows between their lifelines (allowing for activation bars), self loops to the right.
  const maxBars = Math.max(1, ...seq.participants.map((id) => x.bars!.filter((b) => b.owner === id).length));
  const slack = 5 + 5 * maxBars + 1;
  for (const e of d.edges) {
    const route = l.edges[e.id];
    expect(route, ctx(`route of ${e.id}`)).toBeTruthy();
    const [a, b] = [cx(e.from), cx(e.to)];
    if (e.from === e.to) {
      expect(route.points, ctx(e.id)).toHaveLength(4);
      for (const p of route.points) {
        expect(p.x, ctx(`${e.id} self loop`)).toBeGreaterThanOrEqual(a - slack);
        expect(p.x, ctx(`${e.id} self loop`)).toBeLessThanOrEqual(a + slack + 28 + 1);
      }
    } else {
      expect(route.points, ctx(e.id)).toHaveLength(2);
      expect(route.points[0].y, ctx(`${e.id} horizontal`)).toBe(route.points[1].y);
      const lo = Math.min(a, b) - slack;
      const hi = Math.max(a, b) + slack;
      for (const p of route.points) {
        expect(p.x, ctx(`${e.id} point left of its lifelines`)).toBeGreaterThanOrEqual(lo);
        expect(p.x, ctx(`${e.id} point right of its lifelines`)).toBeLessThanOrEqual(hi);
      }
      // the label sits above the arrow
      if (route.label) expect(route.label.y + route.label.h, ctx(`${e.id} label above arrow`)).toBeLessThanOrEqual(route.points[0].y + EPS);
    }
  }

  // Labels (messages) and notes never overlap each other.
  const labels: Array<[string, Box]> = [
    ...Object.entries(l.edges).flatMap(([id, r]) => (r.label ? [[id, r.label] as [string, Box]] : [])),
    ...x.notes!.map((n) => [n.id, n.box] as [string, Box]),
  ];
  for (let i = 0; i < labels.length; i++)
    for (let j = i + 1; j < labels.length; j++)
      expect(overlap(labels[i][1], labels[j][1]), ctx(`${labels[i][0]} overlaps ${labels[j][0]}`)).toBe(false);

  // Frames: contain the messages, notes and frames inside them (at any depth); dividers inside the frame.
  const frameBox = new Map(x.frames!.map((f) => [f.id, f]));
  expect([...frameBox.keys()].sort(), ctx('a box for every frame')).toEqual(seq.frames.map((f) => f.id).sort());
  const stack: string[] = [];
  for (const st of seq.steps) {
    if (st.type === 'frame') {
      for (const outer of stack) expect(inside(frameBox.get(st.frame)!.box, frameBox.get(outer)!.box), ctx(`${st.frame} inside ${outer}`)).toBe(true);
      stack.push(st.frame);
    } else if (st.type === 'end') stack.pop();
    else if (st.type === 'message') {
      const route = l.edges[st.edge];
      for (const f of stack) {
        const box = frameBox.get(f)!.box;
        for (const p of route.points) expect(inside(pt(p), box), ctx(`${st.edge} inside ${f}`)).toBe(true);
        if (route.label) expect(inside(route.label, box), ctx(`${st.edge} label inside ${f}`)).toBe(true);
      }
    } else if (st.type === 'note') {
      const n = notes.get(st.note);
      if (n) for (const f of stack) expect(inside(n.box, frameBox.get(f)!.box), ctx(`${st.note} inside ${f}`)).toBe(true);
    }
  }
  for (const f of x.frames!) {
    expect(f.box.w > 0 && f.box.h > 0, ctx(`${f.id} has a size`)).toBe(true);
    expect(inside(f.tab, f.box), ctx(`${f.id} tab inside`)).toBe(true);
    for (const dv of f.dividers) expect(dv.y > f.box.y && dv.y < f.box.y + f.box.h, ctx(`${f.id} divider inside`)).toBe(true);
    const meta = seq.frames.find((m) => m.id === f.id)!;
    expect(f.dividers, ctx(`${f.id} dividers`)).toHaveLength(meta.branches.length);
  }

  // Bars sit on their owner's lifeline, within its length.
  const lifeline = new Map(x.lines!.map((li) => [li.owner, li]));
  for (const bar of x.bars!) {
    const c = cx(bar.owner);
    const li = lifeline.get(bar.owner)!;
    expect(bar.box.x, ctx(`${bar.id} on ${bar.owner}'s lifeline`)).toBeGreaterThanOrEqual(c - 5 - EPS);
    expect(bar.box.x, ctx(`${bar.id} on ${bar.owner}'s lifeline`)).toBeLessThanOrEqual(c + 5 * maxBars + EPS);
    expect(bar.box.h, ctx(`${bar.id} height`)).toBeGreaterThan(0);
    expect(bar.box.y, ctx(`${bar.id} starts on the lifeline`)).toBeGreaterThanOrEqual(li.points[0].y - EPS);
    expect(bar.box.y + bar.box.h, ctx(`${bar.id} ends on the lifeline`)).toBeLessThanOrEqual(li.points[li.points.length - 1].y + 8 + EPS);
  }
  // One lifeline per participant, going down from its head.
  expect(x.lines!.map((li) => li.owner).sort(), ctx('lifelines')).toEqual([...seq.participants].sort());
  for (const li of x.lines!) {
    expect(li.points[li.points.length - 1].y, ctx(`${li.owner} lifeline goes down`)).toBeGreaterThanOrEqual(li.points[0].y);
    expect(li.points[0].x, ctx(`${li.owner} lifeline under its head`)).toBeCloseTo(cx(li.owner), 0);
  }
  // Badges: one per message when numbered, counting up from the start.
  if (seq.autonumber !== undefined) expect(x.badges!.map((b) => Number(b.text)), ctx('badges')).toEqual(d.edges.map((_, i) => seq.autonumber! + i));
  else expect(x.badges, ctx('no badges')).toEqual([]);

  // Bounds contain everything, and the size is the bounds plus the margin.
  const b = layoutBounds(l);
  const all: Array<[string, Box]> = [
    ...Object.entries(l.nodes),
    ...Object.entries(l.groups),
    ...Object.entries(l.edges).flatMap(([id, r]) => [...r.points.map((p) => [id, pt(p)] as [string, Box]), ...(r.label ? [[id, r.label] as [string, Box]] : [])]),
    ...x.frames!.map((f) => [f.id, f.box] as [string, Box]),
    ...x.notes!.map((n) => [n.id, n.box] as [string, Box]),
    ...x.bars!.map((n) => [n.id, n.box] as [string, Box]),
    ...x.copies!.map((n) => [n.id, n.box] as [string, Box]),
  ];
  for (const [id, box] of all) expect(inside(box, b), ctx(`${id} inside the bounds`)).toBe(true);
  expect(l.width, ctx('width')).toBeGreaterThanOrEqual(b.w);
  expect(l.height, ctx('height')).toBeGreaterThanOrEqual(b.h);
  // Boxes (groups) contain their members' heads.
  for (const g of d.groups) for (const n of d.nodes.filter((m) => m.parent === g.id)) expect(inside(l.nodes[n.id], l.groups[g.id]), ctx(`${n.id} in ${g.id}`)).toBe(true);
}

describe('sequence edge cases: layout invariants on generated diagrams', () => {
  const SEEDS = Array.from({ length: 150 }, (_, i) => i + 1);

  it('generates diagrams that parse without errors', () => {
    for (const seed of SEEDS) {
      const src = generate(seed);
      const d = parse(src).diagram;
      expect(errorsOf(d), `seed ${seed}\n${src}`).toEqual([]);
      expect(d.kind).toBe('sequence');
    }
  });

  it('keeps every invariant: order, lifelines, frames, labels, bars, bounds, no NaN', async () => {
    for (const seed of SEEDS) {
      const src = generate(seed);
      const d = parse(src).diagram;
      const l = await layoutDiagram(d);
      checkLayout({ src: `seed ${seed}\n${src}`, d, l });
    }
  });

  it('renders every generated diagram in every theme without NaN, with every participant and message', async () => {
    for (const seed of SEEDS.slice(0, 40)) {
      const src = generate(seed);
      for (const theme of ['default', 'dark', 'mono', 'sketch']) {
        const { svg, diagram } = await render(src, { theme });
        expect(svg, `seed ${seed} ${theme}`).not.toMatch(/NaN|Infinity|undefined/);
        for (const n of diagram.nodes) expect(svg).toContain(`data-fd-kind="node" data-fd-id="${n.id}"`);
        expect((svg.match(/data-fd-kind="edge"/g) ?? []).length, `seed ${seed}`).toBe(diagram.edges.length);
      }
    }
  });

  it('keeps the invariants with spacing 0.3 and 5', async () => {
    for (const seed of SEEDS.slice(0, 30)) {
      for (const spacing of ['0.3', '5']) {
        const src = generate(seed).replace('kind sequence\n', `kind sequence\nspacing ${spacing}\n`);
        const d = parse(src).diagram;
        expect(errorsOf(d)).toEqual([]);
        checkLayout({ src: `seed ${seed} spacing ${spacing}\n${src}`, d, l: await layoutDiagram(d) });
      }
    }
  });

  it('describes every generated diagram with every message id once, in order', () => {
    for (const seed of SEEDS.slice(0, 60)) {
      const src = generate(seed);
      const d = parse(src).diagram;
      const text = describeDiagram(d);
      const listed = [...text.matchAll(/^\s+(?:\[\d+\]|\d+\.) (\S+)/gm)].map((m) => m[1]);
      expect(listed, `seed ${seed}`).toEqual(d.sequence!.steps.flatMap((s) => (s.type === 'message' ? [s.edge] : [])));
      for (const f of d.sequence!.frames) expect(text).toContain(`${f.id}: ${f.op}`);
    }
  });
});

describe('sequence edge cases: the reference agents get', () => {
  it('the first example of docs/kinds/sequence.md parses clean and keeps every layout invariant', async () => {
    const md = readFileSync(fileURLToPath(new URL('../../../docs/kinds/sequence.md', import.meta.url)), 'utf8');
    const src = /```\n(kind sequence[\s\S]*?)```/.exec(md)![1];
    const d = clean(src);
    expect(d.sequence!.frames.length).toBeGreaterThan(0);
    checkLayout({ src, d, l: await layoutDiagram(d) });
  });
});

describe('sequence edge cases: specific layout cases', () => {
  it('keeps a long label clear of a self loop and of a neighbour column', async () => {
    const d = clean('kind sequence\na\nb\nc\nb -> b: a very long self message label that goes on and on and on\na -> c: across\n');
    const l = await layoutDiagram(d);
    checkLayout({ src: 'self', d, l });
    const lab = l.edges['b->b'].label!;
    // the self label must not run over c's head
    expect(lab.x + lab.w).toBeLessThanOrEqual(l.nodes.c.x + l.nodes.c.w / 2);
  });

  it('keeps notes left of the first and right of the last participant inside the bounds', async () => {
    const d = clean('kind sequence\na -> b\nnote left of a: a fairly long note on the far left side\nnote right of b: a fairly long note on the far right side\n');
    const l = await layoutDiagram(d);
    checkLayout({ src: 'edge notes', d, l });
    const b = layoutBounds(l);
    for (const n of l.extras!.notes!) expect(inside(n.box, b)).toBe(true);
    const { svg } = await render('kind sequence\na -> b\nnote left of a: a fairly long note on the far left side\n');
    const vb = /viewBox="([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)"/.exec(svg)!.slice(1).map(Number);
    const note = l.extras!.notes![0].box;
    expect(note.x).toBeGreaterThanOrEqual(vb[0]);
  });

  // Bug: with spacing above ~3.5, a frame whose last section is empty (what add_branch without "before" makes)
  // ends above its last divider: the frame's bottom is computed as y - rowGap + 10 even right after a divider.
  it('keeps an empty last section inside its frame at large spacing', async () => {
    for (const sp of [1, 3, 4, 5]) {
      const d = clean(`kind sequence\nspacing ${sp}\nalt "x" {\n  a -> b\n} else "y" {\n}\n`);
      const f = (await layoutDiagram(d)).extras!.frames![0];
      expect(f.dividers[0].y, `spacing ${sp}`).toBeLessThan(f.box.y + f.box.h);
    }
  });

  it('balances bars across sections and frames: no bar outlives its lifeline', async () => {
    const src = 'kind sequence\na -> b: x [activate]\nalt "ok" {\n  b -> c: y [activate]\n  c ..> b: z [deactivate]\n} else "no" {\n  b ..> a: e [deactivate]\n}\nb -> c: bye [destroy]\n';
    const d = noErrors(src);
    const l = await layoutDiagram(d);
    checkLayout({ src, d, l });
    const life = l.extras!.lines!.find((li) => li.owner === 'c')!;
    expect(life.end).toBe('cross');
    for (const bar of l.extras!.bars!.filter((b) => b.owner === 'c')) expect(bar.box.y + bar.box.h).toBeLessThanOrEqual(life.points[1].y + 0.5);
  });

  it('draws a [create] on a self message or a reply without breaking the layout', async () => {
    for (const src of ['kind sequence\na -> a: me [create]\n', 'kind sequence\na -> b\nb ..> c: spawn [create, activate]\nc -> a: hi [deactivate]\n', 'kind sequence\nb <- a: back [create]\n']) {
      const d = noErrors(src);
      const l = await layoutDiagram(d);
      checkLayout({ src, d, l });
    }
  });

  it('handles a box whose title is much wider than its only member', async () => {
    const src = 'kind sequence\na\ngroup g "A box with a very very long title for one participant" {\n  b\n}\nc\na -> b: x\nb -> c: y\n';
    const d = clean(src);
    const l = await layoutDiagram(d);
    checkLayout({ src, d, l });
    expect(overlap(l.groups.g, l.nodes.a)).toBe(false);
    expect(overlap(l.groups.g, l.nodes.c)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------

describe('sequence edge cases: edits', () => {
  const S =
    'kind sequence\n# participants\na: A\nb: B  # bee\nc: C\n\na -> b: one\na -> b: two  # second\nalt "ok" {  # guard\n  b -> c: x\n  loop "inner" {\n    c -> a: y\n  }\n} else "no" {\n  a -> b: three\n}\nnote over a: n1  # note comment\n';

  it('moves the second and third of a repeated pair by their #n ids', () => {
    const out = edits(S, { op: 'move_edge', id: 'a->b#2', after: 'a->b#3' });
    expect(out).toContain('  a -> b: three\n  a -> b: two  # second\n}');
    // ids are recounted in line order: what was #2 is now #3
    const d = parse(out).diagram;
    expect(d.edges.filter((e) => e.from === 'a' && e.to === 'b').map((e) => [e.id, e.label])).toEqual([
      ['a->b', 'one'],
      ['a->b#2', 'three'],
      ['a->b#3', 'two'],
    ]);
    expect(edits(S, { op: 'move_edge', id: 'a->b#3', index: 0 })).toMatch(/\n\na -> b: three\na -> b: one\n/);
  });

  it('leaves the source unchanged when a message moves to its own place', () => {
    expect(applyEdit(S, { op: 'move_edge', id: 'a->b#2', before: 'a->b#2' })).toBe(S);
    expect(applyEdit(S, { op: 'move_edge', id: 'a->b#2', after: 'a->b#2' })).toBe(S);
    // Bug: index is "where it ends up", so its own index must be a no-op; instead a->b#2 (index 1) moves into the
    // alt frame below it, and the last message (index 4) moves out of its frame to the end of the file.
    expect(applyEdit(S, { op: 'move_edge', id: 'a->b#2', index: 1 })).toBe(S);
    expect(applyEdit(S, { op: 'move_edge', id: 'a->b#3', index: 4 })).toBe(S);
    expect(applyEdit(S, { op: 'move_edge', id: 'a->b', after: 'a->b' })).toBe(S);
    // right after the one before it, or right before the one after it: same place
    expect(applyEdit(S, { op: 'move_edge', id: 'a->b#2', after: 'a->b' })).toBe(S);
    expect(applyEdit(S, { op: 'move_edge', id: 'a->b', before: 'a->b#2' })).toBe(S);
  });

  it('moves a message into a nested frame, and into a given section, re-indenting it', () => {
    const into = edits(S, { op: 'move_edge', id: 'a->b', in: 'loop1' });
    expect(into).toContain('  loop "inner" {\n    c -> a: y\n    a -> b: one\n  }');
    expect(parse(into).diagram.sequence!.steps.filter((s) => s.type !== 'note').map((s) => (s.type === 'message' ? s.edge : s.type))).toEqual([
      // ids follow line order: the old a->b#2 is now the first a->b, and the moved one is #2
      'a->b',
      'frame',
      'b->c',
      'frame',
      'c->a',
      'a->b#2',
      'end',
      'branch',
      'a->b#3',
      'end',
    ]);
    const sec0 = edits(S, { op: 'move_edge', id: 'a->b#3', in: 'alt1', section: 0 });
    expect(sec0).toContain('  }\n  a -> b: three\n} else "no" {\n}');
    const outOf = edits(S, { op: 'move_edge', id: 'c->a', after: 'alt1' });
    expect(outOf).toContain('  loop "inner" {\n  }\n} else "no" {\n  a -> b: three\n}\nc -> a: y\nnote over a');
  });

  it('moves a message before and after notes and frames', () => {
    expect(edits(S, { op: 'move_edge', id: 'a->b', after: 'note1' })).toMatch(/note over a: n1 {2}# note comment\na -> b: one\n$/);
    expect(edits(S, { op: 'move_edge', id: 'c->a', before: 'note1' })).toContain('}\nc -> a: y\nnote over a');
    expect(edits(S, { op: 'move_edge', id: 'a->b#3', before: 'loop1' })).toContain('  b -> c: x\n  a -> b: three\n  loop "inner" {');
  });

  it('moves the last message out of a frame and back without leaving stray lines', () => {
    const out = edits(S, { op: 'move_edge', id: 'a->b#3', after: 'a->b' });
    expect(out).toContain('} else "no" {\n}\n');
    const back = edits(out, { op: 'move_edge', id: 'a->b#2', in: 'alt1' });
    expect(parse(back).diagram.edges.length).toBe(5);
  });

  it('moves a message across a whole diagram many times and still parses', () => {
    let src = S;
    const r = rng(7);
    for (let i = 0; i < 60; i++) {
      const d = parse(src).diagram;
      const ids = d.edges.map((e) => e.id);
      const anchors = [...ids, ...d.sequence!.frames.map((f) => f.id), ...d.sequence!.notes.map((n) => n.id)];
      const id = r.pick(ids);
      const place = r.pick(['after', 'before', 'index', 'in'] as const);
      const op =
        place === 'index'
          ? { op: 'move_edge' as const, id, index: r.int(0, ids.length) }
          : place === 'in'
            ? { op: 'move_edge' as const, id, in: r.pick(d.sequence!.frames.map((f) => f.id)) }
            : { op: 'move_edge' as const, id, [place]: r.pick(anchors) };
      src = edits(src, op);
      expect(parse(src).diagram.edges).toHaveLength(5);
    }
    expect(src).toContain('# participants');
    expect(src).toContain('# second');
    expect(src).toContain('# bee');
  });

  // Bug: with implicit participants, reorder_node declares only the two it names, so every other implicit
  // participant (here "a", first in the flow) jumps behind them.
  it('reorders with implicit participants without moving the others', () => {
    const src = 'kind sequence\na -> b\nb -> c\nc -> d\n';
    expect(parse(edits(src, { op: 'reorder_node', id: 'd', after: 'a' })).diagram.sequence!.participants).toEqual(['a', 'd', 'b', 'c']);
    expect(parse(edits(src, { op: 'reorder_node', id: 'c', before: 'b' })).diagram.sequence!.participants).toEqual(['a', 'c', 'b', 'd']);
  });

  it('reorders with some participants declared and others implicit', () => {
    const src = 'kind sequence\nb: B\na -> b\nb -> c\n';
    const out = edits(src, { op: 'reorder_node', id: 'c', before: 'b' });
    expect(parse(out).diagram.sequence!.participants).toEqual(['c', 'b', 'a']);
    expect(applyEdit(src, { op: 'reorder_node', id: 'b', before: 'b' })).toBe(src);
  });

  it('removes nested frames, keeping or dropping their messages', () => {
    const keep = edits(S, { op: 'remove_frame', id: 'loop1' });
    expect(keep).toContain('alt "ok" {  # guard\n  b -> c: x\n  c -> a: y\n} else "no" {');
    const drop = edits(S, { op: 'remove_frame', id: 'loop1', keepMessages: false });
    expect(drop).toContain('alt "ok" {  # guard\n  b -> c: x\n} else "no" {');
    const outer = edits(S, { op: 'remove_frame', id: 'alt1' });
    expect(outer).toContain('b -> c: x\nloop "inner" {\n  c -> a: y\n}\na -> b: three\nnote over');
    expect(outer).toContain('# guard');
    expect(parse(outer).diagram.sequence!.frames.map((f) => [f.id, f.parent])).toEqual([['loop1', null]]);
    const all = edits(S, { op: 'remove_frame', id: 'alt1', keepMessages: false });
    expect(parse(all).diagram.edges.map((e) => e.id)).toEqual(['a->b', 'a->b#2']);
    expect(all).toContain('# bee');
  });

  it('wraps a single message, a frame, a nested frame, a note, and a reversed pair', () => {
    expect(edits(S, { op: 'add_frame', frame: 'opt', around: ['a->b'] })).toContain('\nopt {\n  a -> b: one\n}\na -> b: two');
    const aroundFrame = edits(S, { op: 'add_frame', frame: 'loop', label: 'again', around: ['alt1'] });
    expect(aroundFrame).toContain('loop "again" {\n  alt "ok" {  # guard\n    b -> c: x\n    loop "inner" {\n      c -> a: y\n    }\n  } else "no" {\n    a -> b: three\n  }\n}\nnote');
    expect(parse(aroundFrame).diagram.sequence!.frames.map((f) => [f.id, f.parent])).toEqual([
      ['loop1', null],
      ['alt1', 'loop1'],
      ['loop2', 'alt1'],
    ]);
    const nested = edits(S, { op: 'add_frame', frame: 'critical', around: ['loop1'] });
    expect(nested).toContain('  critical {\n    loop "inner" {\n      c -> a: y\n    }\n  }\n} else');
    expect(edits(S, { op: 'add_frame', frame: 'opt', around: ['note1'] })).toContain('opt {\n  note over a: n1  # note comment\n}');
    expect(edits(S, { op: 'add_frame', frame: 'opt', around: ['a->b#2', 'a->b'] })).toContain('opt {\n  a -> b: one\n  a -> b: two  # second\n}');
    expect(edits(S, { op: 'add_frame', frame: 'par', around: ['a->b', 'note1'] })).toMatch(/par \{\n {2}a -> b: one[\s\S]*\n {2}note over a: n1 {2}# note comment\n\}\n$/);
  });

  it('wraps messages of one section inside a nested frame', () => {
    const out = edits(S, { op: 'add_frame', frame: 'break', label: 'oops', around: ['a->b#3'] });
    expect(out).toContain('} else "no" {\n  break "oops" {\n    a -> b: three\n  }\n}');
  });

  it('changes a frame alt → par → critical → alt, rewriting section words, keeping comments', () => {
    const src = 'kind sequence\nalt "ok" {  # k\n  a -> b\n} else "no" {  # k2\n  b -> a\n} else "maybe" {\n  a -> a\n  opt "inner" {\n    a -> b\n  }\n}\n';
    let cur = src;
    const words: Record<string, string> = { alt: 'else', par: 'and', critical: 'option' };
    for (const f of ['par', 'critical', 'alt'] as const) {
      const id = parse(cur).diagram.sequence!.frames[0].id;
      cur = edits(cur, { op: 'update_frame', id, frame: f });
      expect(cur).toContain(`${f} "ok" {  # k\n`);
      expect(cur).toContain(`} ${words[f]} "no" {  # k2\n`);
      expect(cur).toContain(`} ${words[f]} "maybe" {\n`);
      expect(cur).toContain('  opt "inner" {');
    }
    expect(cur).toBe(src);
    // a frame with sections can't become a one-section loop/opt/break; one without can, and back
    for (const f of ['loop', 'opt', 'break'] as const) refuses(src, { op: 'update_frame', id: 'alt1', frame: f });
    const one = 'kind sequence\nalt "ok" {  # k\n  a -> b\n}\n';
    let c = one;
    for (const f of ['loop', 'opt', 'break', 'par', 'critical', 'alt'] as const) c = edits(c, { op: 'update_frame', id: parse(c).diagram.sequence!.frames[0].id, frame: f });
    expect(c).toBe(one);
  });

  it('changes a named frame\'s label, operator and color, and removes the label', () => {
    const src = 'kind sequence\nloop retry "3x" {  # r\n  a -> b\n}\n';
    expect(edits(src, { op: 'update_frame', id: 'retry', frame: 'opt' })).toBe('kind sequence\nopt retry "3x" {  # r\n  a -> b\n}\n');
    const noLabel = edits(src, { op: 'update_frame', id: 'retry', label: null });
    expect(parse(noLabel).diagram.sequence!.frames[0]).toMatchObject({ id: 'retry', op: 'loop' });
    expect(parse(noLabel).diagram.sequence!.frames[0].label).toBeUndefined();
    const colored = edits(src, { op: 'update_frame', id: 'retry', attrs: { color: 'red' } });
    expect(parse(colored).diagram.sequence!.frames[0].color).toBe('red');
    expect(edits(colored, { op: 'update_frame', id: 'retry', attrs: { color: null } })).toBe(src);
    const quoted = edits(src, { op: 'update_frame', id: 'retry', label: 'a "b" {c} [d] # e\nf' });
    expect(parse(quoted).diagram.sequence!.frames[0].label).toBe('a "b" {c} [d] # e\nf');
  });

  it('adds sections at a message, a note and an inner frame; par gets "and", critical "option"', () => {
    expect(edits('kind sequence\npar "x" {\n  a -> b\n  a -> c\n}\n', { op: 'add_branch', frame: 'par1', before: 'a->c', label: 'y' })).toBe(
      'kind sequence\npar "x" {\n  a -> b\n} and "y" {\n  a -> c\n}\n',
    );
    expect(edits('kind sequence\ncritical {\n  a -> b\n  note over a: n\n}\n', { op: 'add_branch', frame: 'critical1', before: 'note1' })).toBe(
      'kind sequence\ncritical {\n  a -> b\n} option {\n  note over a: n\n}\n',
    );
    expect(edits(S, { op: 'add_branch', frame: 'alt1', before: 'loop1', label: 'maybe' })).toContain('  b -> c: x\n} else "maybe" {\n  loop "inner" {');
    const label = edits(S, { op: 'add_branch', frame: 'alt1', label: 'a "b" {c} # d' });
    expect(parse(label).diagram.sequence!.frames[0].branches.map((b) => b.label)).toEqual(['no', 'a "b" {c} # d']);
  });

  it('adds notes over 3 participants, with odd text, at every kind of place', () => {
    const three = edits(S, { op: 'add_note', participants: 'a, b, c', text: 'all', in: 'loop1' });
    expect(three).toContain('    c -> a: y\n    note over a, b, c: all\n  }');
    const odd = edits(S, { op: 'add_note', participants: ['b'], position: 'right of', text: 'say "hi"\nthen # bye [x] {y}', before: 'a->b' });
    expect(parse(odd).diagram.sequence!.notes[0]).toMatchObject({ position: 'right of', participants: ['b'], text: 'say "hi"\nthen # bye [x] {y}' });
    const colon = edits(S, { op: 'add_note', participants: 'a', text: 'a: b, c', after: 'note1' });
    expect(parse(colon).diagram.sequence!.notes[1].text).toBe('a: b, c');
    const colored = edits(S, { op: 'add_note', participants: 'a', text: 'ends with ]', attrs: { color: 'red' }, index: 0 });
    expect(parse(colored).diagram.sequence!.notes[0]).toMatchObject({ text: 'ends with ]', color: 'red' });
    expect(edits(S, { op: 'add_note', participants: 'c', text: 'x', in: 'alt1', section: 0 })).toContain('  }\n  note over c: x\n} else');
  });

  it('updates and removes notes keeping trailing comments, and keeps note ids by line order', () => {
    const out = edits(S, { op: 'update_note', id: 'note1', text: 'changed', participants: ['a', 'c'] });
    expect(out).toContain('note over a, c: changed  # note comment');
    const two = edits(out, { op: 'add_note', participants: 'b', text: 'first', index: 0 });
    // the new note comes first in the file: it is note1 now
    expect(parse(two).diagram.sequence!.notes.map((n) => [n.id, n.text])).toEqual([
      ['note1', 'first'],
      ['note2', 'changed'],
    ]);
    expect(edits(two, { op: 'remove_note', id: 'note2' })).not.toContain('changed');
  });

  it('removes notes on removed participants and keeps the others on shared notes', () => {
    const src = 'kind sequence\na: A\nb: B\nc: C\na -> b\nb -> c\nnote over a, b, c: all  # keep\nnote right of c: only c\nactivate c\ndeactivate c\nnote left of a: on a\n';
    const out = edits(src, { op: 'remove_node', id: 'c' });
    expect(out).toBe('kind sequence\na: A\nb: B\na -> b\nnote over a, b: all  # keep\nnote left of a: on a\n');
    const out2 = edits(out, { op: 'remove_node', id: 'a' });
    expect(out2).toBe('kind sequence\nb: B\nnote over b: all  # keep\n');
  });

  // Bug: remove_node declares the other end of a removed message (`b`) at the top so it doesn't vanish; in a
  // sequence diagram declared participants go first, so removing c swaps a and b.
  it('keeps the other participants\' order when removing one with implicit participants', () => {
    const src = 'kind sequence\na -> b\nb -> c\nnote over a, b, c: all\n';
    const out = edits(src, { op: 'remove_node', id: 'c' });
    expect(parse(out).diagram.sequence!.participants).toEqual(['a', 'b']);
    const out2 = edits('kind sequence\nx -> y\ny -> z\nz -> w\n', { op: 'remove_edge', id: 'y->z' });
    expect(parse(out2).diagram.sequence!.participants).toEqual(['x', 'y', 'z', 'w']);
  });

  it('renames a participant everywhere: messages, notes, activations, inside frames and boxes', () => {
    const src = 'kind sequence\ngroup g "G" {\n  api: API\n}\nalt "x" {\n  user -> api: hi [activate]\n  note over api, user: n  # c\n  activate api\n  loop {\n    deactivate api\n    api -> api: self\n  }\n}\n';
    const out = edits(src, { op: 'rename_node', id: 'api', newId: 'gateway' });
    expect(out).not.toMatch(/\bapi\b/);
    expect(out).toContain('  gateway: API\n');
    expect(out).toContain('  note over gateway, user: n  # c\n  activate gateway\n');
    expect(out).toContain('    deactivate gateway\n    gateway -> gateway: self\n');
    expect(parse(out).diagram.sequence!.participants).toEqual(['gateway', 'user']);
  });

  // Bug: rename_node and add_node accept a frame's id; the result has a "Duplicate id" error. They should refuse
  // with an EditError like add_frame does ("Id … is already used").
  it('refuses to rename a participant (or add one) to a frame\'s id', () => {
    const src = 'kind sequence\na: A\nc: C\nloop retry "3x" {\n  a -> c\n}\n';
    refuses(src, { op: 'rename_node', id: 'c', newId: 'retry' });
    refuses(src, { op: 'add_node', id: 'retry' });
  });

  it('refuses every bad op with an EditError and a hint', () => {
    const bad: Array<[Parameters<typeof applyEdit>[1], RegExp]> = [
      [{ op: 'move_edge', id: 'a->b' }, /needs a place/],
      [{ op: 'move_edge', id: 'a->z', index: 0 }, /No message "a->z"/],
      [{ op: 'move_edge', id: 'a->b#9', index: 0 }, /No message "a->b#9"/],
      [{ op: 'move_edge', id: 'a->b', after: 'a->b#2', before: 'a->b#3' }, /Give one of/],
      [{ op: 'move_edge', id: 'a->b', index: -1 }, /Invalid index/],
      [{ op: 'move_edge', id: 'a->b', index: 0.5 }, /Invalid index/],
      [{ op: 'move_edge', id: 'a->b', in: 'alt9' }, /No frame "alt9"/],
      [{ op: 'move_edge', id: 'a->b', in: 'alt1', section: 2 }, /has 2 sections/],
      [{ op: 'move_edge', id: 'a->b', in: 'alt1', section: -1 }, /has 2 sections/],
      [{ op: 'move_edge', id: 'a->b', after: 'note9' }, /No message, frame or note "note9"/],
      [{ op: 'reorder_node', id: 'a' }, /needs one of before or after/],
      [{ op: 'reorder_node', id: 'a', before: 'b', after: 'c' }, /needs one of before or after/],
      [{ op: 'reorder_node', id: 'zz', before: 'a' }, /No node "zz"/],
      [{ op: 'reorder_node', id: 'a', before: 'zz' }, /No node "zz"/],
      [{ op: 'add_frame', frame: 'lop' as never }, /Unknown frame "lop"/],
      [{ op: 'add_frame', frame: 'loop', id: '1x' }, /not a valid id/],
      [{ op: 'add_frame', frame: 'loop', id: 'alt1' }, /already used/],
      [{ op: 'add_frame', frame: 'loop', id: 'a' }, /already used/],
      [{ op: 'add_frame', frame: 'loop', around: ['a->b'], after: 'a->b' }, /around or a place/],
      [{ op: 'add_frame', frame: 'loop', around: ['b->c', 'a->b#3'] }, /two sections/],
      [{ op: 'add_frame', frame: 'loop', around: ['a->b', 'c->a'] }, /different frames/],
      [{ op: 'add_frame', frame: 'loop', around: ['nope'] }, /No message, frame or note "nope"/],
      [{ op: 'update_frame', id: 'alt9', label: 'x' }, /No frame "alt9"/],
      [{ op: 'update_frame', id: 'alt1', frame: 'alternative' as never }, /Unknown frame/],
      [{ op: 'remove_frame', id: 'a->b' }, /No frame "a->b"/],
      [{ op: 'add_branch', frame: 'loop9' }, /No frame "loop9"/],
      [{ op: 'add_branch', frame: 'alt1', before: 'c->a' }, /isn't directly inside/],
      [{ op: 'add_branch', frame: 'alt1', before: 'a->b' }, /isn't directly inside/],
      [{ op: 'remove_branch', frame: 'alt1', section: 0 }, /no section 0/],
      [{ op: 'remove_branch', frame: 'alt1', section: 2 }, /no section 2/],
      [{ op: 'remove_branch', frame: 'loop1', section: 1 }, /no section 1/],
      [{ op: 'add_note', participants: 'zz', text: 'x' }, /No node "zz"/],
      [{ op: 'add_note', participants: [], text: 'x' }, /needs participants/],
      [{ op: 'add_note', participants: ' , ', text: 'x' }, /needs participants/],
      [{ op: 'add_note', participants: 'a', text: '   ' }, /no text/],
      [{ op: 'add_note', participants: 'a', text: 'x', position: 'under' as never }, /Unknown note position/],
      [{ op: 'add_note', participants: 'a, b', text: 'x', position: 'right of' }, /takes one participant/],
      [{ op: 'add_note', participants: 'a', text: 'x', after: 'zz' }, /No message, frame or note/],
      [{ op: 'update_note', id: 'note9', text: 'x' }, /No note "note9"/],
      [{ op: 'update_note', id: 'n1', text: 'x' }, /No note "n1"/],
      [{ op: 'update_note', id: 'note1', participants: ['a', 'b'], position: 'left of' }, /takes one participant/],
      [{ op: 'update_note', id: 'note1', participants: 'zz' }, /No node "zz"/],
      [{ op: 'update_note', id: 'note1', position: 'beside' as never }, /Unknown note position/],
      [{ op: 'remove_note', id: 'note0' }, /No note "note0"/],
      [{ op: 'add_edge', from: 'a', to: 'b', in: 'loop9' }, /No frame "loop9"/],
      [{ op: 'add_edge', from: 'a', to: 'b', before: 'x->y' }, /No message, frame or note/],
      [{ op: 'set', key: 'autonumber', value: 'many' }, /./],
      [{ op: 'set', key: 'mirror', value: 'sometimes' }, /./],
    ];
    for (const [op, msg] of bad) refuses(S, op, msg);
  });

  it('refuses sequence ops on a graph with a hint to set the kind', () => {
    for (const op of [
      { op: 'move_edge', id: 'a->b', index: 0 },
      { op: 'reorder_node', id: 'a', before: 'b' },
      { op: 'add_frame', frame: 'loop' },
      { op: 'update_frame', id: 'loop1' },
      { op: 'remove_frame', id: 'loop1' },
      { op: 'add_branch', frame: 'loop1' },
      { op: 'remove_branch', frame: 'loop1', section: 1 },
      { op: 'add_note', participants: 'a', text: 'x' },
      { op: 'update_note', id: 'note1' },
      { op: 'remove_note', id: 'note1' },
    ] as Array<Parameters<typeof applyEdit>[1]>)
      expect(refuses('a -> b\n', op).hint).toMatch(/kind/);
  });

  it('applies a batch atomically: a failing op leaves nothing applied', () => {
    expect(() =>
      applyEdits(S, [
        { op: 'add_edge', from: 'a', to: 'c', label: 'new', after: 'a->b' },
        { op: 'remove_note', id: 'note7' },
      ]),
    ).toThrow(EditError);
    // the input string is untouched and a good batch still works on it
    const { source, diagnostics } = applyEdits(S, [
      { op: 'add_edge', from: 'a', to: 'c', label: 'new', after: 'a->b' },
      { op: 'add_frame', frame: 'opt', around: ['a->c', 'a->c'] },
      { op: 'move_edge', id: 'a->c', in: 'loop1' },
      { op: 'remove_frame', id: 'opt1' },
    ]);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(source).toContain('    c -> a: y\n    a -> c: new\n  }');
  });

  it('keeps formatting: blank lines, comments, CRLF-free output, the rest of the file byte for byte', () => {
    const ops: Array<Parameters<typeof applyEdit>[1]> = [
      { op: 'add_edge', from: 'c', to: 'b', label: 'z', after: 'b->c' },
      { op: 'move_edge', id: 'b->c', index: 0 },
      { op: 'add_frame', frame: 'opt', around: ['a->b#2'] },
      { op: 'update_frame', id: 'alt1', label: 'yes' },
      { op: 'add_note', participants: 'b', text: 'n', before: 'alt1' },
      { op: 'update_note', id: 'note1', text: 'm' },
      { op: 'remove_note', id: 'note1' },
      { op: 'add_branch', frame: 'alt1', label: 'other' },
    ];
    for (const op of ops) {
      const out = edits(S, op);
      for (const keep of ['# participants', 'b: B  # bee', 'c: C\n\n', 'a -> b: one\n', 'a -> b: two  # second\n', '  # guard\n']) expect(out, JSON.stringify(op)).toContain(keep);
    }
  });

  it('edits CRLF files and keeps them parseable', () => {
    const crlf = S.replace(/\n/g, '\r\n');
    for (const op of [
      { op: 'move_edge', id: 'a->b', in: 'loop1' },
      { op: 'add_frame', frame: 'opt', around: ['a->b', 'a->b#2'] },
      { op: 'update_frame', id: 'alt1', frame: 'par' },
      { op: 'add_note', participants: 'a', text: 'x', in: 'alt1', section: 0 },
      { op: 'remove_frame', id: 'alt1' },
      { op: 'reorder_node', id: 'c', before: 'a' },
    ] as Array<Parameters<typeof applyEdit>[1]>) {
      const out = applyEdit(crlf, op);
      const d = parse(out).diagram;
      expect(errorsOf(d), `${JSON.stringify(op)}\n${JSON.stringify(out)}`).toEqual([]);
      expect(d.edges).toHaveLength(5);
    }
  });

  it('fuzz: random ops on generated diagrams either succeed with zero errors or throw an EditError with a hint', () => {
    let applied = 0;
    let refused = 0;
    for (let seed = 1; seed <= 80; seed++) {
      let src = generate(seed);
      const r = rng(seed * 31);
      for (let k = 0; k < 15; k++) {
        const d = parse(src).diagram;
        const seq = d.sequence!;
        const msgs = d.edges.map((e) => e.id);
        const frames = seq.frames.map((f) => f.id);
        const notes = seq.notes.map((n) => n.id);
        const parts = seq.participants;
        const anchors = [...msgs, ...frames, ...notes, 'bogus'];
        const place = () => {
          const w = r.int(0, 4);
          if (w === 0 && anchors.length) return { after: r.pick(anchors) };
          if (w === 1 && anchors.length) return { before: r.pick(anchors) };
          if (w === 2) return { index: r.int(0, msgs.length + 1) };
          if (w === 3 && frames.length) return { in: r.pick(frames), ...(r.chance(0.5) ? { section: r.int(0, 2) } : {}) };
          return {};
        };
        const any = <T>(xs: T[], fallback: T) => (xs.length ? r.pick(xs) : fallback);
        const candidates: Array<() => Parameters<typeof applyEdit>[1]> = [
          () => ({ op: 'add_edge', from: any(parts, 'x'), to: any(parts, 'y'), label: r.pick(WORDS), ...place() }),
          () => ({ op: 'move_edge', id: any(msgs, 'x->y'), ...place() }),
          () => ({ op: 'reorder_node', id: any(parts, 'x'), [r.chance(0.5) ? 'before' : 'after']: any([...parts, ...d.groups.map((g) => g.id)], 'y') }),
          () => {
            const first = any(anchors, 'x');
            return { op: 'add_frame', frame: r.pick(['alt', 'opt', 'loop', 'par', 'break', 'critical'] as const), label: r.pick(WORDS), around: [first, r.chance(0.5) ? first : any(anchors, 'x')] };
          },
          () => ({ op: 'add_frame', frame: 'loop', ...place() }),
          () => ({ op: 'update_frame', id: any(frames, 'f'), frame: r.pick(['alt', 'opt', 'loop', 'par', 'break', 'critical'] as const), label: r.chance(0.3) ? null : r.pick(WORDS) }),
          () => ({ op: 'remove_frame', id: any(frames, 'f'), keepMessages: r.chance(0.7) }),
          () => ({ op: 'add_branch', frame: any(frames, 'f'), label: r.pick(WORDS), ...(r.chance(0.5) ? { before: any(anchors, 'x') } : {}) }),
          () => ({ op: 'remove_branch', frame: any(frames, 'f'), section: r.int(0, 3) }),
          () => ({ op: 'add_note', participants: parts.slice(0, r.int(1, 3)), position: r.pick(['over', 'left of', 'right of'] as const), text: r.pick(WORDS), ...place() }),
          () => ({ op: 'update_note', id: any(notes, 'note1'), text: r.pick(WORDS) }),
          () => ({ op: 'remove_note', id: any(notes, 'note1') }),
          () => ({ op: 'remove_edge', id: any(msgs, 'x->y') }),
          () => ({ op: 'remove_node', id: any(parts, 'x') }),
          () => ({ op: 'rename_node', id: any(parts, 'x'), newId: `r${seed}_${k}` }),
          () => ({ op: 'update_edge', id: any(msgs, 'x->y'), attrs: { [r.pick(['activate', 'deactivate', 'async', 'create', 'destroy'])]: r.chance(0.7) ? 'true' : null } }),
        ];
        const op = r.pick(candidates)();
        let out: string;
        try {
          out = applyEdit(src, op);
        } catch (e) {
          expect(e, `seed ${seed} ${JSON.stringify(op)}: ${(e as Error).message}\n${src}`).toBeInstanceOf(EditError);
          expect((e as EditError).hint, `seed ${seed} ${JSON.stringify(op)}: ${(e as Error).message}`).toBeTruthy();
          refused++;
          continue;
        }
        const after = parse(out).diagram;
        expect(errorsOf(after), `seed ${seed} ${JSON.stringify(op)}\n--- before ---\n${src}\n--- after ---\n${out}`).toEqual([]);
        src = out;
        applied++;
      }
    }
    expect(applied).toBeGreaterThan(300);
    expect(refused).toBeGreaterThan(20);
  });
});
