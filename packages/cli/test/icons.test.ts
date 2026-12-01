import { describe, expect, it } from 'vitest';
import { EXAMPLES, parse } from '@diagrammar/core';
import { IconRegistry } from '../src/icons.js';
import { needsSystemFonts, svgSize, svgToPng } from '../src/png.js';
import { renderDiagram } from '../src/rendering.js';

const icons = new IconRegistry();
const top = (q: string, n = 1) => icons.search(q, n).map((r) => r.name);

describe('resolveIcon', () => {
  it('resolves prefixed names with their sizes', () => {
    const lambda = icons.resolve('logos:aws-lambda')!;
    expect(lambda.body).toContain('<path');
    expect(lambda.width).toBe(256);
    expect(lambda.height).toBeGreaterThan(0);
    expect(icons.resolve('lucide:database')).toMatchObject({ width: 24, height: 24 });
    expect(icons.resolve('simple-icons:googlebigquery')).toBeDefined();
    expect(icons.resolve('mdi:kubernetes')).toBeDefined();
  });

  it('follows aliases', () => {
    // lucide keeps renamed icons as aliases, e.g. "home" → "house".
    const alias = icons.resolve('lucide:home');
    expect(alias).toBeDefined();
    expect(alias!.body).toBe(icons.resolve('lucide:house')!.body);
  });

  it('applies alias transforms', () => {
    // mdi aliases with hFlip/rotate exist; find one and check it is wrapped in a transform.
    const set = (icons as unknown as { load(p: string): { aliases: Record<string, { parent: string; hFlip?: boolean; rotate?: number }> } }).load('mdi');
    const flipped = Object.entries(set.aliases).find(([, a]) => a.hFlip || a.rotate);
    if (flipped) expect(icons.resolve(`mdi:${flipped[0]}`)!.body).toMatch(/^<g transform="/);
  });

  it('resolves bare names through the sets in order and returns undefined for unknown ones', () => {
    expect(icons.resolve('aws-s3')).toEqual(icons.resolve('logos:aws-s3'));
    expect(icons.resolve('logos:not-a-real-icon')).toBeUndefined();
    expect(icons.resolve('nope:x')).toBeUndefined();
    expect(icons.resolve('')).toBeUndefined();
  });

  it('covers every icon used in the core examples', () => {
    for (const [name, ex] of Object.entries(EXAMPLES)) {
      for (const n of parse(ex.source).diagram.nodes) if (n.icon) expect(icons.resolve(n.icon), `${name}: ${n.icon}`).toBeDefined();
    }
  });

  it('lists sets with licenses', () => {
    const sets = icons.listSets();
    expect(sets.map((s) => s.prefix)).toEqual(['logos', 'lucide', 'simple-icons', 'mdi']);
    expect(sets.every((s) => s.total > 1000 && s.license !== 'unknown')).toBe(true);
  });
});

describe('searchIcons ranking', () => {
  it('puts the cloud product first for service names', () => {
    expect(top('lambda')).toEqual(['logos:aws-lambda']);
    expect(top('s3')).toEqual(['logos:aws-s3']);
    expect(top('dynamodb')).toEqual(['logos:aws-dynamodb']);
    expect(top('api gateway')).toEqual(['logos:aws-api-gateway']);
    expect(top('cloud run')).toEqual(['logos:google-cloud-run']);
    expect(top('bigquery')).toEqual(['simple-icons:googlebigquery']);
  });

  it('maps common short names', () => {
    expect(top('postgres')).toEqual(['logos:postgresql']);
    expect(top('k8s')).toEqual(['logos:kubernetes']);
    expect(top('mongo')).toEqual(['logos:mongodb-icon']);
  });

  it('ranks exact > prefix > substring', () => {
    const r = top('database', 6);
    expect(r[0]).toBe('lucide:database');
    expect(r.indexOf('mdi:database')).toBeLessThan(r.findIndex((n) => n.includes('database-')));
    expect(top('redis')[0]).toBe('logos:redis');
  });

  it('prefers icon-only logo variants over wordmarks', () => {
    expect(top('kafka', 2)).toEqual(['logos:kafka-icon', 'logos:kafka']);
    expect(top('docker')).toEqual(['logos:docker-icon']);
  });

  it('prefers generic UI icons for concepts', () => {
    expect(top('user')).toEqual(['lucide:user']);
    expect(top('server')).toEqual(['lucide:server']);
    expect(top('browser')).toEqual(['lucide:globe']);
    expect(top('mobile')).toEqual(['lucide:smartphone']);
  });

  it('searches one set with a prefix and respects the limit', () => {
    const r = icons.search('mdi:database', 3);
    expect(r).toHaveLength(3);
    expect(r.every((x) => x.set === 'mdi')).toBe(true);
    expect(icons.search('', 5)).toEqual([]);
    expect(icons.search('zzzzqqqq', 5)).toEqual([]);
  });

  it('suggests real icons for wrong names', () => {
    expect(icons.suggest('logos:aws-dynamo')[0]).toBe('logos:aws-dynamodb');
    expect(icons.suggest('lucide:databse')[0]).toBe('lucide:database');
    expect(icons.suggest('logos:aws-api-gw')[0]).toBe('logos:aws-api-gateway');
    expect(icons.suggest('logos:gcp-bigquery')[0]).toBe('simple-icons:googlebigquery');
  });
});

describe('PNG', () => {
  it('renders text with the bundled font', async () => {
    const { svg } = await renderDiagram('a: Hello -> b: World\na -> b');
    const png = svgToPng(svg, { systemFonts: false });
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    // With no fonts at all, resvg drops text: the bundled fonts must make the image differ from a text-less one.
    const noText = svgToPng(svg.replace(/<text[^>]*>[^<]*<\/text>/g, ''), { systemFonts: false });
    expect(png.equals(noText)).toBe(false);
  });

  it('scales and caps the size', async () => {
    const { svg } = await renderDiagram(EXAMPLES['web-app'].source);
    const { width } = svgSize(svg);
    const widthOf = (png: Buffer) => png.readUInt32BE(16);
    expect(widthOf(svgToPng(svg, { scale: 1 }))).toBe(Math.ceil(width));
    expect(widthOf(svgToPng(svg, { scale: 2 }))).toBe(Math.ceil(width) * 2);
    expect(widthOf(svgToPng(svg, { scale: 2, maxSize: 500 }))).toBeLessThanOrEqual(500);
  });

  it('only loads system fonts for text the bundled fonts lack', () => {
    expect(needsSystemFonts('<svg><text>Café → naïve</text></svg>')).toBe(false);
    expect(needsSystemFonts('<svg><text>数据</text></svg>')).toBe(true);
    expect(needsSystemFonts('<svg><path d="M0 0"/></svg>')).toBe(false);
  });

  it('draws icons (an icon diagram differs from the same diagram with unknown icons)', async () => {
    const good = await renderDiagram('fn: Lambda [icon: logos:aws-lambda]');
    const bad = await renderDiagram('fn: Lambda [icon: logos:aws-lambdaa]');
    expect(good.diagnostics).toEqual([]);
    expect(bad.diagnostics[0].hint).toContain('Did you mean logos:aws-lambda');
    expect(good.svg).toContain('viewBox="0 0 256 256"');
  });
});
