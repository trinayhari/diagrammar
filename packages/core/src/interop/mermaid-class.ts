/**
 * Mermaid `classDiagram` interop: import class diagrams as `kind class` source (classes with their members,
 * annotations as stereotypes, relations as edges with a `rel`, cardinalities as end labels, namespaces as groups,
 * notes as note nodes), and export `kind class` diagrams back.
 *
 * Mermaid's grammar: packages/mermaid/src/diagrams/class/parser/classDiagram.jison. A relation is
 * `A ["cardA"] [leftHead](--|..)[rightHead] ["cardB"] B [: label]`, each head drawn at the class next to it:
 * `A <|-- B` is B extends A, `A *-- B` is A composed of B, `A ..> B` is A depends on B.
 */
import type { ArrowHead, Attrs, Diagram, DiagramNode, Direction, TableRow } from '../types.js';
import type { MermaidExportOptions } from './mermaid.js';
import { SourceBuilder, safely, type ImportResult } from './common.js';

// ---------------------------------------------------------------------------
// Shared preprocessing
// ---------------------------------------------------------------------------

/** Strip front matter (returning its title), `%%{…}%%` directives and `%%` comment lines. */
export function mermaidPreamble(text: string, title?: string): { src: string; title?: string } {
  let src = text.replace(/\r\n?/g, '\n');
  const fm = /^\s*---\n([\s\S]*?)\n---[ \t]*(\n|$)/.exec(src);
  if (fm) {
    const t = /^title:\s*(.+)$/m.exec(fm[1]);
    if (t) title ??= t[1].trim().replace(/^(["'])(.*)\1$/, '$2');
    src = src.slice(fm[0].length);
  }
  src = src.replace(/%%\{[\s\S]*?\}%%/g, '');
  src = src
    .split('\n')
    .map((l) => (/^\s*%%/.test(l) ? '' : l))
    .join('\n');
  return { src, title };
}

export const MERMAID_DIRECTIONS: Record<string, Direction> = { TB: 'down', TD: 'down', BT: 'up', LR: 'right', RL: 'left' };
export const MERMAID_DIR: Record<Direction, string> = { right: 'LR', down: 'TB', left: 'RL', up: 'BT' };

/** Mermaid generics `List~List~int~~` as `List<List<int>>`: a `~` before a word character opens, others close. */
export function fromTilde(s: string): string {
  return balanceTilde(s);
}

function balanceTilde(s: string): string {
  let out = '';
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch !== '~') {
      out += ch;
      continue;
    }
    const next = s[i + 1] ?? '';
    if (/[\w$]/.test(next) && !(depth > 0 && /[\s,)]/.test(s[i - 1] ?? ''))) {
      out += '<';
      depth++;
    } else if (depth > 0) {
      out += '>';
      depth--;
    } else out += '~';
  }
  return out;
}

/** Diagrammar generics `<T>` as Mermaid's `~T~`. */
export const toTilde = (s: string) => s.replace(/[<>]/g, '~');

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

interface MClass {
  id: string;
  label?: string;
  stereotype?: string;
  members: Omit<TableRow, 'line'>[];
  parent: string | null;
}

const NAME_SRC = '`[^`]+`|[\\p{L}\\p{N}_$]+(?:-[\\p{L}\\p{N}_$]+)*(?:~[^\\s]*?~(?=[\\s:"{\\[(]|$))?';
const REL_RE = new RegExp(
  `^(${NAME_SRC})\\s*(?:"([^"]*)"\\s*)?(<\\||\\*|o|<|\\(\\))?(--|\\.\\.)(\\|>|\\*|o|>|\\(\\))?\\s*(?:"([^"]*)"\\s*)?(${NAME_SRC})\\s*(?::\\s*(.*))?$`,
  'u',
);
const CLASS_RE = new RegExp(`^class\\s+(${NAME_SRC})\\s*(?:\\["([^"]*)"\\])?\\s*(?::::\\s*[\\w-]+)?\\s*(\\{.*)?$`, 'u');
const MEMBER_LINE_RE = new RegExp(`^(${NAME_SRC})\\s*:\\s*(.+)$`, 'u');
const ANNOT_RE = /^<<\s*([^>]+?)\s*>>\s*(.*)$/;

