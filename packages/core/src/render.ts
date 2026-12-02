import type { Box, Diagram, DiagramEdge, DiagramGroup, DiagramNode, IconResolver, Layout, Point } from './types.js';
import { FONT_SIZE, ICON_SIZE, INLINE_ICON, INLINE_ICON_GAP, LINE_HEIGHT, edgeLabelSize, layoutBounds, nodeGeometry } from './layout.js';
import { cssColor, paletteEntry, tint } from './colors.js';
import { textWidth } from './measure.js';

export interface Theme {
  name: string;
  background: string;
  text: string;
  mutedText: string;
  nodeFill: string;
  nodeStroke: string;
  groupFill: string;
  groupStroke: string;
  groupText: string;
  edge: string;
  edgeLabelBg: string;
  font: string;
  dark: boolean;
}

export const THEME_DEFS: Record<string, Theme> = {
  default: {
    name: 'default',
    background: '#ffffff',
    text: '#0f172a',
    mutedText: '#475569',
    nodeFill: '#ffffff',
    nodeStroke: '#334155',
    groupFill: '#f8fafc',
    groupStroke: '#cbd5e1',
    groupText: '#334155',
    edge: '#64748b',
    edgeLabelBg: '#ffffff',
    font: "Inter, 'Helvetica Neue', Helvetica, Arial, sans-serif",
    dark: false,
  },
  dark: {
    name: 'dark',
    background: '#0b1120',
    text: '#e2e8f0',
    mutedText: '#94a3b8',
    nodeFill: '#1e293b',
    nodeStroke: '#94a3b8',
    groupFill: '#111827',
    groupStroke: '#334155',
    groupText: '#cbd5e1',
    edge: '#94a3b8',
    edgeLabelBg: '#0b1120',
    font: "Inter, 'Helvetica Neue', Helvetica, Arial, sans-serif",
    dark: true,
  },
  mono: {
    name: 'mono',
    background: '#ffffff',
    text: '#000000',
    mutedText: '#333333',
    nodeFill: '#ffffff',
    nodeStroke: '#000000',
    groupFill: '#ffffff',
    groupStroke: '#000000',
    groupText: '#000000',
    edge: '#000000',
    edgeLabelBg: '#ffffff',
    font: "'Helvetica Neue', Helvetica, Arial, sans-serif",
    dark: false,
  },
  sketch: {
    name: 'sketch',
    background: '#fffdf7',
    text: '#1c1917',
    mutedText: '#57534e',
    nodeFill: '#fffdf7',
    nodeStroke: '#292524',
    groupFill: '#fef9ec',
    groupStroke: '#a8a29e',
    groupText: '#44403c',
    edge: '#44403c',
    edgeLabelBg: '#fffdf7',
    font: "Virgil, 'Comic Neue', 'Comic Sans MS', 'Segoe Print', cursive",
    dark: false,
  },
};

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

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r = (n: number) => Math.round(n * 10) / 10;

let iconSeq = 0;

export function renderSvg(d: Diagram, layout: Layout, opts: RenderOptions = {}): string {
  const theme = THEME_DEFS[opts.theme ?? d.theme] ?? THEME_DEFS.default;
  const pad = opts.padding ?? 24;
  const b = layoutBounds(layout);
  const titleH = d.title ? 40 : 0;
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
      `<text x="${r(b.x)}" y="${r(b.y - titleH + 14)}" font-size="20" font-weight="600" fill="${theme.text}" dominant-baseline="middle" data-fd-kind="title">${esc(d.title)}</text>`,
    );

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
  for (const g of [...d.groups].sort((a, c) => depth(a) - depth(c))) {
    const box = layout.groups[g.id];
    if (box) out.push(renderGroup(g, box, theme, depth(g), opts));
  }
  out.push('</g>');

  out.push('<g class="fd-edges">');
  for (const e of d.edges) {
    const route = layout.edges[e.id];
    if (route && route.points.length >= 2) out.push(renderEdge(e, route.points, route.label, theme));
  }
  out.push('</g>');

  out.push('<g class="fd-nodes">');
  for (const n of d.nodes) {
    const box = layout.nodes[n.id];
    if (box) out.push(renderNode(n, box, theme, opts));
  }
  out.push('</g>');
  out.push('</svg>');
  return out.join('');
}

