/** Keyboard navigation on the canvas: Tab through nodes, Alt+arrows to the nearest node in a direction. */
import type { Box, Diagram } from '@diagrammar/core';
import { parseRefKey, type Selection } from './model';

export type Direction = 'left' | 'right' | 'up' | 'down';

export const ARROW_DIRECTIONS: Record<string, Direction> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

/** The node keyboard navigation starts from: the last selected node. */
export function currentNode(sel: Selection): string | null {
  for (let i = sel.length - 1; i >= 0; i--) {
    const r = parseRefKey(sel[i]);
    if (r.kind === 'node') return r.id;
  }
  return null;
}

/**
 * The next node for Tab (step 1) or Shift+Tab (step -1), in source order, which is also the code pane's order.
 * From nothing selected, Tab starts at the first node and Shift+Tab at the last. Past either end it returns
 * null, so focus can leave the canvas (a keyboard trap would strand keyboard users in it).
 */
export function cycleNode(d: Diagram, sel: Selection, step: 1 | -1): string | null {
  const ids = d.nodes.map((n) => n.id);
  if (!ids.length) return null;
  const cur = currentNode(sel);
  const i = cur ? ids.indexOf(cur) : -1;
  if (i < 0) return step === 1 ? ids[0] : ids[ids.length - 1];
  const j = i + step;
  return j < 0 || j >= ids.length ? null : ids[j];
}

const center = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/**
 * The nearest node in a direction from a node, by center: it must lie that way (within a 60° half-cone, or
 * else anywhere on that side), scored by distance along the direction plus twice the sideways offset.
 */
export function nearestInDirection(boxes: Record<string, Box>, from: string, dir: Direction): string | null {
  const fb = boxes[from];
  if (!fb) return null;
  const f = center(fb);
  let best: string | null = null;
  let bestScore = Infinity;
  let bestLoose: string | null = null;
  let bestLooseScore = Infinity;
  for (const [id, b] of Object.entries(boxes)) {
    if (id === from) continue;
    const c = center(b);
    const dx = c.x - f.x;
    const dy = c.y - f.y;
    const along = dir === 'right' ? dx : dir === 'left' ? -dx : dir === 'down' ? dy : -dy;
    const side = Math.abs(dir === 'left' || dir === 'right' ? dy : dx);
    if (along <= 1) continue;
    const score = along + 2 * side;
    if (side <= along * 1.732) {
      if (score < bestScore) [best, bestScore] = [id, score];
    } else if (score < bestLooseScore) [bestLoose, bestLooseScore] = [id, score];
  }
  return best ?? bestLoose;
}

/** The node nearest a point (Alt+arrow with nothing selected starts at the middle of the view). */
export function nearestTo(boxes: Record<string, Box>, p: { x: number; y: number }): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  for (const [id, b] of Object.entries(boxes)) {
    const c = center(b);
    const d = Math.hypot(c.x - p.x, c.y - p.y);
    if (d < bestD) [best, bestD] = [id, d];
  }
  return best;
}

/** Focusable controls that act on Enter / Space themselves (a button's click, a link, a details toggle). */
const ACTIVATES = 'button, a[href], summary, [role="button"], [role="menuitem"], [role="radio"], [role="option"], [role="tab"], [role="switch"], [role="checkbox"]';
/** Widgets that move focus or change value with the arrow keys. */
const ARROW_WIDGETS = '[role="menu"], [role="radiogroup"], [role="listbox"], [role="tablist"], [role="slider"]';

interface KeyTarget {
  closest?(selector: string): unknown;
  matches?(selector: string): boolean;
}

/**
 * Does the focused element handle this key itself, so the editor's global shortcuts must leave it alone?
 * Enter and Space belong to a focused button (Tab to "Zoom in", Enter: it zooms rather than renaming the
 * selected node). Arrows belong to menus and radio groups, and to any control reached by keyboard
 * (`:focus-visible`); a button that only has focus because it was clicked still lets arrows nudge the selection.
 */
export function focusedControlOwnsKey(target: KeyTarget | null, key: string): boolean {
  if (!target?.closest) return false;
  if (key === 'Enter' || key === ' ') return !!target.closest(ACTIVATES);
  if (!key.startsWith('Arrow')) return false;
  if (target.closest(ARROW_WIDGETS)) return true;
  if (!target.closest(ACTIVATES)) return false;
  try {
    return !!target.matches?.(':focus-visible');
  } catch {
    return false;
  }
}
