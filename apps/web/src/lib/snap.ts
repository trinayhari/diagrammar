/** Alignment snapping while dragging: line a moved box's edges or centre up with another node's. */
import type { Box } from '@diagrammar/core';

export interface Guide {
  axis: 'x' | 'y';
  /** The aligned coordinate (x for a vertical guide, y for a horizontal one). */
  at: number;
  /** Extent along the other axis, covering both boxes. */
  from: number;
  to: number;
}

/**
 * Snap a drag delta so `box` (where it started) moved by (dx, dy) aligns with one of `others` on each axis,
 * when within `threshold` (diagram units). Returns the adjusted delta and the guides to draw.
 */
export function snapDelta(box: Box, others: Box[], dx: number, dy: number, threshold: number): { dx: number; dy: number; guides: Guide[] } {
  const moved = { x: box.x + dx, y: box.y + dy, w: box.w, h: box.h };
  const xs = (b: Box) => [b.x, b.x + b.w / 2, b.x + b.w];
  const ys = (b: Box) => [b.y, b.y + b.h / 2, b.y + b.h];
  let best: { d: number; at: number; other: Box } | null = null;
  let bestY: { d: number; at: number; other: Box } | null = null;
  for (const o of others) {
    for (const a of xs(moved))
      for (const b of xs(o)) {
        const d = b - a;
        if (Math.abs(d) <= threshold && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: b, other: o };
      }
    for (const a of ys(moved))
      for (const b of ys(o)) {
        const d = b - a;
        if (Math.abs(d) <= threshold && (!bestY || Math.abs(d) < Math.abs(bestY.d))) bestY = { d, at: b, other: o };
      }
  }
  const guides: Guide[] = [];
  const ndx = dx + (best?.d ?? 0);
  const ndy = dy + (bestY?.d ?? 0);
  const final = { x: box.x + ndx, y: box.y + ndy, w: box.w, h: box.h };
  if (best) guides.push({ axis: 'x', at: best.at, from: Math.min(final.y, best.other.y), to: Math.max(final.y + final.h, best.other.y + best.other.h) });
  if (bestY) guides.push({ axis: 'y', at: bestY.at, from: Math.min(final.x, bestY.other.x), to: Math.max(final.x + final.w, bestY.other.x + bestY.other.w) });
  return { dx: ndx, dy: ndy, guides };
}
