/**
 * Kind sequence: edit operations for what only sequence diagrams have, where order matters: putting a message
 * at a place in the flow, moving it, reordering participants, and adding, changing and removing frames, sections
 * and notes. Like every edit they rewrite only the lines they touch, keeping comments and formatting.
 */
import {
  Doc,
  EditError,
  dedent,
  edgeOccurrences,
  ensureDeclared,
  meant,
  meantEdge,
  patchAttrs,
  printAttrs,
  printEdge,
  printLabel,
  quote,
  removeEdgeOccurrences,
  requireNode,
  rewriteEdgeStmt,
  trailingComment,
  type AttrPatch,
} from '../edits.js';
import { BRANCH_WORD, walk, type FrameStmt, type NoteStmt, type Statement } from '../parser.js';
import type { Attrs, FrameOp, NotePosition } from '../types.js';
import { FRAME_OPS } from './model.js';

/**
 * Where a new or moved line goes: right `after` or `before` a message, frame or note (by id), `before` the message
 * at `index` (0-based, in line order; past the end appends), or at the end of frame `in` (its last section, or
 * section `section`, 0-based). None of them: at the end of the diagram.
 */
export interface Place {
  after?: string;
  before?: string;
  index?: number;
  in?: string;
  section?: number;
}

export type SequenceEditOp =
  | ({ op: 'move_edge'; id: string } & Place)
  | { op: 'reorder_node'; id: string; before?: string; after?: string }
  | ({ op: 'add_frame'; frame: FrameOp; label?: string; id?: string; around?: string[]; attrs?: Attrs } & Place)
  | { op: 'update_frame'; id: string; frame?: FrameOp; label?: string | null; attrs?: AttrPatch }
  | { op: 'remove_frame'; id: string; keepMessages?: boolean }
  | { op: 'add_branch'; frame: string; label?: string; before?: string }
  | { op: 'remove_branch'; frame: string; section: number }
  | ({ op: 'add_note'; position?: NotePosition; participants: string[] | string; text: string; attrs?: Attrs } & Place)
  | { op: 'update_note'; id: string; text?: string; position?: NotePosition; participants?: string[] | string; attrs?: AttrPatch }
  | { op: 'remove_note'; id: string };

export const SEQUENCE_OPS = ['move_edge', 'reorder_node', 'add_frame', 'update_frame', 'remove_frame', 'add_branch', 'remove_branch', 'add_note', 'update_note', 'remove_note'];

export function isSequenceOp(op: { op: string }): op is SequenceEditOp {
  return SEQUENCE_OPS.includes(op.op);
}

/** Whether an op names a place (add_edge's after/before/index/in). */
export function hasPlace(p: Place): boolean {
  return p.after !== undefined || p.before !== undefined || p.index !== undefined || p.in !== undefined;
}

const NOTE_POSITIONS: NotePosition[] = ['over', 'left of', 'right of'];

function requireSequence(doc: Doc, op: string) {
  if (doc.res.diagram.kind !== 'sequence')
    throw new EditError(`${op} works on sequence diagrams`, 'Set the kind first: {"op": "set", "key": "kind", "value": "sequence"}.');
}

interface Anchor {
  what: 'message' | 'frame' | 'note';
  stmt: Statement;
  line: number;
  endLine: number;
  indent: string;
}

/** The frame statement with a model id. */
function frameStmt(doc: Doc, id: string): FrameStmt | undefined {
  const f = doc.res.diagram.sequence?.frames.find((x) => x.id === id);
  if (!f) return undefined;
  for (const s of walk(doc.statements)) if (s.kind === 'frame' && s.line === f.line) return s;
}

function noteStmts(doc: Doc): NoteStmt[] {
  const out: NoteStmt[] = [];
  for (const s of walk(doc.statements)) if (s.kind === 'note') out.push(s);
  return out;
}

function noteStmt(doc: Doc, id: string): NoteStmt | undefined {
  const m = /^note(\d+)$/.exec(id);
  return m ? noteStmts(doc)[Number(m[1]) - 1] : undefined;
}

function knownAnchors(doc: Doc): string[] {
  const seq = doc.res.diagram.sequence;
  return [...doc.res.diagram.edges.map((e) => e.id), ...(seq?.frames.map((f) => f.id) ?? []), ...noteStmts(doc).map((_, i) => `note${i + 1}`)];
}

