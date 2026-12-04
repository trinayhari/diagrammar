/**
 * Excalidraw export: a laid-out diagram as an `.excalidraw` scene (JSON) with shapes, labels bound
 * to their containers, arrows bound to the shapes they connect, and groups as rectangles (or frames). A layout with
 * extras (a sequence diagram) also gets its lifelines, bars, frames, notes and badges, with free (unbound) arrows.
 */
import { INLINE_ICON, INLINE_ICON_GAP, choiceGeometry, edgeLabelText, nodeGeometry, layoutBounds } from '../layout.js';
import { C4_HEAD_R, c4Colors, c4Geometry } from '../c4/model.js';
import { branchColors, branchWidth, rootColors, topicColorName, topicGeometry } from '../mindmap/style.js';
import type { ArrowHead, Box, Diagram, DiagramNode, IconResolver, Layout, LayoutExtras, Point } from '../types.js';
import { textWidth } from '../measure.js';
import { TABLE_HEADER, TABLE_PAD_X, monoWidth, tableGeometry } from '../table.js';
import { paletteColor } from '../colors.js';
import { edgeColor, guideColor, lineColor, type Theme } from '../style.js';
import { BADGE_R, FRAME_LABEL_SIZE, FRAME_OP_SIZE, MSG_SIZE, NOTE_SIZE, messageLines } from '../sequence/layout.js';
import { isAcross, laneHeader } from '../activity/layout.js';
import { base64Encode, cssOr, groupColors, groupDepth, hash32, iconSvgDocument, nodeColors, opaque } from './common.js';
import { CLASS_PAD_X, VIS_W, classGeometry, memberText } from '../class.js';
import { PSEUDO } from '../outline.js';
import { isRegion } from '../render.js';

