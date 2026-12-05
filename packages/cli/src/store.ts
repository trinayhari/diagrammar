import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, renameSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { parse, type Diagram } from '@diagrammar/core';
import { watch, type FSWatcher } from 'chokidar';
import { ConflictError, ExistsError, InvalidNameError, NotFoundError } from './errors.js';
import { DATA_DIR, EXT, LEGACY_DATA_DIR, SOURCE_EXTS, isSourceFile, stripSourceExt } from './names.js';

export type Author = 'user' | 'agent' | 'external';
export const AUTHORS: Author[] = ['user', 'agent', 'external'];

export interface DiagramSummary {
  name: string;
  title: string | null;
  updatedAt: string;
  nodeCount: number;
}

export interface DiagramFile {
  name: string;
  source: string;
  version: string;
  updatedAt: string;
  /** Who made the latest recorded change, from history (absent when there's no history). */
  lastAuthor?: Author;
}

export interface WriteResult {
  name: string;
  version: string;
  updatedAt: string;
  /** False when the source was identical to what's stored (nothing written). */
  changed: boolean;
}

export interface HistoryEntry {
  id: string;
  at: string;
  author: Author;
  summary: string;
}

export interface ChangeEvent {
  name: string;
  version: string;
  author: Author;
}

export interface StoreEvents {
  change: [ChangeEvent];
  delete: [{ name: string }];
  rename: [{ from: string; to: string }];
}

export interface StoreOptions {
  /** A non-agent author's saves within this window update one snapshot instead of adding more (default 30 s). */
  coalesceMs?: number;
  /** Snapshots kept per diagram (default 200). */
  historyLimit?: number;
}

const NAME_RE = /^[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*)*$/i;

/** Short content hash used as the optimistic-concurrency version. */
export function contentVersion(source: string): string {
  return createHash('sha256').update(source).digest('hex').slice(0, 12);
}

/** Normalize and validate a diagram name; accepts a trailing ".dg" (or the legacy ".fd") and a leading "./". Throws InvalidNameError. */
export function normalizeName(input: string): string {
  if (typeof input !== 'string') throw new InvalidNameError(String(input));
  let name = input.trim().replace(/\\/g, '/');
  if (name.startsWith('./')) name = name.slice(2);
  name = stripSourceExt(name);
  if (!name) throw new InvalidNameError(input, 'it is empty');
  if (name.split('/').includes('..')) throw new InvalidNameError(input, '".." is not allowed');
  if (name.length > 200) throw new InvalidNameError(input, 'it is longer than 200 characters');
  if (!NAME_RE.test(name)) throw new InvalidNameError(input);
  return name;
}

export function isValidName(input: string): boolean {
  try {
    normalizeName(input);
    return true;
  } catch {
    return false;
  }
}

const STAMP_RE = /^(\d{8}T\d{9}Z)-(user|agent|external)$/;

function stampOf(ms: number) {
  return new Date(ms).toISOString().replace(/[-:.]/g, '');
}
function parseStamp(stamp: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z$/.exec(stamp)!;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]);
}

interface Snapshot {
  id: string;
  ms: number;
  author: Author;
  file: string;
}

/**
 * A workspace folder of `.dg` files (legacy `.fd` files are read and saved in place too). Writes are serialized within the process and checked against
 * `baseVersion`; every write records a history snapshot; changes made by other processes are picked
 * up by a watcher (see `watch()`) and emitted as events with author "external".
 */
export class DiagramStore extends EventEmitter<StoreEvents> {
  readonly dir: string;
  readonly historyDir: string;
  private coalesceMs: number;
  private historyLimit: number;
  private queue: Promise<unknown> = Promise.resolve();
  /** Last version we wrote or saw for each diagram, so the watcher can ignore our own writes. */
  private known = new Map<string, string>();
  private selfDeleted = new Set<string>();
  private watcher?: FSWatcher;
  private summaryCache = new Map<string, { key: string; title: string | null; nodeCount: number }>();

  constructor(dir: string, opts: StoreOptions = {}) {
    super();
    // Every open editor tab (SSE client) adds a listener per event.
    this.setMaxListeners(0);
    this.dir = resolve(dir);
    migrateDataDir(this.dir);
    this.historyDir = join(this.dir, DATA_DIR, 'history');
    this.coalesceMs = opts.coalesceMs ?? 30_000;
    this.historyLimit = opts.historyLimit ?? 200;
  }

