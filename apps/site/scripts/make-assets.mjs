#!/usr/bin/env node
// Builds every generated asset of the site and the brand folder from their sources, so the site build itself
// needs nothing but Vite. Run after changing a source: `pnpm --filter @diagrammar/site assets`.
//
//   brand/*.svg                      -> brand/png/<name>-512.png, -1024.png (long side), via resvg
//   brand/app-icon.svg, mark.svg     -> apps/site/public/ favicons, apple-touch-icon, manifest icons
//   brand/img/*.png (renders)        -> apps/site/public/img/*.avif + *.webp, background matched to the page
//   packages/icons/sets, brand/logos -> apps/site/public/icons, logos
//   apps/site/media/*.png            -> apps/site/public/img/editor-*, aws-web-app-* (.avif + .webp)
//   @fontsource woff2 files          -> apps/site/src/fonts/
//   the brand + Geist TTFs           -> apps/site/public/og.jpg (1200×630)
//
// It also writes apps/site/src/assets-manifest.json with each source's hash; a test fails when a source
// changed without running this script again.
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const site = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(site, '../..');
const brand = join(root, 'brand');
const pub = join(site, 'public');
const manifest = {};

const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16);
const note = (src) => {
  manifest[relative(root, src)] = hash(src);
};
const out = (file) => {
  mkdirSync(dirname(file), { recursive: true });
  return file;
};
const svgToPng = (svg, width) => new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng();

// 1. Brand PNG exports: every logo SVG at 512 and 1024 px on its long side.
for (const name of readdirSync(brand).filter((f) => f.endsWith('.svg') && !f.startsWith('favicon'))) {
  const svg = readFileSync(join(brand, name), 'utf8');
  note(join(brand, name));
  const [, , w, h] = /viewBox="([\d.\s-]+)"/.exec(svg)[1].trim().split(/\s+/).map(Number);
  for (const size of [512, 1024]) {
    const width = w >= h ? size : Math.round((size * w) / h);
    writeFileSync(out(join(brand, 'png', `${name.replace(/\.svg$/, '')}-${size}.png`)), svgToPng(svg, width));
  }
}

// 2. Favicons and app icons.
const appIcon = readFileSync(join(brand, 'app-icon.svg'), 'utf8');
const fav32 = readFileSync(join(brand, 'favicon-32.svg'), 'utf8');
const fav16 = readFileSync(join(brand, 'favicon-16.svg'), 'utf8');
note(join(brand, 'favicon-32.svg'));
note(join(brand, 'favicon-16.svg'));
// favicon.svg is the 32 px mark; in a dark browser UI its ink parts turn light.
const favicon = fav32
  .replace('<title>', '<style>@media (prefers-color-scheme: dark){.ink{fill:#FAFAFA}.edge{stroke:#FAFAFA}.dot{fill:#85C9EE}}</style><title>')
  .replace('<rect ', '<rect class="ink" ')
  .replace('<path ', '<path class="edge" ')
  .replace('<circle ', '<circle class="dot" ');
writeFileSync(out(join(pub, 'favicon.svg')), favicon);
writeFileSync(join(pub, 'favicon-32.png'), svgToPng(fav32, 32));
writeFileSync(join(pub, 'favicon-16.png'), svgToPng(fav16, 16));
writeFileSync(join(pub, 'apple-touch-icon.png'), svgToPng(appIcon, 180));
writeFileSync(join(pub, 'icon-192.png'), svgToPng(appIcon, 192));
writeFileSync(join(pub, 'icon-512.png'), svgToPng(appIcon, 512));
// The site shows these brand files as they are.
for (const name of ['mark.svg', 'lockup-horizontal.svg', 'lockup-horizontal-dark.svg']) {
  copyFileSync(join(brand, name), out(join(pub, 'brand', name)));
}

