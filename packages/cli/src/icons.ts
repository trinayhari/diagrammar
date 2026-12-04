import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { placeholderIcon, placeholderName, type IconData, type IconResolver } from '@diagrammar/core';
import { OFFICIAL_ICON_SETS, type OfficialIconMeta, type OfficialIconSetMeta } from '@diagrammar/icons';
import { defaultOfficialStore, type OfficialIconStore, type OfficialSetState } from './official-icons.js';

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
  /** An official set that isn't on this machine yet: its names only (bodies empty), drawn as placeholders. */
  stub?: boolean;
  info?: { name?: string; total?: number; version?: string; license?: { title?: string; spdx?: string } };
  icons: Record<string, IconifyIcon>;
  aliases?: Record<string, IconifyAlias>;
  width?: number;
  height?: number;
  left?: number;
  top?: number;
}

export interface IconSetSpec {
  prefix: string;
  /** Package that holds the set in Iconify JSON format (official sets: found by the OfficialIconStore instead). */
  pkg: string;
  /** The set's file inside `pkg` (default `icons.json`). */
  file?: string;
  /** Per-icon titles, categories and keywords inside `pkg` (the official sets' `sets/<prefix>.meta.json`). */
  metaFile?: string;
  /** Display name ("AWS Architecture Icons"); read from the set when missing. */
  name?: string;
  /** Short name shown beside search results ("AWS"). */
  short?: string;
  /** What the set is good for, shown to agents. */
  description: string;
  /** Ranking bonus in search: sets listed first win ties. */
  bonus: number;
  /** One of the vendors' own architecture icon sets (@diagrammar/icons), read through the OfficialIconStore. */
  official?: boolean;
  version?: string;
  license?: string;
}

const SHORT: Record<string, string> = { aws: 'AWS', azure: 'Azure', gcp: 'Google Cloud', k8s: 'Kubernetes' };
const OFFICIAL_BONUS: Record<string, number> = { aws: 9, azure: 8.5, gcp: 8, k8s: 7.5 };

/**
 * The vendors' official architecture icons first (from @diagrammar/icons: AWS, Azure, Google Cloud, Kubernetes),
 * then Iconify sets for everything else:
 * - logos: full-color product logos (databases, languages, tools; also the older logos:aws-* look).
 * - lucide: clean generic icons (user, server, database, lock, globe...).
 * - simple-icons: 3,000+ monochrome brand logos.
 * - devicon: colored logos of languages, frameworks and developer tools.
 * - mdi: Material Design Icons, the biggest generic set, as a fallback.
 */
export const DEFAULT_ICON_SETS: IconSetSpec[] = [
  ...OFFICIAL_ICON_SETS.map((s) => ({
    prefix: s.prefix,
    pkg: '@diagrammar/icons',
    file: s.file,
    metaFile: s.meta,
    name: s.name,
    short: SHORT[s.prefix] ?? s.name,
    description: s.description,
    bonus: OFFICIAL_BONUS[s.prefix] ?? 7,
    official: true,
    version: s.version,
    license: s.spdx ?? s.license,
  })),
  { prefix: 'logos', pkg: '@iconify-json/logos', short: 'Logos', bonus: 6, description: 'Full-color logos: databases, languages, tools, SaaS (logos:postgresql, logos:redis, logos:kafka-icon, logos:github-icon); also older-style cloud logos (logos:aws-lambda)' },
  { prefix: 'lucide', pkg: '@iconify-json/lucide', short: 'Lucide', bonus: 4, description: 'Clean generic line icons: lucide:user, lucide:server, lucide:database, lucide:lock, lucide:globe' },
  { prefix: 'simple-icons', pkg: '@iconify-json/simple-icons', short: 'Simple Icons', bonus: 2, description: 'Monochrome brand logos (3,000+): simple-icons:stripe, simple-icons:vercel' },
  { prefix: 'devicon', pkg: '@iconify-json/devicon', short: 'Devicon', bonus: 1.5, description: 'Colored logos of languages, frameworks and developer tools: devicon:react, devicon:fastapi, devicon:nestjs' },
  { prefix: 'mdi', pkg: '@iconify-json/mdi', short: 'MDI', bonus: 0, description: 'Material Design Icons: the largest generic set (mdi:server-network, mdi:api)' },
];

export interface IconSearchResult {
  name: string;
  set: string;
  /** What the icon shows ("AWS Lambda"), for the official sets. */
  title?: string;
}