  /** Absolute path of a diagram's file: its `.dg` file, else an existing legacy `.fd` one, else where a new `.dg` goes. */
  pathOf(name: string): string {
    const base = join(this.dir, ...normalizeName(name).split('/'));
    for (const ext of SOURCE_EXTS) if (existsSync(base + ext)) return base + ext;
    return base + EXT;
  }

  private lock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  async list(): Promise<DiagramSummary[]> {
    const files = await this.walk(this.dir);
    const out: DiagramSummary[] = [];
    const seen = new Set<string>();
    for (const file of files) {
      const name = this.nameOfFile(file);
      // A legacy "x.fd" next to "x.dg" is shadowed by it (pathOf reads the .dg).
      if (!isValidName(name) || seen.has(name) || file !== this.pathOf(name)) continue;
      seen.add(name);
      try {
        const st = await stat(file);
        const key = `${st.mtimeMs}:${st.size}`;
        let cached = this.summaryCache.get(name);
        if (!cached || cached.key !== key) {
          const { diagram } = parse(await readFile(file, 'utf8'));
          cached = { key, title: diagram.title ?? null, nodeCount: diagram.nodes.length };
          this.summaryCache.set(name, cached);
        }
        out.push({ name, title: cached.title, updatedAt: st.mtime.toISOString(), nodeCount: cached.nodeCount });
      } catch {
        // deleted while listing
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  private async walk(dir: string): Promise<string[]> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return [];
    }
    const out: string[] = [];
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) out.push(...(await this.walk(p)));
      else if (e.isFile() && isSourceFile(e.name)) out.push(p);
    }
    return out;
  }

  async exists(name: string): Promise<boolean> {
    return existsSync(this.pathOf(name));
  }

  async read(name: string): Promise<DiagramFile> {
    name = normalizeName(name);
    const file = this.pathOf(name);
    let source: string;
    let mtime: Date;
    try {
      [source, mtime] = await Promise.all([readFile(file, 'utf8'), stat(file).then((s) => s.mtime)]);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new NotFoundError(`Diagram "${name}"`);
      throw e;
    }
    const version = contentVersion(source);
    if (!this.known.has(name)) this.known.set(name, version);
    const snaps = await this.snapshots(name);
    const last = snaps[snaps.length - 1];
    return { name, source, version, updatedAt: mtime.toISOString(), ...(last ? { lastAuthor: last.author } : {}) };
  }

  private async readOrNull(name: string): Promise<string | null> {
    try {
      return await readFile(this.pathOf(name), 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }

  /**
   * Write a diagram (creating it when missing). With `baseVersion`, throws ConflictError when the
   * stored source has changed since that version.
   */
  async write(name: string, source: string, opts: { baseVersion?: string; author?: Author } = {}): Promise<WriteResult> {
    name = normalizeName(name);
    return this.lock(() => this.writeUnlocked(name, source, opts));
  }

  private async writeUnlocked(name: string, source: string, opts: { baseVersion?: string; author?: Author }): Promise<WriteResult> {
    const author = opts.author ?? 'user';
    const file = this.pathOf(name);
    const current = await this.readOrNull(name);
    const curVersion = current === null ? null : contentVersion(current);
    const version = contentVersion(source);
    if (current === source) {
      // Identical to what's stored: nothing to do, and no conflict whatever baseVersion says.
      const st = await stat(file);
      return { name, version, updatedAt: st.mtime.toISOString(), changed: false };
    }
    if (opts.baseVersion && current !== null && opts.baseVersion !== curVersion) {
      throw new ConflictError(name, opts.baseVersion, { source: current, version: curVersion! });
    }
    this.known.set(name, version);
    this.selfDeleted.delete(name);
    await mkdir(dirname(file), { recursive: true });
    const tmp = join(dirname(file), `.${basename(file)}.${randomBytes(4).toString('hex')}.tmp`);
    await writeFile(tmp, source, 'utf8');
    await rename(tmp, file);
    await this.snapshot(name, source, author);
    const st = await stat(file);
    this.emit('change', { name, version, author });
    return { name, version, updatedAt: st.mtime.toISOString(), changed: true };
  }

  /** Create a new diagram; throws ExistsError when one with this name exists. */
  async create(name: string, source: string, opts: { author?: Author } = {}): Promise<WriteResult> {
    name = normalizeName(name);
    return this.lock(async () => {
      if (existsSync(this.pathOf(name))) throw new ExistsError(name);
      return this.writeUnlocked(name, source, { author: opts.author });
    });
  }

  /**
   * Delete a diagram. Its history is kept, and the source being deleted is in it (snapshotted now when a
   * change made on disk hadn't been recorded yet), so restoring the newest entry brings it back as it was.
   */
  async delete(name: string): Promise<void> {
    name = normalizeName(name);
    return this.lock(async () => {
      const file = this.pathOf(name);
      if (!existsSync(file)) throw new NotFoundError(`Diagram "${name}"`);
      const source = await this.readOrNull(name);
      if (source !== null) await this.snapshot(name, source, 'external'); // no-op when history already ends with it
      this.selfDeleted.add(name);
      this.known.delete(name);
      this.summaryCache.delete(name);
      await unlink(file);
      this.emit('delete', { name });
    });
  }

  async rename(from: string, to: string): Promise<{ name: string }> {
    from = normalizeName(from);
    to = normalizeName(to);
    return this.lock(async () => {
      const src = this.pathOf(from);
      const dst = this.pathOf(to);
      if (!existsSync(src)) throw new NotFoundError(`Diagram "${from}"`);
      if (from === to) return { name: to };
      if (existsSync(dst)) throw new ExistsError(to);
      const version = contentVersion(await readFile(src, 'utf8'));
      this.selfDeleted.add(from);
      this.known.delete(from);
      this.known.set(to, version);
      this.summaryCache.delete(from);
      await mkdir(dirname(dst), { recursive: true });
      await rename(src, dst);
      await this.moveHistory(from, to);
      this.emit('rename', { from, to });
      return { name: to };
    });
  }

  private async moveHistory(from: string, to: string) {
    const b = this.historyDirOf(to);
    const snaps = await this.snapshots(from);
    if (!snaps.length) return;
    await mkdir(b, { recursive: true });
    for (const s of snaps) await rename(s.file, join(b, basename(s.file)));
  }

  // -------------------------------------------------------------------------
  // History
  // -------------------------------------------------------------------------

  private historyDirOf(name: string) {
    return join(this.historyDir, ...normalizeName(name).split('/'));
  }

  private async snapshots(name: string): Promise<Snapshot[]> {
    const dir = this.historyDirOf(name);
    let files: string[];
    try {
      files = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isFile() && isSourceFile(e.name)).map((e) => e.name);
    } catch {
      return [];
    }
    const out: Snapshot[] = [];
    for (const f of files) {
      const id = stripSourceExt(f);
      const m = STAMP_RE.exec(id);
      if (!m) continue;
      out.push({ id, ms: parseStamp(m[1]), author: m[2] as Author, file: join(dir, f) });
    }
    return out.sort((a, b) => a.id.localeCompare(b.id));
  }

  private async snapshot(name: string, source: string, author: Author) {
    const dir = this.historyDirOf(name);
    await mkdir(dir, { recursive: true });
    const snaps = await this.snapshots(name);
    const last = snaps[snaps.length - 1];
    const now = Date.now();
    if (last) {
      const lastSource = await readFile(last.file, 'utf8').catch(() => null);
      if (lastSource === source) return;
      // Coalesce a person's rapid saves (autosave while typing) into one snapshot per window.
      if (author !== 'agent' && last.author === author && now - last.ms < this.coalesceMs) {
        await writeFile(last.file, source, 'utf8');
        return;
      }
    }
    let ms = Math.max(now, (last?.ms ?? 0) + 1);
    let id = `${stampOf(ms)}-${author}`;
    while (SOURCE_EXTS.some((ext) => existsSync(join(dir, id + ext)))) id = `${stampOf(++ms)}-${author}`;
    await writeFile(join(dir, id + EXT), source, 'utf8');
    const excess = snaps.length + 1 - this.historyLimit;
    for (let i = 0; i < excess; i++) await rm(snaps[i].file, { force: true });
  }

  /** History entries, newest first, each with a one-line summary of what changed from the one before. */
  async history(name: string): Promise<HistoryEntry[]> {
    name = normalizeName(name);
    const snaps = await this.snapshots(name);
    if (!snaps.length && !existsSync(this.pathOf(name))) throw new NotFoundError(`Diagram "${name}"`);
    const out: HistoryEntry[] = [];
    let prev: string | undefined;
    for (const s of snaps) {
      const src = await readFile(s.file, 'utf8').catch(() => '');
      out.push({ id: s.id, at: new Date(s.ms).toISOString(), author: s.author, summary: summarizeChange(prev, src) });
      prev = src;
    }
    return out.reverse();
  }

  async historyEntry(name: string, id: string): Promise<string> {
    name = normalizeName(name);
    if (!STAMP_RE.test(id)) throw new NotFoundError(`History entry "${id}" of "${name}"`, 'Use an id from diagram_history (GET /api/diagrams/:name/history).');
    for (const ext of SOURCE_EXTS) {
      try {
        return await readFile(join(this.historyDirOf(name), id + ext), 'utf8');
      } catch {
        // try the next extension (snapshots from before the rename are .fd)
      }
    }
    throw new NotFoundError(`History entry "${id}" of "${name}"`, 'Use an id from diagram_history (GET /api/diagrams/:name/history).');
  }

  /** Write an old version back as the current source (recorded as a new snapshot). */
  async restore(name: string, id: string, opts: { author?: Author } = {}): Promise<WriteResult> {
    const source = await this.historyEntry(name, id);
    return this.write(name, source, { author: opts.author });
  }

  // -------------------------------------------------------------------------
  // Watching for changes made by other processes
  // -------------------------------------------------------------------------

  /** Start watching the folder; resolves once the watcher is ready. Safe to call twice. */
  async watch(): Promise<void> {
    if (this.watcher) return;
    await mkdir(this.dir, { recursive: true });
    for (const file of await this.walk(this.dir)) {
      const name = this.nameOfFile(file);
      if (!isValidName(name) || this.known.has(name) || file !== this.pathOf(name)) continue;
      try {
        this.known.set(name, contentVersion(await readFile(file, 'utf8')));
      } catch {
        // ignore
      }
    }
    const root = this.dir;
    this.watcher = watch(root, {
      ignoreInitial: true,
      ignored: (p, stats) => {
        if (p === root) return false;
        const b = basename(p);
        if (b.startsWith('.') || b === 'node_modules') return true;
        return !!stats?.isFile() && !isSourceFile(b);
      },
      awaitWriteFinish: { stabilityThreshold: 50, pollInterval: 20 },
    });
    this.watcher.on('add', (p) => void this.onDiskChange(p));
    this.watcher.on('change', (p) => void this.onDiskChange(p));
    this.watcher.on('unlink', (p) => void this.onDiskUnlink(p));
    this.watcher.on('error', () => {});
    await new Promise<void>((res) => this.watcher!.once('ready', () => res()));
  }

  async close(): Promise<void> {
    await this.watcher?.close();
    this.watcher = undefined;
  }

  private nameOfFile(file: string): string {
    return stripSourceExt(relative(this.dir, file).split(sep).join('/'));
  }

  private nameOfPath(p: string): string | null {
    if (!isSourceFile(p)) return null;
    const name = this.nameOfFile(p);
    return isValidName(name) ? name : null;
  }

  private onDiskChange(p: string) {
    const name = this.nameOfPath(p);
    if (!name) return;
    return this.lock(async () => {
      const source = await this.readOrNull(name);
      if (source === null) return;
      const version = contentVersion(source);
      if (this.known.get(name) === version) return;
      this.known.set(name, version);
      this.selfDeleted.delete(name);
      // Another Diagrammar process on this folder (an agent's "diagrammar mcp" next to "diagrammar serve")
      // records its own snapshot with the real author; when the file matches it, pass that author on
      // instead of calling it "external".
      const last = (await this.snapshots(name)).at(-1);
      const lastSource = last ? await readFile(last.file, 'utf8').catch(() => null) : null;
      const author: Author = last && lastSource === source ? last.author : 'external';
      if (author === 'external') await this.snapshot(name, source, 'external');
      this.emit('change', { name, version, author });
    }).catch(() => {});
  }

  private onDiskUnlink(p: string) {
    const name = this.nameOfPath(p);
    if (!name) return;
    return this.lock(async () => {
      if (this.selfDeleted.delete(name)) return;
      // Still there, or still there under the other extension (a legacy .fd next to its .dg).
      if (existsSync(p) || existsSync(this.pathOf(name))) return;
      this.known.delete(name);
      this.summaryCache.delete(name);
      this.emit('delete', { name });
    }).catch(() => {});
  }
}

