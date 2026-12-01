/**
 * The open diagram's sync state: autosave with optimistic concurrency (baseVersion), 409 handling, and live
 * changes from others (agents over MCP, other tabs, files changed on disk). Framework-free so it's unit-tested.
 */
import { ConflictError, type Author, type Backend, type BackendEvent } from './backend/types';
import { merge3 } from './diff';

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'offline';

/** A change from someone else that arrived while the local buffer had unsaved edits (or a save hit a 409). */
export interface IncomingChange {
  source: string;
  version: string;
  author: Author | string;
  /** The three-way merge of base, mine and theirs, when the changes don't overlap. */
  merged?: string;
  reason: 'remote' | 'conflict';
}

export interface SessionSnapshot {
  name: string;
  source: string;
  version: string | undefined;
  state: SaveState;
  error?: string;
  incoming?: IncomingChange;
  /** Who last changed the diagram, when it wasn't this editor (for the "Changed by agent" badge). */
  lastRemote?: { author: string; at: number };
  deleted?: boolean;
}

export type SessionEvent =
  | { type: 'state' }
  /** A remote change was applied to the buffer in place. */
  | { type: 'applied'; before: string; source: string; author: string }
  | { type: 'renamed'; from: string; to: string };

export interface SessionOptions {
  autosaveMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

export class DiagramSession {
  name: string;
  /** Current buffer. */
  source: string;
  /** Last content known to be on the backend (the base for merges). */
  savedSource: string;
  version: string | undefined;
  state: SaveState = 'saved';
  error?: string;
  incoming?: IncomingChange;
  lastRemote?: { author: string; at: number };
  deleted = false;

  private timer: unknown = null;
  private inflight: Promise<void> | null = null;
  /** Live events are handled one at a time, in order (each may wait for a save and a fetch). */
  private eventChain: Promise<void> = Promise.resolve();
  private listeners = new Set<(e: SessionEvent) => void>();
  private disposed = false;
  private opts: Required<SessionOptions>;
  /** Authors of versions seen in change events, so a 409 for one of them can say who made it. */
  private authors = new Map<string, string>();

