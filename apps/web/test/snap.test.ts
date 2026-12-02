import { describe, expect, it } from 'vitest';
import { snapDelta } from '../src/lib/snap';

describe('snapDelta', () => {
  const box = { x: 0, y: 0, w: 100, h: 40 };
  it('snaps centres and edges within the threshold and returns guides', () => {
    const other = { x: 300, y: 103, w: 100, h: 40 };
    // Dragged to y=100: 3 away from the other's top: snaps to it; x stays (nothing near).
    const r = snapDelta(box, [other], 50, 100, 5);
    expect(r.dy).toBe(103);
    expect(r.dx).toBe(50);
    expect(r.guides).toEqual([{ axis: 'y', at: 103, from: 50, to: 400 }]);
  });
  it('picks the closest of several and leaves far ones alone', () => {
    const r = snapDelta(box, [{ x: 204, y: 500, w: 20, h: 20 }, { x: 0, y: 900, w: 101, h: 20 }], 200, 0, 6);
    // left edge 200 → 204 (d=4) beats right edge 300 vs 101 (far); the second box's centre 50.5 is far from 250.
    expect(r.dx).toBe(204);
    expect(r.guides.map((g) => g.axis)).toEqual(['x']);
    expect(snapDelta(box, [{ x: 500, y: 500, w: 10, h: 10 }], 10, 10, 5)).toEqual({ dx: 10, dy: 10, guides: [] });
  });
});
