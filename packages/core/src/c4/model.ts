// C4 model elements (`kind c4`): what a node's `c4` attribute means, how big the element is drawn, and its colors in
// each theme. Shared by the parser, layout (sizes), the SVG renderer and the draw.io / Excalidraw exporters.
import type { Attrs, C4Element, C4Type, DiagramNode } from '../types.js';
import { textWidth, wrapText } from '../measure.js';
import { cssColor, paletteColor } from '../colors.js';
import type { Theme } from '../style.js';
import { closest } from '../suggest.js';

export const C4_TYPES: C4Type[] = [
  'person',
  'system',
  'system-db',
  'system-queue',
  'container',
  'container-db',
  'container-queue',
  'component',
  'component-db',
  'component-queue',
];

/** What each type draws, for docs and the editor's completion. */
export const C4_TYPE_INFO: Record<C4Type, string> = {
  person: 'A person (user, actor, role): a head over a dark-blue body',
  system: 'A software system: the highest level of abstraction, blue box',
  'system-db': 'A software system that is mainly a datastore: cylinder',
  'system-queue': 'A software system that is mainly a queue or stream: sideways cylinder',
  container: 'A container (an app, a service, a website, a function): something that runs, blue box',
  'container-db': 'A database container: cylinder',
  'container-queue': 'A queue or topic container: sideways cylinder',
  component: 'A component inside a container (a module, a controller, a service class): light-blue box',
  'component-db': 'A datastore component: light-blue cylinder',
  'component-queue': 'A queue component: light-blue sideways cylinder',
};

/** Node attributes a `kind c4` diagram adds. */
export const C4_NODE_ATTRS = ['c4', 'tech', 'description', 'external'];
/** Edge attributes a `kind c4` diagram adds. */
export const C4_EDGE_ATTRS = ['tech'];

const ALIASES: Record<string, C4Type> = {
  user: 'person',
  actor: 'person',
  'software-system': 'system',
  softwaresystem: 'system',
  systemdb: 'system-db',
  systemqueue: 'system-queue',
  db: 'container-db',
  database: 'container-db',
  containerdb: 'container-db',
  queue: 'container-queue',
  containerqueue: 'container-queue',
  app: 'container',
  service: 'container',
  componentdb: 'component-db',
  componentqueue: 'component-queue',
};

const TRUE = ['true', 'yes', '1', 'on'];
const FALSE = ['false', 'no', '0', 'off'];

/**
 * Read a C4 element from a node's attributes. `c4: system-ext` (Mermaid's System_Ext) is `c4: system, external:
 * true`. Returns undefined when the node has no `c4` attribute (it's then drawn as a plain node).
 */
export function c4Element(attrs: Attrs, warn: (message: string, hint: string) => void, error: (message: string, hint: string) => void = warn): C4Element | undefined {
  if (attrs.c4 === undefined) {
    for (const k of ['tech', 'description', 'external'])
      if (attrs[k] !== undefined) {
        warn(`"${k}" needs a c4 type on the same node`, 'Say what the element is, e.g. [c4: container, tech: "Java, Spring"]; without c4 it is drawn as a plain node.');
        break;
      }
    return undefined;
  }
  let raw = attrs.c4.trim().toLowerCase().replace(/[_\s]+/g, '-');
  let external = false;
  const ext = /.-ext(ernal)?$/.exec(raw);
  if (ext) {
    ext.index += 1;
    external = true;
    raw = raw.slice(0, ext.index);
  }
  if (raw.startsWith('external-')) {
    external = true;
    raw = raw.slice('external-'.length);
  }
  let type = (C4_TYPES as string[]).includes(raw) ? (raw as C4Type) : ALIASES[raw] ?? ALIASES[raw.replace(/-/g, '')];
  if (!type) {
    const near = closest(raw, [...C4_TYPES, ...Object.keys(ALIASES)]);
    const meant = near ? ALIASES[near] ?? near : undefined;
    error(`Unknown c4 type "${attrs.c4}"`, `${meant ? `Did you mean "${meant}"? ` : ''}Use one of: ${C4_TYPES.join(', ')} (add external: true for things outside the system).`);
    type = (meant as C4Type) ?? 'system';
  }
  if (attrs.external !== undefined) {
    const v = attrs.external.trim().toLowerCase();
    if (TRUE.includes(v)) external = true;
    else if (FALSE.includes(v)) external = false;
    else warn(`Invalid external "${attrs.external}"`, 'Write external: true for an element outside the system being described (drawn grey).');
  }
  return { type, external, ...(attrs.tech ? { tech: attrs.tech } : {}), ...(attrs.description ? { description: attrs.description } : {}) };
}

