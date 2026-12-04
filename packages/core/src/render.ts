import type { Box, Diagram, DiagramEdge, DiagramGroup, DiagramNode, IconResolver, Layout, Point } from './types.js';
import {
  ICON_LABEL_GAP,
  ICON_SIZE,
  INLINE_ICON,
  INLINE_ICON_GAP,
  SUB_LINE_HEIGHT,
  SUB_SIZE,
  EDGE_LABEL_SIZE,
  edgeLabelSize,
  edgeLabelText,
  layoutBounds,
  nodeGeometry,
} from './layout.js';
import { renderSequenceBody } from './sequence/render.js';
import { renderC4Node } from './c4/render.js';
import { renderMindmapEdge, renderMindmapTopic } from './mindmap/render.js';
import { LANE_TITLE_LINE, LANE_TITLE_SIZE, laneHeader, type LaneHeader } from './activity/layout.js';
import { textWidth } from './measure.js';
import { ACTIVITY_LINE, ACTIVITY_SIZE, activityHeight, choiceGeometry } from './layout.js';
import { CLASS_NAME_SIZE, CLASS_PAD_X, CLASS_STEREO_SIZE, MEMBER_NOTE_LINE, MEMBER_NOTE_SIZE, MEMBER_SIZE, VIS_W, classGeometry, memberText } from './class.js';
import {
  BADGE_GAP,
  BADGE_H,
  BADGE_SIZE,
  ROW_NAME_SIZE,
  ROW_NOTE_LINE,
  ROW_NOTE_SIZE,
  ROW_TYPE_SIZE,
  TABLE_HEADER,
  TABLE_ICON,
  TABLE_ICON_GAP,
  TABLE_PAD_X,
  TABLE_TITLE_SIZE,
  tableGeometry,
} from './table.js';
import { CLASS_RADIUS, PSEUDO, signalPoint, HEX_INSET, NODE_RADIUS, NOTE_FOLD, PERSON_BODY, PERSON_FIGURE, PERSON_HEAD, SKEW, TILE_RADIUS, cylinderLid, documentWave, queueCap } from './outline.js';
import {
  THEME_DEFS,
  edgeColor,
  groupHeader,
  groupStyle,
  iconStyle,
  isTileIcon,
  nodeColors,
  officialIconSize,
  themeOf,
  type Theme,
  lineColor,
} from './style.js';

export { THEME_DEFS };
export type { Theme };

export interface RenderOptions {
  icons?: IconResolver;
  /** Override the diagram's theme. */
  theme?: string;
  /** Padding around the drawing, in pixels. */
  padding?: number;
  /** Draw a background rect (default true). */
  background?: boolean;
  /** Called for icons the resolver doesn't know. */
  onMissingIcon?: (name: string, nodeId: string) => void;
}

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const r = (n: number) => Math.round(n * 10) / 10;

/** The diagram title: 20/400, -0.02em (-0.4 px), in a 40 px band above the drawing. */
const TITLE_SIZE = 20;
const TITLE_TRACKING = -0.4;
const TITLE_BAND = 40;

let iconSeq = 0;

export function renderSvg(d: Diagram, layout: Layout, opts: RenderOptions = {}): string {
  const theme = themeOf(opts.theme ?? d.theme);
  const pad = opts.padding ?? 24;
  const b = layoutBounds(layout);
  const titleH = d.title ? TITLE_BAND : 0;
  const vx = b.x - pad;
  const vy = b.y - pad - titleH;
  const vw = Math.max(b.w + pad * 2, d.title ? measureTitle(d.title) + pad * 2 : 0);
  const vh = b.h + pad * 2 + titleH;
  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${r(vx)} ${r(vy)} ${r(vw)} ${r(vh)}" width="${Math.ceil(vw)}" height="${Math.ceil(vh)}" font-family="${esc(theme.font)}" data-fd-theme="${theme.name}">`,
  );
  if (opts.background !== false) out.push(`<rect x="${r(vx)}" y="${r(vy)}" width="${r(vw)}" height="${r(vh)}" fill="${theme.background}" data-fd-kind="background"/>`);
  if (d.title)
    out.push(
      `<text x="${r(b.x)}" y="${r(b.y - titleH + 12)}" font-size="${TITLE_SIZE}" font-weight="400" letter-spacing="${TITLE_TRACKING}" fill="${theme.text}" dominant-baseline="central" data-fd-kind="title">${esc(d.title)}</text>`,
    );
  if (d.kind === 'sequence') {
    out.push(renderSequenceBody(d, layout, theme, opts), '</svg>');
    return out.join('');
  }

  // Groups, outermost first
  const depth = (g: DiagramGroup) => {
    let k = 0;
    let p = g.parent;
    while (p) {
      k++;
      p = d.groups.find((x) => x.id === p)?.parent ?? null;
    }
    return k;
  };
  out.push('<g class="fd-groups">');
  const lanes = d.kind === 'activity' ? laneHeader(d) : undefined;
  let laneNo = 0;
  for (const g of [...d.groups].sort((a, c) => depth(a) - depth(c))) {
    const box = layout.groups[g.id];
    if (box && lanes && g.lane) out.push(renderLane(g, box, theme, lanes, laneNo++));
    else if (box) out.push(renderGroup(g, box, theme, depth(g), opts, d.kind === 'state' ? (isRegion(d, g) ? 'region' : 'composite') : undefined));
  }
  out.push('</g>');

  const mindmap = d.kind === 'mindmap';
  out.push('<g class="fd-edges">');
  // Crow's feet narrow where lines end close together (several at one row), so they don't run into each other.
  const tips: Point[] = [];
  for (const e of d.edges) {
    const pts = layout.edges[e.id]?.points;
    if (pts && pts.length >= 2) tips.push(pts[0], pts[pts.length - 1]);
  }
  const room = (p: Point) => {
    let near = Infinity;
    for (const q of tips) if (q !== p && Math.abs(q.x - p.x) < 1) near = Math.min(near, Math.abs(q.y - p.y));
    return near === Infinity || near < 0.5 ? CROW.spread : Math.max(3, Math.min(CROW.spread, near / 2 - 0.75));
  };
  for (const e of d.edges) {
    const route = layout.edges[e.id];
    if (route && route.points.length >= 2) out.push(mindmap ? renderMindmapEdge(d, e, route.points, theme) : renderEdge(e, route.points, route.label, theme, room(route.points[0]), room(route.points[route.points.length - 1])));
  }
  out.push('</g>');

  out.push('<g class="fd-nodes">');
  const topicDrawing = mindmap
    ? {
        icon: (name: string, x: number, y: number, size: number, color: string, id = '') => iconSvg(name, x, y, size, opts, id, color, theme),
        shaped: (n: DiagramNode, box: Box) => renderNode(n, box, theme, opts),
      }
    : undefined;
  const parents = new Set(mindmap ? d.edges.map((e) => e.from) : []);
  const rootBox = mindmap ? layout.nodes[d.nodes.find((n) => n.topic?.parent === null)?.id ?? ''] : undefined;
  for (const n of d.nodes) {
    const box = layout.nodes[n.id];
    if (!box) continue;
    if (topicDrawing && n.topic)
      out.push(
        renderMindmapTopic(d, n, box, theme, {
          ...topicDrawing,
          icon: (name, x, y, size, color) => topicDrawing.icon(name, x, y, size, color, n.id),
          hasKids: parents.has(n.id),
          outward: rootBox && box.x + box.w / 2 < rootBox.x + rootBox.w / 2 ? 'left' : 'right',
        }),
      );
    else out.push(renderNode(n, box, theme, opts));
  }
  out.push('</g>');
  out.push('</svg>');
  return out.join('');
}

