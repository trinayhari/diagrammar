/**
 * A small build-time highlighter for Diagrammar (.dg) source, for the code samples on the site. It colours a
 * line the way the editor does (BRAND-SPEC §4.3): keywords, ids, strings, attribute keys and values, edge
 * operators and comments. It is not the parser: it only has to read the samples the page shows.
 */

export type TokenKind = 'kw' | 'id' | 'str' | 'key' | 'val' | 'op' | 'com' | 'text';
export interface Token {
  kind: TokenKind;
  text: string;
}

const KEYWORDS = new Set(['title', 'direction', 'theme', 'group', 'layout', 'style', 'classDef']);
const ARROW = /^(<\.\.>|<->|<=>|\.\.>|<\.\.|->|<-|--|\.\.|=>|==)/;
const ID = /^[A-Za-z_][A-Za-z0-9_]*(?:[-.][A-Za-z0-9_]+)*/;

/** Where a trailing `# comment` starts (outside strings and brackets, after whitespace), or -1. */
function commentStart(line: string): number {
  let inString = false;
  let depth = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '[') depth++;
    else if (ch === ']') depth = Math.max(0, depth - 1);
    else if (ch === '#' && depth === 0 && (i === 0 || /\s/.test(line[i - 1]))) return i;
  }
  return -1;
}

function readString(s: string, i: number): number {
  let j = i + 1;
  while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1;
  return Math.min(j + 1, s.length);
}

/** Tokens of an attribute list's inside, `key: value, key: "value"`. */
function attrs(s: string, out: Token[]) {
  let i = 0;
  let expectValue = false;
  while (i < s.length) {
    const rest = s.slice(i);
    const space = /^\s+/.exec(rest);
    if (space) {
      out.push({ kind: 'text', text: space[0] });
      i += space[0].length;
      continue;
    }
    if (rest[0] === ',') {
      out.push({ kind: 'text', text: ',' });
      expectValue = false;
      i++;
      continue;
    }
    if (!expectValue) {
      const key = /^[A-Za-z][\w-]*/.exec(rest);
      if (key) {
        out.push({ kind: 'key', text: key[0] });
        i += key[0].length;
        continue;
      }
      if (rest[0] === ':' || rest[0] === '=') {
        out.push({ kind: 'text', text: rest[0] });
        expectValue = true;
        i++;
        continue;
      }
      out.push({ kind: 'text', text: rest[0] });
      i++;
      continue;
    }
    if (rest[0] === '"') {
      const end = readString(s, i);
      out.push({ kind: 'val', text: s.slice(i, end) });
      i = end;
      continue;
    }
    const value = /^[^,"]+/.exec(rest)!;
    const trimmed = value[0].replace(/\s+$/, '');
    out.push({ kind: 'val', text: trimmed });
    i += trimmed.length || 1;
  }
}

/** Tokens of the code part of a line (no comment). */
function code(s: string, out: Token[]) {
  const indent = /^\s*/.exec(s)![0];
  if (indent) out.push({ kind: 'text', text: indent });
  let i = indent.length;
  let first = true;
  let label = false;
  while (i < s.length) {
    const rest = s.slice(i);
    const space = /^\s+/.exec(rest);
    if (space) {
      out.push({ kind: 'text', text: space[0] });
      i += space[0].length;
      continue;
    }
    if (rest[0] === '"') {
      const end = readString(s, i);
      out.push({ kind: 'str', text: s.slice(i, end) });
      i = end;
      continue;
    }
    if (rest[0] === '[') {
      let depth = 0;
      let j = i;
      for (; j < s.length; j++) {
        if (s[j] === '"') j = readString(s, j) - 1;
        else if (s[j] === '[') depth++;
        else if (s[j] === ']' && --depth === 0) break;
      }
      out.push({ kind: 'text', text: '[' });
      attrs(s.slice(i + 1, j), out);
      if (j < s.length) out.push({ kind: 'text', text: ']' });
      i = j + 1;
      label = false;
      continue;
    }
    if (label) {
      const text = /^[^["{]+/.exec(rest);
      if (text) {
        const trimmed = text[0].replace(/\s+$/, '');
        out.push({ kind: 'text', text: trimmed || text[0] });
        i += trimmed.length || text[0].length;
        continue;
      }
    }
    const arrow = ARROW.exec(rest);
    if (arrow && !label) {
      out.push({ kind: 'op', text: arrow[0] });
      i += arrow[0].length;
      continue;
    }
    const id = ID.exec(rest);
    if (id && !label) {
      const word = id[0];
      if (first && KEYWORDS.has(word)) {
        out.push({ kind: 'kw', text: word });
        i += word.length;
        first = false;
        if (word === 'direction' || word === 'theme') {
          const value = s.slice(i);
          const lead = /^\s*/.exec(value)![0];
          if (lead) out.push({ kind: 'text', text: lead });
          if (value.trim()) out.push({ kind: 'val', text: value.trim() });
          return;
        }
        continue;
      }
      out.push({ kind: 'id', text: word });
      i += word.length;
      first = false;
      continue;
    }
    if (rest[0] === ':') {
      out.push({ kind: 'text', text: ':' });
      label = true;
      i++;
      continue;
    }
    out.push({ kind: 'text', text: rest[0] });
    i++;
    first = false;
  }
}

export function tokenizeLine(line: string): Token[] {
  const out: Token[] = [];
  const at = commentStart(line);
  const body = at >= 0 ? line.slice(0, at) : line;
  if (/^\s*\/\//.test(body)) {
    out.push({ kind: 'com', text: line });
    return out;
  }
  code(body, out);
  if (at >= 0) out.push({ kind: 'com', text: line.slice(at) });
  // Merge neighbours of the same kind, so the HTML stays small.
  return out.reduce<Token[]>((acc, t) => {
    const last = acc[acc.length - 1];
    if (last && last.kind === t.kind) last.text += t.text;
    else if (t.text) acc.push({ ...t });
    return acc;
  }, []);
}

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function highlightLine(line: string): string {
  return tokenizeLine(line)
    .map((t) => (t.kind === 'text' ? escapeHtml(t.text) : `<span class="t-${t.kind}">${escapeHtml(t.text)}</span>`))
    .join('');
}

export interface CodeOptions {
  /** Number of the first line. */
  start?: number;
  /** Line numbers drawn as an agent's change. */
  agentLines?: number[];
}

/** A block of numbered, highlighted lines (the markup the site's `.code` styles draw). */
export function highlightBlock(source: string, { start = 1, agentLines = [] }: CodeOptions = {}): string {
  const lines = source.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  return lines
    .map((line, i) => {
      const n = start + i;
      const agent = agentLines.includes(n);
      return `<span class="line${agent ? ' line-agent' : ''}"><span class="ln" aria-hidden="true">${n}</span><span class="lc">${highlightLine(line) || ' '}</span></span>`;
    })
    .join('');
}
