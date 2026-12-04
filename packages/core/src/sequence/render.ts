/**
 * Kind sequence: draws a sequence layout (sequence/layout.ts) in the diagram's theme. Participants are drawn with the
 * ordinary node drawing (shapes, icons, people), messages as `data-fd-kind="edge"` groups (as in graphs, so the
 * editor selects them), and the extras: lifelines, activation bars, frames, notes, bottom heads and number badges.
 */
import type { Box, Diagram, DiagramEdge, Layout, LayoutExtras, Point } from '../types.js';
import { arrowHead, arrowLength, esc, r, renderGroup, renderNode, type RenderOptions } from '../render.js';
import { edgeColor, guideColor, lineColor, type Theme } from '../style.js';
import { paletteColor } from '../colors.js';
import { textWidth } from '../measure.js';
import { BADGE_R, FRAME_LABEL_SIZE, FRAME_OP_SIZE, MSG_LINE, MSG_SIZE, NOTE_LINE, NOTE_SIZE, messageLines } from './layout.js';

export function renderSequenceBody(d: Diagram, layout: Layout, t: Theme, opts: RenderOptions): string {
  const x: LayoutExtras = layout.extras ?? {};
  const out: string[] = [];

  out.push('<g class="fd-groups">');
  for (const g of d.groups) {
    const box = layout.groups[g.id];
    if (box) out.push(renderGroup(g, box, t, 0, opts));
  }
  out.push('</g>');

  const guide = guideColor(t);
  out.push('<g class="fd-lifelines">');
  for (const l of x.lines ?? []) {
    const [a, b] = [l.points[0], l.points[l.points.length - 1]];
    out.push(
      `<path d="M${l.points.map((p) => `${r(p.x)},${r(p.y)}`).join('L')}" fill="none" stroke="${guide}" stroke-width="1.25"${l.dashed ? ' stroke-dasharray="5 4"' : ''} data-fd-kind="lifeline" data-fd-owner="${esc(l.owner)}"/>`,
    );
    if (l.end === 'cross') {
      const k = 7;
      out.push(
        `<path d="M${r(b.x - k)},${r(b.y - k)}L${r(b.x + k)},${r(b.y + k)}M${r(b.x + k)},${r(b.y - k)}L${r(b.x - k)},${r(b.y + k)}" stroke="${t.edge}" stroke-width="2" stroke-linecap="round"/>`,
      );
    }
    void a;
  }
  out.push('</g>');

  out.push('<g class="fd-bars">');
  for (const b of x.bars ?? []) {
    const node = d.nodes.find((n) => n.id === b.owner);
    const pal = paletteColor(node?.color, t.dark);
    out.push(
      `<rect x="${r(b.box.x)}" y="${r(b.box.y)}" width="${r(b.box.w)}" height="${r(b.box.h)}" rx="1.5" fill="${pal?.fill ?? (t.dark ? '#2a2728' : t.groupFill)}" stroke="${pal?.stroke ?? t.edge}" stroke-width="1" data-fd-kind="activation" data-fd-owner="${esc(b.owner)}"/>`,
    );
  }
  out.push('</g>');

  // Frames over the bars, so a tab is never hidden behind one.
  out.push('<g class="fd-frames">');
  for (const f of x.frames ?? []) out.push(frame(f, t));
  out.push('</g>');

  const badges = new Map((x.badges ?? []).map((b) => [b.owner, b]));
  out.push('<g class="fd-edges">');
  for (const e of d.edges) {
    const route = layout.edges[e.id];
    if (route && route.points.length >= 2) out.push(message(e, route.points, route.label, t, badges.get(e.id)));
  }
  out.push('</g>');

  out.push('<g class="fd-notes">');
  for (const n of x.notes ?? []) out.push(note(n, t));
  out.push('</g>');

  out.push('<g class="fd-nodes">');
  for (const n of d.nodes) {
    const box = layout.nodes[n.id];
    if (box) out.push(renderNode(n, box, t, opts));
  }
  for (const c of x.copies ?? []) {
    const n = d.nodes.find((m) => m.id === c.owner);
    if (n) out.push(renderNode(n, c.box, t, opts).replace('<g data-fd-kind="node"', '<g data-fd-kind="node" data-fd-copy="1"'));
  }
  out.push('</g>');
  return out.join('');
}

