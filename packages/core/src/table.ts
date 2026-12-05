// Tables: nodes with a `{ … }` body of rows (database tables in `kind er`, usable in any kind). Their size and row
// positions (shared by layout, which puts an edge port on each row, the renderer and the exporters), and the
// crow's-foot cardinalities their relationships are drawn with.
import type { ArrowHead, DiagramNode, TableRow } from './types.js';
import { textWidth, wrapText } from './measure.js';
import { printMember } from './class.js';
import { printActivity } from './state.js';

/** The header band: the table's name at 13/600, an optional 18 px icon before it. */
export const TABLE_HEADER = 36;
export const TABLE_TITLE_SIZE = 13;
export const TABLE_ICON = 20;
export const TABLE_ICON_GAP = 8;
/** A row: name 12.5/500 on the left, type 11.5/400 right-aligned in a column, key badges at the far right. */
export const ROW_HEIGHT = 26;
export const ROW_NAME_SIZE = 12.5;
export const ROW_TYPE_SIZE = 11.5;
/** A row's note: 11/400, 14 px lines under the name. */
export const ROW_NOTE_SIZE = 11;
export const ROW_NOTE_LINE = 14;
export const TABLE_PAD_X = 12;
/** Room between a row's name and its type. */
const NAME_TYPE_GAP = 24;
/** Key badges ("PK", "FK", "UK"): 9/600 text in a 15 px pill, 4 px padding, 3 px apart, 8 px after the type. */
export const BADGE_SIZE = 9;
export const BADGE_H = 15;
const BADGE_PAD = 4;
export const BADGE_GAP = 3;
const BADGE_COL_GAP = 8;
const MIN_TABLE_W = 150;
const NOTE_MAX = 240;

export interface RowGeometry {
  row: TableRow;
  /** Top of the row, from the table's top. */
  y: number;
  h: number;
  /** Middle of the row's main line (name, type, badges): where an edge to this row attaches. */
  cy: number;
  /** The type as drawn: `uuid`, or `timestamptz?` when nullable. */
  type: string;
  badges: { text: string; w: number }[];
  noteLines: string[];
}

export interface TableGeometry {
  w: number;
  h: number;
  rows: RowGeometry[];
  /** x where types end (they're right-aligned here), from the table's left. */
  typeRight: number;
  /** x where the badge column starts. */
  badgeX: number;
}

export function rowBadges(row: TableRow): string[] {
  const out: string[] = [];
  if (row.pk) out.push('PK');
  if (row.fk) out.push('FK');
  if (row.unique && !row.pk) out.push('UK');
  return out;
}

const badgeWidth = (t: string) => Math.ceil(textWidth(t, BADGE_SIZE, true) + 2 * BADGE_PAD);

/** Types are drawn in the mono font, whose glyphs are 0.6 em wide (Geist Mono, SF Mono, Menlo alike). */
export const monoWidth = (t: string, size: number) => [...t].length * 0.6 * size;