function measureTitle(t: string) {
  return textWidth(t, 20, true);
}

/** A group's header icon (`[icon: aws:group-vpc]`): drawn at the header's left, the label after it. */
export const GROUP_ICON = 22;

function renderGroup(g: DiagramGroup, box: Box, t: Theme, depth: number, opts: RenderOptions): string {
  const pal = paletteEntry(g.color);
  const stroke = cssColor(g.stroke ?? (pal ? undefined : g.color), pal ? pal.accent : t.groupStroke);
  let fill = g.fill ? cssColor(g.fill, t.groupFill) : pal ? (t.dark ? pal.dark + '55' : pal.light) : depth % 2 ? (t.dark ? '#0f172a' : '#ffffff') : t.groupFill;
  if (g.color && !pal && !g.fill && /^#[0-9a-f]{6}$/i.test(g.color)) fill = t.dark ? g.color + '22' : tint(g.color, 0.92);
  const textColor = pal ? (t.dark ? tint(pal.accent, 0.4) : pal.accent) : t.groupText;
  return (
    `<g data-fd-kind="group" data-fd-id="${esc(g.id)}">` +
    `<rect x="${r(box.x)}" y="${r(box.y)}" width="${r(box.w)}" height="${r(box.h)}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="1.25"${pal || g.stroke ? '' : ' stroke-dasharray="6 4"'}/>` +
    (g.icon ? iconSvg(g.icon, box.x + 9, box.y + 20 - GROUP_ICON / 2, GROUP_ICON, opts, g.id, stroke, t) : '') +
    `<text x="${r(box.x + (g.icon ? 9 + GROUP_ICON + 7 : 14))}" y="${r(box.y + 20)}" font-size="13" font-weight="600" fill="${textColor}" dominant-baseline="middle">${esc(g.label)}</text>` +
    `</g>`
  );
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
    const rad = Math.min(radius, d1 / 2, d2 / 2);
    const a = { x: p1.x + ((p0.x - p1.x) / d1) * rad, y: p1.y + ((p0.y - p1.y) / d1) * rad };
    const c = { x: p1.x + ((p2.x - p1.x) / d2) * rad, y: p1.y + ((p2.y - p1.y) / d2) * rad };
    dstr += `L${r(a.x)},${r(a.y)}Q${r(p1.x)},${r(p1.y)} ${r(c.x)},${r(c.y)}`;
  }
  const last = pts[pts.length - 1];
  return dstr + `L${r(last.x)},${r(last.y)}`;
}

