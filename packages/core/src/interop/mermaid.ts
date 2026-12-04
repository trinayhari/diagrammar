/**
 * Mermaid interop: export a diagram as a Mermaid `flowchart`, and import Mermaid flowcharts
 * (`flowchart` / `graph`) into Diagrammar source.
 */
import { toActivity } from './activity.js';
import type { ArrowHead, Attrs, Diagram, DiagramNode, Direction, EdgeStyle, Shape } from '../types.js';
import { exportMermaidEr, importMermaidEr } from './mermaid-er.js';
import { exportMermaidClass, importMermaidClass } from './mermaid-class.js';
import { exportMermaidState, importMermaidState } from './mermaid-state.js';
import { exportMermaidSequence, importMermaidSequence } from './mermaid-sequence.js';
import { importMermaidC4, exportMermaidC4 } from './mermaid-c4.js';
import { importMermaidMindmap, exportMermaidMindmap } from './mermaid-mindmap.js';
import { SourceBuilder, codePoint, hasOwn, safely, colorAttrs, edgeOperator, orient, paletteName, groupColors, groupDepth, nodeColors, normalizeColor, opaque, cssOr, decodeEntities, type ImportResult } from './common.js';

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export interface MermaidExportOptions {
  /**
   * Only use the classic bracket shapes (no `@{ shape: ... }`), for renderers older than Mermaid 11.3.
   * Documents, clouds, queues, notes and people are then approximated.
   */
  legacyShapes?: boolean;
  /** Emit icon nodes as Mermaid icon shapes (`@{ icon: "logos:..." }`). The viewer must register the icon pack. */
  icons?: boolean;
  /** Theme whose colors go into classDef/style lines (defaults to the diagram's). */
  theme?: string;
}

const MERMAID_DIR: Record<Direction, string> = { right: 'LR', down: 'TB', left: 'RL', up: 'BT' };
const MERMAID_RESERVED = new Set(['end', 'graph', 'flowchart', 'subgraph', 'style', 'class', 'classdef', 'click', 'linkstyle', 'direction', 'default', 'call', 'href', 'callback', 'interpolate']);

