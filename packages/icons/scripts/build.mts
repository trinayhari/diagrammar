/**
 * Builds sets/{aws,azure,gcp,k8s}.json (Iconify JSON) and their sets/*.meta.json from the vendors' official
 * downloads (src/sources.ts pins each one), plus index.js, the manifest the server and the editor read, and
 * sets/{aws,gcp}.names.json (names only). The conversion itself is src/convert.ts, which the published CLI also runs
 * to download the AWS and Google Cloud icons on first use. sets/aws.json and sets/gcp.json are git-ignored: their
 * vendors don't allow redistributing them (../NOTICE); everyone else gets them with `pnpm icons:fetch`.
 *
 *   pnpm --filter @diagrammar/icons build:icons                  # download (cached in .cache/), convert, write
 *   pnpm --filter @diagrammar/icons build:icons --update-hashes  # accept new downloads at the pinned URLs
 *   pnpm --filter @diagrammar/icons check-sources                # is a newer release out?
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SET_INFO, convertAws, convertAzure, convertGcp, convertK8s, serializeSet, unzipSvgs, type SetBuilder, type SetInfo } from '../src/convert.ts';
import { AWS, AZURE, GCP, K8S, type ZipSource } from '../src/sources.ts';
import { ROOT, download as get } from './download.mts';

const OUT = join(ROOT, 'sets');
const args = new Set(process.argv.slice(2));
const UPDATE = args.has('--update-hashes');
const download = (url: string, file: string, sha256?: string) => get(url, file, sha256, { update: UPDATE });

const unzip = async (src: ZipSource, file: string) => unzipSvgs(new Uint8Array(await download(src.url, file, src.sha256)));

function write(set: SetBuilder, info: SetInfo) {
  const out = serializeSet(set, info);
  writeFileSync(join(OUT, `${set.prefix}.json`), out.json);
  writeFileSync(join(OUT, `${set.prefix}.meta.json`), out.meta);
  console.log(
    `${set.prefix}: ${out.total} icons, ${out.aliases} aliases, ${(out.bytes / 1024).toFixed(0)} KB` +
      (set.skipped.length ? `; ${set.skipped.length} duplicates skipped` : ''),
  );
  if (args.has('--verbose')) for (const s of set.skipped) console.log(`  skipped ${s}`);
  return { ...info, total: out.total, aliases: out.aliases, bytes: out.bytes, sha256: createHash('sha256').update(out.json).digest('hex') };
}

/** The names of a set the npm package may not ship (no artwork): committed, so search works before a download. */
function writeNames(prefix: string, version: string) {
  const set = JSON.parse(readFileSync(join(OUT, `${prefix}.json`), 'utf8')) as { icons: Record<string, unknown>; aliases?: Record<string, { parent: string }> };
  const names = { prefix, version, icons: Object.keys(set.icons), aliases: Object.fromEntries(Object.entries(set.aliases ?? {}).map(([a, v]) => [a, v.parent])) };
  writeFileSync(join(OUT, `${prefix}.names.json`), JSON.stringify(names) + '\n');
}

