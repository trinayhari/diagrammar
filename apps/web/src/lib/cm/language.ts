/** Diagrammar syntax highlighting for CodeMirror 6 (a StreamLanguage tokenizer). */
import { HighlightStyle, StreamLanguage, syntaxHighlighting, type StreamParser, type StringStream } from '@codemirror/language';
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
}

const ARROW = /^(<\.\.>|<->|<=>|\.\.>|<\.\.|->|<-|--|\.\.|=>|==)/;
const ID = /^[A-Za-z_][A-Za-z0-9_]*(?:[-.][A-Za-z0-9_]+)*/;

function startLine(state: State, stream: StringStream) {
  state.inAttrs = false;
  state.expectValue = false;
  state.inLabel = false;
  state.directive = null;
  state.isGroup = false;
  state.first = true;
  const indent = /^[ \t]*/.exec(stream.string)![0].length;
  const body = stream.string.slice(indent);
  const code = stripTrailingComment(body);
  state.commentAt = code.length < body.length ? indent + code.length : -1;
  const line = (state.commentAt >= 0 ? stream.string.slice(0, state.commentAt) : stream.string).replace(/"(?:[^"\\]|\\.)*"/g, '""');
  const head = line.split(/[:[]/)[0];
  state.isEdge = /(<\.\.>|<->|<=>|\.\.>|<\.\.|->|<-|--|\.\.|=>|==)/.test(head);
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
  }),
  copyState: (s) => ({ ...s }),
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
  languageData: { commentTokens: { line: '#' } },
  tokenTable: { labelName: t.labelName, color: t.color, brace: t.brace, squareBracket: t.squareBracket },
};

export const diagrammarLanguage = StreamLanguage.define<State>(diagrammarStreamParser);

function tokenCode(stream: StringStream, state: State): string | null {
  if (stream.eatSpace()) return null;
  const first = state.first;
  state.first = false;

  if (first && (stream.match('#') || stream.match('//'))) {
    stream.skipToEnd();
    return 'comment';
  }

  if (state.inLayout) {
    if (first && stream.match(/^\}/)) {
      state.inLayout = false;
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
      return 'squareBracket';
    }
    if (stream.eat(',')) {
      state.expectValue = false;
      return 'punctuation';
    }
    if (!state.expectValue) {
      if (stream.match(/^[A-Za-z][\w-]*/)) return 'propertyName';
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
    if (stream.peek() === '[') {
      stream.next();
      state.inLabel = false;
      state.inAttrs = true;
      return 'squareBracket';
    }
    if (stream.peek() === '{') {
      stream.next();
      state.inLabel = false;
      return 'brace';
    }
    stream.match(/^[^[{"]+/);
    return 'labelName';
  }

  if (state.directive) {
    stream.skipToEnd();
    return state.directive === 'title' ? 'string' : 'atom';
  }

  if (first) {
    if (stream.match(/^layout(?=\s*\{)/)) {
      state.inLayout = true;
      return 'keyword';
    }
    const d = stream.match(/^(title|direction|theme|spacing)(?=\s|$)/, false) as RegExpMatchArray | null;
    if (d && !/^\w+\s*(:|->|<-|--|\.\.|=>|==|&|\[)/.test(stream.string.slice(stream.pos))) {
      stream.match(d[0]);
      state.directive = d[0];
      return 'keyword';
    }
    if (stream.match(/^group(?=\s+[A-Za-z_])/) && !/^group\s*(:|->|<-|--|&|\[)/.test(stream.string.trim())) {
      state.isGroup = true;
      return 'keyword';
    }
  }

  if (stream.match(ARROW)) return 'operator';
  if (stream.eat('&')) return 'operator';
  if (stream.eat('{') || stream.eat('}')) return 'brace';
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

export const diagrammarHighlight = HighlightStyle.define([
  { tag: t.comment, color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: t.keyword, color: 'var(--syn-keyword)', fontWeight: '600' },
  { tag: t.operator, color: 'var(--syn-operator)', fontWeight: '600' },
  { tag: t.definition(t.variableName), color: 'var(--syn-def)', fontWeight: '500' },
  { tag: t.variableName, color: 'var(--syn-var)' },
  { tag: t.string, color: 'var(--syn-string)' },
  { tag: t.labelName, color: 'var(--syn-label)' },
  { tag: t.propertyName, color: 'var(--syn-prop)' },
  { tag: t.atom, color: 'var(--syn-atom)' },
  { tag: t.color, color: 'var(--syn-atom)' },
  { tag: t.number, color: 'var(--syn-number)' },
  { tag: [t.brace, t.squareBracket, t.punctuation], color: 'var(--syn-punct)' },
  { tag: t.invalid, color: 'var(--syn-invalid)' },
]);

export const diagrammar = () => [diagrammarLanguage, syntaxHighlighting(diagrammarHighlight)];