/** Size of a table node and where each of its rows sits. Shared by layout, render and the exporters. */
export function tableGeometry(n: DiagramNode): TableGeometry {
  const rows = n.rows ?? [];
  const typeOf = (r: TableRow) => (r.type ?? '') + (r.nullable ? '?' : '');
  const nameW = Math.max(0, ...rows.map((r) => textWidth(r.name, ROW_NAME_SIZE, !!r.pk)));
  const typeW = Math.max(0, ...rows.map((r) => monoWidth(typeOf(r), ROW_TYPE_SIZE)));
  const badges = rows.map((r) => rowBadges(r).map((t) => ({ text: t, w: badgeWidth(t) })));
  const badgeW = Math.max(0, ...badges.map((b) => b.reduce((s, x) => s + x.w, 0) + Math.max(0, b.length - 1) * BADGE_GAP));
  const iconW = n.icon ? TABLE_ICON + TABLE_ICON_GAP : 0;
  const titleW = textWidth(n.label, TABLE_TITLE_SIZE, true) + iconW;
  const content = nameW + (typeW ? NAME_TYPE_GAP + typeW : 0) + (badgeW ? BADGE_COL_GAP + badgeW : 0);
  let w = Math.max(MIN_TABLE_W, Math.ceil(Math.max(content, titleW) + 2 * TABLE_PAD_X));
  const noteMax = Math.max(w - 2 * TABLE_PAD_X, NOTE_MAX);
  const notes = rows.map((r) => (r.note ? wrapText(r.note, ROW_NOTE_SIZE, noteMax) : []));
  const noteW = Math.max(0, ...notes.flat().map((l) => textWidth(l, ROW_NOTE_SIZE)));
  w = Math.max(w, Math.ceil(noteW + 2 * TABLE_PAD_X));
  if (n.width) w = n.width;
  let y = TABLE_HEADER;
  const geo: RowGeometry[] = rows.map((row, i) => {
    const h = ROW_HEIGHT + (notes[i].length ? notes[i].length * ROW_NOTE_LINE - 4 : 0);
    const g = { row, y, h, cy: y + ROW_HEIGHT / 2, type: typeOf(row), badges: badges[i], noteLines: notes[i] };
    y += h;
    return g;
  });
  // A table with rows gets a little room under the last one; a bare table is its header.
  const h = rows.length ? y + 4 : TABLE_HEADER;
  const badgeX = w - TABLE_PAD_X - badgeW;
  return { w, h: n.height ? Math.max(n.height, h) : h, rows: geo, typeRight: badgeW ? badgeX - BADGE_COL_GAP : w - TABLE_PAD_X, badgeX };
}

/** The y (from the table's top) where an edge to this row attaches, or undefined for an unknown row. */
export function rowAnchor(n: DiagramNode, row: string | undefined): number | undefined {
  if (!row || !n.rows) return undefined;
  return tableGeometry(n).rows.find((g) => g.row.name === row)?.cy;
}

// ---------------------------------------------------------------------------
// Cardinality
// ---------------------------------------------------------------------------

export const CROWS_FOOT: ArrowHead[] = ['one', 'zero-or-one', 'many', 'one-or-many', 'zero-or-many'];

export const isCrowsFoot = (h: string): boolean => (CROWS_FOOT as string[]).includes(h);

const CARD_SIDES: Record<string, ArrowHead> = {
  '1': 'one',
  '1..1': 'one',
  one: 'one',
  '0..1': 'zero-or-one',
  '?': 'zero-or-one',
  '1..n': 'one-or-many',
  '1..*': 'one-or-many',
  '1..m': 'one-or-many',
  '+': 'one-or-many',
  '0..n': 'zero-or-many',
  '0..*': 'zero-or-many',
  '0..m': 'zero-or-many',
  n: 'zero-or-many',
  m: 'zero-or-many',
  '*': 'zero-or-many',
  many: 'zero-or-many',
};

const CARD_WORDS: Record<string, [ArrowHead, ArrowHead]> = {
  'many-to-one': ['zero-or-many', 'one'],
  'one-to-many': ['one', 'zero-or-many'],
  'one-to-one': ['one', 'one'],
  'many-to-many': ['zero-or-many', 'zero-or-many'],
};

/**
 * A `card` attribute: `"from:to"` with each side one of 1, 0..1, 1..n, 0..n (also `*`, `n`, `1..*`, `0..*`), or
 * many-to-one, one-to-many, one-to-one, many-to-many. Gives the heads at the edge's start (from) and end (to), or
 * undefined when it can't be read.
 */
export function parseCardinality(v: string): { start: ArrowHead; end: ArrowHead } | undefined {
  const s = v.trim().toLowerCase().replace(/\s+/g, '');
  const word = CARD_WORDS[s];
  if (word) return { start: word[0], end: word[1] };
  const parts = s.split(':');
  if (parts.length !== 2) return undefined;
  const start = CARD_SIDES[parts[0]];
  const end = CARD_SIDES[parts[1]];
  return start && end ? { start, end } : undefined;
}

