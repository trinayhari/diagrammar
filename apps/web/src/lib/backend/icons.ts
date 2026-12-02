import { darkIconVariant, placeholderIcon, type IconData } from '@diagrammar/core';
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
            // AWS and Google Cloud icons the server couldn't download come as a placeholder carrying a notice (core's
            // placeholderIcon), which the editor shows as a note on the node.
            const d = (await res.json()) as IconData & { dark?: IconData };
            out[full] = d?.body ? { body: d.body, width: d.width ?? 24, height: d.height ?? 24 } : null;
            // The server sends AWS's dark-background variant along; a dark theme draws it (see darkIconVariant).
            const variant = darkIconVariant(full);
            if (variant && d?.dark?.body) out[variant] = { body: d.dark.body, width: d.dark.width ?? 24, height: d.dark.height ?? 24 };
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

/** An official set's JSON and its meta, by URL (static assets of the editor's build, fetched on first use). */
export interface OfficialSetUrls {
  set: string;
  meta: string;
}

interface OfficialMeta {
  icons: Record<string, { title: string; category: string; kind: string; keywords?: string[]; dark?: boolean }>;
}

/** Words that point a search at one official set ("aws lambda"). */
const VENDOR_WORDS: Array<[RegExp, string]> = [
  [/^(aws|amazon)[\s:-]+/, 'aws'],
  [/^(azure|microsoft)[\s:-]+/, 'azure'],
  [/^(gcp|google cloud|google)[\s:-]+/, 'gcp'],
  [/^(k8s|kubernetes|kube)[\s:-]+/, 'k8s'],
];

const kebab = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\s_/.&+]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

/**
 * The official Azure and Kubernetes icons (@diagrammar/icons), which Iconify's public API doesn't have, served from
 * the editor's own build: each set's JSON is fetched the first time a diagram (or a search) needs it. Everything else
 * goes to `fallback` (the Iconify API). `logos:aws-*` draw as the official AWS icons where `urls` has AWS's set, as
 * on the server. Sets in `serverOnly` (AWS and Google Cloud, which may not be redistributed in the build) draw as
 * placeholders carrying that note.
 */
export class OfficialIconSource implements IconSource {
  private sets = new Map<string, Promise<IconifyJSON | null>>();
  private metas = new Map<string, Promise<OfficialMeta | null>>();

  constructor(
    private urls: Record<string, OfficialSetUrls>,
    private fallback: IconSource,
    private fetchFn: Fetch = (...a) => fetch(...a),
    private serverOnly: Record<string, string> = {},
  ) {}

  private fetchJson<T>(cache: Map<string, Promise<T | null>>, key: string, url: string): Promise<T | null> {
    let p = cache.get(key);
    if (!p) {
      p = this.fetchFn(url)
        .then((r) => (r.ok ? (r.json() as Promise<T>) : null))
        .catch(() => {
          cache.delete(key); // network trouble: try again next time
          return null;
        });
      cache.set(key, p);
    }
    return p;
  }

  private set(prefix: string) {
    const u = this.urls[prefix];
    return u ? this.fetchJson<IconifyJSON>(this.sets, prefix, u.set) : Promise.resolve(null);
  }

  private meta(prefix: string) {
    const u = this.urls[prefix];
    return u ? this.fetchJson<OfficialMeta>(this.metas, prefix, u.meta) : Promise.resolve(null);
  }

