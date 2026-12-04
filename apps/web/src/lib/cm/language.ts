/** Diagrammar syntax highlighting for CodeMirror 6 (a StreamLanguage tokenizer). */
import { HighlightStyle, StreamLanguage, getIndentation, syntaxHighlighting, type StreamParser, type StringStream } from '@codemirror/language';
import type { EditorState, TransactionSpec } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { stripTrailingComment } from '@diagrammar/core';

interface State {
  inLayout: boolean;
  inAttrs: boolean;
  expectValue: boolean;
  /** After a label colon: the rest (up to "[" or "{") is label text. */
  inLabel: boolean;
  directive: string | null;
  isGroup: boolean;
  isEdge: boolean;
  first: boolean;
  /** Column where the line's trailing comment starts (the parser's own rule), or -1. */
  commentAt: number;
  /** A table's multi-line `{ … }` body is open: each line is a row until a lone "}". */
  inTable: boolean;
  /** The part of a table row the tokenizer is in on this line (null outside rows). */
  row: 'name' | 'sep' | 'type' | 'after' | null;
  /** This line has a one-line table body (`teams { id: uuid [pk]; name: text }`): ";" and "}" end rows. */
  inlineBody: boolean;
  /** This table body line is exactly "}" (the parser's rule for where a body ends). */
  closesTable: boolean;
  /**
   * Open blocks (groups, table bodies, the layout block), innermost last: the column of the line that opened each
   * and of the last line read inside it, for indenting new lines and a typed "}".
   */
  blocks: Block[];
  /** Sequence diagrams: `} else|and|option` — the next word is a keyword, then a label. */
  branch: boolean;
  /** Sequence diagrams: a note line (`note over a, b: …`), whose commas separate ids. */
  isNote: boolean;
  /** The diagram kind from the `kind` line read so far ("graph" before one): class members and state activities read differently. */
  kind: string;
  /** Class members: inside a method's `( … )`. */
  inParams: boolean;
  /** After `kind mindmap`: lines are topics of an outline (free text), not statements. */
  outline: boolean;
  /** In an outline, whether the central topic has been read (directives only come before it). */
  topicSeen: boolean;
}

interface Block {
  /** Indentation (columns) of the line with the "{". */
  open: number;
  /** Indentation of the last line inside the block (rows, members), or null before the first. */
  inner: number | null;
}

