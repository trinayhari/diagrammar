import { describe, expect, it } from 'vitest';
import {
  BRANCH_COLORS,
  EXAMPLES,
  THEMES,
  applyEdit,
  applyEdits,
  describe as describeDiagram,
  exportDrawio,
  exportExcalidraw,
  exportMermaid,
  importMermaid,
  layoutDiagram,
  parse,
  parseXml,
  render,
  setNodePositions,
  topicSlug,
} from '../src/index.js';
import type { Box, Diagram, EditOp } from '../src/index.js';
import { findAll } from '../src/interop/xml.js';

const LAUNCH = `kind mindmap
title "Product launch"
Launch plan
  Marketing [color: purple]
    Blog post
    Launch video
  Engineering
    Feature freeze
    Load test
  Sales
`;

const diag = (src: string) => parse(src).diagram;
/** id<parent per topic, in source order. */
const tree = (src: string) => diag(src).nodes.map((n) => `${n.id}<${n.topic?.parent ?? ''}`);
const errors = (d: Diagram) => d.diagnostics.filter((x) => x.severity === 'error');
const edit = (src: string, op: EditOp) => applyEdit(src, op);
/** The EditError an op throws (message and hint). */
function refused(src: string, op: EditOp): { message: string; hint?: string } {
  try {
    applyEdit(src, op);
  } catch (e) {
    return e as { message: string; hint?: string };
  }
  throw new Error(`expected ${JSON.stringify(op)} to be refused`);
}

