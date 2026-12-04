/**
 * Gets the AWS and Google Cloud sets for working in this repository. Their vendors' terms don't allow redistributing
 * the icons, so they aren't committed: this does what the CLI does on first use (download the pinned zips, check
 * their SHA-256, convert them with src/convert.ts) and writes the result to the CLI's cache
 * (~/.cache/diagrammar/icons/<prefix>-<version>.json, or $DIAGRAMMAR_ICON_CACHE), where the server, the editor, the
 * tests and the site build read it. Does nothing for a set that's already there and matches the manifest.
 *
 *   pnpm icons:fetch        # from the repository root
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { OFFICIAL_ICON_SETS } from '../index.js';
import { cachedSetPath, officialSetPath } from '../locate.js';
import { SET_INFO, convertAws, convertGcp, serializeSet, unzipSvgs } from '../src/convert.ts';
import { AWS, GCP, type ZipSource } from '../src/sources.ts';
import { download } from './download.mts';

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const unzip = async (src: ZipSource, file: string) => unzipSvgs(new Uint8Array(await download(src.url, file, src.sha256)));

let failed = false;
for (const m of OFFICIAL_ICON_SETS.filter((s) => !s.redistributable)) {
  const have = officialSetPath(m.prefix);
  if (have && sha(readFileSync(have)) === m.sha256) {
    console.log(`${m.prefix}: ready (${have})`);
    continue;
  }
  const set =
    m.prefix === 'aws'
      ? convertAws(await unzip(AWS.zip, 'aws-icon-package.zip'))
      : convertGcp(await unzip(GCP.core, 'gcp-core-products-icons.zip'), await unzip(GCP.categories, 'gcp-category-icons.zip'));
  const out = serializeSet(set, SET_INFO[m.prefix as 'aws' | 'gcp']);
  const path = cachedSetPath(m.prefix);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, out.json);
  renameSync(tmp, path);
  if (sha(out.json) !== m.sha256) {
    failed = true;
    console.error(`${m.prefix}: the conversion differs from the manifest (sha256 ${sha(out.json).slice(0, 12)}…, expected ${m.sha256.slice(0, 12)}…): is SVGO the pinned version?`);
  } else console.log(`${m.prefix}: ${out.total} icons → ${path}`);
  if (have && have !== path && existsSync(have)) console.warn(`  note: ${have} is read first and doesn't match the manifest; delete it`);
}
if (failed) process.exit(1);
