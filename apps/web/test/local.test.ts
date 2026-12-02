import { describe, expect, it } from 'vitest';
import { ConflictError, ExistsError, NotFoundError } from '../src/lib/backend/types';
import { HISTORY_LIMIT, LocalBackend, memoryKV, memorySnapshots, type LocalBackendOptions } from '../src/lib/backend/local';

function make(opts: { now?: () => number; channel?: LocalBackendOptions['channel']; kv?: ReturnType<typeof memoryKV>; snaps?: ReturnType<typeof memorySnapshots> } = {}) {
  return new LocalBackend({ kv: opts.kv ?? memoryKV(), snapshots: opts.snaps ?? memorySnapshots(), icons: { load: async () => ({}), search: async () => [] }, channel: opts.channel ?? null, now: opts.now });
}

describe('LocalBackend', () => {
  it('creates, lists, reads and saves diagrams with content versions', async () => {
    const b = make();
    const doc = await b.create({ name: 'payments/checkout', template: 'flowchart' });
    expect(doc.source).toMatch(/Refund request/);
    await expect(b.create({ name: 'payments/checkout' })).rejects.toBeInstanceOf(ExistsError);
    const auto = await b.create({});
    expect(auto.name).toBe('untitled');
    expect((await b.create({})).name).toBe('untitled-2');
    const list = await b.list();
    expect(list.map((d) => d.name)).toEqual(['payments/checkout', 'untitled', 'untitled-2']);
    expect(list[0]).toMatchObject({ title: 'Refund request — decision flow', nodeCount: 14 });
    const saved = await b.save('untitled', 'a -> b\n', auto.version);
    expect(saved.version).not.toBe(auto.version);
    expect((await b.get('untitled')).source).toBe('a -> b\n');
    await expect(b.get('nope')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('rejects stale saves with the current content (409)', async () => {
    const b = make();
    const doc = await b.create({ name: 'x', source: 'a\n' });
    await b.save('x', 'b\n', doc.version);
    const err = await b.save('x', 'c\n', doc.version).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect(err.current.source).toBe('b\n');
  });

  it('renames and deletes, carrying history along', async () => {
    const b = make();
    await b.create({ name: 'a', source: 'x\n' });
    expect(await b.rename('a', 'folder/b c')).toBe('folder/b-c');
    expect((await b.history('folder/b-c')).length).toBe(1);
    await b.remove('folder/b-c');
    expect(await b.list()).toEqual([]);
  });

  it('keeps the last 50 snapshots, coalescing bursts by the same author', async () => {
    let t = 0;
    const b = make({ now: () => t });
    const doc = await b.create({ name: 'd', source: 'a\n' });
    let v = doc.version;
    // a burst of saves within a minute → one snapshot after "Created"
    for (let i = 0; i < 5; i++) {
      t += 1000;
      v = (await b.save('d', `a\nn${i}\n`, v)).version;
    }
    let h = await b.history('d');
    expect(h.map((e) => e.summary)).toEqual(['Added 1 node', 'Created']);
    expect(await b.historySource('d', h[0].id)).toBe('a\nn4\n');
    // spaced-out saves each get a snapshot, capped at the limit
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) {
      t += 120_000;
      v = (await b.save('d', `a\nm${i}\n`, v)).version;
    }
    h = await b.history('d');
    expect(h.length).toBe(HISTORY_LIMIT);
    expect(await b.historySource('d', h[0].id)).toBe(`a\nm${HISTORY_LIMIT + 4}\n`);
  });

  it('tells other tabs about changes over the channel', async () => {
    const listeners: Array<(e: MessageEvent) => void> = [];
    const bus = () => {
      const ch = {
        onmessage: null as ((e: MessageEvent) => void) | null,
        postMessage: (m: unknown) => listeners.forEach((l) => l({ data: m } as MessageEvent)),
      };
      listeners.push((e) => ch.onmessage?.(e));
      return ch;
    };
    const kv = memoryKV();
    const snaps = memorySnapshots();
    const tab1 = make({ kv, snaps, channel: bus() });
    const tab2 = make({ kv, snaps, channel: bus() });
    const seen1: string[] = [];
    const seen2: string[] = [];
    tab1.subscribe((e) => seen1.push(e.type));
    tab2.subscribe((e) => seen2.push(e.type));
    await tab1.create({ name: 'z', source: 'a\n' });
    await tab1.remove('z');
    expect(seen1).toEqual([]); // not echoed to the tab that made the change
    expect(seen2).toEqual(['change', 'delete']);
  });
});
