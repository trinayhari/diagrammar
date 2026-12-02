/**
 * ApiBackend against the real `diagrammar serve` app (packages/cli), started in-process on a temp folder:
 * these are the contract tests between the editor and the server (docs/ARCHITECTURE.md, "HTTP API").
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, DiagramStore, startServer, type RunningServer } from '../../../packages/cli/src/index';
import { ApiBackend, encodeName } from '../src/lib/backend/api';
import { detectBackend } from '../src/lib/backend';
import { ConflictError, ExistsError, NotFoundError, type BackendEvent } from '../src/lib/backend/types';
import { DiagramSession, type SessionEvent } from '../src/lib/session';
import { nodeEventSource, until } from './sse';

let dir: string;
let store: DiagramStore;
let server: RunningServer;
let b: ApiBackend;

/** An agent's write, as the MCP server makes it (same store, author "agent"). */
const agentEdit = (name: string, source: string) => store.write(name, source, { author: 'agent' });

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'diagrammar-web-api-'));
  store = new DiagramStore(dir);
  await store.create('payments/checkout', 'title "Checkout"\na -> b\n', { author: 'user' });
  server = await startServer(createApp({ store, keepAliveMs: 1000 }), { port: 0, host: '127.0.0.1' });
  b = new ApiBackend({ base: server.url, eventSource: nodeEventSource });
});
afterAll(async () => {
  await server.close();
  await store.close();
  await rm(dir, { recursive: true, force: true });
});

describe('ApiBackend (against the real diagrammar serve)', () => {
  it('is picked by detectBackend when /api/info answers', async () => {
    const detected = await detectBackend({ base: server.url });
    expect(detected.info).toMatchObject({ kind: 'api', dir });
    expect(detected.info.mcpUrl).toBe(`${server.url}/mcp`);
    // No server (or a page that isn't the API): browser-only mode.
    const kv = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => kv.get(k) ?? null,
      setItem: (k: string, v: string) => void kv.set(k, v),
      removeItem: (k: string) => void kv.delete(k),
      key: (i: number) => [...kv.keys()][i] ?? null,
      get length() {
        return kv.size;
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

  it('creates (201 { name, version, updatedAt }), renames, deletes and reads history', async () => {
    const doc = await b.create({ name: 'tmp/one', source: 'x: X\n' });
    expect(doc).toMatchObject({ name: 'tmp/one', source: 'x: X\n' });
    expect(doc.version).toBe((await b.get('tmp/one')).version);
    await expect(b.create({ name: 'tmp/one' })).rejects.toBeInstanceOf(ExistsError);
    await b.save('tmp/one', 'y: Y\n', doc.version);
    const hist = await b.history('tmp/one');
    expect(hist.length).toBeGreaterThanOrEqual(1);
    expect(await b.historySource('tmp/one', hist[0].id)).toBe('y: Y\n');
    expect(await b.rename('tmp/one', 'tmp/two')).toBe('tmp/two');
    await b.remove('tmp/two');
    expect((await b.list()).some((d) => d.name.startsWith('tmp/'))).toBe(false);
  });

  it('creates from a template or the starter, reading the source back', async () => {
    const starter = await b.create({});
    expect(starter.name).toMatch(/^untitled/);
    expect(starter.source).toContain('direction');
    await b.remove(starter.name);
  });

  it('handles names whose last segment looks like a route (history, rename)', async () => {
    for (const name of ['notes/history', 'docs/rename']) {
      const doc = await b.create({ name, source: `title "${name}"\n` });
      expect((await b.get(name)).source).toBe(`title "${name}"\n`);
      await b.save(name, `title "${name}"\nq: Q\n`, doc.version);
      expect((await b.history(name)).length).toBeGreaterThan(0);
      await b.remove(name);
    }
  });

  it('streams change / rename / delete events over SSE', async () => {
    const seen: BackendEvent[] = [];
    const unsub = b.subscribe((e) => seen.push(e));
    await until(() => seen.some((e) => e.type === 'status'));
    await new Promise((r) => setTimeout(r, 50));
    await b.create({ name: 'sse', source: 'a: A\n' });
    await until(() => seen.some((e) => e.type === 'change'));
    await b.rename('sse', 'sse2');
    await until(() => seen.some((e) => e.type === 'rename'));
    await b.remove('sse2');
    await until(() => seen.some((e) => e.type === 'delete'));
    const types = seen.filter((e) => e.type !== 'status').map((e) => e.type);
    expect(types[0]).toBe('change');
    expect(types).toContain('rename');
    expect(types[types.length - 1]).toBe('delete');
    expect(seen.find((e) => e.type === 'change')).toMatchObject({ name: 'sse', author: 'user' });
    expect(seen.find((e) => e.type === 'rename')).toMatchObject({ from: 'sse', to: 'sse2' });
    unsub();
  });

  it('end to end: an agent edit reaches an open, clean session live; its own echo is ignored', async () => {
    await b.create({ name: 'live', source: 'a: A\n' });
    const doc = await b.get('live');
    const s = new DiagramSession(b, doc, { autosaveMs: 10 });
    const events: SessionEvent[] = [];
    s.on((e) => events.push(e));
    const seen: BackendEvent[] = [];
    const unsub = b.subscribe((e) => {
      seen.push(e);
      void s.handleEvent(e);
    });
    await until(() => seen.some((e) => e.type === 'status'));
    s.edit('a: A\nb: B\n');
    await until(() => s.state === 'saved' && !s.dirty);
    await new Promise((r) => setTimeout(r, 100));
    expect(events.some((e) => e.type === 'applied')).toBe(false);
    await agentEdit('live', 'a: A\nb: B\nc: From the agent\n');
    await until(() => events.some((e) => e.type === 'applied'));
    expect(s.source).toBe('a: A\nb: B\nc: From the agent\n');
    expect(s.lastRemote?.author).toBe('agent');
    // the agent restores the person's earlier version (same content hash as a version this session saved)
    await agentEdit('live', 'a: A\nb: B\n');
    await until(() => s.source === 'a: A\nb: B\n');
    unsub();
    s.dispose();
  });

  it('encodes names as one segment and builds export URLs', () => {
    expect(encodeName('payments/checkout')).toBe('payments%2Fcheckout');
    expect(b.exportUrl('x/y', 'png', 'dark')).toBe(`${server.url}/api/diagrams/x%2Fy/export.png?theme=dark`);
  });

  it('searches icons ({ icons: [{ name: "prefix:name", set }] }) and loads them', async () => {
    const found = await b.icons.search('lambda', 5);
    expect(found[0]).toBe('aws:lambda');
    expect(found.every((n) => /^[a-z0-9-]+:[a-z0-9-]+$/.test(n))).toBe(true);
    const icons = await b.icons.load(['logos:aws-lambda', 'azure:functions', 'lucide:nope-not-an-icon', 'bad']);
    expect(icons['logos:aws-lambda']?.body).toContain('<');
    expect(icons['azure:functions']?.body).toContain('linearGradient');
    expect(icons['lucide:nope-not-an-icon']).toBeNull();
    expect(icons.bad).toBeNull();
  });
});