function mermaidText(s: string): string {
  return s.replace(/"/g, '#quot;').replace(/\n/g, '<br>');
}

const CLASSIC: Partial<Record<Shape, [string, string]>> = {
  rect: ['[', ']'],
  rounded: ['(', ')'],
  stadium: ['([', '])'],
  ellipse: ['([', '])'],
  cylinder: ['[(', ')]'],
  circle: ['((', '))'],
  diamond: ['{', '}'],
  hexagon: ['{{', '}}'],
  parallelogram: ['[/', '/]'],
};
const EXTENDED: Partial<Record<Shape, string>> = { document: 'doc', cloud: 'cloud', queue: 'h-cyl', note: 'notch-rect', person: 'person', text: 'text', start: 'sm-circ', final: 'fr-circ', bar: 'fork', receive: 'odd' };
const LEGACY_FALLBACK: Partial<Record<Shape, [string, string]>> = {
  document: ['[', ']'],
  cloud: ['((', '))'],
  queue: ['[(', ')]'],
  note: ['[', ']'],
  person: ['((', '))'],
  text: ['[', ']'],
  icon: ['(', ')'],
  start: ['((', '))'],
  final: ['(((', ')))'],
  bar: ['[', ']'],
  send: ['[', ']'],
  // Mermaid's asymmetric shape is notched on the left, like an accept event.
  receive: ['>', ']'],
};
/** Shapes Mermaid draws without a label (as Diagrammar does). */
const UNLABELLED = new Set<Shape>(['start', 'final', 'bar']);

/** Export a diagram as Mermaid flowchart text. */
export function exportMermaid(diagram: Diagram, opts: MermaidExportOptions = {}): string {
  // A diagram of tables in any kind is an ER diagram too.
  const tables = diagram.nodes.length > 0 && diagram.nodes.every((n) => n.shape === 'table');
  const own = (hasOwn(MERMAID_KIND_EXPORTERS, diagram.kind) ? MERMAID_KIND_EXPORTERS[diagram.kind] : undefined) ?? (tables ? MERMAID_KIND_EXPORTERS.er : undefined);
  if (own) return own(diagram, opts);
  const theme = opts.theme ?? diagram.theme;
  const ids = new Map<string, string>();
  const used = new Set<string>();
  const mid = (id: string) => {
    let m = ids.get(id);
    if (m) return m;
    let base = id.replace(/\./g, '_');
    if (MERMAID_RESERVED.has(base.toLowerCase())) base += '_';
    m = base;
    for (let i = 2; used.has(m.toLowerCase()); i++) m = `${base}_${i}`;
    used.add(m.toLowerCase());
    ids.set(id, m);
    return m;
  };
  for (const g of diagram.groups) mid(g.id);
  for (const n of diagram.nodes) mid(n.id);

  const out: string[] = [];
  if (diagram.title) out.push('---', `title: ${JSON.stringify(diagram.title)}`, '---');
  out.push(`flowchart ${MERMAID_DIR[diagram.direction]}`);
  // Mermaid has no swimlanes: lanes are subgraphs, and this comment brings them back as lanes on import.
  if (diagram.kind === 'activity') out.push(`  ${ACTIVITY_MARK}`);

  const nodeLine = (n: DiagramNode): string => {
    const id = mid(n.id);
    const label = mermaidText(n.label);
    if (n.shape === 'icon' && opts.icons && n.icon) return `${id}@{ icon: "${n.icon}", form: "square", label: "${label}", pos: "b" }`;
    const classic = CLASSIC[n.shape];
    if (classic) return `${id}${classic[0]}"${label}"${classic[1]}`;
    if (!opts.legacyShapes && EXTENDED[n.shape]) return UNLABELLED.has(n.shape) ? `${id}@{ shape: ${EXTENDED[n.shape]} }` : `${id}@{ shape: ${EXTENDED[n.shape]}, label: "${label}" }`;
    const fb = LEGACY_FALLBACK[n.shape] ?? ['(', ')'];
    return `${id}${fb[0]}"${label}"${fb[1]}`;
  };

  const emit = (parent: string | null, indent: string) => {
    for (const n of diagram.nodes.filter((x) => x.parent === parent)) out.push(indent + nodeLine(n));
    for (const g of diagram.groups.filter((x) => x.parent === parent)) {
      out.push(`${indent}subgraph ${mid(g.id)} ["${mermaidText(g.label)}"]`);
      emit(g.id, indent + '  ');
      out.push(`${indent}end`);
    }
  };
  emit(null, '  ');

  const linkStyles: string[] = [];
  diagram.edges.forEach((e, i) => {
    const thick = e.thickness >= 2.5 && e.style === 'solid';
    const dashed = e.style !== 'solid';
    const endCh = (h: ArrowHead) => (h === 'none' ? '' : h === 'circle' ? 'o' : '>');
    const startCh = (h: ArrowHead) => (h === 'none' ? '' : h === 'circle' ? 'o' : '<');
    const s = startCh(e.arrowStart);
    const t = endCh(e.arrowEnd);
    let link: string;
    if (dashed) link = `${s}-.-${t}`;
    else if (thick) link = t || s ? `${s}==${t || '='}` : '===';
    else link = t || s ? `${s}--${t || '-'}` : '---';
    if (dashed && !t && !s) link = '-.-';
    const label = e.label ? `|"${mermaidText(e.label).replace(/\|/g, '#124;')}"|` : '';
    out.push(`  ${mid(e.from)} ${link}${label} ${mid(e.to)}`);
    const st: string[] = [];
    if (e.color) st.push(`stroke:${opaque(cssOr(e.color, '#8e898a'))}`);
    if (e.thickness !== 1.5 && e.thickness !== 2.5) st.push(`stroke-width:${e.thickness}px`);
    if (e.style === 'dotted') st.push('stroke-dasharray:2 4');
    if (st.length) linkStyles.push(`  linkStyle ${i} ${st.join(',')}`);
  });

  // Colors: one classDef per distinct color combination.
  const classes = new Map<string, { name: string; members: string[] }>();
  for (const n of diagram.nodes) {
    if (!n.color && !n.fill && !n.stroke && !n.textColor) continue;
    const c = nodeColors(n, theme);
    const def = `fill:${opaque(c.fill)},stroke:${opaque(c.stroke)},color:${opaque(c.text)}`;
    let cls = classes.get(def);
    if (!cls) {
      const base = n.color && /^[a-z]+$/.test(n.color) ? n.color : `c${classes.size + 1}`;
      const name = [...classes.values()].some((x) => x.name === base) ? `${base}${classes.size + 1}` : base;
      cls = { name, members: [] };
      classes.set(def, cls);
    }
    cls.members.push(mid(n.id));
  }
  for (const [def, cls] of classes) out.push(`  classDef ${cls.name} ${def}`);
  for (const cls of classes.values()) out.push(`  class ${cls.members.join(',')} ${cls.name}`);
  for (const g of diagram.groups) {
    if (!g.color && !g.fill && !g.stroke) continue;
    const c = groupColors(g, groupDepth(diagram.groups, g.id), theme);
    out.push(`  style ${mid(g.id)} fill:${c.fill ? opaque(c.fill) : 'none'},stroke:${opaque(c.stroke)},color:${opaque(c.text)}`);
  }
  out.push(...linkStyles);
  return out.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

const OTHER_TYPES =
  /^(sequenceDiagram|classDiagram(-v2)?|stateDiagram(-v2)?|erDiagram|gantt|pie|journey|gitGraph|mindmap|timeline|quadrantChart|requirementDiagram|C4Context|C4Container|C4Component|C4Dynamic|C4Deployment|sankey(-beta)?|xychart(-beta)?|block(-beta)?|architecture(-beta)?|packet(-beta)?|kanban|radar(-beta)?|treemap(-beta)?|zenuml|info)\b/;

const DIRS: Record<string, Direction> = { TB: 'down', TD: 'down', BT: 'up', RL: 'left', LR: 'right' };

/**
 * Importers for Mermaid diagram types other than flowcharts, by their header keyword (as written, e.g.
 * "erDiagram"; "-v2"/"-beta" suffixes are dropped). Each gets the text with front matter and %% comments removed
 * (header line included) and the front matter's title, and returns source for the matching Diagrammar kind.
 */
export type MermaidKindImporter = (text: string, ctx: { title?: string }) => ImportResult;
const MERMAID_KIND_IMPORTERS: Record<string, MermaidKindImporter> = {
  erDiagram: importMermaidEr,
  sequenceDiagram: importMermaidSequence,
  classDiagram: importMermaidClass,
  stateDiagram: importMermaidState,
  mindmap: importMermaidMindmap,
  C4Context: importMermaidC4,
  C4Container: importMermaidC4,
  C4Component: importMermaidC4,
  C4Dynamic: importMermaidC4,
  C4Deployment: importMermaidC4,
};

/**
 * Exporters for kinds other than graph, by Diagrammar kind ("er" → an erDiagram). A kind without one is exported
 * as a flowchart of its nodes and edges.
 */
export type MermaidKindExporter = (diagram: Diagram, opts: MermaidExportOptions) => string;
const MERMAID_KIND_EXPORTERS: Record<string, MermaidKindExporter> = {
  er: exportMermaidEr,
  sequence: exportMermaidSequence,
  class: exportMermaidClass,
  state: exportMermaidState,
  mindmap: exportMermaidMindmap,
  c4: exportMermaidC4,
};

interface MNode {
  mid: string;
  link?: string;
  note?: string;
  label?: string;
  shape?: Shape;
  icon?: string;
  classes: string[];
  style: Record<string, string>;
  parent: string | null;
}
interface MGroup {
  mid: string;
  label: string;
  parent: string | null;
  mentions: string[];
  classes: string[];
  style: Record<string, string>;
}
interface MEdge {
  from: string;
  to: string;
  style: EdgeStyle;
  start: ArrowHead;
  end: ArrowHead;
  thick: boolean;
  label?: string;
  invisible: boolean;
}

const ID_RE = /^[\p{L}\p{N}_](?:[\p{L}\p{N}_]|\.(?=[\p{L}\p{N}_])|-(?=[\p{L}\p{N}_]))*/u;

const SHAPE_OPENERS: [string, string[], Shape | undefined, string?][] = [
  ['(((', [')))'], 'circle'],
  ['([', ['])'], 'stadium'],
  ['[[', [']]'], 'rect'],
  ['[(', [')]'], 'cylinder'],
  ['((', ['))'], 'circle'],
  ['{{', ['}}'], 'hexagon'],
  ['[/', ['/]', '\\]'], 'parallelogram'],
  ['[\\', ['\\]', '/]'], 'parallelogram'],
  ['>', [']'], 'rect', 'asymmetric'],
  ['[', [']'], undefined],
  ['(', [')'], undefined],
  ['{', ['}'], 'diamond'],
];

const NEW_SHAPES: Record<string, Shape | undefined> = {};
const defShapes = (names: string, s: Shape | undefined) => names.split(' ').forEach((n) => (NEW_SHAPES[n] = s));
defShapes('rect proc process rectangle rounded event', undefined);
defShapes('stadium pill terminal', 'stadium');
defShapes('fr-rect subproc subprocess subroutine framed-rectangle div-rect div-proc divided-process divided-rectangle lin-rect lin-proc lined-process lined-rectangle shaded-process st-rect processes procs stacked-rectangle tag-rect tag-proc tagged-process tagged-rectangle win-pane internal-storage window-pane', 'rect');
defShapes('cyl cylinder database db lin-cyl disk lined-cylinder datastore data-store bucket', 'cylinder');
defShapes('h-cyl das horizontal-cylinder', 'queue');
defShapes('circle circ dbl-circ double-circle sm-circ small-circle start fr-circ framed-circle stop f-circ filled-circle junction cross-circ crossed-circle summary', 'circle');
/** Imported as an activity diagram, Mermaid's start/stop circles, fork bar and odd shape are its markers and accept event. */
const ACTIVITY_SHAPES: Record<string, Shape> = {
  'sm-circ': 'start',
  'small-circle': 'start',
  start: 'start',
  'fr-circ': 'final',
  'framed-circle': 'final',
  stop: 'final',
  fork: 'bar',
  join: 'bar',
  odd: 'receive',
};
defShapes('diam decision diamond question', 'diamond');
defShapes('hex hexagon prepare', 'hexagon');
defShapes('lean-r lean-right in-out lean-l lean-left out-in trap-b priority trapezoid trapezoid-bottom trap-t manual inv-trapezoid trapezoid-top sl-rect manual-input sloped-rectangle', 'parallelogram');
defShapes('doc document lin-doc lined-document docs documents st-doc stacked-document tag-doc tagged-document', 'document');
defShapes('cloud', 'cloud');
defShapes('notch-rect card notched-rectangle', 'note');
defShapes('text', 'text');
defShapes('person', 'person');

/** Clean a Mermaid label: quotes, markdown strings, <br>, entities, Font Awesome prefixes. */
function cleanLabel(raw: string): string {
  let s = raw.trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) s = s.slice(1, -1);
  if (s.startsWith('`') && s.endsWith('`') && s.length >= 2) {
    s = s
      .slice(1, -1)
      .split('\n')
      .map((l) => l.trim())
      .join('\n')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/(^|\W)[*_](.+?)[*_](?=\W|$)/g, '$1$2');
  }
  s = s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/?[a-z][^>]*>/gi, '');
  if (s.includes('\n')) s = s.split('\n').map((l) => l.trim()).join('\n');
  s = s.replace(/#(\d+);/g, (m, d) => codePoint(Number(d)) ?? m).replace(/#([a-z]+);/gi, (m, name) => decodeEntities(`&${name};`).replace(/^&.*;$/, m));
  s = s.replace(/\bfa[bsrl]?:fa-[a-z0-9-]+\s*/g, '');
  return decodeEntities(s).trim();
}

