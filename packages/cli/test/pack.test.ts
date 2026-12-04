/**
 * What `npm publish` would upload: pack the built package (in a copy, so the real package.json is never touched) and
 * look inside the tarball. AWS's and Google's icons must not be in it (their terms allow using them in diagrams, not
 * redistributing them; the CLI downloads them on first use), and the manifest must not name the monorepo's
 * workspace packages.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requireOfficialSetPath } from '@diagrammar/icons/locate';
import { ensureBuilt, pkg } from './build.js';
import { tempDir } from './helpers.js';

interface PackResult {
  filename: string;
  size: number;
  unpackedSize: number;
  files: Array<{ path: string; size: number }>;
}

let dir: string;
let cleanup: () => Promise<void>;
let pack: PackResult;
let unpacked: string;
let files: string[];

function walk(root: string, d = root): string[] {
  return readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(root, join(d, e.name)) : [relative(root, join(d, e.name))]));
}

beforeAll(async () => {
  await ensureBuilt({ web: true });
  ({ dir, cleanup } = await tempDir('diagrammar-pack-'));
  const copy = join(dir, 'diagrammar');
  for (const f of ['package.json', 'dist', 'fonts', 'scripts', 'LICENSE', 'NOTICE', 'README.md']) cpSync(join(pkg, f), join(copy, f), { recursive: true });
  const out = execFileSync('npm', ['pack', '--json', '--pack-destination', dir], {
    cwd: copy,
    env: { ...process.env, DIAGRAMMAR_SKIP_PREPACK_BUILD: '1', npm_config_loglevel: 'error' },
    encoding: 'utf8',
  });
  pack = (JSON.parse(out.slice(out.indexOf('['))) as PackResult[])[0];
  unpacked = join(dir, 'unpacked');
  cpSync(copy, join(dir, 'after-pack'), { recursive: true, filter: (s) => !s.includes('node_modules') });
  execFileSync('mkdir', ['-p', unpacked]);
  execFileSync('tar', ['-xzf', join(dir, pack.filename), '-C', unpacked]);
  files = walk(join(unpacked, 'package'));
}, 600_000);
afterAll(() => cleanup?.());

describe('npm pack', () => {
  it('ships the CLI, the editor, fonts, the icon sets it may ship and the license files', () => {
    for (const f of [
      'package.json',
      'README.md',
      'LICENSE',
      'NOTICE',
      'dist/cli.js',
      'dist/index.js',
      'dist/index.d.ts',
      'dist/web/index.html',
      'dist/icons/azure.json',
      'dist/icons/k8s.json',
      'dist/icons/aws.names.json',
      'dist/icons/gcp.names.json',
      'dist/icons/aws.meta.json',
      'dist/icons/LICENSES/AWS.md',
      'fonts/Geist-Regular.ttf',
      'fonts/OFL.txt',
    ])
      expect(files, f).toContain(f);
    expect(files.filter((f) => f.startsWith('scripts/') || f.startsWith('src/') || f.startsWith('test/'))).toEqual([]);
    console.log(`diagrammar tarball: ${(pack.size / 1024 / 1024).toFixed(2)} MB packed, ${(pack.unpackedSize / 1024 / 1024).toFixed(2)} MB unpacked, ${pack.files.length} files`);
    expect(pack.size).toBeLessThan(8 * 1024 * 1024);
  });

  it('has no AWS or Google Cloud icon files', () => {
    const named = files.filter((f) => /(^|\/)(aws|gcp)[^/]*\.(json|svg|zip)$/i.test(f) && !/\.(names|meta)\.json$/.test(f));
    expect(named).toEqual([]);
    // The only SVGs are the editor's own app icons and favicons (apps/web/public).
    const svgs = files.filter((f) => f.endsWith('.svg'));
    expect(svgs.length).toBeGreaterThan(0);
    for (const f of svgs) expect(f).toMatch(/^dist\/web\/(favicon[\w-]*|app-icon[\w-]*)\.svg$/);
  });

  it('has none of their artwork anywhere, not even inlined into a bundle or a source map', () => {
    const sets = join(pkg, '..', 'icons', 'sets');
    const samples: string[] = [];
    for (const prefix of ['aws', 'gcp']) {
      // Not in the repository: the download `pnpm icons:fetch` caches.
      const set = JSON.parse(readFileSync(requireOfficialSetPath(prefix), 'utf8')) as { icons: Record<string, { body: string }> };
      const bodies = Object.values(set.icons);
      // Path data from icons across the set: long enough to be unique to the artwork.
      for (let i = 0; i < bodies.length; i += Math.max(1, Math.floor(bodies.length / 40))) {
        const d = /\sd="([^"]{60,})"/.exec(bodies[i].body)?.[1];
        if (d) samples.push(d.slice(0, 60));
      }
    }
    expect(samples.length).toBeGreaterThan(40);
    const hits: string[] = [];
    for (const f of files) {
      const path = join(unpacked, 'package', f);
      if (statSync(path).size > 20 * 1024 * 1024) continue;
      const text = readFileSync(path, 'latin1');
      for (const s of samples) if (text.includes(s)) hits.push(`${f}: ${s}`);
      if (/\b(aws|gcp)-[a-z0-9-]+_[a-z0-9]+\b/.test(text) && /id="(aws|gcp)-/.test(text)) hits.push(`${f}: an aws-/gcp- prefixed icon id`);
    }
    expect(hits).toEqual([]);
    // (The check would catch them: the bundled Azure set's artwork is found the same way.)
    const azure = JSON.parse(readFileSync(join(sets, 'azure.json'), 'utf8')) as { icons: Record<string, { body: string }> };
    const azureSample = /\sd="([^"]{60,})"/.exec(Object.values(azure.icons)[0].body)![1].slice(0, 60);
    expect(readFileSync(join(unpacked, 'package', 'dist', 'icons', 'azure.json'), 'latin1')).toContain(azureSample);
  });

  it('publishes a manifest without workspace packages, and puts the monorepo one back', () => {
    const published = JSON.parse(readFileSync(join(unpacked, 'package', 'package.json'), 'utf8'));
    expect(published.name).toBe('diagrammar');
    expect(published.devDependencies).toBeUndefined();
    expect(published.scripts).toBeUndefined();
    expect(JSON.stringify(published)).not.toMatch(/workspace:|@diagrammar\//);
    expect(published.bin).toEqual({ diagrammar: 'dist/cli.js' });
    for (const dep of ['@modelcontextprotocol/sdk', 'hono', '@resvg/resvg-js', 'elkjs', 'yaml', 'svgo', 'fflate']) expect(published.dependencies[dep], dep).toBeTruthy();
    // postpack restored the copy's package.json.
    expect(readFileSync(join(dir, 'after-pack', 'package.json'), 'utf8')).toBe(readFileSync(join(pkg, 'package.json'), 'utf8'));
  });
});