  constructor(
    private backend: Backend,
    doc: { name: string; source: string; version?: string },
    opts: SessionOptions = {},
  ) {
    this.name = doc.name;
    this.source = doc.source;
    this.savedSource = doc.source;
    this.version = doc.version;
    this.opts = {
      autosaveMs: opts.autosaveMs ?? 600,
      setTimer: opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms)),
      clearTimer: opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>)),
    };
  }

  get dirty() {
    return this.source !== this.savedSource;
  }

  snapshot(): SessionSnapshot {
    return {
      name: this.name,
      source: this.source,
      version: this.version,
      state: this.state,
      error: this.error,
      incoming: this.incoming,
      lastRemote: this.lastRemote,
      deleted: this.deleted,
    };
  }

  on(fn: (e: SessionEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(e: SessionEvent) {
    for (const l of this.listeners) l(e);
  }

  private setState(s: SaveState, error?: string) {
    this.state = s;
    this.error = error;
    this.emit({ type: 'state' });
  }

  /** A local edit (typing or a canvas action). Schedules an autosave. */
  edit(source: string) {
    if (this.disposed || source === this.source) return;
    this.source = source;
    // Keep the offered merge in step with what's typed while the banner is up.
    if (this.incoming) this.incoming = this.withMerge(this.incoming);
    if (this.state !== 'saving') this.setState(this.dirty ? 'dirty' : 'saved');
    else if (this.incoming) this.emit({ type: 'state' });
    this.schedule();
  }

  /** The three-way merge of the base, the buffer as it is now, and their version. */
  private withMerge(inc: IncomingChange): IncomingChange {
    const m = merge3(this.savedSource, this.source, inc.source);
    return { ...inc, merged: m.ok ? m.source : undefined };
  }

  private schedule(ms = this.opts.autosaveMs) {
    if (this.timer) this.opts.clearTimer(this.timer);
    this.timer = null;
    // While an incoming change is unresolved, don't overwrite the other side's work.
    if (this.incoming || this.deleted) return;
    if (!this.dirty) return;
    this.timer = this.opts.setTimer(() => {
      this.timer = null;
      void this.save();
    }, ms);
  }

  /** Save now (Cmd+S, or the autosave timer). Resolves when the buffer is saved or the save failed. */
  async save(opts: { keepalive?: boolean } = {}): Promise<void> {
    if (this.disposed) return;
    if (this.timer) {
      this.opts.clearTimer(this.timer);
      this.timer = null;
    }
    if (this.inflight) {
      await this.inflight;
      if (this.dirty) return this.save();
      return;
    }
    if (!this.dirty || this.incoming || this.deleted) return;
    const sending = this.source;
    this.setState('saving');
    this.inflight = (async () => {
      try {
        const res = await this.backend.save(this.name, sending, this.version, opts.keepalive ? { keepalive: true } : undefined);
        this.version = res.version;
        this.savedSource = sending;
        this.setState(this.dirty ? 'dirty' : 'saved');
      } catch (e) {
        if (e instanceof ConflictError) {
          this.handleConflict(e.current);
        } else {
          const msg = (e as Error).message || 'Save failed';
          this.setState(/fetch|network|offline/i.test(msg) ? 'offline' : 'error', msg);
        }
      } finally {
        this.inflight = null;
      }
    })();
    await this.inflight;
    if (this.dirty && this.state === 'dirty') this.schedule();
    else if (this.state === 'error' || this.state === 'offline') this.schedule(4000); // retry
  }

  private handleConflict(current: { source: string; version: string }) {
    if (current.source === this.source) {
      // Same content on both sides: just adopt their version.
      this.version = current.version;
      this.savedSource = current.source;
      this.setState('saved');
      return;
    }
    const known = this.authors.get(current.version);
    this.incoming = this.withMerge({ source: current.source, version: current.version, author: known ?? 'someone', reason: 'conflict' });
    this.setState('dirty');
    // The 409 doesn't say who wrote their version: ask the backend (its change event may also arrive first).
    if (!known)
      void this.backend
        .get(this.name)
        .then((doc) => {
          if (doc.lastAuthor && this.incoming?.author === 'someone' && this.incoming.version === doc.version && !this.disposed) {
            this.incoming = { ...this.incoming, author: doc.lastAuthor };
            this.emit({ type: 'state' });
          }
        })
        .catch(() => {});
  }

  /** A live event from the backend. Events are processed in arrival order. */
  handleEvent(ev: BackendEvent): Promise<void> {
    const run = this.eventChain.then(() => this.processEvent(ev));
    this.eventChain = run.catch(() => {});
    return run;
  }

  /**
   * Catch up after missed events (the live connection dropped and came back): read the diagram and apply or
   * offer it like a change event.
   */
  resync(): Promise<void> {
    return this.handleEvent({ type: 'change', name: this.name, version: '', author: 'external' });
  }

  private async processEvent(ev: BackendEvent) {
    if (this.disposed) return;
    if (ev.type === 'rename' && ev.from === this.name) {
      const from = this.name;
      this.name = ev.to;
      this.emit({ type: 'renamed', from, to: ev.to });
      return;
    }
    if (ev.type === 'delete' && ev.name === this.name) {
      this.deleted = true;
      this.setState('dirty');
      return;
    }
    if (ev.type !== 'change' || ev.name !== this.name) return;
    if (ev.version) {
      this.authors.set(ev.version, String(ev.author));
      if (this.authors.size > 50) this.authors.delete(this.authors.keys().next().value!);
      // The banner for a conflict on this version was raised before its event arrived: name the author now.
      if (this.incoming?.version === ev.version && this.incoming.author === 'someone') {
        this.incoming = { ...this.incoming, author: String(ev.author) };
        this.emit({ type: 'state' });
      }
    }
    // Let a save in flight finish first, so our own echo is recognized by its version.
    if (this.inflight) await this.inflight;
    // Only the version we hold is ours to skip. Versions are content hashes, so an older version of ours can
    // come back (an agent's restore_version or undo) and must be applied like any other change.
    if (ev.version === this.version) return;
    let doc;
    try {
      doc = await this.backend.get(this.name);
    } catch {
      return;
    }
    if (this.inflight) await this.inflight;
    if (this.disposed || doc.version === this.version) return;
    this.receive({ source: doc.source, version: doc.version, author: ev.author });
  }

  /** Apply (clean buffer) or offer (dirty buffer) a remote version. */
  receive(remote: { source: string; version: string; author: string }) {
    this.deleted = false;
    this.lastRemote = { author: remote.author, at: Date.now() };
    if (remote.source === this.source) {
      this.version = remote.version;
      this.savedSource = remote.source;
      this.incoming = undefined;
      this.setState('saved');
      return;
    }
    if (!this.dirty && this.state !== 'saving') {
      const before = this.source;
      this.source = remote.source;
      this.savedSource = remote.source;
      this.version = remote.version;
      this.incoming = undefined;
      this.emit({ type: 'applied', before, source: remote.source, author: remote.author });
      this.setState('saved');
      return;
    }
    this.incoming = this.withMerge({ source: remote.source, version: remote.version, author: remote.author, reason: 'remote' });
    this.emit({ type: 'state' });
  }

  /** Resolve an incoming change. Returns the new buffer the editor should show. */
  resolve(choice: 'mine' | 'theirs' | 'merge'): string {
    if (!this.incoming) return this.source;
    // Merge against the buffer as it is now, not as it was when their change arrived.
    const inc = this.withMerge(this.incoming);
    if (choice === 'merge' && inc.merged === undefined) {
      // What was typed since now overlaps their change: keep the banner up (it now offers keep / take only).
      this.incoming = inc;
      this.emit({ type: 'state' });
      return this.source;
    }
    this.incoming = undefined;
    this.version = inc.version;
    this.savedSource = inc.source;
    if (choice === 'theirs') this.source = inc.source;
    else if (choice === 'merge') this.source = inc.merged!;
    // 'mine' keeps the buffer, now based on their version, so the next save overwrites theirs.
    this.setState(this.dirty ? 'dirty' : 'saved');
    this.schedule(0);
    return this.source;
  }

  /** Re-create a diagram that was deleted elsewhere, from the buffer. */
  async restoreDeleted() {
    await this.backend.create({ name: this.name, source: this.source }).then((doc) => {
      this.deleted = false;
      this.version = doc.version;
      this.savedSource = doc.source;
      this.setState(this.dirty ? 'dirty' : 'saved');
    });
  }

  dispose() {
    if (this.timer) this.opts.clearTimer(this.timer);
    this.disposed = true;
    this.listeners.clear();
  }

  /** Flush pending edits (before switching diagrams or closing the tab). */
  async flush() {
    if (this.dirty && !this.incoming && !this.deleted) await this.save();
  }
}