  async load(names: string[]): Promise<Record<string, IconData | null>> {
    const out: Record<string, IconData | null> = {};
    const rest: string[] = [];
    await Promise.all(
      names.map(async (full) => {
        const p = splitName(full);
        // AWS's dark-background variant comes along where there is one (a dark theme draws it: darkIconVariant).
        const withDark = (set: IconifyJSON, name: string, icon: IconData) => {
          out[full] = icon;
          const variant = darkIconVariant(full);
          const dark = variant && resolveIconify(set, `${name}-dark`);
          if (variant && dark) out[variant] = dark;
        };
        if (p && p[0] === 'logos' && p[1].startsWith('aws-') && this.urls.aws) {
          const aws = await this.set('aws');
          const icon = aws && resolveIconify(aws, p[1].slice(4));
          if (icon) withDark(aws, p[1].slice(4), icon);
          else rest.push(full);
          return;
        }
        if (p && this.serverOnly[p[0]] && !this.urls[p[0]]) {
          out[full] = placeholderIcon(full, this.serverOnly[p[0]]);
          return;
        }
        if (!p || !this.urls[p[0]]) {
          rest.push(full);
          return;
        }
        const set = await this.set(p[0]);
        if (!set) return; // no set (offline): leave it out so it's retried
        const icon = resolveIconify(set, p[1]);
        if (icon) withDark(set, p[1], icon);
        else out[full] = null;
      }),
    );
    if (rest.length) Object.assign(out, await this.fallback.load(rest));
    return out;
  }

  /** The official sets' matches first when they're strong, then the fallback's (without logos:aws-*, drawn as aws:*). */
  async search(query: string, limit = 48): Promise<string[]> {
    let q = query.trim().toLowerCase();
    if (!q) return [];
    let only: string | undefined;
    const colon = q.indexOf(':');
    if (colon > 0) {
      only = q.slice(0, colon);
      q = q.slice(colon + 1);
    } else
      for (const [re, prefix] of VENDOR_WORDS)
        if (re.test(q) && q.replace(re, '')) {
          only = prefix;
          q = q.replace(re, '');
          break;
        }
    const v = kebab(q);
    const prefixes = only ? (this.urls[only] ? [only] : []) : Object.keys(this.urls);
    const scored: Array<{ name: string; score: number }> = [];
    await Promise.all(
      prefixes.map(async (prefix) => {
        const [set, meta] = await Promise.all([this.set(prefix), this.meta(prefix)]);
        if (!set) return;
        const show = (n: string) => {
          for (let i = 0; i < 6 && !set.icons[n] && !meta?.icons[n] && set.aliases?.[n]; i++) n = set.aliases[n].parent;
          return n;
        };
        const best = new Map<string, number>();
        for (const n of [...Object.keys(set.icons), ...Object.keys(set.aliases ?? {})]) {
          const target = show(n);
          const m = meta?.icons[target];
          const title = m ? kebab(m.title) : '';
          let s = 0;
          if (n === v) s = 100;
          else if (title === v || title.replace(/^(aws|amazon|azure|microsoft|google)-/, '') === v) s = 96;
          else if (n.replace(/-/g, '') === v.replace(/-/g, '')) s = 92;
          else if (n.startsWith(v + '-')) s = 85;
          else if (n.startsWith(v)) s = 80;
          else if (m?.keywords?.includes(v)) s = 70;
          else if (v.length >= 3 && (n.includes(v) || title.includes(v))) s = 60;
          if (!s) continue;
          if (m?.category === 'General' || m?.category === 'Menu' || m?.dark) s -= 20; // everyday glyphs, dark variants
          if (m?.kind === 'product') s -= 4;
          s -= target.length * 0.12;
          const key = `${prefix}:${target}`;
          if (s > (best.get(key) ?? 0)) best.set(key, s);
        }
        for (const [name, score] of best) scored.push({ name, score });
      }),
    );
    scored.sort((a, b) => b.score - a.score || a.name.length - b.name.length);
    const strong = scored.filter((s) => s.score >= 80).map((s) => s.name);
    const weak = scored.filter((s) => s.score < 80).map((s) => s.name);
    let others: string[] = [];
    if (!only || !this.urls[only]) {
      try {
        others = (await this.fallback.search(query, limit)).filter((n) => !/^logos:aws-/.test(n));
      } catch {
        others = [];
      }
    }
    return [...new Set([...strong, ...others, ...weak])].slice(0, limit);
  }
}
