/** Downloads a pinned vendor file once into .cache/ and checks its SHA-256 (build.mts and fetch.mts). */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, '.cache');

export async function download(url: string, file: string, sha256?: string, opts: { update?: boolean } = {}): Promise<Buffer> {
  mkdirSync(CACHE, { recursive: true });
  const path = join(CACHE, file);
  let buf: Buffer;
  if (existsSync(path)) buf = readFileSync(path);
  else {
    const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (diagrammar icons build)' } });
    if (!res.ok) throw new Error(`GET ${url}: ${res.status}`);
    buf = Buffer.from(await res.arrayBuffer());
    writeFileSync(path, buf);
  }
  const got = createHash('sha256').update(buf).digest('hex');
  if (sha256 && got !== sha256) {
    if (opts.update) console.log(`  ${file}: new sha256 ${got}, ${buf.length} bytes (update src/sources.ts)`);
    else throw new Error(`${url} changed: sha256 ${got}, expected ${sha256}. Run build:icons with --update-hashes to accept it.`);
  }
  return buf;
}