/** Parse "fill:#f9f,stroke:#333,stroke-width:4px,color:#fff" into a map. */
function parseCss(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of s.replace(/;\s*$/, '').split(/[,;]/)) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
  }
  return out;
}

const NEW_STATEMENT = /^(subgraph|end|style|classDef|class|linkStyle|click|direction|%%)\b/;
const LINK_IN_LINE = /--|==|-\.|~~~/;

/** Split into statements at newlines and ";" outside quotes and brackets. */
function statements(src: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote = false;
  let depth = 0; // brackets: a ";" inside a label doesn't end the statement
  let props = 0; // "@{ ... }" may span lines
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === '"') quote = !quote;
    else if (!quote) {
      if (ch === '{' && src[i - 1] === '@') props++;
      else if (ch === '}' && props) props--;
      else if (ch === '[' || ch === '(' || ch === '{') depth++;
      else if (ch === ']' || ch === ')' || ch === '}') depth = Math.max(0, depth - 1);
      // Mermaid lets an unquoted label run onto the next lines ("A(First line\n  second line)"); a line
      // that starts a new statement means the bracket was never closed.
      if (ch === '\n' && !props && depth > 0) {
        const next = src.slice(i + 1, src.indexOf('\n', i + 1) < 0 ? src.length : src.indexOf('\n', i + 1)).trim();
        const rest = src.slice(i + 1, i + 2000);
        if (!next || NEW_STATEMENT.test(next) || LINK_IN_LINE.test(next) || !/[\])}]/.test(rest)) depth = 0;
        else {
          cur += ch;
          continue;
        }
      }
      if ((ch === '\n' && !props) || (ch === ';' && depth === 0 && !props)) {
        if (ch === ';' && /#[a-z0-9]+$/i.test(cur)) {
          cur += ch;
          continue;
        }
        out.push(cur);
        cur = '';
        continue;
      }
    }
    if (quote && ch === '\n' && !/`/.test(cur)) {
      // an unterminated quote on one line: give up on it
      quote = false;
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** Written by exportMermaid for an activity diagram (a Mermaid comment): its subgraphs are lanes. */
const ACTIVITY_MARK = '%% diagrammar: kind activity';

/**
 * Import a Mermaid flowchart (`flowchart` or `graph`) as Diagrammar source. `activity: true` (or our own export's
 * `%% diagrammar: kind activity` comment) imports it as an activity diagram, subgraphs as lanes.
 */
export function importMermaid(text: string, opts: { activity?: boolean } = {}): ImportResult {
  return safely('Mermaid', () => {
    const activity = !!opts.activity || /^[ \t]*%%[ \t]*diagrammar:[ \t]*kind activity[ \t]*$/m.test(text);
    const res = importMermaidUnsafe(text, activity);
    return activity ? toActivity(res) : res;
  });
}

function importMermaidUnsafe(text: string, activity = false): ImportResult {
  const warnings: string[] = [];
  const warnOnce = new Set<string>();
  const warn = (w: string) => {
    if (!warnOnce.has(w)) {
      warnOnce.add(w);
      warnings.push(w);
    }
  };
  let src = text.replace(/\r\n?/g, '\n');
  let title: string | undefined;
  // front matter
  const fm = /^\s*---\n([\s\S]*?)\n---[ \t]*\n/.exec(src);
  if (fm) {
    const t = /^title:\s*(.+)$/m.exec(fm[1]);
    if (t) title = t[1].trim().replace(/^(["'])(.*)\1$/, '$2');
    src = src.slice(fm[0].length);
  }
  // comments and directives
  src = src.replace(/%%\{[\s\S]*?\}%%/g, '');
  src = src
    .split('\n')
    .filter((l) => !/^\s*%%/.test(l))
    .join('\n');

  const header = /^\s*(flowchart|graph)(?:[ \t]+(TB|TD|BT|RL|LR|>|<|\^|v))?[ \t]*;?/i.exec(src);
  if (!header) {
    const other = OTHER_TYPES.exec(src.trim());
    const own = other && MERMAID_KIND_IMPORTERS[other[1].replace(/-(v2|beta)$/, '')];
    if (own) return own(src.trim(), { title });
    if (other) {
      const can = ['flowchart', ...Object.keys(MERMAID_KIND_IMPORTERS)].join(', ');
      return { source: '', warnings: [`Mermaid "${other[1]}" diagrams aren't supported yet; Diagrammar imports: ${can}.`] };
    }
    return { source: '', warnings: ['Not a Mermaid flowchart: the text should start with "flowchart LR" (or TD, RL, BT) or "graph".'] };
  }
  const dirToken = (header[2] ?? 'TB').toUpperCase();
  let direction: Direction = DIRS[dirToken] ?? ({ '>': 'right', '<': 'left', '^': 'up', V: 'down' } as Record<string, Direction>)[dirToken] ?? 'down';
  src = src.slice(header[0].length);

  const nodes = new Map<string, MNode>();
  const groups = new Map<string, MGroup>();
  const edges: MEdge[] = [];
  const classDefs = new Map<string, Record<string, string>>();
  const linkStyles: { idx: number | 'default'; css: Record<string, string> }[] = [];
  const stack: MGroup[] = [];
  const order: string[] = [];
  const assigned = new Set<string>();
  const pendingGroupStyles: [string, Record<string, string>][] = [];
  const stmts = statements(src);

  // Subgraph ids first, so edges to them don't create nodes.
  const subgraphHeader = (s: string) => {
    const rest = s.replace(/^subgraph\b\s*/, '');
    let m = /^([^\s[\]"]+)\s*\[\s*(.*?)\s*\]\s*$/.exec(rest);
    if (m) return { mid: m[1], label: cleanLabel(m[2]) };
    m = /^"(.*)"\s*$/.exec(rest);
    if (m) return { mid: m[1], label: cleanLabel(m[1]) };
    const t = rest.trim() || `subgraph${groups.size + 1}`;
    return { mid: t, label: cleanLabel(t) };
  };
  const subgraphIds = new Set(stmts.filter((s) => /^subgraph\b/.test(s)).map((s) => subgraphHeader(s).mid));

  const mention = (id: string) => {
    if (subgraphIds.has(id)) return;
    if (!nodes.has(id)) {
      nodes.set(id, { mid: id, classes: [], style: {}, parent: null });
      order.push(id);
    }
    if (stack.length) stack[stack.length - 1].mentions.push(id);
  };

  for (const stmt of stmts) {
    try {
      if (/^subgraph\b/.test(stmt)) {
        const { mid, label } = subgraphHeader(stmt);
        const g: MGroup = { mid, label, parent: stack.length ? stack[stack.length - 1].mid : null, mentions: [], classes: [], style: {} };
        if (groups.has(mid)) warn(`Subgraph "${mid}" is declared twice; its parts were merged.`);
        groups.set(mid, groups.get(mid) ?? g);
        stack.push(groups.get(mid)!);
        continue;
      }
      if (/^end\b\s*$/.test(stmt)) {
        const g = stack.pop();
        if (!g) {
          warn('Found "end" without an open subgraph; ignored it.');
          continue;
        }
        for (const id of g.mentions) {
          const n = nodes.get(id);
          if (n && n.parent === null && !assigned.has(id)) {
            n.parent = g.mid;
            assigned.add(id);
          }
        }
        continue;
      }
      let m: RegExpExecArray | null;
      if ((m = /^direction\s+(TB|TD|BT|RL|LR)\s*$/i.exec(stmt))) {
        if (!stack.length) direction = DIRS[m[1].toUpperCase()];
        else warn('Per-subgraph "direction" was ignored; Diagrammar lays out the whole diagram in one direction.');
        continue;
      }
      if ((m = /^classDef\s+(\S+)\s+(.+)$/.exec(stmt))) {
        const css = parseCss(m[2]);
        for (const name of m[1].split(',')) classDefs.set(name.trim(), { ...(classDefs.get(name.trim()) ?? {}), ...css });
        continue;
      }
      if ((m = /^class\s+(.+?)\s+(\S+)\s*$/.exec(stmt))) {
        for (const raw of m[1].split(',')) {
          const id = raw.trim();
          const target = groups.get(id) ?? (subgraphIds.has(id) ? undefined : nodes.get(id));
          if (target) target.classes.push(...m[2].split(','));
          else if (!subgraphIds.has(id)) {
            mention(id);
            nodes.get(id)!.classes.push(...m[2].split(','));
          }
        }
        continue;
      }
      if ((m = /^style\s+(\S+)\s+(.+)$/.exec(stmt))) {
        const id = m[1];
        const css = parseCss(m[2]);
        if (subgraphIds.has(id)) {
          const g = groups.get(id);
          if (g) Object.assign(g.style, css);
          else pendingGroupStyles.push([id, css]);
        } else {
          if (!nodes.has(id)) mention(id);
          Object.assign(nodes.get(id)!.style, css);
        }
        continue;
      }
      if ((m = /^linkStyle\s+(\S+)\s+(.+)$/.exec(stmt))) {
        const css = parseCss(m[2]);
        if (m[1] === 'default') linkStyles.push({ idx: 'default', css });
        else for (const i of m[1].split(',')) linkStyles.push({ idx: Number(i), css });
        continue;
      }
      // click A "https://…" ["tooltip"] [_blank], click A href "https://…": a link (callbacks can't be kept)
      if ((m = /^click\s+(\S+)\s+(?:href\s+)?"([^"]+)"(?:\s+"([^"]*)")?/.exec(stmt)) && /^(https?:|mailto:|\/|#|\.)/i.test(m[2])) {
        const n = nodes.get(m[1]);
        if (n) {
          n.link = m[2];
          if (m[3]) n.note = m[3];
        }
        continue;
      }
      if (/^(click|callback|href)\s/.test(stmt)) {
        warn('Click callbacks ("click A callback") were ignored; links (click A "https://…") are kept.');
        continue;
      }
      if ((m = /^accTitle\s*:\s*(.+)$/.exec(stmt))) {
        title ??= m[1].trim();
        continue;
      }
      if (/^accDescr\b/.test(stmt)) continue;
      if ((m = /^title\s+(.+)$/.exec(stmt))) {
        title ??= cleanLabel(m[1]);
        continue;
      }
      parseChain(stmt);
    } catch (e) {
      warn(`Skipped a line Mermaid-to-Diagrammar couldn't read: "${stmt.slice(0, 60)}" (${(e as Error).message}).`);
    }
  }
  if (stack.length) warn(`Subgraph "${stack[stack.length - 1].mid}" is missing its "end"; closed it at the end of the file.`);
  while (stack.length) {
    const g = stack.pop()!;
    for (const id of g.mentions) {
      const n = nodes.get(id);
      if (n && !assigned.has(id)) {
        n.parent = g.mid;
        assigned.add(id);
      }
    }
  }
  for (const [id, css] of pendingGroupStyles) if (groups.get(id)) Object.assign(groups.get(id)!.style, css);

  // -- Build Diagrammar source
  const b = new SourceBuilder();
  b.title = title;
  b.direction = direction;
  const fd = new Map<string, string>();
  for (const g of groups.values()) fd.set('g:' + g.mid, b.uniqueId(g.mid, 'g'));
  for (const id of order) fd.set('n:' + id, b.uniqueId(id, 'n'));
  const ref = (id: string) => (subgraphIds.has(id) ? fd.get('g:' + id)! : fd.get('n:' + id)!);

  const styleFor = (classes: string[], own: Record<string, string>, isNode: boolean) => {
    const css: Record<string, string> = { ...(isNode ? classDefs.get('default') ?? {} : {}) };
    for (const c of classes) Object.assign(css, classDefs.get(c) ?? {});
    Object.assign(css, own);
    return css;
  };
  for (const g of groups.values()) {
    const css = styleFor(g.classes, g.style, false);
    const attrs = colorAttrs({ fill: css.fill, stroke: css.stroke });
    b.group(fd.get('g:' + g.mid)!, g.label, attrs, g.parent ? fd.get('g:' + g.parent)! : null);
  }
  for (const id of order) {
    const n = nodes.get(id)!;
    const css = styleFor(n.classes, n.style, true);
    const attrs: Attrs = {};
    if (n.icon) attrs.icon = n.icon;
    if (n.shape && !(n.icon && n.shape === 'icon')) attrs.shape = n.shape;
    if (n.link) attrs.link = n.link;
    if (n.note) attrs.note = n.note;
    Object.assign(attrs, colorAttrs({ fill: css.fill, stroke: css.stroke, text: css.color }));
    if (css['stroke-dasharray']) warn('Dashed node borders (stroke-dasharray) were dropped.');
    b.node(fd.get('n:' + id)!, n.label ?? id, attrs, n.parent ? fd.get('g:' + n.parent)! : null);
  }
  const dflt = linkStyles.find((l) => l.idx === 'default')?.css ?? {};
  edges.forEach((e, i) => {
    if (e.invisible) return;
    const css = { ...dflt };
    for (const l of linkStyles) if (l.idx === i) Object.assign(css, l.css);
    let style = e.style;
    if (css['stroke-dasharray'] && style === 'solid') style = 'dashed';
    const o = orient(e.from, e.to, { style, start: e.start, end: e.end, thick: e.thick });
    const { op, attrs } = edgeOperator(o.sem);
    const color = normalizeColor(css.stroke);
    if (color) attrs.color = paletteName(color)!;
    const w = parseFloat(css['stroke-width'] ?? '');
    if (Number.isFinite(w) && w > 0 && Math.abs(w - (e.thick ? 2.5 : 1.5)) > 0.2 && w <= 20) attrs.thickness = String(w);
    b.edge(ref(o.from), ref(o.to), { op, label: e.label, attrs });
  });
  if (edges.some((e) => e.invisible)) warn('Invisible links (~~~) were dropped; they only nudge Mermaid\'s layout.');
  return { source: b.toString(), warnings };

  // -- chain parser (closure over the state above)
  function parseChain(stmt: string) {
    let pos = 0;
    const ws = () => {
      while (pos < stmt.length && /\s/.test(stmt[pos])) pos++;
    };
    const rest = () => stmt.slice(pos);

    const readNode = (): string => {
      ws();
      const m = ID_RE.exec(rest());
      if (!m) throw new Error(`expected a node id at "${rest().slice(0, 20)}"`);
      const id = m[0];
      pos += id.length;
      mention(id);
      const node = nodes.get(id);
      // shape + label
      for (const [open, closers, shape, note] of SHAPE_OPENERS) {
        if (!stmt.startsWith(open, pos)) continue;
        if (!node) throw new Error(`"${id}" is a subgraph and can't have a shape`);
        pos += open.length;
        let label: string;
        let close = -1;
        let closer = '';
        const afterWs = /^\s*/.exec(rest())![0].length;
        if (stmt[pos + afterWs] === '"') {
          const q = stmt.indexOf('"', pos + afterWs + 1);
          if (q < 0) throw new Error('unterminated quote');
          label = stmt.slice(pos + afterWs, q + 1);
          pos = q + 1;
          ws();
          for (const c of closers) if (stmt.startsWith(c, pos)) [close, closer] = [pos, c];
        } else {
          for (const c of closers) {
            const k = stmt.indexOf(c, pos);
            if (k >= 0 && (close < 0 || k < close)) [close, closer] = [k, c];
          }
          label = close >= 0 ? stmt.slice(pos, close) : '';
        }
        if (close < 0) throw new Error(`missing "${closers[0]}" after the label of "${id}"`);
        pos = close + closer.length;
        node.label = cleanLabel(label);
        node.shape = shape;
        if (note) warn(`Mermaid's ${note} shape has no Diagrammar equivalent; drew it as a rect.`);
        if ((open === '[/' && closer === '\\]') || (open === '[\\' && closer === '/]')) warn('Trapezoids were drawn as parallelograms.');
        break;
      }
      // :::class
      const cm = /^:::([\w-]+)/.exec(rest());
      if (cm) {
        pos += cm[0].length;
        node?.classes.push(cm[1]);
      }
      // @{ ... } properties
      if (stmt.startsWith('@{', pos)) {
        const end = stmt.indexOf('}', pos);
        if (end < 0) throw new Error('unclosed "@{"');
        const props = parseProps(stmt.slice(pos + 2, end));
        pos = end + 1;
        if (node) applyProps(node, props);
      }
      return id;
    };

    const readGroup = (): string[] => {
      const ids = [readNode()];
      for (;;) {
        ws();
        if (stmt[pos] !== '&') break;
        pos++;
        ids.push(readNode());
      }
      return ids;
    };

    type Link = { style: EdgeStyle; start: ArrowHead; end: ArrowHead; thick: boolean; label?: string; invisible: boolean };
    const head = (ch: string | undefined, isStart: boolean): ArrowHead => {
      if (!ch || ch === '-' || ch === '=' || ch === '.') return 'none';
      if (ch === 'o') return 'circle';
      if (ch === 'x') {
        warn('Cross arrowheads (--x) were drawn as plain arrows.');
        return 'arrow';
      }
      return isStart ? (ch === '<' ? 'arrow' : 'none') : ch === '>' ? 'arrow' : 'none';
    };
    const readLink = (): Link | null => {
      ws();
      // optional edge id: "e1@-->"
      const eid = /^[\p{L}\p{N}_]+@(?=[-=.~<xo])/u.exec(rest());
      if (eid) pos += eid[0].length;
      const r = rest();
      let m: RegExpExecArray | null;
      let link: Link | null = null;
      if ((m = /^~{3,}/.exec(r))) link = { style: 'solid', start: 'none', end: 'none', thick: false, invisible: true };
      else if ((m = /^([<xo]?)(-{2,})([->xo])(?![-.])/.exec(r)) || (m = /^([<xo]?)(-{2,})([->xo])/.exec(r)))
        link = { style: 'solid', start: head(m[1], true), end: head(m[3], false), thick: false, invisible: false };
      else if ((m = /^([<xo]?)(={2,})([=>xo])/.exec(r))) link = { style: 'solid', start: head(m[1], true), end: head(m[3], false), thick: true, invisible: false };
      else if ((m = /^([<xo]?)-(\.+)-([>xo]?)/.exec(r))) link = { style: 'dashed', start: head(m[1], true), end: head(m[3], false), thick: false, invisible: false };
      if (m && link) {
        pos += m[0].length;
      } else {
        // text links: "-- text -->", "== text ==>", "-. text .->"
        const starts: [RegExp, RegExp, EdgeStyle, boolean][] = [
          [/^([<xo]?)--(?![->xo])/, /(-{2,})([->xo])/, 'solid', false],
          [/^([<xo]?)==(?![=>xo])/, /(={2,})([=>xo])/, 'solid', true],
          [/^([<xo]?)-\.(?![.-])/, /(\.+)-([>xo]?)/, 'dashed', false],
        ];
        for (const [sre, ere, style, thick] of starts) {
          const sm = sre.exec(r);
          if (!sm) continue;
          const after = r.slice(sm[0].length);
          const em = ere.exec(after);
          if (!em) throw new Error('unclosed link text');
          pos += sm[0].length + em.index + em[0].length;
          link = { style, start: head(sm[1], true), end: head(em[2], false), thick, label: cleanLabel(after.slice(0, em.index)), invisible: false };
          break;
        }
      }
      if (!link) return null;
      ws();
      if (stmt[pos] === '|') {
        const close = stmt.indexOf('|', pos + 1);
        if (close < 0) throw new Error('unclosed |label|');
        link.label = cleanLabel(stmt.slice(pos + 1, close));
        pos = close + 1;
      }
      return link;
    };

    let prev = readGroup();
    for (;;) {
      const link = readLink();
      if (!link) break;
      const next = readGroup();
      for (const a of prev) for (const c of next) edges.push({ from: a, to: c, ...link });
      prev = next;
    }
    ws();
    if (pos < stmt.length) throw new Error(`unexpected "${rest().slice(0, 20)}"`);
  }

  function parseProps(s: string): Record<string, string> {
    const out: Record<string, string> = {};
    const re = /([\w-]+)\s*:\s*("(?:[^"\\]|\\.)*"|'[^']*'|[^,\n]*)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) out[m[1]] = m[2].trim().replace(/^(["'])([\s\S]*)\1$/, '$2');
    return out;
  }

  function applyProps(node: MNode, p: Record<string, string>) {
    if (p.label !== undefined) node.label = cleanLabel(p.label);
    if (p.icon) {
      if (/^[a-z0-9-]+:[a-z0-9-]+$/i.test(p.icon) && !/^fa:/.test(p.icon)) {
        node.icon = p.icon;
        node.shape = 'icon';
      } else warn(`Icon "${p.icon}" isn't an Iconify name; dropped it.`);
    }
    if (p.img) warn('Image nodes (@{ img: ... }) were imported as plain boxes.');
    if (p.shape) {
      const s = p.shape.toLowerCase();
      if (activity && hasOwn(ACTIVITY_SHAPES, s)) node.shape = ACTIVITY_SHAPES[s];
      else if (hasOwn(NEW_SHAPES, s)) {
        node.shape = NEW_SHAPES[s];
      } else {
        warn(`Mermaid shape "${p.shape}" has no Diagrammar equivalent; drew it as a box.`);
        node.shape = undefined;
      }
    }
  }
}
