/** A named color in one mode: the line (border, edge, arrow head), the soft fill, and the text drawn on that fill. */
export interface PaletteColor {
  stroke: string;
  fill: string;
  label: string;
}

/**
 * Named colors, for light and dark diagrams. `accent` is the light stroke, the color a name stands for in
 * exports and swatches. A coloured node takes stroke and fill (its label stays the theme's text color); a
 * coloured group takes the fill, the stroke at 55% and the label color for its title; an edge takes the stroke.
 */
export const PALETTE: Record<string, { accent: string; light: PaletteColor; dark: PaletteColor }> = {
  blue: { accent: '#3b82f6', light: { stroke: '#3b82f6', fill: '#eff5ff', label: '#1d4ed8' }, dark: { stroke: '#60a5fa', fill: '#15233d', label: '#93c5fd' } },
  sky: { accent: '#0ea5e9', light: { stroke: '#0ea5e9', fill: '#eef8fd', label: '#0369a1' }, dark: { stroke: '#38bdf8', fill: '#0f2533', label: '#7dd3fc' } },
  cyan: { accent: '#06b6d4', light: { stroke: '#06b6d4', fill: '#ecfbfd', label: '#0e7490' }, dark: { stroke: '#22d3ee', fill: '#0e2a30', label: '#67e8f9' } },
  teal: { accent: '#14b8a6', light: { stroke: '#14b8a6', fill: '#edfaf8', label: '#0f766e' }, dark: { stroke: '#2dd4bf', fill: '#0f2a27', label: '#5eead4' } },
  green: { accent: '#22c55e', light: { stroke: '#22c55e', fill: '#eefbf3', label: '#15803d' }, dark: { stroke: '#4ade80', fill: '#12291b', label: '#86efac' } },
  lime: { accent: '#84cc16', light: { stroke: '#84cc16', fill: '#f4fbe8', label: '#4d7c0f' }, dark: { stroke: '#a3e635', fill: '#1f2912', label: '#bef264' } },
  yellow: { accent: '#eab308', light: { stroke: '#eab308', fill: '#fef9e7', label: '#a16207' }, dark: { stroke: '#facc15', fill: '#2b2610', label: '#fde047' } },
  amber: { accent: '#f59e0b', light: { stroke: '#f59e0b', fill: '#fef6e7', label: '#b45309' }, dark: { stroke: '#fbbf24', fill: '#2d2210', label: '#fcd34d' } },
  orange: { accent: '#f97316', light: { stroke: '#f97316', fill: '#fff3ec', label: '#c2410c' }, dark: { stroke: '#fb923c', fill: '#2f1d12', label: '#fdba74' } },
  red: { accent: '#ef4444', light: { stroke: '#ef4444', fill: '#fef1f1', label: '#b91c1c' }, dark: { stroke: '#f87171', fill: '#301617', label: '#fca5a5' } },
  pink: { accent: '#ec4899', light: { stroke: '#ec4899', fill: '#fdf0f7', label: '#be185d' }, dark: { stroke: '#f472b6', fill: '#2e1523', label: '#f9a8d4' } },
  purple: { accent: '#a855f7', light: { stroke: '#a855f7', fill: '#f7f0fe', label: '#7e22ce' }, dark: { stroke: '#c084fc', fill: '#24173a', label: '#d8b4fe' } },
  indigo: { accent: '#6366f1', light: { stroke: '#6366f1', fill: '#f0f0fe', label: '#4338ca' }, dark: { stroke: '#818cf8', fill: '#1a1b3a', label: '#a5b4fc' } },
  gray: { accent: '#6b7280', light: { stroke: '#6b7280', fill: '#f5f6f7', label: '#374151' }, dark: { stroke: '#9ca3af', fill: '#1f2125', label: '#d1d5db' } },
  slate: { accent: '#64748b', light: { stroke: '#64748b', fill: '#f4f6f9', label: '#334155' }, dark: { stroke: '#94a3b8', fill: '#1c2129', label: '#cbd5e1' } },
  black: { accent: '#18181b', light: { stroke: '#18181b', fill: '#f2f2f3', label: '#18181b' }, dark: { stroke: '#e4e4e7', fill: '#0a0a0b', label: '#f4f4f5' } },
  white: { accent: '#d4d4d8', light: { stroke: '#d4d4d8', fill: '#ffffff', label: '#3f3f46' }, dark: { stroke: '#52525b', fill: '#27272a', label: '#e4e4e7' } },
};

/** A palette color in a light or dark diagram, or undefined for anything that isn't a palette name. */
export function paletteColor(v: string | undefined, dark: boolean): PaletteColor | undefined {
  const p = paletteEntry(v);
  return p && (dark ? p.dark : p.light);
}

/** A hex color with an alpha (0..1) as #rrggbbaa; other colors are returned as they are. */
export function withAlpha(hex: string, alpha: number): string {
  const h = expandHex(hex);
  if (!/^#[0-9a-f]{6}$/i.test(h)) return hex;
  return h + Math.round(Math.max(0, Math.min(1, alpha)) * 255).toString(16).padStart(2, '0');
}

export const PALETTE_NAMES = Object.keys(PALETTE);

export function isColor(v: string): boolean {
  return v.toLowerCase() in PALETTE || /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v) || /^(rgb|hsl)a?\(/i.test(v);
}

/** Resolve a color value to a CSS color; named colors resolve to their accent. */
export function cssColor(v: string | undefined, fallback: string): string {
  if (!v) return fallback;
  const p = PALETTE[v.toLowerCase()];
  if (p) return p.accent;
  return isColor(v) ? v : fallback;
}

export function paletteEntry(v: string | undefined) {
  return v && Object.prototype.hasOwnProperty.call(PALETTE, v.toLowerCase()) ? PALETTE[v.toLowerCase()] : undefined;
}

/** Mix a hex color with white (amount 0..1 of white). */
export function tint(hex: string, amount: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(expandHex(hex));
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(c + (255 - c) * amount));
  return '#' + ch.map((c) => c.toString(16).padStart(2, '0')).join('');
}

/** Mix a hex color with black (amount 0..1 of black). */
export function shade(hex: string, amount: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(expandHex(hex));
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(c * (1 - amount)));
  return '#' + ch.map((c) => c.toString(16).padStart(2, '0')).join('');
}

function expandHex(hex: string) {
  if (/^#[0-9a-f]{3}$/i.test(hex)) return '#' + [...hex.slice(1)].map((c) => c + c).join('');
  if (/^#[0-9a-f]{8}$/i.test(hex)) return hex.slice(0, 7);
  return hex;
}
