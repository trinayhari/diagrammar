/**
 * Light syntax colouring for the import dialog's pasted source (Mermaid, DOT, YAML, Terraform, SQL DDL, draw.io XML):
 * keywords, arrows, strings, ids, keys, punctuation and comments, as HTML spans (tok-* classes in app.css).
 * Only for looks: it never changes the text, and unknown input is just escaped.
 */
const KEYWORDS = new Set([
  // Mermaid
  'flowchart', 'graph', 'subgraph', 'end', 'classDef', 'class', 'style', 'linkStyle', 'click', 'direction', 'erDiagram',
  // Mermaid sequence diagrams
  'sequenceDiagram', 'participant', 'actor', 'autonumber', 'activate', 'deactivate', 'alt', 'else', 'opt', 'loop', 'par',
  'and', 'critical', 'option', 'break', 'rect', 'box', 'Note', 'note', 'over', 'create', 'destroy',
  // Mermaid class and state diagrams
  'classDiagram', 'classDiagram-v2', 'namespace', 'stateDiagram', 'stateDiagram-v2', 'state',
  // DOT
  'digraph', 'strict', 'node', 'edge',
  // Terraform
  'resource', 'data', 'module', 'variable', 'output', 'provider', 'locals', 'terraform',
]);
const VALUES = new Set(['LR', 'RL', 'TB', 'TD', 'BT', 'true', 'false', 'null', 'PK', 'FK', 'UK']);
/** SQL DDL (CREATE TABLE …), matched case-insensitively when the source is SQL. */
const SQL_KEYWORDS = new Set(
  'create table alter add drop constraint primary key foreign references unique not null default index on check if exists cascade restrict delete update set using temporary temp or replace schema comment is'.split(' '),
);
const SQL_TYPES = /^(uuid|text|int|integer|bigint|smallint|serial|bigserial|boolean|bool|timestamptz|timestamp|date|time|numeric|decimal|real|float|double|jsonb|json|bytea|varchar|char|character|varying)$/i;
const isSql = (text: string) => /^\s*(create|alter)\s+(\w+\s+)*table\b/im.test(text);
/** A Mermaid erDiagram relationship: `||--o{`, `}|..|{`, … */
const ER_REL = /^(\|o|\|\||\}o|\}\|)(--|\.\.)(o\||\|\||o\{|\|\{)/;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const span = (cls: string, s: string) => `<span class="tok-${cls}">${esc(s)}</span>`;

const OPERATOR = /^(<?-\.+->?|<?=+>|<?-{2,}>?|<?-+>|--o|--x|~~~|->|<-|=)/;
const BRACKETS = { '[': ']', '(': ')', '{': '}' } as const;

function line(text: string, sql = false): string {
  const t = text.trimStart();
  if (t.startsWith('%%') || t.startsWith('#') || t.startsWith('//') || (sql && t.startsWith('--'))) return esc(text.slice(0, text.length - t.length)) + span('comment', t);
  if (t.startsWith('<')) return xmlLine(text);
  let out = '';
  let i = 0;
  const yamlKey = /^(\s*-?\s*)([\w.\-/]+)(\s*:)(?=\s|$)/.exec(text);
  if (yamlKey && !/[[({]/.test(yamlKey[2])) {
    out += esc(yamlKey[1]) + span('key', yamlKey[2]) + span('punct', yamlKey[3]);
    i = yamlKey[0].length;
  }
  let afterOp = false;
  let first = true;
  const hasArrow = /--|->|=>|\.->/.test(text);
  while (i < text.length) {
    const rest = text.slice(i);
    const ws = /^\s+/.exec(rest);
    if (ws) {
      out += esc(ws[0]);
      i += ws[0].length;
      continue;
    }
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      const m = new RegExp(`^${ch}(?:[^${ch}\\\\]|\\\\.)*${ch}?`).exec(rest)!;
      out += span('str', m[0]);
      i += m[0].length;
      continue;
    }
    if (sql && rest.startsWith('--')) {
      out += span('comment', rest);
      break;
    }
    const rel = ER_REL.exec(rest);
    if (rel) {
      out += span('op', rel[0]);
      i += rel[0].length;
      afterOp = true;
      continue;
    }
    const op = OPERATOR.exec(rest);
    if (op && (op[0] !== '=' || !yamlKey)) {
      out += span('op', op[0]);
      i += op[0].length;
      afterOp = true;
      continue;
    }
    if (ch === '|') {
      // Mermaid edge label: |text|
      const m = /^\|([^|]*)\|?/.exec(rest)!;
      out += span('punct', '|') + esc(m[1]) + (m[0].endsWith('|') && m[0].length > 1 ? span('punct', '|') : '');
      i += m[0].length;
      continue;
    }
    if (ch in BRACKETS || ch === '>') {
      // A node's label in brackets: punctuation around plain text, nested shapes like [( … )] included.
      const open = /^[[({>]+/.exec(rest)![0];
      const close = open
        .split('')
        .reverse()
        .map((c) => (c === '>' ? ']' : BRACKETS[c as keyof typeof BRACKETS]))
        .join('');
      const end = rest.indexOf(close, open.length);
      if (end > 0 && !/[\n]/.test(rest.slice(0, end))) {
        out += span('punct', open) + esc(rest.slice(open.length, end)) + span('punct', close);
        i += end + close.length;
        continue;
      }
      out += span('punct', ch);
      i++;
      continue;
    }
    const word = /^[A-Za-z_][\w.-]*/.exec(rest);
    if (word) {
      const w = word[0];
      const next = text.slice(i + w.length).trimStart()[0];
      const cls = sql
        ? SQL_KEYWORDS.has(w.toLowerCase())
          ? 'kw'
          : SQL_TYPES.test(w)
            ? 'val'
            : ''
        : KEYWORDS.has(w)
          ? 'kw'
          : VALUES.has(w)
            ? 'val'
            : afterOp || (first && hasArrow) || (next && '[({>'.includes(next)) ? 'id' : '';
      out += cls ? span(cls, w) : esc(w);
      i += w.length;
      afterOp = false;
      first = false;
      continue;
    }
    const num = /^-?\d+(\.\d+)?/.exec(rest);
    if (num) {
      out += span('val', num[0]);
      i += num[0].length;
      continue;
    }
    out += /[;,:{}[\]()=]/.test(ch) ? span('punct', ch) : esc(ch);
    i++;
  }
  return out;
}

function xmlLine(text: string): string {
  return text.replace(/(<\/?)([\w:.-]+)|([\w:.-]+)(=)("[^"]*")|(\/?>)|([^<]+?(?=<|$))/g, (m, lt, tag, attr, eq, val, gt, other) => {
    if (tag) return span('punct', lt) + span('kw', tag);
    if (attr) return span('key', attr) + span('punct', eq) + span('str', val);
    if (gt) return span('punct', gt);
    return esc(other ?? m);
  });
}

export function highlightSource(text: string): string {
  const sql = isSql(text);
  return text
    .split('\n')
    .map((l) => line(l, sql))
    .join('\n');
}
