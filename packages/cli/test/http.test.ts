import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EXAMPLES } from '@diagrammar/core';
import { API_BODY_MAX, IMPORT_BODY_MAX, createApp } from '../src/http.js';
import { launchCommand } from '../src/paths.js';

import { DiagramStore } from '../src/store.js';
import { SAMPLE, tempDir } from './helpers.js';

let dir: string;
let cleanup: () => Promise<void>;
let store: DiagramStore;
let app: ReturnType<typeof createApp>;
let webDir: string;

const req = (path: string, init?: RequestInit & { json?: unknown }) => {
  const { json, ...rest } = init ?? {};
  return app.request(path, {
    ...rest,
    ...(json !== undefined ? { body: JSON.stringify(json), headers: { 'Content-Type': 'application/json', ...(rest.headers ?? {}) } } : {}),
  });
};

beforeAll(async () => {
  ({ dir, cleanup } = await tempDir());
  webDir = join(dir, '_web');
  store = new DiagramStore(join(dir, 'ws'));
  app = createApp({ store, webDir: join(webDir, 'missing'), keepAliveMs: 200 });
});
afterAll(async () => {
  await store.close();
  await cleanup();
});

describe('diagrams API', () => {
  beforeEach(async () => {
    for (const d of await store.list()) await store.delete(d.name);
  });

  it('creates, lists, reads, updates, renames and deletes', async () => {
    let res = await req('/api/diagrams', { method: 'POST', json: { name: 'shop/main', source: SAMPLE } });
    expect(res.status).toBe(201);
    const created = await res.json();
    expect(created).toMatchObject({ name: 'shop/main', version: expect.any(String), updatedAt: expect.any(String) });

    res = await req('/api/diagrams', { method: 'POST', json: { name: 'shop/main', source: 'a' } });
    expect(res.status).toBe(409);

    res = await req('/api/diagrams');
    expect(await res.json()).toEqual({ diagrams: [{ name: 'shop/main', title: 'Shop', updatedAt: expect.any(String), nodeCount: 3 }] });

    for (const path of ['/api/diagrams/shop/main', '/api/diagrams/shop%2Fmain']) {
      res = await req(path);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ name: 'shop/main', source: SAMPLE, version: created.version, updatedAt: expect.any(String) });
    }

    res = await req('/api/diagrams/shop/main', { method: 'PUT', json: { source: SAMPLE + 'api -> cache\n', baseVersion: created.version } });
    expect(res.status).toBe(200);
    const updated = await res.json();
    expect(updated.version).not.toBe(created.version);

    res = await req('/api/diagrams/shop/main', { method: 'PUT', json: { source: 'stale', baseVersion: created.version } });
    expect(res.status).toBe(409);
    const conflict = await res.json();
    expect(conflict.error).toMatch(/changed since/);
    expect(conflict.current).toEqual({ source: SAMPLE + 'api -> cache\n', version: updated.version });

    res = await req('/api/diagrams/shop/main/rename', { method: 'POST', json: { newName: 'shop/renamed' } });
    expect(await res.json()).toEqual({ name: 'shop/renamed' });
    expect((await req('/api/diagrams/shop/main')).status).toBe(404);

    res = await req('/api/diagrams/shop/renamed', { method: 'DELETE' });
    expect(await res.json()).toEqual({ ok: true });
    expect((await req('/api/diagrams/shop/renamed', { method: 'DELETE' })).status).toBe(404);
  });

  it('creates from templates with generated names', async () => {
    let res = await req('/api/diagrams', { method: 'POST', json: { template: 'kubernetes' } });
    expect(await res.json()).toMatchObject({ name: 'kubernetes' });
    res = await req('/api/diagrams', { method: 'POST', json: { template: 'kubernetes' } });
    expect(await res.json()).toMatchObject({ name: 'kubernetes-2' });
    expect((await store.read('kubernetes-2')).source).toBe(EXAMPLES.kubernetes.source);
    res = await req('/api/diagrams', { method: 'POST', json: {} });
    expect(await res.json()).toMatchObject({ name: 'untitled' });
    res = await req('/api/diagrams', { method: 'POST', json: { template: 'nope' } });
    expect(res.status).toBe(400);
    expect((await res.json()).hint).toMatch(/web-app/);
  });

  it('upserts on PUT and records the author', async () => {
    const res = await req('/api/diagrams/new-one', { method: 'PUT', json: { source: 'a -> b', author: 'agent' } });
    expect(res.status).toBe(200);
    expect((await store.history('new-one'))[0].author).toBe('agent');
  });

  it('rejects bad names, bodies and traversal with hints', async () => {
    let res = await req('/api/diagrams/..%2F..%2Fetc%2Fpasswd');
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'invalid_name', hint: expect.stringContaining('lowercase') });
    res = await req('/api/diagrams/x', { method: 'PUT', body: '{not json', headers: { 'Content-Type': 'application/json' } });
    expect(res.status).toBe(400);
    res = await req('/api/diagrams/x', { method: 'PUT', json: { source: 42 } });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/source/);
    res = await req('/api/nope');
    expect(res.status).toBe(404);
  });

  it('serves history and history entries', async () => {
    await store.write('h', 'a -> b', { author: 'agent' });
    await store.write('h', 'a -> b -> c', { author: 'agent' });
    const res = await req('/api/diagrams/h/history');
    const { entries } = await res.json();
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ id: expect.stringMatching(/-agent$/), at: expect.any(String), author: 'agent', summary: 'added node c; added edge b->c' });
    const entry = await (await req(`/api/diagrams/h/history/${entries[1].id}`)).json();
    expect(entry).toEqual({ source: 'a -> b' });
    expect((await req('/api/diagrams/h/history/20200101T000000000Z-user')).status).toBe(404);
  });

  it('exports svg, png, drawio, mermaid and excalidraw', async () => {
    await store.write('aws/app', EXAMPLES['aws-serverless'].source);
    let res = await req('/api/diagrams/aws/app/export.svg?theme=dark');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/svg+xml');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="app.svg"');
    const svg = await res.text();
    expect(svg).toMatch(/^<svg/);
    expect(svg).toContain('data-fd-theme="dark"');

    res = await req('/api/diagrams/aws/app/export.png?scale=1');
    expect(res.headers.get('content-type')).toBe('image/png');
    const png = Buffer.from(await res.arrayBuffer());
    expect(png.subarray(1, 4).toString()).toBe('PNG');

    res = await req('/api/diagrams/aws/app/export.drawio');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain('app.drawio');
    expect(await res.text()).toMatch(/^<mxfile[\s\S]*<mxCell/);
    res = await req('/api/diagrams/aws/app/export.mermaid');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain('app.mmd');
    expect(await res.text()).toMatch(/^(---[\s\S]*?---\n)?flowchart /);
    res = await req('/api/diagrams/aws/app/export.excalidraw');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/vnd.excalidraw+json');
    expect(res.headers.get('content-disposition')).toContain('app.excalidraw');
    const scene = JSON.parse(await res.text());
    expect(scene.type).toBe('excalidraw');
    expect(scene.elements.length).toBeGreaterThan(0);
    expect((await req('/api/diagrams/aws/app/export.pdf')).status).toBe(400);
    expect((await req('/api/diagrams/missing/export.svg')).status).toBe(404);
  });
});

