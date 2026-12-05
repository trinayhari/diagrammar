import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { userInfo } from 'node:os';
import { basename, extname, join, normalize, resolve, sep } from 'node:path';
import { createAdaptorServer } from '@hono/node-server';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { darkIconVariant, EXAMPLES, parse, type Direction } from '@diagrammar/core';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { streamSSE } from 'hono/streaming';
import { AgentActivity } from './activity.js';
import { ConflictError, DiagrammarError, NotFoundError } from './errors.js';
import { defaultIcons, type IconRegistry } from './icons.js';
import { IMPORT_FORMATS, IMPORT_LIMITS, checkImportKind, convertImport, isEmptyImport, parseImportFormat } from './importing.js';
import { createMcpServer } from './mcp.js';
import { defaultWebDir, launchCommand, packageVersion } from './paths.js';
import { CONTENT_TYPES, EXPORT_FORMATS, exportSource, type ExportFormat } from './rendering.js';
import { AUTHORS, normalizeName, type Author, type ChangeEvent, type DiagramStore } from './store.js';

export interface AppOptions {
  store: DiagramStore;
  icons?: IconRegistry;
  /** Folder with the built editor (index.html + assets). Default: dist/web or the monorepo's apps/web/dist. */
  webDir?: string;
  /** Public base URL (e.g. http://127.0.0.1:5178), for editor links in MCP results and /api/info. Default: the request's origin. */
  baseUrl?: string | (() => string | undefined);
  /** Folder that relative export paths in MCP's export_diagram resolve against. */
  cwd?: string;
  /** Extra folders MCP's import_diagram may read (see McpOptions.allowRead). */
  allowRead?: string[];
  /** Extra folders MCP's export_diagram may write (see McpOptions.allowWrite). */
  allowWrite?: string[];
  /**
   * Host names allowed in requests, against DNS rebinding. Loopback names are always allowed;
   * pass "*" to allow any (when serving on 0.0.0.0 on purpose).
   */
  allowedHosts?: string[];
  /** SSE keep-alive interval (default 15 s). */
  keepAliveMs?: number;
  /** Agent presence shown in the editor; `diagrammar mcp` passes the one its stdio server records into. */
  activity?: AgentActivity;
}

export const STARTER_SOURCE = `title "Untitled"
direction right

start: Start [shape: stadium]
step: Next step
start -> step
`;

/** Largest request body for /api/* routes other than import (diagram writes, renames, render previews). */
export const API_BODY_MAX = 2 * 1024 * 1024;
/** Largest body for POST /api/import and /mcp: 5 MB of source, JSON-escaped. */
export const IMPORT_BODY_MAX = 2 * IMPORT_LIMITS.maxFileBytes + 64 * 1024;

/** The OS account name, for the editor's avatar initials (like `dir`, visible to whoever may reach the API). */
function osUser(): string | undefined {
  try {
    return userInfo().username || undefined;
  } catch {
    return undefined;
  }
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
};

function hostAllowed(hostname: string, allowed: string[]): boolean {
  const h = hostname.toLowerCase();
  return LOOPBACK.has(h) || h.endsWith('.localhost') || allowed.includes('*') || allowed.map((x) => x.toLowerCase()).includes(h);
}

function errorBody(e: DiagrammarError) {
  return { error: e.message, hint: e.hint, code: e.code };
}