/**
 * Sequence diagrams: message ids are positions (`a->b#2` is the second a->b), so changes are told by content:
 * participants by id, messages by "from->to: label" in order, frames and notes by count.
 */
function summarizeSequenceChange(a: Diagram, b: Diagram): string {
  const parts: string[] = [];
  const list = (l: string[]) => (l.length > 3 ? `${l.slice(0, 3).join(', ')} +${l.length - 3} more` : l.join(', '));
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : w.endsWith('x') ? 'es' : 's'}`;
  const pa = a.sequence?.participants ?? [];
  const pb = b.sequence?.participants ?? [];
  const addedP = pb.filter((p) => !pa.includes(p));
  const removedP = pa.filter((p) => !pb.includes(p));
  if (addedP.length) parts.push(`added participant${addedP.length > 1 ? 's' : ''} ${list(addedP)}`);
  if (removedP.length) parts.push(`removed participant${removedP.length > 1 ? 's' : ''} ${list(removedP)}`);
  const kept = (xs: string[], ys: string[]) => xs.filter((x) => ys.includes(x));
  if (kept(pa, pb).join() !== kept(pb, pa).join()) parts.push('reordered participants');
  const relabeled = b.nodes.filter((n) => a.nodes.some((o) => o.id === n.id && o.label !== n.label)).map((n) => n.id);
  if (relabeled.length) parts.push(`relabeled ${list(relabeled)}`);
  const sig = (d: Diagram) => d.edges.map((e) => `${e.from}->${e.to}${e.label ? `: ${e.label.replace(/\n/g, ' ')}` : ''}`);
  const ma = sig(a);
  const mb = sig(b);
  const minus = (xs: string[], ys: string[]) => {
    const left = [...ys];
    return xs.filter((x) => {
      const i = left.indexOf(x);
      if (i < 0) return true;
      left.splice(i, 1);
      return false;
    });
  };
  const addedM = minus(mb, ma);
  const removedM = minus(ma, mb);
  if (addedM.length) parts.push(`added message${addedM.length > 1 ? 's' : ''} ${list(addedM.map((m) => `"${m}"`))}`);
  if (removedM.length) parts.push(`removed message${removedM.length > 1 ? 's' : ''} ${list(removedM.map((m) => `"${m}"`))}`);
  if (!addedM.length && !removedM.length && ma.join('\n') !== mb.join('\n')) parts.push('moved messages');
  const flags = (d: Diagram) => d.edges.map((e) => JSON.stringify([e.style, e.arrowEnd, e.attrs])).join('|');
  if (!addedM.length && !removedM.length && ma.join('\n') === mb.join('\n') && flags(a) !== flags(b)) parts.push('changed message styles or flags');
  for (const [what, x, y] of [
    ['frame', a.sequence?.frames.length ?? 0, b.sequence?.frames.length ?? 0],
    ['note', a.sequence?.notes.length ?? 0, b.sequence?.notes.length ?? 0],
    ['box', a.groups.length, b.groups.length],
  ] as const) {
    if (y > x) parts.push(`added ${plural(y - x, what)}`);
    if (y < x) parts.push(`removed ${plural(x - y, what)}`);
  }
  const frameSig = (d: Diagram) => JSON.stringify(d.sequence?.frames.map((f) => [f.op, f.label, f.branches.map((br) => br.label)]));
  if ((a.sequence?.frames.length ?? 0) === (b.sequence?.frames.length ?? 0) && frameSig(a) !== frameSig(b)) parts.push('changed frames');
  const noteSig = (d: Diagram) => JSON.stringify(d.sequence?.notes.map((n) => [n.position, n.participants, n.text]));
  if ((a.sequence?.notes.length ?? 0) === (b.sequence?.notes.length ?? 0) && noteSig(a) !== noteSig(b)) parts.push('changed notes');
  if (a.sequence?.autonumber !== b.sequence?.autonumber) parts.push(b.sequence?.autonumber === undefined ? 'numbering off' : 'numbering on');
  if (a.title !== b.title) parts.push(b.title ? `title "${b.title}"` : 'removed title');
  if (a.theme !== b.theme) parts.push(`theme ${b.theme}`);
  return parts.length ? parts.join('; ') : 'edited text';
}

/** One line saying what changed between two versions of a diagram's source. */
export function summarizeChange(prev: string | undefined, next: string): string {
  const b = parse(next).diagram;
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (prev === undefined) return `created: ${count(b.nodes.length, 'node')}, ${count(b.edges.length, 'edge')}`;
  const a = parse(prev).diagram;
  if (a.kind === 'sequence' && b.kind === 'sequence') return summarizeSequenceChange(a, b);
  const parts: string[] = [];
  const list = (l: string[]) => (l.length > 3 ? `${l.slice(0, 3).join(', ')} +${l.length - 3} more` : l.join(', '));
  const diff = (kind: string, xs: string[], ys: string[]) => {
    const added = ys.filter((y) => !xs.includes(y));
    const removed = xs.filter((x) => !ys.includes(x));
    if (added.length) parts.push(`added ${kind}${added.length > 1 ? 's' : ''} ${list(added)}`);
    if (removed.length) parts.push(`removed ${kind}${removed.length > 1 ? 's' : ''} ${list(removed)}`);
  };
  if (b.kind === 'mindmap' && a.kind === 'mindmap') {
    // A mind map's edges are its outline: say which topics came, went and moved.
    diff('topic', a.nodes.map((n) => n.id), b.nodes.map((n) => n.id));
    const moved = b.nodes.filter((n) => {
      const o = a.nodes.find((x) => x.id === n.id);
      return o && o.topic?.parent !== n.topic?.parent;
    });
    if (moved.length) parts.push(`moved ${list(moved.map((n) => `${n.id} under ${n.topic?.parent}`))}`);
  } else {
    diff('node', a.nodes.map((n) => n.id), b.nodes.map((n) => n.id));
    diff('edge', a.edges.map((e) => e.id), b.edges.map((e) => e.id));
  }
  // An activity diagram's top-level groups are its lanes.
  const groupWord = b.kind === 'activity' ? 'lane' : 'group';
  diff(groupWord, a.groups.map((g) => g.id), b.groups.map((g) => g.id));
  if (a.kind !== b.kind) parts.push(`kind ${a.kind} → ${b.kind}`);
  // Table rows ("added row orders.user_id", "changed row users.email"), for tables in both versions.
  const rows = (d: typeof a) => new Map(d.nodes.flatMap((n) => (n.rows ?? []).map((r) => [`${n.id}.${r.name}`, JSON.stringify({ ...r, line: 0 })] as const)));
  const ra = rows(a);
  const rb = rows(b);
  const both = (k: string) => a.nodes.some((n) => n.rows && k.startsWith(n.id + '.')) && b.nodes.some((n) => n.rows && k.startsWith(n.id + '.'));
  diff('row', [...ra.keys()].filter(both), [...rb.keys()].filter(both));
  const changedRows = [...rb].filter(([k, v]) => ra.has(k) && ra.get(k) !== v).map(([k]) => k);
  if (changedRows.length) parts.push(`changed row${changedRows.length > 1 ? 's' : ''} ${list(changedRows)}`);
  const relabeled = b.nodes.filter((n) => {
    const o = a.nodes.find((x) => x.id === n.id);
    return o && o.label !== n.label;
  });
  if (relabeled.length) parts.push(`relabeled ${list(relabeled.map((n) => n.id))}`);
  const relabeledEdges = b.edges.filter((e) => {
    const o = a.edges.find((x) => x.id === e.id);
    return o && (o.label ?? '') !== (e.label ?? '');
  });
  if (relabeledEdges.length) parts.push(`relabeled edge${relabeledEdges.length > 1 ? 's' : ''} ${list(relabeledEdges.map((e) => e.id))}`);
  const relabeledGroups = b.groups.filter((g) => {
    const o = a.groups.find((x) => x.id === g.id);
    return o && o.label !== g.label;
  });
  if (relabeledGroups.length) parts.push(`relabeled ${groupWord}${relabeledGroups.length > 1 ? 's' : ''} ${list(relabeledGroups.map((g) => g.id))}`);
  // Moves between groups ("moved docs into ingest", "moved api to top level").
  const regrouped = [...b.nodes, ...b.groups].flatMap((y) => {
    const x = [...a.nodes, ...a.groups].find((o) => o.id === y.id && ('shape' in o) === ('shape' in y));
    return x && x.parent !== y.parent ? [`${y.id} ${y.parent ? `into ${y.parent}` : 'to top level'}`] : [];
  });
  if (regrouped.length) parts.push(`moved ${regrouped.slice(0, 3).join(', ')}${regrouped.length > 3 ? ` +${regrouped.length - 3} more` : ''}`);
  // Arrow kind changes (-> to ..>) aren't attributes, so compare the drawn style.
  const restyled = b.edges.filter((e) => {
    const o = a.edges.find((x) => x.id === e.id);
    return o && (o.style !== e.style || o.arrowStart !== e.arrowStart || o.arrowEnd !== e.arrowEnd || o.thickness !== e.thickness) && !Object.keys({ ...o.attrs, ...e.attrs }).some((k) => o.attrs[k] !== e.attrs[k]);
  });
  if (restyled.length) parts.push(`changed arrow${restyled.length > 1 ? 's' : ''} ${list(restyled.map((e) => e.id))}`);
  const attrChanges = (kind: string, xs: Array<{ id: string; attrs: Record<string, string> }>, ys: typeof xs) => {
    const changed: string[] = [];
    for (const y of ys) {
      const x = xs.find((o) => o.id === y.id);
      if (!x) continue;
      const keys = [...new Set([...Object.keys(x.attrs), ...Object.keys(y.attrs)])].filter((k) => x.attrs[k] !== y.attrs[k]);
      if (keys.length) changed.push(`${y.id} (${keys.join(', ')})`);
    }
    if (changed.length) parts.push(`changed ${kind}${changed.length > 1 ? 's' : ''} ${changed.slice(0, 3).join(', ')}${changed.length > 3 ? ` +${changed.length - 3} more` : ''}`);
  };
  attrChanges('node', a.nodes, b.nodes);
  attrChanges('edge', a.edges, b.edges);
  attrChanges('group', a.groups, b.groups);
  const moved = Object.keys(b.positions).filter((id) => {
    const p = a.positions[id];
    return !p || p.x !== b.positions[id].x || p.y !== b.positions[id].y;
  });
  const unpinned = Object.keys(a.positions).filter((id) => !b.positions[id]);
  if (moved.length) parts.push(`moved ${moved.slice(0, 3).join(', ')}${moved.length > 3 ? ` +${moved.length - 3} more` : ''}`);
  if (unpinned.length) parts.push(`unpinned ${unpinned.length > 3 ? count(unpinned.length, 'node') : unpinned.join(', ')}`);
  if (a.title !== b.title) parts.push(b.title ? `retitled "${b.title}"` : 'removed title');
  if (a.direction !== b.direction) parts.push(`direction ${b.direction}`);
  if (a.theme !== b.theme) parts.push(`theme ${b.theme}`);
  if (!parts.length) {
    const al = prev.split('\n');
    const bl = next.split('\n');
    let changed = Math.abs(al.length - bl.length);
    for (let i = 0; i < Math.min(al.length, bl.length); i++) if (al[i] !== bl[i]) changed++;
    parts.push(`edited ${count(Math.max(changed, 1), 'line')}`);
  }
  return parts.join('; ');
}

/**
 * Workspaces from before the rename keep their history in `.flowdraft/`: move it to `.diagrammar/` once,
 * when there's no `.diagrammar/` yet. Losing a race with another process doing the same is fine.
 */
export function migrateDataDir(dir: string): void {
  const legacy = join(dir, LEGACY_DATA_DIR);
  const current = join(dir, DATA_DIR);
  if (!existsSync(legacy) || existsSync(current)) return;
  try {
    renameSync(legacy, current);
  } catch {
    // another process moved it first, or it can't be moved; history then starts fresh in .diagrammar
  }
}