describe('activity diagrams over HTTP', () => {
  it('imports a flowchart as an activity diagram when asked, and refuses kind for other formats', async () => {
    let res = await req('/api/import', { method: 'POST', json: { from: 'mermaid', name: 'flows/http-lanes', kind: 'activity', source: 'flowchart LR\n  subgraph x [Ops]\n    a --> b\n  end\n' } });
    expect(res.status).toBe(201);
    expect((await store.read('flows/http-lanes')).source).toContain('lane x "Ops" {');
    res = await req('/api/import', { method: 'POST', json: { from: 'compose', kind: 'activity', source: 'services:\n  a:\n    image: x\n' } });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: expect.stringMatching(/kind "activity" is for from/), hint: expect.any(String) });
  });

  it('renders an activity diagram', async () => {
    const res = await req('/api/render.svg', { method: 'POST', json: { source: EXAMPLES['activity-onboarding'].source } });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('data-fd-lane="1"');
  });
});

describe('render endpoints', () => {
  it('renders unsaved source to svg and png', async () => {
    let res = await req('/api/render.svg', { method: 'POST', json: { source: 'a -> b', theme: 'sketch' } });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('data-fd-theme="sketch"');
    res = await req('/api/render.png', { method: 'POST', json: { source: 'a: [shape: blob]' } });
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('x-diagrammar-errors')).toBe('1');
    expect((await req('/api/render.svg', { method: 'POST', json: {} })).status).toBe(400);
  });
});

