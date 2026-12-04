/**
 * Where the vendors' official icon sets come from on this machine.
 *
 * Azure's and the Kubernetes icons may be redistributed, so the published package ships them (dist/icons). AWS's and
 * Google's terms allow using their icons in diagrams but grant no right to redistribute them, so they are never in
 * the npm package: the first time a diagram uses one, they're downloaded from the vendor's own pinned zip (its
 * SHA-256 checked), converted with the same code that builds @diagrammar/icons, and cached in
 * ~/.cache/diagrammar/icons/<set>-<version>.json. Only the names, titles and keywords (no artwork) are shipped, so
 * search, "did you mean" and placeholders work before the download.
 *
 * A set is looked for, in order, in
 *   1. $DIAGRAMMAR_ICONS_DIR: <prefix>.json or <prefix>-<version>.json (a copy of a cache or of packages/icons/sets);
 *      the vendor's zips there are used instead of downloading them (for machines without internet)
 *   2. the package's dist/icons (the bundled sets)
 *   3. the source checkout's packages/icons/sets (the monorepo: Azure and Kubernetes; AWS and Google Cloud only when
 *      built there with build:icons, since they aren't committed)
 *   4. the cache: $DIAGRAMMAR_ICON_CACHE, else $XDG_CACHE_HOME/diagrammar/icons, else ~/.cache/diagrammar/icons
 *      (in the monorepo, `pnpm icons:fetch` fills it the same way a first-use download does)
 * $DIAGRAMMAR_ICONS_DOWNLOAD=0 turns off downloading on first use (`diagrammar icons install` still downloads).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { OFFICIAL_ICON_SETS, type OfficialIconSet, type OfficialIconSetMeta } from '@diagrammar/icons';
import { DiagrammarError } from './errors.js';
import { env } from './names.js';
import { launchCommand, packageRoot, shellLine } from './paths.js';

export type OfficialSetSource = 'dir' | 'bundled' | 'checkout' | 'cache';

export interface OfficialSetLocation {
  source: OfficialSetSource;
  /** The set's Iconify JSON. */
  path: string;
}

/** A set's names without artwork: what the package ships for the sets it may not redistribute. */
export interface OfficialNameIndex {
  prefix: string;
  version: string;
  icons: string[];
  aliases: Record<string, string>;
}

export type OfficialSetState = 'ready' | 'missing' | 'downloading' | 'failed';

export interface OfficialSetStatus {
  prefix: string;
  name: string;
  version: string;
  state: OfficialSetState;
  /** Where the set is read from, when it's here. */
  location?: OfficialSetLocation;
  /** Shipped in the package, or downloaded from the vendor on first use. */
  downloadable: boolean;
  /** Size of the vendor's zips. */
  downloadBytes?: number;
  /** Where the download comes from (the vendor's page). */
  source: string;
  /** Why the last download failed. */
  error?: string;
}

export interface OfficialIconStoreOptions {
  /** The cache folder (default: iconCacheDir()). */
  cacheDir?: string;
  /** $DIAGRAMMAR_ICONS_DIR; null for none. */
  iconsDir?: string | null;
  /** The package's bundled sets (default <package>/dist/icons); null for none. */
  bundledDir?: string | null;
  /** Read the source checkout's packages/icons/sets (default: yes, unless $DIAGRAMMAR_ICONS_CHECKOUT=0). */
  checkout?: boolean;
  /** Download on first use (default: yes, unless $DIAGRAMMAR_ICONS_DOWNLOAD=0). */
  autoDownload?: boolean;
  fetch?: typeof fetch;
  /** The manifest (default: @diagrammar/icons'). */
  sets?: OfficialIconSet[];
  /** Pinned downloads (tests). */
  sources?: DownloadSources;
  /** Where to say that a conversion came out different from the build's (default: process.emitWarning). */
  warn?: (message: string) => void;
}

/** A pinned vendor download: URL, SHA-256 and size. */
export interface PinnedZip {
  url: string;
  sha256: string;
  bytes: number;
}

