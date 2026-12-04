import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { requireOfficialSetPath } from '@diagrammar/icons/locate';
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

interface IconifySet {
  icons: Record<string, { body: string; width?: number; height?: number }>;
  aliases?: Record<string, { parent: string }>;
  width?: number;
  height?: number;
}
const readSet = (path: string | URL) => JSON.parse(readFileSync(typeof path === 'string' ? new URL(path, import.meta.url) : path, 'utf8')) as IconifySet;
/** An official set: sets/ in @diagrammar/icons, or for AWS and Google Cloud the download `pnpm icons:fetch` caches. */
const official = (prefix: string) => JSON.parse(readFileSync(requireOfficialSetPath(prefix), 'utf8')) as IconifySet;
/** The sets importers emit icons from: Iconify's logos and the official cloud sets of @diagrammar/icons. */
const SETS: Record<string, IconifySet> = {
  logos: readSet('../../node_modules/@iconify-json/logos/icons.json'),
  aws: official('aws'),
  azure: official('azure'),
  gcp: official('gcp'),
  k8s: official('k8s'),
};

function lookup(name: string) {
  const [prefix, n] = name.split(':');
  const set = SETS[prefix];
  if (!set) return undefined;
  let cur = n;
  for (let i = 0; i < 6 && !set.icons[cur] && set.aliases?.[cur]; i++) cur = set.aliases[cur].parent;
  const ic = set.icons[cur];
  return ic ? { body: ic.body, width: ic.width ?? set.width ?? 256, height: ic.height ?? set.height ?? 256 } : undefined;
}

/** Does an importer's icon exist (in logos or an official set)? */
export function iconExists(name: string): boolean {
  return !!lookup(name);
}

export const icons: IconResolver = (name) => lookup(name);

export const shapeOf = (d: Diagram, id: string) => d.nodes.find((n) => n.id === id)?.shape;
export const parentOf = (d: Diagram, id: string) => (d.nodes.find((n) => n.id === id) ?? d.groups.find((g) => g.id === id))?.parent;
export const edgeIds = (d: Diagram) => d.edges.map((e) => e.id).sort();