function measureTitle(t: string) {
  return textWidth(t, TITLE_SIZE) + TITLE_TRACKING * t.length;
}

/** Chip behind a namespace's "ns": light and dark. */
const CHIP = { light: '#eaf0fd', dark: '#1c2340', darkText: '#9eb1ff' };
/** Lucide's "box" glyph (ISC), the cube on an Azure resource group's tile. */
const CUBE_GLYPH =
  '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>';

/**
 * A state machine's concurrent region: a group inside a composite state whose children are all groups (two or
 * more), as Mermaid's `--` and a Step Functions Parallel's branches are.
 */
export function isRegion(d: Diagram, g: DiagramGroup): boolean {
  if (!g.parent) return false;
  const siblings = d.groups.filter((x) => x.parent === g.parent);
  return siblings.length >= 2 && !d.nodes.some((n) => n.parent === g.parent);
}

export function renderGroup(g: DiagramGroup, box: Box, t: Theme, depth: number, opts: RenderOptions, state?: 'composite' | 'region'): string {
  const st = groupStyle(g, depth, t);
  const hd = groupHeader(g);
  const sw = st.strokeWidth;
  // In a state machine a group is a composite state (a divider under its name) or a dashed concurrent region.
  const dash = state === 'region' ? '5 4' : st.dash;
  let s = `<g data-fd-kind="group" data-fd-id="${esc(g.id)}"${st.kind ? ` data-fd-group-kind="${st.kind}"` : ''}>`;
  s += `<rect x="${r(box.x)}" y="${r(box.y)}" width="${r(box.w)}" height="${r(box.h)}"${st.radius ? ` rx="${st.radius}"` : ''} fill="${state === 'region' ? 'none' : st.fill}" stroke="${st.stroke}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
  if (state === 'composite') s += `<path d="M${r(box.x)},${r(box.y + 32)}L${r(box.x + box.w)},${r(box.y + 32)}" stroke="${st.stroke}" stroke-width="${sw}"/>`;
  if (hd.icon) {
    const ic = hd.icon;
    s += iconSvg(ic.name, box.x + ic.x, box.y + ic.y, ic.size, opts, g.id, st.title, t, ic.own);
  }
  if (hd.chip) {
    const c = hd.chip;
    s +=
      `<rect x="${r(box.x + c.x)}" y="${r(box.y + c.y)}" width="${c.w}" height="${c.h}" rx="4" fill="${t.dark ? CHIP.dark : CHIP.light}"/>` +
      `<text x="${r(box.x + c.x + c.w / 2)}" y="${r(box.y + c.y + c.h / 2)}" font-family="${esc(t.monoFont)}" font-size="10.5" font-weight="500" fill="${t.dark ? CHIP.darkText : st.title}" text-anchor="middle" dominant-baseline="central">${esc(c.text)}</text>`;
  }
  if (hd.cube) {
    const c = hd.cube;
    const k = 13 / 24;
    s +=
      `<rect x="${r(box.x + c.x)}" y="${r(box.y + c.y)}" width="${c.size}" height="${c.size}" rx="4" fill="${c.color}"/>` +
      `<g transform="translate(${r(box.x + c.x + (c.size - 13) / 2)},${r(box.y + c.y + (c.size - 13) / 2)}) scale(${r(k * 1000) / 1000})" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${CUBE_GLYPH}</g>`;
  }
  const cidr = hd.cidr
    ? ` <tspan font-family="${esc(t.monoFont)}" font-size="11" font-weight="400">${esc(hd.cidr)}</tspan>`
    : '';
  s += `<text x="${r(box.x + hd.titleX)}" y="${r(box.y + hd.titleCy)}" font-size="12" font-weight="${hd.titleWeight}" fill="${st.title}" dominant-baseline="central" xml:space="preserve">${esc(hd.title)}${cidr}</text>`;
  return s + `</g>`;
}

/**
 * A swimlane: a band across the drawing with the lane's title in a header cell at its start (a column when the
 * flow runs across, a row when it runs down). Every other lane is lightly shaded so the bands read apart.
 */
function renderLane(g: DiagramGroup, box: Box, t: Theme, header: LaneHeader, index: number): string {
  const across = header.across;
  const st = groupStyle(g, 0, t);
  const own = !!(g.color || g.fill);
  const fill = own || index % 2 ? st.fill : 'none';
  // Lane borders in the node stroke, which reads in every theme; a dark header a step lighter than the bands.
  const stroke = g.stroke || g.color ? st.stroke : t.nodeStroke;
  const headFill = own || !t.dark ? st.fill : t.nodeFill;
  const head = across ? { x: box.x, y: box.y, w: header.size, h: box.h } : { x: box.x, y: box.y, w: box.w, h: header.size };
  let s = `<g data-fd-kind="group" data-fd-id="${esc(g.id)}" data-fd-lane="1">`;
  s += `<rect x="${r(box.x)}" y="${r(box.y)}" width="${r(box.w)}" height="${r(box.h)}" fill="${fill}" stroke="${stroke}" stroke-width="1"/>`;
  s += `<rect x="${r(head.x)}" y="${r(head.y)}" width="${r(head.w)}" height="${r(head.h)}" fill="${headFill}" stroke="${stroke}" stroke-width="1"/>`;
  const lines = header.lines[g.id] ?? [g.label];
  const cx = head.x + head.w / 2;
  const top = head.y + head.h / 2 - (lines.length * LANE_TITLE_LINE) / 2;
  s += textLines(lines, cx, top, LANE_TITLE_LINE, st.title, 600, LANE_TITLE_SIZE);
  return s + '</g>';
}

function roundedPath(pts: Point[], radius = 8): string {
  if (pts.length === 2) return `M${r(pts[0].x)},${r(pts[0].y)}L${r(pts[1].x)},${r(pts[1].y)}`;
  let dstr = `M${r(pts[0].x)},${r(pts[0].y)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const d1 = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const d2 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    if (d1 < 1e-6 || d2 < 1e-6) continue;
    const rad = Math.min(radius, d1 / 2, d2 / 2);
    const a = { x: p1.x + ((p0.x - p1.x) / d1) * rad, y: p1.y + ((p0.y - p1.y) / d1) * rad };
    const c = { x: p1.x + ((p2.x - p1.x) / d2) * rad, y: p1.y + ((p2.y - p1.y) / d2) * rad };
    dstr += `L${r(a.x)},${r(a.y)}Q${r(p1.x)},${r(p1.y)} ${r(c.x)},${r(c.y)}`;
  }
  const last = pts[pts.length - 1];
  return dstr + `L${r(last.x)},${r(last.y)}`;
}

