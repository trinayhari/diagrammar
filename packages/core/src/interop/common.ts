/**
 * Shared helpers for importers and exporters: a Diagrammar source builder that prints nicely
 * formatted `.dg` text, id sanitizing, color normalization and small encoding utilities.
 * Everything here is isomorphic (no Node or DOM APIs beyond TextEncoder/btoa/atob, which both have).
 */
import { isValidId, printAttrs, printEdge, printLabel } from '../edits.js';
import type { ArrowOp } from '../parser.js';
import { PALETTE, paletteEntry, tint } from '../colors.js';
import { groupStyle, nodeColors as styleNodeColors, themeOf, type Theme } from '../style.js';
import type { ArrowHead, Attrs, DiagramGroup, DiagramNode, Direction, EdgeStyle, Point, TableRow } from '../types.js';
import { printBodyRow } from '../table.js';

/** What every importer returns: Diagrammar source plus human/agent-readable notes on what was approximated or skipped. */
export interface ImportResult {
  source: string;
  warnings: string[];
}

/** Run an importer, turning anything it throws (a bug, a stack overflow on absurd input) into a warning. */
export function safely(format: string, run: () => ImportResult): ImportResult {
  try {
    return run();
  } catch (e) {
    return { source: '', warnings: [`Could not import the ${format} input: ${(e as Error).message}`] };
  }
}

/**
 * Options for the `yaml` package. Anchors and merge keys (`<<: *defaults`) are common in Compose files
 * (Sentry's self-hosted compose reuses one anchor 40+ times), so the alias budget is raised from yaml's
 * default of 100; it still multiplies through nested aliases, so "billion laughs" documents are refused.
 */
export const YAML_OPTIONS = { merge: true, maxAliasCount: 10_000 } as const;

/** A file handed to the infrastructure-as-code importers. */
export interface SourceFile {
  path: string;
  content: string;
}

// ---------------------------------------------------------------------------
// Safe lookups
// ---------------------------------------------------------------------------

/**
 * `table[key]` for lookup tables indexed by text from the input file. A plain `table[key]` or `key in table`
 * also finds Object.prototype members, so a shape, color or entity named `constructor` or `__proto__` would
 * turn into `function Object() { [native code] }` in the output.
 */
export function own<T>(table: Record<string, T>, key: string | undefined): T | undefined {
  return key !== undefined && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
}

export function hasOwn(table: object, key: string | undefined): boolean {
  return key !== undefined && Object.prototype.hasOwnProperty.call(table, key);
}

// ---------------------------------------------------------------------------
// Ids
// ---------------------------------------------------------------------------

const RESERVED = new Set(['group', 'layout', 'kind', 'title', 'direction', 'theme', 'spacing']);

/** Turn arbitrary text into a valid Diagrammar id (not yet unique). */
export function slugId(raw: string, fallback = 'n'): string {
  let s = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_.-]+/g, '_')
    .replace(/[-.]{2,}/g, '_')
    .replace(/([-.])_|_([-.])/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[-._]+|[-._]+$/g, '');
  if (!s) s = fallback;
  if (!/^[A-Za-z_]/.test(s)) s = `${fallback}${/^[0-9]/.test(s) ? '' : '_'}${s}`;
  if (s.length > 48) s = s.slice(0, 48).replace(/[-._]+$/, '');
  if (!isValidId(s)) s = RESERVED.has(s) ? `${s}_` : s.replace(/[-.]/g, '_');
  return s;
}

// ---------------------------------------------------------------------------
// Colors
// ---------------------------------------------------------------------------

/** A few CSS / X11 color names that show up in Mermaid, DOT and draw.io files. */
const CSS_COLORS: Record<string, string> = {
  aqua: '#00ffff',
  aquamarine: '#7fffd4',
  beige: '#f5f5dc',
  brown: '#a52a2a',
  coral: '#ff7f50',
  crimson: '#dc143c',
  darkblue: '#00008b',
  darkgreen: '#006400',
  darkgray: '#a9a9a9',
  darkgrey: '#a9a9a9',
  darkorange: '#ff8c00',
  darkred: '#8b0000',
  dodgerblue: '#1e90ff',
  firebrick: '#b22222',
  fuchsia: '#ff00ff',
  gold: '#ffd700',
  goldenrod: '#daa520',
  grey: '#808080',
  khaki: '#f0e68c',
  lavender: '#e6e6fa',
  lightblue: '#add8e6',
  lightcyan: '#e0ffff',
  lightgray: '#d3d3d3',
  lightgrey: '#d3d3d3',
  lightgreen: '#90ee90',
  lightpink: '#ffb6c1',
  lightsalmon: '#ffa07a',
  lightyellow: '#ffffe0',
  magenta: '#ff00ff',
  maroon: '#800000',
  navy: '#000080',
  olive: '#808000',
  orchid: '#da70d6',
  palegreen: '#98fb98',
  peachpuff: '#ffdab9',
  plum: '#dda0dd',
  salmon: '#fa8072',
  silver: '#c0c0c0',
  skyblue: '#87ceeb',
  steelblue: '#4682b4',
  tan: '#d2b48c',
  tomato: '#ff6347',
  turquoise: '#40e0d0',
  violet: '#ee82ee',
  wheat: '#f5deb3',
  whitesmoke: '#f5f5f5',
  yellowgreen: '#9acd32',
};

