import {
  arrowSemantics,
  parse,
  stripTrailingComment,
  walk,
  type ArrowOp,
  type EdgeStmt,
  type GroupStmt,
  type LayoutStmt,
  type NodeStmt,
  type ParseResult,
  type Statement,
} from './parser.js';
import type { Attrs, Diagnostic, Point } from './types.js';
import { closest } from './suggest.js';
import { DIAGRAM_KINDS, isDiagramKind } from './diagramKinds.js';

/** ` — did you mean "x"?` for a misspelled id, or ''. */
function meant(id: string, known: string[]): string {
  const c = closest(id, known);
  return c ? ` — did you mean "${c}"?` : '';
}

// ---------------------------------------------------------------------------
// Printing helpers
// ---------------------------------------------------------------------------

const ID_RE = /^[A-Za-z_][A-Za-z0-9_]*(?:[-.][A-Za-z0-9_]+)*$/;

export function isValidId(id: string) {
  return ID_RE.test(id) && !['group', 'layout', 'kind', 'title', 'direction', 'theme', 'spacing'].includes(id);
}

function quote(s: string) {
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"';
}

/**
 * Text that would start a trailing comment if written unquoted. Labels and values are always printed after a
 * space (`a: # of users`, `[note: // todo]`), so a marker at their start counts too.
 */
