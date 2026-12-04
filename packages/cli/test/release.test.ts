/**
 * Publishing can't leave the monorepo's package.json changed: `npm publish` from the package folder is refused (npm
 * would read the swapped manifest again after packing, so it would have to stay swapped until the upload), and
 * scripts/release.mjs packs, puts package.json back, and only then publishes the tarball, whether that works or not.
 * Runs in a copy of the package, against a registry that isn't there (nothing is published).
 */
import { spawn } from 'node:child_process';
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensureBuilt, pkg } from './build.js';
import { tempDir } from './helpers.js';

let dir: string;
let copy: string;
let cleanup: () => Promise<void>;
let original: string;

// No npm_* variables from the runner (pnpm sets npm_command), no login, and a registry nothing listens on.
const env = () => {
  const e: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^npm_/i.test(k)));
  writeFileSync(join(dir, 'npmrc'), '');
  return { ...e, DIAGRAMMAR_SKIP_PREPACK_BUILD: '1', npm_config_userconfig: join(dir, 'npmrc'), npm_config_registry: 'http://127.0.0.1:9/', npm_config_loglevel: 'error', npm_config_update_notifier: 'false', npm_config_fetch_retries: '0', npm_config_audit: 'false' };
};
const run = (cmd: string, args: string[]) =>
  new Promise<{ status: number | null; out: string }>((done) => {
    const child = spawn(cmd, args, { cwd: copy, env: env() });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (status) => done({ status, out }));
  });
const unchanged = () => {
  expect(readFileSync(join(copy, 'package.json'), 'utf8')).toBe(original);
  expect(existsSync(join(copy, '.package.json.monorepo'))).toBe(false);
};

beforeAll(async () => {
  await ensureBuilt({ web: true });
  ({ dir, cleanup } = await tempDir('diagrammar-release-'));
  copy = join(dir, 'diagrammar');
  for (const f of ['package.json', 'dist', 'fonts', 'scripts', 'LICENSE', 'NOTICE', 'README.md']) cpSync(join(pkg, f), join(copy, f), { recursive: true });
  original = readFileSync(join(copy, 'package.json'), 'utf8');
}, 600_000);
afterAll(() => cleanup?.());

describe('publishing', () => {
  it('refuses `npm publish` in the package folder, and leaves package.json as it was', async () => {
    const r = await run('npm', ['publish']);
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/publish with `pnpm --filter diagrammar release`/);
    unchanged();
  }, 300_000);

  it('puts package.json back before publishing, so a failed publish leaves it as it was', async () => {
    const r = await run('node', ['scripts/release.mjs']);
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/ENEEDAUTH|ECONNREFUSED|need auth/);
    unchanged();
  }, 300_000);

  it('publishes the packed tarball (dry run)', async () => {
    const r = await run('node', ['scripts/release.mjs', '--dry-run', '--json']);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toMatch(/"id": "diagrammar@\d+\.\d+\.\d+"/);
    unchanged();
  }, 300_000);

  it('first repairs a package.json that an interrupted pack left swapped', async () => {
    const published = JSON.parse(original);
    delete published.devDependencies;
    delete published.scripts;
    writeFileSync(join(copy, '.package.json.monorepo'), original);
    writeFileSync(join(copy, 'package.json'), JSON.stringify(published, null, 2));
    const r = await run('node', ['scripts/release.mjs', '--dry-run']);
    expect(r.status, r.out).toBe(0);
    unchanged();
  }, 300_000);
});
