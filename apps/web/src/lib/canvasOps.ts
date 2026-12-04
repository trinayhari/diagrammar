/**
 * Canvas gestures → core edit operations. Every canvas action goes through these pure functions, so the
 * source stays the single source of truth and the code pane updates with minimal, format-preserving edits.
 */
import { applyEdits, isValidId, layoutBounds, setNodePositions, topicSlug, type Attrs, type AttrPatch, type Box, type Diagram, type EditOp, type Layout, type Point } from '@diagrammar/core';
import { parseCached } from './engine';
import { parseRefKey, type Selection } from './model';
import { slugify } from './util';

/** A fresh topic id as the parser would give the text: its slug, then slug_2, slug_3… */
export function freshTopicId(d: Diagram, label: string): string {
  const used = new Set(d.nodes.map((n) => n.id));
  const base = topicSlug(label);
  let id = base;
  for (let i = 2; used.has(id); i++) id = `${base}_${i}`;
  return id;
}

/**
 * A fresh, unused id based on a label or a stem ("node", "group"). With `keepId`, a base that is already a valid id
 * is kept as written (a copy of class `Shape` is `Shape2`, not `shape`).
 */
export function freshId(d: Diagram, base = 'node', keepId = false): string {
  const used = new Set([...d.nodes.map((n) => n.id), ...d.groups.map((g) => g.id)]);
  let stem = keepId && isValidId(base) ? base : slugify(base, 'node');
  // "node1", "group1"… for generic stems (and "group" itself is a keyword, not a valid id).
  const generic = /^(node|group|lane)$/.test(stem);
  if (!generic && !isValidId(stem)) stem = `n_${stem}`;
  if (!generic && !used.has(stem)) return stem;
  for (let i = generic ? 1 : 2; ; i++) {
    const id = `${stem}${/\d$/.test(stem) ? '_' : ''}${i}`;
    if (!used.has(id)) return id;
  }
}

/**
 * A state machine's start or final state made by a `[*]` end (`_start`, `running._end`): it exists only through its
 * edges, so it has no label or id to edit.
 */
export const isPseudoState = (n: { explicit: boolean; shape: string } | undefined): boolean => !!n && !n.explicit && (n.shape === 'start' || n.shape === 'final');

/** Shapes that are a kind's own figures (a class box, pseudo-states): a new node connected from one doesn't copy them. */
const OWN_SHAPES = ['icon', 'person', 'text', 'rounded', 'table', 'class', 'start', 'final', 'choice', 'bar', 'history', 'deep-history'];

