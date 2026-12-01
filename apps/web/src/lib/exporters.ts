/** Client-side exports. SVG comes from core's renderer (the same one as the preview); PNG rasterizes that SVG. */
import * as core from '@flowdraft/core';
import type { Diagram, Layout } from '@flowdraft/core';
import { baseName } from './util';

type InteropFn = (...args: unknown[]) => unknown;

/** draw.io / Mermaid exporters from core's interop module, when this build of core has them. */
function interop(name: 'exportDrawio' | 'exportMermaid'): InteropFn | undefined {
  const fn = (core as unknown as Record<string, unknown>)[name];
  return typeof fn === 'function' ? (fn as InteropFn) : undefined;
}

export const hasDrawio = () => !!interop('exportDrawio');
export const hasMermaid = () => !!interop('exportMermaid');

function asText(out: unknown): string {
  if (typeof out === 'string') return out;
  if (out && typeof out === 'object') {
    const o = out as Record<string, unknown>;
    for (const k of ['xml', 'source', 'text', 'code', 'content']) if (typeof o[k] === 'string') return o[k] as string;
  }
  throw new Error('Unexpected exporter output');
}

/** Call an interop exporter defensively: it may take (diagram, layout) or (source). */
export async function runInterop(name: 'exportDrawio' | 'exportMermaid', view: { source: string; diagram: Diagram; layout: Layout }): Promise<string> {
  const fn = interop(name);
  if (!fn) throw new Error(`${name} is not available in this build`);
  try {
    return asText(await fn(view.diagram, view.layout));
  } catch (e) {
    try {
      return asText(await fn(view.source));
    } catch {
      throw e;
    }
  }
}

export function download(filename: string, data: Blob | string, type = 'text/plain') {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Rasterize an SVG string to PNG at `scale` (2 = retina). */
export async function svgToPng(svg: string, scale = 2): Promise<Blob> {
  const m = /width="(\d+(?:\.\d+)?)" height="(\d+(?:\.\d+)?)"/.exec(svg);
  const w = m ? Number(m[1]) : 800;
  const h = m ? Number(m[2]) : 600;
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not rasterize the SVG'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(w * scale);
    canvas.height = Math.ceil(h * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, w, h);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const exportFileName = (name: string, ext: string) => `${baseName(name) || 'diagram'}.${ext}`;
