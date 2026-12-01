// Dev helper: render .fd files (or bundled examples) to SVG next to them. Usage: tsx scripts/preview.mts [files...]
import { readFileSync, writeFileSync } from 'node:fs';
import { render, EXAMPLES } from '../src/index.ts';
const files = process.argv.slice(2);
const items = files.length ? files.map((f) => [f.replace(/\.fd$/, ''), readFileSync(f, 'utf8')]) : Object.entries(EXAMPLES).map(([k, v]) => [`/tmp/fd-example-${k}`, v.source]);
for (const [out, src] of items) {
  const r = await render(src, { icons: () => ({ body: '<rect width="24" height="24" rx="5" fill="#94a3b8"/>', width: 24, height: 24 }) });
  writeFileSync(out + '.svg', r.svg);
  console.log(out + '.svg', r.diagnostics.length ? r.diagnostics.map((d) => d.message).join('; ') : 'ok');
}
