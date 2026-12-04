/**
 * Mermaid `erDiagram` interop: import entity-relationship diagrams as `kind er` source (entities become tables,
 * attributes rows, relationships table-level edges with crow's-foot cardinalities), and export tables back.
 *
 * Mermaid's grammar: packages/mermaid/src/diagrams/er/parser/erDiagram.jison. A relationship is
 * `LEFT <left-card><line><right-card> RIGHT : label`; each cardinality marker sits at (and describes) the entity next
 * to it, as Diagrammar's arrowStart / arrowEnd do: `CUSTOMER ||--o{ ORDER` is `CUSTOMER -> ORDER [card: "1:0..n"]`.
 */
import type { ArrowHead, Diagram, DiagramNode, Direction, TableRow } from '../types.js';
import type { MermaidExportOptions } from './mermaid.js';
import { printEdge, printNode } from '../edits.js';
import { printCardinality, printRow } from '../table.js';
import { quoteAlways, safely, slugId, type ImportResult } from './common.js';

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

/** Cardinality tokens, longest first (Mermaid's lexer takes either side's markers on both sides). */
const CARDS: [RegExp, ArrowHead][] = (
  [
    ['one\\s+or\\s+zero', 'zero-or-one'],
    ['one\\s+or\\s+more', 'one-or-many'],
    ['one\\s+or\\s+many', 'one-or-many'],
    ['zero\\s+or\\s+one', 'zero-or-one'],
    ['zero\\s+or\\s+more', 'zero-or-many'],
    ['zero\\s+or\\s+many', 'zero-or-many'],
    ['many\\(0\\)', 'zero-or-many'],
    ['many\\(1\\)', 'one-or-many'],
    ['only\\s+one', 'one'],
    ['1\\+', 'one-or-many'],
    ['0\\+', 'zero-or-many'],
    ['\\|o', 'zero-or-one'],
    ['o\\|', 'zero-or-one'],
    ['\\}o', 'zero-or-many'],
    ['o\\{', 'zero-or-many'],
    ['\\}\\|', 'one-or-many'],
    ['\\|\\{', 'one-or-many'],
    ['\\|\\|', 'one'],
    ['many(?![\\w(])', 'zero-or-many'],
    ['one(?!\\w)', 'one'],
    ['1(?![\\d.])', 'one'],
    // MD_PARENT ("u"), a parent in Mermaid's model: drawn as exactly one.
    ['u(?=[.\\-|])', 'one'],
  ] as [string, ArrowHead][]
).map(([re, h]) => [new RegExp(re, 'iy'), h]);

/** Identifying (`--`, `to`) and non-identifying (`..`, `.-`, `-.`, `optionally to`) lines. */
const LINES: [RegExp, boolean][] = [
  [/--/y, true],
  [/\.\./y, false],
  [/\.-/y, false],
  [/-\./y, false],
  [/optionally\s+to(?!\w)/iy, false],
  [/to(?!\w)/iy, true],
];

/** An unquoted entity name: letters, digits, `_`, `*`, any non-ASCII, and `-`/`.` not starting a line (`--`, `..`). */
const NAME = /(?:[^\x00-\x7F]|[A-Za-z0-9_*]|[.-](?![.-]))+/y;
const DIRECTIONS: Record<string, Direction> = { TB: 'down', TD: 'down', BT: 'up', LR: 'right', RL: 'left' };
const DEFAULT_START: ArrowHead = 'zero-or-many';
const DEFAULT_END: ArrowHead = 'one';
const SYNTAX_HINT = 'Mermaid ER lines look like CUSTOMER { string name PK "comment" }, CUSTOMER["Label"], or CUSTOMER ||--o{ ORDER : places.';

interface Entity {
  name: string;
  alias?: string;
  rows: Omit<TableRow, 'line'>[];
  group: number | null;
}
interface Rel {
  from: string;
  to: string;
  start: ArrowHead;
  end: ArrowHead;
  identifying: boolean;
  label?: string;
}
interface Sub {
  name: string;
  title?: string;
  parent: number | null;
}

/**
 * Import a Mermaid `erDiagram` as `kind er` Diagrammar source. Called by importMermaid with front matter and `%%`
 * comments already removed; also accepts raw text. Never throws.
 */
