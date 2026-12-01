import { describe, expect, it } from 'vitest';
import { LocalBackend, memoryKV, memorySnapshots } from '../src/lib/backend/local';
import { DiagramSession, type SessionEvent } from '../src/lib/session';

/** Manual timers so autosave is deterministic. */
function timers() {
  const q: Array<{ fn: () => void; ms: number }> = [];
  return {
    setTimer: (fn: () => void, ms: number) => {
      const t = { fn, ms };
      q.push(t);
      return t;
    },
    clearTimer: (t: unknown) => {
      const i = q.indexOf(t as (typeof q)[number]);
      if (i >= 0) q.splice(i, 1);
    },
    pending: () => q.length,
    lastMs: () => q[q.length - 1]?.ms,
    async flush() {
      while (q.length) {
        q.shift()!.fn();
        await new Promise((r) => setTimeout(r, 0));
      }
    },
  };
}

async function setup(source = 'a: A\nb: B\na -> b\n') {
  const backend = new LocalBackend({ kv: memoryKV(), snapshots: memorySnapshots(), icons: { load: async () => ({}), search: async () => [] }, channel: null });
  const doc = await backend.create({ name: 'd', source });
  const t = timers();
  const s = new DiagramSession(backend, doc, { autosaveMs: 600, ...t });
  const events: SessionEvent[] = [];
  s.on((e) => events.push(e));
  return { backend, s, t, events, doc };
}

/** Simulate another writer (an agent): save behind the session's back and send the change event. */
async function agentWrites(backend: LocalBackend, s: DiagramSession, source: string) {
  const cur = await backend.get('d');
  const r = await backend.save('d', source, cur.version, 'agent');
  await s.handleEvent({ type: 'change', name: 'd', version: r.version, author: 'agent' });
  return r;
}

describe('DiagramSession autosave', () => {
  it('debounces edits into one save with baseVersion', async () => {
    const { s, t, backend } = await setup();
    s.edit('a: A\n');
    s.edit('a: Al\n');
    s.edit('a: Alpha\n');
    expect(s.state).toBe('dirty');
    expect(t.pending()).toBe(1);
    expect(t.lastMs()).toBe(600);
    await t.flush();
    expect(s.state).toBe('saved');
    expect((await backend.get('d')).source).toBe('a: Alpha\n');
    expect(s.version).toBe((await backend.get('d')).version);
  });

  it('ignores the echo of its own save', async () => {
    const { s, t, events } = await setup();
    s.edit('x\n');
    await t.flush();
    await s.handleEvent({ type: 'change', name: 'd', version: s.version!, author: 'user' });
    expect(events.some((e) => e.type === 'applied')).toBe(false);
  });
});

describe('DiagramSession remote changes', () => {
  it('applies a remote change in place when the buffer is clean', async () => {
    const { s, backend, events } = await setup();
    await agentWrites(backend, s, 'a: A\nb: B\nc: C\na -> b\n');
    const applied = events.find((e) => e.type === 'applied');
    expect(applied).toMatchObject({ type: 'applied', author: 'agent', source: 'a: A\nb: B\nc: C\na -> b\n' });
    expect(s.dirty).toBe(false);
    expect(s.lastRemote?.author).toBe('agent');
  });

  it('offers a merge when the buffer is dirty and the changes do not overlap', async () => {
    const { s, backend, t } = await setup('a: A\nb: B\n\na -> b\n');
    s.edit('a: Alpha\nb: B\n\na -> b\n');
    await agentWrites(backend, s, 'a: A\nb: B\n\na -> b\nb -> c\n');
    expect(s.incoming).toMatchObject({ author: 'agent', reason: 'remote', merged: 'a: Alpha\nb: B\n\na -> b\nb -> c\n' });
    // autosave is paused while the banner is up
    await t.flush();
    expect((await backend.get('d')).source).toBe('a: A\nb: B\n\na -> b\nb -> c\n');
    expect(s.resolve('merge')).toBe('a: Alpha\nb: B\n\na -> b\nb -> c\n');
    await t.flush();
    expect((await backend.get('d')).source).toBe('a: Alpha\nb: B\n\na -> b\nb -> c\n');
    expect(s.state).toBe('saved');
  });

  it('keep mine overwrites theirs; take theirs drops mine', async () => {
    const a = await setup('x: 1\n');
    a.s.edit('x: mine\n');
    await agentWrites(a.backend, a.s, 'x: theirs\n');
    expect(a.s.incoming?.merged).toBeUndefined(); // same line: conflict
    a.s.resolve('mine');
    await a.t.flush();
    expect((await a.backend.get('d')).source).toBe('x: mine\n');

    const b = await setup('x: 1\n');
    b.s.edit('x: mine\n');
    await agentWrites(b.backend, b.s, 'x: theirs\n');
    expect(b.s.resolve('theirs')).toBe('x: theirs\n');
    expect(b.s.dirty).toBe(false);
  });

  it('handles a 409 on save by offering the server version', async () => {
    const { s, backend, t } = await setup('x: 1\ny: 2\n');
    // someone saves without the session hearing about it (no event)
    const cur = await backend.get('d');
    await backend.save('d', 'x: 1\ny: 2\nz: 3\n', cur.version, 'agent');
    s.edit('x: one\ny: 2\n');
    await t.flush();
    expect(s.incoming).toMatchObject({ reason: 'conflict', merged: 'x: one\ny: 2\nz: 3\n' });
    s.resolve('merge');
    await t.flush();
    expect((await backend.get('d')).source).toBe('x: one\ny: 2\nz: 3\n');
  });

  it('adopts the server version when a 409 carries identical content', async () => {
    const { s, backend, t } = await setup('x\n');
    const cur = await backend.get('d');
    await backend.save('d', 'y\n', cur.version, 'agent');
    s.edit('y\n');
    await t.flush();
    expect(s.incoming).toBeUndefined();
    expect(s.state).toBe('saved');
  });

  it('follows renames and flags deletes', async () => {
    const { s, events } = await setup();
    await s.handleEvent({ type: 'rename', from: 'd', to: 'e' });
    expect(s.name).toBe('e');
    expect(events.find((e) => e.type === 'renamed')).toEqual({ type: 'renamed', from: 'd', to: 'e' });
    await s.handleEvent({ type: 'delete', name: 'e' });
    expect(s.deleted).toBe(true);
  });
});