describe('kind mindmap: outline parsing', () => {
  it('reads the outline as a tree with ids from labels, depths and branches', () => {
    const d = diag(LAUNCH);
    expect(d.diagnostics).toEqual([]);
    expect(d.kind).toBe('mindmap');
    expect(d.title).toBe('Product launch');
    expect(tree(LAUNCH)).toEqual([
      'launch_plan<',
      'marketing<launch_plan',
      'blog_post<marketing',
      'launch_video<marketing',
      'engineering<launch_plan',
      'feature_freeze<engineering',
      'load_test<engineering',
      'sales<launch_plan',
    ]);
    const byId = new Map(d.nodes.map((n) => [n.id, n]));
    expect(byId.get('launch_plan')!.topic).toEqual({ parent: null, depth: 0, branch: -1 });
    expect(byId.get('marketing')!.topic).toMatchObject({ depth: 1, branch: 0 });
    expect(byId.get('launch_video')!.topic).toMatchObject({ depth: 2, branch: 0 });
    expect(byId.get('load_test')!.topic).toMatchObject({ depth: 2, branch: 1 });
    expect(byId.get('sales')!.topic).toMatchObject({ depth: 1, branch: 2 });
    expect(byId.get('marketing')!.color).toBe('purple');
    // One connector per non-central topic, parent -> child.
    expect(d.edges.map((e) => e.id)).toEqual([
      'launch_plan->marketing',
      'marketing->blog_post',
      'marketing->launch_video',
      'launch_plan->engineering',
      'engineering->feature_freeze',
      'engineering->load_test',
      'launch_plan->sales',
    ]);
    expect(d.edges.every((e) => e.arrowEnd === 'none' && e.arrowStart === 'none')).toBe(true);
  });

  it('topicSlug: lowercase words, accents dropped, digits prefixed, reserved words suffixed, long labels cut', () => {
    expect(topicSlug('Blog post')).toBe('blog_post');
    expect(topicSlug('  Café — Crème brûlée!  ')).toBe('cafe_creme_brulee');
    expect(topicSlug('2024 goals')).toBe('t_2024_goals');
    expect(topicSlug('!!!')).toBe('topic');
    expect(topicSlug('Group')).toBe('group_topic');
    expect(topicSlug('title')).toBe('title_topic');
    const long = topicSlug('An extremely long topic label that goes on and on and on');
    expect(long.length).toBeLessThanOrEqual(32);
    expect(long).toMatch(/^[a-z0-9_]+$/);
    expect(long).not.toMatch(/_$/);
  });

  it('numbers repeated labels _2, _3, with explicit ids reserved first', () => {
    const src = 'kind mindmap\nRoot\n  Ideas\n  Ideas\n  ideas: Explicit\n  Ideas';
    expect(diag(src).diagnostics).toEqual([]);
    expect(tree(src)).toEqual(['root<', 'ideas_2<root', 'ideas_3<root', 'ideas<root', 'ideas_4<root']);
  });

  it('reads lowercase explicit ids, an id alone, and keeps a capitalized word before a colon as text', () => {
    const src = 'kind mindmap\nRoot\n  mkt: Marketing\n  "q2: plan"\n  Q1: plan\n  Cost: $5\n  Mkt: Marketing\n  solo:\n  my-id.v2: Dotted';
    const d = diag(src);
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes.map((n) => [n.id, n.label])).toEqual([
      ['root', 'Root'],
      ['mkt', 'Marketing'],
      ['q2_plan', 'q2: plan'],
      ['q1_plan', 'Q1: plan'],
      ['cost_5', 'Cost: $5'],
      ['mkt_marketing', 'Mkt: Marketing'],
      ['solo', 'solo'],
      ['my-id.v2', 'Dotted'],
    ]);
  });

  it('reads quoted text with brackets, \\n line breaks, and attributes', () => {
    const d = diag('kind mindmap\nRoot\n  "Budget [draft]" [color: red, icon: lucide:wallet]\n  "Two\\nlines"');
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes[1]).toMatchObject({ label: 'Budget [draft]', color: 'red', icon: 'lucide:wallet' });
    expect(d.nodes[2].label).toBe('Two\nlines');
  });

  it('indents with tabs (a tab is four spaces)', () => {
    const src = 'kind mindmap\nRoot\n\tA\n\t\tA1\n\tB\n\t\tB1\n\t\t\tB11';
    expect(diag(src).diagnostics).toEqual([]);
    expect(tree(src)).toEqual(['root<', 'a<root', 'a1<a', 'b<root', 'b1<b', 'b11<b1']);
  });

  it('accepts deeper-than-one-step indentation and nests by relative indent', () => {
    const src = 'kind mindmap\nRoot\n      A\n            A1\n         A2\n      B';
    const d = diag(src);
    expect(tree(src)).toEqual(['root<', 'a<root', 'a1<a', 'a2<a', 'b<root']);
    // A2 is under A but indented differently from A1: a warning with a hint, not an error.
    expect(d.diagnostics).toHaveLength(1);
    expect(d.diagnostics[0]).toMatchObject({ severity: 'warning', line: 5 });
    expect(d.diagnostics[0].message).toContain('indented differently');
    expect(d.diagnostics[0].hint).toContain('A1');
  });

  it('warns on a dedent to a width no sibling uses', () => {
    const src = 'kind mindmap\nRoot\n    A\n      A1\n  B';
    const d = diag(src);
    expect(tree(src)).toEqual(['root<', 'a<root', 'a1<a', 'b<root']);
    expect(d.diagnostics.map((x) => [x.severity, x.line])).toEqual([['warning', 5]]);
    expect(d.diagnostics[0].hint).toBeTruthy();
  });

  it('reports a second central topic as an error and hangs it (and its subtree) off the first', () => {
    const src = 'kind mindmap\nRoot\n  A\nSecond\n  S1';
    const d = diag(src);
    expect(errors(d)).toHaveLength(1);
    expect(errors(d)[0]).toMatchObject({ line: 4, message: 'A mind map has one central topic' });
    expect(errors(d)[0].hint).toContain('"Root" on line 2');
    expect(tree(src)).toEqual(['root<', 'a<root', 'second<root', 's1<second']);
  });

  it('reports a topic with no text', () => {
    const d = diag('kind mindmap\nRoot\n  [color: red]');
    expect(errors(d)).toHaveLength(1);
    expect(errors(d)[0]).toMatchObject({ line: 3, message: 'A topic needs text' });
    expect(errors(d)[0].hint).toBeTruthy();
  });

  it('reports an unclosed quote', () => {
    const d = diag('kind mindmap\nRoot\n  "unclosed\n  ok');
    expect(errors(d)).toHaveLength(1);
    expect(errors(d)[0].line).toBe(3);
    expect(errors(d)[0].hint).toBeTruthy();
    expect(d.nodes.map((n) => n.id)).toContain('ok');
  });

  it('reports stray brackets after the text with a hint to quote', () => {
    const d = diag('kind mindmap\nRoot\n  Budget [color: red] extra');
    expect(errors(d)).toHaveLength(1);
    expect(errors(d)[0].hint).toContain('Quote');
  });

  it('skips comments (whole-line and trailing) and blank lines', () => {
    const src = 'kind mindmap\n# a comment\n\nRoot # the center\n\n  // another\n  A   # first\n\n    A1\n  B';
    const d = diag(src);
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes.map((n) => n.label)).toEqual(['Root', 'A', 'A1', 'B']);
    expect(tree(src)).toEqual(['root<', 'a<root', 'a1<a', 'b<root']);
  });

  it('reads title, theme and spacing before the central topic, and makes later lines topics', () => {
    const src = 'kind mindmap\ntitle "T"\ntheme dark\nspacing 1.5\nRoot\n  title page\n  theme park\n  kind words';
    const d = diag(src);
    expect(d.diagnostics).toEqual([]);
    expect(d.title).toBe('T');
    expect(d.theme).toBe('dark');
    expect(d.spacing).toBe(1.5);
    expect(d.nodes.map((n) => [n.id, n.label])).toEqual([
      ['root', 'Root'],
      ['title_page', 'title page'],
      ['theme_park', 'theme park'],
      ['kind_words', 'kind words'],
    ]);
  });

  it('warns about arrow-looking topics (mind maps have no edges) but keeps them as topics', () => {
    const d = diag('kind mindmap\nRoot\n  a -> b\n  c <-> d\n  Pros and cons');
    expect(d.diagnostics.map((x) => [x.severity, x.line, x.message])).toEqual([
      ['warning', 3, 'Mind maps have no arrows: this line is a topic'],
      ['warning', 4, 'Mind maps have no arrows: this line is a topic'],
    ]);
    expect(d.nodes.map((n) => n.label)).toEqual(['Root', 'a -> b', 'c <-> d', 'Pros and cons']);
    expect(d.edges).toHaveLength(3);
  });

  it('ignores a layout block with a warning', () => {
    const src = 'kind mindmap\nRoot\n  A\nlayout {\n  a: 100, 200\n}';
    const d = diag(src);
    expect(d.diagnostics).toHaveLength(1);
    expect(d.diagnostics[0]).toMatchObject({ severity: 'warning', line: 4 });
    expect(d.diagnostics[0].message).toContain('layout block is ignored');
    expect(d.positions).toEqual({});
    expect(d.nodes.map((n) => n.id)).toEqual(['root', 'a']);
  });

  it('warns that direction is ignored in a mind map', () => {
    const d = diag('kind mindmap\ndirection down\nRoot\n  A');
    expect(d.diagnostics).toHaveLength(1);
    expect(d.diagnostics[0]).toMatchObject({ severity: 'warning', line: 2 });
    expect(d.diagnostics[0].hint).toBeTruthy();
    expect(d.nodes.map((n) => n.id)).toEqual(['root', 'a']);
  });

  it('reports a lone "}" with a mind map hint, and a quoted one is a topic', () => {
    const d = diag('kind mindmap\nRoot\n  A\n}');
    expect(errors(d)).toHaveLength(1);
    expect(errors(d)[0]).toMatchObject({ line: 4, message: 'Unexpected "}"' });
    expect(errors(d)[0].hint).toMatch(/Mind maps/);
    const q = diag('kind mindmap\nRoot\n  "}"');
    expect(q.diagnostics).toEqual([]);
    expect(q.nodes[1].label).toBe('}');
  });

  it('sublabel is not a topic attribute', () => {
    const d = diag('kind mindmap\nRoot\n  A [sublabel: x]');
    expect(d.diagnostics[0].message).toBe('Unknown topic attribute "sublabel"');
    expect(d.diagnostics[0].hint).toBeTruthy();
  });

  it('reports statements written before the kind line', () => {
    const d = diag('a -> b\nkind mindmap\nRoot');
    expect(errors(d).some((x) => x.message === 'Mind map topics go after the kind line')).toBe(true);
  });

  it('flags unknown topic attributes as topic attributes with a suggestion', () => {
    const d = diag('kind mindmap\nRoot\n  A [colour: red]');
    expect(d.diagnostics[0].message).toBe('Unknown topic attribute "colour"');
    expect(d.diagnostics[0].hint).toContain('color');
  });

  it('an empty mind map has no topics and no errors', () => {
    const d = diag('kind mindmap\n');
    expect(d.nodes).toEqual([]);
    expect(errors(d)).toEqual([]);
    for (const x of d.diagnostics) expect(x.hint).toBeTruthy();
  });

  it('every diagnostic from a messy outline carries a hint', () => {
    const src = [
      'kind mindmap',
      'title "Messy"',
      'Root',
      '    A',
      '  B',
      '      B1',
      '    B2',
      '  a -> b',
      '  [color: red]',
      '  Text ] [color: red] junk',
      '  X [colour: red]',
      '  Y [color: nope]',
      '  dup: One',
      '  dup: Two',
      'Second',
      'layout {',
      '  a: 1, 2',
      '}',
      '  "unclosed',
    ].join('\n');
    const d = diag(src);
    expect(d.diagnostics.length).toBeGreaterThanOrEqual(8);
    for (const x of d.diagnostics) expect(x.hint, `${x.line}: ${x.message}`).toBeTruthy();
  });
});