/** Length of an arrow head along the line: a filled triangle 8 × 8 (10 × 10 on thick edges); a diamond 10 × 7. */
export function arrowLength(kind: string, thickness: number, uml = false): number {
  switch (kind) {
    case 'arrow':
      return Math.max(8, 8 + (thickness - 1.5) * 2);
    case 'diamond':
    case 'hollow-diamond':
      // A composition's or aggregation's diamond (`rel`) is drawn UML-sized, a third longer.
      return (uml ? 14 : 10) + Math.max(0, thickness - 1.5) * 2;
    case 'triangle':
      return 12 + Math.max(0, thickness - 1.5) * 2;
    case 'circle':
      return 7;
    case 'open':
      return 1;
    default:
      // Crow's feet (one, many…) run to the border along the line, so the line isn't shortened for them.
      return 0;
  }
}

/** Crow's-foot marks, measured back along the line from the border: bars, the foot's three prongs, the open circle. */
const CROW = { foot: 12, spread: 6.5, r: 3.75 };

export function arrowHead(kind: string, tip: Point, from: Point, color: string, bg: string, thickness: number, spread = CROW.spread, uml = false): string {
  if (kind === 'none') return '';
  const ang = Math.atan2(tip.y - from.y, tip.x - from.x);
  const pt = (along: number, across: number) => ({
    x: tip.x - Math.cos(ang) * along - Math.sin(ang) * across,
    y: tip.y - Math.sin(ang) * along + Math.cos(ang) * across,
  });
  const poly = (ps: Point[]) => `<path d="M${ps.map((p) => `${r(p.x)},${r(p.y)}`).join('L')}Z" fill="${color}"/>`;
  const L = arrowLength('arrow', thickness);
  switch (kind) {
    case 'open': {
      // Two strokes 8 long at 45°.
      const k = 8 * Math.SQRT1_2 + Math.max(0, thickness - 1.5);
      const a = pt(k, k);
      const c = pt(k, -k);
      return `<path d="M${r(a.x)},${r(a.y)}L${r(tip.x)},${r(tip.y)}L${r(c.x)},${r(c.y)}" fill="none" stroke="${color}" stroke-width="${Math.max(1.5, thickness)}" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    case 'diamond': {
      const DL = arrowLength('diamond', thickness, uml);
      const DW = DL * 0.7;
      return poly([tip, pt(DL / 2, DW / 2), pt(DL, 0), pt(DL / 2, -DW / 2)]);
    }
    case 'hollow-diamond':
    case 'triangle': {
      // UML's hollow heads: drawn in the background color with the line's stroke, inset so the stroke ends at the tip.
      const sw = Math.max(1.25, Math.min(thickness, 2.5));
      const HL = arrowLength(kind, thickness, uml);
      const ps =
        kind === 'triangle'
          ? [pt(sw, 0), pt(HL, HL * 0.45), pt(HL, -HL * 0.45)]
          : [pt(sw * 0.8, 0), pt(HL / 2, HL * 0.35), pt(HL, 0), pt(HL / 2, -HL * 0.35)];
      return `<path d="M${ps.map((p) => `${r(p.x)},${r(p.y)}`).join('L')}Z" fill="${bg}" stroke="${color}" stroke-width="${sw}" stroke-linejoin="miter"/>`;
    }
    case 'circle': {
      const c = pt(3.5, 0);
      return `<circle cx="${r(c.x)}" cy="${r(c.y)}" r="3.5" fill="${bg}" stroke="${color}" stroke-width="1.5"/>`;
    }
    case 'one':
    case 'zero-or-one':
    case 'many':
    case 'one-or-many':
    case 'zero-or-many': {
      const sw = Math.max(1.25, Math.min(thickness, 2.5));
      const line = (a: Point, b: Point) => `M${r(a.x)},${r(a.y)}L${r(b.x)},${r(b.y)}`;
      const bar = (along: number) => line(pt(along, spread), pt(along, -spread));
      const foot = kind === 'many' || kind === 'one-or-many' || kind === 'zero-or-many';
      let d = '';
      if (foot) d += line(pt(CROW.foot, 0), pt(0, spread)) + line(pt(CROW.foot, 0), pt(0, -spread)) + line(pt(CROW.foot, 0), tip);
      if (kind === 'one') d += bar(7) + bar(12);
      if (kind === 'zero-or-one') d += bar(7);
      if (kind === 'one-or-many') d += bar(CROW.foot + 4);
      let s = `<path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round"/>`;
      const cr = Math.min(CROW.r, spread - 0.5);
      const ring = kind === 'zero-or-one' ? 12 + cr : kind === 'zero-or-many' ? CROW.foot + 3 + cr : 0;
      if (ring) {
        const c = pt(ring, 0);
        s += `<circle cx="${r(c.x)}" cy="${r(c.y)}" r="${r(cr)}" fill="${bg}" stroke="${color}" stroke-width="${sw}"/>`;
      }
      return s;
    }
    default:
      return poly([tip, pt(L, L / 2), pt(L, -L / 2)]);
  }
}

/** Shorten the path where it has a head, so the line ends 1 px inside the head's base instead of poking through. */
function trim(pts: Point[], atStart: number, atEnd: number): Point[] {
  const p = pts.map((x) => ({ ...x }));
  const move = (a: Point, b: Point, by: number) => {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (by <= 0 || d < by + 1) return;
    a.x += ((b.x - a.x) / d) * by;
    a.y += ((b.y - a.y) / d) * by;
  };
  move(p[0], p[1], atStart);
  move(p[p.length - 1], p[p.length - 2], atEnd);
  return p;
}

function renderEdge(e: DiagramEdge, pts: Point[], label: Box | undefined, t: Theme, startSpread?: number, endSpread?: number): string {
  const color = edgeColor(e, t);
  const dotted = e.style === 'dotted';
  const width = dotted ? Math.max(2, e.thickness + 0.5) : e.thickness;
  const dash = e.style === 'dashed' ? ' stroke-dasharray="6 4"' : dotted ? ' stroke-dasharray="0 4.5" stroke-linecap="round"' : '';
  const uml = e.rel === 'composes' || e.rel === 'aggregates';
  const cut = (kind: string) => Math.max(0, arrowLength(kind, e.thickness, uml) - 1);
  const trimmed = trim(pts, cut(e.arrowStart), cut(e.arrowEnd));
  const d = roundedPath(trimmed);
  let s = `<g data-fd-kind="edge" data-fd-id="${esc(e.id)}">`;
  s += `<path d="${d}" fill="none" stroke="transparent" stroke-width="14" data-fd-hit="1"/>`;
  s += `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}"${dash} stroke-linejoin="round"/>`;
  s += arrowHead(e.arrowEnd, pts[pts.length - 1], pts[pts.length - 2], color, t.background, e.thickness, endSpread, uml);
  s += arrowHead(e.arrowStart, pts[0], pts[1], color, t.background, e.thickness, startSpread, uml);
  if (e.fromLabel) s += endLabel(e.fromLabel, pts[0], pts[1], arrowLength(e.arrowStart, e.thickness, uml), t, pts[2]);
  if (e.toLabel) s += endLabel(e.toLabel, pts[pts.length - 1], pts[pts.length - 2], arrowLength(e.arrowEnd, e.thickness, uml), t, pts[pts.length - 3]);
  const text = edgeLabelText(e);
  // A C4 relationship's technology line is drawn lighter than its description.
  if (text && label) s += pill(text, label, t, e.tech ? (e.label ? edgeLabelSize(e.label).lines.length : 0) : Infinity);
  return s + '</g>';
}

