// Copy the official icon sets the package may ship into dist/icons, from @diagrammar/icons (packages/icons):
//   - Azure and Kubernetes (redistributable): the sets (<prefix>.json) and their meta
//   - AWS and Google Cloud (not redistributable): only their names, titles and keywords (<prefix>.names.json,
//     <prefix>.meta.json; no artwork), so search and placeholders work before the icons are downloaded on first use
//   - the vendors' terms (LICENSES/), which NOTICE points to
// test/pack.test.ts checks that no AWS or Google Cloud artwork ends up in the package.
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const icons = dirname(createRequire(join(pkg, 'package.json')).resolve('@diagrammar/icons/package.json'));
const { OFFICIAL_ICON_SETS } = await import(join(icons, 'index.js'));
const out = join(pkg, 'dist', 'icons');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'LICENSES'), { recursive: true });

const shipped = [];
for (const s of OFFICIAL_ICON_SETS) {
  copyFileSync(join(icons, s.meta), join(out, `${s.prefix}.meta.json`));
  if (s.redistributable) {
    copyFileSync(join(icons, s.file), join(out, `${s.prefix}.json`));
    shipped.push(`${s.prefix} (${s.total} icons)`);
  } else {
    // Committed in packages/icons (the artwork itself isn't in the repository).
    copyFileSync(join(icons, 'sets', `${s.prefix}.names.json`), join(out, `${s.prefix}.names.json`));
    shipped.push(`${s.prefix} (names only; downloaded on first use)`);
  }
}
for (const f of readdirSync(join(icons, 'LICENSES'))) copyFileSync(join(icons, 'LICENSES', f), join(out, 'LICENSES', f));
console.log(`Copied icon sets to ${out}: ${shipped.join(', ')}`);
