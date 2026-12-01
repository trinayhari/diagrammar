import * as core from '@flowdraft/core';
import { render, type Diagnostic, type Diagram, type Layout, type RenderResult } from '@flowdraft/core';
import { NotImplementedError } from './errors.js';
import { defaultIcons, type IconRegistry } from './icons.js';
import { svgToPng } from './png.js';

export type ExportFormat = 'svg' | 'png' | 'drawio' | 'mermaid';
export const EXPORT_FORMATS: ExportFormat[] = ['svg', 'png', 'drawio', 'mermaid'];
export const CONTENT_TYPES: Record<ExportFormat, string> = {
  svg: 'image/svg+xml',
  png: 'image/png',
  drawio: 'application/vnd.jgraph.mxfile+xml',
  mermaid: 'text/plain; charset=utf-8',
};
export const EXTENSIONS: Record<ExportFormat, string> = { svg: 'svg', png: 'png', drawio: 'drawio', mermaid: 'mmd' };

/** Guess an export format from a file path's extension. */
export function formatFromPath(path: string): ExportFormat | undefined {
  const p = path.toLowerCase();
  if (p.endsWith('.svg')) return 'svg';
  if (p.endsWith('.png')) return 'png';
  if (p.endsWith('.drawio') || p.endsWith('.drawio.xml') || p.endsWith('.dio')) return 'drawio';
  if (p.endsWith('.mmd') || p.endsWith('.mermaid')) return 'mermaid';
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
  const theme = opts.theme && core.THEMES.includes(opts.theme) ? opts.theme : undefined;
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

type InteropFn = (...args: unknown[]) => unknown;
const INTEROP: Record<'drawio' | 'mermaid', string> = { drawio: 'exportDrawio', mermaid: 'exportMermaid' };

function interopFn(format: 'drawio' | 'mermaid'): InteropFn | undefined {
  const fn = (core as unknown as Record<string, unknown>)[INTEROP[format]];
  return typeof fn === 'function' ? (fn as InteropFn) : undefined;
}

/** Whether this build of @flowdraft/core has the draw.io / Mermaid exporters. */
export function interopAvailable(format: ExportFormat): boolean {
  return format === 'svg' || format === 'png' || !!interopFn(format);
}

async function callInterop(fn: InteropFn, source: string, diagram: Diagram, layout: Layout): Promise<string> {
  // Expected signature: exportX(diagram, layout?, opts?) => string. Fall back to exportX(source).
  let out: unknown;
  try {
    out = await fn(diagram, layout);
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    out = await fn(source);
  }
  if (typeof out === 'string') return out;
  if (out && typeof out === 'object') {
    for (const k of ['xml', 'source', 'text', 'content']) if (typeof (out as Record<string, unknown>)[k] === 'string') return (out as Record<string, string>)[k];
  }
  throw new Error(`${fn.name || 'exporter'} returned ${typeof out}, expected a string`);
}

export interface ExportOutput {
  data: string | Buffer;
  contentType: string;
  extension: string;
  result: RenderResult;
}

export async function exportSource(source: string, format: ExportFormat, opts: PngRenderOpts = {}): Promise<ExportOutput> {
  const result = await renderDiagram(source, opts);
  const base = { contentType: CONTENT_TYPES[format], extension: EXTENSIONS[format], result };
  if (format === 'svg') return { ...base, data: result.svg };
  if (format === 'png') return { ...base, data: svgToPng(result.svg, { scale: opts.scale, maxSize: opts.maxSize }) };
  const fn = interopFn(format);
  if (!fn) {
    throw new NotImplementedError(
      `${format === 'drawio' ? 'draw.io' : 'Mermaid'} export`,
      `This version of @flowdraft/core has no ${INTEROP[format]}. Export as svg or png instead.`,
    );
  }
  return { ...base, data: await callInterop(fn, source, result.diagram, result.layout) };
}
