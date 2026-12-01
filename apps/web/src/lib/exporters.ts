/**
 * Client-side exports. SVG comes from core's renderer (the same one as the preview); PNG rasterizes that SVG;
 * draw.io, Excalidraw and Mermaid come from core's interop module, with icons from the editor's icon cache.
 */
import { exportDrawio, exportExcalidraw, exportMermaid, type Diagram, type IconResolver, type Layout } from '@diagrammar/core';
import { baseName } from './util';

export type InteropFormat = 'drawio' | 'excalidraw' | 'mermaid';

export const INTEROP_EXPORTS: Record<InteropFormat, { ext: string; mime: string; label: string }> = {
  drawio: { ext: 'drawio', mime: 'application/xml', label: 'draw.io' },
  excalidraw: { ext: 'excalidraw', mime: 'application/json', label: 'Excalidraw' },
  mermaid: { ext: 'mmd', mime: 'text/plain', label: 'Mermaid' },
};

/** Export a laid-out diagram to draw.io XML, an Excalidraw scene or Mermaid text. Icons are embedded where the format can hold them. */
export function exportInterop(format: InteropFormat, view: { diagram: Diagram; layout: Layout }, icons?: IconResolver): string {
  if (format === 'drawio') return exportDrawio(view.diagram, view.layout, { icons });
  if (format === 'excalidraw') return exportExcalidraw(view.diagram, view.layout, { icons });
  return exportMermaid(view.diagram);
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
