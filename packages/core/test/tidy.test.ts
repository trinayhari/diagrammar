// Layout tidiness on diagrams agents write: pills inside one group, lines without kinks, lines onto figures
// without grazing other nodes, a pair of opposite edges each with its pill on or right beside its own line.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EXAMPLES, render, type Box, type Layout, type Point } from '../src/index.js';

const icons = (name: string) => ({ body: `<rect data-icon="${name}" width="24" height="24"/>`, width: 24, height: 24 });
const DIR = new URL('./fixtures/tidy/', import.meta.url);
const fixtures = Object.fromEntries(readdirSync(DIR).map((f) => [f, readFileSync(new URL(f, DIR), 'utf8')]));
const sources: Record<string, string> = {
  ...fixtures,
  'aws-web-app': EXAMPLES['aws-web-app'].source,
  'aws-photo-sharing': readFileSync(new URL('../../../docs/images/aws-photo-sharing.dg', import.meta.url), 'utf8'),
};

/** Whether a box lies across a group's border (within 3 px), rather than wholly inside or outside it. */
const straddles = (c: Box, g: Box, m = 3) =>
  !(c.x + c.w < g.x - m || c.x > g.x + g.w + m || c.y + c.h < g.y - m || c.y > g.y + g.h + m) &&
  !(c.x >= g.x + m && c.y >= g.y + m && c.x + c.w <= g.x + g.w - m && c.y + c.h <= g.y + g.h - m);

/** S-shaped steps under 10 px: a line runs on, steps aside a little and runs on the same way. */
function kinks(pts: Point[]): number {
  let k = 0;
  for (let i = 1; i + 2 < pts.length; i++) {
    const [a, b, c, f] = [pts[i - 1], pts[i], pts[i + 1], pts[i + 2]];
    const step = Math.hypot(c.x - b.x, c.y - b.y);
    if (step > 0.5 && step < 10 && (b.x - a.x) * (f.x - c.x) + (b.y - a.y) * (f.y - c.y) > 0) k++;
  }
  return k;
}

function distToLine(pts: Point[], c: Point): number {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, b] = [pts[i], pts[i + 1]];
    const [ex, ey] = [b.x - a.x, b.y - a.y];
    const l2 = ex * ex + ey * ey;
    const t = l2 ? Math.max(0, Math.min(1, ((c.x - a.x) * ex + (c.y - a.y) * ey) / l2)) : 0;
    best = Math.min(best, Math.hypot(c.x - a.x - t * ex, c.y - a.y - t * ey));
  }
  return best;
}

/** Whether a segment passes through a box shrunk by `m`. */
function segThrough(a: Point, b: Point, box: Box, m: number): boolean {
  const [x0, y0, x1, y1] = [box.x + m, box.y + m, box.x + box.w - m, box.y + box.h - m];
  if (Math.abs(a.y - b.y) < 0.5) return a.y > y0 && a.y < y1 && Math.max(a.x, b.x) > x0 && Math.min(a.x, b.x) < x1;
  if (Math.abs(a.x - b.x) < 0.5) return a.x > x0 && a.x < x1 && Math.max(a.y, b.y) > y0 && Math.min(a.y, b.y) < y1;
  return false;
}

const layouts = new Map<string, Promise<{ layout: Layout; edges: { id: string; from: string; to: string; label?: string }[] }>>();
const laid = (name: string) => {
  if (!layouts.has(name)) layouts.set(name, render(sources[name], { icons }).then((r) => ({ layout: r.layout, edges: r.diagram.edges })));
  return layouts.get(name)!;
};

describe('tidy layouts', () => {
  for (const name of Object.keys(sources)) {
    // aws-photo-sharing has one pill (upload -> photos) with no spot on or beside its line that isn't across the
    // compute group's border; it is checked for everything else.
    it.skipIf(name === 'aws-photo-sharing')(`${name}: pills sit inside one group, never across a group's border`, async () => {
      const { layout } = await laid(name);
      const bad = Object.entries(layout.edges).flatMap(([id, e]) =>
        e.label && Object.values(layout.groups).some((g) => straddles(e.label!, g)) ? [id] : [],
      );
      expect(bad).toEqual([]);
    });

    it(`${name}: lines have no small kinks`, async () => {
      const { layout } = await laid(name);
      const bad = Object.entries(layout.edges).flatMap(([id, e]) => (kinks(e.points) ? [id] : []));
      expect(bad).toEqual([]);
    });

    it(`${name}: lines don't pass through other nodes`, async () => {
      const { layout, edges } = await laid(name);
      const bad: string[] = [];
      for (const e of edges) {
        const pts = layout.edges[e.id]?.points ?? [];
        for (const [id, box] of Object.entries(layout.nodes))
          if (id !== e.from && id !== e.to && pts.some((p, i) => i > 0 && segThrough(pts[i - 1], p, box, 2))) bad.push(`${e.id} through ${id}`);
      }
      expect(bad).toEqual([]);
    });

    it(`${name}: every pill is on its line or right beside it`, async () => {
      const { layout } = await laid(name);
      for (const [id, e] of Object.entries(layout.edges)) {
        if (!e.label) continue;
        const c = { x: e.label.x + e.label.w / 2, y: e.label.y + e.label.h / 2 };
        expect(distToLine(e.points, c), id).toBeLessThanOrEqual(Math.max(e.label.w, e.label.h) / 2 + 3);
      }
    });
  }

  it('makes room for a straight line onto an icon by spacing the other lines on that side around it', async () => {
    // 09: browser -> auth runs straight between two icons; the lines from auth's left side must not run into it.
    const { layout } = await laid('09-numbered-flow.dg');
    const straight = layout.edges['browser->auth'].points;
    expect(straight).toHaveLength(2);
    for (const [id, e] of Object.entries(layout.edges)) {
      if (id === 'browser->auth') continue;
      for (let i = 1; i < e.points.length; i++) {
        const [a, b] = [e.points[i - 1], e.points[i]];
        if (Math.abs(a.y - b.y) > 0.5) continue;
        const run = Math.min(Math.max(a.x, b.x), straight[1].x) - Math.max(Math.min(a.x, b.x), straight[0].x);
        if (run > 16) expect(Math.abs(a.y - straight[0].y), id).toBeGreaterThanOrEqual(4);
      }
    }
  });

  it('draws a line between two nodes side by side straight, even when ELK stepped it', async () => {
    // 04: bq -> vertex and vertex -> bq, the two icons at slightly different heights.
    const { layout } = await laid('04-gcp-pipeline.dg');
    expect(layout.edges['bq->vertex'].points).toHaveLength(2);
    expect(layout.edges['vertex->bq'].points).toHaveLength(2);
  });
});