/** A Mermaid class name (backticks dropped, generics as `<T>`), split into the bare name and its generic part. */
function splitName(raw: string): { name: string; generic: string } {
  const n = raw.startsWith('`') ? raw.slice(1, -1) : raw;
  const t = n.indexOf('~');
  return t < 0 ? { name: n, generic: '' } : { name: n.slice(0, t), generic: fromTilde(n.slice(t)) };
}

/** The stereotype an annotation means: interface, enum, abstract, or the writer's own. */
function stereotypeFor(annot: string): string {
  const a = annot.trim().toLowerCase();
  if (a === 'enumeration' || a === 'enum') return 'enum';
  if (a === 'interface' || a === 'abstract') return a;
  return annot.trim();
}

/**
 * A Mermaid member line as a class member: `+String owner` (type first), `+deposit(amount) bool` (return type after
 * the parentheses), `someMethod()$` / `field$` (static), `*` (abstract), `List~int~` generics. Also reads
 * `name: type`.
 */
export function mermaidMember(text: string): Omit<TableRow, 'line'> | undefined {
  // Quotes in a member mean nothing to Mermaid; dropped, they can't leave an unterminated string behind.
  let s = text.trim().replace(/"/g, '');
  if (!s) return undefined;
  const row: Omit<TableRow, 'line'> = { name: '' };
  if ('+-#~'.includes(s[0]) && s.length > 1 && s[1] !== '~') {
    row.visibility = s[0] as TableRow['visibility'];
    s = s.slice(1).trim();
  }
  const marker = (m: string) => {
    if (m.includes('$')) row.static = true;
    if (m.includes('*')) row.abstract = true;
  };
  const paren = s.indexOf('(');
  if (paren > 0) {
    // A method: name(params) [markers] [return type] [markers]
    let depth = 0;
    let close = -1;
    for (let i = paren; i < s.length; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')' && --depth === 0) {
        close = i;
        break;
      }
    }
    if (close < 0) close = s.length;
    row.name = fromTilde(s.slice(0, paren).trim());
    row.params = fromTilde(s.slice(paren + 1, close).trim());
    let rest = s.slice(close + 1).trim();
    const lead = /^[$*]+/.exec(rest);
    if (lead) {
      marker(lead[0]);
      rest = rest.slice(lead[0].length).trim();
    }
    const tail = /[$*]+$/.exec(rest);
    if (tail) {
      marker(tail[0]);
      rest = rest.slice(0, -tail[0].length).trim();
    }
    rest = rest.replace(/^:\s*/, '');
    if (rest) row.type = fromTilde(rest);
  } else {
    const tail = /[$*]+$/.exec(s);
    if (tail) {
      marker(tail[0]);
      s = s.slice(0, -tail[0].length).trim();
    }
    const colon = /^([\w$]+)\s*:\s*(.+)$/.exec(s);
    const eq = /^([\w$]+)\s*(=.*)$/.exec(s);
    if (colon) {
      row.name = colon[1];
      row.type = fromTilde(colon[2].trim());
    } else if (eq) {
      row.name = eq[1];
      row.type = eq[2].trim();
    } else {
      const words = s.split(/\s+/);
      row.name = words[words.length - 1];
      if (words.length > 1) row.type = fromTilde(words.slice(0, -1).join(' '));
    }
  }
  if (!row.name) return undefined;
  if (!/^[\p{L}\p{N}_$]+(?:<.*>)?$/u.test(row.name)) row.name = row.name.replace(/[^\p{L}\p{N}_$<>, ]+/gu, '_');
  return row;
}

/**
 * Import a Mermaid `classDiagram` as `kind class` Diagrammar source. Called by importMermaid with front matter and
 * `%%` comments already removed; also accepts raw text. Never throws.
 */
/** More `}` than `{` in a line (outside quotes): it closes a class body. */
function unbalanced(line: string): boolean {
  let d = 0;
  let q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (!q && ch === '{') d++;
    else if (!q && ch === '}') d--;
  }
  return d < 0;
}

