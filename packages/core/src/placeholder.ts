import { textWidth } from './measure.js';
import type { IconData } from './types.js';

/**
 * A neutral tile that stands in for an icon that exists but isn't on this machine yet: the AWS and Google Cloud
 * icons, which the published CLI downloads from the vendors on first use (their terms don't allow shipping them in an
 * npm package). It shows the icon's name, so a diagram still reads while they download, and carries a one-line
 * `notice` (how to get the real icons) as its `<title>`, which the editor shows beside the node.
 */
export function placeholderIcon(name: string, notice = ''): IconData {
  const i = name.indexOf(':');
  const prefix = i > 0 ? name.slice(0, i) : '';
  const bare = i > 0 ? name.slice(i + 1) : name;
  const vendor = VENDOR[prefix] ?? prefix.toUpperCase();
  const lines = fitName(bare);
  const size = lines.size;
  const top = 29 - ((lines.text.length - 1) * (size + 1)) / 2;
  const text = lines.text
    .map((l, n) => `<text x="24" y="${round(top + n * (size + 1))}" font-size="${size}" fill="#495057" text-anchor="middle" dominant-baseline="central">${esc(l)}</text>`)
    .join('');
  const body =
    `<g data-fd-placeholder="${esc(name)}" data-fd-notice="${esc(notice)}" font-family="Geist, Inter, system-ui, sans-serif" font-weight="500">` +
    (notice ? `<title>${esc(notice)}</title>` : '') +
    `<rect x="0.75" y="0.75" width="46.5" height="46.5" rx="6" fill="#F1F3F5" stroke="#ADB5BD" stroke-width="1.5" stroke-dasharray="3 2"/>` +
    (vendor ? `<text x="24" y="12" font-size="6.5" font-weight="600" fill="#868E96" text-anchor="middle" dominant-baseline="central">${esc(vendor)}</text>` : '') +
    text +
    `</g>`;
  return { body, width: 48, height: 48 };
}

/** The name a placeholder stands for (`aws:lambda`), or undefined for a real icon. */
export function placeholderName(icon: IconData | null | undefined): string | undefined {
  const m = icon && /^<g data-fd-placeholder="([^"]*)"/.exec(icon.body);
  return m ? unesc(m[1]) : undefined;
}

/** The notice a placeholder carries (how to get the real icons), or undefined for a real icon. */
export function placeholderNotice(icon: IconData | null | undefined): string | undefined {
  if (!placeholderName(icon)) return undefined;
  const m = /^<g data-fd-placeholder="[^"]*" data-fd-notice="([^"]*)"/.exec(icon!.body);
  return m ? unesc(m[1]) : '';
}

const VENDOR: Record<string, string> = { aws: 'AWS', gcp: 'Google Cloud', azure: 'Azure', k8s: 'Kubernetes' };
const MAX = 42;

/** The name on one line, or two split at a hyphen, as large as fits (9 px down to 5.5), truncated if need be. */
function fitName(name: string): { text: string[]; size: number } {
  for (const size of [9, 8, 7, 6.5]) if (textWidth(name, size) <= MAX) return { text: [name], size };
  const cuts = [...name.matchAll(/-/g)].map((m) => m.index!);
  if (cuts.length) {
    const mid = cuts.reduce((a, b) => (Math.abs(b - name.length / 2) < Math.abs(a - name.length / 2) ? b : a));
    const two = [name.slice(0, mid + 1), name.slice(mid + 1)];
    for (const size of [8, 7, 6.5, 6, 5.5]) if (two.every((l) => textWidth(l, size) <= MAX)) return { text: two, size };
    return { text: two.map((l) => truncate(l, 5.5)), size: 5.5 };
  }
  return { text: [truncate(name, 5.5)], size: 5.5 };
}

function truncate(s: string, size: number): string {
  if (textWidth(s, size) <= MAX) return s;
  while (s.length > 1 && textWidth(s + '…', size) > MAX) s = s.slice(0, -1);
  return s + '…';
}

const round = (n: number) => Math.round(n * 100) / 100;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = (s: string) => s.replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
