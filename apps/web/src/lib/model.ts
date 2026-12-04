/** Selection model and the mapping between diagram elements and source lines (two-way sync, like SyncTeX). */
import { parse, stripTrailingComment, walk, type Diagram, type ParseResult } from '@diagrammar/core';

export type ElementKind = 'node' | 'edge' | 'group';
export interface ElementRef {
  kind: ElementKind;
  id: string;
}

export const refKey = (r: ElementRef) => `${r.kind}:${r.id}`;
export function parseRefKey(key: string): ElementRef {
  const i = key.indexOf(':');
  return { kind: key.slice(0, i) as ElementKind, id: key.slice(i + 1) };
}

/** A selection is an ordered list of unique element keys. */
export type Selection = string[];

export function toggleInSelection(sel: Selection, key: string): Selection {
  return sel.includes(key) ? sel.filter((k) => k !== key) : [...sel, key];
}

export function sameSelection(a: Selection, b: Selection) {
  return a.length === b.length && a.every((k, i) => k === b[i]);
}

export function elementExists(d: Diagram, r: ElementRef): boolean {
  if (r.kind === 'node') return d.nodes.some((n) => n.id === r.id);
  if (r.kind === 'edge') return d.edges.some((e) => e.id === r.id);
  return d.groups.some((g) => g.id === r.id);
}

/** Drop selected elements that no longer exist (after an edit or a remote change). */
export function pruneSelection(sel: Selection, d: Diagram): Selection {
  const kept = sel.filter((k) => elementExists(d, parseRefKey(k)));
  return kept.length === sel.length ? sel : kept;
}

/** 1-based line where an element is declared (or first referenced). */
export function lineOf(d: Diagram, r: ElementRef): number | undefined {
  if (r.kind === 'node') return d.nodes.find((n) => n.id === r.id)?.line;
  if (r.kind === 'edge') return d.edges.find((e) => e.id === r.id)?.line;
  return d.groups.find((g) => g.id === r.id)?.line;
}

/** Elements declared on a source line: a node line, a table's row or closing brace, an edge line (all its pairs), a group's opening or closing brace, or a layout entry. */
export function elementsAtLine(res: ParseResult, line: number): ElementRef[] {
  const out: ElementRef[] = [];
  for (const s of walk(res.statements)) {
    if (s.kind === 'node' && (s.line === line || (s.rows && (s.endLine === line || s.rows.some((r) => r.line === line))))) out.push({ kind: 'node', id: s.id });
    else if (s.kind === 'group' && (s.line === line || s.endLine === line)) out.push({ kind: 'group', id: s.id });
    else if (s.kind === 'layout') for (const e of s.entries) if (e.line === line) out.push({ kind: 'node', id: e.id });
  }
  if (!out.length) for (const e of res.diagram.edges) if (e.line === line) out.push({ kind: 'edge', id: e.id });
  // An implicit node (only referenced in edges) has no declaration line of its own; don't select it from an edge line.
  return out;
}

/**
 * Element under a specific column of a line: on an edge line, a node id under the cursor selects that node;
 * anywhere else on the line selects the line's elements.
 */
export function elementsAtPos(res: ParseResult, line: number, col: number): ElementRef[] {
  const base = elementsAtLine(res, line);
  if (!base.length || base[0].kind !== 'edge') return base;
  const raw = res.lines[line - 1] ?? '';
  const indent = /^[ \t]*/.exec(raw)![0];
  // Only the code: ids named in a trailing comment ("a -> b  # see c") aren't under the cursor's edge.
  const text = indent + stripTrailingComment(raw.slice(indent.length));
  const re = /[A-Za-z_][A-Za-z0-9_]*(?:[-.][A-Za-z0-9_]+)*/g;
  // only look at the part before the label
  const labelAt = text.search(/:(?![^[]*\])/);
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (labelAt >= 0 && m.index > labelAt) break;
    if (col - 1 >= m.index && col - 1 <= m.index + m[0].length) {
      const id = m[0];
      if (res.diagram.nodes.some((n) => n.id === id)) return [{ kind: 'node', id }];
      // `orders.user_id`: a row of a table selects the table.
      const dot = id.lastIndexOf('.');
      const table = dot > 0 ? res.diagram.nodes.find((n) => n.id === id.slice(0, dot)) : undefined;
      if (table?.rows?.some((r) => r.name === id.slice(dot + 1))) return [{ kind: 'node', id: table.id }];
      if (res.diagram.groups.some((g) => g.id === id)) return [{ kind: 'group', id }];
    }
  }
  return base;
}

/** The bit of a DOM element hit-testing reads (so it's testable without a DOM). */
export interface HitElement {
  closest(selector: string): { getAttribute(name: string): string | null } | null;
}

/**
 * The element a pointer event hit in the rendered SVG, as a selection key: the closest `data-fd-kind` element.
 * A table's row (`data-fd-kind="row"`) is part of its table, so it selects the table node.
 */
