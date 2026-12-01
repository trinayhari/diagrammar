import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { IconData, IconResolver } from '@diagrammar/core';

interface IconifyIcon {
  body: string;
  width?: number;
  height?: number;
  left?: number;
  top?: number;
  rotate?: number;
  hFlip?: boolean;
  vFlip?: boolean;
  hidden?: boolean;
}
interface IconifyAlias extends Omit<IconifyIcon, 'body'> {
  parent: string;
}
interface IconifyJSON {
  prefix: string;
  info?: { name?: string; total?: number; license?: { title?: string; spdx?: string } };
  icons: Record<string, IconifyIcon>;
  aliases?: Record<string, IconifyAlias>;
  width?: number;
  height?: number;
  left?: number;
  top?: number;
}

export interface IconSetSpec {
  prefix: string;
  /** Package that holds `icons.json` in Iconify JSON format. */
  pkg: string;
  /** What the set is good for, shown to agents. */
  description: string;
  /** Ranking bonus in search: sets listed first win ties. */
  bonus: number;
}

/**
 * Chosen to cover cloud/infra diagrams and generic UI together:
 * - logos: full-color product logos, including ~65 AWS services, GCP (Cloud Run, Functions) and Azure.
 * - lucide: clean generic icons (user, server, database, lock, globe...).
 * - simple-icons: 3,000+ monochrome brand logos; fills GCP (BigQuery, Pub/Sub, Cloud Storage, Spanner) and Azure gaps.
 * - mdi: Material Design Icons, the biggest generic set, as a fallback.
 */
export const DEFAULT_ICON_SETS: IconSetSpec[] = [
  { prefix: 'logos', pkg: '@iconify-json/logos', bonus: 6, description: 'Full-color logos: cloud services (logos:aws-lambda, logos:google-cloud-run, logos:microsoft-azure), databases, languages, tools' },
  { prefix: 'lucide', pkg: '@iconify-json/lucide', bonus: 4, description: 'Clean generic line icons: lucide:user, lucide:server, lucide:database, lucide:lock, lucide:globe' },
  { prefix: 'simple-icons', pkg: '@iconify-json/simple-icons', bonus: 2, description: 'Monochrome brand logos (3,000+), incl. GCP services (simple-icons:googlebigquery) and Azure (simple-icons:azurefunctions)' },
  { prefix: 'mdi', pkg: '@iconify-json/mdi', bonus: 0, description: 'Material Design Icons: the largest generic set (mdi:server-network, mdi:api)' },
];

export interface IconSearchResult {
  name: string;
  set: string;
}

export interface IconSetInfo {
  prefix: string;
  name: string;
  total: number;
  license: string;
  description: string;
}

const VENDORS = ['aws', 'amazon', 'google-cloud', 'google', 'gcp', 'azure', 'microsoft-azure', 'microsoft', 'apache', 'hashicorp'];
const SYNONYMS: Record<string, string[]> = {
  postgres: ['postgresql'],
  pg: ['postgresql'],
  k8s: ['kubernetes'],
  kube: ['kubernetes'],
  mongo: ['mongodb'],
  db: ['database'],
  gcp: ['google-cloud'],
  gcs: ['google-cloud-storage', 'googlecloudstorage'],
  js: ['javascript'],
  ts: ['typescript'],
  py: ['python'],
  gh: ['github'],
  es: ['elasticsearch'],
  lb: ['load-balancer', 'aws-elb'],
  'load-balancer': ['elb', 'network'],
  cdn: ['cloudfront', 'globe'],
  person: ['user'],
  dns: ['route53'],
  'object-storage': ['s3'],
  'blob-storage': ['azure-storage'],
  functions: ['function'],
  serverless: ['lambda'],
  'message-queue': ['sqs', 'rabbitmq', 'kafka'],
  cache: ['redis', 'elasticache'],
  gateway: ['api-gateway'],
  queue: ['sqs', 'rabbitmq'],
  browser: ['globe', 'app-window', 'monitor'],
  web: ['globe'],
  website: ['globe'],
  internet: ['globe', 'cloud'],
  mobile: ['smartphone'],
  phone: ['smartphone'],
  app: ['smartphone', 'app-window'],
  client: ['monitor', 'laptop'],
  laptop: ['laptop'],
  vm: ['ec2', 'server'],
  container: ['docker', 'container'],
  email: ['mail'],
  auth: ['lock', 'key-round', 'cognito'],
  secret: ['key-round', 'secrets-manager'],
  monitoring: ['activity', 'cloudwatch', 'grafana'],
  logs: ['scroll-text', 'cloudwatch'],
  ai: ['brain', 'openai'],
  llm: ['brain', 'openai', 'anthropic'],
};
/** Variants that are rarely what a diagram wants (outlines, wordmarks, dated logos). */
const VARIANT_RE = /-(outline|off|wordmark|dark|light|mono|\d{4}|alt|box|circle|square)(-|$)/;

interface IndexEntry {
  set: IconSetSpec;
  name: string;
  compact: string;
}