export function importMermaidClass(text: string, ctx: { title?: string } = {}): ImportResult {
  return safely('Mermaid', () => importUnsafe(text, ctx));
}

function importUnsafe(text: string, ctx: { title?: string }): ImportResult {
  const warnings: string[] = [];
  const once = new Set<string>();
  const warn = (w: string) => {
    if (!once.has(w)) {
      once.add(w);
      warnings.push(w);
    }
  };
  const pre = mermaidPreamble(text, ctx.title);
  const lines = pre.src.split('\n');
  let li = 0;
  while (li < lines.length && !lines[li].trim()) li++;
  if (!/^\s*classDiagram(-v2)?\b/.test(lines[li] ?? '')) return { source: '', warnings: ['Not a Mermaid class diagram: the text should start with "classDiagram".'] };
  const afterHeader = (lines[li] ?? '').replace(/^\s*classDiagram(-v2)?/, '').trim();
  lines[li] = afterHeader;

  const b = new SourceBuilder();
  b.kind = 'class';
  if (pre.title) b.title = pre.title;
  const classes = new Map<string, MClass>();
  const groups = new Map<string, string>();
  const order: string[] = [];
  const nsStack: string[] = [];

  const classOf = (raw: string, parent: string | null = nsStack[nsStack.length - 1] ?? null): MClass => {
    const { name, generic } = splitName(raw);
    let c = classes.get(name);
    if (!c) {
      c = { id: b.uniqueId(name, 'Class'), members: [], parent };
      if (c.id !== name || generic) c.label = name + generic;
      classes.set(name, c);
      order.push(name);
    } else if (generic && !c.label) c.label = name + generic;
    return c;
  };

  type Rel = { from: string; to: string; op: '->' | '--' | '..'; attrs: Attrs; label?: string };
  const rels: Rel[] = [];
  const notes: { text: string; target?: string }[] = [];

  /** The open class body, if any. */
  let body: MClass | null = null;
  for (let i = li; i < lines.length; i++) {
    let line = lines[i].trim();
    if (!line) continue;
    if (body) {
      if (line === '}') {
        body = null;
        continue;
      }
      // A `}` ends the body only when it closes more than the line opens (`+data: {a: int}` is a member).
      const close = line.endsWith('}') && unbalanced(line) ? line.slice(0, -1).trim() : null;
      if (close !== null) line = close;
      const an = ANNOT_RE.exec(line);
      if (an) body.stereotype = stereotypeFor(an[1]);
      else {
        const m = mermaidMember(line);
        if (m) body.members.push(m);
      }
      if (close !== null) body = null;
      continue;
    }
    if (line === '}') {
      if (nsStack.length) nsStack.pop();
      else warn('Skipped a "}" that closes nothing.');
      continue;
    }
    let m: RegExpExecArray | null;
    if ((m = /^direction\s+(TB|TD|BT|LR|RL)\s*$/i.exec(line))) {
      b.direction = MERMAID_DIRECTIONS[m[1].toUpperCase()];
      continue;
    }
    // `title Text` (not a class named title in a relation: `title <|-- direction`, `title : +x`).
    if ((m = /^title\s+(.+)$/.exec(line)) && !/^\s*:|--|\.\./.test(m[1])) {
      b.title ??= m[1].trim();
      continue;
    }
    if ((m = /^namespace\s+([\w.$-]+)\s*\{?\s*$/.exec(line))) {
      const name = m[1];
      let gid = groups.get(name);
      if (!gid) {
        gid = b.uniqueId(name, 'ns');
        groups.set(name, gid);
        b.group(gid, name, {}, nsStack[nsStack.length - 1] ?? null);
      }
      nsStack.push(gid);
      continue;
    }
    if ((m = CLASS_RE.exec(line))) {
      const c = classOf(m[1]);
      if (m[2]) c.label = m[2];
      const rest = m[3];
      if (rest) {
        const inner = rest.slice(1).trim();
        if (inner.endsWith('}') && unbalanced(inner)) {
          for (const part of inner.slice(0, -1).split(/;|\n/)) {
            const t = part.trim();
            if (!t) continue;
            const an = ANNOT_RE.exec(t);
            if (an) c.stereotype = stereotypeFor(an[1]);
            else {
              const mm = mermaidMember(t);
              if (mm) c.members.push(mm);
            }
          }
        } else {
          body = c;
          if (inner) {
            const mm = mermaidMember(inner);
            if (mm) c.members.push(mm);
          }
        }
      }
      continue;
    }
    if ((m = ANNOT_RE.exec(line))) {
      const target = m[2].trim();
      if (target) classOf(target).stereotype = stereotypeFor(m[1]);
      else warn(`Skipped an annotation outside a class: "${line}".`);
      continue;
    }
    if ((m = /^note\s+for\s+(\S+)\s+"((?:[^"\\]|\\.)*)"\s*$/.exec(line))) {
      notes.push({ text: m[2], target: classOf(m[1]).id });
      continue;
    }
    if ((m = /^note\s+"((?:[^"\\]|\\.)*)"\s*$/.exec(line))) {
      notes.push({ text: m[1] });
      continue;
    }
    if ((m = REL_RE.exec(line))) {
      rels.push(relation(m, classOf, warn));
      continue;
    }
    if ((m = MEMBER_LINE_RE.exec(line))) {
      const c = classOf(m[1]);
      const t = m[2].trim();
      const an = ANNOT_RE.exec(t);
      if (an) c.stereotype = stereotypeFor(an[1]);
      else {
        const mm = mermaidMember(t);
        if (mm) c.members.push(mm);
      }
      continue;
    }
    if (/^(style|classDef|cssClass|click|link|callback)\b/.test(line) || /:::/.test(line)) {
      warn('Skipped Mermaid styling and interaction lines (style, classDef, cssClass, click, link, callback).');
      continue;
    }
    if ((m = new RegExp(`^(${NAME_SRC})$`, 'u').exec(line))) {
      classOf(m[1]);
      continue;
    }
    warn(`Skipped a line Diagrammar couldn't read: "${line.length > 80 ? line.slice(0, 77) + '…' : line}".`);
  }
  if (body) warn(`Class "${body.id}" is never closed with "}".`);

  for (const name of order) {
    const c = classes.get(name)!;
    const attrs: Attrs = {};
    if (c.stereotype) {
      if (c.stereotype === 'interface' || c.stereotype === 'enum' || c.stereotype === 'abstract') attrs[c.stereotype] = 'true';
      else attrs.stereotype = c.stereotype;
    }
    const n = b.node(c.id, c.label, attrs, c.parent);
    if (c.members.length) n.rows = c.members;
  }
  notes.forEach((note, k) => {
    const id = b.uniqueId(note.target ? `${note.target}_note` : `note${k + 1}`, 'note');
    const parent = note.target ? [...classes.values()].find((c) => c.id === note.target)?.parent ?? null : null;
    b.node(id, note.text.replace(/\\n|<br\s*\/?>/gi, '\n'), { shape: 'note' }, parent);
    if (note.target) b.edge(id, note.target, { op: '..', attrs: { style: 'dashed' } });
  });
  for (const r of rels) b.edge(r.from, r.to, { op: r.op, label: r.label, attrs: r.attrs });
  b.omitBareNodes = false;
  return { source: b.toString(), warnings };
}

