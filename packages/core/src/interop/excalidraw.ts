/**
 * Excalidraw export: a laid-out diagram as an `.excalidraw` scene (JSON) with shapes, labels bound
 * to their containers, arrows bound to the shapes they connect, and groups as rectangles (or frames).
 */
import { INLINE_ICON, INLINE_ICON_GAP, nodeGeometry, layoutBounds } from '../layout.js';
import type { ArrowHead, Box, Diagram, DiagramNode, IconResolver, Layout, Point } from '../types.js';
import { textWidth } from '../measure.js';
import { TABLE_HEADER, TABLE_PAD_X, monoWidth, tableGeometry } from '../table.js';
import { base64Encode, cssOr, groupColors, groupDepth, hash32, iconSvgDocument, nodeColors, opaque } from './common.js';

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
    base(id, 'rectangle', { x: p.x, y: p.y, w: box.w, h: box.h }, {
      strokeColor: opaque(c.stroke),
      backgroundColor: c.fill ? opaque(c.fill) : 'transparent',
      strokeStyle: c.dashed ? 'dashed' : 'solid',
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
  for (const n of diagram.nodes) {
    const box = layout.nodes[n.id];
    if (!box) continue;
    const c = nodeColors(n, themeName);
    const p = abs(box);
    const id = uid('node', n.id);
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
      nodeEl.set(n.id, id);
      continue;
    }
    const iconData = n.icon && n.shape !== 'person' ? opts.icons?.(n.icon) : undefined;
    let fileId = '';
    if (iconData) {
      fileId = 'icon-' + hash32(n.icon! + '|' + c.stroke).toString(36);
      const svg = iconSvgDocument(iconData, c.stroke === c.theme.nodeStroke ? c.theme.text : c.stroke);
      files[fileId] ??= { mimeType: 'image/svg+xml', id: fileId, dataURL: 'data:image/svg+xml;base64,' + base64Encode(svg), created: 1, lastRetrieved: 1 };
    }
    if (iconData && n.shape === 'icon') {
      const gid = 'g-' + id;
      base(id, 'image', { x: p.x + (box.w - 48) / 2, y: p.y, w: 48, h: 48 }, { fileId, status: 'saved', scale: [1, 1], crop: null, strokeColor: 'transparent', groupIds: [gid], frameId, link: n.link ?? null });
      if (label) text(uid('label', n.id), label, { x: p.x + box.w / 2, y: p.y + 56 + (geo.lines.length * 20) / 2 }, { color: opaque(c.text) }).groupIds = [gid];
      nodeEl.set(n.id, id);
      continue;
    }
    if (n.shape === 'person') {
      // a head and shoulders, grouped with the label below; arrows bind to the body
      const gid = 'g-' + id;
      const cx = p.x + box.w / 2;
      base(uid('head', n.id), 'ellipse', { x: cx - 10, y: p.y, w: 20, h: 20 }, { ...style, groupIds: [gid] });
      base(id, 'rectangle', { x: cx - 20, y: p.y + 24, w: 40, h: 20 }, { ...style, groupIds: [gid], roundness: { type: 3 } });
      if (label) text(uid('label', n.id), label, { x: cx, y: p.y + 52 + (geo.lines.length * 20) / 2 }, { color: opaque(c.text) }).groupIds = [gid];
      nodeEl.set(n.id, id);
      continue;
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
      base(uid('icon', n.id), 'image', { x: x0, y: cy - INLINE_ICON / 2, w: INLINE_ICON, h: INLINE_ICON }, { fileId, status: 'saved', scale: [1, 1], crop: null, strokeColor: 'transparent', groupIds: [gid], frameId, link: n.link ?? null });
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
      nodeEl.set(n.id, id);
      continue;
    }
    const type = n.shape === 'circle' || n.shape === 'ellipse' ? 'ellipse' : n.shape === 'diamond' ? 'diamond' : 'rectangle';
    const roundness = type === 'rectangle' ? (n.shape === 'rect' ? null : { type: 3 }) : type === 'diamond' ? { type: 2 } : null;
    if (iconData) {
      const gid = 'g-' + id;
      base(id, type, { x: p.x, y: p.y, w: box.w, h: box.h }, { ...style, roundness, groupIds: [gid] });
      inlineIcon(gid, uid('label', n.id), 8);
    } else {
      base(id, type, { x: p.x, y: p.y, w: box.w, h: box.h }, { ...style, roundness });
      if (label) text(uid('label', n.id), label, { x: p.x + box.w / 2, y: p.y + box.h / 2 }, { color: opaque(c.text), container: id }).frameId = frameId;
    }
    nodeEl.set(n.id, id);
  }

  // Edges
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
    const color = opaque(cssOr(e.color, bgTheme.edge));
    const fromEl = nodeEl.get(e.from) ?? (layout.groups[e.from] ? uid('group', e.from) : undefined);
    const toEl = nodeEl.get(e.to) ?? (layout.groups[e.to] ? uid('group', e.to) : undefined);
    const bindable = (elId: string | undefined) => (elId && byId.get(elId) && byId.get(elId)!.type !== 'frame' ? elId : undefined);
    const fb = bindable(fromEl);
    const tb = bindable(toEl);
    base(id, 'arrow', { x: x0, y: y0, w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }, {
      strokeColor: color,
      strokeWidth: e.thickness >= 2.5 ? 3 : e.thickness > 1.5 ? 2 : 1.5,
      strokeStyle: e.style,
      roundness: null,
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
    if (e.label) {
      const center = route.label ? abs({ x: route.label.x + route.label.w / 2, y: route.label.y + route.label.h / 2 }) : midpoint(pts);
      text(uid('edgelabel', e.id), e.label, center, { size: 14, color: opaque(bgTheme.mutedText), container: id });
    }
  }

  // Draw order: groups, then edges, then nodes and their labels (Excalidraw paints in array order).
  const rank = (el: El) => {
    if (el.type === 'frame') return 4; // Excalidraw keeps a frame's children below the frame itself
    if (/^(group|grouplabel|title)-/.test(el.id)) return 1;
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