describe('kind mindmap: layout', () => {
  const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const sources = { launch: LAUNCH, study: EXAMPLES['mindmap-study'].source, ex: EXAMPLES['mindmap-launch'].source };

  for (const [name, src] of Object.entries(sources)) {
    it(`places every topic without overlaps (${name})`, async () => {
      const d = diag(src);
      const layout = await layoutDiagram(d);
      const boxes = d.nodes.map((n) => [n.id, layout.nodes[n.id]] as const);
      for (const [id, b] of boxes) {
        expect(b, id).toBeDefined();
        for (const k of ['x', 'y', 'w', 'h'] as const) expect(Number.isFinite(b[k]), `${id}.${k}`).toBe(true);
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.x + b.w).toBeLessThanOrEqual(layout.width + 0.5);
        expect(b.y + b.h).toBeLessThanOrEqual(layout.height + 0.5);
      }
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i][1], boxes[j][1]), `${boxes[i][0]} / ${boxes[j][0]}`).toBe(false);
      // A connector for every edge, starting and ending at its topics.
      for (const e of d.edges) {
        const route = layout.edges[e.id];
        expect(route?.points.length, e.id).toBeGreaterThanOrEqual(2);
      }
      expect(layout.groups).toEqual({});
    });
  }

  it('puts the central topic between the two sides, and uses both sides with two or more branches', async () => {
    const d = diag(LAUNCH);
    const layout = await layoutDiagram(d);
    const root = layout.nodes.launch_plan;
    const rootCy = root.y + root.h / 2;
    const branches = d.nodes.filter((n) => n.topic?.depth === 1).map((n) => n.id);
    const right = branches.filter((id) => layout.nodes[id].x >= root.x + root.w);
    const left = branches.filter((id) => layout.nodes[id].x + layout.nodes[id].w <= root.x);
    expect(right.length + left.length).toBe(branches.length);
    expect(right.length).toBeGreaterThan(0);
    expect(left.length).toBeGreaterThan(0);
    // Subtopics stay on their branch's side, further out.
    for (const n of d.nodes.filter((x) => (x.topic?.depth ?? 0) >= 2)) {
      const b = layout.nodes[n.id];
      const p = layout.nodes[n.topic!.parent!];
      if (right.includes(n.topic!.parent!)) expect(b.x).toBeGreaterThan(p.x + p.w - 1);
      if (left.includes(n.topic!.parent!)) expect(b.x + b.w).toBeLessThan(p.x + 1);
    }
    // The central topic is vertically within each side's span.
    for (const side of [right, left]) {
      const top = Math.min(...side.map((id) => layout.nodes[id].y));
      const bottom = Math.max(...side.map((id) => layout.nodes[id].y + layout.nodes[id].h));
      expect(rootCy).toBeGreaterThanOrEqual(top - 1);
      expect(rootCy).toBeLessThanOrEqual(bottom + 1);
    }
  });

  it('a single branch goes to the right', async () => {
    const layout = await layoutDiagram(diag('kind mindmap\nRoot\n  Only\n    Leaf'));
    expect(layout.nodes.only.x).toBeGreaterThan(layout.nodes.root.x + layout.nodes.root.w);
    expect(layout.nodes.leaf.x).toBeGreaterThan(layout.nodes.only.x + layout.nodes.only.w);
  });

  it('is deterministic', async () => {
    const a = await layoutDiagram(diag(EXAMPLES['mindmap-study'].source));
    const b = await layoutDiagram(diag(EXAMPLES['mindmap-study'].source));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('ignores positions: a layout block changes nothing', async () => {
    const a = await layoutDiagram(diag(LAUNCH));
    const b = await layoutDiagram(diag(LAUNCH + 'layout {\n  sales: 900, 900\n  marketing: 0, 0\n}\n'));
    expect(b.nodes).toEqual(a.nodes);
  });

  it('spacing spreads the map out', async () => {
    const a = await layoutDiagram(diag(LAUNCH));
    const b = await layoutDiagram(diag(LAUNCH.replace('title', 'spacing 2\ntitle')));
    expect(b.width).toBeGreaterThan(a.width);
    expect(b.height).toBeGreaterThan(a.height);
  });

  it('lays out an empty map and a lone central topic', async () => {
    const empty = await layoutDiagram(diag('kind mindmap\n'));
    expect(empty.nodes).toEqual({});
    const lone = await layoutDiagram(diag('kind mindmap\nAlone'));
    expect(Object.keys(lone.nodes)).toEqual(['alone']);
    expect(lone.width).toBeGreaterThan(0);
  });

  it('the central topic is larger than branches, which are larger than leaves (same text)', async () => {
    const layout = await layoutDiagram(diag('kind mindmap\nWord\n  Word\n    Word'));
    expect(layout.nodes.word.h).toBeGreaterThan(layout.nodes.word_2.h);
    expect(layout.nodes.word_2.h).toBeGreaterThan(layout.nodes.word_3.h);
  });
});

