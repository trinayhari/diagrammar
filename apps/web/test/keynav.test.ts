import { parse } from '@diagrammar/core';
import { describe, expect, it } from 'vitest';
import { currentNode, cycleNode, focusedControlOwnsKey, nearestInDirection, nearestTo } from '../src/lib/keynav';

const d = parse('a: A\nb: B\nc: C\na -> b\n').diagram;
//   a(0,0)   b(200,0)
//   c(0,150)          e(220,160)
//            f(120,-300)
const boxes = {
  a: { x: 0, y: 0, w: 100, h: 40 },
  b: { x: 200, y: 0, w: 100, h: 40 },
  c: { x: 0, y: 150, w: 100, h: 40 },
  e: { x: 220, y: 160, w: 100, h: 40 },
  f: { x: 120, y: -300, w: 100, h: 40 },
};

describe('keyboard navigation', () => {
  it('tabs through nodes in source order and lets focus leave at the ends', () => {
    expect(cycleNode(d, [], 1)).toBe('a');
    expect(cycleNode(d, [], -1)).toBe('c');
    expect(cycleNode(d, ['node:a'], 1)).toBe('b');
    expect(cycleNode(d, ['node:b', 'edge:a->b'], -1)).toBe('a');
    expect(cycleNode(d, ['node:c'], 1)).toBeNull();
    expect(cycleNode(d, ['node:a'], -1)).toBeNull();
    expect(cycleNode(parse('').diagram, [], 1)).toBeNull();
    expect(currentNode(['node:a', 'group:g', 'node:c', 'edge:x'])).toBe('c');
  });
  it('moves to the nearest node in a direction', () => {
    expect(nearestInDirection(boxes, 'a', 'right')).toBe('b');
    expect(nearestInDirection(boxes, 'a', 'down')).toBe('c');
    expect(nearestInDirection(boxes, 'c', 'right')).toBe('e');
    expect(nearestInDirection(boxes, 'b', 'left')).toBe('a');
    expect(nearestInDirection(boxes, 'a', 'up')).toBe('f');
    expect(nearestInDirection(boxes, 'a', 'left')).toBeNull();
    expect(nearestInDirection(boxes, 'zzz', 'left')).toBeNull();
  });
  it('starts from the node nearest a point', () => {
    expect(nearestTo(boxes, { x: 260, y: 170 })).toBe('e');
  });
});

/** A stand-in for a focused element: the selectors its closest() matches, and whether it's :focus-visible. */
const el = (matches: string[], focusVisible = false) => ({
  closest: (sel: string) => (sel.split(',').some((s) => matches.includes(s.trim())) ? {} : null),
  matches: (sel: string) => sel === ':focus-visible' && focusVisible,
});

describe('global shortcuts leave focused controls alone', () => {
  it('Enter and Space press a focused button instead of renaming the selection', () => {
    expect(focusedControlOwnsKey(el(['button']), 'Enter')).toBe(true);
    expect(focusedControlOwnsKey(el(['[role="menuitem"]']), ' ')).toBe(true);
    // The canvas (role=application) and the page itself keep Enter for renaming.
    expect(focusedControlOwnsKey(el([]), 'Enter')).toBe(false);
    expect(focusedControlOwnsKey(null, 'Enter')).toBe(false);
  });
  it('arrows belong to menus and radio groups, and to keyboard-focused buttons only', () => {
    expect(focusedControlOwnsKey(el(['[role="menu"]', 'button']), 'ArrowDown')).toBe(true);
    expect(focusedControlOwnsKey(el(['[role="radiogroup"]']), 'ArrowLeft')).toBe(true);
    expect(focusedControlOwnsKey(el(['button'], true), 'ArrowUp')).toBe(true);
    // Clicked with the mouse (not focus-visible): arrows still nudge the selected nodes.
    expect(focusedControlOwnsKey(el(['button'], false), 'ArrowUp')).toBe(false);
    expect(focusedControlOwnsKey(el([]), 'ArrowUp')).toBe(false);
  });
  it('other keys are never claimed', () => {
    expect(focusedControlOwnsKey(el(['button'], true), 'Delete')).toBe(false);
    expect(focusedControlOwnsKey(el(['button'], true), 'Escape')).toBe(false);
  });
});
