import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { describe, expect, it } from 'vitest';
import { EXAMPLES, parse, textWidth } from '@diagrammar/core';
import { IconRegistry } from '../src/icons.js';
import { bundledFonts, needsSystemFonts, svgSize, svgToPng } from '../src/png.js';
import { renderDiagram } from '../src/rendering.js';

const icons = new IconRegistry();
const top = (q: string, n = 1) => icons.search(q, n).map((r) => r.name);

describe('resolveIcon', () => {
  it('resolves prefixed names with their sizes', () => {
    const lambda = icons.resolve('aws:lambda')!;
    expect(lambda.body).toContain('<path');
    expect(lambda).toMatchObject({ width: 64, height: 64 });
    expect(icons.resolve('logos:kafka-icon')).toMatchObject({ width: 256, height: expect.any(Number) });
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
    // the official sets come first: a bare "aws-s3" is AWS's own S3 icon
    expect(icons.resolve('aws-s3')).toEqual(icons.resolve('aws:s3'));
    expect(icons.resolve('kafka-icon')).toEqual(icons.resolve('logos:kafka-icon'));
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
    expect(sets.map((s) => s.prefix)).toEqual(['aws', 'azure', 'gcp', 'k8s', 'logos', 'lucide', 'simple-icons', 'devicon', 'mdi']);
    expect(sets.every((s) => s.total > 40 && s.license !== 'unknown')).toBe(true);
    expect(sets.filter((s) => s.official).map((s) => s.prefix)).toEqual(['aws', 'azure', 'gcp', 'k8s']);
    expect(sets[0]).toMatchObject({ name: 'AWS Architecture Icons', version: '2026.07.31' });
    expect(sets.find((s) => s.prefix === 'k8s')!.license).toBe('Apache-2.0');
  });
});

