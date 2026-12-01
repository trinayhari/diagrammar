// Copy the built editor (apps/web/dist) into dist/web so the published package serves it.
// In the monorepo the server also finds apps/web/dist directly, so this is optional at dev time.
import { cpSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(pkg, '..', '..', 'apps', 'web', 'dist');
const dst = join(pkg, 'dist', 'web');
if (existsSync(join(src, 'index.html'))) {
  rmSync(dst, { recursive: true, force: true });
  cpSync(src, dst, { recursive: true });
  console.log(`Copied the editor from ${src} to ${dst}`);
} else {
  console.log('No built editor at apps/web/dist; the server will show its fallback page (build @diagrammar/web to include it).');
}
