/**
 * draw.io / diagrams.net interop: export a laid-out diagram as an `.drawio` file (mxGraph XML) and
 * import `.drawio` files (plain or compressed) back into FlowDraft source, keeping the positions.
 */
import { parse } from '../parser.js';
import { isValidId } from '../edits.js';
import { layoutBounds, nodeGeometry } from '../layout.js';
import { SHAPES, type ArrowHead, type Attrs, type Box, type Diagram, type DiagramNode, type Direction, type EdgeStyle, type IconResolver, type Layout, type Point, type Shape } from '../types.js';
import {
  SourceBuilder,
  base64DecodeBytes,
  base64Encode,
  colorAttrs,
  dropDefaultColors,
  edgeOperator,
  orient,
  paletteName,
  escapeHtml,
  escapeXml,
  groupColors,
  groupDepth,
  htmlToText,
  iconSvgDocument,
  nodeColors,
  normalizeColor,
  opaque,
  cssOr,
  type ImportResult,
} from './common.js';
import { iconForAwsShape } from './icons.js';
import { findAll, parseXml, type XmlElement } from './xml.js';

export interface DrawioExportOptions {
  /** Resolve icons so icon nodes embed their SVG (`image=data:image/svg+xml,...`). Without it they become labelled boxes. */
  icons?: IconResolver;
  /** Theme whose colors are used (defaults to the diagram's). */
  theme?: string;
  /** Page name (defaults to the title, or "Page-1"). */
  name?: string;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const fmt = (n: number) => String(r1(n));
const frac = (n: number) => String(Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000);

function styleString(s: Record<string, string | number | undefined>): string {
  return Object.entries(s)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${v}`)
    .join(';')
    .concat(';')
    .replace(/(^|;)([a-zA-Z0-9]+)=\u0001/g, '$1$2');
}

/** Base style for a FlowDraft shape. Keys whose value is "\u0001" print as bare style names. */
function shapeStyle(shape: Shape): Record<string, string> {
  const flag = '\u0001';
  switch (shape) {
    case 'rect':
      return { rounded: '0', whiteSpace: 'wrap', html: '1' };
    case 'circle':
      return { ellipse: flag, aspect: 'fixed', whiteSpace: 'wrap', html: '1' };
    case 'ellipse':
      return { ellipse: flag, whiteSpace: 'wrap', html: '1' };
    case 'diamond':
      return { rhombus: flag, whiteSpace: 'wrap', html: '1' };
    case 'cylinder':
      return { shape: 'cylinder3', whiteSpace: 'wrap', html: '1', boundedLbl: '1', backgroundOutline: '1', size: '10' };
    case 'queue':
      return { shape: 'cylinder3', direction: 'south', whiteSpace: 'wrap', html: '1', boundedLbl: '1', backgroundOutline: '1', size: '10' };
    case 'person':
      return { shape: 'umlActor', verticalLabelPosition: 'bottom', verticalAlign: 'top', html: '1', outlineConnect: '0' };
    case 'cloud':
      return { ellipse: flag, shape: 'cloud', whiteSpace: 'wrap', html: '1' };
    case 'hexagon':
      return { shape: 'hexagon', perimeter: 'hexagonPerimeter2', whiteSpace: 'wrap', html: '1', fixedSize: '1', size: '20' };
    case 'document':
      return { shape: 'document', whiteSpace: 'wrap', html: '1', boundedLbl: '1', size: '0.2' };
    case 'note':
      return { shape: 'note', whiteSpace: 'wrap', html: '1', backgroundOutline: '1', size: '12' };
    case 'parallelogram':
      return { shape: 'parallelogram', perimeter: 'parallelogramPerimeter', whiteSpace: 'wrap', html: '1', fixedSize: '1', size: '20' };
    case 'stadium':
      return { rounded: '1', arcSize: '50', whiteSpace: 'wrap', html: '1' };
    case 'text':
      return { text: flag, html: '1', align: 'center', verticalAlign: 'middle', strokeColor: 'none', fillColor: 'none', whiteSpace: 'wrap' };
    default:
      return { rounded: '1', absoluteArcSize: '1', arcSize: '20', whiteSpace: 'wrap', html: '1' };
  }
}

const DRAWIO_ARROW: Record<ArrowHead, [string, string]> = {
  none: ['none', '0'],
  arrow: ['block', '1'],
  open: ['open', '0'],
  diamond: ['diamond', '1'],
  circle: ['oval', '0'],
};

/** Export a laid-out diagram as draw.io XML. Groups become containers; coordinates of members are relative to them. */
export function exportDrawio(diagram: Diagram, layout: Layout, opts: DrawioExportOptions = {}): string {
  const theme = opts.theme ?? diagram.theme;
  const b = layoutBounds(layout);
  const titleH = diagram.title ? 44 : 0;
  const ox = 20 - b.x;
  const oy = 20 + titleH - b.y;
  const abs = (p: Point) => ({ x: p.x + ox, y: p.y + oy });
  const groupIds = new Set(diagram.groups.map((g) => g.id));
  const parentBox = (parent: string | null): Point => {
    if (!parent || !layout.groups[parent]) return { x: 0, y: 0 };
    return abs(layout.groups[parent]);
  };
  const cells: string[] = [];
  const bg = nodeColors({ color: undefined } as DiagramNode, theme).theme;

  if (diagram.title) {
    const style = styleString({ text: '\u0001', html: '1', align: 'left', verticalAlign: 'middle', fontSize: 20, fontStyle: 1, fontColor: bg.text, strokeColor: 'none', fillColor: 'none', fdTitle: 1 });
    cells.push(
      `<mxCell id="__title" value="${escapeXml(escapeHtml(diagram.title))}" style="${style}" vertex="1" parent="1"><mxGeometry x="20" y="10" width="${Math.max(200, Math.round(diagram.title.length * 11))}" height="30" as="geometry"/></mxCell>`,
    );
  }

  // Groups, outermost first so parents precede children.
  const sortedGroups = [...diagram.groups].sort((a, c) => groupDepth(diagram.groups, a.id) - groupDepth(diagram.groups, c.id));
  for (const g of sortedGroups) {
    const box = layout.groups[g.id];
    if (!box) continue;
    const c = groupColors(g, groupDepth(diagram.groups, g.id), theme);
    const p = parentBox(g.parent && layout.groups[g.parent] ? g.parent : null);
    const a = abs(box);
    const style = styleString({
      rounded: 1,
      absoluteArcSize: 1,
      arcSize: 20,
      whiteSpace: 'wrap',
      html: 1,
      container: 1,
      collapsible: 0,
      recursiveResize: 0,
      verticalAlign: 'top',
      align: 'left',
      spacingLeft: 10,
      spacingTop: 2,
      fontStyle: 1,
      fontSize: 13,
      fillColor: opaque(c.fill),
      strokeColor: opaque(c.stroke),
      fontColor: opaque(c.text),
      dashed: c.dashed ? 1 : undefined,
    });
    cells.push(
      `<mxCell id="${escapeXml(g.id)}" value="${escapeXml(escapeHtml(g.label))}" style="${style}" vertex="1" parent="${escapeXml(g.parent && layout.groups[g.parent] ? g.parent : '1')}"><mxGeometry x="${fmt(a.x - p.x)}" y="${fmt(a.y - p.y)}" width="${fmt(box.w)}" height="${fmt(box.h)}" as="geometry"/></mxCell>`,
    );
  }

  // Geometry actually used for each node (icons and people are drawn smaller than their FlowDraft box).
  const cellBox = new Map<string, Box>();
  for (const n of diagram.nodes) {
    const box = layout.nodes[n.id];
    if (!box) continue;
    const c = nodeColors(n, theme);
    const parent = n.parent && layout.groups[n.parent] ? n.parent : null;
    const p = parentBox(parent);
    const a = abs(box);
    let geo: Box = { x: a.x, y: a.y, w: box.w, h: box.h };
    let style: Record<string, string | number | undefined>;
    const iconData = n.icon ? opts.icons?.(n.icon) : undefined;
    const colorStyle = { fillColor: opaque(c.fill), strokeColor: opaque(c.stroke), fontColor: opaque(c.text) };
    if (n.shape === 'icon') {
      if (iconData) {
        const svg = iconSvgDocument(iconData, c.stroke === c.theme.nodeStroke ? c.theme.text : c.stroke);
        style = {
          shape: 'image',
          html: 1,
          verticalLabelPosition: 'bottom',
          verticalAlign: 'top',
          labelBackgroundColor: 'none',
          imageAspect: 0,
          aspect: 'fixed',
          fontColor: opaque(c.text),
          image: 'data:image/svg+xml,' + base64Encode(svg),
        };
        geo = { x: a.x + (box.w - 48) / 2, y: a.y, w: 48, h: 48 };
      } else style = { ...shapeStyle('rounded'), ...colorStyle };
    } else if (n.shape === 'person') {
      style = { ...shapeStyle('person'), ...colorStyle };
      geo = { x: a.x + box.w / 2 - 16, y: a.y, w: 32, h: 44 };
    } else {
      style = { ...shapeStyle(n.shape), ...(n.shape === 'text' ? { fontColor: opaque(c.text) } : colorStyle) };
      if (iconData && (n.shape === 'rounded' || n.shape === 'rect' || n.shape === 'stadium')) {
        const svg = iconSvgDocument(iconData, c.stroke === c.theme.nodeStroke ? c.theme.text : c.stroke);
        style = { ...style, shape: 'label', image: 'data:image/svg+xml,' + base64Encode(svg), imageWidth: 20, imageHeight: 20, imageAlign: 'left', imageVerticalAlign: 'middle', spacingLeft: 22 };
      }
    }
    style.fontSize = 14;
    if (n.icon) style.fdIcon = n.icon;
    style.fdShape = n.shape; // exact round trip through draw.io (it keeps unknown style keys)
    if (n.width) style.fdWidth = n.width;
    if (n.height) style.fdHeight = n.height;
    cellBox.set(n.id, geo);
    const value = escapeXml(escapeHtml(n.label).replace(/\n/g, '<br>'));
    const geomXml = `<mxGeometry x="${fmt(geo.x - p.x)}" y="${fmt(geo.y - p.y)}" width="${fmt(geo.w)}" height="${fmt(geo.h)}" as="geometry"/>`;
    const st = styleString(style);
    if (n.note || n.link) {
      const extra = (n.note ? ` tooltip="${escapeXml(n.note)}"` : '') + (n.link ? ` link="${escapeXml(n.link)}"` : '');
      cells.push(`<UserObject label="${value}"${extra} id="${escapeXml(n.id)}"><mxCell style="${st}" vertex="1" parent="${escapeXml(parent ?? '1')}">${geomXml}</mxCell></UserObject>`);
    } else cells.push(`<mxCell id="${escapeXml(n.id)}" value="${value}" style="${st}" vertex="1" parent="${escapeXml(parent ?? '1')}">${geomXml}</mxCell>`);
  }

  // Edges live in the innermost group containing both ends; their waypoints are relative to it.
  const chain = (id: string): string[] => {
    const out: string[] = [];
    let p: string | null = diagram.nodes.find((n) => n.id === id)?.parent ?? diagram.groups.find((g) => g.id === id)?.parent ?? null;
    while (p) {
      out.push(p);
      p = diagram.groups.find((g) => g.id === p)?.parent ?? null;
    }
    return out;
  };
  for (const e of diagram.edges) {
    const route = layout.edges[e.id];
    const ca = chain(e.from);
    const cb = new Set(chain(e.to));
    let container = ca.find((g) => cb.has(g) && g !== e.from && g !== e.to && layout.groups[g]) ?? null;
    if (container && (groupIds.has(e.from) || groupIds.has(e.to))) container = null;
    const p = parentBox(container);
    const color = cssOr(e.color, bg.edge);
    const [endArrow, endFill] = DRAWIO_ARROW[e.arrowEnd];
    const [startArrow, startFill] = DRAWIO_ARROW[e.arrowStart];
    const style: Record<string, string | number | undefined> = {
      edgeStyle: 'orthogonalEdgeStyle',
      rounded: 1,
      orthogonalLoop: 1,
      jettySize: 'auto',
      html: 1,
      endArrow,
      endFill,
      startArrow,
      startFill,
      strokeColor: opaque(color),
      strokeWidth: e.thickness,
      fontSize: 12,
      fontColor: opaque(bg.mutedText),
      labelBackgroundColor: opaque(bg.edgeLabelBg),
    };
    if (e.style === 'dashed') style.dashed = 1;
    if (e.style === 'dotted') {
      style.dashed = 1;
      style.dashPattern = '1 3';
    }
    const pts = route?.points ?? [];
    if (pts.length >= 2 && e.from !== e.to) {
      const anchor = (id: string, pt: Point, kx: string, ky: string) => {
        const n = diagram.nodes.find((x) => x.id === id);
        // icons and people are drawn smaller than their box; draw.io rotates a queue's (direction=south) constraints
        if (n && (n.shape === 'icon' || n.shape === 'person' || n.shape === 'queue')) return;
        const raw = layout.nodes[id] ?? layout.groups[id];
        if (!raw) return;
        style[kx] = frac((pt.x - raw.x) / raw.w);
        style[ky] = frac((pt.y - raw.y) / raw.h);
        style[kx.replace('X', 'Dx')] = 0;
        style[ky.replace('Y', 'Dy')] = 0;
      };
      anchor(e.from, pts[0], 'exitX', 'exitY');
      anchor(e.to, pts[pts.length - 1], 'entryX', 'entryY');
    }
    const bends = pts.length > 2 && e.from !== e.to ? pts.slice(1, -1).map(abs) : [];
    const points = bends.length ? `<Array as="points">${bends.map((q) => `<mxPoint x="${fmt(q.x - p.x)}" y="${fmt(q.y - p.y)}"/>`).join('')}</Array>` : '';
    const value = e.label ? escapeXml(escapeHtml(e.label).replace(/\n/g, '<br>')) : '';
    cells.push(
      `<mxCell id="${escapeXml(e.id)}" value="${value}" style="${styleString(style)}" edge="1" parent="${escapeXml(container ?? '1')}" source="${escapeXml(e.from)}" target="${escapeXml(e.to)}"><mxGeometry relative="1" as="geometry">${points}</mxGeometry></mxCell>`,
    );
  }

  const pageW = Math.ceil(b.w + 40);
  const pageH = Math.ceil(b.h + 40 + titleH);
  const name = opts.name ?? diagram.title ?? 'Page-1';
  const background = bg.background !== '#ffffff' ? ` background="${bg.background}"` : '';
  return (
    `<mxfile host="FlowDraft" agent="FlowDraft" version="24.0.0" type="device">\n` +
    `  <diagram id="flowdraft" name="${escapeXml(name)}">\n` +
    `    <mxGraphModel dx="${pageW}" dy="${pageH}" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${Math.max(850, pageW)}" pageHeight="${Math.max(1100, pageH)}" math="0" shadow="0"${background}>\n` +
    `      <root>\n` +
    `        <mxCell id="0"/>\n` +
    `        <mxCell id="1" parent="0"/>\n` +
    cells.map((c) => `        ${c}\n`).join('') +
    `      </root>\n` +
    `    </mxGraphModel>\n` +
    `  </diagram>\n` +
    `</mxfile>\n`
  );
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

export interface DrawioImportOptions {
  /** Which page to import (index or name). Default: the first. */
  page?: number | string;
  /** Write the positions into a `layout` block (default true). */
  positions?: boolean;
}

interface Cell {
  id: string;
  value: string;
  style: Record<string, string>;
  /** First bare style token, e.g. "ellipse", "text", "swimlane". */
  base: string;
  vertex: boolean;
  edge: boolean;
  parent: string;
  source?: string;
  target?: string;
  geo?: { x: number; y: number; w: number; h: number; relative: boolean };
  tooltip?: string;
  link?: string;
}

export function parseDrawioStyle(style: string): { style: Record<string, string>; base: string } {
  const out: Record<string, string> = Object.create(null); // keys come from the file

  let base = '';
  for (const part of style.split(';')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq < 0) {
      if (!base) base = part;
      out[part] = '1';
    } else out[part.slice(0, eq)] = part.slice(eq + 1);
  }
  return { style: out, base };
}