/** The `card` value for a pair of crow's-foot heads (`"0..n:1"`), or undefined when either isn't one. */
export function printCardinality(start: ArrowHead, end: ArrowHead): string | undefined {
  const side: Partial<Record<ArrowHead, string>> = { one: '1', 'zero-or-one': '0..1', 'one-or-many': '1..n', 'zero-or-many': '0..n', many: '0..n' };
  const a = side[start];
  const b = side[end];
  return a && b ? `${a}:${b}` : undefined;
}

export const CARD_HINT =
  'card is "from:to", each side one of 1, 0..1, 1..n, 0..n (e.g. card: "0..n:1" for many-to-one), or many-to-one, one-to-many, one-to-one, many-to-many.';

// ---------------------------------------------------------------------------
// Rows in source
// ---------------------------------------------------------------------------

export const ROW_FLAGS = ['pk', 'fk', 'unique', 'null'];
const FLAG_ALIASES: Record<string, keyof TableRow | 'notnull'> = {
  pk: 'pk',
  'primary key': 'pk',
  primary: 'pk',
  fk: 'fk',
  'foreign key': 'fk',
  unique: 'unique',
  uk: 'unique',
  uq: 'unique',
  null: 'nullable',
  nullable: 'nullable',
  'not null': 'notnull',
  notnull: 'notnull',
};

/** A line that is an edge (`users.id -> teams.id`), written inside a table by mistake. */
const EDGE_LIKE = /^[A-Za-z_][\w$.-]*\s*(<->|<-|->|<\.\.>|\.\.>|<\.\.|\.\.|<=>|=>|==|--)/;

/** An unquoted row name: what an edge end `table.row` can name (letters, digits, `_`, inner `-`). */
const ROW_NAME = /^[A-Za-z_][A-Za-z0-9_]*(?:-[A-Za-z0-9_]+)*/;

/** Whether an edge can name this row (`table.row`); other names are written quoted and can't be edge ends. */
export const isRowRefName = (name: string): boolean => ROW_NAME.exec(name)?.[0] === name;

export interface RowParse {
  row?: Omit<TableRow, 'line'>;
  error?: { message: string; col: number; hint: string };
  warnings: { message: string; col: number; hint: string }[];
}

/**
 * One row of a table body: `name: type [flags]`, also `name type [flags]` and `name [flags]`; `"quoted name"` for
 * names with spaces. Flags are pk, fk, unique (uk), null (nullable) and `note: "…"`. `col0` is the 1-based column
 * of `text`'s first character, for diagnostics.
 */
