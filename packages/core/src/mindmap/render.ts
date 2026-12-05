// Drawing mind maps: curved connectors in each branch's color (thinner further from the center), the central
// topic as a solid pill, first-level branches as soft boxes in their color, subtopics as text on an underline.
import type { Box, Diagram, DiagramEdge, DiagramNode, Point } from '../types.js';
import type { Theme } from '../style.js';
import { TOPIC_ICON, branchColors, branchWidth, rootColors, topicColorName, topicGeometry, topicStyle } from './style.js';
import { branchCurve } from './layout.js';
import { cssColor, paletteColor } from '../colors.js';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r = (n: number) => Math.round(n * 10) / 10;

/** A connector, drawn from its route's ends as the curve the layout sampled. Not selectable on its own. */
const byIdCache = new WeakMap<Diagram, Map<string, DiagramNode>>();

export function renderMindmapEdge(d: Diagram, e: DiagramEdge, pts: Point[], t: Theme): string {
  let byId = byIdCache.get(d);
  if (!byId) byIdCache.set(d, (byId = new Map(d.nodes.map((n) => [n.id, n]))));
  const to = byId.get(e.to);
  if (!to || pts.length < 2) return '';
  const { line } = branchColors(topicColorName(d, to), t);
  const [p0, c0, c1, p1] = branchCurve(pts[0], pts[pts.length - 1]);
  const w = branchWidth(to.topic?.depth ?? 1);
  return `<path d="M${r(p0.x)},${r(p0.y)}C${r(c0.x)},${r(c0.y)} ${r(c1.x)},${r(c1.y)} ${r(p1.x)},${r(p1.y)}" fill="none" stroke="${line}" stroke-width="${w}" stroke-linecap="round" data-fd-kind="branch" data-fd-to="${esc(e.to)}"/>`;
}

export interface TopicDrawing {
  /** Draws an icon `size` square at (x, y) in `color` (the renderer's icon drawing). */
  icon: (name: string, x: number, y: number, size: number, color: string) => string;
  /** Draws a topic that has an explicit shape the way graphs draw that shape, in its branch color. */
  shaped: (n: DiagramNode, box: Box) => string;
  /** Whether the topic has subtopics, and the side they grow to (for a subtopic's joint dot). */
  hasKids?: boolean;
  outward?: 'left' | 'right';
}

/** A topic at its layout box, as an SVG group the editor can hit-test (data-fd-kind="node"). */
export function renderMindmapTopic(d: Diagram, n: DiagramNode, box: Box, t: Theme, draw: TopicDrawing): string {
  const style = topicStyle(n);
  const colorName = topicColorName(d, n);
  if (style === 'shape') return draw.shaped(n.color || (n.topic?.depth ?? 0) === 0 ? n : { ...n, color: colorName }, box);
  const g = topicGeometry(n);
  const { w, h } = box;
  const bc = branchColors(colorName, t);
  let s = `<g data-fd-kind="node" data-fd-id="${esc(n.id)}" data-fd-topic="${style}" transform="translate(${r(box.x)},${r(box.y)})">`;
  if (n.note || n.link) s += `<title>${esc([n.note, n.link].filter(Boolean).join('\n'))}</title>`;
  s += `<rect width="${w}" height="${h}" fill="transparent" data-fd-hit="1"/>`;
  let textColor = t.text;
  if (style === 'root') {
    const c = rootColors(n, t);
    const rx = Math.min(h / 2, 24);
    s += `<rect x="${c.strokeWidth / 2}" y="${c.strokeWidth / 2}" width="${r(w - c.strokeWidth)}" height="${r(h - c.strokeWidth)}" rx="${r(rx)}" fill="${c.fill}"${c.strokeWidth ? ` stroke="${c.stroke}" stroke-width="${c.strokeWidth}"` : ''}/>`;
    textColor = c.text;
  } else if (style === 'branch') {
    const fill = n.fill ? paletteColor(n.fill, t.dark)?.fill ?? cssColor(n.fill, bc.fill) : bc.fill;
    const stroke = n.stroke ? paletteColor(n.stroke, t.dark)?.stroke ?? cssColor(n.stroke, bc.line) : bc.line;
    const sw = t.name === 'sketch' ? 1.75 : 1.5;
    s += `<rect x="${sw / 2}" y="${sw / 2}" width="${r(w - sw)}" height="${r(h - sw)}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
  } else {
    // A subtopic sits on an underline that carries its connector on outward.
    const y = h - 1;
    s += `<path d="M0,${y}L${w},${y}" stroke="${bc.line}" stroke-width="${branchWidth(n.topic?.depth ?? 2)}" stroke-linecap="round"/>`;
    // A dot where subtopics branch off, so a topic and its only subtopic read as two topics, not one line.
    if (draw.hasKids) s += `<circle cx="${draw.outward === 'left' ? 0 : w}" cy="${y}" r="3" fill="${bc.line}"/>`;
  }
  if (n.textColor && style !== 'root') textColor = paletteColor(n.textColor, t.dark)?.label ?? cssColor(n.textColor, textColor);
  const blockW = g.iconW + Math.max(0, w - 2 * g.padX - g.iconW);
  const x0 = (w - blockW) / 2;
  const textH = g.lines.length * g.lineHeight;
  const top = style === 'leaf' ? (h - 2 - textH) / 2 : (h - textH) / 2;
  if (n.icon) s += draw.icon(n.icon, x0, top + textH / 2 - TOPIC_ICON / 2, TOPIC_ICON, style === 'root' ? textColor : bc.line);
  const cx = x0 + g.iconW + (blockW - g.iconW) / 2;
  g.lines.forEach((l, i) => {
    s += `<text x="${r(cx)}" y="${r(top + i * g.lineHeight + g.lineHeight / 2)}" font-size="${g.fontSize}" font-weight="${g.weight}" fill="${textColor}" text-anchor="middle" dominant-baseline="central">${esc(l)}</text>`;
  });
  return s + '</g>';
}
