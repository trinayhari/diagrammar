/**
 * Mermaid `mindmap` interop: import a Mermaid mind map (indentation, the (( )) [ ] ( ) {{ }} )( shapes, ::icon())
 * as a `kind mindmap` outline, and export a mind map as Mermaid.
 */
import type { Diagram, DiagramNode, Shape } from '../types.js';
import type { ImportResult } from './common.js';
import { printAttrs, printLabel } from '../edits.js';
import { indentWidth, topicSlug } from '../mindmap/outline.js';

/** Mermaid's node delimiters, longest first, and the shape each draws. */
const DELIMS: Array<[string, string, Shape | 'cloud']> = [
  ['((', '))', 'circle'],
  ['))', '((', 'cloud'],
  ['{{', '}}', 'hexagon'],
  ['(', ')', 'rounded'],
  [')', '(', 'cloud'],
  ['[', ']', 'rect'],
];

/** Mermaid text: quotes and markdown strings dropped, <br> as a line break, **bold** and *italic* as plain text. */
function plainText(s: string): string {
  let t = s.trim();
  if (/^"[\s\S]*"$/.test(t)) t = t.slice(1, -1);
  if (/^`[\s\S]*`$/.test(t)) t = t.slice(1, -1);
  return t
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/#quot;/g, '"')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

/**
 * The icon name for a Mermaid icon class: "mdi mdi-skull" → mdi:skull. Font Awesome classes ("fa fa-book") take the
 * Material Design icon of the same name (mdi:book), since Font Awesome isn't among Diagrammar's icon sets; brand
 * icons (fab) take simple-icons.
 */
function iconName(cls: string): string | undefined {
  const parts = cls.trim().split(/\s+/);
  const name = parts.find((p) => /^(fa|mdi)-/.test(p));
  if (!name) return undefined;
  if (name.startsWith('mdi-')) return `mdi:${name.slice(4)}`;
  return parts.includes('fab') ? `simple-icons:${name.slice(3)}` : `mdi:${name.slice(3)}`;
}

interface MTopic {
  label: string;
  id?: string;
  shape?: string;
  icon?: string;
  width: number;
  depth: number;
}

export function importMermaidMindmap(text: string, ctx: { title?: string }): ImportResult {
  const warnings: string[] = [];
  const lines = text.split('\n');
  lines.shift(); // the "mindmap" header
  const topics: MTopic[] = [];
  const stack: MTopic[] = [];
  let classes = 0;
  let faIcons = 0;
  for (const raw of lines) {
    if (!raw.trim()) continue;
    const width = indentWidth(/^[ \t]*/.exec(raw)![0]);
    let line = raw.trim();
    const icon = /^::icon\((.*)\)\s*$/.exec(line);
    if (icon) {
      const last = topics[topics.length - 1];
      const name = iconName(icon[1]);
      if (last && name) {
        last.icon = name;
        if (!icon[1].includes('mdi-')) faIcons++;
      }
      else if (last) warnings.push(`Skipped the icon "${icon[1]}" (only Font Awesome and Material Design icon classes map to icon names).`);
      continue;
    }
    if (line.startsWith(':::')) {
      classes++;
      continue;
    }
    const cls = /\s*:::.*$/.exec(line);
    if (cls) {
      classes++;
      line = line.slice(0, cls.index);
    }
    let id: string | undefined;
    let label = line;
    let shape: string | undefined;
    for (const [open, close, s] of DELIMS) {
      const at = line.indexOf(open);
      if (at < 0 || !line.endsWith(close) || line.length < at + open.length + close.length) continue;
      const before = line.slice(0, at).trim();
      if (/\s/.test(before) || /[()[\]{}]/.test(before)) continue;
      id = before || undefined;
      label = line.slice(at + open.length, line.length - close.length);
      shape = s;
      break;
    }
    const t: MTopic = { label: plainText(label) || id || 'topic', id, shape, width, depth: 0 };
    while (stack.length && stack[stack.length - 1].width >= width) stack.pop();
    if (!stack.length && topics.length) {
      warnings.push(`"${t.label}" is a second central topic; it was put under "${topics[0].label}" (a mind map has one).`);
      stack.push(topics[0]);
    }
    t.depth = stack.length;
    topics.push(t);
    stack.push(t);
  }
  if (!topics.length) return { source: '', warnings: ['The Mermaid mind map has no topics.'] };
  if (faIcons) warnings.push(`Font Awesome icons became the Material Design (mdi:) or Simple Icons icon of the same name; an "Unknown icon" warning means there is none: find one with search_icons.`);
  if (classes) warnings.push(`Skipped ${classes} ":::class" style${classes > 1 ? 's' : ''} (Mermaid CSS classes); give topics a color instead, e.g. [color: purple].`);
  const out = ['kind mindmap'];
  if (ctx.title) out.push(`title ${JSON.stringify(ctx.title)}`);
  // Ids are kept when they're valid and differ from what the topic's text would give it anyway.
  const used = new Set<string>();
  topics.forEach((t, i) => {
    const attrs: Record<string, string> = {};
    // The central topic keeps Diagrammar's own look (Mermaid's root is usually drawn as a circle just to stand out).
    if (t.shape && i > 0) attrs.shape = t.shape;
    if (t.icon) attrs.icon = t.icon;
    const idOk = t.id && /^[a-z_][a-z0-9_]*$/.test(t.id) && !used.has(t.id) && t.id !== topicSlug(t.label);
    if (idOk) used.add(t.id!);
    const text = idOk ? `${t.id}: ${printLabel(t.label)}` : topicText(t.label);
    const a = printAttrs(attrs);
    out.push('  '.repeat(t.depth) + text + (a ? ' ' + a : ''));
  });
  return { source: out.join('\n') + '\n', warnings };
}

/** A topic's text on its own line, quoted where it would read as an id ("Q1: plan") or a directive. */
function topicText(label: string): string {
  const p = printLabel(label);
  if (p === label && (/^[a-z_][a-z0-9_.-]*\s*:(\s|$)/.test(label) || /^(title|theme|direction|spacing|kind|layout)(\s|$)/.test(label) || label.startsWith('['))) return JSON.stringify(label);
  return p;
}

const SHAPE_DELIMS: Partial<Record<Shape, [string, string]>> = {
  rect: ['[', ']'],
  rounded: ['(', ')'],
  stadium: ['(', ')'],
  circle: ['((', '))'],
  ellipse: ['((', '))'],
  hexagon: ['{{', '}}'],
  cloud: [')', '('],
};

function mermaidIcon(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const [set, icon] = name.split(':');
  if (!icon) return undefined;
  if (set === 'mdi') return `mdi mdi-${icon}`;
  const fa: Record<string, string> = { fa: 'fa', 'fa6-solid': 'fas', 'fa-solid': 'fas', 'fa6-regular': 'far', 'fa-regular': 'far', 'fa6-brands': 'fab', 'fa-brands': 'fab' };
  return fa[set] ? `${fa[set]} fa-${icon}` : undefined;
}

/** A mind map as Mermaid `mindmap` text: the outline indented two spaces a level, shapes as Mermaid's delimiters. */
export function exportMermaidMindmap(d: Diagram): string {
  const out: string[] = [];
  if (d.title) out.push('---', `title: ${JSON.stringify(d.title)}`, '---');
  out.push('mindmap');
  const kids = new Map<string | null, DiagramNode[]>();
  for (const n of d.nodes) if (n.topic) kids.set(n.topic.parent, [...(kids.get(n.topic.parent) ?? []), n]);
  const text = (s: string) => s.replace(/"/g, '#quot;').replace(/\n/g, '<br/>');
  const visit = (parent: string | null, depth: number) => {
    for (const n of kids.get(parent) ?? []) {
      const ind = '  '.repeat(depth + 1);
      const delims = depth === 0 ? (['((', '))'] as [string, string]) : n.attrs.shape ? SHAPE_DELIMS[n.shape] ?? ['[', ']'] : undefined;
      const special = /[()[\]{}]|^:::?|^\s|#quot;/.test(n.label) || n.label.includes('\n');
      const id = n.id.replace(/[^A-Za-z0-9_]/g, '_');
      if (delims) out.push(`${ind}${id}${delims[0]}${special ? `"${text(n.label)}"` : n.label}${delims[1]}`);
      else if (special) out.push(`${ind}${id}["${text(n.label)}"]`);
      else out.push(`${ind}${n.label}`);
      const icon = mermaidIcon(n.icon);
      if (icon) out.push(`${ind}::icon(${icon})`);
      if (depth < 64) visit(n.id, depth + 1);
    }
  };
  visit(null, 0);
  return out.join('\n') + '\n';
}