export function hitKey(target: unknown): string | null {
  const el = (target as HitElement | null)?.closest?.('[data-fd-kind]');
  const kind = el?.getAttribute('data-fd-kind');
  if (!el || !kind) return null;
  if (kind === 'row') {
    const table = el.getAttribute('data-fd-table');
    return table ? `node:${table}` : null;
  }
  // A part of an edge (its label, a sequence message's number) selects the edge it belongs to.
  if (kind === 'edge-label' || kind === 'badge') {
    const edge = (target as HitElement).closest('[data-fd-kind="edge"]');
    return edge ? `edge:${edge.getAttribute('data-fd-id')}` : null;
  }
  if (!['node', 'edge', 'group'].includes(kind)) return null;
  return `${kind}:${el.getAttribute('data-fd-id')}`;
}

/** The table row a pointer event hit, if any: `{ table, row }` from the row's `data-fd-table` / `data-fd-row`. */
export function hitRow(target: unknown): { table: string; row: string } | null {
  const el = (target as HitElement | null)?.closest?.('[data-fd-kind]');
  if (el?.getAttribute('data-fd-kind') !== 'row') return null;
  const table = el.getAttribute('data-fd-table');
  const row = el.getAttribute('data-fd-row');
  return table && row !== null ? { table, row } : null;
}

/** Ids of elements that are new or changed between two diagrams (to flash them after an agent's change). */
export function changedElements(before: Diagram, after: Diagram): Selection {
  const out: Selection = [];
  const sig = (o: object) => JSON.stringify(o, (k, v) => (k === 'line' || k === 'explicit' ? undefined : v));
  const prevNodes = new Map(before.nodes.map((n) => [n.id, sig(n)]));
  for (const n of after.nodes) if (prevNodes.get(n.id) !== sig(n) || JSON.stringify(before.positions[n.id]) !== JSON.stringify(after.positions[n.id])) out.push(`node:${n.id}`);
  const prevEdges = new Map(before.edges.map((e) => [e.id, sig(e)]));
  for (const e of after.edges) if (prevEdges.get(e.id) !== sig(e)) out.push(`edge:${e.id}`);
  const prevGroups = new Map(before.groups.map((g) => [g.id, sig(g)]));
  for (const g of after.groups) if (prevGroups.get(g.id) !== sig(g)) out.push(`group:${g.id}`);
  return out;
}

/** Short human summary of a change, e.g. "Added 2 nodes, removed 1 edge". */
export function summarizeChange(beforeSrc: string, afterSrc: string): string {
  const a = parse(beforeSrc).diagram;
  const b = parse(afterSrc).diagram;
  const parts: string[] = [];
  const count = (what: string, before: string[], after: string[]) => {
    const bs = new Set(before);
    const as = new Set(after);
    const added = after.filter((x) => !bs.has(x)).length;
    const removed = before.filter((x) => !as.has(x)).length;
    const plural = (n: number) => `${n} ${what}${n === 1 ? '' : what.endsWith('x') ? 'es' : 's'}`;
    if (added) parts.push(`added ${plural(added)}`);
    if (removed) parts.push(`removed ${plural(removed)}`);
  };
  const seq = b.kind === 'sequence';
  count(seq ? 'participant' : 'node', a.nodes.map((n) => n.id), b.nodes.map((n) => n.id));
  count(seq ? 'message' : 'edge', a.edges.map((e) => e.id), b.edges.map((e) => e.id));
  count(seq ? 'box' : 'group', a.groups.map((g) => g.id), b.groups.map((g) => g.id));
  if (seq && a.kind === 'sequence' && !parts.length) {
    // Order is what a sequence diagram's drags change.
    if (JSON.stringify(a.sequence?.participants) !== JSON.stringify(b.sequence?.participants)) parts.push('reordered participants');
    else if (JSON.stringify(a.edges.map((e) => [e.from, e.to, e.label])) !== JSON.stringify(b.edges.map((e) => [e.from, e.to, e.label])) && a.edges.length === b.edges.length)
      parts.push('reordered messages');
  }
  if (!parts.length) {
    const moved = Object.keys(b.positions).filter((id) => JSON.stringify(a.positions[id]) !== JSON.stringify(b.positions[id])).length;
    const changed = changedElements(a, b).length;
    if (moved && moved >= changed) parts.push(`moved ${moved} node${moved === 1 ? '' : 's'}`);
    else if (changed) parts.push(`edited ${changed} element${changed === 1 ? '' : 's'}`);
    else if (a.theme !== b.theme) parts.push(`theme ${b.theme}`);
    else if (a.title !== b.title) parts.push('renamed title');
    else parts.push(beforeSrc === afterSrc ? 'no changes' : 'edited text');
  }
  const s = parts.join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Title or name for display. */
export function diagramTitle(source: string): string | undefined {
  const m = /^\s*title\s+(?:"((?:[^"\\]|\\.)*)"|(.+))$/m.exec(source);
  return m ? (m[1] ?? m[2]).trim() : undefined;
}

/** Whether the code pane is on screen in a layout mode ("code", "split" or "diagram"). */
export const codeVisible = (mode: string) => mode !== 'diagram';