/** Normalize a color from another tool to something Diagrammar accepts (palette name, #hex, rgb()/hsl()), or undefined. */
export function normalizeColor(v: string | undefined): string | undefined {
  if (!v) return undefined;
  const s = v.trim().replace(/^["']|["']$/g, '');
  if (!s || /^(none|default|transparent|inherit|currentcolor)$/i.test(s)) return undefined;
  const low = s.toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(low) || /^#[0-9a-f]{6}$/.test(low) || /^#[0-9a-f]{8}$/.test(low)) return low;
  if (/^#[0-9a-f]{4}$/.test(low)) return '#' + [...low.slice(1, 4)].map((c) => c + c).join('');
  if (/^(rgb|hsl)a?\(/.test(low)) return low.replace(/\s+/g, '');
  if (hasOwn(PALETTE, low)) return low;
  if (hasOwn(CSS_COLORS, low)) return CSS_COLORS[low];
  return undefined;
}

/**
 * The palette before the diagram look of December 2026 (Tailwind 600 strokes on 50 fills): diagrams exported by
 * older Diagrammars, and files drawn with those common colors, still import as the named color.
 */
const LEGACY_PALETTE: Record<string, { accent: string; light: string }> = {
  blue: { accent: '#2563eb', light: '#eff6ff' },
  sky: { accent: '#0284c7', light: '#f0f9ff' },
  cyan: { accent: '#0891b2', light: '#ecfeff' },
  teal: { accent: '#0d9488', light: '#f0fdfa' },
  green: { accent: '#16a34a', light: '#f0fdf4' },
  lime: { accent: '#65a30d', light: '#f7fee7' },
  yellow: { accent: '#ca8a04', light: '#fefce8' },
  amber: { accent: '#d97706', light: '#fffbeb' },
  orange: { accent: '#ea580c', light: '#fff7ed' },
  red: { accent: '#dc2626', light: '#fef2f2' },
  pink: { accent: '#db2777', light: '#fdf2f8' },
  purple: { accent: '#9333ea', light: '#faf5ff' },
  indigo: { accent: '#4f46e5', light: '#eef2ff' },
  gray: { accent: '#4b5563', light: '#f9fafb' },
  slate: { accent: '#475569', light: '#f8fafc' },
  black: { accent: '#111827', light: '#f3f4f6' },
  white: { accent: '#9ca3af', light: '#ffffff' },
};

/** The palette of the December 2026 diagram look (Tailwind 500 strokes), before the pastel brand palette. */
const PREVIOUS_PALETTE: Record<string, { accent: string; light: string }> = {
  blue: { accent: '#3b82f6', light: '#eff5ff' },
  sky: { accent: '#0ea5e9', light: '#eef8fd' },
  cyan: { accent: '#06b6d4', light: '#ecfbfd' },
  teal: { accent: '#14b8a6', light: '#edfaf8' },
  green: { accent: '#22c55e', light: '#eefbf3' },
  lime: { accent: '#84cc16', light: '#f4fbe8' },
  yellow: { accent: '#eab308', light: '#fef9e7' },
  amber: { accent: '#f59e0b', light: '#fef6e7' },
  orange: { accent: '#f97316', light: '#fff3ec' },
  red: { accent: '#ef4444', light: '#fef1f1' },
  pink: { accent: '#ec4899', light: '#fdf0f7' },
  purple: { accent: '#a855f7', light: '#f7f0fe' },
  indigo: { accent: '#6366f1', light: '#f0f0fe' },
  gray: { accent: '#6b7280', light: '#f5f6f7' },
  slate: { accent: '#64748b', light: '#f4f6f9' },
  black: { accent: '#18181b', light: '#f2f2f3' },
  white: { accent: '#d4d4d8', light: '#ffffff' },
};

/** A palette name whose stroke (and fill, when given) these are: today's palette or an older one. */
function paletteMatch(stroke: string | undefined, fill: string | undefined): string | undefined {
  if (!stroke) return undefined;
  for (const [name, p] of Object.entries(PALETTE)) if (stroke === p.accent && (!fill || fill === p.light.fill)) return name;
  for (const old of [PREVIOUS_PALETTE, LEGACY_PALETTE])
    for (const [name, p] of Object.entries(old)) if (stroke === p.accent && (!fill || fill === p.light)) return name;
  return undefined;
}

/** Colors to Diagrammar attributes, collapsing an exact palette match into `color: name`. */
export function colorAttrs(c: { fill?: string; stroke?: string; text?: string }): Attrs {
  const fill = normalizeColor(c.fill);
  const stroke = normalizeColor(c.stroke);
  const text = normalizeColor(c.text);
  const out: Attrs = {};
  const hex = (x?: string) => (x && /^#[0-9a-f]{3}$/.test(x) ? '#' + [...x.slice(1)].map((ch) => ch + ch).join('') : x);
  const match = paletteMatch(hex(stroke), hex(fill));
  if (match) out.color = match;
  else if (stroke && hasOwn(PALETTE, stroke) && (!fill || fill === stroke)) out.color = stroke;
  else {
    if (fill) out.fill = fill;
    if (stroke) out.stroke = stroke;
  }
  if (text && !['#0f172a', '#1c1d21', '#1a1718'].includes(text)) out.text = text; // Diagrammar's default label colors
  return out;
}

/** A hex that is exactly a palette accent → its name (edges and strokes read better as `red` than `#dc2626`). */
export function paletteName(c: string | undefined): string | undefined {
  if (!c) return c;
  return paletteMatch(c.toLowerCase(), undefined) ?? c;
}

/** Drop colors that are just the defaults of draw.io or Diagrammar's own export, so imports stay terse. */
export function dropDefaultColors(a: Attrs, kind: 'node' | 'group'): Attrs {
  const fills = kind === 'node' ? ['#fff', '#ffffff'] : ['#fff', '#ffffff', '#f8fafc', '#f8f9fa', '#f5f4f4'];
  const strokes = kind === 'node' ? ['#000', '#000000', '#334155', '#c9ccd3', '#dad6d7'] : ['#000', '#000000', '#cbd5e1', '#dcdee3', '#e3e0e1'];
  const texts = ['#000', '#000000', '#0f172a', '#334155', '#1c1d21', '#3a3d44', '#1a1718', '#373737'];
  if (a.fill && fills.includes(a.fill)) delete a.fill;
  if (a.stroke && strokes.includes(a.stroke)) delete a.stroke;
  if (a.text && texts.includes(a.text)) delete a.text;
  return a;
}

/** Put a lone start head at the end by swapping the ends, so `a <- b` style edges read as `b -> a`. */
export function orient<T extends { start: ArrowHead; end: ArrowHead }>(from: string, to: string, sem: T): { from: string; to: string; sem: T } {
  if (sem.start !== 'none' && sem.end === 'none') return { from: to, to: from, sem: { ...sem, start: 'none', end: sem.start } };
  return { from, to, sem };
}

/** Fill, stroke and text color of a node as the renderer draws it (style.ts). */
export function nodeColors(n: DiagramNode, themeName = 'default') {
  const t = themeOf(themeName);
  return { ...styleNodeColors(n, t), theme: t };
}

/** Fill, stroke and label color of a group as the renderer draws it (style.ts); `fill` is undefined for none. */
export function groupColors(g: DiagramGroup, depth: number, themeName = 'default') {
  const t: Theme = themeOf(themeName);
  const st = groupStyle(g, depth, t);
  return { fill: st.fill === 'none' ? undefined : st.fill, stroke: st.stroke, text: st.title, dashed: !!st.dash, radius: st.radius, kind: st.kind, theme: t };
}

/** Like colors.cssColor, but palette names resolve to their accent and rgb()/hex pass through. */
export function cssOr(v: string | undefined, fallback: string): string {
  if (!v) return fallback;
  const p = paletteEntry(v);
  if (p) return p.accent;
  return /^#|^(rgb|hsl)a?\(/i.test(v) ? v : fallback;
}

/** Drop an 8-digit hex's alpha (draw.io and Excalidraw want #rrggbb). */
export function opaque(c: string): string {
  return /^#[0-9a-f]{8}$/i.test(c) ? c.slice(0, 7) : c;
}

// ---------------------------------------------------------------------------
// Edge kinds
// ---------------------------------------------------------------------------

/** Pick the Diagrammar arrow operator (plus any attributes it can't express) for an edge's semantics. */
export function edgeOperator(e: { style?: EdgeStyle; start?: ArrowHead; end?: ArrowHead; thick?: boolean }): { op: ArrowOp; attrs: Attrs } {
  const style = e.style ?? 'solid';
  const start = e.start ?? 'none';
  const end = e.end ?? 'arrow';
  const attrs: Attrs = {};
  const head = (h: ArrowHead) => h !== 'none';
  const both = head(start) && head(end);
  const dashedLike = style !== 'solid';
  let op: ArrowOp;
  if (e.thick && !dashedLike) op = both ? '<=>' : head(end) ? '=>' : head(start) ? '<=>' : '==';
  else if (dashedLike) op = both ? '<..>' : head(end) ? '..>' : head(start) ? '<..>' : '..';
  else op = both ? '<->' : head(end) ? '->' : head(start) ? '<->' : '--';
  if (style === 'dotted') attrs.style = 'dotted';
  if (e.thick && dashedLike) attrs.thickness = '2.5';
  // Operators only draw plain arrows; other heads (and a lone start head) become attributes.
  if (head(start) && !head(end)) {
    attrs.arrow = 'none';
    if (start !== 'arrow') attrs.start = start;
  } else {
    if (head(end) && end !== 'arrow') attrs.arrow = end;
    if (head(start) && start !== 'arrow') attrs.start = start;
  }
  return { op, attrs };
}

// ---------------------------------------------------------------------------
// Source builder
// ---------------------------------------------------------------------------

interface BNode {
  id: string;
  label?: string;
  attrs: Attrs;
  parent: string | null;
  /** A table's rows, printed as its `{ … }` body. */
  rows?: Omit<TableRow, 'line'>[];
}
interface BGroup {
  id: string;
  label?: string;
  attrs: Attrs;
  parent: string | null;
}
interface BEdge {
  from: string;
  to: string;
  op: ArrowOp;
  label?: string;
  attrs: Attrs;
  /** The group the edge is written in (where a state machine's `[*]` is that group's start or end). */
  scope?: string;
}

/** Builds Diagrammar source: directives, then top-level nodes, then groups with their members, then edges, then layout. */
export class SourceBuilder {
  /** The diagram kind (`kind class`), printed first; leave it out for a graph. */
  kind?: string;
  title?: string;
  direction?: Direction;
  theme?: string;
  spacing?: number;
  /** Leave out top-level nodes without label or attributes that edges already mention (default true). */
  omitBareNodes = true;
  /** Comment lines printed under the directives (without the leading "#"). */
  comments: string[] = [];
  readonly nodes = new Map<string, BNode>();
  readonly groups = new Map<string, BGroup>();
  readonly edges: BEdge[] = [];
  readonly positions: Record<string, Point> = {};
  private taken = new Set<string>();
  private edgeKeys = new Set<string>();

  /** A fresh, valid, unused id derived from `raw`; it is reserved immediately. */
  uniqueId(raw: string, fallback = 'n'): string {
    const base = slugId(raw, fallback);
    let id = base;
    for (let i = 2; this.taken.has(id.toLowerCase()); i++) id = `${base}_${i}`;
    this.taken.add(id.toLowerCase());
    return id;
  }

  /** Mark an id as used without declaring anything (e.g. ids picked by the caller). */
  reserve(id: string) {
    this.taken.add(id.toLowerCase());
  }

  has(id: string) {
    return this.nodes.has(id) || this.groups.has(id);
  }

  node(id: string, label?: string, attrs: Attrs = {}, parent: string | null = null): BNode {
    this.reserve(id);
    const n: BNode = { id, label: label === id ? undefined : label, attrs: clean(attrs), parent };
    this.nodes.set(id, n);
    return n;
  }

  group(id: string, label?: string, attrs: Attrs = {}, parent: string | null = null): BGroup {
    this.reserve(id);
    const g: BGroup = { id, label: label === id ? undefined : label, attrs: clean(attrs), parent };
    this.groups.set(id, g);
    return g;
  }

  /** Add an edge. With `dedupe`, an identical from/to/op/label edge is added only once. */
  edge(from: string, to: string, opts: { op?: ArrowOp; label?: string; attrs?: Attrs; dedupe?: boolean; scope?: string } = {}) {
    const op = opts.op ?? '->';
    const key = `${from}\u0000${to}\u0000${op}\u0000${opts.label ?? ''}\u0000${opts.scope ?? ''}`;
    if (opts.dedupe && this.edgeKeys.has(key)) return;
    this.edgeKeys.add(key);
    this.edges.push({ from, to, op, label: opts.label || undefined, attrs: clean(opts.attrs ?? {}), ...(opts.scope ? { scope: opts.scope } : {}) });
  }

  hasEdge(from: string, to: string) {
    return this.edges.some((e) => (e.from === from && e.to === to) || (e.from === to && e.to === from));
  }

  /** Ancestor chain of a node or group, innermost first. */
  ancestors(id: string): string[] {
    const out: string[] = [];
    let p = (this.nodes.get(id) ?? this.groups.get(id))?.parent ?? null;
    while (p && !out.includes(p)) {
      out.push(p);
      p = this.groups.get(p)?.parent ?? null;
    }
    return out;
  }

  /** Remove groups that contain nothing (optionally keeping some). */
  pruneEmptyGroups(keep: Set<string> = new Set()) {
    for (let changed = true; changed; ) {
      changed = false;
      for (const g of [...this.groups.values()]) {
        if (keep.has(g.id)) continue;
        const used =
          [...this.nodes.values()].some((n) => n.parent === g.id) ||
          [...this.groups.values()].some((x) => x.parent === g.id) ||
          this.edges.some((e) => e.from === g.id || e.to === g.id);
        if (!used) {
          this.groups.delete(g.id);
          changed = true;
        }
      }
    }
  }

  /** The formatted Diagrammar source. */
  toString(): string {
    const out: string[] = [];
    if (this.kind && this.kind !== 'graph') out.push(`kind ${this.kind}`);
    if (this.title) out.push(`title ${quoteAlways(this.title)}`);
    if (this.direction && this.direction !== 'right') out.push(`direction ${this.direction}`);
    else if (this.direction) out.push(`direction right`);
    if (this.theme && this.theme !== 'default') out.push(`theme ${this.theme}`);
    if (this.spacing && this.spacing !== 1) out.push(`spacing ${this.spacing}`);
    for (const c of this.comments) out.push(`# ${c}`);
    const blocks: string[][] = [];
    // Top-level nodes with nothing to say (no label, no attributes) that an edge mentions are created by the edge.
    const inEdge = new Set(this.edges.flatMap((e) => [e.from, e.to]));
    const topNodes = [...this.nodes.values()].filter(
      (n) => (!n.parent || !this.groups.has(n.parent)) && !(this.omitBareNodes && n.label === undefined && !Object.keys(n.attrs).length && !n.rows && inEdge.has(n.id)),
    );
    const kind = this.kind ?? 'graph';
    if (topNodes.length) blocks.push(topNodes.map((n) => printNodeLine(n, '', kind)));
    const membersOf = new Map<string, BNode[]>();
    for (const n of this.nodes.values()) if (n.parent && this.groups.has(n.parent)) membersOf.set(n.parent, [...(membersOf.get(n.parent) ?? []), n]);
    const subgroupsOf = new Map<string, BGroup[]>();
    for (const x of this.groups.values()) if (x.parent && this.groups.has(x.parent)) subgroupsOf.set(x.parent, [...(subgroupsOf.get(x.parent) ?? []), x]);
    const printing = new Set<string>();
    const printGroup = (g: BGroup, indent: string): string[] => {
      const lines: string[] = [];
      let head = `group ${g.id}`;
      if (g.label !== undefined) head += ' ' + quoteAlways(g.label);
      const a = printAttrs(g.attrs);
      if (a) head += ' ' + a;
      printing.add(g.id); // a parent cycle (g inside itself) prints each group once
      const members = membersOf.get(g.id) ?? [];
      const subgroups = (subgroupsOf.get(g.id) ?? []).filter((x) => !printing.has(x.id));
      const inner = this.edges.filter((e) => e.scope === g.id);
      if (!members.length && !subgroups.length && !inner.length) return [`${indent}${head} {}`];
      lines.push(`${indent}${head} {`);
      for (const n of members) lines.push(printNodeLine(n, indent + '  ', kind));
      for (const sg of subgroups) lines.push(...printGroup(sg, indent + '  '));
      for (const e of inner) lines.push(indent + '  ' + printEdge([[e.from], [e.to]], [e.op], e.label, e.attrs));
      lines.push(`${indent}}`);
      return lines;
    };
    for (const g of this.groups.values()) if (!g.parent || !this.groups.has(g.parent)) blocks.push(printGroup(g, ''));
    const outer = this.edges.filter((e) => !e.scope || !this.groups.has(e.scope));
    if (outer.length) blocks.push(outer.map((e) => printEdge([[e.from], [e.to]], [e.op], e.label, e.attrs)));
    const pins = Object.entries(this.positions).filter(([id]) => this.nodes.has(id));
    if (pins.length) blocks.push(['layout {', ...pins.map(([id, p]) => `  ${id}: ${Math.round(p.x)}, ${Math.round(p.y)}`), '}']);
    const head = out.length ? [out.join('\n')] : [];
    return [...head, ...blocks.map((b) => b.join('\n'))].join('\n\n') + '\n';
  }
}

function printNodeLine(n: BNode, indent = '', kind = 'graph'): string {
  let s = indent + n.id;
  if (n.label !== undefined && n.label !== n.id) s += ': ' + printLabel(n.label);
  const a = printAttrs(n.attrs);
  if (a) s += ' ' + a;
  if (n.rows) s += n.rows.length ? ` {\n${n.rows.map((r) => `${indent}  ${printBodyRow(r, kind)}\n`).join('')}${indent}}` : ' {}';
  return s;
}

function clean(attrs: Attrs): Attrs {
  const out: Attrs = {};
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null && String(v) !== '') out[k] = String(v).replace(/\n/g, ' ');
  return out;
}

export function quoteAlways(s: string) {
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"';
}

// ---------------------------------------------------------------------------
// Text, XML and encoding helpers
// ---------------------------------------------------------------------------

export function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '&#xa;');
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', copy: '©', reg: '®', rarr: '→', larr: '←', harr: '↔', bull: '•', middot: '·', times: '×' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') return codePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) ?? m;
    return own(NAMED_ENTITIES, e.toLowerCase()) ?? m;
  });
}