/** End label size: 11/500, with a 3 px halo in the background color so it reads over lines. */
const END_LABEL_SIZE = 11;

/**
 * A multiplicity or role name by an edge's end (`[from: "1", to: "0..*"]`): just past the head, beside a vertical
 * line (to its right) or above a horizontal one.
 */
function endLabel(text: string, tip: Point, next: Point, head: number, t: Theme, after?: Point): string {
  const dx = next.x - tip.x;
  const dy = next.y - tip.y;
  const len = Math.hypot(dx, dy) || 1;
  const u = { x: dx / len, y: dy / len };
  const tw = textWidth(text, END_LABEL_SIZE);
  const along = Math.max(head, 4) + 8;
  // The side away from where the line turns next, so the label doesn't sit on the line's next stretch.
  const turn = after ? (Math.abs(u.y) >= Math.abs(u.x) ? after.x - next.x : after.y - next.y) : 0;
  let x: number;
  let y: number;
  let anchor: 'start' | 'middle' | 'end';
  if (Math.abs(u.y) >= Math.abs(u.x)) {
    const left = turn > 0.5;
    x = tip.x + u.x * along + (left ? -6 : 6);
    y = tip.y + u.y * (along + 2);
    anchor = left ? 'end' : 'start';
  } else {
    const below = turn < -0.5;
    x = tip.x + u.x * (along + tw / 2);
    y = tip.y + u.y * along + (below ? 9 : -9);
    anchor = 'middle';
  }
  return `<text x="${r(x)}" y="${r(y)}" font-size="${END_LABEL_SIZE}" font-weight="500" fill="${t.edgeLabelText}" stroke="${t.background}" stroke-width="3" paint-order="stroke" stroke-linejoin="round" text-anchor="${anchor}" dominant-baseline="central" data-fd-kind="end-label">${esc(text)}</text>`;
}

/** An edge label: a pill (20 tall, radius 10, 1 px border) with 11/500 text, centered on the label box. Lines from `plainFrom` on are 400 in the muted color. */
function pill(text: string, label: Box, t: Theme, plainFrom = Infinity): string {
  const ls = edgeLabelSize(text);
  const cx = label.x + label.w / 2;
  const cy = label.y + label.h / 2;
  let s = `<rect x="${r(cx - ls.w / 2 + 0.5)}" y="${r(cy - ls.h / 2 + 0.5)}" width="${r(ls.w - 1)}" height="${r(ls.h - 1)}" rx="${r(Math.min(10, (ls.h - 1) / 2))}" fill="${t.edgeLabelBg}" stroke="${t.edgeLabelBorder}" stroke-width="1" data-fd-kind="edge-label"/>`;
  const y0 = cy - ((ls.lines.length - 1) * 14) / 2;
  ls.lines.forEach((line, i) => {
    const plain = i >= plainFrom;
    s += `<text x="${r(cx)}" y="${r(y0 + i * 14)}" font-size="${EDGE_LABEL_SIZE}" font-weight="${plain ? 400 : 500}" fill="${plain ? t.mutedText : t.edgeLabelText}" text-anchor="middle" dominant-baseline="central">${esc(line)}</text>`;
  });
  return s;
}

function shapePath(shape: string, w: number, h: number, fill: string, stroke: string, sw: number): string {
  const a = `fill="${fill}" stroke="${stroke}" stroke-width="${sw}"`;
  switch (shape) {
    case 'rect':
      return `<rect width="${w}" height="${h}" rx="2" ${a}/>`;
    case 'circle':
    case 'ellipse':
      return `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}" ${a}/>`;
    case 'diamond':
      return `<path d="M${w / 2},0L${w},${h / 2}L${w / 2},${h}L0,${h / 2}Z" ${a} stroke-linejoin="round"/>`;
    case 'hexagon': {
      const k = Math.min(HEX_INSET, w / 4);
      return `<path d="M${k},0L${w - k},0L${w},${h / 2}L${w - k},${h}L${k},${h}L0,${h / 2}Z" ${a} stroke-linejoin="round"/>`;
    }
    case 'parallelogram': {
      const k = Math.min(SKEW, w / 5);
      return `<path d="M${k},0L${w},0L${w - k},${h}L0,${h}Z" ${a} stroke-linejoin="round"/>`;
    }
    case 'stadium':
      return `<rect width="${w}" height="${h}" rx="${h / 2}" ${a}/>`;
    case 'cylinder': {
      const ry = cylinderLid(h);
      return (
        `<path d="M0,${ry}A${w / 2},${ry} 0 0 1 ${w},${ry}L${w},${h - ry}A${w / 2},${ry} 0 0 1 0,${h - ry}Z" ${a}/>` +
        `<path d="M0,${ry}A${w / 2},${ry} 0 0 0 ${w},${ry}" fill="none" stroke="${stroke}" stroke-width="${sw}"/>`
      );
    }
    case 'queue': {
      const rx = queueCap(w);
      return (
        `<path d="M${rx},0L${w - rx},0A${rx},${h / 2} 0 0 1 ${w - rx},${h}L${rx},${h}A${rx},${h / 2} 0 0 1 ${rx},0Z" ${a}/>` +
        `<path d="M${w - rx},0A${rx},${h / 2} 0 0 0 ${w - rx},${h}" fill="none" stroke="${stroke}" stroke-width="${sw}"/>`
      );
    }
    case 'document': {
      const wave = documentWave(w, h);
      const curves = wave.segs.map(([c0, c1, e]) => `C${r(c0.x)},${r(c0.y)} ${r(c1.x)},${r(c1.y)} ${r(e.x)},${r(e.y)}`).join('');
      return `<path d="M0,0L${w},0L${r(wave.start.x)},${r(wave.start.y)}${curves}Z" ${a} stroke-linejoin="round"/>`;
    }
    case 'note': {
      const k = NOTE_FOLD;
      return (
        `<path d="M0,0L${w - k},0L${w},${k}L${w},${h}L0,${h}Z" ${a} stroke-linejoin="round"/>` +
        `<path d="M${w - k},0L${w - k},${k}L${w},${k}" fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`
      );
    }
    case 'cloud': {
      const p = (x: number, y: number) => `${r(x * w)},${r(y * h)}`;
      return `<path d="M${p(0.25, 0.85)}C${p(0.05, 0.85)} ${p(0.02, 0.55)} ${p(0.18, 0.48)}C${p(0.12, 0.22)} ${p(0.38, 0.08)} ${p(0.5, 0.25)}C${p(0.6, 0.05)} ${p(0.88, 0.12)} ${p(0.84, 0.4)}C${p(1.02, 0.45)} ${p(1.0, 0.85)} ${p(0.78, 0.85)}Z" ${a} stroke-linejoin="round"/>`;
    }
    case 'send': {
      const k = signalPoint(w, h);
      return `<path d="M0,0L${r(w - k)},0L${w},${r(h / 2)}L${r(w - k)},${h}L0,${h}Z" ${a} stroke-linejoin="round"/>`;
    }
    case 'receive': {
      const k = signalPoint(w, h);
      return `<path d="M0,0L${w},0L${w},${h}L0,${h}L${r(k)},${r(h / 2)}Z" ${a} stroke-linejoin="round"/>`;
    }
    case 'text':
    case 'icon':
    case 'person':
      return '';
    default:
      return `<rect width="${w}" height="${h}" rx="${NODE_RADIUS}" ${a}/>`;
  }
}

