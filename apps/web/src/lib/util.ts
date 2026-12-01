/** Small, dependency-free helpers shared by the editor. */

/** Fast, stable 53-bit string hash (cyrb53), as a short base-36 string. Used as a content version in local mode. */
export function hashString(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Turn free text into a valid Diagrammar id / diagram name segment. */
export function slugify(text: string, fallback = 'node'): string {
  const s = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  if (!s) return fallback;
  return /^[a-z_]/.test(s) ? s : `${fallback}_${s}`;
}

/**
 * Valid diagram name, as the server accepts it: path segments of letters, digits, "-" and "_" (starting with
 * a letter or digit) separated by "/". Lowercased, since the server's names are case-insensitive on some disks.
 */
export function normalizeDiagramName(raw: string): string {
  return raw
    .trim()
    .replace(/\.(dg|fd)$/i, '')
    .split('/')
    .map((seg) =>
      seg
        .trim()
        .toLowerCase()
        .replace(/[\s.]+/g, '-')
        .replace(/[^a-z0-9_-]/g, '')
        .replace(/^[-_]+/, ''),
    )
    .filter(Boolean)
    .join('/');
}

export function baseName(name: string): string {
  const i = name.lastIndexOf('/');
  return i < 0 ? name : name.slice(i + 1);
}

export function dirName(name: string): string {
  const i = name.lastIndexOf('/');
  return i < 0 ? '' : name.slice(0, i);
}

export function timeAgo(at: string | number | Date, now = Date.now()): string {
  const t = new Date(at).getTime();
  if (!Number.isFinite(t)) return '';
  const s = Math.round((now - t) / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d} d ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d > 300 ? 'numeric' : undefined });
}

export function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, n));
}

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const modKey = isMac ? '⌘' : 'Ctrl';

/** Escape for inclusion in HTML/SVG text. */
export function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function sleep(ms: number) {
  return new Promise<void>((r) => setTimeout(r, ms));
}

/** A shortcut as the platform writes it: ⌘Z on a Mac, Ctrl+Z elsewhere. */
export const kbd = (k: string) => (isMac ? `⌘${k}` : `Ctrl+${k.replace('⇧', 'Shift+')}`);

/**
 * A history summary ("moved client to top level; moved api, worker; unpinned client") as short lines, one
 * per change, capitalized, at most `max` of them plus how many more there were.
 */
export function summaryLines(summary: string | undefined, max = 3): { lines: string[]; more: number } {
  const parts = (summary ?? '')
    .split(/;\s*|\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => p[0].toUpperCase() + p.slice(1));
  if (!parts.length) return { lines: ['Saved'], more: 0 };
  if (parts.length <= max) return { lines: parts, more: 0 };
  return { lines: parts.slice(0, max - 1), more: parts.length - (max - 1) };
}
