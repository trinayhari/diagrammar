/**
 * SQL DDL import: CREATE TABLE statements (Postgres, MySQL, SQLite) become `kind er` tables, foreign keys become
 * row-to-row edges (`child.fk_col -> parent.pk_col`). A folder of migrations is applied in file-name order, so
 * ALTER TABLE (add/drop/rename columns, add/drop constraints), DROP TABLE, RENAME and COMMENT ON shape the result.
 * Indexes (other than single-column unique ones), views, functions, triggers and data statements are skipped.
 */
import { printAttrs, printEdge, printLabel } from '../edits.js';
import { printRow } from '../table.js';
import type { Direction, TableRow } from '../types.js';
import { SourceBuilder, quoteAlways, safely, type ImportResult, type SourceFile } from './common.js';

export interface SqlImportOptions {
  title?: string;
  direction?: Direction;
}

// ---------------------------------------------------------------------------
// Lexing
// ---------------------------------------------------------------------------

type TokKind = 'word' | 'qid' | 'str' | 'num' | 'punct';
interface Tok {
  k: TokKind;
  /** The text: a word as written, a quoted identifier or string without its quotes, punctuation itself. */
  v: string;
  /** Upper-cased word (only for k === 'word'). */
  u?: string;
  /** The word starts its line. */
  ls?: boolean;
}

const isWordStart = (c: string) => /[A-Za-z_\u0080-\uffff]/.test(c);
const isWordChar = (c: string) => /[A-Za-z0-9_$\u0080-\uffff]/.test(c);

