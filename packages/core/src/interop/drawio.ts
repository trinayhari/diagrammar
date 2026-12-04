/**
 * draw.io / diagrams.net interop: export a laid-out diagram as an `.drawio` file (mxGraph XML) and
 * import `.drawio` files (plain or compressed) back into Diagrammar source, keeping the positions. A layout with extras
 * (a sequence diagram) exports its lifelines, bars, frames, notes and badges too, and its messages as free edges.
 */
import { parse } from '../parser.js';
import { applyEdit, isValidId } from '../edits.js';
import { edgeLabelText, layoutBounds, nodeGeometry } from '../layout.js';
import { c4Body, c4Colors, c4Geometry, c4TypeLine } from '../c4/model.js';
import { branchColors, branchWidth, rootColors, topicColorName, topicGeometry } from '../mindmap/style.js';
import type { ArrowOp } from '../parser.js';
import { SHAPES, type TableRow, type ArrowHead, type Attrs, type Box, type Diagram, type DiagramNode, type Direction, type EdgeStyle, type IconResolver, type Layout, type LayoutExtras, type Point, type Shape } from '../types.js';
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
import { laneHeader } from '../activity/layout.js';
import { toActivity } from './activity.js';
import { groupKindAttrs, iconForAwsGroup, iconForAwsShape, iconForK8sShape, iconForVendorImage } from './icons.js';
import { paletteColor, tint } from '../colors.js';
import { edgeColor, guideColor, lineColor, type Theme } from '../style.js';
import { textWidth } from '../measure.js';
import { BADGE_R, FRAME_LABEL_SIZE, FRAME_OP_SIZE, MSG_SIZE, NOTE_SIZE, messageLines } from '../sequence/layout.js';
import { isGroupKind } from '../kinds.js';
import { findAll, parseXml, type XmlElement } from './xml.js';
import { TABLE_HEADER, TABLE_PAD_X, ROW_HEIGHT, isCrowsFoot, monoWidth, rowBadges, tableGeometry } from '../table.js';
import { CLASS_FLAGS, MEMBER_SIZE, classGeometry, memberText, parseMember, relOf } from '../class.js';
import { PSEUDO } from '../outline.js';
import { isRegion } from '../render.js';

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

/** Base style for a Diagrammar shape. Keys whose value is "\u0001" print as bare style names. */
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
    case 'send':
      return { shape: 'mxgraph.sysml.sendSigAct', whiteSpace: 'wrap', html: '1' };
    case 'receive':
      return { shape: 'mxgraph.sysml.accEvent', whiteSpace: 'wrap', html: '1' };
    default:
      return { rounded: '1', absoluteArcSize: '1', arcSize: '24', whiteSpace: 'wrap', html: '1' };
  }
}

const DRAWIO_ARROW: Record<ArrowHead, [string, string]> = {
  none: ['none', '0'],
  arrow: ['block', '1'],
  open: ['open', '0'],
  diamond: ['diamond', '1'],
  circle: ['oval', '0'],
  one: ['ERmandOne', '0'],
  'zero-or-one': ['ERzeroToOne', '0'],
  many: ['ERmany', '0'],
  'one-or-many': ['ERoneToMany', '0'],
  'zero-or-many': ['ERzeroToMany', '0'],
  triangle: ['block', '0'],
  'hollow-diamond': ['diamond', '0'],
};

