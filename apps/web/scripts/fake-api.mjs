#!/usr/bin/env node
// A tiny in-memory fake of the `flowdraft serve` HTTP API (docs/ARCHITECTURE.md), for tests and manual
// testing of ApiBackend, SSE and conflicts before the real server lands. Not a product: no disk, no MCP.
//
//   node scripts/fake-api.mjs [--port 5178]
//   curl -X POST localhost:5178/__agent/welcome -d '{"source":"a -> b"}'   # simulate an agent's edit
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

const hash = (s) => createHash('sha1').update(s).digest('hex').slice(0, 12);

export function startFakeApi({ port = 0, seed = {} } = {}) {
  /** @type {Map<string, {source: string, version: string, updatedAt: string, history: Array<{id: string, at: string, author: string, summary: string, source: string}>}>} */
  const docs = new Map();
  const clients = new Set();
  let seq = 0;

  const put = (name, source, author) => {
    const at = new Date().toISOString();
    const prev = docs.get(name);
    const doc = { source, version: hash(source), updatedAt: at, history: prev?.history ?? [] };
    doc.history.push({ id: String(++seq), at, author, summary: prev ? 'Saved' : 'Created', source });
    docs.set(name, doc);
    emit('change', { name, version: doc.version, author });
    return doc;
  };
  const emit = (event, data) => {
    for (const res of clients) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  for (const [name, source] of Object.entries(seed)) put(name, source, 'user');

  const body = (req) =>
    new Promise((resolve) => {
      let b = '';
      req.on('data', (c) => (b += c));
      req.on('end', () => {
        try {
          resolve(b ? JSON.parse(b) : {});
        } catch {
          resolve({});
        }
      });
    });
  const json = (res, status, data) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const path = decodeURIComponent(url.pathname);
    const m = req.method;
    if (path === '/api/info') return json(res, 200, { version: 'fake-0.0.0', dir: '/tmp/fake-diagrams', mcpUrl: `http://127.0.0.1:${server.address().port}/mcp` });
    if (path === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(': connected\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (path === '/api/diagrams' && m === 'GET')
      return json(res, 200, {
        diagrams: [...docs].map(([name, d]) => ({ name, title: /title\s+"([^"]*)"/.exec(d.source)?.[1], updatedAt: d.updatedAt, nodeCount: 0 })),
      });
    if (path === '/api/diagrams' && m === 'POST') {
      const b = await body(req);
      const name = b.name || `untitled-${seq + 1}`;
      if (docs.has(name)) return json(res, 409, { error: `Diagram "${name}" already exists` });
      const d = put(name, b.source ?? '', 'user');
      return json(res, 201, { name, version: d.version, updatedAt: d.updatedAt });
    }
    if (path.startsWith('/__agent/') && m === 'POST') {
      const name = path.slice('/__agent/'.length);
      const b = await body(req);
      const d = put(name, b.source, b.author ?? 'agent');
      return json(res, 200, { name, version: d.version });
    }
    const hm = /^\/api\/diagrams\/(.+)\/history(?:\/([^/]+))?$/.exec(path);
    if (hm && m === 'GET') {
      const d = docs.get(hm[1]);
      if (!d) return json(res, 404, { error: 'Not found' });
      if (hm[2]) {
        const e = d.history.find((x) => x.id === hm[2]);
        return e ? json(res, 200, { source: e.source }) : json(res, 404, { error: 'Not found' });
      }
      return json(res, 200, { entries: d.history.map(({ source: _s, ...e }) => e) });
    }
    const rm = /^\/api\/diagrams\/(.+)\/rename$/.exec(path);
    if (rm && m === 'POST') {
      const d = docs.get(rm[1]);
      const { newName } = await body(req);
      if (!d) return json(res, 404, { error: 'Not found' });
      if (docs.has(newName)) return json(res, 409, { error: 'Exists' });
      docs.delete(rm[1]);
      docs.set(newName, d);
      emit('rename', { from: rm[1], to: newName });
      return json(res, 200, { name: newName });
    }
    const dm = /^\/api\/diagrams\/(.+)$/.exec(path);
    if (dm) {
      const name = dm[1];
      const d = docs.get(name);
      if (m === 'GET') return d ? json(res, 200, { name, source: d.source, version: d.version, updatedAt: d.updatedAt }) : json(res, 404, { error: 'Not found' });
      if (m === 'PUT') {
        const b = await body(req);
        if (d && b.baseVersion && b.baseVersion !== d.version) return json(res, 409, { error: 'Stale baseVersion', current: { source: d.source, version: d.version } });
        const nd = put(name, b.source, b.author ?? 'user');
        return json(res, 200, { name, version: nd.version, updatedAt: nd.updatedAt });
      }
      if (m === 'DELETE') {
        if (!d) return json(res, 404, { error: 'Not found' });
        docs.delete(name);
        emit('delete', { name });
        return json(res, 200, { ok: true });
      }
    }
    const im = /^\/api\/icons\/([^/]+)\/([^/]+)$/.exec(path);
    if (im) return json(res, 200, { body: '<circle cx="12" cy="12" r="9" fill="currentColor"/>', width: 24, height: 24 });
    if (path === '/api/icons/search') return json(res, 200, { icons: [{ name: 'database', set: 'lucide' }, { name: 'logos:postgresql', set: 'logos' }] });
    json(res, 404, { error: 'Not found' });
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const p = server.address().port;
      resolve({
        port: p,
        url: `http://127.0.0.1:${p}`,
        docs,
        agentEdit: (name, source) => put(name, source, 'agent'),
        close: () =>
          new Promise((r) => {
            for (const c of clients) c.end();
            server.close(() => r());
          }),
      });
    });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const i = process.argv.indexOf('--port');
  const port = i > 0 ? Number(process.argv[i + 1]) : 5178;
  const api = await startFakeApi({ port, seed: { welcome: 'title "Hello from the fake API"\n\nweb: Web app\napi: API\nweb -> api\n' } });
  console.log(`fake flowdraft API on ${api.url}`);
}
