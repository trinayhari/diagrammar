// Runs before `npm pack` (and pnpm's): build from scratch, so the package always ships dist/ (cli.js, the editor, the
// icon sets it may ship), then write the manifest npm publishes: package.json without its devDependencies, whose
// "workspace:*" ranges only mean something in the monorepo (core and @diagrammar/icons are bundled into dist, so the
// published package depends on nothing under @diagrammar), and without scripts. restore.mjs (postpack) puts the
// monorepo's package.json back. Set DIAGRAMMAR_SKIP_PREPACK_BUILD=1 when dist was just built (the release workflow).
//
// `npm publish` from this folder is refused: npm reads package.json again after packing, for the metadata it sends the
// registry, so the published manifest would have to stay in place until the upload, and a publish that fails then
// would leave it there. scripts/release.mjs packs (and restores) first, then publishes the tarball.
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = join(pkg, 'package.json');
const backup = join(pkg, '.package.json.monorepo');

// A pack that stopped half way left the monorepo's package.json in the backup: put it back first.
if (existsSync(backup)) copyFileSync(backup, manifest);

if (process.env.npm_command === 'publish') {
  console.error(
    'diagrammar: publish with `pnpm --filter diagrammar release` (node scripts/release.mjs, which takes npm publish\'s options),\n' +
      'not `npm publish` here: it packs, puts the monorepo\'s package.json back, then publishes the tarball, so a failed\n' +
      'publish can\'t leave package.json changed.',
  );
  process.exit(1);
}

if (process.env.DIAGRAMMAR_SKIP_PREPACK_BUILD !== '1') {
  // This package and its workspace dependencies (core, icons, the editor), in order.
  execSync('pnpm --filter "diagrammar..." run build', { stdio: 'inherit', cwd: pkg });
}
for (const f of ['dist/cli.js', 'dist/index.js', 'dist/index.d.ts', 'dist/web/index.html', 'dist/icons/azure.json', 'dist/icons/aws.names.json'])
  if (!existsSync(join(pkg, f))) {
    console.error(`diagrammar: ${f} is missing; build first (pnpm --filter "diagrammar..." run build).`);
    process.exit(1);
  }

const json = JSON.parse(readFileSync(manifest, 'utf8'));
copyFileSync(manifest, backup);
delete json.devDependencies;
delete json.scripts; // nothing runs for people who install it
const leftover = JSON.stringify(json).match(/"(@diagrammar\/[^"]+|workspace:[^"]*)"/);
if (leftover) {
  copyFileSync(backup, manifest);
  console.error(`diagrammar: the published package.json would still name ${leftover[1]}`);
  process.exit(1);
}
writeFileSync(manifest, JSON.stringify(json, null, 2) + '\n');