/** draw.io's AWS group shapes for the AWS kinds (its group icons, in its `mxgraph.aws4` stencils). */
const AWS_GROUP_STYLE: Record<string, string> = {
  'aws-cloud': 'group_aws_cloud_alt',
  region: 'group_region',
  vpc: 'group_vpc2',
  'public-subnet': 'group_security_group',
  'private-subnet': 'group_security_group',
};
const AWS_GROUP_POINTS = '[[0,0],[0.25,0],[0.5,0],[0.75,0],[1,0],[1,0.25],[1,0.5],[1,0.75],[1,1],[0.75,1],[0.5,1],[0.25,1],[0,1],[0,0.75],[0,0.5],[0,0.25]]';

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
    // A state machine's concurrent region is dashed and unfilled, as the SVG draws it.
    if (diagram.kind === 'state' && isRegion(diagram, g)) Object.assign(c, { dashed: true, fill: undefined });
    const p = parentBox(g.parent && layout.groups[g.parent] ? g.parent : null);
    const a = abs(box);
    const aws = AWS_GROUP_STYLE[c.kind ?? ''];
    // Swimlanes as draw.io's own swimlane shape: the title in a header column (flow across) or row (flow down).
    const lane = diagram.kind === 'activity' && g.lane;
    const across = diagram.direction === 'right' || diagram.direction === 'left';
    const style = styleString({
      ...(lane
        ? { swimlane: '\u0001', horizontal: across ? 0 : 1, startSize: laneHeader(diagram).size, fdLane: 1 }
        : aws
        ? // AWS boundaries as draw.io's own AWS group shapes, which draw the group icon in the corner.
          { shape: 'mxgraph.aws4.group', grIcon: `mxgraph.aws4.${aws}`, points: AWS_GROUP_POINTS, spacingLeft: 30, spacingTop: 4 }
        : { rounded: c.radius ? 1 : 0, absoluteArcSize: 1, arcSize: c.radius * 2, spacingLeft: 10, spacingTop: 6 }),
      whiteSpace: 'wrap',
      html: 1,
      container: 1,
      collapsible: 0,
      recursiveResize: 0,
      verticalAlign: 'top',
      align: 'left',
      fontStyle: c.kind ? 0 : 1,
      fontSize: 12,
      fillColor: c.fill ? opaque(c.fill) : 'none',
      strokeColor: opaque(c.stroke),
      fontColor: opaque(c.text),
      ...(lane ? { align: 'center', verticalAlign: 'middle', fillColor: opaque(c.fill ?? bg.background), swimlaneFillColor: opaque(bg.background) } : {}),
      dashed: c.dashed ? 1 : undefined,
      fdGroup: 1, // stays a group on re-import even when empty
      fdKind: g.kind,
    });
    cells.push(
      `<mxCell id="${escapeXml(g.id)}" value="${escapeXml(escapeHtml(g.label))}" style="${style}" vertex="1" parent="${escapeXml(g.parent && layout.groups[g.parent] ? g.parent : '1')}"><mxGeometry x="${fmt(a.x - p.x)}" y="${fmt(a.y - p.y)}" width="${fmt(box.w)}" height="${fmt(box.h)}" as="geometry"/></mxCell>`,
    );
  }

  // Geometry actually used for each node (icons and people are drawn smaller than their Diagrammar box).
  const cellBox = new Map<string, Box>();
  /** Cells of table rows, by "table\u0000row": their id and box (absolute, as in the layout), for edges to attach to. */
  const rowCells = new Map<string, { id: string; box: Box }>();
  const taken = new Set([...diagram.nodes.map((n) => n.id), ...diagram.groups.map((g) => g.id)]);
  /** A node's cell at `box`, under the id `id` (the node's own, or a copy's: a sequence head drawn again at the foot). */
  const nodeCell = (n: DiagramNode, box: Box, id: string) => {
    if (n.shape === 'table') {
      const parent = n.parent && layout.groups[n.parent] ? n.parent : null;
      const p = parentBox(parent);
      const a = abs(box);
      cells.push(...drawioTable(n, { x: a.x - p.x, y: a.y - p.y, w: box.w, h: box.h }, parent ?? '1', theme, taken, (row, rid, y, h) => rowCells.set(`${n.id}\u0000${row}`, { id: rid, box: { x: box.x, y: box.y + y, w: box.w, h } })));
      cellBox.set(id, { x: a.x, y: a.y, w: box.w, h: box.h });
      return;
    }
    if (n.shape === 'class') {
      const parent = n.parent && layout.groups[n.parent] ? n.parent : null;
      const p = parentBox(parent);
      const a = abs(box);
      cells.push(...drawioClass(n, { x: a.x - p.x, y: a.y - p.y, w: box.w, h: box.h }, parent ?? '1', theme, taken));
      cellBox.set(id, { x: a.x, y: a.y, w: box.w, h: box.h });
      return;
    }
    const c = nodeColors(n, theme);
    // A fork bar reaching across lanes stays in its own lane (draw.io draws a child past its container's edge).
    const parent = n.parent && layout.groups[n.parent] ? n.parent : null;
    const p = parentBox(parent);
    const a = abs(box);
    let geo: Box = { x: a.x, y: a.y, w: box.w, h: box.h };
    let style: Record<string, string | number | undefined>;
    const iconData = n.icon ? opts.icons?.(n.icon) : undefined;
    const colorStyle = { fillColor: opaque(c.fill), strokeColor: opaque(c.stroke), fontColor: opaque(c.text) };
    const own = n.c4 ? c4Cell(n, c.theme) : n.topic && !n.attrs.shape ? topicCell(diagram, n, c.theme) : undefined;
    if (own) {
      // C4 elements and mind map topics: their own look, with an HTML label.
      const st = styleString(own.style);
      const geomXml = `<mxGeometry x="${fmt(geo.x - p.x)}" y="${fmt(geo.y - p.y)}" width="${fmt(geo.w)}" height="${fmt(geo.h)}" as="geometry"/>`;
      cellBox.set(id, geo);
      cells.push(`<mxCell id="${escapeXml(id)}" value="${escapeXml(own.value)}" style="${st}" vertex="1" parent="${escapeXml(parent ?? '1')}">${geomXml}</mxCell>`);
      return;
    }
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
    } else if (n.shape === 'start' || n.shape === 'final' || n.shape === 'bar') {
      // A start dot, final bullseye (draw.io's UML endState) and fork/join bar, filled in ink (a fill names the ink).
      const ink = opaque(n.fill ? lineColor(n.fill, c.fill, c.theme) : c.colored ? c.stroke : c.theme.text);
      style =
        n.shape === 'bar'
          ? { rounded: 0, html: 1, fillColor: ink, strokeColor: ink }
          : n.shape === 'final'
            ? { ellipse: '\u0001', shape: 'endState', html: 1, fillColor: ink, strokeColor: ink, aspect: 'fixed' }
            : { ellipse: '\u0001', html: 1, fillColor: ink, strokeColor: ink, aspect: 'fixed' };
      if (n.shape === 'start') geo = { x: a.x + 2, y: a.y + 2, w: box.w - 4, h: box.h - 4 };
    } else if (n.shape === 'history' || n.shape === 'deep-history') {
      style = { ellipse: '\u0001', aspect: 'fixed', html: 1, fontStyle: 1, ...colorStyle };
    } else if (n.shape === 'choice') {
      // A small diamond with its label beside it (or above it, for a diagram flowing sideways), as Diagrammar draws it.
      const side = n.labelSide === 'top' ? { verticalLabelPosition: 'top', verticalAlign: 'bottom' } : { labelPosition: 'right', align: 'left', verticalAlign: 'bottom' };
      style = { rhombus: '\u0001', html: 1, ...side, labelBackgroundColor: 'none', ...colorStyle };
      geo = { x: a.x + (box.w - PSEUDO.choice) / 2, y: a.y + (box.h - PSEUDO.choice) / 2, w: PSEUDO.choice, h: PSEUDO.choice };
    } else {
      style = { ...shapeStyle(n.shape), ...(n.shape === 'text' ? { fontColor: opaque(c.text) } : colorStyle) };
      if (iconData && (n.shape === 'rounded' || n.shape === 'rect' || n.shape === 'stadium')) {
        const svg = iconSvgDocument(iconData, c.stroke === c.theme.nodeStroke ? c.theme.text : c.stroke);
        style = { ...style, shape: 'label', image: 'data:image/svg+xml,' + base64Encode(svg), imageWidth: 20, imageHeight: 20, imageAlign: 'left', imageVerticalAlign: 'middle', spacingLeft: 22 };
      }
    }
    style.fontSize = 13;
    if (n.shape !== 'icon' && n.shape !== 'text') style.strokeWidth = 1.25;
    if (n.icon) style.fdIcon = n.icon;
    style.fdShape = n.shape; // exact round trip through draw.io (it keeps unknown style keys)
    // An activity diagram's markers in the default ink: re-imported without a fill (the ink isn't a color the author chose).
    if (diagram.kind === 'activity' && (n.shape === 'start' || n.shape === 'final' || n.shape === 'bar') && !c.colored && !c.filled) style.fdInk = 1;
    if (n.width) style.fdWidth = n.width;
    if (n.height) style.fdHeight = n.height;
    cellBox.set(id, geo);
    const shown = n.shape === 'history' ? 'H' : n.shape === 'deep-history' ? 'H*' : n.shape === 'choice' && n.label === n.id ? '' : n.label;
    // A state's activity lines (entry / exit / do) go under its name, below a rule, as the SVG draws them.
    const activities = n.rows?.length ? `<hr size="1"><div style="text-align: left; font-size: 11px;">${n.rows.map((r) => escapeHtml(r.name)).join('<br>')}</div>` : '';
    const value = escapeXml(escapeHtml(shown).replace(/\n/g, '<br>') + activities);
    const geomXml = `<mxGeometry x="${fmt(geo.x - p.x)}" y="${fmt(geo.y - p.y)}" width="${fmt(geo.w)}" height="${fmt(geo.h)}" as="geometry"/>`;
    const st = styleString(style);
    if (n.note || n.link) {
      const extra = (n.note ? ` tooltip="${escapeXml(n.note)}"` : '') + (n.link ? ` link="${escapeXml(n.link)}"` : '');
      cells.push(`<UserObject label="${value}"${extra} id="${escapeXml(id)}"><mxCell style="${st}" vertex="1" parent="${escapeXml(parent ?? '1')}">${geomXml}</mxCell></UserObject>`);
    } else cells.push(`<mxCell id="${escapeXml(id)}" value="${value}" style="${st}" vertex="1" parent="${escapeXml(parent ?? '1')}">${geomXml}</mxCell>`);
  };
  const nodeCells = () => {
    for (const n of diagram.nodes) {
      const box = layout.nodes[n.id];
      if (box) nodeCell(n, box, n.id);
    }
  };

  // A sequence diagram (any layout with extras): its lifelines, bars, frames, messages, notes, then the heads.
  if (layout.extras) {
    cells.push(...sequenceCells(diagram, layout, bg, abs));
    nodeCells();
    for (const c of layout.extras.copies ?? []) {
      const n = diagram.nodes.find((m) => m.id === c.owner);
      if (n) nodeCell(n, c.box, c.id);
    }
    return mxfile(cells, b, titleH, opts.name ?? diagram.title ?? 'Page-1', bg.background);
  }
  nodeCells();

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
    const topic = diagram.kind === 'mindmap' ? diagram.nodes.find((x) => x.id === e.to) : undefined;
    const color = topic ? branchColors(topicColorName(diagram, topic), bg).line : edgeColor(e, bg);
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
      endSize: e.thickness >= 2.5 ? 7 : 5,
      startSize: e.thickness >= 2.5 ? 7 : 5,
      fontSize: 11,
      fontColor: opaque(bg.edgeLabelText),
      // Labels as pills: a background and a hairline border, as Diagrammar draws them.
      labelBackgroundColor: opaque(bg.edgeLabelBg),
      labelBorderColor: opaque(bg.edgeLabelBorder),
      spacing: 3,
    };
    if (e.style === 'dashed') {
      style.dashed = 1;
      style.dashPattern = '6 4';
    }
    if (e.style === 'dotted') {
      style.dashed = 1;
      style.dashPattern = '1 3';
    }
    // UML heads read at draw.io's usual size for them; the relationship itself survives the round trip.
    if (['triangle', 'hollow-diamond', 'diamond'].includes(e.arrowEnd) && e.rel) style.endSize = 12;
    if (['triangle', 'hollow-diamond', 'diamond'].includes(e.arrowStart) && e.rel) style.startSize = 14;
    if (e.rel) style.fdRel = e.rel;
    // Crow's feet need more room than draw.io's 5 px heads to read.
    if (DRAWIO_ARROW[e.arrowEnd][0].startsWith('ER')) style.endSize = 10;
    if (DRAWIO_ARROW[e.arrowStart][0].startsWith('ER')) style.startSize = 10;
    // An end at a table's row attaches to the row's cell, so it stays on the row when the table moves in draw.io.
    const fromRow = e.fromRow !== undefined ? rowCells.get(`${e.from}\u0000${e.fromRow}`) : undefined;
    const toRow = e.toRow !== undefined ? rowCells.get(`${e.to}\u0000${e.toRow}`) : undefined;
    if (topic) {
      // A mind map's connectors: curves in their branch's color, thinner further out.
      delete style.edgeStyle;
      style.curved = 1;
      style.strokeWidth = branchWidth(topic.topic?.depth ?? 1);
    }
    const pts = route?.points ?? [];
    if (pts.length >= 2 && (e.from !== e.to || fromRow || toRow)) {
      const anchor = (id: string, pt: Point, kx: string, ky: string, rowBox?: Box) => {
        const n = diagram.nodes.find((x) => x.id === id);
        // icons and people are drawn smaller than their box; draw.io rotates a queue's (direction=south) constraints
        if (n && (n.shape === 'icon' || n.shape === 'person' || n.shape === 'queue' || n.c4?.type === 'person' || n.c4?.type.endsWith('-queue'))) return;
        const raw = rowBox ?? layout.nodes[id] ?? layout.groups[id];
        if (!raw) return;
        style[kx] = frac((pt.x - raw.x) / raw.w);
        style[ky] = frac((pt.y - raw.y) / raw.h);
        style[kx.replace('X', 'Dx')] = 0;
        style[ky.replace('Y', 'Dy')] = 0;
      };
      anchor(e.from, pts[0], 'exitX', 'exitY', fromRow?.box);
      anchor(e.to, pts[pts.length - 1], 'entryX', 'entryY', toRow?.box);
    }
    // A curve passes through a few of its sampled points (draw.io draws a spline through them).
    const inner = pts.length > 2 && (e.from !== e.to || fromRow || toRow) ? pts.slice(1, -1) : [];
    const bends = (topic ? inner.filter((_, i) => i % 3 === 1) : inner).map(abs);
    const points = bends.length ? `<Array as="points">${bends.map((q) => `<mxPoint x="${fmt(q.x - p.x)}" y="${fmt(q.y - p.y)}"/>`).join('')}</Array>` : '';
    const text = edgeLabelText(e);
    const value = text ? escapeXml(escapeHtml(text).replace(/\n/g, '<br>')) : '';
    cells.push(
      `<mxCell id="${escapeXml(e.id)}" value="${value}" style="${styleString(style)}" edge="1" parent="${escapeXml(container ?? '1')}" source="${escapeXml(fromRow?.id ?? e.from)}" target="${escapeXml(toRow?.id ?? e.to)}"><mxGeometry relative="1" as="geometry">${points}</mxGeometry></mxCell>`,
    );
    // Multiplicities and role names: draw.io's edge labels at the source (x=-1) and target (x=1) ends.
    for (const [end, text, x] of [['from', e.fromLabel, -1], ['to', e.toLabel, 1]] as const) {
      if (!text) continue;
      const st = styleString({ edgeLabel: '\u0001', resizable: 0, html: 1, align: x < 0 ? 'left' : 'right', verticalAlign: 'bottom', fontSize: 11, fontColor: opaque(bg.edgeLabelText), labelBackgroundColor: 'none', fdEnd: end });
      cells.push(
        `<mxCell id="${escapeXml(`${e.id}~${end}`)}" value="${escapeXml(escapeHtml(text))}" style="${st}" connectable="0" vertex="1" parent="${escapeXml(e.id)}"><mxGeometry x="${x}" relative="1" as="geometry"><mxPoint x="${x < 0 ? 8 : -8}" y="-4" as="offset"/></mxGeometry></mxCell>`,
      );
    }
  }

  return mxfile(cells, b, titleH, opts.name ?? diagram.title ?? 'Page-1', bg.background);
}

