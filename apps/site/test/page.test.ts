import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dgSamples } from '../vite.config';

const site = join(import.meta.dirname, '..');
const root = join(site, '../..');
const html = readFileSync(join(site, 'index.html'), 'utf8');

describe('index.html', () => {
  it('only references files that exist', () => {
    const refs = new Set<string>();
    for (const m of html.matchAll(/(?:src|href)="(\/[^"#]*)"/g)) refs.add(m[1]);
    for (const m of html.matchAll(/srcset="([^"]+)"/g)) for (const part of m[1].split(',')) refs.add(part.trim().split(/\s+/)[0]);
    expect(refs.size).toBeGreaterThan(30);
    const missing = [...refs].filter((r) => !existsSync(join(site, 'public', r)));
    expect(missing, 'missing in apps/site/public (run `pnpm --filter @diagrammar/site assets`)').toEqual([]);
    for (const m of html.matchAll(/(?:src|href)="\.\/(src\/[^"]+)"/g)) expect(existsSync(join(site, m[1])), m[1]).toBe(true);
  });

  it('has the meta tags a shared link and a search engine need', () => {
    for (const needle of [
      '<title>Diagrammar: diagrams as code, drawn live</title>',
      'name="description"',
      'rel="canonical"',
      'property="og:image" content="%SITE_URL%og.jpg"',
      'name="twitter:card" content="summary_large_image"',
      'rel="manifest"',
      'rel="apple-touch-icon"',
      'rel="icon" href="/favicon.svg"',
    ]) {
      expect(html).toContain(needle);
    }
    expect(html).toMatch(/<html lang="en">/);
  });

  it('gives every image alt text and every tab a panel', () => {
    for (const m of html.matchAll(/<img\b[^>]*>/g)) expect(m[0], m[0]).toMatch(/\salt="/);
    for (const m of html.matchAll(/aria-controls="([^"]+)"/g)) expect(html).toContain(`id="${m[1]}"`);
  });

  it('has one h1 and links to the repo, the docs and the syntax reference', () => {
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toContain('href="https://github.com/trinayhari/diagrammar"');
    expect(html).toContain('href="https://github.com/trinayhari/diagrammar/blob/main/docs/SYNTAX.md"');
  });
});

describe('build-time samples', () => {
  const plugin = dgSamples();
  const transform = (plugin.transformIndexHtml as { handler: (html: string, ctx: { filename: string }) => string }).handler;

  it('inlines and highlights the AWS source from docs/images', () => {
    const out = transform(html, { filename: join(site, 'index.html') });
    const source = readFileSync(join(root, 'docs/images/aws-web-app.dg'), 'utf8').trimEnd().split('\n');
    expect(out).toContain(`data-lines="${source.length}"`);
    expect(out).toContain('<span class="t-str">"Web app on AWS — three tiers, one Region"</span>');
    expect(out).not.toContain('%SITE_URL%');
    expect(out).not.toMatch(/data-dg(-src)?[\s=>]/);
    // The two agent lines of the canvas mock.
    expect(out.match(/line line-agent/g)).toHaveLength(2);
  });

  it('says the right line count in the file header', () => {
    const lines = readFileSync(join(root, 'docs/images/aws-web-app.dg'), 'utf8').trimEnd().split('\n').length;
    expect(html).toContain(`data-line-count>${lines} lines<`);
  });
});

describe('generated assets', () => {
  it('are up to date with their sources', () => {
    const manifest = JSON.parse(readFileSync(join(site, 'src/assets-manifest.json'), 'utf8')) as Record<string, string>;
    const stale = Object.entries(manifest)
      .filter(([file, hash]) => createHash('sha256').update(readFileSync(join(root, file))).digest('hex').slice(0, 16) !== hash)
      .map(([file]) => file);
    expect(stale, 'sources changed since the assets were made: run `pnpm --filter @diagrammar/site assets`').toEqual([]);
  });
});