describe('kind mindmap: render', () => {
  it.each(THEMES)('renders the launch map in the %s theme', async (theme) => {
    const { svg, diagram, diagnostics } = await render(LAUNCH, { theme });
    expect(diagnostics).toEqual([]);
    expect(svg).not.toMatch(/NaN|undefined|Infinity/);
    expect(svg.match(/data-fd-kind="node"/g)).toHaveLength(diagram.nodes.length);
    expect(svg.match(/data-fd-kind="branch"/g)).toHaveLength(diagram.edges.length);
    expect(svg).toContain('data-fd-topic="root"');
    expect(svg).toContain('data-fd-topic="branch"');
    expect(svg).toContain('data-fd-topic="leaf"');
    for (const n of diagram.nodes) expect(svg).toContain(`data-fd-id="${n.id}"`);
    // No arrowheads or edge label pills on a mind map.
    expect(svg).not.toContain('data-fd-kind="edge-label"');
  });

  it('colors each branch differently, and a branch color applies to its subtree', async () => {
    const { svg } = await render('kind mindmap\nRoot\n  A\n    A1\n  B [color: red]\n    B1');
    const stroke = (to: string) => new RegExp(`stroke="([^"]+)"[^>]*data-fd-kind="branch" data-fd-to="${to}"`).exec(svg)?.[1];
    expect(stroke('a')).toBeTruthy();
    expect(stroke('a')).toBe(stroke('a1'));
    expect(stroke('b')).toBe(stroke('b1'));
    expect(stroke('a')).not.toBe(stroke('b'));
    expect(BRANCH_COLORS[0]).toBe('blue');
  });

  it('draws topics with a shape as graph shapes, and escapes text', async () => {
    const { svg } = await render('kind mindmap\nRoot\n  "<b>&" [shape: hexagon]\n  icon [icon: lucide:rocket]');
    expect(svg).not.toContain('<b>');
    expect(svg).toContain('&lt;b&gt;&amp;');
    expect(svg).toContain('data-fd-id="b"');
    expect(svg).not.toMatch(/data-fd-id="b"[^>]*data-fd-topic/);
  });

  it('renders both mind map examples', async () => {
    for (const name of ['mindmap-launch', 'mindmap-study']) {
      const { svg, diagram, diagnostics } = await render(EXAMPLES[name].source);
      expect(diagram.kind).toBe('mindmap');
      expect(errors({ ...diagram, diagnostics } as Diagram), name).toEqual([]);
      expect(svg).not.toMatch(/NaN/);
      expect(svg.match(/data-fd-kind="node"/g)?.length).toBe(diagram.nodes.length);
    }
  });
});

describe('kind mindmap: describe()', () => {
  it('describes the outline with ids, no direction, and no edges list', () => {
    const text = describeDiagram(diag(LAUNCH.replace('Sales', 'Sales [icon: lucide:coins]')));
    expect(text).toBe(
      [
        'Title: Product launch',
        'Kind: mindmap, theme: default',
        'Topics (8), as the outline (id "text"):',
        '  launch_plan "Launch plan"',
        '    marketing "Marketing" (color purple)',
        '      blog_post "Blog post"',
        '      launch_video "Launch video"',
        '    engineering "Engineering"',
        '      feature_freeze "Feature freeze"',
        '      load_test "Load test"',
        '    sales "Sales" (icon lucide:coins)',
      ].join('\n'),
    );
  });

  it('shows explicit shapes and multi-line text with \\n', () => {
    const text = describeDiagram(diag('kind mindmap\nRoot\n  x: "Two\\nlines" [shape: circle]'));
    expect(text).toContain('x "Two\\nlines" (circle)');
  });
});

