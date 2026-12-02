/** Workspace on disk through `diagrammar serve` (see docs/ARCHITECTURE.md, "HTTP API"). */
import { ApiIconSource } from './icons';
import {
  BackendError,
  ConflictError,
  ExistsError,
  NotFoundError,
  type Backend,
  type BackendEvent,
  type BackendInfo,
  type DiagramDoc,
  type DiagramMeta,
  type HistoryEntry,
  type IconSource,
  type SaveResult,
} from './types';

type Fetch = typeof fetch;

/** Minimal EventSource surface (so tests can pass a fake). */
export interface EventSourceLike {
  addEventListener(type: string, fn: (e: MessageEvent) => void): void;
  onopen: ((e: Event) => void) | null;
  onerror: ((e: Event) => void) | null;
  close(): void;
}

/**
 * Diagram names are paths ("payments/checkout"). Send them as one encoded segment ("payments%2Fcheckout"):
 * the server treats a trailing /history, /rename or /export.* as the route, so a raw "notes/history" would
 * read the history of "notes" instead of the diagram "notes/history" (docs/ARCHITECTURE.md, HTTP API).
 */
export const encodeName = (name: string) => encodeURIComponent(name);

export interface ApiBackendOptions {
  base?: string;
  fetch?: Fetch;
  eventSource?: (url: string) => EventSourceLike;
  info?: Partial<BackendInfo>;
}

export class ApiBackend implements Backend {
  readonly info: BackendInfo;
  readonly icons: IconSource;
  private base: string;
  private fetchFn: Fetch;
  private makeES: (url: string) => EventSourceLike;
  private es: EventSourceLike | null = null;
  private listeners = new Set<(e: BackendEvent) => void>();

  constructor(opts: ApiBackendOptions = {}) {
    this.base = opts.base ?? '';
    this.fetchFn = opts.fetch ?? ((...a) => fetch(...a));
    this.makeES = opts.eventSource ?? ((url) => new EventSource(url) as unknown as EventSourceLike);
    this.info = { kind: 'api', ...opts.info };
    this.icons = new ApiIconSource(this.base, this.fetchFn);
  }

  private async req<T>(method: string, path: string, body?: unknown, opts: { keepalive?: boolean } = {}): Promise<T> {
    let res: Response;
    try {
      const json = body !== undefined ? JSON.stringify(body) : undefined;
      res = await this.fetchFn(this.base + path, {
        method,
        headers: json !== undefined ? { 'content-type': 'application/json' } : undefined,
        body: json,
        // keepalive lets a save started while the tab closes finish; browsers cap such bodies at 64 KB.
        ...(opts.keepalive && (json?.length ?? 0) < 60_000 ? { keepalive: true } : {}),
      });
    } catch (e) {
      throw new BackendError(`Network error: ${(e as Error).message}`, 0, 'Is `diagrammar serve` still running?');
    }
    const text = await res.text();
    let data: unknown = undefined;
    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      data = text;
    }
    if (!res.ok) {
      const d = (data ?? {}) as { error?: string; hint?: string; current?: { source: string; version: string } };
      if (res.status === 409 && d.current) throw new ConflictError(d.current);
      const err = new BackendError(d.error ?? `${method} ${path} failed (${res.status})`, res.status, d.hint);
      throw err;
    }
    return data as T;
  }

  async list(): Promise<DiagramMeta[]> {
    const r = await this.req<{ diagrams: DiagramMeta[] }>('GET', '/api/diagrams');
    return r.diagrams ?? [];
  }

  async get(name: string): Promise<DiagramDoc> {
    try {
      return await this.req<DiagramDoc>('GET', `/api/diagrams/${encodeName(name)}`);
    } catch (e) {
      if (e instanceof BackendError && e.status === 404) throw new NotFoundError(name);
      throw e;
    }
  }

  async save(name: string, source: string, baseVersion?: string, opts: { keepalive?: boolean } = {}): Promise<SaveResult> {
    return this.req<SaveResult>('PUT', `/api/diagrams/${encodeName(name)}`, { source, baseVersion, author: 'user' }, opts);
  }

  async create(opts: { name?: string; source?: string; template?: string }): Promise<DiagramDoc> {
    // 201 { name, version, updatedAt }: the server picks the name when none is given (untitled-2, a template's name).
    let r: SaveResult;
    try {
      r = await this.req<SaveResult>('POST', '/api/diagrams', opts);
    } catch (e) {
      if (e instanceof BackendError && e.status === 409) throw new ExistsError(opts.name ?? '');
      throw e;
    }
    // The source is ours unless it came from a template or the server's starter, which we read back.
    if (opts.source !== undefined && !opts.template) return { name: r.name, source: opts.source, version: r.version, updatedAt: r.updatedAt };
    return this.get(r.name);
  }

  async remove(name: string): Promise<void> {
    await this.req('DELETE', `/api/diagrams/${encodeName(name)}`);
  }

  async rename(name: string, newName: string): Promise<string> {
    const r = await this.req<{ name: string }>('POST', `/api/diagrams/${encodeName(name)}/rename`, { newName });
    return r.name;
  }

  async history(name: string): Promise<HistoryEntry[]> {
    const r = await this.req<{ entries: HistoryEntry[] }>('GET', `/api/diagrams/${encodeName(name)}/history`);
    return [...(r.entries ?? [])].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  }

  /** Fresh server info (agent presence changes; the rest doesn't). */
  async refreshInfo(): Promise<BackendInfo> {
    const info = await this.req<Omit<BackendInfo, 'kind'>>('GET', '/api/info');
    Object.assign(this.info, info, { kind: 'api' });
    return this.info;
  }

  async historySource(name: string, id: string): Promise<string> {
    const r = await this.req<{ source: string }>('GET', `/api/diagrams/${encodeName(name)}/history/${encodeURIComponent(id)}`);
    return r.source;
  }

  exportUrl(name: string, format: 'svg' | 'png' | 'drawio' | 'mermaid', theme?: string) {
    return `${this.base}/api/diagrams/${encodeName(name)}/export.${format}${theme ? `?theme=${encodeURIComponent(theme)}` : ''}`;
  }

  subscribe(listener: (ev: BackendEvent) => void) {
    this.listeners.add(listener);
    if (!this.es) this.connect();
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        this.es?.close();
        this.es = null;
      }
    };
  }

  private emit(ev: BackendEvent) {
    for (const l of this.listeners) l(ev);
  }

  private connect() {
    const es = this.makeES(`${this.base}/api/events`);
    this.es = es;
    const on = (type: 'change' | 'delete' | 'rename' | 'agent') =>
      es.addEventListener(type, (e: MessageEvent) => {
        try {
          const data = JSON.parse(e.data);
          this.emit({ type, ...data } as BackendEvent);
        } catch {
          /* ignore malformed events */
        }
      });
    on('change');
    on('delete');
    on('rename');
    on('agent');
    es.onopen = () => this.emit({ type: 'status', connected: true });
    // EventSource reconnects by itself; tell the UI meanwhile.
    es.onerror = () => this.emit({ type: 'status', connected: false });
  }
}