export function importMermaidEr(text: string, ctx: { title?: string } = {}): ImportResult {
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
  let src = text.replace(/\r\n?/g, '\n');
  let title = ctx.title;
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
  const header = /^\s*erDiagram\b/.exec(src);
  if (!header) return { source: '', warnings: ['Not a Mermaid ER diagram: the text should start with "erDiagram".'] };

  const entities = new Map<string, Entity>();
  const rels: Rel[] = [];
  const subs: Sub[] = [];
  const stack: number[] = [];
  let direction: Direction | undefined;
  let i = header[0].length;

  const at = (re: RegExp): RegExpExecArray | null => {
    re.lastIndex = i;
    const m = re.exec(src);
    if (m) i = re.lastIndex;
    return m;
  };
  const spaces = () => at(/[ \t]*/y);
  const restOfLine = () => {
    const m = at(/[^\n]*/y);
    return m ? m[0] : '';
  };
  const entity = (name: string): Entity => {
    let e = entities.get(name);
    if (!e) {
      e = { name, rows: [], group: stack.length ? stack[stack.length - 1] : null };
      entities.set(name, e);
    }
    return e;
  };
  const readName = (): string | undefined => {
    const q = at(/"([^"\n]*)"/y);
    if (q) return q[1];
    const m = at(NAME);
    return m ? m[0] : undefined;
  };
  const styleClasses = () => {
    spaces();
    if (at(/:::[ \t]*[^\s{[:]+/y)) warn('Mermaid styles (classDef, class, style, :::) were not imported. Color a table with [color: blue] after its name, e.g. users [color: blue] { … }.');
  };
  const readCard = (): ArrowHead | undefined => {
    for (const [re, h] of CARDS) if (at(re)) return h;
    return undefined;
  };

  while (i < src.length) {
    at(/[\s;]*/y);
    if (i >= src.length) break;
    let m: RegExpExecArray | null;
    if ((m = at(/direction[ \t]+(TB|TD|BT|RL|LR)\b[^\n]*/iy))) {
      direction = DIRECTIONS[m[1].toUpperCase()];
      continue;
    }
    if ((m = at(/title[ \t]+([^\n]+)/iy))) {
      title ??= m[1].trim().replace(/^(["'])(.*)\1$/, '$2');
      continue;
    }
    if (at(/accDescr[ \t]*\{[^}]*\}?/iy) || at(/acc(Title|Descr)[ \t]*:[^\n]*/iy)) continue;
    if (at(/(classDef|class|style)\b[^\n]*/iy)) {
      warn('Mermaid styles (classDef, class, style, :::) were not imported. Color a table with [color: blue] after its name, e.g. users [color: blue] { … }.');
      continue;
    }
    if (at(/subgraph\b[ \t]*/iy)) {
      const name = readName() ?? `group${subs.length + 1}`;
      spaces();
      const t = at(/\[[ \t]*("([^"\n]*)"|[^\]\n]*)[ \t]*\]/y);
      restOfLine();
      subs.push({ name, title: t ? (t[2] ?? t[1]).trim() : undefined, parent: stack.length ? stack[stack.length - 1] : null });
      stack.push(subs.length - 1);
      continue;
    }
    if (at(/end\b[^\n]*/iy)) {
      stack.pop();
      continue;
    }

    const name = readName();
    if (name === undefined) {
      const bad = restOfLine().trim() || src[i++];
      warn(`Skipped a line that could not be read: "${bad.slice(0, 80)}". ${SYNTAX_HINT}`);
      continue;
    }
    const e = entity(name);
    styleClasses();
    spaces();
    const alias = at(/\[[ \t]*(?:"([^"\n]*)"|([^\]\n]*?))[ \t]*\]/y);
    if (alias) {
      const a = (alias[1] ?? alias[2] ?? '').trim();
      if (a) e.alias = a;
      styleClasses();
    }
    spaces();
    if (src[i] === '{') {
      i++;
      readBlock(e);
      continue;
    }
    // A relationship?
    const before = i;
    const start = readCard();
    let identifying: boolean | undefined;
    let end: ArrowHead | undefined;
    if (start) {
      spaces();
      for (const [re, id] of LINES)
        if (at(re)) {
          identifying = id;
          break;
        }
      spaces();
      if (identifying !== undefined) end = readCard();
    }
    if (!start || identifying === undefined || !end) {
      i = before;
      const rest = restOfLine().trim();
      if (rest)
        warn(
          start
            ? `Could not read the relationship "${name} ${rest.slice(0, 60)}"; kept "${name}" without it. Write it as A ||--o{ B : label, with a marker on each side (|o, ||, }o, }| on the left; o|, ||, o{, |{ on the right) and -- or .. between.`
            : `Skipped "${rest.slice(0, 60)}" after "${name}". ${SYNTAX_HINT}`,
        );
      continue;
    }
    spaces();
    const other = readName();
    if (other === undefined) {
      const rest = restOfLine().trim();
      warn(`The relationship from "${name}" has no second entity ("${rest.slice(0, 60)}"); skipped it. Name both entities: ${name} ||--o{ ORDER : places.`);
      continue;
    }
    entity(other);
    styleClasses();
    spaces();
    let label: string | undefined;
    if (src[i] === ':') {
      i++;
      spaces();
      const q = at(/"([^"\n]*)"/y);
      label = (q ? q[1] : restOfLine()).trim();
      restOfLine();
    } else {
      const rest = restOfLine().trim();
      if (rest) warn(`Ignored "${rest.slice(0, 60)}" after the relationship ${name} → ${other}. Its label goes after a colon: ${name} ||--o{ ${other} : "label".`);
    }
    rels.push({ from: name, to: other, start, end, identifying, label: label || undefined });
  }

  function readBlock(e: Entity) {
    type Tok = { k: 'word' | 'key' | 'comment' | 'comma' | 'q'; v: string };
    const toks: Tok[] = [];
    let closed = false;
    while (i < src.length) {
      at(/\s*/y);
      if (i >= src.length) break;
      const ch = src[i];
      if (ch === '}') {
        i++;
        closed = true;
        break;
      }
      let m: RegExpExecArray | null;
      if ((m = at(/"([^"]*)"/y))) toks.push({ k: 'comment', v: m[1].replace(/\s+/g, ' ') });
      else if ((m = at(/`([^`]*)`/y))) toks.push({ k: 'word', v: m[1].replace(/\s+/g, ' ').trim() || '_' });
      else if (ch === ',') {
        i++;
        toks.push({ k: 'comma', v: ',' });
      } else if (ch === '?') {
        i++;
        toks.push({ k: 'q', v: '?' });
      } else if ((m = at(/(PK|FK|UK)(?![\w\-[\]().*\u00C0-\uFFFF])/iy))) toks.push({ k: 'key', v: m[1].toUpperCase() });
      else if ((m = at(/[^\s"`,?{}]+(?:,(?=[^\s"`,?{}])[^\s"`,?{}]*)*/y))) toks.push({ k: 'word', v: m[0] });
      else {
        warn(`Skipped "${ch}" in the attributes of "${e.name}". Attributes look like: string name PK, FK "comment".`);
        i++;
      }
    }
    if (!closed) warn(`The attribute block of "${e.name}" is never closed; read it to the end of the text. Close it with "}".`);
    let k = 0;
    while (k < toks.length) {
      const t = toks[k];
      if (t.k !== 'word') {
        warn(`Skipped ${t.k === 'comment' ? `the comment "${t.v}"` : `"${t.v}"`} in the attributes of "${e.name}": an attribute starts with its type, then its name (string name PK "comment").`);
        k++;
        continue;
      }
      let type: string | undefined = t.v;
      k++;
      let nullable = false;
      if (toks[k]?.k === 'q') {
        nullable = true;
        k++;
      }
      let name: string;
      if (toks[k]?.k === 'word') name = toks[k++].v;
      else {
        warn(`The attribute "${type}" of "${e.name}" is a single word; imported it as a column without a type. Mermaid attributes are a type, then a name: string ${type}.`);
        name = type;
        type = undefined;
      }
      const row: Omit<TableRow, 'line'> = { name };
      if (name.startsWith('*') && name.length > 1) {
        row.name = name.slice(1);
        row.pk = true;
      }
      // `_` is the placeholder exportMermaidEr writes for a column without a type.
      if (type && type !== '_') row.type = type;
      if (nullable) row.nullable = true;
      while (toks[k]?.k === 'key' || toks[k]?.k === 'comma') {
        const key = toks[k++];
        if (key.v === 'PK') row.pk = true;
        else if (key.v === 'FK') row.fk = true;
        else if (key.v === 'UK') row.unique = true;
      }
      if (toks[k]?.k === 'comment') {
        const c = toks[k++].v.trim();
        if (c) row.note = c;
      }
      if (e.rows.some((r) => r.name === row.name)) {
        warn(`"${e.name}" has the attribute "${row.name}" twice; kept the first. Give each attribute its own name.`);
        continue;
      }
      e.rows.push(row);
    }
  }

  return { source: printSource(entities, rels, subs, title, direction), warnings };
}

function printSource(entities: Map<string, Entity>, rels: Rel[], subs: Sub[], title: string | undefined, direction: Direction | undefined): string {
  const taken = new Set<string>();
  const uniq = (raw: string, fallback: string) => {
    // Dots would read as table.row in edges.
    const base = slugId(raw, fallback).replace(/\./g, '_');
    let id = base;
    for (let k = 2; taken.has(id.toLowerCase()); k++) id = `${base}_${k}`;
    taken.add(id.toLowerCase());
    return id;
  };
  const ids = new Map<string, string>();
  for (const e of entities.values()) ids.set(e.name, uniq(e.name, 't'));
  const subIds = subs.map((s) => uniq(s.name, 'g'));

  const head = ['kind er'];
  if (title) head.push(`title ${quoteAlways(title)}`);
  if (direction) head.push(`direction ${direction}`);
  const blocks: string[] = [head.join('\n')];

  const tableLines = (e: Entity, indent: string): string[] => {
    const id = ids.get(e.name)!;
    const label = e.alias ?? (e.name !== id ? e.name : undefined);
    const line = indent + printNode(id, label, {});
    if (!e.rows.length) return [line];
    return [line + ' {', ...e.rows.map((r) => `${indent}  ${printRow(r)}`), indent + '}'];
  };
  const top = [...entities.values()].filter((e) => e.group === null);
  if (top.length) blocks.push(top.flatMap((e) => tableLines(e, '')).join('\n'));
  const used = (k: number): boolean => [...entities.values()].some((e) => e.group === k) || subs.some((s, j) => s.parent === k && used(j));
  const printSub = (k: number, indent: string): string[] => {
    const s = subs[k];
    const label = s.title ?? (s.name !== subIds[k] ? s.name : undefined);
    const lines = [`${indent}group ${subIds[k]}${label !== undefined ? ' ' + quoteAlways(label) : ''} {`];
    for (const e of entities.values()) if (e.group === k) lines.push(...tableLines(e, indent + '  '));
    subs.forEach((x, j) => {
      if (x.parent === k && used(j)) lines.push(...printSub(j, indent + '  '));
    });
    lines.push(`${indent}}`);
    return lines;
  };
  subs.forEach((s, k) => {
    if (s.parent === null && used(k)) blocks.push(printSub(k, '').join('\n'));
  });
  if (rels.length)
    blocks.push(
      rels
        .map((r) => {
          const card = r.start === DEFAULT_START && r.end === DEFAULT_END ? undefined : printCardinality(r.start, r.end);
          return printEdge([[ids.get(r.from)!], [ids.get(r.to)!]], [r.identifying ? '->' : '..>'], r.label, card ? { card } : {});
        })
        .join('\n'),
    );
  return blocks.join('\n\n') + '\n';
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

const MERMAID_DIR: Record<Direction, string> = { right: 'LR', down: 'TB', left: 'RL', up: 'BT' };

/** Each head as a Mermaid marker on the left (at the first entity) and on the right. Non-ER heads read as "one". */
const LEFT: Partial<Record<ArrowHead, string>> = { 'zero-or-one': '|o', circle: '|o', 'one-or-many': '}|', 'zero-or-many': '}o', many: '}o' };
const RIGHT: Partial<Record<ArrowHead, string>> = { 'zero-or-one': 'o|', circle: 'o|', 'one-or-many': '|{', 'zero-or-many': 'o{', many: 'o{' };

/**
 * Entity names that Mermaid's lexer would read as something else: it takes the first matching rule, so `one_time`
 * lexes as the cardinality "one", `classes` as the keyword "class", `token` as "to".
 */
const RISKY_NAME = /^(one|only|zero|many|to|optionally|class|style|subgraph|end\b|erdiagram|u[.\-|]|[0-9])/i;

/** Mermaid's attribute words: a letter, `_` or `*`, then letters, digits, `-_[]().,*` (any non-ASCII too). */
function attrWord(s: string): string {
  let w = s
    .trim()
    .replace(/\s*,\s*/g, ',')
    .replace(/\s*([()[\]])\s*/g, '$1')
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9\-_[\]().,*\u00C0-\uFFFF]/g, '_');
  if (!/^[A-Za-z_*\u00C0-\uFFFF]/.test(w)) w = '_' + w;
  if (/^(pk|fk|uk)$/i.test(w)) w += '_';
  return w;
}

/** Text inside a Mermaid double-quoted string (no quotes; entity names also no `%` or `\`). */
const mermaidString = (s: string) => s.replace(/"/g, "'").replace(/[%\\]/g, ' ').replace(/\s*\n\s*/g, ' ').trim();

/**
 * Export a diagram's tables as a Mermaid `erDiagram`: each node an entity (its rows the attributes, its label an
 * alias), each edge between nodes a relationship with crow's-foot markers from its heads, `--` when solid and `..`
 * when dashed. Edges between rows become relationships between their tables, labelled with the start row's name
 * when they have no label. Groups are flattened (Mermaid's ER subgraphs need 11.17).
 */
export function exportMermaidEr(diagram: Diagram, opts: MermaidExportOptions = {}): string {
  const out: string[] = [];
  if (diagram.title) out.push('---', `title: ${JSON.stringify(diagram.title)}`, '---');
  out.push('erDiagram');
  if (!opts.legacyShapes && diagram.direction !== 'down') out.push(`  direction ${MERMAID_DIR[diagram.direction]}`);
  const names = new Map<string, string>();
  for (const n of diagram.nodes) {
    const plain = /^(?:[^\x00-\x7F]|[A-Za-z0-9_*]|[.-](?![.-]))+$/.test(n.id) && !RISKY_NAME.test(n.id);
    names.set(n.id, plain ? n.id : `"${mermaidString(n.id) || 'entity'}"`);
  }
  const entity = (n: DiagramNode): string[] => {
    let head = names.get(n.id)!;
    const label = mermaidString(n.label);
    if (label && n.label !== n.id) head += `["${label}"]`;
    if (!n.rows?.length) return [`  ${head}`];
    const lines = [`  ${head} {`];
    for (const r of n.rows) {
      let line = `    ${r.type ? attrWord(r.type) : '_'}${r.nullable && !opts.legacyShapes ? '?' : ''} ${attrWord(r.name)}`;
      const keys = [r.pk && 'PK', r.fk && 'FK', r.unique && !r.pk && 'UK'].filter(Boolean);
      if (keys.length) line += ' ' + keys.join(', ');
      if (r.note) line += ` "${r.note.replace(/"/g, "'").replace(/\s*\n\s*/g, ' ')}"`;
      lines.push(line);
    }
    lines.push('  }');
    return lines;
  };
  for (const n of diagram.nodes) out.push(...entity(n));
  for (const e of diagram.edges) {
    const a = names.get(e.from);
    const b = names.get(e.to);
    if (!a || !b) continue; // an edge to a group
    const line = e.style === 'solid' ? '--' : '..';
    const label = mermaidString(e.label ?? e.fromRow ?? e.toRow ?? '');
    out.push(`  ${a} ${LEFT[e.arrowStart] ?? '||'}${line}${RIGHT[e.arrowEnd] ?? '||'} ${b} : "${label}"`);
  }
  return out.join('\n') + '\n';
}
