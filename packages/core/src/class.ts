// UML class diagrams (`kind class`): class members (a class node's `{ … }` body, kept as rows), their source form,
// a class box's size and compartments (shared by layout, the renderer and the exporters), and the relationships
// (`[rel: extends]`) edges between classes draw.
import type { ArrowHead, DiagramNode, EdgeStyle, TableRow } from './types.js';
import { textWidth, wrapText } from './measure.js';

// ---------------------------------------------------------------------------
// Relationships
// ---------------------------------------------------------------------------

export const RELS = ['extends', 'implements', 'composes', 'aggregates', 'depends', 'associates'] as const;
export type Rel = (typeof RELS)[number];

const REL_ALIASES: Record<string, Rel> = {
  extends: 'extends',
  extend: 'extends',
  inherits: 'extends',
  inheritance: 'extends',
  generalization: 'extends',
  'is-a': 'extends',
  implements: 'implements',
  implement: 'implements',
  realizes: 'implements',
  realization: 'implements',
  composes: 'composes',
  composition: 'composes',
  contains: 'composes',
  owns: 'composes',
  aggregates: 'aggregates',
  aggregation: 'aggregates',
  has: 'aggregates',
  'has-a': 'aggregates',
  depends: 'depends',
  dependency: 'depends',
  uses: 'depends',
  associates: 'associates',
  association: 'associates',
};

/** A `rel` value read leniently (`inherits` is extends), or undefined. */
export function relOf(v: string | undefined): Rel | undefined {
  return v ? REL_ALIASES[v.trim().toLowerCase()] : undefined;
}

export const REL_HINT =
  'rel is one of extends (child -> parent), implements (class -> interface), composes and aggregates (whole -> part), depends (user -> used) or associates.';

/**
 * The heads and line style of a relationship written `from -> to`: the end that is the parent, interface or used
 * class gets the head; the whole (a composite or aggregate) gets the diamond at the start. `associates` keeps the
 * operator's ends (an open arrow where it points, none for `--`) and its line style.
 */
export function relHeads(rel: Rel, opEnd: ArrowHead, opStart: ArrowHead): { start: ArrowHead; end: ArrowHead; style?: EdgeStyle } {
  const open = (h: ArrowHead): ArrowHead => (h === 'arrow' ? 'open' : h);
  switch (rel) {
    case 'extends':
      return { start: 'none', end: 'triangle', style: 'solid' };
    case 'implements':
      return { start: 'none', end: 'triangle', style: 'dashed' };
    case 'composes':
      return { start: 'diamond', end: open(opEnd) === 'open' ? 'none' : open(opEnd), style: 'solid' };
    case 'aggregates':
      return { start: 'hollow-diamond', end: open(opEnd) === 'open' ? 'none' : open(opEnd), style: 'solid' };
    case 'depends':
      return { start: 'none', end: 'open', style: 'dashed' };
    default:
      // An association keeps the operator's line: `..` stays dotted-dashed.
      return { start: open(opStart), end: open(opEnd) };
  }
}

/** Relationships whose target is drawn above the source (superclass above subclass). */
export const isInheritance = (rel: string | undefined) => rel === 'extends' || rel === 'implements';

// ---------------------------------------------------------------------------
// Stereotypes and declaration keywords
// ---------------------------------------------------------------------------

/** Bare attribute flags of a class node (`Shape [abstract]`) and the stereotype each means. */
export const CLASS_FLAGS = ['abstract', 'interface', 'enum'] as const;

/** A class node's stereotype from its attributes: [interface], [enum], [abstract] or [stereotype: x]. */
export function stereotypeOf(attrs: Record<string, string>): string | undefined {
  const st = attrs.stereotype?.trim().replace(/^<<|>>$|^«|»$/g, '').trim();
  if (st) return st.toLowerCase() === 'enumeration' ? 'enum' : st;
  for (const f of CLASS_FLAGS) if (attrs[f] !== undefined && attrs[f] !== 'false') return f;
  return undefined;
}

/** The text drawn in «…» for a stereotype. */
export const stereotypeText = (s: string) => (s === 'enum' ? 'enumeration' : s);

// ---------------------------------------------------------------------------
// Members in source
// ---------------------------------------------------------------------------

export interface MemberParse {
  row?: Omit<TableRow, 'line'>;
  error?: { message: string; col: number; hint: string };
  warnings: { message: string; col: number; hint: string }[];
}

const MEMBER_HINT =
  'Members look like "+name: type" (a field), "+area(r: number): number" (a method) or "RED" (an enum value); visibility is + - # ~, and static/abstract go before the name. Close the class with "}" on its own line.';

const NAME = /^[A-Za-z_$À-￿][\w$À-￿]*/;