function anchor(doc: Doc, id: string, role: string): Anchor {
  const occ = edgeOccurrences(doc.statements).find((o) => o.id === id);
  if (occ) return { what: 'message', stmt: occ.stmt, line: occ.stmt.line, endLine: occ.stmt.line, indent: occ.stmt.indent };
  const f = frameStmt(doc, id);
  if (f) return { what: 'frame', stmt: f, line: f.line, endLine: f.endLine, indent: f.indent };
  const n = noteStmt(doc, id);
  if (n) return { what: 'note', stmt: n, line: n.line, endLine: n.line, indent: n.indent };
  const known = knownAnchors(doc);
  throw new EditError(
    `No message, frame or note "${id}" (${role})${meantEdge(id, known)}`,
    known.length ? `Use a message id ("from->to", "#2" for repeats), a frame id or a note id: ${known.slice(0, 40).join(', ')}` : 'The diagram has no messages yet; leave the place out to add at the end.',
  );
}

function requireFrame(doc: Doc, id: string): FrameStmt {
  const f = frameStmt(doc, id);
  if (!f) {
    const known = doc.res.diagram.sequence?.frames.map((x) => x.id) ?? [];
    throw new EditError(`No frame "${id}"${meant(id, known)}`, known.length ? `Frames: ${known.join(', ')} (an unnamed frame's id is its operator and a count: alt1, loop1).` : 'The diagram has no frames yet; add one with add_frame.');
  }
  return f;
}

function requireNote(doc: Doc, id: string): NoteStmt {
  const n = noteStmt(doc, id);
  if (!n) {
    const count = noteStmts(doc).length;
    throw new EditError(`No note "${id}"`, count ? `Notes are note1…note${count}, in line order.` : 'The diagram has no notes yet; add one with add_note.');
  }
  return n;
}

/** Indent of a frame's members. */
function bodyIndent(f: FrameStmt): string {
  const child = f.body.find((s) => s.kind !== 'comment' && s.kind !== 'branch');
  return child ? child.indent : f.indent + '  ';
}

/** The line after the last top-level statement (and the frames, notes and messages inside it), for appending. */
function endLine(doc: Doc): number {
  let after = 0;
  for (const s of doc.statements) {
    if (s.kind === 'group' || s.kind === 'frame') after = s.endLine;
    else if (s.kind !== 'layout' && s.kind !== 'comment') after = s.line;
  }
  if (after) return after + 1;
  const layout = doc.layoutStmt();
  return layout ? layout.line : doc.endOfContent() + 1;
}

/** Resolve a Place to the 1-based line to insert before, and the indent to use. */
export function placeLine(doc: Doc, p: Place): { line: number; indent: string } {
  const given = (['after', 'before', 'index', 'in'] as const).filter((k) => p[k] !== undefined);
  if (given.length > 1) throw new EditError(`Give one of after, before, index or in, not ${given.join(' and ')}`, 'after/before name a message, frame or note; index counts messages from 0; in names a frame.');
  if (p.after !== undefined) {
    const a = anchor(doc, p.after, 'after');
    return { line: a.endLine + 1, indent: a.indent };
  }
  if (p.before !== undefined) {
    const a = anchor(doc, p.before, 'before');
    return { line: a.line, indent: a.indent };
  }
  if (p.index !== undefined) {
    if (!Number.isInteger(p.index) || p.index < 0) throw new EditError(`Invalid index ${p.index}`, 'index is the position among the messages, from 0 (0 puts it first).');
    const occ = edgeOccurrences(doc.statements);
    if (p.index < occ.length) return { line: occ[p.index].stmt.line, indent: occ[p.index].stmt.indent };
    return { line: endLine(doc), indent: '' };
  }
  if (p.in !== undefined) {
    const f = requireFrame(doc, p.in);
    const branches = f.body.filter((s) => s.kind === 'branch');
    const sections = branches.length + 1;
    const k = p.section ?? sections - 1;
    if (!Number.isInteger(k) || k < 0 || k >= sections)
      throw new EditError(`Frame "${p.in}" has ${sections} section${sections > 1 ? 's' : ''}`, `section counts from 0 (the first); leave it out for the last.`);
    return { line: k < branches.length ? branches[k].line : f.endLine, indent: bodyIndent(f) };
  }
  return { line: endLine(doc), indent: '' };
}

