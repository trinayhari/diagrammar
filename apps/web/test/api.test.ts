import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain JS test helper
import { startFakeApi } from '../scripts/fake-api.mjs';
import { ApiBackend, encodeName } from '../src/lib/backend/api';
import { detectBackend } from '../src/lib/backend';
import { ConflictError, ExistsError, NotFoundError, type BackendEvent } from '../src/lib/backend/types';
import { DiagramSession, type SessionEvent } from '../src/lib/session';
import { nodeEventSource, until } from './sse';

let api: { url: string; close: () => Promise<void>; agentEdit: (name: string, source: string) => unknown };
let b: ApiBackend;

beforeAll(async () => {
  api = await startFakeApi({ seed: { 'payments/checkout': 'title "Checkout"\na -> b\n' } });
  b = new ApiBackend({ base: api.url, eventSource: nodeEventSource });
});
afterAll(() => api.close());

describe('ApiBackend (against a fake flowdraft serve)', () => {
  it('is picked by detectBackend when /api/info answers', async () => {
    const detected = await detectBackend({ base: api.url });
    expect(detected.info).toMatchObject({ kind: 'api', version: 'fake-0.0.0', dir: '/tmp/fake-diagrams' });
    // No server (or a page that isn't the API): browser-only mode.
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      key: (i: number) => [...store.keys()][i] ?? null,
      get length() {
        return store.size;
      },
    };
    try {
      expect((await detectBackend({ base: 'http://127.0.0.1:9', timeoutMs: 300 })).info.kind).toBe('local');
      const html = async () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } });
      expect((await detectBackend({ fetch: html as typeof fetch })).info.kind).toBe('local');
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });

  it('lists, reads and saves with optimistic concurrency', async () => {
    expect((await b.list()).map((d) => d.name)).toContain('payments/checkout');
    const doc = await b.get('payments/checkout');
    expect(doc.source).toContain('Checkout');
    const r = await b.save('payments/checkout', doc.source + 'b -> c\n', doc.version);
    expect(r.version).not.toBe(doc.version);
    const err = await b.save('payments/checkout', 'stale\n', doc.version).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect(err.current.source).toContain('b -> c');
    await expect(b.get('nope')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('creates, renames, deletes and reads history', async () => {
    const doc = await b.create({ name: 'tmp/one', source: 'x\n' });
    expect(doc).toMatchObject({ name: 'tmp/one', source: 'x\n' });
    await expect(b.create({ name: 'tmp/one' })).rejects.toBeInstanceOf(ExistsError);
    await b.save('tmp/one', 'y\n', doc.version);
    const hist = await b.history('tmp/one');
    expect(hist.length).toBe(2);
    expect(await b.historySource('tmp/one', hist[hist.length - 1].id)).toBe('x\n');
    expect(await b.rename('tmp/one', 'tmp/two')).toBe('tmp/two');
    await b.remove('tmp/two');
    expect((await b.list()).some((d) => d.name.startsWith('tmp/'))).toBe(false);
  });

  it('streams change / rename / delete events over SSE', async () => {
    const seen: BackendEvent[] = [];
    const unsub = b.subscribe((e) => seen.push(e));
    await until(() => seen.some((e) => e.type === 'status'));
    await b.create({ name: 'sse', source: 'a\n' });
    await b.rename('sse', 'sse2');
    await b.remove('sse2');
    await until(() => seen.some((e) => e.type === 'delete'));
    expect(seen.filter((e) => e.type !== 'status').map((e) => e.type)).toEqual(['change', 'rename', 'delete']);
    expect(seen.find((e) => e.type === 'change')).toMatchObject({ name: 'sse', author: 'user' });
    unsub();
  });

  it('end to end: an agent edit reaches an open, clean session live', async () => {
    await b.create({ name: 'live', source: 'a: A\n' });
    const doc = await b.get('live');
    const s = new DiagramSession(b, doc, { autosaveMs: 10 });
    const events: SessionEvent[] = [];
    s.on((e) => events.push(e));
    const unsub = b.subscribe((e) => void s.handleEvent(e));
    await new Promise((r) => setTimeout(r, 50));
    // our own save echoes back over SSE and is ignored
    s.edit('a: A\nb: B\n');
    await until(() => s.state === 'saved' && !s.dirty);
    await new Promise((r) => setTimeout(r, 50));
    expect(events.some((e) => e.type === 'applied')).toBe(false);
    // the agent's edit is applied in place
    api.agentEdit('live', 'a: A\nb: B\nc: From the agent\n');
    await until(() => events.some((e) => e.type === 'applied'));
    expect(s.source).toBe('a: A\nb: B\nc: From the agent\n');
    expect(s.lastRemote?.author).toBe('agent');
    unsub();
    s.dispose();
  });

  it('keeps slashes in names when building URLs', () => {
    expect(encodeName('a b/c#d')).toBe('a%20b/c%23d');
    expect(b.exportUrl('x/y', 'png', 'dark')).toBe(`${api.url}/api/diagrams/x/y/export.png?theme=dark`);
  });

  it('loads icons and normalizes search results', async () => {
    expect(await b.icons.search('db')).toEqual(['lucide:database', 'logos:postgresql']);
    const icons = await b.icons.load(['lucide:database', 'bad']);
    expect(icons['lucide:database']).toMatchObject({ width: 24, height: 24 });
    expect(icons.bad).toBeNull();
  });
});
