// Runs after `npm pack` / `npm publish`: put back the monorepo's package.json that prepack.mjs set aside.
import { copyFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const backup = join(pkg, '.package.json.monorepo');
if (existsSync(backup)) {
  copyFileSync(backup, join(pkg, 'package.json'));
  rmSync(backup);
}
