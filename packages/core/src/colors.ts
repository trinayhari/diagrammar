/** Named colors: [stroke/accent, light fill, dark fill]. */
export const PALETTE: Record<string, { accent: string; light: string; dark: string }> = {
  blue: { accent: '#2563eb', light: '#eff6ff', dark: '#1e3a8a' },
  sky: { accent: '#0284c7', light: '#f0f9ff', dark: '#0c4a6e' },
  cyan: { accent: '#0891b2', light: '#ecfeff', dark: '#164e63' },
  teal: { accent: '#0d9488', light: '#f0fdfa', dark: '#134e4a' },
  green: { accent: '#16a34a', light: '#f0fdf4', dark: '#14532d' },
  lime: { accent: '#65a30d', light: '#f7fee7', dark: '#365314' },
  yellow: { accent: '#ca8a04', light: '#fefce8', dark: '#713f12' },
  amber: { accent: '#d97706', light: '#fffbeb', dark: '#78350f' },
  orange: { accent: '#ea580c', light: '#fff7ed', dark: '#7c2d12' },
  red: { accent: '#dc2626', light: '#fef2f2', dark: '#7f1d1d' },
  pink: { accent: '#db2777', light: '#fdf2f8', dark: '#831843' },
  purple: { accent: '#9333ea', light: '#faf5ff', dark: '#581c87' },
  indigo: { accent: '#4f46e5', light: '#eef2ff', dark: '#312e81' },
  gray: { accent: '#4b5563', light: '#f9fafb', dark: '#1f2937' },
  slate: { accent: '#475569', light: '#f8fafc', dark: '#1e293b' },
  black: { accent: '#111827', light: '#f3f4f6', dark: '#030712' },
  white: { accent: '#9ca3af', light: '#ffffff', dark: '#374151' },
};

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
  return v ? PALETTE[v.toLowerCase()] : undefined;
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