export interface IconSetInfo {
  prefix: string;
  name: string;
  total: number;
  license: string;
  description: string;
  /** The vendor release an official set was built from. */
  version?: string;
  official?: boolean;
  /**
   * Official sets: `ready` when on this machine; AWS and Google Cloud are downloaded from the vendor on first use, so
   * until then `missing` (or `downloading`, `failed`), and their icons draw as placeholders.
   */
  status?: OfficialSetState;
}

const VENDORS = ['aws', 'amazon', 'google-cloud', 'google', 'gcp', 'azure', 'microsoft-azure', 'microsoft', 'apache', 'hashicorp'];
/** Words that point a query at one official set ("aws lambda", "k8s service"). */
const CONTEXT: Array<[string, string]> = [
  ['google-cloud', 'gcp'],
  ['amazon', 'aws'],
  ['aws', 'aws'],
  ['microsoft-azure', 'azure'],
  ['microsoft', 'azure'],
  ['azure', 'azure'],
  ['gcp', 'gcp'],
  ['google', 'gcp'],
  ['kubernetes', 'k8s'],
  ['k8s', 'k8s'],
  ['kube', 'k8s'],
];
/** Kubernetes icon names that mean something else outside Kubernetes: they need a Kubernetes query to win. */
const K8S_GENERIC = new Set(['user', 'users', 'group', 'groups', 'role', 'roles', 'secret', 'secrets', 'job', 'jobs', 'vol', 'volume', 'service', 'services', 'node', 'nodes', 'worker', 'endpoint', 'endpoints', 'ca', 'api', 'proxy', 'scheduler', 'limits', 'quota', 'autoscaler', 'master', 'certificate-authority']);
const SYNONYMS: Record<string, string[]> = {
  postgres: ['postgresql'],
  pg: ['postgresql'],
  k8s: ['kubernetes'],
  kube: ['kubernetes'],
  mongo: ['mongodb'],
  db: ['database'],
  gcp: ['google-cloud'],
  js: ['javascript'],
  ts: ['typescript'],
  py: ['python'],
  gh: ['github'],
  es: ['elasticsearch'],
  lb: ['load-balancer', 'elb'],
  'load-balancer': ['elb', 'network'],
  cdn: ['cloudfront', 'globe'],
  person: ['user'],
  dns: ['route53'],
  'object-storage': ['s3'],
  'blob-storage': ['storage-account'],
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
const VARIANT_RE = /-(outline|off|wordmark|dark|light|mono|\d{4}|alt|box|circle|square|plain|line|original|labeled)(-|$)/;

interface IndexEntry {
  set: IconSetSpec;
  /** The matched name: an icon or an alias. */
  name: string;
  compact: string;
  /** The name results show: the icon an official alias points to (aws:apigateway → aws:api-gateway). */
  show: string;
  title?: string;
  titleKey?: string;
  keywords?: string[];
  /** The set's bonus, adjusted for this icon (generic glyphs and brand-name clashes get less). */
  bonus: number;
}

export interface IconRegistryOptions {
  /** Where the official sets come from (default: the process-wide store, paths from the environment). */
  official?: OfficialIconStore;
}

export class IconRegistry {
  private specs: IconSetSpec[];
  private sets = new Map<string, IconifyJSON>();
  private metas = new Map<string, OfficialIconSetMeta | null>();
  private resolved = new Map<string, IconData | null>();
  private index?: IndexEntry[];
  private require = createRequire(import.meta.url);
  readonly official: OfficialIconStore;

  constructor(sets: IconSetSpec[] = DEFAULT_ICON_SETS, opts: IconRegistryOptions = {}) {
    this.specs = sets;
    this.official = opts.official ?? defaultOfficialStore();
    // A set that arrives (or fails) changes what its names resolve to: placeholders become icons, notices change.
    this.official.onChange((prefix) => this.forget(prefix));
  }

  /** Drop what's cached about a set (it was just downloaded, or its download failed). */
  private forget(prefix: string) {
    const set = this.sets.get(prefix);
    if (set?.stub) this.sets.delete(prefix);
    this.resolved.clear();
    this.index = undefined;
    this.generic = undefined;
  }

  /** Official sets that aren't on this machine and are downloaded on first use (AWS, Google Cloud), by prefix. */
  pendingSets(): string[] {
    return this.specs.filter((s) => s.official && this.official.downloadable(s.prefix) && !this.official.locate(s.prefix)).map((s) => s.prefix);
  }

  /**
   * Wait up to `ms` for official sets to be here, downloading them (`Infinity`: until done). True when all are; their
   * icons then resolve to the real ones.
   */
  async ensureSets(prefixes: string[], ms = Infinity): Promise<boolean> {
    const ok = await this.official.waitFor(prefixes, ms);
    for (const p of prefixes) if (this.sets.get(p)?.stub && this.official.locate(p)) this.forget(p);
    return ok;
  }

  /** One line about a set that isn't here yet (downloading, or how to install it). */
  notice(prefix: string): string {
    return this.official.notice(prefix);
  }

  get prefixes(): string[] {
    return this.specs.map((s) => s.prefix);
  }

  private infoOf(spec: IconSetSpec): { name?: string; total?: number; version?: string; license?: { title?: string; spdx?: string } } {
    if (!spec.file || spec.file === 'icons.json') {
      try {
        return JSON.parse(readFileSync(this.require.resolve(`${spec.pkg}/info.json`), 'utf8'));
      } catch {
        /* fall through */
      }
    }
    return this.load(spec.prefix)?.info ?? {};
  }

  /**
   * Reads a set the first time one of its icons is asked for (each set is its own file). An official set that isn't
   * on this machine yet (AWS and Google Cloud before their first download) loads as a stub of its names.
   */
  private load(prefix: string): IconifyJSON | undefined {
    const cached = this.sets.get(prefix);
    if (cached && !(cached.stub && this.official.locate(prefix))) return cached;
    const spec = this.specs.find((s) => s.prefix === prefix);
    if (!spec) return undefined;
    let data: IconifyJSON | undefined;
    if (spec.official) {
      // A damaged download is deleted by readSet (undefined): its names draw as placeholders and it's downloaded again.
      data = (this.official.readSet(prefix)?.data as IconifyJSON | undefined) ?? this.stubOf(prefix);
      if (!data) return undefined;
    } else data = JSON.parse(readFileSync(this.require.resolve(`${spec.pkg}/${spec.file ?? 'icons.json'}`), 'utf8')) as IconifyJSON;
    if (cached?.stub && !data.stub) this.forget(prefix);
    this.sets.set(prefix, data);
    return data;
  }

  /** The names of an official set that isn't here, as a set whose icons are all placeholders. */
  private stubOf(prefix: string): IconifyJSON | undefined {
    const names = this.official.readNames(prefix);
    const m = this.official.manifest(prefix);
    if (!names || !m) return undefined;
    return {
      prefix,
      stub: true,
      info: { name: m.name, total: names.icons.length, version: m.version, license: { title: m.license } },
      icons: Object.fromEntries(names.icons.map((n) => [n, { body: '', width: 48, height: 48 }])),
      aliases: Object.fromEntries(Object.entries(names.aliases).map(([a, parent]) => [a, { parent }])),
    };
  }

  private metaOf(spec: IconSetSpec): OfficialIconSetMeta | null {
    if (!spec.metaFile) return null;
    if (!this.metas.has(spec.prefix)) {
      if (spec.official) this.metas.set(spec.prefix, this.official.readMeta(spec.prefix));
      else
        try {
          this.metas.set(spec.prefix, JSON.parse(readFileSync(this.require.resolve(`${spec.pkg}/${spec.metaFile}`), 'utf8')));
        } catch {
          this.metas.set(spec.prefix, null);
        }
    }
    return this.metas.get(spec.prefix) ?? null;
  }

  /** Title, category and keywords of an official icon ("aws:lambda" → AWS Lambda, Compute). */
  describeIcon(fullName: string): OfficialIconMeta | undefined {
    const i = fullName.indexOf(':');
    if (i <= 0) return undefined;
    const spec = this.specs.find((s) => s.prefix === fullName.slice(0, i));
    const meta = spec && this.metaOf(spec);
    const set = spec && this.load(spec.prefix);
    if (!meta || !set) return undefined;
    let name = fullName.slice(i + 1);
    for (let d = 0; d < 6 && !meta.icons[name] && set.aliases?.[name]; d++) name = set.aliases[name].parent;
    return meta.icons[name];
  }

  listSets(): IconSetInfo[] {
    return this.specs.map((s) => {
      const info = this.infoOf(s);
      return {
        prefix: s.prefix,
        name: s.name ?? info.name ?? s.prefix,
        total: info.total ?? Object.keys(this.load(s.prefix)?.icons ?? {}).length,
        license: s.license ?? info.license?.spdx ?? info.license?.title ?? 'unknown',
        description: s.description,
        ...(s.version || info.version ? { version: s.version ?? info.version } : {}),
        ...(s.official ? { official: true, status: this.official.state(s.prefix) } : {}),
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
    if (i > 0) result = this.legacy(key.slice(0, i), key.slice(i + 1)) ?? this.resolveIn(key.slice(0, i), key.slice(i + 1));
    else for (const p of this.prefixes) if ((result = this.resolveIn(p, key))) break;
    this.resolved.set(key, result ?? null);
    return result;
  }

  /** An IconResolver for core's renderer. */
  get resolver(): IconResolver {
    return (name) => this.resolve(name);
  }

  /** The official set a placeholder stands in for (`aws` for aws:lambda's placeholder), else undefined. */
  placeholderSet(icon: IconData | undefined | null): string | undefined {
    const name = placeholderName(icon);
    return name ? name.slice(0, name.indexOf(':')) : undefined;
  }

  /**
   * The older `logos:aws-*` logos draw as the official AWS icons (logos:aws-lambda → aws:lambda), so existing
   * diagrams get the current look; names AWS's set doesn't have stay Iconify's.
   */
  private legacy(prefix: string, name: string): IconData | undefined {
    if (prefix !== 'logos' || !name.startsWith('aws-') || !this.prefixes.includes('aws')) return undefined;
    // Until AWS's icons are downloaded, the logos set's own (older) AWS logos draw instead of placeholders.
    if (this.load('aws')?.stub) return undefined;
    return this.resolveIn('aws', name.slice(4));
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
      if (icon && set.stub) return placeholderIcon(`${prefix}:${name}`, this.official.notice(prefix));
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

  private generic?: Set<string>;
  /** Names in the generic sets (lucide): words such as "monitor" or "server" that aren't products. */
  private genericWords(): Set<string> {
    if (this.generic) return this.generic;
    const set = this.specs.some((s) => s.prefix === 'lucide') ? this.load('lucide')! : undefined;
    return (this.generic = new Set(set ? [...Object.keys(set.icons), ...Object.keys(set.aliases ?? {})] : []));
  }

  private buildIndex(): IndexEntry[] {
    if (this.index) return this.index;
    // Names the brand sets already use for a product ("redis", "postgresql", "firebase"): an official alias with the
    // same name (Azure Cache for Redis, Firebase drawn with Google's category icon) shouldn't outrank that logo.
    const brands = new Set<string>();
    for (const spec of this.specs) {
      if (!['logos', 'simple-icons', 'devicon'].includes(spec.prefix)) continue;
      const set = this.load(spec.prefix);
      if (!set) continue;
      for (const n of [...Object.keys(set.icons), ...Object.keys(set.aliases ?? {})]) brands.add(n.replace(/-icon$/, ''));
    }
    const generics = this.genericWords();
    const out: IndexEntry[] = [];
    for (const spec of this.specs) {
      const set = this.load(spec.prefix);
      if (!set) continue;
      const meta = this.metaOf(spec);
      const entry = (name: string, show: string, m?: OfficialIconMeta): IndexEntry => {
        let bonus = spec.bonus;
        if (spec.official) {
          // Glyphs for everyday things (AWS's "User", Azure's "Search", Kubernetes' "Group") rank below the generic
          // sets unless the query names the vendor; "lambda" is AWS Lambda far more often than the Greek letter.
          const generic =
            (m?.category === 'General' && (spec.prefix === 'aws' || spec.prefix === 'azure')) ||
            (spec.prefix === 'azure' && m?.category === 'Menu') ||
            (spec.prefix === 'k8s' && (K8S_GENERIC.has(name) || K8S_GENERIC.has(show))) ||
            ([name, show].some((x) => generics.has(x)) && show !== 'lambda');
          if (generic) bonus = -4;
          // (Only aliases: an icon's own name, such as aws:dynamodb, is the vendor's name for its own service.)
          else if (name !== show && (brands.has(name) || SYNONYMS[name]?.some((x) => brands.has(x)))) bonus = 0;
          else if (m?.kind === 'product') bonus -= 4;
          if (m?.dark) bonus -= 3;
        }
        return {
          set: spec,
          name,
          compact: name.replace(/-/g, ''),
          show,
          ...(m ? { title: m.title, titleKey: kebab(m.title), keywords: m.keywords } : {}),
          bonus,
        };
      };
      // logos:aws-* draw as the official AWS icons (see legacy()): search shows those, not the same icon twice.
      const redirected = (name: string) => spec.prefix === 'logos' && name.startsWith('aws-') && !!this.resolveIn('aws', name.slice(4));
      for (const [name, icon] of Object.entries(set.icons)) if (!icon.hidden && !redirected(name)) out.push(entry(name, name, meta?.icons[name]));
      for (const [name, alias] of Object.entries(set.aliases ?? {})) {
        if (alias.hidden || set.icons[alias.parent]?.hidden || redirected(name)) continue;
        if (!meta) {
          out.push(entry(name, name));
          continue;
        }
        // Official aliases show as the icon (or Google Cloud product) they stand for.
        let show = name;
        for (let d = 0; d < 6 && !set.icons[show] && !meta.icons[show] && set.aliases?.[show]; d++) show = set.aliases[show].parent;
        out.push(entry(name, show, meta.icons[show]));
      }
    }
    return (this.index = out);
  }

  /**
   * Find icons by name. Ranking: exact name > the product with a vendor prefix ("lambda" → aws-lambda) >
   * prefix > whole word > substring > all words match; the official cloud sets rank above brand logos, brand sets
   * above generic ones on ties, icon-only logo variants ("kafka-icon") above wordmarks. A vendor word in the query
   * ("aws lambda", "k8s service") prefers that vendor's set. `query` may start with "prefix:" to search one set.
   */
  search(query: string, limit = 10): IconSearchResult[] {
    return this.searchScored(query, limit).map(({ name, set, title }) => ({ name, set, ...(title ? { title } : {}) }));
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
    q = kebab(q);
    if (!q) return [];
    const variants: Array<{ v: string; w: number; synonym?: boolean }> = [{ v: q, w: 0 }];
    let context: string | undefined;
    for (const [word, prefix] of CONTEXT) {
      if (q.startsWith(word + '-') && q.length > word.length + 1 && this.prefixes.includes(prefix)) {
        context = prefix;
        variants.push({ v: q.slice(word.length + 1).replace(/^cloud-(?=.)/, prefix === 'gcp' ? '' : 'cloud-'), w: 0 });
        if (prefix === 'gcp') variants.push({ v: q.slice(word.length + 1), w: 0 });
        break;
      }
    }
    for (const { v } of [...variants]) for (const s of SYNONYMS[v] ?? []) if (s !== v) variants.push({ v: s, w: -4, synonym: true });
    const scored: Array<{ e: IndexEntry; score: number; match: number }> = [];
    for (const e of this.buildIndex()) {
      if (only && e.set.prefix !== only) continue;
      let best = 0;
      for (const { v, w: w0, synonym } of variants) {
        // Synonyms stand for generic concepts ("browser" → globe): they don't pull in an official icon of that name.
        const w = synonym && e.set.official && e.bonus > 0 && this.genericWords().has(v) ? w0 - e.bonus : w0;
        let s = scoreName(e.name, e.compact, v);
        // A synonym names a concept ("internet" → cloud), not a product: another vendor's "<vendor>-cloud" logo
        // (logos:google-cloud) isn't what it means.
        // Nor does a generic word ("cloud"): it's lucide:cloud, not logos:google-cloud.
        if ((synonym || (v !== 'lambda' && this.genericWords().has(v))) && (s === 101 || s === 99) && e.name !== v) s = 75;
        if (e.titleKey && e.titleKey === v) s = Math.max(s, 96);
        // "aws cloud", "aws region": the vendor's boundary (group) icon of that name.
        if (e.set.official && e.name === `group-${v}`) s = Math.max(s, context ? 92 : 80);
        // With a vendor named ("aws postgres"), its icons' keywords (RDS: postgres) count almost as names.
        if (e.keywords?.includes(v)) s = Math.max(s, context && e.set.prefix === context ? 80 : 62);
        if (s > 0 && s + w > best) best = s + w;
      }
      if (best <= 0) continue;
      let score = best + e.bonus - Math.min(8, e.show.length * 0.12);
      // The query is exactly an official icon's name ("cloud functions" → gcp:cloud-functions): it beats a brand
      // logo that only matches with a vendor prefix (logos:google-cloud-functions).
      if (best >= 100 && e.set.official && e.bonus > 0 && (!context || e.set.prefix === context)) score += 3;
      // A vendor word asks for that vendor's icon: its set first, then logos, then the other vendors' sets.
      if (context) score += e.set.prefix === context ? 12 : e.set.official ? -12 : -8;
      if (VARIANT_RE.test(e.name) && !q.includes(e.name.split('-').pop()!)) score -= 3;
      scored.push({ e, score, match: best });
    }
    scored.sort((a, b) => b.score - a.score || a.e.show.length - b.e.show.length || a.e.show.localeCompare(b.e.show));
    const seen = new Set<string>();
    const out: Array<IconSearchResult & { match: number }> = [];
    const max = Math.max(1, Math.min(limit, 100));
    for (const { e, match } of scored) {
      const name = `${e.set.prefix}:${e.show}`;
      if (seen.has(name)) continue;
      seen.add(name);
      out.push({ name, set: e.set.prefix, ...(e.title ? { title: e.title } : {}), match });
      if (out.length >= max) break;
    }
    return out;
  }

  /** "AWS" for aws, "Logos" for logos: the short name search results show. */
  setLabel(prefix: string): string {
    const s = this.specs.find((x) => x.prefix === prefix);
    return s?.short ?? s?.name ?? prefix;
  }

  /** Close matches for an unknown icon name, for "did you mean" hints, across every set. */
  suggest(unknown: string, limit = 3): string[] {
    const i = unknown.indexOf(':');
    let prefix = i > 0 ? unknown.slice(0, i) : undefined;
    let bare = i > 0 ? unknown.slice(i + 1) : unknown;
    // logos:aws-* names draw AWS's own icons: look for the AWS one ("logos:aws-dynamo" → aws:dynamodb).
    if (prefix === 'logos' && bare.startsWith('aws-') && this.prefixes.includes('aws')) {
      prefix = 'aws';
      bare = bare.slice(4);
    }
    const out: string[] = [];
    const add = (rs: Array<IconSearchResult & { match?: number }>, min = 60) => {
      for (const r of rs) if ((r.match ?? 100) >= min && !out.includes(r.name) && out.length < limit) out.push(r.name);
    };
    const known = !!prefix && this.prefixes.includes(prefix);
    const typos = (only?: string) => {
      if (bare.length < 4) return;
      const max = bare.length >= 8 ? 2 : 1;
      const close = this.buildIndex()
        .filter((e) => !only || e.set.prefix === only)
        .map((e) => ({ e, d: editDistance(bare, e.name, max) }))
        .filter((x) => x.d <= max)
        .sort((a, b) => a.d - b.d || b.e.bonus - a.e.bonus);
      add(close.map(({ e }) => ({ name: `${e.set.prefix}:${e.show}`, set: e.set.prefix })));
    };
    // The named set first ("logos:aws-lambdaa" → logos:aws-lambda), then every set ("aws:bigquery" → gcp:bigquery).
    if (known) {
      const own = this.searchScored(`${prefix}:${bare}`, limit);
      add(own, 80);
      typos(prefix);
      add(own);
    }
    add(this.searchScored(bare, limit));
    const parts = bare.split(/[-_]/).filter(Boolean);
    // Fall back to shorter prefixes ("aws-api-gw" → "aws-api"), then single words ("gcp-bigquery" → "bigquery").
    for (let n = parts.length - 1; !out.length && n >= 2; n--) add(this.searchScored(parts.slice(0, n).join('-'), limit), 80);
    const words = parts.filter((w) => w.length > 3 && !VENDORS.includes(w));
    for (const w of words) if (!out.length) add(this.searchScored(w, limit), 75);
    // Typos ("databse"): closest names by edit distance.
    if (out.length < limit) typos();
    return out;
  }
}

function kebab(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s_/.&+]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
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
  if (nc.endsWith(vc) || nc.endsWith(vc + 'icon')) {
    for (const p of VENDORS) {
      // "lambda" means AWS Lambda in a diagram far more often than the Greek letter.
      if (n === `${p}-${v}` || n === `${p}-${v}-icon`) return 101;
      if (nc === p.replace(/-/g, '') + vc) return 99;
    }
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
/** The process-wide registry with the default sets (each loaded lazily on first use). */
export function defaultIcons(): IconRegistry {
  return (shared ??= new IconRegistry());
}