const LEFT_HEAD: Record<string, ArrowHead> = { '<|': 'triangle', '*': 'diamond', o: 'hollow-diamond', '<': 'open', '()': 'circle' };
const RIGHT_HEAD: Record<string, ArrowHead> = { '|>': 'triangle', '*': 'diamond', o: 'hollow-diamond', '>': 'open', '()': 'circle' };

/** One Mermaid relation as a Diagrammar edge, written child → parent, whole → part, user → used. */
function relation(m: RegExpExecArray, classOf: (raw: string) => MClass, warn: (w: string) => void) {
  const [, rawA, cardA, lh, line, rh, cardB, rawB, label] = m;
  const a = classOf(rawA).id;
  const b = classOf(rawB).id;
  const dashed = line === '..';
  const left = lh ? LEFT_HEAD[lh] : 'none';
  const right = rh ? RIGHT_HEAD[rh] : 'none';
  const lbl = label?.trim() || undefined;
  const make = (from: string, to: string, fromCard: string | undefined, toCard: string | undefined, attrs: Attrs, op: '->' | '--' | '..' = '->') => {
    if (fromCard) attrs.from = fromCard;
    if (toCard) attrs.to = toCard;
    return { from, to, op, attrs, label: lbl };
  };
  // A head at one end only: the relationship it names.
  if ((left === 'none') !== (right === 'none')) {
    const head = left !== 'none' ? left : right;
    // The class at the head, and the other one.
    const [atHead, other, headCard, otherCard] = left !== 'none' ? [a, b, cardA, cardB] : [b, a, cardB, cardA];
    switch (head) {
      case 'triangle':
        return make(other, atHead, otherCard, headCard, { rel: dashed ? 'implements' : 'extends' });
      case 'diamond':
        return make(atHead, other, headCard, otherCard, { rel: 'composes', ...(dashed ? { style: 'dashed' } : {}) });
      case 'hollow-diamond':
        return make(atHead, other, headCard, otherCard, { rel: 'aggregates', ...(dashed ? { style: 'dashed' } : {}) });
      case 'open':
        return make(other, atHead, otherCard, headCard, dashed ? { rel: 'depends' } : {});
      default:
        warn('Drew lollipop interfaces ("()--") as plain associations.');
        return make(other, atHead, otherCard, headCard, {}, '--');
    }
  }
  if (left === 'none') return make(a, b, cardA, cardB, dashed ? { style: 'dashed' } : {}, '--');
  // Heads at both ends: keep them as they are.
  return make(a, b, cardA, cardB, { start: left, arrow: right, ...(dashed ? { style: 'dashed' } : {}) }, '--');
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

const RESERVED = new Set(['class', 'classdiagram', 'namespace', 'note', 'direction', 'click', 'style', 'link', 'callback', 'cssclass', 'classdef', 'end', 'title', 'for']);

/** A member as Mermaid writes it: `+deposit(amount) bool`, `-int id`, `+create()$ Repo~T~`, `RED`. */
export function mermaidMemberText(r: Omit<TableRow, 'line'>): string {
  const vis = r.visibility ?? '';
  const flat = (s: string) => s.replace(/\s*\n\s*/g, ' ');
  const marks = (r.static ? '$' : '') + (r.abstract ? '*' : '');
  if (r.params !== undefined) return `${vis}${toTilde(flat(r.name))}(${toTilde(flat(r.params))})${marks}${r.type ? ' ' + toTilde(flat(r.type)) : ''}`;
  if (r.type?.startsWith('=')) return `${vis}${flat(r.name)} ${flat(r.type)}`;
  return `${vis}${r.type ? toTilde(flat(r.type)) + ' ' : ''}${flat(r.name)}${marks}`;
}

const START_MARK: Partial<Record<ArrowHead, string>> = { triangle: '<|', diamond: '*', 'hollow-diamond': 'o', open: '<', arrow: '<', circle: '()' };
const END_MARK: Partial<Record<ArrowHead, string>> = { triangle: '|>', diamond: '*', 'hollow-diamond': 'o', open: '>', arrow: '>', circle: '()' };

/**
 * Export a class diagram as a Mermaid `classDiagram`: each class node a class with its members, stereotype and
 * generics; each edge a relation whose markers are its heads (`--|>` extends, `..|>` implements, `*--` composes,
 * `o--` aggregates, `..>` depends, `-->` associates), its end labels the cardinalities; groups as namespaces
 * (flattened, as Mermaid's can't nest); note nodes as notes.
 */
export function exportMermaidClass(diagram: Diagram, opts: MermaidExportOptions = {}): string {
  void opts;
  const out: string[] = [];
  if (diagram.title) out.push('---', `title: ${JSON.stringify(diagram.title)}`, '---');
  out.push('classDiagram');
  if (diagram.direction !== 'down') out.push(`  direction ${MERMAID_DIR[diagram.direction]}`);
  const ids = new Map<string, string>();
  const used = new Set<string>();
  const isNote = (n: DiagramNode) => n.shape === 'note';
  for (const n of diagram.nodes) {
    if (isNote(n)) continue;
    let base = n.id.replace(/[^\w$]/g, '_');
    if (RESERVED.has(base.toLowerCase())) base += '_';
    let m = base;
    for (let i = 2; used.has(m.toLowerCase()); i++) m = `${base}_${i}`;
    used.add(m.toLowerCase());
    ids.set(n.id, m);
  }
  const classLines = (n: DiagramNode, indent: string): string[] => {
    const id = ids.get(n.id)!;
    let head = `${indent}class ${id}`;
    const generic = /^([\w$]+)(<.*>)$/.exec(n.label);
    if (generic && generic[1] === n.id && id === n.id) head += toTilde(generic[2]);
    else if (n.label && n.label !== id) head += `["${n.label.replace(/"/g, "'").replace(/\s*\n\s*/g, ' ')}"]`;
    const st = n.stereotype;
    if (!st && !n.rows?.length) return [head];
    const lines = [head + ' {'];
    if (st) lines.push(`${indent}  <<${st === 'enum' ? 'enumeration' : st}>>`);
    for (const r of n.rows ?? []) lines.push(`${indent}  ${mermaidMemberText(r)}`);
    lines.push(`${indent}}`);
    return lines;
  };
  // Namespaces: each class goes in its outermost group.
  const top = (id: string | null): string | null => {
    let g = id;
    while (g) {
      const p = diagram.groups.find((x) => x.id === g)?.parent ?? null;
      if (!p) return g;
      g = p;
    }
    return null;
  };
  const byNs = new Map<string | null, DiagramNode[]>();
  for (const n of diagram.nodes) {
    if (isNote(n)) continue;
    const ns = top(n.parent);
    byNs.set(ns, [...(byNs.get(ns) ?? []), n]);
  }
  for (const n of byNs.get(null) ?? []) out.push(...classLines(n, '  '));
  for (const g of diagram.groups) {
    const members = byNs.get(g.id);
    if (!members?.length) continue;
    const name = /^[\w$.-]+$/.test(g.label) ? g.label : g.id.replace(/[^\w$]/g, '_');
    out.push(`  namespace ${name} {`);
    for (const n of members) out.push(...classLines(n, '    '));
    out.push('  }');
  }
  const q = (s: string) => `"${s.replace(/"/g, "'").replace(/\s*\n\s*/g, ' ')}"`;
  const noteIds = new Set(diagram.nodes.filter(isNote).map((n) => n.id));
  for (const e of diagram.edges) {
    if (noteIds.has(e.from) || noteIds.has(e.to)) continue;
    const a = ids.get(e.from);
    const b = ids.get(e.to);
    if (!a || !b) continue; // an edge to a group
    const line = e.style === 'solid' ? '--' : '..';
    let s = `  ${a}`;
    if (e.fromLabel) s += ` ${q(e.fromLabel)}`;
    s += ` ${START_MARK[e.arrowStart] ?? ''}${line}${END_MARK[e.arrowEnd] ?? ''}`;
    if (e.toLabel) s += ` ${q(e.toLabel)}`;
    s += ` ${b}`;
    if (e.label) s += ` : ${e.label.replace(/\s*\n\s*/g, ' ')}`;
    out.push(s);
  }
  for (const n of diagram.nodes) {
    if (!isNote(n)) continue;
    const text = n.label.replace(/"/g, "'").replace(/\n/g, '\\n');
    const targets = diagram.edges.flatMap((e) => (e.from === n.id ? [e.to] : e.to === n.id ? [e.from] : [])).filter((t) => ids.has(t));
    if (targets.length) for (const t of targets) out.push(`  note for ${ids.get(t)} "${text}"`);
    else out.push(`  note "${text}"`);
  }
  return out.join('\n') + '\n';
}