async function checkSources() {
  const page = async (url: string) => (await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' } })).text();
  const aws = /https:\/\/d1\.awsstatic\.com\/[^"']*Icon-package_\d+[^"']*\.zip/.exec(await page(AWS.page))?.[0];
  console.log(aws === AWS.zip.url ? `AWS: up to date (${AWS.version})` : `AWS: the page links ${aws ?? 'no package'} (pinned ${AWS.zip.url})`);
  const az = /https:\/\/arch-center\.azureedge\.net\/icons\/Azure_Public_Service_Icons_V\d+\.zip/.exec(await page(AZURE.page))?.[0];
  console.log(az === AZURE.zip.url ? `Azure: up to date (${AZURE.version})` : `Azure: the page links ${az ?? 'no zip'} (pinned ${AZURE.zip.url})`);
  for (const z of [GCP.core, GCP.categories]) {
    const buf = Buffer.from(await (await fetch(z.url)).arrayBuffer());
    const sha = createHash('sha256').update(buf).digest('hex');
    console.log(sha === z.sha256 ? `Google Cloud: ${z.url.split('/').pop()} unchanged` : `Google Cloud: ${z.url} changed (sha256 ${sha})`);
  }
  // The pin is a commit of the whole repository, usually newer than the last change to icons/: compare the last
  // change to icons/ as of the pin with the last change on master.
  const lastIconsChange = async (ref?: string) => {
    const res = await fetch(`https://api.github.com/repos/kubernetes/community/commits?path=icons&per_page=1${ref ? `&sha=${ref}` : ''}`);
    return res.ok ? ((await res.json()) as Array<{ sha: string }>)[0]?.sha : undefined;
  };
  const [latest, pinned] = await Promise.all([lastIconsChange(), lastIconsChange(K8S.commit)]);
  console.log(
    !latest || !pinned
      ? 'Kubernetes: could not ask GitHub'
      : latest === pinned
        ? `Kubernetes: up to date (icons/ last changed in ${latest.slice(0, 7)}, pinned ${K8S.version})`
        : `Kubernetes: icons/ changed in ${latest} after the pinned ${K8S.commit}`,
  );
}

async function main() {
  if (args.has('--check')) return checkSources();
  mkdirSync(OUT, { recursive: true });
  const k8sFile = async (file: string) =>
    (await download(`${K8S.raw}/${K8S.commit}/icons/svg/${file}.svg`, `k8s-${K8S.commit.slice(0, 7)}-${file.replace(/\//g, '_')}.svg`)).toString('utf8');
  const built = [
    { ...write(convertAws(await unzip(AWS.zip, 'aws-icon-package.zip')), SET_INFO.aws), redistributable: AWS.redistributable, download: AWS.zip.bytes },
    { ...write(convertAzure(await unzip(AZURE.zip, `azure-${AZURE.version}.zip`)), SET_INFO.azure), redistributable: AZURE.redistributable, download: AZURE.zip.bytes },
    {
      ...write(convertGcp(await unzip(GCP.core, 'gcp-core-products-icons.zip'), await unzip(GCP.categories, 'gcp-category-icons.zip')), SET_INFO.gcp),
      redistributable: GCP.redistributable,
      download: GCP.core.bytes + GCP.categories.bytes,
    },
    { ...write(await convertK8s(k8sFile), SET_INFO.k8s), redistributable: K8S.redistributable, download: undefined },
  ];
  for (const b of built) if (!b.redistributable) writeNames(b.prefix, b.version);
  const manifest = built.map(({ prefix, name, version, released, release, page, author, license, description, samples, total, aliases, bytes, sha256, redistributable, download }) => ({
    prefix,
    name,
    version,
    released,
    release,
    source: page,
    author: author.name,
    license: license.title,
    licenseUrl: license.url,
    ...('spdx' in license ? { spdx: license.spdx } : {}),
    description,
    samples,
    total,
    aliases,
    bytes,
    sha256,
    redistributable,
    ...(download ? { downloadBytes: download } : {}),
    file: `sets/${prefix}.json`,
    meta: `sets/${prefix}.meta.json`,
  }));
  writeFileSync(
    join(ROOT, 'index.js'),
    `// Generated by scripts/build.mts: the official sets in sets/*.json (Iconify JSON) and sets/*.meta.json.\n` +
      `export const OFFICIAL_ICON_SETS = ${JSON.stringify(manifest, null, 2)};\n\n` +
      `export const OFFICIAL_PREFIXES = OFFICIAL_ICON_SETS.map((s) => s.prefix);\n`,
  );
  const total = manifest.reduce((n, s) => n + s.bytes, 0);
  console.log(`total ${(total / 1024 / 1024).toFixed(2)} MB in sets/*.json`);
}

await main();