export function parseRow(text: string, col0: number): RowParse {
  const warnings: RowParse['warnings'] = [];
  let i = 0;
  const ws = () => {
    while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i++;
  };
  const quoted = (): string | undefined => {
    let out = '';
    const start = i;
    i++;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '\\') {
        out += text[i + 1] ?? '';
        i += 2;
        continue;
      }
      if (ch === '"') {
        i++;
        return out;
      }
      out += ch;
      i++;
    }
    i = start;
    return undefined;
  };
  let name: string;
  if (text[0] === '"') {
    const q = quoted();
    if (q === undefined) return { warnings, error: { message: 'Unterminated string', col: col0, hint: 'Close the string with a double quote (").' } };
    name = q;
  } else {
    const m = ROW_NAME.exec(text);
    if (!m)
      return {
        warnings,
        error: {
          message: `Cannot read row "${text}"`,
          col: col0,
          hint: 'Rows look like "email: text [unique]": a column name, a colon and its type, then flags (pk, fk, unique, null). Quote names with spaces. Close the table with "}" on its own line.',
        },
      };
    name = m[0];
    i = m[0].length;
    if (i < text.length && !/[\s:[]/.test(text[i]) && !EDGE_LIKE.test(text))
      return {
        warnings,
        error: {
          message: `Row name "${text.slice(0, i + 1)}…" has a character a name can't have`,
          col: col0 + i,
          hint: `Quote a column name with other characters, e.g. "${/^\S+/.exec(text.replace(/:.*$/, ''))?.[0] ?? name}": int; an edge can only reach names of letters, digits, "_" and "-".`,
        },
      };
  }
  if (!name.trim()) return { warnings, error: { message: 'Empty row name', col: col0, hint: 'Give the column a name, e.g. id: uuid [pk].' } };
  ws();
  const colonAt = i;
  const hadColon = text[i] === ':';
  if (hadColon) i++;
  ws();
  // The type: quoted, or raw text up to the flags (a "[" that doesn't start "[]", so `text[]` stays a type).
  let type = '';
  const quotedType = text[i] === '"';
  if (quotedType) {
    const q = quoted();
    if (q === undefined) return { warnings, error: { message: 'Unterminated string', col: col0 + i, hint: 'Close the string with a double quote (").' } };
    type = q;
  } else {
    // `text[]` is an array type; `text []` is a type and an empty flag list (an editor closing the bracket).
    const arrayAt = (k: number) => text[k] === '[' && text[k + 1] === ']' && k > 0 && text[k - 1] !== ' ' && text[k - 1] !== '\t';
    while (i < text.length && !(text[i] === '[' && !arrayAt(i))) {
      if (text[i] === '[') {
        type += '[]';
        i += 2;
        continue;
      }
      type += text[i++];
    }
    type = type.trim();
  }
  if (!hadColon && EDGE_LIKE.test(text))
    return {
      warnings,
      error: { message: 'Edges can\'t go inside a table', col: col0, hint: 'Close the table with "}" on its own line, then write the edge after it (e.g. orders.user_id -> users.id).' },
    };
  if (hadColon && !type && text[i] !== '[' && i >= text.length)
    warnings.push({ message: `Row "${name}" has a colon but no type`, col: col0 + colonAt, hint: `Write its type after the colon (${name}: text), or drop the colon.` });
  // `text?` is a nullable text, as the drawing shows it.
  let nullable = false;
  if (!quotedType && /[{}]/.test(type))
    return {
      warnings,
      error: {
        message: `Unexpected "${/[{}]/.exec(type)![0]}" in row "${name}"`,
        col: col0 + text.indexOf(/[{}]/.exec(type)![0], colonAt),
        hint: 'A table\'s "}" goes on its own line (or ends a one-line table once: t { id: int }); quote a type that has braces.',
      },
    };
  if (!quotedType && type.endsWith('?') && type.length > 1) {
    type = type.slice(0, -1).trimEnd();
    nullable = true;
  }
  const row: Omit<TableRow, 'line'> = { name, ...(type ? { type } : {}), ...(nullable ? { nullable: true } : {}) };
  ws();
  if (text[i] === '[') {
    const open = i;
    i++;
    const items: { text: string; col: number }[] = [];
    let cur = '';
    let curCol = i;
    let closed = false;
    let inQ = false;
    while (i < text.length) {
      const ch = text[i];
      if (inQ) {
        if (ch === '\\') {
          cur += ch + (text[i + 1] ?? '');
          i += 2;
          continue;
        }
        if (ch === '"') inQ = false;
        cur += ch;
        i++;
        continue;
      }
      if (ch === '"') {
        inQ = true;
        cur += ch;
        i++;
        continue;
      }
      if (ch === ',' || ch === ']') {
        if (cur.trim()) items.push({ text: cur.trim(), col: curCol });
        cur = '';
        i++;
        curCol = i;
        if (ch === ']') {
          closed = true;
          break;
        }
        continue;
      }
      cur += ch;
      i++;
    }
    if (!closed)
      return { warnings, error: { message: 'Unclosed attribute list', col: col0 + open, hint: 'Close the row\'s flags with "]", e.g. id: uuid [pk].' } };
    for (const it of items) {
      const kv = /^([A-Za-z][A-Za-z0-9_-]*)\s*[:=]\s*([\s\S]*)$/.exec(it.text);
      if (kv) {
        const key = kv[1].toLowerCase();
        let value = kv[2].trim();
        if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) value = value.slice(1, -1).replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c));
        if (key === 'note' || key === 'comment') {
          if (value) row.note = value;
        } else
          warnings.push({
            message: `Unknown row attribute "${kv[1]}"`,
            col: col0 + it.col,
            hint: `Row flags: ${ROW_FLAGS.join(', ')}, and note: "…". Relationships are edges after the table: ${name.includes(' ') ? 'table.column' : `this_table.${name}`} -> other.id.`,
          });
        continue;
      }
      const flag = FLAG_ALIASES[it.text.toLowerCase().replace(/\s+/g, ' ')];
      if (!flag) {
        const known = Object.keys(FLAG_ALIASES);
        const lower = it.text.toLowerCase();
        const guess = known.find((k) => k.startsWith(lower.slice(0, 2)) && Math.abs(k.length - lower.length) <= 2);
        warnings.push({
          message: `Unknown row flag "${it.text}"`,
          col: col0 + it.col,
          hint: guess ? `Did you mean "${guess}"?` : `Row flags: ${ROW_FLAGS.join(', ')}, and note: "…" (e.g. [pk], [fk, null], [unique, note: "login"]).`,
        });
        continue;
      }
      if (flag === 'notnull') continue;
      (row as Record<string, unknown>)[flag] = true;
    }
    ws();
  }
  if (i < text.length)
    return {
      warnings,
      error: {
        message: `Unexpected "${text.slice(i)}"`,
        col: col0 + i,
        hint: 'Flags go last, in one [ ]: email: text [unique, null]. Quote a type with "[" in it.',
      },
    };
  return { row, warnings };
}

