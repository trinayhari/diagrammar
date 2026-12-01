/**
 * Canvas gestures → core edit operations. Every canvas action goes through these pure functions, so the
 * source stays the single source of truth and the code pane updates with minimal, format-preserving edits.
 */
import { applyEdits, isValidId, setNodePositions, type Attrs, type AttrPatch, type Diagram, type EditOp, type Point } from '@flowdraft/core';
import { parseCached } from './engine';
import { parseRefKey, type Selection } from './model';
import { slugify } from './util';

/** A fresh, unused id based on a label or a stem ("node", "group"). */
export function freshId(d: Diagram, base = 'node'): string {
  const used = new Set([...d.nodes.map((n) => n.id), ...d.groups.map((g) => g.id)]);
  let stem = slugify(base, 'node');
  // "node1", "group1"… for generic stems (and "group" itself is a keyword, not a valid id).
  const generic = /^(node|group)$/.test(stem);
  if (!generic && !isValidId(stem)) stem = `n_${stem}`;
  if (!generic && !used.has(stem)) return stem;
  for (let i = generic ? 1 : 2; ; i++) {
    const id = `${stem}${/\d$/.test(stem) ? '_' : ''}${i}`;
    if (!used.has(id)) return id;
  }
}

const edgeRepeat = (id: string) => Number(/#(\d+)$/.exec(id)?.[1] ?? 1);

/** Delete the selection: edges first (highest repeat index first, since ids shift), then nodes, then groups (keeping members). */
export function deleteOps(d: Diagram, sel: Selection): EditOp[] {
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
  for (const id of [...groups].sort((a, b) => depth(b) - depth(a))) ops.push({ op: 'remove_group', id, keepMembers: true });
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

/** Write a drag's result into the source. */
export function commitMove(source: string, positions: Record<string, Point>): string {
  // A node can disappear mid-drag (an agent removed it); setNodePositions throws for unknown ids.
  const ids = new Set(parseCached(source).diagram.nodes.map((n) => n.id));
  const known = Object.fromEntries(Object.entries(positions).filter(([id]) => ids.has(id)));
  return Object.keys(known).length ? setNodePositions(source, known) : source;
}

export function labelOp(d: Diagram, key: string, label: string): EditOp | null {
  const r = parseRefKey(key);
  if (r.kind === 'node') {
    const n = d.nodes.find((x) => x.id === r.id);
    if (!n || n.label === label) return null;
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

/** Connect two elements (drag from a connect handle onto a target). */
export function connectOps(d: Diagram, from: string, to: string): EditOp[] {
  if (from === to) return [];
  return [{ op: 'add_edge', from, to }];
}

/** Connect to empty canvas: make a new node there (pinned where it was dropped) and an edge to it. */
export function connectToNewNodeOps(d: Diagram, from: string, at: Point, size = { w: 120, h: 44 }): { ops: EditOp[]; id: string } {
  const id = freshId(d, 'node');
  const fromNode = d.nodes.find((n) => n.id === from);
  const attrs: Attrs = {};
  if (fromNode?.shape && !['icon', 'person', 'text', 'rounded'].includes(fromNode.shape)) attrs.shape = fromNode.shape;
  return {
    id,
    ops: [
      { op: 'add_node', id, label: 'New node', attrs, group: fromNode?.parent ?? null },
      { op: 'add_edge', from, to: id },
      { op: 'move', id, x: Math.round(at.x - size.w / 2), y: Math.round(at.y - size.h / 2) },
    ],
  };
}

/** Add a node with a shape, optionally pinned at a point (double-click on the canvas). */
export function addNodeOps(d: Diagram, opts: { shape?: string; label?: string; at?: Point; group?: string | null; icon?: string }): { ops: EditOp[]; id: string } {
  const label = opts.label ?? (opts.shape && opts.shape !== 'rounded' ? opts.shape[0].toUpperCase() + opts.shape.slice(1) : 'New node');
  const id = freshId(d, opts.shape && !['rounded', 'rect'].includes(opts.shape) ? opts.shape : 'node');
  const attrs: Attrs = {};
  if (opts.shape && opts.shape !== 'rounded') attrs.shape = opts.shape;
  if (opts.icon) attrs.icon = opts.icon;
  const ops: EditOp[] = [{ op: 'add_node', id, label, attrs, group: opts.group ?? null }];
  if (opts.at) ops.push({ op: 'move', id, x: Math.round(opts.at.x - 60), y: Math.round(opts.at.y - 22) });
  return { ops, id };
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
    if (!n) continue;
    const id = freshId(work, n.id);
    ids.push(id);
    work = { ...work, nodes: [...work.nodes, { ...n, id }] };
    ops.push({ op: 'add_node', id, label: n.label, attrs: { ...n.attrs }, group: n.parent });
    const b = boxes[n.id];
    if (b) ops.push({ op: 'move', id, x: Math.round(b.x + 32), y: Math.round(b.y + 32) });
  }
  return { ops, ids };
}

/** Apply ops, returning the new source (or the error, with its hint, for a toast). */
export function tryApply(source: string, ops: EditOp[]): { source: string } | { error: string; hint?: string } {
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

/**
 * Restyle an edge the way a person would write it: prefer the arrow operator (`->`, `..>`, `<=>`, `--`, …)
 * and only fall back to attributes for what operators can't say (dotted, open/diamond/circle heads, custom widths).
 */
export function edgeLookOp(
  edge: { id: string; style: string; arrowStart: string; arrowEnd: string; thickness: number; attrs: Attrs },
  patch: EdgeLook,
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
  const attrs: AttrPatch = { style: style === 'dotted' ? 'dotted' : null, arrow: null, start: null, thickness: null };
  if (hasStart && hasEnd) arrow = fam[2];
  else if (hasEnd) arrow = fam[1];
  else {
    arrow = fam[0];
    if (hasStart) attrs.start = start;
  }
  if (hasEnd && end !== 'arrow') attrs.arrow = end;
  if (hasStart && hasEnd && start !== 'arrow') attrs.start = start;
  if (!thick && thickness !== 1.5) attrs.thickness = String(thickness);
  // Remove only attributes that are set, so untouched edges keep their exact text.
  for (const k of Object.keys(attrs)) if (attrs[k] === null && edge.attrs[k] === undefined) delete attrs[k];
  return { op: 'update_edge', id: edge.id, arrow: arrow as never, attrs };
}

/** Move a node into a group (or out to the top level). */
export function groupMembershipOp(kind: 'node' | 'group', id: string, group: string | null): EditOp {
  return kind === 'node' ? { op: 'update_node', id, group } : { op: 'update_group', id, parent: group };
}