function message(e: DiagramEdge, pts: Point[], label: Box | undefined, t: Theme, badge: { at: Point; text: string } | undefined): string {
  const color = edgeColor(e, t);
  const dotted = e.style === 'dotted';
  const width = dotted ? Math.max(2, e.thickness + 0.5) : e.thickness;
  const dash = e.style === 'dashed' ? ' stroke-dasharray="6 4"' : dotted ? ' stroke-dasharray="0 4.5" stroke-linecap="round"' : '';
  const cut = (kind: string) => Math.max(0, arrowLength(kind, e.thickness) - 1);
  const p = pts.map((q) => ({ ...q }));
  // Shorten the line under a filled head so it doesn't poke through.
  const shorten = (a: Point, b: Point, by: number) => {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (by <= 0 || len < by + 1) return;
    a.x += ((b.x - a.x) / len) * by;
    a.y += ((b.y - a.y) / len) * by;
  };
  shorten(p[p.length - 1], p[p.length - 2], cut(e.arrowEnd));
  shorten(p[0], p[1], cut(e.arrowStart));
  const d = `M${p.map((q) => `${r(q.x)},${r(q.y)}`).join('L')}`;
  let s = `<g data-fd-kind="edge" data-fd-id="${esc(e.id)}">`;
  s += `<path d="${d}" fill="none" stroke="transparent" stroke-width="14" data-fd-hit="1"/>`;
  if (label) s += `<rect x="${r(label.x - 4)}" y="${r(label.y - 2)}" width="${r(label.w + 8)}" height="${r(label.h + 4)}" fill="transparent" data-fd-hit="1"/>`;
  s += `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}"${dash} stroke-linejoin="round"/>`;
  s += arrowHead(e.arrowEnd, pts[pts.length - 1], pts[pts.length - 2], color, t.background, e.thickness);
  s += arrowHead(e.arrowStart, pts[0], pts[1], color, t.background, e.thickness);
  if (e.label && label) {
    const lines = messageLines(e.label, label.w + 0.5);
    const self = pts.length > 2;
    const tx = self ? label.x : label.x + label.w / 2;
    lines.forEach((line, i) => {
      s += `<text x="${r(tx)}" y="${r(label.y + i * MSG_LINE + MSG_LINE / 2)}" font-size="${MSG_SIZE}" font-weight="400" fill="${t.text}" stroke="${t.background}" stroke-width="3" stroke-linejoin="round" paint-order="stroke" text-anchor="${self ? 'start' : 'middle'}" dominant-baseline="central" data-fd-kind="edge-label">${esc(line)}</text>`;
    });
  }
  if (badge) {
    s +=
      `<circle cx="${r(badge.at.x)}" cy="${r(badge.at.y)}" r="${BADGE_R}" fill="${t.name === 'mono' ? '#000000' : color}"/>` +
      `<text x="${r(badge.at.x)}" y="${r(badge.at.y)}" font-size="${badge.text.length > 2 ? 8 : 9.5}" font-weight="600" fill="${t.background}" text-anchor="middle" dominant-baseline="central" data-fd-kind="badge">${esc(badge.text)}</text>`;
  }
  return s + '</g>';
}

