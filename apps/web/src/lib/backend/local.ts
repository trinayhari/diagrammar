/**
 * Browser-only workspace: diagrams in localStorage, history snapshots in IndexedDB (last 50 per diagram),
 * live updates between tabs over BroadcastChannel, icons from the public Iconify API (the official AWS, Azure,
 * Google Cloud and Kubernetes sets from the editor's own build).
 */
import { EXAMPLES, parse } from '@diagrammar/core';
import { summarizeChange, diagramTitle } from '../model';
import { hashString, normalizeDiagramName } from '../util';
import { LEGACY_DB_NAME } from '../migrate';
import { IconifySource, OfficialIconSource } from './icons';
import { OFFICIAL_SET_URLS, SERVER_ONLY_SETS } from './officialSets';
import {
  ConflictError,
  ExistsError,
  NotFoundError,
  BackendError,
  type Backend,
  type BackendEvent,
  type DiagramDoc,
  type DiagramMeta,
  type HistoryEntry,
  type IconSource,
  type SaveResult,
} from './types';

/** The subset of the Web Storage API we use (localStorage, or a Map in tests). */
export interface KV {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  keys(): string[];
}

export function webStorageKV(storage: Storage): KV {
  return {
    getItem: (k) => storage.getItem(k),
    setItem: (k, v) => storage.setItem(k, v),
    removeItem: (k) => storage.removeItem(k),
    keys: () => Array.from({ length: storage.length }, (_, i) => storage.key(i)!).filter(Boolean),
  };
}

export function memoryKV(): KV {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    keys: () => [...m.keys()],
  };
}

export interface Snapshot extends HistoryEntry {
  source: string;
  /** When the first save coalesced into this snapshot happened. */
  startedAt?: number;
}

/** Where history snapshots live (IndexedDB in the browser, memory in tests). */
export interface SnapshotStore {
  list(name: string): Promise<Snapshot[]>;
  put(name: string, snaps: Snapshot[]): Promise<void>;
  remove(name: string): Promise<void>;
}

export function memorySnapshots(): SnapshotStore {
  const m = new Map<string, Snapshot[]>();
  return {
    list: async (n) => [...(m.get(n) ?? [])],
    put: async (n, s) => void m.set(n, [...s]),
    remove: async (n) => void m.delete(n),
  };
}

export function indexedDbSnapshots(dbName = 'diagrammar', legacyDbName: string | null = LEGACY_DB_NAME): SnapshotStore {
  let dbp: Promise<IDBDatabase> | null = null;
  const db = () =>
    (dbp ??= new Promise<{ db: IDBDatabase; fresh: boolean }>((resolve, reject) => {
      let fresh = false;
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        fresh = true;
        req.result.createObjectStore('history');
      };
      req.onsuccess = () => resolve({ db: req.result, fresh });
      req.onerror = () => reject(req.error);
    }).then(async ({ db, fresh }) => {
      // A database made just now: bring over the history kept before the rename, once.
      if (fresh && legacyDbName) await copyLegacyHistory(legacyDbName, db).catch(() => {});
      return db;
    }));
  const tx = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction('history', mode);
      const r = fn(t.objectStore('history'));
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  };
  return {
    list: async (n) => ((await tx('readonly', (s) => s.get(n))) as Snapshot[] | undefined) ?? [],
    put: async (n, snaps) => void (await tx('readwrite', (s) => s.put(snaps, n))),
    remove: async (n) => void (await tx('readwrite', (s) => s.delete(n))),
  };
}

