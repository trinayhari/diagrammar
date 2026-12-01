import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { layoutDiagram, parse } from '../src/index.js';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

describe('ELK is loaded lazily', () => {
  it('no module imports elkjs statically (the editor main thread must not bundle it)', () => {
    const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    for (const f of files) {
      const text = readFileSync(SRC + f, 'utf8');
      expect(text, f).not.toMatch(/^import\s+(?!type\b)[^;]*from\s+['"]elkjs/m);
    }
  });
  it('lays out concurrently on first use', async () => {
    const [a, b] = await Promise.all([layoutDiagram(parse('a -> b\n').diagram), layoutDiagram(parse('x -> y -> z\n').diagram)]);
    expect(Object.keys(a.nodes)).toEqual(['a', 'b']);
    expect(Object.keys(b.nodes)).toHaveLength(3);
  });
});
