// The diagram look: theme tokens and the colors each node, group and edge is drawn in. Shared by the SVG
// renderer and the draw.io / Excalidraw exporters, so an export looks like the drawing.
import type { DiagramEdge, DiagramGroup, DiagramNode } from './types.js';
import { cssColor, paletteColor, tint, withAlpha } from './colors.js';
import { KIND_STYLES, groupKind, type GroupKind, type KindHeader } from './kinds.js';
import { textWidth } from './measure.js';

export interface Theme {
  name: string;
  background: string;
  /** Labels and the title. */
  text: string;
  /** Sublabels. */
  mutedText: string;
  nodeFill: string;
  nodeStroke: string;
  nodeStrokeWidth: number;
  groupFill: string;
  /** Fill of a plain group nested in another plain group, so the two read apart. */
  groupFillNested: string;
  groupStroke: string;
  groupText: string;
  edge: string;
  /** Edge label pills. */
  edgeLabelBg: string;
  edgeLabelBorder: string;
  edgeLabelText: string;
  /** Tile behind generic glyph icons (lucide:, mdi:) and the glyph's color. */
  tileFill: string;
  tileGlyph: string;
  /** Tile behind brand logos (logos:, simple-icons:, devicon:). */
  brandTileFill: string;
  brandTileStroke: string;
  /** Color of one-color logos on the brand tile. */
  brandGlyph: string;
  /** A person's figure. */
  person: string;
  noteFill: string;
  noteStroke: string;
  noteText: string;
  font: string;
  monoFont: string;
  dark: boolean;
}

const FONT = 'Geist, Inter, system-ui, sans-serif';
const MONO = "'Geist Mono', ui-monospace, SFMono-Regular, Menlo, monospace";

export const THEME_DEFS: Record<string, Theme> = {
  default: {
    name: 'default',
    background: '#fafafa',
    text: '#1a1718',
    mutedText: '#6b6768',
    nodeFill: '#ffffff',
    nodeStroke: '#dad6d7',
    nodeStrokeWidth: 1.25,
    groupFill: '#f5f4f4',
    groupFillNested: '#ffffff',
    groupStroke: '#e3e0e1',
    groupText: '#373737',
    edge: '#8e898a',
    edgeLabelBg: '#ffffff',
    edgeLabelBorder: '#e8e6e7',
    edgeLabelText: '#5e5a5b',
    tileFill: '#f0efef',
    tileGlyph: '#373737',
    brandTileFill: '#ffffff',
    brandTileStroke: '#e8e6e7',
    brandGlyph: '#1a1718',
    person: '#4a4647',
    noteFill: '#ffffe0',
    noteStroke: '#d6da84',
    noteText: '#5e6414',
    font: FONT,
    monoFont: MONO,
    dark: false,
  },
  dark: {
    name: 'dark',
    background: '#151314',
    text: '#edebec',
    mutedText: '#a19c9d',
    nodeFill: '#1e1c1d',
    nodeStroke: '#3a3637',
    nodeStrokeWidth: 1.25,
    groupFill: '#191718',
    groupFillNested: '#151314',
    groupStroke: '#2e2a2b',
    groupText: '#cfcacc',
    edge: '#7e797a',
    edgeLabelBg: '#1c1a1b',
    edgeLabelBorder: '#332f30',
    edgeLabelText: '#b5b0b1',
    tileFill: '#262324',
    tileGlyph: '#cfcacc',
    // Logos are drawn for white backgrounds (and some are black), so their tile stays white in the dark.
    brandTileFill: '#ffffff',
    brandTileStroke: '#332f30',
    brandGlyph: '#1a1718',
    person: '#b5b0b1',
    noteFill: '#2c2c1c',
    noteStroke: '#6e6f30',
    noteText: '#e6e8a8',
    font: FONT,
    monoFont: MONO,
    dark: true,
  },
  mono: {
    name: 'mono',
    background: '#ffffff',
    text: '#000000',
    mutedText: '#333333',
    nodeFill: '#ffffff',
    nodeStroke: '#000000',
    nodeStrokeWidth: 1.25,
    groupFill: '#ffffff',
    groupFillNested: '#ffffff',
    groupStroke: '#000000',
    groupText: '#000000',
    edge: '#000000',
    edgeLabelBg: '#ffffff',
    edgeLabelBorder: '#000000',
    edgeLabelText: '#000000',
    tileFill: '#ffffff',
    tileGlyph: '#000000',
    brandTileFill: '#ffffff',
    brandTileStroke: '#000000',
    brandGlyph: '#000000',
    person: '#000000',
    noteFill: '#ffffff',
    noteStroke: '#000000',
    noteText: '#000000',
    font: FONT,
    monoFont: MONO,
    dark: false,
  },
  sketch: {
    name: 'sketch',
    background: '#fffdf7',
    text: '#1c1917',
    mutedText: '#57534e',
    nodeFill: '#fffdf7',
    nodeStroke: '#292524',
    nodeStrokeWidth: 1.5,
    groupFill: '#fef9ec',
    groupFillNested: '#fffdf7',
    groupStroke: '#a8a29e',
    groupText: '#44403c',
    edge: '#44403c',
    edgeLabelBg: '#fffdf7',
    edgeLabelBorder: '#d6d3d1',
    edgeLabelText: '#44403c',
    tileFill: '#f5f0e6',
    tileGlyph: '#292524',
    brandTileFill: '#fffdf7',
    brandTileStroke: '#a8a29e',
    brandGlyph: '#292524',
    person: '#292524',
    noteFill: '#fef3c7',
    noteStroke: '#a8a29e',
    noteText: '#44403c',
    font: "Virgil, 'Comic Neue', 'Comic Sans MS', 'Segoe Print', cursive",
    monoFont: MONO,
    dark: false,
  },
};