function printNote(position: NotePosition, targets: string[], text: string, attrs: Attrs): string {
  const a = printAttrs(attrs);
  return `note ${position} ${targets.join(', ')}: ${printLabel(text)}${a ? ' ' + a : ''}`;
}

function printFrameOpen(op: FrameOp, id: string | undefined, label: string | undefined, attrs: Attrs): string {
  const a = printAttrs(attrs);
  return `${op}${id ? ' ' + id : ''}${label ? ' ' + quote(label) : id ? ' ""' : ''}${a ? ' ' + a : ''} {`;
}

function printBranch(word: string, label: string | undefined): string {
  return `} ${word}${label ? ' ' + quote(label) : ''} {`;
}

function participantsOf(v: string[] | string): string[] {
  return (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean);
}

function checkPosition(position: string) {
  if (!NOTE_POSITIONS.includes(position as NotePosition))
    throw new EditError(`Unknown note position "${position}"${meant(position, NOTE_POSITIONS)}`, 'Use "over" (one or more participants), "left of" or "right of" (one).');
}

function checkFrameOp(op: string) {
  if (!FRAME_OPS.includes(op as FrameOp)) throw new EditError(`Unknown frame "${op}"${meant(op, FRAME_OPS)}`, `Use one of: ${FRAME_OPS.join(', ')}.`);
}

/** Insert lines at a place; returns nothing (the doc is changed). */
function insertAtPlace(doc: Doc, p: Place, lines: string[]) {
  const { line, indent } = placeLine(doc, p);
  doc.insertAt(line, lines.map((l) => (l ? indent + l : l)));
}

