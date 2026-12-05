/**
 * Robustness of the activity layout: generated diagrams (lanes, steps, cycles, self loops, duplicate edges,
 * edges to lanes, notes, forks, steps outside lanes, every direction and a range of spacings) must lay out
 * deterministically, with finite geometry, each step in its lane's band, no overlapping steps and orthogonal routes.
 */
import { describe, expect, it } from 'vitest';
import { layoutDiagram, parse, render, type Layout } from '../src/index.js';
import { check, generate, overlap, rng } from './activity-gen.js';

const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1);

describe('activity layout: fuzzed diagrams', () => {
  it('lays out 200 generated diagrams without throwing, deterministically, with sane geometry', async () => {
    const failures: string[] = [];
    for (const seed of SEEDS) {
      const src = generate(seed);
      const { diagram } = parse(src);
      let a: Layout;
      try {
        a = await layoutDiagram(diagram);
      } catch (e) {
        failures.push(`seed ${seed}: threw ${(e as Error).message}`);
        continue;
      }
      const b = await layoutDiagram(parse(src).diagram);
      if (JSON.stringify(a) !== JSON.stringify(b)) failures.push(`seed ${seed}: not deterministic`);
      const bad = check(diagram, a);
      if (bad.length) failures.push(`seed ${seed}: ${bad.slice(0, 3).join('; ')}${bad.length > 3 ? ` (+${bad.length - 3})` : ''}`);
    }
    expect(failures).toEqual([]);
  }, 60_000);

  it('renders a sample of them to SVG without throwing', async () => {
    for (const seed of SEEDS.filter((s) => s % 10 === 0)) {
      const { svg } = await render(generate(seed));
      expect(svg, `seed ${seed}`).toMatch(/^<svg/);
      expect(svg, `seed ${seed}`).not.toMatch(/NaN|Infinity/);
    }
  }, 30_000);

  it('lays out a large diagram (6 lanes, 150 steps) quickly', async () => {
    const lines = ['kind activity'];
    for (let l = 0; l < 6; l++) {
      lines.push(`lane l${l} "Lane ${l}" {`);
      for (let i = l; i < 150; i += 6) lines.push(`  s${i}: Step number ${i}${i % 17 === 0 ? ' [shape: diamond]' : i % 23 === 0 ? ' [shape: fork]' : ''}`);
      lines.push('}');
    }
    const r = rng(42);
    for (let i = 1; i < 150; i++) lines.push(`s${i - 1} -> s${i}`);
    for (let i = 0; i < 60; i++) lines.push(`s${Math.floor(r() * 150)} -> s${Math.floor(r() * 150)}: maybe`);
    for (const direction of ['right', 'down']) {
      const src = lines.join('\n').replace('kind activity', `kind activity\ndirection ${direction}`);
      const { diagram } = parse(src);
      const t0 = performance.now();
      const layout = await layoutDiagram(diagram);
      const ms = performance.now() - t0;
      expect(ms, `${direction}: ${ms.toFixed(0)} ms`).toBeLessThan(2000);
      expect(check(diagram, layout)).toEqual([]);
    }
  }, 30_000);

  it('handles degenerate shapes: only markers, only forks, only notes, one lane with everything in one layer', async () => {
    const cases = [
      'kind activity\nlane a "A" {\n  s [shape: start]\n  e [shape: final]\n}\ns -> e',
      'kind activity\nlane a "A" {\n  f [shape: fork]\n  g [shape: fork]\n}\nf -> g\ng -> f',
      'kind activity\nlane a "A" {\n  n1: note [shape: note]\n  n2: other [shape: note]\n}\nn1 .. n2',
      'kind activity\nlane a "A" {\n' + Array.from({ length: 12 }, (_, i) => `  x${i}`).join('\n') + '\n}',
      'kind activity\nlane a "A" {\n  f [shape: fork]\n}\nlane b "B" {\n  x\n}\nf -> x\nf -> f',
      'kind activity\ndirection up\nspacing 0.5\nlane a "A" {\n  x [width: 300, height: 200]\n  f [shape: fork, width: 400]\n}\nx -> f -> x',
    ];
    for (const src of cases) {
      const { diagram } = parse(src);
      const layout = await layoutDiagram(diagram);
      expect(check(diagram, layout, { forks: true }), src).toEqual([]);
    }
  });

  it('keeps fork bars clear of other steps too', async () => {
    const failures: number[] = [];
    for (const seed of SEEDS) {
      const { diagram } = parse(generate(seed));
      if (check(diagram, await layoutDiagram(diagram), { forks: true }).some((m) => m.includes('overlaps'))) failures.push(seed);
    }
    expect(failures).toEqual([]);
  }, 60_000);

  it('routes lines between steps clear of other steps (forks, notes and self loops aside)', async () => {
    const hits: string[] = [];
    for (const seed of SEEDS) {
      const { diagram: d } = parse(generate(seed));
      const l = await layoutDiagram(d);
      const obstacles = d.nodes.filter((n) => n.shape !== 'bar' && n.shape !== 'note');
      for (const e of d.edges) {
        const r = l.edges[e.id];
        if (!r || e.from === e.to) continue;
        const ends = [d.nodes.find((n) => n.id === e.from), d.nodes.find((n) => n.id === e.to)];
        if (ends.some((n) => !n || n.shape === 'note' || n.shape === 'bar')) continue;
        for (const n of obstacles) {
          if (n.id === e.from || n.id === e.to) continue;
          const b = l.nodes[n.id];
          for (let i = 1; i < r.points.length; i++) {
            const a = r.points[i - 1];
            const c = r.points[i];
            const seg = { x: Math.min(a.x, c.x), y: Math.min(a.y, c.y), w: Math.abs(a.x - c.x) || 0.01, h: Math.abs(a.y - c.y) || 0.01 };
            if (overlap(seg, { x: b.x + 1, y: b.y + 1, w: b.w - 2, h: b.h - 2 })) {
              hits.push(`seed ${seed}: ${e.id} crosses ${n.id}`);
              break;
            }
          }
        }
      }
    }
    expect(hits).toEqual([]);
  }, 60_000);
});