describe('kind mindmap: edits', () => {
  it('add_node with a parent appends to the end of its subtopics; the id stays implicit when the text gives it', () => {
    const out = edit(LAUNCH, { op: 'add_node', id: 'press_kit', label: 'Press kit', parent: 'marketing' });
    expect(out).toContain('    Launch video\n    Press kit\n  Engineering');
    expect(tree(out)).toContain('press_kit<marketing');
    expect(diag(out).diagnostics).toEqual([]);
  });

  it('add_node writes the id only when the text would give another one', () => {
    const out = edit(LAUNCH, { op: 'add_node', id: 'pk', label: 'Press kit', parent: 'marketing' });
    expect(out).toContain('    pk: Press kit\n');
    expect(tree(out)).toContain('pk<marketing');
    // Capitalized text before a colon is text; lowercase text that reads as an id is quoted.
    const q = edit(LAUNCH, { op: 'add_node', id: 'q1_plan', label: 'Q1: plan', parent: 'sales' });
    expect(q).toContain('    Q1: plan\n');
    expect(diag(q).nodes.find((n) => n.id === 'q1_plan')?.label).toBe('Q1: plan');
    const lower = edit(LAUNCH, { op: 'add_node', id: 'q1_plan', label: 'q1: plan', parent: 'sales' });
    expect(lower).toContain('    "q1: plan"');
    expect(diag(lower).nodes.find((n) => n.id === 'q1_plan')?.label).toBe('q1: plan');
    const x = edit(LAUNCH, { op: 'add_node', id: 'x', label: 'q1: plan', parent: 'sales' });
    expect(diag(x).nodes.find((n) => n.id === 'x')?.label).toBe('q1: plan');
    // A label that is a directive word stays a topic.
    const t = edit(LAUNCH, { op: 'add_node', id: 'title_page', label: 'title page', parent: 'sales' });
    expect(diag(t).nodes.find((n) => n.id === 'title_page')).toMatchObject({ label: 'title page', topic: { parent: 'sales' } });
    expect(diag(t).title).toBe('Product launch');
    // A repeated label: the copy gets _2 and stays implicit when it comes last.
    const dup = edit(LAUNCH, { op: 'add_node', id: 'blog_post_2', label: 'Blog post', parent: 'sales' });
    expect(dup).toContain('  Sales\n    Blog post');
    expect(tree(dup)).toContain('blog_post_2<sales');
    expect(tree(dup)).toContain('blog_post<marketing');
  });

  it('add_node of a repeated label before the original writes its id, so the original keeps its id', () => {
    const src = 'kind mindmap\nRoot\n  A\n  B\n    Idea';
    const out = edit(src, { op: 'add_node', id: 'idea_2', label: 'Idea', parent: 'a' });
    expect(tree(out)).toEqual(['root<', 'a<root', 'idea_2<a', 'b<root', 'idea<b']);
  });

  it('add_node without parent makes a branch of the central topic', () => {
    const out = edit(LAUNCH, { op: 'add_node', id: 'support', label: 'Support', attrs: { color: 'green' } });
    expect(out.trimEnd().endsWith('  Sales\n  Support [color: green]')).toBe(true);
    expect(tree(out)).toContain('support<launch_plan');
  });

  it('add_node into an empty map makes the central topic after the directives', () => {
    const out = edit('kind mindmap\ntitle "X"\n# notes\n', { op: 'add_node', id: 'root', label: 'Root' });
    expect(out.trimEnd()).toBe('kind mindmap\ntitle "X"\n# notes\nRoot');
    const explicit = edit('kind mindmap\n', { op: 'add_node', id: 'center', label: 'Root' });
    expect(tree(explicit)).toEqual(['center<']);
    // Then a branch under it.
    const next = edit(out, { op: 'add_node', id: 'a', label: 'A' });
    expect(next.trimEnd()).toBe('kind mindmap\ntitle "X"\n# notes\nRoot\n  A');
  });

  it('add_node under a leaf indents one step of the file’s own indent', () => {
    const tabs = 'kind mindmap\nRoot\n\tA\n\t\tA1';
    const out = edit(tabs, { op: 'add_node', id: 'deep', label: 'Deep', parent: 'a1' });
    expect(out.trimEnd()).toBe('kind mindmap\nRoot\n\tA\n\t\tA1\n\t\t\tDeep');
    const four = 'kind mindmap\nRoot\n    A';
    expect(edit(four, { op: 'add_node', id: 'a1', label: 'A1', parent: 'a' }).trimEnd()).toBe('kind mindmap\nRoot\n    A\n        A1');
  });

  it('add_node refuses a taken id, an unknown parent and groups, with hints', () => {
    expect(refused(LAUNCH, { op: 'add_node', id: 'sales', parent: 'marketing' }).message).toMatch(/already used/);
    const e = refused(LAUNCH, { op: 'add_node', id: 'z', parent: 'nope' });
    expect(e.message).toMatch(/No topic "nope"/);
    expect(e.hint).toContain('marketing');
    const upper = refused(LAUNCH, { op: 'add_node', id: 'Press', label: 'Press', parent: 'sales' });
    expect(upper.message).toMatch(/can't be a topic id/);
    expect(upper.hint).toContain('press');
    const g = refused(LAUNCH, { op: 'add_node', id: 'z', group: 'g' });
    expect(g.message).toMatch(/no groups/);
    expect(g.hint).toBeTruthy();
  });

  it('update_node label keeps the id: implicit when the new text gives it, explicit otherwise; keeps trailing comments', () => {
    const src = LAUNCH.replace('Marketing [color: purple]', 'Marketing [color: purple]  # owner: Ana');
    const same = edit(src, { op: 'update_node', id: 'marketing', label: 'MARKETING' });
    expect(same).toContain('  MARKETING [color: purple]  # owner: Ana\n');
    const other = edit(src, { op: 'update_node', id: 'marketing', label: 'Marketing & PR' });
    expect(other).toContain('  marketing: Marketing & PR [color: purple]  # owner: Ana\n');
    expect(tree(other)).toEqual(tree(src));
    expect(diag(other).nodes.find((n) => n.id === 'marketing')?.label).toBe('Marketing & PR');
  });

  it('update_node attrs patches attributes', () => {
    const out = edit(LAUNCH, { op: 'update_node', id: 'marketing', attrs: { color: null, icon: 'lucide:rocket' } });
    expect(out).toContain('  Marketing [icon: lucide:rocket]\n');
    const d = diag(out);
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes.find((n) => n.id === 'marketing')).toMatchObject({ icon: 'lucide:rocket', color: undefined });
  });

  it('update_node parent moves the topic with its subtree, re-indented under the new parent', () => {
    const out = edit(LAUNCH, { op: 'update_node', id: 'marketing', parent: 'engineering' });
    expect(out).toBe(
      'kind mindmap\ntitle "Product launch"\nLaunch plan\n  Engineering\n    Feature freeze\n    Load test\n    Marketing [color: purple]\n      Blog post\n      Launch video\n  Sales\n',
    );
    expect(tree(out)).toContain('blog_post<marketing');
    expect(tree(out)).toContain('marketing<engineering');
    // And back up to the central topic, as its last branch.
    const back = edit(out, { op: 'update_node', id: 'marketing', parent: 'launch_plan' });
    expect(tree(back)).toContain('marketing<launch_plan');
    expect(back.trimEnd().endsWith('  Sales\n  Marketing [color: purple]\n    Blog post\n    Launch video')).toBe(true);
  });

  it('update_node parent and label together', () => {
    const out = edit(LAUNCH, { op: 'update_node', id: 'load_test', label: 'Soak test', parent: 'sales' });
    const d = diag(out);
    expect(d.nodes.find((n) => n.id === 'load_test')).toMatchObject({ label: 'Soak test', topic: { parent: 'sales' } });
  });

  it('update_node refuses moves into its own subtree, of the central topic, to no parent, and groups', () => {
    const own = refused(LAUNCH, { op: 'update_node', id: 'marketing', parent: 'blog_post' });
    expect(own.message).toMatch(/own subtopic/);
    expect(own.hint).toBeTruthy();
    expect(refused(LAUNCH, { op: 'update_node', id: 'marketing', parent: 'marketing' }).message).toMatch(/own subtopic/);
    const root = refused(LAUNCH, { op: 'update_node', id: 'launch_plan', parent: 'sales' });
    expect(root.message).toMatch(/central topic/);
    expect(root.hint).toBeTruthy();
    expect(refused(LAUNCH, { op: 'update_node', id: 'sales', parent: null }).hint).toBeTruthy();
    expect(refused(LAUNCH, { op: 'update_node', id: 'sales', group: 'g' }).message).toMatch(/no groups/);
    expect(refused(LAUNCH, { op: 'update_node', id: 'nope', label: 'x' }).message).toMatch(/No topic "nope"/);
  });

  it('update_node with the current parent is a no-op', () => {
    expect(edit(LAUNCH, { op: 'update_node', id: 'blog_post', parent: 'marketing' })).toBe(LAUNCH);
  });

  // Moving a topic after a namesake under the new parent would swap their implicit ids (ideas <-> ideas_2).
  it('update_node parent keeps the moved topic’s id when another topic has the same text', () => {
    const src = 'kind mindmap\nRoot\n  A\n    Ideas [color: red]\n      Sub\n  B\n    Ideas';
    const out = edit(src, { op: 'update_node', id: 'ideas', parent: 'b' });
    const d = diag(out);
    expect(d.nodes.find((n) => n.id === 'ideas')).toMatchObject({ color: 'red', topic: { parent: 'b' } });
    expect(d.nodes.find((n) => n.id === 'ideas_2')?.color).toBeUndefined();
    expect(d.nodes.find((n) => n.id === 'sub')?.topic?.parent).toBe('ideas');
  });

  it('update_node parent keeps a namesake’s id when the moved topic passes it', () => {
    const src = 'kind mindmap\nRoot\n  A\n    Ideas\n  B\n    Ideas [color: red]\n  C';
    const out = edit(src, { op: 'update_node', id: 'ideas', parent: 'c' });
    const d = diag(out);
    expect(d.nodes.find((n) => n.id === 'ideas')?.topic?.parent).toBe('c');
    expect(d.nodes.find((n) => n.id === 'ideas_2')).toMatchObject({ color: 'red', topic: { parent: 'b' } });
  });

  it('remove_node keeps the ids of other topics with the same text', () => {
    const src = 'kind mindmap\nRoot\n  A\n    Ideas\n  B\n    Ideas';
    const out = edit(src, { op: 'remove_node', id: 'ideas' });
    expect(tree(out)).toEqual(['root<', 'a<root', 'b<root', 'ideas_2<b']);
  });

  it('remove_node removes the topic and its subtree', () => {
    const out = edit(LAUNCH, { op: 'remove_node', id: 'marketing' });
    expect(tree(out)).toEqual(['launch_plan<', 'engineering<launch_plan', 'feature_freeze<engineering', 'load_test<engineering', 'sales<launch_plan']);
    expect(edit(LAUNCH, { op: 'remove_node', id: 'load_test' })).not.toContain('Load test');
  });

  it('remove_node refuses the central topic while it has branches, and removes it once alone', () => {
    const e = refused(LAUNCH, { op: 'remove_node', id: 'launch_plan' });
    expect(e.message).toMatch(/central topic/);
    expect(e.hint).toBeTruthy();
    const out = edit('kind mindmap\ntitle "T"\nRoot\n', { op: 'remove_node', id: 'root' });
    expect(diag(out).nodes).toEqual([]);
    expect(diag(out).title).toBe('T');
  });

  it('rename_node changes an id by writing it on the line', () => {
    const out = edit(LAUNCH, { op: 'rename_node', id: 'blog_post', newId: 'blog' });
    expect(out).toContain('    blog: Blog post\n');
    expect(tree(out)).toContain('blog<marketing');
    expect(diag(out).diagnostics).toEqual([]);
    // Subtopics follow the renamed topic.
    const parent = edit(LAUNCH, { op: 'rename_node', id: 'marketing', newId: 'mkt' });
    expect(tree(parent)).toContain('blog_post<mkt');
    expect(diag(parent).nodes.find((n) => n.id === 'mkt')?.color).toBe('purple');
  });

  it('rename_node refuses an id that is not lowercase', () => {
    const e = refused(LAUNCH, { op: 'rename_node', id: 'sales', newId: 'Sales' });
    expect(e.message).toMatch(/can't be a topic id/);
    expect(e.hint).toBeTruthy();
  });

  it('rename_node keeps the ids of namesakes', () => {
    const src = 'kind mindmap\nRoot\n  A\n    Ideas\n  B\n    Ideas';
    const out = edit(src, { op: 'rename_node', id: 'ideas', newId: 'thoughts' });
    expect(tree(out)).toEqual(['root<', 'a<root', 'thoughts<a', 'b<root', 'ideas_2<b']);
  });

  it('refuses edge, group and move operations with hints', () => {
    const ops: EditOp[] = [
      { op: 'add_edge', from: 'sales', to: 'marketing' },
      { op: 'update_edge', id: 'launch_plan->sales', label: 'x' },
      { op: 'remove_edge', id: 'launch_plan->sales' },
      { op: 'add_group', id: 'g' },
      { op: 'update_group', id: 'g', label: 'x' },
      { op: 'remove_group', id: 'g' },
      { op: 'move', id: 'sales', x: 1, y: 2 },
    ];
    for (const op of ops) {
      const e = refused(LAUNCH, op);
      expect(e.message, op.op).toMatch(/Mind maps/);
      expect(e.hint, op.op).toContain('parent');
    }
  });

  it('set works on a mind map: theme goes above the central topic', () => {
    const out = edit(LAUNCH, { op: 'set', key: 'theme', value: 'dark' });
    const d = diag(out);
    expect(d.theme).toBe('dark');
    expect(d.diagnostics).toEqual([]);
    expect(tree(out)).toEqual(tree(LAUNCH));
  });

  it('preserves comments and blank lines it does not touch', () => {
    const src = 'kind mindmap\n# The plan\nRoot  # center\n\n  # the first branch\n  A\n    A1  # leaf note\n\n  B\n';
    const out = edit(src, { op: 'add_node', id: 'b1', label: 'B1', parent: 'b' });
    expect(out).toBe('kind mindmap\n# The plan\nRoot  # center\n\n  # the first branch\n  A\n    A1  # leaf note\n\n  B\n    B1\n');
    const moved = edit(src, { op: 'update_node', id: 'a1', parent: 'b' });
    expect(moved).toContain('# The plan');
    expect(moved).toContain('# the first branch');
    expect(moved).toContain('A1  # leaf note');
    expect(tree(moved)).toContain('a1<b');
  });

  it('applyEdits applies a batch in order and names the failing op', () => {
    const { source, diagnostics } = applyEdits(LAUNCH, [
      { op: 'add_node', id: 'press', label: 'Press kit', parent: 'marketing' },
      { op: 'add_node', id: 'quotes', label: 'Quotes', parent: 'press' },
      { op: 'update_node', id: 'press', parent: 'sales' },
      { op: 'remove_node', id: 'engineering' },
      { op: 'update_node', id: 'sales', label: 'Sales & PR' },
    ]);
    expect(diagnostics).toEqual([]);
    expect(tree(source)).toEqual([
      'launch_plan<',
      'marketing<launch_plan',
      'blog_post<marketing',
      'launch_video<marketing',
      'sales<launch_plan',
      'press<sales',
      'quotes<press',
    ]);
    expect(diag(source).nodes.find((n) => n.id === 'sales')?.label).toBe('Sales & PR');
    expect(() => applyEdits(LAUNCH, [{ op: 'add_node', id: 'ok', parent: 'sales' }, { op: 'add_edge', from: 'ok', to: 'sales' }])).toThrow(/Operation 2 \(add_edge\)/);
  });

  it('setNodePositions is a no-op on a mind map', () => {
    expect(setNodePositions(LAUNCH, { sales: { x: 10, y: 20 }, marketing: { x: 1, y: 1 } })).toBe(LAUNCH);
  });

  it('refuses parent on a graph, with a hint', () => {
    const e = refused('a -> b', { op: 'add_node', id: 'c', parent: 'a' });
    expect(e.message).toMatch(/mind map/);
    expect(e.hint).toBeTruthy();
  });
});

describe('kind mindmap: Mermaid import', () => {
  const imp = (text: string) => {
    const r = importMermaid(text);
    return { ...r, d: diag(r.source) };
  };

  it('imports shapes and their ids, keeping the central topic in the mind map look', () => {
    const { d, warnings } = imp('mindmap\n  root((Launch))\n    sq[Square]\n    rd(Rounded)\n    ci((Circle))\n    bang))Bang((\n    cl)Cloud(\n    hx{{Hex}}\n    Plain text');
    expect(warnings).toEqual([]);
    expect(d.diagnostics).toEqual([]);
    expect(d.kind).toBe('mindmap');
    expect(d.nodes.map((n) => [n.id, n.label, n.attrs.shape ?? ''])).toEqual([
      ['root', 'Launch', ''],
      ['sq', 'Square', 'rect'],
      ['rd', 'Rounded', 'rounded'],
      ['ci', 'Circle', 'circle'],
      ['bang', 'Bang', 'cloud'],
      ['cl', 'Cloud', 'cloud'],
      ['hx', 'Hex', 'hexagon'],
      ['plain_text', 'Plain text', ''],
    ]);
    expect(d.nodes.slice(1).every((n) => n.topic?.parent === 'root')).toBe(true);
  });

  it('imports ::icon for Font Awesome and Material Design classes, and notes others', () => {
    const { d, warnings } = imp('mindmap\n  Root\n    A\n    ::icon(fa fa-book)\n    B\n    ::icon(mdi mdi-skull)\n    C\n    ::icon(fab fa-github)\n    D\n    ::icon(material-icons foo)');
    expect(d.diagnostics).toEqual([]);
    const icons = d.nodes.map((n) => n.icon ?? '');
    // Font Awesome classes map to an icon name of some set (which one is the importer's choice), mdi to mdi.
    expect(icons[0]).toBe('');
    expect(icons[1]).toMatch(/^[a-z0-9-]+:book$/);
    expect(icons[2]).toBe('mdi:skull');
    expect(icons[3]).toMatch(/^[a-z0-9-]+:github$/);
    expect(icons[4]).toBe('');
    expect(warnings.filter((w) => w.includes('material-icons foo'))).toHaveLength(1);
  });

  it('drops :::class styles with one note', () => {
    const { d, warnings } = imp('mindmap\n  Root\n    A:::urgent large\n    B\n    :::other');
    expect(d.nodes.map((n) => n.label)).toEqual(['Root', 'A', 'B']);
    expect(warnings).toEqual(['Skipped 2 ":::class" styles (Mermaid CSS classes); give topics a color instead, e.g. [color: purple].']);
  });

  it('reads <br> as a line break and strips markdown string syntax', () => {
    const { d } = imp('mindmap\n  Root\n    a["`A **bold** idea<br>on two lines`"]\n    b["*Italic* text"]\n    c[One<br/>Two]');
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes.map((n) => n.label)).toEqual(['Root', 'A bold idea\non two lines', 'Italic text', 'One\nTwo']);
  });

  it('keeps the indentation tree, with uneven indents and tabs', () => {
    const { d } = imp('mindmap\n Root\n   A\n        A1\n        A2\n   B\n\tB0');
    expect(d.nodes.map((n) => `${n.id}<${n.topic?.parent ?? ''}`)).toEqual(['root<', 'a<root', 'a1<a', 'a2<a', 'b<root', 'b0<b']);
  });

  it('takes the title from front matter', () => {
    const { d } = imp('---\ntitle: Hello\n---\nmindmap\n  Root\n    A');
    expect(d.title).toBe('Hello');
    expect(d.nodes).toHaveLength(2);
  });

  it('puts a second root under the first, with a note', () => {
    const { d, warnings } = imp('mindmap\n  Root\n    A\n  Second');
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes.map((n) => `${n.id}<${n.topic?.parent ?? ''}`)).toEqual(['root<', 'a<root', 'second<root']);
    expect(warnings.join(' ')).toContain('second central topic');
  });

  // A second root goes under the first, with its own subtopics under it.
  it('keeps the subtopics of a second root under it', () => {
    const { d } = imp('mindmap\n  Root\n    A\n  Second\n    Child');
    expect(d.nodes.map((n) => `${n.id}<${n.topic?.parent ?? ''}`)).toEqual(['root<', 'a<root', 'second<root', 'child<second']);
  });

  it('quotes topics that would read as ids or directives', () => {
    const { d } = imp('mindmap\n  Root\n    Q1: plan\n    title page\n    kind of');
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes.map((n) => n.label)).toEqual(['Root', 'Q1: plan', 'title page', 'kind of']);
  });

  it('reports an empty mind map', () => {
    const r = importMermaid('mindmap\n');
    expect(r.source).toBe('');
    expect(r.warnings.join(' ')).toMatch(/no topics/);
  });
});