/** Sequence statements a line can start with (frames, notes, activations), and what must follow each. */
const FRAME_START = /^(alt|opt|loop|par|break|critical)(?=\s*["{\[]|\s+[^\s:\-<.=&])/;
const NODE_OR_EDGE = /^\w+\s*(:|->|<-|--|\.\.|=>|==|&|\[)/;

const ARROW = /^(<\.\.>|<->|<=>|\.\.>|<\.\.|->|<-|--|\.\.|=>|==)/;
/** Edge attributes: in a state machine's transition label a "[" starts attributes only with one of these keys (else it's a guard). */
const EDGE_ATTR_KEYS = ['style', 'color', 'thickness', 'arrow', 'start', 'card', 'rel', 'from', 'to', 'activate', 'deactivate', 'async', 'create', 'destroy'];
/** Attribute words a class or a state machine's node takes alone: `Shape [abstract]`, `check [choice]`. */
const KIND_FLAGS = ['abstract', 'interface', 'enum', 'choice', 'fork', 'join', 'history', 'deep-history'];
/** In a class body, `#name` is a protected member, not a comment. */
const PROTECTED_MEMBER = /^#[A-Za-z_$"]/;
const ID = /^[A-Za-z_][A-Za-z0-9_]*(?:[-.][A-Za-z0-9_]+)*/;

function startLine(state: State, stream: StringStream) {
  state.inAttrs = false;
  state.expectValue = false;
  state.inLabel = false;
  state.directive = null;
  state.isGroup = false;
  state.first = true;
  state.branch = false;
  state.isNote = false;
  const indent = /^[ \t]*/.exec(stream.string)![0].length;
  const body = stream.string.slice(indent);
  const code = stripTrailingComment(body);
  state.commentAt = code.length < body.length ? indent + code.length : -1;
  // `[*]` (a state machine's start or end) is an edge end, not an attribute list.
  const line = (state.commentAt >= 0 ? stream.string.slice(0, state.commentAt) : stream.string).replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/\[\*\]/g, '_');
  const head = line.split(/[:[]/)[0];
  state.isEdge = /(<\.\.>|<->|<=>|\.\.>|<\.\.|->|<-|--|\.\.|=>|==)/.test(head);
  state.row = null;
  state.inlineBody = false;
  state.closesTable = false;
  state.inParams = false;
  const t = code.trim();
  if (state.inTable) {
    // Like the parser: a line ending in "{" means the table was never closed (it's read as what it is), and only
    // a line that is exactly "}" closes it.
    if (t.endsWith('{')) {
      state.inTable = false;
      state.blocks.pop();
    } else if (t === '}') state.closesTable = true;
    else if ((!t.startsWith('#') || (state.kind === 'class' && PROTECTED_MEMBER.test(t))) && !t.startsWith('//')) state.row = 'name';
  }
  // Remember where lines inside the innermost block start (not its closing brace, nor comments and blank lines).
  const top = state.blocks[state.blocks.length - 1];
  if (top && t && !t.startsWith('}') && !t.startsWith('#') && !t.startsWith('//')) top.inner = stream.indentation();
}

/** A "{" opened a block on this line (its "}" may follow on the same line, which pops it again). */
function pushBlock(stream: StringStream, state: State) {
  state.blocks.push({ open: stream.indentation(), inner: null });
}

/** The tokenizer itself, exported for tests. */
export const diagrammarStreamParser: StreamParser<State> = {
  name: 'diagrammar',
  startState: () => ({
    inLayout: false,
    inAttrs: false,
    expectValue: false,
    inLabel: false,
    directive: null,
    isGroup: false,
    isEdge: false,
    first: true,
    commentAt: -1,
    inTable: false,
    row: null,
    inlineBody: false,
    closesTable: false,
    blocks: [],
    branch: false,
    isNote: false,
    kind: 'graph',
    inParams: false,
    outline: false,
    topicSeen: false,
  }),
  copyState: (s) => ({ ...s, blocks: s.blocks.map((b) => ({ ...b })) }),
  token(stream, state) {
    if (stream.sol()) startLine(state, stream);
    if (state.commentAt >= 0 && stream.pos >= state.commentAt) {
      stream.skipToEnd();
      return 'comment';
    }
    const style = tokenCode(stream, state);
    // No token runs into the trailing comment (a label or a directive value would otherwise swallow it).
    if (state.commentAt >= 0 && stream.pos > state.commentAt) stream.backUp(stream.pos - state.commentAt);
    return style;
  },
  /**
   * Inside a block: a line starting with "}" lines up with the line that opened it; other lines line up with the
   * block's previous line, or one unit in from its opener (Enter between `{` and `}` gives `{\n  |\n}`). At the top
   * level, null: CodeMirror keeps the line's indentation, as before.
   */
  indent(state, textAfter, cx) {
    const top = state.blocks[state.blocks.length - 1];
    if (!top) return null;
    if (textAfter.startsWith('}')) return top.open;
    return top.inner ?? top.open + cx.unit;
  },
  // A typed "}" alone on its line re-indents it (indentOnInput) to its block's opener.
  languageData: { commentTokens: { line: '#' }, indentOnInput: /^\s*\}$/ },
  tokenTable: { labelName: t.labelName, color: t.color, brace: t.brace, squareBracket: t.squareBracket },
};

export const diagrammarLanguage = StreamLanguage.define<State>(diagrammarStreamParser);

function tokenCode(stream: StringStream, state: State): string | null {
  if (stream.eatSpace()) return null;
  const first = state.first;
  state.first = false;

  if (first && !(state.row && state.kind === 'class' && PROTECTED_MEMBER.test(stream.string.slice(stream.pos))) && (stream.match('#') || stream.match('//'))) {
    stream.skipToEnd();
    return 'comment';
  }

  if (state.closesTable && first && stream.peek() === '}') {
    stream.next();
    state.inTable = false;
    state.closesTable = false;
    state.blocks.pop();
    return 'brace';
  }

  if (state.row && !state.inAttrs) return tokenRow(stream, state);

  if (state.inLayout) {
    if (first && stream.match(/^\}/)) {
      state.inLayout = false;
      state.blocks.pop();
      return 'brace';
    }
    if (stream.eat('{')) {
      // `layout {`: its entries are a block (`layout {}` closes it on the same line).
      if (/^\s*\}/.test(stream.string.slice(stream.pos))) {
        stream.match(/^\s*\}/);
        state.inLayout = false;
      } else pushBlock(stream, state);
      return 'brace';
    }
    if (stream.match(/^-?\d+(\.\d+)?/)) return 'number';
    if (first && stream.match(ID)) return 'variableName';
    stream.next();
    return 'punctuation';
  }

  if (stream.peek() === '"') {
    stream.next();
    let escaped = false;
    for (let ch = stream.next(); ch != null; ch = stream.next()) {
      if (ch === '"' && !escaped) break;
      escaped = !escaped && ch === '\\';
    }
    if (state.inAttrs) state.expectValue = false;
    return 'string';
  }

  if (state.inAttrs) {
    if (stream.eat(']')) {
      state.inAttrs = false;
      if (state.row) state.row = 'after';
      return 'squareBracket';
    }
    if (stream.eat(',')) {
      state.expectValue = false;
      return 'punctuation';
    }
    if (!state.expectValue) {
      // A row's flags (pk, fk, unique, null) read as modifiers; `note:` is a key like any attribute's.
      // A row's flags (pk, null, static…) and a class's or state's flags ([interface], [choice]) read as modifiers.
      if (stream.match(/^[A-Za-z][\w-]*/)) {
        const rest = stream.string.slice(stream.pos);
        const bare = !/^\s*[:=]/.test(rest);
        return bare && (state.row || (KIND_FLAGS.includes(stream.current().toLowerCase()) && /^\s*(,|\]|$)/.test(rest))) ? 'modifier' : 'propertyName';
      }
      if (stream.eat(':') || stream.eat('=')) {
        state.expectValue = true;
        return 'punctuation';
      }
      stream.next();
      return null;
    }
    if (stream.match(/^-?\d+(\.\d+)?(?=\s*[,\]]|\s*$)/)) return 'number';
    if (stream.match(/^#[0-9a-fA-F]{3,8}\b/)) return 'color';
    if (stream.match(/^[^,\]"]+/)) {
      return 'atom';
    }
    stream.next();
    return null;
  }

  if (state.inLabel) {
    // A state machine's transition label keeps its guard: `error [retries > 3] / page`.
    if (stream.peek() === '[' && state.kind === 'state' && state.isEdge && !isAttrStart(stream.string.slice(stream.pos))) {
      stream.next();
      stream.match(/^[^\]]*\]?/);
      return 'labelName';
    }
    if (stream.peek() === '[') {
      stream.next();
      state.inLabel = false;
      state.inAttrs = true;
      return 'squareBracket';
    }
    if (stream.peek() === '{') {
      stream.next();
      state.inLabel = false;
      openBody(stream, state);
      return 'brace';
    }
    stream.match(/^[^[{"]+/);
    return 'labelName';
  }

  if (state.directive) {
    const value = stream.string.slice(stream.pos);
    if (state.directive === 'kind') {
      const v = /^[A-Za-z][\w-]*/.exec(stream.string.slice(stream.pos));
      if (v) state.kind = v[0].toLowerCase();
    }
    stream.skipToEnd();
    if (state.directive === 'kind' && /^mindmap\s*$/i.test(value.trim())) state.outline = true;
    return state.directive === 'title' ? 'string' : 'atom';
  }

  // A mind map topic: an optional "id:" then the topic's text, as label text.
  if (first && state.outline) {
    const rest = stream.string.slice(stream.pos);
    const directive = !state.topicSeen && /^(kind|title|direction|theme|spacing)(\s|$)/.test(rest) && !/^\w+\s*:/.test(rest);
    if (!directive && !/^layout\s*\{/.test(rest)) {
      state.topicSeen = true;
      if (stream.match(/^[a-z_][a-z0-9_]*(?:[-.][a-z0-9_]+)*(?=[ \t]*:(\s|$))/)) return 'variableName.definition';
      state.inLabel = true;
      if (stream.match(/^[^[{"]+/)) return 'labelName';
    }
  }

  if (first) {
    if (stream.match(/^layout(?=\s*\{)/)) {
      state.inLayout = true;
      return 'keyword';
    }
    const d = stream.match(/^(kind|title|direction|theme|spacing)(?=\s|$)/, false) as RegExpMatchArray | null;
    if (d && !/^\w+\s*(:|->|<-|--|\.\.|=>|==|&|\[)/.test(stream.string.slice(stream.pos))) {
      stream.match(d[0]);
      state.directive = d[0];
      return 'keyword';
    }
    if (stream.match(/^(group|lane)(?=\s+[A-Za-z_])/) && !/^(group|lane)\s*(:|->|<-|--|&|\[)/.test(stream.string.trim())) {
      state.isGroup = true;
      return 'keyword';
    }
    // Class diagrams: `interface Drawable {`, `abstract class Shape`, `enum Color`, `class Circle`.
    if (state.kind === 'class' && !NODE_OR_EDGE.test(stream.string.slice(stream.pos)) && stream.match(/^(abstract\s+class|class|interface|enum)(?=\s+[A-Za-z_])/)) return 'keyword';
    // Sequence diagrams: frames, their sections, notes, activations and numbering.
    const rest = stream.string.slice(stream.pos);
    if (!NODE_OR_EDGE.test(rest)) {
      const frame = stream.match(FRAME_START);
      if (frame) {
        state.inLabel = true;
        return 'keyword';
      }
      if (stream.match(/^note(?=\s+(over|left\s+of|right\s+of)\s)/i)) {
        state.isNote = true;
        return 'keyword';
      }
      if (stream.match(/^(activate|deactivate)(?=\s+[A-Za-z_])/)) return 'keyword';
      if (stream.match(/^(autonumber|mirror)(?=\s|$)/)) {
        state.directive = 'autonumber';
        return 'keyword';
      }
    }
    if (/^\}\s*(else|and|option)\b/.test(rest)) {
      stream.next();
      state.branch = true;
      return 'brace';
    }
  }

  if (state.branch && stream.match(/^(else|and|option)\b/)) {
    state.branch = false;
    state.inLabel = true;
    return 'keyword';
  }
  if (state.isNote) {
    if (stream.match(/^(over|left\s+of|right\s+of)\b/i)) return 'keyword';
    if (stream.eat(',')) return 'punctuation';
  }

  // `[*]`: a state machine's start (as a source) or final state (as a target).
  if (stream.match('[*]')) return 'atom';
  if (stream.match(ARROW)) return 'operator';
  if (stream.eat('&')) return 'operator';
  if (stream.eat('{')) {
    openBody(stream, state);
    return 'brace';
  }
  if (stream.eat('}')) {
    state.blocks.pop();
    return 'brace';
  }
  if (stream.eat('[')) {
    state.inAttrs = true;
    state.expectValue = false;
    return 'squareBracket';
  }
  if (stream.eat(':')) {
    state.inLabel = true;
    return 'punctuation';
  }
  if (stream.match(ID)) {
    if (state.isGroup) return 'variableName.definition';
    return state.isEdge ? 'variableName' : 'variableName.definition';
  }
  stream.next();
  return 'invalid';
}

/** After a node's `{`: a table body opens, on the next lines or (with rows after it) on this one. */
function openBody(stream: StringStream, state: State) {
  pushBlock(stream, state);
  if (state.isGroup || state.isEdge) return;
  const end = state.commentAt >= 0 ? state.commentAt : stream.string.length;
  if (!stream.string.slice(stream.pos, end).trim()) state.inTable = true;
  else {
    state.inlineBody = true;
    state.row = 'name';
  }
}

/**
 * A class member, `+static name(params): type [flags]`: visibility as an operator, static/abstract as modifiers, the
 * name like a property, parameters and types like types. Returns undefined for the parts the table row rules read
 * (the type after ":", the flags).
 */
function tokenMember(stream: StringStream, state: State): string | null | undefined {
  if (state.inParams) {
    if (stream.eat(')')) {
      state.inParams = false;
      return 'punctuation';
    }
    if (stream.match(/^[^)]+/)) return 'typeName';
    stream.next();
    return null;
  }
  if (state.row === 'name') {
    if (stream.match(/^[+\-#~](?![+\-#~])/)) return 'operator';
    if (stream.match(/^(\{static\}|\{abstract\}|static|abstract)(?=[\s{]|$)/)) return 'modifier';
    if (stream.peek() === '"') {
      state.row = 'sep';
      eatQuoted(stream);
      return 'propertyName';
    }
    if (stream.match(/^[A-Za-z_$][\w$]*(?:<[^>]*>)?/)) {
      state.row = 'sep';
      return 'propertyName';
    }
    return undefined;
  }
  if (state.row === 'sep') {
    if (stream.eat('(')) {
      state.inParams = true;
      return 'punctuation';
    }
    if (stream.match(/^[$*]/)) return 'modifier';
  }
  return undefined;
}

function eatQuoted(stream: StringStream) {
  stream.next();
  let escaped = false;
  for (let ch = stream.next(); ch != null; ch = stream.next()) {
    if (ch === '"' && !escaped) break;
    escaped = !escaped && ch === '\\';
  }
}

/** Whether `text` (from a "[") starts an attribute list: its first key is an edge attribute followed by ":". */
function isAttrStart(text: string): boolean {
  const m = /^\[\s*([A-Za-z][\w-]*)\s*([:=,\]])/.exec(text);
  return !!m && EDGE_ATTR_KEYS.includes(m[1].toLowerCase()) && (m[2] === ':' || m[2] === '=' || ['activate', 'deactivate', 'async', 'create', 'destroy'].includes(m[1].toLowerCase()));
}

/** One table row, `name: type [flags]`: the name like a property, the type like a type; flags go through the attribute rules. */
function tokenRow(stream: StringStream, state: State): string | null {
  if (state.inlineBody && !state.inParams) {
    if (stream.eat(';')) {
      state.row = 'name';
      return 'punctuation';
    }
    if (stream.eat('}')) {
      state.row = null;
      state.inlineBody = false;
      state.blocks.pop();
      return 'brace';
    }
  }
  // A state's activity line (`entry / start timer`) is text, up to the end (or the next row of a one-line body).
  if (state.kind === 'state') {
    state.row = 'after';
    if (stream.peek() === '"') {
      eatQuoted(stream);
      return 'labelName';
    }
    if (stream.match(state.inlineBody ? /^[^;}]+/ : /^.+/)) return 'labelName';
    stream.next();
    return null;
  }
  if (state.kind === 'class') {
    const m = tokenMember(stream, state);
    if (m !== undefined) return m;
  }
  if (stream.peek() === '[' && stream.string[stream.pos + 1] !== ']') {
    stream.next();
    state.inAttrs = true;
    state.expectValue = false;
    return 'squareBracket';
  }
  switch (state.row) {
    case 'name':
      state.row = 'sep';
      if (stream.peek() === '"') {
        eatQuoted(stream);
        return 'propertyName';
      }
      if (stream.match(/^[A-Za-z_][A-Za-z0-9_$-]*/)) return 'propertyName';
      stream.next();
      return 'invalid';
    case 'sep':
      state.row = 'type';
      if (stream.eat(':')) return 'punctuation';
    // `name type` (no colon): falls through to the type.
    case 'type': {
      state.row = 'after';
      if (stream.peek() === '"') {
        eatQuoted(stream);
        return 'typeName';
      }
      // Up to the flags or (in a one-line body) the row's end; `text[]` and `numeric(10, 2)` are whole types.
      if (stream.match(state.inlineBody ? /^(?:\[\]|[^\s[;}])+(?:[ \t]+(?:\[\]|[^\s[;}])+)*/ : /^(?:\[\]|[^\s[])+(?:[ \t]+(?:\[\]|[^\s[])+)*/)) return 'typeName';
      stream.next();
      return 'invalid';
    }
    default:
      stream.next();
      return 'invalid';
  }
}

/** Syntax colours (docs/DESIGN.md, section B): CSS variables, so light and dark switch with the app. */
export const diagrammarHighlight = HighlightStyle.define([
  { tag: t.comment, color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: t.keyword, color: 'var(--syn-keyword)' },
  { tag: t.operator, color: 'var(--syn-operator)' },
  { tag: [t.definition(t.variableName), t.variableName], color: 'var(--syn-id)' },
  { tag: t.string, color: 'var(--syn-string)' },
  { tag: t.labelName, color: 'var(--syn-label)' },
  { tag: t.propertyName, color: 'var(--syn-key)' },
  { tag: t.typeName, color: 'var(--syn-value)', fontStyle: 'italic' },
  { tag: t.modifier, color: 'var(--syn-keyword)' },
  { tag: [t.atom, t.color, t.number], color: 'var(--syn-value)' },
  { tag: [t.brace, t.squareBracket, t.punctuation], color: 'var(--syn-punct)' },
  { tag: t.invalid, color: 'var(--syn-invalid)' },
]);

/**
 * Typing "}" on a blank line whose block is already closed by the "}" on the next line (the one closeBrackets put
 * there when "{" was typed) moves onto that brace instead of adding a second one, which the parser would report as
 * an unexpected "}". Only when that brace is where the typed one would go: an unclosed inner block still gets its own.
 */
export function closeBraceOver(state: EditorState, pos: number): TransactionSpec | null {
  const line = state.doc.lineAt(pos);
  if (line.text.trim() || line.number >= state.doc.lines) return null;
  const next = state.doc.line(line.number + 1);
  if (next.text.trim() !== '}') return null;
  // The indent a "}" typed here would get (indentOnInput), compared with the brace below.
  const typed = state.update({ changes: { from: line.from, to: line.to, insert: '}' } }).state;
  if (getIndentation(typed, line.from) !== /^[ \t]*/.exec(next.text)![0].length) return null;
  return { changes: { from: line.from, to: next.from }, selection: { anchor: line.from + next.text.length }, scrollIntoView: true, userEvent: 'input.type' };
}

const closeBraceInput = EditorView.inputHandler.of((view, from, to, text) => {
  if (text !== '}' || from !== to || view.state.selection.ranges.length > 1) return false;
  const spec = closeBraceOver(view.state, from);
  if (!spec) return false;
  view.dispatch(spec);
  return true;
});

export const diagrammar = () => [diagrammarLanguage, syntaxHighlighting(diagrammarHighlight), closeBraceInput];
