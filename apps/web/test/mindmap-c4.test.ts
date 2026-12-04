import { CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { StringStream } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { EXAMPLES, parse, type Diagram } from '@diagrammar/core';
import { describe, expect, it } from 'vitest';
import { addNodeOps, connectOps, connectToNewNodeOps, deleteOps, dropTargetTopic, duplicateOps, isUnderTopic, topicDropOps, tryApply } from '../src/lib/canvasOps';
import { diagrammarCompletion } from '../src/lib/cm/extensions';
import { diagrammarStreamParser as parser } from '../src/lib/cm/language';
import { layoutSignature } from '../src/lib/engine';
import { formatSource } from '../src/lib/format';

const MAP = `kind mindmap
title "Launch"
Launch plan
  Marketing [color: purple]
    Blog post
    Launch video
  Engineering
    Feature freeze
      Code review
  Sales
`;

const d = (src = MAP) => parse(src).diagram;
const apply = (ops: Parameters<typeof tryApply>[1], s = MAP) => {
  const r = tryApply(s, ops);
  if ('error' in r) throw new Error(`${r.error} (${r.hint})`);
  return r.source;
};
const tree = (src: string) => parse(src).diagram.nodes.map((n) => `${n.id}<${n.topic?.parent ?? ''}`);
/** Boxes laid out in a column, 100 × 20 each, in node order. */
const column = (diagram: Diagram) => Object.fromEntries(diagram.nodes.map((n, i) => [n.id, { x: 0, y: i * 30, w: 100, h: 20 }]));
const at = (diagram: Diagram, id: string) => ({ x: 50, y: diagram.nodes.findIndex((n) => n.id === id) * 30 + 10 });

describe('canvas ops on a mind map', () => {
  it('connectOps moves the target under the source instead of adding an edge', () => {
    const ops = connectOps(d(), 'sales', 'blog_post');
    expect(ops).toEqual([{ op: 'update_node', id: 'blog_post', parent: 'sales' }]);
    expect(tree(apply(ops))).toContain('blog_post<sales');
    expect(connectOps(d(), 'sales', 'sales')).toEqual([]);
  });

  it('connectOps does nothing for the central topic, the current parent, or into its own branch', () => {
    expect(connectOps(d(), 'sales', 'launch_plan')).toEqual([]);
    expect(connectOps(d(), 'marketing', 'blog_post')).toEqual([]);
    expect(connectOps(d(), 'code_review', 'engineering')).toEqual([]);
  });

  it('connectOps still adds an edge in a graph', () => {
    expect(connectOps(parse('a\nb').diagram, 'a', 'b')).toEqual([{ op: 'add_edge', from: 'a', to: 'b' }]);
  });

  it('connectToNewNodeOps adds a topic under the source, with fresh ids', () => {
    const r = connectToNewNodeOps(d(), 'marketing', { x: 10, y: 10 });
    expect(r).toEqual({ id: 'new_topic', ops: [{ op: 'add_node', id: 'new_topic', label: 'New topic', parent: 'marketing' }] });
    const once = apply(r.ops);
    expect(tree(once)).toContain('new_topic<marketing');
    expect(once).toContain('    Launch video\n    New topic\n');
    // A second one, under an earlier topic: the id it was given is kept, and the first keeps its id.
    const r2 = connectToNewNodeOps(d(once), 'launch_plan', { x: 0, y: 0 });
    expect(r2.id).not.toBe('new_topic');
    const twice = apply(r2.ops, once);
    expect(tree(twice)).toContain('new_topic<marketing');
    expect(tree(twice)).toContain(`${r2.id}<launch_plan`);
    // No move: mind maps lay themselves out.
    expect(r.ops.some((o) => o.op === 'move')).toBe(false);
  });

  it('addNodeOps adds a branch of the central topic, without pins or groups', () => {
    const r = addNodeOps(d(), { label: 'Support', at: { x: 400, y: 300 }, shape: 'hexagon', group: 'g' });
    // The id is the one the parser gives the text, so the line stays plain text.
    expect(r.ops).toEqual([{ op: 'add_node', id: 'support', label: 'Support', attrs: { shape: 'hexagon' } }]);
    const out = apply(r.ops);
    expect(out).toContain('\n  Support [shape: hexagon]');
    expect(parse(out).diagram.nodes.find((n) => n.id === 'support')).toMatchObject({ label: 'Support', topic: { parent: 'launch_plan' } });
    expect(parse(out).diagram.diagnostics).toEqual([]);
    const plain = addNodeOps(d(), {});
    expect(tree(apply(plain.ops))).toContain('new_topic<launch_plan');
  });

  it('addNodeOps on an empty mind map makes the central topic', () => {
    const empty = 'kind mindmap\n';
    const r = addNodeOps(d(empty), {});
    expect(tree(apply(r.ops, empty))).toEqual(['new_topic<']);
  });

  it('duplicateOps copies topics beside themselves (the central topic as a branch)', () => {
    const r = duplicateOps(d(), ['node:marketing', 'node:blog_post', 'node:launch_plan', 'edge:launch_plan->sales'], {});
    const [m, b, l] = r.ids;
    expect(r.ids).toHaveLength(3);
    expect(new Set([...r.ids, ...d().nodes.map((n) => n.id)]).size).toBe(d().nodes.length + 3);
    expect(r.ops).toEqual([
      { op: 'add_node', id: m, label: 'Marketing', attrs: { color: 'purple' }, parent: 'launch_plan' },
      { op: 'add_node', id: b, label: 'Blog post', attrs: {}, parent: 'marketing' },
      { op: 'add_node', id: l, label: 'Launch plan', attrs: {}, parent: 'launch_plan' },
    ]);
    const out = apply(r.ops);
    const nodes = parse(out).diagram;
    expect(nodes.diagnostics).toEqual([]);
    expect(tree(out)).toEqual(expect.arrayContaining([`${m}<launch_plan`, `${b}<marketing`, `${l}<launch_plan`]));
    // The originals keep their ids.
    expect(tree(out)).toEqual(expect.arrayContaining(['marketing<launch_plan', 'blog_post<marketing', 'launch_plan<']));
  });

  it('deleteOps removes topics (and their subtrees) without touching connector edges', () => {
    const ops = deleteOps(d(), ['node:engineering', 'edge:launch_plan->sales']);
    const r = tryApply(MAP, ops);
    // Deleting a connector is not an edit a mind map takes; the error says why.
    if ('error' in r) expect(r.error).toMatch(/Mind maps/);
    else expect(tree(r.source)).not.toContain('engineering<launch_plan');
    expect(tree(apply(deleteOps(d(), ['node:engineering'])))).toEqual([
      'launch_plan<',
      'marketing<launch_plan',
      'blog_post<marketing',
      'launch_video<marketing',
      'sales<launch_plan',
    ]);
  });

  it('isUnderTopic follows parents', () => {
    expect(isUnderTopic(d(), 'code_review', 'engineering')).toBe(true);
    expect(isUnderTopic(d(), 'engineering', 'engineering')).toBe(true);
    expect(isUnderTopic(d(), 'engineering', 'code_review')).toBe(false);
    expect(isUnderTopic(d(), 'sales', 'marketing')).toBe(false);
  });

  it('dropTargetTopic finds the topic under the pointer, but never the dragged topics, their branches, or their current parent', () => {
    const diagram = d();
    const boxes = column(diagram);
    expect(dropTargetTopic(diagram, boxes, at(diagram, 'sales'), ['blog_post'])).toBe('sales');
    expect(dropTargetTopic(diagram, boxes, at(diagram, 'launch_plan'), ['blog_post'])).toBe('launch_plan');
    // Over itself or its own subtree.
    expect(dropTargetTopic(diagram, boxes, at(diagram, 'engineering'), ['engineering'])).toBeNull();
    expect(dropTargetTopic(diagram, boxes, at(diagram, 'code_review'), ['engineering'])).toBeNull();
    // Over the topic it already hangs off.
    expect(dropTargetTopic(diagram, boxes, at(diagram, 'marketing'), ['blog_post'])).toBeNull();
    expect(dropTargetTopic(diagram, boxes, at(diagram, 'marketing'), ['blog_post', 'launch_video'])).toBeNull();
    // ... unless some of the dragged topics come from elsewhere.
    expect(dropTargetTopic(diagram, boxes, at(diagram, 'marketing'), ['blog_post', 'sales'])).toBe('marketing');
    // Over nothing.
    expect(dropTargetTopic(diagram, boxes, { x: 500, y: 500 }, ['blog_post'])).toBeNull();
    // Boxes without a topic (a graph) are never targets.
    const g = parse('a\nb').diagram;
    expect(dropTargetTopic(g, column(g), at(g, 'b'), ['a'])).toBeNull();
  });

  it('topicDropOps moves each dragged topic once, skipping descendants of moved topics and no-op moves', () => {
    const ops = topicDropOps(d(), ['engineering', 'code_review', 'blog_post', 'launch_video'], 'sales');
    expect(ops).toEqual([
      { op: 'update_node', id: 'engineering', parent: 'sales' },
      { op: 'update_node', id: 'blog_post', parent: 'sales' },
      { op: 'update_node', id: 'launch_video', parent: 'sales' },
    ]);
    const out = apply(ops);
    expect(tree(out)).toEqual([
      'launch_plan<',
      'marketing<launch_plan',
      'sales<launch_plan',
      'engineering<sales',
      'feature_freeze<engineering',
      'code_review<feature_freeze',
      'blog_post<sales',
      'launch_video<sales',
    ]);
    expect(topicDropOps(d(), ['launch_plan'], 'sales')).toEqual([]);
    expect(topicDropOps(d(), ['engineering'], 'code_review')).toEqual([]);
    expect(topicDropOps(d(), ['blog_post'], 'marketing')).toEqual([]);
    expect(topicDropOps(d(), ['nope'], 'marketing')).toEqual([]);
  });
});

// The central topic among the dragged ids is skipped as unmovable, without holding back the others.
it('topicDropOps skips the central topic but still moves the other dragged topics', () => {
  expect(topicDropOps(d(), ['launch_plan', 'engineering', 'blog_post'], 'sales')).toEqual([
    { op: 'update_node', id: 'engineering', parent: 'sales' },
    { op: 'update_node', id: 'blog_post', parent: 'sales' },
  ]);
});

describe('formatSource on mind maps', () => {
  const shape = (src: string) => parse(src).diagram.nodes.map((n) => [n.id, n.label, n.topic?.parent, n.color ?? '']);

  it('re-indents the outline two spaces a level, keeping the tree, comments and directives', () => {
    const src = 'kind mindmap\ntitle "Launch"   \n\n\nLaunch plan  # center\n     Marketing [color: purple]\n         Blog post\n# a comment\n         Launch video\n     Sales\n\t\tSales one\n\n\n';
    const f = formatSource(src);
    expect(f).toBe('kind mindmap\ntitle "Launch"\n\nLaunch plan  # center\n  Marketing [color: purple]\n    Blog post\n    # a comment\n    Launch video\n  Sales\n    Sales one\n');
    expect(shape(f)).toEqual(shape(src));
    expect(formatSource(f)).toBe(f);
  });

  it('fixes uneven sibling indents (and so their warnings) without changing the tree', () => {
    const src = 'kind mindmap\nRoot\n    A\n      A1\n     A2\n  B';
    expect(parse(src).diagram.diagnostics.length).toBeGreaterThan(0);
    const f = formatSource(src);
    expect(shape(f)).toEqual(shape(src));
    expect(parse(f).diagram.diagnostics).toEqual([]);
    expect(formatSource(f)).toBe(f);
  });

  it('pulls a second central topic in under the first, as the parser reads it', () => {
    const src = 'kind mindmap\nRoot\n  A\nSecond\n  S1';
    const f = formatSource(src);
    expect(f).toBe('kind mindmap\nRoot\n  A\n  Second\n    S1\n');
    expect(shape(f)).toEqual(shape(src));
    expect(parse(f).diagram.diagnostics).toEqual([]);
  });

  it('is idempotent and keeps both mind map examples the same diagram', () => {
    for (const name of ['mindmap-launch', 'mindmap-study']) {
      const src = EXAMPLES[name].source;
      const f = formatSource(src);
      expect(shape(f), name).toEqual(shape(src));
      expect(formatSource(f), name).toBe(f);
    }
  });

  it('recognises the kind line case-insensitively, and leaves c4 sources to the graph formatter', () => {
    const f = formatSource('kind MindMap\nRoot\n      A');
    expect(f).toBe('kind MindMap\nRoot\n  A\n');
    const c4 = EXAMPLES['c4-containers'].source;
    expect(formatSource(c4)).toBe(c4);
  });

  it('does not treat a graph mentioning mind maps as one', () => {
    const src = 'a: kind mindmap\n    b';
    expect(formatSource(src)).toBe('a: kind mindmap\nb\n');
  });
});

/** Tokenize a document with the editor's highlighter: per line, [text, style] pairs (whitespace dropped). */
function tokenize(doc: string): Array<Array<[string, string | null]>> {
  const state = parser.startState!(2);
  return doc.split('\n').map((line) => {
    const stream = new StringStream(line, 4, 2);
    const out: Array<[string, string | null]> = [];
    if (parser.blankLine && !line.trim()) parser.blankLine(state, 2);
    while (!stream.eol()) {
      const style = parser.token(stream, state);
      const text = stream.current();
      if (text.trim()) out.push([text, style]);
      stream.start = stream.pos;
    }
    return out;
  });
}

describe('highlighting a mind map outline', () => {
  it('highlights topic text as labelName and "id:" as a definition after kind mindmap', () => {
    const lines = tokenize('kind mindmap\ntitle "Launch"\nLaunch plan\n  mkt: Marketing [color: purple]\n  group work -> later\n  title page\n  Q1: plan\n  # a comment');
    expect(lines[0]).toEqual([
      ['kind', 'keyword'],
      ['mindmap', 'atom'],
    ]);
    expect(lines[1][0]).toEqual(['title', 'keyword']);
    expect(lines[2]).toEqual([['Launch plan', 'labelName']]);
    expect(lines[3][0]).toEqual(['mkt', 'variableName.definition']);
    expect(lines[3]).toContainEqual(['Marketing ', 'labelName']);
    expect(lines[3]).toContainEqual(['color', 'propertyName']);
    // Words that are keywords or arrows in a graph are topic text here.
    expect(lines[4]).toEqual([['group work -> later', 'labelName']]);
    expect(lines[5]).toEqual([['title page', 'labelName']]);
    // A capitalized word before a colon is text, not an id.
    expect(lines[6]).toEqual([['Q1: plan', 'labelName']]);
    expect(lines[7]).toEqual([['# a comment', 'comment']]);
  });

  it('keeps graph highlighting without the kind line', () => {
    const lines = tokenize('title page\na -> b');
    expect(lines[0][0]).toEqual(['title', 'keyword']);
    expect(lines[1]).toContainEqual(['->', 'operator']);
  });
});

describe('layoutSignature for the new kinds', () => {
  const c4 = 'kind c4\napi: API [c4: container, tech: Go, description: "Serves things"]\ndb: DB [c4: container-db]\napi -> db: Reads [tech: SQL]\n';

  it('changes when a C4 description, tech, type or edge tech changes', () => {
    const s = layoutSignature(parse(c4).diagram);
    expect(layoutSignature(parse(c4.replace('Serves things', 'Serves a great many more things than before')).diagram)).not.toBe(s);
    expect(layoutSignature(parse(c4.replace('tech: Go', 'tech: "Go, gRPC"')).diagram)).not.toBe(s);
    expect(layoutSignature(parse(c4.replace('c4: container-db', 'c4: container-queue')).diagram)).not.toBe(s);
    expect(layoutSignature(parse(c4.replace('tech: SQL', 'tech: JDBC')).diagram)).not.toBe(s);
    // Colors don't move anything.
    expect(layoutSignature(parse(c4.replace('db: DB [c4: container-db]', 'db: DB [c4: container-db, color: red]')).diagram)).toBe(s);
  });

  it('changes when a topic moves in the outline, but not when its color changes', () => {
    const s = layoutSignature(parse(MAP).diagram);
    expect(layoutSignature(parse(MAP.replace('  Sales', '    Sales')).diagram)).not.toBe(s);
    expect(layoutSignature(parse(MAP.replace('[color: purple]', '[color: green]')).diagram)).toBe(s);
  });

  it('changes with the kind', () => {
    expect(layoutSignature(parse('kind c4\na').diagram)).not.toBe(layoutSignature(parse('a').diagram));
  });
});

describe('completion for the new kinds', () => {
  const complete = async (doc: string, explicit = false) => {
    const state = EditorState.create({ doc });
    const source = diagrammarCompletion({ searchIcons: async () => [] });
    return (await source(new CompletionContext(state, doc.length, explicit))) as CompletionResult | null;
  };
  const labels = (r: CompletionResult | null) => r?.options.map((o) => o.label) ?? [];

  it('offers the c4 attributes and types in a c4 diagram only', async () => {
    expect(labels(await complete('kind c4\na: A ['))).toEqual(expect.arrayContaining(['c4', 'tech', 'description', 'external', 'shape']));
    expect(labels(await complete('a: A ['))).not.toContain('c4');
    expect(labels(await complete('kind c4\na: A [c4: '))).toEqual(expect.arrayContaining(['person', 'container-db', 'component-queue']));
    expect(labels(await complete('kind c4\na: A [c4: system, external: '))).toEqual(['true', 'false']);
    expect(labels(await complete('kind c4\na -> b ['))).toContain('tech');
  });

  it('only offers directives at the start of an unindented mind map line', async () => {
    expect(labels(await complete('kind mindmap\nt'))).toEqual(['title', 'theme', 'spacing']);
    expect(await complete('kind mindmap\nRoot\n  t')).toBeNull();
  });
});
