/**
 * Graphviz DOT import (a practical subset): graph/digraph, node/edge/graph attributes,
 * default attribute statements, subgraphs (cluster_* become groups), edge chains and
 * subgraph endpoints, rankdir, labels (including simple HTML and record labels).
 */
import type { ArrowHead, Attrs, Direction, EdgeStyle, Shape } from '../types.js';
import { SourceBuilder, colorAttrs, edgeOperator, hasOwn, safely, htmlToText, normalizeColor, own, type ImportResult } from './common.js';

type Tok = { t: 'id' | 'punct' | 'edgeop'; v: string; html?: boolean; quoted?: boolean };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      i = e < 0 ? n : e + 2;
      continue;
    }
    if (ch === '#' && /(^|\n)[ \t]*$/.test(src.slice(Math.max(0, i - 200), i))) {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (src.startsWith('->', i) || src.startsWith('--', i)) {
      out.push({ t: 'edgeop', v: src.slice(i, i + 2) });
      i += 2;
      continue;
    }
    if ('{}[];,=:'.includes(ch)) {
      out.push({ t: 'punct', v: ch });
      i++;
      continue;
    }
    if (ch === '"') {
      let s = '';
      i++;
      while (i < n && src[i] !== '"') {
        if (src[i] === '\\' && i + 1 < n) {
          const nx = src[i + 1];
          if (nx === '"') s += '"';
          else if (nx === '\n') s += '';
          else s += '\\' + nx; // keep escapes like \n \l \N for label processing
          i += 2;
          continue;
        }
        s += src[i++];
      }
      i++;
      // "a" + "b" concatenation
      out.push({ t: 'id', v: s, quoted: true });
      continue;
    }
    if (ch === '<') {
      let depth = 0;
      let j = i;
      for (; j < n; j++) {
        if (src[j] === '<') depth++;
        else if (src[j] === '>') {
          depth--;
          if (depth === 0) break;
        }
      }
      out.push({ t: 'id', v: src.slice(i + 1, j), html: true });
      i = j + 1;
      continue;
    }
    const m = /^(-?(?:\.\d+|\d+(?:\.\d*)?)|[A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)/.exec(src.slice(i));
    if (m) {
      out.push({ t: 'id', v: m[0] });
      i += m[0].length;
      continue;
    }
    throw new Error(`Unexpected character "${ch}"`);
  }
  // merge "a" + "b"
  const merged: Tok[] = [];
  for (let k = 0; k < out.length; k++) {
    if (out[k].t === 'id' && out[k].v === '+' && merged.length) continue;
    merged.push(out[k]);
  }
  return merged;
}

interface Scope {
  node: Attrs;
  edge: Attrs;
  graph: Attrs;
  cluster: string | null;
  /** True when this scope is the cluster's own body (its graph attributes describe the cluster). */
  ownsCluster: boolean;
}

const DOT_SHAPES: Record<string, Shape | undefined> = {
  box: 'rect',
  rect: 'rect',
  rectangle: 'rect',
  square: 'rect',
  box3d: 'rect',
  component: 'rect',
  folder: 'rect',
  tab: 'rect',
  record: 'rect',
  mrecord: 'rounded',
  ellipse: 'ellipse',
  oval: 'ellipse',
  egg: 'ellipse',
  circle: 'circle',
  doublecircle: 'circle',
  point: 'circle',
  doubleoctagon: 'hexagon',
  octagon: 'hexagon',
  tripleoctagon: 'hexagon',
  hexagon: 'hexagon',
  diamond: 'diamond',
  mdiamond: 'diamond',
  parallelogram: 'parallelogram',
  trapezium: 'parallelogram',
  invtrapezium: 'parallelogram',
  cylinder: 'cylinder',
  note: 'note',
  plaintext: 'text',
  plain: 'text',
  none: 'text',
  underline: 'text',
  cds: 'parallelogram',
  house: 'rect',
  invhouse: 'rect',
  star: 'circle',
};

const DOT_ARROWS: Record<string, ArrowHead> = {
  none: 'none',
  normal: 'arrow',
  vee: 'open',
  open: 'open',
  empty: 'open',
  onormal: 'open',
  dot: 'circle',
  odot: 'circle',
  diamond: 'diamond',
  odiamond: 'diamond',
  ediamond: 'diamond',
  inv: 'arrow',
  tee: 'arrow',
  box: 'diamond',
  obox: 'diamond',
  crow: 'open',
};

