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
  type Shape,
} from './types.js';
import { isColor, PALETTE_NAMES } from './colors.js';
import { closest } from './suggest.js';
import { GROUP_KINDS, isGroupKind } from './kinds.js';
import { DIAGRAM_KINDS, isDiagramKind } from './diagramKinds.js';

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
  name: 'kind' | 'title' | 'direction' | 'theme' | 'spacing';
  value: string;
}

export interface NodeStmt extends BaseStmt {
  kind: 'node';
  id: string;
  label?: string;
  attrs: Attrs;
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

export type Statement = DirectiveStmt | NodeStmt | EdgeStmt | GroupStmt | LayoutStmt | CommentStmt;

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
  /** A label: quoted string, or raw text up to one of the stop characters. */
  label(stops: string): string {
    this.ws();
    if (this.peek('"')) return this.quoted();
    let out = '';
    while (this.pos < this.text.length && !stops.includes(this.text[this.pos])) out += this.text[this.pos++];
    return unescapeLabel(out.trim());
  }
  attrs(): Attrs {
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
      if (!this.eat(':') && !this.eat('='))
        throw new ParseError(`Expected ":" after attribute "${m[0]}"`, this.col, `Write it as [${m[0]}: value].`);
      this.ws();
      let value: string;
      if (this.peek('"')) value = this.quoted();
      else {
        let v = '';
        while (this.pos < this.text.length && this.text[this.pos] !== ',' && this.text[this.pos] !== ']') v += this.text[this.pos++];
        value = v.trim();
      }
      if (!value) throw new ParseError(`Attribute "${m[0]}" has no value`, keyStart);
      attrs[m[0].toLowerCase()] = value;
      this.ws();
      if (this.eat(',')) continue;
      if (this.peek(']')) continue;
      throw new ParseError('Expected "," or "]" in attribute list', this.col);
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
  let quoted = false;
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

export function parseStatements(source: string): { statements: Statement[]; diagnostics: Diagnostic[]; lines: string[] } {
  const lines = source.split(/\r?\n/);
  const diagnostics: Diagnostic[] = [];
  const root: Statement[] = [];
  const stack: GroupStmt[] = [];
  let layout: LayoutStmt | null = null;

  const err = (line: number, col: number, message: string, hint?: string) =>
    diagnostics.push({ severity: 'error', line, col, message, hint });

  const current = () => (stack.length ? stack[stack.length - 1].body : root);
  const scope = () => (stack.length ? stack[stack.length - 1].id : null);

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const raw = lines[i];
    const indent = /^[ \t]*/.exec(raw)![0];
    const code = stripTrailingComment(raw.slice(indent.length));
    const text = code.replace(/[ \t]+$/, '');
    if (!text) continue;
    /** Where this line's trailing comment starts (1-based column), or 0. */
    const commentCol = code.length < raw.length - indent.length ? indent.length + code.length + 1 : 0;
    const commentHint = ' A " #" or " //" outside quotes starts a comment; quote text that contains one, e.g. "# of users".';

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

    if (text === '}') {
      const g = stack.pop();
      if (!g) err(lineNo, indent.length + 1, 'Unexpected "}"', 'There is no open group to close here.');
      else g.endLine = lineNo;
      continue;
    }

    const c = new Cursor(text, indent.length);
    try {
      // layout block
      if (/^layout\s*\{\s*$/.test(text) || /^layout\s*\{\s*\}$/.test(text)) {
        if (stack.length) throw new ParseError('The layout block must be at the top level, not inside a group', 1);
        const st: LayoutStmt = { ...base, kind: 'layout', endLine: lineNo, entries: [] };
        root.push(st);
        if (!text.endsWith('}')) layout = st;
        continue;
      }

      // directives
      const dm = /^(kind|title|direction|theme|spacing)(\s+|$)/.exec(text);
      if (dm && !/^\w+\s*(:|->|<-|--|\.\.|=>|==|&|\[)/.test(text)) {
        const name = dm[1] as DirectiveStmt['name'];
        c.pos = dm[0].length;
        const value = c.label('');
        if (!value) throw new ParseError(`"${name}" needs a value`, c.col, directiveHint(name));
        if (stack.length && name !== 'title') throw new ParseError(`"${name}" must be at the top level`, 1);
        current().push({ ...base, kind: 'directive', name, value });
        continue;
      }

      // groups
      const gm = /^group\s+/.exec(text);
      if (gm && !/^group\s*(:|->|<-|--|\.\.|=>|==|&|\[)/.test(text)) {
        c.pos = gm[0].length;
        const id = c.id();
        if (!id) throw new ParseError('Expected a group id after "group"', c.col, 'Example: group backend "Backend services" {');
        c.ws();
        let label: string | undefined;
        if (c.peek('"')) label = c.quoted();
        else if (c.eat(':')) label = c.label('[{');
        c.ws();
        let attrs: Attrs = {};
        if (c.peek('[')) attrs = c.attrs();
        c.ws();
        if (!c.eat('{')) throw new ParseError(`Expected "{" to open group "${id}"`, c.col, `Example: group ${id} "Label" {`);
        c.ws();
        const st: GroupStmt = { ...base, kind: 'group', id, label, attrs, endLine: lineNo, body: [] };
        current().push(st);
        if (c.eat('}')) {
          if (!c.eol()) throw new ParseError('Unexpected text after "}"', c.col);
          continue;
        }
        if (!c.eol()) throw new ParseError('Unexpected text after "{"', c.col, 'Put each group member on its own line.');
        stack.push(st);
        continue;
      }

      // nodes and edges
      const refs: string[][] = [];
      const ops: ArrowOp[] = [];
      const readRef = () => {
        const ids: string[] = [];
        for (;;) {
          c.ws();
          const id = c.id();
          if (!id)
            throw new ParseError(
              ids.length || refs.length ? 'Expected a node id' : `Cannot parse "${text}"`,
              c.col,
              ids.length || refs.length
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
        label = c.label('[{');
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
      if (attrsAt >= 0) attrs = c.attrs();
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
        if (c.peek('{'))
          throw new ParseError('Unexpected "{"', c.col, 'Use square brackets for attributes, e.g. api: API [shape: rounded]; use "group id {" for groups.');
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
      if (e instanceof ParseError) err(lineNo, e.col, e.message, commentCol ? ((e.hint ?? '') + commentHint).trim() : e.hint);
      else throw e;
    }
  }
  for (const g of stack) err(g.line, g.indent.length + 1, `Group "${g.id}" is never closed`, 'Add a line with "}" after its members.');
  if (layout) err(layout.line, 1, 'The layout block is never closed', 'Add a line with "}" after the layout entries.');
  return { statements: root, diagnostics, lines };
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
    default:
      return 'Example: title "My system"';
  }
}

// ---------------------------------------------------------------------------
// Model building
// ---------------------------------------------------------------------------

const NODE_ATTRS = ['shape', 'icon', 'sublabel', 'color', 'fill', 'stroke', 'text', 'width', 'height', 'link', 'note'];
const EDGE_ATTRS = ['style', 'color', 'thickness', 'arrow', 'start'];
const GROUP_ATTRS = ['kind', 'icon', 'color', 'fill', 'stroke'];
const ARROW_HEADS: ArrowHead[] = ['none', 'arrow', 'open', 'diamond', 'circle'];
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
    if (s.kind === 'group') yield* walk(s.body);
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

  const checkAttrs = (line: number, attrs: Attrs, allowed: string[], what: string) => {
    for (const k of Object.keys(attrs)) {
      if (!allowed.includes(k)) warn(line, `Unknown ${what} attribute "${k}"`, suggestOr(k, allowed, `Known ${what} attributes: ${allowed.join(', ')}.`));
    }
    for (const k of ['color', 'fill', 'stroke', 'text']) {
      if (attrs[k] && allowed.includes(k) && !isColor(attrs[k]))
        warn(line, `"${attrs[k]}" is not a color`, suggestOr(attrs[k].startsWith('#') ? '' : attrs[k], PALETTE_NAMES, `Use a hex color like #2563eb or one of: ${PALETTE_NAMES.join(', ')}.`));
    }
  };

  // Pass 1: declarations
  let seenLayout = false;
  for (const s of walk(statements)) {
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
        if (d) diagram.direction = d;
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
        line: s.line,
        attrs: s.attrs,
      });
    } else if (s.kind === 'node') {
      if (groups.has(s.id) || nodes.has(s.id)) {
        err(s.line, `Duplicate id "${s.id}"`, `"${s.id}" is already declared on line ${(nodes.get(s.id) ?? groups.get(s.id))!.line}. Add attributes to that line instead.`);
        continue;
      }
      checkAttrs(s.line, s.attrs, NODE_ATTRS, 'node');
      nodes.set(s.id, makeNode(s.id, s.label, s.attrs, s.scope, s.line, true, (m, h) => err(s.line, m, h)));
    } else if (s.kind === 'layout') {
      if (seenLayout) warn(s.line, 'More than one layout block', 'Merge them into one; later entries win.');
      seenLayout = true;
    }
  }

  // Pass 2: edges (creating implicit nodes)
  const pairCount = new Map<string, number>();
  for (const s of walk(statements)) {
    if (s.kind !== 'edge') continue;
    checkAttrs(s.line, s.attrs, EDGE_ATTRS, 'edge');
    for (const ref of s.refs)
      for (const id of ref) {
        if (!nodes.has(id) && !groups.has(id)) nodes.set(id, makeNode(id, undefined, {}, s.scope, s.line, false, () => {}));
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
          const edge: DiagramEdge = {
            id: n === 1 ? key : `${key}#${n}`,
            from,
            to,
            label: s.label || undefined,
            style: sem.style,
            arrowStart: sem.start,
            arrowEnd: sem.end,
            thickness: sem.thick ? 2.5 : 1.5,
            line: s.line,
            attrs: s.attrs,
          };
          applyEdgeAttrs(edge, s.attrs, (m, h) => err(s.line, m, h));
          diagram.edges.push(edge);
        }
    }
  }

  // Pass 3: layout
  for (const s of statements) {
    if (s.kind !== 'layout') continue;
    for (const e of s.entries) {
      if (!nodes.has(e.id)) {
        warn(e.line, `Layout entry for unknown node "${e.id}"`, groups.has(e.id) ? 'Groups are sized from their members; pin the members instead.' : 'Remove this line or declare the node.');
        continue;
      }
      diagram.positions[e.id] = { x: e.x, y: e.y };
    }
  }

  // Self-loops (a state that stays put) are fine: they're drawn as a small loop, so they get no warning.

  diagram.nodes = [...nodes.values()];
  diagram.groups = [...groups.values()];
  diagnostics.sort((a, b) => a.line - b.line || a.col - b.col);
  return { statements, diagram, lines };
}

const SHAPE_ALIASES: Record<string, Shape> = {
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
};

function makeNode(
  id: string,
  label: string | undefined,
  attrs: Attrs,
  parent: string | null,
  line: number,
  explicit: boolean,
  onError: (msg: string, hint?: string) => void,
): DiagramNode {
  let shape: Shape = attrs.icon ? 'icon' : 'rounded';
  if (attrs.shape) {
    const s = attrs.shape.toLowerCase();
    const resolved = (SHAPES as string[]).includes(s) ? (s as Shape) : SHAPE_ALIASES[s];
    if (resolved) shape = resolved;
    else onError(`Unknown shape "${attrs.shape}"`, suggestOr(s, [...SHAPES, ...Object.keys(SHAPE_ALIASES)], `Use one of: ${SHAPES.join(', ')}.`));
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
