import { parse } from '@flowdraft/core';
import { describe, expect, it } from 'vitest';
import { currentNode, cycleNode, nearestInDirection, nearestTo } from '../src/lib/keynav';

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