describe('official cloud sets', () => {
  it('resolves the official names and their aliases', () => {
    for (const n of ['aws:lambda', 'aws:api-gateway', 'aws:dynamodb', 'aws:s3', 'aws:group-vpc', 'azure:functions', 'azure:app-service', 'azure:cosmos-db', 'gcp:cloud-run', 'gcp:bigquery', 'k8s:pod', 'k8s:deploy'])
      expect(icons.resolve(n), n).toBeDefined();
    expect(icons.resolve('aws:apigateway')).toEqual(icons.resolve('aws:api-gateway'));
    expect(icons.resolve('aws:amazon-dynamodb')).toEqual(icons.resolve('aws:dynamodb'));
    expect(icons.resolve('aws:simple-storage-service')).toEqual(icons.resolve('aws:s3'));
    expect(icons.resolve('azure:function-app')).toEqual(icons.resolve('azure:functions'));
    expect(icons.resolve('k8s:deployment')).toEqual(icons.resolve('k8s:deploy'));
    // a Google Cloud product without an icon of its own draws its category's icon (aliases of aliases)
    expect(icons.resolve('gcp:pubsub')).toEqual(icons.resolve('gcp:category-data-analytics'));
    expect(icons.describeIcon('gcp:pubsub')).toMatchObject({ title: 'Pub/Sub', kind: 'product' });
    expect(icons.describeIcon('aws:apigateway')).toMatchObject({ title: 'Amazon API Gateway', category: 'Networking Content Delivery' });
    expect(icons.describeIcon('aws:group-vpc')).toMatchObject({ kind: 'group', color: '#8C4FFF' });
    // logos:* names keep working; logos:aws-* draw AWS's current icons, the rest stay Iconify's
    expect(icons.resolve('logos:aws-lambda')).toEqual(icons.resolve('aws:lambda'));
    expect(icons.resolve('logos:aws-route53')).toEqual(icons.resolve('aws:route-53'));
    expect(icons.resolve('logos:aws')).toMatchObject({ width: 256 });
    expect(icons.search('lambda', 10).map((r) => r.name)).not.toContain('logos:aws-lambda');
  });

  it('keeps ids, gradients and classes from clashing between icons', () => {
    // Azure icons use gradients; their ids are prefixed with the icon's own name, and no <style> or class is left
    const fn = icons.resolve('azure:functions')!;
    expect(fn.body).toMatch(/<linearGradient id="azure-functions_[a-z]+"/);
    expect(fn.body).toMatch(/url\(#azure-functions_[a-z]+\)/);
    for (const n of ['gcp:bigquery', 'gcp:cloud-run', 'azure:cosmos-db', 'k8s:pod', 'aws:group-vpc']) {
      const b = icons.resolve(n)!.body;
      expect(b, n).not.toMatch(/<style|\sclass=|xlink:|sodipodi|inkscape:/);
    }
  });

});

describe('searchIcons ranking', () => {
  it('puts the official cloud icon first for service names', () => {
    expect(top('lambda')).toEqual(['aws:lambda']);
    expect(top('s3')).toEqual(['aws:s3']);
    expect(top('dynamodb')).toEqual(['aws:dynamodb']);
    expect(top('api gateway')).toEqual(['aws:api-gateway']);
    expect(top('cloud run')).toEqual(['gcp:cloud-run']);
    expect(top('bigquery')).toEqual(['gcp:bigquery']);
    expect(top('cosmos')).toEqual(['azure:cosmos-db']);
    expect(top('cosmos db')).toEqual(['azure:cosmos-db']);
    expect(top('app service')).toEqual(['azure:app-service']);
    expect(top('pub/sub')).toEqual(['gcp:pub-sub']);
    expect(top('deployment')).toEqual(['k8s:deploy']);
    expect(top('statefulset')).toEqual(['k8s:sts']);
    expect(top('vpc group')[0]).toMatch(/^aws:group-vpc$|^aws:vpc$/);
  });

  it('shows an alias as the icon it stands for, once', () => {
    const r = icons.search('apigateway', 5).map((x) => x.name);
    expect(r[0]).toBe('aws:api-gateway');
    expect(r.filter((n) => n === 'aws:api-gateway')).toHaveLength(1);
    expect(icons.search('lambda', 1)[0]).toEqual({ name: 'aws:lambda', set: 'aws', title: 'AWS Lambda' });
  });

  it('prefers the set a vendor word names', () => {
    expect(top('aws lambda')).toEqual(['aws:lambda']);
    expect(top('azure functions')).toEqual(['azure:functions']);
    expect(top('gcp storage')).toEqual(['gcp:cloud-storage']);
    expect(top('google cloud run')).toEqual(['gcp:cloud-run']);
    expect(top('k8s service')).toEqual(['k8s:svc']);
    expect(top('kubernetes secret')).toEqual(['k8s:secret']);
    expect(top('azure postgres')).toEqual(['azure:database-postgresql-server']);
    // The vendor's service for a brand (its keywords), before the brand's logo and other vendors' icons.
    expect(top('aws postgres')).toEqual(['aws:rds']);
    expect(top('gcp postgres', 2).sort()).toEqual(['gcp:alloydb', 'gcp:cloud-sql']);
    expect(top('aws redis')).toEqual(['aws:elasticache']);
    // Boundaries: the vendor's group icon of that name.
    expect(top('aws cloud')).toEqual(['aws:group-cloud']);
    expect(top('aws region')).toEqual(['aws:group-region']);
    expect(top('aws storage', 6)).not.toContain('gcp:cloud-storage');
  });

  it('prefers an official icon named exactly as asked over a logo with a vendor prefix', () => {
    expect(top('cloud functions')).toEqual(['gcp:cloud-functions']); // not logos:google-cloud-functions
  });

  it("doesn't read a concept as another vendor's product", () => {
    expect(top('internet', 6)).not.toContain('logos:google-cloud'); // synonym cloud ≠ Google Cloud
    expect(top('internet', 2)).toEqual(expect.arrayContaining(['lucide:globe']));
    expect(top('cloud')).toEqual(['lucide:cloud']);
  });

  it("doesn't let an official alias steal a brand's or a concept's name", () => {
    expect(top('redis')).toEqual(['logos:redis']); // not Azure Cache for Redis
    expect(top('postgres')).toEqual(['logos:postgresql']);
    expect(top('firebase')).toEqual(['logos:firebase-icon']);
    expect(top('users')).toEqual(['lucide:users']); // not Azure's or AWS's "Users" glyph
    expect(top('search')).toEqual(['lucide:search']);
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

  it('suggests real icons for wrong names, in the named set first and then across sets', () => {
    expect(icons.suggest('logos:aws-dynamo')[0]).toBe('aws:dynamodb');
    expect(icons.suggest('lucide:databse')[0]).toBe('lucide:database');
    expect(icons.suggest('logos:aws-lambdaa')[0]).toBe('aws:lambda');
    expect(icons.suggest('logos:kafka-icn')[0]).toBe('logos:kafka-icon');
    expect(icons.suggest('aws:lamda')[0]).toBe('aws:lambda');
    expect(icons.suggest('logos:aws-api-gw')[0]).toBe('aws:api-gateway');
    expect(icons.suggest('logos:gcp-bigquery')[0]).toBe('gcp:bigquery');
    expect(icons.suggest('aws:bigquery')[0]).toBe('gcp:bigquery');
    expect(icons.suggest('azure:cosmosdb-account')[0]).toBe('azure:cosmos-db');
    expect(icons.suggest('k8s:deploymnt')[0]).toBe('k8s:deploy');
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

  it('bundles Geist (Regular, Medium, SemiBold, Mono) under the OFL, and draws diagrams in it', async () => {
    const names = bundledFonts().map((f) => basename(f)).sort();
    expect(names).toEqual(['Geist-Medium.ttf', 'Geist-Regular.ttf', 'Geist-SemiBold.ttf', 'GeistMono-Regular.ttf']);
    expect(readFileSync(join(dirname(bundledFonts()[0]), 'OFL.txt'), 'utf8')).toMatch(/SIL Open Font License/);
    const { svg } = await renderDiagram('a: Hello');
    expect(svg).toContain('font-family="Geist, Inter, system-ui, sans-serif"');
    // A label drawn in Geist is as wide as core measured it, or a little narrower: render one and find its ink's extent.
    const label = 'Measured with Geist Medium advance widths';
    const doc = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="40"><rect width="600" height="40" fill="#fff"/><text x="10" y="26" font-family="Geist" font-size="13" font-weight="500">${label}</text></svg>`;
    const img = new Resvg(doc, { font: { fontFiles: bundledFonts(), loadSystemFonts: false, defaultFontFamily: 'Geist' } }).render();
    let right = 0;
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (img.pixels[(y * img.width + x) * 4] < 160) right = Math.max(right, x);
    // Advance widths without kerning: Geist's kerning pulls a line in by 2-3%, so text never outgrows its box.
    const measured = textWidth(label, 13);
    expect(right - 10).toBeLessThanOrEqual(measured);
    expect(right - 10).toBeGreaterThan(measured * 0.95);
  });

  it('only loads system fonts for text the bundled fonts lack', () => {
    expect(needsSystemFonts('<svg><text>Café → naïve</text></svg>')).toBe(false);
    expect(needsSystemFonts('<svg><text>数据</text></svg>')).toBe(true);
    expect(needsSystemFonts('<svg><path d="M0 0"/></svg>')).toBe(false);
  });

  it('draws icons (an icon diagram differs from the same diagram with unknown icons)', async () => {
    const good = await renderDiagram('fn: Kafka [icon: logos:kafka-icon]');
    const bad = await renderDiagram('fn: Kafka [icon: logos:kafka-icn]');
    expect(good.diagnostics).toEqual([]);
    expect(bad.diagnostics[0].hint).toContain('Did you mean logos:kafka-icon');
    expect(good.svg).toContain('viewBox="0 0 256');
    expect(svgToPng(good.svg).equals(svgToPng(bad.svg))).toBe(false);
  });

  it('draws the official icons: tiles, gradients and group icons', async () => {
    const src = 'group vpc "VPC" [icon: aws:group-vpc, color: #8C4FFF] {\n  fn: Lambda [icon: aws:lambda]\n  db: Cosmos [icon: azure:cosmos-db]\n}\nfn -> db';
    const good = await renderDiagram(src);
    expect(good.diagnostics).toEqual([]);
    // group header icon, an AWS tile and an Azure icon whose gradient ids are made unique per drawing
    expect(good.svg).toContain('viewBox="0 0 40 40"');
    expect(good.svg).toMatch(/id="fdi\d+-azure-cosmos-db_[a-z]+"/);
    const bad = await renderDiagram(src.replace('aws:group-vpc', 'aws:group-vpcc'));
    expect(bad.diagnostics[0]).toMatchObject({ line: 1, message: 'Unknown icon "aws:group-vpcc"' });
    expect(bad.diagnostics[0].hint).toContain('aws:group-vpc');
    expect(svgToPng(good.svg).equals(svgToPng(bad.svg))).toBe(false);
  });
});
