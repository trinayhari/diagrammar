/** Lucide icons for node shapes (toolbar, inspector, menus) and the preview of an Iconify icon. */
import type { Shape } from '@diagrammar/core';
import {
  Circle,
  CircleDot,
  Clock,
  Disc,
  Minus,
  PanelTop,
  RotateCcw,
  Cloud,
  Inbox,
  Send,
  Cylinder,
  Diamond,
  Ellipse,
  FileText,
  Hexagon,
  Image,
  Pill,
  RectangleHorizontal,
  Square,
  StickyNote,
  Table2,
  Type,
  UserRound,
  type LucideIcon,
  type LucideProps,
} from 'lucide-react';

const ICONS: Record<string, [LucideIcon, string?]> = {
  icon: [Image],
  rounded: [Square],
  rect: [RectangleHorizontal],
  circle: [Circle],
  ellipse: [Ellipse],
  diamond: [Diamond],
  cylinder: [Cylinder],
  person: [UserRound],
  cloud: [Cloud],
  hexagon: [Hexagon],
  document: [FileText],
  note: [StickyNote],
  text: [Type],
  // No Lucide glyph of their own: a turned cylinder, a skewed rectangle, a level capsule.
  queue: [Cylinder, 'rotate(90deg)'],
  parallelogram: [RectangleHorizontal, 'skewX(-16deg) scaleX(0.9)'],
  stadium: [Pill, 'rotate(-45deg)'],
  table: [Table2],
  // UML classes, state machine pseudo-states (an activity diagram's start, final and bar too) and activity signals.
  class: [PanelTop],
  start: [Disc],
  final: [CircleDot],
  choice: [Diamond, 'scale(0.8)'],
  bar: [Minus],
  history: [RotateCcw],
  'deep-history': [Clock],
  send: [Send],
  receive: [Inbox],
};

/** The names people know shapes by, for labels and tooltips. */
export const SHAPE_LABELS: Record<string, string> = {
  icon: 'Icon tile',
  rounded: 'Rounded',
  rect: 'Rectangle',
  circle: 'Circle',
  ellipse: 'Ellipse',
  diamond: 'Diamond',
  cylinder: 'Cylinder',
  person: 'Person',
  cloud: 'Cloud',
  hexagon: 'Hexagon',
  document: 'Document',
  note: 'Note',
  text: 'Text',
  queue: 'Queue',
  parallelogram: 'Parallelogram',
  stadium: 'Stadium',
  table: 'Table',
  class: 'Class',
  start: 'Start',
  final: 'Final state',
  choice: 'Choice',
  bar: 'Fork / join bar',
  history: 'History',
  'deep-history': 'Deep history',
  send: 'Send signal',
  receive: 'Receive signal',
};

export function ShapeIcon({ shape, size = 15, ...rest }: { shape: Shape | string } & LucideProps) {
  const [Icon, transform] = ICONS[shape] ?? ICONS.rounded;
  return <Icon size={size} aria-hidden="true" style={transform ? { transform } : undefined} {...rest} />;
}

export function IconPreview({ svg, size = 20 }: { svg?: string; size?: number }) {
  if (!svg) return <span className="icon-preview empty" style={{ width: size, height: size }} />;
  return <span className="icon-preview" style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** Inline SVG markup for an Iconify icon body. */
export function iconMarkup(data: { body: string; width: number; height: number } | undefined): string | undefined {
  if (!data) return undefined;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${data.width} ${data.height}" width="100%" height="100%">${data.body}</svg>`;
}