function prefixIds(body: string, prefix: string): string {
  const ids = new Set<string>();
  body.replace(/\sid="([^"]+)"/g, (_, id) => {
    ids.add(id);
    return '';
  });
  let out = body;
  for (const id of ids) {
    const safe = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out
      .replace(new RegExp(`id="${safe}"`, 'g'), `id="${prefix}${id}"`)
      .replace(new RegExp(`url\\(#${safe}\\)`, 'g'), `url(#${prefix}${id})`)
      .replace(new RegExp(`href="#${safe}"`, 'g'), `href="#${prefix}${id}"`);
  }
  return out;
}

/**
 * The vendor's variant of an icon for dark backgrounds, where a set has them: AWS draws its general glyphs
 * (aws:user, aws:client, aws:internet...) and some group icons in Squid Ink (#232F3E), nearly invisible on a dark
 * theme, and ships `<name>-dark` versions in white. `logos:aws-*` names draw as AWS's icons, so they get them too.
 * Undefined when the name can't have one; whether it exists is the icon resolver's to say.
 */
export function darkIconVariant(name: string): string | undefined {
  const n = name.trim().toLowerCase();
  if (n.endsWith('-dark') || !/^(aws:|logos:aws-)[a-z0-9-]+$/.test(n)) return undefined;
  return `${n}-dark`;
}

/**
 * An icon as its vendor ships it, `size` square at (x, y). Unknown icons draw as a dashed "?" box when `report`
 * (the name was written in the source), and as nothing otherwise (a kind's own header icon the resolver lacks).
 */
function iconSvg(name: string, x: number, y: number, size: number, opts: RenderOptions, nodeId: string, color: string, t: Theme, report = true, radius = 0): string {
  const data = iconData(name, opts, t);
  if (!data) {
    if (!report) return '';
    opts.onMissingIcon?.(name, nodeId);
    return (
      `<rect x="${r(x + 0.75)}" y="${r(y + 0.75)}" width="${r(size - 1.5)}" height="${r(size - 1.5)}" rx="${Math.min(TILE_RADIUS, size / 4)}" fill="none" stroke="${color}" stroke-width="1.5" stroke-dasharray="4 3"/>` +
      `<text x="${r(x + size / 2)}" y="${r(y + size / 2)}" font-size="${Math.round(size / 2.4)}" fill="${color}" text-anchor="middle" dominant-baseline="central">?</text>`
    );
  }
  const seq = ++iconSeq;
  const body = prefixIds(data.body, `fdi${seq}-`);
  if (radius > 0) {
    const id = `fdc${seq}`;
    return (
      `<clipPath id="${id}"><rect x="${r(x)}" y="${r(y)}" width="${size}" height="${size}" rx="${radius}"/></clipPath>` +
      `<g clip-path="url(#${id})"><svg x="${r(x)}" y="${r(y)}" width="${size}" height="${size}" viewBox="0 0 ${data.width} ${data.height}" color="${color}">${body}</svg></g>`
    );
  }
  return `<svg x="${r(x)}" y="${r(y)}" width="${size}" height="${size}" viewBox="0 0 ${data.width} ${data.height}" color="${color}">${body}</svg>`;
}

function iconData(name: string, opts: RenderOptions, t: Theme) {
  const dark = t.dark ? darkIconVariant(name) : undefined;
  return (dark && opts.icons?.(dark)) || opts.icons?.(name);
}

/**
 * An icon node's figure, a 48 px slot at (x, y): official icons as shipped (AWS's square is the tile; Azure and
 * Google at 40), logos on a white tile with a hairline border, generic glyphs on a soft tile. A coloured node
 * puts a glyph on a tile of its color, and a logo on its fill.
 */
function iconFigure(n: DiagramNode, x: number, y: number, c: ReturnType<typeof nodeColors>, t: Theme, opts: RenderOptions): string {
  const name = n.icon ?? '';
  const S = ICON_SIZE;
  const style = iconStyle(name);
  if (!name || !iconData(name, opts, t)) return iconSvg(name, x, y, S, opts, n.id, c.colored ? c.stroke : t.text, t);
  if (style === 'official') {
    const size = officialIconSize(name, S);
    return iconSvg(name, x + (S - size) / 2, y + (S - size) / 2, size, opts, n.id, c.colored ? c.stroke : t.text, t);
  }
  if (style === 'glyph') {
    const fill = c.colored ? c.stroke : t.tileFill;
    const glyph = c.colored ? '#ffffff' : t.tileGlyph;
    return `<rect x="${r(x)}" y="${r(y)}" width="${S}" height="${S}" rx="${TILE_RADIUS}" fill="${fill}"/>` + iconSvg(name, x + 10, y + 10, 28, opts, n.id, glyph, t);
  }
  const fill = c.colored ? c.fill : t.brandTileFill;
  const stroke = c.colored ? c.stroke : t.brandTileStroke;
  return (
    `<rect x="${r(x + 0.5)}" y="${r(y + 0.5)}" width="${S - 1}" height="${S - 1}" rx="${TILE_RADIUS}" fill="${fill}" stroke="${stroke}" stroke-width="1"/>` +
    // One-color logos (simple-icons:) take the glyph color: on the brand tile, which stays white in the dark, that
    // has to be a dark ink, not the theme's light text.
    iconSvg(name, x + 10, y + 10, 28, opts, n.id, c.colored ? c.stroke : t.brandGlyph, t)
  );
}

