import {
  SHAPES,
  type ArrowHead,
  type Attrs,
  type Diagnostic,
  type Diagram,
  type DiagramEdge,
  type DiagramGroup,
  type DiagramNode,
  type Direction,
  type EdgeStyle,
  type FrameOp,
  type NotePosition,
  type Shape,
} from './types.js';
import { isColor, PALETTE_NAMES } from './colors.js';
import { closest } from './suggest.js';
import { GROUP_KINDS, isGroupKind } from './kinds.js';
import { DIAGRAM_KINDS, isDiagramKind } from './diagramKinds.js';
import { CARD_HINT, CROWS_FOOT, parseCardinality, parseRow, splitInlineRows } from './table.js';
import type { TableRow } from './types.js';
import { buildSequence, FRAME_OPS, SEQ_EDGE_FLAGS } from './sequence/model.js';
import { CLASS_FLAGS, REL_HINT, parseMember, relHeads, relOf, stereotypeOf } from './class.js';
import { STATE_FLAGS, STATE_FLAG_SHAPES, START, parseActivity, pseudoId } from './state.js';
import { C4_EDGE_ATTRS, C4_NODE_ATTRS, c4Element } from './c4/model.js';
import { indentWidth, uniqueTopicId } from './mindmap/outline.js';

/** A short "Did you mean" hint for a likely typo, or the fallback (usually the list of valid values). */
function suggestOr(word: string, candidates: Iterable<string>, fallback: string): string {
  const c = closest(word, candidates);
  return c ? `Did you mean "${c}"?` : fallback;
}

// ---------------------------------------------------------------------------
// AST
// ---------------------------------------------------------------------------

export type ArrowOp = '->' | '<-' | '<->' | '--' | '..>' | '<..' | '<..>' | '..' | '=>' | '<=>' | '==';

export const ARROWS: ArrowOp[] = ['<..>', '<->', '<=>', '..>', '<..', '->', '<-', '--', '..', '=>', '=='];

interface BaseStmt {
  /** 1-based line number. */
  line: number;
  /** Leading whitespace of the line. */
  indent: string;
  /** Id of the enclosing group, or null. */
  scope: string | null;
}

export interface DirectiveStmt extends BaseStmt {
  kind: 'directive';
  /** `autonumber` and `mirror` are read only in sequence diagrams (`autonumber` may have no value). */
  name: 'kind' | 'title' | 'direction' | 'theme' | 'spacing' | 'autonumber' | 'mirror';
  value: string;
}

export interface NodeStmt extends BaseStmt {
  kind: 'node';
  id: string;
  label?: string;
  attrs: Attrs;
  /**
   * A table's rows, when the node has a `{ … }` body. Each row's `line` is its source line; `indent` its leading
   * whitespace (one-line bodies, `t { a: int; b: text }`, have every row on the node's own line).
   */
  rows?: RowStmt[];
  /** Line of the body's closing brace (same as line for a one-line body); only with rows. */
  endLine?: number;
  /**
   * A mind map topic (a line of the outline after `kind mindmap`): the topic it's indented under (null for the
   * central topic), whether its id came from its label (the line names none), and its indent's width.
   */
  topic?: { parent: string | null; implicitId: boolean; width: number };
}

export interface RowStmt extends TableRow {
  indent: string;
}

export interface EdgeStmt extends BaseStmt {
  kind: 'edge';
  /** Each ref is a list of ids joined with "&". */
  refs: string[][];
  ops: ArrowOp[];
  label?: string;
  attrs: Attrs;
}

export interface GroupStmt extends BaseStmt {
  kind: 'group';
  /** Set when the block was written with `lane` (a swimlane of an activity diagram) instead of `group`. */
  keyword?: 'lane';
  id: string;
  label?: string;
  attrs: Attrs;
  /** Line of the closing brace (same as line for `group x {}`). */
  endLine: number;
  body: Statement[];
}

export interface LayoutEntry {
  id: string;
  x: number;
  y: number;
  line: number;
}

export interface LayoutStmt extends BaseStmt {
  kind: 'layout';
  endLine: number;
  entries: LayoutEntry[];
}

export interface CommentStmt extends BaseStmt {
  kind: 'comment';
  text: string;
}

/** Sequence diagrams: a frame, `alt "card ok" {` … `}`, its sections split by BranchStmt lines. */
export interface FrameStmt extends BaseStmt {
  kind: 'frame';
  op: FrameOp;
  /** Written id (`loop retry "3 times" {`), if any. */
  id?: string;
  label?: string;
  attrs: Attrs;
  endLine: number;
  /** Statements of every section, with a BranchStmt where each further section starts. */
  body: Statement[];
}

/** Sequence diagrams: `} else "declined" {` (`and` in par, `option` in critical), inside a FrameStmt's body. */
export interface BranchStmt extends BaseStmt {
  kind: 'branch';
  word: 'else' | 'and' | 'option';
  label?: string;
}

/** Sequence diagrams: `note over api, db: text`, `note left of user: text`. */
export interface NoteStmt extends BaseStmt {
  kind: 'note';
  position: NotePosition;
  targets: string[];
  text: string;
  attrs: Attrs;
}

/** Sequence diagrams: `activate api` / `deactivate api`. */
export interface ActivationStmt extends BaseStmt {
  kind: 'activation';
  on: boolean;
  target: string;
}

export type Statement = DirectiveStmt | NodeStmt | EdgeStmt | GroupStmt | LayoutStmt | CommentStmt | FrameStmt | BranchStmt | NoteStmt | ActivationStmt;

export interface ParseResult {
  statements: Statement[];
  diagram: Diagram;
  lines: string[];
}

// ---------------------------------------------------------------------------
// Line scanner
// ---------------------------------------------------------------------------

const ID_RE = /^[A-Za-z_][A-Za-z0-9_]*(?:[-.][A-Za-z0-9_]+)*/;

class ParseError extends Error {
  constructor(
    message: string,
    public col: number,
    public hint?: string,
  ) {
    super(message);
  }
}

class Cursor {
  pos = 0;
  constructor(
    public text: string,
    public offset: number,
    /** Attribute words this kind accepts without a value (`[interface]`, `[choice]`). */
    public flags: readonly string[] = [],
  ) {}
  get col() {
    return this.offset + this.pos + 1;
  }
  rest() {
    return this.text.slice(this.pos);
  }
  ws() {
    while (this.pos < this.text.length && (this.text[this.pos] === ' ' || this.text[this.pos] === '\t')) this.pos++;
  }
  eol() {
    this.ws();
    return this.pos >= this.text.length;
  }
  peek(s: string) {
    return this.text.startsWith(s, this.pos);
  }
  eat(s: string) {
    if (this.peek(s)) {
      this.pos += s.length;
      return true;
    }
    return false;
  }
  id(): string | null {
    const m = ID_RE.exec(this.rest());
    if (!m) return null;
    this.pos += m[0].length;
    return m[0];
  }
  arrow(): ArrowOp | null {
    for (const a of ARROWS) if (this.eat(a)) return a;
    return null;
  }
  quoted(): string {
    // assumes current char is a double quote
    const start = this.col;
    this.pos++;
    let out = '';
    while (this.pos < this.text.length) {
      const ch = this.text[this.pos];
      if (ch === '\\') {
        const n = this.text[this.pos + 1];
        out += n === 'n' ? '\n' : n === 't' ? '\t' : (n ?? '');
        this.pos += 2;
        continue;
      }
      if (ch === '"') {
        this.pos++;
        return out;
      }
      out += ch;
      this.pos++;
    }
    throw new ParseError('Unterminated string', start, 'Close the string with a double quote (").');
  }
  /**
   * A transition's label in kind state: raw text up to a `[` that starts attributes (its first key a known edge
   * attribute followed by ":"), so a guard stays in the label: `error [retries > 3] / count++`.
   */
  transitionLabel(): string {
    this.ws();
    // A quoted event may still be followed by a guard: `"log in" [ok] / greet`.
    const head = this.peek('"') ? this.quoted() : '';
    let out = '';
    while (this.pos < this.text.length) {
      if (this.text[this.pos] === '[') {
        // `[to == done]` is a guard; `[to: "1"]` attributes (written with ":", as they're always printed).
        const m = /^\[\s*([A-Za-z][A-Za-z0-9_-]*)\s*:(?!:)/.exec(this.rest());
        if (m && EDGE_ATTRS.includes(m[1].toLowerCase())) break;
      }
      out += this.text[this.pos++];
    }
    const rest = unescapeLabel(out.trim());
    return head ? (rest ? `${head} ${rest}` : head) : rest;
  }
  /** A label: quoted string, or raw text up to one of the stop characters. */
  label(stops: string): string {
    this.ws();
    if (this.peek('"')) return this.quoted();
    let out = '';
    while (this.pos < this.text.length && !stops.includes(this.text[this.pos])) out += this.text[this.pos++];
    return unescapeLabel(out.trim());
  }
  /** An attribute list; names in `flags` may stand alone (`[activate]`), meaning "true". */
  attrs(flags: readonly string[] = []): Attrs {
    // assumes current char is "["
    const open = this.col;
    this.pos++;
    const attrs: Attrs = {};
    for (;;) {
      this.ws();
      if (this.eat(']')) return attrs;
      if (this.pos >= this.text.length)
        throw new ParseError('Unclosed attribute list', open, 'Close attributes with "]", e.g. [shape: cylinder].');
      const keyStart = this.col;
      const m = /^[A-Za-z][A-Za-z0-9_-]*/.exec(this.rest());
      if (!m) throw new ParseError(`Expected an attribute name`, this.col, 'Attributes look like [key: value, key2: value2].');
      this.pos += m[0].length;
      this.ws();
      if ((flags.includes(m[0].toLowerCase()) || this.flags.includes(m[0].toLowerCase())) && (this.peek(',') || this.peek(']'))) {
        // A bare flag: a sequence message's `[activate]`, or this kind's own (`Shape [abstract]`, `check [choice]`).
        attrs[m[0].toLowerCase()] = 'true';
        this.eat(',');
        continue;
      }
      if (!this.eat(':') && !this.eat('='))
        throw new ParseError(
          `Expected ":" after attribute "${m[0]}"`,
          this.col,
          (() => {
            const all = [...flags, ...this.flags];
            const near = closest(m[0].toLowerCase(), all);
            return near ? `Did you mean [${near}]? Or write it as [${m[0]}: value].` : `Write it as [${m[0]}: value].${all.length ? ` These stand alone: ${all.map((f) => `[${f}]`).join(', ')}.` : ''}`;
          })(),
        );
      this.ws();
      let value: string;
      if (this.peek('"')) value = this.quoted();
      else {
        let v = '';
        while (this.pos < this.text.length && this.text[this.pos] !== ',' && this.text[this.pos] !== ']') v += this.text[this.pos++];
        value = v.trim();
      }
      if (!value) throw new ParseError(`Attribute "${m[0]}" has no value`, keyStart, `Write a value after the colon, e.g. [${m[0]}: …], or remove "${m[0]}".`);
      attrs[m[0].toLowerCase()] = value;
      this.ws();
      if (this.eat(',')) continue;
      if (this.peek(']')) continue;
      throw new ParseError('Expected "," or "]" in attribute list', this.col, 'Separate attributes with commas and close them with "]"; quote a value that contains "," or "]".');
    }
  }
}

/** Characters after which a double quote starts a quoted string. */
const STRING_START = ' \t:=[,';

/**
 * Drop a trailing comment: whitespace, then "#" or "//", then whitespace or the end of the line, outside
 * quotes ("a: A [shape: person]  # note"). "Issue #42", "C#" and URLs are left alone.
 *
 * A quote only opens a string where the parser would read one (at the start of a word, as in `a: "x # y"` or
 * `[note: "x"]`), so an inch mark in an unquoted label (`a: 12" ruler`) doesn't hide what follows.
 */
export function stripTrailingComment(line: string): string {
  if (line.startsWith('#') || line.startsWith('//')) return line;
  let quoted = line[0] === '"';
  for (let i = 1; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\' && quoted) {
      i++;
      continue;
    }
    if (ch === '"' && (quoted || STRING_START.includes(line[i - 1]))) {
      quoted = !quoted;
      continue;
    }
    if (quoted || (line[i - 1] !== ' ' && line[i - 1] !== '\t')) continue;
    const marker = ch === '#' ? 1 : line.startsWith('//', i) ? 2 : 0;
    if (!marker) continue;
    const after = line[i + marker];
    if (after === undefined || after === ' ' || after === '\t') return line.slice(0, i);
  }
  return line;
}