// 3. Renders and the editor screenshot, as WebP at the widths the page asks for. The renders' background is a
// noisy #F8F8F8; it is flattened to the exact colour of whatever they sit on (pixels near it blend smoothly
// into it), so no box or compression blocks show around the objects.
async function flatten(src, bg) {
  const { data, info } = await sharp(src).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const lo = 236;
  const hi = 246;
  for (let i = 0; i < data.length; i += 3) {
    const m = Math.min(data[i], data[i + 1], data[i + 2]);
    if (m <= lo) continue;
    const t = m >= hi ? 1 : ((m - lo) / (hi - lo)) ** 2 * (3 - 2 * ((m - lo) / (hi - lo)));
    for (let c = 0; c < 3; c++) data[i + c] = Math.round(data[i + c] + (bg - data[i + c]) * t);
  }
  return sharp(data, { raw: info }).png().toBuffer();
}
// Each width as AVIF (what the page's <picture> offers first, about half the bytes) and WebP (the fallback). Screenshots
// keep full-resolution colour (4:4:4) so coloured text and thin lines stay crisp.
async function webp(src, name, widths, { bg, crop, screenshot } = {}) {
  note(src);
  let buf = bg ? await flatten(src, bg) : readFileSync(src);
  if (crop) {
    const meta = await sharp(buf).metadata();
    const h = Math.round(meta.width / crop);
    buf = await sharp(buf).extract({ left: 0, top: Math.round((meta.height - h) / 2), width: meta.width, height: h }).toBuffer();
  }
  for (const w of widths) {
    await sharp(buf).resize({ width: w }).webp({ quality: 82, effort: 6, smartSubsample: true }).toFile(out(join(pub, 'img', `${name}-${w}.webp`)));
    await sharp(buf)
      .resize({ width: w })
      .avif({ quality: screenshot ? 62 : 58, effort: 6, chromaSubsampling: screenshot ? '4:4:4' : '4:2:0' })
      .toFile(join(pub, 'img', `${name}-${w}.avif`));
  }
}
await webp(join(brand, 'img/hero-diagram.png'), 'hero', [640, 1240, 1536], { bg: 250, crop: 1240 / 560 });
for (const card of ['code', 'hand', 'agent']) {
  await webp(join(brand, `img/card-${card}.png`), `card-${card}`, [400, 800], { bg: 252, crop: 400 / 260 });
}
// Replace media/editor-screenshot.png (2400×1500, the editor at 1200×750 @2x) with a newer screenshot and run
// this script again.
await webp(join(site, 'media/editor-screenshot.png'), 'editor', [640, 1200, 2400], { screenshot: true });

// The rendered AWS diagram beside its source. Re-render it after a theme change:
//   node packages/cli/dist/cli.js render docs/images/aws-web-app.dg -o apps/site/media/aws-web-app.png
await webp(join(site, 'media/aws-web-app.png'), 'aws-web-app', [640, 1200, 1800], { screenshot: true });

// 4. Vendor icons for the canvas mock and the icon cards, straight from the sets Diagrammar bundles.

const wanted = {
  aws: ['lambda', 's3', 'dynamodb', 'api-gateway', 'cloudfront', 'aurora', 'sqs', 'ses'],
  azure: ['functions', 'cosmos-db', 'app-services', 'storage-accounts', 'kubernetes-services', 'key-vaults'],
  gcp: ['cloud-run', 'bigquery', 'cloud-storage', 'gke', 'cloud-sql', 'vertex-ai'],
  k8s: ['pod', 'deploy', 'svc', 'ing', 'sts', 'hpa'],
};
for (const [prefix, names] of Object.entries(wanted)) {
  const file = join(root, 'packages/icons/sets', `${prefix}.json`);
  note(file);
  const set = JSON.parse(readFileSync(file, "utf8"));
  for (const name of names) {
    const resolved = set.icons[name] ? name : set.aliases?.[name]?.parent;
    const icon = set.icons[resolved];
    if (!icon) throw new Error(`${prefix}:${name} is not in packages/icons/sets/${prefix}.json`);
    const w = icon.width ?? set.width ?? 16;
    const h = icon.height ?? set.height ?? 16;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${icon.left ?? 0} ${icon.top ?? 0} ${w} ${h}" width="${w}" height="${h}">${icon.body}</svg>\n`;
    writeFileSync(out(join(pub, 'icons', `${prefix}-${name}.svg`)), svg);
  }
}

// Format and product logos (Iconify's logos, simple-icons and lucide sets), kept in brand/logos.
for (const name of ['terraform', 'kubernetes', 'helm', 'docker', 'mermaid', 'dot', 'drawio', 'svg', 'png', 'excalidraw', 'stripe']) {
  const src = join(brand, 'logos', `${name}.svg`);
  note(src);
  copyFileSync(src, out(join(pub, 'logos', `${name}.svg`)));
}