/** An icon beside a shaped node's label: 20 px, AWS tiles clipped to radius 4, glyphs on a 20 px tile. */
function inlineIcon(n: DiagramNode, x: number, y: number, c: ReturnType<typeof nodeColors>, t: Theme, opts: RenderOptions): string {
  const name = n.icon ?? '';
  const S = INLINE_ICON;
  if (!iconData(name, opts, t)) return iconSvg(name, x, y, S, opts, n.id, c.colored ? c.stroke : t.text, t);
  const style = iconStyle(name);
  if (style === 'official') return iconSvg(name, x, y, S, opts, n.id, c.stroke, t, true, isTileIcon(name) ? 4 : 0);
  if (style === 'glyph') {
    const fill = c.colored ? c.stroke : t.tileFill;
    const glyph = c.colored ? '#ffffff' : t.tileGlyph;
    return `<rect x="${r(x)}" y="${r(y)}" width="${S}" height="${S}" rx="5" fill="${fill}"/>` + iconSvg(name, x + 3.5, y + 3.5, 13, opts, n.id, glyph, t);
  }
  return iconSvg(name, x + 1, y + 1, S - 2, opts, n.id, c.colored ? c.stroke : t.text, t);
}

/** A person: lucide's user-round at 40 px in a 48 px box, in the theme's figure color (or the node's color). */
function personFigure(cx: number, c: ReturnType<typeof nodeColors>, t: Theme): string {
  const color = c.colored ? c.stroke : t.person;
  const br = PERSON_BODY.r;
  return (
    `<circle cx="${r(cx)}" cy="${PERSON_HEAD.cy}" r="${PERSON_HEAD.r}" fill="none" stroke="${color}" stroke-width="3"/>` +
    `<path d="M${r(cx + br)},${PERSON_BODY.cy}A${br},${br} 0 0 0 ${r(cx - br)},${PERSON_BODY.cy}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round"/>`
  );
}

function textLines(lines: string[], x: number, y0: number, lineHeight: number, color: string, weight: number, size: number, anchor: 'middle' | 'start' = 'middle'): string {
  return lines
    .map(
      (l, i) =>
        `<text x="${r(x)}" y="${r(y0 + i * lineHeight + lineHeight / 2)}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}" dominant-baseline="central">${esc(l)}</text>`,
    )
    .join('');
}

/** Key badge colors (fill, text) in light and dark themes; mono draws them outlined in black. */
const BADGES: Record<string, { light: [string, string]; dark: [string, string] }> = {
  PK: { light: ['#fdf0c8', '#8a5300'], dark: ['#3b2f12', '#f5c451'] },
  FK: { light: ['#e0eafc', '#1f4fb4'], dark: ['#18264a', '#93b4f8'] },
  UK: { light: ['#ece6fb', '#5b33b6'], dark: ['#2a1c4d', '#c2b0f7'] },
};

/**
 * A table: a header band with its name (and icon), then one row per column: name on the left (bold for a primary
 * key), type right-aligned in mono, key badges at the far right, a note in small type under the row. Each row is a
 * `data-fd-kind="row"` element (`data-fd-id="table.row"`) inside the table's node, for the editor to hit-test.
 */
function renderTable(n: DiagramNode, box: Box, t: Theme, opts: RenderOptions): string {
  const geo = tableGeometry(n);
  const { w, h } = box;
  const c = nodeColors(n, t);
  const R = 6;
  const sw = t.nodeStrokeWidth;
  const headerFill = c.colored || n.fill ? c.fill : t.tileFill;
  const bodyFill = n.fill ? c.fill : t.nodeFill;
  const hh = Math.min(TABLE_HEADER, h);
  let s = `<g data-fd-kind="node" data-fd-id="${esc(n.id)}" data-fd-shape="table" transform="translate(${r(box.x)},${r(box.y)})">`;
  if (n.note || n.link) s += `<title>${esc([n.note, n.link].filter(Boolean).join('\n'))}</title>`;
  s += `<rect width="${w}" height="${h}" fill="transparent" data-fd-hit="1"/>`;
  s += `<rect width="${w}" height="${h}" rx="${R}" fill="${bodyFill}"/>`;
  s +=
    hh >= h
      ? `<rect width="${w}" height="${h}" rx="${R}" fill="${headerFill}"/>`
      : `<path d="M0,${R}A${R},${R} 0 0 1 ${R},0L${w - R},0A${R},${R} 0 0 1 ${w},${R}L${w},${hh}L0,${hh}Z" fill="${headerFill}"/>` +
        `<path d="M0,${hh}L${w},${hh}" stroke="${c.stroke}" stroke-width="${sw}"/>`;
  let tx = TABLE_PAD_X;
  if (n.icon) {
    s += inlineIcon(n, tx, (hh - TABLE_ICON) / 2, c, t, opts);
    tx += TABLE_ICON + TABLE_ICON_GAP;
  }
  s += `<text x="${tx}" y="${r(hh / 2)}" font-size="${TABLE_TITLE_SIZE}" font-weight="600" fill="${c.text}" dominant-baseline="central">${esc(n.label)}</text>`;
  const divider = t.dark ? 'rgba(255,255,255,0.07)' : t.name === 'mono' ? '#d0d0d0' : 'rgba(0,0,0,0.065)';
  geo.rows.forEach((g, i) => {
    const row = g.row;
    s += `<g data-fd-kind="row" data-fd-id="${esc(n.id + '.' + row.name)}" data-fd-table="${esc(n.id)}" data-fd-row="${esc(row.name)}">`;
    if (row.note) s += `<title>${esc(row.note)}</title>`;
    s += `<rect y="${g.y}" width="${w}" height="${g.h}" fill="transparent"/>`;
    if (i > 0) s += `<path d="M${sw / 2},${g.y}L${w - sw / 2},${g.y}" stroke="${divider}" stroke-width="1"/>`;
    s += `<text x="${TABLE_PAD_X}" y="${r(g.cy)}" font-size="${ROW_NAME_SIZE}" font-weight="${row.pk ? 600 : 400}" fill="${c.text}" dominant-baseline="central" xml:space="preserve">${esc(row.name)}</text>`;
    if (g.type) {
      const base = esc(g.type.replace(/\?$/, ''));
      const q = row.nullable ? `<tspan fill="${t.mutedText}" opacity="0.7">?</tspan>` : '';
      s += `<text x="${r(geo.typeRight)}" y="${r(g.cy)}" font-family="${esc(t.monoFont)}" font-size="${ROW_TYPE_SIZE}" fill="${t.mutedText}" text-anchor="end" dominant-baseline="central" xml:space="preserve">${base}${q}</text>`;
    }
    let bx = geo.badgeX;
    for (const b of g.badges) {
      const col = BADGES[b.text];
      const mono = t.name === 'mono';
      const [fill, ink] = mono ? ['#ffffff', '#000000'] : t.dark ? col.dark : col.light;
      s +=
        `<rect x="${r(bx)}" y="${r(g.cy - BADGE_H / 2)}" width="${b.w}" height="${BADGE_H}" rx="3.5" fill="${fill}"${mono ? ' stroke="#000000" stroke-width="0.75"' : ''}/>` +
        `<text x="${r(bx + b.w / 2)}" y="${r(g.cy)}" font-size="${BADGE_SIZE}" font-weight="600" letter-spacing="0.3" fill="${ink}" text-anchor="middle" dominant-baseline="central">${b.text}</text>`;
      bx += b.w + BADGE_GAP;
    }
    g.noteLines.forEach((l, k) => {
      s += `<text x="${TABLE_PAD_X}" y="${r(g.cy + 14 + k * ROW_NOTE_LINE)}" font-size="${ROW_NOTE_SIZE}" fill="${t.mutedText}" dominant-baseline="central">${esc(l)}</text>`;
    });
    s += '</g>';
  });
  s += `<rect x="${sw / 2}" y="${sw / 2}" width="${r(w - sw)}" height="${r(h - sw)}" rx="${R}" fill="none" stroke="${c.stroke}" stroke-width="${sw}"/>`;
  return s + '</g>';
}