function arrowHead(kind: string, tip: Point, from: Point, color: string, bg: string, size: number): string {
  if (kind === 'none') return '';
  const ang = Math.atan2(tip.y - from.y, tip.x - from.x);
  const L = 9 + size * 1.2;
  const W = 4.5 + size * 0.6;
  const pt = (along: number, across: number) => ({
    x: tip.x - Math.cos(ang) * along - Math.sin(ang) * across,
    y: tip.y - Math.sin(ang) * along + Math.cos(ang) * across,
  });
  const poly = (ps: Point[], fill: string) =>
    `<path d="M${ps.map((p) => `${r(p.x)},${r(p.y)}`).join('L')}Z" fill="${fill}" stroke="${color}" stroke-width="1.2" stroke-linejoin="round"/>`;
  switch (kind) {
    case 'open': {
      const a = pt(L, W);
      const c = pt(L, -W);
      return `<path d="M${r(a.x)},${r(a.y)}L${r(tip.x)},${r(tip.y)}L${r(c.x)},${r(c.y)}" fill="none" stroke="${color}" stroke-width="${size}" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    case 'diamond':
      return poly([tip, pt(L * 0.75, W), pt(L * 1.5, 0), pt(L * 0.75, -W)], color);
    case 'circle': {
      const c = pt(5, 0);
      return `<circle cx="${r(c.x)}" cy="${r(c.y)}" r="4.5" fill="${bg}" stroke="${color}" stroke-width="1.5"/>`;
    }
    default:
      return poly([tip, pt(L, W), pt(L * 0.8, 0), pt(L, -W)], color);
  }
}

/** Shorten the path at the ends that have arrow heads so the line doesn't poke through. */
function trim(pts: Point[], atStart: boolean, atEnd: boolean, by: number): Point[] {
  const p = pts.map((x) => ({ ...x }));
  const move = (a: Point, b: Point) => {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d < by * 1.5) return;
    a.x += ((b.x - a.x) / d) * by;
    a.y += ((b.y - a.y) / d) * by;
  };
  if (atStart) move(p[0], p[1]);
  if (atEnd) move(p[p.length - 1], p[p.length - 2]);
  return p;
}

function renderEdge(e: DiagramEdge, pts: Point[], label: Box | undefined, t: Theme): string {
  const color = cssColor(e.color, t.edge);
  const dash = e.style === 'dashed' ? ` stroke-dasharray="${r(e.thickness * 4)} ${r(e.thickness * 3)}"` : e.style === 'dotted' ? ` stroke-dasharray="${r(e.thickness)} ${r(e.thickness * 2.5)}" stroke-linecap="round"` : '';
  const trimmed = trim(pts, e.arrowStart === 'arrow' || e.arrowStart === 'diamond', e.arrowEnd === 'arrow' || e.arrowEnd === 'diamond', 6);
  const d = roundedPath(trimmed);
  let s = `<g data-fd-kind="edge" data-fd-id="${esc(e.id)}">`;
  s += `<path d="${d}" fill="none" stroke="transparent" stroke-width="14" data-fd-hit="1"/>`;
  s += `<path d="${d}" fill="none" stroke="${color}" stroke-width="${e.thickness}"${dash} stroke-linejoin="round"/>`;
  s += arrowHead(e.arrowEnd, pts[pts.length - 1], pts[pts.length - 2], color, t.background, e.thickness);
  s += arrowHead(e.arrowStart, pts[0], pts[1], color, t.background, e.thickness);
  if (e.label && label) {
    const ls = edgeLabelSize(e.label);
    const cx = label.x + label.w / 2;
    const cy = label.y + label.h / 2;
    s += `<rect x="${r(cx - ls.w / 2)}" y="${r(cy - ls.h / 2)}" width="${ls.w}" height="${ls.h}" rx="4" fill="${t.edgeLabelBg}" fill-opacity="0.92"/>`;
    const y0 = cy - ((ls.lines.length - 1) * 15) / 2;
    ls.lines.forEach((line, i) => {
      s += `<text x="${r(cx)}" y="${r(y0 + i * 15)}" font-size="12" fill="${t.mutedText}" text-anchor="middle" dominant-baseline="central">${esc(line)}</text>`;
    });
  }
  return s + '</g>';
}

function nodeColors(n: DiagramNode, t: Theme) {
  const pal = paletteEntry(n.color);
  let fill = t.nodeFill;
  let stroke = t.nodeStroke;
  let text = t.text;
  if (pal) {
    stroke = pal.accent;
    fill = t.dark ? pal.dark : pal.light;
    text = t.dark ? tint(pal.accent, 0.75) : t.text;
  } else if (n.color) {
    stroke = cssColor(n.color, stroke);
    if (/^#[0-9a-f]{6}$/i.test(n.color)) fill = t.dark ? n.color + '33' : tint(n.color, 0.9);
  }
  if (n.fill) fill = cssColor(n.fill, fill);
  if (n.fill && paletteEntry(n.fill)) fill = t.dark ? paletteEntry(n.fill)!.dark : paletteEntry(n.fill)!.light;
  if (n.stroke) stroke = cssColor(n.stroke, stroke);
  if (n.textColor) text = cssColor(n.textColor, text);
  return { fill, stroke, text };
}

function shapePath(shape: string, w: number, h: number, fill: string, stroke: string): string {
  const a = `fill="${fill}" stroke="${stroke}" stroke-width="1.5"`;
  switch (shape) {
    case 'rect':
      return `<rect width="${w}" height="${h}" rx="2" ${a}/>`;
    case 'circle':
    case 'ellipse':
      return `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}" ${a}/>`;
    case 'diamond':
      return `<path d="M${w / 2},0L${w},${h / 2}L${w / 2},${h}L0,${h / 2}Z" ${a} stroke-linejoin="round"/>`;
    case 'hexagon': {
      const k = Math.min(20, w / 4);
      return `<path d="M${k},0L${w - k},0L${w},${h / 2}L${w - k},${h}L${k},${h}L0,${h / 2}Z" ${a} stroke-linejoin="round"/>`;
    }
    case 'parallelogram': {
      const k = Math.min(20, w / 5);
      return `<path d="M${k},0L${w},0L${w - k},${h}L0,${h}Z" ${a} stroke-linejoin="round"/>`;
    }
    case 'stadium':
      return `<rect width="${w}" height="${h}" rx="${h / 2}" ${a}/>`;
    case 'cylinder': {
      const ry = Math.min(10, h / 6);
      return (
        `<path d="M0,${ry}A${w / 2},${ry} 0 0 1 ${w},${ry}L${w},${h - ry}A${w / 2},${ry} 0 0 1 0,${h - ry}Z" ${a}/>` +
        `<path d="M0,${ry}A${w / 2},${ry} 0 0 0 ${w},${ry}" fill="none" stroke="${stroke}" stroke-width="1.5"/>`
      );
    }
    case 'queue': {
      const rx = Math.min(12, w / 8);
      return (
        `<path d="M${rx},0L${w - rx},0A${rx},${h / 2} 0 0 1 ${w - rx},${h}L${rx},${h}A${rx},${h / 2} 0 0 1 ${rx},0Z" ${a}/>` +
        `<path d="M${w - rx},0A${rx},${h / 2} 0 0 0 ${w - rx},${h}" fill="none" stroke="${stroke}" stroke-width="1.5"/>`
      );
    }
    case 'document': {
      const wave = 8;
      return `<path d="M0,0L${w},0L${w},${h - wave}Q${w * 0.75},${h - wave * 2.2} ${w / 2},${h - wave}T0,${h - wave}Z" ${a} stroke-linejoin="round"/>`;
    }
    case 'note': {
      const k = 12;
      return (
        `<path d="M0,0L${w - k},0L${w},${k}L${w},${h}L0,${h}Z" ${a} stroke-linejoin="round"/>` +
        `<path d="M${w - k},0L${w - k},${k}L${w},${k}" fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round"/>`
      );
    }
    case 'cloud': {
      const p = (x: number, y: number) => `${r(x * w)},${r(y * h)}`;
      return `<path d="M${p(0.25, 0.85)}C${p(0.05, 0.85)} ${p(0.02, 0.55)} ${p(0.18, 0.48)}C${p(0.12, 0.22)} ${p(0.38, 0.08)} ${p(0.5, 0.25)}C${p(0.6, 0.05)} ${p(0.88, 0.12)} ${p(0.84, 0.4)}C${p(1.02, 0.45)} ${p(1.0, 0.85)} ${p(0.78, 0.85)}Z" ${a} stroke-linejoin="round"/>`;
    }
    case 'text':
    case 'icon':
    case 'person':
      return '';
    default:
      return `<rect width="${w}" height="${h}" rx="10" ${a}/>`;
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

function iconSvg(name: string, x: number, y: number, size: number, opts: RenderOptions, nodeId: string, color: string, t: Theme): string {
  const dark = t.dark ? darkIconVariant(name) : undefined;
  const data = (dark && opts.icons?.(dark)) || opts.icons?.(name);
  if (!data) {
    opts.onMissingIcon?.(name, nodeId);
    return (
      `<rect x="${r(x)}" y="${r(y)}" width="${size}" height="${size}" rx="8" fill="none" stroke="${color}" stroke-width="1.5" stroke-dasharray="4 3"/>` +
      `<text x="${r(x + size / 2)}" y="${r(y + size / 2)}" font-size="${Math.round(size / 2.4)}" fill="${color}" text-anchor="middle" dominant-baseline="central">?</text>`
    );
  }
  const body = prefixIds(data.body, `fdi${++iconSeq}-`);
  return `<svg x="${r(x)}" y="${r(y)}" width="${size}" height="${size}" viewBox="0 0 ${data.width} ${data.height}" color="${color}">${body}</svg>`;
}

function textLines(lines: string[], x: number, cy: number, color: string, weight = 500, size = FONT_SIZE, anchor: 'middle' | 'start' = 'middle'): string {
  const y0 = cy - ((lines.length - 1) * LINE_HEIGHT) / 2;
  return lines
    .map(
      (l, i) =>
        `<text x="${r(x)}" y="${r(y0 + i * LINE_HEIGHT)}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}" dominant-baseline="central">${esc(l)}</text>`,
    )
    .join('');
}

function renderNode(n: DiagramNode, box: Box, t: Theme, opts: RenderOptions): string {
  const geo = nodeGeometry(n);
  const lines = geo.lines;
  const { w, h } = box;
  const c = nodeColors(n, t);
  let s = `<g data-fd-kind="node" data-fd-id="${esc(n.id)}" transform="translate(${r(box.x)},${r(box.y)})">`;
  if (n.note || n.link) s += `<title>${esc([n.note, n.link].filter(Boolean).join('\n'))}</title>`;
  // invisible hit area so the whole box is clickable/draggable
  s += `<rect width="${w}" height="${h}" fill="transparent" data-fd-hit="1"/>`;
  if (n.shape === 'icon') {
    const ix = (w - ICON_SIZE) / 2;
    s += iconSvg(n.icon ?? '', ix, 0, ICON_SIZE, opts, n.id, c.stroke === t.nodeStroke ? t.text : c.stroke, t);
    if (lines.length) s += textLines(lines, w / 2, ICON_SIZE + 8 + (lines.length * LINE_HEIGHT) / 2, c.text);
  } else if (n.shape === 'person') {
    const cx = w / 2;
    s +=
      `<circle cx="${r(cx)}" cy="11" r="10" fill="${c.fill}" stroke="${c.stroke}" stroke-width="1.5"/>` +
      `<path d="M${r(cx - 20)},44Q${r(cx - 20)},24 ${r(cx)},24Q${r(cx + 20)},24 ${r(cx + 20)},44Z" fill="${c.fill}" stroke="${c.stroke}" stroke-width="1.5" stroke-linejoin="round"/>`;
    if (lines.length) s += textLines(lines, cx, 44 + 8 + (lines.length * LINE_HEIGHT) / 2, c.text);
  } else {
    s += shapePath(n.shape, w, h, c.fill, c.stroke);
    let cy = h / 2;
    if (n.shape === 'cylinder') cy = h / 2 + Math.min(10, h / 6) / 2;
    if (n.shape === 'document') cy = h / 2 - 4;
    // A cloud's body runs from the dip between its top bumps (a quarter down) to its flat bottom.
    if (n.shape === 'cloud') cy = h * 0.55;
    // A queue's right end shows its back cap: center content in the body in front of it.
    const cx = n.shape === 'queue' ? (w - Math.min(12, w / 8)) / 2 : w / 2;
    const weight = n.shape === 'text' ? 400 : 500;
    if (n.icon) {
      // Icon and label are centered as a unit; the label is anchored at its start right after the icon,
      // so a font wider than measured overflows to the right instead of overlapping the icon.
      const tw = Math.max(...lines.map((l) => textWidth(l, FONT_SIZE)), 0);
      const total = INLINE_ICON + INLINE_ICON_GAP + tw;
      const x0 = Math.max(8, cx - total / 2);
      s += iconSvg(n.icon, x0, cy - INLINE_ICON / 2, INLINE_ICON, opts, n.id, c.stroke === t.nodeStroke ? t.text : c.stroke, t);
      s += textLines(lines, x0 + INLINE_ICON + INLINE_ICON_GAP, cy, c.text, weight, FONT_SIZE, 'start');
    } else s += textLines(lines, cx, cy, c.text, weight);
  }
  return s + '</g>';
}