/** The draw.io file around a page's cells. */
function mxfile(cells: string[], b: Box, titleH: number, name: string, pageBackground: string): string {
  const pageW = Math.ceil(b.w + 40);
  const pageH = Math.ceil(b.h + 40 + titleH);
  const background = pageBackground !== '#ffffff' ? ` background="${pageBackground}"` : '';
  return (
    `<mxfile host="Diagrammar" agent="Diagrammar" version="24.0.0" type="device">\n` +
    `  <diagram id="diagrammar" name="${escapeXml(name)}">\n` +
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

/** Key column colors (as Diagrammar's badges): PK amber, FK blue, UK violet. */
const KEY_INK: Record<string, { light: string; dark: string }> = { PK: { light: '#8a5300', dark: '#f5c451' }, FK: { light: '#1f4fb4', dark: '#93b4f8' }, UK: { light: '#5b33b6', dark: '#c2b0f7' } };
const KEY_SIZE = 10;
const TYPE_SIZE = 11;

/**
 * A table as draw.io's own ER table (its "Entity Relation" palette's shape=table): a header with the name, one
 * shape=tableRow cell per row (edges attach to these), each with partialRectangle cells for the key (PK, FK, UK),
 * the name (bold for a primary key, the note under it) and the type. Same box as the layout's; rows at the same y.
 */
function drawioTable(n: DiagramNode, box: Box, parent: string, theme: string, taken: Set<string>, onRow: (row: string, id: string, y: number, h: number) => void): string[] {
  const geo = tableGeometry(n);
  const c = nodeColors(n, theme);
  const t = c.theme;
  const headerFill = c.colored || n.fill ? c.fill : t.tileFill;
  const bodyFill = n.fill ? c.fill : t.nodeFill;
  const keyText = geo.rows.map((g) => rowBadges(g.row).join(', '));
  const keyW = keyText.some(Boolean) ? Math.ceil(Math.max(...keyText.map((k) => textWidth(k, KEY_SIZE, true))) + TABLE_PAD_X + 6) : 0;
  const typeW = geo.rows.some((g) => g.type) ? Math.ceil(Math.max(...geo.rows.map((g) => monoWidth(g.type, TYPE_SIZE))) + TABLE_PAD_X + 8) : 0;
  const nameW = Math.max(20, box.w - keyW - typeW);
  const cellId = (raw: string) => {
    let id = raw;
    for (let k = 2; taken.has(id); k++) id = `${raw}#${k}`;
    taken.add(id);
    return id;
  };
  const style = styleString({
    shape: 'table',
    startSize: TABLE_HEADER,
    container: 1,
    collapsible: 0,
    childLayout: 'tableLayout',
    fixedRows: 1,
    rowLines: 0,
    columnLines: 0,
    fontStyle: 1,
    align: 'left',
    spacingLeft: TABLE_PAD_X - 2,
    resizeLast: 1,
    html: 1,
    whiteSpace: 'wrap',
    rounded: 1,
    arcSize: 6,
    absoluteArcSize: 1,
    fillColor: opaque(headerFill),
    swimlaneFillColor: opaque(bodyFill),
    strokeColor: opaque(c.stroke),
    fontColor: opaque(c.text),
    fontSize: 13,
    strokeWidth: 1.25,
    fdShape: 'table',
    fdIcon: n.icon,
    fdWidth: n.width,
    fdHeight: n.height,
  });
  const value = escapeXml(escapeHtml(n.label));
  const geomXml = `<mxGeometry x="${fmt(box.x)}" y="${fmt(box.y)}" width="${fmt(box.w)}" height="${fmt(box.h)}" as="geometry"/>`;
  const out: string[] = [];
  if (n.note || n.link) {
    const extra = (n.note ? ` tooltip="${escapeXml(n.note)}"` : '') + (n.link ? ` link="${escapeXml(n.link)}"` : '');
    out.push(`<UserObject label="${value}"${extra} id="${escapeXml(n.id)}"><mxCell style="${style}" vertex="1" parent="${escapeXml(parent)}">${geomXml}</mxCell></UserObject>`);
  } else out.push(`<mxCell id="${escapeXml(n.id)}" value="${value}" style="${style}" vertex="1" parent="${escapeXml(parent)}">${geomXml}</mxCell>`);
  const part = { shape: 'partialRectangle', connectable: 0, fillColor: 'none', top: 0, left: 0, bottom: 0, right: 0, overflow: 'hidden', whiteSpace: 'wrap', html: 1 };
  geo.rows.forEach((g, i) => {
    const r = g.row;
    // The last row takes the table's bottom padding, so the rows fill the body as tableLayout expects.
    const h = i === geo.rows.length - 1 ? box.h - g.y : g.h;
    const rowId = cellId(`${n.id}.${r.name}`);
    onRow(r.name, rowId, g.y, h);
    const noted = g.noteLines.length > 0;
    const v = { verticalAlign: noted ? 'top' : 'middle', spacingTop: noted ? Math.round((ROW_HEIGHT - 16) / 2) : undefined };
    out.push(
      `<mxCell id="${escapeXml(rowId)}" value="" style="${styleString({ shape: 'tableRow', horizontal: 0, startSize: 0, swimlaneHead: 0, swimlaneBody: 0, fillColor: 'none', collapsible: 0, dropTarget: 0, points: '[[0,0.5],[1,0.5]]', portConstraint: 'eastwest', top: 0, left: 0, right: 0, bottom: 0, fdRow: 1 })}" vertex="1" parent="${escapeXml(n.id)}"><mxGeometry y="${fmt(g.y)}" width="${fmt(box.w)}" height="${fmt(h)}" as="geometry"/></mxCell>`,
    );
    const cell = (suffix: string, html: string, x: number, w: number, st: Record<string, string | number | undefined>) =>
      out.push(
        `<mxCell id="${escapeXml(cellId(`${rowId}#${suffix}`))}" value="${escapeXml(html)}" style="${styleString({ ...part, ...st })}" vertex="1" parent="${escapeXml(rowId)}"><mxGeometry x="${fmt(x)}" width="${fmt(w)}" height="${fmt(h)}" as="geometry"><mxRectangle width="${fmt(w)}" height="${fmt(h)}" as="alternateBounds"/></mxGeometry></mxCell>`,
      );
    if (keyW) {
      const first = rowBadges(r)[0];
      cell('key', escapeHtml(keyText[i]), 0, keyW, { ...v, align: 'center', fontSize: KEY_SIZE, fontStyle: 1, fontColor: first ? (t.dark ? KEY_INK[first].dark : KEY_INK[first].light) : undefined, fdKey: 1 });
    }
    const note = noted ? `<br><font style="font-size: 11px;" color="${opaque(t.mutedText)}">${escapeHtml(r.note!).replace(/\n/g, '<br>')}</font>` : '';
    cell('name', escapeHtml(r.name) + note, keyW, nameW, { ...v, align: 'left', spacingLeft: keyW ? 2 : TABLE_PAD_X - 2, fontSize: 12, fontStyle: r.pk ? 1 : 0, fontColor: opaque(c.text), fdName: 1 });
    if (typeW)
      cell('type', escapeHtml(g.type), keyW + nameW, box.w - keyW - nameW, { ...v, align: 'right', spacingRight: TABLE_PAD_X - 2, fontSize: TYPE_SIZE, fontFamily: 'monospace', fontColor: opaque(t.mutedText), fdType: 1 });
  });
  return out;
}

/**
 * A UML class as draw.io's own (its UML palette's "Class"): a swimlane whose title is the «stereotype» and name, a
 * stackLayout of one text cell per member (static underlined, abstract in italics), and a line cell between the
 * fields and the methods. Same box as the layout's, members at the same y. `fdShape=class` and `fdMember` keep the
 * round trip exact; draw.io's own UML classes import as classes too.
 */
function drawioClass(n: DiagramNode, box: Box, parent: string, theme: string, taken: Set<string>): string[] {
  const geo = classGeometry(n);
  const c = nodeColors(n, theme);
  const t = c.theme;
  const cellId = (raw: string) => {
    let id = raw;
    for (let k = 2; taken.has(id); k++) id = `${raw}#${k}`;
    taken.add(id);
    return id;
  };
  const abstract = n.stereotype === 'abstract';
  const name = abstract ? `<i>${escapeHtml(n.label)}</i>` : escapeHtml(n.label);
  const label = geo.stereotype ? `<span style="font-weight: normal; font-size: 11px;">«${escapeHtml(geo.stereotype)}»</span><br>${name}` : name;
  const style = styleString({
    swimlane: '\u0001',
    fontStyle: 1,
    align: 'center',
    verticalAlign: 'middle',
    childLayout: 'stackLayout',
    horizontal: 1,
    startSize: geo.header,
    horizontalStack: 0,
    resizeParent: 1,
    resizeParentMax: 0,
    resizeLast: 0,
    collapsible: 0,
    marginBottom: 0,
    html: 1,
    whiteSpace: 'wrap',
    rounded: 1,
    arcSize: 4,
    absoluteArcSize: 1,
    fillColor: opaque(c.colored || n.fill ? c.fill : t.tileFill),
    swimlaneFillColor: opaque(n.fill ? c.fill : t.nodeFill),
    strokeColor: opaque(c.stroke),
    fontColor: opaque(c.text),
    fontSize: 13,
    strokeWidth: 1.25,
    fdShape: 'class',
    fdStereotype: n.stereotype,
    fdIcon: n.icon,
    fdWidth: n.width,
    fdHeight: n.height,
  });
  const geomXml = `<mxGeometry x="${fmt(box.x)}" y="${fmt(box.y)}" width="${fmt(box.w)}" height="${fmt(box.h)}" as="geometry"/>`;
  const out: string[] = [];
  const value = escapeXml(label);
  if (n.note || n.link) {
    const extra = (n.note ? ` tooltip="${escapeXml(n.note)}"` : '') + (n.link ? ` link="${escapeXml(n.link)}"` : '');
    out.push(`<UserObject label="${value}"${extra} id="${escapeXml(n.id)}"><mxCell style="${style}" vertex="1" parent="${escapeXml(parent)}">${geomXml}</mxCell></UserObject>`);
  } else out.push(`<mxCell id="${escapeXml(n.id)}" value="${value}" style="${style}" vertex="1" parent="${escapeXml(parent)}">${geomXml}</mxCell>`);
  // Members fill their compartment edge to edge (stackLayout stacks cells with no gaps): the compartment's padding
  // goes to its first and last member. A line cell, 8 tall, sits on the divider between fields and methods.
  const LINE = 8;
  const sectionOf = (y: number) => {
    let k = 0;
    while (k + 1 < geo.dividers.length && y >= geo.dividers[k + 1]) k++;
    return k;
  };
  const top = (k: number) => (k === 0 ? geo.dividers[0] : geo.dividers[k] + LINE / 2);
  const bottom = (k: number) => (k + 1 < geo.dividers.length ? geo.dividers[k + 1] - LINE / 2 : box.h);
  geo.members.forEach((m, i) => {
    const k = sectionOf(m.y);
    const first = i === 0 || sectionOf(geo.members[i - 1].y) !== k;
    const last = i === geo.members.length - 1 || sectionOf(geo.members[i + 1].y) !== k;
    if (first && k > 0)
      out.push(
        `<mxCell id="${escapeXml(cellId(`${n.id}~line${k}`))}" value="" style="${styleString({ line: '\u0001', strokeWidth: 1, fillColor: 'none', align: 'left', verticalAlign: 'middle', spacingTop: -1, spacingLeft: 3, spacingRight: 3, rotatable: 0, labelPosition: 'right', points: '[]', portConstraint: 'eastwest', strokeColor: opaque(c.stroke) })}" vertex="1" parent="${escapeXml(n.id)}"><mxGeometry y="${fmt(geo.dividers[k] - LINE / 2)}" width="${fmt(box.w)}" height="${LINE}" as="geometry"/></mxCell>`,
      );
    const y0 = first ? top(k) : m.y;
    const y1 = last ? bottom(k) : m.y + m.h;
    const txt = memberText(m.row);
    const text = `${m.row.visibility ? m.row.visibility + ' ' : ''}${txt.name}${txt.rest}`;
    const note = m.row.note ? `<br><font style="font-size: 11px;" color="${opaque(t.mutedText)}">${escapeHtml(m.row.note).replace(/\n/g, '<br>')}</font>` : '';
    out.push(
      `<mxCell id="${escapeXml(cellId(`${n.id}.${m.row.name}`))}" value="${escapeXml(escapeHtml(text) + note)}" style="${styleString({
        text: '\u0001',
        strokeColor: 'none',
        fillColor: 'none',
        align: 'left',
        verticalAlign: 'top',
        spacingLeft: 8,
        spacingRight: 4,
        spacingTop: Math.max(0, Math.round(m.y - y0)),
        overflow: 'hidden',
        rotatable: 0,
        points: '[[0,0.5],[1,0.5]]',
        portConstraint: 'eastwest',
        whiteSpace: 'wrap',
        html: 1,
        fontSize: MEMBER_SIZE,
        fontColor: opaque(c.text),
        fontStyle: (m.row.static ? 4 : 0) + (m.row.abstract ? 2 : 0) || undefined,
        fdMember: 1,
      })}" vertex="1" parent="${escapeXml(n.id)}"><mxGeometry y="${fmt(y0)}" width="${fmt(box.w)}" height="${fmt(y1 - y0)}" as="geometry"/></mxCell>`,
    );
  });
  return out;
}

/** The point halfway along a polyline, where draw.io puts an edge's label before its offset. */
function halfway(pts: Point[]): Point {
  const seg = pts.slice(1).map((q, i) => Math.hypot(q.x - pts[i].x, q.y - pts[i].y));
  let half = seg.reduce((a, l) => a + l, 0) / 2;
  for (let i = 0; i < seg.length; i++) {
    if (half <= seg[i]) {
      const k = seg[i] ? half / seg[i] : 0;
      return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * k, y: pts[i].y + (pts[i + 1].y - pts[i].y) * k };
    }
    half -= seg[i];
  }
  return pts[0];
}

/**
 * The cells of a layout's extras (a sequence diagram), in the SVG renderer's order: lifelines, activation bars,
 * frames, messages with their number badges, notes. Everything is absolute (parent 1). Messages are free edges
 * along their route (source and target points, not attached to the participants, which would route them head to
 * head), their text above the arrow where the layout's label box is. Frames are draw.io's UML fragment shape
 * (umlFrame) with the operator in its tab. Extra cells get ids the language can't write (`api~life`).
 */
function sequenceCells(d: Diagram, layout: Layout, t: Theme, abs: (p: Point) => Point): string[] {
  const x: LayoutExtras = layout.extras ?? {};
  const out: string[] = [];
  const flag = '\u0001';
  const vertex = (id: string, value: string, style: Record<string, string | number | undefined>, box: Box) => {
    const a = abs(box);
    out.push(
      `<mxCell id="${escapeXml(id)}" value="${value}" style="${styleString(style)}" vertex="1" parent="1"><mxGeometry x="${fmt(a.x)}" y="${fmt(a.y)}" width="${fmt(box.w)}" height="${fmt(box.h)}" as="geometry"/></mxCell>`,
    );
  };
  const line = (id: string, value: string, style: Record<string, string | number | undefined>, pts: Point[], more = '') => {
    const q = pts.map(abs);
    const [s, e] = [q[0], q[q.length - 1]];
    const bends = q.slice(1, -1);
    const points = bends.length ? `<Array as="points">${bends.map((p) => `<mxPoint x="${fmt(p.x)}" y="${fmt(p.y)}"/>`).join('')}</Array>` : '';
    out.push(
      `<mxCell id="${escapeXml(id)}" value="${value}" style="${styleString(style)}" edge="1" parent="1"><mxGeometry relative="1" as="geometry"><mxPoint x="${fmt(s.x)}" y="${fmt(s.y)}" as="sourcePoint"/><mxPoint x="${fmt(e.x)}" y="${fmt(e.y)}" as="targetPoint"/>${points}${more}</mxGeometry></mxCell>`,
    );
  };
  /** One line of free text, left-aligned at `at` (its left end, vertically centred). */
  const text = (id: string, s: string, at: Point, size: number, color: string) =>
    vertex(
      id,
      escapeXml(escapeHtml(s)),
      { text: flag, html: 1, align: 'left', verticalAlign: 'middle', spacing: 0, fontSize: size, fontColor: opaque(color), strokeColor: 'none', fillColor: 'none' },
      { x: at.x, y: at.y - 8, w: Math.ceil(textWidth(s, size) + 6), h: 16 },
    );

  const guide = guideColor(t);
  for (const l of x.lines ?? []) {
    if (l.points.length < 2) continue;
    line(`${l.owner}~life`, '', { endArrow: 'none', html: 1, strokeColor: guide, strokeWidth: 1.25, dashed: l.dashed ? 1 : undefined, dashPattern: l.dashed ? '5 4' : undefined }, l.points);
    if (l.end === 'cross') {
      const e = l.points[l.points.length - 1];
      vertex(`${l.owner}~destroy`, '', { shape: 'umlDestroy', html: 1, strokeColor: opaque(t.edge), strokeWidth: 2 }, { x: e.x - 7, y: e.y - 7, w: 14, h: 14 });
    }
  }

  for (const b of x.bars ?? []) {
    const pal = paletteColor(d.nodes.find((n) => n.id === b.owner)?.color, t.dark);
    vertex(`${b.owner}~${b.id}`, '', { rounded: 0, html: 1, fillColor: opaque(pal?.fill ?? (t.dark ? '#2a2728' : t.groupFill)), strokeColor: opaque(pal?.stroke ?? t.edge), strokeWidth: 1 }, b.box);
  }

  for (const f of x.frames ?? []) {
    const stroke = opaque(f.color ? lineColor(f.color, t.edge, t) : guide === '#000000' ? '#000000' : t.edge);
    const tabFill = opaque(f.color ? (paletteColor(f.color, t.dark)?.fill ?? t.groupFill) : t.dark ? '#262324' : t.groupFill);
    vertex(
      `${f.id}~frame`,
      escapeXml(escapeHtml(f.op)),
      {
        shape: 'umlFrame',
        whiteSpace: 'wrap',
        html: 1,
        pointerEvents: 0,
        width: r1(f.tab.w),
        height: r1(f.tab.h),
        fillColor: tabFill,
        swimlaneFillColor: 'none',
        strokeColor: stroke,
        strokeWidth: 1.25,
        fontSize: FRAME_OP_SIZE,
        fontStyle: 1,
        fontColor: opaque(t.text),
      },
      f.box,
    );
    if (f.label) text(`${f.id}~guard`, `[${f.label}]`, { x: f.tab.x + f.tab.w + 8, y: f.tab.y + f.tab.h / 2 }, FRAME_LABEL_SIZE, t.mutedText);
    f.dividers.forEach((dv, i) => {
      const y = dv.y;
      line(`${f.id}~else${i + 1}`, '', { endArrow: 'none', html: 1, strokeColor: stroke, strokeWidth: 1.25, dashed: 1, dashPattern: '6 4' }, [
        { x: f.box.x, y },
        { x: f.box.x + f.box.w, y },
      ]);
      if (dv.label) text(`${f.id}~else${i + 1}~guard`, `[${dv.label}]`, { x: f.box.x + 10, y: y + 12 }, FRAME_LABEL_SIZE, t.mutedText);
    });
  }

  const badges = new Map((x.badges ?? []).map((b) => [b.owner, b]));
  for (const e of d.edges) {
    const route = layout.edges[e.id];
    if (!route || route.points.length < 2) continue;
    const color = opaque(edgeColor(e, t));
    const [endArrow, endFill] = DRAWIO_ARROW[e.arrowEnd];
    const [startArrow, startFill] = DRAWIO_ARROW[e.arrowStart];
    const self = route.points.length > 2;
    const style: Record<string, string | number | undefined> = {
      html: 1,
      rounded: 0,
      endArrow,
      endFill,
      startArrow,
      startFill,
      strokeColor: color,
      strokeWidth: e.thickness,
      endSize: e.thickness >= 2.5 ? 7 : 5,
      startSize: e.thickness >= 2.5 ? 7 : 5,
      fontSize: MSG_SIZE,
      fontColor: opaque(t.text),
      labelBackgroundColor: 'none',
      // The label is placed by its offset: centred over the arrow, or starting beside a self message's loop.
      align: self ? 'left' : 'center',
      verticalAlign: 'middle',
      spacing: 0,
    };
    if (e.style === 'dashed') {
      style.dashed = 1;
      style.dashPattern = '6 4';
    }
    if (e.style === 'dotted') {
      style.dashed = 1;
      style.dashPattern = '1 3';
    }
    let value = '';
    let offset = '';
    if (e.label) {
      const lb = route.label;
      const lines = lb ? messageLines(e.label, lb.w + 0.5) : [e.label];
      value = escapeXml(lines.map((l) => escapeHtml(l)).join('<br>'));
      if (lb) {
        const at = { x: self ? lb.x : lb.x + lb.w / 2, y: lb.y + lb.h / 2 };
        const mid = halfway(route.points);
        offset = `<mxPoint x="${fmt(at.x - mid.x)}" y="${fmt(at.y - mid.y)}" as="offset"/>`;
      }
    }
    line(e.id, value, style, route.points, offset);
    const badge = badges.get(e.id);
    if (badge)
      vertex(
        `${e.id}~number`,
        escapeXml(escapeHtml(badge.text)),
        { ellipse: flag, html: 1, aspect: 'fixed', whiteSpace: 'wrap', spacing: 0, fillColor: t.name === 'mono' ? '#000000' : color, strokeColor: 'none', fontColor: opaque(t.background), fontSize: badge.text.length > 2 ? 8 : 9.5, fontStyle: 1 },
        { x: badge.at.x - BADGE_R, y: badge.at.y - BADGE_R, w: 2 * BADGE_R, h: 2 * BADGE_R },
      );
  }

  for (const n of x.notes ?? []) {
    const pal = paletteColor(n.color, t.dark);
    vertex(
      `${n.id}~note`,
      escapeXml(n.lines.map((l) => escapeHtml(l)).join('<br>')),
      {
        shape: 'note',
        size: r1(Math.min(8, n.box.h / 3)),
        whiteSpace: 'wrap',
        html: 1,
        backgroundOutline: 1,
        spacing: 2,
        fillColor: opaque(pal?.fill ?? t.noteFill),
        strokeColor: opaque(pal?.stroke ?? t.noteStroke),
        fontColor: opaque(pal?.label ?? t.noteText),
        fontSize: NOTE_SIZE,
        strokeWidth: 1.25,
      },
      n.box,
    );
  }
  return out;
}

/** A C4 element as draw.io draws C4 shapes: a filled box (a cylinder, a person) with a bold name, type line and description. */
function c4Cell(n: DiagramNode, t: ReturnType<typeof nodeColors>['theme']): { style: Record<string, string | number | undefined>; value: string } {
  const el = n.c4!;
  const c = c4Colors(n, el, t);
  const g = c4Geometry(n, el);
  const body = c4Body(el.type);
  const shape: Record<string, string | number> =
    body === 'person'
      ? { shape: 'mxgraph.c4.person2', points: '[[0.5,0,0],[1,0.5,0],[1,0.75,0],[0.75,1,0],[0.5,1,0],[0.25,1,0],[0,0.75,0],[0,0.5,0]]' }
      : body === 'db'
        ? { shape: 'cylinder3', size: 12, boundedLbl: 1, backgroundOutline: 1 }
        : body === 'queue'
          ? { shape: 'cylinder3', direction: 'south', size: 12, boundedLbl: 1, backgroundOutline: 1 }
          : { rounded: 1, arcSize: 10 };
  const lines = [
    `<b><font style="font-size: 14px">${g.name.map(escapeHtml).join('<br>')}</font></b>`,
    `<div><font style="font-size: 11px">${escapeHtml(c4TypeLine(el))}</font></div>`,
    ...(el.description ? [`<div><br></div><div><font style="font-size: 11px">${escapeHtml(el.description)}</font></div>`] : []),
  ];
  return {
    style: { ...shape, whiteSpace: 'wrap', html: 1, align: 'center', fillColor: opaque(c.fill), strokeColor: opaque(c.stroke), fontColor: opaque(c.text), fontSize: 13, strokeWidth: 1.25, labelBackgroundColor: 'none', fdC4: el.type + (el.external ? '-ext' : '') },
    value: lines.join(''),
  };
}

/** A mind map topic: the central topic and branches as filled rounded boxes, subtopics as text on an underline. */
function topicCell(d: Diagram, n: DiagramNode, t: ReturnType<typeof nodeColors>['theme']): { style: Record<string, string | number | undefined>; value: string } {
  const g = topicGeometry(n);
  const bc = branchColors(topicColorName(d, n), t);
  const value = escapeHtml(n.label).replace(/\n/g, '<br>');
  const font = { fontSize: g.fontSize, fontStyle: g.weight >= 600 ? 1 : 0, whiteSpace: 'wrap', html: 1 };
  if (g.style === 'leaf')
    return { style: { ...font, shape: 'partialRectangle', top: 0, left: 0, right: 0, bottom: 1, fillColor: 'none', strokeColor: opaque(bc.line), strokeWidth: branchWidth(n.topic?.depth ?? 2), fontColor: opaque(t.text), verticalAlign: 'middle' }, value };
  const c = g.style === 'root' ? rootColors(n, t) : { fill: bc.fill, stroke: bc.line, text: t.text, strokeWidth: 1.5 };
  return { style: { ...font, rounded: 1, arcSize: g.style === 'root' ? 50 : 25, fillColor: opaque(c.fill), strokeColor: c.strokeWidth ? opaque(c.stroke) : 'none', strokeWidth: c.strokeWidth || 1, fontColor: opaque(c.text) }, value };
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
  /** Attributes of the UserObject/object wrapping the cell (placeholder values). */
  vars?: Record<string, string>;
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
  const ds = new DS('deflate-raw') as {
    writable: { getWriter(): { write(chunk: Uint8Array): Promise<void>; close(): Promise<void> } };
    readable: { getReader(): { read(): Promise<{ done: true; value?: undefined } | { done: false; value: Uint8Array }>; cancel(reason?: unknown): Promise<void> } };
  };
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

/** Import a draw.io / diagrams.net file into Diagrammar source. Async because compressed pages need DecompressionStream. */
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
    let vars: Record<string, string> | undefined;
    if (el.name === 'UserObject' || el.name === 'object') {
      cellEl = el.children.find((c) => c.name === 'mxCell') ?? el;
      label = el.attrs.label ?? '';
      vars = el.attrs;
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
      vars,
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

  // placeholders="1": "%c4Name%" in a label is the c4Name attribute of the cell's object, or of an ancestor's
  // (C4 shapes, network templates with "%subnet%.1").
  for (const c of cells) {
    if (c.vars?.placeholders !== '1') continue;
    c.value = c.value.replace(/%([A-Za-z_][\w.-]*)%/g, (m, k: string) => {
      if (k === 'label' || k === 'placeholders') return m;
      for (let p: Cell | undefined = c, n = 0; p && n < 100; p = byId.get(p.parent), n++) if (p.vars && k in p.vars) return escapeHtml(p.vars[k]);
      return m;
    });
  }
  const isLayer = (c: Cell | undefined) => !!c && !c.vertex && !c.edge && (!c.parent || !byId.get(c.parent)?.vertex);
  const text = (c: Cell) => (c.style.html === '1' || /<[a-z][^>]*>|&[a-z#0-9]+;/i.test(c.value) ? htmlToText(c.value) : c.value).trim();

  // Tables: draw.io's ER table (shape=table, a shape=tableRow child per row, cells in each row), ours included.
  // Each becomes one table node; its row and cell children aren't shapes of their own.
  const tables = new Map<string, Omit<TableRow, 'line'>[]>();
  /** Row (and row cell) id → [table cell id, row name]. */
  const inTable = new Map<string, [string, string | undefined]>();
  {
    const kids = new Map<string, Cell[]>();
    for (const c of cells) if (c.vertex) kids.set(c.parent, [...(kids.get(c.parent) ?? []), c]);
    const isTable = (c: Cell) => c.vertex && (c.style.fdShape === 'table' || (c.style.shape ?? c.base) === 'table');
    for (const t of cells) {
      if (!isTable(t) || inTable.has(t.id)) continue;
      const rows: Omit<TableRow, 'line'>[] = [];
      const rowCells = (kids.get(t.id) ?? []).filter((c) => (c.style.shape ?? c.base) === 'tableRow').sort((a, c) => finite(a.geo?.y) - finite(c.geo?.y));
      for (const rc of rowCells) {
        const parts = (kids.get(rc.id) ?? []).sort((a, c) => finite(a.geo?.x) - finite(c.geo?.x));
        const row = tableRowOf(parts.map((p) => ({ text: text(p), key: p.style.fdKey === '1' })));
        const name = row && !rows.some((r) => r.name === row.name) ? row.name : undefined;
        if (row && name) rows.push(row);
        for (const c of [rc, ...parts]) inTable.set(c.id, [t.id, name]);
      }
      tables.set(t.id, rows);
    }
  }

  // UML classes: our own (fdShape=class) and draw.io's UML palette's (a stackLayout swimlane of member text cells,
  // with a line between fields and methods). Each becomes a class node; its member cells aren't shapes of their own.
  const classes = new Map<string, { rows: Omit<TableRow, 'line'>[]; stereotype?: string; label: string }>();
  {
    const kids = new Map<string, Cell[]>();
    for (const c of cells) if (c.vertex) kids.set(c.parent, [...(kids.get(c.parent) ?? []), c]);
    for (const k of cells) {
      if (!k.vertex || inTable.has(k.id) || tables.has(k.id)) continue;
      const children = (kids.get(k.id) ?? []).sort((a, c) => finite(a.geo?.y) - finite(c.geo?.y));
      const stack = k.base === 'swimlane' && k.style.childLayout === 'stackLayout';
      const ours = k.style.fdShape === 'class';
      const parts = children.filter((c) => c.base === 'text' || c.style.fdMember === '1');
      const lines = children.filter((c) => c.base === 'line' || c.style.shape === 'line');
      // draw.io's own UML class has a line between its fields and methods, or a «stereotype» title; a List shape
      // (also a stacked swimlane of texts) has neither, and stays a list whatever its items say.
      const stereoTitle = /(^|\n)\s*(«[^»]+»|<<[^>]+>>)\s*(\n|$)/.test(text(k));
      if (!ours && !(stack && parts.length + lines.length === children.length && (lines.length > 0 || stereoTitle))) continue;
      const rows: Omit<TableRow, 'line'>[] = [];
      for (const c of parts) {
        const fs = Number(c.style.fontStyle ?? 0);
        // Ours: the member, then its note on the lines under it. draw.io's: one member per line.
        const ls = text(c).split('\n').map((l) => l.trim()).filter(Boolean);
        const members = c.style.fdMember === '1' ? ls.slice(0, 1) : ls;
        for (const l of members) {
          const res = parseMember(l.replace(/^([+\-#~])\s+/, '$1'), 1);
          if (!res.row) {
            warnings.push(`Skipped member "${l}" of class "${text(k).split('\n').pop()}": ${res.error?.message ?? 'unreadable'}.`);
            continue;
          }
          if (members.length === 1 && fs & 4) res.row.static = true;
          if (members.length === 1 && fs & 2) res.row.abstract = true;
          if (c.style.fdMember === '1' && ls.length > 1) res.row.note = ls.slice(1).join(' ');
          rows.push(res.row);
        }
      }
      for (const c of children) inTable.set(c.id, [k.id, undefined]);
      // The title: «stereotype» on its own line(s), then the name; an italic name is an abstract class.
      const title = text(k).split('\n').map((l) => l.trim()).filter(Boolean);
      let stereotype = k.style.fdStereotype;
      const nameLines = title.filter((l) => {
        const m = /^(?:«(.+)»|<<(.+)>>)$/.exec(l);
        if (m) stereotype ??= (m[1] ?? m[2]).trim();
        return !m;
      });
      if (!stereotype && (/<i>/i.test(k.value) || Number(k.style.fontStyle ?? 0) & 2)) stereotype = 'abstract';
      if (stereotype?.toLowerCase() === 'enumeration') stereotype = 'enum';
      classes.set(k.id, { rows, stereotype, label: nameLines.join(' ') || k.id });
    }
  }

  // Title
  const titleCell = cells.find((c) => c.style.fdTitle === '1');
  if (titleCell) b.title = text(titleCell);
  else if (pageName && !/^Page-\d+$/i.test(pageName)) b.title = pageName;

  // Edge labels (vertices parented to an edge); those at an end (x = -1 or 1, as UML multiplicities are) are the
  // edge's from / to labels.
  const edgeLabels = new Map<string, string[]>();
  const endLabels = new Map<string, { from?: string; to?: string }>();
  for (const c of cells) {
    const p = byId.get(c.parent);
    if (c.vertex && p?.edge) {
      const t = text(c);
      if (!t) continue;
      const end = c.style.fdEnd ?? (c.geo?.relative && c.geo.x <= -0.9 ? 'from' : c.geo?.relative && c.geo.x >= 0.9 ? 'to' : undefined);
      if (end === 'from' || end === 'to') endLabels.set(p.id, { ...endLabels.get(p.id), [end]: t });
      else edgeLabels.set(p.id, [...(edgeLabels.get(p.id) ?? []), t]);
    }
  }

  const vertices = cells.filter((c) => c.vertex && c !== titleCell && !byId.get(c.parent)?.edge && !inTable.has(c.id));
  const childCount = new Map<string, number>();
  for (const v of vertices) childCount.set(v.parent, (childCount.get(v.parent) ?? 0) + 1);
  // Invisible draw.io "group" cells (selection groups) are flattened; containers become groups.
  const invisibleGroup = (c: Cell) => c.base === 'group' && !text(c);
  /** Containers inferred from geometry (see below): cell id → the shape it sits inside. */
  const visualParent = new Map<string, Cell>();
  const parentOf = (c: Cell) => visualParent.get(c.id) ?? byId.get(c.parent);
  const effectiveParent = (c: Cell): Cell | undefined => {
    let p = parentOf(c);
    while (p && p.vertex && invisibleGroup(p)) p = parentOf(p);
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
    // Only a box with something in it is a group: an empty swimlane or AWS group box drawn as a group would
    // be laid out apart from everything (groups have no pinned position); as a node it stays where it was.
    ((childCount.get(c.id) ?? 0) > 0 || c.style.fdGroup === '1');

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

  // Containment drawn but not declared: AWS/Azure diagrams and most hand-drawn ones put the VPC, subnet or
  // "Databases" box behind its members as a sibling, not as their parent. A member is a shape that lies inside
  // an earlier (painted below it), larger, box-like sibling; it goes into the smallest such box.
  if (vertices.length <= 3000) {
    const order = new Map(cells.map((c, i) => [c.id, i]));
    const boxOf = (c: Cell) => {
      const p = absPos(c);
      return { x: p.x, y: p.y, w: c.geo?.w ?? 0, h: c.geo?.h ?? 0 };
    };
    const real = vertices.filter((v) => !invisibleGroup(v) && v.geo && v.geo.w > 0 && v.geo.h > 0 && !v.geo.relative);
    const areas = real.filter(boxLike);
    const scope = new Map(real.map((v) => [v.id, effectiveParent(v)?.id ?? '']));
    const boxes = new Map(real.map((v) => [v.id, boxOf(v)]));
    const inside = (a: Box, o: Box) => a.x >= o.x - 1 && a.y >= o.y - 1 && a.x + a.w <= o.x + o.w + 1 && a.y + a.h <= o.y + o.h + 1;
    const crosses = (a: Box, o: Box) => a.x < o.x + o.w && o.x < a.x + a.w && a.y < o.y + o.h && o.y < a.y + a.h && !inside(a, o) && !inside(o, a);
    // An outline-only box (fillColor=none) can be drawn over its members, and is the weaker claim when boxes
    // cross: rows ("Databases") drawn across columns ("Private subnet 1", "Private subnet 2").
    const weak = (c: Cell) => c.style.fillColor === 'none';
    const found = new Map<string, Cell>();
    for (const v of real) {
      const vb = boxes.get(v.id)!;
      const holders = areas
        .filter((a) => {
          if (a === v || scope.get(a.id) !== scope.get(v.id)) return false;
          if (order.get(a.id)! > order.get(v.id)! && !weak(a)) return false; // painted over v: covers it, doesn't hold it
          const ab = boxes.get(a.id)!;
          return ab.w * ab.h > vb.w * vb.h * 1.2 && inside(vb, ab);
        })
        .sort((a, c) => boxes.get(a.id)!.w * boxes.get(a.id)!.h - boxes.get(c.id)!.w * boxes.get(c.id)!.h);
      const best = holders.find((a) => !weak(a) || !holders.some((o) => !weak(o) && crosses(boxes.get(a.id)!, boxes.get(o.id)!)));
      if (best) found.set(v.id, best);
    }
    for (const [id, a] of found) {
      visualParent.set(id, a);
      childCount.set(a.id, (childCount.get(a.id) ?? 0) + 1);
    }
  }

  // Ids
  const fdId = new Map<string, string>();
  const unknownShapes = new Set<string>();
  const shapes = new Map<string, ShapeInfo>();
  for (const v of vertices) {
    if (invisibleGroup(v)) continue;
    const info: ShapeInfo = isContainer(v) || tables.has(v.id) ? {} : guessShape(v, unknownShapes);
    shapes.set(v.id, info);
    const label = text(v);
    const nice = isValidId(v.id) && !AUTO_ID.test(v.id) && v.id.length <= 40 && !/^\d/.test(v.id);
    const hint = nice ? v.id : label.split('\n')[0] || iconLabel(info.icon) || info.name || info.shape || (isContainer(v) ? 'group' : 'node');
    fdId.set(v.id, b.uniqueId(nice ? v.id : hint.toLowerCase(), isContainer(v) ? 'g' : 'n'));
  }

  // Declare groups (parents first) and nodes.
  const containers = vertices.filter((v) => !invisibleGroup(v) && isContainer(v));
  const depth = new Map(containers.map((g) => [g.id, depthOf(g)]));
  for (const g of [...containers].sort((a, c) => depth.get(a.id)! - depth.get(c.id)!)) {
    const p = effectiveParent(g);
    const attrs = dropDefaultColors(colorAttrs({ fill: seeThrough(g.style.fillColor ?? g.style.swimlaneFillColor, g.style), stroke: g.style.strokeColor }), 'group');
    delete attrs.text;
    // AWS group boxes (VPC, subnets, region, account): their official group icon at the header's left.
    // Boundaries with a kind (VPC, subnets, region, AWS Cloud) are drawn in AWS's style by the kind alone.
    const groupIcon = iconForAwsGroup(g.style.grIcon, g.style.strokeColor);
    const red = /group_security_group/i.test(g.style.grIcon ?? '') && /^#(dd344c|df3312)$/i.test(g.style.strokeColor ?? '');
    const kinded: { kind?: string; icon?: string } = isGroupKind(g.style.fdKind) ? { kind: g.style.fdKind } : red ? { kind: 'security-group' } : groupKindAttrs(groupIcon);
    if (kinded.kind) for (const k of ['fill', 'stroke', 'color']) delete attrs[k];
    Object.assign(attrs, kinded);
    b.group(fdId.get(g.id)!, text(g), attrs, p ? fdId.get(p.id) ?? null : null);
  }
  // Unlabeled boxes with nothing in them and no edges are frames and backdrops that held nothing we kept.
  const attached = new Set(cells.filter((c) => c.edge).flatMap((e) => [e.source, e.target]));
  const blank = (v: Cell) => boxLike(v) && !text(v) && !attached.has(v.id) && !isContainer(v) && !shapes.get(v.id)?.shape && !shapes.get(v.id)?.icon;
  const nodeCells = vertices.filter((v) => !invisibleGroup(v) && !isContainer(v) && !blank(v));
  for (const v of nodeCells) {
    const info = shapes.get(v.id) ?? {};
    const attrs: Attrs = {};
    const cls = classes.get(v.id);
    if (cls) {
      const header = normalizeColor(v.style.fillColor);
      Object.assign(attrs, dropDefaultColors(colorAttrs({ fill: header && !['#f0efef', '#262324', '#ffffff'].includes(header) ? header : undefined, stroke: v.style.strokeColor }), 'node'));
      if (cls.stereotype) {
        const flag = (CLASS_FLAGS as readonly string[]).find((f) => f === cls.stereotype!.toLowerCase());
        if (flag) attrs[flag] = 'true';
        else attrs.stereotype = cls.stereotype;
      }
      if (v.style.fdIcon) attrs.icon = v.style.fdIcon;
      if (v.style.fdWidth) attrs.width = v.style.fdWidth;
      if (v.style.fdHeight) attrs.height = v.style.fdHeight;
      if (v.tooltip) attrs.note = v.tooltip;
      if (v.link && !/^data:/.test(v.link)) attrs.link = v.link;
      const p = effectiveParent(v);
      b.node(fdId.get(v.id)!, cls.label, attrs, p && fdId.has(p.id) ? fdId.get(p.id)! : null).rows = cls.rows;
      continue;
    }
    const rows = tables.get(v.id);
    if (rows) {
      // The header's fill is the table's color; Diagrammar's own plain header gray isn't one.
      const header = normalizeColor(v.style.fillColor);
      Object.assign(attrs, dropDefaultColors(colorAttrs({ fill: header && !['#f0efef', '#262324'].includes(header) ? header : undefined, stroke: v.style.strokeColor }), 'node'));
      if (v.style.fdIcon) attrs.icon = v.style.fdIcon;
      if (v.style.fdWidth) attrs.width = v.style.fdWidth;
      if (v.style.fdHeight) attrs.height = v.style.fdHeight;
      if (v.tooltip) attrs.note = v.tooltip;
      if (v.link && !/^data:/.test(v.link)) attrs.link = v.link;
      const p = effectiveParent(v);
      b.node(fdId.get(v.id)!, text(v), attrs, p && fdId.has(p.id) ? fdId.get(p.id)! : null).rows = rows;
      continue;
    }
    if (info.icon) attrs.icon = info.icon;
    if (info.shape && info.shape !== 'rounded' && !(info.shape === 'icon' && info.icon)) attrs.shape = info.shape;
    if (info.stencil) {
      // A cloud-vendor glyph we have no logo for: its fillColor paints the glyph (often the same as the label
      // color), so a box filled with it is unreadable. Keep the color as the border only.
      const accent = normalizeColor(v.style.fillColor) ?? normalizeColor(v.style.strokeColor);
      if (accent && !info.icon && !/^#(fff|ffffff|000|000000)$/.test(accent)) Object.assign(attrs, colorAttrs({ stroke: accent }));
    } else if (info.shape !== 'text' && info.shape !== 'icon') {
      const colors = dropDefaultColors(colorAttrs({ fill: seeThrough(v.style.fillColor, v.style), stroke: v.style.strokeColor, text: v.style.fontColor }), 'node');
      if (colors.text && colors.text === colors.fill) delete colors.text; // label below the shape in draw.io
      // Diagrammar draws a person's or an icon's label below it, on the background: drop light text colors
      // that were meant to sit on the shape's fill (C4 people have white labels).
      if (colors.text && (info.shape === 'person' || info.icon) && light(colors.text)) delete colors.text;
      // Our own markers' default ink (the theme's text color) isn't a color the author chose.
      if (v.style.fdInk === '1') {
        delete colors.fill;
        delete colors.stroke;
      }
      Object.assign(attrs, colors);
    }
    if (v.style.fdWidth) attrs.width = v.style.fdWidth;
    if (v.style.fdHeight) attrs.height = v.style.fdHeight;
    if (v.tooltip) attrs.note = v.tooltip;
    if (v.link && !/^data:/.test(v.link)) attrs.link = v.link;
    // In a class diagram a node is a class unless it says what else it is.
    if (classes.size) attrs.shape ??= info.shape ?? (attrs.icon ? 'icon' : 'rounded');
    const p = effectiveParent(v);
    const id = fdId.get(v.id)!;
    b.node(id, text(v) || iconLabel(info.icon) || info.name || '', attrs, p && fdId.has(p.id) ? fdId.get(p.id)! : null);
  }
  if (unknownShapes.size) {
    const names = [...new Set([...unknownShapes].map((u) => (/^stencil\(/.test(u) ? 'custom stencils' : u.length > 60 ? u.slice(0, 57) + '…' : u)))];
    warnings.push(`Drawn as plain boxes (no Diagrammar equivalent): ${names.slice(0, 12).join(', ')}${names.length > 12 ? ', …' : ''}.`);
  }

  // Edges
  const resolveEnd = (id?: string): string | undefined => {
    // A table's row: `table.row` (the table itself when the row's name can't be written in an edge).
    const row = id ? inTable.get(id) : undefined;
    if (row) {
      const t = fdId.get(row[0]);
      return t && row[1] && /^[A-Za-z_][A-Za-z0-9_]*(?:[-.][A-Za-z0-9_]+)*$/.test(row[1]) ? `${t}.${row[1]}` : t;
    }
    let c = id ? byId.get(id) : undefined;
    while (c && !fdId.has(c.id)) c = c.vertex ? byId.get(c.parent) : undefined;
    return c ? fdId.get(c.id) : undefined;
  };
  let dangling = 0;
  let inner = 0;
  const vectors: Point[] = [];
  for (const e of cells.filter((c) => c.edge)) {
    const from = resolveEnd(e.source);
    const to = resolveEnd(e.target);
    if (!from || !to) {
      dangling++;
      continue;
    }
    // between two parts of one shape (ports of a switch drawn as child cells), or a headless line from one
    // side of a shape to another: drawing, not a connection
    if (from === to && (e.source !== e.target || (e.style.endArrow === 'none' && (e.style.startArrow ?? 'none') === 'none'))) {
      inner++;
      continue;
    }
    const s = e.style;
    const head = (v: string | undefined, dflt: ArrowHead, fill?: string): ArrowHead => {
      if (v === undefined || v === '') return dflt;
      if (v === 'none') return 'none';
      // UML's hollow heads: an unfilled block (inheritance, realization) and an unfilled diamond (aggregation).
      if (/^block/.test(v) && fill === '0') return 'triangle';
      if (/^diamond/.test(v) && fill === '0') return 'hollow-diamond';
      // draw.io's ER (crow's foot) ends
      if (/^ER(mandOne|one)$/i.test(v)) return 'one';
      if (/^ERzeroToOne$/i.test(v)) return 'zero-or-one';
      if (/^ERoneToMany$/i.test(v)) return 'one-or-many';
      if (/^ERzeroToMany$/i.test(v)) return 'zero-or-many';
      if (/^ERmany$/i.test(v)) return 'many';
      if (/^open/.test(v)) return 'open';
      if (/^(oval|circle|dot)/.test(v)) return 'circle';
      if (/^diamond/.test(v)) return 'diamond';
      return 'arrow';
    };
    const style: EdgeStyle = s.dashed === '1' ? (/^\s*[0-2](\s|$)/.test(s.dashPattern ?? '') ? 'dotted' : 'dashed') : 'solid';
    const width = Number(s.strokeWidth ?? 1);
    const sem = { style, start: head(s.startArrow, 'none', s.startFill), end: head(s.endArrow, 'arrow', s.endFill), thick: width >= 2.5 && style === 'solid' };
    // A UML relationship (ours carry fdRel; draw.io's own are recognised by their heads) stays written child -> parent
    // and whole -> part, with `rel` drawing the heads.
    const rel =
      relOf(s.fdRel) ??
      (!classes.size
        ? undefined
        : sem.end === 'triangle' && sem.start === 'none'
          ? style === 'solid'
            ? 'extends'
            : 'implements'
          : sem.start === 'none' && (sem.end === 'hollow-diamond' || sem.end === 'diamond')
            ? sem.end === 'diamond'
              ? 'composes!'
              : 'aggregates!'
            : (sem.start === 'hollow-diamond' || sem.start === 'diamond') && (sem.end === 'none' || sem.end === 'open')
              ? sem.start === 'diamond'
                ? 'composes'
                : 'aggregates'
              : undefined);
    let o: { from: string; to: string; sem: typeof sem };
    let op: ArrowOp;
    let attrs: Attrs;
    if (rel && rel !== 'associates') {
      // `diamond at the target` (draw.io's usual way to draw `Part -- ◆Whole`) is the same relation turned round.
      const flip = rel.endsWith('!');
      o = flip ? { from: to, to: from, sem } : { from, to, sem };
      op = '->';
      attrs = { rel: rel.replace('!', '') };
    } else {
      o = orient(from, to, sem);
      const plain = edgeOperator(o.sem);
      attrs = plain.attrs;
      // Crow's feet at both ends are a relationship, not a two-way arrow: `a -> b [start: …, arrow: …]` reads better.
      op = isCrowsFoot(o.sem.start) && isCrowsFoot(o.sem.end) && !o.sem.thick ? (style === 'solid' ? '->' : '..>') : plain.op;
      if (rel === 'associates') attrs.rel = 'associates';
      // A class diagram's lines are associations, drawn with open heads already.
      if (classes.size && attrs.arrow === 'open') delete attrs.arrow;
      if (classes.size && attrs.start === 'open') delete attrs.start;
    }
    const ends = endLabels.get(e.id);
    const swapped = o.from !== from;
    const fromLabel = swapped ? ends?.to : ends?.from;
    const toLabel = swapped ? ends?.from : ends?.to;
    if (fromLabel) attrs.from = fromLabel;
    if (toLabel) attrs.to = toLabel;
    const color = normalizeColor(s.strokeColor);
    if (color && !/^#(000|000000|64748b|8b8e98|9a9596|8e898a)$/.test(color)) attrs.color = paletteName(color)!;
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
  // UML classes make it a class diagram (their bodies are members, not table rows).
  if (classes.size) b.kind = 'class';
  if (dangling) warnings.push(`Skipped ${dangling} edge${dangling > 1 ? 's' : ''} not connected at both ends.`);
  if (inner) warnings.push(`Skipped ${inner} edge${inner > 1 ? 's' : ''} between parts of the same shape.`);
  b.direction = guessDirection(vectors);

  // Positions: align Diagrammar's node box with draw.io's (by center; by top-center for icons and people,
  // whose labels sit below the shape).
  if (opts.positions !== false && nodeCells.length) {
    const parsed = parse(b.toString()).diagram;
    const parsedNodes = new Map(parsed.nodes.map((n) => [n.id, n]));
    const pinned: Pinned[] = [];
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
      pinned.push({ id, d: { x: p.x, y: p.y, w: v.geo.w, h: v.geo.h }, w: g.w, h: g.h });
    }
    spreadApart(pinned, b.positions);
  }
  const source = b.toString();
  // An activity diagram exported by Diagrammar (its swimlanes carry fdLane) comes back as one.
  if (cells.some((c) => c.style.fdLane === '1')) return toActivity({ source, warnings });
  // A drawing of only tables is an ER diagram: say so, so it reads (and exports to Mermaid) as one.
  const parsed = parse(source).diagram;
  if (parsed.nodes.length && parsed.nodes.every((n) => n.shape === 'table') && !parsed.kindSet) return { source: applyEdit(source, { op: 'set', key: 'kind', value: 'er' }), warnings };
  return { source, warnings };
}

const KEY_WORD = /^(pk|fk|uk|uq|u|ak)\d*$/i;

/**
 * A row of a draw.io table from its cells' texts, left to right: a key cell (PK, FK, "PK, FK", UK…), the name (a
 * note on the lines under it), the type; or "name: type" / "name type" in one cell. Undefined without a name.
 */
function tableRowOf(parts: { text: string; key: boolean }[]): Omit<TableRow, 'line'> | undefined {
  const keys: string[] = [];
  const rest: string[] = [];
  // With a key column (our own export's), only it holds keys: a row named "u" or "pk" is a name.
  const keyColumn = parts.some((p) => p.key);
  for (const p of parts) {
    if (!p.text) continue;
    const words = p.text.split(/[\s,|/]+/).filter(Boolean);
    if (p.key || (!keyColumn && words.every((w) => KEY_WORD.test(w)))) keys.push(...words.map((w) => w.toUpperCase()));
    else rest.push(p.text);
  }
  if (!rest.length) return undefined;
  const [first, ...more] = rest[0].split('\n');
  let name = first.trim().replace(/^[+\-#~]\s*/, '');
  let type = rest[1]?.split('\n')[0].trim();
  if (!type) {
    const m = /^(.+?)\s*:\s*(.+)$/.exec(name) ?? /^(\S+)\s+(.+)$/.exec(name);
    if (m) [name, type] = [m[1], m[2]];
  }
  if (!name) return undefined;
  const row: Omit<TableRow, 'line'> = { name };
  if (type?.endsWith('?')) {
    type = type.slice(0, -1).trim();
    row.nullable = true;
  }
  if (type) row.type = type;
  if (keys.some((k) => k.startsWith('PK'))) row.pk = true;
  if (keys.some((k) => k.startsWith('FK'))) row.fk = true;
  if (keys.some((k) => /^(UK|UQ|U|AK)/.test(k))) row.unique = true;
  const note = more.join(' ').trim();
  if (note) row.note = note;
  return row;
}

interface Pinned {
  id: string;
  /** The cell's box in draw.io. */
  d: Box;
  /** Diagrammar's size for the node. */
  w: number;
  h: number;
}

/**
 * Diagrammar sizes nodes from their labels, so a draw.io icon (48 px, label below) becomes a box as wide as
 * its label and neighbours that were apart in draw.io overlap. Scale all positions about the origin by the
 * smallest factor (at most 3) that keeps every pair that was apart in draw.io apart here.
 */
function spreadApart(pins: Pinned[], positions: Record<string, Point>) {
  if (pins.length < 2 || pins.length > 2000) return;
  const gap = 10;
  const center = (p: Pinned) => ({ x: positions[p.id].x + p.w / 2, y: positions[p.id].y + p.h / 2 });
  const cs = pins.map(center);
  let scale = 1;
  for (let i = 0; i < pins.length; i++)
    for (let j = i + 1; j < pins.length; j++) {
      const a = pins[i].d;
      const c = pins[j].d;
      if (a.x < c.x + c.w && c.x < a.x + a.w && a.y < c.y + c.h && c.y < a.y + a.h) continue; // overlapped in draw.io too
      const dx = Math.abs(cs[i].x - cs[j].x);
      const dy = Math.abs(cs[i].y - cs[j].y);
      const needX = (pins[i].w + pins[j].w) / 2 + gap;
      const needY = (pins[i].h + pins[j].h) / 2 + gap;
      if (dx * scale >= needX || dy * scale >= needY) continue;
      scale = Math.max(scale, Math.min(dx ? needX / dx : Infinity, dy ? needY / dy : Infinity));
    }
  scale = Math.min(scale, 3);
  if (scale <= 1.02) return;
  pins.forEach((p, i) => {
    positions[p.id] = { x: Math.round(cs[i].x * scale - p.w / 2), y: Math.round(cs[i].y * scale - p.h / 2) };
  });
}

/** A fill drawn with opacity / fillOpacity below 100, as the solid color it looks like on white. */
function seeThrough(fill: string | undefined, s: Record<string, string>): string | undefined {
  const c = normalizeColor(fill);
  const o = Math.min(finite(s.opacity ?? 100), finite(s.fillOpacity ?? 100));
  if (!c || !/^#[0-9a-f]{6}$/.test(c) || o >= 100 || o <= 0) return fill;
  return tint(c, 1 - o / 100);
}

/** A light color (relative luminance above 0.6), for #rgb / #rrggbb. */
function light(c: string): boolean {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c);
  if (!m) return false;
  const h = m[1].length === 3 ? [...m[1]].map((x) => x + x).join('') : m[1];
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.6;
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
  [/^(umlactor|actor|mxgraph\.basic\.person.*|mxgraph\.ios7\.icons\.user|mxgraph\.c4\.person\d?)$/, 'person'],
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

interface ShapeInfo {
  shape?: Shape;
  icon?: string;
  /** A vendor glyph or picture (draw.io draws it as an icon with the label outside): its fill is the glyph's. */
  stencil?: boolean;
  /** Readable name from the stencil or image file, for cells without a label ("SQL Database"). */
  name?: string;
}

/** Stencil libraries of glyphs (icons with the label outside), not of boxes with text inside. */
const STENCIL = /^mxgraph\.(aws\d?|azure|mscae|gcp\d?|kubernetes|cisco\w*|networks\d?|office|ibm|alibaba_cloud|veeam\d?|citrix\d?|openstack|salesforce|sap|signs|webicons|android|ios\d*|rack|lean_mapping|eip)\./;

/** Words in a glyph's name → the Diagrammar shape that says the same thing. */
const GLYPH_SHAPES: [RegExp, Shape][] = [
  [/(^|[^a-z])(users?|person|people|actor|customer|client|staff|employee|admin)([^a-z]|$)/, 'person'],
  [/database|(^|[^a-z])(db|sql|rds)([^a-z]|$)|cosmos|dynamo|storage|disk|bucket|blob|datastore|data_store/, 'cylinder'],
  [/internet|cloud|globe|world|(^|[^a-z])www([^a-z]|$)/, 'cloud'],
  [/queue|topic|event_?hub|service_?bus/, 'queue'],
  [/document|(^|[^a-z])(file|files|doc)([^a-z]|$)/, 'document'],
];

const VENDOR_ICONS: [RegExp, string][] = [
  [/mxgraph\.aws|\/aws\d?\//, 'logos:aws'],
  [/mxgraph\.(azure|mscae)|\/azure\d?\//, 'logos:microsoft-azure'],
  [/mxgraph\.gcp|\/gcp\d?\//, 'logos:google-cloud'],
  [/mxgraph\.kubernetes|\/kubernetes\//, 'logos:kubernetes'],
];

/** "mxgraph.aws4.elastic_ip_address" / "img/lib/azure2/databases/SQL_Database.svg" → "Elastic IP Address" / "SQL Database". */
function glyphName(ref: string): string {
  const last = ref.replace(/[?#].*$/, '').split(/[/.]/).filter((x) => x && !/^(svg|png|jpe?g|gif)$/i.test(x)).pop() ?? '';
  return last
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b(\d+)$/, '')
    .trim()
    .split(' ')
    .map((w) => (w.length <= 3 && /^(ip|sql|db|vm|api|dns|cdn|vpc|nat|ec2|s3|sns|sqs|rds|iot|waf|aks|gke|vpn|lb|elb|alb)$/i.test(w) ? w.toUpperCase() : w[0] ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

function guessShape(c: Cell, unknown: Set<string>): ShapeInfo {
  const s = c.style;
  if (s.fdShape && (SHAPES as string[]).includes(s.fdShape)) return { icon: s.fdIcon, shape: s.fdShape as Shape };
  const key = (s.shape ?? c.base ?? '').toLowerCase();
  if (s.grIcon || /^mxgraph\.aws4\.group/.test(key)) return {}; // an AWS group box (VPC, AZ, subnet), not a glyph
  const glyph =
    s.resIcon ??
    s.prIcon ??
    (key === 'image' || c.base === 'image' ? (s.image && !/^data:/.test(s.image) ? s.image : 'image') : STENCIL.test(key) ? key : /^stencil\(/.test(key) ? 'stencil' : undefined);
  if (glyph !== undefined) {
    if (/mxgraph\.aws[34]\./.test(key) || s.resIcon || s.prIcon) {
      const icon = iconForAwsShape(glyph) ?? iconForAwsShape(key);
      if (icon) return { icon, shape: 'icon' };
    }
    // Kubernetes stencils (prIcon=pod), Azure icon images, Google Cloud shapes: their official icons.
    const official = (/^mxgraph\.kubernetes\./.test(key) ? iconForK8sShape(s.prIcon) : undefined) ?? iconForVendorImage(glyph) ?? iconForVendorImage(key);
    if (official) return { icon: official, shape: 'icon' };
    const ref = glyph.toLowerCase();
    const name = glyph === 'image' || glyph === 'stencil' ? undefined : glyphName(glyph).replace(/^(Icon|Image|Shape|Generic)$/, '') || undefined;
    const words = (name ?? '').toLowerCase().replace(/ /g, '_');
    const shape = GLYPH_SHAPES.find(([re]) => re.test(words))?.[1];
    const vendor = VENDOR_ICONS.find(([re]) => re.test(ref))?.[1];
    if (!shape && !vendor) unknown.add(glyph.startsWith('mxgraph.') ? glyph : glyph === 'stencil' ? 'custom stencils' : 'images');
    // With a shape, an icon sits beside the label: the vendor logo keeps "this is an AWS/Azure thing".
    return { shape, icon: shape ? undefined : vendor, stencil: true, name };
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

/** Could this cell be a box drawn behind other shapes to contain them (a VPC, a subnet, a swimlane, a frame)? */
function boxLike(c: Cell): boolean {
  const s = c.style;
  if (s.image || s.resIcon || s.prIcon || s.fdShape) return s.fdShape === undefined ? false : ['rounded', 'rect'].includes(s.fdShape);
  if (!['', 'swimlane', 'group', 'rect', 'rectangle', 'rounded', 'whitespace', 'html'].includes(c.base.toLowerCase())) return false;
  const key = (s.shape ?? '').toLowerCase();
  return !key || /^(swimlane|rect|rectangle|process|partialrectangle|mxgraph\.basic\.rect|table|tablerow)$/.test(key) || /group/.test(key);
}
