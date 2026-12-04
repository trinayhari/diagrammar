import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { requireOfficialSetPath } from '@diagrammar/icons/locate';
import { ApiIconSource, OfficialIconSource } from '../src/lib/backend/icons';
import { OFFICIAL_SET_URLS, SERVER_ONLY_SETS } from '../src/lib/backend/officialSets';
import { IconCache, LayoutEngine, svgFor, viewDiagnostics } from '../src/lib/engine';
import type { IconSource } from '../src/lib/backend/types';

// Azure and Kubernetes from packages/icons/sets; AWS and Google Cloud, which aren't committed, from the download
// `pnpm icons:fetch` caches.
const setFile = (file: string) => {
  const m = /^(\w+)(\.meta)?\.json$/.exec(file)!;
  return m[2] ? new URL(`../node_modules/@diagrammar/icons/sets/${file}`, import.meta.url) : requireOfficialSetPath(m[1]);
};
const urls = Object.fromEntries(['aws', 'azure', 'gcp', 'k8s'].map((p) => [p, { set: `/${p}.json`, meta: `/${p}.meta.json` }]));

function setup() {
  const fetched: string[] = [];
  const fetchFn = (async (url: string) => {
    fetched.push(url);
    return new Response(readFileSync(setFile(url.slice(1))), { status: 200 });
  }) as typeof fetch;
  const asked: string[] = [];
  const fallback: IconSource = {
    load: async (names) => {
      asked.push(...names);
      return Object.fromEntries(names.map((n) => [n, n === 'logos:redis' ? { body: '<path/>', width: 256, height: 256 } : null]));
    },
    search: async () => ['logos:aws-lambda', 'logos:redis', 'lucide:server'],
  };
  return { source: new OfficialIconSource(urls, fallback, fetchFn), fetched, asked };
}

describe('OfficialIconSource (browser-only mode)', () => {
  it('serves the official sets from their own files, fetching each set once and only when used', async () => {
    const { source, fetched, asked } = setup();
    const r = await source.load(['aws:lambda', 'aws:apigateway', 'logos:redis', 'aws:nope']);
    expect(r['aws:lambda']).toMatchObject({ width: 64, height: 64, body: expect.stringContaining('#ed7100') });
    expect(r['aws:apigateway']).toEqual((await source.load(['aws:api-gateway']))['aws:api-gateway']);
    expect(r['aws:nope']).toBeNull();
    expect(r['logos:redis']).toMatchObject({ width: 256 });
    expect(asked).toEqual(['logos:redis']);
    expect(fetched).toEqual(['/aws.json']);
    // aliases of aliases (a Google Cloud product drawn with its category icon)
    expect((await source.load(['gcp:pub-sub']))['gcp:pub-sub']).toEqual((await source.load(['gcp:category-data-analytics']))['gcp:category-data-analytics']);
  });

  it("brings AWS's dark-background variants along, without asking for ones that don't exist", async () => {
    const { source, fetched } = setup();
    const r = await source.load(['aws:user', 'logos:aws-client', 'aws:lambda']);
    expect(r['aws:user-dark']).toEqual((await source.load(['aws:user-dark']))['aws:user-dark']);
    expect(r['aws:user-dark']!.body).not.toBe(r['aws:user']!.body);
    expect(r['logos:aws-client-dark']).toEqual((await source.load(['aws:client-dark']))['aws:client-dark']);
    expect(r).not.toHaveProperty('aws:lambda-dark');
    expect(fetched).toEqual(['/aws.json']);
  });

  it('draws logos:aws-* as the official AWS icons', async () => {
    const { source, asked } = setup();
    const r = await source.load(['logos:aws-lambda', 'logos:aws-not-a-service']);
    expect(r['logos:aws-lambda']).toEqual((await source.load(['aws:lambda']))['aws:lambda']);
    expect(asked).toEqual(['logos:aws-not-a-service']);
  });

  it('searches the official sets first, then the fallback', async () => {
    const { source } = setup();
    expect((await source.search('lambda', 5))[0]).toBe('aws:lambda');
    expect((await source.search('cosmos db', 5))[0]).toBe('azure:cosmos-db');
    expect((await source.search('bigquery', 5))[0]).toBe('gcp:bigquery');
    expect((await source.search('k8s deployment', 5))[0]).toBe('k8s:deploy');
    expect((await source.search('apigateway', 5))[0]).toBe('aws:api-gateway');
    const redis = await source.search('redis', 8);
    expect(redis).not.toContain('logos:aws-lambda');
    expect(redis).toContain('logos:redis');
  });
});