/** Index of the quote closing the one at `open`, or -1. */
function closeQuote(text: string, open: number): number {
  for (let i = open + 1; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '"') return i;
  }
  return -1;
}

/** Index of the bracket closing the one at `open` (`(`, `<`, `[`, `{`), skipping nested ones and quotes; or -1. */
function closeOf(text: string, open: number): number {
  const pairs: Record<string, string> = { '(': ')', '<': '>', '[': ']', '{': '}' };
  const stack: string[] = [];
  let inQ = false;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '\\') i++;
      else if (ch === '"') inQ = false;
      continue;
    }
    if (ch === '"') inQ = true;
    else if (pairs[ch]) stack.push(pairs[ch]);
    else if (ch === stack[stack.length - 1]) {
      stack.pop();
      if (!stack.length) return i;
    }
  }
  return -1;
}

/**
 * One class member: `[+|-|#|~] [static] [abstract] name[(params)][: type] [flags]`, flags being static, abstract
 * and `note: "…"`. Lenient with other notations: `$` / `*` after a member (Mermaid's static / abstract),
 * `{static}` / `{abstract}` (PlantUML), `String name` (type first) and `area() number` (no colon). `col0` is the
 * 1-based column of `text`'s first character.
 */
export function parseMember(text: string, col0: number): MemberParse {
  const warnings: MemberParse['warnings'] = [];
  const fail = (message: string, at: number, hint = MEMBER_HINT): MemberParse => ({ warnings, error: { message, col: col0 + at, hint } });
  let s = text;
  let i = 0;
  const ws = () => {
    while (i < s.length && (s[i] === ' ' || s[i] === '\t')) i++;
  };
  const row: Omit<TableRow, 'line'> = { name: '' };
  if ('+-#~'.includes(s[0])) {
    row.visibility = s[0] as TableRow['visibility'];
    i = 1;
    ws();
  }
  // Keywords before the name.
  for (;;) {
    const m = /^(\{static\}|\{abstract\}|\{classifier\}|static|abstract)(?=[\s{]|$)/.exec(s.slice(i));
    if (!m) break;
    if (/static|classifier/.test(m[1])) row.static = true;
    else row.abstract = true;
    i += m[1].length;
    ws();
  }
  // Trailing flags `[static, note: "x"]`: a `[` after whitespace whose contents aren't an array suffix.
  let flagsText: string | undefined;
  let flagsAt = -1;
  for (let k = i; k < s.length; k++) {
    if (s[k] === '"') {
      const close = closeQuote(s, k);
      if (close < 0) return fail('Unterminated string', k, 'Close the string with a double quote (").');
      k = close;
      continue;
    }
    if (s[k] === '(' || s[k] === '<' || s[k] === '{') {
      const close = closeOf(s, k);
      if (close < 0) return fail(`Unclosed "${s[k]}" in member "${text}"`, k, `Close it with "${{ '(': ')', '<': '>', '{': '}' }[s[k]]}".`);
      k = close;
      continue;
    }
    if (s[k] === '[' && s[k + 1] !== ']' && (k === 0 || /\s/.test(s[k - 1]))) {
      const close = closeOf(s, k);
      if (close < 0) return fail('Unclosed attribute list', k, 'Close the member\'s flags with "]", e.g. +count: int [static].');
      if (s.slice(close + 1).trim()) return fail(`Unexpected "${s.slice(close + 1).trim()}"`, close + 1, 'Flags go last, in one [ ]: +count: int [static, note: "…"].');
      flagsText = s.slice(k + 1, close);
      flagsAt = k + 1;
      s = s.slice(0, k).trimEnd();
      break;
    }
  }
  let name: string;
  if (s[i] === '"') {
    const close = closeQuote(s, i);
    if (close < 0) return fail('Unterminated string', i, 'Close the string with a double quote (").');
    name = s.slice(i + 1, close).replace(/\\(.)/g, '$1');
    i = close + 1;
  } else {
    const m = NAME.exec(s.slice(i));
    if (!m) return fail(`Cannot read member "${text}"`, i);
    name = m[0];
    i += m[0].length;
    // TypeScript's optional field: `opt?: string`.
    if (s[i] === '?' && /^\?\s*:/.test(s.slice(i))) {
      name += '?';
      i++;
    }
    // Generic method type parameters: find<T>(id: T).
    if (s[i] === '<') {
      const close = closeOf(s, i);
      if (close < 0) return fail(`Unclosed "<" in member "${text}"`, i, 'Close the type parameters with ">", e.g. +find<T>(id: string): T.');
      const gen = s.slice(i, close + 1);
      if (s[close + 1] === '(') {
        name += gen;
        i = close + 1;
      } else {
        // `List<int> items` (type first, Java style): read as items: List<int>.
        const rest = s.slice(close + 1).trim();
        const nm = NAME.exec(rest);
        if (nm && rest.slice(nm[0].length).replace(/[$*]$/, '').trim() === '') {
          row.name = nm[0];
          row.type = name + gen;
          applySuffix(rest.slice(nm[0].length).trim(), row);
          return finish(row, flagsText, flagsAt, col0, warnings);
        }
        return fail(`Cannot read member "${text}"`, i);
      }
    }
  }
  row.name = name;
  ws();
  if (s[i] === '(') {
    const close = closeOf(s, i);
    if (close < 0) return fail(`Unclosed "(" in method "${name}"`, i, `Close the parameter list with ")", e.g. +${name}(): void.`);
    row.params = s.slice(i + 1, close).trim();
    i = close + 1;
  }
  // Mermaid's markers: `someMethod()$` static, `someMethod()*` abstract (also after a field name).
  while (s[i] === '$' || s[i] === '*') {
    if (s[i] === '$') row.static = true;
    else row.abstract = true;
    i++;
  }
  ws();
  let rest = s.slice(i).trim();
  if (rest.startsWith(':')) rest = rest.slice(1).trim();
  else if (rest && row.params === undefined) {
    // `String name` (type first): a field whose type is the first word.
    const nm = NAME.exec(rest);
    if (nm && rest.slice(nm[0].length).replace(/[$*]$/, '').trim() === '') {
      row.type = row.name;
      row.name = nm[0];
      applySuffix(rest.slice(nm[0].length).trim(), row);
      return finish(row, flagsText, flagsAt, col0, warnings);
    }
    if (/^=/.test(rest)) {
      // An enum value with a value: `RED = "red"` keeps it as its type column.
      row.type = rest;
      return finish(row, flagsText, flagsAt, col0, warnings);
    }
    return fail(
      `Unexpected "${rest}" in member "${name}"`,
      s.indexOf(rest, i),
      `Write a field as ${row.visibility ?? ''}${name}: type (name, colon, type) and a method as ${row.visibility ?? ''}${name}(params): type; quote a name with other characters ("${name} ${rest}": type).`,
    );
  }
  // A type keeps a trailing `*` (a C++ pointer); Mermaid's markers go after the name or the `)`.
  if (rest) row.type = rest;
  return finish(row, flagsText, flagsAt, col0, warnings);
}

function applySuffix(suffix: string, row: Omit<TableRow, 'line'>) {
  if (suffix === '$') row.static = true;
  if (suffix === '*') row.abstract = true;
}

function finish(row: Omit<TableRow, 'line'>, flagsText: string | undefined, flagsAt: number, col0: number, warnings: MemberParse['warnings']): MemberParse {
  if (flagsText !== undefined) {
    for (const part of splitFlags(flagsText)) {
      const item = part.text.trim();
      if (!item) continue;
      const col = col0 + flagsAt + part.at;
      const kv = /^([A-Za-z][A-Za-z0-9_-]*)\s*[:=]\s*([\s\S]*)$/.exec(item);
      if (kv) {
        const key = kv[1].toLowerCase();
        let value = kv[2].trim();
        if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) value = value.slice(1, -1).replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c));
        if (key === 'note' || key === 'comment') {
          if (value) row.note = value;
        } else warnings.push({ message: `Unknown member attribute "${kv[1]}"`, col, hint: 'Member flags: static, abstract, and note: "…" (e.g. [static, note: "cached"]).' });
        continue;
      }
      const f = item.toLowerCase();
      if (f === 'static') row.static = true;
      else if (f === 'abstract') row.abstract = true;
      else warnings.push({ message: `Unknown member flag "${item}"`, col, hint: 'Member flags: static, abstract, and note: "…". Visibility goes before the name: +public, -private, #protected, ~package.' });
    }
  }
  return { row, warnings };
}

