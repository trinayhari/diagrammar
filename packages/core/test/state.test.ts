import { describe, expect, it } from 'vitest';
import { EXAMPLES, applyEdit, describe as describeDiagram, layoutDiagram, parse, render } from '../src/index.js';
import { isRegion } from '../src/render.js';

const JOB = `kind state
title "Job"
[*] -> queued
queued -> running: start
running -> running: tick / count++
running -> failed: error [retries >= 3] / page [color: red]
running -> succeeded: done
failed -> queued: retry
succeeded -> [*]
failed -> [*]
running: Running {
  entry / start timer
  exit / stop timer
}
check [choice]
queued -> check: poke
check -> running: [ready]
group active "Active" {
  [*] -> browsing
  browsing -> paying: buy
  paying -> [*]
}
queued -> active
split [fork]
merge [join]
h [history]
hh [deep-history]
`;

const errors = (src: string) => parse(src).diagram.diagnostics.filter((d) => d.severity === 'error');

describe('kind state: parsing', () => {
  it('reads [*] per scope, guards in labels, activities and pseudo-states', () => {
    const d = parse(JOB).diagram;
    expect(d.diagnostics).toEqual([]);
    expect(d.direction).toBe('down');
    const n = Object.fromEntries(d.nodes.map((x) => [x.id, x]));
    expect(n._start.shape).toBe('start');
    expect(n._end.shape).toBe('final');
    expect(n['active._start']).toMatchObject({ shape: 'start', parent: 'active' });
    expect(n['active._end']).toMatchObject({ shape: 'final', parent: 'active' });
    expect(n.check.shape).toBe('choice');
    expect(n.split.shape).toBe('bar');
    expect(n.merge.shape).toBe('bar');
    expect(n.split.width).toBe(64);
    expect(n.h.shape).toBe('history');
    expect(n.hh.shape).toBe('deep-history');
    expect(n.running.shape).toBe('rounded');
    expect(n.running.rows!.map((r) => r.name)).toEqual(['entry / start timer', 'exit / stop timer']);
    const e = Object.fromEntries(d.edges.map((x) => [x.id, x]));
    expect(e['[*]->queued']).toMatchObject({ from: '_start', to: 'queued' });
    expect(e['succeeded->[*]']).toMatchObject({ from: 'succeeded', to: '_end' });
    expect(e['[*]->browsing']).toMatchObject({ from: 'active._start', to: 'browsing' });
    expect(e['running->failed']).toMatchObject({ label: 'error [retries >= 3] / page', color: 'red' });
    expect(e['check->running'].label).toBe('[ready]');
    expect(e['running->running'].label).toBe('tick / count++');
  });

  it('lays fork and join bars across the flow', () => {
    const d = parse('kind state\ndirection right\nsplit [fork]').diagram;
    expect(d.nodes[0]).toMatchObject({ width: 8, height: 64 });
  });

  it('answers Mermaid-style lines with hints', () => {
    const s = errors('kind state\nstate Active {\n}');
    expect(s[0].message).toMatch(/without "state"/);
    expect(s[0].hint).toMatch(/group Active/);
    const n = errors('kind state\na\nnote right of a: careful');
    expect(n[0].hint).toMatch(/a_note: "careful" \[shape: note\], then a_note \.\. a/);
    const t = errors('kind state\na {\n  a -> b\n}');
    expect(t[0].message).toMatch(/Transitions can't go inside/);
    expect(t[0].hint).toBeTruthy();
  });

  it('[*] is only special in state diagrams', () => {
    expect(errors('[*] -> a').length).toBeGreaterThan(0);
  });

  it('marks concurrent regions', () => {
    const d = parse('kind state\ngroup p "P" {\n  group a "A" { }\n  group b "B" { }\n}').diagram;
    expect(errors('kind state\ngroup p "P" {\n  group a "A" {}\n}')).toEqual([]);
    const src = 'kind state\ngroup p "P" {\n  group a "A" {\n    [*] -> x\n  }\n  group b "B" {\n    [*] -> y\n  }\n}';
    const dd = parse(src).diagram;
    expect(dd.diagnostics).toEqual([]);
    expect(isRegion(dd, dd.groups.find((g) => g.id === 'a')!)).toBe(true);
    expect(isRegion(dd, dd.groups.find((g) => g.id === 'p')!)).toBe(false);
    void d;
  });
});

describe('kind state: layout and render', () => {
  it('lays out and renders in every theme', async () => {
    for (const theme of ['default', 'dark', 'mono', 'sketch']) {
      const { svg, diagnostics, layout } = await render(JOB, { theme });
      expect(diagnostics).toEqual([]);
      expect(layout.nodes._start).toBeDefined();
      expect(layout.edges['running->running'].points.length).toBeGreaterThan(2);
      for (const shape of ['start', 'final', 'bar', 'history', 'deep-history']) expect(svg).toContain(`data-fd-shape="${shape}"`);
      expect(svg).toContain('>H*<');
      expect(svg).toContain('entry / start timer');
      expect(svg).toContain('data-fd-id="running.entry / start timer"');
    }
  });

  it('starts at the top', async () => {
    const l = await layoutDiagram(parse(JOB).diagram);
    expect(l.nodes._start.y).toBeLessThan(l.nodes.queued.y);
  });

  it('renders the state example without diagnostics', async () => {
    const r = await render(EXAMPLES['state-order'].source);
    expect(r.diagnostics).toEqual([]);
  });

  it('describes states', () => {
    const t = describeDiagram(parse(JOB).diagram);
    expect(t).toContain('Kind: state');
    expect(t).toContain('start _start ([*])');
    expect(t).toContain('final active._end ([*] in active)');
    expect(t).toContain('node running "Running":');
    expect(t).toContain('    entry / start timer');
    expect(t).toContain('[*]->queued');
  });
});

describe('kind state: edits', () => {
  it('adds [*] transitions at the top level and inside a composite', () => {
    let src = applyEdit(JOB, { op: 'add_edge', from: 'paying', to: 'browsing', label: 'cancel' });
    src = applyEdit(src, { op: 'add_edge', from: '[*]', to: 'paying', group: 'active' });
    expect(src).toMatch(/group active "Active" \{[\s\S]*  \[\*\] -> paying\n\}/);
    const d = parse(src).diagram;
    expect(d.edges.find((e) => e.id === '[*]->paying')!.from).toBe('active._start');
    expect(() => applyEdit('a -> b', { op: 'add_edge', from: '[*]', to: 'a' })).toThrow(/state machine/);
    expect(() => applyEdit(JOB, { op: 'add_edge', from: '[*]', to: '[*]' })).toThrow();
  });

  it('removes a [*] transition without declaring the pseudo-state', () => {
    const src = applyEdit(JOB, { op: 'remove_edge', id: '[*]->queued' });
    expect(src).not.toContain('[*] -> queued');
    expect(src).not.toMatch(/^_start$/m);
    expect(parse(src).diagram.diagnostics).toEqual([]);
  });

  it('renames a state used with [*] and edits activities', () => {
    let src = applyEdit(JOB, { op: 'rename_node', id: 'succeeded', newId: 'done' });
    expect(src).toContain('done -> [*]');
    src = applyEdit(src, { op: 'add_row', table: 'running', name: 'do / poll worker' });
    expect(src).toContain('  do / poll worker');
    src = applyEdit(src, { op: 'remove_row', table: 'running', name: 'exit / stop timer' });
    expect(src).not.toContain('exit / stop timer');
    src = applyEdit(src, { op: 'update_edge', id: 'running->failed', label: 'error [n > 3]' });
    expect(src).toContain('running -> failed: "error [n > 3]" [color: red]');
    expect(parse(src).diagram.edges.find((e) => e.id === 'running->failed')!.label).toBe('error [n > 3]');
    expect(parse(src).diagram.diagnostics).toEqual([]);
  });

  it('turns a state into a choice with a bare flag', () => {
    const src = applyEdit(JOB, { op: 'update_node', id: 'queued', attrs: { choice: 'true' } });
    expect(src).toContain('queued [choice]');
    expect(parse(src).diagram.nodes.find((n) => n.id === 'queued')!.shape).toBe('choice');
  });
});

describe('kind state: review fixes', () => {
  it('refuses to relabel or rename [*] and maps its ids to [*] in add_edge', () => {
    expect(() => applyEdit(JOB, { op: 'update_node', id: '_start', attrs: { color: 'red' } })).toThrow(/\[\*\] start/);
    expect(() => applyEdit(JOB, { op: 'rename_node', id: '_end', newId: 'done' })).toThrow(/final state/);
    let src = applyEdit(JOB, { op: 'add_edge', from: '_start', to: 'running' });
    expect(src).toContain('[*] -> running');
    src = applyEdit(JOB, { op: 'add_edge', from: 'paying', to: 'active._end', label: 'abort' });
    expect(src).toMatch(/group active "Active" \{[\s\S]*paying -> \[\*\]: abort\n\}/);
    expect(() => applyEdit(JOB, { op: 'add_edge', from: '_end', to: 'queued' })).toThrow(/leave a final state/);
    expect(() => applyEdit(JOB, { op: 'add_edge', from: 'queued', to: '_start' })).toThrow(/enter the start/);
  });

  it('remove_group drops a composite\'s own [*] transitions', () => {
    const src = applyEdit(JOB, { op: 'remove_group', id: 'active' });
    expect(src).toContain('browsing -> paying: buy');
    expect(src).not.toContain('[*] -> browsing');
    expect(src).not.toContain('paying -> [*]');
    expect(parse(src).diagram.edges.filter((e) => e.from === '_start')).toHaveLength(1);
  });

  it('keeps guards that start with an attribute name, and a quoted event before a guard', () => {
    const d = parse('kind state\na -> b: next [to == done]\na -> c: "log in" [ok] / greet\na -> d: e [n > 1] [to: "x"]').diagram;
    expect(d.diagnostics).toEqual([]);
    expect(d.edges.map((e) => e.label)).toEqual(['next [to == done]', 'log in [ok] / greet', 'e [n > 1]']);
    expect(d.edges[2].toLabel).toBe('x');
  });

  it('quotes activities that would read as something else', () => {
    for (const a of ['b -> c', '#tag', '// x', '[*] -> y', 'do / a; b']) {
      const src = applyEdit('kind state\ns', { op: 'add_row', table: 's', name: a });
      const d = parse(src).diagram;
      expect(d.diagnostics, src).toEqual([]);
      expect(d.nodes[0].rows!.map((r) => r.name), src).toEqual([a]);
    }
  });

  it('pseudo shapes belong to state machines', () => {
    const e = parse('a [shape: start]').diagram.diagnostics[0];
    expect(e.message).toMatch(/Unknown shape "start"/);
    expect(e.hint).toMatch(/kind state/);
    const s = parse('[*] -> a').diagram.diagnostics[0];
    expect(s.hint).toMatch(/kind state/);
    expect(parse('kind state\nx [choise]').diagram.diagnostics[0].hint).toMatch(/Did you mean \[choice\]/);
  });

  it('places a choice label beside its diamond and attaches lines at its points', async () => {
    const d = parse('kind state\na -> c\nc: "OK?" [choice]\nc -> b: [yes]\nc -> x: [no]').diagram;
    expect(d.nodes.find((n) => n.id === 'c')!.labelSide).toBe('right');
    const l = await layoutDiagram(d);
    const box = l.nodes.c;
    const into = l.edges['a->c'].points.at(-1)!;
    expect(Math.abs(into.x - (box.x + box.w / 2))).toBeLessThan(1);
    expect(Math.abs(into.y - (box.y + box.h / 2 - 15))).toBeLessThan(1.5);
    for (const id of ['c->b', 'c->x']) {
      const p = l.edges[id].points[0];
      expect(Math.abs(p.y - (box.y + box.h / 2 + 15)), id).toBeLessThan(1.5);
    }
    expect(parse('kind state\ndirection right\nc: "OK?" [choice]').diagram.nodes[0].labelSide).toBe('top');
  });
});

describe('docs/kinds', () => {
  it('every example in the class and state references parses cleanly', async () => {
    const { KIND_GUIDES } = await import('../src/guide.js');
    for (const kind of ['class', 'state']) {
      const blocks = [...KIND_GUIDES[kind].guide.matchAll(/```\n([\s\S]*?)```/g)].map((m) => m[1]);
      expect(blocks.length).toBeGreaterThan(2);
      for (const b of blocks) {
        const src = b.startsWith('kind ') ? b : `kind ${kind}\n${b}`;
        expect(parse(src).diagram.diagnostics.filter((x) => x.severity === 'error'), src).toEqual([]);
      }
    }
  });
});
