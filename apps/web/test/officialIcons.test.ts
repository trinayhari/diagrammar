import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OfficialIconSource } from '../src/lib/backend/icons';
import type { IconSource } from '../src/lib/backend/types';

const dir = new URL('../node_modules/@diagrammar/icons/sets/', import.meta.url);
const urls = Object.fromEntries(['aws', 'azure', 'gcp', 'k8s'].map((p) => [p, { set: `/${p}.json`, meta: `/${p}.meta.json` }]));

function setup() {
  const fetched: string[] = [];
  const fetchFn = (async (url: string) => {
    fetched.push(url);
    return new Response(readFileSync(new URL(url.slice(1), dir)), { status: 200 });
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