export function themeOf(name: string | undefined): Theme {
  return (name && THEME_DEFS[name]) || THEME_DEFS.default;
}

const isHex6 = (v: string) => /^#[0-9a-f]{6}$/i.test(v);

/** A color attribute's CSS color in this theme: palette names take the mode's stroke. */
export function lineColor(v: string | undefined, fallback: string, t: Theme): string {
  return paletteColor(v, t.dark)?.stroke ?? cssColor(v, fallback);
}

/** Sequence lifelines and frame lines: quieter than edges. Shared by the renderer and the exporters. */
export function guideColor(t: Theme): string {
  return t.name === 'mono' ? '#000000' : t.dark ? '#5c5758' : '#b4afb0';
}

/** Fill, stroke and label color of a node. A coloured node takes the palette's stroke and fill; its label stays neutral. */
export function nodeColors(n: DiagramNode, t: Theme) {
  let fill = n.shape === 'note' ? t.noteFill : t.nodeFill;
  let stroke = n.shape === 'note' ? t.noteStroke : t.nodeStroke;
  let text = n.shape === 'note' ? t.noteText : t.text;
  const pal = paletteColor(n.color, t.dark);
  if (pal) {
    stroke = pal.stroke;
    fill = pal.fill;
  } else if (n.color) {
    stroke = cssColor(n.color, stroke);
    if (isHex6(n.color)) fill = t.dark ? n.color + '26' : tint(n.color, 0.92);
  }
  if (n.fill) fill = paletteColor(n.fill, t.dark)?.fill ?? cssColor(n.fill, fill);
  if (n.stroke) stroke = lineColor(n.stroke, stroke, t);
  if (n.textColor) text = paletteColor(n.textColor, t.dark)?.label ?? cssColor(n.textColor, text);
  return { fill, stroke, text, colored: !!(pal || n.color), filled: !!n.fill };
}

export interface GroupStyle {
  kind?: GroupKind;
  fill: string;
  stroke: string;
  strokeWidth: number;
  dash?: string;
  radius: number;
  title: string;
  titleWeight: number;
  /** The icon drawn in the header: the group's own, else the one its kind implies. */
  icon?: string;
  /** True when `icon` is the group's own (an unknown one is then reported). */
  ownIcon: boolean;
  header: KindHeader | { type: 'generic' };
}

