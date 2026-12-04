// What the page says about Diagrammar has to be true of the code, and the deploy has to stay a manual step.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const site = join(import.meta.dirname, '..');
const root = join(site, '../..');
const html = readFileSync(join(site, 'index.html'), 'utf8');
const mcp = readFileSync(join(root, 'packages/cli/src/mcp.ts'), 'utf8');
const cliPackage = JSON.parse(readFileSync(join(root, 'packages/cli/package.json'), 'utf8')) as { engines: { node: string } };

describe('the page tells the truth', () => {
  it('lists only MCP tools the server registers', () => {
    const registered = new Set([...mcp.matchAll(/registerTool\(\s*'([a-z_]+)'/g)].map((m) => m[1]));
    expect(registered.size).toBeGreaterThan(8);
    const listed = [...html.matchAll(/<dt>([a-z_]+)<\/dt>/g)].map((m) => m[1]);
    expect(listed.length).toBeGreaterThan(5);
    expect(listed.filter((t) => !registered.has(t))).toEqual([]);
  });

  it('has as many quick-start commands as its heading says', () => {
    const heading = /id="quick-title">Running in (\w+) commands</.exec(html)?.[1];
    const words: Record<string, number> = { two: 2, three: 3, four: 4, five: 5 };
    expect(heading && words[heading]).toBe(html.match(/data-copy-line>/g)?.length);
  });

  it('gives agent configs that run the npm package (npx -y diagrammar), with from-source as a note', () => {
    const panels = [...html.matchAll(/<pre tabindex="0" data-copy-src>([\s\S]*?)<\/pre>/g)].map((m) => m[1].replace(/<[^>]+>/g, ''));
    expect(panels).toHaveLength(5);
    for (const p of panels) expect(p, p).not.toMatch(/cli\.js/);
    const npx = panels.filter((p) => /npx -y diagrammar mcp|"npx"[\s\S]*"-y", "diagrammar", "mcp"/.test(p));
    expect(npx).toHaveLength(4);
    expect(html).toContain('packages/cli/dist/cli.js'); // the from-source note
  });

  it('names the npm package the CLI publishes', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'packages/cli/package.json'), 'utf8')) as { name: string; private?: boolean };
    expect(pkg.name).toBe('diagrammar');
    expect(pkg.private).toBeUndefined();
  });

  it('says the Node version the CLI asks for', () => {
    const major = /(\d+)/.exec(cliPackage.engines.node)?.[1];
    expect(html).toContain(`Node.js ${major}+`);
  });

  it('keeps other products out of the headline', () => {
    const h1 = (/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? '').replace(/<[^>]+>/g, '');
    expect(h1).toBe('Diagrams as code, drawn live');
    const title = /<title>([\s\S]*?)<\/title>/.exec(html)?.[1] ?? '';
    for (const text of [h1, title]) expect(text).not.toMatch(/Overleaf|draw\.io|Mermaid|Excalidraw/i);
  });
});

describe('images', () => {
  it('offers every raster image as AVIF first, with a WebP fallback', () => {
    const pictures = [...html.matchAll(/<picture>([\s\S]*?)<\/picture>/g)].map((m) => m[1]);
    const rasters = html.match(/<img\b[^>]*\.webp/g) ?? [];
    expect(rasters.length).toBeGreaterThan(4);
    expect(pictures).toHaveLength(rasters.length);
    for (const p of pictures) {
      const avif = /<source type="image\/avif" srcset="([^"]+)"/.exec(p)?.[1];
      const webp = /<img[\s\S]*?srcset="([^"]+)"/.exec(p)?.[1];
      expect(avif, p).toBeDefined();
      expect(avif).toBe(webp?.replaceAll('.webp', '.avif'));
    }
  });
});

describe('the Pages workflow', () => {
  const workflow = readFileSync(join(root, '.github/workflows/site.yml'), 'utf8');

  it('runs only by hand', () => {
    const on = /^on:\n((?:[ \t]+.*\n|\n)*)/m.exec(workflow)?.[1] ?? '';
    expect(on.trim()).toBe('workflow_dispatch:');
  });

  it('never turns Pages on by itself, and only the deploy job may publish', () => {
    expect(workflow).not.toMatch(/enablement:\s*true/);
    const top = /^permissions:\n((?:[ \t]+.*\n)*)/m.exec(workflow)?.[1] ?? '';
    expect(top).not.toMatch(/write/);
  });
});
