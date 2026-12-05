// How mind map topics look: sizes by depth (a large central topic, boxed branches, underlined subtopics) and the
// color of each branch in each theme. Shared by layout, the SVG renderer and the draw.io / Excalidraw exporters.
import type { Diagram, DiagramNode } from '../types.js';
import { textWidth, wrapText } from '../measure.js';
import { cssColor, paletteColor } from '../colors.js';
import type { Theme } from '../style.js';

/** Branch colors, in order: the first branch is blue, the second orange… (palette names, so themes adapt them). */
export const BRANCH_COLORS = ['blue', 'orange', 'purple', 'green', 'pink', 'teal', 'amber', 'red', 'indigo', 'cyan', 'lime', 'sky'];

/** How a topic is drawn: the central topic, a first-level branch (a box), a subtopic (underlined text), or a shape. */
export type TopicStyle = 'root' | 'branch' | 'leaf' | 'shape';

export const TOPIC_ICON = 18;
const ICON_GAP = 6;

export interface TopicGeometry {
  w: number;
  h: number;
  lines: string[];
  fontSize: number;
  lineHeight: number;
  weight: number;
  style: TopicStyle;
  /** Room taken by an icon left of the text (0 without one). */
  iconW: number;
  /** Horizontal and vertical padding around the text. */
  padX: number;
  padY: number;
}

const LOOK: Record<'root' | 'branch' | 'leaf', { size: number; line: number; weight: number; wrap: number; padX: number; padY: number; minW: number; minH: number }> = {
  root: { size: 17, line: 22, weight: 600, wrap: 220, padX: 22, padY: 13, minW: 110, minH: 48 },
  branch: { size: 14, line: 19, weight: 600, wrap: 180, padX: 14, padY: 8, minW: 56, minH: 35 },
  leaf: { size: 13, line: 18, weight: 500, wrap: 200, padX: 4, padY: 4, minW: 24, minH: 26 },
};

export function topicStyle(n: DiagramNode): TopicStyle {
  if (n.attrs.shape) return 'shape';
  const depth = n.topic?.depth ?? 0;
  return depth === 0 ? 'root' : depth === 1 ? 'branch' : 'leaf';
}

/** Size of a topic drawn in the mind map's own look (not one with an explicit shape) and its wrapped text. */
export function topicGeometry(n: DiagramNode): TopicGeometry {
  const style = topicStyle(n);
  const look = LOOK[style === 'shape' ? 'branch' : style];
  const iconW = n.icon ? TOPIC_ICON + ICON_GAP : 0;
  const bold = look.weight >= 600;
  const wrap = n.width ? Math.max(40, n.width - 2 * look.padX - iconW) : look.wrap;
  const lines = wrapText(n.label, look.size, wrap, bold);
  const tw = Math.max(0, ...lines.map((l) => textWidth(l, look.size, bold)));
  let w = Math.max(look.minW, Math.ceil(tw + iconW + 2 * look.padX));
  let h = Math.max(look.minH, Math.ceil(lines.length * look.line + 2 * look.padY));
  if (n.width) w = n.width;
  if (n.height) h = n.height;
  return { w, h, lines, fontSize: look.size, lineHeight: look.line, weight: look.weight, style, iconW, padX: look.padX, padY: look.padY };
}

const colorCache = new WeakMap<Diagram, Map<string, string>>();

/** The color a topic's branch is drawn in: its own or its nearest ancestor's `color`, else its branch's color. */
export function topicColorName(d: Diagram, n: DiagramNode): string {
  let colors = colorCache.get(d);
  if (!colors) {
    // Worked out for every topic at once, outline order (parents before children): renders ask for each topic.
    colors = new Map();
    for (const x of d.nodes) {
      if (!x.topic) continue;
      const t = x.topic;
      const inherited = t.depth > 1 && t.parent ? colors.get(t.parent) : undefined;
      colors.set(x.id, (t.depth > 0 && x.color) || inherited || BRANCH_COLORS[Math.max(0, t.branch) % BRANCH_COLORS.length]);
    }
    colorCache.set(d, colors);
  }
  return colors.get(n.id) ?? BRANCH_COLORS[Math.max(0, n.topic?.branch ?? 0) % BRANCH_COLORS.length];
}

export interface BranchColors {
  /** Connectors, underlines and a branch box's border. */
  line: string;
  /** A branch box's fill. */
  fill: string;
}

/** A branch's line and fill colors in a theme (mono draws every branch in black). */
export function branchColors(color: string, t: Theme): BranchColors {
  if (t.name === 'mono') return { line: '#000000', fill: '#ffffff' };
  const pal = paletteColor(color, t.dark);
  if (pal) return { line: pal.stroke, fill: pal.fill };
  const c = cssColor(color, t.edge);
  return { line: c, fill: t.dark ? t.nodeFill : '#ffffff' };
}

/** The central topic's fill, border and text in a theme: solid ink with light text, or the topic's own color. */
export function rootColors(n: DiagramNode, t: Theme): { fill: string; stroke: string; text: string; strokeWidth: number } {
  let c: { fill: string; stroke: string; text: string; strokeWidth: number };
  if (t.name === 'mono') c = { fill: '#ffffff', stroke: '#000000', text: '#000000', strokeWidth: 2 };
  else if (t.name === 'sketch') c = { fill: '#fef3c7', stroke: '#292524', text: '#1c1917', strokeWidth: 2 };
  else c = { fill: t.text, stroke: t.text, text: t.background, strokeWidth: 0 };
  if (n.color && t.name !== 'mono') {
    const pal = paletteColor(n.color, t.dark);
    const strong = pal ? pal.stroke : cssColor(n.color, c.fill);
    c = t.name === 'sketch' ? { ...c, fill: pal ? pal.fill : c.fill } : { fill: strong, stroke: strong, text: '#ffffff', strokeWidth: 0 };
  }
  if (n.fill) c.fill = paletteColor(n.fill, t.dark)?.fill ?? cssColor(n.fill, c.fill);
  if (n.stroke) {
    c.stroke = paletteColor(n.stroke, t.dark)?.stroke ?? cssColor(n.stroke, c.stroke);
    c.strokeWidth = Math.max(c.strokeWidth, 2);
  }
  if (n.textColor) c.text = paletteColor(n.textColor, t.dark)?.label ?? cssColor(n.textColor, c.text);
  return c;
}

/** Thickness of the connector into a topic at `depth`: thick from the center, thinner further out. */
export function branchWidth(depth: number): number {
  return depth <= 1 ? 3.5 : depth === 2 ? 2.25 : 1.5;
}
