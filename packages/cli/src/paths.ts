import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

let root: string | undefined;

/** The package's root folder (holds package.json and fonts/), from src/ in tests or dist/ when built. */
export function packageRoot(): string {
  if (root) return root;
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 5; i++) {
    const pkg = join(dir, 'package.json');
    if (existsSync(pkg) && JSON.parse(readFileSync(pkg, 'utf8')).name === 'diagrammar') return (root = dir);
    dir = dirname(dir);
  }
  return (root = resolve(dirname(fileURLToPath(import.meta.url)), '..'));
}

let version: string | undefined;
export function packageVersion(): string {
  if (version) return version;
  try {
    version = JSON.parse(readFileSync(join(packageRoot(), 'package.json'), 'utf8')).version as string;
  } catch {
    version = '0.0.0';
  }
  return version;
}

/**
 * Where the built editor lives: dist/web (copied at build time) or the monorepo's apps/web/dist. When both
 * exist (in the monorepo), the newer build wins, so rebuilding only the editor is picked up without
 * rebuilding the CLI.
 */
export function defaultWebDir(): string | undefined {
  const candidates = [join(packageRoot(), 'dist', 'web'), resolve(packageRoot(), '..', '..', 'apps', 'web', 'dist')];
  const built = candidates
    .map((d) => ({ d, index: join(d, 'index.html') }))
    .filter((c) => existsSync(c.index))
    .map((c) => ({ d: c.d, at: statSync(c.index).mtimeMs }));
  built.sort((a, b) => b.at - a.at);
  return built[0]?.d;
}

/** A command line that starts this Diagrammar: what agent configs (`diagrammar init`, the editor's Connect dialog) show. */
export interface LaunchCommand {
  command: string;
  args: string[];
}

/**
 * How to start the Diagrammar that's running now. Installed from npm (under a `node_modules` folder, as `npx` and
 * `npm install` put it), that's `npx -y diagrammar`; run from a source checkout, `npx diagrammar` would fetch another
 * copy (or nothing, before it's published), so it's `node <checkout>/packages/cli/dist/cli.js`.
 */
export function launchCommand(root = packageRoot()): LaunchCommand {
  const cli = join(root, 'dist', 'cli.js');
  if (root.split(/[\\/]/).includes('node_modules') || !existsSync(cli)) return { command: 'npx', args: ['-y', 'diagrammar'] };
  return { command: 'node', args: [cli] };
}

/** A launch command plus arguments as one shell line, quoting what needs it. */
export function shellLine(cmd: LaunchCommand, ...args: string[]): string {
  return [cmd.command, ...cmd.args, ...args].map((a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`)).join(' ');
}