export class IconRegistry {
  private specs: IconSetSpec[];
  private sets = new Map<string, IconifyJSON>();
  private resolved = new Map<string, IconData | null>();
  private index?: IndexEntry[];
  private require = createRequire(import.meta.url);

  constructor(sets: IconSetSpec[] = DEFAULT_ICON_SETS) {
    this.specs = sets;
  }

  get prefixes(): string[] {
    return this.specs.map((s) => s.prefix);
  }

  private infoOf(spec: IconSetSpec): { name?: string; total?: number; license?: { title?: string; spdx?: string } } {
    try {
      return JSON.parse(readFileSync(this.require.resolve(`${spec.pkg}/info.json`), 'utf8'));
    } catch {
      return this.load(spec.prefix)?.info ?? {};
    }
  }

  private load(prefix: string): IconifyJSON | undefined {
    const cached = this.sets.get(prefix);
    if (cached) return cached;
    const spec = this.specs.find((s) => s.prefix === prefix);
    if (!spec) return undefined;
    const data = JSON.parse(readFileSync(this.require.resolve(`${spec.pkg}/icons.json`), 'utf8')) as IconifyJSON;
    this.sets.set(prefix, data);
    return data;
  }

  listSets(): IconSetInfo[] {
    return this.specs.map((s) => {
      const info = this.infoOf(s);
      return {
        prefix: s.prefix,
        name: info.name ?? s.prefix,
        total: info.total ?? Object.keys(this.load(s.prefix)!.icons).length,
        license: info.license?.spdx ?? info.license?.title ?? 'unknown',
        description: s.description,
      };
    });
  }

  /** Resolve "prefix:name" (or a bare name, tried in each set) to SVG body and size; undefined when unknown. */
  resolve(fullName: string): IconData | undefined {
    if (!fullName) return undefined;
    const key = fullName.trim().toLowerCase();
    if (this.resolved.has(key)) return this.resolved.get(key) ?? undefined;
    let result: IconData | undefined;
    const i = key.indexOf(':');
    if (i > 0) result = this.resolveIn(key.slice(0, i), key.slice(i + 1));
    else for (const p of this.prefixes) if ((result = this.resolveIn(p, key))) break;
    this.resolved.set(key, result ?? null);
    return result;
  }

  /** An IconResolver for core's renderer. */
  get resolver(): IconResolver {
    return (name) => this.resolve(name);
  }

  private resolveIn(prefix: string, name: string): IconData | undefined {
    const set = this.load(prefix);
    if (!set) return undefined;
    let rotate = 0;
    let hFlip = false;
    let vFlip = false;
    let props: Omit<IconifyIcon, 'body'> = {};
    let cur = name;
    for (let depth = 0; depth < 6; depth++) {
      const icon = set.icons[cur];
      if (icon) {
        rotate += icon.rotate ?? 0;
        hFlip = hFlip !== !!icon.hFlip;
        vFlip = vFlip !== !!icon.vFlip;
        const width = props.width ?? icon.width ?? set.width ?? 16;
        const height = props.height ?? icon.height ?? set.height ?? 16;
        const left = props.left ?? icon.left ?? set.left ?? 0;
        const top = props.top ?? icon.top ?? set.top ?? 0;
        let body = icon.body;
        const transforms: string[] = [];
        if (left || top) transforms.push(`translate(${-left} ${-top})`);
        if (rotate % 4) transforms.unshift(`rotate(${(rotate % 4) * 90} ${width / 2} ${height / 2})`);
        if (hFlip) transforms.unshift(`translate(${width} 0) scale(-1 1)`);
        if (vFlip) transforms.unshift(`translate(0 ${height}) scale(1 -1)`);
        if (transforms.length) body = `<g transform="${transforms.join(' ')}">${body}</g>`;
        return { body, width, height };
      }
      const alias = set.aliases?.[cur];
      if (!alias) return undefined;
      rotate += alias.rotate ?? 0;
      hFlip = hFlip !== !!alias.hFlip;
      vFlip = vFlip !== !!alias.vFlip;
      props = { width: props.width ?? alias.width, height: props.height ?? alias.height, left: props.left ?? alias.left, top: props.top ?? alias.top };
      cur = alias.parent;
    }
    return undefined;
  }

  private buildIndex(): IndexEntry[] {
    if (this.index) return this.index;
    const out: IndexEntry[] = [];
    for (const spec of this.specs) {
      const set = this.load(spec.prefix)!;
      for (const [name, icon] of Object.entries(set.icons)) if (!icon.hidden) out.push({ set: spec, name, compact: name.replace(/-/g, '') });
      for (const [name, alias] of Object.entries(set.aliases ?? {})) {
        if (alias.hidden || set.icons[alias.parent]?.hidden) continue;
        out.push({ set: spec, name, compact: name.replace(/-/g, '') });
      }
    }
    return (this.index = out);
  }

  /**
   * Find icons by name. Ranking: exact name > the product with a vendor prefix ("lambda" → aws-lambda) >
   * prefix > whole word > substring > all words match; brand sets rank above generic ones on ties,
   * icon-only logo variants ("kafka-icon") above wordmarks. `query` may start with "prefix:" to search one set.
   */
  search(query: string, limit = 10): IconSearchResult[] {
    return this.searchScored(query, limit).map(({ name, set }) => ({ name, set }));
  }

