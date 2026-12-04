/**
 * Downloads the AWS and Google Cloud icons from the vendors' official, pinned zips, checks their SHA-256 and converts
 * them to Iconify JSON with @diagrammar/icons' own converter (bundled into the CLI, without any vendor files).
 * Loaded only when a download is needed: it pulls in SVGO.
 */
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { SET_INFO, convertAws, convertGcp, serializeSet, sha256, unzipSvgs, type SetBuilder } from '@diagrammar/icons/convert';
import { AWS, GCP } from '@diagrammar/icons/sources';
import type { DownloadSources, PinnedZip as ZipSource } from './official-icons.js';
import { packageVersion } from './paths.js';

export interface DownloadOptions {
  fetch?: typeof fetch;
  /** A folder that may hold the vendor's zips (by their file names), used instead of the network. */
  iconsDir?: string;
  /** Pinned downloads (default: @diagrammar/icons' sources). */
  sources?: DownloadSources;
  onProgress?: (received: number, total: number) => void;
  /** Per download (default 5 minutes). */
  timeoutMs?: number;
}

export class IconDownloadError extends Error {}

/** Download (or read from `iconsDir`), check, unzip and convert one set. */
export async function downloadOfficialSet(prefix: string, opts: DownloadOptions = {}): Promise<{ json: string; sha256: string; total: number }> {
  const zips: ZipSource[] =
    prefix === 'aws' ? [(opts.sources?.aws ?? AWS).zip] : prefix === 'gcp' ? [(opts.sources?.gcp ?? GCP).core, (opts.sources?.gcp ?? GCP).categories] : [];
  if (!zips.length) throw new IconDownloadError(`No download for "${prefix}"`);
  const total = zips.reduce((n, z) => n + z.bytes, 0);
  let done = 0;
  const files: Map<string, string>[] = [];
  for (const z of zips) {
    const buf = await fetchZip(z, opts, (n) => opts.onProgress?.(done + n, total));
    done += z.bytes;
    files.push(unzipSvgs(buf));
  }
  let set: SetBuilder;
  try {
    set = prefix === 'aws' ? convertAws(files[0]) : convertGcp(files[0], files[1]);
  } catch (e) {
    throw new IconDownloadError(`converting the download failed: ${(e as Error).message}`);
  }
  const out = serializeSet(set, SET_INFO[prefix as 'aws' | 'gcp']);
  return { json: out.json, sha256: sha256(out.json), total: out.total };
}

async function fetchZip(z: ZipSource, opts: DownloadOptions, progress: (n: number) => void): Promise<Uint8Array> {
  const file = basename(new URL(z.url).pathname);
  const local = opts.iconsDir && join(opts.iconsDir, file);
  let buf: Uint8Array;
  if (local && existsSync(local)) buf = new Uint8Array(readFileSync(local));
  else {
    const doFetch = opts.fetch ?? fetch;
    let res: Response;
    try {
      res = await doFetch(z.url, {
        headers: { 'user-agent': `diagrammar/${packageVersion()} (+https://github.com/trinayhari/diagrammar)` },
        signal: AbortSignal.timeout(opts.timeoutMs ?? 300_000),
      });
    } catch (e) {
      const cause = (e as { cause?: { code?: string; message?: string } }).cause;
      throw new IconDownloadError(`${new URL(z.url).host} unreachable: ${cause?.code ?? cause?.message ?? (e as Error).message}`);
    }
    if (!res.ok) throw new IconDownloadError(`GET ${z.url}: HTTP ${res.status}`);
    buf = await readBody(res, progress, z.bytes);
  }
  const got = sha256(buf);
  if (got !== z.sha256)
    throw new IconDownloadError(
      `${file} isn't the pinned release (sha256 ${got.slice(0, 12)}…, expected ${z.sha256.slice(0, 12)}…)${local && existsSync(local) ? ` in ${opts.iconsDir}` : '; the vendor may have replaced it: update Diagrammar'}`,
    );
  return buf;
}

/** The body, stopping once it's longer than the pinned file (a proxy's or captive portal's endless page). */
async function readBody(res: Response, progress: (n: number) => void, expected: number): Promise<Uint8Array> {
  const tooLong = () =>
    new IconDownloadError(`${new URL(res.url || 'https://unknown').host || 'the server'} sent more than the pinned release's ${expected} bytes, so it isn't that file`);
  if (!res.body) {
    const all = new Uint8Array(await res.arrayBuffer());
    if (all.length > expected) throw tooLong();
    return all;
  }
  const chunks: Uint8Array[] = [];
  let n = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    n += value.length;
    if (n > expected) {
      await reader.cancel().catch(() => {});
      throw tooLong();
    }
    progress(n);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