/**
 * A UML class: a name compartment (stereotype in «», the name bold, italic when abstract), then fields, then
 * methods, each member as `+ name(params): type` with the type muted; static members underlined, abstract ones in
 * italics. Members are `data-fd-kind="row"` elements, as a table's rows are.
 */
function renderClass(n: DiagramNode, box: Box, t: Theme, opts: RenderOptions): string {
  const geo = classGeometry(n);
  const { w, h } = box;
  const c = nodeColors(n, t);
  const R = CLASS_RADIUS;
  const sw = t.nodeStrokeWidth;
  const headerFill = c.colored || n.fill ? c.fill : t.tileFill;
  const bodyFill = n.fill ? c.fill : t.nodeFill;
  const hh = Math.min(geo.header, h);
  const abstract = n.stereotype === 'abstract';
  let s = `<g data-fd-kind="node" data-fd-id="${esc(n.id)}" data-fd-shape="class" transform="translate(${r(box.x)},${r(box.y)})">`;
  if (n.note || n.link) s += `<title>${esc([n.note, n.link].filter(Boolean).join('\n'))}</title>`;
  s += `<rect width="${w}" height="${h}" fill="transparent" data-fd-hit="1"/>`;
  s += `<rect width="${w}" height="${h}" rx="${R}" fill="${bodyFill}"/>`;
  s +=
    hh >= h
      ? `<rect width="${w}" height="${h}" rx="${R}" fill="${headerFill}"/>`
      : `<path d="M0,${R}A${R},${R} 0 0 1 ${R},0L${w - R},0A${R},${R} 0 0 1 ${w},${R}L${w},${hh}L0,${hh}Z" fill="${headerFill}"/>`;
  const nameW = textWidth(n.label, CLASS_NAME_SIZE, true);
  const iconW = n.icon ? 28 : 0;
  const nameX = w / 2 - (nameW + iconW) / 2 + iconW;
  const nameCy = hh - 9 - 9;
  if (geo.stereotype)
    s += `<text x="${r(w / 2)}" y="${r(nameCy - 16)}" font-size="${CLASS_STEREO_SIZE}" fill="${t.mutedText}" text-anchor="middle" dominant-baseline="central">«${esc(geo.stereotype)}»</text>`;
  if (n.icon) s += inlineIcon(n, nameX - iconW, nameCy - 10, c, t, opts);
  s += `<text x="${r(nameX)}" y="${r(nameCy)}" font-size="${CLASS_NAME_SIZE}" font-weight="600"${abstract ? ' font-style="italic"' : ''} fill="${c.text}" dominant-baseline="central" xml:space="preserve">${esc(n.label)}</text>`;
  for (const y of geo.dividers) s += `<path d="M0,${y}L${w},${y}" stroke="${c.stroke}" stroke-width="${sw}"/>`;
  const anyVis = geo.members.some((m) => m.row.visibility);
  for (const m of geo.members) {
    const row = m.row;
    const txt = memberText(row);
    s += `<g data-fd-kind="row" data-fd-id="${esc(n.id + '.' + row.name)}" data-fd-table="${esc(n.id)}" data-fd-row="${esc(row.name)}">`;
    if (row.note) s += `<title>${esc(row.note)}</title>`;
    s += `<rect y="${m.y}" width="${w}" height="${m.h}" fill="transparent"/>`;
    if (row.visibility)
      s += `<text x="${CLASS_PAD_X}" y="${r(m.cy)}" font-family="${esc(t.monoFont)}" font-size="${MEMBER_SIZE}" fill="${t.mutedText}" dominant-baseline="central">${esc(row.visibility)}</text>`;
    const style = `${row.abstract ? ' font-style="italic"' : ''}${row.static ? ' text-decoration="underline"' : ''}`;
    s += `<text x="${CLASS_PAD_X + (anyVis ? VIS_W : 0)}" y="${r(m.cy)}" font-size="${MEMBER_SIZE}" fill="${c.text}" dominant-baseline="central" xml:space="preserve"${style}>${esc(txt.name)}${txt.rest ? `<tspan fill="${t.mutedText}">${esc(txt.rest)}</tspan>` : ''}</text>`;
    m.noteLines.forEach((l, k) => {
      s += `<text x="${CLASS_PAD_X + (anyVis ? VIS_W : 0)}" y="${r(m.cy + 14 + k * MEMBER_NOTE_LINE)}" font-size="${MEMBER_NOTE_SIZE}" fill="${t.mutedText}" dominant-baseline="central">${esc(l)}</text>`;
    });
    s += '</g>';
  }
  s += `<rect x="${sw / 2}" y="${sw / 2}" width="${r(w - sw)}" height="${r(h - sw)}" rx="${R}" fill="none" stroke="${c.stroke}" stroke-width="${sw}"/>`;
  return s + '</g>';
}

/** A pseudo-state of a state machine or a marker of an activity diagram (the same UML notation): start dot, final bullseye, history circle, fork/join bar. */
function renderPseudo(n: DiagramNode, box: Box, t: Theme): string {
  const { w, h } = box;
  const c = nodeColors(n, t);
  // Solid ink: a fill names its color the way `color` does (a palette name means its strong stroke, not its tint).
  const ink = n.fill ? lineColor(n.fill, c.fill, t) : c.colored ? c.stroke : t.text;
  const cx = w / 2;
  const cy = h / 2;
  const rad = Math.min(w, h) / 2;
  let s = `<g data-fd-kind="node" data-fd-id="${esc(n.id)}" data-fd-shape="${n.shape}" transform="translate(${r(box.x)},${r(box.y)})">`;
  if (n.note || n.link) s += `<title>${esc([n.note, n.link].filter(Boolean).join('\n'))}</title>`;
  s += `<rect width="${w}" height="${h}" fill="transparent" data-fd-hit="1"/>`;
  switch (n.shape) {
    case 'start':
      s += `<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(rad - 2)}" fill="${ink}"/>`;
      break;
    case 'final':
      s += `<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(rad - 1)}" fill="${t.background}" stroke="${ink}" stroke-width="1.75"/>`;
      s += `<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(rad - 6)}" fill="${ink}"/>`;
      break;
    case 'bar':
      s += `<rect width="${w}" height="${h}" rx="2" fill="${ink}"/>`;
      break;
    default:
      s += `<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(rad - 1)}" fill="${c.fill}" stroke="${c.stroke}" stroke-width="${t.nodeStrokeWidth}"/>`;
      s += `<text x="${r(cx)}" y="${r(cy)}" font-size="12" font-weight="600" fill="${c.text}" text-anchor="middle" dominant-baseline="central">${n.shape === 'deep-history' ? 'H*' : 'H'}</text>`;
  }
  return s + '</g>';
}