/** Tokens of a SQL text, with comments dropped and statement ends as ';' tokens (honoring MySQL's DELIMITER). */
function lex(src: string): Tok[] {
  const out: Tok[] = [];
  const s = src.replace(/^\ufeff/, '');
  const n = s.length;
  let i = 0;
  let delimiter = ';';
  let lineStart = true;
  while (i < n) {
    const c = s[i];
    if (c === '\n') {
      lineStart = true;
      i++;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v') {
      i++;
      continue;
    }
    // MySQL client's DELIMITER: a line of its own, not ended by the delimiter.
    const delim = lineStart && (c === 'D' || c === 'd') ? /^delimiter[ \t]+([^\sA-Za-z0-9_,()'"`]\S*)[ \t]*(?:\r?\n|$)/i.exec(s.slice(i, i + 40)) : null;
    if (delim) {
      const eol = s.indexOf('\n', i);
      delimiter = delim[1];
      out.push({ k: 'punct', v: ';' });
      i = eol < 0 ? n : eol;
      continue;
    }
    const atLineStart = lineStart;
    lineStart = false;
    // SQL Server's batch separator: GO on a line of its own.
    if (atLineStart && /^go[ \t]*(?:\r?\n|$)/i.test(s.slice(i, i + 6))) {
      out.push({ k: 'punct', v: ';' });
      i += 2;
      continue;
    }
    if (delimiter !== ';' && s.startsWith(delimiter, i)) {
      out.push({ k: 'punct', v: ';' });
      i += delimiter.length;
      continue;
    }
    // Comments: -- and (MySQL) # to the end of the line, /* */ (nested in Postgres; MySQL's /*! … */ hints too).
    // A # only starts one after a space or at a line's start, so Postgres's #>> and #- operators stay code.
    if ((c === '-' && s[i + 1] === '-') || (c === '#' && (i === 0 || /\s/.test(s[i - 1])) && !/[>\-#]/.test(s[i + 1] ?? ''))) {
      const eol = s.indexOf('\n', i);
      i = eol < 0 ? n : eol;
      continue;
    }
    if (c === '/' && s[i + 1] === '*') {
      let depth = 1;
      i += 2;
      while (i < n && depth) {
        if (s[i] === '/' && s[i + 1] === '*') {
          depth++;
          i += 2;
        } else if (s[i] === '*' && s[i + 1] === '/') {
          depth--;
          i += 2;
        } else i++;
      }
      continue;
    }
    // Strings: '…' with '' (and \' outside Postgres; if that leaves the string open, it's read again without).
    if (c === "'" || ((c === 'E' || c === 'e' || c === 'N' || c === 'n') && s[i + 1] === "'")) {
      const start = c === "'" ? i + 1 : i + 2;
      const read = (backslash: boolean): { v: string; end: number } | undefined => {
        let v = '';
        let j = start;
        while (j < n) {
          const ch = s[j];
          if (backslash && ch === '\\' && j + 1 < n) {
            const e = s[j + 1];
            v += e === 'n' ? '\n' : e === 't' ? '\t' : e;
            j += 2;
            continue;
          }
          if (ch === "'") {
            if (s[j + 1] === "'") {
              v += "'";
              j += 2;
              continue;
            }
            return { v, end: j + 1 };
          }
          v += ch;
          j++;
        }
        return undefined;
      };
      const r = read(true) ?? read(false) ?? { v: s.slice(start), end: n };
      out.push({ k: 'str', v: r.v });
      i = r.end;
      continue;
    }
    // Postgres dollar quoting: $$ … $$, $body$ … $body$.
    if (c === '$') {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(s.slice(i, i + 66));
      if (m) {
        const close = s.indexOf(m[0], i + m[0].length);
        const end = close < 0 ? n : close + m[0].length;
        out.push({ k: 'str', v: s.slice(i + m[0].length, close < 0 ? n : close) });
        i = end;
        continue;
      }
    }
    // Quoted identifiers: "x" (""), `x` (``), [x].
    if (c === '"' || c === '`') {
      let v = '';
      let j = i + 1;
      while (j < n) {
        if (s[j] === c) {
          if (s[j + 1] === c) {
            v += c;
            j += 2;
            continue;
          }
          break;
        }
        v += s[j++];
      }
      out.push({ k: 'qid', v });
      i = Math.min(n, j + 1);
      continue;
    }
    if (c === '[') {
      const close = s.indexOf(']', i);
      const inner = close < 0 ? '' : s.slice(i + 1, close);
      if (close > 0 && /^\s*\d*\s*$/.test(inner)) {
        out.push({ k: 'punct', v: `[${inner.trim()}]` }); // array suffix: text[], int[3]
        i = close + 1;
        continue;
      }
      if (close > 0 && !inner.includes('\n')) {
        out.push({ k: 'qid', v: inner });
        i = close + 1;
        continue;
      }
      out.push({ k: 'punct', v: '[' });
      i++;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(s[i + 1] ?? ''))) {
      let j = i;
      while (j < n && /[0-9.eE]/.test(s[j])) j++;
      out.push({ k: 'num', v: s.slice(i, j) });
      i = j;
      continue;
    }
    if (isWordStart(c)) {
      let j = i + 1;
      while (j < n && isWordChar(s[j])) j++;
      const v = s.slice(i, j);
      out.push({ k: 'word', v, u: v.toUpperCase(), ...(atLineStart ? { ls: true } : {}) });
      i = j;
      continue;
    }
    if (c === ':' && s[i + 1] === ':') {
      out.push({ k: 'punct', v: '::' });
      i += 2;
      continue;
    }
    out.push({ k: 'punct', v: c });
    i++;
  }
  return out;
}

const BLOCK_OBJECTS = new Set(['TRIGGER', 'PROCEDURE', 'FUNCTION', 'EVENT']);

/**
 * Statements: the tokens between ';'. The body of a trigger, procedure or function written with BEGIN … END
 * (SQLite, MySQL without DELIMITER) holds ';' of its own, so those count BEGIN/CASE … END.
 */
const STATEMENT_STARTS = new Set(['CREATE', 'ALTER', 'DROP', 'COMMENT', 'INSERT', 'SET']);

function splitStatements(toks: Tok[]): Tok[][] {
  const out: Tok[][] = [];
  let cur: Tok[] = [];
  let block: boolean | undefined;
  let depth = 0;
  let parens = 0;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.k === 'punct') parens = Math.max(0, parens + (t.v === '(' ? 1 : t.v === ')' ? -1 : 0));
    // A statement whose ';' was left out ends where the next one starts its line (CREATE, ALTER, DROP…).
    if (t.ls && cur.length && !block && !parens && depth <= 0 && t.u && STATEMENT_STARTS.has(t.u)) {
      out.push(cur);
      cur = [];
      block = undefined;
      depth = 0;
    }
    if (t.k === 'punct' && t.v === ';' && depth <= 0) {
      parens = 0;
      if (cur.length) out.push(cur);
      cur = [];
      block = undefined;
      depth = 0;
      continue;
    }
    cur.push(t);
    // The first object word decides: CREATE TABLE events (event text, "end" …) is no block.
    if (block === undefined && cur.length <= 16 && cur[0].u === 'CREATE' && t.u && OBJECT_TYPES.has(t.u)) block = BLOCK_OBJECTS.has(t.u);
    if (block && t.k === 'word') {
      if (t.u === 'BEGIN' || t.u === 'CASE') depth++;
      else if (t.u === 'END') {
        const next = toks[i + 1]?.u;
        if (next === 'IF' || next === 'LOOP' || next === 'WHILE' || next === 'REPEAT') cur.push(toks[++i]);
        else depth--;
      }
    }
  }
  if (cur.length) out.push(cur);
  return out;
}

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

interface Col {
  name: string;
  type?: string;
  pk?: boolean;
  unique?: boolean;
  notNull?: boolean;
  note?: string;
}

interface Table {
  schema?: string;
  name: string;
  cols: Col[];
  note?: string;
  /** Composite UNIQUE constraints (single-column ones mark the column). */
  uniques: string[][];
  /** Whether the table only exists because something referenced it. */
  placeholder?: boolean;
}

interface QName {
  schema?: string;
  name: string;
}

interface Fk {
  name?: string;
  child: Table;
  cols: string[];
  ref: QName;
  /** Set once the referenced table is known. */
  parent?: Table;
  refCols?: string[];
}

const lc = (s: string) => s.toLowerCase();
const DEFAULT_SCHEMAS = new Set(['public', 'dbo', 'main']);
const display = (q: QName) => (q.schema ? `${q.schema}.${q.name}` : q.name);

/** Natural order of file paths: "2_x.sql" before "10_x.sql". */
function naturalCompare(a: string, b: string): number {
  const ax = a.toLowerCase().match(/\d+|\D+/g) ?? [];
  const bx = b.toLowerCase().match(/\d+|\D+/g) ?? [];
  for (let i = 0; i < Math.min(ax.length, bx.length); i++) {
    const x = ax[i];
    const y = bx[i];
    if (x === y) continue;
    const nx = /^\d/.test(x);
    const ny = /^\d/.test(y);
    if (nx && ny) {
      const d = Number(x) - Number(y);
      if (d) return d;
      if (x.length !== y.length) return y.length - x.length;
      continue;
    }
    return x < y ? -1 : 1;
  }
  return ax.length - bx.length;
}

// ---------------------------------------------------------------------------
// Importer
// ---------------------------------------------------------------------------

/**
 * Import SQL DDL (CREATE TABLE …) as a `kind er` diagram. Pass the text, or the files of a migrations folder:
 * `.sql` files are applied in natural file-name order, `*.down.sql` (and `down.sql`, Flyway's `U…__` undo files)
 * are skipped. Never throws: problems come back as warnings.
 */
export function importSql(files: SourceFile[] | string, opts: SqlImportOptions = {}): ImportResult {
  return safely('SQL', () => importSqlUnsafe(files, opts));
}

function importSqlUnsafe(files: SourceFile[] | string, opts: SqlImportOptions): ImportResult {
  const warnings: string[] = [];
  let list: SourceFile[] = typeof files === 'string' ? [{ path: 'schema.sql', content: files }] : [...files];
  if (list.some((f) => /\.sql$/i.test(f.path))) list = list.filter((f) => /\.sql$/i.test(f.path));
  const isDown = (p: string) => /(^|[/\\._-])down\.sql$/i.test(p) || /(^|[/\\])U\d[\w.]*__[^/\\]*\.sql$/.test(p);
  const down = list.filter((f) => isDown(f.path));
  if (down.length) warnings.push(`Skipped ${down.length} down migration${down.length === 1 ? '' : 's'} (${down.slice(0, 3).map((f) => f.path).join(', ')}${down.length > 3 ? ', …' : ''}): only up migrations build the schema.`);
  list = list.filter((f) => !isDown(f.path)).sort((a, b) => naturalCompare(a.path, b.path));
  // One file with both halves (goose's "-- +goose Down", dbmate's "-- migrate:down", sql-migrate's "-- +migrate Down"):
  // only the up half builds the schema.
  const DOWN_MARK = /^[ \t]*--[ \t]*(\+goose[ \t]+down|migrate:down|\+migrate[ \t]+down)\b.*$/im;
  let halves = 0;
  list = list.map((f) => {
    const m = DOWN_MARK.exec(f.content);
    if (!m) return f;
    halves++;
    return { ...f, content: f.content.slice(0, m.index) };
  });
  if (halves) warnings.push(`Skipped the down half of ${halves} migration${halves === 1 ? '' : 's'} (after "-- +goose Down" / "-- migrate:down"): only up migrations build the schema.`);
  const many = list.length > 1;

  const tables: Table[] = [];
  const fks: Fk[] = [];
  const uniqueIndexes = new Map<string, { table: Table; col: string }>();
  const skipped = new Map<string, number>();
  const problems: string[] = [];
  const skip = (what: string) => skipped.set(what, (skipped.get(what) ?? 0) + 1);
  let where = '';
  const problem = (m: string) => problems.push(many && where ? `${where}: ${m}` : m);

  const find = (q: QName): Table | undefined => {
    const cands = tables.filter((t) => lc(t.name) === lc(q.name));
    if (cands.length <= 1) {
      const t = cands[0];
      if (!t || !q.schema || !t.schema || lc(t.schema) === lc(q.schema)) return t;
      return DEFAULT_SCHEMAS.has(lc(q.schema)) && DEFAULT_SCHEMAS.has(lc(t.schema)) ? t : undefined;
    }
    if (q.schema) return cands.find((t) => lc(t.schema ?? '') === lc(q.schema!)) ?? (DEFAULT_SCHEMAS.has(lc(q.schema)) ? cands.find((t) => !t.schema) : undefined);
    return cands.find((t) => !t.schema) ?? cands.find((t) => t.schema && DEFAULT_SCHEMAS.has(lc(t.schema))) ?? cands[0];
  };
  const colOf = (t: Table, name: string) => t.cols.find((c) => lc(c.name) === lc(name));
  const dropFks = (pred: (f: Fk) => boolean) => {
    for (let i = fks.length - 1; i >= 0; i--) if (pred(fks[i])) fks.splice(i, 1);
  };
  const addFk = (fk: Fk) => {
    fk.parent = find(fk.ref);
    fks.push(fk);
  };

  for (const file of list) {
    where = file.path;
    let stmts: Tok[][];
    try {
      stmts = splitStatements(lex(file.content));
    } catch (e) {
      problem(`could not read the SQL (${(e as Error).message})`);
      continue;
    }
    for (const st of stmts) {
      try {
        runStatement(st);
      } catch (e) {
        problem(`could not read "${preview(st)}" (${(e as Error).message}); skipped it`);
      }
    }
  }

  // --- statements ------------------------------------------------------------

  function runStatement(st: Tok[]) {
    const p = new Cursor(st);
    const w0 = p.peekU();
    if (w0 === 'CREATE') return createStatement(p);
    if (w0 === 'ALTER' && p.peekU(1) === 'TABLE') return alterTable(p);
    if (w0 === 'DROP' && p.peekU(1) === 'TABLE') return dropTable(p);
    if (w0 === 'DROP' && p.peekU(1) === 'INDEX') return dropIndex(p);
    if (w0 === 'COMMENT' && p.peekU(1) === 'ON') return commentOn(p);
    if (w0 === 'RENAME' && p.peekU(1) === 'TABLE') return renameTables(p);
    if (!w0 || ['BEGIN', 'COMMIT', 'END', 'ROLLBACK', 'START', 'SAVEPOINT', 'RELEASE'].includes(w0)) return;
    skip(w0 === 'ALTER' || w0 === 'DROP' ? `${w0} ${p.peekU(1) ?? ''}`.trim() : w0);
  }

  function createStatement(p: Cursor) {
    p.next(); // CREATE
    const modifiers = new Set(['OR', 'REPLACE', 'GLOBAL', 'LOCAL', 'TEMPORARY', 'TEMP', 'UNLOGGED', 'VIRTUAL', 'UNIQUE', 'MATERIALIZED', 'RECURSIVE', 'DEFINER', 'ALGORITHM', 'SQL', 'SECURITY', 'CONSTRAINT', 'AGGREGATE', 'TRUSTED', 'PROCEDURAL', 'CLUSTERED', 'NONCLUSTERED']);
    const unique = p.toks.slice(0, 4).some((t) => t.u === 'UNIQUE');
    // The object type: a known one within the first few words (DEFINER=… may come before it), else the first word.
    const at = p.toks.slice(1, 16).findIndex((t) => t.k === 'word' && OBJECT_TYPES.has(t.u!));
    let what: string | undefined;
    if (at >= 0) {
      p.i = at + 2;
      what = p.toks[at + 1].u;
    } else
      while (!p.done()) {
        const t = p.next()!;
        if (t.k === 'word' && !modifiers.has(t.u!)) {
          what = t.u;
          break;
        }
      }
    if (what === 'TABLE') {
      if (p.toks.slice(0, 4).some((t) => t.u === 'VIRTUAL')) return skip('CREATE VIRTUAL TABLE');
      return createTable(p);
    }
    if (what === 'INDEX' && unique) return createUniqueIndex(p);
    skip(`CREATE ${what ?? ''}`.trim());
  }

  function createTable(p: Cursor) {
    const ifNotExists = p.acceptWords('IF', 'NOT', 'EXISTS');
    const q = p.qname();
    if (!q) return problem('a CREATE TABLE without a table name; skipped it');
    const existing = find(q);
    if (existing && !existing.placeholder && ifNotExists) return;
    // CREATE TABLE x LIKE y / AS SELECT / PARTITION OF y
    if (p.peekU() === 'LIKE' || (p.peek()?.v === '(' && p.peekU(1) === 'LIKE')) {
      const paren = p.accept('(');
      p.next();
      const src = p.qname();
      const from = src && find(src);
      if (paren) p.skipBalancedRest();
      const t = declareTable(q, existing);
      if (from) t.cols = from.cols.map((c) => ({ ...c }));
      else problem(`${display(q)} is created LIKE ${src ? display(src) : 'another table'}, which isn't defined before it: it has no columns`);
      return;
    }
    if (p.peek()?.v !== '(') {
      const how = p.peekU() === 'PARTITION' ? 'is a partition of another table' : p.peekU() === 'AS' ? 'is created from a query (AS SELECT)' : 'has no column list';
      if (p.peekU() !== 'PARTITION') declareTable(q, existing);
      problem(`${display(q)} ${how}: ${p.peekU() === 'PARTITION' ? 'left it out' : 'its columns are unknown'}`);
      return;
    }
    const t = declareTable(q, existing);
    if (existing && !existing.placeholder) problem(`${display(q)} is created twice; kept the last definition`);
    const defs = p.parenGroups();
    for (const d of defs) {
      if (!d.length) continue;
      if (isTableConstraint(d)) tableConstraint(t, new Cursor(d));
      else addColumn(t, new Cursor(d), false);
    }
    // Table options: MySQL's COMMENT='…'.
    while (!p.done()) {
      const tk = p.next()!;
      if (tk.u === 'COMMENT') {
        p.accept('=');
        const s = p.peek();
        if (s && (s.k === 'str' || s.k === 'qid')) t.note = p.next()!.v;
      } else if (tk.v === '(') p.skipBalancedFromOpen();
    }
  }

  function declareTable(q: QName, existing: Table | undefined): Table {
    if (existing) {
      // Replace in place (keeps its position); foreign keys from the old definition go.
      dropFks((f) => f.child === existing);
      existing.cols = [];
      existing.uniques = [];
      existing.note = undefined;
      existing.placeholder = false;
      existing.schema = q.schema ?? existing.schema;
      existing.name = q.name;
      return existing;
    }
    const t: Table = { schema: q.schema, name: q.name, cols: [], uniques: [] };
    tables.push(t);
    for (const f of fks) if (!f.parent) f.parent = find(f.ref);
    return t;
  }

  function isTableConstraint(d: Tok[]): boolean {
    const u = d[0].k === 'word' ? d[0].u : undefined;
    if (!u) return false;
    if (['CONSTRAINT', 'PRIMARY', 'FOREIGN', 'CHECK', 'FULLTEXT', 'SPATIAL', 'LIKE'].includes(u)) return true;
    if (u === 'UNIQUE') return d[1]?.v === '(' || d[1]?.k === 'word' || d[1]?.k === 'qid';
    if (u === 'EXCLUDE') return d[1]?.v === '(' || d[1]?.u === 'USING';
    // MySQL's KEY name (cols) / INDEX name (cols); Postgres and SQLite allow columns named key or index.
    if (u === 'KEY' || u === 'INDEX') return d[1]?.v === '(' || ((d[1]?.k === 'word' || d[1]?.k === 'qid') && d[2]?.v === '(' && !TYPE_WORDS.test(d[1].v));
    return false;
  }

  /** PRIMARY KEY (…) / UNIQUE (…) / FOREIGN KEY (…) REFERENCES …, with an optional CONSTRAINT name; others are ignored. */
  function tableConstraint(t: Table, c: Cursor) {
    let name: string | undefined;
    if (c.acceptWords('CONSTRAINT')) {
      const n = c.peek();
      if (n && (n.k === 'word' || n.k === 'qid') && !['PRIMARY', 'UNIQUE', 'FOREIGN', 'CHECK', 'EXCLUDE'].includes(n.u ?? '')) name = c.next()!.v;
    }
    const u = c.peekU();
    if (u === 'PRIMARY') {
      c.next();
      c.acceptWords('KEY');
      skipIndexName(c);
      const cols = c.columnList();
      for (const name of cols) {
        const col = colOf(t, name);
        if (col) col.pk = true;
        else problem(`${display(t)}: the primary key names a column "${name}" it doesn't have`);
      }
      return;
    }
    if (u === 'UNIQUE') {
      c.next();
      c.acceptWords('KEY') || c.acceptWords('INDEX');
      skipIndexName(c);
      const cols = c.columnList();
      if (cols.length === 1) {
        const col = colOf(t, cols[0]);
        if (col) col.unique = true;
        if (name) uniqueIndexes.set(lc(name), { table: t, col: cols[0] });
      } else if (cols.length > 1) t.uniques.push(cols);
      return;
    }
    if (u === 'FOREIGN') {
      c.next();
      c.acceptWords('KEY');
      skipIndexName(c);
      const cols = c.columnList();
      if (!c.acceptWords('REFERENCES')) return problem(`${display(t)}: a FOREIGN KEY without REFERENCES; skipped it`);
      const ref = c.qname();
      if (!ref || !cols.length) return problem(`${display(t)}: could not read a FOREIGN KEY; skipped it`);
      const refCols = c.peek()?.v === '(' ? c.columnList() : undefined;
      addFk({ name, child: t, cols, ref, refCols });
      return;
    }
    // CHECK, EXCLUDE, KEY/INDEX (MySQL), FULLTEXT…: not drawn.
  }

  function skipIndexName(c: Cursor) {
    const n = c.peek();
    if (n && (n.k === 'word' || n.k === 'qid') && c.peek(1)?.v === '(' && n.u !== 'USING') c.next();
    if (c.acceptWords('USING')) c.next();
  }

  /** A column definition: name, type, then constraints. `alter` true for ALTER TABLE … ADD COLUMN / MODIFY. */
  function addColumn(t: Table, c: Cursor, replace: boolean, oldName?: string) {
    const nameTok = c.next();
    if (!nameTok || (nameTok.k !== 'word' && nameTok.k !== 'qid')) return problem(`${display(t)}: could not read a column definition; skipped it`);
    const col: Col = { name: nameTok.v };
    const type: Tok[] = [];
    let depth = 0;
    while (!c.done()) {
      const tk = c.peek()!;
      if (depth === 0 && tk.k === 'word' && isColumnStop(tk.u!, c.peekU(1))) break;
      if (depth === 0 && tk.v === ',') break;
      if (tk.v === '(') depth++;
      if (tk.v === ')') depth--;
      type.push(c.next()!);
    }
    const typeText = printType(type);
    if (typeText) col.type = typeText;
    const fk = columnConstraints(c, col);
    const existing = colOf(t, oldName ?? col.name);
    if (existing && replace) {
      const at = t.cols.indexOf(existing);
      t.cols[at] = { ...col, ...(existing.pk && !col.pk ? { pk: true } : {}), ...(existing.note && !col.note ? { note: existing.note } : {}) };
      if (oldName && lc(oldName) !== lc(col.name)) renameColumnRefs(t, oldName, col.name);
    } else if (existing) {
      problem(`${display(t)} has two columns named "${col.name}"; kept the first`);
      return;
    } else t.cols.push(col);
    if (fk) addFk({ name: fk.name, child: t, cols: [col.name], ref: fk.ref, refCols: fk.refCols });
  }

  function renameColumnRefs(t: Table, from: string, to: string) {
    for (const f of fks) {
      if (f.child === t) f.cols = f.cols.map((x) => (lc(x) === lc(from) ? to : x));
      if (f.parent === t && f.refCols) f.refCols = f.refCols.map((x) => (lc(x) === lc(from) ? to : x));
    }
    for (const u of uniqueIndexes.values()) if (u.table === t && lc(u.col) === lc(from)) u.col = to;
    t.uniques = t.uniques.map((g) => g.map((x) => (lc(x) === lc(from) ? to : x)));
  }

  function columnConstraints(c: Cursor, col: Col): { name?: string; ref: QName; refCols?: string[] } | undefined {
    let fk: { name?: string; ref: QName; refCols?: string[] } | undefined;
    let cname: string | undefined;
    while (!c.done()) {
      const tk = c.next()!;
      const u = tk.k === 'word' ? tk.u! : '';
      if (tk.v === '(') {
        c.skipBalancedFromOpen();
        continue;
      }
      switch (u) {
        case 'CONSTRAINT': {
          const n = c.peek();
          if (n && (n.k === 'word' || n.k === 'qid') && !COLUMN_STOPS.has(n.u ?? '')) cname = c.next()!.v;
          continue;
        }
        case 'PRIMARY':
          c.acceptWords('KEY');
          col.pk = true;
          break;
        case 'KEY':
          col.pk = true;
          break;
        case 'FOREIGN': // SQL Server: x int FOREIGN KEY REFERENCES t(id)
          c.acceptWords('KEY');
          continue;
        case 'NOT':
          if (c.acceptWords('NULL')) col.notNull = true;
          break;
        case 'NULL':
          col.notNull = false;
          break;
        case 'UNIQUE':
          c.acceptWords('KEY');
          col.unique = true;
          break;
        case 'REFERENCES': {
          const ref = c.qname();
          if (ref) fk = { name: cname, ref, refCols: c.peek()?.v === '(' ? c.columnList() : undefined };
          skipReferenceActions(c);
          break;
        }
        case 'DEFAULT':
        case 'ON': // MySQL: ON UPDATE CURRENT_TIMESTAMP
          if (u === 'ON') c.acceptWords('UPDATE');
          if (c.peekU() === 'NULL') c.next();
          skipExpression(c);
          break;
        case 'COLLATE':
          c.next();
          break;
        case 'COMMENT': {
          const s = c.peek();
          if (s && (s.k === 'str' || s.k === 'qid')) col.note = c.next()!.v;
          break;
        }
        case 'GENERATED':
        case 'AS':
          skipExpression(c);
          break;
        default:
          break; // AUTO_INCREMENT, IDENTITY, CHECK's parens (skipped above), VISIBLE, STORED…
      }
      cname = undefined;
    }
    return fk;
  }

  function skipReferenceActions(c: Cursor) {
    for (;;) {
      if (c.acceptWords('ON')) {
        c.next(); // DELETE / UPDATE
        if (c.acceptWords('SET')) {
          c.next(); // NULL / DEFAULT
          if (c.peek()?.v === '(') c.columnList();
        } else if (c.acceptWords('NO')) c.next();
        else c.next();
      } else if (c.acceptWords('MATCH')) c.next();
      else if (c.acceptWords('NOT', 'DEFERRABLE') || c.acceptWords('DEFERRABLE')) continue;
      else if (c.acceptWords('INITIALLY')) c.next();
      else return;
    }
  }

  /** Skip a DEFAULT / generated expression: up to the next column constraint keyword outside parentheses. */
  function skipExpression(c: Cursor) {
    let depth = 0;
    while (!c.done()) {
      const tk = c.peek()!;
      if (depth === 0 && tk.k === 'word' && EXPRESSION_STOPS.has(tk.u!) && !(tk.u === 'NULL' && c.prevU() === 'IS')) {
        if (tk.u !== 'NOT' || c.peekU(1) === 'NULL') break;
      }
      if (tk.v === '(') depth++;
      if (tk.v === ')') depth--;
      c.next();
    }
  }

  function createUniqueIndex(p: Cursor) {
    p.acceptWords('CONCURRENTLY');
    p.acceptWords('IF', 'NOT', 'EXISTS');
    let name: string | undefined;
    if (p.peekU() !== 'ON') name = p.qname()?.name;
    if (!p.acceptWords('ON')) return skip('CREATE INDEX');
    p.acceptWords('ONLY');
    const q = p.qname();
    const t = q && find(q);
    if (p.acceptWords('USING')) p.next();
    const cols = p.peek()?.v === '(' ? p.columnList() : [];
    const partial = p.toks.some((x) => x.u === 'WHERE');
    if (!t || cols.length !== 1 || partial || !colOf(t, cols[0])) return skip('CREATE UNIQUE INDEX');
    colOf(t, cols[0])!.unique = true;
    if (name) uniqueIndexes.set(lc(name), { table: t, col: cols[0] });
  }

  function dropIndex(p: Cursor) {
    p.next();
    p.next();
    p.acceptWords('CONCURRENTLY');
    p.acceptWords('IF', 'EXISTS');
    const q = p.qname();
    const u = q && uniqueIndexes.get(lc(q.name));
    if (u) {
      const col = colOf(u.table, u.col);
      if (col) col.unique = false;
      uniqueIndexes.delete(lc(q.name));
    }
  }

  function alterTable(p: Cursor) {
    p.next();
    p.next();
    p.acceptWords('IF', 'EXISTS');
    p.acceptWords('ONLY');
    const q = p.qname();
    if (!q) return problem('an ALTER TABLE without a table name; skipped it');
    p.accept('*');
    const t = find(q);
    if (!t) return problem(`ALTER TABLE ${display(q)}: the table isn't created before it; skipped the change`);
    for (const action of p.splitTopLevel(',')) alterAction(t, new Cursor(action));
  }

  function alterAction(t: Table, c: Cursor) {
    const u = c.peekU();
    if (u === 'ADD') {
      c.next();
      const kind = c.peekU();
      if (kind === 'COLUMN') {
        c.next();
        c.acceptWords('IF', 'NOT', 'EXISTS');
        return addColumn(t, c, false);
      }
      if (isTableConstraint(c.rest())) return tableConstraint(t, c);
      c.acceptWords('IF', 'NOT', 'EXISTS');
      return addColumn(t, c, false);
    }
    if (u === 'DROP') {
      c.next();
      if (c.acceptWords('CONSTRAINT') || c.acceptWords('FOREIGN', 'KEY') || c.acceptWords('INDEX') || c.acceptWords('KEY')) {
        c.acceptWords('IF', 'EXISTS');
        const name = c.next()?.v;
        if (!name) return;
        const before = fks.length;
        dropFks((f) => f.child === t && !!f.name && lc(f.name) === lc(name));
        const uq = uniqueIndexes.get(lc(name));
        if (uq && uq.table === t) {
          const col = colOf(t, uq.col);
          if (col) col.unique = false;
          uniqueIndexes.delete(lc(name));
        } else if (fks.length === before && /_pkey$/i.test(name)) for (const col of t.cols) col.pk = false;
        return;
      }
      if (c.acceptWords('PRIMARY', 'KEY')) {
        for (const col of t.cols) col.pk = false;
        return;
      }
      c.acceptWords('COLUMN');
      c.acceptWords('IF', 'EXISTS');
      const name = c.next()?.v;
      if (!name) return;
      const col = colOf(t, name);
      if (!col) return problem(`${display(t)}: DROP COLUMN ${name}, which it doesn't have`);
      t.cols.splice(t.cols.indexOf(col), 1);
      dropFks((f) => (f.child === t && f.cols.some((x) => lc(x) === lc(name))) || (f.parent === t && !!f.refCols?.some((x) => lc(x) === lc(name))));
      t.uniques = t.uniques.filter((g) => !g.some((x) => lc(x) === lc(name)));
      return;
    }
    if (u === 'RENAME') {
      c.next();
      if (c.acceptWords('TO') || c.acceptWords('AS')) {
        const q = c.qname();
        if (q) renameTable(t, q);
        return;
      }
      if (c.acceptWords('CONSTRAINT')) return;
      c.acceptWords('COLUMN');
      const from = c.next()?.v;
      if (!c.acceptWords('TO')) return;
      const to = c.next()?.v;
      const col = from ? colOf(t, from) : undefined;
      if (!col || !to) return problem(`${display(t)}: RENAME COLUMN ${from ?? ''}, which it doesn't have`);
      renameColumnRefs(t, col.name, to);
      col.name = to;
      return;
    }
    if (u === 'MODIFY' || u === 'CHANGE') {
      c.next();
      c.acceptWords('COLUMN');
      const old = u === 'CHANGE' ? c.next()?.v : undefined;
      const name = u === 'CHANGE' ? old : c.peek()?.v;
      if (!name || !colOf(t, name)) return problem(`${display(t)}: ${u} COLUMN ${name ?? ''}, which it doesn't have`);
      return addColumn(t, c, true, name);
    }
    if (u === 'ALTER') {
      c.next();
      c.acceptWords('COLUMN');
      const name = c.next()?.v;
      const col = name ? colOf(t, name) : undefined;
      if (!col) return problem(`${display(t)}: ALTER COLUMN ${name ?? ''}, which it doesn't have`);
      if (c.acceptWords('SET', 'NOT', 'NULL')) col.notNull = true;
      else if (c.acceptWords('DROP', 'NOT', 'NULL')) col.notNull = false;
      else if (c.acceptWords('TYPE') || c.acceptWords('SET', 'DATA', 'TYPE')) {
        const type: Tok[] = [];
        while (!c.done() && !['USING', 'COLLATE'].includes(c.peekU() ?? '')) type.push(c.next()!);
        const text = printType(type);
        if (text) col.type = text;
      }
      return;
    }
    // OWNER TO, ENABLE ROW LEVEL SECURITY, SET (…), ENGINE=…: nothing to draw.
  }

  function renameTable(t: Table, q: QName) {
    t.name = q.name;
    if (q.schema) t.schema = q.schema;
    for (const f of fks) if (!f.parent) f.parent = find(f.ref);
  }

  function renameTables(p: Cursor) {
    p.next();
    p.next();
    for (const part of p.splitTopLevel(',')) {
      const c = new Cursor(part);
      const from = c.qname();
      if (!c.acceptWords('TO')) continue;
      const to = c.qname();
      const t = from && find(from);
      if (t && to) renameTable(t, to);
    }
  }

  function dropTable(p: Cursor) {
    p.next();
    p.next();
    p.acceptWords('IF', 'EXISTS');
    for (const part of p.splitTopLevel(',')) {
      const q = new Cursor(part).qname();
      const t = q && find(q);
      if (!t) continue;
      tables.splice(tables.indexOf(t), 1);
      dropFks((f) => f.child === t || f.parent === t);
      for (const [k, u] of uniqueIndexes) if (u.table === t) uniqueIndexes.delete(k);
    }
  }

  function commentOn(p: Cursor) {
    p.next();
    p.next();
    const what = p.next()?.u;
    if (what !== 'COLUMN' && what !== 'TABLE') return skip(`COMMENT ON ${what ?? ''}`.trim());
    const parts: string[] = [];
    while (!p.done() && p.peekU() !== 'IS') {
      const tk = p.next()!;
      if (tk.k === 'word' || tk.k === 'qid') parts.push(tk.v);
    }
    if (!p.acceptWords('IS')) return;
    const s = p.next();
    const text = s?.k === 'str' ? s.v : undefined; // IS NULL clears it
    if (what === 'TABLE') {
      const t = parts.length ? find(qnameOf(parts)) : undefined;
      if (t) t.note = text || undefined;
      return;
    }
    if (parts.length < 2) return;
    const t = find(qnameOf(parts.slice(0, -1)));
    const col = t && colOf(t, parts[parts.length - 1]);
    if (col) col.note = text || undefined;
    else problem(`COMMENT ON COLUMN ${parts.join('.')}: no such column`);
  }

  // --- output ----------------------------------------------------------------

  // Resolve foreign keys; tables nobody created become placeholders holding the referenced columns.
  const added: string[] = [];
  for (const f of fks) {
    f.parent ??= find(f.ref);
    if (!f.parent) {
      const t: Table = { schema: f.ref.schema, name: f.ref.name, cols: [], uniques: [], placeholder: true };
      tables.push(t);
      f.parent = t;
      added.push(display(f.ref));
    }
    const parent = f.parent;
    if (parent.placeholder) {
      const refCols = f.refCols ?? (f.cols.length === 1 ? ['id'] : f.cols);
      f.refCols = refCols;
      refCols.forEach((name, i) => {
        if (colOf(parent, name)) return;
        const childType = colOf(f.child, f.cols[i] ?? '')?.type;
        parent.cols.push({ name, ...(childType ? { type: childType.replace(/^(big|small)?serial$/i, (_, w: string | undefined) => (w ? `${w}int` : 'integer')) } : {}), pk: true });
      });
    }
  }
  if (added.length) warnings.push(`Foreign keys point at tables the SQL doesn't create (${[...new Set(added)].join(', ')}): added each with just the referenced columns.`);

  if (!tables.length) {
    const what = summarizeSkipped(skipped);
    return { source: '', warnings: [...warnings, ...problems, `No CREATE TABLE statements found${what ? ` (only ${what})` : ''}: is this SQL DDL? Pass the schema (CREATE TABLE …) or a folder of migrations.`] };
  }

  const b = new SourceBuilder();
  const ids = new Map<Table, string>();
  const nameCount = new Map<string, number>();
  for (const t of tables) nameCount.set(lc(t.name), (nameCount.get(lc(t.name)) ?? 0) + 1);
  for (const t of tables) {
    const ambiguous = (nameCount.get(lc(t.name)) ?? 0) > 1 && t.schema;
    ids.set(t, b.uniqueId((ambiguous ? `${t.schema}_${t.name}` : t.name).replace(/[.-]/g, '_'), 'table'));
  }

  const out: string[] = ['kind er'];
  const title = opts.title;
  if (title) out.push(`title ${quoteAlways(title)}`);
  if (opts.direction) out.push(`direction ${opts.direction}`);
  const blocks: string[] = [out.join('\n')];
  for (const t of tables) {
    const id = ids.get(t)!;
    const showSchema = t.schema && !DEFAULT_SCHEMAS.has(lc(t.schema));
    const label = showSchema ? `${t.schema}.${t.name}` : t.name;
    const notes = [t.note, ...t.uniques.map((g) => `unique (${g.join(', ')})`)].filter(Boolean).join('; ');
    let head = id;
    if (label !== id) head += ': ' + printLabel(label);
    const attrs = printAttrs(notes ? { note: notes } : {});
    if (attrs) head += ' ' + attrs;
    if (!t.cols.length) {
      blocks.push(`${head} {}`);
      continue;
    }
    const fkCols = new Set(fks.filter((f) => f.child === t).flatMap((f) => f.cols.map(lc)));
    const rows = t.cols.map((c) => {
      // A row is one line: a name with a line break in it is written with a space; a nameless column gets one.
      const row: Omit<TableRow, 'line'> = { name: c.name.replace(/\s*[\r\n]+\s*/g, ' ').trim() || 'unnamed' };
      if (c.type) row.type = c.type;
      if (c.pk) row.pk = true;
      if (fkCols.has(lc(c.name))) row.fk = true;
      if (c.unique && !c.pk) row.unique = true;
      if (!c.pk && !c.notNull) row.nullable = true;
      if (c.note) row.note = c.note;
      return '  ' + printRow(row);
    });
    blocks.push(`${head} {\n${rows.join('\n')}\n}`);
  }

  const edges: string[] = [];
  const seen = new Set<string>();
  const safeRow = /^[A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)*$/;
  const edgeProblems: string[] = [];
  for (const f of fks) {
    const parent = f.parent!;
    const from = ids.get(f.child);
    const to = ids.get(parent);
    if (!from || !to) continue;
    let refCols = f.refCols;
    if (!refCols) {
      const pks = parent.cols.filter((c) => c.pk).map((c) => c.name);
      refCols = pks.length === f.cols.length ? pks : f.cols.length === 1 && colOf(parent, 'id') ? ['id'] : undefined;
    }
    const pairs: [string, string][] = [];
    let tableLevel = !refCols || refCols.length !== f.cols.length;
    if (tableLevel)
      edgeProblems.push(
        refCols
          ? `${display(f.child)}(${f.cols.join(', ')}) references ${display(parent)}(${refCols.join(', ')}): the column counts differ, so the edge links the tables`
          : `${display(f.child)}(${f.cols.join(', ')}) references ${display(parent)} without naming its columns, and it has no matching primary key: the edge links the tables`,
      );
    else if (refCols) {
      for (let i = 0; i < f.cols.length; i++) {
        const a = colOf(f.child, f.cols[i]);
        const z = colOf(parent, refCols[i]);
        if (!a || !z) {
          edgeProblems.push(`${display(f.child)}(${f.cols.join(', ')}) references ${display(parent)}(${refCols.join(', ')}), but ${!a ? `${display(f.child)} has no column ${f.cols[i]}` : `${display(parent)} has no column ${refCols[i]}`}: linked the tables instead`);
          tableLevel = true;
          break;
        }
        if (!safeRow.test(a.name) || !safeRow.test(z.name)) {
          edgeProblems.push(`${display(f.child)}.${a.name} → ${display(parent)}.${z.name}: column names with spaces or symbols can't be edge ends, so the edge links the tables`);
          tableLevel = true;
          break;
        }
        pairs.push([a.name, z.name]);
      }
    }
    if (tableLevel) {
      const key = `${from}->${to}`;
      if (!seen.has(key)) edges.push(printEdge([[from], [to]], ['->'], undefined, {}));
      seen.add(key);
      continue;
    }
    // Cardinality is left to kind er's defaults, which read it from the rows (a column of a composite key is many-to-one).
    for (const [a, z] of pairs) {
      const key = `${from}.${a}->${to}.${z}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push(printEdge([[`${from}.${a}`], [`${to}.${z}`]], ['->'], undefined, {}));
    }
  }
  if (edges.length) blocks.push(edges.join('\n'));

  const what = summarizeSkipped(skipped);
  if (what) warnings.push(`Skipped statements that don't define tables: ${what}.`);
  warnings.push(...problems, ...edgeProblems);
  return { source: blocks.join('\n\n') + '\n', warnings };
}

function summarizeSkipped(skipped: Map<string, number>): string {
  return [...skipped]
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => (n > 1 ? `${n} ${k}` : k))
    .join(', ');
}

function qnameOf(parts: string[]): QName {
  return parts.length > 1 ? { schema: parts[parts.length - 2], name: parts[parts.length - 1] } : { name: parts[0] };
}

function preview(st: Tok[]): string {
  const s = st
    .slice(0, 8)
    .map((t) => t.v)
    .join(' ');
  return s.length > 60 ? s.slice(0, 60) + '…' : s;
}

const OBJECT_TYPES = new Set(['TABLE', 'INDEX', 'VIEW', 'FUNCTION', 'PROCEDURE', 'TRIGGER', 'TYPE', 'SCHEMA', 'SEQUENCE', 'EXTENSION', 'DATABASE', 'ROLE', 'USER', 'POLICY', 'DOMAIN', 'EVENT', 'RULE', 'PUBLICATION', 'SUBSCRIPTION', 'COLLATION', 'OPERATOR', 'CAST', 'SERVER', 'TABLESPACE', 'STATISTICS', 'AGGREGATE', 'GRANT']);

/** Type names, to tell a column called key or index (Postgres, SQLite) from MySQL's KEY name (cols). */
const TYPE_WORDS = /^(var)?char(acter)?$|^(n?varchar|text|int\d?|integer|bigint|smallint|tinyint|mediumint|numeric|decimal|uuid|bool(ean)?|jsonb?|bytea|blob|binary|varbinary|timestamp(tz)?|date|datetime|time|real|float\d?|double|money|citext|inet|bit|enum|set)$/i;

/** Words that end a column's type (and start its constraints). */
const COLUMN_STOPS = new Set([
  'CONSTRAINT',
  'PRIMARY',
  'NOT',
  'NULL',
  'UNIQUE',
  'REFERENCES',
  'DEFAULT',
  'CHECK',
  'COLLATE',
  'GENERATED',
  'AUTO_INCREMENT',
  'AUTOINCREMENT',
  'IDENTITY',
  'COMMENT',
  'ON',
  'KEY',
  'AS',
  'CHARSET',
  'VISIBLE',
  'INVISIBLE',
  'STORAGE',
  'COLUMN_FORMAT',
  'COMPRESSION',
  'FIRST',
  'AFTER',
  'SRID',
  'USING',
]);

function isColumnStop(u: string, next: string | undefined): boolean {
  if (u === 'CHARACTER') return next === 'SET';
  return COLUMN_STOPS.has(u);
}

/** Words that end a DEFAULT / generated expression. */
const EXPRESSION_STOPS = new Set(['CONSTRAINT', 'PRIMARY', 'NOT', 'NULL', 'UNIQUE', 'REFERENCES', 'CHECK', 'COLLATE', 'GENERATED', 'AUTO_INCREMENT', 'AUTOINCREMENT', 'COMMENT', 'ON', 'KEY', 'DEFAULT', 'VISIBLE', 'INVISIBLE', 'STORED', 'VIRTUAL', 'FIRST', 'AFTER']);

/** A column type as written, lightly normalized: lower-case words, single spaces, no spaces inside parentheses. */
function printType(toks: Tok[]): string {
  let s = '';
  let prev: Tok | undefined;
  for (const t of toks) {
    let v: string;
    if (t.k === 'word') v = t.v.toLowerCase();
    else if (t.k === 'qid') v = t.v;
    else if (t.k === 'str') v = `'${t.v.replace(/'/g, "''")}'`;
    else v = t.v;
    const glue = !prev || prev.v === '(' || prev.v === '.' || prev.v === ',' || t.v === '(' || t.v === ')' || t.v === ',' || t.v === '.' || (t.k === 'punct' && t.v.startsWith('['));
    s += (glue ? '' : ' ') + v;
    prev = t;
  }
  return s.replace(/\s+/g, ' ').trim();
}

/** A cursor over one statement's tokens. */
class Cursor {
  i = 0;
  constructor(readonly toks: Tok[]) {}
  done() {
    return this.i >= this.toks.length;
  }
  peek(k = 0): Tok | undefined {
    return this.toks[this.i + k];
  }
  peekU(k = 0): string | undefined {
    const t = this.toks[this.i + k];
    return t?.k === 'word' ? t.u : undefined;
  }
  prevU(): string | undefined {
    const t = this.toks[this.i - 1];
    return t?.k === 'word' ? t.u : undefined;
  }
  next(): Tok | undefined {
    return this.toks[this.i++];
  }
  rest(): Tok[] {
    return this.toks.slice(this.i);
  }
  accept(punct: string): boolean {
    if (this.peek()?.k === 'punct' && this.peek()!.v === punct) {
      this.i++;
      return true;
    }
    return false;
  }
  /** Consume these words in sequence, or nothing. */
  acceptWords(...words: string[]): boolean {
    for (let k = 0; k < words.length; k++) if (this.peekU(k) !== words[k]) return false;
    this.i += words.length;
    return true;
  }
  /** A possibly qualified name (db.schema.table → schema, table). */
  qname(): QName | undefined {
    const parts: string[] = [];
    for (;;) {
      const t = this.peek();
      if (!t || (t.k !== 'word' && t.k !== 'qid')) break;
      parts.push(t.v);
      this.i++;
      if (!this.accept('.')) break;
    }
    return parts.length ? qnameOf(parts) : undefined;
  }
  /** After an opening "(" was consumed: skip to just past its ")". */
  skipBalancedFromOpen() {
    let depth = 1;
    while (!this.done() && depth) {
      const v = this.next()!;
      if (v.k !== 'punct') continue;
      if (v.v === '(') depth++;
      else if (v.v === ')') depth--;
    }
  }
  skipBalancedRest() {
    this.skipBalancedFromOpen();
  }
  /** "( a, b )" at the cursor → the comma-separated token groups inside; the cursor ends after ")". */
  parenGroups(): Tok[][] {
    if (!this.accept('(')) return [];
    const groups: Tok[][] = [[]];
    let depth = 0;
    while (!this.done()) {
      const t = this.next()!;
      if (t.k === 'punct') {
        if (t.v === '(') depth++;
        else if (t.v === ')') {
          if (depth === 0) break;
          depth--;
        } else if (t.v === ',' && depth === 0) {
          groups.push([]);
          continue;
        }
      }
      groups[groups.length - 1].push(t);
    }
    return groups.filter((g) => g.length);
  }
  /** "(a, b DESC, c(10))" → ["a", "b", "c"]. */
  columnList(): string[] {
    return this.parenGroups()
      .map((g) => g.find((t) => t.k === 'word' || t.k === 'qid')?.v)
      .filter((x): x is string => !!x);
  }
  /** The rest of the statement split at top-level `sep`. */
  splitTopLevel(sep: string): Tok[][] {
    const out: Tok[][] = [[]];
    let depth = 0;
    while (!this.done()) {
      const t = this.next()!;
      if (t.k === 'punct') {
        if (t.v === '(') depth++;
        else if (t.v === ')') depth--;
        else if (t.v === sep && depth === 0) {
          out.push([]);
          continue;
        }
      }
      out[out.length - 1].push(t);
    }
    return out.filter((g) => g.length);
  }
}
