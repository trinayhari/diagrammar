// Drawing C4 elements (`kind c4`) as the C4 model draws them: a solid box (a cylinder for a datastore, a sideways
// cylinder for a queue, a head over a body for a person) with the name in bold, the "[Container: tech]" line and
// the description wrapped under it, in the C4 blues (grey for external elements).
import type { Box, C4Element, DiagramNode } from '../types.js';
import type { Theme } from '../style.js';
import { C4_CAP, C4_DESC_LINE, C4_DESC_SIZE, C4_HEAD_R, C4_LID, C4_NAME_LINE, C4_NAME_SIZE, C4_TYPE_LINE, C4_TYPE_SIZE, c4Body, c4Colors, c4Geometry } from './model.js';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r = (n: number) => Math.round(n * 10) / 10;

function text(lines: string[], cx: number, y0: number, lineHeight: number, size: number, weight: number, color: string, opacity = 1): string {
  const op = opacity < 1 ? ` fill-opacity="${opacity}"` : '';
  return lines
    .map((l, i) => `<text x="${r(cx)}" y="${r(y0 + i * lineHeight + lineHeight / 2)}" font-size="${size}" font-weight="${weight}" fill="${color}"${op} text-anchor="middle" dominant-baseline="central">${esc(l)}</text>`)
    .join('');
}

/** The outline of a C4 element's body, with (x, y) at its top-left: box, person, cylinder or sideways cylinder. */
export function c4BodyPath(el: C4Element, w: number, bodyTop: number, bodyH: number): string {
  const body = c4Body(el.type);
  const y0 = bodyTop;
  const y1 = bodyTop + bodyH;
  if (body === 'db') {
    const ry = C4_LID / 2;
    return `M0,${r(y0 + ry)}A${r(w / 2)},${ry} 0 0 1 ${r(w)},${r(y0 + ry)}L${r(w)},${r(y1 - ry)}A${r(w / 2)},${ry} 0 0 1 0,${r(y1 - ry)}Z`;
  }
  if (body === 'queue') {
    const rx = C4_CAP / 2;
    return `M${rx},${r(y0)}L${r(w - rx)},${r(y0)}A${rx},${r(bodyH / 2)} 0 0 1 ${r(w - rx)},${r(y1)}L${rx},${r(y1)}A${rx},${r(bodyH / 2)} 0 0 1 ${rx},${r(y0)}Z`;
  }
  // A person's body has round shoulders; boxes have soft corners.
  const top = body === 'person' ? Math.min(30, bodyH / 2.5, w / 4) : 10;
  const bottom = 10;
  return (
    `M${top},${r(y0)}L${r(w - top)},${r(y0)}A${top},${top} 0 0 1 ${r(w)},${r(y0 + top)}L${r(w)},${r(y1 - bottom)}A${bottom},${bottom} 0 0 1 ${r(w - bottom)},${r(y1)}` +
    `L${bottom},${r(y1)}A${bottom},${bottom} 0 0 1 0,${r(y1 - bottom)}L0,${r(y0 + top)}A${top},${top} 0 0 1 ${top},${r(y0)}Z`
  );
}

/** A C4 element at its layout box, as an SVG group the editor can hit-test (data-fd-kind="node"). */
export function renderC4Node(n: DiagramNode, el: C4Element, box: Box, t: Theme): string {
  const g = c4Geometry(n, el);
  const c = c4Colors(n, el, t);
  const sw = t.name === 'sketch' ? 1.5 : 1.25;
  const body = c4Body(el.type);
  let s = `<g data-fd-kind="node" data-fd-id="${esc(n.id)}" data-fd-c4="${el.type}${el.external ? ' external' : ''}" transform="translate(${r(box.x)},${r(box.y)})">`;
  const tip = [el.description && el.description !== g.desc.join(' ') ? el.description : '', n.note, n.link].filter(Boolean).join('\n');
  if (tip) s += `<title>${esc(tip)}</title>`;
  s += `<rect width="${box.w}" height="${box.h}" fill="transparent" data-fd-hit="1"/>`;
  const bodyW = body === 'queue' ? box.w : box.w;
  s += `<path d="${c4BodyPath(el, bodyW, g.bodyTop, box.h - g.bodyTop)}" fill="${c.fill}" stroke="${c.stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`;
  if (body === 'db') {
    const ry = C4_LID / 2;
    s += `<path d="M0,${r(g.bodyTop + ry)}A${r(bodyW / 2)},${ry} 0 0 0 ${r(bodyW)},${r(g.bodyTop + ry)}" fill="none" stroke="${c.stroke}" stroke-width="${sw}"/>`;
  } else if (body === 'queue') {
    const rx = C4_CAP / 2;
    const h = box.h - g.bodyTop;
    s += `<path d="M${r(bodyW - rx)},${r(g.bodyTop)}A${rx},${r(h / 2)} 0 0 0 ${r(bodyW - rx)},${r(g.bodyTop + h)}" fill="none" stroke="${c.stroke}" stroke-width="${sw}"/>`;
  } else if (body === 'person') {
    s += `<circle cx="${r(box.w / 2)}" cy="${C4_HEAD_R}" r="${C4_HEAD_R - sw / 2}" fill="${c.fill}" stroke="${c.stroke}" stroke-width="${sw}"/>`;
  }
  const cx = body === 'queue' ? (box.w - C4_CAP) / 2 : box.w / 2;
  // Keep the text block centered in the body the layout gave the element (it may be taller than the geometry's).
  const extra = (box.h - g.h) / 2;
  let y = g.textTop + Math.max(0, extra);
  s += text(g.name, cx, y, C4_NAME_LINE, C4_NAME_SIZE, 700, c.text);
  y += g.name.length * C4_NAME_LINE + 2;
  s += text(g.type, cx, y, C4_TYPE_LINE, C4_TYPE_SIZE, 400, c.muted, 0.85);
  y += g.type.length * C4_TYPE_LINE + 8;
  if (g.desc.length) s += text(g.desc, cx, y, C4_DESC_LINE, C4_DESC_SIZE, 400, c.muted, 0.95);
  return s + '</g>';
}
