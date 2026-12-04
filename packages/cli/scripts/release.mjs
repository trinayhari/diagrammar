// Publishes diagrammar to npm: `pnpm --filter diagrammar release` (or `node scripts/release.mjs`), with any of npm
// publish's options after it (--dry-run, --provenance, --tag next, --otp 123456).
//
// It packs first (prepack builds and writes the manifest npm publishes; postpack puts the monorepo's package.json
// back), makes sure the monorepo's package.json is back, and only then publishes the tarball. So a publish that fails
// (not logged in, a one-time password, the version already taken, the network) or is interrupted can't leave
// package.json changed: npm reads a directory's package.json again after packing, for the metadata it sends the
// registry, which is why `npm publish` from this folder is refused (prepack.mjs) rather than swapped around.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = join(pkg, 'package.json');
const backup = join(pkg, '.package.json.monorepo');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function restore() {
  if (existsSync(backup)) {
    copyFileSync(backup, manifest);
    rmSync(backup);
  }
}

restore(); // a pack that stopped half way before this one
const before = readFileSync(manifest, 'utf8');
const tmp = mkdtempSync(join(tmpdir(), 'diagrammar-release-'));
// Ctrl-C reaches npm too; this script stays to put package.json back and clean up.
const ignore = () => {};
process.on('SIGINT', ignore);
process.on('SIGTERM', ignore);
function release() {
  const packed = spawnSync(npm, ['pack', '--pack-destination', tmp], { cwd: pkg, stdio: 'inherit', shell: process.platform === 'win32' });
  restore();
  if (readFileSync(manifest, 'utf8') !== before) {
    console.error('diagrammar: package.json changed while packing; nothing was published. Check it with git diff.');
    return 1;
  }
  if (packed.status !== 0) {
    console.error('diagrammar: npm pack failed; nothing was published.');
    return packed.status ?? 1;
  }
  const tarballs = readdirSync(tmp).filter((f) => f.endsWith('.tgz'));
  if (tarballs.length !== 1) {
    console.error(`diagrammar: expected one tarball from npm pack, found ${tarballs.length}; nothing was published.`);
    return 1;
  }
  // A tarball's manifest is the one inside it (no devDependencies, no scripts), and npm runs no scripts for it.
  const published = spawnSync(npm, ['publish', join(tmp, tarballs[0]), ...process.argv.slice(2)], {
    cwd: pkg,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  return published.status ?? 1;
}

try {
  process.exitCode = release();
} finally {
  restore();
  rmSync(tmp, { recursive: true, force: true });
}