/** Largest inflated page we accept: a few KB of deflate can expand to gigabytes (a "zip bomb"). */
const MAX_INFLATED = 32 * 1024 * 1024;

/** Raw-inflate a draw.io compressed page (base64 → deflate-raw → URI-encoded XML). */
async function inflatePage(data: string): Promise<string> {
  const bytes = base64DecodeBytes(data);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const DS = (globalThis as any).DecompressionStream;
  const ds = new DS('deflate-raw') as { writable: WritableStream<Uint8Array>; readable: ReadableStream<Uint8Array> };
  const writer = ds.writable.getWriter();
  writer.write(bytes).catch(() => {});
  writer.close().catch(() => {});
  const reader = ds.readable.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_INFLATED) {
      reader.cancel().catch(() => {});
      throw new Error(`the page inflates to more than ${MAX_INFLATED >> 20} MB`);
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

const AUTO_ID = /^[A-Za-z0-9_-]{12,}-\d+$/;

/** Import a draw.io / diagrams.net file into FlowDraft source. Async because compressed pages need DecompressionStream. */
export async function importDrawio(xml: string, opts: DrawioImportOptions = {}): Promise<ImportResult> {
  try {
    return await importDrawioUnsafe(xml, opts);
  } catch (e) {
    // Last line of defence: importers never throw on bad input.
    return { source: '', warnings: [`Could not import the draw.io file: ${(e as Error).message}`] };
  }
}

async function importDrawioUnsafe(xml: string, opts: DrawioImportOptions): Promise<ImportResult> {
  const warnings: string[] = [];
  const b = new SourceBuilder();
  let doc: XmlElement;
  try {
    doc = parseXml(xml.trim());
  } catch (e) {
    return { source: '', warnings: [`Could not parse the draw.io XML: ${(e as Error).message}`] };
  }
  const diagrams = findAll(doc, 'diagram');
  let model: XmlElement | undefined;
  let pageName: string | undefined;
  if (diagrams.length) {
    let page = diagrams[0];
    if (typeof opts.page === 'number' && diagrams[opts.page]) page = diagrams[opts.page];
    else if (typeof opts.page === 'string') page = diagrams.find((d) => d.attrs.name === opts.page) ?? page;
    if (diagrams.length > 1) warnings.push(`The file has ${diagrams.length} pages; imported "${page.attrs.name ?? 'Page-1'}". Pass { page } to pick another.`);
    pageName = page.attrs.name;
    model = page.children.find((c) => c.name === 'mxGraphModel');
    if (!model && page.text.trim()) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (typeof (globalThis as any).DecompressionStream !== 'function') {
        return { source: '', warnings: ['This draw.io page is compressed and DecompressionStream is not available here. In draw.io use File › Properties › uncheck "Compressed", or run in a browser / Node 18+.'] };
      }
      try {
        model = findAll(parseXml(await inflatePage(page.text.trim())), 'mxGraphModel')[0];
      } catch (e) {
        return { source: '', warnings: [`Could not decompress the draw.io page: ${(e as Error).message}`] };
      }
    }
  } else model = doc.name === 'mxGraphModel' ? doc : findAll(doc, 'mxGraphModel')[0];
  if (!model) return { source: '', warnings: ['No mxGraphModel found: is this a draw.io file?'] };

  // Collect cells (mxCell, or UserObject/object wrapping an mxCell).
  const cells: Cell[] = [];
  const rootEl = model.children.find((c) => c.name === 'root') ?? model;
  for (const el of rootEl.children) {
    let cellEl = el;
    let label: string | undefined;
    let id = el.attrs.id;
    let tooltip: string | undefined;
    let link: string | undefined;
    if (el.name === 'UserObject' || el.name === 'object') {
      cellEl = el.children.find((c) => c.name === 'mxCell') ?? el;
      label = el.attrs.label ?? '';
      tooltip = el.attrs.tooltip;
      link = el.attrs.link;
    } else if (el.name !== 'mxCell') continue;
    id ??= cellEl.attrs.id;
    if (!id) continue;
    const { style, base } = parseDrawioStyle(cellEl.attrs.style ?? '');
    const g = cellEl.children.find((c) => c.name === 'mxGeometry');
    cells.push({
      id,
      value: label ?? cellEl.attrs.value ?? '',
      style,
      base,
      vertex: cellEl.attrs.vertex === '1',
      edge: cellEl.attrs.edge === '1',
      parent: cellEl.attrs.parent ?? '',
      source: cellEl.attrs.source,
      target: cellEl.attrs.target,
      geo: g
        ? { x: finite(g.attrs.x), y: finite(g.attrs.y), w: finite(g.attrs.width), h: finite(g.attrs.height), relative: g.attrs.relative === '1' }
        : undefined,
      tooltip,
      link,
    });
  }
  const byId = new Map(cells.map((c) => [c.id, c]));
  // Break parent cycles (a → b → a), which draw.io never writes but a hand-edited or hostile file can:
  // every walk up the parent chain below would loop forever.
  let cycles = 0;
  {
    const state = new Map<string, 1 | 2>(); // 1: on the current chain, 2: known to reach the root
    for (const c of cells) {
      const chain: Cell[] = [];
      let cur: Cell | undefined = c;
      while (cur && !state.has(cur.id)) {
        state.set(cur.id, 1);
        chain.push(cur);
        cur = byId.get(cur.parent);
      }
      if (cur && state.get(cur.id) === 1) {
        cur.parent = '';
        cycles++;
      }
      for (const x of chain) state.set(x.id, 2);
    }
  }
  if (cycles) warnings.push(`Broke ${cycles} cycle${cycles > 1 ? 's' : ''} in the cells' parent links.`);
  const isLayer = (c: Cell | undefined) => !!c && !c.vertex && !c.edge && (!c.parent || !byId.get(c.parent)?.vertex);
  const text = (c: Cell) => (c.style.html === '1' || /<[a-z][^>]*>|&[a-z#0-9]+;/i.test(c.value) ? htmlToText(c.value) : c.value).trim();

  // Title
  const titleCell = cells.find((c) => c.style.fdTitle === '1');
  if (titleCell) b.title = text(titleCell);
  else if (pageName && !/^Page-\d+$/i.test(pageName)) b.title = pageName;

  // Edge labels (vertices parented to an edge)
  const edgeLabels = new Map<string, string[]>();
  for (const c of cells) {
    const p = byId.get(c.parent);
    if (c.vertex && p?.edge) {
      const t = text(c);
      if (t) edgeLabels.set(p.id, [...(edgeLabels.get(p.id) ?? []), t]);
    }
  }

  const vertices = cells.filter((c) => c.vertex && c !== titleCell && !byId.get(c.parent)?.edge);
  const childCount = new Map<string, number>();
  for (const v of vertices) childCount.set(v.parent, (childCount.get(v.parent) ?? 0) + 1);
  // Invisible draw.io "group" cells (selection groups) are flattened; containers become groups.
  const invisibleGroup = (c: Cell) => c.base === 'group' && !text(c);
  const effectiveParent = (c: Cell): Cell | undefined => {
    let p = byId.get(c.parent);
    while (p && p.vertex && invisibleGroup(p)) p = byId.get(p.parent);
    return p && p.vertex ? p : undefined;
  };
  const depthCache = new Map<string, number>();
  const depthOf = (c: Cell) => {
    const chain: Cell[] = [];
    let k = 0;
    for (let p = effectiveParent(c); p; p = effectiveParent(p)) {
      const hit = depthCache.get(p.id);
      if (hit !== undefined) {
        k = hit + 1;
        break;
      }
      chain.push(p);
    }
    for (let i = chain.length - 1; i >= 0; i--) depthCache.set(chain[i].id, k++);
    return k;
  };
  // Containers nested deeper than this are drawn as nodes (real files nest a handful of levels; the
  // printer, parser and layout all recurse per level).
  const MAX_NEST = 24;
  const isContainer = (c: Cell) =>
    !invisibleGroup(c) &&
    depthOf(c) < MAX_NEST &&
    ((childCount.get(c.id) ?? 0) > 0 || c.style.container === '1' || c.base === 'swimlane' || c.style.shape === 'swimlane' || /mxgraph\.aws4\.group/.test(c.style.shape ?? ''));

  // Absolute geometry (iterative: nesting can be thousands deep)
  const absCache = new Map<string, Point>();
  const absPos = (c: Cell): Point => {
    const chain: Cell[] = [];
    let base: Point = { x: 0, y: 0 };
    for (let cur: Cell | undefined = c; cur; ) {
      const hit = absCache.get(cur.id);
      if (hit) {
        base = hit;
        break;
      }
      chain.push(cur);
      const p = byId.get(cur.parent);
      cur = p && p.vertex && !isLayer(p) ? p : undefined;
    }
    for (let i = chain.length - 1; i >= 0; i--) {
      const x = chain[i];
      base = { x: base.x + finite(x.geo?.x), y: base.y + finite(x.geo?.y) };
      absCache.set(x.id, base);
    }
    return base;
  };

  // Ids
  const fdId = new Map<string, string>();
  const unknownShapes = new Set<string>();
  const shapes = new Map<string, { shape?: Shape; icon?: string }>();
  for (const v of vertices) {
    if (invisibleGroup(v)) continue;
    const info = isContainer(v) ? {} : guessShape(v, unknownShapes);
    shapes.set(v.id, info);
    const label = text(v);
    const nice = isValidId(v.id) && !AUTO_ID.test(v.id) && v.id.length <= 40 && !/^\d/.test(v.id);
    const hint = nice ? v.id : label.split('\n')[0] || iconLabel(info.icon) || info.shape || (isContainer(v) ? 'group' : 'node');
    fdId.set(v.id, b.uniqueId(nice ? v.id : hint.toLowerCase(), isContainer(v) ? 'g' : 'n'));
  }

  // Declare groups (parents first) and nodes.
  const containers = vertices.filter((v) => !invisibleGroup(v) && isContainer(v));
  const depth = new Map(containers.map((g) => [g.id, depthOf(g)]));
  for (const g of [...containers].sort((a, c) => depth.get(a.id)! - depth.get(c.id)!)) {
    const p = effectiveParent(g);
    const attrs = dropDefaultColors(colorAttrs({ fill: g.style.fillColor ?? g.style.swimlaneFillColor, stroke: g.style.strokeColor }), 'group');
    delete attrs.text;
    b.group(fdId.get(g.id)!, text(g) || undefined, attrs, p ? fdId.get(p.id) ?? null : null);
  }
  const nodeCells = vertices.filter((v) => !invisibleGroup(v) && !isContainer(v));
  for (const v of nodeCells) {
    const info = shapes.get(v.id) ?? {};
    const attrs: Attrs = {};
    if (info.icon) attrs.icon = info.icon;
    if (info.shape && info.shape !== 'rounded' && !(info.shape === 'icon' && info.icon)) attrs.shape = info.shape;
    if (info.shape !== 'text' && info.shape !== 'icon') {
      Object.assign(attrs, dropDefaultColors(colorAttrs({ fill: v.style.fillColor, stroke: v.style.strokeColor, text: v.style.fontColor }), 'node'));
    }
    if (v.style.fdWidth) attrs.width = v.style.fdWidth;
    if (v.style.fdHeight) attrs.height = v.style.fdHeight;
    if (v.tooltip) attrs.note = v.tooltip;
    if (v.link && !/^data:/.test(v.link)) attrs.link = v.link;
    const p = effectiveParent(v);
    const id = fdId.get(v.id)!;
    b.node(id, text(v) || iconLabel(info.icon), attrs, p && fdId.has(p.id) ? fdId.get(p.id)! : null);
  }
  if (unknownShapes.size) warnings.push(`Drawn as plain boxes (no FlowDraft equivalent): ${[...unknownShapes].slice(0, 12).join(', ')}${unknownShapes.size > 12 ? ', …' : ''}.`);

  // Edges
  const resolveEnd = (id?: string): string | undefined => {
    let c = id ? byId.get(id) : undefined;
    while (c && !fdId.has(c.id)) c = c.vertex ? byId.get(c.parent) : undefined;
    return c ? fdId.get(c.id) : undefined;
  };
  let dangling = 0;
  const vectors: Point[] = [];
  for (const e of cells.filter((c) => c.edge)) {
    const from = resolveEnd(e.source);
    const to = resolveEnd(e.target);
    if (!from || !to) {
      dangling++;
      continue;
    }
    const s = e.style;
    const head = (v: string | undefined, dflt: ArrowHead): ArrowHead => {
      if (v === undefined || v === '') return dflt;
      if (v === 'none') return 'none';
      if (/^open/.test(v)) return 'open';
      if (/^(oval|circle|dot)/.test(v)) return 'circle';
      if (/^diamond/.test(v)) return 'diamond';
      return 'arrow';
    };
    const style: EdgeStyle = s.dashed === '1' ? (/^\s*[0-2](\s|$)/.test(s.dashPattern ?? '') ? 'dotted' : 'dashed') : 'solid';
    const width = Number(s.strokeWidth ?? 1);
    const o = orient(from, to, { style, start: head(s.startArrow, 'none'), end: head(s.endArrow, 'arrow'), thick: width >= 2.5 && style === 'solid' });
    const { op, attrs } = edgeOperator(o.sem);
    const color = normalizeColor(s.strokeColor);
    if (color && !/^#(000|000000|64748b)$/.test(color)) attrs.color = paletteName(color)!;
    if (width >= 2 && width < 2.5) attrs.thickness = String(width);
    if (width > 3) attrs.thickness = String(width);
    const label = [text(e), ...(edgeLabels.get(e.id) ?? [])].filter(Boolean).join(' ');
    b.edge(o.from, o.to, { op, label: label || undefined, attrs });
    const ca = byId.get(e.source!);
    const cb = byId.get(e.target!);
    if (ca?.geo && cb?.geo) {
      const pa = absPos(ca);
      const pb = absPos(cb);
      vectors.push({ x: pb.x + cb.geo.w / 2 - (pa.x + ca.geo.w / 2), y: pb.y + cb.geo.h / 2 - (pa.y + ca.geo.h / 2) });
    }
  }
  if (dangling) warnings.push(`Skipped ${dangling} edge${dangling > 1 ? 's' : ''} not connected at both ends.`);
  b.direction = guessDirection(vectors);

  // Positions: align FlowDraft's node box with draw.io's (by center; by top-center for icons and people,
  // whose labels sit below the shape).
  if (opts.positions !== false && nodeCells.length) {
    const parsed = parse(b.toString()).diagram;
    const parsedNodes = new Map(parsed.nodes.map((n) => [n.id, n]));
    for (const v of nodeCells) {
      if (!v.geo) continue;
      const id = fdId.get(v.id)!;
      const n = parsedNodes.get(id);
      if (!n) continue;
      const g = nodeGeometry(n);
      const p = absPos(v);
      const cx = p.x + v.geo.w / 2;
      const y = n.shape === 'icon' || n.shape === 'person' ? p.y : p.y + v.geo.h / 2 - g.h / 2;
      b.positions[id] = { x: Math.round(cx - g.w / 2), y: Math.round(y) };
    }
  }
  return { source: b.toString(), warnings };
}

/** A number from the file, or 0 for missing / NaN / Infinity (which would print as "NaN" in the layout block). */
function finite(v: string | number | undefined): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/** "logos:aws-api-gateway" → "API Gateway", for icons that come without a label. */
function iconLabel(icon: string | undefined): string | undefined {
  if (!icon) return undefined;
  const words = icon.split(':')[1].replace(/^(aws|google-cloud|microsoft-azure)-/, '').replace(/-icon$/, '').split('-');
  return words.map((w) => (w.length <= 3 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(' ');
}

function guessDirection(vs: Point[]): Direction {
  if (!vs.length) return 'right';
  let h = 0;
  let v = 0;
  let dx = 0;
  let dy = 0;
  for (const p of vs) {
    if (Math.abs(p.x) >= Math.abs(p.y)) {
      h++;
      dx += Math.sign(p.x);
    } else {
      v++;
      dy += Math.sign(p.y);
    }
  }
  if (v > h) return dy < 0 ? 'up' : 'down';
  return dx < 0 ? 'left' : 'right';
}

const MXSHAPES: [RegExp, Shape][] = [
  [/^(cylinder\d?|datastore|mxgraph\.flowchart\.database|mxgraph\.flowchart\.stored_data|mxgraph\.basic\.cylinder.*)$/, 'cylinder'],
  [/^(mxgraph\.flowchart\.direct_data|mxgraph\.flowchart\.sequential_data)$/, 'queue'],
  [/^(umlactor|actor|mxgraph\.basic\.person.*|mxgraph\.ios7\.icons\.user)$/, 'person'],
  [/^(cloud|mxgraph\.basic\.cloud.*|mxgraph\.cisco\.storage\.cloud)$/, 'cloud'],
  [/^(hexagon|mxgraph\.flowchart\.preparation|mxgraph\.basic\.hexagon)$/, 'hexagon'],
  [/^(document|mxgraph\.flowchart\.document|mxgraph\.flowchart\.multi-document|mxgraph\.basic\.document)$/, 'document'],
  [/^(note|note2|card|mxgraph\.flowchart\.annotation_\d|mxgraph\.basic\.note)$/, 'note'],
  [/^(parallelogram|trapezoid|mxgraph\.flowchart\.data|mxgraph\.flowchart\.manual_input)$/, 'parallelogram'],
  [/^(rhombus|mxgraph\.flowchart\.decision)$/, 'diamond'],
  [/^(ellipse|doubleellipse|mxgraph\.flowchart\.start_[12]|mxgraph\.flowchart\.on-page_reference|mxgraph\.flowchart\.or|mxgraph\.flowchart\.summing_function)$/, 'ellipse'],
  [/^(mxgraph\.flowchart\.terminator|mxgraph\.flowchart\.start_3)$/, 'stadium'],
  [/^(rectangle|rect|process|label|mxgraph\.flowchart\.process|mxgraph\.flowchart\.predefined_process|mxgraph\.basic\.rect|square|swimlane|step|ext)$/, 'rounded'],
  [/^text$/, 'text'],
];

function guessShape(c: Cell, unknown: Set<string>): { shape?: Shape; icon?: string } {
  const s = c.style;
  if (s.fdShape && (SHAPES as string[]).includes(s.fdShape)) return { icon: s.fdIcon, shape: s.fdShape as Shape };
  const key = (s.shape ?? c.base ?? '').toLowerCase();
  if (/mxgraph\.aws[34]\./.test(key) || s.resIcon) {
    const icon = iconForAwsShape(s.resIcon ?? key) ?? iconForAwsShape(key);
    if (icon) return { icon, shape: 'icon' };
    unknown.add(s.resIcon ?? key);
    return {};
  }
  if (key === 'image') {
    unknown.add('image');
    return {};
  }
  let shape: Shape | undefined;
  for (const [re, sh] of MXSHAPES) if (re.test(key)) shape = sh;
  if (!shape && key && key !== '1' && !/^(rounded|whitespace|html)$/.test(key)) {
    // A bare first token that isn't a shape (e.g. "whiteSpace=wrap" never gets here) — maybe a named style.
    if (/^mxgraph\./.test(key) || s.shape) unknown.add(key);
  }
  if (key === 'cylinder3' && (s.direction === 'south' || s.direction === 'north')) shape = 'queue';
  if (shape === 'ellipse' && c.geo && (s.aspect === 'fixed' || Math.abs(c.geo.w - c.geo.h) < 2)) shape = 'circle';
  if (!shape && s.strokeColor === 'none' && (s.fillColor === 'none' || !s.fillColor) && c.value) shape = 'text';
  if (!shape || shape === 'rounded') {
    if (s.rounded === '1' && Number(s.arcSize ?? 0) >= 40 && s.absoluteArcSize !== '1') shape = 'stadium';
    else shape = undefined;
  }
  return { shape, icon: s.fdIcon };
}