const TRAILING_COMMENT = /(^|\s)(#|\/\/)(\s|$)/;

export function printLabel(label: string): string {
  if (!label || /^\s|\s$|["[\]\n{}]/.test(label) || label.includes('\\') || TRAILING_COMMENT.test(label)) return quote(label);
  return label;
}

export function printAttrs(attrs: Attrs): string {
  const entries = Object.entries(attrs).filter(([, v]) => v !== undefined && v !== '');
  if (!entries.length) return '';
  return '[' + entries.map(([k, v]) => `${k}: ${/[,\]"]|^\s|\s$/.test(v) || TRAILING_COMMENT.test(v) ? quote(v) : v}`).join(', ') + ']';
}

export function printNode(id: string, label: string | undefined, attrs: Attrs): string {
  let s = id;
  if (label !== undefined && label !== id) s += ': ' + printLabel(label);
  const a = printAttrs(attrs);
  if (a) s += ' ' + a;
  return s;
}

export function printEdge(refs: string[][], ops: ArrowOp[], label: string | undefined, attrs: Attrs): string {
  let s = refs[0].join(' & ');
  for (let i = 0; i < ops.length; i++) s += ` ${ops[i]} ${refs[i + 1].join(' & ')}`;
  if (label) s += ': ' + printLabel(label);
  const a = printAttrs(attrs);
  if (a) s += ' ' + a;
  return s;
}

function printGroupOpen(id: string, label: string | undefined, attrs: Attrs) {
  let s = `group ${id}`;
  if (label !== undefined && label !== id) s += ' ' + quote(label);
  const a = printAttrs(attrs);
  if (a) s += ' ' + a;
  return s + ' {';
}

/** The trailing comment of a source line ("  # note", with the space before it), or ''. */
function trailingComment(line: string): string {
  const indent = /^[ \t]*/.exec(line)![0];
  const code = stripTrailingComment(line.slice(indent.length)).replace(/[ \t]+$/, '');
  return line.slice(indent.length + code.length).replace(/[ \t]+$/, '');
}

// ---------------------------------------------------------------------------
// Edit operations
// ---------------------------------------------------------------------------

export type AttrPatch = Record<string, string | null>;

export type EditOp =
  | { op: 'add_node'; id: string; label?: string; group?: string | null; attrs?: Attrs }
  | { op: 'update_node'; id: string; label?: string; attrs?: AttrPatch; group?: string | null }
  | { op: 'remove_node'; id: string }
  | { op: 'rename_node'; id: string; newId: string }
  | { op: 'add_edge'; from: string; to: string; label?: string; arrow?: ArrowOp; attrs?: Attrs }
  | { op: 'update_edge'; id: string; label?: string | null; arrow?: ArrowOp; attrs?: AttrPatch }
  | { op: 'remove_edge'; id: string }
  | { op: 'add_group'; id: string; label?: string; parent?: string | null; attrs?: Attrs; members?: string[] }
  | { op: 'update_group'; id: string; label?: string; attrs?: AttrPatch; parent?: string | null }
  | { op: 'remove_group'; id: string; keepMembers?: boolean }
  | { op: 'set'; key: 'kind' | 'title' | 'direction' | 'theme' | 'spacing'; value: string | null }
  | { op: 'move'; id: string; x: number; y: number }
  | { op: 'unpin'; ids?: string[] };

export class EditError extends Error {
  constructor(
    message: string,
    public hint?: string,
  ) {
    super(message);
  }
}

export interface EditResult {
  source: string;
  diagnostics: Diagnostic[];
}

/** Apply a list of edits in order. Throws EditError (with the op index in the message) when one is invalid. */
export function applyEdits(source: string, ops: EditOp[]): EditResult {
  let src = source;
  ops.forEach((op, i) => {
    try {
      src = applyEdit(src, op);
    } catch (e) {
      if (e instanceof EditError) throw new EditError(ops.length > 1 ? `Operation ${i + 1} (${op.op}): ${e.message}` : e.message, e.hint);
      throw e;
    }
  });
  return { source: src, diagnostics: parse(src).diagram.diagnostics };
}

class Doc {
  lines: string[];
  res: ParseResult;
  constructor(source: string) {
    this.res = parse(source);
    this.lines = this.res.lines.slice();
  }
  get statements() {
    return this.res.statements;
  }
  text() {
    return this.lines.join('\n');
  }
  reparse() {
    const t = this.text();
    this.res = parse(t);
    this.lines = this.res.lines.slice();
  }
  nodeStmt(id: string): NodeStmt | undefined {
    for (const s of walk(this.statements)) if (s.kind === 'node' && s.id === id) return s;
  }
  groupStmt(id: string): GroupStmt | undefined {
    for (const s of walk(this.statements)) if (s.kind === 'group' && s.id === id) return s;
  }
  layoutStmt(): LayoutStmt | undefined {
    for (const s of this.statements) if (s.kind === 'layout') return s;
  }
  hasNode(id: string) {
    return this.res.diagram.nodes.some((n) => n.id === id);
  }
  hasGroup(id: string) {
    return this.res.diagram.groups.some((g) => g.id === id);
  }
  /** Replace lines [from, to] (1-based, inclusive) with new lines. */
  splice(from: number, to: number, newLines: string[]) {
    this.lines.splice(from - 1, to - from + 1, ...newLines);
  }
  insertAt(line: number, newLines: string[]) {
    // insert before 1-based line `line` (line = lines.length + 1 appends)
    this.lines.splice(line - 1, 0, ...newLines);
  }
  indentFor(scope: string | null): string {
    if (!scope) return '';
    const g = this.groupStmt(scope)!;
    const child = g.body.find((s) => s.kind !== 'comment');
    return child ? child.indent : g.indent + '  ';
  }
  /** Line (1-based) before which a new declaration in `scope` should go. */
  declInsertLine(scope: string | null): number {
    const body = scope ? this.groupStmt(scope)!.body : this.statements;
    let after = 0;
    for (const s of body) {
      if (s.kind === 'node') after = s.line;
      else if (s.kind === 'group') after = s.endLine;
    }
    if (after) return after + 1;
    if (scope) {
      const g = this.groupStmt(scope)!;
      const firstEdge = g.body.find((s) => s.kind === 'edge');
      return firstEdge ? firstEdge.line : g.endLine;
    }
    // top level with no declarations: after directives, before edges/layout
    let lastDirective = 0;
    for (const s of body) if (s.kind === 'directive') lastDirective = s.line;
    const firstEdge = body.find((s) => s.kind === 'edge' || s.kind === 'layout');
    if (lastDirective) return lastDirective + 1;
    return firstEdge ? firstEdge.line : this.endOfContent() + 1;
  }
  edgeInsertLine(): number {
    let after = 0;
    for (const s of this.statements) {
      if (s.kind === 'edge' || s.kind === 'node' || s.kind === 'directive') after = s.line;
      else if (s.kind === 'group') after = s.endLine;
    }
    if (after) return after + 1;
    const layout = this.layoutStmt();
    return layout ? layout.line : this.endOfContent() + 1;
  }
  endOfContent(): number {
    let n = this.lines.length;
    while (n > 0 && !this.lines[n - 1].trim()) n--;
    return n;
  }
}

interface EdgeOccurrence {
  id: string;
  stmt: EdgeStmt;
  seg: number;
  a: string;
  b: string;
  from: string;
  to: string;
}

function edgeOccurrences(statements: Statement[]): EdgeOccurrence[] {
  const out: EdgeOccurrence[] = [];
  const count = new Map<string, number>();
  for (const s of walk(statements)) {
    if (s.kind !== 'edge') continue;
    s.ops.forEach((op, i) => {
      const rev = arrowSemantics(op).reverse;
      for (const a of s.refs[i])
        for (const b of s.refs[i + 1]) {
          const [from, to] = rev ? [b, a] : [a, b];
          const key = `${from}->${to}`;
          const n = (count.get(key) ?? 0) + 1;
          count.set(key, n);
          out.push({ id: n === 1 ? key : `${key}#${n}`, stmt: s, seg: i, a, b, from, to });
        }
    });
  }
  return out;
}

/** Rewrite an edge statement as one line per pair, keeping pairs for which `keep` is true, and transforming them with `map`. */
function rewriteEdgeStmt(
  doc: Doc,
  stmt: EdgeStmt,
  keep: (o: EdgeOccurrence) => boolean,
  map?: (o: EdgeOccurrence, line: { a: string; b: string; op: ArrowOp; label?: string; attrs: Attrs }) => void,
) {
  const occ = edgeOccurrences(doc.statements).filter((o) => o.stmt === stmt);
  const kept = occ.filter(keep);
  const isSimple = kept.length === occ.length && !map;
  if (isSimple) return;
  const linesOut: string[] = [];
  for (const o of kept) {
    const l = { a: o.a, b: o.b, op: stmt.ops[o.seg], label: stmt.label, attrs: { ...stmt.attrs } };
    map?.(o, l);
    linesOut.push(stmt.indent + printEdge([[l.a], [l.b]], [l.op], l.label, l.attrs));
  }
  if (linesOut.length) linesOut[0] += trailingComment(doc.lines[stmt.line - 1]);
  // Collapse back to the original statement when nothing changed for a single-pair statement.
  doc.splice(stmt.line, stmt.line, linesOut);
}

function patchAttrs(attrs: Attrs, patch: AttrPatch | undefined): Attrs {
  const out = { ...attrs };
  if (!patch) return out;
  for (const [k, v] of Object.entries(patch)) {
    const key = k.toLowerCase();
    if (v === null || v === '') delete out[key];
    else out[key] = String(v);
  }
  return out;
}

/** Like meant() for edge ids, also catching "a -> b" written with spaces and edges given the other way round. */
function meantEdge(id: string, known: string[]): string {
  const bare = id.replace(/\s+/g, '');
  const [from, to] = bare.split('->');
  for (const c of [bare, to !== undefined ? `${to}->${from}` : '']) if (c && c !== id && known.includes(c)) return ` — did you mean "${c}"?`;
  return meant(bare, known);
}

function requireNode(doc: Doc, id: string) {
  if (!doc.hasNode(id)) {
    const known = doc.res.diagram.nodes.map((n) => n.id);
    throw new EditError(`No node "${id}"${meant(id, known)}`, known.length ? `Known nodes: ${known.slice(0, 40).join(', ')}` : 'The diagram has no nodes yet.');
  }
}

function requireGroup(doc: Doc, id: string) {
  if (!doc.hasGroup(id)) {
    const known = doc.res.diagram.groups.map((g) => g.id);
    throw new EditError(`No group "${id}"${meant(id, known)}`, known.length ? `Known groups: ${known.join(', ')}` : 'The diagram has no groups yet.');
  }
}

function requireFreeId(doc: Doc, id: string) {
  if (!isValidId(id))
    throw new EditError(`"${id}" is not a valid id`, 'Ids start with a letter or "_" and contain letters, digits, "_", "-" or "." (e.g. order_db, api-gw).');
  if (doc.hasNode(id) || doc.hasGroup(id)) throw new EditError(`Id "${id}" is already used`, 'Pick another id, or use update_node to change it.');
}

/** Ensure a node has an explicit declaration line; returns it. */
function ensureDeclared(doc: Doc, id: string): NodeStmt {
  let st = doc.nodeStmt(id);
  if (st) return st;
  const node = doc.res.diagram.nodes.find((n) => n.id === id)!;
  const line = doc.declInsertLine(node.parent);
  doc.insertAt(line, [doc.indentFor(node.parent) + id]);
  doc.reparse();
  st = doc.nodeStmt(id)!;
  return st;
}

function isInside(doc: Doc, groupId: string, ancestor: string): boolean {
  let g: string | null = groupId;
  while (g) {
    if (g === ancestor) return true;
    g = doc.res.diagram.groups.find((x) => x.id === g)?.parent ?? null;
  }
  return false;
}

export function applyEdit(source: string, op: EditOp): string {
  const doc = new Doc(source);
  switch (op.op) {
    case 'add_node': {
      requireFreeId(doc, op.id);
      const scope = op.group ?? null;
      if (scope) requireGroup(doc, scope);
      doc.insertAt(doc.declInsertLine(scope), [doc.indentFor(scope) + printNode(op.id, op.label, op.attrs ?? {})]);
      break;
    }
    case 'update_node': {
      requireNode(doc, op.id);
      let st = ensureDeclared(doc, op.id);
      const label = op.label !== undefined ? op.label : st.label;
      const attrs = patchAttrs(st.attrs, op.attrs);
      doc.splice(st.line, st.line, [st.indent + printNode(op.id, label, attrs) + trailingComment(doc.lines[st.line - 1])]);
      if (op.group !== undefined && op.group !== st.scope) {
        if (op.group) requireGroup(doc, op.group);
        doc.reparse();
        st = doc.nodeStmt(op.id)!;
        const text = st.indent.length ? doc.lines[st.line - 1].slice(st.indent.length) : doc.lines[st.line - 1];
        doc.splice(st.line, st.line, []);
        doc.reparse();
        doc.insertAt(doc.declInsertLine(op.group), [doc.indentFor(op.group) + text]);
      }
      break;
    }
    case 'remove_node': {
      requireNode(doc, op.id);
      removeNodes(doc, new Set([op.id]));
      break;
    }
    case 'rename_node': {
      requireNode(doc, op.id);
      requireFreeId(doc, op.newId);
      const edits: Array<() => void> = [];
      const ren = (x: string) => (x === op.id ? op.newId : x);
      for (const s of walk(doc.statements)) {
        if (s.kind === 'node' && s.id === op.id) {
          const label = s.label ?? op.id; // keep the visible label
          edits.push(() => doc.splice(s.line, s.line, [s.indent + printNode(op.newId, label, s.attrs) + trailingComment(doc.lines[s.line - 1])]));
        } else if (s.kind === 'edge' && s.refs.some((r) => r.includes(op.id))) {
          edits.push(() =>
            doc.splice(s.line, s.line, [s.indent + printEdge(s.refs.map((r) => r.map(ren)), s.ops, s.label, s.attrs) + trailingComment(doc.lines[s.line - 1])]),
          );
        } else if (s.kind === 'layout') {
          for (const e of s.entries)
            if (e.id === op.id) edits.push(() => doc.splice(e.line, e.line, [doc.lines[e.line - 1].replace(op.id, op.newId)]));
        }
      }
      // If the node was implicit, its visible label was its id; keep it.
      if (!doc.nodeStmt(op.id)) {
        const node = doc.res.diagram.nodes.find((n) => n.id === op.id)!;
        edits.push(() => doc.insertAt(doc.declInsertLine(node.parent), [doc.indentFor(node.parent) + printNode(op.newId, op.id, {})]));
      }
      // apply bottom-up so line numbers stay valid
      edits.reverse().forEach((f) => f());
      break;
    }
    case 'add_edge': {
      for (const id of [op.from, op.to])
        if (!doc.hasNode(id) && !doc.hasGroup(id)) {
          const known = [...doc.res.diagram.nodes.map((n) => n.id), ...doc.res.diagram.groups.map((g) => g.id)];
          throw new EditError(`No node or group "${id}"${meant(id, known)}`, `Add it first with add_node, or check the id. Known: ${known.slice(0, 40).join(', ')}`);
        }
      const arrow = op.arrow ?? '->';
      doc.insertAt(doc.edgeInsertLine(), [printEdge([[op.from], [op.to]], [arrow], op.label, op.attrs ?? {})]);
      break;
    }
    case 'update_edge':
    case 'remove_edge': {
      const occ = edgeOccurrences(doc.statements).find((o) => o.id === op.id);
      if (!occ) {
        const ids = edgeOccurrences(doc.statements).map((o) => o.id);
        throw new EditError(`No edge "${op.id}"${meantEdge(op.id, ids)}`, ids.length ? `Edge ids are "from->to": ${ids.slice(0, 40).join(', ')}` : 'The diagram has no edges.');
      }
      if (op.op === 'remove_edge') {
        removeEdgeOccurrences(doc, [occ]);
      } else {
        rewriteEdgeStmt(
          doc,
          occ.stmt,
          () => true,
          (o, l) => {
            if (o.id !== op.id) return;
            if (op.label !== undefined) l.label = op.label ?? undefined;
            if (op.arrow) {
              l.op = op.arrow;
              // keep from/to orientation
              if (arrowSemantics(op.arrow).reverse) [l.a, l.b] = [o.to, o.from];
              else [l.a, l.b] = [o.from, o.to];
            }
            l.attrs = patchAttrs(l.attrs, op.attrs);
          },
        );
      }
      break;
    }
    case 'add_group': {
      requireFreeId(doc, op.id);
      const parent = op.parent ?? null;
      if (parent) requireGroup(doc, parent);
      const members = op.members ?? [];
      for (const m of members) requireNode(doc, m);
      // pull member declarations out first
      const memberLines: string[] = [];
      for (const m of members) {
        const st = ensureDeclared(doc, m);
        memberLines.push(doc.lines[st.line - 1].slice(st.indent.length));
        doc.splice(st.line, st.line, []);
        doc.reparse();
      }
      const ind = doc.indentFor(parent);
      const block = [ind + printGroupOpen(op.id, op.label, op.attrs ?? {}), ...memberLines.map((l) => ind + '  ' + l), ind + '}'];
      doc.insertAt(doc.declInsertLine(parent), block);
      break;
    }
    case 'update_group': {
      requireGroup(doc, op.id);
      let g = doc.groupStmt(op.id)!;
      const label = op.label !== undefined ? op.label : g.label;
      const attrs = patchAttrs(g.attrs, op.attrs);
      const wasInline = g.endLine === g.line;
      doc.splice(g.line, g.line, [g.indent + printGroupOpen(op.id, label, attrs) + (wasInline ? '}' : '') + trailingComment(doc.lines[g.line - 1])]);
      if (op.parent !== undefined && op.parent !== g.scope) {
        if (op.parent) {
          requireGroup(doc, op.parent);
          if (isInside(doc, op.parent, op.id)) throw new EditError(`Cannot move group "${op.id}" into its own member "${op.parent}"`);
        }
        doc.reparse();
        g = doc.groupStmt(op.id)!;
        const block = doc.lines.slice(g.line - 1, g.endLine).map((l) => dedent(l, g.indent));
        doc.splice(g.line, g.endLine, []);
        doc.reparse();
        const ind = doc.indentFor(op.parent);
        doc.insertAt(doc.declInsertLine(op.parent), block.map((l) => (l ? ind + l : l)));
      }
      break;
    }
    case 'remove_group': {
      requireGroup(doc, op.id);
      const g = doc.groupStmt(op.id)!;
      if (op.keepMembers === false) {
        const ids = new Set<string>();
        for (const s of walk(g.body)) if (s.kind === 'node') ids.add(s.id);
        for (const n of doc.res.diagram.nodes) if (n.parent && isInside(doc, n.parent, op.id)) ids.add(n.id);
        // edges to the group itself
        const groupEdges = edgeOccurrences(doc.statements).filter((o) => o.from === op.id || o.to === op.id);
        removeEdgeOccurrences(doc, groupEdges, ids);
        doc.reparse();
        removeNodes(doc, ids);
        doc.reparse();
        const g2 = doc.groupStmt(op.id)!;
        doc.splice(g2.line, g2.endLine, []);
      } else {
        const groupEdges = edgeOccurrences(doc.statements).filter((o) => o.from === op.id || o.to === op.id);
        removeEdgeOccurrences(doc, groupEdges);
        doc.reparse();
        const g2 = doc.groupStmt(op.id)!;
        if (g2.endLine === g2.line) doc.splice(g2.line, g2.line, []);
        else {
          const inner = doc.lines.slice(g2.line, g2.endLine - 1);
          const childIndent = g2.body.find((s) => s.kind !== 'comment')?.indent ?? g2.indent + '  ';
          const reindented = inner.map((l) => (l.trim() ? g2.indent + dedent(l, childIndent) : l));
          doc.splice(g2.line, g2.endLine, reindented);
        }
      }
      break;
    }
    case 'set': {
      const value = op.value;
      const existing = doc.statements.find((s) => s.kind === 'directive' && s.name === op.key);
      if (value === null || value === '') {
        if (existing) doc.splice(existing.line, existing.line, []);
        break;
      }
      if (op.key === 'direction' && !['right', 'down', 'left', 'up'].includes(value))
        throw new EditError(`Unknown direction "${value}"${meant(value, ['right', 'down', 'left', 'up'])}`, 'Use one of: right, down, left, up.');
      if (op.key === 'kind' && !isDiagramKind(value))
        throw new EditError(`Unknown diagram kind "${value}"${meant(value, DIAGRAM_KINDS)}`, `Use one of: ${DIAGRAM_KINDS.join(', ')}.`);
      const text = `${op.key} ${op.key === 'title' ? quote(value) : value}`;
      if (existing) doc.splice(existing.line, existing.line, [text + trailingComment(doc.lines[existing.line - 1])]);
      else {
        // directives go at the top: after the other directives, or after leading comments
        let lastDirective = 0;
        let lastComment = 0;
        for (const s of doc.statements) {
          if (s.kind === 'directive') lastDirective = s.line;
          else if (s.kind === 'comment' && !lastDirective) lastComment = s.line;
          else if (s.kind !== 'comment') break;
        }
        // the kind line goes first, before the other directives (after leading comments)
        doc.insertAt((op.key === 'kind' ? lastComment : lastDirective || lastComment) + 1, [text]);
      }
      break;
    }
    case 'move': {
      requireNode(doc, op.id);
      setPositions(doc, { [op.id]: { x: op.x, y: op.y } });
      break;
    }
    case 'unpin': {
      const layout = doc.layoutStmt();
      if (!layout) break;
      if (!op.ids) {
        let end = layout.endLine;
        // also drop a blank line before the block
        let start = layout.line;
        if (start > 1 && !doc.lines[start - 2].trim()) start--;
        doc.splice(start, end, []);
      } else {
        const ids = new Set(op.ids);
        const entries = layout.entries.filter((e) => ids.has(e.id)).sort((a, b) => b.line - a.line);
        for (const e of entries) doc.splice(e.line, e.line, []);
      }
      break;
    }
    default: {
      const o = op as { op: string };
      throw new EditError(`Unknown operation "${o.op}"`, 'Operations: add_node, update_node, remove_node, rename_node, add_edge, update_edge, remove_edge, add_group, update_group, remove_group, set, move, unpin.');
    }
  }
  return trimTrailingBlank(doc.text());
}

function dedent(line: string, indent: string) {
  return line.startsWith(indent) ? line.slice(indent.length) : line.replace(/^[ \t]+/, '');
}

function trimTrailingBlank(t: string) {
  return t.replace(/\n{3,}/g, '\n\n').replace(/\s*$/, '\n');
}

/** Give implicit endpoints of these edges a declaration so they survive the edges' removal. */
function keepEndpoints(doc: Doc, occs: EdgeOccurrence[], except: Set<string>): EdgeOccurrence[] {
  const ids = new Set<string>();
  for (const o of occs) for (const id of [o.from, o.to]) if (!except.has(id) && !doc.nodeStmt(id) && !doc.hasGroup(id)) ids.add(id);
  if (!ids.size) return occs;
  for (const id of ids) ensureDeclared(doc, id);
  const wanted = new Set(occs.map((o) => o.id));
  return edgeOccurrences(doc.statements).filter((o) => wanted.has(o.id));
}

function removeEdgeOccurrences(doc: Doc, occs: EdgeOccurrence[], except: Set<string> = new Set()) {
  occs = keepEndpoints(doc, occs, except);
  const byStmt = new Map<EdgeStmt, Set<string>>();
  for (const o of occs) {
    if (!byStmt.has(o.stmt)) byStmt.set(o.stmt, new Set());
    byStmt.get(o.stmt)!.add(o.id);
  }
  const stmts = [...byStmt.keys()].sort((a, b) => b.line - a.line);
  for (const st of stmts) {
    const drop = byStmt.get(st)!;
    const all = edgeOccurrences(doc.statements).filter((o) => o.stmt === st);
    if (all.every((o) => drop.has(o.id))) doc.splice(st.line, st.line, []);
    else rewriteEdgeStmt(doc, st, (o) => !drop.has(o.id));
  }
}

function removeNodes(doc: Doc, ids: Set<string>) {
  const occs = edgeOccurrences(doc.statements).filter((o) => ids.has(o.from) || ids.has(o.to));
  removeEdgeOccurrences(doc, occs, ids);
  doc.reparse();
  const lines: number[] = [];
  for (const s of walk(doc.statements)) if (s.kind === 'node' && ids.has(s.id)) lines.push(s.line);
  const layout = doc.layoutStmt();
  if (layout) for (const e of layout.entries) if (ids.has(e.id)) lines.push(e.line);
  lines.sort((a, b) => b - a).forEach((l) => doc.splice(l, l, []));
}

function setPositions(doc: Doc, positions: Record<string, Point>) {
  const layout = doc.layoutStmt();
  const fmt = (id: string, p: Point) => `  ${id}: ${Math.round(p.x)}, ${Math.round(p.y)}`;
  if (!layout) {
    const end = doc.endOfContent();
    doc.splice(end + 1, doc.lines.length, []);
    doc.lines.push('', 'layout {', ...Object.entries(positions).map(([id, p]) => fmt(id, p)), '}');
    return;
  }
  const pending = { ...positions };
  const replace: Array<[number, string]> = [];
  for (const e of layout.entries)
    if (pending[e.id]) {
      replace.push([e.line, fmt(e.id, pending[e.id]) + trailingComment(doc.lines[e.line - 1])]);
      delete pending[e.id];
    }
  for (const [line, text] of replace) doc.lines[line - 1] = text;
  const extra = Object.entries(pending).map(([id, p]) => fmt(id, p));
  if (extra.length) {
    if (layout.endLine === layout.line) doc.splice(layout.line, layout.line, ['layout {', ...extra, '}']);
    else doc.insertAt(layout.endLine, extra);
  }
}

/**
 * Set many pinned positions at once (used by the editor after a drag). Ids that aren't nodes (one an agent
 * removed mid-drag, or a group) and non-finite positions are skipped, never thrown on; with nothing left to
 * pin, the source comes back unchanged.
 */
export function setNodePositions(source: string, positions: Record<string, Point>): string {
  const doc = new Doc(source);
  const known: Record<string, Point> = {};
  for (const [id, p] of Object.entries(positions)) if (doc.hasNode(id) && Number.isFinite(p?.x) && Number.isFinite(p?.y)) known[id] = p;
  if (!Object.keys(known).length) return source;
  setPositions(doc, known);
  return trimTrailingBlank(doc.text());
}
