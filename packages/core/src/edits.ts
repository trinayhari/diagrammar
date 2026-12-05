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
import type { Attrs, Diagnostic, DiagramEdge, DiagramNode, Point, TableRow } from './types.js';
import { isRowRefName, printBodyRow, splitInlineRows } from './table.js';
import { CLASS_FLAGS, parseMember, printMember } from './class.js';
import { STATE_FLAGS, START, isPseudoId } from './state.js';
import { closest } from './suggest.js';
import { DIAGRAM_KINDS, isDiagramKind } from './diagramKinds.js';
import { SEQ_EDGE_FLAGS } from './sequence/model.js';
import {
  applySequenceEdit,
  hasPlace,
  isSequenceOp,
  placeLine,
  removeParticipantLines,
  renameParticipantEdits,
  SEQUENCE_OPS,
  type Place,
  type SequenceEditOp,
} from './sequence/edits.js';

/** ` — did you mean "x"?` for a misspelled id, or ''. */
export function meant(id: string, known: string[]): string {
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

export function quote(s: string) {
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

/** Attribute words written without a value (`[interface]`, `[choice]`): printed bare when set to "true". */
const BARE_FLAGS = new Set<string>([...SEQ_EDGE_FLAGS, ...CLASS_FLAGS, ...STATE_FLAGS]);

export function printAttrs(attrs: Attrs): string {
  const entries = Object.entries(attrs).filter(([, v]) => v !== undefined && v !== '');
  if (!entries.length) return '';
  // Flags print alone: a sequence message's [activate], a class's [interface], a state's [choice].
  return '[' + entries.map(([k, v]) => (v === 'true' && BARE_FLAGS.has(k) ? k : `${k}: ${/[,\]"\n]|^\s|\s$/.test(v) || TRAILING_COMMENT.test(v) ? quote(v) : v}`)).join(', ') + ']';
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

/** A node's declaration line; a table's keeps its body's opening brace, or its whole one-line body. */
function printNodeLine(st: NodeStmt, id: string, label: string | undefined, attrs: Attrs, rows: Omit<TableRow, 'line'>[] | undefined = st.rows, kind = 'graph'): string {
  const head = printNode(id, label, attrs);
  if (!st.rows) return head;
  if (st.endLine !== st.line) return head + ' {';
  return rows && rows.length ? `${head} { ${rows.map((r) => printBodyRow(r, kind)).join('; ')} }` : `${head} {}`;
}

/** Last line of a node's declaration: its body's closing brace for a table. */
const stmtEnd = (st: NodeStmt) => st.endLine ?? st.line;

function printGroupOpen(id: string, label: string | undefined, attrs: Attrs) {
  let s = `group ${id}`;
  if (label !== undefined && label !== id) s += ' ' + quote(label);
  const a = printAttrs(attrs);
  if (a) s += ' ' + a;
  return s + ' {';
}

/** The trailing comment of a source line ("  # note", with the space before it), or ''. */
export function trailingComment(line: string): string {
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
  | ({ op: 'add_edge'; from: string; to: string; label?: string; arrow?: ArrowOp; attrs?: Attrs; group?: string | null } & Place)
  | { op: 'update_edge'; id: string; label?: string | null; arrow?: ArrowOp; attrs?: AttrPatch }
  | { op: 'remove_edge'; id: string }
  | { op: 'add_group'; id: string; label?: string; parent?: string | null; attrs?: Attrs; members?: string[] }
  | { op: 'update_group'; id: string; label?: string; attrs?: AttrPatch; parent?: string | null }
  | { op: 'remove_group'; id: string; keepMembers?: boolean }
  | { op: 'set'; key: 'kind' | 'title' | 'direction' | 'theme' | 'spacing' | 'autonumber' | 'mirror'; value: string | null }
  | ({ op: 'add_row'; table: string; name: string; after?: string } & RowFields)
  | ({ op: 'update_row'; table: string; name: string; newName?: string } & RowPatch)
  | { op: 'remove_row'; table: string; name: string }
  | { op: 'move'; id: string; x: number; y: number }
  | { op: 'unpin'; ids?: string[] }
  | SequenceEditOp;

/** A table row's fields in add_row: its type, key flags and note. */
export interface RowFields {
  type?: string;
  pk?: boolean;
  fk?: boolean;
  unique?: boolean;
  nullable?: boolean;
  note?: string;
  /** Class members (kind class): visibility + - # ~, params (set, even "", for a method), static, abstract. */
  visibility?: string;
  params?: string;
  static?: boolean;
  abstract?: boolean;
}

/** update_row's changes: a field left out stays as it is; null clears type or note. */
export interface RowPatch {
  type?: string | null;
  pk?: boolean;
  fk?: boolean;
  unique?: boolean;
  nullable?: boolean;
  note?: string | null;
  /** Class members: null clears visibility, or params (a method becomes a field). */
  visibility?: string | null;
  params?: string | null;
  static?: boolean;
  abstract?: boolean;
}

const VISIBILITIES = ['+', '-', '#', '~'];

/** `[*]`'s start and final nodes exist only through their transitions: they take no label, id or body. */
function pseudoError(id: string): EditError {
  return new EditError(
    `"${id}" is a state machine's [*] ${/_start$/.test(id) ? 'start' : 'final state'}`,
    'It exists through its [*] transitions: change those with add_edge / update_edge / remove_edge (from or to "[*]"), or remove_node to drop it with its transitions.',
  );
}

/**
 * A class member written back must read as the same member: a type or parameters that would read as a comment,
 * flags, the next member of a one-line body or a closing brace are refused rather than silently changed.
 */
function checkMember(row: Omit<TableRow, 'line'>, kind: string) {
  if (kind !== 'class') return;
  const text = printMember(row);
  // Read as the parser will: after its trailing comment is cut.
  const back = stripTrailingComment('x' + text) === 'x' + text ? parseMember(text, 1).row : undefined;
  const same = back && JSON.stringify({ ...back }) === JSON.stringify({ ...back, ...row });
  if (!same || splitInlineRows(text).length !== 1)
    throw new EditError(
      `The member "${text}" wouldn't read back as written`,
      'A member\'s type and parameters can\'t contain " #", " //", " [", ";" or unbalanced brackets; write the type more simply (e.g. Node* as NodePtr, or leave the comment out).',
    );
}

function checkVisibility(v: string | null | undefined) {
  if (v && !VISIBILITIES.includes(v)) throw new EditError(`Unknown visibility "${v}"`, 'visibility is + (public), - (private), # (protected) or ~ (package).');
}

/**
 * In a class, add_row's name may be a whole member as written (`+area(r: number): number`): read it, with the op's
 * own fields winning.
 */
function memberFromName<T extends { name: string }>(op: T, kind: string): T {
  if (kind !== 'class' || !/[(:]|^[+\-#~]|^(static|abstract)\s/.test(op.name.trim())) return op;
  const res = parseMember(op.name.trim(), 1);
  if (res.error || !res.row) throw new EditError(`Can't read member "${op.name}": ${res.error?.message ?? ''}`, res.error?.hint ?? 'Pass the member\'s name alone, with type, params and visibility as fields.');
  const r = res.row;
  const out: Record<string, unknown> = { ...op, name: r.name };
  for (const k of ['type', 'visibility', 'params', 'static', 'abstract', 'note'] as const) if (r[k] !== undefined && (op as Record<string, unknown>)[k] === undefined) out[k] = r[k];
  return out as T;
}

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

export class Doc {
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
      if (s.kind === 'node') after = stmtEnd(s);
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
      if (s.kind === 'edge' || s.kind === 'directive' || s.kind === 'note' || s.kind === 'activation') after = s.line;
      else if (s.kind === 'node') after = stmtEnd(s);
      else if (s.kind === 'group' || s.kind === 'frame') after = s.endLine;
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

export interface EdgeOccurrence {
  id: string;
  stmt: EdgeStmt;
  seg: number;
  a: string;
  b: string;
  /** The ends as written (`orders.user_id`)... */
  from: string;
  to: string;
  /** ...and the nodes they are (`orders`): a `table.row` end is its table. */
  fromNode: string;
  toNode: string;
}

function occurrences(doc: Doc): EdgeOccurrence[] {
  const byId = new Map<string, DiagramEdge>(doc.res.diagram.edges.map((e) => [e.id, e]));
  return edgeOccurrences(doc.statements).map((o) => {
    const e = byId.get(o.id);
    return e ? { ...o, fromNode: e.from, toNode: e.to } : o;
  });
}

export function edgeOccurrences(statements: Statement[]): EdgeOccurrence[] {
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
          out.push({ id: n === 1 ? key : `${key}#${n}`, stmt: s, seg: i, a, b, from, to, fromNode: from, toNode: to });
        }
    });
  }
  return out;
}

/** Rewrite an edge statement as one line per pair, keeping pairs for which `keep` is true, and transforming them with `map`. */
export function rewriteEdgeStmt(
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

export function patchAttrs(attrs: Attrs, patch: AttrPatch | undefined): Attrs {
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
export function meantEdge(id: string, known: string[]): string {
  const bare = id.replace(/\s+/g, '');
  const [from, to] = bare.split('->');
  for (const c of [bare, to !== undefined ? `${to}->${from}` : '']) if (c && c !== id && known.includes(c)) return ` — did you mean "${c}"?`;
  return meant(bare, known);
}

export function requireNode(doc: Doc, id: string) {
  if (!doc.hasNode(id)) {
    const known = doc.res.diagram.nodes.map((n) => n.id).filter((id) => !isPseudoId(id));
    throw new EditError(`No node "${id}"${meant(id, known)}`, known.length ? `Known nodes: ${known.slice(0, 40).join(', ')}` : 'The diagram has no nodes yet.');
  }
}

function requireGroup(doc: Doc, id: string) {
  if (!doc.hasGroup(id)) {
    const known = doc.res.diagram.groups.map((g) => g.id);
    throw new EditError(`No group "${id}"${meant(id, known)}`, known.length ? `Known groups: ${known.join(', ')}` : 'The diagram has no groups yet.');
  }
}

/** Words a sequence diagram's line can start with: a participant can't have one of these as its id. */
const SEQUENCE_RESERVED = ['alt', 'opt', 'loop', 'par', 'break', 'critical', 'autonumber', 'mirror'];

/** What an edge end can be: an id, or `table.row`. */
const EDGE_END = /^[A-Za-z_][A-Za-z0-9_]*(?:[-.][A-Za-z0-9_]+)*$/;

function requireFreeId(doc: Doc, id: string) {
  if (!isValidId(id))
    throw new EditError(
      `"${id}" is not a valid id`,
      ['group', 'layout', 'kind', 'title', 'direction', 'theme', 'spacing'].includes(id)
        ? `"${id}" is a keyword of the language; pick another id (e.g. ${id}_1 or my_${id}).`
        : 'Ids start with a letter or "_" and contain letters, digits, "_", "-" or "." (e.g. order_db, api-gw).',
    );
  if (doc.hasNode(id) || doc.hasGroup(id)) throw new EditError(`Id "${id}" is already used`, 'Pick another id, or use update_node to change it.');
  // `users.id` already names row id of table users: a node of that id would take over edges written to the row.
  for (let i = id.lastIndexOf('.'); i > 0; i = id.lastIndexOf('.', i - 1)) {
    const t = doc.res.diagram.nodes.find((n) => n.id === id.slice(0, i));
    if (t?.rows?.some((r) => r.name === id.slice(i + 1)))
      throw new EditError(`"${id}" already names row "${id.slice(i + 1)}" of table "${t.id}"`, 'Pick an id that isn\'t table.column of an existing table.');
  }
  if (doc.res.diagram.kind === 'sequence' && SEQUENCE_RESERVED.includes(id))
    throw new EditError(`"${id}" is a sequence diagram keyword, not a usable id`, `Pick another id, e.g. ${id}_svc, and keep "${id}" as the label.`);
  if (doc.res.diagram.sequence?.frames.some((f) => f.id === id))
    throw new EditError(`Id "${id}" is already used by a frame`, 'Pick another id; frames, participants and boxes share ids.');
}

/** Ensure a node has an explicit declaration line; returns it. */
export function ensureDeclared(doc: Doc, id: string): NodeStmt {
  let st = doc.nodeStmt(id);
  if (st) return st;
  const node = doc.res.diagram.nodes.find((n) => n.id === id)!;
  // In a sequence diagram, order is meaning: declare every participant that is only mentioned so far, in their
  // current order, so declaring one doesn't move it ahead of the others.
  if (doc.res.diagram.kind === 'sequence' && !node.parent) {
    const order = doc.res.diagram.sequence?.participants ?? [];
    const implicit = order.filter((p) => {
      const n = doc.res.diagram.nodes.find((x) => x.id === p);
      return n && !n.explicit && !n.parent;
    });
    const lines = implicit.map((p) => (SEQUENCE_RESERVED.includes(p) ? `${p}: ${p}` : p));
    if (lines.length) {
      doc.insertAt(doc.declInsertLine(null), lines);
      doc.reparse();
      st = doc.nodeStmt(id);
      if (st) return st;
    }
  }
  const line = doc.declInsertLine(node.parent);
  // A bare `loop` line would open a frame in a sequence diagram: give such ids their label.
  const bare = doc.res.diagram.kind === 'sequence' && SEQUENCE_RESERVED.includes(id) ? `${id}: ${id}` : id;
  doc.insertAt(line, [doc.indentFor(node.parent) + bare]);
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

const BASE_OPS = ['add_node', 'update_node', 'remove_node', 'rename_node', 'add_edge', 'update_edge', 'remove_edge', 'add_group', 'update_group', 'remove_group', 'add_row', 'update_row', 'remove_row', 'set', 'move', 'unpin'];

/** A `[*]` node (`_start`, `active._end`, as the editor's connect gesture sends it) is written as `[*]` in its scope. */
function fixPseudoEnds(doc: Doc, op: Extract<EditOp, { op: 'add_edge' }>): Extract<EditOp, { op: 'add_edge' }> {
  for (const end of ['from', 'to'] as const) {
    const id = op[end];
    if (!isPseudoId(id) || !doc.hasNode(id)) continue;
    const n = doc.res.diagram.nodes.find((x) => x.id === id)!;
    if ((end === 'from') !== (n.shape === 'start'))
      throw new EditError(
        end === 'from' ? 'A transition can\'t leave a final state' : 'A transition can\'t enter the start',
        '[*] is the start as a source and a final state as a target: [*] -> first_state, last_state -> [*].',
      );
    if (n.parent && op.group && op.group !== n.parent) throw new EditError(`"${id}" belongs to group "${n.parent}"`, `Write the transition in that group: group: "${n.parent}".`);
    op = { ...op, [end]: START, ...(n.parent ? { group: n.parent } : {}) };
  }
  if (op.from === START && op.to === START) throw new EditError('An edge can\'t go from [*] to [*]', '[*] is the start as a source and a final state as a target: [*] -> first_state, last_state -> [*].');
  return op;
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
      if (isPseudoId(op.id)) throw pseudoError(op.id);
      let st = ensureDeclared(doc, op.id);
      const label = op.label !== undefined ? op.label : st.label;
      const attrs = patchAttrs(st.attrs, op.attrs);
      doc.splice(st.line, st.line, [st.indent + printNodeLine(st, op.id, label, attrs, st.rows, doc.res.diagram.kind) + trailingComment(doc.lines[st.line - 1])]);
      if (op.group !== undefined && op.group !== st.scope) {
        if (op.group) requireGroup(doc, op.group);
        doc.reparse();
        st = doc.nodeStmt(op.id)!;
        const block = doc.lines.slice(st.line - 1, stmtEnd(st)).map((l) => dedent(l, st!.indent));
        doc.splice(st.line, stmtEnd(st), []);
        doc.reparse();
        const ind = doc.indentFor(op.group);
        doc.insertAt(doc.declInsertLine(op.group), block.map((l) => (l ? ind + l : l)));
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
      if (isPseudoId(op.id)) throw pseudoError(op.id);
      requireFreeId(doc, op.newId);
      const edits: Array<() => void> = [];
      // A table's `table.row` ends move with it (unless a node has that dotted id itself).
      const table = doc.res.diagram.nodes.find((n) => n.id === op.id)?.rows;
      const ren = (x: string) =>
        x === op.id
          ? op.newId
          : table && x.startsWith(op.id + '.') && !doc.hasNode(x) && !doc.hasGroup(x) && table.some((r) => r.name === x.slice(op.id.length + 1))
            ? op.newId + x.slice(op.id.length)
            : x;
      for (const s of walk(doc.statements)) {
        if (s.kind === 'node' && s.id === op.id) {
          const label = s.label ?? op.id; // keep the visible label
          edits.push(() => doc.splice(s.line, s.line, [s.indent + printNodeLine(s, op.newId, label, s.attrs, s.rows, doc.res.diagram.kind) + trailingComment(doc.lines[s.line - 1])]));
        } else if (s.kind === 'edge' && s.refs.some((r) => r.some((x) => ren(x) !== x))) {
          edits.push(() =>
            doc.splice(s.line, s.line, [s.indent + printEdge(s.refs.map((r) => r.map(ren)), s.ops, s.label, s.attrs) + trailingComment(doc.lines[s.line - 1])]),
          );
        } else if (s.kind === 'layout') {
          for (const e of s.entries)
            if (e.id === op.id) edits.push(() => doc.splice(e.line, e.line, [doc.lines[e.line - 1].replace(op.id, op.newId)]));
        }
      }
      edits.push(...renameParticipantEdits(doc, op.id, op.newId));
      // apply bottom-up so line numbers stay valid (each replaces one line with one)
      edits.reverse().forEach((f) => f());
      // If the node was implicit, its visible label was its id; keep it. Inserted last, so the lines above stay put.
      if (!doc.nodeStmt(op.id)) {
        const node = doc.res.diagram.nodes.find((n) => n.id === op.id)!;
        doc.insertAt(doc.declInsertLine(node.parent), [doc.indentFor(node.parent) + printNode(op.newId, op.id, {})]);
      }
      break;
    }
    case 'add_edge': {
      const e = fixPseudoEnds(doc, op);
      const state = doc.res.diagram.kind === 'state';
      for (const id of [e.from, e.to])
        if (id === START && !state)
          throw new EditError('"[*]" is a state machine\'s start or end', 'Only kind state diagrams have [*]; set the kind with { op: "set", key: "kind", value: "state" }, or connect a node.');
      for (const id of [e.from, e.to])
        if (id !== START && !EDGE_END.test(id))
          throw new EditError(
            `"${id}" can't be an edge end`,
            'Edge ends are node or group ids, or table.column for a row; a column whose name has spaces or other characters can only be reached through its table (e.g. "users").',
          );
      for (const id of [e.from, e.to])
        if (id !== START && !doc.hasNode(id) && !doc.hasGroup(id) && !requireRowRef(doc, id)) {
          const known = [...doc.res.diagram.nodes.map((n) => n.id).filter((id) => !isPseudoId(id)), ...doc.res.diagram.groups.map((g) => g.id)];
          throw new EditError(`No node or group "${id}"${meant(id, known)}`, `Add it first with add_node, or check the id. Known: ${known.slice(0, 40).join(', ')}`);
        }
      const arrow = e.arrow ?? '->';
      const text = printEdge([[e.from], [e.to]], [arrow], e.label, e.attrs ?? {});
      // A place (after/before/index/in) puts a sequence diagram's message where it belongs in the flow.
      if (hasPlace(e)) {
        const at = placeLine(doc, e);
        doc.insertAt(at.line, [at.indent + text]);
      } else if (e.group) {
        // Written inside a group: in a state machine, `[*]` there is that composite state's own start or end.
        requireGroup(doc, e.group);
        const g = doc.groupStmt(e.group)!;
        if (g.endLine === g.line) doc.splice(g.line, g.line, [g.indent + printGroupOpen(g.id, g.label, g.attrs), doc.indentFor(e.group) + text, g.indent + '}']);
        else doc.insertAt(g.endLine, [doc.indentFor(e.group) + text]);
      } else doc.insertAt(doc.edgeInsertLine(), [text]);
      break;
    }
    case 'update_edge':
    case 'remove_edge': {
      const occ = occurrences(doc).find((o) => o.id === op.id);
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
        memberLines.push(...doc.lines.slice(st.line - 1, stmtEnd(st)).map((l) => dedent(l, st.indent)));
        doc.splice(st.line, stmtEnd(st), []);
        doc.reparse();
      }
      const ind = doc.indentFor(parent);
  const block = [ind + printGroupOpen(op.id, op.label, op.attrs ?? {}), ...memberLines.map((l) => (l ? ind + '  ' + l : l)), ind + '}'];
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
        const groupEdges = occurrences(doc).filter((o) => o.fromNode === op.id || o.toNode === op.id);
        removeEdgeOccurrences(doc, groupEdges, ids);
        doc.reparse();
        removeNodes(doc, ids);
        doc.reparse();
        const g2 = doc.groupStmt(op.id)!;
        doc.splice(g2.line, g2.endLine, []);
      } else {
        // A composite state's own `[*]` transitions belong to it: kept, they would become the machine's start and end.
        const pseudo = (id: string) => isPseudoId(id) && doc.res.diagram.nodes.find((n) => n.id === id)?.parent === op.id;
        const groupEdges = occurrences(doc).filter((o) => o.fromNode === op.id || o.toNode === op.id || pseudo(o.fromNode) || pseudo(o.toNode));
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
      if (op.key === 'direction' && doc.res.diagram.kind === 'sequence')
        throw new EditError("A sequence diagram's direction is fixed", 'Participants go left to right and time runs down; there is nothing to set.');
      if (op.key === 'direction' && !['right', 'down', 'left', 'up'].includes(value))
        throw new EditError(`Unknown direction "${value}"${meant(value, ['right', 'down', 'left', 'up'])}`, 'Use one of: right, down, left, up.');
      if (op.key === 'kind' && !isDiagramKind(value))
        throw new EditError(`Unknown diagram kind "${value}"${meant(value, DIAGRAM_KINDS)}`, `Use one of: ${DIAGRAM_KINDS.join(', ')}.`);
      if (op.key === 'autonumber' || op.key === 'mirror') {
        if (doc.res.diagram.kind !== 'sequence') throw new EditError(`${op.key} applies to sequence diagrams`, 'Set the kind first: {"op": "set", "key": "kind", "value": "sequence"}.');
        if (op.key === 'autonumber' && !/^(on|off|\d+)$/.test(value)) throw new EditError(`Invalid autonumber "${value}"`, 'Use "on" (from 1), a start number such as "10", or null to turn numbering off.');
        if (op.key === 'mirror' && !/^(on|off|auto)$/.test(value)) throw new EditError(`Invalid mirror "${value}"`, 'Use "on", "off" or "auto".');
      }
      const text = op.key === 'autonumber' && value === 'on' ? 'autonumber' : `${op.key} ${op.key === 'title' ? quote(value) : value}`;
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
      if (doc.res.diagram.kind === 'sequence')
        throw new EditError("A sequence diagram's participants aren't placed by position", 'Reorder them with {"op": "reorder_node", "id": "…", "before": "…"}; move a message with move_edge.');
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
    case 'add_row':
    case 'update_row':
    case 'remove_row':
      editRow(doc, op);
      break;
    default: {
      if (isSequenceOp(op)) {
        applySequenceEdit(doc, op);
        break;
      }
      const o = op as { op: string };
      throw new EditError(
        `Unknown operation "${o.op}"${meant(o.op, [...BASE_OPS, ...SEQUENCE_OPS])}`,
        `Operations: ${BASE_OPS.join(', ')}; in sequence diagrams also ${SEQUENCE_OPS.join(', ')}.`,
      );
    }
  }
  return trimTrailingBlank(doc.text());
}

export function dedent(line: string, indent: string) {
  return line.startsWith(indent) ? line.slice(indent.length) : line.replace(/^[ \t]+/, '');
}

function trimTrailingBlank(t: string) {
  return t.replace(/\n{3,}/g, '\n\n').replace(/\s*$/, '\n');
}

/** Give implicit endpoints of these edges a declaration so they survive the edges' removal. */
function keepEndpoints(doc: Doc, occs: EdgeOccurrence[], except: Set<string>): EdgeOccurrence[] {
  const ids = new Set<string>();
  // A state machine's `[*]` ends (`_start`, `running._end`) exist only through their edges.
  for (const o of occs) for (const id of [o.fromNode, o.toNode]) if (!except.has(id) && !doc.nodeStmt(id) && !doc.hasGroup(id) && !isPseudoId(id)) ids.add(id);
  if (!ids.size) return occs;
  for (const id of ids) ensureDeclared(doc, id);
  const wanted = new Set(occs.map((o) => o.id));
  return occurrences(doc).filter((o) => wanted.has(o.id));
}

export function removeEdgeOccurrences(doc: Doc, occs: EdgeOccurrence[], except: Set<string> = new Set()) {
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
  const occs = occurrences(doc).filter((o) => ids.has(o.fromNode) || ids.has(o.toNode));
  removeEdgeOccurrences(doc, occs, ids);
  doc.reparse();
  removeParticipantLines(doc, ids);
  doc.reparse();
  const lines: number[] = [];
  for (const s of walk(doc.statements)) if (s.kind === 'node' && ids.has(s.id)) for (let l = s.line; l <= stmtEnd(s); l++) lines.push(l);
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

// ---------------------------------------------------------------------------
// Table rows
// ---------------------------------------------------------------------------

/**
 * Whether an edge end `table.row` names a row of a table (true), or isn't a row reference at all (false). Throws
 * when it names a table but not one of its rows.
 */
function requireRowRef(doc: Doc, ref: string): boolean {
  for (let i = ref.lastIndexOf('.'); i > 0; i = ref.lastIndexOf('.', i - 1)) {
    const t = doc.res.diagram.nodes.find((n) => n.id === ref.slice(0, i));
    if (!t?.rows) continue;
    const row = ref.slice(i + 1);
    if (t.rows.some((r) => r.name === row)) return true;
    const names = t.rows.map((r) => r.name);
    throw new EditError(
      `Table "${t.id}" has no row "${row}"${meant(row, names)}`,
      names.length ? `Its rows: ${names.slice(0, 40).join(', ')}. Add one with add_row, or connect the table itself ("${t.id}").` : `It has no rows yet: add one with add_row, or connect the table itself ("${t.id}").`,
    );
  }
  return false;
}

function requireTable(doc: Doc, id: string): DiagramNode {
  requireNode(doc, id);
  const n = doc.res.diagram.nodes.find((x) => x.id === id)!;
  if (!n.rows && n.shape !== 'table')
    throw new EditError(`"${id}" is not a table`, `Rows belong to tables: give it a body with add_row (it becomes a table), or pick a table. Tables: ${tableIds(doc) || 'none yet'}.`);
  return n;
}

const tableIds = (doc: Doc) =>
  doc.res.diagram.nodes
    .filter((n) => n.rows)
    .map((n) => n.id)
    .slice(0, 40)
    .join(', ');

function requireRow(doc: Doc, table: DiagramNode, name: string): TableRow {
  const row = table.rows?.find((r) => r.name === name);
  if (!row) {
    const names = (table.rows ?? []).map((r) => r.name);
    throw new EditError(`Table "${table.id}" has no row "${name}"${meant(name, names)}`, names.length ? `Its rows: ${names.join(', ')}.` : 'It has no rows yet; add one with add_row.');
  }
  return row;
}

function checkRowName(name: string, kind = 'graph') {
  // A state's activity line is free text: quotes are fine there.
  if (!name || !name.trim() || (kind === 'state' ? /\n/ : /[\n"]/).test(name))
    throw new EditError(`"${name}" is not a valid row name`, 'Row names are column names such as user_id or "first name" (no double quotes or line breaks).');
}

type RowOp = Extract<EditOp, { op: 'add_row' | 'update_row' | 'remove_row' }>;

function editRow(doc: Doc, op: RowOp) {
  const kind = doc.res.diagram.kind;
  if (op.op === 'add_row') op = memberFromName(op, kind);
  // update_row's newName may be a whole member too (an inline rename on the canvas): `+h(y: int): int`.
  if (op.op === 'update_row' && op.newName !== undefined) {
    const m = memberFromName({ ...op, name: op.newName, newName: undefined }, kind);
    if (m.name !== op.newName) op = { ...m, name: op.name, newName: m.name };
  }
  if (isPseudoId(op.table)) throw pseudoError(op.table);
  if (op.op !== 'remove_row') checkVisibility(op.visibility);
  if (op.op === 'add_row') {
    requireNode(doc, op.table);
    // A table referenced only by edges, or declared without a body, gets one.
    ensureDeclared(doc, op.table);
  }
  const table = op.op === 'add_row' ? doc.res.diagram.nodes.find((x) => x.id === op.table)! : requireTable(doc, op.table);
  const st = doc.nodeStmt(op.table)!;
  const rows = st.rows ?? [];
  let next: Omit<TableRow, 'line'>[] = rows.map(({ indent: _i, line: _l, ...r }) => r);
  if (op.op === 'add_row') {
    checkRowName(op.name, kind);
    if (rows.some((r) => r.name === op.name)) throw new EditError(`Table "${op.table}" already has a row "${op.name}"`, 'Use update_row to change it, or pick another name.');
    if (op.after !== undefined) requireRow(doc, table, op.after);
    const row: Omit<TableRow, 'line'> = { name: op.name };
    if (op.type) row.type = op.type;
    if (op.pk) row.pk = true;
    if (op.fk) row.fk = true;
    if (op.unique) row.unique = true;
    if (op.nullable) row.nullable = true;
    if (op.note) row.note = op.note;
    if (op.visibility) row.visibility = op.visibility as TableRow['visibility'];
    if (op.params !== undefined && op.params !== null) row.params = op.params;
    if (op.static) row.static = true;
    if (op.abstract) row.abstract = true;
    checkMember(row, kind);
    const at = op.after !== undefined ? rows.findIndex((r) => r.name === op.after) + 1 : rows.length;
    if (!st.rows || st.endLine === st.line) {
      next.splice(at, 0, row);
      const ind = st.indent;
      const comment = trailingComment(doc.lines[st.line - 1]);
      const label = st.label;
      // A one-line body stays on one line while it's short; otherwise the body goes onto lines of its own.
      const oneLine = st.indent + printNodeLine({ ...st, rows: st.rows ?? [], endLine: st.line }, st.id, label, st.attrs, next, kind);
      if (st.rows && oneLine.length <= 100) doc.splice(st.line, st.line, [oneLine + comment]);
      else {
        const rowIndent = ind + '  ';
        doc.splice(st.line, st.line, [ind + printNode(st.id, label, st.attrs) + ' {' + comment, ...next.map((r) => rowIndent + printBodyRow(r, kind)), ind + '}']);
      }
      return;
    }
    const rowIndent = rows[0]?.indent ?? st.indent + '  ';
    // Right after the row it follows (a comment above the next row stays with that row); else before the "}".
    const line = op.after !== undefined ? rows[at - 1].line + 1 : stmtEnd(st);
    doc.insertAt(line, [rowIndent + printBodyRow(row, kind)]);
    return;
  }
  const row = requireRow(doc, table, op.name);
  const stmtRow = rows.find((r) => r.name === op.name)!;
  const i = rows.indexOf(stmtRow);
  // Edges at this row, by their ends as written.
  const ref = `${op.table}.${op.name}`;
  const atRow = occurrences(doc).filter((o) => {
    const e = doc.res.diagram.edges.find((x) => x.id === o.id);
    return e && ((e.from === op.table && e.fromRow === op.name) || (e.to === op.table && e.toRow === op.name));
  });
  if (op.op === 'remove_row') {
    next.splice(i, 1);
    if (atRow.length) {
      removeEdgeOccurrences(doc, atRow);
      doc.reparse();
    }
    const st2 = doc.nodeStmt(op.table)!;
    if (st2.endLine === st2.line) doc.splice(st2.line, st2.line, [st2.indent + printNodeLine(st2, st2.id, st2.label, st2.attrs, next, kind) + trailingComment(doc.lines[st2.line - 1])]);
    else {
      const r2 = st2.rows!.find((r) => r.name === op.name)!;
      doc.splice(r2.line, r2.line, []);
    }
    return;
  }
  // update_row
  const upd: Omit<TableRow, 'line'> = { ...next[i] };
  if (op.newName !== undefined && op.newName !== op.name) {
    checkRowName(op.newName, kind);
    if (atRow.length && !isRowRefName(op.newName))
      throw new EditError(
        `Row "${op.name}" has edges, and "${op.newName}" can't be written as an edge end (${op.table}.${op.newName})`,
        'Names an edge can reach use letters, digits and "_" (e.g. user_id). Pick such a name, or remove the row\'s edges first.',
      );
    if (rows.some((r) => r.name === op.newName)) throw new EditError(`Table "${op.table}" already has a row "${op.newName}"`, 'Pick another name, or remove that row first.');
    upd.name = op.newName;
  }
  if (op.type !== undefined) {
    if (op.type === null || op.type === '') delete upd.type;
    else upd.type = op.type;
  }
  if (op.note !== undefined) {
    if (op.note === null || op.note === '') delete upd.note;
    else upd.note = op.note;
  }
  if (op.visibility !== undefined) {
    if (!op.visibility) delete upd.visibility;
    else upd.visibility = op.visibility as TableRow['visibility'];
  }
  if (op.params !== undefined) {
    if (op.params === null) delete upd.params;
    else upd.params = op.params;
  }
  for (const k of ['pk', 'fk', 'unique', 'nullable', 'static', 'abstract'] as const) {
    const v = op[k];
    if (v === undefined) continue;
    if (v) upd[k] = true;
    else delete upd[k];
  }
  checkMember(upd, kind);
  next[i] = upd;
  // Bottom-up, so line numbers stay valid.
  const edits: { line: number; run: () => void }[] = [];
  if (st.endLine === st.line)
    edits.push({ line: st.line, run: () => doc.splice(st.line, st.line, [st.indent + printNodeLine(st, st.id, st.label, st.attrs, next, kind) + trailingComment(doc.lines[st.line - 1])]) });
  else edits.push({ line: row.line, run: () => doc.splice(row.line, row.line, [stmtRow.indent + printBodyRow(upd, kind) + trailingComment(doc.lines[row.line - 1])]) });
  if (upd.name !== op.name) {
    // Edges at the row follow the new name.
    const renamed = `${op.table}.${upd.name}`;
    for (const s of new Set(atRow.map((o) => o.stmt)))
      edits.push({
        line: s.line,
        run: () =>
          doc.splice(s.line, s.line, [
            s.indent + printEdge(s.refs.map((r) => r.map((x) => (x === ref ? renamed : x))), s.ops, s.label, s.attrs) + trailingComment(doc.lines[s.line - 1]),
          ]),
      });
  }
  edits.sort((a, b) => b.line - a.line).forEach((x) => x.run());
}
