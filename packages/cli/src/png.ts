import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { packageRoot } from './paths.js';
import { env } from './names.js';

export interface PngOptions {
  /** Pixel ratio (default 2, i.e. retina). */
  scale?: number;
  /** Cap on the longest side in pixels; the scale is reduced to fit (default none). */
  maxSize?: number;
  /** Also use fonts installed on the system, for scripts the bundled Geist lacks (default true; DIAGRAMMAR_SYSTEM_FONTS=0 turns it off). */
  systemFonts?: boolean;
}

let fontFiles: string[] | undefined;
/** The bundled Geist fonts (Latin subset): text renders the same everywhere, even with no fonts installed. */
export function bundledFonts(): string[] {
  if (fontFiles) return fontFiles;
  const dir = join(packageRoot(), 'fonts');
  fontFiles = existsSync(dir) ? readdirSync(dir).filter((f) => /\.(ttf|otf)$/i.test(f)).map((f) => join(dir, f)) : [];
  return fontFiles;
}

/** Width and height an SVG declares (falls back to its viewBox). */
export function svgSize(svg: string): { width: number; height: number } {
  const head = svg.slice(0, svg.indexOf('>') + 1);
  const w = /\swidth="([\d.]+)"/.exec(head)?.[1];
  const h = /\sheight="([\d.]+)"/.exec(head)?.[1];
  if (w && h) return { width: +w, height: +h };
  const vb = /viewBox="[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)"/.exec(head);
  return vb ? { width: +vb[1], height: +vb[2] } : { width: 800, height: 600 };
}

// Ranges the bundled Geist subset covers (see fonts/README.md; read from its cmap).
const OUTSIDE_BUNDLED =
  /[^\u0000-\u017F\u0192\u02C6-\u02DC\u0300-\u0308\u2013-\u2014\u2018-\u201E\u2020-\u2022\u2026\u2028-\u2030\u2032\u2033\u2039\u203A\u2044\u20AC\u2116\u2117\u2122\u2126\u2153-\u215E\u2190-\u2199\u219D\u21A9\u21AA\u21B0-\u21B5\u21E4-\u21E7\u2202\u2206\u220F\u2211\u2212\u221A\u221E\u222B\u2236\u2248\u2260\u2264\u2265\u25B2\u25B3\u25B6\u25B7\u25BC\u25BD\u25C0\u25C1\u25CA-\u25CC\u25CF]/;

/** True when the SVG's text has characters the bundled fonts can't draw. */
export function needsSystemFonts(svg: string): boolean {
  const texts = svg.match(/<text\b[^>]*>[^<]*<\/text>/g) ?? [];
  return texts.some((t) => OUTSIDE_BUNDLED.test(t.slice(t.indexOf('>') + 1)));
}

/** Rasterize an SVG to PNG with resvg. */
export function svgToPng(svg: string, opts: PngOptions = {}): Buffer {
  let scale = opts.scale ?? 2;
  if (!(scale > 0)) scale = 2;
  const { width, height } = svgSize(svg);
  if (opts.maxSize && Math.max(width, height) * scale > opts.maxSize) scale = opts.maxSize / Math.max(width, height);
  scale = Math.min(Math.max(scale, 0.05), 8);
  // Scanning system fonts costs ~80 ms per render, so only do it when text needs glyphs Geist lacks (CJK, emoji...).
  const system = opts.systemFonts ?? (env('SYSTEM_FONTS') !== '0' && needsSystemFonts(svg));
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'zoom', value: scale },
    font: {
      fontFiles: bundledFonts(),
      loadSystemFonts: system,
      defaultFontFamily: 'Geist',
      sansSerifFamily: 'Geist',
      monospaceFamily: 'Geist Mono',
      // The sketch theme asks for hand-drawn fonts; fall back to Geist rather than a random system font.
      cursiveFamily: 'Geist',
    },
    imageRendering: 0,
    shapeRendering: 2,
    textRendering: 1,
  });
  return resvg.render().asPng();
}