  /** search() with each result's match strength (100 exact, 85 prefix, 60 substring, ≤50 word matches). */
  searchScored(query: string, limit = 10): Array<IconSearchResult & { match: number }> {
    let q = query.trim().toLowerCase();
    let only: string | undefined;
    const colon = q.indexOf(':');
    if (colon > 0) {
      only = q.slice(0, colon);
      q = q.slice(colon + 1);
    }
    q = q.replace(/[\s_/.]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    if (!q) return [];
    const variants: Array<{ v: string; w: number }> = [{ v: q, w: 0 }];
    for (const s of SYNONYMS[q] ?? []) if (s !== q) variants.push({ v: s, w: -4 });
    const scored: Array<{ e: IndexEntry; score: number; match: number }> = [];
    for (const e of this.buildIndex()) {
      if (only && e.set.prefix !== only) continue;
      let best = 0;
      for (const { v, w } of variants) {
        const s = scoreName(e.name, e.compact, v);
        if (s > 0 && s + w > best) best = s + w;
      }
      if (best <= 0) continue;
      let score = best + e.set.bonus - Math.min(8, e.name.length * 0.12);
      if (VARIANT_RE.test(e.name) && !q.includes(e.name.split('-').pop()!)) score -= 3;
      scored.push({ e, score, match: best });
    }
    scored.sort((a, b) => b.score - a.score || a.e.name.length - b.e.name.length || a.e.name.localeCompare(b.e.name));
    return scored
      .slice(0, Math.max(1, Math.min(limit, 100)))
      .map(({ e, match }) => ({ name: `${e.set.prefix}:${e.name}`, set: e.set.prefix, match }));
  }

  /** Close matches for an unknown icon name, for "did you mean" hints. */
  suggest(unknown: string, limit = 3): string[] {
    const i = unknown.indexOf(':');
    const prefix = i > 0 ? unknown.slice(0, i) : undefined;
    const bare = i > 0 ? unknown.slice(i + 1) : unknown;
    const out: string[] = [];
    const add = (rs: Array<IconSearchResult & { match?: number }>, min = 60) => {
      for (const r of rs) if ((r.match ?? 100) >= min && !out.includes(r.name) && out.length < limit) out.push(r.name);
    };
    if (prefix && this.prefixes.includes(prefix)) add(this.searchScored(`${prefix}:${bare}`, limit));
    add(this.searchScored(bare, limit));
    const parts = bare.split(/[-_]/).filter(Boolean);
    // Fall back to shorter prefixes ("aws-api-gw" → "aws-api"), then single words ("gcp-bigquery" → "bigquery").
    for (let n = parts.length - 1; !out.length && n >= 2; n--) add(this.searchScored(parts.slice(0, n).join('-'), limit), 80);
    const words = parts.filter((w) => w.length > 3 && !VENDORS.includes(w));
    for (const w of words) if (!out.length) add(this.searchScored(w, limit), 75);
    // Typos ("databse"): closest names by edit distance.
    if (out.length < limit && bare.length >= 4) {
      const max = bare.length >= 8 ? 2 : 1;
      const close = this.buildIndex()
        .filter((e) => !prefix || !this.prefixes.includes(prefix) || e.set.prefix === prefix)
        .map((e) => ({ e, d: editDistance(bare, e.name, max) }))
        .filter((x) => x.d <= max)
        .sort((a, b) => a.d - b.d || b.e.set.bonus - a.e.set.bonus);
      add(close.map(({ e }) => ({ name: `${e.set.prefix}:${e.name}`, set: e.set.prefix })));
    }
    return out;
  }
}

/** Levenshtein distance, giving up (returning max + 1) once it exceeds `max`. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

function scoreName(n: string, nc: string, v: string): number {
  if (n === v + '-icon') return 102;
  if (n === v) return 100;
  const vc = v.replace(/-/g, '');
  for (const p of VENDORS) {
    // "lambda" means AWS Lambda in a diagram far more often than the Greek letter.
    if (n === `${p}-${v}` || n === `${p}-${v}-icon`) return 101;
    if (nc === p.replace(/-/g, '') + vc) return 99;
  }
  if (nc === vc) return 92;
  if (n.startsWith(v + '-')) return 85;
  if (n.startsWith(v)) return 80;
  if (n.endsWith('-' + v) || n.includes('-' + v + '-')) return 75;
  if (vc.length >= 4 && nc.includes(vc)) return 60;
  const tokens = v.split('-').filter(Boolean);
  if (tokens.length > 1) {
    const hits = tokens.filter((t) => nc.includes(t)).length;
    if (hits === tokens.length) return 50;
    if (hits / tokens.length >= 0.5) return 25 * (hits / tokens.length);
  }
  return 0;
}

let shared: IconRegistry | undefined;
/** The process-wide registry with the default sets (loaded lazily on first use). */
export function defaultIcons(): IconRegistry {
  return (shared ??= new IconRegistry());
}
