import { THEMES, exportDrawio, exportExcalidraw, exportMermaid, render, type Diagnostic, type RenderResult } from '@diagrammar/core';
import { defaultIcons, type IconRegistry } from './icons.js';
import { svgToPng } from './png.js';

export type ExportFormat = 'svg' | 'png' | 'drawio' | 'mermaid' | 'excalidraw';
export const EXPORT_FORMATS: ExportFormat[] = ['svg', 'png', 'drawio', 'mermaid', 'excalidraw'];
export const CONTENT_TYPES: Record<ExportFormat, string> = {
  svg: 'image/svg+xml',
  png: 'image/png',
  drawio: 'application/vnd.jgraph.mxfile+xml',
  mermaid: 'text/plain; charset=utf-8',
  excalidraw: 'application/vnd.excalidraw+json',
};
export const EXTENSIONS: Record<ExportFormat, string> = { svg: 'svg', png: 'png', drawio: 'drawio', mermaid: 'mmd', excalidraw: 'excalidraw' };

/** Guess an export format from a file path's extension. */
export function formatFromPath(path: string): ExportFormat | undefined {
  const p = path.toLowerCase();
  if (p.endsWith('.svg')) return 'svg';
  if (p.endsWith('.png')) return 'png';
  if (p.endsWith('.drawio') || p.endsWith('.drawio.xml') || p.endsWith('.dio')) return 'drawio';
  if (p.endsWith('.mmd') || p.endsWith('.mermaid')) return 'mermaid';
  if (p.endsWith('.excalidraw') || p.endsWith('.excalidraw.json')) return 'excalidraw';
  return undefined;
}

export interface RenderOpts {
  theme?: string;
  icons?: IconRegistry;
}

/**
 * Render source with the icon registry, and make unknown-icon warnings actionable by naming the
 * closest real icons ("Did you mean logos:aws-dynamodb?").
 */
export async function renderDiagram(source: string, opts: RenderOpts = {}): Promise<RenderResult> {
  const icons = opts.icons ?? defaultIcons();
  const theme = opts.theme && THEMES.includes(opts.theme) ? opts.theme : undefined;
  const result = await render(source, { icons: icons.resolver, theme });
  result.diagnostics = result.diagnostics.map((d) => improveIconDiagnostic(d, icons));
  return result;
}

function improveIconDiagnostic(d: Diagnostic, icons: IconRegistry): Diagnostic {
  const m = /^Unknown icon "(.+)"$/.exec(d.message);
  if (!m) return d;
  const suggestions = icons.suggest(m[1], 3);
  const hint = suggestions.length
    ? `Did you mean ${suggestions.join(' or ')}? Check names with search_icons; an unknown icon draws as a dashed "?" box.`
    : `No similar icon found. Search with search_icons, or drop the icon and use a shape such as [shape: cylinder].`;
  return { ...d, hint };
}

export interface PngRenderOpts extends RenderOpts {
  scale?: number;
  maxSize?: number;
}

export async function renderPng(source: string, opts: PngRenderOpts = {}): Promise<{ png: Buffer; result: RenderResult }> {
  const result = await renderDiagram(source, opts);
  return { png: svgToPng(result.svg, { scale: opts.scale, maxSize: opts.maxSize }), result };
}

export interface ExportOutput {
  data: string | Buffer;
  contentType: string;
  extension: string;
  result: RenderResult;
}

export async function exportSource(source: string, format: ExportFormat, opts: PngRenderOpts = {}): Promise<ExportOutput> {
  const icons = opts.icons ?? defaultIcons();
  const result = await renderDiagram(source, { ...opts, icons });
  const { diagram, layout } = result;
  const theme = opts.theme && THEMES.includes(opts.theme) ? opts.theme : undefined;
  const base = { contentType: CONTENT_TYPES[format], extension: EXTENSIONS[format], result };
  switch (format) {
    case 'svg':
      return { ...base, data: result.svg };
    case 'png':
      return { ...base, data: svgToPng(result.svg, { scale: opts.scale, maxSize: opts.maxSize }) };
    case 'drawio':
      return { ...base, data: exportDrawio(diagram, layout, { icons: icons.resolver, theme }) };
    case 'mermaid':
      return { ...base, data: exportMermaid(diagram, { theme }) };
    case 'excalidraw':
      return { ...base, data: exportExcalidraw(diagram, layout, { icons: icons.resolver, theme }) };
  }
}
