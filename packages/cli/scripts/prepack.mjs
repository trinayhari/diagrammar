// Runs before `npm pack` / `npm publish` (and pnpm's): build from scratch, so the package always ships dist/ (cli.js,
// the editor, the icon sets it may ship), then write the manifest npm publishes: package.json without its
// devDependencies, whose "workspace:*" ranges only mean something in the monorepo (core and @diagrammar/icons are
// bundled into dist, so the published package depends on nothing under @diagrammar). restore.mjs puts the monorepo's
// package.json back: after `npm pack` (postpack), or after `npm publish` uploaded (postpublish), since npm reads
// package.json again after packing for what it sends the registry. Set DIAGRAMMAR_SKIP_PREPACK_BUILD=1 when dist was
// just built (the release workflow).
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = join(pkg, 'package.json');
const backup = join(pkg, '.package.json.monorepo');

// A pack that stopped half way left the monorepo's package.json in the backup: put it back first.
if (existsSync(backup)) copyFileSync(backup, manifest);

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
// No scripts for people who install it; `npm publish` runs the published manifest's postpublish, which restores.
json.scripts = process.env.npm_command === 'publish' ? { postpublish: 'node scripts/restore.mjs' } : undefined;
const leftover = JSON.stringify(json).match(/"(@diagrammar\/[^"]+|workspace:[^"]*)"/);
if (leftover) {
  copyFileSync(backup, manifest);
  console.error(`diagrammar: the published package.json would still name ${leftover[1]}`);
  process.exit(1);
}
writeFileSync(manifest, JSON.stringify(json, null, 2) + '\n');
