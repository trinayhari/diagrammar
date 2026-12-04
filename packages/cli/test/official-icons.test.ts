import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { placeholderName } from '@diagrammar/core';
import { OFFICIAL_ICON_SETS } from '@diagrammar/icons';
import { cachedSetPath, iconCacheDir as sharedCacheDir, officialSetPath } from '@diagrammar/icons/locate';
import { createApp } from '../src/http.js';
import { DEFAULT_ICON_SETS, IconRegistry } from '../src/icons.js';
import { createMcpServer } from '../src/mcp.js';
import { OfficialIconStore, iconCacheDir, type OfficialIconStoreOptions } from '../src/official-icons.js';
import { renderDiagram } from '../src/rendering.js';
import { DiagramStore } from '../src/store.js';
import { tempDir } from './helpers.js';

// A tiny stand-in for AWS's asset package: the paths the converter reads, with the four sample services.
const svg = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><title>x</title><rect width="48" height="48" fill="${color}"/><path d="M10 10h28v28H10z" fill="#fff"/></svg>`;
const ZIP = zipSync({
  'Architecture-Service-Icons_07312026/Arch_Compute/48/Arch_AWS-Lambda_48.svg': strToU8(svg('#ED7100')),
  'Architecture-Service-Icons_07312026/Arch_Storage/48/Arch_Amazon-Simple-Storage-Service_48.svg': strToU8(svg('#7AA116')),
  'Architecture-Service-Icons_07312026/Arch_Database/48/Arch_Amazon-DynamoDB_48.svg': strToU8(svg('#C925D1')),
  'Architecture-Service-Icons_07312026/Arch_App-Integration/48/Arch_Amazon-API-Gateway_48.svg': strToU8(svg('#8C4FFF')),
  'Architecture-Service-Icons_07312026/Arch_App-Integration/48/Arch_Amazon-API-Gateway_48.png': new Uint8Array([1, 2, 3]),
  // Resources the converter names itself (alb, nlb, nat-gateway, internet-gateway).
  'Resource-Icons_07312026/Res_Networking-Content-Delivery/Res_Elastic-Load-Balancing_Application-Load-Balancer_48.svg': strToU8(svg('#8C4FFF')),
  'Resource-Icons_07312026/Res_Networking-Content-Delivery/Res_Elastic-Load-Balancing_Network-Load-Balancer_48.svg': strToU8(svg('#8C4FFF')),
  'Resource-Icons_07312026/Res_Networking-Content-Delivery/Res_Amazon-VPC_NAT-Gateway_48.svg': strToU8(svg('#8C4FFF')),
  'Resource-Icons_07312026/Res_Networking-Content-Delivery/Res_Amazon-VPC_Internet-Gateway_48.svg': strToU8(svg('#8C4FFF')),
});
const SHA = createHash('sha256').update(ZIP).digest('hex');
const URL_ = 'https://icons.example.test/Icon-package_test.zip';
const SOURCES = { aws: { zip: { url: URL_, sha256: SHA, bytes: ZIP.length } } };
const AWS_MANIFEST = OFFICIAL_ICON_SETS.find((s) => s.prefix === 'aws')!;
const SOURCE = 'fn: Checkout [icon: aws:lambda]\napi: API [icon: aws:apigateway]\napi -> fn\n';

let dir: string;
let cleanup: () => Promise<void>;
let bundled: string;
let calls: string[];
const okFetch = (async (url: string | URL) => {
  calls.push(String(url));
  return new Response(ZIP);
}) as typeof fetch;
const offlineFetch = (async (url: string | URL) => {
  calls.push(String(url));
  throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
}) as typeof fetch;

beforeEach(async () => {
  ({ dir, cleanup } = await tempDir('diagrammar-icons-'));
  calls = [];
  // What the published package ships for AWS: names and meta, no artwork.
  bundled = join(dir, 'bundled');
  mkdirSync(bundled);
  writeFileSync(join(bundled, 'aws.names.json'), JSON.stringify({ prefix: 'aws', version: AWS_MANIFEST.version, icons: ['lambda', 's3', 'dynamodb', 'api-gateway'], aliases: { apigateway: 'api-gateway' } }));
  writeFileSync(join(bundled, 'aws.meta.json'), JSON.stringify({ prefix: 'aws', icons: { lambda: { title: 'AWS Lambda', category: 'Compute', kind: 'service' } } }));
});
afterEach(() => cleanup());

function setup(opts: OfficialIconStoreOptions = {}) {
  const store = new OfficialIconStore({ cacheDir: join(dir, 'cache'), iconsDir: null, bundledDir: bundled, checkout: false, fetch: okFetch, sources: SOURCES, sets: [AWS_MANIFEST], warn: () => {}, ...opts });
  const specs = DEFAULT_ICON_SETS.filter((s) => s.prefix === 'aws' || s.prefix === 'lucide');
  return { store, icons: new IconRegistry(specs, { official: store }) };
}

describe('AWS and Google Cloud icons, downloaded on first use', () => {
  it('knows the names before the download, and draws placeholders for them', () => {
    const { store, icons } = setup();
    expect(store.state('aws')).toBe('missing');
    const lambda = icons.resolve('aws:lambda');
    expect(placeholderName(lambda)).toBe('aws:lambda');
    expect(icons.resolve('aws:apigateway')!.body).toContain('>apigateway</text>');
    expect(icons.resolve('aws:no-such-service')).toBeUndefined();
    expect(icons.search('lambda', 1)[0]).toMatchObject({ name: 'aws:lambda', title: 'AWS Lambda' });
    expect(icons.listSets()[0]).toMatchObject({ prefix: 'aws', official: true, status: 'missing', total: 4 });
    expect(calls).toEqual([]); // resolving and searching never download
  });

  it('downloads, checks and converts the pinned zip on the first render, then caches it', async () => {
    const { store, icons } = setup();
    const result = await renderDiagram(SOURCE, { icons, iconWait: Infinity });
    expect(calls).toEqual([URL_]);
    expect(result.notices).toEqual([]);
    expect(result.svg).not.toContain('data-fd-placeholder');
    expect(result.svg).toContain('#ed7100');
    const cached = join(dir, 'cache', `aws-${AWS_MANIFEST.version}.json`);
    expect(store.locate('aws')).toEqual({ source: 'cache', path: cached });
    const set = JSON.parse(readFileSync(cached, 'utf8'));
    expect(Object.keys(set.icons).sort()).toEqual(['alb', 'api-gateway', 'dynamodb', 'lambda', 'nlb', 's3', 'vpc-internet-gateway', 'vpc-nat-gateway']);
    expect(set.icons.lambda.body).not.toMatch(/<title/);
    // Another process (a new store on the same cache) finds it without downloading.
    const again = setup({ fetch: offlineFetch });
    expect(again.store.state('aws')).toBe('ready');
    expect(placeholderName(again.icons.resolve('aws:lambda'))).toBeUndefined();
    expect(calls).toEqual([URL_]);
  });

  it('downloads once for many concurrent renders', async () => {
    const { icons } = setup();
    await Promise.all([1, 2, 3].map(() => renderDiagram(SOURCE, { icons, iconWait: Infinity })));
    expect(calls).toEqual([URL_]);
  });

  it('starts the download and draws placeholders with a notice when not waiting', async () => {
    let release!: () => void;
    const slow = (async () => {
      await new Promise<void>((r) => (release = r));
      return new Response(ZIP);
    }) as unknown as typeof fetch;
    const { store, icons } = setup({ fetch: slow });
    const result = await renderDiagram(SOURCE, { icons, iconWait: 50 });
    expect(result.svg).toContain('data-fd-placeholder="aws:lambda"');
    expect(result.notices).toEqual([expect.stringMatching(/^AWS icons are downloading \(first run, ~\d.* from aws\.amazon\.com\)…/)]);
    expect(store.state('aws')).toBe('downloading');
    release();
    await store.ensure('aws');
    expect(placeholderName(icons.resolve('aws:lambda'))).toBeUndefined();
  });

  it('offline: placeholders, and a notice saying how to install them', async () => {
    const { store, icons } = setup({ fetch: offlineFetch });
    const result = await renderDiagram(SOURCE, { icons, iconWait: Infinity });
    expect(result.svg).toContain('data-fd-placeholder="aws:lambda"');
    expect(result.diagnostics).toEqual([]);
    expect(store.state('aws')).toBe('failed');
    expect(result.notices).toHaveLength(1);
    expect(result.notices[0]).toMatch(/^AWS icons couldn't be downloaded \(icons\.example\.test unreachable: ENOTFOUND\)/);
    expect(result.notices[0]).toMatch(/icons install aws/);
    expect(result.notices[0]).toMatch(/DIAGRAMMAR_ICONS_DIR/);
    // The placeholder carries it too (the editor shows it).
    expect(icons.resolve('aws:lambda')!.body).toContain("couldn't be downloaded");
    // Not retried on every render.
    await renderDiagram(SOURCE, { icons, iconWait: Infinity });
    expect(calls).toHaveLength(1);
  });

  it('refuses a download that is not the pinned release', async () => {
    const { store } = setup({ sources: { aws: { zip: { ...SOURCES.aws.zip, sha256: '0'.repeat(64) } } } });
    await expect(store.ensure('aws')).rejects.toThrow(/isn't the pinned release/);
    expect(store.locate('aws')).toBeUndefined();
    expect(store.notice('aws')).toMatch(/couldn't be downloaded/);
  });

  it('stops reading a download that is longer than the pinned file', async () => {
    const endless = (async (url: string | URL) => {
      calls.push(String(url));
      let sent = 0;
      return new Response(
        new ReadableStream({
          pull(c) {
            sent += 64 * 1024;
            if (sent > 64 * 1024 * 1024) c.close(); // would be 64 MB
            else c.enqueue(new Uint8Array(64 * 1024));
          },
        }),
      );
    }) as typeof fetch;
    const { store } = setup({ fetch: endless });
    await expect(store.ensure('aws')).rejects.toThrow(/more than the pinned release's \d+ bytes/);
    expect(store.locate('aws')).toBeUndefined();
  });

  it('downloads again when the cached set is damaged, instead of failing every render', async () => {
    const warnings: string[] = [];
    const { store } = setup({ warn: (m) => warnings.push(m) });
    await store.ensure('aws');
    const cached = store.locate('aws')!.path;
    const good = readFileSync(cached, 'utf8');
    for (const damaged of [good.slice(0, 200), '', '{"prefix":"aws","icons":{}}', '{"prefix":"gcp","icons":{"x":{"body":""}}}']) {
      writeFileSync(cached, damaged);
      // A new process: placeholders (no crash), the file deleted, a notice; the render downloads it again.
      const again = setup({ warn: (m) => warnings.push(m) });
      expect(placeholderName(again.icons.resolve('aws:lambda'))).toBe('aws:lambda');
      expect(existsSync(cached)).toBe(false);
      const result = await renderDiagram(SOURCE, { icons: again.icons, iconWait: Infinity });
      expect(result.svg).not.toContain('data-fd-placeholder');
      expect(readFileSync(cached, 'utf8')).toBe(good);
    }
    const damagedNotes = warnings.filter((w) => w.includes('damaged'));
    expect(damagedNotes).toHaveLength(4);
    expect(damagedNotes[0]).toMatch(/was damaged .* deleted; it's downloaded again/);
    // `icons install` doesn't take a damaged cache for "already here".
    writeFileSync(cached, 'not json');
    expect(store.verify('aws')).toBeUndefined();
    calls = [];
    await store.ensure('aws');
    expect(calls).toEqual([URL_]);
    expect(readFileSync(cached, 'utf8')).toBe(good);
  });

  it('says how to fix a damaged set in DIAGRAMMAR_ICONS_DIR rather than deleting it', () => {
    const own = join(dir, 'own');
    mkdirSync(own);
    writeFileSync(join(own, 'aws.json'), '{"prefix":');
    const { store, icons } = setup({ iconsDir: own });
    expect(() => icons.resolve('aws:lambda')).toThrow(/isn't a valid AWS Architecture Icons set/);
    try {
      store.readSet('aws');
    } catch (e) {
      expect((e as { hint: string }).hint).toMatch(/DIAGRAMMAR_ICONS_DIR/);
    }
    expect(existsSync(join(own, 'aws.json'))).toBe(true);
  });

  it("leaves no temporary file when the cache can't be written", async () => {
    const { store } = setup({ cacheDir: join(dir, 'cache') });
    mkdirSync(join(dir, 'cache'));
    // The set's own path is a folder: the rename fails.
    mkdirSync(store.cachePath('aws'));
    await expect(store.ensure('aws')).rejects.toThrow();
    expect(readdirSync(join(dir, 'cache'))).toEqual([`aws-${AWS_MANIFEST.version}.json`]);
  });

  it('reads the vendor zip or a converted set from DIAGRAMMAR_ICONS_DIR instead of the network', async () => {
    const offline = join(dir, 'offline');
    mkdirSync(offline);
    writeFileSync(join(offline, 'Icon-package_test.zip'), ZIP);
    const { store } = setup({ fetch: offlineFetch, iconsDir: offline });
    await store.ensure('aws');
    expect(calls).toEqual([]);
    expect(store.locate('aws')!.source).toBe('cache');
    // A converted set there is used as is.
    writeFileSync(join(offline, 'aws.json'), readFileSync(store.locate('aws')!.path));
    expect(store.locate('aws')!.source).toBe('dir');
  });

  it('does not download when DIAGRAMMAR_ICONS_DOWNLOAD=0, and says so', async () => {
    const { store, icons } = setup({ autoDownload: false });
    const result = await renderDiagram(SOURCE, { icons, iconWait: Infinity });
    expect(calls).toEqual([]);
    expect(result.notices[0]).toMatch(/DIAGRAMMAR_ICONS_DOWNLOAD=0/);
    // An explicit install still downloads.
    await store.ensure('aws');
    expect(calls).toEqual([URL_]);
  });

  it('clears the cache', async () => {
    const { store } = setup();
    await store.ensure('aws');
    expect(store.clear()).toEqual([join(dir, 'cache', `aws-${AWS_MANIFEST.version}.json`)]);
    expect(store.state('aws')).toBe('missing');
  });

  it('keeps its cache in DIAGRAMMAR_ICON_CACHE, else XDG_CACHE_HOME, else ~/.cache', () => {
    const keys = ['DIAGRAMMAR_ICON_CACHE', 'FLOWDRAFT_ICON_CACHE', 'XDG_CACHE_HOME'] as const;
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    delete process.env.FLOWDRAFT_ICON_CACHE;
    try {
      delete process.env.DIAGRAMMAR_ICON_CACHE;
      delete process.env.FLOWDRAFT_ICON_CACHE;
      delete process.env.XDG_CACHE_HOME;
      if (process.platform !== 'win32') expect(iconCacheDir()).toBe(join(homedir(), '.cache', 'diagrammar', 'icons'));
      process.env.XDG_CACHE_HOME = join(dir, 'xdg');
      expect(iconCacheDir()).toBe(join(dir, 'xdg', 'diagrammar', 'icons'));
      process.env.DIAGRAMMAR_ICON_CACHE = join(dir, 'own');
      expect(iconCacheDir()).toBe(join(dir, 'own'));
    } finally {
      for (const k of keys) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]);
    }
  });

  it('in the monorepo, reads Azure and Kubernetes from packages/icons and AWS and Google Cloud from `pnpm icons:fetch` (no network)', () => {
    const store = new OfficialIconStore({ cacheDir: join(dir, 'cache'), iconsDir: null, bundledDir: null, fetch: offlineFetch });
    for (const p of ['azure', 'k8s']) expect(store.locate(p)?.source).toBe('checkout');
    expect(existsSync(join(dir, 'cache'))).toBe(false);
    // AWS's and Google's artwork isn't in the repository; `pnpm icons:fetch` puts it in the cache this store reads.
    const shared = new OfficialIconStore({ cacheDir: dirname(cachedSetPath('aws')), iconsDir: null, bundledDir: null, fetch: offlineFetch });
    for (const p of ['aws', 'gcp']) expect(shared.locate(p)?.path).toBe(officialSetPath(p));
  });

  it('agrees with @diagrammar/icons/locate on where the cache is', () => {
    const keys = ['DIAGRAMMAR_ICON_CACHE', 'FLOWDRAFT_ICON_CACHE', 'XDG_CACHE_HOME'] as const;
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    delete process.env.FLOWDRAFT_ICON_CACHE;
    try {
      for (const v of [{ DIAGRAMMAR_ICON_CACHE: join(dir, 'own') }, { DIAGRAMMAR_ICON_CACHE: undefined, XDG_CACHE_HOME: join(dir, 'xdg') }, { DIAGRAMMAR_ICON_CACHE: undefined, XDG_CACHE_HOME: undefined }]) {
        for (const [k, val] of Object.entries(v)) val === undefined ? delete process.env[k] : (process.env[k] = val);
        expect(iconCacheDir()).toBe(sharedCacheDir());
      }
    } finally {
      for (const k of keys) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]);
    }
  });
});

describe('the server and MCP while icons download', () => {
  it("GET /api/icons/aws/:name waits for the download, and answers a placeholder with a notice when it can't", async () => {
    const ws = new DiagramStore(join(dir, 'ws'));
    const ok = setup();
    const app = createApp({ store: ws, webDir: join(dir, 'none'), icons: ok.icons });
    const res = await app.request('http://127.0.0.1/api/icons/aws/lambda');
    expect(res.status).toBe(200);
    const icon = (await res.json()) as { body: string; placeholder?: boolean };
    expect(icon.placeholder).toBeUndefined();
    expect(icon.body).toContain('#ed7100');
    expect(res.headers.get('cache-control')).toContain('immutable');

    const off = setup({ fetch: offlineFetch, cacheDir: join(dir, 'cache2') });
    const app2 = createApp({ store: ws, webDir: join(dir, 'none'), icons: off.icons });
    const res2 = await app2.request('http://127.0.0.1/api/icons/aws/lambda');
    const ph = (await res2.json()) as { body: string; placeholder?: boolean; notice?: string };
    expect(ph.placeholder).toBe(true);
    expect(ph.notice).toMatch(/couldn't be downloaded.*icons install aws/);
    expect(res2.headers.get('cache-control')).toBe('no-store');
    await ws.close();
  });

  it('create_diagram says the icons are downloading when they take longer than it waits', async () => {
    const ws = new DiagramStore(join(dir, 'ws'));
    let release!: () => void;
    const slow = (async () => {
      await new Promise<void>((r) => (release = r));
      return new Response(ZIP);
    }) as unknown as typeof fetch;
    const { store, icons } = setup({ fetch: slow });
    const server = createMcpServer(ws, { cwd: dir, icons, iconWaitMs: 50 });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '1.0.0' });
    await Promise.all([server.connect(a), client.connect(b)]);
    const res = (await client.callTool({ name: 'create_diagram', arguments: { name: 'aws', source: SOURCE } })) as { content: Array<{ type: string; text?: string }> };
    const text = res.content[0].text!;
    expect(text).toMatch(/Icons: AWS icons are downloading \(first run, ~.* MB from aws\.amazon\.com\)…/);
    expect(text).toMatch(/Diagnostics: none/);
    release();
    await store.ensure('aws');
    const again = (await client.callTool({ name: 'render_diagram', arguments: { name: 'aws' } })) as { content: Array<{ type: string; text?: string }> };
    expect(again.content[0].text).not.toMatch(/Icons:/);
    await client.close();
    await ws.close();
  });
});