/** The downloads to use instead of @diagrammar/icons' pinned ones (tests). */
export interface DownloadSources {
  aws?: { zip: PinnedZip };
  gcp?: { core: PinnedZip; categories: PinnedZip };
}

export interface DownloadProgress {
  prefix: string;
  received: number;
  total: number;
}

type Listener = (prefix: string, state: OfficialSetState) => void;

/**
 * $DIAGRAMMAR_ICON_CACHE, else $XDG_CACHE_HOME/diagrammar/icons, else ~/.cache/diagrammar/icons (%LOCALAPPDATA% on Windows).
 * packages/icons/locate.js has the same rule for the repository's scripts and tests (a test checks they agree).
 */
export function iconCacheDir(): string {
  const own = env('ICON_CACHE');
  if (own) return resolve(own);
  const xdg = process.env.XDG_CACHE_HOME;
  if (xdg) return join(resolve(xdg), 'diagrammar', 'icons');
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) return join(process.env.LOCALAPPDATA, 'diagrammar', 'cache', 'icons');
  return join(homedir(), '.cache', 'diagrammar', 'icons');
}

const VENDOR: Record<string, string> = { aws: 'AWS', azure: 'Azure', gcp: 'Google Cloud', k8s: 'Kubernetes' };
const RETRY_MS = 60_000;

export const mb = (bytes: number) => `${bytes >= 10 * 1024 * 1024 ? Math.round(bytes / 1024 / 1024) : (bytes / 1024 / 1024).toFixed(1)} MB`;

export class OfficialIconStore {
  readonly cacheDir: string;
  readonly iconsDir?: string;
  readonly bundledDir?: string;
  autoDownload: boolean;
  private checkout: boolean;
  private sets: OfficialIconSet[];
  private fetchFn?: typeof fetch;
  private sources?: OfficialIconStoreOptions['sources'];
  private warn: (message: string) => void;
  private jobs = new Map<string, Promise<OfficialSetLocation>>();
  private failures = new Map<string, { at: number; error: string }>();
  private listeners = new Set<Listener>();
  private progressListeners = new Set<(p: DownloadProgress) => void>();
  private require = createRequire(import.meta.url);
  private checkoutDir?: string | null;

  constructor(opts: OfficialIconStoreOptions = {}) {
    this.cacheDir = opts.cacheDir ?? iconCacheDir();
    const dir = opts.iconsDir === undefined ? env('ICONS_DIR') : opts.iconsDir;
    this.iconsDir = dir ? resolve(dir.replace(/^~(?=$|[/\\])/, homedir())) : undefined;
    this.bundledDir = opts.bundledDir === undefined ? join(packageRoot(), 'dist', 'icons') : (opts.bundledDir ?? undefined);
    this.checkout = opts.checkout ?? env('ICONS_CHECKOUT') !== '0';
    this.autoDownload = opts.autoDownload ?? env('ICONS_DOWNLOAD') !== '0';
    this.sets = opts.sets ?? OFFICIAL_ICON_SETS;
    this.fetchFn = opts.fetch;
    this.sources = opts.sources;
    this.warn = opts.warn ?? ((m) => process.emitWarning(m));
  }

  get prefixes(): string[] {
    return this.sets.map((s) => s.prefix);
  }

  manifest(prefix: string): OfficialIconSet | undefined {
    return this.sets.find((s) => s.prefix === prefix);
  }

  /** Not shipped in the package: downloaded from the vendor on first use (AWS, Google Cloud). */
  downloadable(prefix: string): boolean {
    const m = this.manifest(prefix);
    return !!m && m.redistributable === false;
  }