/** The character for a numeric entity, or undefined when it isn't a valid code point (String.fromCodePoint would throw). */
export function codePoint(code: number): string | undefined {
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : undefined;
}

/** Convert an HTML label (draw.io, Graphviz) to plain text with newlines. */
export function htmlToText(html: string): string {
  if (!/[<&]/.test(html)) return html;
  // Block elements start and end lines (\u0001 marks a "soft" break that merges with its neighbours, so
  // "<b>Name</b><div>[Type]</div>" is two lines and "</div><br><div>" one blank line, as draw.io shows them).
  const s = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(div|p|li|tr|h[1-6]|ul|ol|table)\b[^>]*>/gi, '\u0001')
    .replace(/<[^>]*>/g, '')
    .replace(/^[\u0001\s]+|[\u0001\s]+$/g, (m) => m.replace(/\u0001/g, ''))
    .replace(/[\u0001\n]*\u0001[\u0001\n]*/g, (run) => {
      const k = run.split('\n').length - 1;
      return '\n'.repeat(Math.max(1, k + (run[0] === '\u0001' && k ? 1 : 0)));
    });
  return decodeEntities(s)
    .split('\n')
    .map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter((l, i, a) => l || (i > 0 && i < a.length - 1 && a[i - 1]))
    .join('\n')
    .trim();
}

/** UTF-8 safe base64 (btoa is Latin-1 only). */
export function base64Encode(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function base64DecodeBytes(s: string): Uint8Array {
  const bin = atob(s.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Make an icon's inner SVG body into a standalone SVG document. */
export function iconSvgDocument(icon: { body: string; width: number; height: number }, color = '#334155'): string {
  const body = icon.body.replace(/currentColor/g, color);
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${icon.width}" height="${icon.height}" viewBox="0 0 ${icon.width} ${icon.height}">${body}</svg>`;
}

/** Group depth: 0 for top-level groups. */
export function groupDepth(groups: { id: string; parent: string | null }[], id: string): number {
  let k = 0;
  let p = groups.find((g) => g.id === id)?.parent ?? null;
  while (p && k < 50) {
    k++;
    p = groups.find((g) => g.id === p)?.parent ?? null;
  }
  return k;
}

/** Short, deterministic 32-bit hash (for seeds and ids). */
export function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