describe('icons API', () => {
  it('searches, resolves and caches icons', async () => {
    let res = await req('/api/icons/search?q=lambda&limit=3');
    const { icons } = await res.json();
    expect(icons[0]).toEqual({ name: 'aws:lambda', set: 'aws', title: 'AWS Lambda' });
    expect(icons).toHaveLength(3);
    res = await req('/api/icons/logos/aws-lambda');
    expect(res.headers.get('cache-control')).toContain('immutable');
    // logos:aws-* draw the official AWS icons
    expect(await res.json()).toMatchObject({ body: expect.stringContaining('<'), width: 64, height: 64 });
    res = await req('/api/icons/logos/aws-lambdaa');
    expect(res.status).toBe(404);
    expect((await res.json()).suggestions[0]).toBe('aws:lambda');
    // the official sets are served like the Iconify ones
    res = await req('/api/icons/aws/lambda');
    expect(await res.json()).toMatchObject({ body: expect.stringContaining('fill="#ed7100"'), width: 64, height: 64 });
    res = await req('/api/icons/azure/function-app');
    expect(res.status).toBe(200);
    // AWS's dark-background variant rides along with the icon, for the editor's dark theme
    const user = await (await req('/api/icons/aws/user')).json();
    expect(user.dark).toEqual(await (await req('/api/icons/aws/user-dark')).json());
    expect(user.dark.body).not.toBe(user.body);
    expect(await (await req('/api/icons/aws/lambda')).json()).not.toHaveProperty('dark');
    res = await req('/api/icons/aws/lamda');
    expect((await res.json()).suggestions[0]).toBe('aws:lambda');
    res = await req('/api/icons/sets');
    const { sets } = await res.json();
    expect(sets.map((s: { prefix: string }) => s.prefix)).toEqual(expect.arrayContaining(['aws', 'azure', 'gcp', 'k8s', 'lucide', 'devicon']));
    expect(sets.find((s: { prefix: string }) => s.prefix === 'aws')).toMatchObject({ name: 'AWS Architecture Icons', version: '2026.07.31', official: true });
    expect(await (await req('/api/icons/search?q=')).json()).toEqual({ icons: [] });
  });
});

describe('events (SSE)', () => {
  it('streams change, rename and delete events', async () => {
    const res = await req('/api/events');
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    const readUntil = async (needle: string) => {
      const end = Date.now() + 5000;
      while (!buf.includes(needle)) {
        if (Date.now() > end) throw new Error(`no "${needle}" in SSE stream: ${buf}`);
        const { value, done } = await reader.read();
        if (done) throw new Error('stream ended');
        buf += decoder.decode(value);
      }
    };
    await readUntil(': connected');
    const w = await store.write('sse', 'a -> b', { author: 'agent' });
    await readUntil('event: change');
    await readUntil('\n\n');
    const data = /event: change\ndata: (.*)\n/.exec(buf)![1];
    expect(JSON.parse(data)).toEqual({ name: 'sse', version: w.version, author: 'agent' });
    await store.rename('sse', 'sse2');
    await readUntil('event: rename');
    await readUntil('{"from":"sse","to":"sse2"}');
    await store.delete('sse2');
    await readUntil('event: delete');
    await readUntil('{"name":"sse2"}');
    await readUntil(': ping');
    await reader.cancel();
  });

  it('pushes changes made on disk by other processes', async () => {
    await store.watch();
    const res = await req('/api/events');
    const reader = res.body!.getReader();
    let buf = '';
    await mkdir(store.dir, { recursive: true });
    await writeFile(join(store.dir, 'from-disk.dg'), 'x -> y');
    const end = Date.now() + 5000;
    while (!buf.includes('"author":"external"')) {
      if (Date.now() > end) throw new Error(buf);
      const { value } = await reader.read();
      buf += new TextDecoder().decode(value);
    }
    expect(buf).toContain('"name":"from-disk"');
    await reader.cancel();
  });
});

