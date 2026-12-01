import type { IconData } from '@diagrammar/core';
import type { IconSource } from './types';

type Fetch = typeof fetch;

function splitName(full: string): [string, string] | null {
  const i = full.indexOf(':');
  if (i <= 0 || i === full.length - 1) return null;
  return [full.slice(0, i), full.slice(i + 1)];
}

interface IconifyJSON {
  prefix: string;
  icons: Record<string, { body: string; width?: number; height?: number }>;
  aliases?: Record<string, { parent: string; width?: number; height?: number }>;
  width?: number;
  height?: number;
  not_found?: string[];
}

/** Icons straight from the public Iconify API (browser-only mode). */
export class IconifySource implements IconSource {
  constructor(
    private base = 'https://api.iconify.design',
    private fetchFn: Fetch = (...a) => fetch(...a),
  ) {}

  async load(names: string[]): Promise<Record<string, IconData | null>> {
    const out: Record<string, IconData | null> = {};
    const byPrefix = new Map<string, string[]>();
    for (const full of names) {
      const p = splitName(full);
      if (!p) {
        out[full] = null;
        continue;
      }
      if (!byPrefix.has(p[0])) byPrefix.set(p[0], []);
      byPrefix.get(p[0])!.push(p[1]);
    }
    await Promise.all(
      [...byPrefix].map(async ([prefix, list]) => {
        try {
          const res = await this.fetchFn(`${this.base}/${encodeURIComponent(prefix)}.json?icons=${list.map(encodeURIComponent).join(',')}`);
          if (res.status === 404) {
            for (const name of list) out[`${prefix}:${name}`] = null;
            return;
          }
          if (!res.ok) throw new Error(String(res.status));
          const data = (await res.json()) as IconifyJSON | 404;
          for (const name of list) out[`${prefix}:${name}`] = data === 404 ? null : resolveIconify(data, name);
        } catch {
          // Network trouble: leave them out so they're retried later (not cached as unknown).
        }
      }),
    );
    return out;
  }

  async search(query: string, limit = 48): Promise<string[]> {
    const q = query.trim();
    if (!q) return [];
    const res = await this.fetchFn(`${this.base}/search?query=${encodeURIComponent(q)}&limit=${Math.max(32, limit)}`);
    if (!res.ok) return [];
    const data = (await res.json()) as { icons?: string[] };
    return (data.icons ?? []).slice(0, limit);
  }
}

export function resolveIconify(data: IconifyJSON, name: string, depth = 0): IconData | null {
  const w = data.width ?? 16;
  const h = data.height ?? 16;
  const icon = data.icons?.[name];
  if (icon) return { body: icon.body, width: icon.width ?? w, height: icon.height ?? h };
  const alias = data.aliases?.[name];
  if (alias && depth < 5) {
    const parent = resolveIconify(data, alias.parent, depth + 1);
    if (parent) return { ...parent, width: alias.width ?? parent.width, height: alias.height ?? parent.height };
  }
  return null;
}

/** Icons through `diagrammar serve` (`/api/icons/:prefix/:name`, cached on the server). */
export class ApiIconSource implements IconSource {
  constructor(
    private base = '',
    private fetchFn: Fetch = (...a) => fetch(...a),
  ) {}

  async load(names: string[]): Promise<Record<string, IconData | null>> {
    const out: Record<string, IconData | null> = {};
    await Promise.all(
      names.map(async (full) => {
        const p = splitName(full);
        if (!p) {
          out[full] = null;
          return;
        }
        try {
          const res = await this.fetchFn(`${this.base}/api/icons/${encodeURIComponent(p[0])}/${encodeURIComponent(p[1])}`);
          if (res.status === 404) out[full] = null;
          else if (res.ok) {
            const d = (await res.json()) as IconData;
            out[full] = d?.body ? { body: d.body, width: d.width ?? 24, height: d.height ?? 24 } : null;
          }
        } catch {
          /* retry later */
        }
      }),
    );
    return out;
  }

  async search(query: string, limit = 48): Promise<string[]> {
    const q = query.trim();
    if (!q) return [];
    const res = await this.fetchFn(`${this.base}/api/icons/search?q=${encodeURIComponent(q)}&limit=${limit}`);
    if (!res.ok) return [];
    const data = (await res.json()) as { icons?: Array<{ name: string; set?: string } | string> };
    return (data.icons ?? []).map((i) => (typeof i === 'string' ? i : i.name.includes(':') || !i.set ? i.name : `${i.set}:${i.name}`));
  }
}