/** The Hono app: HTTP API, SSE events, MCP over Streamable HTTP, and the editor's static files. */
export function createApp(opts: AppOptions): Hono {
  const { store } = opts;
  const icons = opts.icons ?? defaultIcons();
  const allowed = opts.allowedHosts ?? [];
  const activity = opts.activity ?? new AgentActivity();
  const app = new Hono();

  const baseUrlFor = (c: Context) => {
    const b = typeof opts.baseUrl === 'function' ? opts.baseUrl() : opts.baseUrl;
    return (b ?? new URL(c.req.url).origin).replace(/\/$/, '');
  };

  app.onError((e, c) => {
    if (e instanceof ConflictError) return c.json({ ...errorBody(e), current: e.current }, 409);
    if (e instanceof DiagrammarError) return c.json(errorBody(e), e.status);
    if (e instanceof SyntaxError) return c.json({ error: 'Invalid JSON body', hint: 'Send a JSON object with Content-Type: application/json.', code: 'bad_json' }, 400);
    console.error('[diagrammar] request failed:', e);
    return c.json({ error: e instanceof Error ? e.message : String(e), hint: 'This is a bug in Diagrammar; the server log has details.', code: 'internal' }, 500);
  });

  // DNS-rebinding and cross-site protection: only loopback (or configured) hosts, and no writes from foreign origins.
  app.use('*', async (c, next) => {
    const url = new URL(c.req.url);
    if (!hostAllowed(url.hostname, allowed)) {
      return c.json({ error: `Host "${url.hostname}" is not allowed`, hint: 'Open Diagrammar via localhost or 127.0.0.1, or start it with --host to serve another name.', code: 'forbidden_host' }, 403);
    }
    const origin = c.req.header('origin');
    if (origin && !['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
      let ok = false;
      try {
        ok = hostAllowed(new URL(origin).hostname, allowed);
      } catch {
        ok = false;
      }
      if (!ok) return c.json({ error: `Requests from ${origin} are not allowed`, hint: 'Only pages on this machine (localhost) may change diagrams.', code: 'forbidden_origin' }, 403);
    }
    await next();
  });

  // Let a dev server on another localhost port (e.g. Vite) call the API directly.
  app.use(
    '/api/*',
    cors({
      origin: (origin) => {
        try {
          return hostAllowed(new URL(origin).hostname, allowed) ? origin : null;
        } catch {
          return null;
        }
      },
      allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type'],
    }),
  );

  // Body limits, checked before a body is buffered or parsed (413 with a hint). Diagram sources are small: a
  // 1 MB .dg file is tens of thousands of nodes, far past what renders usefully. Imports take source of up to
  // 5 MB (JSON escaping can double it), and so does MCP over HTTP (import_diagram's inline source).
  const tooLarge = (max: number, hint: string) =>
    bodyLimit({ maxSize: max, onError: (c) => c.json({ error: `Request body is over ${max >> 20} MB`, hint, code: 'too_large' }, 413) });
  const importLimit = tooLarge(IMPORT_BODY_MAX, `Send source of at most ${IMPORT_LIMITS.maxFileBytes >> 20} MB.`);
  const apiLimit = tooLarge(API_BODY_MAX, 'Diagram sources are at most about 1 MB; split a bigger diagram into several.');
  app.use('/api/*', (c, next) => (new URL(c.req.url).pathname === '/api/import' ? importLimit(c, next) : apiLimit(c, next)));
  app.use('/mcp', tooLarge(IMPORT_BODY_MAX, `Keep tool arguments under ${IMPORT_BODY_MAX >> 20} MB: import_diagram takes source of at most ${IMPORT_LIMITS.maxFileBytes >> 20} MB, or pass a path.`));

  const json = async <T>(c: Context): Promise<T> => {
    const text = await c.req.text();
    if (!text.trim()) return {} as T;
    const body = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DiagrammarError('Body must be a JSON object', 'Send e.g. {"source": "a -> b"}.');
    return body as T;
  };
  const authorOf = (a: unknown): Author => (AUTHORS.includes(a as Author) ? (a as Author) : 'user');
  const requireString = (v: unknown, field: string): string => {
    if (typeof v !== 'string') throw new DiagrammarError(`"${field}" must be a string`, `Send {"${field}": "..."} in the JSON body.`);
    return v;
  };

  // --- info ------------------------------------------------------------------
  app.get('/api/info', (c) => {
    const base = baseUrlFor(c);
    return c.json({ app: 'diagrammar', version: packageVersion(), dir: store.dir, mcpUrl: `${base}/mcp`, editorUrl: base, launch: launchCommand(), user: osUser(), agents: activity.list() });
  });

  // A `diagrammar mcp` process that reuses this editor reports its agent's activity here (presence only).
  app.post('/api/agent-activity', async (c) => {
    const body = await json<{ client?: unknown; tool?: unknown; args?: unknown }>(c);
    const client = typeof body.client === 'string' ? body.client : undefined;
    if (typeof body.tool === 'string') activity.toolCall(body.tool.slice(0, 80), body.args, { client, transport: 'stdio' });
    else activity.hello(client, 'stdio');
    return c.json({ agents: activity.list() });
  });

  // --- diagrams ----------------------------------------------------------------
  app.get('/api/diagrams', async (c) => c.json({ diagrams: await store.list() }));

  app.post('/api/diagrams', async (c) => {
    const body = await json<{ name?: unknown; source?: unknown; template?: unknown; author?: unknown }>(c);
    let source = body.source === undefined ? undefined : requireString(body.source, 'source');
    const template = body.template === undefined ? undefined : requireString(body.template, 'template');
    if (template && !EXAMPLES[template]) {
      throw new DiagrammarError(`Unknown template "${template}"`, `Use one of: ${Object.keys(EXAMPLES).join(', ')}.`);
    }
    source ??= template ? EXAMPLES[template].source : STARTER_SOURCE;
    let name: string;
    if (body.name !== undefined) name = normalizeName(requireString(body.name, 'name'));
    else {
      const base = template ?? 'untitled';
      name = base;
      for (let i = 2; await store.exists(name); i++) name = `${base}-${i}`;
    }
    const res = await store.create(name, source, { author: authorOf(body.author) });
    return c.json({ name: res.name, version: res.version, updatedAt: res.updatedAt }, 201);
  });

  // --- import ------------------------------------------------------------------
  app.post('/api/import', async (c) => {
    const body = await json<{
      from?: unknown;
      source?: unknown;
      name?: unknown;
      title?: unknown;
      direction?: unknown;
      kind?: unknown;
      overwrite?: unknown;
      author?: unknown;
      rbac?: unknown;
      foldServices?: unknown;
      keepGlue?: unknown;
    }>(c);
    const fromText = requireString(body.from, 'from');
    const from = parseImportFormat(fromText);
    if (!from) throw new DiagrammarError(`Unknown import format "${fromText}"`, `Use one of: ${IMPORT_FORMATS.filter((f) => f !== 'helm').join(', ')}.`);
    if (from === 'helm') {
      throw new DiagrammarError('Helm charts can\'t be imported from text', 'Render the chart (helm template <release> <chart>) and send the YAML with from: "kubernetes", or use diagrammar import helm <chart> / the import_diagram MCP tool.');
    }
    const source = requireString(body.source, 'source');
    if (Buffer.byteLength(source) > IMPORT_LIMITS.maxFileBytes) {
      throw new DiagrammarError(`source is over ${IMPORT_LIMITS.maxFileBytes / 1024 / 1024} MB`, 'Import a smaller file.', 400, 'too_large');
    }
    const direction = typeof body.direction === 'string' && ['right', 'down', 'left', 'up'].includes(body.direction) ? (body.direction as Direction) : undefined;
    const flag = (key: 'rbac' | 'foldServices' | 'keepGlue', formats: string[]) => {
      const v = body[key];
      if (v === undefined || v === false) return false;
      if (v !== true) throw new DiagrammarError(`"${key}" must be true or false`, `Send {"${key}": true}.`);
      if (!formats.includes(from)) throw new DiagrammarError(`${key} is for from: ${formats.map((f) => `"${f}"`).join(' or ')}; from is "${from}"`, `Drop ${key}, or import ${formats[0]} input.`);
      return true;
    };
    const kindCheck = checkImportKind(body.kind, from);
    if (kindCheck.error) throw new DiagrammarError(kindCheck.error, 'Send kind: "activity" with from: "mermaid", "dot" or "drawio", or leave it out.');
    const rbac = flag('rbac', ['kubernetes']);
    const foldServices = flag('foldServices', ['kubernetes']);
    const keepGlue = flag('keepGlue', ['terraform']);
    const result = await convertImport(from, { text: source }, { title: typeof body.title === 'string' ? body.title : undefined, direction, kind: kindCheck.kind, rbac, foldServices, keepGlue });
    if (isEmptyImport(result)) {
      return c.json({ error: 'Nothing to import: the input has nothing to draw', hint: `Check that it is ${from} input.${result.warnings.length ? ` ${result.warnings.join(' ')}` : ''}`, code: 'empty_import', warnings: result.warnings }, 400);
    }
    let name: string;
    if (body.name !== undefined) name = normalizeName(requireString(body.name, 'name'));
    else {
      const base = `imported-${from}`;
      name = base;
      for (let i = 2; await store.exists(name); i++) name = `${base}-${i}`;
    }
    const author = authorOf(body.author);
    const res =
      body.overwrite === true && (await store.exists(name))
        ? await store.write(name, result.source, { author })
        : await store.create(name, result.source, { author });
    const diagnostics = parse(result.source).diagram.diagnostics;
    return c.json({ name: res.name, version: res.version, updatedAt: res.updatedAt, warnings: result.warnings, errors: diagnostics.filter((d) => d.severity === 'error').length }, 201);
  });

  app.on(['GET', 'PUT', 'POST', 'DELETE'], '/api/diagrams/*', async (c) => {
    const raw = new URL(c.req.url).pathname.slice('/api/diagrams/'.length).split('/').filter(Boolean);
    const seg = (s: string) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    };
    const nameOf = (segs: string[]) => normalizeName(segs.map(seg).join('/'));
    const last = raw[raw.length - 1] ?? '';
    const method = c.req.method;

    const exp = /^export\.([a-z]+)$/.exec(last);
    if (exp && raw.length > 1 && method === 'GET') {
      const format = exp[1] as ExportFormat;
      if (!EXPORT_FORMATS.includes(format)) throw new DiagrammarError(`Unknown export format "${exp[1]}"`, `Use one of: ${EXPORT_FORMATS.join(', ')}.`);
      const name = nameOf(raw.slice(0, -1));
      const file = await store.read(name);
      const scale = c.req.query('scale') ? Number(c.req.query('scale')) : undefined;
      // AWS and Google Cloud icons are downloaded on first use: an export waits for them (placeholders after 2 min).
      const out = await exportSource(file.source, format, { icons, theme: c.req.query('theme') || undefined, scale, iconWait: 120_000 });
      const download = c.req.query('download') !== '0';
      return c.body(typeof out.data === 'string' ? out.data : new Uint8Array(out.data), 200, {
        'Content-Type': out.contentType,
        ...(download ? { 'Content-Disposition': `attachment; filename="${basename(name)}.${out.extension}"` } : {}),
        ...(out.result.notices.length
          ? { 'Cache-Control': 'no-store', 'X-Diagrammar-Notice': encodeURIComponent(out.result.notices.join(' ')) }
          : { 'Cache-Control': 'no-cache', ETag: `"${file.version}-${format}"` }),
      });
    }
    if (last === 'history' && raw.length > 1 && method === 'GET') {
      return c.json({ entries: await store.history(nameOf(raw.slice(0, -1))) });
    }
    if (raw.length > 2 && raw[raw.length - 2] === 'history' && /^\d{8}T\d{9}Z-/.test(last) && method === 'GET') {
      return c.json({ source: await store.historyEntry(nameOf(raw.slice(0, -2)), seg(last)) });
    }
    if (last === 'rename' && raw.length > 1 && method === 'POST') {
      const body = await json<{ newName?: unknown }>(c);
      return c.json(await store.rename(nameOf(raw.slice(0, -1)), requireString(body.newName, 'newName')));
    }

    const name = nameOf(raw);
    if (method === 'GET') {
      const f = await store.read(name);
      return c.json({ name: f.name, source: f.source, version: f.version, updatedAt: f.updatedAt, ...(f.lastAuthor ? { lastAuthor: f.lastAuthor } : {}) });
    }
    if (method === 'PUT') {
      const body = await json<{ source?: unknown; baseVersion?: unknown; author?: unknown }>(c);
      const source = requireString(body.source, 'source');
      const baseVersion = typeof body.baseVersion === 'string' && body.baseVersion ? body.baseVersion : undefined;
      const res = await store.write(name, source, { baseVersion, author: authorOf(body.author) });
      return c.json({ name: res.name, version: res.version, updatedAt: res.updatedAt });
    }
    if (method === 'DELETE') {
      await store.delete(name);
      return c.json({ ok: true });
    }
    throw new NotFoundError(`${method} ${new URL(c.req.url).pathname}`, 'See docs/ARCHITECTURE.md for the HTTP API.');
  });

  // --- render previews ---------------------------------------------------------
  const renderRoute = (format: 'svg' | 'png') => async (c: Context) => {
    const body = await json<{ source?: unknown; theme?: unknown; scale?: unknown }>(c);
    const source = requireString(body.source, 'source');
    const out = await exportSource(source, format, {
      icons,
      theme: typeof body.theme === 'string' ? body.theme : undefined,
      scale: typeof body.scale === 'number' ? body.scale : undefined,
      iconWait: 60_000,
    });
    const errors = out.result.diagnostics.filter((d) => d.severity === 'error').length;
    return c.body(typeof out.data === 'string' ? out.data : new Uint8Array(out.data), 200, {
      'Content-Type': CONTENT_TYPES[format],
      'X-Diagrammar-Diagnostics': String(out.result.diagnostics.length),
      'X-Diagrammar-Errors': String(errors),
      ...(out.result.notices.length ? { 'X-Diagrammar-Notice': encodeURIComponent(out.result.notices.join(' ')) } : {}),
    });
  };
  app.post('/api/render.svg', renderRoute('svg'));
  app.post('/api/render.png', renderRoute('png'));

  // --- icons ---------------------------------------------------------------------
  app.get('/api/icons/search', (c) => {
    const q = c.req.query('q') ?? '';
    const limit = Math.min(Math.max(Number(c.req.query('limit') ?? 20) || 20, 1), 100);
    return c.json({ icons: q.trim() ? icons.search(q, limit) : [] });
  });
  app.get('/api/icons/sets', (c) => c.json({ sets: icons.listSets() }));
  app.get('/api/icons/:prefix/:name', async (c) => {
    const full = `${c.req.param('prefix')}:${c.req.param('name').replace(/\.json$/, '')}`;
    let icon = icons.resolve(full);
    // AWS and Google Cloud icons are downloaded on first use: the editor's request waits for that (up to 4 min), then
    // gets the icon, or a placeholder whose notice says how to install them (not cached, so a reload retries).
    const pending = icons.placeholderSet(icon);
    if (pending) {
      if (await icons.ensureSets([pending], 240_000)) icon = icons.resolve(full);
      if (icons.placeholderSet(icon)) return c.json({ ...icon!, placeholder: true, notice: icons.notice(pending) }, 200, { 'Cache-Control': 'no-store' });
    }
    if (!icon) {
      const suggestions = icons.suggest(full, 5);
      return c.json({ error: `Icon "${full}" not found`, hint: suggestions.length ? `Did you mean ${suggestions.join(', ')}?` : 'Search with /api/icons/search?q=', code: 'not_found', suggestions }, 404);
    }
    // AWS's variant for dark backgrounds rides along (the renderer draws it in a dark theme), so the editor never
    // asks for variants that don't exist.
    const variant = darkIconVariant(full);
    const dark = variant ? icons.resolve(variant) : undefined;
    return c.json(dark ? { ...icon, dark } : icon, 200, { 'Cache-Control': 'public, max-age=31536000, immutable' });
  });

  // --- events (SSE) --------------------------------------------------------------
  app.get('/api/events', (c) =>
    streamSSE(c, async (stream) => {
      let open = true;
      const queue: Array<{ event: string; data: string }> = [];
      let wake: (() => void) | undefined;
      const push = (event: string) => (data: unknown) => {
        queue.push({ event, data: JSON.stringify(data) });
        wake?.();
      };
      const onChange = push('change') as (e: ChangeEvent) => void;
      const onDelete = push('delete');
      const onRename = push('rename');
      const onAgents = (agents: unknown) => push('agent')({ agents });
      store.on('change', onChange);
      store.on('delete', onDelete);
      store.on('rename', onRename);
      activity.on('update', onAgents);
      stream.onAbort(() => {
        open = false;
        wake?.();
      });
      try {
        await stream.write(': connected\n\n');
        while (open) {
          if (queue.length) {
            await stream.writeSSE(queue.shift()!);
            continue;
          }
          const timedOut = await new Promise<boolean>((res) => {
            const t = setTimeout(() => res(true), opts.keepAliveMs ?? 15_000);
            wake = () => {
              clearTimeout(t);
              res(false);
            };
          });
          wake = undefined;
          if (timedOut && open) await stream.write(': ping\n\n');
        }
      } finally {
        store.off('change', onChange);
        store.off('delete', onDelete);
        store.off('rename', onRename);
        activity.off('update', onAgents);
      }
    }),
  );

  // --- MCP over Streamable HTTP (stateless: a server per request) ----------------------
  app.all('/mcp', async (c) => {
    // Stateless: there is no session to stream server-initiated messages on (GET) or to end (DELETE).
    // The SDK would otherwise answer GET with an SSE stream that never closes.
    if (c.req.method !== 'POST') {
      return c.json(
        { jsonrpc: '2.0', error: { code: -32000, message: `${c.req.method} is not supported: this MCP endpoint is stateless, send JSON-RPC with POST` }, id: null },
        405,
        { Allow: 'POST' },
      );
    }
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    const base = baseUrlFor(c);
    // Stateless HTTP: only the initialize request names the client, so note it here for agent presence.
    try {
      const msg = JSON.parse(await c.req.raw.clone().text()) as unknown;
      for (const m of Array.isArray(msg) ? msg : [msg]) {
        const init = m as { method?: unknown; params?: { clientInfo?: { name?: unknown } } };
        if (init?.method === 'initialize') activity.hello(typeof init.params?.clientInfo?.name === 'string' ? init.params.clientInfo.name : undefined, 'http');
      }
    } catch {
      // not JSON: the transport answers with the error
    }
    const server = createMcpServer(store, { editorUrl: base, icons, cwd: opts.cwd, allowRead: opts.allowRead, allowWrite: opts.allowWrite, activity, transport: 'http' });
    try {
      await server.connect(transport);
      return await transport.handleRequest(c.req.raw);
    } finally {
      // With JSON responses the reply is complete here; drop the per-request server.
      await server.close().catch(() => {});
    }
  });

  app.all('/api/*', (c) =>
    c.json({ error: `No API route ${c.req.method} ${new URL(c.req.url).pathname}`, hint: 'See docs/ARCHITECTURE.md for the HTTP API.', code: 'not_found' }, 404),
  );

  // --- the editor (static files with SPA fallback) ---------------------------------
  app.get('*', async (c) => {
    const webDir = opts.webDir ?? defaultWebDir();
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(c.req.url).pathname);
    } catch {
      return c.text('Bad path', 400);
    }
    if (webDir && existsSync(join(webDir, 'index.html'))) {
      const root = resolve(webDir);
      const file = resolve(root, '.' + normalize('/' + pathname));
      if ((file === root || file.startsWith(root + sep)) && file !== root && existsSync(file) && statSync(file).isFile()) {
        const immutable = pathname.startsWith('/assets/');
        return c.body(new Uint8Array(await readFile(file)), 200, {
          'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
          'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
        });
      }
      if (pathname === '/' || pathname.startsWith('/d/') || !extname(pathname)) {
        return c.html(await readFile(join(root, 'index.html'), 'utf8'), 200, { 'Cache-Control': 'no-cache' });
      }
      return c.text('Not found', 404);
    }
    if (pathname === '/' || pathname.startsWith('/d/')) return c.html(await fallbackPage(store, pathname, baseUrlFor(c)));
    return c.text('Not found', 404);
  });

  return app;
}