/** The C4 level: person, system, container or component. */
export function c4Level(t: C4Type): 'person' | 'system' | 'container' | 'component' {
  return t === 'person' ? 'person' : (t.split('-')[0] as 'system' | 'container' | 'component');
}

/** The body the element is drawn as: a box, a cylinder (datastores) or a sideways cylinder (queues). */
export function c4Body(t: C4Type): 'box' | 'person' | 'db' | 'queue' {
  if (t === 'person') return 'person';
  if (t.endsWith('-db')) return 'db';
  if (t.endsWith('-queue')) return 'queue';
  return 'box';
}

/** The type line under the name: "[Container: Java, Spring]", "[Software System]", "[External Person]". */
export function c4TypeLine(el: C4Element): string {
  const level = c4Level(el.type);
  const base = level === 'system' ? 'System' : level === 'person' ? 'Person' : level === 'container' ? 'Container' : 'Component';
  const name = el.external ? `External ${base}` : level === 'system' ? 'Software System' : base;
  return el.tech && level !== 'person' ? `[${name}: ${el.tech}]` : `[${name}]`;
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

export const C4_NAME_SIZE = 14;
export const C4_NAME_LINE = 18;
export const C4_TYPE_SIZE = 11;
export const C4_TYPE_LINE = 15;
export const C4_DESC_SIZE = 11.5;
export const C4_DESC_LINE = 15;
const PAD_X = 14;
const PAD_Y = 14;
const MIN_INNER = 152;
const MAX_INNER = 232;
const DESC_MAX_LINES = 6;
/** A person's head: its radius, and how far the body starts below the head's top. */
export const C4_HEAD_R = 20;
export const C4_BODY_TOP = 30;
/** A datastore's lid, a queue's end cap. */
export const C4_LID = 12;
export const C4_CAP = 12;

export interface C4Geometry {
  w: number;
  h: number;
  name: string[];
  type: string[];
  desc: string[];
  /** Top of the text block (name's first line), from the element's top. */
  textTop: number;
  /** Center x of the text, from the element's left. */
  textCx: number;
  /** The body's top (below a person's head) and its height. */
  bodyTop: number;
  bodyH: number;
  /** The box drawn behind the text, without a queue's cap. */
  bodyW: number;
}

/** Size of a C4 element and its wrapped text. Shared by layout and the renderers. */
export function c4Geometry(n: DiagramNode, el: C4Element): C4Geometry {
  const body = c4Body(el.type);
  const typeLine = c4TypeLine(el);
  const nameW = Math.max(0, ...n.label.split('\n').map((l) => textWidth(l, C4_NAME_SIZE, true)));
  const typeW = textWidth(typeLine, C4_TYPE_SIZE);
  const descW = el.description ? textWidth(el.description, C4_DESC_SIZE) : 0;
  let inner = n.width ? Math.max(60, n.width - 2 * PAD_X - (body === 'queue' ? C4_CAP : 0)) : Math.min(MAX_INNER, Math.max(MIN_INNER, nameW, typeW, Math.min(descW, 200)));
  // A long description reads better on a wider element than as a tall column.
  if (!n.width && descW > inner * 4) inner = MAX_INNER;
  const name = n.label ? wrapText(n.label, C4_NAME_SIZE, inner, true) : [];
  const type = wrapText(typeLine, C4_TYPE_SIZE, inner);
  let desc = el.description ? wrapText(el.description, C4_DESC_SIZE, inner) : [];
  if (desc.length > DESC_MAX_LINES) {
    desc = desc.slice(0, DESC_MAX_LINES);
    desc[DESC_MAX_LINES - 1] = desc[DESC_MAX_LINES - 1].replace(/\s*\S*$/, '') + '…';
  }
  const textH = name.length * C4_NAME_LINE + 2 + type.length * C4_TYPE_LINE + (desc.length ? 8 + desc.length * C4_DESC_LINE : 0);
  const lid = body === 'db' ? C4_LID : 0;
  const bodyTop = body === 'person' ? C4_BODY_TOP : 0;
  const top = body === 'person' ? C4_HEAD_R + 4 : PAD_Y;
  let bodyH = Math.max(body === 'person' ? 96 : 84, top + lid + textH + PAD_Y);
  if (n.height) bodyH = Math.max(40, n.height - bodyTop);
  const bodyW = Math.ceil(inner + 2 * PAD_X);
  const w = bodyW + (body === 'queue' ? C4_CAP : 0);
  const h = Math.ceil(bodyTop + bodyH);
  const textTop = bodyTop + lid + (bodyH - lid - textH) / 2 + (body === 'person' ? 6 : 0);
  return { w, h, name, type, desc, textTop, textCx: bodyW / 2, bodyTop, bodyH, bodyW };
}

// ---------------------------------------------------------------------------
// Colors
// ---------------------------------------------------------------------------

interface C4Colors {
  fill: string;
  stroke: string;
  text: string;
  /** The type line and description. */
  muted: string;
}

/** The C4 model's own colors (as C4-PlantUML and Structurizr draw them): fill, border, text. */
const STANDARD: Record<string, [string, string, string]> = {
  person: ['#08427b', '#073b6f', '#ffffff'],
  system: ['#1168bd', '#0b4884', '#ffffff'],
  container: ['#438dd5', '#3c7fc0', '#ffffff'],
  component: ['#85bbf0', '#78a8d8', '#000000'],
  'ext-person': ['#686868', '#5a5a5a', '#ffffff'],
  'ext-system': ['#999999', '#8a8a8a', '#ffffff'],
  'ext-container': ['#b3b3b3', '#a6a6a6', '#ffffff'],
  'ext-component': ['#cccccc', '#bfbfbf', '#000000'],
};

/** The same roles for the dark theme: a little deeper, so white text and the dark page both read. */
const DARK: Record<string, [string, string, string]> = {
  person: ['#0b4a8b', '#3a75b5', '#ffffff'],
  system: ['#1561ad', '#4a8bd0', '#ffffff'],
  container: ['#2f73b8', '#5d9ad8', '#ffffff'],
  component: ['#244d77', '#5d8fc4', '#e6f0fb'],
  'ext-person': ['#4f4f4f', '#7a7a7a', '#ffffff'],
  'ext-system': ['#5e5e5e', '#858585', '#ffffff'],
  'ext-container': ['#6b6b6b', '#8f8f8f', '#ffffff'],
  'ext-component': ['#3d3d3d', '#6e6e6e', '#e6e6e6'],
};

/** Sketch: soft washes of the same blues and greys under the sketch theme's ink. */
const SKETCH: Record<string, [string, string, string]> = {
  person: ['#b9cfee', '#292524', '#1c1917'],
  system: ['#cfe0f6', '#292524', '#1c1917'],
  container: ['#deebfa', '#292524', '#1c1917'],
  component: ['#edf4fc', '#292524', '#1c1917'],
  'ext-person': ['#dcd8d2', '#292524', '#1c1917'],
  'ext-system': ['#e7e4df', '#292524', '#1c1917'],
  'ext-container': ['#efede9', '#292524', '#1c1917'],
  'ext-component': ['#f5f3f0', '#292524', '#1c1917'],
};

/** Fill, border and text colors of a C4 element in a theme; a node's color, fill, stroke and text override them. */
export function c4Colors(n: DiagramNode, el: C4Element, t: Theme): C4Colors {
  const role = (el.external ? 'ext-' : '') + c4Level(el.type);
  let fill: string;
  let stroke: string;
  let text: string;
  if (t.name === 'mono') {
    fill = el.external ? '#eeeeee' : '#ffffff';
    stroke = '#000000';
    text = '#000000';
  } else {
    const table = t.name === 'dark' ? DARK : t.name === 'sketch' ? SKETCH : STANDARD;
    [fill, stroke, text] = table[role];
  }
  if (n.color) {
    const pal = paletteColor(n.color, t.dark);
    // A named color fills the element with its strong tone (C4 elements are solid), keeping the text readable.
    fill = pal ? pal.stroke : cssColor(n.color, fill);
    stroke = pal ? pal.label : fill;
    text = t.dark ? '#ffffff' : '#ffffff';
    if (t.name === 'mono' || t.name === 'sketch') {
      fill = pal ? pal.fill : fill;
      stroke = t.name === 'mono' ? '#000000' : '#292524';
      text = t.text;
    }
  }
  if (n.fill) fill = paletteColor(n.fill, t.dark)?.fill ?? cssColor(n.fill, fill);
  if (n.stroke) stroke = paletteColor(n.stroke, t.dark)?.stroke ?? cssColor(n.stroke, stroke);
  if (n.textColor) text = paletteColor(n.textColor, t.dark)?.label ?? cssColor(n.textColor, text);
  return { fill, stroke, text, muted: text };
}

/** The text of a C4 relationship's label: its description, then "[tech]" on a line of its own. */
export function c4EdgeText(label: string | undefined, tech: string | undefined): string | undefined {
  if (!tech) return label;
  return label ? `${label}\n[${tech}]` : `[${tech}]`;
}