function splitFlags(text: string): { text: string; at: number }[] {
  const out: { text: string; at: number }[] = [];
  let inQ = false;
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i];
    if (i < text.length) {
      if (inQ) {
        if (ch === '\\') i++;
        else if (ch === '"') inQ = false;
        continue;
      }
      if (ch === '"') inQ = true;
      if (ch !== ',') continue;
    }
    out.push({ text: text.slice(start, i), at: start + (text.slice(start, i).length - text.slice(start, i).trimStart().length) });
    start = i + 1;
  }
  return out;
}

/** Whether a row is a class member written in member form (visibility, a method, static or abstract). */
export const isMemberRow = (r: Omit<TableRow, 'line'>) => r.visibility !== undefined || r.params !== undefined || !!r.static || !!r.abstract;

/** The source text of a class member, as the edit operations write it: `+static create(): Repo<T>`. */
export function printMember(row: Omit<TableRow, 'line'>): string {
  const flat = (v: string) => v.replace(/\s*[\r\n]+\s*/g, ' ');
  const name = flat(row.name);
  let s = row.visibility ?? '';
  if (row.static) s += 'static ';
  if (row.abstract) s += 'abstract ';
  s += NAME.exec(name)?.[0] === name || /^[A-Za-z_$][\w$]*<.*>$/.test(name) || (/\?$/.test(name) && NAME.exec(name)?.[0] === name.slice(0, -1) && row.type) ? name : `"${name.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  if (row.params !== undefined) s += `(${flat(row.params)})`;
  if (row.type) s += (row.type.startsWith('=') ? ' ' : ': ') + flat(row.type);
  if (row.note) s += ` [note: "${row.note.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"]`;
  return s;
}

/** A class member as drawn: `+ area(r: number): number`. */
export function memberText(row: Omit<TableRow, 'line'>): { vis: string; name: string; rest: string } {
  const params = row.params !== undefined ? `(${row.params})` : '';
  const type = row.type ? (row.type.startsWith('=') ? ` ${row.type}` : `: ${row.type}`) : '';
  return { vis: row.visibility ?? '', name: row.name + params, rest: type };
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

/** The name compartment: «stereotype» 10.5/400 over the name 13/600, 9 px padding. */
export const CLASS_NAME_SIZE = 13;
export const CLASS_STEREO_SIZE = 10.5;
const CLASS_PAD_Y = 9;
const CLASS_NAME_LINE = 18;
const CLASS_STEREO_LINE = 14;
/** Members: 12/400 on a 19 px line, compartments padded 6 px top and bottom. */
export const MEMBER_SIZE = 12;
export const MEMBER_LINE = 19;
const COMPARTMENT_PAD = 6;
export const CLASS_PAD_X = 12;
/** Room for a visibility symbol before each member. */
export const VIS_W = 13;
const MIN_CLASS_W = 120;
const NOTE_SIZE = 11;
const NOTE_LINE = 14;

export interface MemberGeometry {
  row: TableRow;
  y: number;
  h: number;
  cy: number;
  noteLines: string[];
}

export interface ClassGeometry {
  w: number;
  h: number;
  /** Height of the name compartment. */
  header: number;
  stereotype?: string;
  /** y of each compartment's top divider (fields, then methods; empty ones left out). */
  dividers: number[];
  members: MemberGeometry[];
}

/** Size of a class box and where its compartments and members sit. */
export function classGeometry(n: DiagramNode): ClassGeometry {
  const rows = n.rows ?? [];
  const st = n.stereotype;
  const fields = rows.filter((r) => r.params === undefined);
  const methods = rows.filter((r) => r.params !== undefined);
  const anyVis = rows.some((r) => r.visibility);
  const memberW = (r: TableRow) => {
    const t = memberText(r);
    return (anyVis ? VIS_W : 0) + textWidth(t.name, MEMBER_SIZE) + textWidth(t.rest, MEMBER_SIZE);
  };
  const header = CLASS_PAD_Y * 2 + CLASS_NAME_LINE + (st ? CLASS_STEREO_LINE : 0);
  const titleW = Math.max(textWidth(n.label, CLASS_NAME_SIZE, true) + (n.icon ? 28 : 0), st ? textWidth(`«${stereotypeText(st)}»`, CLASS_STEREO_SIZE) : 0);
  let w = Math.max(MIN_CLASS_W, Math.ceil(Math.max(titleW, ...rows.map(memberW)) + 2 * CLASS_PAD_X));
  const noteMax = Math.max(w - 2 * CLASS_PAD_X, 220);
  const notes = new Map(rows.map((r) => [r, r.note ? wrapText(r.note, NOTE_SIZE, noteMax) : []]));
  w = Math.max(w, Math.ceil(Math.max(0, ...[...notes.values()].flat().map((l) => textWidth(l, NOTE_SIZE))) + 2 * CLASS_PAD_X));
  if (n.width) w = n.width;
  const dividers: number[] = [];
  const members: MemberGeometry[] = [];
  let y = header;
  for (const part of [fields, methods]) {
    if (!part.length) continue;
    dividers.push(y);
    y += COMPARTMENT_PAD;
    for (const row of part) {
      const nl = notes.get(row) ?? [];
      const h = MEMBER_LINE + (nl.length ? nl.length * NOTE_LINE : 0);
      members.push({ row, y, h, cy: y + MEMBER_LINE / 2, noteLines: nl });
      y += h;
    }
    y += COMPARTMENT_PAD;
  }
  const h = n.height ? Math.max(n.height, y) : y;
  return { w, h, header, ...(st ? { stereotype: stereotypeText(st) } : {}), dividers, members };
}

export { NOTE_SIZE as MEMBER_NOTE_SIZE, NOTE_LINE as MEMBER_NOTE_LINE };