describe('kind mindmap: Mermaid export and round trip', () => {
  const shape = (d: Diagram) => d.nodes.map((n) => [n.label, n.topic?.parent ? d.nodes.find((p) => p.id === n.topic!.parent)?.label : null, n.attrs.shape ?? '', n.icon ?? '']);

  it('exports the outline with the root as (( )), shapes as delimiters and icons', () => {
    const d = diag('kind mindmap\ntitle "T"\nRoot\n  A [shape: hexagon]\n    A1 [icon: mdi:skull]\n  "Tools (beta)"\n  "Two\\nlines"\n  Plain');
    const mm = exportMermaid(d);
    expect(mm).toBe(
      ['---', 'title: "T"', '---', 'mindmap', '  root((Root))', '    a{{A}}', '      A1', '      ::icon(mdi mdi-skull)', '    tools_beta["Tools (beta)"]', '    two_lines["Two<br/>lines"]', '    Plain', ''].join('\n'),
    );
  });

  it('round-trips through Mermaid', () => {
    const src = 'kind mindmap\ntitle "T"\nRoot\n  A [shape: hexagon]\n    A1 [icon: mdi:skull]\n    "Q1: plan"\n  "Tools (beta)"\n  "Two\\nlines" [shape: rect]\n  say "hi"\n  Plain\n    Deeper\n      Deepest';
    const d1 = diag(src);
    expect(d1.diagnostics).toEqual([]);
    const r = importMermaid(exportMermaid(d1));
    expect(r.warnings).toEqual([]);
    const d2 = diag(r.source);
    expect(d2.diagnostics).toEqual([]);
    expect(d2.title).toBe('T');
    // A plain topic whose text needs quoting is exported as id["text"], which Mermaid draws (and imports) as a box.
    const plainSpecial = (d: Diagram) => shape(d).map((x) => (x[0] === 'Tools (beta)' ? [...x.slice(0, 2), '', x[3]] : x));
    expect(plainSpecial(d2)).toEqual(shape(d1));
  });

  it('round-trips both mind map examples (structure and text)', () => {
    for (const name of ['mindmap-launch', 'mindmap-study']) {
      const d1 = diag(EXAMPLES[name].source);
      const r = importMermaid(exportMermaid(d1));
      const d2 = diag(r.source);
      expect(errors(d2), name).toEqual([]);
      expect(d2.nodes.map((n) => [n.label, n.topic?.depth]), name).toEqual(d1.nodes.map((n) => [n.label, n.topic?.depth]));
    }
  });
});

