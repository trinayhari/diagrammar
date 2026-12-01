/**
 * One undo history of whole sources, shared by the code pane and the canvas, so Cmd+Z undoes the last change
 * wherever it was made. Typing bursts coalesce into one step.
 */
export interface UndoEntry {
  source: string;
  /** Selection to restore with this state (element keys), when it came from the canvas. */
  selection?: string[];
}

export class UndoStack {
  private past: UndoEntry[] = [];
  private future: UndoEntry[] = [];
  private lastKey: string | null = null;
  private lastAt = 0;

  constructor(
    private present: UndoEntry,
    private limit = 200,
    private coalesceMs = 900,
  ) {}

  get current() {
    return this.present;
  }
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }

  /** Start over (e.g. when another diagram is opened). */
  reset(source: string) {
    this.past = [];
    this.future = [];
    this.present = { source };
    this.lastKey = null;
  }

  /**
   * Record a new state. Consecutive changes with the same `coalesce` key within the coalescing window
   * (typing, nudging with arrow keys) become a single undo step.
   */
  push(entry: UndoEntry, opts: { coalesce?: string; now?: number } = {}) {
    if (entry.source === this.present.source) return;
    const now = opts.now ?? Date.now();
    const merge = opts.coalesce && opts.coalesce === this.lastKey && now - this.lastAt < this.coalesceMs && this.past.length > 0;
    if (!merge) {
      this.past.push(this.present);
      if (this.past.length > this.limit) this.past.shift();
    }
    this.present = entry;
    this.future = [];
    this.lastKey = opts.coalesce ?? null;
    this.lastAt = now;
  }

  /** Replace the current state without making an undo step. */
  replacePresent(source: string) {
    this.present = { ...this.present, source };
    this.lastKey = null;
  }

  /**
   * Someone else changed the document from `before` to `after` (an agent, another tab). That change is not
   * an undo step of ours, and undoing our own earlier steps must not revert it: every state in the history
   * is rebased onto it with a three-way merge. Where a state can't be rebased (it overlaps their change),
   * history stops there, so undo never resurrects what they replaced.
   */
  rebase(before: string, after: string, merge: (base: string, mine: string, theirs: string) => string | null) {
    const map = (list: UndoEntry[], newestFirst: boolean) => {
      const ordered = newestFirst ? [...list].reverse() : list;
      const out: UndoEntry[] = [];
      for (const e of ordered) {
        const s = merge(before, e.source, after);
        if (s === null) break;
        out.push({ ...e, source: s });
      }
      return newestFirst ? out.reverse() : out;
    };
    // past is oldest → newest, so walk it from the newest end; future's last entry is the next redo.
    this.past = map(this.past, true);
    this.future = map(this.future, true);
    this.present = { ...this.present, source: after };
    this.lastKey = null;
  }

  undo(): UndoEntry | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(this.present);
    this.present = prev;
    this.lastKey = null;
    return prev;
  }

  redo(): UndoEntry | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(this.present);
    this.present = next;
    this.lastKey = null;
    return next;
  }
}