// 5. Fonts (SIL OFL 1.1), latin subset, self-hosted.
const fonts = {
  'geist-300.woff2': '@fontsource/geist/files/geist-latin-300-normal.woff2',
  'geist-400.woff2': '@fontsource/geist/files/geist-latin-400-normal.woff2',
  'geist-500.woff2': '@fontsource/geist/files/geist-latin-500-normal.woff2',
  'geist-mono-400.woff2': '@fontsource/geist-mono/files/geist-mono-latin-400-normal.woff2',
};
for (const [to, from] of Object.entries(fonts)) copyFileSync(require.resolve(from), out(join(site, 'src/fonts', to)));
// Geist Pixel sets only the hero badge, in capitals: scripts/fonts/geist-pixel-400-caps.woff2 is the fontsource latin
// file cut to space, digits, A–Z, the ASCII punctuation and · (7 kB instead of 17). Made with fontTools:
//   pyftsubset geist-pixel-latin-400-normal.woff2 --unicodes="U+0020-002F,U+0030-003A,U+0041-005A,U+00B7" \
//     --flavor=woff2 --layout-features='*' --output-file=scripts/fonts/geist-pixel-400-caps.woff2
note(join(site, 'scripts/fonts/geist-pixel-400-caps.woff2'));
copyFileSync(join(site, 'scripts/fonts/geist-pixel-400-caps.woff2'), join(site, 'src/fonts/geist-pixel-400.woff2'));
copyFileSync(join(site, 'scripts/fonts/OFL.txt'), join(site, 'src/fonts/OFL.txt'));

// 6. Open Graph image: the lockup, the headline in Geist Light, the hero render along the bottom.
const lockup = readFileSync(join(brand, 'lockup-horizontal.svg'), 'utf8')
  .replace(/^<svg[^>]*>/, '')
  .replace(/<\/svg>\s*$/, '')
  .replace(/<title>.*?<\/title>/, '');
const og = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse">
      <path d="M24 0V24M0 24H24" fill="none" stroke="#EFEEEE" stroke-width="1"/>
    </pattern>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FAFAFA" stop-opacity="0"/>
      <stop offset="1" stop-color="#C8E9FA"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="#FAFAFA"/>
  <rect width="1200" height="630" fill="url(#grid)"/>
  <rect y="330" width="1200" height="300" fill="url(#sky)"/>
  <g transform="translate(72 60) scale(0.75)">${lockup}</g>
  <text x="72" y="250" font-family="Geist" font-weight="300" font-size="86" letter-spacing="-4" fill="#1A1718">Diagrams as code, drawn live</text>
  <text x="74" y="310" font-family="Geist" font-weight="400" font-size="27" fill="#373737">A text language, a live editor, and an MCP server for your agent.</text>
  <text x="74" y="360" font-family="Geist Mono" font-size="17" letter-spacing="1.2" fill="#6B6768">OPEN SOURCE · MIT · RUNS LOCALLY</text>
</svg>`;
const ogBase = new Resvg(og, {
  font: {
    fontFiles: ['Geist-Light.ttf', 'Geist-Regular.ttf', 'GeistMono-Regular.ttf'].map((f) => join(site, 'scripts/fonts', f)),
    loadSystemFonts: false,
    defaultFontFamily: 'Geist',
  },
}).render().asPng();
// The render's background (#F8F8F8) multiplies away to almost nothing on the page; its objects stay.
const heroStrip = await sharp(join(brand, 'img/hero-diagram.png'))
  .linear(255 / 248, 0)
  .extract({ left: 0, top: 170, width: 1536, height: 620 })
  .resize({ width: 760 })
  .toBuffer();
await sharp(ogBase)
  .composite([{ input: heroStrip, left: 470, top: 330, blend: 'multiply' }])
  // JPEG: the sky gradient and the glossy render band as a palette PNG, and a full-colour PNG is ~300 kB.
  .jpeg({ quality: 88, mozjpeg: true })
  .toFile(join(pub, 'og.jpg'));
note(join(site, 'scripts/make-assets.mjs'));

writeFileSync(join(site, 'src/assets-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`assets: ${Object.keys(manifest).length} sources hashed`);
