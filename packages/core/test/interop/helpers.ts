import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect } from 'vitest';
import { parse } from '../../src/index.js';
import type { Diagram, IconResolver } from '../../src/index.js';

export const FIXTURES = new URL('./fixtures/', import.meta.url).pathname;

export const fixture = (p: string) => readFileSync(join(FIXTURES, p), 'utf8');

/** All files under a fixture folder, with paths relative to it. */
export function fixtureFiles(dir: string) {
  const root = join(FIXTURES, dir);
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk(root)
    .sort()
    .map((p) => ({ path: relative(root, p), content: readFileSync(p, 'utf8') }));
}

/** Parse importer output and require zero errors and zero warnings. */
export function parseClean(source: string): Diagram {
  const { diagram } = parse(source);
  expect(diagram.diagnostics, source).toEqual([]);
  return diagram;
}

const logos = JSON.parse(readFileSync(new URL('../../node_modules/@iconify-json/logos/icons.json', import.meta.url), 'utf8')) as {
  icons: Record<string, { body: string; width?: number; height?: number }>;
  aliases?: Record<string, { parent: string }>;
  width?: number;
  height?: number;
};

export function logoExists(name: string): boolean {
  const [prefix, n] = name.split(':');
  return prefix === 'logos' && (n in logos.icons || n in (logos.aliases ?? {}));
}

export const icons: IconResolver = (name) => {
  const [prefix, n] = name.split(':');
  if (prefix !== 'logos') return undefined;
  const real = logos.aliases?.[n]?.parent ?? n;
  const ic = logos.icons[real];
  return ic ? { body: ic.body, width: ic.width ?? logos.width ?? 256, height: ic.height ?? logos.height ?? 256 } : undefined;
};

export const shapeOf = (d: Diagram, id: string) => d.nodes.find((n) => n.id === id)?.shape;
export const parentOf = (d: Diagram, id: string) => (d.nodes.find((n) => n.id === id) ?? d.groups.find((g) => g.id === id))?.parent;
export const edgeIds = (d: Diagram) => d.edges.map((e) => e.id).sort();