describe('dark-background variants in the editor', () => {
  it('keeps the variant the server sends with an icon, and a dark theme draws it', async () => {
    const fetchFn = (async (url: string) =>
      url.endsWith('/aws/user')
        ? Response.json({ body: '<path d="light"/>', width: 48, height: 48, dark: { body: '<path d="dark"/>', width: 48, height: 48 } })
        : Response.json({ body: '<path d="other"/>', width: 48, height: 48 })) as typeof fetch;
    const source = new ApiIconSource('', fetchFn);
    const icons = new IconCache((names) => source.load(names));
    const v = await new LayoutEngine(false).view('u: User [icon: aws:user]\nf: Fn [icon: aws:lambda]\n');
    await icons.ensure(icons.needed(v.diagram));
    expect(icons.needed(v.diagram)).toEqual([]);
    expect(icons.has('aws:lambda-dark')).toBe(false); // never asked for
    expect(svgFor(v, icons, { theme: 'dark' })).toContain('d="dark"');
    expect(svgFor(v, icons, { theme: 'dark' })).not.toContain('d="light"');
    expect(svgFor(v, icons, { theme: 'default' })).toContain('d="light"');
  });
});

describe('AWS and Google Cloud icons (not in the build)', () => {
  it("aren't among the sets the editor's build ships", () => {
    expect(Object.keys(OFFICIAL_SET_URLS).sort()).toEqual(['azure', 'k8s']);
    expect(Object.keys(SERVER_ONLY_SETS).sort()).toEqual(['aws', 'gcp']);
  });

  it('draw as placeholders without a server, with a note on the node saying how to get them', async () => {
    const fallback: IconSource = { load: async (names) => Object.fromEntries(names.map((n) => [n, null])), search: async () => [] };
    const source = new OfficialIconSource({}, fallback, undefined, SERVER_ONLY_SETS);
    const icons = new IconCache((names) => source.load(names));
    const v = await new LayoutEngine(false).view('f: Fn [icon: aws:lambda]\nr: Run [icon: gcp:cloud-run]\ng: Fn2 [icon: aws:s3]\n');
    await icons.ensure(icons.needed(v.diagram));
    expect(svgFor(v, icons)).toContain('data-fd-placeholder="aws:lambda"');
    const notes = viewDiagnostics(v.diagram, icons);
    expect(notes.map((d) => d.message)).toEqual(['aws:lambda is drawn as a placeholder', 'gcp:cloud-run is drawn as a placeholder']);
    expect(notes[0].hint).toMatch(/npx diagrammar serve/);
  });

  it('show the notice the server sends when it could not download them', async () => {
    const notice = "AWS icons couldn't be downloaded (offline)";
    const fetchFn = (async () => Response.json({ body: `<g data-fd-placeholder="aws:lambda" data-fd-notice="${notice}"></g>`, width: 48, height: 48, placeholder: true, notice })) as unknown as typeof fetch;
    const icons = new IconCache((names) => new ApiIconSource('', fetchFn).load(names));
    const v = await new LayoutEngine(false).view('f: Fn [icon: aws:lambda]\n');
    await icons.ensure(icons.needed(v.diagram));
    expect(viewDiagnostics(v.diagram, icons)[0].hint).toBe(notice);
  });
});