/** Turn a DOT label into plain text: \n \l \r line breaks, \N (node name), HTML, record fields. */
function dotLabel(raw: string, html: boolean, nodeName: string, isRecord: boolean): string {
  if (html) return htmlToText(raw);
  let s = raw.replace(/\\[nlr]/g, '\n').replace(/\\N/g, nodeName).replace(/\\G|\\E|\\T|\\H/g, '').replace(/\\(.)/g, '$1');
  if (isRecord) s = s.replace(/<[^>]*>/g, '').replace(/[{}]/g, '').split('|').map((x) => x.trim()).filter(Boolean).join(' | ');
  return s.replace(/\n+$/, '').trim();
}

/** Import Graphviz DOT (digraph/graph) as Diagrammar source. */
export function importDot(text: string): ImportResult {
  return safely('DOT', () => importDotUnsafe(text));
}

function importDotUnsafe(text: string): ImportResult {
  const warnings: string[] = [];
  const seen = new Set<string>();
  const warn = (w: string) => {
    if (!seen.has(w)) {
      seen.add(w);
      warnings.push(w);
    }
  };
  let toks: Tok[];
  try {
    toks = tokenize(text);
  } catch (e) {
    return { source: '', warnings: [`Could not read the DOT text: ${(e as Error).message}.`] };
  }
  let p = 0;
  const peek = (o = 0) => toks[p + o];
  const isP = (v: string, o = 0) => peek(o)?.t === 'punct' && peek(o)?.v === v;
  const kw = (v: string, o = 0) => peek(o)?.t === 'id' && !peek(o)?.quoted && peek(o)?.v.toLowerCase() === v;
  const expect = (v: string) => {
    if (!isP(v)) throw new Error(`expected "${v}" but found "${peek()?.v ?? 'end of input'}"`);
    p++;
  };

  const b = new SourceBuilder();
  b.direction = 'down'; // Graphviz's default rankdir is TB
  const nodes = new Map<string, { attrs: Attrs; cluster: string | null; html: Record<string, boolean> }>();
  const nodeOrder: string[] = [];
  const clusters = new Map<string, { label?: string; attrs: Attrs; parent: string | null; html: boolean }>();
  const edges: { from: string; to: string; attrs: Attrs; labelHtml: boolean }[] = [];
  let directed = true;
  let graphAttrs: Attrs = {};
  let graphLabelHtml = false;

  const readAttrList = (): { attrs: Attrs; html: Record<string, boolean> } => {
    const attrs: Attrs = {};
    const html: Record<string, boolean> = {};
    while (isP('[')) {
      p++;
      while (!isP(']')) {
        if (!peek()) throw new Error('unclosed "["');
        const k = peek();
        p++;
        if (isP('=')) {
          p++;
          const v = peek();
          p++;
          attrs[k.v.toLowerCase()] = v.v;
          if (v.html) html[k.v.toLowerCase()] = true;
        } else attrs[k.v.toLowerCase()] = 'true';
        if (isP(',') || isP(';')) p++;
      }
      p++;
    }
    return { attrs, html };
  };

  const touchNode = (id: string, scope: Scope, attrs: Attrs = {}, html: Record<string, boolean> = {}) => {
    let n = nodes.get(id);
    if (!n) {
      n = { attrs: { ...scope.node }, cluster: scope.cluster, html: {} };
      nodes.set(id, n);
      nodeOrder.push(id);
    }
    Object.assign(n.attrs, attrs);
    Object.assign(n.html, html);
    return n;
  };

  // Parse a statement list until "}". Returns the node ids mentioned (for subgraph edge endpoints).
  const stmtList = (scope: Scope): string[] => {
    const mentioned: string[] = [];
    while (peek() && !isP('}')) {
      if (isP(';') || isP(',')) {
        p++;
        continue;
      }
      // attr statements
      if ((kw('graph') || kw('node') || kw('edge')) && isP('[', 1)) {
        const which = peek().v.toLowerCase() as 'graph' | 'node' | 'edge';
        p++;
        const { attrs, html } = readAttrList();
        Object.assign(scope[which], attrs);
        if (which === 'graph') applyGraphAttrs(scope, attrs, html.label);
        continue;
      }
      // ID = ID (graph attribute)
      if (peek().t === 'id' && isP('=', 1)) {
        const k = peek().v.toLowerCase();
        const v = peek(2);
        p += 3;
        scope.graph[k] = v.v;
        applyGraphAttrs(scope, { [k]: v.v }, v.html);
        continue;
      }
      // edge or node statement (operands may be subgraphs)
      const first = operand(scope);
      mentioned.push(...first.ids);
      if (peek()?.t === 'edgeop') {
        const chain = [first];
        while (peek()?.t === 'edgeop') {
          if (peek().v === '--' && directed) warn('Found "--" in a digraph; treated it as "->".');
          p++;
          const o = operand(scope);
          mentioned.push(...o.ids);
          chain.push(o);
        }
        const { attrs, html } = readAttrList();
        const merged = { ...scope.edge, ...attrs };
        for (let i = 0; i + 1 < chain.length; i++)
          for (const a of chain[i].ids) for (const c of chain[i + 1].ids) edges.push({ from: a, to: c, attrs: merged, labelHtml: !!html.label });
      } else if (first.node) {
        const { attrs, html } = readAttrList();
        touchNode(first.node, scope, attrs, html);
      }
    }
    return mentioned;
  };

  const operand = (scope: Scope): { ids: string[]; node?: string } => {
    if (kw('subgraph') || isP('{')) {
      let name: string | undefined;
      if (kw('subgraph')) {
        p++;
        if (peek()?.t === 'id') {
          name = peek().v;
          p++;
        }
      }
      expect('{');
      const isCluster = !!name && /^cluster/i.test(name);
      let clusterId = scope.cluster;
      if (isCluster) {
        clusterId = name!;
        if (!clusters.has(clusterId)) clusters.set(clusterId, { attrs: {}, parent: scope.cluster, html: false });
      }
      const inner: Scope = { node: { ...scope.node }, edge: { ...scope.edge }, graph: {}, cluster: clusterId, ownsCluster: isCluster };
      const ids = stmtList(inner);
      expect('}');
      return { ids };
    }
    const t = peek();
    if (!t || t.t !== 'id') throw new Error(`expected a node id but found "${t?.v ?? 'end of input'}"`);
    p++;
    // port / compass: a:port:n
    while (isP(':')) {
      p++;
      if (peek()?.t === 'id') p++;
    }
    touchNode(t.v, scope);
    return { ids: [t.v], node: t.v };
  };

  const applyGraphAttrs = (scope: Scope, attrs: Attrs, labelIsHtml?: boolean) => {
    if (scope.ownsCluster && scope.cluster && clusters.has(scope.cluster)) {
      const c = clusters.get(scope.cluster)!;
      Object.assign(c.attrs, attrs);
      if (attrs.label !== undefined) {
        c.label = attrs.label;
        c.html = !!labelIsHtml;
      }
    } else if (scope === rootScope) {
      Object.assign(graphAttrs, attrs);
      if (attrs.label !== undefined) graphLabelHtml = !!labelIsHtml;
    }
  };
  const rootScope: Scope = { node: {}, edge: {}, graph: {}, cluster: null, ownsCluster: false };
  try {
    if (kw('strict')) p++;
    if (kw('digraph')) directed = true;
    else if (kw('graph')) directed = false;
    else throw new Error('a DOT file starts with "digraph" or "graph"');
    p++;
    let graphName: string | undefined;
    if (peek()?.t === 'id') {
      graphName = peek().v;
      p++;
    }
    expect('{');
    stmtList(rootScope);
    expect('}');
    if (graphName && !/^(G|g|graph|digraph|\d+)$/.test(graphName) && !graphAttrs.label) b.comments.push(`Imported from Graphviz graph "${graphName}"`);
  } catch (e) {
    warnings.push(`DOT parse error: ${(e as Error).message}. Imported what was read before it.`);
  }

  // Graph-level settings
  const rankdir = (graphAttrs.rankdir ?? '').toUpperCase();
  b.direction = own({ LR: 'right', RL: 'left', BT: 'up', TB: 'down' } as Record<string, Direction>, rankdir) ?? 'down';
  if (graphAttrs.label) b.title = dotLabel(graphAttrs.label, graphLabelHtml, '', false).replace(/\n/g, ' ');

  // Clusters → groups (parents first: clusters map is in declaration order, parents precede children)
  const fd = new Map<string, string>();
  for (const [id] of clusters) fd.set('c:' + id, b.uniqueId(id.replace(/^cluster_?/i, '') || id, 'g'));
  for (const id of nodeOrder) fd.set('n:' + id, b.uniqueId(id, 'n'));
  for (const [id, c] of clusters) {
    const a = c.attrs;
    const filled = /filled/.test(a.style ?? '');
    const attrs = colorAttrs({ fill: filled ? a.fillcolor ?? a.bgcolor ?? a.color : a.bgcolor ?? a.fillcolor, stroke: a.pencolor ?? a.color });
    delete attrs.text;
    b.group(fd.get('c:' + id)!, c.label !== undefined ? dotLabel(c.label, c.html, id, false) : undefined, attrs, c.parent ? fd.get('c:' + c.parent)! : null);
  }
  const invisible = new Set<string>();
  for (const id of nodeOrder) {
    const n = nodes.get(id)!;
    const a = n.attrs;
    const attrs: Attrs = {};
    const shapeName = (a.shape ?? '').toLowerCase();
    const isRecord = shapeName === 'record' || shapeName === 'mrecord';
    let shape: Shape | undefined = own(DOT_SHAPES, shapeName);
    if (shapeName && !hasOwn(DOT_SHAPES, shapeName)) warn(`Graphviz shape "${a.shape}" has no Diagrammar equivalent; drew it as a box.`);
    if (shape === 'rect' && /rounded/.test(a.style ?? '')) shape = undefined;
    if (shape && shape !== 'rounded') attrs.shape = shape;
    const filled = /filled/.test(a.style ?? '');
    Object.assign(attrs, colorAttrs({ fill: filled ? a.fillcolor ?? a.color : a.fillcolor, stroke: a.color, text: a.fontcolor }));
    if (a.tooltip) attrs.note = dotLabel(a.tooltip, false, id, false);
    if (a.url || a.href) attrs.link = a.url ?? a.href;
    if (/invis/.test(a.style ?? '')) {
      warn('Invisible nodes (style=invis) and their edges were dropped.');
      invisible.add(id);
      continue;
    }
    let label = a.label !== undefined ? dotLabel(a.label, !!n.html.label, id, isRecord) : id;
    if (a.xlabel && !a.label) label = dotLabel(a.xlabel, !!n.html.xlabel, id, false);
    if (shapeName === 'point') label = '';
    b.node(fd.get('n:' + id)!, label || (shapeName === 'point' ? ' ' : id), attrs, n.cluster ? fd.get('c:' + n.cluster) ?? null : null);
  }
  for (const e of edges) {
    const a = e.attrs;
    if (invisible.has(e.from) || invisible.has(e.to)) continue;
    if (/invis/.test(a.style ?? '')) {
      warn('Invisible edges (style=invis) were dropped.');
      continue;
    }
    const style: EdgeStyle = /dashed/.test(a.style ?? '') ? 'dashed' : /dotted/.test(a.style ?? '') ? 'dotted' : 'solid';
    const thick = /bold/.test(a.style ?? '') || Number(a.penwidth ?? 1) >= 2;
    const dir = (a.dir ?? (directed ? 'forward' : 'none')).toLowerCase();
    const headName = (a.arrowhead ?? 'normal').toLowerCase().replace(/^[lr]/, '');
    const tailName = (a.arrowtail ?? 'normal').toLowerCase().replace(/^[lr]/, '');
    const headKind = own(DOT_ARROWS, headName) ?? 'arrow';
    const tailKind = own(DOT_ARROWS, tailName) ?? 'arrow';
    let start: ArrowHead = 'none';
    let end: ArrowHead = 'none';
    if (dir === 'forward') end = headKind;
    else if (dir === 'back') start = tailKind;
    else if (dir === 'both') {
      start = tailKind;
      end = headKind;
    }
    let from = e.from;
    let to = e.to;
    if (start !== 'none' && end === 'none') {
      [from, to] = [to, from];
      [start, end] = [end, start];
    }
    const { op, attrs } = edgeOperator({ style, start, end, thick });
    const color = normalizeColor((a.color ?? '').split(':')[0]);
    if (color) attrs.color = color;
    const label = a.label ?? a.xlabel ?? a.headlabel ?? a.taillabel;
    b.edge(fd.get('n:' + from)!, fd.get('n:' + to)!, { op, label: label ? dotLabel(label, e.labelHtml, '', false).replace(/\n/g, ' ') : undefined, attrs });
  }
  return { source: b.toString(), warnings };
}
