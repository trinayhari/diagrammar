// Dev helper: render .dg files (or the bundled examples) to SVG next to them, with real icons when the
// cli package's icon sets are installed. Usage: tsx scripts/preview.mts [files...]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { render, EXAMPLES, type IconData } from '../src/index.ts';

const sets: Record<string, any> = {};
for (const p of ['logos', 'lucide', 'mdi', 'simple-icons']) {
  const f = new URL(`../../cli/node_modules/@iconify-json/${p}/icons.json`, import.meta.url);
  if (existsSync(f)) sets[p] = JSON.parse(readFileSync(f, 'utf8'));
}
const icons = (name: string): IconData | undefined => {
  const [p, n] = name.split(':');
  const s = sets[p];
  if (!s) return { body: '<rect width="24" height="24" rx="5" fill="#94a3b8"/>', width: 24, height: 24 };
  const ic = s.icons[n] ?? s.icons[s.aliases?.[n]?.parent];
  return ic && { body: ic.body, width: ic.width ?? s.width ?? 24, height: ic.height ?? s.height ?? 24 };
};
const files = process.argv.slice(2);
const items = files.length ? files.map((f) => [f.replace(/\.dg$/, ''), readFileSync(f, 'utf8')]) : Object.entries(EXAMPLES).map(([k, v]) => [`/tmp/fd-example-${k}`, v.source]);
for (const [out, src] of items) {
  const r = await render(src, { icons });
  writeFileSync(out + '.svg', r.svg);
  console.log(out + '.svg', r.diagnostics.length ? r.diagnostics.map((d) => d.message).join('; ') : 'ok');
}
