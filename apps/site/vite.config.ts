import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { highlightBlock } from './src/highlight';

const here = dirname(fileURLToPath(import.meta.url));

/** Where the site is served. GitHub Pages serves the repository's site at /diagrammar/. */
const base = process.env.SITE_BASE ?? '/diagrammar/';
const siteUrl = process.env.SITE_URL ?? 'https://trinayhari.github.io/diagrammar/';

/**
 * Fills the page's code samples at build time:
 *   <code data-dg-src="../../docs/images/aws-web-app.dg"></code>  a file from the repo, highlighted
 *   <code data-dg data-start="18" data-agent="20,31">…</code>     inline source, highlighted
 * and replaces %SITE_URL% (absolute URLs for canonical and Open Graph tags).
 */
export function dgSamples(): Plugin {
  return {
    name: 'diagrammar-samples',
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        const root = ctx.filename ? dirname(ctx.filename) : here;
        return html
          .replace(/%SITE_URL%/g, siteUrl)
          .replace(/<code([^>]*?)\sdata-dg-src="([^"]+)"([^>]*)><\/code>/g, (_m, a: string, src: string, b: string) => {
            const file = resolve(root, src);
            const source = readFileSync(file, 'utf8');
            const lines = source.replace(/\n$/, '').split('\n').length;
            return `<code${a}${b} data-lines="${lines}">${highlightBlock(source)}</code>`;
          })
          .replace(/<code([^>]*?)\sdata-dg((?:\s[^>]*)?)>([\s\S]*?)<\/code>/g, (_m, a: string, attrs: string, body: string) => {
            const start = Number(/data-start="(\d+)"/.exec(attrs)?.[1] ?? 1);
            const agentLines = (/data-agent="([\d,]+)"/.exec(attrs)?.[1] ?? '').split(',').filter(Boolean).map(Number);
            const source = body
              .replace(/^\n/, '')
              .replace(/\n\s*$/, '')
              .replace(/&gt;/g, '>')
              .replace(/&lt;/g, '<')
              .replace(/&quot;/g, '"')
              .replace(/&amp;/g, '&');
            const rest = attrs.replace(/\sdata-(start|agent)="[^"]*"/g, '');
            return `<code${a}${rest}>${highlightBlock(source, { start, agentLines })}</code>`;
          });
      },
    },
  };
}

// The dev server runs at /; the build, and `vite preview` of it, at the Pages base path.
export default defineConfig(({ command, isPreview }) => ({
  base: command === 'build' || isPreview ? base : '/',
  plugins: [dgSamples()],
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    cssCodeSplit: false,
  },
  preview: { port: 4173 },
}));