  /** Called when a set arrives, starts downloading or fails. */
  onChange(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onProgress(fn: (p: DownloadProgress) => void): () => void {
    this.progressListeners.add(fn);
    return () => this.progressListeners.delete(fn);
  }

  private emit(prefix: string, state: OfficialSetState) {
    for (const fn of this.listeners) fn(prefix, state);
  }

  /** packages/icons/sets in a source checkout (resolved through the workspace link), or null. */
  private checkoutSets(): string | null {
    if (this.checkoutDir !== undefined) return this.checkoutDir;
    if (!this.checkout) return (this.checkoutDir = null);
    try {
      const dir = join(dirname(this.require.resolve('@diagrammar/icons/package.json')), 'sets');
      return (this.checkoutDir = existsSync(dir) ? dir : null);
    } catch {
      return (this.checkoutDir = null);
    }
  }

  /** The cache file of a set: <cache>/<prefix>-<version>.json. */
  cachePath(prefix: string): string {
    const m = this.manifest(prefix);
    return join(this.cacheDir, `${prefix}-${m?.version ?? 'unknown'}.json`);
  }

  /** Where a set's Iconify JSON is on this machine, if it is. */
  locate(prefix: string): OfficialSetLocation | undefined {
    const m = this.manifest(prefix);
    if (!m) return undefined;
    const files = (dir: string | null | undefined, ...names: string[]) => (dir ? names.map((n) => join(dir, n)).find((p) => isFile(p)) : undefined);
    let path: string | undefined;
    if ((path = files(this.iconsDir, `${prefix}.json`, `${prefix}-${m.version}.json`))) return { source: 'dir', path };
    if ((path = files(this.bundledDir, `${prefix}.json`))) return { source: 'bundled', path };
    if ((path = files(this.checkoutSets(), `${prefix}.json`))) return { source: 'checkout', path };
    if (isFile((path = this.cachePath(prefix)))) return { source: 'cache', path };
    return undefined;
  }

  /**
   * Reads a set's Iconify JSON from where locate() finds it. A downloaded set in the cache that doesn't read as the set
   * (cut short by a full disk, edited, another tool's file) is deleted, so its icons draw as placeholders and the next
   * use downloads it again: undefined then. A damaged file elsewhere (DIAGRAMMAR_ICONS_DIR, the package) is an error.
   */
  readSet(prefix: string): { location: OfficialSetLocation; data: OfficialSetJson } | undefined {
    const at = this.locate(prefix);
    if (!at) return undefined;
    let data: unknown;
    let problem: string | undefined;
    try {
      data = JSON.parse(readFileSync(at.path, 'utf8'));
      problem = setProblem(data, prefix);
    } catch (e) {
      problem = (e as Error).message;
    }
    if (!problem) return { location: at, data: data as OfficialSetJson };
    const name = this.manifest(prefix)?.name ?? prefix;
    if (at.source === 'cache') {
      rmSync(at.path, { force: true });
      this.warn(`${name}: the downloaded set ${at.path} was damaged (${problem}), so it was deleted; it's downloaded again on next use.`);
      return undefined;
    }
    throw new DiagrammarError(
      `${at.path} isn't a valid ${name} set (${problem})`,
      at.source === 'dir'
        ? `Replace it with a copy of ~/.cache/diagrammar/icons/${prefix}-*.json or the vendor's zip, or unset DIAGRAMMAR_ICONS_DIR`
        : `Reinstall Diagrammar (npm install -g diagrammar, or clear the npx cache with npx clear-npx-cache)`,
      500,
      'icon_set_damaged',
    );
  }

  /** Like locate(), but a damaged download in the cache doesn't count (it's deleted): for deciding to download. */
  verify(prefix: string): OfficialSetLocation | undefined {
    const at = this.locate(prefix);
    if (at?.source !== 'cache') return at;
    return this.readSet(prefix)?.location;
  }

  /** Per-icon titles, categories and keywords (no artwork, so shipped for every set). */
  readMeta(prefix: string): OfficialIconSetMeta | null {
    for (const dir of [this.bundledDir, this.checkoutSets(), this.iconsDir]) {
      const p = dir && join(dir, `${prefix}.meta.json`);
      if (p && isFile(p)) {
        try {
          return JSON.parse(readFileSync(p, 'utf8'));
        } catch {
          /* next */
        }
      }
    }
    return null;
  }

  /** The names of a set that isn't here (shipped as dist/icons/<prefix>.names.json). */
  readNames(prefix: string): OfficialNameIndex | null {
    for (const dir of [this.bundledDir, this.iconsDir]) {
      const p = dir && join(dir, `${prefix}.names.json`);
      if (p && isFile(p)) {
        try {
          return JSON.parse(readFileSync(p, 'utf8'));
        } catch {
          /* next */
        }
      }
    }
    return null;
  }

  state(prefix: string): OfficialSetState {
    if (this.jobs.has(prefix)) return 'downloading';
    if (this.locate(prefix)) return 'ready';
    return this.failures.has(prefix) ? 'failed' : 'missing';
  }

  status(): OfficialSetStatus[] {
    return this.sets.map((m) => ({
      prefix: m.prefix,
      name: m.name,
      version: m.version,
      state: this.state(m.prefix),
      ...(this.locate(m.prefix) ? { location: this.locate(m.prefix) } : {}),
      downloadable: this.downloadable(m.prefix),
      ...(m.downloadBytes ? { downloadBytes: m.downloadBytes } : {}),
      source: m.source,
      ...(this.failures.has(m.prefix) ? { error: this.failures.get(m.prefix)!.error } : {}),
    }));
  }

  /** Download now unless the set is here, a download is running, or the last one failed under a minute ago. */
  maybeDownload(prefix: string): void {
    if (!this.autoDownload || !this.downloadable(prefix) || this.jobs.has(prefix) || this.locate(prefix)) return;
    const failed = this.failures.get(prefix);
    if (failed && Date.now() - failed.at < RETRY_MS) return;
    this.ensure(prefix).catch(() => {});
  }

  /** The set's location, downloading it first if it isn't here (once at a time). `force` downloads again. */
  ensure(prefix: string, opts: { force?: boolean } = {}): Promise<OfficialSetLocation> {
    const here = !opts.force && this.verify(prefix);
    if (here) return Promise.resolve(here);
    const running = this.jobs.get(prefix);
    if (running) return running;
    const m = this.manifest(prefix);
    if (!m || !this.downloadable(prefix)) {
      return Promise.reject(new Error(m ? `${m.name} ship with Diagrammar; there's nothing to download` : `No official icon set "${prefix}"`));
    }
    const job = (async () => {
      const { downloadOfficialSet } = await import('./icon-download.js');
      const out = await downloadOfficialSet(prefix, {
        fetch: this.fetchFn,
        iconsDir: this.iconsDir,
        sources: this.sources,
        onProgress: (received, total) => {
          for (const fn of this.progressListeners) fn({ prefix, received, total });
        },
      });
      if (out.sha256 !== m.sha256) {
        // Same pinned download, different output: another SVGO version. The icons are the vendor's either way.
        this.warn(`${m.name}: the converted set differs from the one Diagrammar was built with (sha256 ${out.sha256.slice(0, 12)}…, expected ${m.sha256.slice(0, 12)}…).`);
      }
      mkdirSync(this.cacheDir, { recursive: true });
      const path = this.cachePath(prefix);
      // Written whole, then renamed into place: another process reading the cache sees the old file or the new one,
      // never half of one, and processes downloading at once each rename a complete copy.
      const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
      try {
        writeFileSync(tmp, out.json);
        renameSync(tmp, path);
      } catch (e) {
        rmSync(tmp, { force: true });
        // Windows can refuse to replace a file another process has open: that process just cached the same set.
        if (!isFile(path)) throw e;
      }
      return { source: 'cache' as const, path };
    })();
    this.jobs.set(prefix, job);
    this.failures.delete(prefix);
    this.emit(prefix, 'downloading');
    job.then(
      () => {
        this.jobs.delete(prefix);
        this.emit(prefix, 'ready');
      },
      (e: Error) => {
        this.jobs.delete(prefix);
        this.failures.set(prefix, { at: Date.now(), error: e.message });
        this.emit(prefix, 'failed');
      },
    );
    return job;
  }

  /** Waits up to `ms` for the sets to be here, starting their downloads. True when all are. */
  async waitFor(prefixes: string[], ms: number): Promise<boolean> {
    const todo = prefixes.filter((p) => this.downloadable(p) && !this.locate(p));
    if (!todo.length) return true;
    if (!this.autoDownload) return false;
    for (const p of todo) this.maybeDownload(p);
    const jobs = todo.map((p) => this.jobs.get(p)).filter(Boolean) as Promise<unknown>[];
    if (jobs.length < todo.length) return false; // one failed a moment ago
    let timer: NodeJS.Timeout | undefined;
    const timeout = Number.isFinite(ms) ? new Promise<false>((r) => (timer = setTimeout(() => r(false), ms))) : undefined;
    try {
      const done = Promise.allSettled(jobs).then(() => todo.every((p) => !!this.locate(p)));
      return await (timeout ? Promise.race([done, timeout]) : done);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * One line on a set that isn't here yet: it's downloading, or how to get it ("AWS icons are downloading (first
   * run, ~14 MB)…", or offline, `diagrammar icons install aws` / $DIAGRAMMAR_ICONS_DIR).
   */
  notice(prefix: string): string {
    const m = this.manifest(prefix);
    if (!m) return '';
    const vendor = VENDOR[prefix] ?? m.name;
    const size = m.downloadBytes ? `~${mb(m.downloadBytes)}` : '';
    const install = shellLine(launchCommand(), 'icons', 'install', prefix);
    const offline = `run "${install}" once you're online, or set DIAGRAMMAR_ICONS_DIR to a folder with ${prefix}.json or ${vendor}'s zip from ${m.source}`;
    switch (this.state(prefix)) {
      case 'ready':
        return '';
      case 'downloading':
        return `${vendor} icons are downloading (first run, ${size} from ${hostOf(m.source)})… they're drawn as placeholders until then.`;
      case 'failed':
        return `${vendor} icons couldn't be downloaded (${this.failures.get(prefix)!.error}); they're drawn as placeholders: ${offline}.`;
      default:
        return this.autoDownload
          ? `${vendor} icons aren't downloaded yet (first run, ${size} from ${hostOf(m.source)}); they're drawn as placeholders until then.`
          : `${vendor} icons aren't downloaded (DIAGRAMMAR_ICONS_DOWNLOAD=0), so they're drawn as placeholders: ${offline}.`;
    }
  }

  /** Delete cached sets (all, or one). Returns the files removed. */
  clear(prefix?: string): string[] {
    if (!existsSync(this.cacheDir)) return [];
    const removed: string[] = [];
    for (const f of readdirSync(this.cacheDir)) {
      const m = /^([a-z0-9]+)-.+\.json(\.\d+\.\d+\.tmp)?$/.exec(f);
      if (!m || !this.manifest(m[1]) || (prefix && m[1] !== prefix)) continue;
      rmSync(join(this.cacheDir, f), { force: true });
      removed.push(join(this.cacheDir, f));
    }
    return removed;
  }
}

/** A set's Iconify JSON, as the registry reads it. */
export interface OfficialSetJson {
  prefix: string;
  icons: Record<string, { body: string; width?: number; height?: number }>;
  [key: string]: unknown;
}

/** Why parsed JSON isn't an Iconify set of this prefix, or undefined when it is. */
function setProblem(data: unknown, prefix: string): string | undefined {
  if (!data || typeof data !== 'object') return 'not an object';
  const d = data as Partial<OfficialSetJson>;
  if (d.prefix !== prefix) return `its prefix is ${JSON.stringify(d.prefix)}`;
  if (!d.icons || typeof d.icons !== 'object' || !Object.keys(d.icons).length) return 'it has no icons';
  if ((d as { stub?: unknown }).stub) return 'it holds names only';
  return undefined;
}

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return url;
  }
}

let shared: OfficialIconStore | undefined;
/** The process-wide store (paths from the environment). */
export function defaultOfficialStore(): OfficialIconStore {
  return (shared ??= new OfficialIconStore());
}