export function renderNode(n: DiagramNode, box: Box, t: Theme, opts: RenderOptions): string {
  if (n.shape === 'table') return renderTable(n, box, t, opts);
  if (n.shape === 'class') return renderClass(n, box, t, opts);
  if (n.shape === 'start' || n.shape === 'final' || n.shape === 'bar' || n.shape === 'history' || n.shape === 'deep-history') return renderPseudo(n, box, t);
  if (n.c4) return renderC4Node(n, n.c4, box, t);
  const geo = nodeGeometry(n);
  const { lines, sub, fontSize, lineHeight } = geo;
  const { w, h } = box;
  const c = nodeColors(n, t);
  let s = `<g data-fd-kind="node" data-fd-id="${esc(n.id)}" transform="translate(${r(box.x)},${r(box.y)})">`;
  if (n.note || n.link) s += `<title>${esc([n.note, n.link].filter(Boolean).join('\n'))}</title>`;
  // invisible hit area so the whole box is clickable/draggable
  s += `<rect width="${w}" height="${h}" fill="transparent" data-fd-hit="1"/>`;
  const labelsBelow = (top: number) => {
    let out = textLines(lines, w / 2, top, lineHeight, c.text, 500, fontSize);
    if (sub.length) out += textLines(sub, w / 2, top + lines.length * lineHeight + 1, SUB_LINE_HEIGHT, t.mutedText, 400, SUB_SIZE);
    return out;
  };
  if (n.shape === 'icon') {
    s += iconFigure(n, (w - ICON_SIZE) / 2, 0, c, t, opts);
    s += labelsBelow(ICON_SIZE + ICON_LABEL_GAP);
  } else if (n.shape === 'person') {
    s += personFigure(w / 2, c, t);
    s += labelsBelow(PERSON_FIGURE + ICON_LABEL_GAP);
  } else if (n.shape === 'choice') {
    // Drawn in the line color, so the small diamond reads as part of the flow; its label beside or above it.
    const k = PSEUDO.choice / 2 - 0.75;
    const cg = choiceGeometry(n);
    const [cx, cy] = [w / 2, h / 2];
    s += `<path d="M${r(cx)},${r(cy - k)}L${r(cx + k)},${r(cy)}L${r(cx)},${r(cy + k)}L${r(cx - k)},${r(cy)}Z" fill="${c.fill}" stroke="${c.colored ? c.stroke : t.edge}" stroke-width="1.5" stroke-linejoin="round"/>`;
    s += textLines(lines, cg.labelX, cg.labelTop, lineHeight, c.text, 500, fontSize, cg.anchor);
    if (sub.length) s += textLines(sub, cg.labelX, cg.labelTop + lines.length * lineHeight + 1, SUB_LINE_HEIGHT, t.mutedText, 400, SUB_SIZE, cg.anchor);
  } else {
    // A state's activity lines (`entry / …`) go under a divider; the label centers in the room above them.
    const act = activityHeight(n);
    s += shapePath(n.shape, w, h, c.fill, c.stroke, t.nodeStrokeWidth);
    if (act) {
      const y0 = h - act;
      s += `<path d="M0,${r(y0)}L${w},${r(y0)}" stroke="${c.stroke}" stroke-width="${t.nodeStrokeWidth}"/>`;
      n.rows!.forEach((row, i) => {
        s += `<g data-fd-kind="row" data-fd-id="${esc(n.id + '.' + row.name)}" data-fd-table="${esc(n.id)}" data-fd-row="${esc(row.name)}">`;
        s += `<rect y="${r(y0 + 6 + i * ACTIVITY_LINE)}" width="${w}" height="${ACTIVITY_LINE}" fill="transparent"/>`;
        s += `<text x="14" y="${r(y0 + 6 + i * ACTIVITY_LINE + ACTIVITY_LINE / 2)}" font-size="${ACTIVITY_SIZE}" fill="${t.mutedText}" dominant-baseline="central" xml:space="preserve">${esc(row.name)}</text></g>`;
      });
    }
    const bodyH = h - act;
    let cy = bodyH / 2;
    if (n.shape === 'cylinder') cy = bodyH / 2 + cylinderLid(h) / 2;
    if (n.shape === 'document') cy = h / 2 - 3;
    if (n.shape === 'note') cy = h / 2 + 1;
    // A cloud's body runs from the dip between its top bumps (a quarter down) to its flat bottom.
    if (n.shape === 'cloud') cy = h * 0.55;
    // A queue's right end shows its back cap: center content in the body in front of it.
    const cx = n.shape === 'queue' ? (w - queueCap(w)) / 2 : w / 2;
    const weight = n.shape === 'note' ? 400 : 500;
    const blockH = lines.length * lineHeight + (sub.length ? 2 + sub.length * SUB_LINE_HEIGHT : 0);
    const top = cy - blockH / 2;
    const subTop = top + lines.length * lineHeight + 2;
    if (n.icon) {
      // Icon and label are centered as a unit; the label is anchored at its start right after the icon,
      // so a font wider than measured overflows to the right instead of overlapping the icon.
      const tw = Math.max(0, ...lines.map((l) => textWidth(l, fontSize)), ...sub.map((l) => textWidth(l, SUB_SIZE)));
      const total = INLINE_ICON + INLINE_ICON_GAP + tw;
      const x0 = Math.max(10, cx - total / 2);
      const iconY = lines.length ? top + (lines.length * lineHeight) / 2 - INLINE_ICON / 2 : cy - INLINE_ICON / 2;
      s += inlineIcon(n, x0, sub.length ? cy - INLINE_ICON / 2 : iconY, c, t, opts);
      s += textLines(lines, x0 + INLINE_ICON + INLINE_ICON_GAP, top, lineHeight, c.text, weight, fontSize, 'start');
      if (sub.length) s += textLines(sub, x0 + INLINE_ICON + INLINE_ICON_GAP, subTop, SUB_LINE_HEIGHT, t.mutedText, 400, SUB_SIZE, 'start');
    } else {
      s += textLines(lines, cx, top, lineHeight, c.text, weight, fontSize);
      if (sub.length) s += textLines(sub, cx, subTop, SUB_LINE_HEIGHT, t.mutedText, 400, SUB_SIZE);
    }
  }
  return s + '</g>';
}