/** How a group is drawn: a plain panel, a coloured one, or a vendor boundary for its kind. */
export function groupStyle(g: DiagramGroup, depth: number, t: Theme): GroupStyle {
  const kind = groupKind(g);
  const pal = paletteColor(g.color, t.dark);
  const hex = g.color && !pal && isHex6(g.color) ? g.color : undefined;
  const m = t.dark ? 1 : 0;
  let s: GroupStyle;
  if (kind) {
    const k = KIND_STYLES[kind];
    s = {
      kind,
      fill: k.fill ? k.fill[m] : 'none',
      stroke: k.stroke[m],
      strokeWidth: k.strokeWidth,
      dash: k.dash,
      radius: k.radius,
      title: k.title[m],
      titleWeight: k.titleWeight,
      icon: g.icon ?? (k.header.type === 'flush' || k.header.type === 'inset' ? k.header.icon : undefined),
      ownIcon: !!g.icon,
      header: k.header,
    };
    if (pal) Object.assign(s, { stroke: pal.stroke, title: pal.label, ...(k.fill ? { fill: pal.fill } : {}) });
    else if (hex) Object.assign(s, { stroke: hex, title: hex });
  } else {
    s = {
      fill: depth % 2 ? t.groupFillNested : t.groupFill,
      stroke: t.groupStroke,
      strokeWidth: 1,
      radius: 12,
      title: t.groupText,
      titleWeight: 600,
      icon: g.icon,
      ownIcon: !!g.icon,
      header: { type: 'generic' },
    };
    if (pal) Object.assign(s, { fill: pal.fill, stroke: withAlpha(pal.stroke, 0.55), title: pal.label });
    else if (hex) Object.assign(s, { fill: t.dark ? hex + '1f' : tint(hex, 0.93), stroke: withAlpha(hex, 0.55), title: t.dark ? tint(hex, 0.35) : hex });
    else if (g.color) Object.assign(s, { stroke: cssColor(g.color, s.stroke) });
  }
  if (g.fill) s.fill = paletteColor(g.fill, t.dark)?.fill ?? cssColor(g.fill, s.fill);
  if (g.stroke) s.stroke = lineColor(g.stroke, s.stroke, t);
  return s;
}

/** Edge line color: the theme's, or the edge's color (palette names take the mode's stroke). */
export function edgeColor(e: DiagramEdge, t: Theme): string {
  return lineColor(e.color, t.edge, t);
}

/** How an icon is drawn. */
export type IconStyle =
  /** A vendor's official architecture icon (aws:, azure:, gcp:, k8s:), drawn as shipped: its own tile or shape. */
  | 'official'
  /** A generic glyph (lucide:, mdi: …), drawn on a soft tile in the glyph color. */
  | 'glyph'
  /** A product logo (logos:, simple-icons:, devicon: …), drawn in its own colors on a white tile. */
  | 'brand';

const OFFICIAL = new Set(['aws', 'azure', 'gcp', 'k8s']);
const GLYPHS = new Set([
  'lucide', 'mdi', 'mdi-light', 'tabler', 'ph', 'heroicons', 'heroicons-outline', 'heroicons-solid', 'material-symbols',
  'material-symbols-light', 'ic', 'carbon', 'ri', 'bi', 'fa', 'fa6-solid', 'fa6-regular', 'fa-solid', 'fa-regular', 'ion',
  'octicon', 'iconoir', 'radix-icons', 'fluent', 'uil', 'bx', 'bxs', 'majesticons', 'akar-icons', 'solar', 'mingcute',
  'hugeicons', 'lets-icons', 'humbleicons', 'gg', 'feather', 'eva', 'clarity', 'codicon', 'system-uicons',
]);