/**
 * The source text of a node's body row in a diagram of this kind: a class member in kind class, an activity line in
 * kind state, a table row otherwise.
 */
export function printBodyRow(row: Omit<TableRow, 'line'>, kind: string): string {
  return kind === 'class' ? printMember(row) : kind === 'state' ? printActivity(row) : printRow(row);
}

/** The source text of a row, as the edit operations write it. */
export function printRow(row: Omit<TableRow, 'line'>): string {
  // A row is one line of source: line breaks in a name or type become spaces.
  const flat = (v: string) => v.replace(/\s*[\r\n]+\s*/g, ' ');
  const q = (v: string) => `"${flat(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const rowName = flat(row.name);
  let s = isRowRefName(rowName) ? rowName : q(rowName);
  // Quote a type that would read as something else: a comment, flags, a `;` (the next row of a one-line body),
  // braces, a trailing `?` (nullable).
  if (row.type) s += ': ' + (/^\s|\s$|["#;{}]|\/\/|\[(?!\])|\?$|[\r\n]/.test(row.type) ? q(row.type) : row.type);
  const flags: string[] = [];
  if (row.pk) flags.push('pk');
  if (row.fk) flags.push('fk');
  if (row.unique) flags.push('unique');
  if (row.nullable) flags.push('null');
  if (row.note) flags.push(`note: "${row.note.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`);
  if (flags.length) s += ` [${flags.join(', ')}]`;
  return s;
}

/**
 * Split a one-line table body (`id: uuid [pk]; name: text`) into its rows, at semicolons outside quotes and
 * brackets. Returns each row's text and its offset in `body`.
 */
export function splitInlineRows(body: string): { text: string; at: number }[] {
  const out: { text: string; at: number }[] = [];
  let depth = 0;
  let inQ = false;
  let start = 0;
  for (let i = 0; i <= body.length; i++) {
    const ch = body[i];
    if (i < body.length) {
      if (inQ) {
        if (ch === '\\') i++;
        else if (ch === '"') inQ = false;
        continue;
      }
      if (ch === '"') inQ = true;
      else if (ch === '[' || ch === '(' || ch === '{') depth++;
      else if (ch === ']' || ch === ')' || ch === '}') depth = Math.max(0, depth - 1);
      if (ch !== ';' || depth) continue;
    }
    const raw = body.slice(start, i);
    const lead = raw.length - raw.trimStart().length;
    if (raw.trim()) out.push({ text: raw.trim(), at: start + lead });
    start = i + 1;
  }
  return out;
}