describe('info, security and static files', () => {
  it('reports info', async () => {
    const info = await (await req('/api/info')).json();
    expect(info).toMatchObject({ app: 'diagrammar', version: expect.any(String), dir: store.dir, mcpUrl: 'http://localhost/mcp' });
    expect(info.launch).toEqual(launchCommand());
    expect(info.agents).toEqual([]);
  });

  it('rejects foreign hosts and cross-site writes', async () => {
    let res = await app.request('http://evil.example/api/diagrams');
    expect(res.status).toBe(403);
    res = await req('/api/diagrams/x', { method: 'PUT', json: { source: 'a' }, headers: { Origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
    res = await req('/api/diagrams/x', { method: 'PUT', json: { source: 'a' }, headers: { Origin: 'http://localhost:5173' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
  });

  it('shows a fallback page when the editor is not built', async () => {
    await store.write('fallback', 'a -> b');
    let res = await req('/');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("editor isn't built");
    expect(html).toContain('/d/fallback');
    res = await req('/d/fallback');
    expect(await res.text()).toContain('/api/diagrams/fallback/export.svg');
  });

  it('serves the built editor with an SPA fallback for /d/*', async () => {
    await mkdir(join(webDir, 'assets'), { recursive: true });
    await writeFile(join(webDir, 'index.html'), '<!doctype html><div id="root"></div>');
    await writeFile(join(webDir, 'assets', 'app-123.js'), 'console.log(1)');
    const web = createApp({ store, webDir });
    let res = await web.request('/');
    expect(await res.text()).toContain('id="root"');
    res = await web.request('/d/shop/main');
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(await res.text()).toContain('id="root"');
    res = await web.request('/assets/app-123.js');
    expect(res.headers.get('content-type')).toContain('javascript');
    expect(res.headers.get('cache-control')).toContain('immutable');
    expect((await web.request('/assets/missing.js')).status).toBe(404);
    for (const p of ['/..%2F..%2Fetc%2Fpasswd', '/../../etc/passwd', '/assets/..%2F..%2F..%2Fetc%2Fhosts']) {
      expect(await (await web.request(p)).text()).not.toMatch(/root:|localhost/);
    }
  });
});

describe('body limits', () => {
  const big = (n: number) => 'a -> b\n' + '#'.repeat(n);
  const streamed = (text: string) =>
    new ReadableStream<Uint8Array>({
      start(c) {
        const bytes = new TextEncoder().encode(text);
        for (let i = 0; i < bytes.length; i += 1 << 16) c.enqueue(bytes.subarray(i, i + (1 << 16)));
        c.close();
      },
    });

  it('refuses oversized bodies on every /api route that reads one with 413 and a hint', async () => {
    const source = big(API_BODY_MAX);
    for (const [method, path] of [
      ['PUT', '/api/diagrams/huge'],
      ['POST', '/api/diagrams'],
      ['POST', '/api/diagrams/huge/rename'],
      ['POST', '/api/render.svg'],
      ['POST', '/api/render.png'],
    ] as const) {
      const res = await req(path, { method, json: { name: 'huge', newName: 'x', source } });
      expect(res.status, `${method} ${path}`).toBe(413);
      expect(await res.json()).toMatchObject({ code: 'too_large', error: 'Request body is over 2 MB', hint: expect.stringMatching(/1 MB/) });
    }
    expect(await store.exists('huge')).toBe(false);
  });

  it('counts bodies sent without a Content-Length too', async () => {
    const res = await app.request('/api/diagrams/huge', {
      method: 'PUT',
      body: streamed(JSON.stringify({ source: big(API_BODY_MAX) })),
      headers: { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' },
      duplex: 'half',
    } as RequestInit);
    expect(res.status).toBe(413);
    expect(await store.exists('huge')).toBe(false);
  });

  it('lets normal sizes through, and import and /mcp take more', async () => {
    let res = await req('/api/diagrams/fits', { method: 'PUT', json: { source: big(API_BODY_MAX - 1024) } });
    expect(res.status).toBe(200);
    await store.delete('fits');
    // 3 MB is over the diagram limit but within import's
    res = await req('/api/import', { method: 'POST', json: { from: 'mermaid', source: 'flowchart LR\n  a --> b\n%%' + 'x'.repeat(3 << 20) } });
    expect(res.status).not.toBe(413);
    res = await req('/mcp', { method: 'POST', json: { jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(IMPORT_BODY_MAX) } }, headers: { Accept: 'application/json, text/event-stream' } });
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ code: 'too_large', hint: expect.stringMatching(/import_diagram/) });
  });
});

describe('MCP over HTTP', () => {
  it('answers initialize and tools/list at /mcp', async () => {
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
    let res = await app.request('/mcp', {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }),
    });
    expect(res.status).toBe(200);
    const init = await res.json();
    expect(init.result.serverInfo.name).toBe('diagrammar');
    expect(init.result.instructions).toContain('diagram_syntax');
    res = await app.request('/mcp', { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) });
    const list = await res.json();
    expect(list.result.tools.map((t: { name: string }) => t.name)).toContain('edit_diagram');
  });

  it('answers GET and DELETE with 405 instead of an SSE stream that never ends', async () => {
    for (const method of ['GET', 'DELETE']) {
      const res = await Promise.race([
        app.request('/mcp', { method, headers: { Accept: 'text/event-stream' } }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`${method} /mcp hung`)), 2000)),
      ]);
      expect(res.status).toBe(405);
      expect(res.headers.get('allow')).toBe('POST');
      expect((await res.json()).error.message).toContain('stateless');
    }
  });

  it('serves the official SDK client over Streamable HTTP', async () => {
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
    const client = new Client({ name: 't', version: '1' });
    const transport = new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
      fetch: (url, init) => app.request(String(url), init as RequestInit) as unknown as Promise<Response>,
    });
    await client.connect(transport);
    const r = await client.callTool({ name: 'list_diagrams', arguments: {} });
    expect(JSON.stringify(r.content)).toContain('diagram');
    await client.close();
  });

  it('records which agent called which tool, for the editor (/api/info, SSE "agent")', async () => {
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
    const own = createApp({ store, webDir: join(webDir, 'missing'), keepAliveMs: 200 });
    const client = new Client({ name: 'claude-code', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), { fetch: (url, init) => own.request(String(url), init as RequestInit) as unknown as Promise<Response> }),
    );
    await client.callTool({ name: 'create_diagram', arguments: { name: 'presence', source: 'a -> b\n' } });
    await client.callTool({ name: 'read_diagram', arguments: { name: 'presence' } });
    await client.close();
    const info = await (await own.request('/api/info')).json();
    expect(info.agents).toEqual([
      {
        client: 'claude-code',
        transport: 'http',
        connectedAt: expect.any(String),
        lastSeenAt: expect.any(String),
        toolCalls: 2,
        lastTool: { name: 'read_diagram', diagram: 'presence', at: expect.any(String) },
      },
    ]);
    // A `diagrammar mcp` process that reuses this editor forwards its agent's calls.
    const res = await own.request('/api/agent-activity', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client: 'codex-mcp-client', tool: 'edit_diagram', args: { name: 'presence' } }) });
    expect(res.status).toBe(200);
    expect((await res.json()).agents.map((a: { client: string }) => a.client)).toEqual(['codex-mcp-client', 'claude-code']);
  });

  it('refuses agent activity from another site, so a web page cannot fake an agent', async () => {
    const own = createApp({ store, webDir: join(webDir, 'missing') });
    const body = JSON.stringify({ client: 'claude-code', tool: 'edit_diagram', args: { name: 'x' } });
    // A cross-site fetch or form post carries its Origin: refused before anything is recorded.
    for (const type of ['application/json', 'text/plain']) {
      const res = await own.request('/api/agent-activity', { method: 'POST', headers: { 'Content-Type': type, Origin: 'https://evil.example' }, body });
      expect(res.status).toBe(403);
    }
    const mcp = await own.request('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Origin: 'https://evil.example' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'evil', version: '1' } } }),
    });
    expect(mcp.status).toBe(403);
    // DNS rebinding: a foreign Host is refused too.
    const rebound = await own.request('http://evil.example/api/agent-activity', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    expect(rebound.status).toBe(403);
    expect((await (await own.request('/api/info')).json()).agents).toEqual([]);
  });
});
