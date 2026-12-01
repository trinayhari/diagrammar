import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConflictError, ExistsError, InvalidNameError, NotFoundError } from '../src/errors.js';
import { DiagramStore, contentVersion, normalizeName, summarizeChange, type ChangeEvent } from '../src/store.js';
import { SAMPLE, tempDir, until } from './helpers.js';

let dir: string;
let cleanup: () => Promise<void>;
let store: DiagramStore;

beforeEach(async () => {
  ({ dir, cleanup } = await tempDir());
  store = new DiagramStore(dir);
});
afterEach(async () => {
  await store.close();
  await cleanup();
});

describe('names', () => {
  it('accepts paths and normalizes extensions', () => {
    expect(normalizeName('checkout')).toBe('checkout');
    expect(normalizeName('payments/checkout-flow_v2')).toBe('payments/checkout-flow_v2');
    expect(normalizeName('./Payments/Checkout.dg')).toBe('Payments/Checkout');
  });

  it.each(['', '../etc/passwd', 'a/../../b', '/abs', 'a//b', '.hidden', 'a/.diagrammar', 'has space', 'a\\..\\b', 'x'.repeat(201), '-leading'])(
    'rejects %j',
    (name) => {
      expect(() => normalizeName(name)).toThrow(InvalidNameError);
    },
  );

  it('rejects traversal on every operation', async () => {
    await expect(store.write('../outside', 'a')).rejects.toThrow(InvalidNameError);
    await expect(store.read('../../etc/passwd')).rejects.toThrow(InvalidNameError);
    await expect(store.rename('x', '../y')).rejects.toThrow(InvalidNameError);
    await expect(store.historyEntry('a', '../../x')).rejects.toThrow(NotFoundError);
    expect(existsSync(join(dir, '..', 'outside.dg'))).toBe(false);
  });
});

describe('CRUD', () => {
  it('creates, reads, lists, writes, renames and deletes', async () => {
    const created = await store.create('shop/main', SAMPLE, { author: 'agent' });
    expect(created.version).toBe(contentVersion(SAMPLE));
    expect(await readFile(join(dir, 'shop', 'main.dg'), 'utf8')).toBe(SAMPLE);
    await expect(store.create('shop/main', 'a')).rejects.toThrow(ExistsError);

    const file = await store.read('shop/main');
    expect(file).toMatchObject({ name: 'shop/main', source: SAMPLE, version: created.version, lastAuthor: 'agent' });

    await store.write('other', 'a -> b');
    const list = await store.list();
    expect(list.map((d) => d.name)).toEqual(['other', 'shop/main']);
    expect(list[1]).toMatchObject({ title: 'Shop', nodeCount: 3 });
    expect(list[0].title).toBeNull();

    const w = await store.write('shop/main', SAMPLE + 'api -> cache\n', { baseVersion: created.version });
    expect(w.changed).toBe(true);
    const same = await store.write('shop/main', SAMPLE + 'api -> cache\n');
    expect(same.changed).toBe(false);

    await store.rename('shop/main', 'shop/renamed');
    expect(existsSync(join(dir, 'shop', 'main.dg'))).toBe(false);
    expect((await store.read('shop/renamed')).source).toContain('cache');
    expect((await store.history('shop/renamed')).length).toBe(2);
    await expect(store.rename('other', 'shop/renamed')).rejects.toThrow(ExistsError);

    await store.delete('shop/renamed');
    await expect(store.read('shop/renamed')).rejects.toThrow(NotFoundError);
    await expect(store.delete('shop/renamed')).rejects.toThrow(NotFoundError);
  });

  it('ignores dot folders and non-.dg files when listing', async () => {
    await store.write('a', 'a');
    await writeFile(join(dir, 'notes.txt'), 'x');
    await mkdir(join(dir, '.git'), { recursive: true });
    await writeFile(join(dir, '.git', 'x.dg'), 'x');
    expect((await store.list()).map((d) => d.name)).toEqual(['a']);
  });
});

