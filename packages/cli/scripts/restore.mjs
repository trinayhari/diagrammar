// Puts back the monorepo's package.json that prepack.mjs set aside for the published manifest: after `npm pack`
// (postpack), and after `npm publish` has uploaded (postpublish; npm reads package.json again after packing for the
// metadata it sends the registry, so postpack must leave the published manifest in place then).
import { copyFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const backup = join(pkg, '.package.json.monorepo');
if (process.env.npm_lifecycle_event === 'postpack' && process.env.npm_command === 'publish') {
  console.error('diagrammar: package.json is the published manifest until npm publish finishes (if it fails, run node scripts/restore.mjs).');
} else if (existsSync(backup)) {
  copyFileSync(backup, join(pkg, 'package.json'));
  rmSync(backup);
}
