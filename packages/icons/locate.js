// Where the official sets' Iconify JSON is on this machine (Node only). AWS's and Google's terms don't allow
// redistributing their icons, so sets/aws.json and sets/gcp.json aren't in the repository: `pnpm icons:fetch` (or
// the CLI's first-use download, or `diagrammar icons install`) downloads the vendors' pinned zips, converts them and
// caches the result where the CLI looks for it. Azure's and the Kubernetes sets are in sets/.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OFFICIAL_ICON_SETS } from './index.js';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * The CLI's icon cache: $DIAGRAMMAR_ICON_CACHE, else $XDG_CACHE_HOME/diagrammar/icons, else ~/.cache/diagrammar/icons
 * (%LOCALAPPDATA%\diagrammar\cache\icons on Windows). Keep in step with iconCacheDir() in packages/cli/src/official-icons.ts
 * (a CLI test checks they agree).
 */
export function iconCacheDir() {
  const own = process.env.DIAGRAMMAR_ICON_CACHE ?? process.env.FLOWDRAFT_ICON_CACHE;
  if (own) return resolve(own);
  const xdg = process.env.XDG_CACHE_HOME;
  if (xdg) return join(resolve(xdg), 'diagrammar', 'icons');
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) return join(process.env.LOCALAPPDATA, 'diagrammar', 'cache', 'icons');
  return join(homedir(), '.cache', 'diagrammar', 'icons');
}

/** The cache file of a set: <cache>/<prefix>-<version>.json, the file the CLI's first-use download writes. */
export function cachedSetPath(prefix) {
  const m = OFFICIAL_ICON_SETS.find((s) => s.prefix === prefix);
  if (!m) throw new Error(`No official icon set "${prefix}"`);
  return join(iconCacheDir(), `${prefix}-${m.version}.json`);
}

/** A set's Iconify JSON: this package's sets/<prefix>.json if it's there, else the cached download; undefined if neither. */
export function officialSetPath(prefix) {
  const m = OFFICIAL_ICON_SETS.find((s) => s.prefix === prefix);
  if (!m) return undefined;
  const local = join(here, m.file);
  if (existsSync(local)) return local;
  const cached = cachedSetPath(prefix);
  return existsSync(cached) ? cached : undefined;
}

/** Like officialSetPath(), but throws with how to get the set when it isn't here. */
export function requireOfficialSetPath(prefix) {
  const p = officialSetPath(prefix);
  if (p) return p;
  throw new Error(`The ${prefix} icon set isn't downloaded yet (${cachedSetPath(prefix)}). Run \`pnpm icons:fetch\` once (it downloads the vendor's pinned release).`);
}
