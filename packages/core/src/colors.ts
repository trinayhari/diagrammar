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
  blue: { accent: '#6d93e8', light: { stroke: '#6d93e8', fill: '#eef3fe', label: '#2f55b8' }, dark: { stroke: '#8dabed', fill: '#232736', label: '#b6c9f3' } },
  sky: { accent: '#46a5d8', light: { stroke: '#46a5d8', fill: '#e9f6fd', label: '#1a6f96' }, dark: { stroke: '#6fb9e1', fill: '#1d2a33', label: '#a2d2ec' } },
  cyan: { accent: '#3db5c6', light: { stroke: '#3db5c6', fill: '#e7f7f9', label: '#13707f' }, dark: { stroke: '#68c5d3', fill: '#1b2d30', label: '#9edae2' } },
  teal: { accent: '#5fb8af', light: { stroke: '#5fb8af', fill: '#e8f7f4', label: '#2b6e69' }, dark: { stroke: '#82c8c1', fill: '#212d2d', label: '#afdcd7' } },
  green: { accent: '#5db07f', light: { stroke: '#5db07f', fill: '#eaf6ee', label: '#2a7550' }, dark: { stroke: '#81c19b', fill: '#212c25', label: '#aed8bf' } },
  lime: { accent: '#a6ae45', light: { stroke: '#a6ae45', fill: '#f8f9e4', label: '#5e6414' }, dark: { stroke: '#bac06e', fill: '#2c2c1c', label: '#d2d6a2' } },
  yellow: { accent: '#d8b03a', light: { stroke: '#d8b03a', fill: '#fdf8e4', label: '#81620a' }, dark: { stroke: '#e1c165', fill: '#342c1a', label: '#ecd89c' } },
  amber: { accent: '#e19e3e', light: { stroke: '#e19e3e', fill: '#fdf3e3', label: '#8e5b0d' }, dark: { stroke: '#e8b368', fill: '#36291b', label: '#f0ce9e' } },
  orange: { accent: '#ee9761', light: { stroke: '#ee9761', fill: '#fdefe6', label: '#a84a16' }, dark: { stroke: '#f2ae84', fill: '#382820', label: '#f6cbb0' } },
  red: { accent: '#e0737a', light: { stroke: '#e0737a', fill: '#fcedee', label: '#ae3640' }, dark: { stroke: '#e79297', fill: '#352224', label: '#f0b9bc' } },
  pink: { accent: '#db8dc3', light: { stroke: '#db8dc3', fill: '#fceff8', label: '#9e3c7b' }, dark: { stroke: '#e3a6d0', fill: '#352730', label: '#edc6e1' } },
  purple: { accent: '#a58ae0', light: { stroke: '#a58ae0', fill: '#f4f0fd', label: '#6644aa' }, dark: { stroke: '#b9a4e7', fill: '#2c2635', label: '#d2c4f0' } },
  indigo: { accent: '#7e7ac9', light: { stroke: '#7e7ac9', fill: '#efeffa', label: '#453f6b' }, dark: { stroke: '#9a97d5', fill: '#262331', label: '#bebce4' } },
  gray: { accent: '#9a9596', light: { stroke: '#9a9596', fill: '#f4f3f3', label: '#4a4647' }, dark: { stroke: '#b0acad', fill: '#2a2829', label: '#cccacb' } },
  slate: { accent: '#8794a5', light: { stroke: '#8794a5', fill: '#f1f3f6', label: '#3b4554' }, dark: { stroke: '#a1acb9', fill: '#27282b', label: '#c3cad2' } },
  black: { accent: '#1a1718', light: { stroke: '#1a1718', fill: '#f0efef', label: '#1a1718' }, dark: { stroke: '#e4e4e7', fill: '#161415', label: '#f4f4f5' } },
  white: { accent: '#d9d6d7', light: { stroke: '#d9d6d7', fill: '#ffffff', label: '#4a4647' }, dark: { stroke: '#52525b', fill: '#27272a', label: '#e4e4e7' } },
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