describe('kind mindmap: draw.io and Excalidraw export', () => {
  for (const name of ['mindmap-launch', 'mindmap-study']) {
    it(`exports ${name} to draw.io as valid XML with every topic and curved connectors`, async () => {
      const d = diag(EXAMPLES[name].source);
      const layout = await layoutDiagram(d);
      const xml = exportDrawio(d, layout);
      expect(xml).not.toMatch(/NaN/);
      const cells = findAll(parseXml(xml), 'mxCell');
      for (const n of d.nodes) {
        const cell = cells.find((c) => c.attrs.id === n.id);
        expect(cell, n.id).toBeDefined();
        expect(cell!.attrs.value).toContain(n.label.split('\n')[0].replace(/&/g, '&amp;').split(' ')[0]);
      }
      for (const e of d.edges) {
        const cell = cells.find((c) => c.attrs.id === e.id);
        expect(cell, e.id).toBeDefined();
        expect(cell!.attrs.style).toContain('curved=1');
        expect(cell!.attrs.style).not.toContain('endArrow=block');
      }
    });

    it(`exports ${name} to Excalidraw as valid JSON with every topic's text`, async () => {
      const d = diag(EXAMPLES[name].source);
      const layout = await layoutDiagram(d);
      const json = JSON.parse(exportExcalidraw(d, layout));
      expect(json).toMatchObject({ type: 'excalidraw', version: 2 });
      const els = json.elements as Array<{ id: string; type: string; text?: string; x: number; y: number }>;
      expect(new Set(els.map((e) => e.id)).size).toBe(els.length);
      const texts = els.filter((e) => e.type === 'text').map((e) => e.text ?? '');
      for (const n of d.nodes) expect(texts.some((t) => t.replace(/\n/g, ' ').includes(n.label.split('\n')[0].split(' ')[0])), n.id).toBe(true);
      for (const e of els) expect(Number.isFinite(e.x) && Number.isFinite(e.y), e.id).toBe(true);
    });
  }
});
