import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const pkg = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const cli = join(pkg, 'dist', 'cli.js');
const web = resolve(pkg, '..', '..', 'apps', 'web');
const core = resolve(pkg, '..', 'core');
const icons = resolve(pkg, '..', 'icons');

function newestMtime(dir: string): number {
  let t = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newestMtime(p) : statSync(p).mtimeMs);
  }
  return t;
}

const older = (file: string, ...dirs: string[]) => !existsSync(file) || statSync(file).mtimeMs < Math.max(...dirs.map(newestMtime));

/**
 * Tests that run the real built CLI (or pack it) build it when it's missing or older than the sources (with the
 * editor too when `web`), one test file at a time (a lock folder), since vitest runs files in parallel.
 */
export async function ensureBuilt(opts: { web?: boolean } = {}): Promise<void> {
  const lock = join(pkg, 'node_modules', '.diagrammar-test-build.lock');
  for (let i = 0; ; i++) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      if (i > 3000) throw new Error(`Timed out waiting for ${lock} (remove it if no test is running)`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  try {
    let cliStale = older(cli, join(pkg, 'src'), join(core, 'src'), join(icons, 'src'));
    if (opts.web && older(join(web, 'dist', 'index.html'), join(web, 'src'), join(core, 'src'))) {
      execFileSync('pnpm', ['run', 'build'], { cwd: web, stdio: 'ignore' });
      cliStale = true; // copy the new editor into dist/web
    }
    if (opts.web && !existsSync(join(pkg, 'dist', 'web', 'index.html'))) cliStale = true;
    if (cliStale) execFileSync('pnpm', ['run', 'build'], { cwd: pkg, stdio: 'ignore' });
  } finally {
    rmdirSync(lock);
  }
}