/** Copy every entry of the pre-rename history database into `into`, then delete it. No-op when there's none. */
async function copyLegacyHistory(legacyName: string, into: IDBDatabase): Promise<void> {
  const legacy = await new Promise<IDBDatabase | null>((resolve) => {
    const req = indexedDB.open(legacyName);
    // No such database: opening would create it, so abort the upgrade instead.
    req.onupgradeneeded = () => req.transaction?.abort();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
  if (!legacy) return;
  try {
    if (!legacy.objectStoreNames.contains('history')) return;
    const entries = await new Promise<{ keys: IDBValidKey[]; values: unknown[] }>((resolve, reject) => {
      const s = legacy.transaction('history', 'readonly').objectStore('history');
      const k = s.getAllKeys();
      const v = s.getAll();
      v.onsuccess = () => resolve({ keys: k.result, values: v.result });
      v.onerror = () => reject(v.error);
    });
    await new Promise<void>((resolve, reject) => {
      const t = into.transaction('history', 'readwrite');
      const s = t.objectStore('history');
      entries.keys.forEach((key, i) => s.put(entries.values[i], key));
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  } finally {
    legacy.close();
  }
  indexedDB.deleteDatabase(legacyName);
}

interface Stored {
  source: string;
  version: string;
  updatedAt: number;
}

const PREFIX = 'diagrammar:diagram:';
export const HISTORY_LIMIT = 50;
/** Saves by the same author within a minute of each other (and five minutes overall) share one snapshot. */
const SNAPSHOT_COALESCE_MS = 60_000;
const SNAPSHOT_SPAN_MS = 5 * 60_000;

export interface LocalBackendOptions {
  kv?: KV;
  snapshots?: SnapshotStore;
  icons?: IconSource;
  channel?: { postMessage(m: unknown): void; onmessage: ((e: MessageEvent) => void) | null; close?(): void } | null;
  now?: () => number;
}

export class LocalBackend implements Backend {
  readonly info = { kind: 'local' as const };
  readonly icons: IconSource;
  private kv: KV;
  private snaps: SnapshotStore;
  private listeners = new Set<(e: BackendEvent) => void>();
  private channel: LocalBackendOptions['channel'];
  private tabId = Math.random().toString(36).slice(2);
  private now: () => number;

  constructor(opts: LocalBackendOptions = {}) {
    this.kv = opts.kv ?? webStorageKV(localStorage);
    this.snaps = opts.snapshots ?? (typeof indexedDB !== 'undefined' ? indexedDbSnapshots() : memorySnapshots());
    this.icons = opts.icons ?? new OfficialIconSource(OFFICIAL_SET_URLS, new IconifySource(), undefined, SERVER_ONLY_SETS);
    this.now = opts.now ?? Date.now;
    this.channel = opts.channel !== undefined ? opts.channel : typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('diagrammar-local') : null;
    if (this.channel)
      this.channel.onmessage = (e: MessageEvent) => {
        const m = e.data as { from: string; ev: BackendEvent };
        if (m?.from !== this.tabId) this.emit(m.ev);
      };
  }

  private read(name: string): Stored | null {
    const raw = this.kv.getItem(PREFIX + name);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as Stored;
    } catch {
      return null;
    }
  }

  private write(name: string, s: Stored) {
    this.kv.setItem(PREFIX + name, JSON.stringify(s));
  }

  private emit(ev: BackendEvent) {
    for (const l of this.listeners) l(ev);
  }

  /** Tell other tabs (this tab's own editor already knows). */
  private broadcast(ev: BackendEvent) {
    this.channel?.postMessage({ from: this.tabId, ev });
  }

  async list(): Promise<DiagramMeta[]> {
    const out: DiagramMeta[] = [];
    for (const k of this.kv.keys()) {
      if (!k.startsWith(PREFIX)) continue;
      const name = k.slice(PREFIX.length);
      const s = this.read(name);
      if (!s) continue;
      out.push({ name, title: diagramTitle(s.source), updatedAt: s.updatedAt, nodeCount: parse(s.source).diagram.nodes.length });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  async get(name: string): Promise<DiagramDoc> {
    const s = this.read(name);
    if (!s) throw new NotFoundError(name);
    return { name, source: s.source, version: s.version, updatedAt: s.updatedAt };
  }

  async save(name: string, source: string, baseVersion?: string, opts: { author?: string; keepalive?: boolean } = {}): Promise<SaveResult> {
    const author = opts.author ?? 'user';
    const cur = this.read(name);
    if (cur && baseVersion && cur.version !== baseVersion) throw new ConflictError({ source: cur.source, version: cur.version });
    const version = hashString(source);
    const updatedAt = this.now();
    this.write(name, { source, version, updatedAt });
    await this.snapshot(name, cur?.source ?? '', source, author);
    this.broadcast({ type: 'change', name, version, author });
    return { name, version, updatedAt };
  }

  private async snapshot(name: string, before: string, source: string, author: string) {
    let list = await this.snaps.list(name);
    const last = list[list.length - 1];
    const at = this.now();
    const recent = last && at - Number(last.at) < SNAPSHOT_COALESCE_MS && at - (last.startedAt ?? Number(last.at)) < SNAPSHOT_SPAN_MS;
    if (last && list.length > 1 && last.author === author && recent) {
      const prev = list[list.length - 2];
      // A burst that ends where it started leaves no snapshot behind.
      if (prev.source === source) list.pop();
      else list[list.length - 1] = { ...last, at, source, summary: summarizeChange(prev.source, source) };
    } else {
      list.push({ id: `${at.toString(36)}-${hashString(source).slice(0, 4)}`, at, startedAt: at, author, summary: before ? summarizeChange(before, source) : 'Created', source });
    }
    if (list.length > HISTORY_LIMIT) list = list.slice(list.length - HISTORY_LIMIT);
    await this.snaps.put(name, list);
  }

  async create(opts: { name?: string; source?: string; template?: string }): Promise<DiagramDoc> {
    let source = opts.source;
    if (source === undefined && opts.template) {
      const ex = EXAMPLES[opts.template];
      if (!ex) throw new BackendError(`No template "${opts.template}"`, 400, `Templates: ${Object.keys(EXAMPLES).join(', ')}`);
      source = ex.source;
    }
    source ??= 'title "Untitled"\n\n';
    let name = normalizeDiagramName(opts.name ?? '');
    if (!name) {
      name = 'untitled';
      for (let i = 2; this.read(name); i++) name = `untitled-${i}`;
    } else if (this.read(name)) throw new ExistsError(name);
    const version = hashString(source);
    const updatedAt = this.now();
    this.write(name, { source, version, updatedAt });
    await this.snapshot(name, '', source, 'user');
    this.broadcast({ type: 'change', name, version, author: 'user' });
    return { name, source, version, updatedAt };
  }

  async remove(name: string): Promise<void> {
    if (!this.read(name)) throw new NotFoundError(name);
    this.kv.removeItem(PREFIX + name);
    await this.snaps.remove(name);
    this.broadcast({ type: 'delete', name });
  }

  async rename(name: string, newName: string): Promise<string> {
    const to = normalizeDiagramName(newName);
    const s = this.read(name);
    if (!s) throw new NotFoundError(name);
    if (!to) throw new BackendError('Name is empty', 400, 'Use letters, digits, "-" and "_", with "/" for folders.');
    if (to === name) return name;
    if (this.read(to)) throw new ExistsError(to);
    this.write(to, s);
    this.kv.removeItem(PREFIX + name);
    const hist = await this.snaps.list(name);
    await this.snaps.put(to, hist);
    await this.snaps.remove(name);
    this.broadcast({ type: 'rename', from: name, to });
    return to;
  }

  async history(name: string): Promise<HistoryEntry[]> {
    // newest first, without sources
    return (await this.snaps.list(name)).reverse().map(({ source: _s, startedAt: _t, ...e }) => e);
  }

  async historySource(name: string, id: string): Promise<string> {
    const snap = (await this.snaps.list(name)).find((s) => s.id === id);
    if (!snap) throw new BackendError('That version is no longer in the history', 404);
    return snap.source;
  }

  subscribe(listener: (ev: BackendEvent) => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
}