function frame(f: NonNullable<LayoutExtras['frames']>[number], t: Theme): string {
  const stroke = f.color ? lineColor(f.color, t.edge, t) : guideColor(t) === '#000000' ? '#000000' : t.edge;
  const tabFill = f.color ? (paletteColor(f.color, t.dark)?.fill ?? t.groupFill) : t.dark ? '#262324' : t.groupFill;
  const { box, tab } = f;
  const k = 6;
  let s = `<g data-fd-kind="frame" data-fd-id="${esc(f.id)}">`;
  s += `<rect x="${r(box.x)}" y="${r(box.y)}" width="${r(box.w)}" height="${r(box.h)}" rx="3" fill="none" stroke="${stroke}" stroke-width="1.25"/>`;
  s += `<path d="M${r(tab.x)},${r(tab.y)}L${r(tab.x + tab.w)},${r(tab.y)}L${r(tab.x + tab.w)},${r(tab.y + tab.h - k)}L${r(tab.x + tab.w - k)},${r(tab.y + tab.h)}L${r(tab.x)},${r(tab.y + tab.h)}Z" fill="${tabFill}" stroke="${stroke}" stroke-width="1.25" stroke-linejoin="round"/>`;
  s += `<text x="${r(tab.x + 8)}" y="${r(tab.y + tab.h / 2)}" font-size="${FRAME_OP_SIZE}" font-weight="600" fill="${t.text}" dominant-baseline="central">${esc(f.op)}</text>`;
  // Guards sit on a plate of the background, so lifelines and bars running under them don't cut through the text.
  const plate = (x: number, cy: number, text: string) =>
    `<rect x="${r(x - 3)}" y="${r(cy - 8)}" width="${r(textWidth(text, FRAME_LABEL_SIZE) + 6)}" height="16" rx="3" fill="${t.background}" fill-opacity="0.92"/>`;
  if (f.label) s += plate(tab.x + tab.w + 8, tab.y + tab.h / 2, `[${f.label}]`);
  if (f.label)
    s += `<text x="${r(tab.x + tab.w + 8)}" y="${r(tab.y + tab.h / 2)}" font-size="${FRAME_LABEL_SIZE}" font-weight="500" fill="${t.mutedText}" stroke="${t.background}" stroke-width="3" stroke-linejoin="round" paint-order="stroke" dominant-baseline="central">${esc(`[${f.label}]`)}</text>`;
  for (const dv of f.dividers) {
    s += `<path d="M${r(box.x)},${r(dv.y)}L${r(box.x + box.w)},${r(dv.y)}" stroke="${stroke}" stroke-width="1.25" stroke-dasharray="6 4"/>`;
    if (dv.label) s += plate(box.x + 10, dv.y + 12, `[${dv.label}]`);
    if (dv.label)
      s += `<text x="${r(box.x + 10)}" y="${r(dv.y + 12)}" font-size="${FRAME_LABEL_SIZE}" font-weight="500" fill="${t.mutedText}" stroke="${t.background}" stroke-width="3" stroke-linejoin="round" paint-order="stroke" dominant-baseline="central">${esc(`[${dv.label}]`)}</text>`;
  }
  return s + '</g>';
}

function note(n: NonNullable<LayoutExtras['notes']>[number], t: Theme): string {
  const pal = paletteColor(n.color, t.dark);
  const fill = pal?.fill ?? t.noteFill;
  const stroke = pal?.stroke ?? t.noteStroke;
  const text = pal?.label ?? t.noteText;
  const { x, y, w, h } = n.box;
  const k = Math.min(8, h / 3);
  let s = `<g data-fd-kind="note" data-fd-id="${esc(n.id)}">`;
  s += `<path d="M${r(x)},${r(y)}L${r(x + w - k)},${r(y)}L${r(x + w)},${r(y + k)}L${r(x + w)},${r(y + h)}L${r(x)},${r(y + h)}Z" fill="${fill}" stroke="${stroke}" stroke-width="1.25" stroke-linejoin="round" data-fd-hit="1"/>`;
  s += `<path d="M${r(x + w - k)},${r(y)}L${r(x + w - k)},${r(y + k)}L${r(x + w)},${r(y + k)}" fill="none" stroke="${stroke}" stroke-width="1.25" stroke-linejoin="round"/>`;
  const top = y + (h - n.lines.length * NOTE_LINE) / 2;
  n.lines.forEach((line, i) => {
    s += `<text x="${r(x + w / 2)}" y="${r(top + i * NOTE_LINE + NOTE_LINE / 2)}" font-size="${NOTE_SIZE}" font-weight="400" fill="${text}" text-anchor="middle" dominant-baseline="central">${esc(line)}</text>`;
  });
  return s + '</g>';
}

/** Width of a message label as drawn (for tests and exporters). */
export function messageLabelWidth(label: string): number {
  return Math.max(0, ...messageLines(label).map((l) => textWidth(l, MSG_SIZE)));
}