export function applySequenceEdit(doc: Doc, op: SequenceEditOp): void {
  requireSequence(doc, op.op);
  switch (op.op) {
    case 'move_edge': {
      const all = edgeOccurrences(doc.statements);
      const occ = all.find((o) => o.id === op.id);
      if (!occ) {
        const ids = all.map((o) => o.id);
        throw new EditError(`No message "${op.id}"${meantEdge(op.id, ids)}`, ids.length ? `Message ids: ${ids.slice(0, 40).join(', ')}` : 'The diagram has no messages.');
      }
      if (!hasPlace(op)) throw new EditError('move_edge needs a place', 'Give after or before (a message, frame or note id), index (0-based position among the messages) or in (a frame id).');
      if (op.after === op.id || op.before === op.id) return;
      // index is where the message ends up: counted among the other messages.
      let place: Place = op;
      if (op.index !== undefined) {
        if (!Number.isInteger(op.index) || op.index < 0) throw new EditError(`Invalid index ${op.index}`, 'index is the position the message moves to, from 0 (0 puts it first).');
        const rest = all.filter((o) => o !== occ);
        const now = all.indexOf(occ);
        if (op.index === now) return;
        // Beside the message it ends up next to, in that message's frame: above the one after it when moving up,
        // below the one before it when moving down.
        place = op.index < now ? { before: rest[op.index].id } : op.index < rest.length ? { after: rest[op.index - 1].id } : {};
      }
      const { line, indent } = placeLine(doc, place);
      const stmt = occ.stmt;
      const siblings = all.filter((o) => o.stmt === stmt);
      const raw = doc.lines[stmt.line - 1];
      if (siblings.length === 1) {
        const text = indent + dedent(raw, stmt.indent);
        doc.insertAt(line, [text]);
        doc.splice(stmt.line >= line ? stmt.line + 1 : stmt.line, stmt.line >= line ? stmt.line + 1 : stmt.line, []);
        return;
      }
      // One pair of a line like `a -> b -> c`: split it out.
      const text = indent + printEdge([[occ.a], [occ.b]], [stmt.ops[occ.seg]], stmt.label, stmt.attrs);
      doc.insertAt(line, [text]);
      const shifted = stmt.line >= line ? stmt.line + 1 : stmt.line;
      doc.reparse();
      let st2: typeof stmt | undefined;
      for (const s of walk(doc.statements)) if (s.kind === 'edge' && s.line === shifted) st2 = s;
      if (st2) rewriteEdgeStmt(doc, st2, (o) => !(o.seg === occ.seg && o.a === occ.a && o.b === occ.b));
      return;
    }
    case 'reorder_node': {
      const d = doc.res.diagram;
      const isGroup = (id: string) => d.groups.some((g) => g.id === id);
      let target = op.before ?? op.after;
      if (target === undefined || (op.before !== undefined && op.after !== undefined))
        throw new EditError('reorder_node needs one of before or after', 'Name the participant (or box) to put it before or after: {"op": "reorder_node", "id": "db", "after": "api"}.');
      if (target === op.id) return;
      for (const id of [op.id, target]) if (!isGroup(id)) requireNode(doc, id);
      // Reordering never changes boxes: beside a participant in a box it isn't in, it goes beside that whole box.
      const parentOf = (id: string) => (isGroup(id) ? d.groups.find((g) => g.id === id)!.parent : d.nodes.find((n) => n.id === id)!.parent);
      const level = parentOf(op.id);
      if (parentOf(target) !== level) {
        let unit: string | null = target;
        while (unit && parentOf(unit) !== level) unit = parentOf(unit);
        if (unit === op.id) throw new EditError(`"${target}" is inside "${op.id}"`, 'Reorder the box as a whole relative to a participant outside it.');
        if (!unit)
          throw new EditError(
            `"${op.id}" is ${level ? `in box "${level}"` : 'outside the boxes'} and "${target}" isn't`,
            `reorder_node keeps boxes as they are: name a participant ${level ? `in "${level}"` : 'or box outside the boxes'}, or change its box first with {"op": "update_node", "id": "${op.id}", "group": ${level ? 'null' : '"<box id>"'}}.`,
          );
        target = unit;
      }
      if (!isGroup(op.id)) ensureDeclared(doc, op.id);
      if (!isGroup(target)) ensureDeclared(doc, target);
      doc.reparse();
      const span = (id: string) => {
        if (isGroup(id)) {
          const g = doc.groupStmt(id)!;
          return { line: g.line, end: g.endLine, indent: g.indent };
        }
        const n = doc.nodeStmt(id)!;
        return { line: n.line, end: n.line, indent: n.indent };
      };
      const moving = span(op.id);
      const dest = span(target);
      if (dest.line >= moving.line && dest.end <= moving.end)
        throw new EditError(`"${target}" is inside "${op.id}"`, 'Reorder the box as a whole relative to a participant outside it.');
      const block = doc.lines.slice(moving.line - 1, moving.end).map((l) => (l.trim() ? dest.indent + dedent(l, moving.indent) : l));
      const at = op.before !== undefined ? dest.line : dest.end + 1;
      if (moving.line === at || moving.end + 1 === at) return;
      doc.insertAt(at, block);
      const n = moving.end - moving.line + 1;
      const from = moving.line >= at ? moving.line + n : moving.line;
      doc.splice(from, from + n - 1, []);
      return;
    }
    case 'add_frame': {
      checkFrameOp(op.frame);
      if (op.id !== undefined) {
        const used = new Set([...doc.res.diagram.nodes.map((n) => n.id), ...doc.res.diagram.groups.map((g) => g.id), ...(doc.res.diagram.sequence?.frames.map((f) => f.id) ?? [])]);
        if (!/^[A-Za-z_][A-Za-z0-9_]*(?:[-.][A-Za-z0-9_]+)*$/.test(op.id)) throw new EditError(`"${op.id}" is not a valid id`, 'Ids start with a letter or "_" and contain letters, digits, "_", "-" or ".".');
        if (used.has(op.id)) throw new EditError(`Id "${op.id}" is already used`, 'Pick another id, or leave it out (frames are then alt1, loop1…).');
      }
      const open = printFrameOpen(op.frame, op.id, op.label, op.attrs ?? {});
      if (op.around && op.around.length) {
        if (hasPlace(op)) throw new EditError('Give around or a place, not both', 'around wraps existing messages where they are; a place adds an empty frame there.');
        const first = anchor(doc, op.around[0], 'around');
        const last = anchor(doc, op.around[op.around.length - 1], 'around');
        const parentOf = (st: Statement): Statement[] | undefined => {
          if (doc.statements.includes(st)) return doc.statements;
          for (const s of walk(doc.statements)) if ((s.kind === 'frame' || s.kind === 'group') && s.body.includes(st)) return s.body;
        };
        const pa = parentOf(first.stmt);
        const pb = parentOf(last.stmt);
        if (!pa || pa !== pb)
          throw new EditError('The first and last item of around are in different frames', 'Wrap items of one frame (or of the top level) at a time; around takes the first and the last message, frame or note to wrap.');
        let [a, b] = [first, last];
        if (b.line < a.line) [a, b] = [b, a];
        // A frame section boundary between them would split a frame: refuse.
        const between = pa.filter((s) => s.line > a.line && s.line < b.line && s.kind === 'branch');
        if (between.length) throw new EditError('around spans two sections of a frame', 'Wrap messages of one section at a time.');
        const inner = doc.lines.slice(a.line - 1, b.endLine).map((l) => (l.trim() ? a.indent + '  ' + dedent(l, a.indent) : l));
        doc.splice(a.line, b.endLine, [a.indent + open, ...inner, a.indent + '}']);
        return;
      }
      insertAtPlace(doc, op, [open, '}']);
      return;
    }
    case 'update_frame': {
      const f = requireFrame(doc, op.id);
      if (op.frame !== undefined) checkFrameOp(op.frame);
      const opName = op.frame ?? f.op;
      const label = op.label === null ? undefined : op.label !== undefined ? op.label : f.label;
      const attrs = patchAttrs(f.attrs, op.attrs);
      doc.splice(f.line, f.line, [f.indent + printFrameOpen(opName, f.id, label, attrs) + trailingComment(doc.lines[f.line - 1])]);
      if (opName !== f.op) {
        const word = BRANCH_WORD[opName];
        const sections = f.body.filter((s) => s.kind === 'branch').length + 1;
        if (!word && sections > 1)
          throw new EditError(`Frame "${op.id}" has ${sections} sections; a ${opName} has one`, `Remove the extra sections first (remove_branch), or use alt, par or critical.`);
        if (!word) break;
        for (const s of f.body)
          if (s.kind === 'branch' && s.word !== word)
            doc.splice(s.line, s.line, [s.indent + printBranch(word, s.label) + trailingComment(doc.lines[s.line - 1])]);
      }
      return;
    }
    case 'remove_frame': {
      let f = requireFrame(doc, op.id);
      if (op.keepMessages === false) {
        const lines = new Set<number>();
        for (const s of walk(f.body)) lines.add(s.line);
        const occs = edgeOccurrences(doc.statements).filter((o) => o.stmt.line > f.line && o.stmt.line < f.endLine);
        removeEdgeOccurrences(doc, occs);
        doc.reparse();
        f = requireFrame(doc, op.id);
        doc.splice(f.line, f.endLine, []);
        return;
      }
      const inner = bodyIndent(f);
      // Comments on the frame's own lines (`alt "ok" {  # why`) stay, on lines of their own.
      const comment = (ln: number) => {
        const c = trailingComment(doc.lines[ln - 1]).trim();
        return c ? [f.indent + c] : [];
      };
      const out: string[] = [...comment(f.line)];
      for (let ln = f.line + 1; ln < f.endLine; ln++) {
        const isBranch = f.body.some((s) => s.kind === 'branch' && s.line === ln);
        if (isBranch) {
          out.push(...comment(ln));
          continue;
        }
        const l = doc.lines[ln - 1];
        out.push(l.trim() ? f.indent + dedent(l, inner) : l);
      }
      out.push(...comment(f.endLine));
      doc.splice(f.line, f.endLine, out);
      return;
    }
    case 'add_branch': {
      const f = requireFrame(doc, op.frame);
      const word = BRANCH_WORD[f.op];
      if (!word) throw new EditError(`A ${f.op} frame has one section`, `Only alt, par and critical frames have more; change it with update_frame {"frame": "alt"} first, or add another frame.`);
      const text = f.indent + printBranch(word, op.label);
      if (op.before === undefined) {
        doc.insertAt(f.endLine, [text]);
        return;
      }
      const a = anchor(doc, op.before, 'before');
      if (!f.body.includes(a.stmt))
        throw new EditError(`"${op.before}" isn't directly inside frame "${op.frame}"`, 'before names the first message (or note, or inner frame) of the new section, inside this frame.');
      doc.insertAt(a.line, [text]);
      return;
    }
    case 'remove_branch': {
      const f = requireFrame(doc, op.frame);
      const branches = f.body.filter((s) => s.kind === 'branch');
      const b = Number.isInteger(op.section) && op.section >= 1 ? branches[op.section - 1] : undefined;
      if (!b)
        throw new EditError(
          `Frame "${op.frame}" has no section ${op.section} to remove`,
          branches.length
            ? `Sections count from 0 (the first, which can't be removed: use remove_frame); give 1…${branches.length}. The section's messages join the one before.`
            : 'The frame has one section; use remove_frame to remove the frame.',
        );
      doc.splice(b.line, b.line, []);
      return;
    }
    case 'add_note': {
      const position = op.position ?? 'over';
      checkPosition(position);
      const targets = participantsOf(op.participants);
      if (!targets.length) throw new EditError('add_note needs participants', 'Example: {"op": "add_note", "participants": ["api", "db"], "text": "one transaction"}.');
      for (const t of targets) requireNode(doc, t);
      if (position !== 'over' && targets.length > 1) throw new EditError(`"${position}" takes one participant`, 'Use position "over" to span several.');
      if (!op.text?.trim()) throw new EditError('The note has no text', 'Give text: {"op": "add_note", "participants": "api", "text": "…"}.');
      insertAtPlace(doc, op, [printNote(position, targets, op.text, op.attrs ?? {})]);
      return;
    }
    case 'update_note': {
      const n = requireNote(doc, op.id);
      const position = op.position ?? n.position;
      checkPosition(position);
      const targets = op.participants !== undefined ? participantsOf(op.participants) : n.targets;
      if (op.participants !== undefined) for (const t of targets) requireNode(doc, t);
      if (position !== 'over' && targets.length > 1) throw new EditError(`"${position}" takes one participant`, 'Use position "over" to span several.');
      const text = op.text ?? n.text;
      doc.splice(n.line, n.line, [n.indent + printNote(position, targets, text, patchAttrs(n.attrs, op.attrs)) + trailingComment(doc.lines[n.line - 1])]);
      return;
    }
    case 'remove_note': {
      const n = requireNote(doc, op.id);
      doc.splice(n.line, n.line, []);
      return;
    }
  }
}