export interface ExcalidrawExportOptions {
  /** Embed icons as images: icon nodes become an image with a label below, shaped nodes get a small one beside their label. */
  icons?: IconResolver;
  /** Theme whose colors are used (defaults to the diagram's). */
  theme?: string;
  /** Draw top-level groups as Excalidraw frames instead of rectangles (nested groups stay rectangles). */
  frames?: boolean;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type El = Record<string, any>;

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** Valid fractional-index keys in increasing order: a0..az, b00..bzz, c000... */
function fractionalIndex(i: number): string {
  if (i < 62) return 'a' + DIGITS[i];
  i -= 62;
  if (i < 62 * 62) return 'b' + DIGITS[Math.floor(i / 62)] + DIGITS[i % 62];
  i -= 62 * 62;
  return 'c' + DIGITS[Math.floor(i / 3844) % 62] + DIGITS[Math.floor(i / 62) % 62] + DIGITS[i % 62];
}

/** Font size of labels beside an inline icon: Diagrammar's own, so label and icon fit the box the layout made. */
const INLINE_LABEL_SIZE = 14;

const ARROWHEADS: Record<ArrowHead, string | null> = {
  none: null,
  arrow: 'triangle',
  open: 'arrow',
  diamond: 'diamond',
  circle: 'circle_outline',
  // Excalidraw's crow's feet have no "zero or" forms: the closest it draws.
  one: 'crowfoot_one',
  'zero-or-one': 'crowfoot_one',
  many: 'crowfoot_many',
  'one-or-many': 'crowfoot_one_or_many',
  'zero-or-many': 'crowfoot_many',
  triangle: 'triangle_outline',
  'hollow-diamond': 'diamond_outline',
};

/** Key badge text colors (light, dark), as Diagrammar draws them. */
const BADGE_INK: Record<string, [string, string]> = { PK: ['#8a5300', '#f5c451'], FK: ['#1f4fb4', '#93b4f8'], UK: ['#5b33b6', '#c2b0f7'] };

/** Export a laid-out diagram as an Excalidraw scene (pretty-printed JSON string). */
export function exportExcalidraw(diagram: Diagram, layout: Layout, opts: ExcalidrawExportOptions = {}): string {
  const themeName = opts.theme ?? diagram.theme;
  const sketch = themeName === 'sketch';
  const fontFamily = sketch ? 1 : 2;
  const roughness = sketch ? 1 : 0;
  const bgTheme = nodeColors({} as DiagramNode, themeName).theme;
  const b = layoutBounds(layout);
  const titleH = diagram.title ? 44 : 0;
  const ox = -b.x;
  const oy = titleH - b.y;
  const abs = (p: Point) => ({ x: Math.round((p.x + ox) * 10) / 10, y: Math.round((p.y + oy) * 10) / 10 });
  const elements: El[] = [];
  const files: Record<string, El> = {};
  const byId = new Map<string, El>();
  const uid = (kind: string, id: string) => `${kind}-${id}`.replace(/[^A-Za-z0-9_-]/g, '_') + '-' + hash32(kind + id).toString(36);

  const base = (id: string, type: string, box: Box, extra: El = {}): El => {
    const seed = hash32(id) % 2147483647;
    const el: El = {
      id,
      type,
      x: box.x,
      y: box.y,
      width: box.w,
      height: box.h,
      angle: 0,
      strokeColor: '#1e1e1e',
      backgroundColor: 'transparent',
      fillStyle: 'solid',
      strokeWidth: 1,
      strokeStyle: 'solid',
      roughness,
      opacity: 100,
      groupIds: [],
      frameId: null,
      roundness: null,
      seed,
      version: 1,
      versionNonce: (seed * 7 + 13) % 2147483647,
      isDeleted: false,
      boundElements: [],
      updated: 1,
      link: null,
      locked: false,
      ...extra,
    };
    byId.set(id, el);
    elements.push(el);
    return el;
  };

  const text = (id: string, content: string, center: Point, opt: { size?: number; color: string; container?: string; align?: 'left' | 'center' | 'right'; valign?: 'top' | 'middle'; topLeft?: Point }) => {
    const size = opt.size ?? 16;
    const lines = content.split('\n');
    const w = Math.ceil(Math.max(...lines.map((l) => textWidth(l, size))) + 2);
    const h = Math.ceil(lines.length * size * 1.25);
    const box = opt.topLeft ? { x: opt.topLeft.x, y: opt.topLeft.y, w, h } : { x: center.x - w / 2, y: center.y - h / 2, w, h };
    const el = base(id, 'text', box, {
      strokeColor: opt.color,
      text: content,
      originalText: content,
      fontSize: size,
      fontFamily,
      textAlign: opt.align ?? 'center',
      verticalAlign: opt.valign ?? 'middle',
      containerId: opt.container ?? null,
      autoResize: true,
      lineHeight: 1.25,
    });
    if (opt.container) byId.get(opt.container)!.boundElements.push({ type: 'text', id });
    return el;
  };

  if (diagram.title) text(uid('title', 'title'), diagram.title, { x: 0, y: 0 }, { size: 24, color: bgTheme.text, align: 'left', topLeft: { x: 0, y: 0 } });

  // Groups (outermost first, so they sit behind)
  const frameOf = new Map<string, string>();
  const sortedGroups = [...diagram.groups].sort((a, c) => groupDepth(diagram.groups, a.id) - groupDepth(diagram.groups, c.id));
  for (const g of sortedGroups) {
    const box = layout.groups[g.id];
    if (!box) continue;
    const depth = groupDepth(diagram.groups, g.id);
    const c = groupColors(g, depth, themeName);
    const p = abs(box);
    const id = uid('group', g.id);
    if (opts.frames && depth === 0) {
      base(id, 'frame', { x: p.x, y: p.y, w: box.w, h: box.h }, { name: g.label, strokeColor: '#bbb', strokeWidth: 2 });
      frameOf.set(g.id, id);
      continue;
    }
    const top = topGroup(diagram, g.id);
    if (diagram.kind === 'activity' && g.lane) {
      // A swimlane: a square band, and its title centred in a shaded header cell at the band's start.
      const hs = laneHeader(diagram).size;
      const across = isAcross(diagram);
      const head = across ? { x: p.x, y: p.y, w: hs, h: box.h } : { x: p.x, y: p.y, w: box.w, h: hs };
      base(id, 'rectangle', { x: p.x, y: p.y, w: box.w, h: box.h }, { strokeColor: opaque(c.stroke), backgroundColor: 'transparent', roundness: null, strokeWidth: 1 });
      base(uid('lanehead', g.id), 'rectangle', head, { strokeColor: opaque(c.stroke), backgroundColor: c.fill ? opaque(c.fill) : 'transparent', roundness: null, strokeWidth: 1 });
      text(uid('grouplabel', g.id), g.label, { x: head.x + head.w / 2, y: head.y + head.h / 2 }, { size: 13, color: opaque(c.text), container: uid('lanehead', g.id) });
      continue;
    }
    // A state machine's concurrent region is dashed and unfilled, as the SVG draws it.
    const region = diagram.kind === 'state' && isRegion(diagram, g);
    base(id, 'rectangle', { x: p.x, y: p.y, w: box.w, h: box.h }, {
      strokeColor: opaque(c.stroke),
      backgroundColor: c.fill && !region ? opaque(c.fill) : 'transparent',
      strokeStyle: c.dashed || region ? 'dashed' : 'solid',
      roundness: c.radius ? { type: 3 } : null,
      frameId: top && frameOf.get(top) ? frameOf.get(top) : null,
    });
    text(uid('grouplabel', g.id), g.label, { x: 0, y: 0 }, { size: 13, color: opaque(c.text), align: 'left', topLeft: { x: p.x + 12, y: p.y + 9 } }).frameId = top && frameOf.get(top) ? frameOf.get(top) : null;
  }
  const frameFor = (parent: string | null) => {
    const top = parent ? topGroup(diagram, parent) : null;
    return top ? frameOf.get(top) ?? null : null;
  };

  // Nodes
  const nodeEl = new Map<string, string>();
  /**
   * Draw a node at `box`; `key` names its elements: the node's id, or a copy's (a sequence head drawn again at the
   * foot of its lifeline). Returns the element arrows bind to.
   */
  const drawNode = (n: DiagramNode, box: Box, key: string): string => {
    const c = nodeColors(n, themeName);
    const p = abs(box);
    const id = uid('node', key);
    const geo = nodeGeometry(n);
    const label = geo.lines.join('\n');
    const frameId = frameFor(n.parent);
    const style = { strokeColor: opaque(c.stroke), backgroundColor: opaque(c.fill), strokeWidth: 2, frameId, link: n.link ?? null };
    if (n.shape === 'table') {
      // A rectangle for the whole table (arrows bind to it), the header band and its title, a name, type and key
      // text per row (and its note), all in one group so it moves as one.
      const g = tableGeometry(n);
      const gid = 'g-' + id;
      const muted = opaque(c.theme.mutedText);
      const header = opaque(c.colored || n.fill ? c.fill : c.theme.tileFill);
      const own = { groupIds: [gid], frameId };
      base(id, 'rectangle', { x: p.x, y: p.y, w: box.w, h: box.h }, { ...style, backgroundColor: opaque(n.fill ? c.fill : c.theme.nodeFill), strokeWidth: 1, groupIds: [gid] });
      base(uid('header', n.id), 'rectangle', { x: p.x, y: p.y, w: box.w, h: Math.min(TABLE_HEADER, box.h) }, { ...style, backgroundColor: header, strokeWidth: 1, link: null, groupIds: [gid] });
      const free = (key: string, content: string, x: number, cy: number, o: { size: number; color: string; align?: 'left' | 'right'; family?: number }) => {
        // Excalidraw clips text to its element's width: measure mono (Cascadia) text as mono.
        const w = Math.ceil((o.family === 3 ? monoWidth(content, o.size) : textWidth(content, o.size)) + 2);
        const el = text(uid(key, n.id), content, { x: 0, y: 0 }, { size: o.size, color: o.color, align: o.align ?? 'left', topLeft: { x: o.align === 'right' ? x - w : x, y: cy - (o.size * 1.25) / 2 } });
        if (o.family) Object.assign(el, { fontFamily: o.family, width: w });
        Object.assign(el, own);
        return el;
      };
      free('tabletitle', n.label, p.x + TABLE_PAD_X, p.y + Math.min(TABLE_HEADER, box.h) / 2, { size: 14, color: opaque(c.text) });
      g.rows.forEach((r, i) => {
        const cy = p.y + r.cy;
        const k = `${i}-${r.row.name}`;
        free(`rowname-${k}`, r.row.name, p.x + TABLE_PAD_X, cy, { size: 13, color: opaque(c.text) });
        if (r.type) free(`rowtype-${k}`, r.type, p.x + g.typeRight, cy, { size: 12, color: muted, align: 'right', family: sketch ? undefined : 3 });
        let bx = p.x + g.badgeX;
        for (const b of r.badges) {
          free(`rowkey-${k}-${b.text}`, b.text, bx, cy, { size: 10, color: BADGE_INK[b.text] ? (c.theme.dark ? BADGE_INK[b.text][1] : BADGE_INK[b.text][0]) : muted });
          bx += b.w + 3;
        }
        if (r.noteLines.length) free(`rownote-${k}`, r.noteLines.join('\n'), p.x + TABLE_PAD_X, cy + 14, { size: 11, color: muted });
      });
      return id;
    }
    if (n.shape === 'class') {
      // A UML class: the box (arrows bind to it), the name compartment and its «stereotype» and name, a divider
      // over each compartment, a text per member; one group, so it moves as one.
      const g = classGeometry(n);
      const gid = 'g-' + id;
      const muted = opaque(c.theme.mutedText);
      const own = { groupIds: [gid], frameId };
      base(id, 'rectangle', { x: p.x, y: p.y, w: box.w, h: box.h }, { ...style, backgroundColor: opaque(n.fill ? c.fill : c.theme.nodeFill), strokeWidth: 1, groupIds: [gid] });
      base(uid('header', n.id), 'rectangle', { x: p.x, y: p.y, w: box.w, h: Math.min(g.header, box.h) }, { ...style, backgroundColor: opaque(c.colored || n.fill ? c.fill : c.theme.tileFill), strokeWidth: 1, link: null, groupIds: [gid] });
      const free = (key: string, content: string, x: number, cy: number, o: { size: number; color: string; align?: 'left' | 'center' }) => {
        const w = Math.ceil(textWidth(content, o.size) + 2);
        const el = text(uid(key, n.id), content, { x: 0, y: 0 }, { size: o.size, color: o.color, align: o.align ?? 'left', topLeft: { x: o.align === 'center' ? x - w / 2 : x, y: cy - (o.size * 1.25) / 2 } });
        Object.assign(el, own);
        return el;
      };
      const nameCy = p.y + g.header - 18;
      if (g.stereotype) free('stereotype', `«${g.stereotype}»`, p.x + box.w / 2, nameCy - 16, { size: 11, color: muted, align: 'center' });
      free('classname', n.label, p.x + box.w / 2, nameCy, { size: 14, color: opaque(c.text), align: 'center' });
      g.dividers.forEach((y, k) => {
        if (k === 0 && y === g.header) return; // the header's own border
        base(uid(`divider-${k}`, n.id), 'line', { x: p.x, y: p.y + y, w: box.w, h: 0 }, { ...own, strokeColor: opaque(c.stroke), points: [[0, 0], [box.w, 0]], lastCommittedPoint: null, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: null, roundness: null });
      });
      const anyVis = g.members.some((m) => m.row.visibility);
      g.members.forEach((m, i) => {
        const t = memberText(m.row);
        const line = `${m.row.visibility ? m.row.visibility + ' ' : anyVis ? '  ' : ''}${t.name}${t.rest}`;
        const el = free(`member-${i}-${m.row.name}`, line, p.x + CLASS_PAD_X, p.y + m.cy, { size: 13, color: opaque(c.text) });
        // Excalidraw has no underline: a static member is marked with "$" (Mermaid's notation), abstract with "*".
        if (m.row.static || m.row.abstract) el.text = el.originalText = line + (m.row.static ? ' $' : '') + (m.row.abstract ? ' *' : '');
        if (m.noteLines.length) free(`membernote-${i}`, m.noteLines.join('\n'), p.x + CLASS_PAD_X + (anyVis ? VIS_W : 0), p.y + m.cy + 14, { size: 11, color: muted });
      });
      return id;
    }
    if (n.shape === 'start' || n.shape === 'final' || n.shape === 'history' || n.shape === 'deep-history' || n.shape === 'bar') {
      // Pseudo-states (and an activity's markers): a filled dot, a ring around a dot, an "H" circle, a filled bar.
      const ink = opaque(n.fill ? lineColor(n.fill, c.fill, c.theme) : c.colored ? c.stroke : c.theme.text);
      const fill = { ...style, strokeColor: ink, backgroundColor: ink, strokeWidth: 1 };
      if (n.shape === 'bar') return base(id, 'rectangle', { x: p.x, y: p.y, w: box.w, h: box.h }, fill).id;
      if (n.shape === 'start') return base(id, 'ellipse', { x: p.x + 2, y: p.y + 2, w: box.w - 4, h: box.h - 4 }, fill).id;
      if (n.shape === 'final') {
        const gid = 'g-' + id;
        base(id, 'ellipse', { x: p.x, y: p.y, w: box.w, h: box.h }, { ...style, strokeColor: ink, backgroundColor: 'transparent', groupIds: [gid] });
        base(uid('dot', key), 'ellipse', { x: p.x + 6, y: p.y + 6, w: box.w - 12, h: box.h - 12 }, { ...fill, groupIds: [gid] });
        return id;
      }
      base(id, 'ellipse', { x: p.x, y: p.y, w: box.w, h: box.h }, style);
      text(uid('label', key), n.shape === 'deep-history' ? 'H*' : 'H', { x: p.x + box.w / 2, y: p.y + box.h / 2 }, { size: 13, color: opaque(c.text), container: id }).frameId = frameId;
      return id;
    }
    if (n.shape === 'choice') {
      // A small diamond, its label (when it has one) beside or above it, as Diagrammar draws it.
      const k = PSEUDO.choice;
      const gid = 'g-' + id;
      const cg = choiceGeometry(n);
      base(id, 'diamond', { x: p.x + box.w / 2 - k / 2, y: p.y + box.h / 2 - k / 2, w: k, h: k }, { ...style, roundness: { type: 2 }, groupIds: [gid] });
      if (label) {
        const tw = Math.max(...geo.lines.map((l) => textWidth(l, 13)));
        const cx = cg.anchor === 'start' ? p.x + cg.labelX + tw / 2 : p.x + cg.labelX;
        text(uid('label', key), label, { x: cx, y: p.y + cg.labelTop + (geo.lines.length * 16) / 2 }, { size: 13, color: opaque(c.text) }).groupIds = [gid];
      }
      return id;
    }
    const iconData = n.icon && n.shape !== 'person' ? opts.icons?.(n.icon) : undefined;
    let fileId = '';
    if (iconData) {
      fileId = 'icon-' + hash32(n.icon! + '|' + c.stroke).toString(36);
      const svg = iconSvgDocument(iconData, c.stroke === c.theme.nodeStroke ? c.theme.text : c.stroke);
      files[fileId] ??= { mimeType: 'image/svg+xml', id: fileId, dataURL: 'data:image/svg+xml;base64,' + base64Encode(svg), created: 1, lastRetrieved: 1 };
    }
    if (n.c4) {
      // A C4 element: its body in the C4 colors with the name, the type line and the description inside.
      const el = n.c4;
      const cc = c4Colors(n, el, bgTheme);
      const g = c4Geometry(n, el);
      const gid = 'g-' + id;
      const body = { x: p.x, y: p.y + g.bodyTop, w: box.w, h: box.h - g.bodyTop };
      const shape = { strokeColor: opaque(cc.stroke), backgroundColor: opaque(cc.fill), strokeWidth: 1, frameId, link: n.link ?? null, groupIds: [gid] };
      base(id, 'rectangle', body, { ...shape, roundness: { type: 3 } });
      if (el.type === 'person') base(uid('head', key), 'ellipse', { x: p.x + box.w / 2 - C4_HEAD_R, y: p.y, w: 2 * C4_HEAD_R, h: 2 * C4_HEAD_R }, shape);
      const content = [g.name.join('\n'), g.type.join('\n'), ...(g.desc.length ? ['', g.desc.join('\n')] : [])].join('\n');
      const t = text(uid('label', key), content, { x: p.x + box.w / 2, y: body.y + body.h / 2 + (el.type === 'person' ? 6 : 0) }, { size: 13, color: opaque(cc.text), container: id });
      t.frameId = frameId;
      t.groupIds = [gid];
      return id;
    }
    if (n.topic && !n.attrs.shape) {
      // A mind map topic: the central topic and branches as filled boxes, subtopics as text on an underline.
      const g = topicGeometry(n);
      const bc = branchColors(topicColorName(diagram, n), bgTheme);
      if (g.style === 'leaf') {
        const gid = 'g-' + id;
        const y = p.y + box.h - 1;
        base(uid('underline', key), 'line', { x: p.x, y, w: box.w, h: 0 }, { strokeColor: opaque(bc.line), strokeWidth: 2, points: [[0, 0], [box.w, 0]], lastCommittedPoint: null, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: null, groupIds: [gid], frameId });
        const t = text(id, g.lines.join('\n'), { x: p.x + box.w / 2, y: p.y + (box.h - 2) / 2 }, { size: g.fontSize, color: opaque(bgTheme.text) });
        t.groupIds = [gid];
        t.frameId = frameId;
      } else {
        const rc = g.style === 'root' ? rootColors(n, bgTheme) : { fill: bc.fill, stroke: bc.line, text: bgTheme.text, strokeWidth: 2 };
        base(id, 'rectangle', { x: p.x, y: p.y, w: box.w, h: box.h }, { strokeColor: opaque(rc.stroke), backgroundColor: opaque(rc.fill), strokeWidth: 2, roundness: { type: 3 }, frameId, link: n.link ?? null });
        text(uid('label', key), g.lines.join('\n'), { x: p.x + box.w / 2, y: p.y + box.h / 2 }, { size: g.fontSize, color: opaque(rc.text), container: id }).frameId = frameId;
      }
      return id;
    }
    if (iconData && n.shape === 'icon') {
      const gid = 'g-' + id;
      base(id, 'image', { x: p.x + (box.w - 48) / 2, y: p.y, w: 48, h: 48 }, { fileId, status: 'saved', scale: [1, 1], crop: null, strokeColor: 'transparent', groupIds: [gid], frameId, link: n.link ?? null });
      if (label) text(uid('label', key), label, { x: p.x + box.w / 2, y: p.y + 56 + (geo.lines.length * 20) / 2 }, { color: opaque(c.text) }).groupIds = [gid];
      return id;
    }
    if (n.shape === 'person') {
      // a head and shoulders, grouped with the label below; arrows bind to the body
      const gid = 'g-' + id;
      const cx = p.x + box.w / 2;
      base(uid('head', key), 'ellipse', { x: cx - 10, y: p.y, w: 20, h: 20 }, { ...style, groupIds: [gid] });
      base(id, 'rectangle', { x: cx - 20, y: p.y + 24, w: 40, h: 20 }, { ...style, groupIds: [gid], roundness: { type: 3 } });
      if (label) text(uid('label', key), label, { x: cx, y: p.y + 52 + (geo.lines.length * 20) / 2 }, { color: opaque(c.text) }).groupIds = [gid];
      return id;
    }
    /**
     * A node with an inline icon: as in the SVG, a small icon and the label beside it, centered as a unit. Bound
     * text can only be centered in its container, so the label is free text, grouped with the icon (and shape).
     */
    const inlineIcon = (gid: string, labelId: string, pad: number) => {
      const cx = p.x + box.w / 2;
      const cy = p.y + box.h / 2;
      const tw = Math.max(0, ...geo.lines.map((l) => textWidth(l, INLINE_LABEL_SIZE)));
      const x0 = Math.max(p.x + pad, cx - (INLINE_ICON + INLINE_ICON_GAP + tw) / 2);
      base(uid('icon', key), 'image', { x: x0, y: cy - INLINE_ICON / 2, w: INLINE_ICON, h: INLINE_ICON }, { fileId, status: 'saved', scale: [1, 1], crop: null, strokeColor: 'transparent', groupIds: [gid], frameId, link: n.link ?? null });
      if (!label && labelId !== id) return; // a text node keeps its (empty) text, which arrows bind to
      const h = Math.ceil(Math.max(1, geo.lines.length) * INLINE_LABEL_SIZE * 1.25);
      const el = text(labelId, label, { x: 0, y: 0 }, { size: INLINE_LABEL_SIZE, color: opaque(c.text), align: 'left', topLeft: { x: x0 + INLINE_ICON + INLINE_ICON_GAP, y: cy - h / 2 } });
      el.groupIds = [gid];
      el.frameId = frameId;
    };
    if (n.shape === 'text') {
      // arrows bind to the text
      if (iconData) inlineIcon('g-' + id, id, 4);
      else text(id, label, { x: p.x + box.w / 2, y: p.y + box.h / 2 }, { color: opaque(c.text) }).frameId = frameId;
      return id;
    }
    const type = n.shape === 'circle' || n.shape === 'ellipse' ? 'ellipse' : n.shape === 'diamond' ? 'diamond' : 'rectangle';
    const roundness = type === 'rectangle' ? (n.shape === 'rect' ? null : { type: 3 }) : type === 'diamond' ? { type: 2 } : null;
    if (iconData) {
      const gid = 'g-' + id;
      base(id, type, { x: p.x, y: p.y, w: box.w, h: box.h }, { ...style, roundness, groupIds: [gid] });
      inlineIcon(gid, uid('label', key), 8);
    } else {
      base(id, type, { x: p.x, y: p.y, w: box.w, h: box.h }, { ...style, roundness });
      if (label) text(uid('label', key), label, { x: p.x + box.w / 2, y: p.y + box.h / 2 }, { color: opaque(c.text), container: id }).frameId = frameId;
    }
    return id;
  };
  const drawNodes = () => {
    for (const n of diagram.nodes) {
      const box = layout.nodes[n.id];
      if (box) nodeEl.set(n.id, drawNode(n, box, n.id));
    }
  };

  // Edges, bound to the shapes they connect.
  const graphEdges = () => {
    const mindmap = diagram.kind === 'mindmap';
    for (const e of diagram.edges) {
      const route = layout.edges[e.id];
      if (!route || route.points.length < 2) continue;
      const pts = route.points.map(abs);
      const x0 = pts[0].x;
      const y0 = pts[0].y;
      const rel = pts.map((q) => [Math.round((q.x - x0) * 10) / 10, Math.round((q.y - y0) * 10) / 10]);
      const xs = rel.map((q) => q[0]);
      const ys = rel.map((q) => q[1]);
      const id = uid('edge', e.id);
      const to = mindmap ? diagram.nodes.find((x) => x.id === e.to) : undefined;
      // A mind map's connectors: smooth curves in their branch's color, thinner further out.
      const color = to ? opaque(branchColors(topicColorName(diagram, to), bgTheme).line) : opaque(cssOr(e.color, bgTheme.edge));
      const fromEl = nodeEl.get(e.from) ?? (layout.groups[e.from] ? uid('group', e.from) : undefined);
      const toEl = nodeEl.get(e.to) ?? (layout.groups[e.to] ? uid('group', e.to) : undefined);
      const bindable = (elId: string | undefined) => (elId && byId.get(elId) && byId.get(elId)!.type !== 'frame' ? elId : undefined);
      const fb = bindable(fromEl);
      const tb = bindable(toEl);
      base(id, 'arrow', { x: x0, y: y0, w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }, {
        strokeColor: color,
        strokeWidth: to ? Math.max(1.5, Math.round(branchWidth(to.topic?.depth ?? 1))) : e.thickness >= 2.5 ? 3 : e.thickness > 1.5 ? 2 : 1.5,
        strokeStyle: e.style,
        roundness: to ? { type: 2 } : null,
        points: rel,
        lastCommittedPoint: null,
        startBinding: fb ? { elementId: fb, focus: 0, gap: 1 } : null,
        endBinding: tb ? { elementId: tb, focus: 0, gap: 1 } : null,
        startArrowhead: ARROWHEADS[e.arrowStart],
        endArrowhead: ARROWHEADS[e.arrowEnd],
        elbowed: false,
      });
      if (fb) byId.get(fb)!.boundElements.push({ type: 'arrow', id });
      if (tb && tb !== fb) byId.get(tb)!.boundElements.push({ type: 'arrow', id });
      const edgeText = edgeLabelText(e);
      if (edgeText) {
        const center = route.label ? abs({ x: route.label.x + route.label.w / 2, y: route.label.y + route.label.h / 2 }) : midpoint(pts);
        text(uid('edgelabel', e.id), edgeText, center, { size: 14, color: opaque(bgTheme.mutedText), container: id });
      }
      // Multiplicities and role names by the ends, as free text beside the line.
      const endText = (which: 'from' | 'to', t: string | undefined, tip: Point, next: Point) => {
        if (!t) return;
        const d = Math.hypot(next.x - tip.x, next.y - tip.y) || 1;
        const u = { x: (next.x - tip.x) / d, y: (next.y - tip.y) / d };
        const vertical = Math.abs(u.y) >= Math.abs(u.x);
        const at = { x: tip.x + u.x * 22 + (vertical ? 6 + textWidth(t, 12) / 2 : 0), y: tip.y + u.y * 22 - (vertical ? 0 : 10) };
        text(uid(`end${which}`, e.id), t, at, { size: 12, color: opaque(bgTheme.edgeLabelText) });
      };
      endText('from', e.fromLabel, pts[0], pts[1]);
      endText('to', e.toLabel, pts[pts.length - 1], pts[pts.length - 2]);
    }
  };

  const extraRank = new Map<string, number>();
  if (layout.extras) drawSequence();
  else {
    drawNodes();
    graphEdges();
  }

  /**
   * A layout with extras (a sequence diagram): boxes are drawn already; then lifelines, activation bars, frames,
   * messages (free arrows along their route, not bound to the participants, with their text above the arrow as free
   * text) and their number badges, notes, and last the heads and their copies at the foot. `extraRank` puts them in
   * that order among the rest (see rank below).
   */
  function drawSequence() {
    const x: LayoutExtras = layout.extras ?? {};
    const guide = guideColor(bgTheme);
    const ranked = (el: El, r: number) => (extraRank.set(el.id, r), el);
    const line = (id: string, pts: Point[], extra: El) => {
      const q = pts.map(abs);
      const rel = q.map((p) => [Math.round((p.x - q[0].x) * 10) / 10, Math.round((p.y - q[0].y) * 10) / 10]);
      const xs = rel.map((p) => p[0]);
      const ys = rel.map((p) => p[1]);
      return base(id, 'line', { x: q[0].x, y: q[0].y, w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }, {
        roundness: null,
        points: rel,
        lastCommittedPoint: null,
        startBinding: null,
        endBinding: null,
        startArrowhead: null,
        endArrowhead: null,
        ...extra,
      });
    };

    for (const l of x.lines ?? []) {
      if (l.points.length < 2) continue;
      ranked(line(uid('life', l.owner), l.points, { strokeColor: guide, strokeStyle: l.dashed ? 'dashed' : 'solid' }), 1.2);
      if (l.end === 'cross') {
        const e = l.points[l.points.length - 1];
        const k = 7;
        const gid = 'g-' + uid('destroy', l.owner);
        const style = { strokeColor: opaque(bgTheme.edge), strokeWidth: 2, groupIds: [gid] };
        ranked(line(uid('destroy', l.owner), [{ x: e.x - k, y: e.y - k }, { x: e.x + k, y: e.y + k }], style), 1.2);
        ranked(line(uid('destroy2', l.owner), [{ x: e.x + k, y: e.y - k }, { x: e.x - k, y: e.y + k }], style), 1.2);
      }
    }

    for (const b of x.bars ?? []) {
      const pal = paletteColor(diagram.nodes.find((n) => n.id === b.owner)?.color, bgTheme.dark);
      ranked(
        base(uid('bar', b.owner + '~' + b.id), 'rectangle', { ...abs(b.box), w: b.box.w, h: b.box.h }, {
          strokeColor: opaque(pal?.stroke ?? bgTheme.edge),
          backgroundColor: opaque(pal?.fill ?? (bgTheme.dark ? '#2a2728' : bgTheme.groupFill)),
        }),
        1.4,
      );
    }

    // A frame is one group: its box, the tab with the operator, the guard and the dividers with theirs.
    for (const f of x.frames ?? []) {
      const stroke = opaque(f.color ? lineColor(f.color, bgTheme.edge, bgTheme) : guide === '#000000' ? '#000000' : bgTheme.edge);
      const tabFill = opaque(f.color ? (paletteColor(f.color, bgTheme.dark)?.fill ?? bgTheme.groupFill) : bgTheme.dark ? '#262324' : bgTheme.groupFill);
      const gid = 'g-' + uid('fragment', f.id);
      const part = (el: El) => ((el.groupIds = [gid]), ranked(el, 1.6));
      part(base(uid('fragment', f.id), 'rectangle', { ...abs(f.box), w: f.box.w, h: f.box.h }, { strokeColor: stroke }));
      part(base(uid('fragmenttab', f.id), 'rectangle', { ...abs(f.tab), w: f.tab.w, h: f.tab.h }, { strokeColor: stroke, backgroundColor: tabFill }));
      const mid = f.tab.y + f.tab.h / 2;
      const h = Math.ceil(FRAME_OP_SIZE * 1.25);
      part(text(uid('fragmentop', f.id), f.op, { x: 0, y: 0 }, { size: FRAME_OP_SIZE, color: opaque(bgTheme.text), align: 'left', topLeft: abs({ x: f.tab.x + 7, y: mid - h / 2 }) }));
      if (f.label)
        part(text(uid('guard', f.id), `[${f.label}]`, { x: 0, y: 0 }, { size: FRAME_LABEL_SIZE, color: opaque(bgTheme.mutedText), align: 'left', topLeft: abs({ x: f.tab.x + f.tab.w + 8, y: mid - h / 2 }) }));
      f.dividers.forEach((dv, i) => {
        part(line(uid('divider', `${f.id}~${i + 1}`), [{ x: f.box.x, y: dv.y }, { x: f.box.x + f.box.w, y: dv.y }], { strokeColor: stroke, strokeStyle: 'dashed' }));
        if (dv.label)
          part(text(uid('dividerguard', `${f.id}~${i + 1}`), `[${dv.label}]`, { x: 0, y: 0 }, { size: FRAME_LABEL_SIZE, color: opaque(bgTheme.mutedText), align: 'left', topLeft: abs({ x: f.box.x + 10, y: dv.y + 12 - h / 2 }) }));
      });
    }

    const badges = new Map((x.badges ?? []).map((b) => [b.owner, b]));
    for (const e of diagram.edges) {
      const route = layout.edges[e.id];
      if (!route || route.points.length < 2) continue;
      const pts = route.points.map(abs);
      const color = opaque(edgeColor(e, bgTheme));
      const rel = pts.map((q) => [Math.round((q.x - pts[0].x) * 10) / 10, Math.round((q.y - pts[0].y) * 10) / 10]);
      const xs = rel.map((q) => q[0]);
      const ys = rel.map((q) => q[1]);
      base(uid('edge', e.id), 'arrow', { x: pts[0].x, y: pts[0].y, w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }, {
        strokeColor: color,
        strokeWidth: e.thickness >= 2.5 ? 3 : e.thickness > 1.5 ? 2 : 1.5,
        strokeStyle: e.style,
        roundness: null,
        points: rel,
        lastCommittedPoint: null,
        startBinding: null,
        endBinding: null,
        startArrowhead: ARROWHEADS[e.arrowStart],
        endArrowhead: ARROWHEADS[e.arrowEnd],
        elbowed: false,
      });
      const lb = route.label;
      if (e.label && lb) {
        // Free text in the label box above the arrow (bound text would sit on the line); beside a self message's loop.
        const lines = messageLines(e.label, lb.w + 0.5);
        const self = route.points.length > 2;
        const h = Math.ceil(lines.length * MSG_SIZE * 1.25);
        const at = { x: lb.x + lb.w / 2, y: lb.y + lb.h / 2 };
        text(uid('edgelabel', e.id), lines.join('\n'), abs(at), {
          size: MSG_SIZE,
          color: opaque(bgTheme.text),
          ...(self ? { align: 'left' as const, topLeft: abs({ x: lb.x, y: at.y - h / 2 }) } : {}),
        });
      } else if (e.label) text(uid('edgelabel', e.id), e.label, midpoint(pts), { size: MSG_SIZE, color: opaque(bgTheme.text) });
      const badge = badges.get(e.id);
      if (badge) {
        const gid = 'g-' + uid('badge', e.id);
        const at = abs(badge.at);
        const fill = bgTheme.name === 'mono' ? '#000000' : color;
        ranked(base(uid('badge', e.id), 'ellipse', { x: at.x - BADGE_R, y: at.y - BADGE_R, w: 2 * BADGE_R, h: 2 * BADGE_R }, { strokeColor: fill, backgroundColor: fill, groupIds: [gid] }), 2);
        ranked(text(uid('badgetext', e.id), badge.text, at, { size: badge.text.length > 2 ? 8 : 9.5, color: opaque(bgTheme.background) }), 2).groupIds = [gid];
      }
    }

    for (const n of x.notes ?? []) {
      const pal = paletteColor(n.color, bgTheme.dark);
      const stroke = opaque(pal?.stroke ?? bgTheme.noteStroke);
      const p = abs(n.box);
      const { w, h } = n.box;
      const k = Math.min(8, h / 3);
      const id = uid('note', n.id);
      const gid = 'g-' + id;
      ranked(base(id, 'rectangle', { x: p.x, y: p.y, w, h }, { strokeColor: stroke, backgroundColor: opaque(pal?.fill ?? bgTheme.noteFill), groupIds: [gid] }), 2.5);
      ranked(line(uid('notefold', n.id), [{ x: n.box.x + w - k, y: n.box.y }, { x: n.box.x + w - k, y: n.box.y + k }, { x: n.box.x + w, y: n.box.y + k }], { strokeColor: stroke, groupIds: [gid] }), 2.5);
      ranked(text(uid('notetext', n.id), n.lines.join('\n'), { x: p.x + w / 2, y: p.y + h / 2 }, { size: NOTE_SIZE, color: opaque(pal?.label ?? bgTheme.noteText), container: id }), 2.5).groupIds = [gid];
    }

    drawNodes();
    for (const c of x.copies ?? []) {
      const n = diagram.nodes.find((m) => m.id === c.owner);
      if (n) drawNode(n, c.box, c.id);
    }
  }

  // Draw order: groups, then edges, then nodes and their labels (Excalidraw paints in array order).
  const rank = (el: El) => {
    const extra = extraRank.get(el.id);
    if (extra !== undefined) return extra;
    if (el.type === 'frame') return 4; // Excalidraw keeps a frame's children below the frame itself
    if (/^(group|grouplabel|lanehead|title)-/.test(el.id)) return 1;
    if (el.type === 'arrow' || el.id.startsWith('edgelabel-')) return 2;
    return 3;
  };
  const ordered = elements.map((el, i) => ({ el, i })).sort((a, c) => rank(a.el) - rank(c.el) || a.i - c.i).map((x) => x.el);
  ordered.forEach((el, i) => (el.index = fractionalIndex(i)));

  return JSON.stringify(
    {
      type: 'excalidraw',
      version: 2,
      source: 'https://github.com/trinayhari/diagrammar',
      elements: ordered,
      appState: { gridSize: 20, gridStep: 5, gridModeEnabled: false, viewBackgroundColor: bgTheme.background },
      files,
    },
    null,
    2,
  );
}

function topGroup(d: Diagram, id: string): string | null {
  let cur: string | null = id;
  let last: string | null = null;
  for (let k = 0; cur && k < 50; k++) {
    last = cur;
    cur = d.groups.find((g) => g.id === cur)?.parent ?? null;
  }
  return last;
}

function midpoint(pts: Point[]): Point {
  let total = 0;
  const seg: number[] = [];
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    seg.push(l);
    total += l;
  }
  let half = total / 2;
  for (let i = 1; i < pts.length; i++) {
    if (half <= seg[i - 1]) {
      const t = seg[i - 1] ? half / seg[i - 1] : 0;
      return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t };
    }
    half -= seg[i - 1];
  }
  return pts[0];
}