function unescapeLabel(s: string) {
  return s.replace(/\\n/g, '\n');
}

const DIRECTIVES = ['kind', 'title', 'direction', 'theme', 'spacing'] as const;

// ---------------------------------------------------------------------------
// Statement parser
// ---------------------------------------------------------------------------

/** The kind named by the first `kind` line, lower-cased ("graph" when there's none). */
export function kindOf(lines: string[]): string {
  for (const raw of lines) {
    const m = /^kind\s+([A-Za-z][\w-]*)$/.exec(stripTrailingComment(raw.trim()).trim());
    if (m) return m[1].toLowerCase();
  }
  return 'graph';
}

export function parseStatements(source: string): { statements: Statement[]; diagnostics: Diagnostic[]; lines: string[] } {
  const lines = source.split(/\r?\n/);
  // Class members and state activities read differently from table rows; bare flags are the kind's own.
  const kind = kindOf(lines);
  const flags: readonly string[] = kind === 'class' ? CLASS_FLAGS : kind === 'state' ? STATE_FLAGS : [];
  const diagnostics: Diagnostic[] = [];
  const root: Statement[] = [];
  /** Open groups and (in sequence diagrams) frames, innermost last. */
  const stack: (GroupStmt | FrameStmt)[] = [];
  let layout: LayoutStmt | null = null;
  /** The table whose `{ … }` body is open. */
  let table: NodeStmt | null = null;
  /** After `kind sequence`: frames, notes, activations, autonumber and flag attributes are read. */
  let seq = false;
  /** After `kind mindmap`: the lines that follow are an indented outline of topics. */
  let outline: Outline | null = null;

  const err = (line: number, col: number, message: string, hint?: string) =>
    diagnostics.push({ severity: 'error', line, col, message, hint });
  const addRow = (st: NodeStmt, text: string, col: number, lineNo: number, indent: string) => {
    const res = kind === 'class' ? parseMember(text, col) : kind === 'state' ? parseActivity(text, col) : parseRow(text, col);
    for (const w of res.warnings) diagnostics.push({ severity: 'warning', line: lineNo, col: w.col, message: w.message, hint: w.hint });
    if (res.error) err(lineNo, res.error.col, res.error.message, res.error.hint);
    else if (res.row) st.rows!.push({ ...res.row, line: lineNo, indent });
  };

  const current = () => (stack.length ? stack[stack.length - 1].body : root);
  const scope = () => {
    for (let k = stack.length - 1; k >= 0; k--) {
      const b = stack[k];
      if (b.kind === 'group') return b.id;
    }
    return null;
  };

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const raw = lines[i];
    const indent = /^[ \t]*/.exec(raw)![0];
    const body = raw.slice(indent.length);
    // In a class body `#name` is a protected member, not a comment: its own trailing comment still goes.
    const code = table && kind === 'class' && /^#[A-Za-z_$"]/.test(body) ? '#' + stripTrailingComment(' ' + body.slice(1)).slice(1) : stripTrailingComment(body);
    const text = code.replace(/[ \t]+$/, '');
    if (!text) continue;
    /** Where this line's trailing comment starts (1-based column), or 0. */
    const commentCol = code.length < raw.length - indent.length ? indent.length + code.length + 1 : 0;
    const commentHint = ' A " #" or " //" outside quotes starts a comment; quote text that contains one, e.g. "# of users".';

    if (table) {
      if (text === '}') {
        table.endLine = lineNo;
        table = null;
        continue;
      }
      // In a class, `#name` (no space) is a protected member, not a comment.
      if ((text.startsWith('#') && !(kind === 'class' && /^#[A-Za-z_$"]/.test(text))) || text.startsWith('//')) continue;
      if (/^layout\s*\{/.test(text) || /^group\s+\S.*\{$/.test(text) || /\{$/.test(text)) {
        err(lineNo, indent.length + 1, `${bodyWord(kind)} "${table.id}" is never closed`, `Close it with "}" on its own line after its last ${kind === 'class' ? 'member' : kind === 'state' ? 'activity' : 'row'} (line ${table.line} opens it).`);
        table.endLine = lineNo - 1;
        table = null;
        // Read this line as what it is.
      } else {
        addRow(table, text, indent.length + 1, lineNo, indent);
        continue;
      }
    }

    if (layout) {
      if (text === '}') {
        layout.endLine = lineNo;
        layout = null;
        continue;
      }
      if (text.startsWith('#') || text.startsWith('//')) continue;
      const m = /^([A-Za-z_][A-Za-z0-9_]*(?:[-.][A-Za-z0-9_]+)*)\s*:\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)$/.exec(text);
      if (!m) {
        err(lineNo, indent.length + 1, `Invalid layout entry "${text}"`, 'Layout entries look like "nodeId: 120, 40" (x, y of the top-left corner).');
        continue;
      }
      layout.entries.push({ id: m[1], x: Number(m[2]), y: Number(m[3]), line: lineNo });
      continue;
    }

    const base = { line: lineNo, indent, scope: scope() };

    if (text.startsWith('#') || text.startsWith('//')) {
      current().push({ ...base, kind: 'comment', text });
      continue;
    }

    if (outline && text === '}') {
      err(lineNo, indent.length + 1, 'Unexpected "}"', 'Mind maps have no groups or blocks: each line is a topic. Quote it ("}") to make it a topic, or remove it.');
      continue;
    }

    if (text === '}') {
      const g = stack.pop();
      if (!g) err(lineNo, indent.length + 1, 'Unexpected "}"', seq ? 'There is no open group or frame to close here.' : 'There is no open group to close here.');
      else g.endLine = lineNo;
      continue;
    }

    const c = new Cursor(text, indent.length, flags);
    // A mind map's outline: every line is a topic, except directives above the central topic.
    if (outline && !(!outline.topics.length && !indent && /^(title|theme|direction|spacing|kind)(\s+|$)/.test(text) && !/^\w+\s*:/.test(text)) && !/^layout\s*\{\s*\}?$/.test(text)) {
      try {
        outlineLine(outline, c, text, { line: lineNo, indent, scope: null }, root, diagnostics);
      } catch (e) {
        if (e instanceof ParseError) err(lineNo, e.col, e.message, commentCol ? ((e.hint ?? '') + commentHint).trim() : e.hint);
        else throw e;
      }
      continue;
    }
    try {
      if (seq && sequenceLine(text, c, base, stack, current, lineNo)) continue;

      // layout block
      if (/^layout\s*\{\s*$/.test(text) || /^layout\s*\{\s*\}$/.test(text)) {
        if (stack.length) throw new ParseError('The layout block must be at the top level, not inside a group', 1, 'Move the layout block after the last group\'s closing "}" (it is usually the last thing in the file).');
        const st: LayoutStmt = { ...base, kind: 'layout', endLine: lineNo, entries: [] };
        root.push(st);
        if (!text.endsWith('}')) layout = st;
        continue;
      }

      // directives
      const dm = (seq ? /^(kind|title|direction|theme|spacing|autonumber|mirror)(\s+|$)/ : /^(kind|title|direction|theme|spacing)(\s+|$)/).exec(text);
      // A bare `kind` is a node of that name (as it was before kind lines existed), not a kind line missing its value.
      if (dm && !/^\w+\s*(:|->|<-|--|\.\.|=>|==|&|\[)/.test(text) && text !== 'kind') {
        const name = dm[1] as DirectiveStmt['name'];
        c.pos = dm[0].length;
        const value = c.label('');
        if (!value && name !== 'autonumber') throw new ParseError(`"${name}" needs a value`, c.col, directiveHint(name));
        if (stack.length && name !== 'title')
          throw new ParseError(`"${name}" must be at the top level`, 1, `Move the ${name} line to the top of the file, outside every group${seq ? ' and frame' : ''}.`);
        if (name === 'kind' && value.toLowerCase() === 'sequence') seq = true;
        current().push({ ...base, kind: 'directive', name, value });
        if (name === 'kind' && value.trim().toLowerCase() === 'mindmap' && !outline) outline = { topics: [], stack: [], firstChild: new Map() };
        continue;
      }

      // groups
      const gm = /^(group|lane)\s+/.exec(text);
      // `group`/`lane` followed by an arrow, ":", "&" or "[" is a node of that name, not a block.
      const after = text.slice(gm?.[0].length ?? 0);
      if (gm && !/^(:|&|\[)/.test(after) && !ARROWS.some((a) => after.startsWith(a))) {
        const word = gm[1];
        c.pos = gm[0].length;
        const id = c.id();
        if (!id)
          throw new ParseError(
            `Expected a ${word} id after "${word}"`,
            c.col,
            word === 'lane' ? 'Example: lane support "Support" {' : 'Example: group backend "Backend services" {',
          );
        c.ws();
        let label: string | undefined;
        if (c.peek('"')) label = c.quoted();
        else if (c.eat(':')) label = c.label('[{');
        c.ws();
        let attrs: Attrs = {};
        if (c.peek('[')) attrs = c.attrs();
        c.ws();
        if (!c.eat('{')) throw new ParseError(`Expected "{" to open ${word} "${id}"`, c.col, `Example: ${word} ${id} "Label" {`);
        c.ws();
        if (seq && stack.some((b) => b.kind === 'frame'))
          throw new ParseError('A group (participant box) can\'t be inside a frame', 1, 'Declare boxes and their participants at the top, before the messages.');
        const st: GroupStmt = { ...base, kind: 'group', ...(word === 'lane' ? { keyword: 'lane' as const } : {}), id, label, attrs, endLine: lineNo, body: [] };
        current().push(st);
        if (c.eat('}')) {
          if (!c.eol()) throw new ParseError('Unexpected text after "}"', c.col, 'An empty group is "group id {}"; put what follows on its own line.');
          continue;
        }
        if (!c.eol()) throw new ParseError('Unexpected text after "{"', c.col, 'Put each group member on its own line.');
        stack.push(st);
        continue;
      }

      // `note right of x: text` (Mermaid, PlantUML): a note is a node of its own here.
      const note = (kind === 'state' || kind === 'class') && /^note\s+(?:(left|right|top|bottom|over)\s+)?(?:of|for)\s+([A-Za-z_][\w.-]*)\s*:?\s*(.*)$/.exec(text);
      if (note) {
        const target = note[2];
        const body = note[3].replace(/^"|"$/g, '') || 'note';
        const nid = `${target.replace(/\./g, '_')}_note`;
        throw new ParseError(
          'Notes are nodes of their own',
          1,
          `Write the note as a node with a dotted line to ${target}: ${nid}: "${body.replace(/"/g, '\\"')}" [shape: note], then ${nid} .. ${target}`,
        );
      }
      if (kind === 'state' && /^state\s+(?:"|[A-Za-z_])/.test(text) && !/^state\s*(:|->|<-|--|\.\.|=>|==|&|\[)/.test(text)) {
        const m = /^state\s+(?:"([^"]*)"\s+as\s+)?([A-Za-z_][\w-]*)/.exec(text);
        const id = m?.[2] ?? 'composite';
        throw new ParseError(
          'Write states without "state"',
          1,
          /\{\s*$/.test(text)
            ? `A composite state is a group: group ${id}${m?.[1] ? ` "${m[1]}"` : ''} {, with its states and transitions inside.`
            : `Declare a state as ${id}${m?.[1] ? `: ${m[1]}` : ''}; <<choice>>, <<fork>> and <<join>> are [choice], [fork], [join].`,
        );
      }
      // `interface Drawable {`, `abstract class Shape`: the keyword is the class's stereotype.
      let classKeyword: string | undefined;
      if (kind === 'class') {
        const km = /^(abstract\s+class|class|interface|enum)\s+(?=[A-Za-z_])/.exec(text);
        if (km && !/^\w+\s*(:|->|<-|--|\.\.|=>|==|&|\[)/.test(text)) {
          classKeyword = km[1].startsWith('abstract') ? 'abstract' : km[1] === 'class' ? '' : km[1];
          c.pos = km[0].length;
        }
      }

      // nodes and edges
      const refs: string[][] = [];
      const ops: ArrowOp[] = [];
      const readRef = () => {
        const ids: string[] = [];
        for (;;) {
          c.ws();
          // `[*]`: a state machine's start (as a source) or final state (as a target).
          const id = kind === 'state' && c.eat(START) ? START : c.id();
          if (!id)
            throw new ParseError(
              ids.length || refs.length ? 'Expected a node id' : `Cannot parse "${text}"`,
              c.col,
              c.peek(START)
                ? '"[*]" is a state machine\'s start and end: put "kind state" on the first line.'
                : ids.length || refs.length
                  ? 'Node ids start with a letter or "_" and contain letters, digits, "_", "-" or ".".'
                  : 'A line is a node ("id: Label"), an edge ("a -> b"), a group ("group id {"), or a directive (title, direction, theme).',
            );
          ids.push(id);
          c.ws();
          if (!c.eat('&')) break;
        }
        refs.push(ids);
      };
      readRef();
      c.ws();
      let op = c.arrow();
      while (op) {
        ops.push(op);
        readRef();
        c.ws();
        op = c.arrow();
      }
      let label: string | undefined;
      let attrs: Attrs = {};
      c.ws();
      if (c.eat(':')) {
        label = kind === 'state' && ops.length ? c.transitionLabel() : c.label('[{');
        if (!label && commentCol && c.eol())
          diagnostics.push({
            severity: 'warning',
            line: lineNo,
            col: commentCol,
            message: 'Empty label: the text after ":" is a comment',
            hint: `Quote a label that starts with "#" or "//": ${text} "${raw.slice(commentCol - 1).trim().replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`,
          });
      }
      c.ws();
      const attrsAt = c.peek('[') ? c.pos : -1;
      if (attrsAt >= 0) attrs = c.attrs(seq && ops.length ? SEQ_EDGE_FLAGS : []);
      if (classKeyword) attrs = { [classKeyword]: 'true', ...attrs };
      if (classKeyword !== undefined && (ops.length || refs[0].length > 1)) throw new ParseError(`"${text.split(/\s/)[0]}" only starts a class declaration`, 1, 'Declare the class on its own line (interface Drawable { … }), then write its relationships: Circle -> Drawable [rel: implements].');
      if (!c.eol()) {
        const restAt = c.pos;
        const col = c.col;
        const op = attrsAt >= 0 ? c.arrow() : null;
        if (op) {
          // `user [shape: person] -> api`: attributes in the middle of a line that goes on as an edge.
          const head = text.slice(0, restAt).trim();
          const rest = text.slice(restAt).trim();
          const attrText = text.slice(attrsAt, restAt).trim();
          const single = ops.length === 0 && refs[0].length === 1;
          throw new ParseError(
            `Attributes before "${op}"`,
            col,
            single
              ? `Attributes go at the end of an edge line; declare the node on its own line: ${head}, then write the edge: ${refs[0][0]} ${rest}`
              : `Attributes go at the end of an edge line, e.g. ${text.slice(0, attrsAt).trim()} ${rest} ${attrText}`,
          );
        }
        if (c.peek('{') && ops.length === 0 && refs[0].length === 1) {
          // A table: `users: Users {` opens a body of rows; `teams { id: uuid [pk] }` is a one-line body.
          const openCol = c.col;
          c.eat('{');
          const st: NodeStmt = { ...base, kind: 'node', id: refs[0][0], label, attrs, rows: [], endLine: lineNo };
          current().push(st);
          const rest = c.rest();
          if (!rest.trim()) {
            table = st;
            continue;
          }
          const close = closingBrace(rest);
          if (close < 0)
            throw new ParseError(
              `${bodyWord(kind)} "${st.id}" has ${kind === 'class' ? 'members' : kind === 'state' ? 'activities' : 'rows'} after "{"`,
              openCol,
              kind === 'class'
                ? `Put each member on its own line and close the class with "}" on its own line, or write a one-line class as ${st.id} { +x: int; +run(): void }.`
                : kind === 'state'
                  ? `Put each activity on its own line and close the state with "}" on its own line, or write ${st.id} { entry / start; exit / stop }.`
                  : `Put each row on its own line and close the table with "}" on its own line, or write a one-line table as ${st.id} { id: uuid [pk]; name: text }.`,
            );
          const bodyCol = c.col;
          for (const r of splitInlineRows(rest.slice(0, close))) addRow(st, r.text, bodyCol + r.at, lineNo, indent);
          if (rest.slice(close + 1).trim())
            err(lineNo, bodyCol + close + 1, 'Unexpected text after "}"', `A one-line table ends at its "}": ${st.id} { id: uuid [pk]; name: text }. Put what follows on its own line.`);
          continue;
        }
        if (c.peek('{'))
          throw new ParseError('Unexpected "{"', c.col, 'Use square brackets for attributes, e.g. api: API [shape: rounded]; use "group id {" for groups. Only a single node can have a { … } body of rows (a table).');
        throw new ParseError(`Unexpected "${c.rest()}"`, c.col, 'Quote labels that contain "[" or other special characters.');
      }
      if (ops.length === 0) {
        if (refs[0].length > 1) throw new ParseError('"&" can only be used in edges', 1, 'Example: a -> b & c');
        current().push({ ...base, kind: 'node', id: refs[0][0], label, attrs });
      } else {
        current().push({ ...base, kind: 'edge', refs, ops, label, attrs });
      }
    } catch (e) {
      // A comment cut the line short (`[note: # x]`): say so, since the line looks complete in the editor.
      if (e instanceof ParseError) {
        // Sequence statements in a graph: say which kind they belong to.
        const hint = seq && /(?:-->>?|->>|--?[x)])/.test(text)
          ? `Mermaid's arrows aren't Diagrammar's: write "a -> b: call" for a call, "b ..> a: reply" for a reply, and add [async] for an open arrow.`
          : !seq && SEQUENCE_WORDS.test(text) && !((kind === 'state' || kind === 'class') && /^note\b/i.test(text))
            ? `Frames, notes and activations belong to sequence diagrams: put "kind sequence" on the first line (diagram_syntax {kind: "sequence"} has the syntax).`
            : kind === 'class' ? classHint(text) ?? e.hint : e.hint;
        err(lineNo, e.col, e.message, commentCol ? ((hint ?? '') + commentHint).trim() : hint);
      } else throw e;
    }
  }
  if (table) {
    err(table.line, table.indent.length + 1, `${bodyWord(kind)} "${table.id}" is never closed`, `Add a line with "}" after its last ${kind === 'class' ? 'member' : kind === 'state' ? 'activity' : 'row'}.`);
    table.endLine = lines.length;
  }
  for (const g of stack)
    if (g.kind === 'frame') err(g.line, g.indent.length + 1, `"${g.op}" frame is never closed`, 'Add a line with "}" after its messages.');
    else err(g.line, g.indent.length + 1, `${g.keyword === 'lane' ? 'Lane' : 'Group'} "${g.id}" is never closed`, 'Add a line with "}" after its members.');
  if (layout) err(layout.line, 1, 'The layout block is never closed', 'Add a line with "}" after the layout entries.');
  if (outline) finishOutline(outline);
  return { statements: root, diagnostics, lines };
}

/** Index of the `}` that closes a one-line table body: the first outside quotes and `[…]`, or -1. */
function closingBrace(body: string): number {
  let depth = 0;
  let inQ = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (inQ) {
      if (ch === '\\') i++;
      else if (ch === '"') inQ = false;
    } else if (ch === '"') inQ = true;
    else if (ch === '[' || ch === '(' || ch === '{') depth++;
    else if (ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === '}') {
      if (!depth) return i;
      depth--;
    }
  }
  return -1;
}

/** A hint for Java/TypeScript-style class lines: generics in the id, `extends`/`implements` clauses. */
function classHint(text: string): string | undefined {
  const t = text.replace(/^(abstract\s+class|class|interface|enum)\s+/, '');
  const gen = /^([A-Za-z_]\w*)\s*(<[^>]*>)/.exec(t);
  if (gen) return `Generics go in the label, the id stays plain: ${gen[1]}: ${gen[1]}${gen[2]}${/\{\s*$/.test(text) ? ' {' : ''}`;
  const ext = /^([A-Za-z_]\w*)\s+(extends|implements)\s+([A-Za-z_][\w, ]*)/.exec(t);
  if (ext)
    return `Relationships are edges: declare ${ext[1]} on its own line, then ${ext[3]
      .split(/\s*,\s*/)
      .filter(Boolean)
      .map((p) => `${ext[1]} -> ${p} [rel: ${ext[2]}]`)
      .join(', ')}.`;
  return undefined;
}

/** What a node with a `{ … }` body is called in diagnostics. */
const bodyWord = (kind: string) => (kind === 'class' ? 'Class' : kind === 'state' ? 'State' : 'Table');

// ---------------------------------------------------------------------------
// Mind map outlines
// ---------------------------------------------------------------------------

interface OutlineTopic {
  stmt: NodeStmt;
  width: number;
  parent: OutlineTopic | null;
  explicitId: string | null;
}

interface Outline {
  topics: OutlineTopic[];
  /** The open topics, outermost first: a line goes under the last one indented less than it. */
  stack: OutlineTopic[];
  /** Each topic's first child, whose indent its other children should match. */
  firstChild: Map<OutlineTopic, OutlineTopic>;
}

/**
 * A topic's own id before its text: lowercase, as ids are written (`mkt: Marketing`). A capitalized word before a
 * colon is part of the text (`Cost: $5`, `Q1: plan`), which notes are full of.
 */
const TOPIC_ID = /^([a-z_][a-z0-9_]*(?:[-.][a-z0-9_]+)*)[ \t]*:(?=[ \t]|$)/;

/** One line of a mind map: `[id:] Topic text [attrs]`, placed in the tree by its indent. */
function outlineLine(o: Outline, c: Cursor, text: string, base: { line: number; indent: string; scope: null }, root: Statement[], diagnostics: Diagnostic[]) {
  let explicitId: string | null = null;
  const idm = TOPIC_ID.exec(text);
  if (idm) {
    explicitId = idm[1];
    c.pos = idm[0].length;
  }
  c.ws();
  let label = c.peek('[') ? '' : c.label('[');
  let attrs: Attrs = {};
  c.ws();
  const quoteHint = 'Quote topic text that contains "[" or "]", e.g. "Budget [draft]" [color: red]; attributes look like [color: red].';
  if (c.peek('[')) {
    try {
      attrs = c.attrs();
    } catch (e) {
      if (e instanceof ParseError) throw new ParseError(e.message, e.col, quoteHint);
      throw e;
    }
  }
  if (!c.eol()) throw new ParseError(`Unexpected "${c.rest()}"`, c.col, c.peek('"') ? 'Quote the whole topic text, e.g. "Budget: Q1 \\"draft\\"", or leave the quotes out.' : quoteHint);
  if (!label) {
    if (!explicitId) throw new ParseError('A topic needs text', c.offset + 1, 'Write the topic before its attributes, e.g. Marketing [color: purple].');
    label = explicitId;
  }
  const width = indentWidth(base.indent);
  while (o.stack.length && o.stack[o.stack.length - 1].width >= width) o.stack.pop();
  let parent: OutlineTopic | null = o.stack.length ? o.stack[o.stack.length - 1] : null;
  let forced = false;
  const rootTopic = o.topics[0];
  if (!parent && rootTopic) {
    const r = rootTopic.stmt;
    diagnostics.push({
      severity: 'error',
      line: base.line,
      col: base.indent.length + 1,
      message: 'A mind map has one central topic',
      hint: `The least indented line is the central topic ("${(r.label ?? r.id).replace(/\n/g, ' ')}" on line ${r.line}); indent this line further than it, under the topic it belongs to.`,
    });
    parent = rootTopic;
    forced = true;
  }
  const stmt: NodeStmt = { ...base, kind: 'node', id: explicitId ?? '', label, attrs, topic: { parent: null, implicitId: !explicitId, width } };
  const t: OutlineTopic = { stmt, width, parent, explicitId };
  if (parent) {
    const first = o.firstChild.get(parent);
    if (!first) o.firstChild.set(parent, t);
    else if (first.width !== width && !forced)
      diagnostics.push({
        severity: 'warning',
        line: base.line,
        col: base.indent.length + 1,
        message: `"${label.replace(/\n/g, ' ')}" is indented differently from the topics beside it`,
        hint: `It goes under "${(parent.stmt.label ?? '').replace(/\n/g, ' ')}" (line ${parent.stmt.line}); indent it like "${(first.stmt.label ?? '').replace(/\n/g, ' ')}" on line ${first.stmt.line} (${first.width} spaces), or further to put it under another topic.`,
      });
  }
  if (/^[A-Za-z_][\w.-]*\s*(->|<-|<->|--|\.\.>|=>)\s*[A-Za-z_]/.test(label))
    diagnostics.push({
      severity: 'warning',
      line: base.line,
      col: base.indent.length + 1,
      message: 'Mind maps have no arrows: this line is a topic',
      hint: 'A topic hangs off the topic above it that is indented less; to show a flow or links between things, use a graph (leave the kind line out).',
    });
  o.topics.push(t);
  o.stack.push(t);
  root.push(stmt);
}

/** Give topics without an id one from their label (unique, explicit ids first), and record each one's parent. */
function finishOutline(o: Outline) {
  const taken = new Set<string>();
  for (const t of o.topics) if (t.explicitId) taken.add(t.explicitId);
  for (const t of o.topics) if (!t.explicitId) t.stmt.id = uniqueTopicId(t.stmt.label ?? 'topic', taken);
  for (const t of o.topics) t.stmt.topic!.parent = t.parent ? t.parent.stmt.id : null;
}

function directiveHint(name: string) {
  switch (name) {
    case 'direction':
      return 'Use one of: right, down, left, up.';
    case 'theme':
      return 'Use one of: default, dark, mono, sketch.';
    case 'spacing':
      return 'A number such as 1 (default), 0.8 (tighter) or 1.5 (looser).';
    case 'kind':
      return `What the diagram draws: one of ${DIAGRAM_KINDS.join(', ')} (graph is the default).`;
    case 'mirror':
      return 'Use "mirror on" (participants drawn again at the bottom), "mirror off", or "mirror auto" (the default).';
    default:
      return 'Example: title "My system"';
  }
}

const SEQUENCE_WORDS = /^(?:(?:alt|opt|loop|par|break|critical)\s+["\w{]|\}\s*(?:else|and|option)\b|note\s+(?:over|left|right)\b|(?:activate|deactivate)\s+\w)/i;

const FRAME_RE = new RegExp(`^(${FRAME_OPS.join('|')})(?=\\s|\\{|$)`);
/** The word that starts a further section of each frame operator. */
export const BRANCH_WORD: Partial<Record<FrameOp, 'else' | 'and' | 'option'>> = { alt: 'else', par: 'and', critical: 'option' };

/**
 * Lines only sequence diagrams have: frames (`alt "x" {`), their further sections (`} else "y" {`), notes and
 * activations. Returns false for anything else (nodes, edges, groups, directives), which the caller reads as usual.
 */
function sequenceLine(
  text: string,
  c: Cursor,
  base: { line: number; indent: string; scope: string | null },
  stack: (GroupStmt | FrameStmt)[],
  current: () => Statement[],
  lineNo: number,
): boolean {
  // `alt: Label` and `loop -> x` stay a node and an edge.
  if (/^\w+\s*(:|->|<-|--|\.\.|=>|==|&)/.test(text)) return false;

  const fm = FRAME_RE.exec(text);
  if (fm) {
    const op = fm[1] as FrameOp;
    c.pos = op.length;
    c.ws();
    let id: string | undefined;
    // An id comes before a quoted label: `loop retry "3 times" {`.
    const save = c.pos;
    const maybe = c.id();
    if (maybe && /^[ \t]+"/.test(c.rest())) id = maybe;
    else c.pos = save;
    c.ws();
    const label = c.peek('{') || c.peek('[') ? undefined : c.label('[{') || undefined;
    c.ws();
    const attrs = c.peek('[') ? c.attrs() : {};
    c.ws();
    if (!c.eat('{'))
      throw new ParseError(
        `Expected "{" to open the ${op} frame`,
        c.col,
        `Example: ${op} "${op === 'loop' ? 'every 5s' : 'card ok'}" {${c.eol() && !label ? `; to name a participant "${op}", declare it with a label: ${op}: ${op[0].toUpperCase()}${op.slice(1)}` : ''}`,
      );
    c.ws();
    const inline = c.eat('}');
    if (!c.eol()) throw new ParseError(`Unexpected text after "${inline ? '}' : '{'}"`, c.col, 'Put each message on its own line.');
    if (stack.some((b) => b.kind === 'group'))
      throw new ParseError(`A ${op} frame can't be inside a group`, 1, 'Groups are participant boxes; close the group before the messages and frames.');
    const st: FrameStmt = { ...base, kind: 'frame', op, ...(id ? { id } : {}), label, attrs, endLine: lineNo, body: [] };
    current().push(st);
    if (!inline) stack.push(st);
    return true;
  }

  const bm = /^\}\s*(else|and|option)\b/.exec(text);
  if (bm) {
    const word = bm[1] as BranchStmt['word'];
    const top = stack[stack.length - 1];
    if (!top || top.kind !== 'frame') throw new ParseError(`"} ${word}" outside a frame`, 1, `Use it to start another section of an alt, par or critical frame: alt "ok" { … } ${word} "not ok" { … }`);
    const want = BRANCH_WORD[top.op];
    if (!want)
      throw new ParseError(
        `A ${top.op} frame has one section`,
        1,
        `Only alt (} else), par (} and) and critical (} option) have more; close the ${top.op} with "}" and start another frame, or make it an alt.`,
      );
    if (word !== want)
      throw new ParseError(`A ${top.op} frame's sections are split with "} ${want}", not "} ${word}"`, 1, `Write: } ${want} "label" {`);
    c.pos = bm[0].length;
    c.ws();
    const label = c.peek('{') ? undefined : c.label('{') || undefined;
    c.ws();
    if (!c.eat('{')) throw new ParseError(`Expected "{" after "} ${word}"`, c.col, `Example: } ${word} "declined" {`);
    if (!c.eol()) throw new ParseError('Unexpected text after "{"', c.col, 'Put each message on its own line.');
    top.body.push({ ...base, kind: 'branch', word, label });
    return true;
  }

  const nm = /^note\s+(over|left\s+of|right\s+of)(?=[\s:,]|$)/i.exec(text);
  if (nm) {
    const position = nm[1].toLowerCase().replace(/\s+/, ' ') as NotePosition;
    c.pos = nm[0].length;
    const targets: string[] = [];
    for (;;) {
      c.ws();
      const id = c.id();
      if (!id) throw new ParseError('Expected a participant id', c.col, `Example: note ${position} api: text${position === 'over' ? ' (or note over api, db: text)' : ''}`);
      targets.push(id);
      c.ws();
      if (!c.eat(',')) break;
    }
    c.ws();
    if (!c.eat(':')) throw new ParseError('Expected ":" before the note\'s text', c.col, `Example: note ${position} ${targets.join(', ')}: text`);
    const noteText = c.label('[');
    c.ws();
    const attrs = c.peek('[') ? c.attrs() : {};
    if (!c.eol()) throw new ParseError(`Unexpected "${c.rest()}"`, c.col, 'Quote a note that contains "[".');
    if (!noteText) throw new ParseError('The note has no text', c.col, `Example: note ${position} ${targets.join(', ')}: text`);
    if (position !== 'over' && targets.length > 1)
      throw new ParseError(`"note ${position}" takes one participant`, 1, `Use "note over ${targets.join(', ')}" to span several.`);
    current().push({ ...base, kind: 'note', position, targets, text: noteText, attrs });
    return true;
  }

  if (/^\}/.test(text))
    throw new ParseError(`Unexpected "${text}"`, 1, 'A frame\'s next section starts with "} else "label" {" (alt), "} and" (par) or "} option" (critical); a lone "}" closes a frame or group.');
  const badNote = /^note\s+(\w+)/i.exec(text);
  if (badNote && !/^note\s*(:|->|<-|--|\.\.|=>|==|&|\[)/i.test(text))
    throw new ParseError(`Notes go "over", "left of" or "right of" participants, not "${badNote[1]}"`, 6, `Example: note over api: text, note left of user: text`);
  if (/^(activate|deactivate)$/.test(text)) throw new ParseError(`"${text}" needs a participant`, text.length + 1, `Example: ${text} api`);

  const am = /^(activate|deactivate)\s+/.exec(text);
  if (am) {
    c.pos = am[0].length;
    const target = c.id();
    if (!target) throw new ParseError(`Expected a participant id after "${am[1]}"`, c.col, `Example: ${am[1]} api`);
    if (!c.eol()) throw new ParseError(`Unexpected "${c.rest()}"`, c.col, `Example: ${am[1]} api`);
    current().push({ ...base, kind: 'activation', on: am[1] === 'activate', target });
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Model building
// ---------------------------------------------------------------------------

const NODE_ATTRS = ['shape', 'icon', 'sublabel', 'color', 'fill', 'stroke', 'text', 'width', 'height', 'link', 'note'];
/** What a mind map topic takes (no sublabel: a topic is one line of the outline). */
const TOPIC_ATTRS = NODE_ATTRS.filter((k) => k !== 'sublabel');
const EDGE_ATTRS = ['style', 'color', 'thickness', 'arrow', 'start', 'card', 'from', 'to'];
const GROUP_ATTRS = ['kind', 'icon', 'color', 'fill', 'stroke'];
export const ARROW_HEADS: ArrowHead[] = ['none', 'arrow', 'open', 'diamond', 'circle', 'triangle', 'hollow-diamond', ...CROWS_FOOT];
export const THEMES = ['default', 'dark', 'mono', 'sketch'];

const DIRECTION_ALIASES: Record<string, Direction> = {
  right: 'right',
  lr: 'right',
  horizontal: 'right',
  down: 'down',
  td: 'down',
  tb: 'down',
  vertical: 'down',
  left: 'left',
  rl: 'left',
  up: 'up',
  bt: 'up',
};

export function* walk(statements: Statement[]): Generator<Statement> {
  for (const s of statements) {
    yield s;
    if (s.kind === 'group' || s.kind === 'frame') yield* walk(s.body);
  }
}

export function parse(source: string): ParseResult {
  const { statements, diagnostics, lines } = parseStatements(source);
  const diagram: Diagram = {
    kind: 'graph',
    direction: 'right',
    theme: 'default',
    spacing: 1,
    nodes: [],
    edges: [],
    groups: [],
    positions: {},
    diagnostics,
  };
  const err = (line: number, message: string, hint?: string, col = 1) =>
    diagnostics.push({ severity: 'error', line, col, message, hint });
  const warn = (line: number, message: string, hint?: string, col = 1) =>
    diagnostics.push({ severity: 'warning', line, col, message, hint });

  const nodes = new Map<string, DiagramNode>();
  const groups = new Map<string, DiagramGroup>();
  // In `kind er` nodes are tables unless they say otherwise, in `kind class` classes. Read ahead, so a node above
  // the kind line is one too.
  const firstKind = statements.find((s): s is DirectiveStmt => s.kind === 'directive' && s.name === 'kind');
  const kindName = firstKind && isDiagramKind(firstKind.value.trim().toLowerCase()) ? firstKind.value.trim().toLowerCase() : 'graph';
  const er = kindName === 'er';
  // The kind decides which attributes nodes and edges take.
  const kind = kindName;
  const kindLine = firstKind && isDiagramKind(firstKind.value.trim().toLowerCase()) ? firstKind : undefined;
  const nodeAttrs =
    kindName === 'class'
      ? [...NODE_ATTRS, 'stereotype', ...CLASS_FLAGS]
      : kindName === 'state'
        ? [...NODE_ATTRS, ...STATE_FLAGS]
        : kindName === 'c4'
          ? [...NODE_ATTRS, ...C4_NODE_ATTRS]
          : NODE_ATTRS;
  const edgeAttrs = kindName === 'c4' ? [...EDGE_ATTRS, ...C4_EDGE_ATTRS] : EDGE_ATTRS;
  let directionSet = false;
  let outOfOutline = false;

  const checkAttrs = (line: number, attrs: Attrs, allowed: string[], what: string) => {
    for (const k of Object.keys(attrs)) {
      if (allowed.includes(k)) continue;
      const c4Key = kind !== 'c4' && (what === 'edge' ? C4_EDGE_ATTRS : what === 'node' ? C4_NODE_ATTRS : []).includes(k);
      warn(line, `Unknown ${what} attribute "${k}"`, c4Key ? `"${k}" is a C4 attribute: put "kind c4" on the first line to draw a C4 diagram, or remove it.` : suggestOr(k, allowed, `Known ${what} attributes: ${allowed.join(', ')}.`));
    }
    for (const k of ['color', 'fill', 'stroke', 'text']) {
      if (attrs[k] && allowed.includes(k) && !isColor(attrs[k]))
        warn(line, `"${attrs[k]}" is not a color`, suggestOr(attrs[k].startsWith('#') ? '' : attrs[k], PALETTE_NAMES, `Use a hex color like #2563eb or one of: ${PALETTE_NAMES.join(', ')}.`));
    }
  };


  // Pass 1: declarations
  let seenLayout = false;
  const seqDirectives: DirectiveStmt[] = [];
  for (const s of walk(statements)) {
    if (kind === 'mindmap' && (s.kind === 'group' || s.kind === 'edge' || (s.kind === 'node' && !s.topic)) && !outOfOutline) {
      outOfOutline = true;
      err(s.line, 'Mind map topics go after the kind line', 'Put "kind mindmap" on the first line, then the central topic, then its branches indented under it, one topic per line.');
    }
    if (s.kind === 'directive') {
      const v = s.value.trim();
      if (s.name === 'title') diagram.title = v;
      else if (s.name === 'kind') {
        const k = v.toLowerCase();
        if (diagram.kindSet) err(s.line, 'The diagram already has a kind', 'Keep one kind line at the top of the file; split different kinds into separate diagrams.');
        else if (isDiagramKind(k)) {
          diagram.kind = k;
          diagram.kindSet = true;
        } else err(s.line, `Unknown diagram kind "${v}"`, suggestOr(k, DIAGRAM_KINDS, `Use one of: ${DIAGRAM_KINDS.join(', ')}; or leave the kind line out for a graph.`));
      } else if (s.name === 'direction') {
        const d = DIRECTION_ALIASES[v.toLowerCase()];
        if (kind === 'mindmap') warn(s.line, 'Mind maps are drawn two-sided: direction is ignored', 'Remove the direction line; branches go to the right and the left of the central topic.');
        if (d) {
          diagram.direction = d;
          directionSet = true;
        }
        else err(s.line, `Unknown direction "${v}"`, suggestOr(v, Object.keys(DIRECTION_ALIASES), 'Use one of: right, down, left, up.'));
      } else if (s.name === 'theme') {
        if (THEMES.includes(v)) {
          diagram.theme = v;
          diagram.themeSet = true;
        }
        else warn(s.line, `Unknown theme "${v}"`, suggestOr(v, THEMES, `Use one of: ${THEMES.join(', ')}.`));
      } else if (s.name === 'spacing') {
        const n = Number(v);
        if (Number.isFinite(n) && n > 0 && n <= 5) diagram.spacing = n;
        else err(s.line, `Invalid spacing "${v}"`, 'Use a number between 0.3 and 5, e.g. 1.5.');
      } else if (s.name === 'autonumber' || s.name === 'mirror') {
        seqDirectives.push(s);
      }
    } else if (s.kind === 'group') {
      if (groups.has(s.id) || nodes.has(s.id)) {
        err(s.line, `Duplicate id "${s.id}"`, 'Every node and group needs a unique id.');
        continue;
      }
      checkAttrs(s.line, s.attrs, GROUP_ATTRS, 'group');
      const kind = s.attrs.kind?.trim().toLowerCase();
      if (s.attrs.kind !== undefined && !isGroupKind(kind))
        warn(
          s.line,
          `Unknown group kind "${s.attrs.kind}"`,
          suggestOr(kind ?? '', GROUP_KINDS, `Use one of: ${GROUP_KINDS.join(', ')}; or leave kind out for a plain group.`),
        );
      groups.set(s.id, {
        id: s.id,
        label: s.label ?? s.id,
        parent: s.scope,
        color: s.attrs.color,
        fill: s.attrs.fill,
        stroke: s.attrs.stroke,
        ...(s.attrs.icon ? { icon: s.attrs.icon } : {}),
        ...(isGroupKind(kind) ? { kind } : {}),
        ...(s.keyword === 'lane' ? { lane: true } : {}),
        line: s.line,
        attrs: s.attrs,
      });
    } else if (s.kind === 'node') {
      if (groups.has(s.id) || nodes.has(s.id)) {
        err(s.line, `Duplicate id "${s.id}"`, `"${s.id}" is already declared on line ${(nodes.get(s.id) ?? groups.get(s.id))!.line}. Add attributes to that line instead.`);
        continue;
      }
      checkAttrs(s.line, s.attrs, kind === 'mindmap' && s.topic ? TOPIC_ATTRS : nodeAttrs, kind === 'mindmap' && s.topic ? 'topic' : 'node');
      if (kind === 'c4' && s.attrs.c4 !== undefined)
        for (const k of ['icon', 'shape', 'sublabel'])
          if (s.attrs[k] !== undefined)
            warn(s.line, `A C4 element doesn't draw "${k}"`, `Remove ${k}; a C4 element is drawn from its c4 type, name, tech and description. For a ${k === 'sublabel' ? 'second line' : k}, drop c4 and draw a plain node.`);
      const rows = s.rows?.map(({ indent: _, ...r }) => r);
      if (rows && s.attrs.shape && kindName === 'state') {
        // A state's body is its activities, drawn in any shape that has room for them.
      } else if (rows && s.attrs.shape && kindName === 'class' && s.attrs.shape.toLowerCase() !== 'class')
        warn(s.line, `"${s.id}" has a { … } body, so it's drawn as a class, not a ${s.attrs.shape}`, `Remove [shape: ${s.attrs.shape}], or remove the body to draw a ${s.attrs.shape}.`);
      else if (rows && s.attrs.shape && kindName !== 'class' && s.attrs.shape.toLowerCase() !== 'table')
        warn(s.line, `"${s.id}" has a { … } body, so it's drawn as a table, not a ${s.attrs.shape}`, `Remove [shape: ${s.attrs.shape}], or remove the body to draw a ${s.attrs.shape}.`);
      // `a: A { shape: x }` is a table with a row "shape"; more likely attributes in the wrong brackets.
      if (rows?.length && s.endLine === s.line && kindName === 'graph' && rows.every((r) => NODE_ATTRS.includes(r.name.toLowerCase()) && r.type && !r.pk && !r.fk))
        warn(
          s.line,
          `"${s.id}" is drawn as a table with a row "${rows[0].name}"`,
          `Use square brackets for attributes, e.g. ${s.id}: ${s.label ?? s.id} [${rows.map((r) => `${r.name}: ${r.type}`).join(', ')}]; a { … } body lists a table's rows.`,
        );
      const seen = new Map<string, number>();
      for (const r of kindName === 'state' ? [] : (rows ?? [])) {
        if (kindName === 'class') {
          // Overloads share a name; the same name and parameters twice is a slip.
          const key = `${r.name}(${r.params ?? '-'})`;
          if (seen.has(key)) warn(r.line, `Duplicate member "${r.name}" in class "${s.id}"`, `"${r.name}" is already on line ${seen.get(key)}; give each member its own name (methods may share one with different parameters).`);
          else seen.set(key, r.line);
          continue;
        }
        if (r.pk && r.nullable) warn(r.line, `Row "${r.name}" is a primary key and nullable`, `A primary key can't be null: drop "null" (or "pk") from ${s.id}.${r.name}.`);
        if (seen.has(r.name)) warn(r.line, `Duplicate row "${r.name}" in table "${s.id}"`, `"${r.name}" is already on line ${seen.get(r.name)}; give each column of a table its own name.`);
        else seen.set(r.name, r.line);
      }
      const node = makeNode(s.id, s.label, s.attrs, s.scope, s.line, true, (m, h) => err(s.line, m, h), rows, kindName);
      if (kind === 'c4') {
        const el = c4Element(s.attrs, (m, h) => warn(s.line, m, h), (m, h) => err(s.line, m, h));
        if (el) node.c4 = el;
      }
      if (kind === 'mindmap' && s.topic) node.topic = { parent: s.topic.parent, depth: 0, branch: -1 };
      nodes.set(s.id, node);
    } else if (s.kind === 'layout') {
      if (seenLayout) warn(s.line, 'More than one layout block', 'Merge them into one; later entries win.');
      seenLayout = true;
    }
  }

  // Pass 2: edges (creating implicit nodes). An end written `table.row` is that row of a table, unless a node has
  // exactly that id (ids may contain dots).
  const tableRef = (id: string): { node: string; row: string } | undefined => {
    if (nodes.has(id) || groups.has(id)) return undefined;
    for (let i = id.lastIndexOf('.'); i > 0; i = id.lastIndexOf('.', i - 1)) {
      const t = nodes.get(id.slice(0, i));
      if (t?.rows && t.shape === 'table') return { node: t.id, row: id.slice(i + 1) };
    }
    return undefined;
  };
  const ends = new Map<string, { node: string; row?: string }>();
  const pairCount = new Map<string, number>();
  const sequence = diagram.kind === 'sequence';
  /** The start or final pseudo-state of a scope, made on first use. */
  const pseudo = (scope: string | null, end: 'start' | 'final', line: number): string => {
    const id = pseudoId(scope, end);
    if (!nodes.has(id)) {
      const n = makeNode(id, '', {}, scope, line, false, () => {}, undefined, kindName);
      n.shape = end;
      nodes.set(id, n);
    }
    return id;
  };
  for (const s of walk(statements)) {
    if (s.kind !== 'edge') continue;
    checkAttrs(s.line, s.attrs, sequence ? [...edgeAttrs, ...SEQ_EDGE_FLAGS] : kindName === 'class' ? [...edgeAttrs, 'rel'] : edgeAttrs, sequence ? 'message' : 'edge');
    for (const ref of s.refs)
      for (const id of ref) {
        if (id === START) continue;
        const t = tableRef(id);
        if (t) {
          const table = nodes.get(t.node)!;
          if (table.rows!.some((r) => r.name === t.row)) ends.set(id, t);
          else {
            ends.set(id, { node: t.node });
            const rowNames = table.rows!.map((r) => r.name);
            const col = (lines[s.line - 1]?.indexOf(id) ?? -1) + 1 || 1;
            err(
              s.line,
              `Table "${t.node}" has no row "${t.row}"`,
              `${suggestOr(t.row, rowNames, '')} ${rowNames.length ? `Its rows: ${rowNames.slice(0, 30).join(', ')}.` : 'It has no rows yet.'} Add the row to the table's body, or point the edge at the table itself (${t.node}).`.trim(),
              col,
            );
          }
          continue;
        }
        if (!nodes.has(id) && !groups.has(id)) {
          // In an ER diagram `user.id` is almost always a row of a mistyped table, not a new table named "user.id".
          const tableIds = [...nodes.values()].filter((n) => n.rows && n.explicit).map((n) => n.id);
          if (er && id.includes('.') && tableIds.length) {
            const prefix = id.slice(0, id.lastIndexOf('.'));
            const guess = closest(prefix, tableIds);
            const col = (lines[s.line - 1]?.indexOf(id) ?? -1) + 1 || 1;
            warn(
              s.line,
              `No table "${prefix}": "${id}" is drawn as a new table`,
              `${guess ? `Did you mean ${guess}.${id.slice(prefix.length + 1)}? ` : ''}Edge ends are table ids or table.column; declare the table "${prefix}" with a { … } body, or fix the name.`,
              col,
            );
          }
          nodes.set(id, makeNode(id, undefined, {}, s.scope, s.line, false, () => {}, undefined, kindName));
        }
      }
    for (let i = 0; i < s.ops.length; i++) {
      const op = s.ops[i];
      const sem = arrowSemantics(op);
      for (const a of s.refs[i])
        for (const b of s.refs[i + 1]) {
          const [from, to] = sem.reverse ? [b, a] : [a, b];
          const key = `${from}->${to}`;
          const n = (pairCount.get(key) ?? 0) + 1;
          pairCount.set(key, n);
          if (from === START && to === START) {
            err(s.line, 'A transition from [*] to [*]', '[*] is the start as a source and a final state as a target: write [*] -> first_state and last_state -> [*].');
            continue;
          }
          const fe = from === START ? { node: pseudo(s.scope, 'start', s.line) } : ends.get(from);
          const te = to === START ? { node: pseudo(s.scope, 'final', s.line) } : ends.get(to);
          const edge: DiagramEdge = {
            id: n === 1 ? key : `${key}#${n}`,
            from: fe?.node ?? from,
            to: te?.node ?? to,
            ...(fe?.row ? { fromRow: fe.row } : {}),
            ...(te?.row ? { toRow: te.row } : {}),
            label: s.label || undefined,
            style: sem.style,
            arrowStart: sem.start,
            arrowEnd: sem.end,
            thickness: sem.thick ? 2.5 : 1.5,
            line: s.line,
            attrs: s.attrs,
          };
          applyEdgeAttrs(edge, s.attrs, (m, h) => err(s.line, m, h));
          applyCardinality(edge, s.attrs, er, op, nodes, (m, h) => err(s.line, m, h));
          applyRel(edge, s.attrs, kindName, (m, h) => err(s.line, m, h));
          if (kind === 'c4' && s.attrs.tech) edge.tech = s.attrs.tech;
          diagram.edges.push(edge);
        }
    }
  }

  if (kind === 'mindmap') {
    mindmapTree(nodes, diagram.edges);
    if (kindLine && !nodes.size)
      warn(kindLine.line, 'The mind map has no topics yet', 'Write the central topic on the line after the kind line, then its branches indented under it, one per line.');
  }
  // C4 diagrams read top-down (people above the systems they use), unless a direction line says otherwise.
  if (kind === 'c4' && !directionSet) diagram.direction = 'down';

  // Pass 3: layout (activity diagrams are always laid out automatically, in their lanes)
  for (const s of statements) {
    if (s.kind !== 'layout' || diagram.kind === 'activity') continue;
    if (sequence) {
      warn(
        s.line,
        "A sequence diagram's layout block is ignored",
        'Participants go left to right in the order they are declared and messages top to bottom in line order: reorder those lines (or use the reorder_node and move_edge edits) and remove the layout block.',
      );
      break;
    }
    if (kind === 'mindmap') {
      warn(s.line, 'Mind maps are laid out automatically: the layout block is ignored', 'Remove the layout block; to move a topic, indent it under another topic.');
      continue;
    }
    for (const e of s.entries) {
      if (!nodes.has(e.id)) {
        warn(e.line, `Layout entry for unknown node "${e.id}"`, groups.has(e.id) ? 'Groups are sized from their members; pin the members instead.' : 'Remove this line or declare the node.');
        continue;
      }
      diagram.positions[e.id] = { x: e.x, y: e.y };
    }
  }

  // Self-loops (a state that stays put) are fine: they're drawn as a small loop, so they get no warning.

  // Class diagrams (superclasses above) and state machines (start at the top) read top down, unless the file says.
  if (!directionSet && (kindName === 'class' || kindName === 'state')) diagram.direction = 'down';
  // A fork or join bar lies across the flow; a choice's label sits out of the way of the flow through its diamond.
  for (const n of nodes.values()) {
    if (n.shape === 'choice') n.labelSide = diagram.direction === 'right' || diagram.direction === 'left' ? 'top' : 'right';
    // (An activity diagram stretches its bars across what they connect, so they get no size here.)
    if (n.shape === 'bar' && kindName !== 'activity') {
      const across = diagram.direction === 'right' || diagram.direction === 'left';
      n.width ??= across ? 8 : 64;
      n.height ??= across ? 64 : 8;
    }
  }

  diagram.nodes = [...nodes.values()];
  diagram.groups = [...groups.values()];
  if (sequence) diagram.sequence = buildSequence(statements, diagram, seqDirectives, { err, warn });
  checkLanes(diagram, statements, warn, err);
  diagnostics.sort((a, b) => a.line - b.line || a.col - b.col);
  return { statements, diagram, lines };
}

/**
 * Shapes only some kinds draw, and which: a state machine's pseudo-states (an activity diagram's start, final and
 * fork/join bar are the same UML marks), an activity's signals, a class box. Every other shape works in any kind.
 */
const SHAPE_KINDS: Partial<Record<Shape, string[]>> = {
  start: ['state', 'activity'],
  final: ['state', 'activity'],
  bar: ['state', 'activity'],
  choice: ['state'],
  history: ['state'],
  'deep-history': ['state'],
  send: ['activity'],
  receive: ['activity'],
  class: ['class'],
};
const KIND_NAMES: Record<string, string> = { state: 'state machines', activity: 'activity diagrams', class: 'class diagrams' };
type Report = (line: number, message: string, hint?: string, col?: number) => void;

/**
 * Lanes: `lane` blocks belong to activity diagrams, where every top-level block is a swimlane and steps sit
 * inside them. Flags lanes elsewhere, nested blocks, steps outside every lane (often a typo in an edge), edges to
 * a lane itself, the layout block, and decisions whose branches have no guards.
 */
function checkLanes(d: Diagram, statements: Statement[], warn: Report, err: Report) {
  if (d.kind !== 'activity') {
    for (const g of d.groups)
      if (g.lane)
        err(g.line, `"lane" is for activity diagrams`, 'Put "kind activity" on the first line to draw swimlanes, or write "group" for a box around nodes.');
    return;
  }
  for (const s of walk(statements)) {
    if (s.kind === 'layout')
      warn(s.line, 'Activity diagrams are laid out automatically; the layout block is ignored', 'Remove the layout block. Lane order follows the lane blocks, and step order follows the edges.');
    if (s.kind !== 'group' || !d.groups.some((g) => g.id === s.id && g.line === s.line)) continue;
    if (s.scope)
      err(s.line, `Lanes can't be nested ("${s.id}" is inside "${s.scope}")`, `Close lane "${s.scope}" with "}" first: every role, team or system gets a lane of its own at the top level.`);
    else if (s.keyword !== 'lane')
      warn(s.line, `Write "lane" for a swimlane in an activity diagram`, `lane ${s.id}${s.label ? ` "${s.label.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"` : ''} {`);
  }
  const lanes = d.groups.filter((g) => !g.parent);
  for (const g of d.groups) if (!g.parent) g.lane = true;
  // Notes don't count: one attached to a step is drawn next to that step, in its lane.
  for (const g of lanes)
    if (!d.nodes.some((n) => n.shape !== 'note' && (n.parent === g.id || d.groups.some((x) => x.id === n.parent && x.parent === g.id))))
      warn(g.line, `Lane "${g.id}" has no steps`, `Put the steps this role does inside its block (lane ${g.id} … { step: Label }), or remove the lane. A note is drawn next to the step it's attached to.`);
  if (lanes.length) {
    const declared = d.nodes.filter((n) => n.explicit).map((n) => n.id);
    for (const n of d.nodes) {
      if (n.parent) continue;
      if (n.explicit) warn(n.line, `Step "${n.id}" is outside every lane`, `Move its line into a lane block (lane ${lanes[0].id} … { ${n.id}: … }), or with edit_diagram: update_node {id: "${n.id}", lane: "${lanes[0].id}"}.`);
      else {
        const c = closest(n.id, declared);
        warn(
          n.line,
          `"${n.id}" is used in an edge but never declared in a lane`,
          c ? `Did you mean "${c}"?` : `Declare it inside a lane block, e.g. lane ${lanes[0].id} … { ${n.id}: ${n.id} }.`,
        );
      }
    }
  }
  const groupIds = new Set(d.groups.map((g) => g.id));
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  for (const e of d.edges) {
    const g = groupIds.has(e.from) ? e.from : groupIds.has(e.to) ? e.to : null;
    const what = d.groups.find((x) => x.id === g)?.parent ? 'group' : 'lane';
    if (g) warn(e.line, `Edge "${e.id}" points at ${what} "${g}"; it isn't drawn`, `Edges connect steps: point it at the first or last step in that ${what} instead.`);
  }
  for (const n of d.nodes) {
    if (n.shape !== 'diamond') continue;
    const outs = d.edges.filter((e) => e.from === n.id && byId.has(e.to));
    if (outs.length > 1 && outs.every((e) => !e.label))
      warn(n.line, `Decision "${n.id}" has ${outs.length} branches with no guards`, `Label each branch with its condition, e.g. ${n.id} -> ${outs[0].to}: yes`);
  }
}

const SHAPE_ALIASES: Record<string, Shape> = {
  fork: 'bar',
  join: 'bar',
  'history*': 'deep-history',
  box: 'rect',
  rectangle: 'rect',
  square: 'rect',
  round: 'rounded',
  database: 'cylinder',
  db: 'cylinder',
  actor: 'person',
  user: 'person',
  decision: 'diamond',
  rhombus: 'diamond',
  pill: 'stadium',
  doc: 'document',
  circle: 'circle',
  oval: 'ellipse',
  label: 'text',
  none: 'text',
  initial: 'start',
  end: 'final',
  stop: 'final',
  sync: 'bar',
  signal: 'send',
  accept: 'receive',
};

function makeNode(
  id: string,
  label: string | undefined,
  attrs: Attrs,
  parent: string | null,
  line: number,
  explicit: boolean,
  onError: (msg: string, hint?: string) => void,
  rows?: TableRow[],
  kind = 'graph',
): DiagramNode {
  const er = kind === 'er';
  let shape: Shape =
    kind === 'class'
      ? 'class'
      : kind === 'state'
        ? (Object.keys(STATE_FLAG_SHAPES).find((f) => attrs[f] === 'true') ? STATE_FLAG_SHAPES[Object.keys(STATE_FLAG_SHAPES).find((f) => attrs[f] === 'true')!] : 'rounded')
        : rows || er
          ? 'table'
          : attrs.icon
            ? 'icon'
            : 'rounded';
  if (attrs.shape && (!rows || kind === 'state')) {
    const s = attrs.shape.toLowerCase();
    // Pseudo-states, signals and class boxes are shapes of their own kinds only (SHAPE_KINDS).
    const own = (x: Shape) => !SHAPE_KINDS[x] || SHAPE_KINDS[x]!.includes(kind);
    const shapes = SHAPES.filter(own);
    const aliases = Object.keys(SHAPE_ALIASES).filter((a) => own(SHAPE_ALIASES[a]));
    const resolved = (shapes as string[]).includes(s) ? (s as Shape) : aliases.includes(s) ? SHAPE_ALIASES[s] : undefined;
    const elsewhere = (SHAPES as string[]).includes(s) ? (s as Shape) : SHAPE_ALIASES[s];
    const kinds = elsewhere ? SHAPE_KINDS[elsewhere] : undefined;
    if (resolved) shape = resolved;
    else if (kinds && elsewhere !== 'class')
      onError(
        `Unknown shape "${attrs.shape}"`,
        `"${attrs.shape}" is a shape of ${kinds.map((k) => KIND_NAMES[k]).join(' and ')}: put ${kinds.map((k) => `"kind ${k}"`).join(' or ')} on the first line to draw one; in ${kind === 'graph' ? 'a graph' : `kind ${kind}`} use one of: ${shapes.join(', ')}.`,
      );
    else onError(`Unknown shape "${attrs.shape}"`, suggestOr(s, [...shapes, ...aliases], `Use one of: ${shapes.join(', ')}.`));
  }
  const num = (k: string) => {
    if (attrs[k] === undefined) return undefined;
    const n = Number(attrs[k]);
    if (!Number.isFinite(n) || n <= 0 || n > 4000) {
      onError(`Invalid ${k} "${attrs[k]}"`, `${k} is a number of pixels, e.g. ${k}: 160.`);
      return undefined;
    }
    return n;
  };
  return {
    id,
    label: label ?? id,
    parent,
    shape,
    icon: attrs.icon,
    ...(attrs.sublabel ? { sublabel: attrs.sublabel } : {}),
    color: attrs.color,
    fill: attrs.fill,
    stroke: attrs.stroke,
    textColor: attrs.text,
    width: num('width'),
    height: num('height'),
    link: attrs.link,
    note: attrs.note,
    ...(shape === 'table' || shape === 'class' ? { rows: rows ?? [] } : rows && kind === 'state' ? { rows } : {}),
    ...(shape === 'class' && stereotypeOf(attrs) ? { stereotype: stereotypeOf(attrs) } : {}),
    explicit,
    line,
    attrs,
  };
}

export function arrowSemantics(op: ArrowOp): { style: EdgeStyle; start: ArrowHead; end: ArrowHead; reverse: boolean; thick: boolean } {
  const dashed = op.includes('.');
  const thick = op.includes('=');
  const style: EdgeStyle = dashed ? 'dashed' : 'solid';
  const left = op.startsWith('<');
  const right = op.endsWith('>');
  if (left && !right) return { style, start: 'none', end: 'arrow', reverse: true, thick };
  return { style, start: left ? 'arrow' : 'none', end: right ? 'arrow' : 'none', reverse: false, thick };
}

/**
 * A UML relationship (`[rel: extends]`) sets the edge's heads and style, under any arrow, start or style the line
 * sets itself. In `kind class` an edge without one is an association: its arrow heads are open.
 */
function applyRel(edge: DiagramEdge, attrs: Attrs, kind: string, onError: (m: string, h?: string) => void) {
  if (attrs.from) edge.fromLabel = attrs.from;
  if (attrs.to) edge.toLabel = attrs.to;
  let rel = relOf(attrs.rel);
  if (attrs.rel && !rel) onError(`Unknown relationship "${attrs.rel}"`, suggestOr(attrs.rel.toLowerCase(), RELS_ALL, REL_HINT));
  if (!rel && kind === 'class' && !attrs.card) rel = 'associates';
  if (!rel) return;
  if (attrs.rel) edge.rel = rel;
  const h = relHeads(rel, edge.arrowEnd, edge.arrowStart);
  if (!attrs.start) edge.arrowStart = h.start;
  if (!attrs.arrow) edge.arrowEnd = h.end;
  if (!attrs.style && h.style) edge.style = h.style;
}

const RELS_ALL = ['extends', 'implements', 'composes', 'aggregates', 'depends', 'associates'];

function applyEdgeAttrs(edge: DiagramEdge, attrs: Attrs, onError: (m: string, h?: string) => void) {
  if (attrs.style) {
    const s = attrs.style.toLowerCase();
    if (s === 'solid' || s === 'dashed' || s === 'dotted') edge.style = s;
    else onError(`Unknown edge style "${attrs.style}"`, suggestOr(s, ['solid', 'dashed', 'dotted'], 'Use solid, dashed or dotted.'));
  }
  if (attrs.color) edge.color = attrs.color;
  if (attrs.thickness) {
    const n = Number(attrs.thickness);
    if (Number.isFinite(n) && n > 0 && n <= 20) edge.thickness = n;
    else onError(`Invalid thickness "${attrs.thickness}"`, 'Use a number of pixels such as 2.');
  }
  for (const [k, prop] of [
    ['arrow', 'arrowEnd'],
    ['start', 'arrowStart'],
  ] as const) {
    if (!attrs[k]) continue;
    const v = attrs[k].toLowerCase() as ArrowHead;
    if (ARROW_HEADS.includes(v)) edge[prop] = v;
    else onError(`Unknown arrow head "${attrs[k]}"`, suggestOr(v, ARROW_HEADS, `Use one of: ${ARROW_HEADS.join(', ')}.`));
  }
}

/**
 * Crow's-foot ends: a `card` attribute (any kind), or in `kind er` the default for a relationship. `a.fk -> b.pk`
 * is many-to-one (zero or more at a, one at b): zero-or-one at b when the FK is nullable, zero-or-one at a when it's
 * unique (one-to-one). Written the other way (`b.pk -> a.fk`) the ends swap. `<->` is many-to-many. arrow and start
 * still override either end.
 */
function applyCardinality(edge: DiagramEdge, attrs: Attrs, er: boolean, op: ArrowOp, nodes: Map<string, DiagramNode>, onError: (m: string, h?: string) => void) {
  let heads: { start: ArrowHead; end: ArrowHead } | undefined;
  if (attrs.card) {
    heads = parseCardinality(attrs.card);
    if (!heads) onError(`Unknown cardinality "${attrs.card}"`, CARD_HINT);
  }
  if (!heads && er) {
    const row = (id: string, name?: string) => (name ? nodes.get(id)?.rows?.find((r) => r.name === name) : undefined);
    const a = row(edge.from, edge.fromRow);
    const b = row(edge.to, edge.toRow);
    const sem = arrowSemantics(op);
    if (sem.start !== 'none' && sem.end !== 'none' && !sem.reverse) heads = { start: 'zero-or-many', end: 'zero-or-many' };
    else {
      // An FK that is the whole primary key (profiles.user_id [pk, fk]) is one-to-one; part of a composite key isn't.
      const oneToOne = (id: string, r: TableRow) => r.unique || (r.pk && r.fk && nodes.get(id)!.rows!.filter((x) => x.pk).length === 1);
      // Written parent to child (`users.id -> orders.user_id`): the foreign key is at the end, so the ends swap.
      if (b?.fk && !a?.fk) heads = { start: b.nullable ? 'zero-or-one' : 'one', end: oneToOne(edge.to, b) ? 'zero-or-one' : 'zero-or-many' };
      else heads = { start: a && oneToOne(edge.from, a) ? 'zero-or-one' : 'zero-or-many', end: a?.nullable ? 'zero-or-one' : 'one' };
    }
  }
  if (!heads) return;
  if (!attrs.start) edge.arrowStart = heads.start;
  if (!attrs.arrow) edge.arrowEnd = heads.end;
}

/** A mind map's branches: an edge from each topic to each of its subtopics, and each topic's depth and branch. */
function mindmapTree(nodes: Map<string, DiagramNode>, edges: DiagramEdge[]) {
  const topics = [...nodes.values()].filter((n) => n.topic);
  const root = topics.find((n) => n.topic!.parent === null);
  const branches = root ? topics.filter((x) => x.topic!.parent === root.id) : [];
  for (const n of topics) {
    const t = n.topic!;
    if (t.parent === null) continue;
    let depth = 1;
    let first = n;
    for (let p = nodes.get(t.parent); p?.topic?.parent; p = nodes.get(p.topic.parent)) {
      depth++;
      first = p;
      if (depth > topics.length) break;
    }
    t.depth = depth;
    t.branch = branches.indexOf(first);
    edges.push({
      id: `${t.parent}->${n.id}`,
      from: t.parent,
      to: n.id,
      style: 'solid',
      arrowStart: 'none',
      arrowEnd: 'none',
      thickness: 1.5,
      line: n.line,
      attrs: {},
    });
  }
}