describe('conflicts', () => {
  it('rejects a stale baseVersion with the current source', async () => {
    const v1 = (await store.write('d', 'a -> b')).version;
    const v2 = (await store.write('d', 'a -> c', { baseVersion: v1 })).version;
    const err = await store.write('d', 'a -> d', { baseVersion: v1 }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect(err.status).toBe(409);
    expect(err.current).toEqual({ source: 'a -> c', version: v2 });
    expect(err.hint).toMatch(/re-apply/i);
    expect((await store.read('d')).source).toBe('a -> c');
  });

  it('accepts a stale baseVersion when the result is identical', async () => {
    const v1 = (await store.write('d', 'a -> b')).version;
    await store.write('d', 'a -> c');
    await expect(store.write('d', 'a -> c', { baseVersion: v1 })).resolves.toMatchObject({ changed: false });
  });

  it('serializes concurrent writes so exactly one wins per version', async () => {
    const v1 = (await store.write('d', 'start')).version;
    const results = await Promise.allSettled(['x', 'y', 'z'].map((s) => store.write('d', s, { baseVersion: v1 })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected' && r.reason instanceof ConflictError)).toHaveLength(2);
  });
});

describe('history', () => {
  it('coalesces rapid user saves but snapshots every agent save', async () => {
    await store.write('d', 'a', { author: 'user' });
    await store.write('d', 'a -> b', { author: 'user' });
    await store.write('d', 'a -> b -> c', { author: 'user' });
    let h = await store.history('d');
    expect(h).toHaveLength(1);
    expect(h[0].author).toBe('user');
    expect(await store.historyEntry('d', h[0].id)).toBe('a -> b -> c');

    await store.write('d', 'x', { author: 'agent' });
    await store.write('d', 'x -> y', { author: 'agent' });
    h = await store.history('d');
    expect(h.map((e) => e.author)).toEqual(['agent', 'agent', 'user']);

    // A user save after an agent save starts a new snapshot even within the window.
    await store.write('d', 'x -> z', { author: 'user' });
    expect((await store.history('d')).map((e) => e.author)).toEqual(['user', 'agent', 'agent', 'user']);
  });

  it('starts a new user snapshot after the coalescing window', async () => {
    const s = new DiagramStore(dir, { coalesceMs: 30 });
    await s.write('d', 'a', { author: 'user' });
    await new Promise((r) => setTimeout(r, 50));
    await s.write('d', 'b', { author: 'user' });
    expect(await s.history('d')).toHaveLength(2);
  });

  it('stores snapshots as <timestamp>-<author>.dg and caps them', async () => {
    const s = new DiagramStore(dir, { historyLimit: 5 });
    for (let i = 0; i < 8; i++) await s.write('cap', `n${i}`, { author: 'agent' });
    const files = await readdir(join(dir, '.diagrammar', 'history', 'cap'));
    expect(files).toHaveLength(5);
    expect(files.every((f) => /^\d{8}T\d{9}Z-agent\.dg$/.test(f))).toBe(true);
    const h = await s.history('cap');
    expect(await s.historyEntry('cap', h[0].id)).toBe('n7');
    expect(await s.historyEntry('cap', h[4].id)).toBe('n3');
  });

  it('summarizes what changed and restores old versions', async () => {
    await store.write('d', SAMPLE, { author: 'agent' });
    await store.write('d', SAMPLE + 'api -> cache\n', { author: 'agent' });
    const h = await store.history('d');
    expect(h[1].summary).toBe('created: 3 nodes, 2 edges');
    expect(h[0].summary).toBe('added node cache; added edge api->cache');
    const r = await store.restore('d', h[1].id, { author: 'agent' });
    expect(r.changed).toBe(true);
    expect((await store.read('d')).source).toBe(SAMPLE);
    expect(await store.history('d')).toHaveLength(3);
  });

  it('keeps history after delete so a restore brings the diagram back', async () => {
    await store.write('gone', 'a -> b', { author: 'agent' });
    const [entry] = await store.history('gone');
    await store.delete('gone');
    await store.restore('gone', entry.id);
    expect((await store.read('gone')).source).toBe('a -> b');
  });

  it('records a change made on disk before deleting, so nothing is lost', async () => {
    await store.write('gone2', 'a -> b', { author: 'agent' });
    // edited in a text editor while nothing watched the folder
    await writeFile(store.pathOf('gone2'), 'a -> b -> c\n');
    await store.delete('gone2');
    const entries = await store.history('gone2');
    expect(entries.map((e) => e.author)).toEqual(['external', 'agent']);
    await store.restore('gone2', entries[0].id);
    expect((await store.read('gone2')).source).toBe('a -> b -> c\n');
    // restoring the newest entry and deleting again adds nothing: history already ends with that source
    await store.delete('gone2');
    expect(await store.history('gone2')).toHaveLength(2);
  });
});

describe('summarizeChange', () => {
  it('describes moves, relabels and plain edits', () => {
    expect(summarizeChange('a: A\nb', 'a: Alpha\nb')).toBe('relabeled a');
    // long lists say how many more, so "relabeled a, b, c" isn't read as all of them
    expect(summarizeChange('a\nb\nc\nd\ne', 'a: 1\nb: 2\nc: 3\nd: 4\ne: 5')).toBe('relabeled a, b, c +2 more');
    expect(summarizeChange('a\nb', 'a\nb\nlayout {\n  a: 10, 20\n}')).toBe('moved a');
    expect(summarizeChange('a\n# c1', 'a\n# c2')).toBe('edited 1 line');
    expect(summarizeChange('a [icon: x]\nb\na -> b', 'a [icon: y, color: red]\nb\na -> b: hi [style: dashed]')).toBe(
      'relabeled edge a->b; changed node a (icon, color); changed edge a->b (style)',
    );
  });

  it('describes moves between groups, group relabels and arrow changes', () => {
    const before = 'group g "G" {\n  a\n}\ngroup h "H" {\n  b\n}\nc\na -> b\nb -> c';
    const after = 'group g "Gee" {\n  c\n}\ngroup h "H" {\n  b\n  a\n}\na ..> b\nb -> c';
    expect(summarizeChange(before, after)).toBe('relabeled group g; moved c into g, a into h; changed arrow a->b');
    expect(summarizeChange('group g {\n  a\n}', 'group g {\n}\na')).toBe('moved a to top level');
  });
});

describe('watcher', () => {
  it('emits external changes, ignores our own writes, and sees deletes', async () => {
    await store.write('mine', 'a -> b');
    await store.watch();
    const events: Array<{ type: string; e: unknown }> = [];
    store.on('change', (e) => events.push({ type: 'change', e }));
    store.on('delete', (e) => events.push({ type: 'delete', e }));

    await store.write('mine', 'a -> c', { author: 'user' });
    expect(events).toEqual([{ type: 'change', e: expect.objectContaining({ name: 'mine', author: 'user' }) }]);

    // Another process (or a text editor) writes a file.
    await mkdir(join(dir, 'ext'), { recursive: true });
    await writeFile(join(dir, 'ext', 'theirs.dg'), 'x -> y');
    const ext = await until(() => events.find((x) => x.type === 'change' && (x.e as ChangeEvent).name === 'ext/theirs'), 5000, 'external add');
    expect(ext.e).toEqual({ name: 'ext/theirs', version: contentVersion('x -> y'), author: 'external' });
    expect((await store.history('ext/theirs'))[0].author).toBe('external');

    await writeFile(join(dir, 'mine.dg'), 'edited elsewhere');
    await until(() => events.find((x) => (x.e as ChangeEvent).author === 'external' && (x.e as ChangeEvent).name === 'mine'), 5000, 'external change');

    await unlink(join(dir, 'ext', 'theirs.dg'));
    await until(() => events.find((x) => x.type === 'delete'), 5000, 'external delete');
    expect(events.find((x) => x.type === 'delete')!.e).toEqual({ name: 'ext/theirs' });

    // Our own writes after the watcher saw them never come back as "external".
    await new Promise((r) => setTimeout(r, 300));
    const own = events.filter((x) => (x.e as ChangeEvent).name === 'mine');
    expect(own.map((x) => (x.e as ChangeEvent).author)).toEqual(['user', 'external']);
  });

  it('does not report our own deletes and renames as external', async () => {
    await store.write('a', 'a');
    await store.watch();
    const events: string[] = [];
    store.on('change', (e) => events.push(`change:${e.name}:${e.author}`));
    store.on('delete', (e) => events.push(`delete:${e.name}`));
    store.on('rename', (e) => events.push(`rename:${e.from}:${e.to}`));
    await store.rename('a', 'b');
    await store.delete('b');
    await new Promise((r) => setTimeout(r, 400));
    expect(events).toEqual(['rename:a:b', 'delete:b']);
  });

  it('treats an atomic save by another editor (write temp, rename over) as a change', async () => {
    await store.write('d', 'one');
    await store.watch();
    const events: ChangeEvent[] = [];
    store.on('change', (e) => events.push(e));
    await writeFile(join(dir, '.d.dg.swp'), 'two');
    await rename(join(dir, '.d.dg.swp'), join(dir, 'd.dg'));
    await until(() => events.length, 5000, 'atomic save');
    expect(events[0]).toMatchObject({ name: 'd', author: 'external', version: contentVersion('two') });
  });

  it('credits writes by another Diagrammar process on the same folder to their real author', async () => {
    await store.write('shared', 'a');
    await store.watch();
    const events: ChangeEvent[] = [];
    store.on('change', (e) => events.push(e));
    // "diagrammar mcp" in another process, next to this "diagrammar serve".
    const other = new DiagramStore(dir);
    await other.write('shared', 'a -> b', { author: 'agent' });
    await until(() => events.length, 5000, 'change from the other process');
    expect(events[0]).toMatchObject({ name: 'shared', author: 'agent' });
    const history = await store.history('shared');
    expect(history.map((h) => h.author)).toEqual(['agent', 'user']); // no extra "external" snapshot
  });
});

describe('workspaces from before the FlowDraft → Diagrammar rename', () => {
  it('reads, lists and saves legacy .fd files in place, and writes new diagrams as .dg', async () => {
    await mkdir(join(dir, 'old'), { recursive: true });
    await writeFile(join(dir, 'old', 'flow.fd'), 'a -> b');
    expect(normalizeName('old/flow.fd')).toBe('old/flow');
    expect((await store.list()).map((d) => d.name)).toEqual(['old/flow']);
    const doc = await store.read('old/flow');
    expect(doc.source).toBe('a -> b');
    await store.write('old/flow', 'a -> c', { baseVersion: doc.version });
    expect(await readFile(join(dir, 'old', 'flow.fd'), 'utf8')).toBe('a -> c');
    expect(existsSync(join(dir, 'old', 'flow.dg'))).toBe(false);
    await store.create('fresh', 'x -> y');
    expect(existsSync(join(dir, 'fresh.dg'))).toBe(true);
    await expect(store.create('old/flow', 'z')).rejects.toThrow(ExistsError);
    // renaming moves it to a .dg file; deleting removes the .fd
    await store.rename('old/flow', 'renamed');
    expect(existsSync(join(dir, 'renamed.dg'))).toBe(true);
    expect(existsSync(join(dir, 'old', 'flow.fd'))).toBe(false);
    await writeFile(join(dir, 'gone.fd'), 'q');
    await store.delete('gone');
    expect(existsSync(join(dir, 'gone.fd'))).toBe(false);
  });

  it('prefers x.dg over a leftover x.fd and lists the name once', async () => {
    await writeFile(join(dir, 'x.fd'), 'old');
    await writeFile(join(dir, 'x.dg'), 'new');
    expect((await store.list()).map((d) => d.name)).toEqual(['x']);
    expect((await store.read('x')).source).toBe('new');
  });

  it('moves .flowdraft/ to .diagrammar/ and keeps reading its .fd snapshots', async () => {
    const legacy = join(dir, '.flowdraft', 'history', 'shop');
    await mkdir(legacy, { recursive: true });
    await writeFile(join(legacy, '20261130T120000000Z-user.fd'), 'a -> b');
    await writeFile(join(dir, 'shop.fd'), 'a -> b -> c');
    const s = new DiagramStore(dir);
    try {
      expect(existsSync(join(dir, '.flowdraft'))).toBe(false);
      expect(existsSync(join(dir, '.diagrammar', 'history', 'shop', '20261130T120000000Z-user.fd'))).toBe(true);
      expect(await s.historyEntry('shop', '20261130T120000000Z-user')).toBe('a -> b');
      await s.write('shop', 'a -> d', { author: 'agent' });
      const entries = await s.history('shop');
      expect(entries.map((e) => e.author)).toEqual(['agent', 'user']);
      const files = await readdir(join(dir, '.diagrammar', 'history', 'shop'));
      expect(files.filter((f) => f.endsWith('.dg'))).toHaveLength(1);
    } finally {
      await s.close();
    }
  });

  it('leaves .flowdraft/ alone when .diagrammar/ already exists', async () => {
    await mkdir(join(dir, '.flowdraft'), { recursive: true });
    await mkdir(join(dir, '.diagrammar'), { recursive: true });
    const s = new DiagramStore(dir);
    expect(existsSync(join(dir, '.flowdraft'))).toBe(true);
    await s.close();
  });

  it('watches legacy .fd files too', async () => {
    await store.watch();
    const events: ChangeEvent[] = [];
    store.on('change', (e) => events.push(e));
    await writeFile(join(dir, 'legacy.fd'), 'x -> y');
    await until(() => events.find((e) => e.name === 'legacy'), 5000, 'legacy add');
  });
});