export function iconStyle(name: string): IconStyle {
  const n = name.trim().toLowerCase();
  const prefix = n.split(':')[0];
  if (OFFICIAL.has(prefix) || n.startsWith('logos:aws-')) return 'official';
  if (GLYPHS.has(prefix)) return 'glyph';
  return 'brand';
}

/**
 * Size an official icon is drawn at inside an icon node's 48 px slot: AWS and Kubernetes icons fill it (AWS's
 * square is the tile), Azure's and Google's are drawn at 40, as their guides show them.
 */
export function officialIconSize(name: string, slot: number): number {
  const p = name.trim().toLowerCase().split(':')[0];
  return p === 'azure' || p === 'gcp' ? Math.round((slot * 40) / 48) : slot;
}

/** Whether an official icon is a square tile of its own (AWS service and group icons), clipped to a radius inline. */
export function isTileIcon(name: string): boolean {
  const n = name.trim().toLowerCase();
  return n.startsWith('aws:') || n.startsWith('logos:aws-');
}

/** Geist Mono's advance width, in em (every character). */
export const MONO_ADVANCE = 0.6;

export interface GroupHeader {
  /** The title (without a trailing CIDR, which is drawn after it in mono). */
  title: string;
  cidr?: string;
  titleX: number;
  /** Vertical middle of the title, from the group's top. */
  titleCy: number;
  titleWidth: number;
  titleWeight: number;
  icon?: { name: string; x: number; y: number; size: number; own: boolean };
  chip?: { text: string; x: number; y: number; w: number; h: number };
  cube?: { x: number; y: number; size: number; color: string };
}

const CIDR = /^(.*\S)\s+(\d{1,3}(?:\.\d{1,3}){3}\/\d{1,2})$/;

/** Where a group's header icon, chip and title go (the same in every theme). */
export function groupHeader(g: DiagramGroup): GroupHeader {
  const kind = groupKind(g);
  const header: KindHeader | { type: 'generic' } = kind ? KIND_STYLES[kind].header : { type: 'generic' };
  const weight = kind ? KIND_STYLES[kind].titleWeight : 600;
  const m = kind ? CIDR.exec(g.label) : null;
  const title = m ? m[1] : g.label;
  const cidr = m ? m[2] : undefined;
  const titleWidth = textWidth(title, 12, weight >= 600) + (cidr ? 4 + cidr.length * 11 * MONO_ADVANCE : 0);
  const own = g.icon ? { name: g.icon, own: true } : undefined;
  const base = { title, cidr, titleWidth, titleWeight: weight };
  switch (header.type) {
    case 'flush': {
      const name = own?.name ?? header.icon;
      return { ...base, titleX: 32, titleCy: 12, icon: { name, x: 0, y: 0, size: 24, own: !!own } };
    }
    case 'inset':
      return { ...base, titleX: header.x + header.size + 8, titleCy: header.y + header.size / 2, icon: { name: own?.name ?? header.icon, x: header.x, y: header.y, size: header.size, own: !!own } };
    case 'chip': {
      if (own) return { ...base, titleX: 40, titleCy: 21, icon: { ...own, x: 10, y: 10, size: 22 } };
      const w = Math.round(header.text.length * 10.5 * MONO_ADVANCE + 10);
      return { ...base, titleX: 10 + w + 8, titleCy: 20, chip: { text: header.text, x: 10, y: 12, w, h: 16 } };
    }
    case 'cube':
      if (own) return { ...base, titleX: 38, titleCy: 20, icon: { ...own, x: 10, y: 10, size: 20 } };
      return { ...base, titleX: 38, titleCy: 20, cube: { x: 10, y: 10, size: 20, color: header.color } };
    case 'none':
      if (own) return { ...base, titleX: 34, titleCy: 16, icon: { ...own, x: 10, y: 7, size: 18 } };
      return { ...base, titleX: 12, titleCy: 16 };
    default:
      if (own) return { ...base, titleX: 34, titleCy: 16, icon: { ...own, x: 10, y: 7, size: 18 } };
      return { ...base, titleX: 12, titleCy: 16 };
  }
}