/** remove_node: notes and activation lines that name removed participants go too (a note keeps its other ones). */
export function removeParticipantLines(doc: Doc, ids: Set<string>) {
  const edits: Array<[number, string | null]> = [];
  for (const s of walk(doc.statements)) {
    if (s.kind === 'activation' && ids.has(s.target)) edits.push([s.line, null]);
    else if (s.kind === 'note' && s.targets.some((t) => ids.has(t))) {
      const left = s.targets.filter((t) => !ids.has(t));
      const position = left.length > 1 ? 'over' : s.position;
      edits.push([s.line, left.length ? s.indent + printNote(position, left, s.text, s.attrs) + trailingComment(doc.lines[s.line - 1]) : null]);
    }
  }
  edits.sort((a, b) => b[0] - a[0]).forEach(([line, text]) => doc.splice(line, line, text === null ? [] : [text]));
}

/** rename_node: the lines (notes, activations) that name a participant outside nodes and edges. */
export function renameParticipantEdits(doc: Doc, from: string, to: string): Array<() => void> {
  const out: Array<() => void> = [];
  for (const s of walk(doc.statements)) {
    if (s.kind === 'activation' && s.target === from)
      out.push(() => doc.splice(s.line, s.line, [`${s.indent}${s.on ? 'activate' : 'deactivate'} ${to}${trailingComment(doc.lines[s.line - 1])}`]));
    else if (s.kind === 'note' && s.targets.includes(from))
      out.push(() =>
        doc.splice(s.line, s.line, [s.indent + printNote(s.position, s.targets.map((t) => (t === from ? to : t)), s.text, s.attrs) + trailingComment(doc.lines[s.line - 1])]),
      );
  }
  return out;
}