const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The brand mark (BRAND-SPEC §1) for the fallback page: ink in currentColor, the circle node in sky. */
const MARK_SVG = `<svg viewBox="0 0 64 64" width="22" height="22" aria-hidden="true"><rect x="6" y="6" width="24" height="24" rx="6" fill="currentColor"/><path d="M30 18H38A8 8 0 0 1 46 26V34" fill="none" stroke="currentColor" stroke-width="5"/><circle cx="46" cy="46" r="12" fill="#46A5D8"/></svg>`;
const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><g transform="scale(.5)"><rect x="6" y="6" width="24" height="24" rx="6" fill="#1A1718"/><path d="M30 18H38A8 8 0 0 1 46 26V34" fill="none" stroke="#1A1718" stroke-width="5"/><circle cx="46" cy="46" r="12" fill="#46A5D8"/></g></svg>`;
/** The brand's paper, ink, grid and pills, in a few lines. */
const FALLBACK_CSS = [
  "body{font:15px/1.55 Geist,system-ui,-apple-system,'Segoe UI',sans-serif;margin:0 auto;max-width:960px;padding:24px 24px 64px;color:#1A1718;background:linear-gradient(#EFEEEE 1px,transparent 1px) 0 0/24px 24px,linear-gradient(90deg,#EFEEEE 1px,transparent 1px) 0 0/24px 24px,#FAFAFA;-webkit-font-smoothing:antialiased}",
  '.brand{display:flex;align-items:center;gap:8px;font-size:16px;letter-spacing:-.03em;margin-bottom:40px}',
  'h1{font-weight:300;font-size:44px;letter-spacing:-.04em;line-height:1.05;margin:0 0 16px}h2{font-weight:400;font-size:20px;letter-spacing:-.02em;margin:32px 0 8px}',
  "code{font-family:'Geist Mono',ui-monospace,Menlo,monospace;font-size:.88em;background:#F0EFEF;padding:.1em .4em;border-radius:6px}",
  'p{color:#4A4647;max-width:680px}img{display:block;max-width:100%;background:#fff;border:1px solid #ECEAEB;border-radius:12px}',
  'a{color:#16759B;text-decoration:none}a:hover{text-decoration:underline}ul{list-style:none;padding:0}li{padding:10px 14px;margin:6px 0;background:#fff;border:1px solid #ECEAEB;border-radius:12px}',
].join('');

/** A plain page for when the editor isn't built: lists diagrams, or shows one that live-reloads. */
async function fallbackPage(store: DiagramStore, pathname: string, base: string): Promise<string> {
  const name = pathname.startsWith('/d/') ? pathname.slice(3).replace(/\/$/, '') : '';
  const list = await store.list();
  const head = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Diagrammar${name ? ` — ${escHtml(name)}` : ''}</title>
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(FAVICON_SVG)}">
<style>${FALLBACK_CSS}</style></head><body><header class="brand">${MARK_SVG}<span>diagrammar</span></header>`;
  const note = `<p>The Diagrammar server is running, but the editor isn't built here. Build it with <code>pnpm --filter @diagrammar/web build</code> (or pass <code>--web &lt;dir&gt;</code>). MCP endpoint: <code>${escHtml(base)}/mcp</code>.</p>`;
  const live = `<script>new EventSource('/api/events').addEventListener('change',e=>{const d=JSON.parse(e.data);document.querySelectorAll('img[data-name]').forEach(i=>{if(i.dataset.name===d.name)i.src=i.src.split('?')[0]+'?download=0&v='+d.version})})</script>`;
  if (name) {
    const exists = list.some((d) => d.name === name);
    return `${head}<p><a href="/">← All diagrams</a></p><h1>${escHtml(name)}</h1>${note}${
      exists ? `<img data-name="${escHtml(name)}" src="/api/diagrams/${name.split('/').map(encodeURIComponent).join('/')}/export.svg?download=0" alt="${escHtml(name)}">` : '<p>No such diagram.</p>'
    }${live}</body></html>`;
  }
  const items = list.length
    ? `<ul>${list.map((d) => `<li><a href="/d/${d.name}">${escHtml(d.name)}</a>${d.title ? ` — ${escHtml(d.title)}` : ''} (${d.nodeCount} nodes)</li>`).join('')}</ul>`
    : `<p>No diagrams yet in <code>${escHtml(store.dir)}</code>.</p>`;
  return `${head}<h1>Diagrammar</h1>${note}<h2>Diagrams</h2>${items}<script>const es=new EventSource('/api/events');['change','delete','rename'].forEach(t=>es.addEventListener(t,()=>location.reload()))</script></body></html>`;
}

export interface RunningServer {
  url: string;
  port: number;
  host: string;
  close(): Promise<void>;
}

/** Start the HTTP server. Rejects with code EADDRINUSE when the port is taken. */
export function startServer(app: Hono, opts: { port: number; host: string }): Promise<RunningServer> {
  return new Promise((resolvePromise, reject) => {
    const server = createAdaptorServer({ fetch: app.fetch });
    const onError = (e: Error) => reject(e);
    server.once('error', onError);
    server.listen(opts.port, opts.host, () => {
      server.off('error', onError);
      const addr = server.address() as AddressInfo;
      const host = opts.host === '0.0.0.0' || opts.host === '::' ? 'localhost' : opts.host.includes(':') ? `[${opts.host}]` : opts.host;
      resolvePromise({
        url: `http://${host}:${addr.port}`,
        port: addr.port,
        host: opts.host,
        close: () =>
          new Promise<void>((res) => {
            const s = server as unknown as { closeAllConnections?: () => void; close: (cb: () => void) => void };
            s.closeAllConnections?.();
            s.close(() => res());
          }),
      });
    });
  });
}
