#!/usr/bin/env node
// The site's AWS and Google Cloud icons (public/icons/aws-*.svg, gcp-*.svg). Their vendors don't allow
// redistributing the icons, so they aren't in the repository: this writes them from the sets the CLI downloads on
// first use, running `pnpm icons:fetch` first when they aren't on this machine yet. `dev`, `build` and `test` run it;
// make-assets.mjs writes the Azure and Kubernetes icons from packages/icons/sets.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { officialSetPath, requireOfficialSetPath } from '@diagrammar/icons/locate';

const site = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The icons the page shows, by set. */
export const SITE_ICONS = {
  aws: ['lambda', 's3', 'dynamodb', 'api-gateway', 'cloudfront', 'aurora', 'sqs', 'ses'],
  azure: ['functions', 'cosmos-db', 'app-services', 'storage-accounts', 'kubernetes-services', 'key-vaults'],
  gcp: ['cloud-run', 'bigquery', 'cloud-storage', 'gke', 'cloud-sql', 'vertex-ai'],
  k8s: ['pod', 'deploy', 'svc', 'ing', 'sts', 'hpa'],
};
/** Downloaded, not committed. */
export const DOWNLOADED = ['aws', 'gcp'];

/** Writes public/icons/<prefix>-<name>.svg for each name, from the set's Iconify JSON at `file`. */
export function writeIcons(prefix, names, file) {
  const set = JSON.parse(readFileSync(file, 'utf8'));
  for (const name of names) {
    const resolved = set.icons[name] ? name : set.aliases?.[name]?.parent;
    const icon = set.icons[resolved];
    if (!icon) throw new Error(`${prefix}:${name} is not in ${file}`);
    const w = icon.width ?? set.width ?? 16;
    const h = icon.height ?? set.height ?? 16;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${icon.left ?? 0} ${icon.top ?? 0} ${w} ${h}" width="${w}" height="${h}">${icon.body}</svg>\n`;
    const out = join(site, 'public', 'icons', `${prefix}-${name}.svg`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, svg);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (DOWNLOADED.some((p) => !officialSetPath(p))) {
    execFileSync('pnpm', ['--filter', '@diagrammar/icons', 'run', 'vendor:fetch'], { cwd: site, stdio: 'inherit', shell: process.platform === 'win32' });
  }
  for (const p of DOWNLOADED) writeIcons(p, SITE_ICONS[p], requireOfficialSetPath(p));
}