const edgeRepeat = (id: string) => Number(/#(\d+)$/.exec(id)?.[1] ?? 1);

/**
 * Delete the selection: edges first (highest repeat index first, since ids shift), then nodes, then groups (keeping members).
 * With `row` (a table row clicked on the canvas, the tinted part of a selected table), that row goes instead of its
 * table (remove_row also removes the row's edges); the rest of the selection is deleted as usual.
 */
export function deleteOps(d: Diagram, sel: Selection, row?: { table: string; row: string } | null): EditOp[] {
  if (row && sel.includes(`node:${row.table}`) && d.nodes.find((n) => n.id === row.table)?.rows?.some((r) => r.name === row.row))
    return [...deleteOps(d, sel.filter((k) => k !== `node:${row.table}`)), { op: 'remove_row', table: row.table, name: row.row }];
  const refs = sel.map(parseRefKey);
  const nodes = new Set(refs.filter((r) => r.kind === 'node').map((r) => r.id));
  const groups = new Set(refs.filter((r) => r.kind === 'group').map((r) => r.id));
  const edges = refs
    .filter((r) => r.kind === 'edge')
    .map((r) => d.edges.find((e) => e.id === r.id))
    .filter((e): e is NonNullable<typeof e> => !!e)
    // edges of deleted nodes go with their nodes
    .filter((e) => !nodes.has(e.from) && !nodes.has(e.to) && !groups.has(e.from) && !groups.has(e.to))
    .sort((a, b) => edgeRepeat(b.id) - edgeRepeat(a.id));
  const ops: EditOp[] = [];
  for (const e of edges) ops.push({ op: 'remove_edge', id: e.id });
  for (const id of nodes) if (d.nodes.some((n) => n.id === id)) ops.push({ op: 'remove_node', id });
  // inner groups first so outer removals still find them
  const depth = (id: string) => {
    let k = 0;
    let p = d.groups.find((g) => g.id === id)?.parent ?? null;
    while (p) {
      k++;
      p = d.groups.find((g) => g.id === p)?.parent ?? null;
    }
    return k;
  };
  // A deleted swimlane takes its steps with it (they can't be left outside every lane); other groups keep theirs.
  for (const id of [...groups].sort((a, b) => depth(b) - depth(a)))
    ops.push({ op: 'remove_group', id, keepMembers: !d.groups.some((g) => g.id === id && g.lane && d.kind === 'activity') });
  return ops;
}

/** All nodes inside a group, at any depth. */
export function nodesInGroup(d: Diagram, groupId: string): string[] {
  const inside = (parent: string | null): boolean => {
    let p = parent;
    while (p) {
      if (p === groupId) return true;
      p = d.groups.find((g) => g.id === p)?.parent ?? null;
    }
    return false;
  };
  return d.nodes.filter((n) => inside(n.parent)).map((n) => n.id);
}

/** Nodes a drag moves: selected nodes, plus every node inside selected groups. */
export function draggedNodes(d: Diagram, sel: Selection): string[] {
  const out = new Set<string>();
  for (const k of sel) {
    const r = parseRefKey(k);
    if (r.kind === 'node') out.add(r.id);
    else if (r.kind === 'group') for (const id of nodesInGroup(d, r.id)) out.add(id);
  }
  return [...out];
}

/** New pinned positions after dragging nodes (top-left corners from the current layout) by a delta. */
export function movedPositions(start: Record<string, Point>, dx: number, dy: number, snap = 0): Record<string, Point> {
  const out: Record<string, Point> = {};
  for (const [id, p] of Object.entries(start)) {
    let x = p.x + dx;
    let y = p.y + dy;
    if (snap > 0) {
      x = Math.round(x / snap) * snap;
      y = Math.round(y / snap) * snap;
    }
    out[id] = { x: Math.round(x), y: Math.round(y) };
  }
  return out;
}

/** Activity diagrams are laid out automatically, in their lanes: canvas gestures never pin positions there. */
export const unpinned = (d: Pick<Diagram, 'kind'>) => d.kind === 'activity';

/** Drop the `move` ops (pins) from canvas ops on a diagram that has no pins. */
const placeable = (d: Diagram, ops: EditOp[]) => (unpinned(d) ? ops.filter((o) => o.op !== 'move') : ops);

/** Write a drag's result into the source. */
export function commitMove(source: string, positions: Record<string, Point>): string {
  const d = parseCached(source).diagram;
  if (unpinned(d)) return source;
  // A node can disappear mid-drag (an agent removed it); setNodePositions throws for unknown ids.
  const ids = new Set(d.nodes.map((n) => n.id));
  const known = Object.fromEntries(Object.entries(positions).filter(([id]) => ids.has(id)));
  return Object.keys(known).length ? setNodePositions(source, known) : source;
}

export function labelOp(d: Diagram, key: string, label: string): EditOp | null {
  const r = parseRefKey(key);
  if (r.kind === 'node') {
    const n = d.nodes.find((x) => x.id === r.id);
    if (!n || n.label === label || isPseudoState(n)) return null;
    // A person renaming a topic means its text: an id that came from the old text follows the new one.
    if (n.topic) return { op: 'update_node', id: r.id, label: label || r.id, keepId: false };
    return { op: 'update_node', id: r.id, label: label || r.id };
  }
  if (r.kind === 'edge') {
    const e = d.edges.find((x) => x.id === r.id);
    if (!e || (e.label ?? '') === label) return null;
    return { op: 'update_edge', id: r.id, label: label || null };
  }
  const g = d.groups.find((x) => x.id === r.id);
  if (!g || g.label === label) return null;
  return { op: 'update_group', id: r.id, label: label || r.id };
}

/**
 * Text typed in a node's label editor → ops and the key to select after. A table whose label is its id (no label
 * written: `coupons {`) is renamed when the text is a valid, unused id: rename_node rewrites its `coupons.user_id`
 * edge ends, and the label written back keeps the line `promo_codes {`. Otherwise (a table with its own label, text
 * that isn't an id, any other element) the label changes, as labelOp.
 */
export function renameOps(d: Diagram, key: string, text: string): { ops: EditOp[]; select: string } | null {
  const r = parseRefKey(key);
  const n = r.kind === 'node' ? d.nodes.find((x) => x.id === r.id) : undefined;
  if (isPseudoState(n)) return null;
  // A table or class whose label is its id is renamed (its edges follow).
  if ((n?.shape === 'table' || n?.shape === 'class') && n.label === n.id && text !== n.id && isValidId(text) && !d.nodes.some((x) => x.id === text) && !d.groups.some((g) => g.id === text))
    return {
      ops: [
        { op: 'rename_node', id: n.id, newId: text },
        { op: 'update_node', id: text, label: text },
      ],
      select: `node:${text}`,
    };
  const op = labelOp(d, key, text);
  return op ? { ops: [op], select: key } : null;
}

/** Connect two elements (drag from a connect handle onto a target). */
export function connectOps(d: Diagram, from: string, to: string): EditOp[] {
  if (from === to) return [];
  // A mind map has no edges: connecting a topic to another moves the second under the first.
  if (d.kind === 'mindmap') return topicDropOps(d, [to], from);
  return [{ op: 'add_edge', from, to }];
}

// --- Mind maps: topics move by reparenting, never by pins ----------------------------------------

/** Is topic `id` the topic `ancestor` or under it? */
export function isUnderTopic(d: Diagram, id: string, ancestor: string): boolean {
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  for (let p: string | null | undefined = id, guard = 0; p && guard < 10000; p = byId.get(p)?.topic?.parent, guard++) if (p === ancestor) return true;
  return false;
}

/** The topic under point `p` that dragged topics could go under (not one of them, nor inside their branches). */
export function dropTargetTopic(d: Diagram, boxes: Record<string, { x: number; y: number; w: number; h: number }>, p: Point, dragged: string[]): string | null {
  for (let i = d.nodes.length - 1; i >= 0; i--) {
    const n = d.nodes[i];
    const b = boxes[n.id];
    if (!b || !n.topic || p.x < b.x || p.x > b.x + b.w || p.y < b.y || p.y > b.y + b.h) continue;
    if (dragged.some((id) => isUnderTopic(d, n.id, id))) return null;
    // Dropping on the topic they already hang off changes nothing.
    if (dragged.every((id) => d.nodes.find((x) => x.id === id)?.topic?.parent === n.id)) return null;
    return n.id;
  }
  return null;
}

/** Move topics under `target` (each with its subtopics); the central topic and moves into a topic's own branch are skipped. */
export function topicDropOps(d: Diagram, ids: string[], target: string): EditOp[] {
  const ops: EditOp[] = [];
  for (const id of ids) {
    const n = d.nodes.find((x) => x.id === id);
    if (!n?.topic || n.topic.parent === null || n.topic.parent === target || isUnderTopic(d, target, id)) continue;
    // Skip topics whose ancestor moves too: they go along with it (the central topic never moves).
    if (ids.some((o) => o !== id && d.nodes.find((x) => x.id === o)?.topic?.parent !== null && isUnderTopic(d, id, o))) continue;
    ops.push({ op: 'update_node', id, parent: target });
  }
  return ops;
}

/** Connect to empty canvas: make a new node there (pinned where it was dropped) and an edge to it. */
export function connectToNewNodeOps(d: Diagram, from: string, at: Point, size = { w: 120, h: 44 }): { ops: EditOp[]; id: string } {
  if (d.kind === 'mindmap') {
    const id = freshTopicId(d, 'New topic');
    return { id, ops: [{ op: 'add_node', id, label: 'New topic', parent: from }] };
  }
  const id = freshId(d, 'node');
  const fromNode = d.nodes.find((n) => n.id === from);
  const attrs: Attrs = {};
  const table = fromNode?.shape === 'table';
  // In an activity diagram the next thing in the flow is a plain step (not another decision or signal).
  if (fromNode?.shape && d.kind !== 'activity' && !OWN_SHAPES.includes(fromNode.shape)) attrs.shape = fromNode.shape;
  // In a class diagram a new class is named by its id; elsewhere the node gets a label to type over.
  const cls = d.kind === 'class';
  const nid = cls ? freshClassId(d) : id;
  return {
    id: nid,
    ops: placeable(d, [
      cls ? { op: 'add_node', id: nid, attrs, group: fromNode?.parent ?? null } : { op: 'add_node', id, label: d.kind === 'state' ? 'New state' : 'New node', attrs, group: fromNode?.parent ?? null },
      // From a table, a new table: a body with a key row (in `kind er` every node is one).
      ...(table ? newTableRows(id) : []),
      { op: 'add_edge', from, to: nid },
      { op: 'move', id: nid, x: Math.round(at.x - size.w / 2), y: Math.round(at.y - size.h / 2) },
    ]),
  };
}

/**
 * Where a step added from the toolbar goes in an activity diagram: the lane of the selected step (or the selected
 * lane), else the first lane; undefined for other kinds (top level).
 */
export function defaultLane(d: Diagram, sel: Selection): string | undefined {
  if (d.kind !== 'activity') return undefined;
  for (const k of sel) {
    const r = parseRefKey(k);
    if (r.kind === 'node') {
      const p = d.nodes.find((n) => n.id === r.id)?.parent;
      if (p) return p;
    }
    if (r.kind === 'group' && d.groups.some((g) => g.id === r.id && g.lane)) return r.id;
  }
  return d.groups.find((g) => g.lane)?.id;
}

/** Add a node with a shape, optionally pinned at a point (double-click on the canvas). */
/** The body a new table starts with: an `id: uuid [pk]` row. */
const newTableRows = (table: string): EditOp[] => [{ op: 'add_row', table, name: 'id', type: 'uuid', pk: true }];

/** An unused class name: NewClass, NewClass2, … */
function freshClassId(d: Diagram): string {
  const used = new Set([...d.nodes.map((n) => n.id), ...d.groups.map((g) => g.id)]);
  for (let i = 1; ; i++) {
    const id = i === 1 ? 'NewClass' : `NewClass${i}`;
    if (!used.has(id)) return id;
  }
}

/** State machine shapes written as the kind's own flags (`check [choice]`) rather than `[shape: …]`. */
const STATE_FLAG_OF: Record<string, string> = { choice: 'choice', bar: 'fork', history: 'history', 'deep-history': 'deep-history' };

export function addNodeOps(d: Diagram, opts: { shape?: string; label?: string; at?: Point; group?: string | null; icon?: string }): { ops: EditOp[]; id: string } {
  // In `kind class` every node is a class, named by its id (NewClass), with no shape to write.
  if (d.kind === 'class' && (!opts.shape || opts.shape === 'class' || opts.shape === 'rounded') && !opts.icon) {
    const id = freshClassId(d);
    const ops: EditOp[] = [{ op: 'add_node', id, ...(opts.label ? { label: opts.label } : {}), group: opts.group ?? null }];
    if (opts.at) ops.push({ op: 'move', id, x: Math.round(opts.at.x - 60), y: Math.round(opts.at.y - 22) });
    return { ops, id };
  }
  // In `kind state`, choice, fork, history… are flags (`[choice]`); a plain node is a state.
  if (d.kind === 'state' && opts.shape && STATE_FLAG_OF[opts.shape]) {
    const flag = STATE_FLAG_OF[opts.shape];
    const id = freshId(d, flag === 'fork' ? 'fork' : flag);
    const ops: EditOp[] = [{ op: 'add_node', id, attrs: { [flag]: 'true' }, group: opts.group ?? null }];
    if (opts.at) ops.push({ op: 'move', id, x: Math.round(opts.at.x - 15), y: Math.round(opts.at.y - 15) });
    return { ops, id };
  }
  // A table is a node with a body of rows (not a shape attribute); in `kind er` every new node is a table.
  const table = opts.shape === 'table' || (!opts.shape && !opts.icon && d.kind === 'er');
  const shape = table ? 'table' : opts.shape;
  const label = opts.label ?? (shape && shape !== 'rounded' ? shape[0].toUpperCase() + shape.slice(1) : d.kind === 'state' ? 'New state' : 'New node');
  const id = freshId(d, shape && !['rounded', 'rect'].includes(shape) ? shape : 'node');
  const attrs: Attrs = {};
  if (shape && shape !== 'rounded' && !table) attrs.shape = shape;
  if (opts.icon) attrs.icon = opts.icon;
  if (d.kind === 'mindmap') {
    // A new branch of the central topic; mind maps place topics themselves.
    const text = opts.label ?? 'New topic';
    const tid = freshTopicId(d, text);
    return { ops: [{ op: 'add_node', id: tid, label: text, attrs }], id: tid };
  }
  const ops: EditOp[] = [{ op: 'add_node', id, label, attrs, group: opts.group ?? null }];
  if (table) ops.push(...newTableRows(id));
  if (opts.at) ops.push({ op: 'move', id, x: Math.round(opts.at.x - 60), y: Math.round(opts.at.y - 22) });
  return { ops: placeable(d, ops), id };
}

/** Group the selected nodes (or add an empty group). New group goes in the members' common parent. */
export function addGroupOps(d: Diagram, sel: Selection): { ops: EditOp[]; id: string } {
  const members = sel
    .map(parseRefKey)
    .filter((r) => r.kind === 'node')
    .map((r) => r.id)
    .filter((id) => d.nodes.some((n) => n.id === id));
  const parents = new Set(members.map((id) => d.nodes.find((n) => n.id === id)!.parent));
  const parent = parents.size === 1 ? [...parents][0] : null;
  if (d.kind === 'activity') {
    // Lanes: a new lane after the others, taking the selected steps from whichever lanes they're in.
    const lane = freshId(d, 'lane');
    const ops: EditOp[] = [{ op: 'add_lane', id: lane, label: 'New lane', members }];
    if (!members.length) ops.push({ op: 'add_node', id: freshId(d, 'node'), label: 'New step', lane });
    return { ops, id: lane };
  }
  const id = freshId(d, 'group');
  // Members from different parents can't share a group without moving them; keep only those in the common parent.
  const kept = members.filter((m) => d.nodes.find((n) => n.id === m)!.parent === parent);
  const ops: EditOp[] = [{ op: 'add_group', id, label: 'New group', parent, members: kept }];
  // Pinned members keep their pins; an empty group needs a member to be visible, so give it a placeholder.
  if (!kept.length) ops.push({ op: 'add_node', id: freshId(d, 'node'), label: 'New node', group: id });
  return { ops, id };
}

/** Attribute patch on every selected node / edge / group (inspector edits on a multi-selection). */
export function attrOps(sel: Selection, kinds: { node?: AttrPatch; edge?: AttrPatch; group?: AttrPatch }): EditOp[] {
  const ops: EditOp[] = [];
  for (const k of sel) {
    const r = parseRefKey(k);
    if (r.kind === 'node' && kinds.node) ops.push({ op: 'update_node', id: r.id, attrs: kinds.node });
    if (r.kind === 'edge' && kinds.edge) ops.push({ op: 'update_edge', id: r.id, attrs: kinds.edge });
    if (r.kind === 'group' && kinds.group) ops.push({ op: 'update_group', id: r.id, attrs: kinds.group });
  }
  return ops;
}

/** Duplicate selected nodes (with their attributes), offset and pinned next to the originals. */
export function duplicateOps(d: Diagram, sel: Selection, boxes: Record<string, { x: number; y: number }>): { ops: EditOp[]; ids: string[] } {
  const ops: EditOp[] = [];
  const ids: string[] = [];
  let work = d;
  for (const k of sel) {
    const r = parseRefKey(k);
    if (r.kind !== 'node') continue;
    const n = d.nodes.find((x) => x.id === r.id);
    // A `[*]` start or end is made by its edges: there's nothing to copy.
    if (!n || isPseudoState(n)) continue;
    const id = n.topic ? freshTopicId(work, n.label) : freshId(work, n.id, true);
    ids.push(id);
    work = { ...work, nodes: [...work.nodes, { ...n, id }] };
    if (n.topic) {
      // A copy of a topic goes beside it, under the same parent (the central topic's copy becomes its branch).
      ops.push({ op: 'add_node', id, label: n.label, attrs: { ...n.attrs }, parent: n.topic.parent ?? n.id });
      continue;
    }
    // A class named by its id (`Circle {`) copies as a class named by its own id.
    ops.push({ op: 'add_node', id, ...(n.shape === 'class' && n.label === n.id ? {} : { label: n.label }), attrs: { ...n.attrs }, group: n.parent });
    // A table's copy gets its rows (its body isn't an attribute).
    for (const r of n.rows ?? []) {
      const { line: _line, name, ...fields } = r;
      ops.push({ op: 'add_row', table: id, name, ...fields });
    }
    const b = boxes[n.id];
    if (b) ops.push({ op: 'move', id, x: Math.round(b.x + 32), y: Math.round(b.y + 32) });
  }
  return { ops: placeable(d, ops), ids };
}

/** Apply ops, returning the new source (or the error, with its hint, for a toast). */
export function tryApply(source: string, ops: EditOp[]): { source: string } | { error: string; hint?: string } {
  // Sequence diagrams are laid out by their line order: nothing is pinned, so canvas gestures' `move`s are dropped.
  if (ops.some((o) => o.op === 'move') && parseCached(source).diagram.kind === 'sequence') ops = ops.filter((o) => o.op !== 'move');
  if (!ops.length) return { source };
  try {
    return { source: applyEdits(source, ops).source };
  } catch (e) {
    const err = e as Error & { hint?: string };
    return { error: err.message, hint: err.hint };
  }
}

export interface EdgeLook {
  style?: 'solid' | 'dashed' | 'dotted';
  arrowStart?: string;
  arrowEnd?: string;
  thickness?: number;
}

/** Crow's-foot heads (ER relationships), drawn at table ends. */
export const CROWS_FOOT = ['one', 'zero-or-one', 'many', 'one-or-many', 'zero-or-many'];
const isCrow = (h: string) => CROWS_FOOT.includes(h);

/** Cardinality presets for the inspector and completion: the `card` text and the heads it gives (start, end). */
export const CARD_PRESETS: Array<{ card: string; label: string; start: string; end: string }> = [
  { card: '0..n:1', label: 'Many to one', start: 'zero-or-many', end: 'one' },
  { card: '0..n:0..1', label: 'Many to zero or one', start: 'zero-or-many', end: 'zero-or-one' },
  { card: '1..n:1', label: 'One or more to one', start: 'one-or-many', end: 'one' },
  { card: '0..1:1', label: 'Zero or one to one', start: 'zero-or-one', end: 'one' },
  { card: '1:1', label: 'One to one', start: 'one', end: 'one' },
  { card: '1:0..n', label: 'One to many', start: 'one', end: 'zero-or-many' },
  { card: '0..n:0..n', label: 'Many to many', start: 'zero-or-many', end: 'zero-or-many' },
];
const CARD_SIDE: Record<string, string> = { one: '1', 'zero-or-one': '0..1', 'one-or-many': '1..n', 'zero-or-many': '0..n' };

/** The `card` value for two crow's-foot heads ("0..n:1"), or undefined when either isn't one `card` can say. */
export function cardinalityOf(start: string, end: string): string | undefined {
  const a = CARD_SIDE[start];
  const b = CARD_SIDE[end];
  return a && b ? `${a}:${b}` : undefined;
}

/**
 * Restyle an edge the way a person would write it: prefer the arrow operator (`->`, `..>`, `<=>`, `--`, …)
 * and only fall back to attributes for what operators can't say (dotted, open/diamond/circle heads, custom widths).
 *
 * Crow's-foot heads (and every edge in `kind er`, where the kind picks the heads) are written as `card: "0..n:1"`
 * when both ends are crow's feet `card` can say, else as `start` / `arrow`, on a one-way operator.
 */
export function edgeLookOp(
  edge: { id: string; style: string; arrowStart: string; arrowEnd: string; thickness: number; attrs: Attrs },
  patch: EdgeLook,
  opts: { er?: boolean } = {},
): EditOp {
  const style = patch.style ?? (edge.style as EdgeLook['style'])!;
  const start = patch.arrowStart ?? edge.arrowStart;
  const end = patch.arrowEnd ?? edge.arrowEnd;
  const thickness = patch.thickness ?? edge.thickness;
  const dashed = style === 'dashed';
  const thick = thickness === 2.5 && !dashed;
  const fam = dashed ? ['..', '..>', '<..>'] : thick ? ['==', '=>', '<=>'] : ['--', '->', '<->'];
  const hasEnd = end !== 'none';
  const hasStart = start !== 'none';
  let arrow: string;
  const attrs: AttrPatch = { style: style === 'dotted' ? 'dotted' : null, arrow: null, start: null, thickness: null, card: null };
  const headsChanged = patch.arrowStart !== undefined || patch.arrowEnd !== undefined;
  const written = ['card', 'arrow', 'start'].some((k) => edge.attrs[k] !== undefined);
  if (opts.er && !headsChanged && !written) {
    // The kind's own heads, untouched: keep them implicit (both ends many means the edge was written two-way).
    arrow = start === 'zero-or-many' && end === 'zero-or-many' ? fam[2] : fam[1];
  } else if (opts.er || isCrow(start) || isCrow(end)) {
    arrow = fam[1];
    const card = cardinalityOf(start, end);
    if (card) attrs.card = card;
    else {
      attrs.start = start;
      attrs.arrow = end;
    }
  } else {
    if (hasStart && hasEnd) arrow = fam[2];
    else if (hasEnd) arrow = fam[1];
    else {
      arrow = fam[0];
      if (hasStart) attrs.start = start;
    }
    if (hasEnd && end !== 'arrow') attrs.arrow = end;
    if (hasStart && hasEnd && start !== 'arrow') attrs.start = start;
  }
  if (!thick && thickness !== 1.5) attrs.thickness = String(thickness);
  // Remove only attributes that are set, so untouched edges keep their exact text.
  for (const k of Object.keys(attrs)) if (attrs[k] === null && edge.attrs[k] === undefined) delete attrs[k];
  return { op: 'update_edge', id: edge.id, arrow: arrow as never, attrs };
}

/** Move a node into a group (or out to the top level). */
export function groupMembershipOp(kind: 'node' | 'group', id: string, group: string | null): EditOp {
  return kind === 'node' ? { op: 'update_node', id, group } : { op: 'update_group', id, parent: group };
}

// --- Dragging into and out of groups ---------------------------------------------------------------

const parentOfIn = (d: Diagram, r: { kind: string; id: string }): string | null =>
  (r.kind === 'node' ? d.nodes.find((n) => n.id === r.id)?.parent : d.groups.find((g) => g.id === r.id)?.parent) ?? null;

/** Is `id` (a node or group) inside group `groupId`, at any depth? */
export function isInsideGroup(d: Diagram, r: { kind: string; id: string }, groupId: string): boolean {
  let p = parentOfIn(d, r);
  for (let guard = 0; p && guard < 100; guard++) {
    if (p === groupId) return true;
    p = d.groups.find((g) => g.id === p)?.parent ?? null;
  }
  return false;
}

/** The selected nodes and groups a drag moves as units: those not inside another selected group. */
export function dragRoots(d: Diagram, sel: Selection): Array<{ kind: 'node' | 'group'; id: string }> {
  const refs = sel.map(parseRefKey).filter((r): r is { kind: 'node' | 'group'; id: string } => (r.kind === 'node' && d.nodes.some((n) => n.id === r.id)) || (r.kind === 'group' && d.groups.some((g) => g.id === r.id)));
  const groups = refs.filter((r) => r.kind === 'group').map((r) => r.id);
  return refs.filter((r) => !groups.some((g) => g !== r.id && isInsideGroup(d, r, g)));
}

/** The group a drag currently belongs to: the parent of the root that holds the grabbed element. */
export function dragParent(d: Diagram, roots: Array<{ kind: string; id: string }>, grabbed: { kind: string; id: string }): string | null {
  const root = roots.find((r) => r.kind === grabbed.kind && r.id === grabbed.id) ?? roots.find((r) => r.kind === 'group' && isInsideGroup(d, grabbed, r.id)) ?? grabbed;
  return parentOfIn(d, root);
}

/**
 * Where a drop at `p` puts the dragged elements: the innermost group under the point, leaving out the dragged
 * groups and everything inside them (a group can't go into itself). Group boxes are the pre-drag layout's.
 */
export function dropTargetGroup(d: Diagram, groupBoxes: Record<string, { x: number; y: number; w: number; h: number }>, p: Point, roots: Array<{ kind: string; id: string }>): string | null {
  const dragged = roots.filter((r) => r.kind === 'group').map((r) => r.id);
  let best: string | null = null;
  let bestArea = Infinity;
  for (const g of d.groups) {
    if (dragged.includes(g.id) || dragged.some((x) => isInsideGroup(d, { kind: 'group', id: g.id }, x))) continue;
    const b = groupBoxes[g.id];
    if (!b || p.x < b.x || p.x > b.x + b.w || p.y < b.y || p.y > b.y + b.h) continue;
    const area = b.w * b.h;
    if (area < bestArea) {
      best = g.id;
      bestArea = area;
    }
  }
  return best;
}

/** The diagram as it would be with the roots moved into `target` (for the live drag preview). */
export function withParent(d: Diagram, roots: Array<{ kind: string; id: string }>, target: string | null): Diagram {
  const nodes = new Set(roots.filter((r) => r.kind === 'node').map((r) => r.id));
  const groups = new Set(roots.filter((r) => r.kind === 'group').map((r) => r.id));
  return {
    ...d,
    nodes: d.nodes.map((n) => (nodes.has(n.id) ? { ...n, parent: target } : n)),
    groups: d.groups.map((g) => (groups.has(g.id) ? { ...g, parent: target } : g)),
  };
}

/**
 * A drop that changes membership: `update_node {group}` / `update_group {parent}` for roots not already there,
 * then where the dragged nodes go. In a hand-placed layout (every other node pinned) they're pinned where they
 * were dropped. Otherwise ELK lays the diagram out again for its new structure, so a pin from the old layout
 * would land somewhere unrelated (overlapping other groups): the dragged nodes are unpinned instead and
 * auto-layout places them inside their new group.
 */
export function reparentOps(d: Diagram, roots: Array<{ kind: string; id: string }>, target: string | null, positions: Record<string, Point>): EditOp[] {
  const ops: EditOp[] = [];
  for (const r of roots) {
    if (parentOfIn(d, r) === target) continue;
    ops.push(groupMembershipOp(r.kind as 'node' | 'group', r.id, target));
  }
  if (!ops.length || unpinned(d)) return ops;
  const moved = Object.keys(positions).filter((id) => d.nodes.some((n) => n.id === id));
  const manual = d.nodes.every((n) => moved.includes(n.id) || d.positions[n.id]);
  if (manual) for (const id of moved) ops.push({ op: 'move', id, x: positions[id].x, y: positions[id].y });
  else {
    const pinned = moved.filter((id) => d.positions[id]);
    if (pinned.length) ops.push({ op: 'unpin', ids: pinned });
  }
  return ops;
}

// ---------------------------------------------------------------------------
// Sequence diagrams: participants and messages are ordered, not placed. Dragging a participant (or a box)
// sideways reorders the declarations; dragging a message up or down moves its line.
// ---------------------------------------------------------------------------

const center = (b: Box) => b.x + b.w / 2;

/** The participant (or box) a drag of `ref` reorders, and the participants beside which a drop at `x` goes. */
interface Slot {
  id: string;
  /** Where it is, left to right. */
  x: number;
  /** For the insertion guide: the left and right edges of what's there. */
  box: Box;
}

function topUnits(d: Diagram, layout: Layout): Slot[] {
  const order = d.sequence?.participants ?? d.nodes.map((n) => n.id);
  const out: Slot[] = [];
  const seen = new Set<string>();
  for (const id of order) {
    const parent = d.nodes.find((n) => n.id === id)?.parent ?? null;
    const unit = parent ?? id;
    if (seen.has(unit)) continue;
    seen.add(unit);
    const box = parent ? layout.groups[parent] : layout.nodes[id];
    if (box) out.push({ id: unit, x: center(box), box });
  }
  return out;
}

/**
 * Where dropping `ref` (a participant or a box) at x puts it: the ops (reorder_node, after update_node when it
 * changes box) and the x of the insertion guide, or null when it would stay where it is. A participant dropped
 * within a box's width joins (or stays in) that box; outside every box it goes between the top-level participants
 * and boxes.
 */
export function sequenceReorder(d: Diagram, layout: Layout, ref: { kind: string; id: string }, x: number): { ops: EditOp[]; guide: number } | null {
  if (ref.kind !== 'node' && ref.kind !== 'group') return null;
  const node = ref.kind === 'node' ? d.nodes.find((n) => n.id === ref.id) : undefined;
  if (ref.kind === 'node' && !node) return null;
  const box = ref.kind === 'node' ? Object.entries(layout.groups).find(([gid, b]) => x >= b.x && x <= b.x + b.w && !d.groups.find((g) => g.id === gid)?.parent)?.[0] : undefined;
  let slots: Slot[];
  if (box) {
    slots = d.nodes.filter((n) => n.parent === box && layout.nodes[n.id]).map((n) => ({ id: n.id, x: center(layout.nodes[n.id]), box: layout.nodes[n.id] }));
    const order = d.sequence?.participants ?? [];
    slots.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  } else slots = topUnits(d, layout);
  const others = slots.filter((s) => s.id !== ref.id);
  const i = others.findIndex((s) => s.x > x);
  const guide = !others.length ? x : i >= 0 ? others[i].box.x - 10 : others[others.length - 1].box.x + others[others.length - 1].box.w + 10;
  // Still beside the same neighbours, at the same level (in the same box, or outside boxes): nothing to do.
  const idx = slots.findIndex((s) => s.id === ref.id);
  if (idx >= 0 && (i >= 0 ? others[i].id === slots[idx + 1]?.id : idx === slots.length - 1)) return null;
  const ops: EditOp[] = [];
  // Into or out of a box: change the box first (reorder_node never does).
  if (node && (node.parent ?? null) !== (box ?? null)) ops.push({ op: 'update_node', id: node.id, group: box ?? null });
  if (others.length) ops.push(i >= 0 ? { op: 'reorder_node', id: ref.id, before: others[i].id } : { op: 'reorder_node', id: ref.id, after: others[others.length - 1].id });
  return ops.length ? { ops, guide } : null;
}

/** A place a moved message can go, in flow order: where it lands (`place`), its row (`y`), and its index after. */
interface Slot2 {
  place: { before?: string; after?: string; in?: string; section?: number; index?: number };
  y: number;
  at: number;
}

/**
 * Every place message `id` could move to, top to bottom: before each other message, note and frame, at the end of
 * each frame section, and at the very end. `self` is the slot where it already is.
 */
function messageSlots(d: Diagram, layout: Layout | undefined, id: string): { slots: Slot2[]; self: number } | null {
  const steps = d.sequence?.steps ?? [];
  if (!steps.some((s) => s.type === 'message' && s.edge === id)) return null;
  const x = layout?.extras;
  const frameBox = (f: string) => x?.frames?.find((fr) => fr.id === f);
  const slots: Slot2[] = [];
  let at = 0;
  let self = -1;
  for (const st of steps) {
    if (st.type === 'message') {
      if (st.edge === id) {
        self = slots.length;
        continue;
      }
      const r = layout?.edges[st.edge];
      slots.push({ place: { before: st.edge }, y: r ? (r.label ? r.label.y : r.points[0].y - 10) - 4 : 0, at });
      at++;
    } else if (st.type === 'note') {
      const n = x?.notes?.find((nn) => nn.id === st.note);
      slots.push({ place: { before: st.note }, y: n ? n.box.y - 2 : 0, at });
    } else if (st.type === 'frame') {
      const f = frameBox(st.frame);
      slots.push({ place: { before: st.frame }, y: f ? f.box.y - 2 : 0, at });
    } else if (st.type === 'branch') {
      const f = frameBox(st.frame);
      slots.push({ place: { in: st.frame, section: st.index - 1 }, y: f?.dividers[st.index - 1] ? f.dividers[st.index - 1].y - 2 : 0, at });
    } else if (st.type === 'end') {
      const f = frameBox(st.frame);
      slots.push({ place: { in: st.frame }, y: f ? f.box.y + f.box.h - 4 : 0, at });
    }
  }
  slots.push({ place: { index: at }, y: Infinity, at });
  return { slots, self };
}

/** Where dropping message `id` at y puts it (the first place below y), or null if it stays where it is. */
export function sequenceMove(d: Diagram, layout: Layout, id: string, y: number): { op: EditOp; guide: number } | null {
  const ms = messageSlots(d, layout, id);
  if (!ms) return null;
  const i = ms.slots.findIndex((s) => s.y > y);
  if (i < 0 || i === ms.self) return null;
  const s = ms.slots[i];
  const b = layoutBounds(layout);
  return { op: { op: 'move_edge', id, ...s.place }, guide: Number.isFinite(s.y) ? s.y : b.y + b.h - 8 };
}

/** Arrow keys on a sequence diagram's selection: left/right move a participant or box, up/down a message. */
export function sequenceStepOps(d: Diagram, sel: Selection, dx: number, dy: number): EditOp[] {
  if (sel.length !== 1) return [];
  const r = parseRefKey(sel[0]);
  const order = d.sequence?.participants ?? [];
  if (r.kind === 'edge' && dy) {
    // One place up or down: past the next message, note, frame edge or section divider.
    const ms = messageSlots(d, undefined, r.id);
    if (!ms) return [];
    const j = dy < 0 ? ms.self - 1 : ms.self + 1;
    if (j < 0 || j >= ms.slots.length) return [];
    return [{ op: 'move_edge', id: r.id, ...ms.slots[j].place }];
  }
  if ((r.kind === 'node' || r.kind === 'group') && dx) {
    const parentOf = (id: string) => d.nodes.find((n) => n.id === id)?.parent ?? null;
    const box = r.kind === 'node' ? parentOf(r.id) : null;
    const step = (units: string[], id: string) => {
      const i = units.indexOf(id);
      const j = i + Math.sign(dx);
      return i < 0 || j < 0 || j >= units.length ? undefined : units[j];
    };
    // Inside a box, a participant steps past its neighbours in the box, then out of it (beside the box). Outside
    // boxes, participants and boxes step past each other whole: a box is one step, never entered by the keys.
    if (box) {
      const inBox = step(order.filter((id) => parentOf(id) === box), r.id);
      if (inBox) return [dx < 0 ? { op: 'reorder_node', id: r.id, before: inBox } : { op: 'reorder_node', id: r.id, after: inBox }];
      return [{ op: 'update_node', id: r.id, group: null }, dx < 0 ? { op: 'reorder_node', id: r.id, before: box } : { op: 'reorder_node', id: r.id, after: box }];
    }
    const target = step([...new Set(order.map((id) => parentOf(id) ?? id))], r.id);
    if (!target) return [];
    // Next to a box: step into it, at its near end (another step moves it on inside, or out again).
    if (r.kind === 'node' && d.groups.some((g) => g.id === target)) {
      const members = order.filter((id) => parentOf(id) === target);
      const edge = dx < 0 ? members[members.length - 1] : members[0];
      if (edge) return [{ op: 'update_node', id: r.id, group: target }, dx < 0 ? { op: 'reorder_node', id: r.id, after: edge } : { op: 'reorder_node', id: r.id, before: edge }];
    }
    return [dx < 0 ? { op: 'reorder_node', id: r.id, before: target } : { op: 'reorder_node', id: r.id, after: target }];
  }
  return [];
}

/**
 * The id a message has after `op` moves it (move_edge, as the canvas and the arrow keys write it): ids of repeated
 * pairs (`a->b#2`) follow line order, so moving one past another of its pair changes both. Undefined for other ops.
 */
export function movedMessageId(d: Diagram, op: EditOp): string | undefined {
  if (op.op !== 'move_edge') return undefined;
  const ms = messageSlots(d, undefined, op.id);
  if (!ms) return undefined;
  const same = (p: Slot2['place']) => p.before === op.before && p.after === op.after && p.in === op.in && (p.section ?? undefined) === (op.section ?? undefined) && (op.index === undefined || p.index !== undefined);
  const slot = ms.slots.find((s) => same(s.place)) ?? (op.index !== undefined ? { at: op.index } : undefined);
  if (!slot) return undefined;
  const msgs = (d.sequence?.steps ?? []).flatMap((s) => (s.type === 'message' ? [s.edge] : []));
  const rest = msgs.filter((m) => m !== op.id);
  const at = Math.min(slot.at, rest.length);
  const order = [...rest.slice(0, at), op.id, ...rest.slice(at)];
  const pair = (m: string) => m.replace(/#\d+$/, '');
  const n = order.slice(0, at + 1).filter((m) => pair(m) === pair(op.id)).length;
  return n === 1 ? pair(op.id) : `${pair(op.id)}#${n}`;
}
