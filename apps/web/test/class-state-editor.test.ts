/** The editor and `kind class` / `kind state`: highlighting, completion, canvas ops and the toolbar's shapes. */
import { CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { StringStream } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { parse } from '@diagrammar/core';
import { describe, expect, it } from 'vitest';
import { addNodeOps, connectToNewNodeOps, deleteOps, duplicateOps, isPseudoState, labelOp, renameOps, tryApply } from '../src/lib/canvasOps';
import { diagrammarCompletion } from '../src/lib/cm/extensions';
import { diagrammarStreamParser as parser } from '../src/lib/cm/language';
import { moreShapes, quickShapes } from '../src/components/Toolbar';
import { SHAPE_LABELS } from '../src/components/shapes';
import { SHAPES } from '@diagrammar/core';

/** Tokens of each line of a document, the tokenizer's state carried from line to line. */
function docTokens(doc: string): Array<Array<[string, string | null]>> {
  const state = parser.startState!(2);
  return doc.split('\n').map((line) => {
    const stream = new StringStream(line, 4, 2);
    const out: Array<[string, string | null]> = [];
    if (!line) parser.blankLine?.(state, 2);
    while (!stream.eol()) {
      const style = parser.token(stream, state);
      const text = stream.current();
      if (text.trim()) out.push([text, style]);
      stream.start = stream.pos;
    }
    return out;
  });
}
const lineTokens = (doc: string, n: number) => docTokens(doc)[n];

async function complete(doc: string, explicit = false): Promise<CompletionResult | null> {
  const pos = doc.indexOf('|');
  const text = doc.replace('|', '');
  const state = EditorState.create({ doc: text, selection: { anchor: pos } });
  const source = diagrammarCompletion({ searchIcons: async () => [] });
  return (await source(new CompletionContext(state, pos, explicit))) as CompletionResult | null;
}
const labels = (r: CompletionResult | null) => r?.options.map((o) => o.label) ?? [];

const CLASS = `kind class
interface Drawable {
  +draw(ctx: Canvas): void
  #name: string
  # a comment
  +static count: int [note: "cached"]
}
Shape [abstract] { -radius: number; +area(): number }
Circle -> Shape [rel: extends, from: "1"]`;

describe('class highlighting', () => {
  it('reads class keywords and member parts', () => {
    const t = docTokens(CLASS);
    expect(t[1].slice(0, 2)).toEqual([
      ['interface', 'keyword'],
      ['Drawable', 'variableName.definition'],
    ]);
    expect(t[2]).toEqual([
      ['+', 'operator'],
      ['draw', 'propertyName'],
      ['(', 'punctuation'],
      ['ctx: Canvas', 'typeName'],
      [')', 'punctuation'],
      [':', 'punctuation'],
      ['void', 'typeName'],
    ]);
  });
  it('reads "#name" in a class body as a protected member, "# text" as a comment', () => {
    const t = docTokens(CLASS);
    expect(t[3]).toEqual([
      ['#', 'operator'],
      ['name', 'propertyName'],
      [':', 'punctuation'],
      ['string', 'typeName'],
    ]);
    expect(t[4]).toEqual([['# a comment', 'comment']]);
  });
  it('reads static and member flags as modifiers', () => {
    const t = docTokens(CLASS)[5];
    expect(t.slice(0, 3)).toEqual([
      ['+', 'operator'],
      ['static', 'modifier'],
      ['count', 'propertyName'],
    ]);
    expect(t).toContainEqual(['note', 'propertyName']);
  });
  it('reads bare class flags and one-line bodies', () => {
    const t = docTokens(CLASS)[7];
    expect(t).toContainEqual(['abstract', 'modifier']);
    expect(t).toContainEqual(['radius', 'propertyName']);
    expect(t).toContainEqual(['area', 'propertyName']);
    expect(t[t.length - 1]).toEqual(['}', 'brace']);
  });
  it('keeps "#" a comment outside class diagrams', () => {
    expect(lineTokens('t {\n  #name: string\n}', 1)).toEqual([['#name: string', 'comment']]);
  });
});

const STATE = `kind state
[*] -> idle
idle -> running: error [retries > 3] / page [color: red]
check [choice]
running { entry / start timer }
running -> [*]`;

describe('state highlighting', () => {
  it('reads [*] as an edge end', () => {
    expect(lineTokens(STATE, 1)).toEqual([
      ['[*]', 'atom'],
      ['->', 'operator'],
      ['idle', 'variableName'],
    ]);
    expect(lineTokens(STATE, 5)[2]).toEqual(['[*]', 'atom']);
  });
  it('keeps a guard in the transition label, and reads real attributes after it', () => {
    const t = lineTokens(STATE, 2);
    expect(t.filter(([, s]) => s === 'labelName').map(([x]) => x.trim())).toEqual(['error', '[retries > 3]', '/ page']);
    expect(t).toContainEqual(['color', 'propertyName']);
  });
  it('reads bare state flags and activity lines', () => {
    expect(lineTokens(STATE, 3)).toContainEqual(['choice', 'modifier']);
    expect(lineTokens(STATE, 4)).toContainEqual(['entry / start timer ', 'labelName']);
  });
});

describe('completion in class and state diagrams', () => {
  it('rel values and the from / to keys on edges', async () => {
    expect(labels(await complete('kind class\nA -> B [rel: |]'))).toEqual(['extends', 'implements', 'composes', 'aggregates', 'depends', 'associates']);
    expect(labels(await complete('kind class\nA -> B [|]'))).toEqual(expect.arrayContaining(['rel', 'from', 'to']));
  });
  it('node flags per kind', async () => {
    const cls = labels(await complete('kind class\nA [|]'));
    expect(cls).toEqual(expect.arrayContaining(['interface', 'abstract', 'enum', 'stereotype']));
    expect(cls).not.toContain('choice');
    const st = labels(await complete('kind state\nA [|]'));
    expect(st).toEqual(expect.arrayContaining(['choice', 'fork', 'join', 'history', 'deep-history']));
    expect(labels(await complete('A [|]'))).not.toContain('interface');
  });
  it('new shapes and arrow heads', async () => {
    expect(labels(await complete('kind state\na [shape: |]'))).toEqual(expect.arrayContaining(['start', 'final', 'choice', 'bar', 'history', 'deep-history']));
    expect(labels(await complete('kind class\na [shape: |]'))).toContain('class');
    const graph = labels(await complete('a [shape: |]'));
    for (const s of ['class', 'start', 'final', 'choice', 'bar']) expect(graph).not.toContain(s);
    expect(labels(await complete('a -> b [arrow: |]'))).toEqual(expect.arrayContaining(['triangle', 'hollow-diamond']));
  });
  it('member types and flags in a class body, nothing in a state body', async () => {
    expect(labels(await complete('kind class\nA {\n  name: |\n}'))).toContain('string');
    expect(labels(await complete('kind class\nA {\n  name: string [|\n}'))).toEqual(['static', 'abstract', 'note']);
    expect(await complete('kind state\nA {\n  entry: |\n}')).toBeNull();
  });
  it('[*] after an arrow in a state machine, without the _start/_end ids', async () => {
    const r = labels(await complete('kind state\n[*] -> idle\nidle -> |'));
    expect(r[0]).toBe('[*]');
    expect(r).toContain('idle');
    expect(r).not.toContain('_start');
  });
  it('class keywords at the start of a line', async () => {
    expect(labels(await complete('kind class\ni|', true))).toEqual(expect.arrayContaining(['interface', 'enum', 'abstract class']));
  });
  it('kind values include class and state', async () => {
    expect(labels(await complete('kind |'))).toEqual(expect.arrayContaining(['class', 'state']));
  });
});

const apply = (src: string, ops: Parameters<typeof tryApply>[1]) => {
  const r = tryApply(src, ops);
  if ('error' in r) throw new Error(r.error);
  return r.source;
};

describe('canvas ops in class diagrams', () => {
  const src = 'kind class\nCircle {\n  -radius: number\n  +area(): number\n}\nShape\nCircle -> Shape [rel: extends]\n';
  const d = parse(src).diagram;
  it('a new node is a class named by its id', () => {
    const { ops, id } = addNodeOps(d, { at: { x: 10, y: 10 } });
    expect(id).toBe('NewClass');
    const out = apply(src, ops);
    expect(out).toContain('NewClass');
    const n = parse(out).diagram.nodes.find((x) => x.id === 'NewClass')!;
    expect(n.shape).toBe('class');
    expect(n.attrs.shape).toBeUndefined();
    expect(addNodeOps(parse(out).diagram, {}).id).toBe('NewClass2');
  });
  it('connecting to empty canvas makes a class (not a [shape: class])', () => {
    const { ops, id } = connectToNewNodeOps(d, 'Circle', { x: 0, y: 0 });
    const out = apply(src, ops);
    expect(out).not.toContain('shape: class');
    expect(parse(out).diagram.edges.some((e) => e.from === 'Circle' && e.to === id)).toBe(true);
  });
  it('renaming a class named by its id renames it (edges follow)', () => {
    const r = renameOps(d, 'node:Shape', 'Figure')!;
    const out = apply(src, r.ops);
    expect(out).toContain('Circle -> Figure [rel: extends]');
    expect(r.select).toBe('node:Figure');
  });
  it('deleting a member row removes that member', () => {
    const out = apply(src, deleteOps(d, ['node:Circle'], { table: 'Circle', row: 'radius' }));
    expect(out).not.toContain('radius');
    expect(out).toContain('+area(): number');
  });
  it('renaming a member keeps its visibility, params and type', () => {
    const out = apply(src, [{ op: 'update_row', table: 'Circle', name: 'area', newName: 'surface' }]);
    expect(out).toContain('+surface(): number');
  });
  it('duplicating a class copies its members', () => {
    const { ops } = duplicateOps(d, ['node:Circle'], {});
    const out = apply(src, ops);
    expect(out.match(/-radius: number/g)?.length).toBe(2);
    expect(out.match(/\+area\(\): number/g)?.length).toBe(2);
  });
});

describe('canvas ops in state machines', () => {
  const src = 'kind state\n[*] -> idle\nidle -> busy: go\nbusy -> [*]\n';
  const d = parse(src).diagram;
  const start = d.nodes.find((n) => n.shape === 'start')!;
  it('[*] nodes are pseudo-states with no label to edit', () => {
    expect(isPseudoState(start)).toBe(true);
    expect(isPseudoState(d.nodes.find((n) => n.id === 'idle'))).toBe(false);
    expect(labelOp(d, `node:${start.id}`, 'Start')).toBeNull();
    expect(renameOps(d, `node:${start.id}`, 'begin')).toBeNull();
  });
  it('deleting the start removes its transitions', () => {
    const out = apply(src, deleteOps(d, [`node:${start.id}`]));
    expect(out).not.toContain('[*] -> idle');
    expect(out).toContain('busy -> [*]');
    expect(parse(out).diagram.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
  });
  it('duplicating skips pseudo-states', () => {
    expect(duplicateOps(d, [`node:${start.id}`, 'node:idle'], {}).ids).toHaveLength(1);
  });
  it('a new node is a state; choice and fork are written as flags', () => {
    expect(apply(src, addNodeOps(d, {}).ops)).toContain('New state');
    const choice = apply(src, addNodeOps(d, { shape: 'choice' }).ops);
    expect(choice).toMatch(/choice\d* \[choice\]/);
    expect(parse(choice).diagram.nodes.some((n) => n.shape === 'choice')).toBe(true);
    const bar = apply(src, addNodeOps(d, { shape: 'bar' }).ops);
    expect(bar).toMatch(/\[fork\]/);
  });
  it('connecting from the start makes a state, not another start', () => {
    const { ops, id } = connectToNewNodeOps(d, start.id, { x: 0, y: 0 });
    const out = apply(src, ops);
    expect(parse(out).diagram.nodes.find((n) => n.id === id)?.shape).toBe('rounded');
  });
});

describe('toolbar shapes', () => {
  it('every shape has a label', () => {
    for (const s of SHAPES) expect(SHAPE_LABELS[s], s).toBeTruthy();
  });
  it('offers a kind\'s own shapes only in that kind', () => {
    expect(moreShapes('graph')).not.toContain('class');
    expect(moreShapes('graph')).not.toContain('start');
    expect(moreShapes('class')).toContain('class');
    expect(moreShapes('state')).toEqual(expect.arrayContaining(['choice', 'bar', 'history', 'deep-history']));
    expect(moreShapes('state')).not.toContain('class');
    // Start and final states come from [*] transitions: no shape offers them.
    for (const k of ['graph', 'state', 'class', 'er']) {
      expect(moreShapes(k)).not.toContain('start');
      expect(moreShapes(k)).not.toContain('final');
    }
    // Generic shapes (a cylinder, a person) stay out of class and state diagrams.
    for (const k of ['class', 'state']) expect([...quickShapes(k), ...moreShapes(k)]).not.toContain('cylinder');
    expect(quickShapes('graph')).toContain('cylinder');
  });
});
