import { EXAMPLES, layoutDiagram, parse } from '@diagrammar/core';
import { EditorState } from '@codemirror/state';
import { CompletionContext } from '@codemirror/autocomplete';
import { describe, expect, it } from 'vitest';
import { addGroupOps, addNodeOps, commitMove, connectToNewNodeOps, defaultLane, deleteOps, dropTargetGroup, duplicateOps, reparentOps, tryApply } from '../src/lib/canvasOps';
import { completionContext } from '../src/lib/cm/context';
import { diagrammarCompletion } from '../src/lib/cm/extensions';
import { dragLayout, layoutSignature, LayoutEngine } from '../src/lib/engine';

const REFUND = EXAMPLES['activity-refund'].source;
const d = () => parse(REFUND).diagram;

describe('activity diagrams in the editor', () => {
  it('never pins positions: moves, nudges and new nodes stay in automatic layout', () => {
    expect(commitMove(REFUND, { review: { x: 10, y: 10 } })).toBe(REFUND);
    const add = addNodeOps(d(), { at: { x: 400, y: 300 }, group: 'finance' });
    expect(add.ops.map((o) => o.op)).toEqual(['add_node']);
    const applied = tryApply(REFUND, add.ops);
    expect('source' in applied && parse(applied.source).diagram.nodes.find((n) => n.id === add.id)!.parent).toBe('finance');
    expect(connectToNewNodeOps(d(), 'review', { x: 1, y: 1 }).ops.map((o) => o.op)).toEqual(['add_node', 'add_edge']);
    expect(duplicateOps(d(), ['node:review'], { review: { x: 0, y: 0 } }).ops.map((o) => o.op)).toEqual(['add_node']);
  });

  it('drags a step into another lane by moving its line into that lane block', async () => {
    const diagram = d();
    const layout = await layoutDiagram(diagram);
    const fin = layout.groups.finance;
    const target = dropTargetGroup(diagram, layout.groups, { x: fin.x + fin.w / 2, y: fin.y + fin.h / 2 }, [{ kind: 'node', id: 'review' }]);
    expect(target).toBe('finance');
    const ops = reparentOps(diagram, [{ kind: 'node', id: 'review' }], 'finance', { review: { x: 1, y: 2 } });
    expect(ops).toEqual([{ op: 'update_node', id: 'review', group: 'finance' }]);
    const r = tryApply(REFUND, ops);
    expect('source' in r && /lane finance "Finance" \{\n {2}refund: Issue refund\n {2}done \[shape: final\]\n {2}review: Review request\n\}/.test(r.source)).toBe(true);
  });

  it('keeps lanes in place while a step is dragged through them', async () => {
    const engine = new LayoutEngine(false);
    const view = await engine.view(REFUND);
    const l = dragLayout(view, { review: { x: 5, y: 5 } });
    expect(l.groups).toEqual(view.layout.groups);
    expect(l.nodes.review).toMatchObject({ x: 5, y: 5 });
  });

  it('adds a lane (not a nested group) for a selection', () => {
    const { ops, id } = addGroupOps(d(), ['node:review', 'node:refund']);
    expect(id).toBe('lane1');
    expect(ops).toEqual([{ op: 'add_lane', id: 'lane1', label: 'New lane', members: ['review', 'refund'] }]);
    const r = tryApply(REFUND, ops);
    expect('source' in r && parse(r.source).diagram.groups.map((g) => g.id)).toEqual(['customer', 'support', 'finance', 'lane1']);
    const empty = addGroupOps(d(), []);
    const r2 = tryApply(REFUND, empty.ops);
    expect('source' in r2 && parse(r2.source).diagram.nodes.some((n) => n.parent === empty.id)).toBe(true);
  });

  it('re-lays out when only the kind changes', () => {
    const src = 'group a "A" {\n  x\n}';
    expect(layoutSignature(parse(src).diagram)).not.toBe(layoutSignature(parse('kind activity\n' + src).diagram));
  });

  it('completes and highlights lane blocks', async () => {
    expect(completionContext('lane ops "Ops" [')).toMatchObject({ kind: 'attrKey', target: 'group' });
    const doc = 'kind activity\nla';
    const state = EditorState.create({ doc });
    const source = diagrammarCompletion({ searchIcons: async () => [] });
    const res = await source(new CompletionContext(state, doc.length, true));
    const labels = res?.options.map((o) => o.label) ?? [];
    expect(labels).toContain('lane');
    expect(labels).not.toContain('group');
    const graph = await source(new CompletionContext(EditorState.create({ doc: 'gr' }), 2, true));
    expect(graph?.options.map((o) => o.label)).toContain('group');
    const shapes = await source(new CompletionContext(EditorState.create({ doc: 'kind activity\nx [shape: ' }), 'kind activity\nx [shape: '.length, true));
    expect(shapes?.options.map((o) => o.label)).toEqual(expect.arrayContaining(['start', 'final', 'bar', 'send', 'receive']));
  });

  it('puts a toolbar step in the selected step\'s lane, never copies a marker\'s shape, and deletes a lane with its steps', () => {
    expect(defaultLane(d(), ['node:refund'])).toBe('finance');
    expect(defaultLane(d(), ['group:support'])).toBe('support');
    expect(defaultLane(d(), [])).toBe('customer');
    expect(defaultLane(parse('a -> b').diagram, [])).toBeUndefined();
    for (const from of ['start', 'ok', 'reject']) expect(connectToNewNodeOps(d(), from, { x: 0, y: 0 }).ops[0], from).toMatchObject({ op: 'add_node', attrs: {} });
    expect(deleteOps(d(), ['group:finance'])).toEqual([{ op: 'remove_group', id: 'finance', keepMembers: false }]);
    expect(deleteOps(parse('group g {\n  a\n}').diagram, ['group:g'])).toEqual([{ op: 'remove_group', id: 'g', keepMembers: true }]);
  });
});

describe('shape completion by kind', () => {
  it('offers state and activity shapes only where they draw', async () => {
    const source = diagrammarCompletion({ searchIcons: async () => [] });
    const at = async (doc: string) => (await source(new CompletionContext(EditorState.create({ doc }), doc.length, true)))?.options.map((o) => o.label) ?? [];
    const graph = await at('x [shape: ');
    for (const s of ['start', 'final', 'bar', 'send', 'choice']) expect(graph).not.toContain(s);
    const state = await at('kind state\nx [shape: ');
    expect(state).toEqual(expect.arrayContaining(['start', 'final', 'bar', 'choice']));
    expect(state).not.toContain('send');
    const act = await at('kind activity\nx [shape: ');
    expect(act).not.toContain('choice');
  });
});
